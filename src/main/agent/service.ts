// Orquestra as conversas com o agente: provedor, prompt de sistema, contexto MCP, streaming e persistência.
import type { TokenUsage } from '@shared/pipos';
import type { MessageAuthor } from '@shared/team';
import type { AgentEffort, AgentEvent, AgentModel, Task } from '@shared/types';
import { BUILDER_AGENT } from '@shared/models';
import { parseCapture } from '@shared/parse-capture';
import { webGuard } from '../browser/guard';
import { attachmentsPrompt } from '../files/for-agent';
import { emit } from '../bus';
import { listClients } from '../db/repos/clients';
import {
  addMessage,
  createConversation,
  getAttachments,
  getConversation,
  listConversations,
  listMessages,
  setConversationSession,
  setConversationTitle,
} from '../db/repos/conversations';
import { goalForDate, getProfile } from '../db/repos/profile';
import { getKV, getSettings, setKV } from '../db/repos/settings';
import { createTask, listTasks } from '../db/repos/tasks';
import { handle } from '../ipc';
import { closeContext, openContext } from '../mcp/server';
import type { ToolCtx } from '../mcp/tools';
import { paths } from '../paths';
import { getSecret, setSecret } from '../secrets';
import { tasksChanged } from '../tasks/ipc';
import { AnthropicApiProvider } from './api-provider';
import { ClaudeCodeProvider } from './claude-code-provider';
import { claudeStatus, markClaudeStatus } from './detect-claude';
import type { AgentProvider, ProviderEvent } from './provider';
import { buildSystemPrompt } from './system-prompt';

type ProviderId = 'claude-code' | 'anthropic-api';
const contextsById = new Map<string, ToolCtx>();
const running = new Map<number, AbortController>();

export function providerSetting(): { provider: ProviderId; hasKey: boolean } {
  return { provider: getKV<ProviderId>('agentProvider', 'claude-code'), hasKey: !!getSecret('anthropicApiKey') };
}

function provider(): AgentProvider {
  const s = providerSetting();
  const key = s.provider === 'anthropic-api' ? getSecret('anthropicApiKey') : null;
  if (key) return new AnthropicApiProvider(key, (id) => contextsById.get(id) ?? { mode: 'chat', conversationId: null });
  return new ClaudeCodeProvider();
}

export function agentAvailable(): boolean {
  const s = providerSetting();
  return (s.provider === 'anthropic-api' && s.hasKey) || claudeStatus().state === 'ok';
}

/** Prompts de outros modos (construtor de Pipos, conversa com um Pipo colorido). */
export const promptHooks: {
  builder: ((draftId: number) => string) | null;
  pipo: ((pipoId: number) => string) | null;
  /** O que o chat geral da equipe acrescenta ao prompt do Pipo branco (quem é a equipe, como chamar cada um). */
  team: (() => string) | null;
  /** Entra no prompt do Pipo branco em todo chat (ex.: a memória da equipe). */
  extra: (() => string) | null;
  /** O que um Pipo colorido precisa saber quando fala no chat geral (somado ao prompt dele). */
  pipoTeam: (() => string) | null;
  /** Descobre o modo de uma conversa (rascunho aberto → construtor; conversa de um Pipo → pipo; chat geral → team). */
  modeFor: ((conversationId: number) => { mode: 'builder' | 'pipo' | 'team'; draftId?: number; pipoId?: number } | null) | null;
  /** Chat geral: a mensagem é para um Pipo colorido ("@prospector …")? Então ele mesmo responde, com as ferramentas dele. */
  speaker: ((conversationId: number, text: string) => { pipoId: number; author: MessageAuthor; prompt: string; taskId: number | null } | null) | null;
  /** Chat geral: respostas que não precisam do modelo ("@prospector roda"). true = já respondeu. */
  quick: ((conversationId: number, text: string) => Promise<boolean>) | null;
} = { builder: null, pipo: null, team: null, extra: null, pipoTeam: null, modeFor: null, speaker: null, quick: null };

