import { NO_SPELLING, spellingResult, type SpellingResult } from "../shared/spelling.ts";
// A sessão de ditado do app (T58): o sidecar, o fluxo do ditado e o que precisa ficar em sincronia com
// os arquivos (o dicionário vai para o STT no `config.set`, a cada `ready` e a cada mudança).

import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { sidecarLlm } from "../cleanup/index.ts";
import { CorrectionOffers, learnFromService } from "./learn-dictionary.ts";
import { ServiceSocket, serviceSocketPath } from "./service-socket.ts";
import type { LlmMode } from "../cleanup/types.ts";
import { followLocale, sendLocale, syncHelper } from "./helper-locale.ts";
import { type Command, defaultSocketPath, type Event, type LearnAnswer, type LlmStatus, type Permission, type Permissions } from "../shared/ipc.ts";
import type { AudioInputs } from "../shared/microphone.ts";
import { GLOBAL_SHORTCUT_IDS } from "../shared/shortcuts.ts";
import { listAudioInputs } from "./audio-inputs.ts";
import type { DictionaryTerm } from "../store/dictionary.ts";
import { DEFAULT_SETTINGS, type AppSettings } from "../store/settings.ts";
import type { Snippet } from "../store/snippets.ts";
import { Dictation } from "./dictation.ts";
import type { SetupModel, SetupStatus } from "../shared/first-run.ts";
import { fileAskedStore, missing, PermissionFlow } from "./permissions.ts";
import { MeetingLiveTracker } from "./meetings.ts";
import { MeetingAcks } from "./meeting-acks.ts";
import { Sidecar, SidecarError, type SupervisorStatus } from "./sidecar.ts";
import { MeetingNoteSession } from "./meeting-notes.ts";
import { PreciseDictation } from "./precise-dictation.ts";
import { RecoveryError } from "../store/recording-recovery.ts";
import { stores } from "./stores.ts";
import { mainLocale } from "./locale.ts";
import type { Locale } from "../shared/i18n/index.ts";

/** O helper que vai dentro do .app (o `copy` do electrobun.config.ts), ou `KIWI_HELPER`. */
export function helperPath(viewsFolder: string): string {
  return process.env.KIWI_HELPER || path.join(viewsFolder, "..", "bin", "kiwi-helper");
}

/** Um socket unix aceita no máximo ~104 bytes de caminho: um `KIWI_DATA_DIR` fundo cai no tmp. */
export function socketPathFor(dir: string, fallbackDir = os.tmpdir()): string {
  if (!process.env.KIWI_DATA_DIR) return defaultSocketPath();
  const p = path.join(dir, "sidecar.sock");
  return Buffer.byteLength(p) <= 100 ? p : path.join(fallbackDir, `kiwi-${process.pid}.sock`);
}

/** O que o `config.set {dictionary}` leva: só a grafia, ou a grafia com os aliases. */
export const sttDictionary = (terms: DictionaryTerm[]) =>
  terms.map((t) => (t.aliases.length ? { term: t.term, aliases: t.aliases } : t.term));

/**
 * O dicionário e os snippets dos arquivos. Os dois são editáveis à mão: um JSON estragado vale como lista vazia, com
 * um aviso, em vez de uma rejeição sem tratamento que derruba o processo do Bun (T914). O arquivo fica como está:
 * só a janela grava, e ela não grava enquanto não conseguiu ler.
 */
export async function loadLists(
  from: { dictionary: { load(): Promise<DictionaryTerm[]>; file: string }; snippets: { load(): Promise<Snippet[]>; file: string } },
  warn: (message: string) => void = console.warn,
): Promise<{ terms: DictionaryTerm[]; snippets: Snippet[] }> {
  const orEmpty = <T>(load: Promise<T[]>, file: string) =>
    load.catch((e) => {
      warn(`[session] couldn't read ${path.basename(file)} (${e instanceof Error ? e.message : String(e)}); using an empty list`);
      return [] as T[];
    });
  const [terms, snippets] = await Promise.all([
    orEmpty(from.dictionary.load(), from.dictionary.file),
    orEmpty(from.snippets.load(), from.snippets.file),
  ]);
  return { terms, snippets };
}

export type SttState = Extract<Event, { type: "stt.status" }>["state"] | "starting";

