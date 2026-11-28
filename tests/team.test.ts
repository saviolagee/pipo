import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { validatePlaybook } from '../src/shared/plan-check';
import type { PipoPlaybook } from '../src/shared/pipos';
import { factKey, factsBlock } from '../src/shared/team';

const dir = mkdtempSync(join(tmpdir(), 'pipo-equipe-'));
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
// O Pipo colorido "responde" (com as ferramentas dele) sem chamar o modelo de verdade.
const turns: Array<{ pipoId: number; prompt: string; origin?: string | null; taskId?: number | null; conversationId: number | null }> = [];
vi.mock('../src/main/agent/service', async (original) => ({
  ...(await original<typeof import('../src/main/agent/service')>()),
  pipoTurn: async (o: (typeof turns)[number]) => {
    turns.push(o);
    return { text: 'Falhei ontem porque a chave do e-mail venceu. Já troquei o horário.', model: 'claude-sonnet-5-5' };
  },
}));

const { openDb } = await import('../src/main/db');
const repo = await import('../src/main/pipos/repo');
const { briefing, execute, runnerHooks } = await import('../src/main/pipos/runner');
const { createTask, getTask } = await import('../src/main/db/repos/tasks');
const { listMessages } = await import('../src/main/db/repos/conversations');
const { promptHooks } = await import('../src/main/agent/service');
const { callTool, toolDescriptors } = await import('../src/main/mcp/tools');
const facts = await import('../src/main/team/facts');
const chat = await import('../src/main/team/chat');
const { registerTeam } = await import('../src/main/team');
const { queryList } = await import('../src/main/browser/research');
type Deps = import('../src/main/pipos/runner').RunnerDeps;

const plan: PipoPlaybook = {
  steps: [{ kind: 'script', key: 'contar', title: 'Contar', command: 'node', args: ['scripts/contar.js'] }],
  metrics: [{ key: 'itens', label: 'itens', from: '{{passos.contar.saida.itens}}' }],
  limits: { maxRunMinutes: 5, window: null },
};

const deps = (): Deps => ({
  agent: async () => 'ok',
  confirm: async () => 'yes',
  notify: () => undefined,
  gfetch: async () => {
    throw new Error('sem google');
  },
  fetch: (...a) => fetch(...a),
  handoff: async () => 'ok',
  askPipo: async () => 'ajuda',
  update: () => undefined,
});

function hired(name: string, itens = 3): ReturnType<typeof repo.createPipo> {
  const p = repo.createPipo({ name, color: 'green', accessory: 'magnifier', personality: { mission: 'Encontro leads', tone: 'direto', never: [] } });
  writeFileSync(join(repo.pipoDir(p.slug), 'scripts', 'contar.js'), `const fs = require('fs'); const e = JSON.parse(fs.readFileSync(process.env.PIPO_INPUT, 'utf8')); console.log(JSON.stringify({ itens: ${itens}, pedido: e && e.pedido, contextoArquivo: !!process.env.PIPO_CONTEXT_FILE }));`);
  repo.addVersion(p.id, plan, 'v1');
  return repo.getPipo(p.id) as ReturnType<typeof repo.createPipo>;
}

beforeEach(() => {
  openDb(':memory:');
  turns.length = 0;
  runnerHooks.finished.length = 0;
});

/** startRun de verdade, mas com dependências de teste (sem Claude e sem Electron). */
async function fakeStartRun(): Promise<{ restore: () => void; calls: Array<{ dryRun?: boolean; input?: unknown }> }> {
  const depsMod = await import('../src/main/pipos/deps');
  const calls: Array<{ dryRun?: boolean; input?: unknown }> = [];
  const spy = vi.spyOn(depsMod, 'startRun').mockImplementation(async (pipoId, opts) => {
    calls.push(opts);
    let id = 0;
    void execute({ pipo: repo.getPipo(pipoId) as never, version: 1, dryRun: !!opts.dryRun, trigger: opts.trigger, input: opts.input, playbook: plan }, deps(), (runId) => (id = runId));
    await new Promise((r) => setTimeout(r, 20));
    return id;
  });
  return { restore: () => spy.mockRestore(), calls };
}

