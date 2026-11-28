// Contrato de IPC tipado. Main implementa `InvokeHandlers`; o renderer chama via `window.pipo.invoke`.
import type { DashData, DashRange, PipoDash, PipoDashConfig } from './dashboard';
import type { HolidayPrefs } from './holidays';
import type { PipoImprovement } from './improve';
import type { DraftInfo, Pipo, PipoLive, PipoMemoryRule, PipoModel, PipoPlaybook, PipoRun, PipoRunStep, PipoSummary, PipoTrigger, PipoVersion } from './pipos';
import type { ActivityInfo, CheckResult, LocalModelConfig, OwnReport } from './decide';
import type { ClaudeScanMode, ClaudeScanState, StoreConfig, StoreItem, TeamFact } from './team';
import type { ActionInput, ActionPatch, Goal, GoalInput, GoalPatch } from './trail';
import type {
  ActivityBlock,
  DayKind,
  DayStatus,
  StripeIncome,
  AgentEvent,
  Attachment,
  Bootstrap,
  CalendarEvent,
  Card,
  ChatMessage,
  ClaudeStatus,
  Client,
  Conversation,
  CurrentActivity,
  DayReview,
  DayStats,
  IngestProgress,
  IntegrationInfo,
  MascotState,
  MoodInfo,
  NowPlaying,
  ParsedCapture,
  Profile,
  Settings,
  StreakInfo,
  Task,
  TaskFilter,
  TaskInput,
  TaskPatch,
  Toast,
  UnlockableAccessory,
  WeeklySummary,
} from './types';

export interface InvokeHandlers {
  'app:bootstrap': () => Bootstrap;
  'app:quit': () => void;
  'app:openExternal': (url: string) => void;
  'app:openTerminal': () => void;
  'app:openSystemPrefs': (pane: 'accessibility' | 'screen') => void;
  'app:pickFile': (kind: 'audio' | 'any') => string | null;
  'app:exportData': () => string | null;
  'app:wipeData': () => void;
  'app:macPermissions': () => { accessibility: boolean; screen: boolean };
  'app:askMic': () => boolean;

  'window:setInteractive': (interactive: boolean) => void;
  /** Traz o notch à frente. `focusIfIdle`: pega o teclado só se ninguém estiver digitando. */
  'window:show': (opts: { focusIfIdle: boolean }) => void;
  'window:setExpanded': (expanded: boolean) => void;
  /** Liga ou desliga o modo miniatura (mesmo efeito do atalho e do menu da bandeja). */
  'window:setMini': (on: boolean) => void;

  'profile:get': () => Profile | null;
  'profile:save': (profile: Profile) => Profile;
  'profile:resetOnboarding': () => void;

  'settings:get': () => Settings;
  'settings:patch': (patch: Partial<Settings>) => Settings;


  'clients:list': () => Client[];
  'clients:save': (clients: Array<Omit<Client, 'id'> & { id?: number }>) => Client[];

  'tasks:list': (filter: TaskFilter) => Task[];
  'tasks:all': () => Task[];
  'tasks:create': (input: TaskInput) => Task;
  'tasks:update': (id: number, patch: TaskPatch) => Task;
  'tasks:complete': (id: number, done: boolean) => Task;
  'tasks:delete': (id: number) => void;
  'tasks:reorder': (ids: number[]) => void;
  'tasks:snooze': (id: number) => Task;
  'tasks:parse': (text: string) => ParsedCapture;
  'subtasks:add': (taskId: number, titles: string[]) => Task;
  'subtasks:toggle': (subtaskId: number, done: boolean) => Task;
  'subtasks:delete': (subtaskId: number) => Task;


  'stats:today': () => DayStats;
  'stats:dayReview': (date?: string) => DayReview;
  'stats:weekly': () => WeeklySummary;
  'activity:current': () => CurrentActivity | null;
  'activity:blocks': (from: string, to: string) => ActivityBlock[];
  'activity:classify': (assignments: Array<{ blockId: number; clientId: number | null }>) => void;
  'activity:exportCsv': (from: string, to: string) => string | null;
  'activity:deleteRange': (from: string, to: string) => number;

  'cards:respond': (cardId: string, buttonId: string) => void;
  'cards:respondBatch': (cardId: string, decisions: Array<{ index: number; keep: boolean; detail?: string }>) => void;
  'toasts:undo': (toastId: string) => void;

  'mood:get': () => MoodInfo;
  'streak:get': () => StreakInfo;
  'streak:equip': (equipped: UnlockableAccessory[]) => StreakInfo;

