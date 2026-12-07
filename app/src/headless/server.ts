import type { CapabilityDeps } from "../bun/ui-capabilities.ts";
import { fakeSpelling } from "./spelling.ts";
import { fakeNotices, isNoticePermission } from "../agent/fake/notices.ts";
import { NO_SPELLING } from "../shared/spelling.ts";
// O Kiwi Notes sem nada na tela, para os agentes testarem o app inteiro (T1739, P0 do harry #1726; AGENTS.md, T1268).
//
// Roda no Bun puro, fora do Electrobun: sem o runtime dele não existe ícone na barra, janela nem pílula. O motor é o
// mesmo do app: o `Session` (o helper Swift e o fluxo do ditado) e as capacidades do contrato do AppEngine
// (`uiCapabilities`), chamadas pelo mesmo caminho validado da UI (a lista e os códigos de erro). Forçado:
// - KIWI_DEBUG=1: o `insert.text` é sempre dryRun e nenhuma permissão é pedida (#490, #537);
// - KIWI_HEADLESS=1: o helper não liga o tap do atalho, a pílula nem o mic, e recusa pedir permissão (`--headless`);
// - os dados e o vault numa pasta própria: nunca ~/Library/Application Support/KiwiNotes nem ~/KiwiNotes (recusado
//   com E_REAL_DATA, T1827).
//
// Controle: um socket unix (0600) em <data>/control.sock, com um JSON por linha (o protocolo do #1745).

