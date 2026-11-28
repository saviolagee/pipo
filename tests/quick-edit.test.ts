// Edição rápida pelo chat: plano (versão nova com card), horário, configuração da loja, jeito do Pipo.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PipoPlaybook } from '../src/shared/pipos';

const dir = mkdtempSync(join(tmpdir(), 'pipo-edicao-'));
vi.mock('electron', () => ({
  app: { getPath: () => dir, isPackaged: false, getName: () => 'Pipo', on: () => undefined },
  ipcMain: { handle: () => undefined, removeHandler: () => undefined, on: () => undefined },
  safeStorage: { isEncryptionAvailable: () => true, encryptString: (s: string) => Buffer.from(s), decryptString: (b: Buffer) => b.toString() },
  nativeImage: { createFromBuffer: () => ({}) },
  Notification: class {},
  BrowserWindow: class {},
  screen: {},
  dialog: {},
  shell: {},
  protocol: {},
  powerMonitor: {},
  session: {},
}));

const { openDb } = await import('../src/main/db');
const repo = await import('../src/main/pipos/repo');
const { callTool, toolDescriptors } = await import('../src/main/mcp/tools');
const { setAlwaysAllowed } = await import('../src/main/mcp/confirm-bridge');
const { applyEdits, registerQuickEdit, structural } = await import('../src/main/pipos/quick-edit');
const { registerPipoChat } = await import('../src/main/pipos/pipo-chat');
const { promptHooks } = await import('../src/main/agent/service');
const store = await import('../src/main/store');
const { pipoSecrets } = await import('../src/main/pipos/secrets');

const plan: PipoPlaybook = {
  steps: [
    { kind: 'script', key: 'puxar', title: 'Puxar leads', command: 'node', args: ['scripts/puxar.js'] },
    { kind: 'agent', key: 'escrever', title: 'Escrever e-mails', prompt: 'Escreva um e-mail curto para cada lead: {{passos.puxar.saida}}', json: true },
    { kind: 'notify', key: 'avisar', title: 'Avisar', body: 'Pronto' },
  ],
  metrics: [],
  limits: { maxRunMinutes: 15, window: null },
};

function hired(name = 'Vendedor'): NonNullable<ReturnType<typeof repo.getPipo>> {
  const p = repo.createPipo({ name, color: 'blue', personality: { mission: 'Vendo', tone: 'direto', never: [] } });
  writeFileSync(join(repo.pipoDir(p.slug), 'scripts', 'puxar.js'), 'console.log("[]")');
  repo.addVersion(p.id, plan, 'v1');
  return repo.getPipo(p.id)!;
}

const asPipo = (p: { id: number }) => ({ mode: 'pipo' as const, conversationId: null, pipoId: p.id });
const asWhite = { mode: 'chat' as const, conversationId: null };
const call = async (name: string, args: Record<string, unknown>, ctx: Parameters<typeof callTool>[2]): Promise<{ ok: boolean; out: Record<string, unknown> | string }> => {
  const r = await callTool(name, args, ctx);
  return { ok: !r.isError, out: r.isError ? r.text : (JSON.parse(r.text) as Record<string, unknown>) };
};

beforeEach(() => {
  openDb(':memory:');
  registerQuickEdit();
  registerPipoChat();
  // O card de aprovação é respondido com "sempre permitir" (sem janela no teste).
  for (const t of ['change_plan', 'restore_version']) setAlwaysAllowed(t, true);
});