export interface SessionStatus {
  supervision?: SupervisorStatus;
  connected: boolean;
  stt: SttState;
  /** O modelo do boosting do vocabulário (T1973); `undefined` até o helper dizer. */
  boosting?: Extract<Event, { type: "stt.boosting" }>["state"];
  /** O download do modelo principal, só enquanto ele baixa (T20796): o passo da primeira abertura mostra o progresso. */
  download?: { fraction: number; phase: Extract<Event, { type: "stt.download" }>["phase"] };
  hotkeyActive: boolean;
  /** Os atalhos têm prioridade sobre os dos outros apps (T5349); `false` sem Acessibilidade, `undefined` num helper antigo. */
  hotkeyPriority?: boolean;
  /** As permissões que faltam, na ordem em que o app pede (T532). */
  missing: Permission[];
}

/**
 * O que um `log` do helper vira no log do app, ou null. Só o diagnóstico do mic, do ditado e da reunião (#208, T5350:
 * vão para o arquivo, para os testes do harry); o resto fica de fora, porque o dryRun loga o texto do ditado.
 */
export function helperLogLine(message: string): string | null {
  // T5457: e a troca da ação do 🌐 (`fn: …`), só o valor da preferência, para o teste do harry.
  // T5835: e a conferência da colagem (`paste: confirmed|not landed|unknown`), sem o texto.
  return /^(mic|meeting mic|fn|paste): /.test(message) ? `[sidecar] ${message}` : null;
}

export interface SessionDiagnostics extends SessionStatus {
  /** O último `ready` do helper, ou null se ele não está de pé. */
  helper: { version: string; pid: number; permissions: Permissions; llm?: LlmStatus } | null;
  exits: Sidecar["exits"];
}

/**
 * O `config.set` com os atalhos globais das Configurações (T5349). Antes dele, a tecla do ditado nem era guardada: o
 * seletor dos Ajustes só mudava a tela, e o helper ficava sempre no Fn.
 */
export function shortcutsConfig(settings: Pick<AppSettings, "shortcuts">): Extract<Command, { type: "config.set" }> {
  // O do Kiwi Cat (spec #12946) quem manda é o agent-voice: só armado com o agente e o interruptor ligados.
  return { type: "config.set", shortcuts: Object.fromEntries(GLOBAL_SHORTCUT_IDS.filter((id) => id !== "agent").map((id) => [id, settings.shortcuts[id]])) };
}

/**
 * A ilha no notch (spec #1957) num `config.set` só dela: um helper de antes dela recusa o campo e não leva junto o resto.
 * Vai em toda abertura, também com os Ajustes de fábrica: a ilha vem ligada (harry #2421), e o helper só a mostra depois
 * deste comando.
 */
export function islandConfig(settings: Pick<AppSettings, "island">): Extract<Command, { type: "config.set" }> {
  return { type: "config.set", island: { ...settings.island } };
}

/**
 * Os ajustes de reunião (R6), os sons (T5833) e o texto ao vivo na pílula (spec #71) num `config.set` só deles: um helper
 * de antes do R2 recusa os campos e não leva junto o atalho das notas. O `liveText` vale a partir do próximo ditado.
 */
export function dictationConfig(settings: Pick<AppSettings, "meetings" | "cues" | "liveText">): Extract<Command, { type: "config.set" }> {
  const m = settings.meetings;
  return { type: "config.set", meetingSuggest: m.suggest, meetingApps: m.apps, cues: settings.cues, liveText: settings.liveText };
}

export class Session {
  readonly sidecar: Sidecar;
  readonly dictation: Dictation;
  readonly meetingNotes: MeetingNoteSession;
  readonly permissions: PermissionFlow;
  /** A gravação de reunião ao vivo (R6), pelos eventos do helper: o card da aba Reuniões. */
  readonly meetings: MeetingLiveTracker;
  /** O modo preciso do ditado (T6602): o Whisper small, baixado quando a pessoa liga. */
  readonly precise: PreciseDictation;
  private stt: SttState = "starting";
  private boosting: SessionStatus["boosting"];
  private download: SessionStatus["download"];
  private statusListeners = new Set<(s: SessionStatus) => void>();
  /** L26: a correção depois de colar vira pergunta no cartão do helper. */
  private readonly offers = new CorrectionOffers(stores.dictionary, (c) => this.sidecar.send(c), (terms) => this.dictionaryChanged(terms));
  /** Spec #71 B (T601): o Serviço "Adicionar ao dicionário do Kiwi" pergunta por aqui. Sem caminho possível, sem Serviço. */
  private readonly service = ((p) => (p ? new ServiceSocket(p, (word) => this.serviceLearn(word)) : undefined))(serviceSocketPath());