function systemPrompt(mode: ToolCtx['mode'], ctx?: ToolCtx): string {
  if (mode === 'builder' && ctx?.draftId && promptHooks.builder) return promptHooks.builder(ctx.draftId);
  if (mode === 'pipo' && ctx?.pipoId && promptHooks.pipo) return [promptHooks.pipo(ctx.pipoId), ctx.origin === 'team' ? promptHooks.pipoTeam?.() : null].filter(Boolean).join('\n');
  const base = buildSystemPrompt({
    profile: getProfile(),
    clients: listClients(),
    goalTodayMin: goalForDate(getProfile(), new Date()),
    now: new Date(),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    mode: mode === 'capture' ? 'capture' : 'chat',
  });
  if (mode === 'capture') return base;
  return [base, promptHooks.extra?.(), mode === 'team' ? promptHooks.team?.() : null].filter(Boolean).join('\n');
}

/** Roda uma chamada ao provedor e repassa os eventos. */
async function run(opts: {
  conversationId: number | null;
  prompt: string;
  mode: ToolCtx['mode'];
  draftId?: number;
  pipoId?: number;
  origin?: 'team' | null;
  taskId?: number | null;
  sessionId: string | null;
  signal: AbortSignal;
  onEvent: (e: ProviderEvent) => void;
  /** Sobrescreve o modelo/effort das Configurações (ex.: "Pensar mais", tarefas mecânicas). */
  model?: AgentModel;
  effort?: AgentEffort;
}): Promise<ProviderEvent & ({ type: 'done' } | { type: 'error' })> {
  const agent = getSettings().agent;
  const ctx: ToolCtx = { mode: opts.mode, conversationId: opts.conversationId, draftId: opts.draftId ?? null, pipoId: opts.pipoId ?? null, origin: opts.origin ?? null, taskId: opts.taskId ?? null };
  const ctxId = openContext(ctx);
  contextsById.set(ctxId, ctx);
  let last: (ProviderEvent & ({ type: 'done' } | { type: 'error' })) | null = null;
  try {
    for await (const e of provider().send({
      prompt: opts.prompt,
      systemPrompt: systemPrompt(opts.mode, ctx),
      sessionId: opts.sessionId,
      mcpContext: ctxId,
      readDirs: [paths.files],
      signal: opts.signal,
      model: opts.model ?? agent.model,
      effort: opts.effort ?? agent.effort,
    })) {
      opts.onEvent(e);
      if (e.type === 'done' || e.type === 'error') last = e;
    }
  } finally {
    closeContext(ctxId);
    contextsById.delete(ctxId);
  }
  const result = last ?? { type: 'error', code: 'failed', message: 'Sem resposta do Claude.' };
  if (result.type === 'error' && result.code === 'not_logged' && providerSetting().provider === 'claude-code') {
    markClaudeStatus({ state: 'not_logged', version: null, message: result.message });
  }
  return result;
}

/** "Pensar mais": refaz a última resposta com o modelo mais capaz e effort alto. */
export const THINK_MORE_PROMPT = 'Refaça sua última resposta com mais cuidado: revise o raciocínio, confira os dados com as ferramentas se precisar e responda de novo, completa.';