describe('mudanças no plano', () => {
  it('aplica set, add, remove e move, e explica os erros', () => {
    const next = applyEdits(plan, {
      edits: [
        { op: 'set', key: 'escrever', fields: { prompt: 'Escreva em tom informal: {{passos.puxar.saida}}', json: null } },
        { op: 'add', step: { kind: 'notify', key: 'inicio', title: 'Começando', body: 'Vou começar' }, after: 'inicio' },
        { op: 'move', key: 'avisar', after: 'inicio' },
        { op: 'remove', key: 'inicio' },
      ],
      limits: { maxRunMinutes: 30 },
    });
    expect(next.steps.map((s) => s.key)).toEqual(['avisar', 'puxar', 'escrever']);
    expect(next.steps[2]).toMatchObject({ prompt: 'Escreva em tom informal: {{passos.puxar.saida}}' });
    expect('json' in next.steps[2]).toBe(false);
    expect(next.limits.maxRunMinutes).toBe(30);
    expect(() => applyEdits(plan, { edits: [{ op: 'set', key: 'nada', fields: {} }] })).toThrow('Não existe o passo "nada". Passos: puxar, escrever, avisar.');
    expect(() => applyEdits(plan, { edits: [{ op: 'add', step: { kind: 'notify', key: 'avisar', title: 'x' } }] })).toThrow('Já existe um passo "avisar".');
    expect(() => applyEdits(plan, { edits: [{ op: 'trocar' }] })).toThrow('Operação desconhecida');
  });

  it('só ensaia quando a estrutura muda', () => {
    expect(structural(plan, applyEdits(plan, { edits: [{ op: 'set', key: 'escrever', fields: { prompt: 'outro texto' } }] }))).toBe(false);
    expect(structural(plan, applyEdits(plan, { limits: { maxRunMinutes: 40 } }))).toBe(false);
    expect(structural(plan, applyEdits(plan, { edits: [{ op: 'set', key: 'puxar', fields: { timeoutSec: 60 } }] }))).toBe(true);
    expect(structural(plan, applyEdits(plan, { edits: [{ op: 'remove', key: 'avisar' }] }))).toBe(true);
  });

  it('o próprio Pipo muda o plano pelo chat: vira versão nova; plano quebrado não passa', async () => {
    const p = hired();
    const ok = await call('change_plan', { changes: 'E-mails em tom informal', edits: [{ op: 'set', key: 'escrever', fields: { prompt: 'Escreva em tom informal: {{passos.puxar.saida}}' } }] }, asPipo(p));
    expect(ok).toEqual({ ok: true, out: { versao: 2, mudou: ['~ Escrever e-mails'], avisos: [], ensaio: 'não precisou (só texto, limites ou métricas)' } });
    expect(repo.activePlaybook(p.id)?.changelog).toBe('E-mails em tom informal');
    const broken = await call('change_plan', { changes: 'x', edits: [{ op: 'move', key: 'escrever', after: 'inicio' }] }, asPipo(p));
    expect(broken.ok).toBe(false);
    expect(String(broken.out)).toContain('O plano ficou com problema');
    expect(String(broken.out)).toContain('o passo "puxar" não vem antes');
    expect((await call('change_plan', { changes: 'nada', edits: [] }, asPipo(p))).out).toBe('Nada mudou no plano.');
    expect(repo.activePlaybook(p.id)?.version).toBe(2);

    const back = await call('restore_version', { version: 1 }, asPipo(p));
    expect(back.out).toEqual({ versao: 3, igual_a: 1 });
    expect(repo.activePlaybook(p.id)?.playbook.steps[1]).toMatchObject({ prompt: plan.steps[1].kind === 'agent' ? plan.steps[1].prompt : '' });
  });

  it('cada Pipo só muda a si mesmo; o Pipo branco diz qual', async () => {
    const a = hired('Vendedor');
    const b = hired('Redator');
    expect(String((await call('set_paused', { slug: b.slug, paused: true }, asPipo(a))).out)).toContain('Eu só mudo a mim mesmo');
    expect(String((await call('set_paused', { paused: true }, asWhite)).out)).toContain('Diga qual Pipo');
    expect((await call('set_paused', { slug: '@redator', paused: true }, asWhite)).ok).toBe(true);
    expect(repo.getPipo(b.id)?.paused).toBe(true);
  });
});

