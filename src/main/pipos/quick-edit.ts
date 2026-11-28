// Edição rápida pelo chat: o próprio Pipo (no chat dele ou no chat geral) ou o Pipo branco mudam o
// plano, o horário, a configuração e o jeito de um Pipo sem refazer a criação. O plano só muda por
// uma versão nova, mostrada num card para aprovar; mudanças de estrutura são ensaiadas em seguida.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { normalizePlaybook, validatePlaybook } from '@shared/plan-check';
import { PIPO_ACCESSORY_NAMES, PIPO_COLORS, type Pipo, type PipoAccessory, type PipoColor, type PipoPlaybook, type PipoStep } from '@shared/pipos';
import { parseSchedule } from '@shared/schedule';
import { emit } from '../bus';
import { addMessage } from '../db/repos/conversations';
import { registerTools, type ToolCtx } from '../mcp/tools';
import { getConfig, saveConfig, storeItemOf } from '../store';
import { postAs } from '../team/chat';
import { STEP_DOC } from './builder-prompt';
import { startRun } from './deps';
import { pipesChanged } from './ipc';
import { readMcpConfig } from './mcp-client';
import { planDiff } from './plan-card';
import { activePlaybook, addTrigger, addVersion, deleteTrigger, getPipo, getVersion, listPipos, listTriggers, listVersions, pipoDir, updatePipo } from './repo';
import { runDone } from './runner';
import { secretNames } from './secrets';
import { nextRunAt, scheduleLabel } from './triggers';

type Args = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** O Pipo que a ferramenta muda: no chat de um Pipo, só ele mesmo; no do Pipo branco, o que ele disser. */
export function targetPipo(a: Args, ctx: ToolCtx): Pipo {
  const ref = str(a.slug).replace(/^@/, '').toLowerCase();
  if (ctx.mode === 'pipo') {
    const me = ctx.pipoId ? getPipo(ctx.pipoId) : null;
    if (!me) throw new Error('Esta conversa não é de um Pipo colorido.');
    if (ref && ref !== me.slug) throw new Error(`Eu só mudo a mim mesmo. Para mudar o @${ref}, fale com ele (no chat geral ou no chat dele).`);
    return me;
  }
  if (!ref) throw new Error('Diga qual Pipo (o @nome dele).');
  const p = getPipo(ref) ?? listPipos().find((x) => x.name.toLowerCase() === ref || x.slug.includes(ref));
  if (!p) throw new Error(`Não existe Pipo "${ref}". Veja a equipe com team_status.`);
  return p;
}

interface Edit {
  op?: unknown;
  key?: unknown;
  fields?: unknown;
  step?: unknown;
  after?: unknown;
}

/** Aplica as mudanças pedidas numa cópia do plano. Erros dizem exatamente o que está errado. */
export function applyEdits(base: PipoPlaybook, a: Args): PipoPlaybook {
  const plan = JSON.parse(JSON.stringify(base)) as PipoPlaybook;
  const steps = plan.steps as unknown as Array<Record<string, unknown>>;
  const at = (key: unknown): number => steps.findIndex((s) => s.key === key);
  const need = (key: unknown): number => {
    const i = at(key);
    if (i < 0) throw new Error(`Não existe o passo "${String(key)}". Passos: ${steps.map((s) => s.key).join(', ')}.`);
    return i;
  };
  const after = (ref: unknown): number => (ref === 'inicio' || ref === 'início' ? 0 : ref ? need(ref) + 1 : steps.length);
  for (const e of (Array.isArray(a.edits) ? a.edits : []) as Edit[]) {
    switch (e.op) {
      case 'set': {
        const i = need(e.key);
        const fields = { ...((e.fields ?? {}) as Record<string, unknown>) };
        delete fields.key;
        // null apaga o campo (ex.: tirar o "onError").
        const next: Record<string, unknown> = { ...steps[i], ...fields };
        for (const [k, v] of Object.entries(fields)) if (v === null) delete next[k];
        steps[i] = next;
        break;
      }
      case 'add': {
        const s = e.step as Record<string, unknown> | undefined;
        if (!s || typeof s.key !== 'string' || typeof s.kind !== 'string') throw new Error('Passo novo precisa de "key" e "kind".');
        if (at(s.key) >= 0) throw new Error(`Já existe um passo "${s.key}".`);
        steps.splice(after(e.after), 0, s);
        break;
      }
      case 'remove':
        steps.splice(need(e.key), 1);
        break;
      case 'move': {
        const [s] = steps.splice(need(e.key), 1);
        steps.splice(after(e.after), 0, s);
        break;
      }
      default:
        throw new Error(`Operação desconhecida: ${String(e.op)} (use set, add, remove ou move).`);
    }
  }
  if (Array.isArray(a.metrics)) plan.metrics = a.metrics as PipoPlaybook['metrics'];
  if (a.limits && typeof a.limits === 'object') plan.limits = { ...plan.limits, ...(a.limits as Partial<PipoPlaybook['limits']>) };
  if (typeof a.saved_minutes === 'number') plan.savedMinutesPerRun = a.saved_minutes;
  plan.steps = steps as unknown as PipoStep[];
  return normalizePlaybook(plan);
}