export async function sendMessage(opts: { conversationId: number | null; text: string; attachmentIds?: number[]; thinkMore?: boolean }): Promise<{ conversationId: number }> {
  const conv = opts.conversationId ? (getConversation(opts.conversationId) ?? createConversation()) : createConversation();
  const atts = opts.attachmentIds ?? [];
  if (!opts.thinkMore) {
    // Sites que o usuário cita podem ser abertos pelo navegador sem perguntar de novo.
    webGuard.noteUserText(opts.text);
    addMessage(conv.id, 'user', opts.text, atts);
    setConversationTitle(conv.id, opts.text.split('\n')[0]);
  }
  const ac = new AbortController();
  running.get(conv.id)?.abort();
  running.set(conv.id, ac);
  const send = (e: AgentEvent): void => emit('agent:event', e);
  const special = promptHooks.modeFor?.(conv.id) ?? null;
  // Chat geral: "@prospector …" é respondido pelo próprio Prospector, com as ferramentas dele.
  const speaker = special?.mode === 'team' && !opts.thinkMore ? (promptHooks.speaker?.(conv.id, opts.text) ?? null) : null;
  send({ type: 'start', conversationId: conv.id, author: speaker?.author ?? null });

  if (!agentAvailable()) {
    const msg = 'O Claude não está disponível. Confira em Configurações → Integrações.';
    send({ type: 'error', conversationId: conv.id, code: claudeStatus().state === 'not_installed' ? 'not_installed' : 'unavailable', message: msg });
    running.delete(conv.id);
    return { conversationId: conv.id };
  }

  void (async () => {
    let text = '';
    let model: string | null = null;
    if (special?.mode === 'team' && !opts.thinkMore && !atts.length && (await promptHooks.quick?.(conv.id, opts.text))) {
      running.delete(conv.id);
      send({ type: 'done', conversationId: conv.id, text: '', model: null });
      return;
    }
    // Vídeo anexado: espera o Pipo terminar de assistir (quadros e fala) antes de mandar ao modelo.
    const files = opts.thinkMore ? '' : await attachmentsPrompt(getAttachments(atts), () => send({ type: 'tool', conversationId: conv.id, name: 'watch_video' }));
    if (ac.signal.aborted) return;
    const result = await run({
      conversationId: conv.id,
      prompt: opts.thinkMore ? THINK_MORE_PROMPT : speaker ? speaker.prompt + files : opts.text + files,
      mode: speaker ? 'pipo' : (special?.mode ?? 'chat'),
      draftId: special?.draftId,
      pipoId: speaker?.pipoId ?? special?.pipoId,
      origin: special?.mode === 'team' ? 'team' : null,
      taskId: speaker?.taskId ?? null,
      // Lida de novo: o chat geral recomeça a sessão a cada dia (o contexto vai no prompt).
      // O Pipo colorido fala sem sessão: a conversa recente vai no prompt dele.
      sessionId: speaker ? null : (getConversation(conv.id)?.claudeSessionId ?? null),
      signal: ac.signal,
      ...(opts.thinkMore ? { model: 'opus' as const, effort: 'high' as const } : special?.mode === 'builder' ? BUILDER_AGENT : {}),
      onEvent: (e) => {
        if (e.type === 'model') model = e.model;
        else if (e.type === 'delta') {
          text += e.text;
          send({ type: 'delta', conversationId: conv.id, text: e.text });
        } else if (e.type === 'tool') {
          // Texto antes de uma ferramenta é narração intermediária: a resposta final vem depois.
          text = '';
          send({ type: 'tool', conversationId: conv.id, name: e.name.replace(/^mcp__pipo__/, '') });
        }
      },
    });
    running.delete(conv.id);
    if (result.type === 'done') {
      const finalText = text || result.text;
      if (result.sessionId && !speaker) setConversationSession(conv.id, result.sessionId);
      if (finalText.trim()) addMessage(conv.id, 'assistant', finalText.trim(), [], model, { author: speaker?.author ?? null });
      send({ type: 'done', conversationId: conv.id, text: finalText, model });
    } else {
      if (ac.signal.aborted) return;
      send({ type: 'error', conversationId: conv.id, code: result.code, message: result.message });
    }
  })();
  return { conversationId: conv.id };
}

/**
 * Um Pipo colorido age com as ferramentas dele (rodar o plano, editar, pesquisar, guardar regras)
 * fora do chat dele: o Pipo branco passa um pedido no chat geral, por exemplo. Devolve a resposta final.
 */
export async function pipoTurn(o: { pipoId: number; prompt: string; conversationId: number | null; origin?: 'team' | null; taskId?: number | null; signal: AbortSignal }): Promise<{ text: string; model: string | null }> {
  if (!agentAvailable()) throw new Error('O Claude não está disponível. Confira em Configurações → Integrações.');
  let text = '';
  let model: string | null = null;
  const r = await run({
    conversationId: o.conversationId,
    prompt: o.prompt,
    mode: 'pipo',
    pipoId: o.pipoId,
    origin: o.origin ?? null,
    taskId: o.taskId ?? null,
    sessionId: null,
    signal: o.signal,
    onEvent: (e) => {
      if (e.type === 'model') model = e.model;
      else if (e.type === 'delta') text += e.text;
      else if (e.type === 'tool') text = '';
    },
  });
  if (r.type === 'error') throw new Error(r.message);
  return { text: (text || r.text).trim(), model };
}