import { appendFileSync, chmodSync, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { statusLabel } from "../bun/session-status.ts";
import { memReport } from "../bun/memory.ts";
import { LineWriter } from "./lineWriter.ts";
import { releaseSdkHelper } from "./release-sdk.ts";
import path from "node:path";
import type { Socket } from "bun";

import { UI_CAPABILITIES, UI_CONTRACT_VERSION } from "../shared/ui-contract.ts";
import { assertNotRealData } from "./guard.ts";
import { readerFromCapabilities } from "../agent/tools/reader.ts";
import { readNoteModel } from "../agent/note-model.ts";
import { writerFromCapabilities } from "../agent/tools/writer.ts";
import { envSystemClock } from "../bun/system-clock.ts";
import { DEFAULT_CLOCK } from "../shared/system-clock.ts";
import { calendarFromCapabilities } from "../agent/tools/calendar-tools.ts";
import { undoNotesFromCapabilities } from "../agent/undo.ts";
import { HomeChanges } from "../bun/home.ts";
import { remoteImageUrl } from "../notes/remote-image.ts";
import { type AudioInput, type AudioInputs, type MicInUse, type MicrophoneChoice, microphoneUid } from "../shared/microphone.ts";
import { envSystemLanguages } from "../bun/system-language.ts";
import { mainLocale } from "../bun/locale.ts";
import { googleTtsLanguage } from "../shared/google-tts.ts";
import { appLocale } from "../shared/i18n/index.ts";

/** A imagem de fora do headless (um quadrado azul de 16 px): o roteiro testa o caminho do clique sem rede. */
const HEADLESS_IMAGE = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGOw6blDEmIY1TCqYfhqAACorqQQpPjnMgAAAABJRU5ErkJggg==", "base64");

/** As entradas de áudio do headless (T3230): só nomes, nada é aberto. É o caso do #3202, com o AirPods na saída. */
const HEADLESS_AUDIO_INPUTS: AudioInputs = {
  inputs: [
    { uid: "BuiltInMicrophoneDevice", name: "Microfone (MacBook Pro)", transport: "builtin", isDefault: false },
    { uid: "AA-BB-CC-DD-EE-FF:input", name: "AirPods Pro", transport: "bluetooth", isDefault: true },
    { uid: "AppleUSBAudioEngine:Blue:Yeti:1", name: "Yeti Stereo Microphone", transport: "usb", isDefault: false },
  ],
  output: { name: "AirPods Pro", transport: "bluetooth" },
};

/**
 * O `using` do headless (T3344), pela escolha salva, como o helper faria com a tampa aberta e o AirPods na saída e como
 * entrada padrão: o Automático e o Mic do Mac pelo mic do Mac, o Padrão pelo AirPods, um salvo fora da lista cai no
 * Automático.
 */
export function headlessAudioInputs(choice: MicrophoneChoice): AudioInputs {
  const { inputs } = HEADLESS_AUDIO_INPUTS;
  const mac = inputs[0]!;
  const base = { systemDefault: false, fellBack: false, lidClosed: false, choice };
  const device = (d: AudioInput, reason: string, fellBack = false): MicInUse => ({ ...base, name: d.name, transport: d.transport, reason, fellBack });
  const uid = microphoneUid(choice);
  const chosen = uid ? inputs.find((i) => i.uid === uid) : undefined;
  const using: MicInUse =
    choice === "system"
      ? { ...base, name: "AirPods Pro", transport: "bluetooth", systemDefault: true, reason: "system default" }
      : chosen
        ? device(chosen, "chosen device")
        : uid
          ? device(mac, "chosen device not connected; auto: Bluetooth output: built-in mic", true)
          : device(mac, choice === "builtin" ? "built-in mic" : "Bluetooth output: built-in mic");
  return { ...HEADLESS_AUDIO_INPUTS, using };
}

export interface HeadlessOptions {
  /** A pasta dos dados (o vault fica em <data>/vault). */
  data: string;
  /** Sem o helper: só as capacidades (dicionário, snippets, histórico, notas). */
  helper: boolean;
  /** O executável do helper; o padrão é o do `swift build` em native/. */
  helperPath?: string;
  /** Depois do `stop` (pelo socket ou pelo sinal): o processo do headless sai aqui. */
  onStopped?: () => void;
}

type Topic = "events" | "logs";
type Line = Record<string, unknown>;

const RING = 500;

/**
 * O helper do `swift build`: o mais novo, pelo `mtime`, entre o release e o debug (T7684). Antes o release ganhava
 * sempre, e um release esquecido rodava calado no lugar do código novo (#7082). Empate: o release.
 */
export function defaultHelper(appDir: string): string | undefined {
  let newest: { path: string; mtime: number } | undefined;
  for (const config of ["release", "debug"]) {
    const p = path.join(appDir, "..", "native", ".build", config, "kiwi-helper");
    const s = statSync(p, { throwIfNoEntry: false });
    if (s && (!newest || s.mtimeMs > newest.mtime)) newest = { path: p, mtime: s.mtimeMs };
  }
  return newest?.path;
}

export const controlSocket = (data: string) => path.join(data, "control.sock");
export const stateFile = (data: string) => path.join(data, "headless.json");

/**
 * Sobe o headless e devolve como parar. Os stores leem o ambiente ao importar, então o ambiente vem antes do import
 * (dinâmico). Num processo, um headless por vez.
 */
export async function startHeadless(o: HeadlessOptions): Promise<{ stop(): Promise<void>; socket: string }> {
  const data = path.resolve(o.data);
  assertNotRealData(data); // T1827: nunca os dados nem o vault do app de verdade
  mkdirSync(data, { recursive: true, mode: 0o700 });
  process.env.KIWI_DEBUG = "1";
  process.env.KIWI_HEADLESS = "1";
  process.env.KIWI_DATA_DIR = data;
  process.env.KIWI_VAULT_DIR = path.join(data, "vault");
  if (o.helper) {
    const found = o.helperPath ?? process.env.KIWI_HELPER ?? defaultHelper(path.resolve(import.meta.dirname, "..", ".."));
    if (!found || !existsSync(found)) throw new Error("no kiwi-helper: run `swift build` in native/, or start with --no-helper");
    // Marcado com o SDK do release (spec #2980): o WebKit e o AppKit se comportam como no app publicado.
    const helper = releaseSdkHelper(found);
    process.env.KIWI_HELPER = helper.path;
    // Qual helper roda (T7684): no log e no `status`, para ninguém medir um binário velho sem saber.
    console.log(`[headless] helper: ${helper.path} (${helper.note})`);
  }

  const { stores } = await import("../bun/stores.ts");
  // O OCR (T2709) usa o helper só no `--ocr`, que lê e sai: sem sessão, sem mic e sem pedir permissão. Então vale
  // também com --no-helper, quando o helper existe.
  {
    const ocrFound = o.helperPath ?? process.env.KIWI_HELPER ?? defaultHelper(path.resolve(import.meta.dirname, "..", ".."));
    // O PDF passa pelo WebKit: o mesmo SDK do release (spec #2980).
    const ocrHelper = ocrFound && existsSync(ocrFound) ? releaseSdkHelper(ocrFound).path : undefined;
    if (ocrHelper && existsSync(ocrHelper)) stores.folders.setOcrRunner((await import("../notes/ocr.ts")).helperRunner(ocrHelper));
    // O PDF do exportar (T2684) também: o `--export-pdf` imprime fora da tela e sai.
    if (ocrHelper && existsSync(ocrHelper)) stores.folders.setPdf((await import("../notes/export.ts")).helperPdf(ocrHelper));
  }
  const { uiCapabilities } = await import("../bun/ui-capabilities.ts");
  const { directInvoke } = await import("../bun/ui-engine.ts");
  const { dictate } = await import("../bun/dictate.ts");
  const { attachCatOverlay } = await import("../bun/cat-overlay.ts");
  const { attachAgentVoice } = await import("../bun/agent-voice.ts");

  // ---------------------------------------------------------------- saídas: eventos e logs, com histórico curto
  const subscribers = new Map<Socket<unknown>, Set<Topic>>();
  /** Um escritor por conexão: as linhas grandes esperam o drain em vez de se perder (T2594). */
  const writers = new Map<Socket<unknown>, LineWriter>();
  const out = (s: Socket<unknown>) => {
    let w = writers.get(s);
    if (!w) writers.set(s, (w = new LineWriter(s as unknown as { write(d: Uint8Array): number })));
    return w;
  };
  const backlog: Record<Topic, Line[]> = { events: [], logs: [] };
  const logFile = path.join(data, "headless.log");
  const publish = (topic: Topic, line: Line) => {
    backlog[topic].push(line);
    if (backlog[topic].length > RING) backlog[topic].shift();
    if (topic === "logs") appendFileSync(logFile, `${JSON.stringify(line)}\n`);
    for (const [s, topics] of subscribers) if (topics.has(topic)) out(s).line(JSON.stringify(line));
  };
  const event = (name: string, payload: unknown) => publish("events", { event: name, payload, at: new Date().toISOString() });
  const original = { log: console.log, warn: console.warn, error: console.error };
  for (const level of ["log", "warn", "error"] as const) {
    console[level] = (...args: unknown[]) => {
      original[level](...args);
      publish("logs", { log: args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "), level, at: new Date().toISOString() });
    };
  }

  // T5350: o mesmo log em arquivo do app, em <data>/logs, para os roteiros conferirem o "Salvar diagnóstico".
  const { installFileLog, appLog } = await import("../bun/file-log.ts");
  installFileLog(data);
  const { saveDiagnostics } = await import("../bun/diagnostics.ts");

  // ---------------------------------------------------------------- o motor
  const session = o.helper ? new (await import("../bun/session.ts")).Session(path.join(data, "views")) : null;
  // A gravação de reunião ao vivo (R6): a do helper, ou uma de mentira com `KIWI_FAKE_MEETING=<app>` para os prints e os
  // roteiros da aba Reuniões (o headless nunca grava de verdade: o helper recusa `meeting.start` sem mic).
  const { FakeMeetingHost } = await import("../bun/meetings.ts");
  const meetings = process.env.KIWI_FAKE_MEETING ? new FakeMeetingHost(process.env.KIWI_FAKE_MEETING, 12, undefined, process.env.KIWI_FAKE_MEETING_WARNING || undefined) : session?.meetings;
  const spelling = process.env.KIWI_FAKE_SPELLING ? fakeSpelling(process.env.KIWI_FAKE_SPELLING)
    : (word: string, language?: string) => session?.checkSpelling(word, language) ?? NO_SPELLING;
  let fakeClipboard = "";
  let catOverlay: import("../bun/cat-overlay.ts").AttachedCatOverlay | undefined;
  let agentVoice: import("../bun/agent-voice.ts").AttachedAgentVoice | undefined;
  // O Sobre com um estado de atualização de mentira (T17098): `KIWI_FAKE_UPDATES` é o UpdatesView em JSON. Cada mudança
  // sai no `updates.status`, como o `AppUpdates.onChange` do app manda ao hub (os cartões, T5005).
  const about = process.env.KIWI_FAKE_UPDATES
    ? (await import("./fake-updates.ts")).fakeAbout(process.env.KIWI_FAKE_UPDATES, (v) => event("updates.status", v))
    : undefined;
  // O passo da primeira abertura (T20796): `KIWI_FAKE_SETUP` é o estado de mentira; com o helper, o estado dele, mas o
  // botão nunca pede ao macOS no headless (nenhum diálogo na tela de ninguém).
  const setup: CapabilityDeps["setup"] = process.env.KIWI_FAKE_SETUP
    ? (await import("./fake-setup.ts")).fakeSetup(process.env.KIWI_FAKE_SETUP)
    : session
      ? { live: () => session.setupLive(), request: async (p) => void console.log(`[headless] setup.request (not asked): ${p}`), done: () => {} }
      : undefined;
  // A aparência de mentira (T25031): `KIWI_FAKE_UI` é a UI das janelas, para a faixa "Nova aparência pronta" e o Sobre.
  // A voz pelo ElevenLabs de mentira (T31628): `KIWI_FAKE_ELEVENLABS` é o estado dos Ajustes. Sem ela, o headless não tem
  // ElevenLabs: ele nunca usa o Keychain nem a rede.
  const elevenLabs = process.env.KIWI_FAKE_ELEVENLABS ? (await import("./fake-elevenlabs.ts")).fakeElevenLabs(process.env.KIWI_FAKE_ELEVENLABS) : undefined;
  // O Google Cloud TTS de mentira (T37000, spec #36976): `KIWI_FAKE_GOOGLE_TTS` é o estado dos Ajustes, na língua do app.
  // Sem ela, o headless não tem o Google: nunca o Keychain nem a rede.
  const googleTts = process.env.KIWI_FAKE_GOOGLE_TTS
    ? (await import("./fake-google-tts.ts")).fakeGoogleTts(process.env.KIWI_FAKE_GOOGLE_TTS, () => googleTtsLanguage(mainLocale.get()))
    : undefined;
  const appearance = process.env.KIWI_FAKE_UI ? (await import("./fake-ui.ts")).fakeAppearance(process.env.KIWI_FAKE_UI) : undefined;
  // "Abrir ao iniciar a sessão" (T36876): o headless nunca registra um item de início. Sempre um falso, que começa
  // desligado, ou no estado do `KIWI_FAKE_LOGIN_ITEM` (`on`, `needsApproval`, `unavailable`, `fail`) para os prints.
  // Cada clique vai ao headless.log, para os roteiros conferirem: nada registra nem abre os Ajustes do Sistema.
  const { parseFakeLoginItem } = await import("../bun/login-item.ts");
  const loginItem = parseFakeLoginItem(process.env.KIWI_FAKE_LOGIN_ITEM || "off", {
    onSet: (on) => console.log(`[headless] login item: set ${on} (fake, nothing registered)`),
    onOpenSettings: () => console.log("[headless] login item: open System Settings (fake, nothing opened)"),
  });
  // "Abrir .md no Kiwi Notes" (T1338): o headless nunca muda o app padrão. Um macOS falso, no estado do
  // `KIWI_FAKE_MD_DEFAULT` (`off`, `on`, `unavailable`, `fail`); cada troca vai ao headless.log.
  const { mdDefault, parseFakeMdSystem } = await import("../bun/md-default.ts");
  const md = mdDefault(
    parseFakeMdSystem(process.env.KIWI_FAKE_MD_DEFAULT || "off", (id) => console.log(`[headless] md default: set ${id} (fake, nothing changed)`)),
    data,
  );
  // Os `.md` abertos pelo Finder (spec #1141 A, T1337): o `cli open-url` faz o papel do `open-url` da engine.
  const { OpenedFiles } = await import("../notes/opened.ts");
  const opened = new OpenedFiles({ root: async () => (await stores.folders.current()).ref.path });
  opened.onChange((items) => event("opened.changed", { items }));
  void opened.pruneBackups().then((n) => n && console.log(`[headless] opened: ${n} cópia(s) de antes apagada(s)`));
  const capabilities = uiCapabilities({
    about,
    loginItem,
    mdDefault: md,
    opened,
    appearance,
    setup,
    spelling,
    meetings,
    dictionary: stores.dictionary,
    snippets: stores.snippets,
    history: stores.history,
    retryDictation: async id => {
      if(!session)throw new Error("helper_unavailable");
      return session.retryDictation(id);
    },
    notes: stores.notes,
    notesFolders: stores.folders,
    chooseNotesFolder: async () => process.env.KIWI_TEST_NOTES_FOLDER ?? null,
    // O headless nunca anda pela casa de verdade (spec #12950): só a de mentira de KIWI_PROJECTS_HOME.
    projectsHome: () => process.env.KIWI_PROJECTS_HOME ?? null,
    chooseProjectFolder: async () => process.env.KIWI_TEST_PROJECT_FOLDER ?? null,
    meetingNotes: stores.meetingNotes,
    attachments: stores.attachments,
    // O headless não sai para a rede: a imagem de fora é sempre esta, depois de conferir o endereço como o app confere.
    remoteImage: async (url) => {
      remoteImageUrl(url);
      console.log(`[notes] remote image (headless, sem rede): ${url}`);
      return { path: url, mime: "image/png", size: HEADLESS_IMAGE.length, dataUrl: `data:image/png;base64,${HEADLESS_IMAGE.toString("base64")}` };
    },
    // Sem helper nem mic: uma lista fixa (a do #3202, AirPods na saída), para o seletor de microfone dos Ajustes (T3230).
    audioInputs: async () => headlessAudioInputs((await stores.settings.load()).microphone),
    precise: () => session?.precise.status() ?? null,
    // A voz do gato (T26729): o headless não vai à internet. Só o que já estiver no KIWI_MODELS_DIR conta, ou, com a
    // chave de teste `KIWI_CAT_VOICE_MANIFEST` (T26736), o que um servidor falso e local serve. O Ouvir (T27778) toca
    // numa saída muda: nada sai no alto-falante.
    ...(await (async () => {
      const { createCatVoice, headlessCatVoiceSource } = await import("../bun/cat-voice-model.ts");
      const { createCatVoicePreview, saidaMuda } = await import("../bun/cat-voice-preview.ts");
      const test = headlessCatVoiceSource(process.env);
      const pair = createCatVoice({
        modelsDir: stores.modelsDir,
        bin: (await import("../bun/voice-process.ts")).voicePath(path.join(data, "views")),
        download: test !== null,
        selected: async () => (await stores.settings.load()).kiwicat.voz,
        ...(test ?? {}),
      });
      return { catVoice: pair.model, catVoicePreview: createCatVoicePreview(pair, { saida: saidaMuda() }) };
    })()),
    elevenLabs,
    googleTts,
    ocr: stores.ocr,
    textIndex: stores.textIndex,
    semanticEngine: stores.semantic,
    userActive: () => stores.gate.touch(),
    exporter: stores.exporter,
    // O headless nunca abre diálogo: a pasta do exportar vem de KIWI_EXPORT_DIR (T2684), ou o exportar dá E_CANCELED.
    chooseExportFolder: async () => process.env.KIWI_EXPORT_DIR ?? null,
    versions: stores.versions,
    dictionaryChanged: (terms) => void session?.dictionaryChanged(terms),
    snippetsChanged: (snippets) => session?.snippetsChanged(snippets),
    settings: stores.settings,
    agent: stores.agent,
    settingsChanged: (settings) => {
      void session?.settingsChanged(settings);
      catOverlay?.settingsChanged(settings);
      agentVoice?.settingsChanged(settings);
      event("settings.changed", settings);
    },
    // O headless não lê o Mac: o Automático segue o KIWI_SYSTEM_LANG (`en-US`), ou fica em português.
    systemLanguages: () => envSystemLanguages() ?? [],
    // Nem a hora do Mac: o KIWI_SYSTEM_CLOCK (`12h,0`), ou 24 h e a segunda (T34771).
    systemClock: () => envSystemClock() ?? DEFAULT_CLOCK,
    // Nem o vidro do helper (spec #33, T543): sem vidro, menos com o KIWI_FAKE_GLASS=1, que os roteiros usam no print
    // do hub com o vidro, no lugar do `ready` do helper.
    glass: () => process.env.KIWI_FAKE_GLASS === "1",
    // Os roteiros do Calendário fixam o "hoje" (T35893): o KIWI_TODAY, `AAAA-MM-DD`. Sem ele, o relógio.
    ...(/^\d{4}-\d{2}-\d{2}$/.test(process.env.KIWI_TODAY ?? "") ? { calendarToday: () => process.env.KIWI_TODAY! } : {}),
    localeChanged: (locale) => {
      // O main também (T28192): o rótulo do menu e o helper seguem a língua.
      mainLocale.set(locale.locale);
      event("app.localeChanged", locale);
    },
    projectsChangedIn: (folderId) => event("projects.changed", { folderId }),
    dictationNotes: stores.dictationNotes,
    // Headless nunca encosta no clipboard da pessoa: o texto vai só para o log, como o dryRun do insert.
    clipboardWrite: (text) => { fakeClipboard = text; console.log(`[headless] clipboard.write (not written): ${text.length} chars`); },
    clipboardRead: () => fakeClipboard,
    // O "Mostrar no Finder" nunca abre o Finder no headless: só o log (T2468).
    reveal: (abs) => console.log(`[headless] notes.reveal (not opened): ${abs}`),
    openFile: (abs, mode) => console.log(`[headless] files.open (not opened, ${mode}): ${abs}`),
    // O hub que estiver ligado (o `cli ui hub`) vai para as Notas no arquivo, pelo mesmo evento do app (spec #17683).
    openInNotes: (rel) => {
      console.log(`[headless] notes.openPath (Notas): ${rel}`);
      event("hub.navigate", { section: "notes", path: rel });
    },
    revealTrash: () => console.log("[headless] trash.reveal (not opened)"),
    // O diagnóstico vai para <data>/diagnostics e nada abre; os crashes do macOS só de KIWI_CRASH_DIR (nunca os reais).
    diagnostics: {
      save: () =>
        saveDiagnostics({
          app: () => ({ version: "headless", channel: "dev" }),
          locale: () => mainLocale.get(),
          contract: UI_CONTRACT_VERSION,
          session: () => session?.diagnostics() ?? null,
          settings: async () => {
            const s = await stores.settings.load();
            return { microphone: s.microphone, notesShortcut: s.notesShortcut };
          },
          log: appLog,
          saveDir: path.join(data, "diagnostics"),
          crashDir: process.env.KIWI_CRASH_DIR ?? path.join(data, "crash-reports"),
          reveal: (abs) => console.log(`[headless] diagnostics.reveal (not opened): ${path.basename(abs)}`),
        }),
    },
  });
  // As ferramentas do agente (spec #7496), pelas capacidades de leitura, e as de escrita (spec #8356), como no app.
  stores.agent.useReader(readerFromCapabilities(capabilities));
  // O Modelo de nota (spec #11102) do cofre aberto, para o começo fixo do pedido.
  stores.agent.useNoteModel(async () => readNoteModel((await stores.folders.current()).notes.root));
  stores.agent.useVaultRoot(async () => (await stores.folders.current()).notes.root);
  // Os links do balão (spec #17683): só o que está no índice da pasta aberta.
  stores.agent.useLinkResolver(async () => {
    const v = (await stores.folders.current()).notes;
    return { note: (t) => v.resolve(t), file: (t) => v.resolveFiles([t])[t] ?? v.fileAt(t) };
  });
  stores.agent.useGlossary(async () => (await stores.dictionary.load()).map((t) => t.term));
  stores.agent.useWriter(writerFromCapabilities(capabilities));
  stores.agent.useCalendar(calendarFromCapabilities(capabilities));
  // O desfazer (spec #9353), pelas mesmas capacidades: a janela das Notas vê a nota voltar.
  stores.agent.useUndo(undoNotesFromCapabilities(capabilities));
  // As rotinas (spec #12150): como no app. A conferência pode ser mais curta na prova (`KIWI_ROUTINE_TICK_MS`).
  const routineTick = Number(process.env.KIWI_ROUTINE_TICK_MS);
  stores.agent.startRoutines(Number.isFinite(routineTick) && routineTick >= 100 ? routineTick : undefined);
  // A notificação quando o agente espera (spec #9839): na CLI, só o aviso falso (`KIWI_FAKE_NOTICES=<permissão>`), que
  // registra em <dados>/fake-notices.jsonl. A "janela principal" é de mentira: fora da vista até o `notice {"view":true}`.
  const fakeNoticePermission = process.env.KIWI_FAKE_NOTICES;
  let fakeView = false;
  const fakeShown: number[] = [];
  if (isNoticePermission(fakeNoticePermission)) {
    stores.agent.attachNotice({
      notices: fakeNotices({ permission: fakeNoticePermission, file: path.join(data, "fake-notices.jsonl") }),
      inView: () => fakeView,
      locale: () => mainLocale.get(),
      show: () => {
        fakeShown.push(Date.now());
        fakeView = true;
        appendFileSync(path.join(data, "fake-notices.jsonl"), `${JSON.stringify({ op: "show" })}\n`, { mode: 0o600 });
        stores.agent.noticeView(true);
      },
    });
  }
  stores.recoveries.start();
  // A tela de Início (T15847): o mesmo aviso do app, uma vez depois da rajada.
  const home = new HomeChanges(() => {
    event("home.changed", {});
    event("calendar.changed", {}); // o Calendário lê as mesmas notas e reuniões (T32154)
  });
  const homeChanged = () => home.poke();
  const offs = [
    stores.folders.onNotesChanged(homeChanged),
    stores.history.onAdded(homeChanged),
    stores.recoveries.onChanged(homeChanged),
    meetings?.onChange(homeChanged) ?? (() => {}),
    () => home.stop(),
    stores.folders.onNotesChanged((folder, paths, listing) => {
      const payload = { paths, folderId: folder.id, listing: listing() };
      // O Kiwi escrevendo ao vivo (spec #20843): o `agent.wrote` da mesma escrita vai antes, como no app.
      const versions = new Map((payload.listing?.notes ?? []).map((n) => [n.path, n.version]));
      for (const wrote of stores.agent.liveWrites.take(paths, folder.id, (p) => versions.get(p))) event("agent.wrote", wrote);
      event("notes.changed", payload);
    }),
    stores.folders.onFilesChanged((folder, paths) => {
      for (const wrote of stores.agent.liveWrites.take(paths, folder.id)) event("agent.wrote", wrote);
      event("files.changed", { paths, folderId: folder.id });
    }),
    stores.agent.liveWrites.onAnnounce((wrote) => {
      void stores.folders.current().then((f) => event("agent.wrote", { ...wrote, folderId: f.ref.id }), () => {});
    }),
    stores.folders.onChange(view=>event("notes.folderChanged",view)),
    stores.history.onAdded((entry) => event("history.added", entry)),
    stores.recoveries.onChanged(()=>event("history.changed",{})),
    meetings?.onChange((live) => event("meetings.live", live)) ?? (() => {}),
    stores.agent.onStatus((s) => event("agent.status", s)),
    stores.agent.onTurn((e) => event("agent.turn", e)),
    stores.agent.onActivity((request) => event("agent.activityChanged", { request })),
    stores.agent.onQuestionChanged((e) => event("agent.questionChanged", e)),
    stores.agent.onNoticeChanged((e) => event("agent.noticeChanged", e)),
    stores.agent.onUsageChanged((e) => event("agent.usageChanged", e)),
    stores.agent.onProposalsChanged((proposals) => event("agent.proposalsChanged", { proposals })),
    stores.agent.onMemoryChanged((v) => event("agent.memoryChanged", v)),
    stores.agent.onRoutine((e) => event("agent.routine", e)),
  ];
  // O gato no overlay (spec #9810): no headless não há hub, então os pedidos vão ao helper, que no `--headless` não mostra
  // nada; os comandos aparecem no log, e o `kiwicat.where` sai como evento.
  catOverlay = attachCatOverlay({
    agent: stores.agent,
    settings: stores.settings,
    // Sem o helper (`--no-helper`), um helper falso: os comandos saem como o evento `catOverlay.command`, para a prova
    // no WebKit headless aplicar à página do overlay.
    // Com o helper headless (que não mostra nada), os comandos também saem como evento: a prova da fala pelo Control
    // (spec #12938) aplica à página o que o helper de verdade recebeu.
    helper: session
      ? {
          send: (c) => (event("catOverlay.command", c), session.sidecar.send(c)),
          onReady: (fn) => session.sidecar.on("ready", fn),
          onHold: (fn) => session.sidecar.on("catOverlay.hold", (e) => fn(e.held === true)),
          onTouch: (fn) => session.sidecar.on("catOverlay.touch", () => fn()),
          onClose: (fn) => session.sidecar.on("catOverlay.close", () => fn()),
          onOpenPath: (fn) => session.sidecar.on("catOverlay.openPath", (e) => fn(e.path)),
          onWebOn: (fn) => session.sidecar.on("catOverlay.webOn", () => fn()),
        }
      : { send: async (c) => (event("catOverlay.command", c), { ok: true }), onReady: () => () => {} },
    openPath: async (p) => capabilities["notes.openPath"]({ path: p }),
    pageDir: path.resolve(import.meta.dirname, "..", "..", "dist", "catoverlay"),
    where: (overlay) => event("kiwicat.where", { overlay }),
    log: (m) => console.log(m),
  });
  offs.push(() => catOverlay?.stop());
  // O atalho Control (spec #9876): pelo helper headless, a fala vem do `debug.transcribe {target: "agent"}` (o `say`).
  agentVoice = attachAgentVoice({
    agent: stores.agent,
    settings: stores.settings,
    ...(session
      ? { helper: { send: (c) => session.sidecar.send(c), on: (type, fn) => session.sidecar.on(type, fn), onReady: (fn) => session.sidecar.on("ready", fn) } }
      : {}),
    ui: (state) => {
      event("agent.voice", state);
      catOverlay?.overlay.voice(state);
    },
    log: (m) => console.log(m),
  });
  offs.push(() => agentVoice?.stop());
  // A voz do gato de mentira (T26829): `KIWI_FAKE_SPEECH=1` liga o player com a síntese e a saída falsas (nada toca),
  // e o gato das janelas e do overlay segue o nível, como no app.
  if (process.env.KIWI_FAKE_SPEECH === "1") {
    // A mesma ligação do app (`ligarVozDoGato`, T28675), sem a prévia.
    const { ligarVozDoGato } = await import("../bun/cat-voice-output.ts");
    const { midiaHelper } = await import("../bun/speech-output.ts");
    const { saidaFalsa, sinteseFalsa } = await import("./fake-speech.ts");
    const voz = ligarVozDoGato({
      sintese: sinteseFalsa(),
      saida: saidaFalsa(),
      agent: stores.agent,
      ...(session ? { helper: { on: (type, fn) => session.sidecar.on(type, () => fn()) } } : {}),
      // T26830: com o helper, a mídia pede ao helper de verdade; o volume dele é o falso (`LoggedVolume`), que só loga.
      ...(session
        ? { midia: midiaHelper({ request: (c) => session.sidecar.request(c) }, (m) => console.log(m)) }
        : {}),
      naTela: (e) => {
        event("agent.speech", e);
        catOverlay?.overlay.speech(e);
      },
      log: (m) => console.log(m),
    });
    offs.push(() => voz.stop());
  }
  // A língua do main ao abrir, dos Ajustes deste data (T28192), antes do helper: ele a recebe ao conectar.
  mainLocale.set(appLocale((await stores.settings.load().catch(() => null))?.language ?? "auto", envSystemLanguages() ?? []).locale);
  if (session) {
    offs.push(session.onStatus((s) => event("status", s)));
    offs.push(session.sidecar.on("*", (e) => (e.type === "audio.level" ? undefined : event("helper.event", e))));
    session.dictation.onDone = (outcome) => event("dictation.done", outcome);
    session.start();
  }

  const status = () => ({
    pid: process.pid,
    data,
    vault: process.env.KIWI_VAULT_DIR,
    contract: UI_CONTRACT_VERSION,
    capabilities: UI_CAPABILITIES,
    helper: !session ? "off" : session.sidecar.supervision().state === "failed" ? "failed" : session.sidecar.ready ? "ready" : "starting",
    helperPath: session ? (process.env.KIWI_HELPER ?? null) : null,
    menuLabel: session ? statusLabel(session.status(), mainLocale.get()) : mainLocale.t("status.helperOff"),
    session: session?.status() ?? null,
  });

  // ---------------------------------------------------------------- o socket de controle
  let stopping: Promise<void> | null = null;
  const handle = async (s: Socket<unknown>, msg: Line): Promise<Line> => {
    const id = msg.id ?? null;
    switch (msg.cmd) {
      case "status":
        return { id, ok: true, value: status() };
      case "invoke": {
        if (typeof msg.cap !== "string") return { id, ok: false, code: "E_BAD_ARGS", message: "cap must be a string" };
        const r = await directInvoke(capabilities, msg.cap, msg.args ?? {});
        return r.ok ? { id, ok: true, value: r.value } : { id, ok: false, code: r.code, message: r.message };
      }
      case "dictate": {
        if (!session) return { id, ok: false, code: "E_NO_HELPER", message: "started with --no-helper" };
        try {
          return { id, ok: true, value: await dictate(session, msg) };
        } catch (e) {
          const code = (e as { code?: unknown }).code;
          return { id, ok: false, code: typeof code === "string" ? code : "E_FAILED", message: e instanceof Error ? e.message : String(e) };
        }
      }
      case "overlayClose": {
        // O × ou o [Parar] da página do overlay (o `{closed: true}` que o helper vira `catOverlay.close`), sem o helper:
        // para a prova do andamento (T33177). Com o pedido em andamento, o controlador cancela.
        if (!catOverlay) return { id, ok: false, code: "E_NO_OVERLAY", message: "no cat overlay" };
        catOverlay.overlay.close();
        return { id, ok: true, value: {} };
      }
      case "hubView": {
        // A janela principal à vista, ou não (o WebKit headless não tem foco de janela): com ela à vista, o gato é o do
        // canto, e o overlay não toma o lugar dele (spec #9810). Para as provas do hub.
        if (typeof msg.view !== "boolean") return { id, ok: false, code: "E_BAD_ARGS", message: "view must be a boolean" };
        catOverlay?.setHubInView(msg.view);
        return { id, ok: true, value: { view: msg.view } };
      }
      case "agentAsk": {
        // Um pedido como se viesse pela fala (T26829), sem o helper nem o STT: só com a voz de mentira, para a prova do
        // gato falando com o agente falso.
        if (process.env.KIWI_FAKE_SPEECH !== "1") return { id, ok: false, code: "E_NO_FAKE_SPEECH", message: "start with KIWI_FAKE_SPEECH=1" };
        if (typeof msg.text !== "string") return { id, ok: false, code: "E_BAD_ARGS", message: "text must be a string" };
        try {
          const asked = await stores.agent.ask(msg.text, { voz: true });
          // Como a fala de verdade (o `agent-voice.ts`): o "asked" com o id marca o pedido como da voz, e o gato do
          // overlay termina com o balão (T33053).
          // O texto vai só com o "Mostrar o que eu falei" ligado, como lá (spec #26055; o andamento o mostra em cima, T33177).
          const spoken = (await stores.agent.status()).showSpokenText;
          const state = spoken ? { phase: "asked" as const, text: msg.text, id: asked.id } : { phase: "asked" as const, id: asked.id };
          event("agent.voice", state);
          catOverlay?.overlay.voice(state);
          return { id, ok: true, value: asked };
        } catch (e) {
          return { id, ok: false, code: (e as { code?: string }).code ?? "E_AGENT", message: (e as Error).message };
        }
      }
      case "agentTalk": {
        // O atalho Control (spec #9876) sem o mic nem a tecla: o helper toca o WAV (`say`) como uma fala ao agente, com
        // os mesmos eventos `agent.*` da tecla segurada. Só com o helper em KIWI_DEBUG=1 (o `debug.transcribe`).
        if (!session) return { id, ok: false, code: "E_NO_HELPER", message: "started with --no-helper" };
        if (typeof msg.wav !== "string") return { id, ok: false, code: "E_BAD_ARGS", message: "wav must be a path" };
        const r = await session.sidecar.send({ type: "debug.transcribe", path: msg.wav, target: "agent" });
        return r.ok ? { id, ok: true, value: { playing: true } } : { id, ok: false, code: "E_HELPER", message: r.error ?? "failed" };
      }
      case "pasteEdit": {
        // A vigia da correção num campo falso (spec #71), pelo helper em KIWI_DEBUG=1: o cartão do dicionário sem colar
        // em app nenhum. O `paste.edited` segue o caminho de verdade até o `learn.offer` (o log `[learn]`).
        if (!session) return { id, ok: false, code: "E_NO_HELPER", message: "started with --no-helper" };
        if (typeof msg.pasted !== "string" || !Array.isArray(msg.timeline)) return { id, ok: false, code: "E_BAD_ARGS", message: "pasted and timeline are required" };
        const r = await session.sidecar.send({
          type: "debug.pasteEdit",
          pasted: msg.pasted,
          timeline: msg.timeline as { at: number; value: string }[],
          ...(typeof msg.prefix === "string" ? { prefix: msg.prefix } : {}),
          ...(typeof msg.suffix === "string" ? { suffix: msg.suffix } : {}),
          ...(typeof msg.app === "string" ? { app: msg.app } : {}),
        });
        return r.ok ? { id, ok: true, value: r.data } : { id, ok: false, code: "E_HELPER", message: r.error ?? "failed" };
      }
      case "subscribe": {
        const topics = new Set((Array.isArray(msg.topics) ? msg.topics : ["events"]).filter((t): t is Topic => t === "events" || t === "logs"));
        if (msg.backlog !== false) for (const t of topics) for (const line of backlog[t]) out(s).line(JSON.stringify(line));
        if (msg.follow !== false) subscribers.set(s, topics);
        return { id, ok: true, value: { topics: [...topics] } };
      }
      case "notice": {
        // Só com o aviso falso: a janela entra ou sai da vista, ou a pessoa clica na notificação (spec #9839).
        if (!isNoticePermission(fakeNoticePermission)) return { id, ok: false, code: "E_NO_FAKE_NOTICES", message: "start with KIWI_FAKE_NOTICES" };
        if (typeof msg.view === "boolean") {
          fakeView = msg.view;
          stores.agent.noticeView(fakeView);
        }
        if (typeof msg.click === "string") stores.agent.noticeResponse({ id: msg.click, action: "default" });
        return { id, ok: true, value: { view: fakeView, shown: fakeShown.length } };
      }
      case "openUrl": {
        // O `open-url` do Finder (spec #1141 A, T1337) sem o Finder: os `file://` entram na lista "Abertos pelo Finder",
        // e o hub ligado (o `cli ui hub`) vai às Notas no primeiro que abriu, pelo mesmo `hub.navigate` do app.
        if (!Array.isArray(msg.urls) || !msg.urls.length || msg.urls.some((u) => typeof u !== "string"))
          return { id, ok: false, code: "E_BAD_ARGS", message: "urls must be a list of file:// URLs" };
        const r = await opened.receive(msg.urls as string[]);
        console.log(`[headless] open-url: ${r.items.length} file(s)${r.show ? "" : ", none opened"}`);
        event("hub.navigate", r.show ? { section: "notes", path: r.show } : { section: "notes" });
        return { id, ok: true, value: r };
      }
      case "mem":
        // A RAM do principal e do helper (spec #20953): só números, em bytes.
        return { id, ok: true, value: memReport(session?.sidecar.pid) };
      case "background": {
        // As passadas em segundo plano da pasta de notas terminadas (issue #542): o índice de texto, o OCR e a busca
        // pelo sentido. É o sinal que a medição do "parado" espera; no meio da 1ª passada do índice, a CPU fica no teto
        // dele (`DUTY`). Elas começam no 1º uso das notas (um `notes.*`); antes disso, não há o que esperar.
        const timeoutMs = typeof msg.timeoutMs === "number" && msg.timeoutMs > 0 ? msg.timeoutMs : 600_000;
        const f = stores.folders.fixed;
        const t0 = performance.now();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const done = await Promise.race([
          Promise.all([f.text.idle(), f.ocr.idle(), f.semantic?.idle()]).then(() => true),
          new Promise<false>((r) => { timer = setTimeout(() => r(false), timeoutMs); }),
        ]);
        clearTimeout(timer);
        const ms = Math.round(performance.now() - t0);
        return done ? { id, ok: true, value: { done: true, ms } } : { id, ok: false, code: "E_TIMEOUT", message: `background passes still running after ${ms} ms` };
      }
      case "stop":
        setTimeout(() => void stop(), 10);
        return { id, ok: true, value: { stopping: true } };
      default:
        return { id, ok: false, code: "E_BAD_COMMAND", message: `unknown cmd ${JSON.stringify(msg.cmd)}` };
    }
  };

  const sock = controlSocket(data);
  rmSync(sock, { force: true });
  const buffers = new Map<Socket<unknown>, string>();
  const server = Bun.listen<unknown>({
    unix: sock,
    socket: {
      data(s, chunk) {
        let buf = (buffers.get(s) ?? "") + new TextDecoder().decode(chunk);
        for (let nl = buf.indexOf("\n"); nl >= 0; nl = buf.indexOf("\n")) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          let msg: Line;
          try {
            msg = JSON.parse(line) as Line;
          } catch {
            out(s).line(JSON.stringify({ id: null, ok: false, code: "E_BAD_JSON", message: "not a JSON line" }));
            continue;
          }
          void handle(s, msg).then((reply) => out(s).line(JSON.stringify(reply)));
        }
        buffers.set(s, buf);
      },
      // O resto de uma linha grande (um anexo, o data: URL de volta) sai aqui (T2594).
      drain(s) {
        writers.get(s)?.flush();
      },
      close(s) {
        subscribers.delete(s);
        buffers.delete(s);
        writers.delete(s);
      },
    },
  });
  chmodSync(sock, 0o600);
  writeFileSync(stateFile(data), JSON.stringify({ pid: process.pid, socket: sock, helper: !!session, startedAt: new Date().toISOString() }));
  console.log(`[headless] up: ${sock} (helper ${session ? "on" : "off"})`);

  const stop = () => {
    stopping ??= (async () => {
      for (const off of offs) off();
      await session?.stop();
      stores.recoveries.stop();
      await stores.meetingNotes.flush();
      await stores.folders.close();
      await stores.semantic.close();
      await stores.agent.close();
      server.stop(true);
      rmSync(sock, { force: true });
      rmSync(stateFile(data), { force: true });
      Object.assign(console, original);
      o.onStopped?.();
    })();
    return stopping;
  };
  return { stop, socket: sock };
}
