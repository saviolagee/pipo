// Ideias pelo seu Claude: lê só os pedidos do usuário ao Claude Code e sugere trabalho para a equipe.
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const dir = mkdtempSync(join(tmpdir(), 'pipo-ideias-'));
const claude = join(dir, 'claude');
process.env.CLAUDE_CONFIG_DIR = claude;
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
const scan = await import('../src/main/team/claude-scan');
const chat = await import('../src/main/team/chat');
const facts = await import('../src/main/team/facts');
const { listMessages } = await import('../src/main/db/repos/conversations');

const NOW = new Date('2026-11-28T12:00:00Z');
const at = (daysAgo: number): string => new Date(NOW.getTime() - daysAgo * 86_400_000).toISOString();
const user = (text: unknown, daysAgo: number, extra: Record<string, unknown> = {}): string => JSON.stringify({ type: 'user', timestamp: at(daysAgo), cwd: 'C:\\Users\\savio\\airbnb', message: { role: 'user', content: text }, ...extra });

function writeTranscripts(): void {
  const proj = join(claude, 'projects', 'C--Users-savio-airbnb');
  const own = join(claude, 'projects', 'C--Users-savio-AppData-Roaming-Pipo-agent-workspace');
  mkdirSync(proj, { recursive: true });
  mkdirSync(own, { recursive: true });
  writeFileSync(
    join(proj, 'a.jsonl'),
    [
      user('Cria um roteiro de vídeo para o anúncio do Airbnb em Lisboa', 1),
      user([{ type: 'tool_result', tool_use_id: 'x', content: 'saída longa de ferramenta' }], 1),
      user('<command-name>/model</command-name>', 1),
      user('Texto que o sistema injetou', 1, { isMeta: true }),
      user('Pedido de um subagente', 1, { isSidechain: true }),
      user('This session is being continued from a previous conversation that ran out of context.', 1),
      user([{ type: 'text', text: 'Faz mais 3 variações do roteiro para Porto' }, { type: 'image', source: {} }], 2),
      user('Pedido antigo demais para contar aqui', 40),
      user('minha chave é sk-ant-api03-AbC123dEf456GhI789jKl0mN e usa ela no deploy', 1),
      '{linha quebrada',
      JSON.stringify({ type: 'assistant', timestamp: at(1), message: { content: [{ type: 'text', text: 'resposta do Claude' }] } }),
    ].join('\n'),
  );
  writeFileSync(join(own, 'b.jsonl'), user('pedido que o próprio Pipo fez ao Claude', 1));
  writeFileSync(
    join(claude, 'history.jsonl'),
    [
      JSON.stringify({ display: '/model', timestamp: Date.parse(at(1)), project: 'C:\\Users\\savio\\fotopix' }),
      JSON.stringify({ display: 'Confere se o pix da Woovi caiu e me avisa', timestamp: Date.parse(at(3)), project: 'C:\\Users\\savio\\fotopix' }),
      JSON.stringify({ display: 'Cria um roteiro de vídeo para o anúncio do Airbnb em Lisboa', timestamp: Date.parse(at(1)), project: 'C:\\Users\\savio\\airbnb' }),
    ].join('\n'),
  );
  // Arquivo velho fica de fora sem nem ser lido.
  writeFileSync(join(proj, 'velho.jsonl'), user('pedido num arquivo velho', 1));
  const old = new Date(NOW.getTime() - 30 * 86_400_000);
  utimesSync(join(proj, 'velho.jsonl'), old, old);
}

beforeEach(() => {
  openDb(':memory:');
});

describe('leitura dos pedidos ao Claude', () => {
  it('só o que o usuário escreveu, sem comandos, avisos, subagentes, o próprio Pipo nem chaves', async () => {
    writeTranscripts();
    const list = await scan.readClaudePrompts(NOW.getTime() - 14 * 86_400_000);
    expect(list.map((p) => [p.project, p.text])).toEqual([
      ['fotopix', 'Confere se o pix da Woovi caiu e me avisa'],
      ['airbnb', 'Faz mais 3 variações do roteiro para Porto'],
      ['airbnb', 'Cria um roteiro de vídeo para o anúncio do Airbnb em Lisboa'],
      ['airbnb', 'minha chave é •••• e usa ela no deploy'],
    ]);
    expect(scan.cleanPrompt('caminho C:/Users/savio/Downloads/download-do-video-final.mp4 ok')).toContain('download-do-video-final');
  });
});

