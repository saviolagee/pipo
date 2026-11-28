// Chat geral da equipe: o usuário fala com todos de uma vez. O Pipo branco modera e responde por
// padrão; "@nome …" vai direto para o Pipo colorido, que responde com as ferramentas dele (roda o
// plano adaptado, faz na hora, muda a si mesmo). O que eles rodam é relatado aqui quando termina.
import { PIPO_COLORS, type Pipo, type PipoRun } from '@shared/pipos';
import type { MessageAction, MessageAuthor } from '@shared/team';
import { emit } from '../bus';
import { addMessage, createConversation, getConversation, listMessages, setConversationSession } from '../db/repos/conversations';
import { getKV, setKV } from '../db/repos/settings';
import { completeTask, getTask } from '../db/repos/tasks';
import { startRun } from '../pipos/deps';
import { getLive } from '../pipos/live';
import { runOutputs } from '../pipos/links';
import { getPipo, lastRun, listPipos } from '../pipos/repo';
import { runDone } from '../pipos/runner';
import { scheduleLabel } from '../pipos/triggers';
import { tasksChanged } from '../tasks/ipc';
import type { InputFile } from '../files/for-agent';

const CONV_KEY = 'team:conv';
const DAY_KEY = 'team:sessionDay';
const DELEGATIONS_KEY = 'team:delegations';
export const TEAM_GREETING =
  'Este é o chat geral: aqui você fala com a equipe inteira. Peça o que precisar e eu passo para o Pipo certo. Para falar direto com um, comece com @nome: "@prospector roda", "@prospector só empresas de SP hoje", "@prospector muda o limite para 30 por dia". Eles avisam aqui quando pegam e quando terminam.';

/** A conversa do chat geral (cria na primeira vez). */
export function teamConversation(): number {
  const id = getKV<number | null>(CONV_KEY, null);
  if (id && getConversation(id)) return id;
  const conv = createConversation('Chat geral da equipe');
  setKV(CONV_KEY, conv.id);
  addMessage(conv.id, 'assistant', TEAM_GREETING);
  return conv.id;
}

/** O id do chat geral, se já existe (sem criar). */
export function teamConversationId(): number | null {
  const id = getKV<number | null>(CONV_KEY, null);
  return id && getConversation(id) ? id : null;
}

export function isTeamConversation(conversationId: number): boolean {
  return getKV<number | null>(CONV_KEY, null) === conversationId;
}

/** Uma vez por dia a sessão do modelo recomeça: a conversa não cresce para sempre. */
export function refreshTeamSession(conversationId: number, now = new Date()): void {
  const day = now.toISOString().slice(0, 10);
  if (getKV<string | null>(DAY_KEY, null) === day) return;
  setKV(DAY_KEY, day);
  setConversationSession(conversationId, null);
}

export const authorOf = (p: Pipo): MessageAuthor => ({ name: p.name, slug: p.slug, color: PIPO_COLORS[p.color], accessory: p.accessory });

/** Fala de um Pipo colorido no chat geral. */
export function postAs(p: Pipo, text: string, model: string | null = null): void {
  const conv = teamConversation();
  addMessage(conv, 'assistant', text.trim(), [], model, { author: authorOf(p) });
  emit('chat:changed', { conversationId: conv });
}

/** Fala do Pipo branco no chat geral (com botões de atalho, se houver). */
export function postAsWhite(text: string, actions: MessageAction[] = []): void {
  const conv = teamConversation();
  addMessage(conv, 'assistant', text.trim(), [], null, { actions });
  emit('chat:changed', { conversationId: conv });
}

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function findPipo(ref: unknown): Pipo {
  const k = String(ref ?? '').trim().replace(/^@/, '').toLowerCase();
  const all = listPipos();
  const p = all.find((x) => x.slug === k) ?? all.find((x) => x.name.toLowerCase() === k) ?? all.find((x) => x.slug.includes(k) || x.name.toLowerCase().includes(k));
  if (!p || !k) throw new Error(`Não existe Pipo "${String(ref ?? '')}". Veja a equipe com team_status.`);
  return p;
}

