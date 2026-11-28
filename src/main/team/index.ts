// Registro da equipe: memória compartilhada, chat geral (o Pipo branco modera; "@nome" vai direto para
// o Pipo colorido), atividades passadas para Pipos e as sugestões a partir do Claude.
import type { ClaudeScanMode } from '@shared/team';
import { pipoTurn, promptHooks, runRaw } from '../agent/service';
import { emit } from '../bus';
import { getTask } from '../db/repos/tasks';
import { inputFiles } from '../files/for-agent';
import { handle } from '../ipc';
import { interruptions } from '../interruptions/manager';
import { registerTools } from '../mcp/tools';
import { removePipo } from '../pipos/ipc';
import { getPipo } from '../pipos/repo';
import { runnerHooks } from '../pipos/runner';
import { every } from '../scheduler';
import { adjustmentsFor } from '../store';
import { assignPipo, buildTeamPrompt, delegate, delegations, findPipo, isTeamConversation, PIPO_IN_TEAM, pipoTeamPrompt, postAs, quickReply, refreshTeamSession, reportRun, speakerFor, teamConversation, teamConversationId, teamStatus } from './chat';
import { readClaudePrompts, scanClaude, scanDue, scanState, setScanMode, type ScanDeps } from './claude-scan';
import { addFact, deleteFact, factsText, forgetFact, listFacts } from './facts';

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

const scanDeps: ScanDeps = {
  prompts: (since) => readClaudePrompts(since),
  ask: (system, prompt) => {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 4 * 60_000);
    return runRaw({ system, prompt, model: 'sonnet', effort: 'medium', readDirs: [], signal: ac.signal }).finally(() => clearTimeout(timer));
  },
};

/** Pede a permissão uma vez; depois olha os pedidos novos uma vez por dia. */
async function scanTick(): Promise<void> {
  if (process.uptime() < 180) return;
  const s = scanState();
  if (s.mode === 'off' || s.busy) return;
  if (s.mode === 'ask') {
    setScanMode('off');
    const answer = await interruptions.request({
      type: 'pattern',
      queueable: true,
      fallbackExpression: 'idle',
      card: {
        kind: 'info',
        glow: 'done',
        mascot: 'thinking',
        label: 'ideias para a equipe',
        title: 'Posso olhar o que você pede ao Claude?',
        body: 'Uma vez por dia eu leio os seus pedidos ao Claude Code neste computador (só o que você escreveu) e sugiro no chat geral trabalho que os Pipos podem fazer por você. Dá para desligar na Equipe.',
        buttons: [
          { id: 'no', label: 'Agora não', kbd: 'N', variant: 'secondary' },
          { id: 'yes', label: 'Pode olhar', kbd: 'Y', variant: 'primary' },
        ],
      },
    });
    if (answer !== 'yes') return;
    setScanMode('on');
  }
  if (scanDue()) await scanClaude(scanDeps).catch((e) => console.warn('[sugestões] não olhei o Claude:', e));
}