/**
 * Captura rápida (seção 9.7): o agente extrai tarefa, data, cliente e estimativa e cria direto.
 * Sem o Claude, cria com o parser local.
 */
export async function captureToTask(text: string, source: 'manual' | 'voice' | 'clipboard'): Promise<Task | null> {
  const fallback = (): Task => {
    const p = parseCapture(text, listClients());
    const t = createTask({ title: p.title, dueAt: p.dueAt, estimateMin: p.estimateMin, clientId: p.clientId, priority: p.priority, source, isToday: !p.dueAt || undefined });
    tasksChanged();
    emit('toast:show', { id: `task:${t.id}`, text: `Anotado: ${t.title}`, undoable: true, durationMs: 5000 });
    return t;
  };
  if (!agentAvailable()) return fallback();
  const before = new Set(listTasks('open').map((t) => t.id));
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 90_000);
  const result = await run({ conversationId: null, prompt: text, mode: 'capture', sessionId: null, signal: ac.signal, onEvent: () => undefined });
  clearTimeout(timer);
  const created = listTasks('open').filter((t) => !before.has(t.id));
  if (result.type === 'done' && created.length) return created[created.length - 1];
  return fallback();
}

/**
 * Chamada direta ao modelo para os passos `agent` dos Pipos coloridos: prompt de sistema próprio,
 * sem as ferramentas do Pipo branco, só leitura das pastas indicadas.
 */
export async function runRaw(o: { system: string; prompt: string; model: AgentModel; effort: AgentEffort; readDirs: string[]; signal: AbortSignal; onUsage?: (u: TokenUsage) => void }): Promise<string> {
  if (!agentAvailable()) throw new Error('O Claude não está disponível. Confira em Configurações → Integrações.');
  let text = '';
  let result: ProviderEvent | null = null;
  for await (const e of provider().send({ prompt: o.prompt, systemPrompt: o.system, sessionId: null, mcpContext: 'raw', readDirs: o.readDirs, signal: o.signal, model: o.model, effort: o.effort, tools: 'none' })) {
    if (e.type === 'delta') text += e.text;
    else if (e.type === 'tool') text = '';
    else if (e.type === 'done' || e.type === 'error') result = e;
  }
  if (!result) throw new Error('Sem resposta do Claude.');
  if (result.type === 'error') throw new Error(result.message);
  if (result.type === 'done' && result.usage) o.onUsage?.(result.usage);
  return (text || (result.type === 'done' ? result.text : '')).trim();
}

/** Ao iniciar foco numa tarefa sem passos, o agente propõe de 3 a 5 (card de ação, seção 9.3). */
export async function proposeSubtasks(task: Task): Promise<void> {
  if (!agentAvailable()) return;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 4 * 60_000);
  await run({
    conversationId: null,
    prompt: `Proponha de 3 a 5 subtarefas curtas e concretas para a tarefa #${task.id} "${task.title}"${task.notes ? ` (notas: ${task.notes})` : ''} e chame add_subtasks uma única vez. Não escreva mais nada.`,
    mode: 'chat',
    sessionId: null,
    signal: ac.signal,
    // Tarefa mecânica: o modelo rápido basta.
    model: getSettings().agent.model === 'default' ? undefined : 'haiku',
    onEvent: () => undefined,
  });
  clearTimeout(timer);
}

export function registerAgentIpc(): void {
  handle('agent:send', (opts) => sendMessage(opts));
  handle('agent:cancel', (id) => {
    running.get(id)?.abort();
    running.delete(id);
  });
  handle('agent:conversations', () => listConversations());
  handle('agent:messages', (id) => listMessages(id));
  handle('agent:newConversation', () => createConversation());
  handle('agent:getProvider', () => providerSetting());
  handle('agent:setProvider', ({ provider: p, apiKey }) => {
    if (apiKey !== undefined) setSecret('anthropicApiKey', apiKey || null);
    setKV('agentProvider', p);
  });
}