describe('horário, jeito e configuração', () => {
  it('muda o horário sem mexer na conexão com outro Pipo', async () => {
    const a = hired('Vendedor');
    const b = hired('Cobrador');
    repo.addTrigger(b.id, 'after_pipo', { from: a.slug, delayMin: 60 });
    const r = await call('set_schedule', { schedule: 'dias úteis às 10h' }, asPipo(b));
    expect(String((r.out as { horario: string }).horario)).toMatch(/^Seg–Sex às 10:00/);
    expect(repo.listTriggers(b.id).map((t) => t.kind).sort()).toEqual(['after_pipo', 'schedule']);
    await call('set_schedule', { schedule: 'toda segunda às 8h30' }, asPipo(b));
    expect(repo.listTriggers(b.id).filter((t) => t.kind === 'schedule')).toHaveLength(1);
    expect((await call('set_schedule', { schedule: 'só quando eu pedir' }, asPipo(b))).out).toEqual({ horario: 'só quando você pedir' });
    expect(repo.listTriggers(b.id).map((t) => t.kind)).toEqual(['after_pipo']);
    expect(String((await call('set_schedule', { schedule: 'quando der' }, asPipo(b))).out)).toContain('Não entendi o horário');
  });

  it('muda o jeito do Pipo', async () => {
    const p = hired();
    const r = await call('update_persona', { tone: 'informal e animado', color: 'pink', model: 'opus' }, asPipo(p));
    expect(r.out).toMatchObject({ tom: 'informal e animado', cor: 'pink', modelo: 'opus', missao: 'Vendo' });
    expect(String((await call('update_persona', { color: 'dourado' }, asPipo(p))).out)).toContain('Cor desconhecida');
  });

  it('Pipo da loja: muda a configuração pelo chat, nunca a senha; ajustes só valem na execução', async () => {
    const r = store.installItem('prospector', { busca: 'vagas de controller', oferta: 'CFO interino', remetente: 'Savio', EMAIL_PASS: 'senha-123', agenda: '' });
    const p = repo.getPipo(r.pipoId)!;
    const ok = await call('set_config', { values: { limiteDia: '30', busca: 'vagas de CFO em SP' } }, asPipo(p));
    expect(ok.out).toEqual({ mudou: ['Máximo de e-mails por dia: 30', 'Que empresas procurar: vagas de CFO em SP'] });
    expect(store.getConfig(p.id)?.values).toMatchObject({ limiteDia: '30', busca: 'vagas de CFO em SP', oferta: 'CFO interino' });
    expect(pipoSecrets(p.slug).EMAIL_PASS).toBe('senha-123');
    expect(String((await call('set_config', { values: { EMAIL_PASS: 'outra' } }, asPipo(p))).out)).toContain('não vem pelo chat');
    expect(String((await call('set_config', { values: { cor: 'x' } }, asPipo(p))).out)).toContain('Campo desconhecido');
    expect(String((await call('set_config', { values: { limiteDia: '5' } }, asPipo(hired()))).out)).toContain('não veio da loja');

    expect(store.adjustmentsFor(p.id, { leadsPorRodada: 3, busca: ' ' })).toEqual({ leadsPorRodada: '3' });
    expect(store.adjustmentsFor(p.id, null)).toBeNull();
    expect(() => store.adjustmentsFor(p.id, { email: 'x@y.com' })).toThrow('"email" não muda numa execução');

    // O prompt do Pipo diz como ele trabalha e mostra a configuração (sem a senha).
    const prompt = promptHooks.pipo?.(p.id) ?? '';
    expect(prompt).toContain('COMO VOCÊ TRABALHA');
    expect(prompt).toContain('- limiteDia (Máximo de e-mails por dia): 30');
    expect(prompt).toContain('Senha de app do e-mail: guardada');
    expect(prompt).not.toContain('senha-123');
    expect(prompt).not.toContain('Você NÃO muda o próprio plano');
  });

  it('as ferramentas aparecem no chat do Pipo, no do Pipo branco e no chat geral', () => {
    const names = (mode: 'chat' | 'team' | 'pipo' | 'builder'): string[] => toolDescriptors({ mode, conversationId: 1 }).map((t) => t.name);
    for (const n of ['plan_details', 'change_plan', 'restore_version', 'set_schedule', 'set_config', 'update_persona', 'set_paused']) {
      expect(names('pipo')).toContain(n);
      expect(names('chat')).toContain(n);
      expect(names('team')).toContain(n);
      expect(names('builder')).not.toContain(n);
    }
  });
});