  private offLocale?: () => void;

  constructor(viewsFolder: string) {
    const helper = helperPath(viewsFolder);
    if (!existsSync(helper)) console.warn(`[session] no helper at ${helper}: build it with \`swift build\` in native/`);
    this.sidecar = new Sidecar({
      helper,
      socketPath: socketPathFor(stores.dir),
      // O `debug.transcribe` (áudio sintético, sem mic) só existe com KIWI_DEBUG=1 (T457); nunca no app de release.
      env: {KIWI_RECOVERY_DIR:stores.recoveries.dir,...process.env.KIWI_DEBUG === "1" ? { KIWI_DEBUG: "1" } : {}},
    });
    // O modo do LLM fica `off` por padrão (ADR 0002). KIWI_LLM_MODE=auto|always para testar.
    const llmMode = (["auto", "always"].includes(process.env.KIWI_LLM_MODE ?? "") ? process.env.KIWI_LLM_MODE : "off") as LlmMode;
    const llm = sidecarLlm({ status: () => this.sidecar.ready?.llm, request: (c, signal) => this.sidecar.send(c, signal) });
    // Com KIWI_DEBUG=1 nada é colado nem vai para o clipboard (testes de agente, #490).
    const dryRun = process.env.KIWI_DEBUG === "1";
    this.dictation = new Dictation({ sidecar: this.sidecar, history: stores.history, recovery:stores.recoveries, notes: stores.dictationNotes, llm, llmMode, dryRun, locale: () => mainLocale.get() });
    // Com KIWI_DEBUG=1 (agentes), nada é pedido sozinho: nenhum diálogo do macOS abre (#537, #551).
    // Nem o reset do clique no menu (#666).
    this.meetingNotes = new MeetingNoteSession(this.sidecar, stores.meetingNotes);
    this.permissions = new PermissionFlow(this.sidecar, fileAskedStore(stores.dir), undefined, !dryRun, !dryRun);
    this.meetings = new MeetingLiveTracker((c) => this.sidecar.send(c));
    // O headless não sai para a rede (como a busca pelo sentido): só usa um modelo que já está na pasta.
    this.precise = new PreciseDictation({ modelsDir: stores.modelsDir, send: (c) => this.sidecar.send(c), download: process.env.KIWI_HEADLESS !== "1" });
    // R3: o áudio da reunião só sai do disco do helper depois que o texto dele está salvo na nota (#5061, #5064).
    this.meetingAcks = new MeetingAcks(
      (ack) => {
        void this.sidecar.send(ack).then(
          (r) => r.ok || console.warn(`[meetings] meeting.ack ${ack.channel}: ${r.error}`),
          () => console.warn("[meetings] meeting.ack: helper gone; the audio stays for the recovery"),
        );
      },
      // A transcrição pronta (spec #8360): com o agente ligado e "propor sozinho", ele prepara a proposta da reunião.
      // Só o caminho da nota vai; o agente lê a transcrição pelas ferramentas, com o guardrail, e o áudio nunca vai.
      (session) =>
        void stores.meetingNotes
          .pathOf(session)
          .then((p) => (p ? stores.agent.meetingReady(p) : undefined))
          .catch(() => console.warn("[meetings] meeting proposal: note not found")),
    );
  }

  /** As acks da reunião (R3): os eventos do helper e as confirmações do R4 entram. */
  readonly meetingAcks: MeetingAcks;