export function teamStatus(): Array<Record<string, unknown>> {
  return listPipos().map((p) => {
    const last = lastRun(p.id);
    const live = getLive(p.id);
    return {
      nome: p.name,
      slug: p.slug,
      missao: p.personality.mission,
      contratado: !!p.activeVersion,
      pausado: p.paused,
      agenda: scheduleLabel(p.id) ?? 'só quando pedem',
      agora: live.state === 'working' || live.state === 'waiting' ? `trabalhando (${live.stepLabel ?? '…'})` : 'livre',
      ultima: last ? { status: last.status, quando: last.startedAt, resumo: last.summary, erro: last.error } : null,
    };
  });
}

/** As últimas falas do chat, para quem entra sem ter visto (a sessão recomeça; os Pipos não têm sessão). */
export function recentChat(limit = 10): string {
  const id = getKV<number | null>(CONV_KEY, null);
  if (!id) return '';
  return listMessages(id)
    .slice(-limit)
    .map((m) => `${m.role === 'user' ? 'Usuário' : (m.author?.name ?? 'Pipo branco')}: ${clip(m.text.replace(/\s+/g, ' '), 320)}`)
    .join('\n');
}

/** O que o chat geral acrescenta ao prompt do Pipo branco. */
export function buildTeamPrompt(): string {
  const team = teamStatus().filter((p) => p.contratado);
  const roster = team.length
    ? team.map((p) => `- ${String(p.nome)} (@${String(p.slug)}): ${String(p.missao || 'sem missão escrita')}. Roda: ${String(p.agenda)}.${p.pausado ? ' PAUSADO.' : ''} Agora: ${String(p.agora)}.${p.ultima ? ` Última: ${String((p.ultima as { status: string }).status)}.` : ' Ainda não rodou.'}`).join('\n')
    : 'A equipe ainda não tem Pipos coloridos contratados. Para trabalho recorrente, sugira instalar um pronto na Loja (aba Equipe) ou criar um (/criarpipo).';
  const recent = recentChat();
  return [
    'CHAT GERAL DA EQUIPE: nesta conversa o usuário fala com a equipe inteira. Você, o Pipo branco, modera e responde por padrão; os Pipos coloridos entram quando o assunto é com eles. Mensagens que começam com @nome vão direto para aquele Pipo (não chegam a você).',
    `Equipe:\n${roster}`,
    `Como agir aqui:
- Conversa, dúvida geral, tarefas e agenda do usuário: responda você mesmo, com as ferramentas de sempre.
- Pedido para um Pipo (o trabalho dele com alguma variação, uma pergunta, uma mudança nele): chame talk_to_pipo com o pedido como o usuário disse. Ele interpreta e age com as ferramentas dele (roda o plano adaptado, faz na hora, muda o próprio plano, horário ou configuração). A resposta dele aparece no chat com o nome dele, então NÃO repita nem resuma o que ele disse: se ela já resolve, termine com no máximo "Feito ✓"; só acrescente algo que faltou, em uma linha.
- Só rodar o plano, sem nada a interpretar ("roda o prospector"), ou encadear Pipos (o resultado de um vira contexto do outro): assign_pipo, com wait: true para receber o resultado e passar adiante em context.
- Atividade do usuário para um Pipo ("passa a tarefa X para o prospector"): ache o id com list_tasks e chame talk_to_pipo com task_id. Ele marca como feita quando terminar.
- "Equipe, o que acham?": talk_to_pipo com cada Pipo que tem a ver (no máximo 3) e feche com uma conclusão de 2 linhas.
- Pedido que nenhum Pipo faz e que se repete: sugira instalar da Loja ou criar um com /criarpipo.
- Nunca fale no lugar de um Pipo colorido nem invente o que ele fez: pergunte a ele. team_status mostra como cada um está; delete_pipo exclui um quando o usuário pedir.`,
    recent ? `Conversa recente (falas dos Pipos e relatos de execução incluídos; a sua sessão pode ter recomeçado):\n${recent}` : null,
  ]
    .filter(Boolean)
    .join('\n');
}

/** O que um Pipo colorido precisa saber quando fala no chat geral (somado ao prompt dele). */
export const PIPO_IN_TEAM =
  'AGORA você está no CHAT GERAL da equipe: o usuário, o Pipo branco e os outros Pipos leem. A sua resposta aparece com o seu nome e a sua cor: primeira pessoa, no máximo 4 linhas. O que você rodar com run_me é relatado aqui quando terminar. Se o pedido é trabalho de outro Pipo, diga de quem é (@nome).';

