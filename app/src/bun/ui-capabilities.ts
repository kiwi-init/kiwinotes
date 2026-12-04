import { type NoteModel, noteModelSaved, readNoteModel, writeNoteModel } from "../agent/note-model.ts";
import { lstatSync, realpathSync, statSync } from "node:fs";
import path from "node:path";

import { isSpellingLanguage, isSpellingWord, NO_SPELLING, spellingResult, type SpellingResult } from "../shared/spelling.ts";
// As capacidades do contrato 1.0.0 (src/shared/ui-contract.ts): o único jeito de uma UI do AppEngine pedir algo ao
// main (T1192). Cada handler valida os argumentos e responde `E_BAD_ARGS` quando eles não servem. Nada genérico: não
// há "rodar comando" nem "ler arquivo qualquer".

import type { AppAbout, DictionaryTerm, HistoryEntry, HistoryPage, HubSection, Snippet, UiAppearance, UiStatus, UpdatesView,
} from "../shared/ui-contract.ts";
import { AGENT_ASK_ORIGINS, type AgentAskOrigin, CLIPBOARD_MAX_CHARS, UI_CAPABILITIES, type UiCapabilities, type UiCapability,
} from "../shared/ui-contract.ts";
import { aliasWarnings, aliasWarningText } from "../store/aliasCheck.ts";
import { MAX_TERMS, sanitizeTerms } from "../store/dictionary.ts";
import { sanitizeSnippets } from "../store/snippets.ts";
import { NOTE_WIDTH } from "../shared/note-width.ts";
import { ONBOARDING_STEPS } from "../shared/agent-onboarding.ts";
import {
  CAT_VOICE_PROVIDERS,
  ELEVENLABS_MODELS,
  type ElevenLabsReason,
  isCatVoiceProvider,
  isElevenLabsKeyShape,
  isElevenLabsModel,
  isElevenLabsReason,
  isElevenLabsVoiceId,
} from "../shared/elevenlabs.ts";
import { type GoogleTtsReason, type GoogleTtsVoice, isGoogleTtsKeyShape, isGoogleTtsReason, isGoogleTtsVoice } from "../shared/google-tts.ts";
import { isCatColorChoice } from "../shared/kiwicat-colors.ts";
import { catSize, isCatPosition, isCatSize } from "../shared/kiwicat-place.ts";
import { type CatVoiceId, isCatVoiceId } from "../shared/cat-voices.ts";
import { isCustomRoutineId, isRoutineKind, isRoutineTime, ROUTINE_KINDS, routineFolder } from "../shared/agent-routines.ts";
import { type AppSettings, ISLAND_APPEARANCES, ISLAND_DICTATIONS, ISLAND_KIWI_FORMS, isIslandAppearance, isIslandDictation, isIslandKiwiForm, MAX_PINNED, type SettingsPatch,
} from "../store/settings.ts";
import { filePath, folderPath, notePath, VaultError } from "../notes/paths.ts";
import type { CalendarCreate, CalendarDelete, CalendarDuplicate, CalendarUndo, CalendarUpdate } from "../shared/calendar.ts";
import { DEFAULT_CLOCK, type SystemClock } from "../shared/system-clock.ts";
import type { LoginItem } from "./login-item.ts";
import type { MdDefault } from "./md-default.ts";
import { isTrayIconId, TRAY_ICONS } from "../shared/tray-icons.ts";
import { CalendarError, calendarService, type CalendarToday, type CalendarVault } from "./calendar.ts";
import { type AttachmentData, type Attachments, attachmentsFolder,
} from "../notes/attachments.ts";
import { openMode } from "../shared/attachments.ts";
import { looksLikeText, mayBeText, openTarget, type OpenTarget } from "../shared/file-view.ts";
import type { FileContent } from "../notes/vault.ts";
import { RemoteImageError } from "../notes/remote-image.ts";
import { type AudioInputs, isMicrophoneChoice } from "../shared/microphone.ts";
import { attachmentHits, type OcrIndex } from "../notes/ocr.ts";
import type { TextIndex } from "../notes/text-index.ts";
import type { SemanticIndex } from "../notes/semantic/index.ts";
import type { SemanticEngine } from "../notes/semantic/engine.ts";
import { semanticQueryText } from "../shared/query.ts";
import type { CatVoiceStatus, ElevenLabsStatus, GoogleTtsStatus, PreciseStatus, ProjectCandidate, ProjectSearchView, SemanticStatus } from "../shared/ui-contract.ts";
import { isSetupPermission, type SetupModel, type SetupPermission, type SetupStatus } from "../shared/first-run.ts";
import { modelBytes } from "../notes/semantic/model.ts";
import { WHISPER_SMALL } from "./precise-dictation.ts";
import { checkShortcutsPatch, isNotesShortcut } from "../shared/shortcuts.ts";
import { type ExternalMoves, followPinned, type NoteMeta, type Vault,
} from "../notes/vault.ts";
import type { NoteVersions } from "../notes/versions.ts";
import { ExportError, type NoteExporter } from "../notes/export.ts";
import { checkAppearancePatch } from "../shared/appearance.ts";
import { MAX_SAVED_SEARCHES, sanitizeSavedSearches } from "../shared/query.ts";
import type { NotesFolders } from "../notes/folders-workspace.ts";
import { findProjects, searchPlaces } from "../notes/project-finder.ts";
import { type ProjectInfo, checkMark, followProjects, freeFolderName, layoutProblem, mainNoteFor, mapProjects, outsideNote, projectInfo, ProjectsFile, projectStatus } from "../notes/projects.ts";
import { MEETINGS_FOLDER } from "../notes/meetings.ts";
import { folderCapabilities } from "./folder-capabilities.ts";
import type { MeetingNotes } from "../notes/meetings.ts";
import type { ToNoteResult } from "../notes/fromDictation.ts";
import { checkMeetingSettingsPatch, NOT_RECORDING } from "../shared/meetings.ts";
import { listMeetings, type MeetingHost, MeetingHostError } from "./meetings.ts";
import { homeToday, type HomeNotes, type HomeSources } from "./home.ts";
import { homePending } from "./home-pending.ts";
import { homeWeek } from "./home-week.ts";
import { type AgentService, AgentServiceError } from "../agent/service.ts";
import { ACTIVITY_LIST_MAX } from "../agent/activity.ts";
import { AGENT_KINDS, isAgentKind, type AgentKind } from "../agent/kinds.ts";
import { isAgentChoice } from "../store/settings.ts";
import { type AppLocale, appLocale, isLanguageSetting, type LanguageSetting, translate } from "../shared/i18n/index.ts";
import type { IntroLayout } from "../shared/intro-layout.ts";
import type { OpenedFiles } from "../notes/opened.ts";
import { validMcpName } from "../shared/terminal-mcp.ts";

/** O que as capacidades usam do app. Nos testes, tudo de mentira. */
export interface CapabilityDeps {
  notesFolders?: NotesFolders;
  /**
   * A pasta das reuniões neste cofre, que não pode ser projeto (spec #9874). Sem ela, `Reuniões` (o cofre interno);
   * `null`: uma pasta de notas escolhida pela pessoa, que não tem pasta de reuniões.
   */
  meetingsFolder?: string | null;
  /**
   * As notas onde as reuniões são gravadas (a pasta interna), para a tela de Início (T15847) quando a pasta aberta é
   * outra. Sem ele, as da própria pasta.
   */
  meetingsVault?(): Promise<HomeNotes>;
  chooseNotesFolder?(): Promise<string | null>;
  dictionary: { load(): Promise<DictionaryTerm[]>; save(terms: DictionaryTerm[]): Promise<DictionaryTerm[]>;
  };
  snippets: { load(): Promise<Snippet[]>; save(snippets: Snippet[]): Promise<Snippet[]>;
  };
  retryDictation?(id:string):Promise<HistoryEntry>;
  history: {
    search(params: { query?: string; limit?: number; before?: string;
    }): Promise<HistoryPage>;
    delete(id: string): Promise<boolean>;
    get(id: string): Promise<HistoryEntry | null>;
  };
  /** O ditado vira nota (T1320): uma por vez, sem duplicar. */
  meetingNotes?: Pick<MeetingNotes, "speakers" | "renameSpeaker" | "saveEdit">;
  dictationNotes: {
    toNew(text: string, at: Date, id: string): Promise<ToNoteResult>;
    append(path: string, text: string, at: Date, id: string,
    ): Promise<ToNoteResult>;
  };
  /** As Configurações (T1499). */
  /** O `save` mescla a Aparência dada com a que está gravada, uma gravação por vez. */
  settings: {
    load(): Promise<AppSettings>;
    save(patch: SettingsPatch): Promise<AppSettings>;
    /**
     * Ler, decidir e gravar na mesma fila (T2639). Sem ele (stubs de teste), as fixadas caem no `load` + `save`, que
     * podem se atropelar.
     */
    update?(change: (current: AppSettings) => SettingsPatch | null,
    ): Promise<AppSettings>;
  };
  /** O helper passa a vigiar o atalho novo (T1499). */
  settingsChanged?(settings: AppSettings): void;
  /** Os projetos desta pasta de notas mudaram (spec #9847): vira o evento `projects.changed`. */
  projectsChanged?(): void;
  /** Com várias pastas de notas: o mesmo aviso, com a pasta (o `folderId` do evento). */
  projectsChangedIn?(folderId: string): void;
  /** O STT e a limpeza passam a usar o dicionário e os snippets novos já no próximo ditado. */
  dictionaryChanged?(terms: DictionaryTerm[]): void;
  snippetsChanged?(snippets: Snippet[]): void;
  clipboardWrite(text: string): void;
  clipboardRead?(): string | null;
  spelling?(word: string, language?: string): SpellingResult | Promise<SpellingResult>;
  /** A seção pedida para o hub que ainda vai abrir (T2121): devolve e esquece. Sem ela, null. */
  hubSection?(): { section: HubSection; path?: string } | null;
  /**
   * Traz o hub para a frente nas Notas, com este arquivo do cofre aberto (o clique no balão do gato, spec #17683). Sem
   * isto (o headless, os testes), o `notes.openPath` só confere o caminho.
   */
  openInNotes?(path: string): void;
  /** A intro avisou que terminou (T2308): o hub segue. */
  introDone?(): void;
  /** Onde o hub vai aparecer, para a moldura da intro (T16769). */
  introLayout?(): IntroLayout | null;
  /**
   * A seção Sobre (T2386): a versão do app, o canal e as atualizações. Sem isto (o headless, os testes), o `app.about`
   * diz "dev" e as atualizações respondem `off`, sem ir à rede.
   */
  /**
   * As línguas do macOS (spec #28171), para o Automático do idioma do app. Sem isto (os testes), nenhuma, e o Automático
   * fica em português.
   */
  systemLanguages?(): readonly string[];
  /** A hora e a semana do macOS (1.116.0, T34771). Sem isto (os testes), 24 h e a segunda. */
  systemClock?(): SystemClock;
  /** O vidro do helper (1.124.0, spec #33). Sem isto (os testes, o headless), sem vidro. */
  glass?(): boolean;
  /** O "hoje" do Calendário, `AAAA-MM-DD`. Sem isto (o app), o relógio; o headless fixa com `KIWI_TODAY` (T35893). */
  calendarToday?: CalendarToday;
  /**
   * "Abrir ao iniciar a sessão" (1.121.0, T36876): o item de início do macOS. No app, o `SMAppService.mainApp` pela dylib;
   * no headless e nos builds dos agentes, um falso. Sem isto (testes), `unavailable` e nada a ligar.
   */
  loginItem?: LoginItem | Promise<LoginItem>;
  /** "Abrir .md no Kiwi Notes" (T1338): o app padrão de Markdown, ou a promessa dele (a dylib carrega depois). */
  mdDefault?: MdDefault | Promise<MdDefault>;
  /**
   * Os arquivos abertos pelo Finder (1.127.0, spec #1141 A): a lista e os avulsos. Sem isto (testes), a lista vazia.
   * Só as janelas a usam: o leitor do agente não tem as `opened.*` (D1, o avulso fica fora do agente).
   */
  opened?: OpenedFiles;
  /** O idioma do app mudou (1.104.0): o `app.localeChanged` para todas as janelas. Sem isto (testes), nada. */
  localeChanged?(locale: AppLocale): void;
  /** "Salvar diagnóstico" (T5350). Sem isto (testes), o `diagnostics.save` dá E_NO_DIAGNOSTICS. */
  diagnostics?: { save(): Promise<{ path: string; bytes: number }> };
  /** Um quadro travado que a tela contou (spec #12918): vai para o log local. Sem isto (testes), só responde. */
  slowFrame?(where: string, ms: number): void;
  about?: {
    info(): Omit<AppAbout, "updates">;
    view(): UpdatesView;
    check(): Promise<UpdatesView>;
    apply(): Promise<UpdatesView>;
    /** "Buscar atualizações" mudou (T25110): a faixa do Sobre passa a desligada, ou volta, sem nenhum GET. */
    checkUpdatesChanged?(on: boolean): void;
  };
  /**
   * A aparência (spec #25011): a UI de cada janela, a faixa "Nova aparência pronta" e o "Voltar à anterior". O
   * `status` e o `reload` daqui são os de fora de uma janela (o headless); cada janela do app troca os dois pelos do
   * engine dela (windows.ts). Sem isto (testes), a UI de fábrica e nada a trocar.
   */
  appearance?: {
    status(): UiStatus;
    reload(): UiStatus | Promise<UiStatus>;
    about(): UiAppearance;
    revert(): Promise<UiAppearance>;
  };
  /** O vault das notas (T1316). Aberto na 1ª chamada: o ~/KiwiNotes só nasce quando alguém usa as notas. */
  notes: Pick<
    Vault,
    | "open" | "list" | "get" | "save" | "create" | "rename" | "renameHeading" | "renameTag" | "linkWarnings" | "delete" | "search" | "backlinks" | "resolve"
    | "moveNote" | "duplicate" | "restore" | "locate" | "createFolder" | "moveFolder" | "deleteFolder"
    | "onExternalMoves" | "existing" | "tags" | "templates" | "notesContaining" | "onOtherFiles" | "root"
    | "daily" | "createFromLink" | "unlinkedMentions" | "linkMentions" | "trashList" | "trashEmpty" | "locateFile" | "embed"
    | "getCanvas" | "saveCanvas" | "createCanvas" | "renameCanvas" | "readFile" | "saveFile" | "createFile" | "deleteFile" | "renameFile"
    | "freeNotePath"
  > &
    // O inode de cada nota (spec #9874): sem ele (os vaults de mentira), o projeto só segue o que o watcher viu. Sem o
    // `folderList` (spec #12918), o `notes.folders` tira as pastas do `list()`. Sem o `saveFileBytes` (T21107), a planilha e o docx (T21152) não gravam.
    // Sem a lixeira do Kiwi (T558), o `notes.kiwiTrash*` dá E_NO_TRASH.
    Partial<Pick<Vault, "noteInodes" | "noteMetas" | "folderList" | "filesIn" | "filesMatching" | "resolveFiles" | "saveFileBytes" | "otherFiles" | "fileInfo" | "kiwiTrash" | "kiwiUntrash" | "kiwiTrashList">>;
  /**
   * O histórico de versões das notas (T2680), fora do vault. Sem ele (testes antigos), as capacidades `notes.version*`
   * respondem lista vazia e E_NOT_FOUND, e o save não guarda versão.
   */
  versions?: Pick<NoteVersions, "record" | "list" | "get" | "read" | "snapshot" | "flush" | "move" | "hasHistory">;
  /** Exportar nota (T2684). Sem ele, o `notes.export` dá E_NO_EXPORT. */
  exporter?: Pick<NoteExporter, "export">;
  /**
   * A pasta onde o exportar grava: o seletor de pasta do macOS no app, só no clique da pessoa; `KIWI_EXPORT_DIR` no
   * headless e com KIWI_DEBUG. `null`: a pessoa cancelou.
   */
  chooseExportFolder?(): Promise<string | null>;
  /**
   * A pasta pessoal onde a busca das pastas de projeto anda (spec #12950). No app, a do Mac; com KIWI_DEBUG e no
   * headless, só `KIWI_PROJECTS_HOME` (uma casa de mentira num tmp), e sem ela a busca fica na pasta de notas.
   */
  projectsHome?(): string | null;
  /** O seletor de pasta do macOS para um projeto, só no clique; `KIWI_TEST_PROJECT_FOLDER` no headless e com KIWI_DEBUG. */
  chooseProjectFolder?(): Promise<string | null>;
  /** Só nos testes: a busca por outra (para contar as que andam). Sem ela, a `findProjects` de verdade. */
  projectsFinder?: typeof findProjects;
  /** Abre o Lixo do macOS no Finder (T2593). Sem isto (headless, testes, KIWI_DEBUG), o `trash.reveal` não faz nada. */
  revealTrash?(): void;
  /** O texto dos anexos para a busca (T2709). Sem ele, a busca é só nas notas. */
  ocr?: Pick<OcrIndex, "scan" | "enqueue" | "match">;
  /** O texto de todo arquivo de texto (T21240): o código, o json, o csv… Sem ele, a busca é só nas notas. */
  textIndex?: Pick<TextIndex, "sync" | "update" | "search">;
  /** A busca pelo sentido desta pasta (T6013). Sem ela, a busca é só pelas palavras, como antes. */
  semantic?: Pick<SemanticIndex, "sync" | "query" | "status" | "clear">;
  /** As notas que o índice do sentido acompanha: o mesmo vault de `notes`. */
  semanticSource?: Pick<Vault, "semanticDocuments" | "onChanged">;
  /** O modo preciso do ditado (T6602), da sessão com o helper. Sem ela, `null`: o status vem só da configuração. */
  precise?(): PreciseStatus | null;
  /** A voz do gato baixada no clique (T26729, `cat-voice-model.ts`). Sem ela, as `catVoice.*` dão E_UNAVAILABLE. */
  catVoice?: {
    status(): CatVoiceStatus;
    refresh(): Promise<CatVoiceStatus>;
    download(): Promise<void>;
    cancel(): Promise<void>;
    remove(): Promise<void>;
  };
  /**
   * A voz do Kiwi pelo ElevenLabs nos Ajustes (T31628, spec #31616): a chave no Keychain (parte 1, a UI só sabe se há
   * uma) e o `speakOnce` do provedor (parte 2), que confere a voz, fala com a voz e o modelo das settings e rejeita
   * com um erro de `.reason` (`ElevenLabsReason`). Sem ele, as `elevenLabs.*` dão E_UNAVAILABLE.
   */
  elevenLabs?: {
    hasKey(): Promise<boolean>;
    setKey(key: string): Promise<void>;
    deleteKey(): Promise<void>;
    speakOnce(text: string): Promise<void>;
    /** A última queda para a voz local; sem ela, a linha do motivo não aparece. */
    lastFallback?(): { reason: ElevenLabsReason; at: string } | null;
  };
  /**
   * A voz do Kiwi pelo Google Cloud TTS nos Ajustes (T37000, spec #36976): a chave no Keychain (a UI só sabe se há uma),
   * as vozes Chirp 3 HD da língua do app e o `speakOnce` (o "Testar"), que rejeitam com um erro de `.reason`
   * (`GoogleTtsReason`). Sem ele, as `googleTts.*` dão E_UNAVAILABLE.
   */
  googleTts?: {
    hasKey(): Promise<boolean>;
    setKey(key: string): Promise<void>;
    deleteKey(): Promise<void>;
    speakOnce(text: string): Promise<void>;
    voices(): Promise<{ languageCode: string; voices: GoogleTtsVoice[] }>;
    /** A última queda para a voz local; sem ela, a linha do motivo não aparece. */
    lastFallback?(): { reason: GoogleTtsReason; at: string } | null;
  };
  /** O Ouvir (T27778, `cat-voice-preview.ts`). Sem ele (sem a saída de som), o `catVoice.preview` dá E_UNAVAILABLE. */
  catVoicePreview?: { ouvir(id: CatVoiceId): Promise<void>; parar(): void };
  /**
   * O passo da primeira abertura (T20796), da sessão com o helper: as permissões e o modelo agora, o botão de uma
   * permissão e o fim do passo. Sem ela (o headless sem helper, testes antigos): permissões `null`, o modelo `starting`,
   * e o `setup.request` dá E_NO_HELPER.
   */
  setup?: {
    live(): { permissions: SetupStatus["permissions"]; model: SetupModel } | null;
    request(permission: SetupPermission): Promise<void>;
    done(): void;
  };
  /** O modelo da busca pelo sentido, um para o app (T6013). */
  semanticEngine?: Pick<SemanticEngine, "state" | "start" | "disable">;
  /** A pessoa digitou numa nota ou num arquivo: o trabalho de fundo (a busca pelo sentido) espera (spec #24228). */
  userActive?(): void;
  /** Os anexos das notas (T2594): sem eles (um host antigo), as capacidades `attachments.*` dão E_NO_ATTACHMENTS. */
  attachments?: Pick<Attachments, "save" | "read" | "rename">;
  /** Baixa a imagem de fora depois do clique (T2984). Sem isto, o `images.remote` dá E_NO_REMOTE_IMAGES. */
  remoteImage?(url: string): Promise<AttachmentData>;
  /** As entradas de áudio pelo helper (T3230). Sem isto, ou sem o helper de pé, o `audio.inputs` dá E_NO_HELPER. */
  audioInputs?(): Promise<AudioInputs | null>;
  /**
   * "Aperte o atalho" pelo helper (T5349): o texto do atalho, ou rejeita com o código dele (`cancelled`,
   * `invalid_shortcut`…). Sem isto (o headless, que não tem o tap), o `shortcuts.record` dá E_NO_HELPER.
   */
  shortcuts?: { record(bareKey?: boolean): Promise<string>; cancel(): void };
  /**
   * "Mostrar no Finder" (T2468): o app abre o Finder no caminho absoluto. Sem isto (o headless, os testes, KIWI_DEBUG),
   * o `notes.reveal` só confere que o item existe.
   */
  reveal?(abs: string): void;
  /**
   * Abre um arquivo do vault que não é nota no app padrão do Mac (T3370); `finder` só mostra no Finder (o que não é um
   * tipo de documento conhecido, ou tem o bit de execução: `openMode`). Sem isto (o headless, os testes, KIWI_DEBUG), o `files.open` só confere que o arquivo existe.
   */
  openFile?(abs: string, mode: "app" | "finder"): void;
  /**
   * A gravação de reunião ao vivo (R6, T4947): o estado pelos eventos do helper, parar e pausar o canal "você". Sem
   * isto (testes antigos), `meetings.live` diz que não grava, e parar ou pausar dá E_NO_HELPER.
   */
  meetings?: MeetingHost;
  /** O agente (T8678, spec #8339). Sem ele (testes antigos), as capacidades `agent.*` dão E_NO_AGENT. */
  agent?: AgentService;
  /**
   * A pasta de notas destas capacidades (o `ref.key`, T16650, que não muda de uma abertura para outra): as trilhas do
   * agente só seguem as notas dela.
   */
  folderKey?: string;
  /** Agora, em ms (para o limite de ritmo do clipboard). */
  now?(): number;
}

