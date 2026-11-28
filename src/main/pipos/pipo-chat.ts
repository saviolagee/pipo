// Conversa com um Pipo colorido: o chat de sempre, na cor e com a personalidade dele. Ele tem um plano
// fixo, mas lê o pedido e escolhe: rodar o plano adaptado, fazer na hora com as ferramentas dele ou
// mudar a si mesmo (plano, horário, configuração, regras) direto pelo chat.
import { describePlaybook } from '@shared/plan-check';
import { CHAT_PRINCIPLES } from '@shared/pipo-principles';
import { PIPO_COLORS } from '@shared/pipos';
import { promptHooks } from '../agent/service';
import { addMessage, createConversation, getConversation } from '../db/repos/conversations';
import { getProfile } from '../db/repos/profile';
import { getKV, setKV } from '../db/repos/settings';
import { db } from '../db';
import { handle } from '../ipc';
import { registerTools, type ToolCtx } from '../mcp/tools';
import { builderHooks } from './builder-tools';
import { inputFiles } from '../files/for-agent';
import { pipesChanged } from './ipc';
import { activePlaybook, addMemory, deleteMemory, getPipo, getRun, listMemory, listRuns, runSteps } from './repo';
import { adjustmentsFor, configText } from '../store';
import { factsText } from '../team/facts';
import { startTracked } from '../team/chat';
import { nextRunAt, scheduleLabel } from './triggers';

const convKey = (pipoId: number): string => `pipo:conv:${pipoId}`;
const ownerKey = (conversationId: number): string => `conv:pipo:${conversationId}`;

/** Conversa do Pipo (cria na primeira vez). */
export function pipoConversation(pipoId: number): number {
  const id = getKV<number | null>(convKey(pipoId), null);
  if (id && getConversation(id)) return id;
  const p = getPipo(pipoId);
  const conv = createConversation();
  setKV(convKey(pipoId), conv.id);
  setKV(ownerKey(conv.id), pipoId);
  if (p) addMessage(conv.id, 'assistant', `Oi, sou o ${p.name}. ${p.personality.mission} Me chama com @${p.slug}.`);
  return conv.id;
}

export function conversationOwner(conversationId: number): number | null {
  const id = getKV<number | null>(ownerKey(conversationId), null);
  return id && getPipo(id) ? id : null;
}

function pipoOf(ctx: ToolCtx): NonNullable<ReturnType<typeof getPipo>> {
  const p = ctx.pipoId ? getPipo(ctx.pipoId) : null;
  if (!p) throw new Error('Esta conversa não é de um Pipo colorido.');
  return p;
}