  'claude:status': (recheck: boolean) => ClaudeStatus;
  'agent:send': (opts: { conversationId: number | null; text: string; attachmentIds?: number[]; thinkMore?: boolean }) => { conversationId: number };
  'agent:cancel': (conversationId: number) => void;
  'agent:conversations': () => Conversation[];
  'agent:messages': (conversationId: number) => ChatMessage[];
  'agent:newConversation': () => Conversation;
  'agent:getProvider': () => { provider: 'claude-code' | 'anthropic-api'; hasKey: boolean };
  'agent:setProvider': (opts: { provider: 'claude-code' | 'anthropic-api'; apiKey?: string }) => void;

  'capture:submit': (opts: { text: string; source: 'manual' | 'voice' | 'clipboard' }) => Task | null;
  'capture:clipboardToTask': (text: string) => Task | null;

  'files:ingest': (paths: string[]) => Attachment[];
  'files:ingestBuffer': (file: { name: string; mime: string; data: ArrayBuffer }) => Attachment;

  'integrations:list': () => IntegrationInfo[];
  'integrations:connect': (provider: 'google' | 'spotify') => IntegrationInfo;
  'integrations:disconnect': (provider: 'google' | 'spotify' | 'stripe') => IntegrationInfo;
  'integrations:setGoogleClient': (cfg: { clientId: string; clientSecret: string }) => void;
  'integrations:setSpotifyClient': (cfg: { clientId: string }) => void;
  'calendar:upcoming': () => CalendarEvent[];
  'music:toggle': () => NowPlaying | null;
  'music:nowPlaying': () => NowPlaying | null;