/** As atualizações sem o Updater por perto (o headless, os testes): nada vai à rede. */
/** A UI de uma janela sem engine (os testes): a de fábrica, sem nada a trocar. */
const UI_BUILT_IN: UiStatus = { uiVersion: "dev", builtIn: true, pending: null };
const UPDATES_OFF: UpdatesView = { state: "off", reason: "sem o atualizador no headless e nos testes", lastCheck: null,
};

/** Um erro com código, que o AppEngine passa à UI como está (`E_BAD_ARGS`). */
export class CapabilityError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** As notas sem montar a lista inteira (T20227, E4); um vault de mentira sem o `noteMetas`, pela lista. */
async function notesOf(v: Pick<Vault, "list"> & Partial<Pick<Vault, "noteMetas">>): Promise<readonly NoteMeta[]> {
  return v.noteMetas?.() ?? (await v.list()).notes;
}

const bad = (message: string) => new CapabilityError("E_BAD_ARGS", message);

function object(args: unknown, cap: string): Record<string, unknown> {
  if (args === undefined || args === null) return {};
  if (typeof args !== "object" || Array.isArray(args)) throw bad(`${cap}: args must be an object`);
  return args as Record<string, unknown>;
}

function noArgs(args: unknown, cap: string): void {
  const a = object(args, cap);
  if (Object.keys(a).length) throw bad(`${cap}: takes no args`);
}

function list(value: unknown, field: string, max: number): unknown[] {
  if (!Array.isArray(value)) throw bad(`${field} must be an array`);
  if (value.length > max) throw bad(`${field} has more than ${max} items`);
  return value;
}

function optionalString(value: unknown, field: string, max: number,
): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw bad(`${field} must be a string`);
  if (value.length > max) throw bad(`${field} is longer than ${max}`);
  return value;
}

/** Os handlers do contrato, por nome. O AppEngine recusa (`E_NO_CAPABILITY`) qualquer nome fora daqui. */
/**
 * O disco cheio (T7942): o `ENOSPC` do sistema vira `E_DISK_FULL`, para a janela dizer isso em vez do erro genérico. O
 * AppEngine só passa adiante códigos `E_…`; o `ENOSPC` chegava como `E_FAILED`, com o motivo só na mensagem.
 */
export function diskFull<T extends Record<string, (args: unknown) => unknown>>(handlers: T): T {
  const full = (e: unknown) => {
    const err = e as { code?: unknown; errno?: unknown } | null;
    return err?.code === "ENOSPC" || err?.errno === -28 ? new CapabilityError("E_DISK_FULL", (e as Error).message) : e;
  };
  return Object.fromEntries(Object.entries(handlers).map(([cap, fn]) => [cap, (args: unknown) => {
    try {
      const r = fn(args);
      return r instanceof Promise ? r.catch((e) => { throw full(e); }) : r;
    } catch (e) {
      throw full(e);
    }
  }])) as T;
}