/** Prompt do Pipo colorido no chat geral: a conversa recente e a mensagem para ele. */
export function pipoTeamPrompt(message: string, from = 'o usuário'): string {
  const recent = recentChat(10);
  return `${recent ? `Conversa recente no chat geral:\n${recent}\n\n` : ''}Mensagem de ${from} para você: ${message}`;
}

const MENTION = /^@([\w-]+)[,:]?\s+([\s\S]+)$/;
/** "(atividade #12)" no texto liga a conversa a uma atividade do usuário. */
export const taskRef = (text: string): number | null => {
  const m = /atividade\s*#(\d+)/i.exec(text);
  return m ? Number(m[1]) : null;
};

/** Chat geral: "@prospector …" com um Pipo só é respondido por ele mesmo. */
export function speakerFor(conversationId: number, text: string): { pipoId: number; author: MessageAuthor; prompt: string; taskId: number | null } | null {
  if (!isTeamConversation(conversationId)) return null;
  const t = text.trim();
  const m = MENTION.exec(t);
  // Mais de um Pipo citado: o Pipo branco coordena.
  if (!m || (t.match(/(^|\s)@[\w-]+/g) ?? []).length > 1) return null;
  const p = getPipo(m[1].toLowerCase());
  if (!p) return null;
  const taskId = taskRef(t);
  if (taskId) delegate(taskId, p.slug);
  return { pipoId: p.id, author: authorOf(p), prompt: pipoTeamPrompt(m[2]), taskId };
}

// ---------- Execuções pedidas pelo chat ----------

/** Execuções pedidas pelo chat geral (o relato final volta para lá) e as ligadas a uma atividade. */
const teamRuns = new Set<number>();
const taskRuns = new Map<number, number>();
const sleep = <T>(ms: number, value: T): Promise<T> => new Promise((r) => setTimeout(() => r(value), ms).unref?.());

export interface TrackedRun {
  execucao: number | null;
  na_fila: boolean;
}

/** Dispara o plano com o pedido do chat e lembra de onde veio (relato no chat geral, atividade ligada). */
export async function startTracked(p: Pipo, o: { dryRun?: boolean; request?: string | null; guidance?: string | null; files?: InputFile[]; ajustes?: Record<string, string> | null; taskId?: number | null; context?: string | null; team?: boolean }): Promise<TrackedRun> {
  if (!p.activeVersion) throw new Error(`${p.name} ainda não foi contratado (não tem plano). Termine a criação dele primeiro.`);
  const has = o.request || o.guidance || o.files?.length || o.ajustes || o.taskId || o.context;
  const input = has ? { pedido: o.request ?? null, orientacao: o.guidance ?? null, arquivos: o.files ?? [], contexto: o.context ?? null, ...(o.ajustes ? { ajustes: o.ajustes } : {}), ...(o.taskId ? { tarefa: o.taskId } : {}) } : undefined;
  const started = startRun(p.id, { dryRun: !!o.dryRun, trigger: 'chat', input });
  void started
    .then((id) => {
      if (!id) return;
      if (o.team) teamRuns.add(id);
      if (o.taskId && !o.dryRun) taskRuns.set(id, o.taskId);
    })
    .catch(() => undefined);
  // Com a fila cheia (ou ele ocupado), a execução demora a começar: o chat não fica esperando.
  const runId = await Promise.race([started, sleep(4000, undefined)]);
  if (o.taskId) delegate(o.taskId, p.slug);
  return { execucao: runId ?? null, na_fila: runId === undefined };
}

export interface AssignResult extends Partial<TrackedRun> {
  pegou: boolean;
  terminou?: boolean;
  status?: string;
  resumo?: string | null;
  metricas?: Record<string, number>;
  erro?: string | null;
  saidas?: string;
  aviso?: string;
}