export function registerTeam(): void {
  promptHooks.extra = factsText;
  promptHooks.team = buildTeamPrompt;
  promptHooks.pipoTeam = () => PIPO_IN_TEAM;
  promptHooks.speaker = speakerFor;
  promptHooks.quick = quickReply;
  const prev = promptHooks.modeFor;
  promptHooks.modeFor = (conversationId) => {
    const r = prev?.(conversationId);
    if (r) return r;
    if (!isTeamConversation(conversationId)) return null;
    refreshTeamSession(conversationId);
    return { mode: 'team' };
  };
  runnerHooks.finished.push((run) => void reportRun(run));
  every('claudeScan', 15 * 60_000, scanTick);

  registerTools([
    {
      name: 'remember_fact',
      description:
        'Guarda na memória da equipe um fato duradouro sobre o usuário ou o negócio dele (o que vende, para quem, preços, concorrentes, preferências). O Pipo branco e todos os Pipos coloridos passam a saber. Uma frase curta por fato. Não use para tarefas do dia, senhas nem dados de cartão.',
      inputSchema: { type: 'object', properties: { fact: { type: 'string' } }, required: ['fact'] },
      run: (a, ctx) => {
        const author = ctx.pipoId ? getPipo(ctx.pipoId) : null;
        const f = addFact(str(a.fact), author ? `@${author.slug}` : 'chat');
        emit('toast:show', { id: `fact:${f.id}`, text: `A equipe guardou: ${f.text}`, durationMs: 5000 });
        return { guardado: f.text };
      },
    },
    {
      name: 'forget_fact',
      description: 'Apaga da memória da equipe o fato que mais parece com o texto dado (quando o usuário diz que mudou ou pede para esquecer).',
      inputSchema: { type: 'object', properties: { fact: { type: 'string' } }, required: ['fact'] },
      run: (a) => {
        const f = forgetFact(str(a.fact));
        return f ? { apagado: f.text } : { apagado: null, fatos: listFacts().map((x) => x.text) };
      },
    },
    {
      name: 'team_status',
      modes: ['team', 'chat'],
      description: 'A equipe de Pipos coloridos: missão, agenda, se está trabalhando agora e como foi a última execução de cada um.',
      inputSchema: { type: 'object', properties: {} },
      run: () => teamStatus(),
    },
    {
      name: 'talk_to_pipo',
      modes: ['team', 'chat'],
      description:
        'Passa um pedido para um Pipo colorido, que interpreta e age com as ferramentas dele: responde, roda o plano adaptado ao pedido, faz algo na hora (pesquisar, resumir, escrever) ou muda a si mesmo (plano, horário, configuração, regras). A resposta dele aparece no chat geral com o nome dele (não repita). Com task_id, a atividade do usuário fica com ele e é marcada como feita quando ele terminar.',
      inputSchema: {
        type: 'object',
        properties: {
          slug: { type: 'string', description: '@nome do Pipo' },
          message: { type: 'string', description: 'O pedido, como o usuário disse.' },
          context: { type: 'string', description: 'O que ele precisa saber além do pedido (ex.: o resultado de outro Pipo).' },
          task_id: { type: 'number', description: 'Atividade do usuário que vai para ele.' },
        },
        required: ['slug', 'message'],
      },
      run: async (a) => {
        const p = findPipo(a.slug);
        const taskId = Number(a.task_id) > 0 ? Number(a.task_id) : null;
        const task = taskId ? getTask(taskId) : null;
        if (taskId && !task) throw new Error(`Não existe a atividade #${taskId}. Veja os ids com list_tasks.`);
        if (task) delegate(task.id, p.slug);
        const message = [str(a.message), task ? `(atividade #${task.id}: "${task.title}"${task.notes ? ` — notas: ${task.notes}` : ''})` : null, str(a.context) ? `Contexto: ${str(a.context)}` : null].filter(Boolean).join('\n');
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), 6 * 60_000);
        try {
          const r = await pipoTurn({ pipoId: p.id, prompt: pipoTeamPrompt(message, 'o Pipo branco (vindo do usuário)'), conversationId: teamConversation(), origin: 'team', taskId: task?.id ?? null, signal: ac.signal });
          if (!r.text) throw new Error(`${p.name} não respondeu.`);
          postAs(p, r.text, r.model);
          return { de: `@${p.slug}`, ja_apareceu_no_chat: true, resposta: r.text };
        } finally {
          clearTimeout(timer);
        }
      },
    },
    {
      name: 'assign_pipo',
      modes: ['team'],
      description:
        'Roda o plano de um Pipo agora, sem ele interpretar: o pedido vai em {{entrada.pedido}}, a orientação para os passos de IA em {{entrada.orientacao}}, os arquivos em {{entrada.arquivos}} e o que outro Pipo produziu em {{entrada.contexto}}. Ele avisa no chat quando pega e quando termina. Com wait: true você recebe o resultado (para passar adiante a outro Pipo). Para pedidos que precisam de interpretação, prefira talk_to_pipo.',
      inputSchema: {
        type: 'object',
        properties: {
          slug: { type: 'string', description: '@nome do Pipo' },
          request: { type: 'string', description: 'O pedido, em uma frase.' },
          guidance: { type: 'string', description: 'Como adaptar esta execução.' },
          adjustments: { type: 'object', description: 'Pipos da loja: {campo: valor} só para esta execução.' },
          files: { type: 'array', items: { type: 'string' }, description: 'Caminhos de arquivos anexados nesta conversa.' },
          context: { type: 'string', description: 'Resultado de outro Pipo ou informação que ele precisa para esta tarefa.' },
          task_id: { type: 'number', description: 'Atividade do usuário que esta execução resolve.' },
          wait: { type: 'boolean', description: 'Esperar terminar (até 8 min) e devolver o resultado.' },
          dry_run: { type: 'boolean', description: 'Ensaio: nada sai da máquina.' },
        },
        required: ['slug', 'request'],
      },
      run: async (a) => {
        const p = findPipo(a.slug);
        return assignPipo({
          pipo: p,
          request: str(a.request),
          guidance: str(a.guidance) || null,
          ajustes: adjustmentsFor(p.id, a.adjustments),
          files: Array.isArray(a.files) ? await inputFiles(a.files.map(String)) : [],
          context: str(a.context) || null,
          taskId: Number(a.task_id) > 0 ? Number(a.task_id) : null,
          wait: a.wait === true,
          dryRun: a.dry_run === true,
        });
      },
    },
    {
      name: 'delete_pipo',
      modes: ['team', 'chat'],
      description: 'Exclui um Pipo colorido de vez (plano, histórico, arquivos e chaves). Só quando o usuário pedir. Pede confirmação.',
      inputSchema: { type: 'object', properties: { slug: { type: 'string' } }, required: ['slug'] },
      confirm: (a) => {
        const p = findPipo(a.slug);
        return { label: 'Excluir Pipo', subject: `Excluir ${p.name} (@${p.slug}), o plano e o histórico dele? Não dá para desfazer.`, confirm: 'Excluir' };
      },
      run: (a) => {
        const p = findPipo(a.slug);
        removePipo(p.id);
        return { excluido: p.name };
      },
    },
    {
      name: 'suggest_from_claude',
      modes: ['team', 'chat'],
      description: 'Lê os pedidos recentes do usuário ao Claude Code (só os textos dele, neste computador) e posta no chat geral ideias de trabalho para a equipe. Só quando o usuário pedir.',
      inputSchema: { type: 'object', properties: {} },
      run: () => scanClaude(scanDeps, { manual: true }),
    },
  ]);

  handle('team:chat', () => ({ conversationId: teamConversation() }));
  handle('team:id', () => teamConversationId());
  handle('team:facts', () => listFacts());
  handle('team:addFact', (text) => {
    addFact(text, 'manual');
    return listFacts();
  });
  handle('team:deleteFact', (id) => {
    deleteFact(id);
    return listFacts();
  });
  handle('team:delegations', () => delegations());
  handle('team:scanState', () => scanState());
  handle('team:setScan', (mode: ClaudeScanMode) => {
    setScanMode(mode);
    return scanState();
  });
  handle('team:scanNow', async () => {
    await scanClaude(scanDeps, { manual: true });
    return scanState();
  });
}