function issuesFor(p: Pipo, plan: PipoPlaybook): ReturnType<typeof validatePlaybook> {
  const scripts = join(pipoDir(p.slug), 'scripts');
  return validatePlaybook(plan, {
    secrets: secretNames(p.slug),
    scripts: existsSync(scripts) ? readdirSync(scripts) : [],
    pipos: listPipos().map((x) => x.slug),
    mcpServers: Object.keys(readMcpConfig(pipoDir(p.slug))),
  });
}

/** A mudança mexe na estrutura (passos novos, tirados, de script, API ou navegador)? Então ensaia. */
export function structural(a: PipoPlaybook, b: PipoPlaybook): boolean {
  if (a.steps.map((s) => s.key).join() !== b.steps.map((s) => s.key).join()) return true;
  const old = new Map(a.steps.map((s) => [s.key, s]));
  return b.steps.some((s) => JSON.stringify(old.get(s.key)) !== JSON.stringify(s) && !['agent', 'notify', 'confirm'].includes(s.kind));
}

/** O plano novo pedido, já validado. */
function proposed(a: Args, ctx: ToolCtx): { p: Pipo; cur: PipoPlaybook; version: number; next: PipoPlaybook; diff: string[]; warns: string[] } {
  const p = targetPipo(a, ctx);
  const cur = activePlaybook(p.id);
  if (!cur) throw new Error(`${p.name} ainda não foi contratado. Termine a criação dele com /criarpipo.`);
  const next = applyEdits(cur.playbook, a);
  const issues = issuesFor(p, next);
  const errors = issues.filter((i) => i.level === 'error');
  if (errors.length) throw new Error(`O plano ficou com problema, corrija e tente de novo: ${errors.map((i) => `${i.step ? `[${i.step}] ` : ''}${i.message}`).join(' | ')}`);
  const diff = planDiff(cur.playbook, next);
  if (!diff.length) throw new Error('Nada mudou no plano.');
  return { p, cur: cur.playbook, version: cur.version, next, diff, warns: issues.filter((i) => i.level === 'warn').map((i) => i.message) };
}

/** Conta na conversa de onde veio o pedido (no chat geral, com o nome do Pipo). */
export function tellIn(ctx: ToolCtx, p: Pipo, text: string): void {
  if (ctx.origin === 'team') postAs(p, text);
  else if (ctx.conversationId) {
    addMessage(ctx.conversationId, 'assistant', text);
    emit('chat:changed', { conversationId: ctx.conversationId });
  } else emit('toast:show', { id: `pipo:${p.id}:${Date.now()}`, text, durationMs: 6000 });
}

/** Ensaia a versão nova em modo seco e conta o resultado (sem segurar o chat). */
function rehearseAndTell(ctx: ToolCtx, p: Pipo, version: number, prev: number): void {
  void startRun(p.id, { dryRun: true, trigger: 'ensaio' })
    .then(async (runId) => {
      if (!runId) return;
      const r = await runDone(runId);
      tellIn(ctx, p, r.status === 'done' ? `Ensaiei a v${version} (modo seco, nada saiu da máquina): passou.` : `O ensaio da v${version} falhou: ${r.error ?? 'sem detalhe'}. Posso corrigir, ou voltar para a v${prev} se você pedir.`);
    })
    .catch((e: unknown) => tellIn(ctx, p, `Não consegui ensaiar a v${version}: ${e instanceof Error ? e.message : String(e)}`));
}

function setSchedule(p: Pipo, text: string): string {
  const clean = text.trim();
  const none = !clean || /^(nenhum|nenhuma|sem|manual|s[oó] quando (eu )?pedir)/i.test(clean);
  const parsed = none ? null : parseSchedule(clean);
  if (!none && !parsed) throw new Error(`Não entendi o horário "${clean}". Exemplos: "dias úteis às 9h", "toda segunda às 8h30", "a cada 2h das 8 às 18".`);
  for (const t of listTriggers(p.id)) if (t.kind === 'schedule') deleteTrigger(t.id);
  if (parsed) addTrigger(p.id, 'schedule', { text: clean, cron: parsed.cron });
  pipesChanged();
  const next = nextRunAt(p.id);
  return parsed ? `${parsed.label}${next ? ` (próxima: ${new Date(next).toLocaleString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })})` : ''}` : 'só quando você pedir';
}