describe('memória da equipe', () => {
  it('guarda sem repetir, esquece pelo texto parecido e vira um bloco de prompt', () => {
    expect(facts.factsText()).toBe('');
    const a = facts.addFact('  Vendo consultoria financeira   para indústrias. ', 'chat');
    expect(a.text).toBe('Vendo consultoria financeira para indústrias.');
    expect(facts.addFact('vendo consultoria financeira para industrias').id).toBe(a.id);
    facts.addFact('Não trabalho às sextas', '@prospector');
    expect(facts.listFacts().map((f) => f.source)).toEqual(['chat', '@prospector']);
    expect(facts.factsText()).toContain('- Vendo consultoria financeira para indústrias.');
    expect(facts.forgetFact('esquece que não trabalho sextas')?.text).toBe('Não trabalho às sextas');
    expect(facts.forgetFact('assunto que não existe')).toBeNull();
    expect(facts.listFacts()).toHaveLength(1);
    expect(() => facts.addFact('   ')).toThrow();
    expect(factKey('Meu  negócio é X.')).toBe(factKey('meu negocio e x'));
    expect(factsBlock([])).toBe('');
  });

  it('entra nos passos de IA de todo Pipo', async () => {
    facts.addFact('O público é dono de indústria de médio porte');
    const p = repo.createPipo({ name: 'Redator', color: 'blue', personality: { mission: 'Escrevo', tone: 'leve', never: [] } });
    let system = '';
    const d = deps();
    d.agent = async (o) => {
      system = o.system;
      return 'texto';
    };
    await execute({ pipo: p, version: 1, dryRun: true, trigger: 'ensaio', playbook: { steps: [{ kind: 'agent', key: 'escrever', title: 'Escrever', prompt: 'Escreva.' }], metrics: [], limits: { maxRunMinutes: 5, window: null } } }, d);
    expect(system).toContain('O público é dono de indústria de médio porte');
  });
});