export function uiCapabilities(deps: CapabilityDeps,
): Record<UiCapability, (args: unknown) => Promise<unknown> | unknown> {
  if (deps.notesFolders) return diskFull(folderCapabilities(deps, uiCapabilities));
  const now = deps.now ?? Date.now;
  // O main não vê o clique: a UI só chama no gesto (navigator.userActivation), e aqui vai um limite de ritmo para uma
  // UI que tente encher o clipboard sozinha.
  let lastCopy = -Infinity;

  /**
   * Muda as fixadas a partir da lista de agora, na fila das configurações (T2639): a leitura e a gravação não deixam
   * outra mudança (uma fixada nova da janela, outra correção) entrar no meio. Sem mudança, não grava nem avisa.
   */
  const changePinned = async (change: (pinned: string[]) => string[]) => {
    const same = (a: string[], b: string[]) => a.length === b.length && a.every((p, i) => p === b[i]);
    let changed = false;
    const decide = (current: AppSettings) => {
      const next = change(current.pinned);
      changed = !same(next, current.pinned);
      return changed ? { pinned: next } : null;
    };
    let saved: AppSettings;
    if (deps.settings.update) saved = await deps.settings.update(decide);
    else {
      const patch = decide(await deps.settings.load());
      if (!patch) return;
      saved = await deps.settings.save(patch);
    }
    // Em duas linhas: num `settingsChanged?.(await save())`, sem o listener, o `?.` pula o argumento e nada é salvo.
    if (changed) deps.settingsChanged?.(saved);
  };

  /** O que as telas da aba Início leem (T15847, T15875): a pasta aberta, a das reuniões, o histórico e o agora. */
  const homeSources = async (): Promise<HomeSources> => {
    const notes = await vault();
    const live = deps.meetings?.live() ?? NOT_RECORDING;
    return {
      notes,
      meetings: deps.meetingsVault ? await deps.meetingsVault() : notes,
      history: deps.history,
      liveSession: live.recording ? live.session : null,
      now: now(),
    };
  };

  /** O Calendário (T32154): as mesmas pastas da Início, mais a língua das tags que ele escreve. */
  const calendar = calendarService(async () => {
    const notes: CalendarVault = await vault();
    const live = deps.meetings?.live() ?? NOT_RECORDING;
    const { locale } = appLocale((await deps.settings.load()).language, deps.systemLanguages?.() ?? []);
    return { notes, meetings: deps.meetingsVault ? await deps.meetingsVault() : notes, liveSession: live.recording ? live.session : null, locale };
  }, deps.calendarToday);
  /** O erro do Calendário com o código dele, para a tela (E_CONFLICT: ler de novo). */
  const cal = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (e) {
      throw e instanceof CalendarError || e instanceof VaultError ? new CapabilityError(e.code, e.message) : e;
    }
  };

  /** O passo da primeira abertura agora (T20796): o `firstRun` das settings e o que a sessão sabe do helper. */
  const setupStatus = async (): Promise<SetupStatus> => {
    const { firstRun } = await deps.settings.load();
    const live = deps.setup?.live();
    return { firstRun, permissions: live?.permissions ?? null, model: live?.model ?? { state: "starting" } };
  };

  // As fixadas seguem também o que muda por fora (T2559): no 1º uso do vault, sai o que já não existe, e daí em diante
  // um rename feito no Obsidian leva a fixada junto.
  let watchingPins: Promise<void> | null = null;
  const vault = async () => {
    await deps.notes.open();
    watchingPins ??= (async () => {
      deps.notes.onExternalMoves((r) => void followPins(r).catch((e) => console.error("[notes] pinned:", e)),
      );
      // O OCR (T2709): os anexos que mudam por fora, e uma passada em todos na abertura (o cache pula os já lidos).
      if (deps.ocr) {
        const ocr = deps.ocr;
        deps.notes.onOtherFiles((paths) => ocr.enqueue(paths));
        void ocr.scan().catch((e) => console.error("[ocr] scan:", e));
      }
      // O texto dos arquivos (T21240): na abertura, só os novos e os que mudaram; depois, o que o watcher avisa.
      if (deps.textIndex && deps.notes.otherFiles && deps.notes.fileInfo) {
        const text = deps.textIndex;
        const notes = deps.notes as Required<Pick<Vault, "otherFiles" | "fileInfo">>;
        deps.notes.onOtherFiles((paths) => void text.update(paths, (p) => notes.fileInfo(p)));
        void text.sync(notes.otherFiles());
      }
      // A busca pelo sentido (T6013): o índice acompanha as notas, e a fila anda em segundo plano.
      if (deps.semantic && deps.semanticSource) {
        const semantic = deps.semantic;
        const notes = deps.semanticSource;
        semantic.sync(notes.semanticDocuments());
        notes.onChanged(() => semantic.sync(notes.semanticDocuments()));
      }
      // Best effort (revisão #2574): uma limpeza de fixadas que falha (o disco, o settings) nunca derruba as notas.
      await followPins({ moves: new Map(), gone: [] }).catch((e) => console.error("[notes] pinned:", e),
      );
    })();
    await watchingPins;
    return deps.notes;
  };
  const followPins = async (r: ExternalMoves) => {
    // O histórico de versões segue a nota renomeada por fora (T2680), e as fixadas também (T2559).
    await deps.versions?.move((p) => r.moves.get(p) ?? p);
    await changePinned((pinned) => followPinned(pinned, r, deps.notes.existing()),
    );
    // Os projetos também (spec #9874); na abertura (sem `moves`), a nota principal acha a pasta pelo inode.
    await projectsFile().update((list) => followProjects(list, r, deps.notes.existing(), deps.notes.noteInodes?.(), dirIno, meetingsFolder));
    // As trilhas do agente também (T16650): a nota renomeada por fora leva a trilha, e a que sumiu (ou já não existia
    // na abertura) sai da lista.
    const existing = deps.notes.existing();
    followTrails((p) => r.moves.get(p) ?? (existing.notes.has(p) ? p : null));
  };
  /** O arquivo dos projetos deste cofre (`.kiwi/projects.json`). */
  let projects: ProjectsFile | null = null;
  const projectsFile = () => (projects ??= new ProjectsFile(deps.notes.root, () => deps.projectsChanged?.()));
  /** O inode de uma pasta do cofre (revisão da T10012): um rename a mantém, e é por ele que o projeto segue a pasta. */
  const dirIno = (folder: string): number | undefined => {
    try {
      const st = statSync(path.join(deps.notes.root, folder));
      return st.isDirectory() ? st.ino : undefined;
    } catch {
      return undefined;
    }
  };
  /**
   * Marca uma pasta de fora da pasta de notas (spec #12950): o projeto nasce numa pasta nova da pasta de notas, com a
   * nota principal guardando o caminho de fora e o link para o Finder. Nada de lá é lido, copiado nem movido. Uma pasta
   * que fica dentro da pasta de notas vira projeto como sempre.
   */
  const markOutside = async (raw: unknown) => {
    if (typeof raw !== "string" || !path.isAbsolute(raw)) throw bad("projects.mark: outside must be an absolute path");
    const v = await vault();
    // O caminho de verdade dos dois lados: no Mac, o /var é o /private/var, e um link não engana o "fica dentro".
    const abs = real(path.resolve(raw));
    const root = real(path.resolve(deps.notes.root));
    const rel = path.relative(root, abs);
    if (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel)) {
      return handlers["projects.mark"]({ folder: rel.split(path.sep).join("/") }) as Promise<{ project: ProjectInfo; created: boolean }>;
    }
    const up = path.relative(abs, root);
    if (up !== ".." && !up.startsWith(`..${path.sep}`))
      throw new CapabilityError("E_NESTED", "essa pasta tem a pasta de notas dentro dela; escolha uma pasta de projeto");
    let isDir = false;
    try {
      isDir = statSync(abs).isDirectory();
    } catch {}
    if (!isDir) throw new CapabilityError("E_NOT_FOUND", `a pasta ${abs} não existe`);
    let created = false;
    const list = await projectsFile().update(async (list) => {
      if (list.some((e) => e.outside === abs)) return list;
      const name = path.basename(abs);
      const folder = freeFolderName(name, v.existing().folders);
      await v.createFolder(folder);
      const main = (await v.create(folder, folder, outsideNote(name, abs))).path;
      created = true;
      const ino = v.noteInodes?.().get(main);
      const fino = dirIno(folder);
      return [...list, { folder, main, ...(ino !== undefined ? { mainIno: ino } : {}), ...(fino !== undefined ? { folderIno: fino } : {}), outside: abs }];
    });
    const e = list.find((x) => x.outside === abs)!;
    return { project: projectInfo(e, await notesOf(v)), created };
  };

  /** O caminho sem links (o que não existe fica como veio). */
  const real = (abs: string) => {
    try {
      return realpathSync(abs);
    } catch {
      return abs;
    }
  };

  /** A busca das pastas de projeto desta pasta de notas (spec #12950): uma por vez, lida aos poucos pela tela. */
  let search: { stop: AbortController; view: ProjectSearchView } | null = null;
  const SEARCH_MAX = 500;
  const byRecent = (a: ProjectCandidate, b: ProjectCandidate) => b.mtimeMs - a.mtimeMs;
  const startSearch = async () => {
    // A busca nova entra no lugar da velha antes de qualquer await (revisão do #520): dois cliques seguidos no "Procurar
    // no Mac" nunca deixam uma solta, sem como parar.
    const mine = { stop: new AbortController(), view: { state: "searching", found: [], skipped: [] } as ProjectSearchView };
    search?.stop.abort();
    search = mine;
    await vault();
    const settings = await deps.settings.load();
    const given = deps.projectsHome?.() ?? null;
    const home = given ? real(path.resolve(given)) : null;
    const root = real(path.resolve(deps.notes.root));
    const { roots, exclude } = searchPlaces(home, root);
    // As pastas da pasta de notas que não viram projeto: a das reuniões, a dos modelos, a das diárias e a dos anexos.
    const off = [meetingsFolder, settings.templatesFolder, settings.dailyFolder, settings.attachmentsFolder].filter((f): f is string => !!f);
    const tilde = (abs: string) => (home && (abs === home || abs.startsWith(`${home}/`)) ? `~${abs.slice(home.length)}` : abs);
    if (mine.stop.signal.aborted) return;
    void (deps.projectsFinder ?? findProjects)(roots, {
      signal: mine.stop.signal,
      exclude,
      onDenied: (r) => {
        mine.view = { ...mine.view, skipped: [...mine.view.skipped, r.label] };
      },
      onFound: (batch) => {
        const add: ProjectCandidate[] = [];
        for (const f of batch) {
          if (f.root === "Notas") {
            if (off.some((o) => f.path === o || f.path.startsWith(`${o}/`))) continue;
            add.push({ name: f.name, where: `Notas/${f.path}`, folder: f.path, reason: f.reason, mtimeMs: f.mtimeMs });
          } else add.push({ name: f.name, where: tilde(f.abs), outside: f.abs, reason: f.reason, mtimeMs: f.mtimeMs });
        }
        // Durante a busca, o lote novo entra no fim (do mais recente ao mais antigo): a linha que a pessoa vai clicar
        // não sai do lugar. No fim, a lista toda se ordena pelo mais recente.
        add.sort(byRecent);
        const found = [...mine.view.found, ...add].slice(0, SEARCH_MAX);
        mine.view = { ...mine.view, found };
        if (found.length >= SEARCH_MAX) mine.stop.abort();
      },
    })
      .catch((e) => console.error("[projects] busca:", e))
      .finally(() => {
        if (mine.view.state !== "searching") return;
        const stopped = mine.stop.signal.aborted && mine.view.found.length < SEARCH_MAX;
        mine.view = stopped ? { ...mine.view, state: "stopped" } : { ...mine.view, state: "done", found: [...mine.view.found].sort(byRecent) };
      });
  };

  /**
   * Antes de mover uma pasta pelo app (revisão da T10012): um projeto não pode acabar dentro de outro, nem na pasta das
   * reuniões. Recusa antes de mover, com o motivo, em vez de largar um projeto sem a pessoa ver.
   */
  const checkFolderMove = async (from: string, to: string) => {
    const list = await projectsFile().load().catch(() => null);
    if (!list?.length) return;
    const problem = layoutProblem(mapProjects(list, moveUnder(from, to)), meetingsFolder);
    if (problem) throw problem;
  };
  /** A pasta das reuniões neste cofre: só o interno tem uma (`Reuniões`). */
  const meetingsFolder = deps.meetingsFolder === undefined ? MEETINGS_FOLDER : deps.meetingsFolder;
  const projectByFolder = async (folder: unknown, cap: string) => {
    const p = folderPath(folder);
    const e = (await projectsFile().load()).find((x) => x.folder === p);
    if (!e) throw new CapabilityError("E_NOT_FOUND", `${cap}: ${p || "a raiz"} não é um projeto`);
    return e;
  };
  /** Os argumentos de uma capacidade de notas: só os campos conhecidos, para um typo não passar calado. */
  const attachments = () => {
    if (!deps.attachments) throw new CapabilityError("E_NO_ATTACHMENTS", "this host has no attachments",
      );
    return deps.attachments;
  };
  /**
   * O conteúdo de agora de um arquivo que não é nota, como as versões guardam (T21239): o texto, ou os bytes. `null`
   * quando não dá para guardar: grande demais, sumiu, ou um texto que não é UTF-8 (que o Kiwi não grava).
   */
  const fileContentOf = async (v: CapabilityDeps["notes"], p: unknown, binary: boolean): Promise<{ path: string; version: string; content: string | Uint8Array } | null> => {
    const f = await v.readFile(p, binary ? "binary" : "text").catch(() => null);
    if (!f || "tooLarge" in f) return null;
    if ("base64" in f) return { path: f.path, version: f.version, content: new Uint8Array(Buffer.from(f.base64, "base64")) };
    return f.readOnly ? null : { path: f.path, version: f.version, content: f.text };
  };
  /**
   * Se a gravação precisa ler o conteúdo de antes (T22576): só com o histórico ligado, e para a cópia do agente
   * (`snapshot`) ou para a 1ª versão de um arquivo que ainda não tem nenhuma. `key` dá a chave do histórico: `filePath`
   * para os arquivos e o quadro, `notePath` para a nota (T22706). Um caminho inválido lê como antes, e o save diz o erro.
   */
  const needsBefore = async (p: unknown, snapshot: boolean, key: (p: unknown) => string = filePath): Promise<boolean> => {
    if (!deps.versions) return false;
    if (snapshot) return true;
    let rel: string;
    try {
      rel = key(p);
    } catch {
      return true;
    }
    return !(await deps.versions.hasHistory(rel));
  };
  /** Uma versão guardada, com o erro do histórico virando o da capacidade. */
  const versionOf = async (p: string, id: unknown) => {
    try {
      return await deps.versions!.read(p, id);
    } catch (e) {
      throw new CapabilityError((e as { code?: string }).code ?? "E_FAILED", (e as Error).message);
    }
  };
  const fields = (args: unknown, cap: string, allowed: string[]) => {
    const a = object(args, cap);
    const extra = Object.keys(a).find((k) => !allowed.includes(k));
    if (extra) throw bad(`${cap}: unknown field ${extra}`);
    return a;
  };

  /**
   * As fixadas seguem a nota ou a pasta (T2468): `map` diz para onde foi cada caminho (null: saiu). Uma pasta movida
   * leva junto as fixadas de dentro dela.
   */
  const fixPinned = async (map: (p: string) => string | null) => {
    await changePinned((pinned) => [...new Set(pinned.map(map).filter((p): p is string => p !== null)),
    ]);
    // Os projetos (spec #9874) seguem o mesmo mapa: a pasta que saiu leva o projeto; a nota principal que saiu o deixa
    // sem ela. Best effort, como a limpeza das fixadas: um `projects.json` estragado nunca desfaz o rename que já
    // aconteceu.
    await projectsFile()
      .update((list) => mapProjects(list, map))
      .catch((e) => console.error("[notes] projects:", e));
    // As trilhas do agente seguem o mesmo mapa (T16650): a nota renomeada ou movida pelo app leva a trilha junto, e a
    // apagada a tira da lista.
    followTrails(map);
  };
  /** Best effort, como os projetos: um `trilhas.json` que não grava nunca desfaz o que já aconteceu nas notas. */
  const followTrails = (map: (p: string) => string | null) => {
    try {
      deps.agent?.trailsFollow(deps.folderKey ?? null, map);
    } catch (e) {
      console.error("[agent] trilhas:", e);
    }
  };
  /** A nota (ou a pasta) mudou de lugar pelo app: as fixadas e o histórico de versões vão junto. */
  const followMove = async (map: (p: string) => string) => {
    await deps.versions?.move(map);
    await fixPinned(map);
  };
  /** Parar ou pausar a gravação: só com uma de pé, e o erro do helper vira o código dele. */
  const meetingCall = async (call: (host: MeetingHost) => Promise<void>) => {
    const host = deps.meetings;
    if (!host) throw new CapabilityError("E_NO_HELPER", "no helper to record meetings");
    if (!host.live().recording) throw new CapabilityError("E_NOT_RECORDING", "no meeting is being recorded");
    try {
      await call(host);
    } catch (e) {
      if (e instanceof MeetingHostError) throw new CapabilityError("E_HELPER", e.code);
      throw e;
    }
  };
  /** O agente (T8678): sem ele, E_NO_AGENT; os erros do serviço viram o código deles (`E_AGENT_DISABLED`, `E_ADAPTER_MISSING`…). */
  const agentCall = async <T>(call: (agent: AgentService) => Promise<T>): Promise<T> => {
    const agent = deps.agent;
    if (!agent) throw new CapabilityError("E_NO_AGENT", "no agent in this build");
    try {
      return await call(agent);
    } catch (e) {
      if (e instanceof AgentServiceError) throw new CapabilityError(e.code, e.message);
      throw e;
    }
  };
  const under = (prefix: string, p: string) => p === prefix || p.startsWith(`${prefix}/`);
  const moveUnder = (from: string, to: string) => (p: string) =>
    under(from, p) ? `${to}${p.slice(from.length)}` : p;
  const dropUnder = (gone: string) => (p: string) =>
    under(gone, p) ? null : p;

  // A voz do gato (T26729): sem ela, nada a mostrar nem a baixar.
  const elevenLabs = () => {
    if (!deps.elevenLabs) throw new CapabilityError("E_UNAVAILABLE", "elevenlabs unavailable");
    return deps.elevenLabs;
  };
  const elevenLabsStatus = async (el: NonNullable<CapabilityDeps["elevenLabs"]>): Promise<ElevenLabsStatus> => ({
    hasKey: await el.hasKey(),
    lastFallback: el.lastFallback?.() ?? null,
  });
  const googleTts = () => {
    if (!deps.googleTts) throw new CapabilityError("E_UNAVAILABLE", "google tts unavailable");
    return deps.googleTts;
  };
  const googleTtsStatus = async (g: NonNullable<CapabilityDeps["googleTts"]>): Promise<GoogleTtsStatus> => ({
    hasKey: await g.hasKey(),
    lastFallback: g.lastFallback?.() ?? null,
  });
  /** O motivo de um erro do Google (o `.reason`), ou `unknown`: nunca a mensagem, que poderia trazer o que a API disse. */
  const googleReason = (e: unknown): GoogleTtsReason => {
    const r = (e as { reason?: unknown } | null)?.reason;
    return isGoogleTtsReason(r) ? r : "unknown";
  };
  const catVoice = async () => {
    if (!deps.catVoice) throw new CapabilityError("E_UNAVAILABLE", "cat voice unavailable");
    return deps.catVoice;
  };
  const handlers: { [K in UiCapability]: (args: unknown,
    ) => Promise<UiCapabilities[K]["result"]> | UiCapabilities[K]["result"];
  } = {
    "dictionary.get": (args) => {
      noArgs(args, "dictionary.get");
      return deps.dictionary.load();
    },
    "dictionary.set": async (args) => {
      const terms = sanitizeTerms(list(object(args, "dictionary.set").terms, "terms", MAX_TERMS * 2),
      );
      const saved = await deps.dictionary.save(terms);
      deps.dictionaryChanged?.(saved);
      return saved;
    },
    "dictionary.check": (args) => {
      const terms = sanitizeTerms(list(object(args, "dictionary.check").terms, "terms", MAX_TERMS * 2),
      );
      return aliasWarnings(terms).map((w) => ({ ...w, text: aliasWarningText(w),
      }));
    },
    "snippets.get": (args) => {
      noArgs(args, "snippets.get");
      return deps.snippets.load();
    },
    "snippets.set": async (args) => {
      const snippets = sanitizeSnippets(list(object(args, "snippets.set").snippets, "snippets", 2000),
      );
      const saved = await deps.snippets.save(snippets);
      deps.snippetsChanged?.(saved);
      return saved;
    },
    "history.search": (args) => {
      const a = object(args, "history.search");
      const query = optionalString(a.query, "query", 500);
      const before = optionalString(a.before, "before", 128);
      if (a.limit !== undefined && (typeof a.limit !== "number" || !Number.isInteger(a.limit) || a.limit < 1 || a.limit > 500)) {
        throw bad("limit must be an integer from 1 to 500");
      }
      return deps.history.search({ query, before, limit: a.limit as number | undefined,
      });
    },
    "history.retry": async args => {
      const a=fields(args,"history.retry",["id"]);
      const id=optionalString(a.id,"id",128);
      if(!id)throw bad("id is required");
      if(!deps.retryDictation)throw new CapabilityError("E_NO_HELPER","Não há helper para transcrever.");
      return deps.retryDictation(id);
    },
    "history.delete": (args) => {
      const id = optionalString(object(args, "history.delete").id, "id", 128);
      if (!id) throw bad("id is required");
      return deps.history.delete(id);
    },
    "history.toNote": async (args) => {
      const a = fields(args, "history.toNote", ["id", "path"]);
      const id = optionalString(a.id, "id", 128);
      if (!id) throw bad("id is required");
      const path = optionalString(a.path, "path", 1024);
      const entry = await deps.history.get(id);
      if (!entry) throw new CapabilityError("E_NOT_FOUND", `history.toNote: no dictation ${id}`,
        );
      if(!entry.text.trim())throw new CapabilityError("E_NO_TEXT","Transcreva o áudio antes de enviar para uma nota.");
      const at = new Date(entry.at);
      return path ? deps.dictationNotes.append(path, entry.text, at, entry.id) : deps.dictationNotes.toNew(entry.text, at, entry.id);
    },
    "settings.get": (args) => {
      noArgs(args, "settings.get");
      return deps.settings.load();
    },
    "settings.set": async (args) => {
      const a = object(args, "settings.set");
      const patch: SettingsPatch = {};
      let turnSemantic: boolean | null = null;
      let turnUpdates: boolean | null = null;
      let languageBefore: LanguageSetting | null = null;
      // Os atalhos (1.24.0, T5349), também os que vêm nos campos de antes: conferidos juntos no fim, sem conflito.
      const shortcutPatch: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(a)) {
        if (key === "kiwicat") {
          // `show` (o gato do canto) e `overlay` (por cima dos outros apps, spec #9810), cada um sozinho ou os dois: o que
          // não vem fica como está.
          const cat = object(value, "kiwicat");
          const keys = Object.keys(cat);
          // `cor` (spec #14963): só o id de uma das 5 paletas do pacote; nada de cor livre.
          // `posicao` e `tamanho` (spec #12949): uma das seis posições, e de 0,6 a 1,6 (guardado em passos de 0,1).
          const valid = (k: string) =>
            k === "cor" ? isCatColorChoice(cat[k]) : k === "posicao" ? isCatPosition(cat[k]) : k === "tamanho" ? isCatSize(cat[k]) : k === "voz" ? isCatVoiceId(cat[k]) : (k === "show" || k === "overlay") && typeof cat[k] === "boolean";
          if (!keys.length || !keys.every(valid))
            throw bad("kiwicat.show and kiwicat.overlay must be true or false; kiwicat.cor one of the 5 palettes; kiwicat.posicao one of the six positions; kiwicat.tamanho from 0.6 to 1.6; kiwicat.voz one of the cat voices");
          if (typeof cat.tamanho === "number") cat.tamanho = catSize(cat.tamanho);
          const current = (await deps.settings.load()).kiwicat;
          patch.kiwicat = { ...current, ...(cat as Partial<AppSettings["kiwicat"]>) };
        } else if (key === "notesShortcut") {
          if (!isNotesShortcut(value)) throw bad("notesShortcut must be a shortcut, or null");
          shortcutPatch.notes = value;
        } else if (key === "shortcuts") {
          if (!value || typeof value !== "object" || Array.isArray(value)) throw bad("shortcuts must be an object");
          Object.assign(shortcutPatch, value);
        } else if (key === "pinned") {
          patch.pinned = pinnedList(value);
        } else if (key === "appearance") {
          // Só os campos dados (1.8.0, T2503): o resto da Aparência fica como estava.
          const checked = checkAppearancePatch(value);
          if (!checked.ok) throw bad(`settings.set: ${checked.error}`);
          patch.appearance = checked.patch;
        } else if (key === "templatesFolder") {
          // Uma pasta do vault (T2619); a raiz não serve (todas as notas virariam modelo).
          let p: string;
          try {
            p = folderPath(value);
          } catch (e) {
            throw e instanceof VaultError ? new CapabilityError(e.code, `templatesFolder: ${e.message}`) : e;
          }
          if (!p) throw bad("templatesFolder can't be the vault root");
          patch.templatesFolder = p;
        } else if (key === "dailyFolder") {
          let dir: string;
          try {
            dir = folderPath(value);
          } catch (e) {
            throw e instanceof VaultError ? new CapabilityError(e.code, `dailyFolder: ${e.message}`) : e;
          }
          if (!dir) throw bad("dailyFolder must name a folder of the vault");
          patch.dailyFolder = dir;
        } else if (key === "cues") {
          // Os sons de início e de fim (1.32.0, T5833): o helper recebe no `config.set`.
          if (typeof value !== "boolean") throw bad("cues must be true or false");
          patch.cues = value;
        } else if (key === "island") {
          // A ilha no notch (1.128.0, spec #1957): `on`, `appearance`, `dictation` (1.129.0, T2440) e `kiwi` (1.130.0,
          // T2441), cada um sozinho ou
          // juntos; o que não vem fica como está. O helper recebe no `config.set {island}`.
          const island = object(value, "island");
          const keys = Object.keys(island);
          const valid = (k: string) =>
            k === "on"
              ? typeof island[k] === "boolean"
              : k === "appearance"
                ? isIslandAppearance(island[k])
                : k === "dictation"
                  ? isIslandDictation(island[k])
                  : k === "kiwi" && isIslandKiwiForm(island[k]);
          if (!keys.length || !keys.every(valid)) {
            throw bad(
              `island.on must be true or false; island.appearance one of ${ISLAND_APPEARANCES.join(", ")}; island.dictation one of ${ISLAND_DICTATIONS.join(", ")}; island.kiwi one of ${ISLAND_KIWI_FORMS.join(", ")}`,
            );
          }
          const current = (await deps.settings.load()).island;
          patch.island = { ...current, ...(island as Partial<AppSettings["island"]>) };
        } else if (key === "liveText") {
          // O texto ao vivo na pílula (1.125.0, spec #71): o helper recebe no `config.set`, a partir do próximo ditado.
          if (typeof value !== "boolean") throw bad("liveText must be true or false");
          patch.liveText = value;
        } else if (key === "preciseDictation") {
          // O modo preciso do ditado (1.38.0, T6602): ligar baixa o Whisper small, desligar apaga.
          if (typeof value !== "boolean") throw bad("preciseDictation must be true or false");
          patch.preciseDictation = value;
        } else if (key === "catVoiceProvider") {
          // A voz do Kiwi pelo ElevenLabs (1.106.0, spec #31616): ligar não pede nem guarda a chave, que vai ao Keychain.
          if (!isCatVoiceProvider(value)) throw bad(`catVoiceProvider must be one of ${CAT_VOICE_PROVIDERS.join(", ")}`);
          patch.catVoiceProvider = value;
        } else if (key === "elevenLabsVoiceId") {
          if (!isElevenLabsVoiceId(value)) throw bad("elevenLabsVoiceId must be an ElevenLabs voice ID (letters, digits, _ and -, up to 64)");
          patch.elevenLabsVoiceId = value;
        } else if (key === "elevenLabsModel") {
          if (!isElevenLabsModel(value)) throw bad(`elevenLabsModel must be one of ${ELEVENLABS_MODELS.join(", ")}`);
          patch.elevenLabsModel = value;
        } else if (key === "googleTtsVoice") {
          // A voz Chirp 3 HD do Google (1.120.0, spec #36976), pelo nome curto: a língua do app completa o nome.
          if (!isGoogleTtsVoice(value)) throw bad("googleTtsVoice must be a Chirp 3 HD voice short name (letters only, up to 32), like Aoede");
          patch.googleTtsVoice = value;
        } else if (key === "showExtensions") {
          // A extensão na árvore das Notas (1.19.0, T3370).
          if (typeof value !== "boolean") throw bad("showExtensions must be true or false");
          patch.showExtensions = value;
        } else if (key === "noteWidth") {
          // A largura da coluna da nota (1.24.0, T5299): px, dentro dos limites.
          if (typeof value !== "number" || !Number.isFinite(value) || value < NOTE_WIDTH.min || value > NOTE_WIDTH.max) {
            throw bad(`noteWidth must be a number of px from ${NOTE_WIDTH.min} to ${NOTE_WIDTH.max}`);
          }
          patch.noteWidth = Math.round(value);
        } else if (key === "ocr") {
          // O texto dos anexos na busca (T2709): ligar de novo lê o que faltou.
          if (typeof value !== "boolean") throw bad("ocr must be true or false");
          patch.ocr = value;
          if (value) void deps.ocr?.scan().catch(() => {});
        } else if (key === "semanticSearch") {
          // A busca pelo sentido (T6013): desligar apaga o modelo e os vetores; ligar baixa de novo e refaz o índice.
          if (typeof value !== "boolean") throw bad("semanticSearch must be true or false");
          patch.semanticSearch = value;
          turnSemantic = value;
        } else if (key === "checkUpdates") {
          // "Buscar atualizações" (1.97.0, T25110): o Updater e o canal da UI leem a cada checagem; nada reinicia.
          if (typeof value !== "boolean") throw bad("checkUpdates must be true or false");
          patch.checkUpdates = value;
          turnUpdates = value;
        } else if (key === "startWithoutWindow") {
          // "Abrir sem janela" (1.121.0, T37363): o index.ts lê ao subir; nada muda agora.
          if (typeof value !== "boolean") throw bad("startWithoutWindow must be true or false");
          patch.startWithoutWindow = value;
        } else if (key === "trayIcon") {
          // O ícone da barra de menus (1.119.0, spec #37008, T37021): o main troca o tray na hora, pelo `settingsChanged`.
          if (!isTrayIconId(value)) throw bad(`trayIcon must be one of ${TRAY_ICONS.join(", ")}`);
          patch.trayIcon = value;
        } else if (key === "language") {
          // O idioma do app (1.104.0, spec #28171): as janelas trocam pelo `app.localeChanged`.
          if (!isLanguageSetting(value)) throw bad('language must be "auto", "pt" or "en"');
          patch.language = value;
          languageBefore = (await deps.settings.load()).language;
        } else if (key === "attachmentsFolder") {
          // A pasta dos anexos (1.11.0, T2594): relativa ao vault, sem sair dele.
          try {
            patch.attachmentsFolder = attachmentsFolder(value);
          } catch (e) {
            throw bad(`settings.set: ${e instanceof Error ? e.message : String(e)}`,
            );
          }
        } else if (key === "savedSearches") {
          // As buscas salvas (T2660): a lista inteira, cada uma com nome e busca.
          if (!Array.isArray(value) || value.length > MAX_SAVED_SEARCHES) throw bad(`savedSearches must be a list of up to ${MAX_SAVED_SEARCHES}`,
            );
          const list = sanitizeSavedSearches(value);
          if (list.length !== value.length) throw bad("savedSearches: each one needs a name and a query, without repeating a query",
            );
          patch.savedSearches = list;
        } else if (key === "meetings") {
          // Os ajustes de reunião (1.21.0, T4947): só os campos dados; o helper recebe no `config.set`.
          const checked = checkMeetingSettingsPatch(value);
          if (!checked.ok) throw bad(`settings.set: ${checked.error}`);
          // Os atalhos das reuniões são `shortcuts.meeting|meetingPause` desde o T5349; o resto, só os campos dados.
          const { shortcut, pauseShortcut, ...rest } = checked.patch;
          if (shortcut !== undefined) shortcutPatch.meeting = shortcut;
          if (pauseShortcut !== undefined) shortcutPatch.meetingPause = pauseShortcut;
          patch.meetings = { ...(await deps.settings.load()).meetings, ...rest };
        } else if (key === "microphone") {
          // Por qual mic o ditado grava (1.18.0, T3230): o helper recebe no `config.set`.
          if (!isMicrophoneChoice(value)) throw bad('microphone must be "auto", "builtin", "system" or "uid:<device UID>"',
            );
          patch.microphone = value;
        } else throw bad(`settings.set: unknown setting ${key}`);
      }
      if (Object.keys(shortcutPatch).length > 0) {
        const current = (await deps.settings.load()).shortcuts;
        const checked = checkShortcutsPatch(current, shortcutPatch);
        if (!checked.ok) throw bad(`settings.set: ${checked.error}`);
        // Inteiros, com os campos de antes iguais a eles: o das Notas e os das reuniões.
        const shortcuts = { ...current, ...checked.patch };
        patch.shortcuts = shortcuts;
        patch.notesShortcut = shortcuts.notes;
        if (patch.meetings) patch.meetings = { ...patch.meetings, shortcut: shortcuts.meeting, pauseShortcut: shortcuts.meetingPause };
        else if ("meeting" in checked.patch || "meetingPause" in checked.patch) {
          patch.meetings = { ...(await deps.settings.load()).meetings, shortcut: shortcuts.meeting, pauseShortcut: shortcuts.meetingPause };
        }
      }
      const saved = await deps.settings.save(patch);
      deps.settingsChanged?.(saved);
      if (languageBefore !== null && languageBefore !== saved.language) {
        const sys = deps.systemLanguages?.() ?? [];
        // Sempre avisa, mesmo de Automático para a mesma língua: nenhum texto muda, mas o seletor de outra janela
        // precisa da escolha nova.
        deps.localeChanged?.(appLocale(saved.language, sys));
      }
      if (turnUpdates !== null) deps.about?.checkUpdatesChanged?.(turnUpdates);
      if (turnSemantic === false) {
        await deps.semanticEngine?.disable();
        await deps.semantic?.clear();
      } else if (turnSemantic === true && deps.semantic && deps.semanticSource) {
        await vault();
        deps.semantic.sync(deps.semanticSource.semanticDocuments());
      }
      return saved;
    },
    "hub.section": (args) => {
      noArgs(args, "hub.section");
      const r = deps.hubSection?.() ?? null;
      return r ? r : { section: null };
    },
    "app.about": (args) => {
      noArgs(args, "app.about");
      // A aparência de cada janela (spec #25011), com ou sem o atualizador.
      const ui = deps.appearance ? { ui: deps.appearance.about() } : {};
      if (!deps.about) return { version: "dev", channel: "dev", releaseUrl: null, updates: UPDATES_OFF, ...ui } satisfies AppAbout;
      return { ...deps.about.info(), updates: deps.about.view(), ...ui } satisfies AppAbout;
    },
    "app.locale": async (args) => {
      noArgs(args, "app.locale");
      return appLocale((await deps.settings.load()).language, deps.systemLanguages?.() ?? []);
    },
    "app.clock": (args) => {
      noArgs(args, "app.clock");
      return deps.systemClock?.() ?? DEFAULT_CLOCK;
    },
    "app.glass": (args) => {
      noArgs(args, "app.glass");
      return { on: deps.glass?.() === true };
    },
    // O item pode ainda estar carregando (a dylib, no app): as três esperam por ele.
    "app.loginItem": async (args) => {
      noArgs(args, "app.loginItem");
      const item = await deps.loginItem;
      return { state: item?.state() ?? "unavailable" };
    },
    "app.setLoginItem": async (args) => {
      const a = object(args, "app.setLoginItem");
      if (Object.keys(a).some((k) => k !== "on") || typeof a.on !== "boolean") throw bad("app.setLoginItem: on must be true or false");
      const item = await deps.loginItem;
      if (!item) return { state: "unavailable" };
      try {
        return { state: item.set(a.on) };
      } catch (e) {
        throw new CapabilityError("E_LOGIN_ITEM", e instanceof Error ? e.message : String(e));
      }
    },
    // "Abrir .md no Kiwi Notes" (T1338): o estado do macOS, lido a cada vez; ligar e desligar só no clique.
    "app.mdDefault": async (args) => {
      noArgs(args, "app.mdDefault");
      const md = await deps.mdDefault;
      return md?.view() ?? { state: "unavailable", current: null };
    },
    "app.setMdDefault": async (args) => {
      const a = object(args, "app.setMdDefault");
      if (Object.keys(a).some((k) => k !== "on") || typeof a.on !== "boolean") throw bad("app.setMdDefault: on must be true or false");
      const md = await deps.mdDefault;
      if (!md) return { state: "unavailable", current: null };
      try {
        return md.set(a.on);
      } catch (e) {
        throw new CapabilityError("E_MD_DEFAULT", e instanceof Error ? e.message : String(e));
      }
    },
    "app.openLoginItemsSettings": async (args) => {
      noArgs(args, "app.openLoginItemsSettings");
      const item = await deps.loginItem;
      item?.openSettings();
      return { state: item?.state() ?? "unavailable" };
    },
    "opened.list": (args) => {
      noArgs(args, "opened.list");
      return { items: deps.opened?.list() ?? [] };
    },
    "opened.close": (args) => {
      const a = fields(args, "opened.close", ["id"]);
      return { closed: deps.opened?.close(a.id) ?? false };
    },
    "opened.get": async (args) => {
      const a = fields(args, "opened.get", ["path"]);
      if (!deps.opened) throw new CapabilityError("E_NOT_FOUND", "the file is no longer open");
      return deps.opened.get(a.path);
    },
    "opened.save": async (args) => {
      deps.userActive?.();
      const a = fields(args, "opened.save", ["path", "content", "baseVersion"]);
      if (!deps.opened) throw new CapabilityError("E_NOT_FOUND", "the file is no longer open");
      return deps.opened.save(a.path, a.content, a.baseVersion);
    },
    "diagnostics.save": async (args) => {
      noArgs(args, "diagnostics.save");
      if (!deps.diagnostics) throw new CapabilityError("E_NO_DIAGNOSTICS", "Este engine não salva diagnóstico.");
      return deps.diagnostics.save();
    },
    "diagnostics.slowFrame": (args) => {
      const a = fields(args, "diagnostics.slowFrame", ["ms", "where"]);
      if (typeof a.ms !== "number" || !Number.isFinite(a.ms) || a.ms < 0 || a.ms > 600_000) throw bad("diagnostics.slowFrame: ms must be a number of milliseconds");
      if (typeof a.where !== "string" || !/^[a-z][a-z0-9-]{0,31}$/.test(a.where)) throw bad("diagnostics.slowFrame: where must be a short screen name");
      deps.slowFrame?.(a.where, Math.round(a.ms));
      return true;
    },
    "updates.check": async (args) => {
      noArgs(args, "updates.check");
      return deps.about ? deps.about.check() : UPDATES_OFF;
    },
    "updates.apply": async (args) => {
      noArgs(args, "updates.apply");
      return deps.about ? deps.about.apply() : UPDATES_OFF;
    },
    "ui.status": (args) => {
      noArgs(args, "ui.status");
      return deps.appearance?.status() ?? UI_BUILT_IN;
    },
    "ui.reload": async (args) => {
      noArgs(args, "ui.reload");
      return deps.appearance ? deps.appearance.reload() : UI_BUILT_IN;
    },
    "ui.revert": async (args) => {
      noArgs(args, "ui.revert");
      return deps.appearance ? deps.appearance.revert() : { windows: [], canRevert: false };
    },
    "intro.done": (args) => {
      noArgs(args, "intro.done");
      deps.introDone?.();
      return true as const;
    },
    "intro.layout": (args) => {
      noArgs(args, "intro.layout");
      return deps.introLayout?.() ?? null;
    },
    "setup.status": async (args) => {
      noArgs(args, "setup.status");
      return setupStatus();
    },
    "setup.request": async (args) => {
      const { permission } = fields(args, "setup.request", ["permission"]);
      if (!isSetupPermission(permission)) throw bad("permission must be inputMonitoring or accessibility");
      if (!deps.setup?.live()) throw new CapabilityError("E_NO_HELPER", "the helper is not running");
      await deps.setup.request(permission);
      return setupStatus();
    },
    "setup.done": async (args) => {
      noArgs(args, "setup.done");
      const s = await deps.settings.save({ firstRun: "done" });
      deps.settingsChanged?.(s);
      deps.setup?.done();
      return setupStatus();
    },
    "spelling.suggest": async (args) => {
      const o = object(args, "spelling.suggest");
      if (Object.keys(o).some((key) => key !== "word" && key !== "language") || !isSpellingWord(o.word)
          || o.language !== undefined && !isSpellingLanguage(o.language)) throw bad("invalid spelling word or language");
      return spellingResult(await deps.spelling?.(o.word, o.language as string | undefined) ?? NO_SPELLING, o.word);
    },
    "clipboard.read": (args) => {
      noArgs(args, "clipboard.read");
      if (!deps.clipboardRead) throw new CapabilityError("E_UNAVAILABLE", "clipboard read unavailable");
      const text = deps.clipboardRead() ?? "";
      if (text.length > CLIPBOARD_MAX_CHARS) throw bad(`text is longer than ${CLIPBOARD_MAX_CHARS} characters`);
      return text;
    },
    "clipboard.write": (args) => {
      const text = object(args, "clipboard.write").text;
      if (typeof text !== "string") throw bad("text must be a string");
      if (text.length > CLIPBOARD_MAX_CHARS) throw bad(`text is longer than ${CLIPBOARD_MAX_CHARS} characters`);
      const t = now();
      if (t - lastCopy < 300) throw new CapabilityError("E_RATE", "clipboard.write: too soon after the last copy",
        );
      lastCopy = t;
      deps.clipboardWrite(text);
      return true;
    },
    // O vault valida caminho, conteúdo e limites (E_OUTSIDE_VAULT, E_BAD_ARGS); aqui, os campos.
    "notes.folder": () => { throw new CapabilityError("E_NO_FOLDERS","Este engine não troca a pasta das notas."); },
    "notes.openFolder": () => { throw new CapabilityError("E_NO_FOLDERS","Este engine não troca a pasta das notas."); },
    "notes.list": async (args) => {
      const a = fields(args ?? {}, "notes.list", ["filesVersion", "lazy"]);
      if (a.filesVersion !== undefined && typeof a.filesVersion !== "string") throw bad("filesVersion must be a string");
      if (a.lazy !== undefined && typeof a.lazy !== "boolean") throw bad("lazy must be a boolean");
      return (await vault()).list({ filesVersion: a.filesVersion, lazy: a.lazy === true });
    },
    // A árvore preguiçosa (spec #13664): os arquivos de uma pasta quando ela abre, e os links em lote.
    "notes.files": async (args) => {
      const a = fields(args, "notes.files", ["folder", "query", "offset", "limit"]);
      const v = await vault();
      if (a.query !== undefined) {
        if (typeof a.query !== "string" || a.folder !== undefined) throw bad("query must be a string, without folder");
        if (!v.filesMatching) throw new CapabilityError("E_UNSUPPORTED", "notes.files query unavailable");
        return v.filesMatching(a.query);
      }
      if (typeof a.folder !== "string") throw bad("folder must be a string");
      for (const k of ["offset", "limit"] as const) {
        if (a[k] !== undefined && (!Number.isInteger(a[k]) || (a[k] as number) < 0)) throw bad(`${k} must be a non-negative integer`);
      }
      if (v.filesIn) return v.filesIn(a.folder, { offset: a.offset as number | undefined, limit: a.limit as number | undefined });
      // Um vault sem o índice por pasta (testes antigos): pela lista inteira.
      const l = v.list();
      const dir = a.folder.replace(/^\/+|\/+$/g, "");
      const files = (l.files ?? []).filter((f) => (f.path.lastIndexOf("/") < 0 ? "" : f.path.slice(0, f.path.lastIndexOf("/"))) === dir);
      return { folder: dir, files, filesVersion: l.filesVersion ?? "" };
    },
    "files.resolve": async (args) => {
      const a = fields(args, "files.resolve", ["targets"]);
      if (!Array.isArray(a.targets) || a.targets.length > 500 || a.targets.some((t: unknown) => typeof t !== "string")) {
        throw bad("targets must be up to 500 strings");
      }
      const v = await vault();
      if (!v.resolveFiles) throw new CapabilityError("E_UNSUPPORTED", "files.resolve unavailable");
      return { paths: v.resolveFiles(a.targets as string[]) };
    },
    "meetings.speakers": async (args) => {
      const a = fields(args, "meetings.speakers", ["path"]);
      if (!deps.meetingNotes)
        throw new CapabilityError("E_NO_MEETINGS", "meeting notes unavailable");
      return { speakers: await deps.meetingNotes.speakers(notePath(a.path)) };
    },
    "meetings.renameSpeaker": async (args) => {
      const a = fields(args, "meetings.renameSpeaker", ["path", "from", "to"]);
      if (!deps.meetingNotes)
        throw new CapabilityError("E_NO_MEETINGS", "meeting notes unavailable");
      if (typeof a.from !== "string" || typeof a.to !== "string")
        throw bad("from and to must be strings");
      return deps.meetingNotes.renameSpeaker(notePath(a.path), a.from, a.to);
    },
    "notes.folders": async (args) => {
      noArgs(args, "notes.folders");
      const v = await vault();
      return { folders: v.folderList?.() ?? v.list().folders };
    },
    "notes.get": async (args) => (await vault()).get(fields(args, "notes.get", ["path"]).path),
    "notes.save": async (args) => {
      deps.userActive?.();
      const a = fields(args, "notes.save", ["path", "content", "baseVersion",
        "baseContent", "snapshot",
      ]);
      if (a.snapshot !== undefined && typeof a.snapshot !== "boolean") throw bad("snapshot must be true or false");
      const v = await vault();
      // O texto de antes, para a 1ª versão de uma nota sem histórico (T2680) e para o `snapshot`. Só nesses dois casos
      // ele é lido (T22706): com histórico, o `record` não o usa.
      const current = (await needsBefore(a.path, a.snapshot === true, notePath))
        ? await v.get(a.path).catch(() => undefined)
        : undefined;
      const before = current?.content;
      if (a.baseContent !== undefined && typeof a.baseContent !== "string")
        throw bad("baseContent must be a string");
      // `snapshot` (1.44.0, spec #8356): o texto de antes vira uma versão agora, sem o intervalo de 2 minutos. É o que
      // o agente usa em cada escrita. Só quando a nota ainda está na versão que vai ser trocada: senão o save não grava.
      if (a.snapshot === true && deps.versions && current && current.version === a.baseVersion)
        await deps.versions.snapshot(current.path, current.content);
      const r =
        deps.meetingNotes &&
        typeof a.path === "string" &&
        typeof a.content === "string" &&
        typeof a.baseVersion === "string"
          ? await deps.meetingNotes.saveEdit(
              a.path,
              a.content,
              a.baseVersion,
              a.baseContent as string | undefined,
            )
          : await v.save(a.path, a.content, a.baseVersion);
      if (r.saved && deps.versions && typeof a.content === "string") {
        await deps.versions.record(r.meta.path,
            "content" in r && typeof r.content === "string"
              ? r.content
              : a.content, before,
          ).catch((e) => console.error("[notes] versions:", e));
      }
      return r;
    },
    "notes.versions": async (args) => {
      const p = notePath(fields(args, "notes.versions", ["path"]).path);
      return { versions: deps.versions ? await deps.versions.list(p) : [] };
    },
    "notes.version": async (args) => {
      const a = fields(args, "notes.version", ["path", "id"]);
      const p = notePath(a.path);
      if (!deps.versions) throw new CapabilityError("E_NOT_FOUND", "no version history");
      try {
        return await deps.versions.get(p, a.id);
      } catch (e) {
        throw new CapabilityError((e as { code?: string }).code ?? "E_FAILED", (e as Error).message,
        );
      }
    },
    "notes.export": async (args) => {
      const a = fields(args, "notes.export", ["path", "format", "theme"]);
      if (!deps.exporter || !deps.chooseExportFolder) throw new CapabilityError("E_NO_EXPORT", "this host can't export");
      const v = await vault();
      // A nota primeiro (que ela existe), e só então o seletor de pasta: um clique numa nota que sumiu não abre diálogo.
      await v.get(a.path);
      const dir = await deps.chooseExportFolder();
      if (!dir) throw new CapabilityError("E_CANCELED", "no folder chosen");
      try {
        return await deps.exporter.export(a.path, a.format, dir, a.theme);
      } catch (e) {
        throw e instanceof ExportError ? new CapabilityError(e.code, e.message) : e;
      }
    },
    "notes.restoreVersion": async (args) => {
      const a = fields(args, "notes.restoreVersion", ["path", "id"]);
      const p = notePath(a.path);
      if (!deps.versions) throw new CapabilityError("E_NOT_FOUND", "no version history");
      const v = await vault();
      await deps.versions.flush(p);
      let old: { content: string };
      try {
        old = await deps.versions.get(p, a.id);
      } catch (e) {
        throw new CapabilityError((e as { code?: string }).code ?? "E_FAILED", (e as Error).message,
        );
      }
      // O de agora vira uma versão antes (para dar para voltar do restaurar), e o restaurado também.
      const current = await v.get(p);
      await deps.versions.snapshot(p, current.content);
      const r = await v.save(p, old.content, current.version);
      if (r.saved) await deps.versions.snapshot(p, old.content);
      return r;
    },
    "notes.create": async (args) => {
      const a = fields(args, "notes.create", ["folder", "title", "content", "template",
      ]);
      return (await vault()).create(a.folder, a.title, a.content ?? "", a.template,
      );
    },
    "notes.rename": async (args) => {
      const a = fields(args, "notes.rename", ["path", "newPath"]);
      const r = await (await vault()).rename(a.path, a.newPath);
      await followMove(moveUnder(notePath(a.path), r.meta.path));
      return r;
    },
    "notes.renameHeading": async (args) => {
      const a = fields(args, "notes.renameHeading", ["path", "offset", "title", "baseVersion"]);
      return (await vault()).renameHeading(a.path, a.offset, a.title, a.baseVersion);
    },
    "notes.renameTag": async (args) => {
      const a = fields(args, "notes.renameTag", ["from", "to"]);
      return (await vault()).renameTag(a.from, a.to);
    },
    "notes.linkWarnings": async (args) => {
      const a = fields(args, "notes.linkWarnings", ["path"]);
      return { warnings: await (await vault()).linkWarnings(a.path) };
    },
    "notes.delete": async (args) => {
      const a = fields(args, "notes.delete", ["path", "baseVersion"]);
      const p = a.path;
      const r = await (await vault()).delete(p, a.baseVersion);
      await fixPinned(dropUnder(notePath(p)));
      return r;
    },
    "notes.move": async (args) => {
      const a = fields(args, "notes.move", ["path", "folder"]);
      const r = await (await vault()).moveNote(a.path, a.folder);
      await followMove(moveUnder(notePath(a.path), r.meta.path));
      return r;
    },
    "notes.duplicate": async (args) => (await vault()).duplicate(fields(args, "notes.duplicate", ["path"]).path),
    "notes.restore": async (args) => (await vault()).restore(fields(args, "notes.restore", ["path"]).path),
    // A lixeira do Kiwi (spec #104, L8, T558): as Versões e os fixados andam com a nota, como num mover.
    "notes.kiwiTrash": async (args) => {
      const a = fields(args, "notes.kiwiTrash", ["path", "baseVersion"]);
      const v = await vault();
      if (!v.kiwiTrash) throw new CapabilityError("E_NO_TRASH", "this vault has no Kiwi trash");
      const r = await v.kiwiTrash(a.path, a.baseVersion);
      await deps.versions?.move((p) => (p === r.path ? r.trashPath : p));
      // Sai dos fixados, como a nota que vai para a Lixeira; de propósito, a volta não a fixa de novo (revisão #837):
      // ela pode voltar como "Plano 2", e o fixado de quem já reorganizou a lista não muda sozinho.
      await fixPinned(dropUnder(notePath(r.path)));
      return r;
    },
    "notes.kiwiUntrash": async (args) => {
      const a = fields(args, "notes.kiwiUntrash", ["trashPath", "to", "baseVersion"]);
      const v = await vault();
      if (!v.kiwiUntrash) throw new CapabilityError("E_NO_TRASH", "this vault has no Kiwi trash");
      const r = await v.kiwiUntrash(a.trashPath, a.to, a.baseVersion);
      await deps.versions?.move((p) => (p === a.trashPath ? r.path : p));
      return r;
    },
    "notes.kiwiTrashList": async (args) => {
      fields(args, "notes.kiwiTrashList", []);
      const v = await vault();
      return { items: v.kiwiTrashList ? await v.kiwiTrashList() : [] };
    },
    "notes.reveal": async (args) => {
      const abs = await (await vault()).locate(fields(args, "notes.reveal", ["path"]).path);
      deps.reveal?.(abs);
      return true as const;
    },
    "files.open": async (args) => {
      const { abs, mode } = await (await vault()).locateFile(fields(args, "files.open", ["path"]).path);
      deps.openFile?.(abs, openMode(abs, mode));
      return true as const;
    },
    "notes.openPath": async (args) => {
      const asked = fields(args, "notes.openPath", ["path"]).path;
      if (typeof asked !== "string") throw new VaultError("E_BAD_ARGS", "path must be a string");
      // O caminho veio do texto do agente: confere de novo aqui (spec #17683), sem confiar em quem achou o link. Só um
      // arquivo de verdade dentro da pasta aberta, sem passar por link simbólico (`inside`), e que existe.
      const v = await vault();
      const opened = openTarget(asked);
      if (/\.md$/i.test(asked)) {
        const rel = notePath(asked);
        if (!lstatSync(await v.locate(rel), { throwIfNoEntry: false })?.isFile()) throw new VaultError("E_NOT_FOUND", `no note ${rel}`);
        deps.openInNotes?.(rel);
        return { opened };
      }
      const rel = filePath(asked);
      const { abs, mode } = await v.locateFile(rel);
      // Sem visualizador próprio, mas talvez texto (o `Dockerfile`, um `.vue`, T20047): o mesmo critério das Notas
      // (`loadAsText`, T19313). Lido como texto, em UTF-8 sem perda, sem o byte zero e no limite, abre nas Notas; um
      // binário ou grande demais vai ao app padrão, como antes, sem passar por um view que só diria "Abrir no app padrão".
      const target: OpenTarget = opened === "app" && mayBeText(rel) && (await opensAsText(v, rel)) ? "viewer" : opened;
      if (target === "app") deps.openFile?.(abs, openMode(abs, mode));
      else deps.openInNotes?.(rel);
      return { opened: target };
    },
    "files.read": async (args) => {
      const a = fields(args, "files.read", ["path", "as"]);
      return (await vault()).readFile(a.path, a.as ?? "binary");
    },
    "files.save": async (args) => {
      deps.userActive?.();
      const a = fields(args, "files.save", ["path", "content", "base64", "baseVersion", "snapshot"]);
      if (a.base64 !== undefined && a.content !== undefined) throw bad("files.save: send content or base64, not both");
      if (a.snapshot !== undefined && typeof a.snapshot !== "boolean") throw bad("files.save: snapshot must be true or false");
      const v = await vault();
      const binary = a.base64 !== undefined;
      if (binary && !v.saveFileBytes) throw bad("files.save: this vault can't save files from bytes");
      // O de antes (T21239): a 1ª versão de um arquivo sem histórico, e a cópia na hora do agente (`snapshot`). Só nesses
      // dois casos ele é lido (T22576): com histórico, o `record` não o usa, e a pessoa pagaria a leitura do arquivo
      // inteiro a cada gravação.
      const before = (await needsBefore(a.path, a.snapshot === true)) ? await fileContentOf(v, a.path, binary) : null;
      if (a.snapshot === true && deps.versions && before && before.version === a.baseVersion)
        await deps.versions.snapshot(before.path, before.content).catch((e) => console.error("[notes] versions:", e));
      const r = binary ? await v.saveFileBytes!(a.path, a.base64, a.baseVersion) : await v.saveFile(a.path, a.content, a.baseVersion);
      if (r.saved && deps.versions) {
        const now = binary ? new Uint8Array(Buffer.from(a.base64 as string, "base64")) : (a.content as string);
        await deps.versions.record(r.path, now, before?.content).catch((e) => console.error("[notes] versions:", e));
      }
      return r;
    },
    "files.versions": async (args) => {
      const p = filePath(fields(args, "files.versions", ["path"]).path);
      return { versions: deps.versions ? await deps.versions.list(p) : [] };
    },
    "files.version": async (args) => {
      const a = fields(args, "files.version", ["path", "id"]);
      const p = filePath(a.path);
      if (!deps.versions) throw new CapabilityError("E_NOT_FOUND", "no version history");
      const v = await versionOf(p, a.id);
      return typeof v.content === "string" ? { content: v.content, at: v.at } : { base64: Buffer.from(v.content).toString("base64"), at: v.at };
    },
    "files.restoreVersion": async (args) => {
      const a = fields(args, "files.restoreVersion", ["path", "id"]);
      const p = filePath(a.path);
      if (!deps.versions) throw new CapabilityError("E_NOT_FOUND", "no version history");
      const v = await vault();
      await deps.versions.flush(p);
      const old = await versionOf(p, a.id);
      const binary = typeof old.content !== "string";
      // O quadro (T22432) volta pelo `saveCanvas`, que só grava um JSON Canvas que abre.
      if (/\.canvas$/i.test(p) && typeof old.content === "string") {
        const cur = await v.getCanvas(p);
        await deps.versions.snapshot(cur.path, cur.content);
        const r = await v.saveCanvas(p, old.content, cur.version);
        if (!r.saved) return { saved: false as const, current: { path: r.current.path, size: Buffer.byteLength(r.current.content), version: r.current.version, text: r.current.content } };
        await deps.versions.snapshot(p, old.content);
        return { saved: true as const, path: r.path, size: Buffer.byteLength(old.content), version: r.version };
      }
      if (binary && !v.saveFileBytes) throw bad("files.restoreVersion: this vault can't save spreadsheets");
      const current = await fileContentOf(v, p, binary);
      if (!current) throw new CapabilityError("E_BAD_ARGS", `${p} can't be restored (too large, or not text)`);
      // O de agora vira uma versão antes (para dar para voltar do restaurar), e o restaurado também.
      await deps.versions.snapshot(p, current.content);
      const r = binary
        ? await v.saveFileBytes!(p, Buffer.from(old.content).toString("base64"), current.version)
        : await v.saveFile(p, old.content, current.version);
      if (r.saved) await deps.versions.snapshot(p, old.content);
      return r;
    },
    "files.editing": (args) => {
      const a = fields(args, "files.editing", ["path", "owner", "cell", "paragraph"]);
      if (typeof a.path !== "string" || !a.path) throw bad("files.editing: path is the file's path");
      if (typeof a.owner !== "string" || !a.owner || a.owner.length > 100) throw bad("files.editing: owner is a short name");
      // O parágrafo do docx com o cursor da pessoa (T21231).
      if (a.paragraph !== undefined) {
        if (a.cell !== undefined) throw bad("files.editing: cell or paragraph, not both");
        if (a.paragraph !== null && (typeof a.paragraph !== "string" || !a.paragraph || a.paragraph.length > 64)) throw bad("files.editing: paragraph is a paragraph id or null");
        deps.agent?.liveWrites.editing.setParagraph(a.owner, a.path.replace(/^\/+/, ""), a.paragraph as string | null);
        return { ok: true as const };
      }
      const c = (a.cell ?? null) as { sheet?: unknown; row?: unknown; col?: unknown } | null;
      if (c !== null) {
        const pos = (n: unknown) => Number.isInteger(n) && (n as number) >= 0;
        if (!c || typeof c !== "object" || typeof c.sheet !== "string" || !pos(c.row) || !pos(c.col)) throw bad("files.editing: cell is {sheet, row, col} or null");
      }
      deps.agent?.liveWrites.editing.set(a.owner, a.path.replace(/^\/+/, ""), c as { sheet: string; row: number; col: number } | null);
      return { ok: true as const };
    },
    "files.create": async (args) => {
      const a = fields(args, "files.create", ["folder", "name", "base64"]);
      if (typeof a.base64 !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(a.base64)) throw bad("files.create: base64 must be base64 text");
      return (await vault()).createFile(a.folder, a.name, new Uint8Array(Buffer.from(a.base64, "base64")));
    },
    "files.delete": async (args) => {
      const a = fields(args, "files.delete", ["path", "baseVersion"]);
      return (await vault()).deleteFile(a.path, a.baseVersion);
    },
    "files.rename": async (args) => {
      const a = fields(args, "files.rename", ["path", "newPath"]);
      const r = await (await vault()).renameFile(a.path, a.newPath);
      // O histórico vai junto (T21239), como o da nota.
      await deps.versions?.move((p) => (p === filePath(a.path) ? r.path : p));
      return r;
    },
    "notes.canvasGet": async (args) => (await vault()).getCanvas(fields(args, "notes.canvasGet", ["path"]).path),
    "notes.canvasSave": async (args) => {
      const a = fields(args, "notes.canvasSave", ["path", "content", "baseVersion"]);
      const v = await vault();
      // O quadro também tem histórico (T22432, issue #182), com as regras da nota: o JSON Canvas é texto.
      const before = (await needsBefore(a.path, false)) ? await v.getCanvas(a.path).catch(() => null) : null;
      const r = await v.saveCanvas(a.path, a.content, a.baseVersion);
      if (r.saved && deps.versions && typeof a.content === "string")
        await deps.versions.record(r.path, a.content, before?.content).catch((e) => console.error("[notes] versions:", e));
      return r;
    },
    "notes.canvasCreate": async (args) => {
      const a = fields(args, "notes.canvasCreate", ["folder", "title", "content"]);
      return (await vault()).createCanvas(a.folder, a.title, a.content);
    },
    "notes.canvasRename": async (args) => {
      const a = fields(args, "notes.canvasRename", ["from", "to"]);
      const r = await (await vault()).renameCanvas(a.from, a.to);
      // O histórico vai junto (T22432), como o do arquivo.
      await deps.versions?.move((p) => (p === filePath(a.from) ? r.path : p));
      return r;
    },
    "notes.daily": async (args) => {
      const a = fields(args, "notes.daily", ["date"]);
      return (await vault()).daily(a.date, (await deps.settings.load()).dailyFolder,
      );
    },
    "notes.createFromLink": async (args) => {
      const a = fields(args, "notes.createFromLink", ["link", "from"]);
      return (await vault()).createFromLink(a.link, a.from);
    },
    "notes.unlinkedMentions": async (args) => (await vault()).unlinkedMentions(fields(args, "notes.unlinkedMentions", ["path"]).path,
      ),
    "notes.linkMentions": async (args) => {
      const a = fields(args, "notes.linkMentions", ["path", "target"]);
      return (await vault()).linkMentions(a.path, a.target);
    },
    "trash.list": async (args) => {
      noArgs(args, "trash.list");
      return (await vault()).trashList();
    },
    "trash.empty": async (args) => {
      noArgs(args, "trash.empty");
      return (await vault()).trashEmpty();
    },
    "trash.reveal": (args) => {
      noArgs(args, "trash.reveal");
      deps.revealTrash?.();
      return true as const;
    },
    "folders.create": async (args) => (await vault()).createFolder(fields(args, "folders.create", ["path"]).path,
      ),
    "folders.rename": async (args) => {
      const a = fields(args, "folders.rename", ["path", "newPath"]);
      const v = await vault();
      await checkFolderMove(folderPath(a.path), folderPath(a.newPath));
      const r = await v.moveFolder(a.path, a.newPath);
      await followMove(moveUnder(folderPath(a.path), r.path));
      return r;
    },
    "folders.move": async (args) => {
      const a = fields(args, "folders.move", ["path", "parent"]);
      const from = folderPath(a.path);
      const parent = folderPath(a.parent ?? "");
      const name = from.split("/").at(-1) ?? "";
      const v = await vault();
      await checkFolderMove(from, parent ? `${parent}/${name}` : name);
      const r = await v.moveFolder(from, parent ? `${parent}/${name}` : name);
      await followMove(moveUnder(from, r.path));
      return r;
    },
    "folders.delete": async (args) => {
      const p = folderPath(fields(args, "folders.delete", ["path"]).path);
      const r = await (await vault()).deleteFolder(p);
      await fixPinned(dropUnder(p));
      return r;
    },
    "projects.list": async (args) => {
      fields(args, "projects.list", []);
      const v = await vault();
      const notes = await notesOf(v);
      return { projects: (await projectsFile().load()).map((e) => projectInfo(e, notes)), meetingsFolder };
    },
    "projects.mark": async (args) => {
      const a = fields(args, "projects.mark", ["folder", "outside"]);
      if (a.outside !== undefined) {
        if (a.folder !== undefined) throw bad("projects.mark: folder or outside, not both");
        return markOutside(a.outside);
      }
      if (typeof a.folder !== "string") throw bad("projects.mark: folder must be a string");
      const folder = folderPath(a.folder);
      const v = await vault();
      let created = false;
      const list = await projectsFile().update(async (list) => {
        if (list.some((e) => e.folder === folder)) return list;
        checkMark(folder, list, v.existing().folders, meetingsFolder);
        let main = mainNoteFor(folder);
        // Sem a nota com o nome da pasta, ela nasce só com o título; nenhuma outra nota muda.
        if (!v.existing().notes.has(main)) {
          const name = main.slice(folder.length + 1, -3);
          main = (await v.create(folder, name, `# ${name}\n`)).path;
          created = true;
        }
        const ino = v.noteInodes?.().get(main);
        const fino = dirIno(folder);
        return [...list, { folder, main, ...(ino !== undefined ? { mainIno: ino } : {}), ...(fino !== undefined ? { folderIno: fino } : {}) }];
      });
      const e = list.find((x) => x.folder === folder)!;
      return { project: projectInfo(e, await notesOf(v)), created };
    },
    "projects.unmark": async (args) => {
      const a = fields(args, "projects.unmark", ["folder"]);
      await vault();
      const e = await projectByFolder(a.folder, "projects.unmark");
      await projectsFile().update((list) => list.filter((x) => x.folder !== e.folder));
      return true as const;
    },
    "projects.setMain": async (args) => {
      const a = fields(args, "projects.setMain", ["folder", "note"]);
      const v = await vault();
      const e = await projectByFolder(a.folder, "projects.setMain");
      const note = notePath(a.note);
      if (!note.startsWith(`${e.folder}/`)) throw bad(`projects.setMain: ${note} não fica dentro de ${e.folder}`);
      if (!v.existing().notes.has(note)) throw new CapabilityError("E_NOT_FOUND", `projects.setMain: a nota ${note} não existe`);
      const ino = v.noteInodes?.().get(note);
      const list = await projectsFile().update((list) =>
        list.map((x) => (x.folder !== e.folder ? x : { ...x, main: note, ...(ino !== undefined ? { mainIno: ino } : { mainIno: undefined }) })),
      );
      return { project: projectInfo(list.find((x) => x.folder === e.folder)!, await notesOf(v)) };
    },
    "projects.find": async (args) => {
      const a = fields(args, "projects.find", ["start", "stop"]);
      if ((a.start !== undefined && a.start !== true) || (a.stop !== undefined && a.stop !== true)) throw bad("projects.find: start and stop must be true");
      if (a.stop) {
        search?.stop.abort();
        if (search?.view.state === "searching") search.view = { ...search.view, state: "stopped", found: [...search.view.found].sort(byRecent) };
      }
      if (a.start) await startSearch();
      return search?.view ?? { state: "idle", found: [], skipped: [] };
    },
    "projects.choose": async (args) => {
      fields(args, "projects.choose", []);
      if (!deps.chooseProjectFolder) return { path: null };
      return { path: (await deps.chooseProjectFolder()) ?? null };
    },
    "projects.reveal": async (args) => {
      const a = fields(args, "projects.reveal", ["path"]);
      if (typeof a.path !== "string") throw bad("projects.reveal: path must be a string");
      const want = real(path.resolve(a.path));
      await vault();
      // Só a pasta de fora de um projeto marcado: um link numa nota nunca abre outro caminho do Mac.
      if (!(await projectsFile().load()).some((e) => e.outside === want)) throw new CapabilityError("E_NOT_FOUND", "projects.reveal: essa pasta não é de um projeto");
      deps.reveal?.(want);
      return true as const;
    },
    "projects.status": async (args) => {
      const a = fields(args, "projects.status", ["folder"]);
      const v = await vault();
      const e = await projectByFolder(a.folder, "projects.status");
      return projectStatus(e, await notesOf(v), async (p) => (await v.get(p)).content);
    },
    "notes.search": async (args) => {
      const a = fields(args, "notes.search", ["query", "limit"]);
      const v = await vault();
      // O sentido só com o modelo já carregado e a busca ligada: a busca nunca espera o download (T6013).
      const text = typeof a.query === "string" && a.query.length <= 500 ? semanticQueryText(a.query) : "";
      const semantic = deps.semantic && text && (await deps.settings.load()).semanticSearch
        ? await deps.semantic.query(text, 50).catch((e) => {
          console.error("[semantic] query:", e);
          return undefined;
        })
        : undefined;
      let hits = v.search(a.query, a.limit, semantic);
      // Os arquivos de texto (T21240), depois das notas que acharam pelas palavras: o código, o json, o csv.
      const max = typeof a.limit === "number" ? a.limit : 20;
      if (deps.textIndex && v.fileInfo && hits.length < max) {
        const info = v.fileInfo.bind(v);
        const files = await deps.textIndex.search(a.query as string, max - hits.length, info).catch(() => []);
        if (files.length) {
          const exact = hits.filter((h) => !h.approx && !h.semantic);
          // O arquivo aproximado (passou do que a busca lê) vai com o aproximado das notas.
          hits = [...exact, ...files.filter((h) => !h.approx), ...hits.filter((h) => h.approx || h.semantic), ...files.filter((h) => h.approx)];
        }
      }
      // O texto das imagens e dos PDFs (T2709) completa a lista, depois do que achou nas notas.
      if (!deps.ocr || !(await deps.settings.load()).ocr) return hits;
      if (hits.length >= max) return hits;
      // O exato antes do aproximado (T2966), nas notas e nos anexos juntos; o resto da ordem fica como veio.
      const all = [...hits, ...(await attachmentHits(deps.ocr, v, a.query as string, hits, max)),
      ];
      return [...all.filter((h) => !h.approx), ...all.filter((h) => h.approx)];
    },
    "notes.semanticStatus": async (args): Promise<SemanticStatus> => {
      noArgs(args, "notes.semanticStatus");
      const enabled = (await deps.settings.load()).semanticSearch;
      if (!deps.semanticEngine || !deps.semantic) return { enabled, phase: "off", notes: 0, indexed: 0 };
      await vault();
      if (enabled) void deps.semanticEngine.start();
      return { enabled, ...deps.semanticEngine.state(), ...deps.semantic.status() };
    },
    "dictation.preciseStatus": async (args): Promise<PreciseStatus> => {
      noArgs(args, "dictation.preciseStatus");
      const live = deps.precise?.();
      if (live) return live;
      // Sem o helper de pé (ou sem sessão, no headless sem helper): só o que a configuração diz.
      const enabled = (await deps.settings.load()).preciseDictation;
      return { enabled, phase: enabled ? "waiting" : "off", size: modelBytes(WHISPER_SMALL) };
    },
    "catVoice.status": async (args) => {
      noArgs(args, "catVoice.status");
      return (await catVoice()).refresh();
    },
    "catVoice.download": async (args) => {
      noArgs(args, "catVoice.download");
      const v = await catVoice();
      // Volta na hora: o download leva minutos, e o andamento sai no `catVoice.status`. O erro vira o estado `error`.
      void deps.catVoice!.download().catch(() => {});
      return v.status();
    },
    "catVoice.cancel": async (args) => {
      noArgs(args, "catVoice.cancel");
      const v = await catVoice();
      await v.cancel();
      return v.status();
    },
    "catVoice.remove": async (args) => {
      noArgs(args, "catVoice.remove");
      const v = await catVoice();
      deps.catVoicePreview?.parar();
      await v.remove();
      return v.status();
    },
    "elevenLabs.status": async (args) => {
      noArgs(args, "elevenLabs.status");
      return elevenLabsStatus(elevenLabs());
    },
    "elevenLabs.setKey": async (args) => {
      const { key } = fields(args, "elevenLabs.setKey", ["key"]);
      const el = elevenLabs();
      const k = typeof key === "string" ? key.trim() : key;
      // A mensagem nunca leva a chave: ela some do erro, do log e da resposta.
      if (!isElevenLabsKeyShape(k)) throw bad("elevenLabs.setKey: key must be an ElevenLabs API key (no spaces)");
      await el.setKey(k);
      return elevenLabsStatus(el);
    },
    "elevenLabs.deleteKey": async (args) => {
      noArgs(args, "elevenLabs.deleteKey");
      const el = elevenLabs();
      await el.deleteKey();
      return elevenLabsStatus(el);
    },
    "elevenLabs.test": async (args) => {
      noArgs(args, "elevenLabs.test");
      const el = elevenLabs();
      if (!(await el.hasKey())) return { ok: false, reason: "no_key" } as const;
      const { locale } = appLocale((await deps.settings.load()).language, deps.systemLanguages?.() ?? []);
      try {
        await el.speakOnce(translate(locale, "agent.voice.el.testPhrase"));
        return { ok: true } as const;
      } catch (e) {
        const reason = (e as { reason?: unknown } | null)?.reason;
        return { ok: false, reason: isElevenLabsReason(reason) ? reason : "unknown" } as const;
      }
    },
    "googleTts.status": async (args) => {
      noArgs(args, "googleTts.status");
      return googleTtsStatus(googleTts());
    },
    "googleTts.setKey": async (args) => {
      const { key } = fields(args, "googleTts.setKey", ["key"]);
      const g = googleTts();
      const k = typeof key === "string" ? key.trim() : key;
      // A mensagem nunca leva a chave: ela some do erro, do log e da resposta.
      if (!isGoogleTtsKeyShape(k)) throw bad("googleTts.setKey: key must be a Google Cloud API key (no spaces)");
      await g.setKey(k);
      return googleTtsStatus(g);
    },
    "googleTts.deleteKey": async (args) => {
      noArgs(args, "googleTts.deleteKey");
      const g = googleTts();
      await g.deleteKey();
      return googleTtsStatus(g);
    },
    "googleTts.voices": async (args) => {
      noArgs(args, "googleTts.voices");
      const g = googleTts();
      if (!(await g.hasKey())) return { ok: false, reason: "no_key" } as const;
      try {
        const { languageCode, voices } = await g.voices();
        return { ok: true, languageCode, voices } as const;
      } catch (e) {
        return { ok: false, reason: googleReason(e) } as const;
      }
    },
    "googleTts.test": async (args) => {
      noArgs(args, "googleTts.test");
      const g = googleTts();
      if (!(await g.hasKey())) return { ok: false, reason: "no_key" } as const;
      const { locale } = appLocale((await deps.settings.load()).language, deps.systemLanguages?.() ?? []);
      try {
        await g.speakOnce(translate(locale, "agent.voice.el.testPhrase"));
        return { ok: true } as const;
      } catch (e) {
        return { ok: false, reason: googleReason(e) } as const;
      }
    },
    "catVoice.preview": async (args) => {
      const { id } = fields(args, "catVoice.preview", ["id"]);
      const v = await catVoice();
      if (id === null) {
        deps.catVoicePreview?.parar();
        return v.status();
      }
      if (!isCatVoiceId(id)) throw bad("catVoice.preview: id must be one of the cat voices, or null");
      if (!deps.catVoicePreview) throw new CapabilityError("E_UNAVAILABLE", "cat voice preview unavailable");
      // Só a voz que está no disco: o Ouvir nunca baixa (sem o modelo, a linha mostra o botão de baixar).
      const s = await v.refresh();
      if (!s.model || s.voices.find((x) => x.id === id)?.state !== "ready") throw new CapabilityError("E_UNAVAILABLE", `the voice ${id} isn't downloaded`);
      // Volta na hora: a prévia toca por segundos, e o `preview` do status diz qual está tocando.
      void deps.catVoicePreview.ouvir(id).catch(() => {});
      return v.status();
    },
    "notes.backlinks": async (args) => (await vault()).backlinks(fields(args, "notes.backlinks", ["path"]).path),
    "notes.resolve": async (args) => (await vault()).resolve(fields(args, "notes.resolve", ["link"]).link),
    "notes.embed": async (args) => (await vault()).embed(fields(args, "notes.embed", ["link"]).link),
    "notes.tags": async (args) => {
      noArgs(args, "notes.tags");
      return { tags: (await vault()).tags() };
    },
    "notes.templates": async (args) => {
      noArgs(args, "notes.templates");
      const folder = (await deps.settings.load()).templatesFolder;
      return { folder, templates: (await vault()).templates(folder) };
    },
    "attachments.save": async (args) => {
      const a = fields(args, "attachments.save", ["name", "data"]);
      await vault();
      return attachments().save(a.name, a.data);
    },
    "attachments.read": async (args) => {
      const a = fields(args, "attachments.read", ["link"]);
      await vault();
      return attachments().read(a.link);
    },
    "attachments.rename": async (args) => {
      const a = fields(args, "attachments.rename", ["path", "newPath"]);
      await vault();
      return attachments().rename(a.path, a.newPath);
    },
    "images.remote": async (args) => {
      const a = fields(args, "images.remote", ["url"]);
      if (!deps.remoteImage) throw new CapabilityError("E_NO_REMOTE_IMAGES", "this host does not load remote images",
        );
      try {
        const url = optionalString(a.url, "url", 8192);
        if (!url) throw bad("images.remote: url is required");
        return await deps.remoteImage(url);
      } catch (e) {
        if (e instanceof RemoteImageError) throw new CapabilityError(e.code, e.message);
        throw e;
      }
    },
    "shortcuts.record": async (args) => {
      // `bareKey` (1.27.0): gravando o cancelar do ditado, onde uma tecla nomeada sozinha (⌫, ↩) também vale.
      const a = object(args ?? {}, "shortcuts.record");
      for (const k of Object.keys(a)) if (k !== "bareKey") throw bad(`shortcuts.record: unknown field ${k}`);
      if (a.bareKey !== undefined && typeof a.bareKey !== "boolean") throw bad("shortcuts.record: bareKey must be true or false");
      if (!deps.shortcuts) throw new CapabilityError("E_NO_HELPER", "shortcuts.record needs the helper's keyboard tap");
      try {
        return { shortcut: await deps.shortcuts.record(a.bareKey === true) };
      } catch (e) {
        const code = e instanceof Error ? e.message : String(e);
        if (code === "cancelled" || code === "aborted") throw new CapabilityError("E_CANCELLED", "shortcuts.record: cancelled");
        if (code === "invalid_shortcut") throw bad("shortcuts.record: that is not a shortcut (a plain letter, or ⇧ and a letter)");
        throw new CapabilityError("E_NO_HELPER", `shortcuts.record: ${code}`);
      }
    },
    "shortcuts.cancelRecord": (args) => {
      noArgs(args, "shortcuts.cancelRecord");
      deps.shortcuts?.cancel();
      return {};
    },
    "audio.inputs": async (args) => {
      noArgs(args, "audio.inputs");
      const got = await deps.audioInputs?.();
      if (!got) throw new CapabilityError("E_NO_HELPER", "the helper is not running, or does not list audio inputs",
        );
      return got;
    },
    "home.today": async (args) => {
      noArgs(args, "home.today");
      return homeToday(await homeSources());
    },
    "home.pending": async (args) => {
      noArgs(args, "home.pending");
      return homePending(await homeSources());
    },
    "home.week": async (args) => {
      noArgs(args, "home.week");
      return homeWeek(await homeSources());
    },
    "calendar.items": async (args) => {
      const a = fields(args, "calendar.items", ["from", "to"]);
      return cal(() => calendar.items({ from: a.from as string, to: a.to as string }));
    },
    "calendar.search": async (args) => {
      const a = fields(args, "calendar.search", ["query"]);
      return cal(() => calendar.search({ query: a.query as string }));
    },
    "calendar.create": async (args) => {
      const a = fields(args, "calendar.create", ["kind", "title", "project", "start", "end", "allDay", "notify", "repeat", "undo"]);
      return cal(() => calendar.create(a as unknown as CalendarCreate));
    },
    "calendar.freeName": async (args) => {
      const a = fields(args, "calendar.freeName", ["project", "title"]);
      return cal(() => calendar.freeName({ project: (a.project ?? null) as string | null, title: a.title as string }));
    },
    "calendar.update": async (args) => {
      const a = fields(args, "calendar.update", ["id", "title", "start", "end", "allDay", "done", "notify", "kind", "repeat", "only", "project", "text", "undo"]);
      return cal(() => calendar.update(a as unknown as CalendarUpdate));
    },
    "calendar.duplicate": async (args) => {
      const a = fields(args, "calendar.duplicate", ["id", "undo"]);
      return cal(() => calendar.duplicate(a as unknown as CalendarDuplicate));
    },
    "calendar.source": async (args) => {
      const a = fields(args, "calendar.source", ["id"]);
      return cal(() => calendar.source(a.id));
    },
    "calendar.delete": async (args) => {
      const a = fields(args, "calendar.delete", ["id", "only"]);
      return cal(() => calendar.delete(a as unknown as CalendarDelete));
    },
    "calendar.restore": async (args) => {
      const a = fields(args, "calendar.restore", ["id", "path", "at", "removed", "added", "prev", "gone"]);
      return cal(() => calendar.restore(a as unknown as CalendarUndo));
    },
    "meetings.list": async (args) => {
      noArgs(args, "meetings.list");
      // "Gravando" é só a da gravação de agora (T7938), não toda nota sem `end`.
      const live = deps.meetings?.live() ?? NOT_RECORDING;
      return { meetings: await listMeetings(await vault(), live.recording ? live.session : null) };
    },
    "meetings.live": (args) => {
      noArgs(args, "meetings.live");
      return deps.meetings?.live() ?? NOT_RECORDING;
    },
    "meetings.stop": async (args) => {
      noArgs(args, "meetings.stop");
      await meetingCall((host) => host.stop());
      return true as const;
    },
    "meetings.pauseMine": async (args) => {
      const paused = fields(args, "meetings.pauseMine", ["paused"]).paused;
      if (typeof paused !== "boolean") throw bad("meetings.pauseMine: paused must be true or false");
      await meetingCall((host) => host.setMinePaused(paused));
      return true as const;
    },
    // O agente (1.41.0, T8678): sem tela ainda; nada liga, baixa nem pede sozinho.
    "agent.status": (args) => {
      const a = object(args, "agent.status");
      const extra = Object.keys(a).filter((k) => k !== "refresh");
      if (extra.length) throw bad(`agent.status: unknown arg ${extra[0]}`);
      if (a.refresh !== undefined && typeof a.refresh !== "boolean") throw bad("agent.status: refresh must be true or false");
      return agentCall((agent) => agent.status(a.refresh === true));
    },
    "agent.enable": (args) => {
      const a = object(args, "agent.enable");
      const extra = Object.keys(a).filter((k) => k !== "consent");
      if (extra.length) throw bad(`agent.enable: unknown arg ${extra[0]}`);
      if (a.consent !== undefined && typeof a.consent !== "boolean") throw bad("agent.enable: consent must be true or false");
      return agentCall((agent) => agent.enable(a.consent === true));
    },
    "agent.disable": (args) => {
      noArgs(args, "agent.disable");
      return agentCall((agent) => agent.disable());
    },
    "agent.download": (args) => {
      noArgs(args, "agent.download");
      return agentCall((agent) => agent.startDownload());
    },
    "agent.ask": (args) => {
      const { text, origin } = fields(args, "agent.ask", ["text", "origin"]);
      if (typeof text !== "string") throw bad("agent.ask: text must be a string");
      // De onde veio (T35285): a barra do Calendário marca o dela, e a resposta fica só nela.
      if (origin !== undefined && !AGENT_ASK_ORIGINS.includes(origin as AgentAskOrigin)) throw bad(`agent.ask: origin must be one of ${AGENT_ASK_ORIGINS.join(", ")}`);
      return agentCall((agent) => agent.ask(text, origin === undefined ? {} : { origin: origin as AgentAskOrigin }));
    },
    "agent.cancel": (args) => {
      noArgs(args, "agent.cancel");
      return agentCall((agent) => agent.cancel());
    },
    "agent.remove": (args) => {
      noArgs(args, "agent.remove");
      return agentCall((agent) => agent.remove());
    },
    "agent.configure": (args) => {
      const a = object(args, "agent.configure");
      const extra = Object.keys(a).filter((k) => k !== "model" && k !== "effort" && k !== "economy" && k !== "controlShortcut" && k !== "showSpokenText" && k !== "catSpeaks" && k !== "meetings" && k !== "summary" && k !== "instructions" && k !== "webSearch" && k !== "terminalMcp" && k !== "onboarding" && k !== "routines" && k !== "kind");
      if (extra.length) throw bad(`agent.configure: unknown arg ${extra[0]}`);
      // Qual agente (spec #24666): o Claude Code ou o Gemini.
      if (a.kind !== undefined && !isAgentKind(a.kind)) throw bad(`agent.configure: kind must be one of ${AGENT_KINDS.join(", ")}`);
      for (const k of ["model", "effort"] as const) {
        if (a[k] !== undefined && !isAgentChoice(a[k])) throw bad(`agent.configure: ${k} must be an option id (letters, digits, dot, dash, underscore)`);
      }
      if (a.economy !== undefined && typeof a.economy !== "boolean") throw bad("agent.configure: economy must be true or false");
      if (a.controlShortcut !== undefined && typeof a.controlShortcut !== "boolean") throw bad("agent.configure: controlShortcut must be a boolean");
      if (a.showSpokenText !== undefined && typeof a.showSpokenText !== "boolean") throw bad("agent.configure: showSpokenText must be a boolean");
      if (a.catSpeaks !== undefined && typeof a.catSpeaks !== "boolean") throw bad("agent.configure: catSpeaks must be a boolean");
      if (a.meetings !== undefined && (!a.meetings || typeof a.meetings !== "object" || Array.isArray(a.meetings))) throw bad("agent.configure: meetings must be an object");
      if (a.summary !== undefined && (!a.summary || typeof a.summary !== "object" || Array.isArray(a.summary))) throw bad("agent.configure: summary must be an object");
      if (a.instructions !== undefined && (typeof a.instructions !== "string" || a.instructions.length > 2000))
        throw bad("agent.configure: instructions must be a text up to 2000 characters");
      if (a.webSearch !== undefined && typeof a.webSearch !== "boolean") throw bad("agent.configure: webSearch must be a boolean");
      // Um servidor MCP do terminal (spec #104, L5): o nome de um da lista, e ligar ou desligar.
      if (a.terminalMcp !== undefined) {
        const m = a.terminalMcp as Record<string, unknown>;
        if (!m || typeof m !== "object" || Array.isArray(m) || Object.keys(m).some((k) => k !== "name" && k !== "on") || typeof m.on !== "boolean" || typeof m.name !== "string" || !validMcpName(m.name))
          throw bad("agent.configure: terminalMcp must be {name, on} with the name of a server in the list");
      }
      if (a.onboarding !== undefined) {
        const o = a.onboarding as Record<string, unknown>;
        if (!o || typeof o !== "object" || Array.isArray(o) || Object.keys(o).some((k) => k !== "state" && k !== "step"))
          throw bad("agent.configure: onboarding must be {state?, step?}");
        if (o.state !== undefined && o.state !== "open" && o.state !== "done") throw bad('agent.configure: onboarding.state must be "open" or "done"');
        if (o.step !== undefined && (typeof o.step !== "number" || !Number.isInteger(o.step) || o.step < 1 || o.step > ONBOARDING_STEPS.length))
          throw bad(`agent.configure: onboarding.step must be an integer from 1 to ${ONBOARDING_STEPS.length}`);
      }
      // As rotinas (spec #12150): só o que a pessoa muda (liga/desliga, a hora, o dia e a pasta), rotina por rotina.
      if (a.routines !== undefined) {
        const r = a.routines as Record<string, unknown>;
        if (!r || typeof r !== "object" || Array.isArray(r) || Object.keys(r).some((k) => !isRoutineKind(k)))
          throw bad(`agent.configure: routines must be {${ROUTINE_KINDS.join("?, ")}?}`);
        for (const [kind, v] of Object.entries(r)) {
          const o = v as Record<string, unknown>;
          if (!o || typeof o !== "object" || Array.isArray(o) || Object.keys(o).some((k) => k !== "on" && k !== "time" && k !== "weekday" && k !== "folder"))
            throw bad(`agent.configure: routines.${kind} must be {on?, time?, weekday?, folder?}`);
          if (o.on !== undefined && typeof o.on !== "boolean") throw bad(`agent.configure: routines.${kind}.on must be a boolean`);
          if (o.time !== undefined && !isRoutineTime(o.time)) throw bad(`agent.configure: routines.${kind}.time must be HH:MM`);
          if (o.weekday !== undefined && (kind !== "weekly" || typeof o.weekday !== "number" || !Number.isInteger(o.weekday) || o.weekday < 0 || o.weekday > 6))
            throw bad(`agent.configure: routines.${kind}.weekday must be an integer from 0 (Sunday) to 6, only for weekly`);
          if (o.folder !== undefined && routineFolder(o.folder) === null) throw bad(`agent.configure: routines.${kind}.folder must be a folder of the vault`);
        }
      }
      return agentCall((agent) =>
        agent.configure({
          ...(a.kind !== undefined ? { kind: a.kind as AgentKind } : {}),
          model: a.model as string | undefined,
          effort: a.effort as string | undefined,
          economy: a.economy as boolean | undefined,
          ...(a.controlShortcut !== undefined ? { controlShortcut: a.controlShortcut as boolean } : {}),
          ...(a.showSpokenText !== undefined ? { showSpokenText: a.showSpokenText as boolean } : {}),
          ...(a.catSpeaks !== undefined ? { catSpeaks: a.catSpeaks as boolean } : {}),
          ...(a.meetings !== undefined ? { meetings: a.meetings } : {}),
          ...(a.summary !== undefined ? { summary: a.summary } : {}),
          ...(a.instructions !== undefined ? { instructions: a.instructions as string } : {}),
          ...(a.webSearch !== undefined ? { webSearch: a.webSearch as boolean } : {}),
          ...(a.terminalMcp !== undefined ? { terminalMcp: a.terminalMcp as { name: string; on: boolean } } : {}),
          ...(a.onboarding !== undefined ? { onboarding: a.onboarding } : {}),
          ...(a.routines !== undefined ? { routines: a.routines } : {}),
        }),
      );
    },
    "agent.activity": (args) => {
      const a = object(args, "agent.activity");
      const extra = Object.keys(a).filter((k) => k !== "limit");
      if (extra.length) throw bad(`agent.activity: unknown arg ${extra[0]}`);
      if (a.limit !== undefined && (typeof a.limit !== "number" || !Number.isInteger(a.limit) || a.limit < 1 || a.limit > ACTIVITY_LIST_MAX))
        throw bad(`agent.activity: limit must be an integer from 1 to ${ACTIVITY_LIST_MAX}`);
      return agentCall(async (agent) => ({ requests: await agent.activityLog(a.limit as number | undefined) }));
    },
    "agent.undo": (args) => {
      const a = fields(args, "agent.undo", ["request", "change"]);
      if (typeof a.request !== "string" || !a.request) throw bad("agent.undo: request must be the id of a request");
      if (a.change !== undefined && (!Number.isInteger(a.change) || (a.change as number) < 1))
        throw bad("agent.undo: change must be an integer from 1");
      return agentCall((agent) => agent.undo(a.request as string, a.change as number | undefined));
    },
    // A pergunta na dúvida (spec #9873): o cartão, a resposta, a lista do que já foi respondido e o esquecer.
    "agent.question": (args) => {
      noArgs(args, "agent.question");
      return agentCall(async (agent) => agent.question());
    },
    "agent.answer": (args) => {
      const a = fields(args, "agent.answer", ["card", "request", "fingerprint", "answer", "all"]);
      for (const k of ["card", "request", "fingerprint"] as const)
        if (a[k] !== undefined && (typeof a[k] !== "string" || !a[k])) throw bad(`agent.answer: ${k} must be a string`);
      if (a.answer !== undefined && a.answer !== "send" && a.answer !== "hold") throw bad('agent.answer: answer must be "send" or "hold"');
      if (a.all !== undefined && a.all !== "hold") throw bad('agent.answer: all must be "hold"');
      return agentCall((agent) => agent.answerDoubt(a as Parameters<typeof agent.answerDoubt>[0]));
    },
    "agent.answers": (args) => {
      noArgs(args, "agent.answers");
      return agentCall(async (agent) => ({ answers: agent.answersList() }));
    },
    "agent.forget": (args) => {
      const a = fields(args, "agent.forget", ["fingerprint"]);
      if (typeof a.fingerprint !== "string" || !/^[0-9a-f]{64}$/.test(a.fingerprint)) throw bad("agent.forget: fingerprint must be a fingerprint");
      return agentCall(async (agent) => agent.forgetAnswer(a.fingerprint as string));
    },
    "agent.notice": (args) => {
      noArgs(args, "agent.notice");
      return agentCall((agent) => agent.noticeState());
    },
    "agent.noticeAllow": (args) => {
      noArgs(args, "agent.noticeAllow");
      return agentCall((agent) => agent.noticeAllow());
    },
    "agent.noticeSet": (args) => {
      const a = fields(args, "agent.noticeSet", ["enabled"]);
      if (typeof a.enabled !== "boolean") throw bad("agent.noticeSet: enabled must be true or false");
      return agentCall((agent) => agent.noticeSet(a.enabled as boolean));
    },
    "agent.usage": (args) => {
      noArgs(args, "agent.usage");
      return agentCall(async (agent) => agent.usageView());
    },
    "agent.usageRefresh": (args) => {
      noArgs(args, "agent.usageRefresh");
      return agentCall((agent) => agent.usageRefresh());
    },
    "agent.prepare": (args) => {
      noArgs(args, "agent.prepare");
      return agentCall((agent) => agent.prepare());
    },
    "agent.usageClear": (args) => {
      noArgs(args, "agent.usageClear");
      return agentCall(async (agent) => agent.usageClear());
    },
    "agent.trails": (args) => {
      noArgs(args, "agent.trails");
      return agentCall(async (agent) => agent.trails());
    },
    "agent.trailDelete": (args) => {
      const a = fields(args, "agent.trailDelete", ["id"]);
      if (typeof a.id !== "string" || !a.id) throw bad("agent.trailDelete: id must be a string");
      return agentCall(async (agent) => agent.trailDelete(a.id as string));
    },
    // A conversa nova (T13835): nada vai ao agente agora; a janela fecha no próximo pedido.
    "agent.newConversation": (args) => {
      noArgs(args, "agent.newConversation");
      return agentCall(async (agent) => {
        agent.newConversation();
        return { ok: true as const };
      });
    },
    // O aberto na janela Notas (T14359, T19969): a nota ou o arquivo, só o caminho, na memória do serviço, para o faro
    // saber o que é "essa nota" e "esse arquivo".
    "agent.openNote": (args) => {
      const path = (args as { path?: unknown } | null)?.path;
      if (path !== null && (typeof path !== "string" || path.length > 2000))
        throw Object.assign(new Error("agent.openNote: path é o caminho da nota ou do arquivo aberto, ou null"), { code: "E_BAD_ARGS" });
      return agentCall(async (agent) => {
        agent.setOpenNote(path);
        return { ok: true as const };
      });
    },
    // O Modelo de nota (spec #11102): um arquivo legível do cofre. Gravar não reescreve nenhuma nota.
    "agent.noteModel": async (args) => {
      noArgs(args, "agent.noteModel");
      return { model: readNoteModel(deps.notes.root), saved: noteModelSaved(deps.notes.root) };
    },
    "agent.noteModelSet": async (args) => {
      const a = fields(args, "agent.noteModelSet", ["model"]);
      if (!a.model || typeof a.model !== "object") throw bad("agent.noteModelSet: model must be an object");
      return writeNoteModel(deps.notes.root, a.model as NoteModel);
    },
    // A reunião vira nota do projeto (spec #8360): a proposta só se escreve no [Aplicar] da pessoa.
    "agent.proposals": (args) => {
      noArgs(args, "agent.proposals");
      return agentCall(async (agent) => ({ proposals: await agent.proposalsList() }));
    },
    "agent.proposal": (args) => {
      const a = fields(args, "agent.proposal", ["id"]);
      if (typeof a.id !== "string" || !a.id) throw bad("agent.proposal: id must be the id of a proposal");
      return agentCall((agent) => agent.proposalView(a.id as string));
    },
    "agent.proposalChoose": (args) => {
      const a = fields(args, "agent.proposalChoose", ["id", "folder"]);
      if (typeof a.id !== "string" || !a.id) throw bad("agent.proposalChoose: id must be the id of a proposal");
      if (a.folder !== null && (typeof a.folder !== "string" || !a.folder)) throw bad("agent.proposalChoose: folder must be a project folder or null");
      return agentCall((agent) => agent.proposalChoose(a.id as string, a.folder as string | null));
    },
    "agent.proposalApply": (args) => {
      const a = fields(args, "agent.proposalApply", ["id", "routine"]);
      if (typeof a.id !== "string" || !a.id) throw bad("agent.proposalApply: id must be the id of a proposal");
      // A rotina ajustada no cartão (spec #12944): os campos são conferidos pelo serviço, que diz qual não vale.
      if (a.routine !== undefined && (!a.routine || typeof a.routine !== "object" || Array.isArray(a.routine)))
        throw bad("agent.proposalApply: routine must be {name, prompt, time, days, folder}");
      return agentCall((agent) => agent.proposalApply(a.id as string, a.routine));
    },
    "agent.proposalPrepare": (args) => {
      const a = fields(args, "agent.proposalPrepare", ["id"]);
      if (typeof a.id !== "string" || !a.id) throw bad("agent.proposalPrepare: id must be the id of a proposal");
      return agentCall((agent) => agent.proposalPrepare(a.id as string));
    },
    // "Rodar agora" numa rotina (spec #12150).
    "agent.routineRun": (args) => {
      const a = fields(args, "agent.routineRun", ["kind", "id"]);
      // Uma rotina nova vai pelo id (spec #12944).
      if (a.id !== undefined) {
        if (a.kind !== undefined || !isCustomRoutineId(a.id)) throw bad("agent.routineRun: id must be the id of a routine (r-xxxxxxxx), without kind");
        return agentCall((agent) => agent.routineRun({ kind: "custom", id: a.id as string }));
      }
      if (!isRoutineKind(a.kind)) throw bad(`agent.routineRun: kind must be ${ROUTINE_KINDS.join(" or ")}, or id a routine's id`);
      return agentCall((agent) => agent.routineRun({ kind: a.kind as "daily" | "weekly" }));
    },
    // As rotinas novas (spec #12944): aqui só a forma; o serviço confere cada campo e diz qual não vale.
    "agent.routineCreate": (args) => {
      const a = fields(args, "agent.routineCreate", ["name", "prompt", "time", "days", "folder"]);
      return agentCall((agent) => agent.routineCreate(a));
    },
    "agent.routineUpdate": (args) => {
      const a = fields(args, "agent.routineUpdate", ["id", "on", "name", "prompt", "time", "days", "folder"]);
      if (!isCustomRoutineId(a.id)) throw bad("agent.routineUpdate: id must be the id of a routine (r-xxxxxxxx)");
      if (a.on !== undefined && typeof a.on !== "boolean") throw bad("agent.routineUpdate: on must be a boolean");
      const { id, ...patch } = a;
      return agentCall((agent) => agent.routineUpdate(id as string, patch as Parameters<typeof agent.routineUpdate>[1]));
    },
    "agent.routineDelete": (args) => {
      const a = fields(args, "agent.routineDelete", ["id"]);
      if (!isCustomRoutineId(a.id)) throw bad("agent.routineDelete: id must be the id of a routine (r-xxxxxxxx)");
      return agentCall((agent) => agent.routineDelete(a.id as string));
    },
    "agent.proposalDiscard": (args) => {
      const a = fields(args, "agent.proposalDiscard", ["id"]);
      if (typeof a.id !== "string" || !a.id) throw bad("agent.proposalDiscard: id must be the id of a proposal");
      return agentCall((agent) => agent.proposalDiscard(a.id as string));
    },
    // A memória do agente (spec #11469): o que ele sabe sobre a pessoa, no cofre.
    "agent.memory": (args) => {
      noArgs(args, "agent.memory");
      return agentCall((agent) => agent.memoryView());
    },
    "agent.memoryUndo": (args) => {
      const a = fields(args, "agent.memoryUndo", ["id"]);
      if (typeof a.id !== "string" || !a.id) throw bad("agent.memoryUndo: id must be the id of a memory change");
      return agentCall((agent) => agent.memoryUndo(a.id as string));
    },
    "agent.memorySet": (args) => {
      const a = fields(args, "agent.memorySet", ["facts", "skipped"]);
      if (!Array.isArray(a.facts) || a.facts.some((f) => typeof f !== "string")) throw bad("agent.memorySet: facts must be a list of texts");
      if (a.skipped !== undefined && (!Array.isArray(a.skipped) || a.skipped.some((f) => typeof f !== "string")))
        throw bad("agent.memorySet: skipped must be a list of texts");
      return agentCall((agent) => agent.memorySet(a.facts, a.skipped as string[] | undefined));
    },
    "agent.memoryClear": (args) => {
      noArgs(args, "agent.memoryClear");
      return agentCall((agent) => agent.memoryClear());
    },
    "agent.guardPreview": (args) => {
      const a = fields(args, "agent.guardPreview", ["text"]);
      if (typeof a.text !== "string" || a.text.length > 2000) throw bad("agent.guardPreview: text must be a text up to 2000 characters");
      return agentCall((agent) => agent.guardPreview(a.text as string));
    },
    "agent.change": (args) => {
      const a = fields(args, "agent.change", ["request", "change"]);
      if (typeof a.request !== "string" || !a.request) throw bad("agent.change: request must be the id of a request");
      if (!Number.isInteger(a.change) || (a.change as number) < 1) throw bad("agent.change: change must be an integer from 1");
      return agentCall((agent) => agent.changeView(a.request as string, a.change as number));
    },
  };
  // A lista do contrato e os handlers andam juntos.
  for (const cap of UI_CAPABILITIES) if (!handlers[cap]) throw new Error(`no handler for ${cap}`);
  return diskFull(handlers);
}