/** Um Pipo pega uma tarefa pelo chat geral: roda o plano dele com o pedido como entrada. */
export async function assignPipo(o: { pipo: Pipo; request: string; guidance?: string | null; files?: InputFile[]; ajustes?: Record<string, string> | null; context?: string | null; taskId?: number | null; wait?: boolean; dryRun?: boolean; waitMs?: number }): Promise<AssignResult> {
  const { pipo: p } = o;
  const r = await startTracked(p, { ...o, team: true });
  postAs(p, r.na_fila ? 'Peguei. Estou terminando outra coisa; começo em seguida e aviso aqui.' : `Peguei${o.dryRun ? ' (ensaio, nada sai da máquina)' : ''}. Aviso aqui quando terminar.`);
  if (!o.wait || !r.execucao) return { pegou: true, ...r };
  const done = await Promise.race([runDone(r.execucao), sleep(o.waitMs ?? 8 * 60_000, null)]);
  if (!done) return { pegou: true, ...r, terminou: false, aviso: 'Ainda está rodando; ele avisa no chat quando terminar.' };
  return { pegou: true, ...r, terminou: true, status: done.status, resumo: done.summary, metricas: done.metrics, erro: done.error, saidas: clip(JSON.stringify(runOutputs(p.slug, r.execucao)), 6000) };
}

const RUN_NOW = /^@([\w-]+)[,:]?\s+(roda|rodar|rode|executa|executar|run|ensaia|ensaiar|ensaio|testa|testar)(\s+agora)?[.!]*$/i;

/** "@prospector roda" e "@prospector ensaia" no chat geral: sem esperar o modelo. */
export async function quickReply(conversationId: number, text: string): Promise<boolean> {
  if (!isTeamConversation(conversationId)) return false;
  const m = RUN_NOW.exec(text.trim());
  const p = m ? getPipo(m[1].toLowerCase()) : null;
  if (!m || !p?.activeVersion) return false;
  const dry = /^(ensai|test)/i.test(m[2]);
  try {
    const r = await startTracked(p, { dryRun: dry, team: true });
    postAs(p, r.na_fila ? 'Estou terminando outra execução; começo em seguida e aviso aqui.' : dry ? 'Ensaiando agora (modo seco, nada sai da máquina). Aviso aqui quando terminar.' : 'Começando agora. Aviso aqui quando terminar.');
  } catch (e) {
    postAs(p, `Não consegui começar: ${e instanceof Error ? e.message : String(e)}`);
  }
  return true;
}

// ---------- Atividades passadas para um Pipo ----------

export function delegations(): Record<string, string> {
  const all = getKV<Record<string, string>>(DELEGATIONS_KEY, {});
  // Só as atividades que ainda estão abertas.
  return Object.fromEntries(Object.entries(all).filter(([id]) => getTask(Number(id))?.status !== 'done' && getTask(Number(id))));
}

export function delegate(taskId: number, slug: string | null): void {
  const all = getKV<Record<string, string>>(DELEGATIONS_KEY, {});
  if (slug) all[String(taskId)] = slug;
  else delete all[String(taskId)];
  setKV(DELEGATIONS_KEY, all);
  tasksChanged();
}

/** Relato de uma execução no chat geral: sempre que foi pedida ali, quando falha ou quando produziu algo. */
export function reportRun(run: PipoRun): boolean {
  const fromTeam = teamRuns.delete(run.id);
  const taskId = taskRuns.get(run.id) ?? null;
  taskRuns.delete(run.id);
  const p = getPipo(run.pipoId);
  // Atividade ligada: execução que terminou bem marca a atividade como feita.
  let doneTask: string | null = null;
  if (taskId && run.status === 'done' && !run.dryRun) {
    const t = getTask(taskId);
    if (t && t.status !== 'done') {
      completeTask(taskId, true);
      doneTask = t.title;
    }
    delegate(taskId, null);
  }
  if (run.dryRun && !fromTeam) return false;
  const produced = Object.values(run.metrics).some((v) => v > 0);
  if (!fromTeam && !doneTask && run.status !== 'failed' && !produced) return false;
  if (!p) return false;
  const summary = (run.summary ?? '').replace(new RegExp(`^${p.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:\\s*`), '');
  const head = run.dryRun ? 'Ensaio terminado (nada saiu da máquina).' : 'Terminei.';
  const text =
    run.status === 'done'
      ? `${head} ${summary.charAt(0).toUpperCase()}${summary.slice(1)}${doneTask ? ` Marquei a atividade "${doneTask}" como feita.` : ''}`
      : run.status === 'cancelled'
        ? 'Parei: a execução foi cancelada.'
        : `Não consegui terminar${run.dryRun ? ' o ensaio' : ''}: ${run.error ?? 'deu erro'}`;
  postAs(p, text);
  return true;
}