  'debug:simulate': (what: 'meeting' | 'reminder' | 'deadline' | 'goal' | 'pattern' | 'unlock' | 'seed4weeks' | 'absence' | 'vacationBack') => void;
  'dash:open': (tab?: string | null) => void;
  /** Abre o Pipo em tela cheia (janela normal), já numa aba se pedir. */
  'app:openWindow': (tab?: string | null) => void;
  'dash:data': (range: DashRange) => DashData;
  'dash:exportCsv': (name: string, csv: string) => string | null;
  'dash:exportPdf': (name: string) => string | null;
  'dash:ask': (question: string, range: DashRange) => string;
  'dash:pipo': (pipoId: number, range: DashRange) => PipoDash | null;
  'dash:setPipoConfig': (pipoId: number, config: PipoDashConfig) => PipoDashConfig;
  /** Abre um arquivo ou link que uma execução produziu (só o que está na galeria dela). */
  'dash:openPipoOutput': (pipoId: number, runId: number, target: string) => boolean;
  /** Mostra uma execução no notch (aba Equipe). */
  'dash:openPipoRun': (pipoId: number, runId: number) => void;
  'stripe:connect': (key: string) => string;
  'stripe:income': () => StripeIncome | null;
  'days:list': (start: string, end: string) => DayStatus[];
  'days:set': (date: string, kind: DayKind, opts?: { minutes?: number | null; note?: string | null }) => DayStatus;
  'days:clear': (date: string) => void;
  'days:setRange': (start: string, end: string, kind: DayKind, note?: string | null) => number;
  'days:clearRange': (start: string, end: string) => number;
  'days:holidayPrefs': () => HolidayPrefs;
  'days:setHolidayPrefs': (p: HolidayPrefs) => HolidayPrefs;
  'goals:list': () => Goal[];
  'goals:create': (input: GoalInput) => Goal;
  'goals:update': (id: number, patch: GoalPatch) => Goal;
  'goals:delete': (id: number) => void;
  'goals:addAction': (goalId: number, input: ActionInput) => Goal;
  'goals:updateAction': (actionId: number, patch: ActionPatch) => Goal;
  'goals:deleteAction': (actionId: number) => Goal;
  'goals:setDone': (actionId: number, done: boolean) => Goal;
  /** Nova ordem das ações pendentes (ids). */
  'goals:reorder': (goalId: number, ids: number[]) => Goal;
  'goals:renameStage': (goalId: number, from: string, to: string) => Goal;
  /** Atividades do passo `decide`, com quantos exemplos cada uma tem e se há modelo local ligado. */
  'decide:activities': () => ActivityInfo[];
  /** Liga o modelo local de uma atividade (só se passar na conferência) ou desliga com null. */
  'decide:setLocal': (activity: string, cfg: LocalModelConfig | null) => CheckResult | null;
  /** Treina o modelo local do Pipo para a atividade e faz a prova; só liga se passar. */
  'decide:trainOwn': (activity: string) => OwnReport;
  'decide:removeOwn': (activity: string) => void;
  /** Importa exemplos já com resposta (um JSON por linha). Sem caminho, abre a janela de escolher arquivo. */
  'decide:import': (activity: string, path?: string | null) => number;
  /** Salva os exemplos da atividade no formato de treino do Laya. Devolve o caminho. */
  'decide:export': (activity: string) => string | null;
  'pipos:list': () => PipoSummary[];
  'pipos:get': (id: number) => { pipo: Pipo; versions: PipoVersion[]; triggers: PipoTrigger[]; runs: PipoRun[]; memory: PipoMemoryRule[]; secrets: string[] } | null;
  'pipos:create': (p: { name: string; color: Pipo['color']; accessory?: Pipo['accessory']; personality: Pipo['personality']; model?: Pipo['model']; effort?: Pipo['effort']; runOnDaysOff?: boolean }) => Pipo;
  'pipos:update': (id: number, patch: Partial<Pick<Pipo, 'name' | 'color' | 'accessory' | 'personality' | 'model' | 'effort' | 'paused' | 'runOnDaysOff'>>) => Pipo;
  'pipos:delete': (id: number) => void;
  'pipos:setSecret': (id: number, name: string, value: string | null) => string[];
  'pipos:run': (id: number, opts?: { dryRun?: boolean; trigger?: string; input?: unknown }) => { runId: number | null };
  'pipos:cancel': (runId: number) => boolean;
  'pipos:runDetail': (runId: number) => { run: PipoRun; steps: PipoRunStep[] } | null;
  'pipos:runs': (id: number) => PipoRun[];
  'pipos:saveVersion': (id: number, playbook: PipoPlaybook, changelog: string) => PipoVersion;
  'pipos:startDraft': (opts: { editSlug?: string; fromModelId?: number; fresh?: boolean; greet?: boolean }) => { conversationId: number; draftId: number; resumed: boolean; name: string | null };
  'pipos:draftFor': (conversationId: number) => DraftInfo | null;
  'pipos:submitSecret': (cardId: string, value: string) => { ok: boolean; error: string | null };
  'pipos:saveModel': (id: number) => PipoModel;
  'pipos:models': () => PipoModel[];
  /** Pipo que se aprimora: últimos estudos, se estuda sozinho e se tem algum estudo rodando. */
  'pipos:improvements': (pipoId: number) => { list: PipoImprovement[]; auto: boolean; busy: boolean };
  'pipos:improve': (pipoId: number) => void;
  'pipos:decideImprovement': (id: number, decision: 'apply' | 'reject') => PipoImprovement;
  'pipos:setAutoImprove': (pipoId: number, on: boolean) => void;
  'pipos:deleteModel': (id: number) => void;
  'pipos:exportFile': (id: number) => string | null;
  'pipos:importFile': (path?: string | null) => { modelId: number; name: string; secrets: string[] } | null;
  'pipos:chat': (pipoId: number) => { conversationId: number };
  'pipos:chatOwner': (conversationId: number) => { id: number; name: string; slug: string; color: string; accessory: Pipo['accessory'] } | null;
  'pipos:deleteMemory': (id: number) => void;
  'pipos:addMemory': (pipoId: number, rule: string) => void;
  'pipos:updateMemory': (id: number, rule: string) => void;
  'pipos:events': (pipoId: number) => Array<{ id: number; type: 'email_label' | 'folder' | 'meeting_end' | 'webhook'; label: string; lastFiredAt: string | null }>;
  'pipos:links': () => Array<{ from: number; to: number; kind: 'after' | 'handoff'; delayMin: number }>;
  'pipos:link': (fromId: number, toId: number, delayMin: number) => void;
  'pipos:unlink': (fromId: number, toId: number) => void;
  'pipos:wouldCycle': (fromId: number, toId: number) => boolean;
  /** Abre a janela do navegador do Pipo (a sessão em que ele usa os sites) para o usuário entrar com a senha dele. */
  'pipos:openBrowser': (id: number) => boolean;
  /** Chat geral da equipe (uma conversa só, criada na primeira vez). */
  'team:chat': () => { conversationId: number };
  /** O id do chat geral, se já existe (sem criar). */
  'team:id': () => number | null;
  /** Atividades passadas para um Pipo: {id da atividade: @nome}. */
  'team:delegations': () => Record<string, string>;
  /** Sugestões a partir do Claude (ler os pedidos ao Claude Code uma vez por dia). */
  'team:scanState': () => ClaudeScanState;
  'team:setScan': (mode: ClaudeScanMode) => ClaudeScanState;
  'team:scanNow': () => ClaudeScanState;
  /** Memória da equipe: o que todos os Pipos sabem sobre o usuário e o negócio. */
  'team:facts': () => TeamFact[];
  'team:addFact': (text: string) => TeamFact[];
  'team:deleteFact': (id: number) => TeamFact[];
  /** Loja de Pipos prontos. */
  'store:list': () => StoreItem[];
  'store:install': (id: string, values: Record<string, string>) => { pipoId: number; slug: string };
  /** Configuração de um Pipo que veio da loja (null se não veio). */
  'store:config': (pipoId: number) => StoreConfig | null;
  'store:saveConfig': (pipoId: number, values: Record<string, string>) => StoreConfig;
}