describe('chat geral da equipe', () => {
  it('é uma conversa só, e cada fala guarda quem escreveu', () => {
    const conv = chat.teamConversation();
    expect(chat.teamConversation()).toBe(conv);
    expect(chat.isTeamConversation(conv)).toBe(true);
    expect(chat.isTeamConversation(conv + 1)).toBe(false);
    const p = hired('Prospector');
    chat.postAs(p, 'Peguei a tarefa.');
    const msgs = listMessages(conv);
    expect(msgs[0].author).toBeNull();
    expect(msgs[1].author).toEqual({ name: 'Prospector', slug: 'prospector', color: '#3DDC84', accessory: 'magnifier' });
    // O autor fica na mensagem: continua lá depois que o Pipo é excluído.
    repo.deletePipo(p.id);
    expect(listMessages(conv)[1].author?.name).toBe('Prospector');
  });

  it('o prompt apresenta a equipe e a conversa recente', () => {
    const p = hired('Prospector');
    repo.createPipo({ name: 'Rascunho', color: 'pink', personality: { mission: 'ainda não contratado', tone: '', never: [] } });
    chat.postAs(p, 'Terminei. 3 itens.');
    const prompt = chat.buildTeamPrompt();
    expect(prompt).toContain('Prospector (@prospector): Encontro leads');
    expect(prompt).not.toContain('Rascunho');
    expect(prompt).toContain('Prospector: Terminei. 3 itens.');
    expect(prompt).toContain('assign_pipo');
  });

  it('a sessão do modelo recomeça uma vez por dia', async () => {
    const { getConversation, setConversationSession } = await import('../src/main/db/repos/conversations');
    const conv = chat.teamConversation();
    setConversationSession(conv, 'sessao-antiga');
    chat.refreshTeamSession(conv, new Date('2026-11-17T10:00:00'));
    expect(getConversation(conv)?.claudeSessionId).toBeNull();
    setConversationSession(conv, 'sessao-de-hoje');
    chat.refreshTeamSession(conv, new Date('2026-11-17T18:00:00'));
    expect(getConversation(conv)?.claudeSessionId).toBe('sessao-de-hoje');
  });

  it('um Pipo pega a tarefa, roda com o pedido e conta o resultado no chat', async () => {
    registerTeam();
    const p = hired('Prospector');
    // O banco de teste recomeça a cada caso; estes registros evitam repetir o número de uma execução anterior.
    for (let i = 0; i < 6; i++) repo.createRun(p.id, 1, 'ensaio', true, null, plan.steps);
    const task = createTask({ title: 'Achar 10 empresas novas' });
    const fake = await fakeStartRun();
    const r = await chat.assignPipo({ pipo: p, request: 'Prospecta mais 10.', taskId: task.id, wait: true, waitMs: 20_000 });
    fake.restore();
    expect(r.terminou).toBe(true);
    expect(r.status).toBe('done');
    expect(r.metricas).toEqual({ itens: 3 });
    expect(r.saidas).toContain('"pedido":"Prospecta mais 10."');
    expect(r.saidas).toContain('"contextoArquivo":true');
    const texts = listMessages(chat.teamConversation()).map((m) => `${m.author?.slug ?? 'pipo'}: ${m.text}`);
    expect(texts).toContain('prospector: Peguei. Aviso aqui quando terminar.');
    // A atividade ligada é marcada como feita quando a execução termina bem.
    expect(texts.some((t) => t.startsWith('prospector: Terminei. 3 itens') && t.endsWith('Marquei a atividade "Achar 10 empresas novas" como feita.'))).toBe(true);
    expect(getTask(task.id)?.status).toBe('done');
    expect(chat.delegations()).toEqual({});
  });

  it('relata no chat só o que importa: pedido ali, falha ou resultado', () => {
    const p = hired('Prospector');
    const run = (over: Partial<import('../src/shared/pipos').PipoRun>): import('../src/shared/pipos').PipoRun => ({ id: 900 + Math.floor(Math.random() * 90), pipoId: p.id, version: 1, trigger: 'schedule', status: 'done', dryRun: false, startedAt: '', finishedAt: '', summary: 'Prospector: concluído em menos de 1 min.', metrics: {}, fromRunId: null, error: null, tokensIn: 0, tokensOut: 0, ...over });
    expect(chat.reportRun(run({}))).toBe(false);
    expect(chat.reportRun(run({ dryRun: true, status: 'failed' }))).toBe(false);
    expect(chat.reportRun(run({ metrics: { enviados: 4 }, summary: 'Prospector: 4 e-mails enviados.' }))).toBe(true);
    expect(chat.reportRun(run({ status: 'failed', error: 'Enviar: login recusado' }))).toBe(true);
    const texts = listMessages(chat.teamConversation()).map((m) => m.text);
    expect(texts).toContain('Terminei. 4 e-mails enviados.');
    expect(texts).toContain('Não consegui terminar: Enviar: login recusado');
  });

  it('ferramentas: o chat geral tem as do chat e as da equipe; o Pipo age com as ferramentas dele e responde com o nome dele', async () => {
    registerTeam();
    const names = (mode: 'chat' | 'team' | 'pipo'): string[] => toolDescriptors({ mode, conversationId: 1 }).map((t) => t.name);
    for (const n of ['get_context', 'create_task', 'remember_fact', 'talk_to_pipo', 'assign_pipo', 'team_status', 'delete_pipo', 'suggest_from_claude']) expect(names('team')).toContain(n);
    expect(names('chat')).toContain('talk_to_pipo');
    expect(names('chat')).not.toContain('assign_pipo');
    expect(names('pipo')).toContain('remember_fact');
    expect(names('pipo')).not.toContain('talk_to_pipo');

    const conv = chat.teamConversation();
    expect(promptHooks.modeFor?.(conv)).toEqual({ mode: 'team' });
    expect(promptHooks.modeFor?.(conv + 50)).toBeNull();

    const p = hired('Prospector');
    const task = createTask({ title: 'Pesquisar fornecedores de embalagem', notes: 'só de SP' });
    const out = await callTool('talk_to_pipo', { slug: '@prospector', message: 'Por que falhou ontem? E muda o horário para 10h.', task_id: task.id }, { mode: 'team', conversationId: conv });
    expect(out.isError).toBe(false);
    expect(JSON.parse(out.text).resposta).toContain('a chave do e-mail venceu');
    // O Pipo recebe o pedido, a atividade e a conversa recente, e age como ele mesmo no chat geral.
    expect(turns[0]).toMatchObject({ pipoId: p.id, origin: 'team', taskId: task.id, conversationId: conv });
    expect(turns[0].prompt).toContain('Por que falhou ontem? E muda o horário para 10h.');
    expect(turns[0].prompt).toContain('(atividade #' + task.id + ': "Pesquisar fornecedores de embalagem" — notas: só de SP)');
    expect(listMessages(conv).at(-1)).toMatchObject({ author: { slug: 'prospector' }, model: 'claude-sonnet-5-5' });
    expect(chat.delegations()).toEqual({ [String(task.id)]: 'prospector' });

    const fact = await callTool('remember_fact', { fact: 'O ticket médio é R$ 12 mil' }, { mode: 'pipo', conversationId: null, pipoId: p.id });
    expect(fact.isError).toBe(false);
    expect(facts.listFacts().at(-1)).toMatchObject({ text: 'O ticket médio é R$ 12 mil', source: '@prospector' });
    // A atividade que foi passada para ele, ele marca como feita sem pedir confirmação.
    const done = await callTool('complete_task', { id: task.id }, { mode: 'pipo', conversationId: conv, pipoId: p.id, origin: 'team', taskId: task.id });
    expect(done.isError).toBe(false);
    expect(getTask(task.id)?.status).toBe('done');
    expect((await callTool('talk_to_pipo', { slug: 'ninguem', message: 'oi' }, { mode: 'team', conversationId: conv })).isError).toBe(true);
    expect((await callTool('talk_to_pipo', { slug: 'prospector', message: 'oi', task_id: 9999 }, { mode: 'team', conversationId: conv })).isError).toBe(true);
    expect((await callTool('talk_to_pipo', { slug: 'prospector', message: 'oi' }, { mode: 'pipo', conversationId: 1, pipoId: p.id })).isError).toBe(true);
  });

  it('"@nome …" no chat geral vai direto para aquele Pipo', () => {
    const p = hired('Prospector');
    hired('Redator');
    const conv = chat.teamConversation();
    const s1 = chat.speakerFor(conv, '@prospector só empresas de SP hoje');
    expect(s1).toMatchObject({ pipoId: p.id, author: { slug: 'prospector' }, taskId: null });
    expect(s1?.prompt).toContain('Mensagem de o usuário para você: só empresas de SP hoje');
    const s2 = chat.speakerFor(conv, '@prospector cuida desta atividade: ligar para a Acme (atividade #41)');
    expect(s2?.taskId).toBe(41);
    // Mais de um Pipo, Pipo que não existe, outra conversa ou sem @: quem responde é o Pipo branco.
    expect(chat.speakerFor(conv, '@prospector e @redator, o que acham?')).toBeNull();
    expect(chat.speakerFor(conv, '@ninguem oi')).toBeNull();
    expect(chat.speakerFor(conv + 9, '@prospector oi')).toBeNull();
    expect(chat.speakerFor(conv, 'oi equipe')).toBeNull();
    expect(chat.taskRef('feito (atividade #7)')).toBe(7);
  });

  it('"@nome roda" e "@nome ensaia" começam na hora, sem esperar o modelo', async () => {
    registerTeam();
    const p = hired('Prospector');
    for (let i = 0; i < 3; i++) repo.createRun(p.id, 1, 'ensaio', true, null, plan.steps);
    const conv = chat.teamConversation();
    const fake = await fakeStartRun();
    expect(await chat.quickReply(conv, '@prospector roda')).toBe(true);
    expect(await chat.quickReply(conv, '@prospector ensaia agora')).toBe(true);
    expect(await chat.quickReply(conv, '@prospector roda só de SP')).toBe(false);
    expect(await chat.quickReply(conv + 3, '@prospector roda')).toBe(false);
    await new Promise((r) => setTimeout(r, 1500));
    fake.restore();
    expect(fake.calls.map((c) => !!c.dryRun)).toEqual([false, true]);
    const texts = listMessages(conv).map((m) => `${m.author?.slug ?? 'pipo'}: ${m.text}`);
    expect(texts).toContain('prospector: Começando agora. Aviso aqui quando terminar.');
    expect(texts).toContain('prospector: Ensaiando agora (modo seco, nada sai da máquina). Aviso aqui quando terminar.');
    expect(texts.some((t) => t.startsWith('prospector: Ensaio terminado (nada saiu da máquina).'))).toBe(true);
  });
});