export type { HistoryEntry };

/** O `pinned` do `settings.set`: caminhos de nota ou pasta do vault, sem repetir, até `MAX_PINNED`. */
function pinnedList(value: unknown): string[] {
  if (!Array.isArray(value)) throw bad("pinned must be a list of note or folder paths");
  if (value.length > MAX_PINNED) throw bad(`pinned has more than ${MAX_PINNED} items`);
  const out: string[] = [];
  for (const v of value) {
    let p: string;
    try {
      p = typeof v === "string" && /\.md$/i.test(v) ? notePath(v) : folderPath(v);
    } catch (e) {
      throw e instanceof VaultError ? new CapabilityError(e.code, `pinned: ${e.message}`) : e;
    }
    if (!p) throw bad("pinned can't hold the vault root");
    if (!out.includes(p)) out.push(p);
  }
  return out;
}

/** Um arquivo sem visualizador abre como texto nas Notas (T20047): o mesmo que o `loadAsText` da UI confere. */
async function opensAsText(v: { readFile(path: unknown, as?: unknown): Promise<FileContent> }, rel: string): Promise<boolean> {
  const file = await v.readFile(rel, "text").catch(() => null);
  return !!file && !("tooLarge" in file) && "text" in file && !file.readOnly && looksLikeText(file.text);
}