export type InvokeChannel = keyof InvokeHandlers;
export type InvokeArgs<K extends InvokeChannel> = Parameters<InvokeHandlers[K]>;
export type InvokeResult<K extends InvokeChannel> = ReturnType<InvokeHandlers[K]>;

/** Eventos main → renderer. */
export interface MainEvents {
  'card:show': Card;
  'card:dismiss': { id: string };
  'toast:show': Toast;
  'mascot:react': { state: MascotState; ms: number };
  'mascot:say': { text: string; ms: number };
  'agent:event': AgentEvent;
  'agent:confirmAction': Card;
  'stats:changed': DayStats;
  'tasks:changed': null;
  'mood:changed': MoodInfo;
  'streak:changed': StreakInfo;
  'claude:status': ClaudeStatus;
  'integrations:changed': IntegrationInfo[];
  'music:nowPlaying': NowPlaying | null;
  'files:progress': IngestProgress;
  'goals:changed': Goal[];
  /** O processo principal pede ao modelo de leitura (na janela do notch) os vetores de uns textos. */
  'embed:request': { id: string; texts: string[] };
  /** O principal pede à janela do notch para "assistir" um vídeo anexado: quadros e, se der, a fala. */
  'media:request': { id: string; url: string; frames: number; audio: boolean; audioMaxSec: number };
  /** Andamento da leitura de um vídeo anexado (para o chip do arquivo no chat). */
  'media:status': MediaStatus;
  'ui:navigate': { tab: 'home' | 'trail' | 'tasks' | 'chat' | 'add' | 'settings' | 'review'; expand: boolean; capture?: boolean; voice?: boolean; purpose?: 'meeting'; weekly?: boolean };
  'ui:toggle': null;
  'ui:collapse': null;
  'ui:paused': boolean;
  'ui:mini': boolean;
  'ui:openDebug': null;
  'clipboard:candidate': { text: string };
  'activity:current': CurrentActivity | null;
  'meeting:active': boolean;
  'sfx:play': SfxName;
  /** Abre o chat e envia uma mensagem (ex.: "Planejar meu dia" a partir de um card). */
  'chat:send': { text: string };
  'day:today': DayStatus | null;
  'dash:tab': string;
  'stripe:income': StripeIncome | null;
  'stripe:payment': { amount: number; currency: string; description: string | null };
  'pipos:changed': PipoSummary[];
  'pipos:live': PipoLive;
  'pipos:runUpdate': { run: PipoRun; steps: PipoRunStep[] };
  'pipos:handoff': { fromPipoId: number; toPipoId: number };
  'pipos:draft': DraftInfo;
  'pipos:hired': { pipoId: number; version: number };
  /** Um estudo de aprimoramento começou, terminou ou foi decidido. */
  'pipos:improvement': { pipoId: number };
  /** Mensagens novas numa conversa que não vieram do agente (ex.: contratado pelo botão do card). */
  'chat:changed': { conversationId: number };
  'ui:openPipoRun': { pipoId: number; runId: number };
  /** Janela em tela cheia: vai para uma aba (ex.: clique numa notificação). */
  'app:navigate': { tab: string };
}

export interface MediaStatus {
  attachmentId: number;
  stage: 'quadros' | 'fala' | 'pronto' | 'erro';
  percent: number;
  done: boolean;
  error?: string;
}

export type MainEventName = keyof MainEvents;

export type SfxName = 'pop' | 'chime' | 'alert' | 'gulp' | 'boing' | 'tick';

/** Eventos renderer → main (fire-and-forget). */
export interface RendererEvents {
  'ui:ready': null;
  'ui:expandedChanged': boolean;
  'embed:result': { id: string; vectors?: Float32Array[]; error?: string };
  'media:progress': { id: string; stage: 'quadros' | 'fala'; percent: number };
  'media:result': { id: string; duration?: number; width?: number; height?: number; frames?: Array<{ t: number; data: ArrayBuffer }>; transcript?: string | null; noAudio?: string | null; error?: string };
}

export interface PipoBridge {
  invoke<K extends InvokeChannel>(channel: K, ...args: InvokeArgs<K>): Promise<Awaited<InvokeResult<K>>>;
  on<K extends MainEventName>(event: K, cb: (payload: MainEvents[K]) => void): () => void;
  send<K extends keyof RendererEvents>(event: K, payload: RendererEvents[K]): void;
  /** Caminho absoluto de um File arrastado (Electron webUtils). */
  pathForFile(file: File): string;
}