const MODES: Array<ToolCtx['mode']> = ['pipo', 'chat'];
const SLUG = { type: 'string', description: 'O @nome do Pipo. No chat do próprio Pipo, deixe vazio.' };

export function registerQuickEdit(): void {
  registerTools([
    {
      name: 'plan_details',
      modes: MODES,
      description: 'O plano de execução completo (JSON, com as chaves dos passos), o formato dos passos, as versões anteriores, o horário e a configuração. Leia antes de mudar o plano.',
      inputSchema: { type: 'object', properties: { slug: SLUG } },
      run: (a, ctx) => {
        const p = targetPipo(a, ctx);
        const v = activePlaybook(p.id);
        return {
          pipo: `@${p.slug}`,
          versao: v?.version ?? null,
          plano: v?.playbook ?? null,
          versoes: listVersions(p.id).slice(-8).map((x) => ({ versao: x.version, mudanca: x.changelog, quando: x.createdAt })),
          horario: scheduleLabel(p.id) ?? 'só quando pedem',
          configuracao: getConfig(p.id)?.values ?? null,
          formato_dos_passos: STEP_DOC,
        };
      },
    },
    {
      name: 'change_plan',
      modes: MODES,
      description:
        'Muda o plano de execução: vira uma versão nova, que o usuário aprova num card. edits é uma lista de {op:"set", key, fields:{campo: valor novo, null apaga}} | {op:"add", step:{...passo completo}, after:"<key>"|"inicio"} | {op:"remove", key} | {op:"move", key, after}. Também aceita metrics (substitui todas), limits ({maxRunMinutes, window}) e saved_minutes. Mudança de estrutura (passo novo, tirado, de script, API ou navegador) é ensaiada sozinha depois; mudança só de texto de IA, limites ou métricas não precisa. Para regras de comportamento ("nunca escreva para concorrentes"), prefira remember.',
      inputSchema: {
        type: 'object',
        properties: {
          slug: SLUG,
          changes: { type: 'string', description: 'O que muda, em uma frase (vira o histórico da versão).' },
          edits: { type: 'array', items: { type: 'object' } },
          metrics: { type: 'array', items: { type: 'object' } },
          limits: { type: 'object' },
          saved_minutes: { type: 'number' },
          rehearse: { type: 'boolean', description: 'Forçar (true) ou pular (false) o ensaio depois.' },
        },
        required: ['changes'],
      },
      confirm: (a, ctx) => {
        const x = proposed(a, ctx);
        return { label: `${x.p.name} · plano v${x.version} → v${x.version + 1}`, subject: `${str(a.changes) || 'Mudar o plano'}\n${x.diff.join(' · ')}`, confirm: 'Aplicar' };
      },
      run: (a, ctx) => {
        const x = proposed(a, ctx);
        const v = addVersion(x.p.id, x.next, str(a.changes) || 'Mudança pelo chat');
        pipesChanged();
        const rehearse = a.rehearse === false ? false : a.rehearse === true || structural(x.cur, x.next);
        if (rehearse) rehearseAndTell(ctx, x.p, v.version, x.version);
        return { versao: v.version, mudou: x.diff, avisos: x.warns, ensaio: rehearse ? 'rodando em modo seco; o resultado aparece no chat' : 'não precisou (só texto, limites ou métricas)' };
      },
    },
    {
      name: 'restore_version',
      modes: MODES,
      description: 'Volta o plano para uma versão anterior (vira uma versão nova igual àquela). Pede confirmação.',
      inputSchema: { type: 'object', properties: { slug: SLUG, version: { type: 'number' } }, required: ['version'] },
      confirm: (a, ctx) => {
        const p = targetPipo(a, ctx);
        return { label: `${p.name} · voltar o plano`, subject: `Voltar para a v${Number(a.version)} do plano?`, confirm: 'Voltar' };
      },
      run: (a, ctx) => {
        const p = targetPipo(a, ctx);
        const old = getVersion(p.id, Number(a.version));
        if (!old) throw new Error(`Não existe a v${Number(a.version)}. Versões: ${listVersions(p.id).map((x) => x.version).join(', ')}.`);
        const v = addVersion(p.id, old.playbook, `Volta para a v${old.version}`);
        pipesChanged();
        return { versao: v.version, igual_a: old.version };
      },
    },
    {
      name: 'set_schedule',
      modes: MODES,
      description: 'Muda quando o Pipo roda sozinho, em linguagem natural ("dias úteis às 9h", "toda segunda 8h30", "a cada 2h das 8 às 18"). Vazio ou "só quando eu pedir" tira o horário. Não mexe nas conexões com outros Pipos.',
      inputSchema: { type: 'object', properties: { slug: SLUG, schedule: { type: 'string' } }, required: ['schedule'] },
      run: (a, ctx) => {
        const p = targetPipo(a, ctx);
        return { horario: setSchedule(p, str(a.schedule)) };
      },
    },
    {
      name: 'set_config',
      modes: MODES,
      description: 'Muda a configuração de um Pipo instalado da loja (ex.: o que procurar, a oferta, o limite por dia), de vez. Para valer só numa execução, use os ajustes do run_me. Senha nunca vem pelo chat: o usuário troca em Configurar.',
      inputSchema: { type: 'object', properties: { slug: SLUG, values: { type: 'object', description: '{campo: valor}' } }, required: ['values'] },
      run: (a, ctx) => {
        const p = targetPipo(a, ctx);
        const def = storeItemOf(p.id);
        const cur = getConfig(p.id);
        if (!def || !cur) throw new Error(`${p.name} não veio da loja: mude o comportamento com change_plan ou remember.`);
        const values = (a.values && typeof a.values === 'object' ? a.values : {}) as Record<string, unknown>;
        const next = { ...cur.values };
        const changed: string[] = [];
        for (const [k, v] of Object.entries(values)) {
          const f = def.fields.find((x) => x.key === k);
          if (!f) throw new Error(`Campo desconhecido: ${k}. Campos: ${def.fields.filter((x) => x.kind !== 'secret').map((x) => x.key).join(', ')}.`);
          if (f.kind === 'secret') throw new Error(`${f.label} não vem pelo chat: abra o ${p.name} na Equipe → Configurar.`);
          next[k] = String(v ?? '');
          changed.push(`${f.label}: ${next[k] || '(vazio)'}`);
        }
        saveConfig(p.id, next);
        return { mudou: changed };
      },
    },
    {
      name: 'update_persona',
      modes: MODES,
      description: `Muda o jeito do Pipo: nome (o @nome continua o mesmo), missão, tom, o que ele nunca faz, cor (${Object.keys(PIPO_COLORS).join(', ')}), acessório (${Object.keys(PIPO_ACCESSORY_NAMES).join(', ')}) ou modelo (haiku, sonnet, opus).`,
      inputSchema: {
        type: 'object',
        properties: { slug: SLUG, name: { type: 'string' }, mission: { type: 'string' }, tone: { type: 'string' }, never: { type: 'array', items: { type: 'string' } }, color: { type: 'string' }, accessory: { type: 'string' }, model: { type: 'string' } },
      },
      run: (a, ctx) => {
        const p = targetPipo(a, ctx);
        const color = str(a.color);
        const accessory = str(a.accessory);
        const model = str(a.model);
        if (color && !(color in PIPO_COLORS)) throw new Error(`Cor desconhecida: ${color}.`);
        if (accessory && !(accessory in PIPO_ACCESSORY_NAMES)) throw new Error(`Acessório desconhecido: ${accessory}.`);
        if (model && !['haiku', 'sonnet', 'opus'].includes(model)) throw new Error('Modelo: haiku, sonnet ou opus.');
        const personality = {
          mission: str(a.mission) || p.personality.mission,
          tone: str(a.tone) || p.personality.tone,
          never: Array.isArray(a.never) ? a.never.map(String).filter(Boolean) : p.personality.never,
        };
        const next = updatePipo(p.id, {
          ...(str(a.name) ? { name: str(a.name) } : {}),
          personality,
          ...(color ? { color: color as PipoColor } : {}),
          ...(accessory ? { accessory: accessory as PipoAccessory } : {}),
          ...(model ? { model: model as Pipo['model'] } : {}),
        });
        pipesChanged();
        return { nome: next.name, slug: next.slug, missao: next.personality.mission, tom: next.personality.tone, nunca: next.personality.never, cor: next.color, acessorio: next.accessory, modelo: next.model };
      },
    },
    {
      name: 'set_paused',
      modes: MODES,
      description: 'Pausa (não roda mais no horário) ou retoma o Pipo.',
      inputSchema: { type: 'object', properties: { slug: SLUG, paused: { type: 'boolean' } }, required: ['paused'] },
      run: (a, ctx) => {
        const p = targetPipo(a, ctx);
        updatePipo(p.id, { paused: a.paused === true });
        pipesChanged();
        return { pausado: a.paused === true };
      },
    },
  ]);
}