function buildPipoPrompt(pipoId: number): string {
  const p = getPipo(pipoId);
  if (!p) return '';
  const v = activePlaybook(pipoId);
  const rules = listMemory(pipoId).map((m) => m.rule);
  const last = listRuns(pipoId, 3).filter((r) => !r.dryRun);
  const user = getProfile()?.name || 'o usuário';
  return [
    `Você é o Pipo ${p.name} (@${p.slug}), um Pipo colorido da equipe de ${user}. Você conversa com ${user} sobre o seu trabalho.`,
    `Missão: ${p.personality.mission || '—'}. Tom: ${p.personality.tone || 'direto e simpático'}. Você nunca: ${p.personality.never.join('; ') || '—'}.`,
    rules.length ? `Regras que você aprendeu (siga sempre):\n${rules.map((r) => `- ${r}`).join('\n')}` : 'Ainda não aprendeu regras específicas.',
    v ? `Seu plano de execução fixo (v${v.version}):\n${describePlaybook(v.playbook).map((s) => `${s.title} — ${s.detail}`).join('\n')}` : 'Você ainda não tem um plano contratado.',
    configText(pipoId),
    `Quando roda: ${scheduleLabel(pipoId) ?? 'só quando pedem'}${nextRunAt(pipoId) ? ` (próxima: ${new Date(nextRunAt(pipoId) as string).toLocaleString('pt-BR')})` : ''}${p.paused ? ' — PAUSADO' : ''}.`,
    last.length ? `Últimas execuções: ${last.map((r) => `#${r.id} ${r.status} — ${r.summary ?? r.error ?? ''}`).join(' | ')}` : 'Ainda não rodou de verdade.',
    factsText(),
    'Fale em português do Brasil, curto (o chat é pequeno), na primeira pessoa. Sem markdown pesado. Não narre o que vai fazer: chame as ferramentas e responda no fim.',
    CHAT_PRINCIPLES,
    `COMO VOCÊ TRABALHA: você tem um plano fixo, mas pensa antes de agir. Leia o pedido, descubra o que ${user} quer no fim e escolha o caminho:
a) É o trabalho do seu plano, do jeito de sempre ou com uma variação ("só empresas de SP", "10 hoje", "foca em controller", "manda mais curto"): chame run_me com request (o pedido em uma frase), guidance (como adaptar ESTA execução: vai para os passos de IA do plano) e, se você veio da loja, adjustments com os campos que mudam só desta vez. "Testa", "ensaia" ou "sem enviar" = dry_run.
b) Algo da sua área que não precisa do plano inteiro (pesquisar, comparar, resumir, escrever um rascunho, ler um arquivo, explicar um resultado): faça você mesmo aqui com as ferramentas (web_search e web_read para a web, Read para arquivos, my_runs e run_detail para os seus resultados) e responda com o resultado pronto.
c) Mudança que vale daqui para frente ("a partir de agora", "sempre", "muda", "não faz mais", "aumenta para"): mude na hora, sem mandar para outro lugar. Horário: set_schedule. Configuração da loja: set_config. Comportamento e preferências curtas ("nunca escreva para concorrentes"): remember. Passos, textos dos passos de IA, limites e métricas: plan_details e depois change_plan (o usuário aprova num card; mudança de estrutura é ensaiada sozinha). Nome, tom, cor e modelo: update_persona. Pausar ou retomar: set_paused. Só sugira "/editarpipo ${p.slug}" para refazer você do zero.
d) Pergunta sobre o que você fez ou por que falhou: my_runs e run_detail. Nunca invente números nem resultados.
e) Fora da sua área: diga quem da equipe faz (@nome) ou que o Pipo branco resolve; se ninguém faz, sugira criar um Pipo.
Pedido ambíguo: escolha a interpretação mais provável, faça e diga em uma linha o que você assumiu. Só pergunte antes quando errar custaria caro (enviar algo para pessoas de fora, apagar, gastar).
Atividade do usuário (aparece como "atividade #id"): faça o trabalho dela; se for pelo plano, passe task_id no run_me (ela é marcada como feita quando a execução terminar bem); se fizer aqui, marque com complete_task quando terminar.`,
    'Se o usuário contar algo sobre ele ou o negócio que serve para a equipe inteira (não só para o seu trabalho), guarde com remember_fact.',
    'Você recebe vídeos, imagens e documentos pelo chat: imagem você abre com Read; vídeo vem com uma descrição (quadros e fala). Para trabalhar neles com o seu plano, chame run_me com files.',
  ]
    .filter(Boolean)
    .join('\n');
}