describe('o pedido chega ao plano', () => {
  it('pedido e orientação entram em todo passo de IA que não os usa por conta própria', async () => {
    expect(briefing(null)).toBe('');
    expect(briefing({ pedido: '  ', arquivos: [] })).toBe('');
    expect(briefing({ pedido: 'Prospecta 10', orientacao: 'só empresas de SP' })).toContain('- Orientação: só empresas de SP');
    const p = repo.createPipo({ name: 'Redator', color: 'blue', personality: { mission: 'Escrevo', tone: 'leve', never: [] } });
    const prompts: string[] = [];
    const d = deps();
    d.agent = async (o) => {
      prompts.push(o.prompt);
      return 'texto';
    };
    const playbook: PipoPlaybook = {
      steps: [
        { kind: 'agent', key: 'escrever', title: 'Escrever', prompt: 'Escreva um post.' },
        { kind: 'agent', key: 'revisar', title: 'Revisar', prompt: 'Revise pensando em: {{entrada.pedido}}' },
      ],
      metrics: [],
      limits: { maxRunMinutes: 5, window: null },
    };
    await execute({ pipo: p, version: 1, dryRun: true, trigger: 'chat', playbook, input: { pedido: 'post sobre o lançamento', orientacao: 'tom mais informal' } }, d);
    expect(prompts[0]).toContain('Para esta execução, o usuário pediu:\n- Pedido: post sobre o lançamento\n- Orientação: tom mais informal');
    expect(prompts[1]).toContain('Revise pensando em: post sobre o lançamento');
    expect(prompts[1]).not.toContain('Para esta execução');
  });
});