  start(): void {
    this.dictation.attach();
    this.meetingNotes.attach();
    this.permissions.attach();
    for (const type of ["meeting.started", "meeting.stopped", "meeting.minePaused", "meeting.warning"] as const) {
      this.sidecar.on(type, (e) => this.meetings.feed(e));
    }
    // R3: a marca d'água de cada canal, a correção do VBx e o fim (#5131: o sistema só no fim).
    stores.meetingNotes.onCommitted((session, segments) => this.meetingAcks.committed(session, segments));
    this.sidecar.on("meeting.segment", (e) => this.meetingAcks.segment(e));
    this.sidecar.on("meeting.settled", (e) => this.meetingAcks.settled(e.session, e.channel, e.frame));
    this.sidecar.on("meeting.drained", (e) => this.meetingAcks.drained(e.session, e.channel, e.frame));
    this.sidecar.on("meeting.relabel", (e) => {
      this.meetingAcks.relabelStarted(e.session);
      stores.meetingNotes.relabel(e.session, e.turns, { failed: e.failed === true }).then(
        () => this.meetingAcks.relabelDone(e.session),
        () => console.error("[meetings] speaker correction not written; the system audio stays for the recovery"),
      );
    });
    this.sidecar.on("meeting.warning", (e) => console.warn(`[meetings] ${e.channel ?? ""} ${e.warning}`));
    // A nota da reunião sumiu no meio e foi recriada (T7723): o card ao vivo avisa a pessoa.
    stores.meetingNotes.onRecreated((session) => {
      console.warn("[meetings] note recreated"); // sem o nome da nota (#456)
      this.meetings.feed({ type: "meeting.warning", session, warning: "note_recreated" });
    });
    // O helper que caiu levou a captura junto (R6): o card ao vivo some, e a nota da reunião ganha o fim (T7938).
    this.sidecar.onClose(() => this.meetings.reset());
    this.sidecar.onClose(() => this.meetingNotes.interrupted());
    this.sidecar.onClose(() => void stores.recoveries.interrupted().catch(()=>console.warn("[recovery] interrupted_failed")));
    stores.recoveries.start();
    this.sidecar.on("ready", () => {
      this.meetings.reset();
      this.stt = "starting";
      this.boosting = undefined;
      this.download = undefined;
      this.emitStatus();
      void this.syncAll();
    });
    // O helper segue a língua do app (T28192): no `syncAll` de cada conexão e a cada troca.
    this.offLocale?.();
    this.offLocale = followLocale(mainLocale, (c) => this.sidecar.send(c));
    this.sidecar.on("stt.status", (e) => {
      this.stt = e.state;
      if (e.state !== "loading") this.download = undefined;
      this.emitStatus();
    });
    this.sidecar.on("stt.download", (e) => {
      this.download = { fraction: e.fraction, phase: e.phase };
      this.emitStatus();
    });
    this.sidecar.on("stt.boosting", (e) => {
      this.boosting = e.state;
      this.emitStatus();
    });
    this.sidecar.on("stt.precise", (e) => this.precise.helperState(e.state));
    this.sidecar.onClose(() => this.precise.helperGone());
    this.sidecar.on("permissions.changed", () => this.emitStatus());
    // L26 (escolha A do harry no #6906): a correção logo depois de colar vira uma pergunta no cartão do helper.
    this.sidecar.on("paste.edited", (e) => void this.learn(e.pasted, e.edited, e.app).catch(() => console.warn("[learn] failed")));
    this.sidecar.on("learn.answered", (e) => void this.learnAnswered(e.from, e.to, e.answer).catch(() => console.warn("[learn] failed")));
    // O que o mic fez (engine novo, quanto tempo até o primeiro áudio depois do atalho, T985): só números e nomes
    // de evento, nunca áudio nem texto. Os outros logs do helper ficam de fora (o dryRun loga o texto).
    this.sidecar.on("log", (e) => {
      const line = helperLogLine(e.message);
      if (line) console.log(line);
    });
    // O helper caiu: o menu sai de "Pronto para ditar" até o próximo `ready` (T914).
    this.sidecar.onClose(() => this.emitStatus());
    if (process.env.KIWI_DEBUG === "1") {
      // Só o tipo e o app, nunca o texto do ditado.
      this.sidecar.on("*", (e) => {
        // O `audio.level` (~30/s) e o texto ao vivo (L22, ~1/s) encheriam o log de cada ditado.
        if (e.type === "audio.level" || e.type === "transcript.partial") return;
        const app = e.type === "app.active" ? ` ${e.bundleId}` : e.type === "record.started" ? ` ${e.app?.bundleId ?? "-"}` : "";
        const extra =
          e.type === "stt.status" || e.type === "stt.boosting" || e.type === "stt.precise"
            ? ` ${e.state}`
            : e.type === "transcript.final"
              ? ` ${e.latencyMs} ms${e.engine ? ` ${e.engine}` : ""}`
              : "";
        console.log(`[sidecar] ${e.type}${app}${extra}`);
      });
    }
    this.sidecar.onSupervision(() => this.emitStatus());
    this.sidecar.start();
    try {
      this.service?.start();
    } catch (e) {
      console.warn(`[learn] service socket: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  stop(): Promise<void> {
    this.dictation.detach();
    this.permissions.detach();
    stores.recoveries.stop();
    this.offLocale?.();
    this.service?.stop();
    return Promise.all([this.sidecar.stop(),this.meetingNotes.detach()]).then(()=>{});
  }

  /**
   * Spec #71 B (T601): a seleção do Serviço vira o cartão com o campo (`learn.ask`). "Adicionar" grava a troca no
   * dicionário, como o cartão do ditado (a seleção vira alias da certa), e devolve a certa; o resto devolve `null`, e a
   * seleção volta intacta. O teto fica abaixo do que o ajudante espera (28 s).
   */
  async serviceLearn(word: string): Promise<string | null> {
    if (!this.sidecar.ready) return null;
    return learnFromService(word, (ask) => this.sidecar.send(ask, undefined, 27_000), stores.dictionary, (terms) => this.dictionaryChanged(terms));
  }

  async checkSpelling(word: string, language?: string): Promise<SpellingResult> {
    if (!this.sidecar.ready) return NO_SPELLING;
    try {
      const result = await this.sidecar.request({ type: "spelling.check", word, ...(language ? { language } : {}) }, undefined, 2000);
      return spellingResult(result.data, word);
    } catch { return NO_SPELLING; }
  }

  async retryDictation(historyId:string){
    const entry=await stores.history.get(historyId);
    if(!entry?.recoveryId)throw new RecoveryError("E_RECOVERY_EXPIRED");
    return stores.recoveries.withRetry(entry.recoveryId,async record=>{
      try{
        await this.sidecar.whenReady();
        const result=await this.sidecar.request({type:"dictation.retry",recordingId:record.id},undefined,10*60_000);
        const text=await this.dictation.cleanRecovered(result.data.text,record.app?{bundleId:record.app.bundleId,name:record.app.name??record.app.bundleId}:undefined,record.target==="note");
        if(!text.text.trim())throw new Error("stt_empty");
        if(!await stores.recoveries.get(record.id))throw new RecoveryError("E_RECOVERY_EXPIRED");
        const saved=await stores.history.add({raw:result.data.text,text:text.text,tone:text.tone,lang:result.data.lang,
          durationMs:result.data.durationMs,app:record.app,at:new Date(record.at),recoveryId:record.id});
        await stores.recoveries.complete(record.id);
        return (await stores.history.get(saved.id))!;
      }catch(error){await stores.recoveries.fail(record.id,"stt_failed");throw error;}
    });
  }

  /** O estado do helper para o "Salvar diagnóstico" (T5350): só leitura, nunca pede permissão. */
  diagnostics(): SessionDiagnostics {
    const ready = this.sidecar.ready;
    return {
      ...this.status(),
      helper: ready ? { version: ready.version, pid: ready.pid, permissions: ready.permissions, ...(ready.llm ? { llm: ready.llm } : {}) } : null,
      exits: [...this.sidecar.exits],
    };
  }

  status(): SessionStatus {
    const ready = this.sidecar.ready;
    return { supervision:this.sidecar.supervision(), connected: !!ready, stt: this.stt, boosting: this.boosting, ...(this.download ? { download: this.download } : {}), hotkeyActive: ready?.hotkeyActive ?? false, hotkeyPriority: ready?.hotkeyPriority, missing: missing(ready?.permissions) };
  }

  /**
   * O passo da primeira abertura (T20796): as duas permissões e o modelo de voz agora; `null` sem o helper de pé.
   */
  setupLive(): { permissions: SetupStatus["permissions"]; model: SetupModel } | null {
    const ready = this.sidecar.ready;
    if (!ready) return null;
    const { inputMonitoring, accessibility } = ready.permissions;
    const model: SetupModel = { state: this.stt, ...this.download, ...(this.boosting ? { boosting: this.boosting } : {}) };
    return { permissions: { inputMonitoring, accessibility }, model };
  }

  onStatus(fn: (s: SessionStatus) => void): () => void {
    this.statusListeners.add(fn);
    return () => this.statusListeners.delete(fn);
  }

  private emitStatus() {
    const s = this.status();
    for (const fn of this.statusListeners) fn(s);
  }

  /** Lê o dicionário, os snippets e as Configurações dos arquivos e manda ao helper o vocabulário e o atalho. */
  async syncAll(): Promise<void> {
    const { terms, snippets } = await loadLists(stores);
    this.dictation.setSnippets(snippets);
    const settings = await stores.settings.load().catch((e) => {
      console.warn(`[session] couldn't read settings.json (${e instanceof Error ? e.message : String(e)}); using the defaults`);
      return DEFAULT_SETTINGS;
    });
    await syncHelper({
      dictionary: () => this.dictionaryChanged(terms),
      settings: () => this.settingsChanged(settings),
      locale: () => this.localeChanged(mainLocale.get()),
    });
  }