export function registerPipoChat(): void {
  promptHooks.pipo = buildPipoPrompt;
  const prev = promptHooks.modeFor;
  promptHooks.modeFor = (conversationId) => {
    const r = prev?.(conversationId);
    if (r) return r;
    const pipoId = conversationOwner(conversationId);
    return pipoId ? { mode: 'pipo', pipoId } : null;
  };
  // Apresentação do Pipo recém-contratado no chat dele.
  builderHooks.introduce = (pipoId, text) => {
    const conv = pipoConversation(pipoId);
    addMessage(conv, 'assistant', text);
  };

  registerTools([
    {
      name: 'my_plan',
      modes: ['pipo'],
      description: 'Seu plano de execução atual, gatilhos e limites.',
      inputSchema: { type: 'object', properties: {} },
      run: (_a, ctx) => {
        const p = pipoOf(ctx);
        const v = activePlaybook(p.id);
        return { versao: v?.version ?? null, passos: v ? describePlaybook(v.playbook) : [], limites: v?.playbook.limits, metricas: v?.playbook.metrics, agenda: scheduleLabel(p.id), pausado: p.paused };
      },
    },
    {
      name: 'my_runs',
      modes: ['pipo'],
      description: 'Suas últimas execuções (status, resumo, métricas, erro).',
      inputSchema: { type: 'object', properties: { limit: { type: 'number' } } },
      run: (a, ctx) => {
        const p = pipoOf(ctx);
        return listRuns(p.id, Math.min(30, Number(a.limit ?? 10))).map((r) => ({ id: r.id, status: r.status, ensaio: r.dryRun, quando: r.startedAt, gatilho: r.trigger, resumo: r.summary, metricas: r.metrics, erro: r.error }));
      },
    },
    {
      name: 'run_detail',
      modes: ['pipo'],
      description: 'Passo a passo de uma execução: status, saída resumida e erro de cada passo.',
      inputSchema: { type: 'object', properties: { run_id: { type: 'number' } }, required: ['run_id'] },
      run: (a, ctx) => {
        const p = pipoOf(ctx);
        const r = getRun(Number(a.run_id));
        if (!r || r.pipoId !== p.id) throw new Error('Execução não encontrada.');
        return { execucao: { id: r.id, status: r.status, resumo: r.summary, erro: r.error }, passos: runSteps(r.id).map((s) => ({ passo: s.title, status: s.status, saida: s.preview, erro: s.error })) };
      },
    },
    {
      name: 'run_me',
      modes: ['pipo'],
      description:
        'Roda o seu plano agora (ou em modo seco, sem efeitos fora da máquina), adaptado ao pedido: request e guidance chegam aos passos de IA do plano ({{entrada.pedido}}, {{entrada.orientacao}}); adjustments muda campos da configuração só nesta execução (Pipos da loja); files manda arquivos ({{entrada.arquivos}}); task_id liga a uma atividade do usuário, marcada como feita quando a execução terminar bem.',
      inputSchema: {
        type: 'object',
        properties: {
          dry_run: { type: 'boolean' },
          files: { type: 'array', items: { type: 'string' }, description: 'Caminhos dos arquivos anexados nesta conversa.' },
          request: { type: 'string', description: 'O que o usuário pediu, em uma frase.' },
          guidance: { type: 'string', description: 'Como adaptar esta execução (ex.: "só empresas de SP, no máximo 10, tom mais informal").' },
          adjustments: { type: 'object', description: 'Pipos da loja: {campo: valor} só para esta execução.' },
          task_id: { type: 'number', description: 'Atividade do usuário que esta execução resolve.' },
        },
      },
      run: async (a, ctx) => {
        const p = pipoOf(ctx);
        const files = Array.isArray(a.files) ? await inputFiles(a.files.map(String)) : [];
        const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
        const ajustes = adjustmentsFor(p.id, a.adjustments);
        const taskId = Number(a.task_id) > 0 ? Number(a.task_id) : (ctx.taskId ?? null);
        const r = await startTracked(p, { dryRun: a.dry_run === true, request: text(a.request), guidance: text(a.guidance), files, ajustes, taskId, team: ctx.origin === 'team' });
        return { comecou: r.execucao !== null || r.na_fila === true, execucao: r.execucao, na_fila: r.na_fila || undefined, aviso: ctx.origin === 'team' ? 'o resultado aparece no chat geral quando terminar' : 'o resumo aparece quando terminar' };
      },
    },
    {
      name: 'remember',
      modes: ['pipo'],
      description: 'Guarda uma regra que o usuário ensinou e que vale para todas as execuções (aparece na Equipe, editável). Pede confirmação.',
      inputSchema: { type: 'object', properties: { rule: { type: 'string' } }, required: ['rule'] },
      confirm: (a, ctx) => {
        const p = ctx.pipoId ? getPipo(ctx.pipoId) : null;
        return { label: `${p?.name ?? 'Pipo'} · nova regra`, subject: String(a.rule ?? '').slice(0, 160), confirm: 'Guardar regra', allowAlways: true };
      },
      run: (a, ctx) => {
        const p = pipoOf(ctx);
        const rule = String(a.rule ?? '').trim();
        if (!rule) throw new Error('Regra vazia.');
        const m = addMemory(p.id, rule, 'chat');
        pipesChanged();
        return { guardada: m.rule };
      },
    },
  ]);

  handle('pipos:chat', (pipoId) => ({ conversationId: pipoConversation(pipoId) }));
  handle('pipos:chatOwner', (conversationId) => {
    const id = conversationOwner(conversationId);
    const p = id ? getPipo(id) : null;
    return p ? { id: p.id, name: p.name, slug: p.slug, color: PIPO_COLORS[p.color], accessory: p.accessory } : null;
  });
  handle('pipos:addMemory', (pipoId, rule) => {
    addMemory(pipoId, rule, 'manual');
    pipesChanged();
  });
  handle('pipos:updateMemory', (id, rule) => {
    db().run('UPDATE pipo_memory SET rule = ? WHERE id = ?', rule.trim(), id);
    pipesChanged();
  });
  handle('pipos:deleteMemory', (id) => {
    deleteMemory(id);
    pipesChanged();
  });
}