describe('pesquisa com várias buscas', () => {
  const env = { secrets: [], scripts: [], pipos: [], mcpServers: [] };
  const base = { kind: 'agent', key: 'planejar', title: 'Planejar', prompt: 'x', json: true } as const;
  const steps = (r: Record<string, unknown>): PipoPlaybook => ({ steps: [base, { kind: 'research', key: 'buscar', title: 'Buscar', query: '', ...r } as never], metrics: [], limits: { maxRunMinutes: 5, window: null } });

  it('valida "queries" e o limite de fontes por busca', () => {
    expect(validatePlaybook(steps({ queries: '{{passos.planejar.saida.consultas}}', sources: 0 }), env)).toEqual([]);
    expect(validatePlaybook(steps({}), env).map((i) => i.message)).toContain('A pesquisa precisa de "query" (o que buscar).');
    expect(validatePlaybook(steps({ queries: 'texto solto' }), env).some((i) => i.message.includes('"queries" é um template'))).toBe(true);
    expect(validatePlaybook(steps({ queries: '{{passos.planejar.saida.consultas}}', sources: 5 }), env).map((i) => i.message)).toContain('Com "queries", "sources" vai de 0 a 3 por busca.');
    expect(validatePlaybook(steps({ queries: '{{passos.nada.saida}}' }), env).some((i) => i.message.includes('não vem antes'))).toBe(true);
  });

  it('monta a lista de buscas sem repetir e com teto', () => {
    expect(queryList(['  vaga  controller ', 'vaga controller', '', { consulta: 'cfo interino' }, 7])).toEqual(['vaga controller', 'cfo interino', '7']);
    expect(queryList('uma busca só')).toEqual(['uma busca só']);
    expect(queryList(null)).toEqual([]);
    expect(queryList(Array.from({ length: 30 }, (_x, i) => `busca ${i}`))).toHaveLength(12);
  });
});