  /** A língua dos textos do helper na tela (spec #28171). Um helper de antes do T28192 recusa o comando, e fica em português. */
  localeChanged(locale: Locale): Promise<void> {
    return sendLocale((c) => this.sidecar.send(c), locale);
  }

  /** O helper vigia os atalhos globais das Configurações (T5349): o ditado, as Notas e as reuniões; null desliga. */
  async settingsChanged(settings: AppSettings): Promise<void> {
    const result = await this.sidecar.send(shortcutsConfig(settings)).catch(() => undefined);
    if (result && !result.ok) console.warn(`[session] config.set shortcuts: ${result.error}`);
    // O microfone vai num `config.set` só dele (T3230): um helper de antes do #3202 que recusar o campo não leva junto o
    // atalho das notas.
    const mic = await this.sidecar.send({ type: "config.set", microphone: settings.microphone }).catch(() => undefined);
    if (mic && !mic.ok) console.warn(`[session] config.set microphone: ${mic.error}`);
    // Os ajustes de reunião, os sons e o texto ao vivo num `config.set` só deles, pelo mesmo motivo (`dictationConfig`).
    const meeting = await this.sidecar.send(dictationConfig(settings)).catch(() => undefined);
    if (meeting && !meeting.ok) console.warn(`[session] config.set meetings: ${meeting.error}`);
    const island = await this.sidecar.send(islandConfig(settings)).catch(() => undefined);
    if (island && !island.ok) console.warn(`[session] config.set island: ${island.error}`);
    // O modo preciso (T6602) por último e sem esperar: ligar pode baixar 270 MB.
    void this.precise.apply(settings.preciseDictation);
  }