describe('sugestões para a equipe', () => {
  const deps = (reply: unknown, prompts = 8): import('../src/main/team/claude-scan').ScanDeps & { asked: string[] } => {
    const asked: string[] = [];
    return {
      asked,
      prompts: async () => Array.from({ length: prompts }, (_x, i) => ({ text: `Faz um roteiro de vídeo para o anúncio ${i}`, at: NOW.getTime() - i * 3_600_000, project: 'airbnb' })),
      ask: async (system, prompt) => {
        asked.push(`${system}\n---\n${prompt}`);
        return JSON.stringify(reply);
      },
    };
  };

  it('posta no chat geral com um botão para cada ideia e guarda os fatos', async () => {
    const p = repo.createPipo({ name: 'Roteirista', color: 'pink', personality: { mission: 'Escrevo roteiros de vídeo', tone: '', never: [] } });
    repo.addVersion(p.id, { steps: [{ kind: 'notify', key: 'a', title: 'A' }], metrics: [], limits: { maxRunMinutes: 5, window: null } }, 'v1');
    const d = deps({
      sugestoes: [
        { titulo: 'Roteiros de anúncio toda semana', porque: 'pediu 8 roteiros no projeto airbnb', para: '@roteirista', pedido: 'faz 3 roteiros de anúncio para Lisboa' },
        { titulo: 'Achar decisores', porque: 'prospecção', para: 'loja:prospector' },
        { titulo: 'Conferir o pix todo dia', porque: 'pediu para conferir a Woovi', para: 'novo', descricao: 'quero um Pipo que confere todo dia se os pix da Woovi caíram e me avisa' },
        { titulo: 'Pipo que não existe', para: '@ninguem', pedido: 'x' },
      ],
      fatos: ['Tem uma agência de vídeos para anfitriões de Airbnb na Europa', 'A chave da Woovi é ab12cd34ef56gh78ij90kl12mn34'],
    });
    const r = await scan.scanClaude(d, { now: NOW });
    expect(r).toEqual({ lidos: 8, sugestoes: 3, fatos: 1 });
    expect(d.asked[0]).toContain('@roteirista: Escrevo roteiros de vídeo');
    expect(d.asked[0]).toContain('loja:prospector (Prospector)');
    expect(d.asked[0]).toContain('[28/11 · airbnb] Faz um roteiro de vídeo para o anúncio 0');
    const msg = listMessages(chat.teamConversation()).at(-1)!;
    expect(msg.author).toBeNull();
    expect(msg.text).toContain('Olhei os seus últimos 8 pedidos ao Claude. Ideias para a equipe:\n1. **Roteiros de anúncio toda semana** — pediu 8 roteiros no projeto airbnb');
    expect(msg.actions).toEqual([
      { label: 'Passar para @roteirista', send: '@roteirista faz 3 roteiros de anúncio para Lisboa' },
      { label: 'Ver na loja: Achar decisores', send: '/loja' },
      { label: 'Criar Pipo: Conferir o pix todo dia', send: '/criarpipo quero um Pipo que confere todo dia se os pix da Woovi caíram e me avisa' },
    ]);
    expect(facts.listFacts().map((f) => [f.source, f.text])).toEqual([['claude', 'Tem uma agência de vídeos para anfitriões de Airbnb na Europa']]);
    expect(scan.scanState().lastAt).toBe(NOW.toISOString());
    expect(scan.scanDue(new Date(NOW.getTime() + 3_600_000))).toBe(false);
    expect(scan.scanDue(new Date(NOW.getTime() + 25 * 3_600_000))).toBe(true);
  });

  it('sozinho só posta quando há ideia e pedidos novos suficientes; pedido na hora sempre responde', async () => {
    const before = listMessages(chat.teamConversation()).length;
    expect((await scan.scanClaude(deps({ sugestoes: [] }, 3), { now: NOW })).motivo).toBe('poucos pedidos novos');
    expect((await scan.scanClaude(deps({ sugestoes: [] }), { now: NOW })).sugestoes).toBe(0);
    expect(listMessages(chat.teamConversation())).toHaveLength(before);
    await scan.scanClaude(deps({ sugestoes: [] }), { now: NOW, manual: true });
    expect(listMessages(chat.teamConversation()).at(-1)?.text).toBe('Olhei os seus últimos 8 pedidos ao Claude e não achei nada que valha passar para a equipe agora.');
    await scan.scanClaude(deps({ sugestoes: [] }, 0), { now: NOW, manual: true });
    expect(listMessages(chat.teamConversation()).at(-1)?.text).toBe('Não achei pedidos seus ao Claude Code nos últimos dias neste computador.');
  });

  it('começa perguntando; liga e desliga', () => {
    expect(scan.scanState()).toMatchObject({ mode: 'ask', lastAt: null, busy: false });
    scan.setScanMode('on');
    expect(scan.scanState().mode).toBe('on');
    expect(scan.checkSuggestions({ sugestoes: [{ titulo: 'x', para: 'novo' }] }, [], [])).toEqual([]);
    expect(scan.checkSuggestions('não é json', [], [])).toEqual([]);
  });
});