  /**
   * "Aperte o atalho" (T5349): o helper lê as teclas e devolve o texto do atalho. Espera a pessoa por até 1 min.
   * Rejeita com o código do helper: `cancelled`, `invalid_shortcut`, `hotkey_inactive`, `sidecar_closed`…
   */
  async recordShortcut(bareKey = false): Promise<string> {
    const r = await this.sidecar.send({ type: "shortcut.record", ...(bareKey ? { bareKey } : {}) }, undefined, 60_000).catch((e: unknown) => {
      // O tempo acabou: o helper ainda está gravando, então para.
      void this.sidecar.send({ type: "shortcut.cancel" }).catch(() => {});
      throw e;
    });
    if (!r.ok) throw new SidecarError(r.error);
    return r.data.shortcut;
  }

  cancelShortcutRecording(): void {
    void this.sidecar.send({ type: "shortcut.cancel" }).catch(() => {});
  }

  /** As entradas de áudio para o seletor dos Ajustes (T3230); null sem o helper, ou com um que não sabe listar. */
  audioInputs(): Promise<AudioInputs | null> {
    return listAudioInputs((c) => this.sidecar.send(c));
  }

  /** A troca de um termo no trecho colado vira a pergunta do cartão (`CorrectionOffers`). */
  private async learn(pasted: string, edited: string, app?: string): Promise<void> {
    if (await this.offers.edited({ pasted, edited, ...(app ? { app } : {}) })) console.log("[learn] offered a correction");
    // Issue #1: o motivo, nunca o texto.
    else console.log(`[learn] not offered: ${this.offers.lastRefusal ?? "-"} · ${app ?? "-"}`);
  }

  private async learnAnswered(from: string, to: string, answer: LearnAnswer): Promise<void> {
    const outcome = await this.offers.answered({ from, to, answer });
    if (outcome) console.log(`[learn] correction ${outcome}`);
  }

  async dictionaryChanged(terms: DictionaryTerm[]): Promise<void> {
    this.dictation.setDictionary(terms);
    const result = await this.sidecar.send({ type: "config.set", dictionary: sttDictionary(terms) }).catch(() => undefined);
    if (result && !result.ok) console.warn(`[session] config.set dictionary: ${result.error}`);
  }

  snippetsChanged(snippets: Snippet[]): void {
    this.dictation.setSnippets(snippets);
  }
}

let current: Session | undefined;
/** A sessão do app (criada no index.ts). As janelas avisam por aqui quando o dicionário ou os snippets mudam. */
export const session = {
  set: (s: Session) => void (current = s),
  get: () => current,
};
