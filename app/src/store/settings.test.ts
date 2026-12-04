import { DEFAULT_AGENT_ROUTINES } from "../shared/agent-routines.ts";
import { DEFAULT_SUMMARY_SETTINGS } from "../shared/summary-settings.ts";
import { afterEach, expect, test } from "bun:test";
import { readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

import { DEFAULT_NOTES_SHORTCUT, DEFAULT_SHORTCUTS, NOTES_SHORTCUTS } from "../shared/shortcuts.ts";
import { DEFAULT_APPEARANCE } from "../shared/appearance.ts";
import { DEFAULT_AGENT_MEETING_SETTINGS, DEFAULT_AGENT_SETTINGS, DEFAULT_SETTINGS, MAX_EFFORT_MODELS, SettingsStore, effortOf, migrateSettings, sanitizeAgentMeetingSettings, sanitizeSettings } from "./settings.ts";

import { DEFAULT_MEETING_SETTINGS } from "../shared/meetings.ts";
import { tempDir } from "../../test/tmp.ts";
let dir: string;
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const fresh = () => (dir = tempDir("kiwi-settings-"));
/** Os padrões, com o atalho das Notas desligado (nos `shortcuts` e no campo de antes, iguais). */
const notesOff = { shortcuts: { ...DEFAULT_SHORTCUTS, notes: null }, notesShortcut: null };

test("sem arquivo, o padrão: ⌃⌥N abre a janela Notas (T1499)", async () => {
  fresh();
  expect(await new SettingsStore(dir).load()).toEqual({ shortcuts: DEFAULT_SHORTCUTS, notesShortcut: "control+option+n", pinned: [], appearance: DEFAULT_APPEARANCE, templatesFolder: "Modelos", dailyFolder: "Diário", attachmentsFolder: "Anexos", ocr: true, semanticSearch: true, checkUpdates: true, startWithoutWindow: false, trayIcon: "waves" as const, language: "auto" as const, savedSearches: [], microphone: "auto", showExtensions: false, cues: true, liveText: false, island: { on: true, appearance: "black" as const, dictation: "wings" as const, kiwi: "grow" as const }, preciseDictation: false, catVoiceProvider: "local" as const, elevenLabsVoiceId: "XrExE9yKIg1WjnnlVkGX", elevenLabsModel: "eleven_v4_turbo" as const, googleTtsVoice: "Aoede", meetings: DEFAULT_MEETING_SETTINGS, noteWidth: 760, kiwicat: { show: true, overlay: true, cor: "prisma-original" as const, posicao: "center" as const, tamanho: 1, voz: "pt-a" }, agent: DEFAULT_AGENT_SETTINGS, firstRun: "done" as const });
  expect(DEFAULT_SETTINGS.notesShortcut).toBe(DEFAULT_NOTES_SHORTCUT);
});

test("grava só o que mudou, só para o usuário, e lê de volta; null (desligado) fica", async () => {
  fresh();
  const store = new SettingsStore(dir);
  const off = { ...notesOff, pinned: [], appearance: DEFAULT_APPEARANCE, templatesFolder: "Modelos", dailyFolder: "Diário", attachmentsFolder: "Anexos", ocr: true, semanticSearch: true, checkUpdates: true, startWithoutWindow: false, trayIcon: "waves" as const, language: "auto" as const, savedSearches: [], microphone: "auto" as const, showExtensions: false, cues: true, liveText: false, island: { on: true, appearance: "black" as const, dictation: "wings" as const, kiwi: "grow" as const }, preciseDictation: false, catVoiceProvider: "local" as const, elevenLabsVoiceId: "XrExE9yKIg1WjnnlVkGX", elevenLabsModel: "eleven_v4_turbo" as const, googleTtsVoice: "Aoede", meetings: DEFAULT_MEETING_SETTINGS, noteWidth: 760, kiwicat: { show: true, overlay: true, cor: "prisma-original" as const, posicao: "center" as const, tamanho: 1, voz: "pt-a" as const }, agent: DEFAULT_AGENT_SETTINGS, firstRun: "done" as const };
  expect(await store.save({ notesShortcut: null })).toEqual(off);
  expect(await new SettingsStore(dir).load()).toEqual(off);
  expect(JSON.parse(readFileSync(store.file, "utf8"))).toEqual({ version: 2, ...off });
  expect(statSync(store.file).mode & 0o777).toBe(0o600);
  expect(await store.save({})).toEqual(off);
});

test("editado à mão com um valor que não existe: volta ao padrão, sem quebrar", async () => {
  fresh();
  writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ version: 1, notesShortcut: "q" }));
  expect(await new SettingsStore(dir).load()).toEqual(DEFAULT_SETTINGS);
  expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
  expect(sanitizeSettings({ notesShortcut: "option+command+n" })).toEqual({ shortcuts: { ...DEFAULT_SHORTCUTS, notes: "option+command+n" }, notesShortcut: "option+command+n", pinned: [], appearance: DEFAULT_APPEARANCE, templatesFolder: "Modelos", dailyFolder: "Diário", attachmentsFolder: "Anexos", ocr: true, semanticSearch: true, checkUpdates: true, startWithoutWindow: false, trayIcon: "waves" as const, language: "auto" as const, savedSearches: [], microphone: "auto", showExtensions: false, cues: true, liveText: false, island: { on: true, appearance: "black" as const, dictation: "wings" as const, kiwi: "grow" as const }, preciseDictation: false, catVoiceProvider: "local" as const, elevenLabsVoiceId: "XrExE9yKIg1WjnnlVkGX", elevenLabsModel: "eleven_v4_turbo" as const, googleTtsVoice: "Aoede", meetings: DEFAULT_MEETING_SETTINGS, noteWidth: 760, kiwicat: { show: true, overlay: true, cor: "prisma-original" as const, posicao: "center" as const, tamanho: 1, voz: "pt-a" }, agent: DEFAULT_AGENT_SETTINGS, firstRun: "done" as const });
});

test("a voz do Kiwi pelo ElevenLabs (spec #31616): um valor ruim volta ao padrão, e um bom fica", () => {
  expect(sanitizeSettings({ catVoiceProvider: "nuvem", elevenLabsVoiceId: "x/../y", elevenLabsModel: "eleven_v9" })).toMatchObject({ catVoiceProvider: "local", elevenLabsVoiceId: "XrExE9yKIg1WjnnlVkGX", elevenLabsModel: "eleven_v4_turbo" });
  expect(sanitizeSettings({ catVoiceProvider: "elevenlabs", elevenLabsVoiceId: "VozExemplo123", elevenLabsModel: "eleven_flash_v2_5" })).toMatchObject({ catVoiceProvider: "elevenlabs", elevenLabsVoiceId: "VozExemplo123", elevenLabsModel: "eleven_flash_v2_5" });
});

test("a Aparência (T2503): um settings.json de antes dela abre no padrão, e um campo ruim volta sozinho", async () => {
  fresh();
  writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ version: 1, notesShortcut: null }));
  expect(await new SettingsStore(dir).load()).toEqual({ ...notesOff, pinned: [], appearance: DEFAULT_APPEARANCE, templatesFolder: "Modelos", dailyFolder: "Diário", attachmentsFolder: "Anexos", ocr: true, semanticSearch: true, checkUpdates: true, startWithoutWindow: false, trayIcon: "waves" as const, language: "auto" as const, savedSearches: [], microphone: "auto", showExtensions: false, cues: true, liveText: false, island: { on: true, appearance: "black" as const, dictation: "wings" as const, kiwi: "grow" as const }, preciseDictation: false, catVoiceProvider: "local" as const, elevenLabsVoiceId: "XrExE9yKIg1WjnnlVkGX", elevenLabsModel: "eleven_v4_turbo" as const, googleTtsVoice: "Aoede", meetings: DEFAULT_MEETING_SETTINGS, noteWidth: 760, kiwicat: { show: true, overlay: true, cor: "prisma-original" as const, posicao: "center" as const, tamanho: 1, voz: "pt-a" }, agent: DEFAULT_AGENT_SETTINGS, firstRun: "done" as const });
  const mixed = { mode: "light", lightTheme: "glacier-mint", darkTheme: 42, textSize: "huge", font: "lato", motion: "reduced" };
  expect(sanitizeSettings({ appearance: mixed }).appearance).toEqual({
    ...DEFAULT_APPEARANCE,
    mode: "light",
    lightTheme: "glacier-mint",
    font: "lato",
    motion: "reduced",
  });
  const store = new SettingsStore(dir);
  const saved = await store.save({ appearance: { ...DEFAULT_APPEARANCE, mode: "dark" } });
  expect(saved.appearance.mode).toBe("dark");
  expect((await new SettingsStore(dir).load()).appearance.mode).toBe("dark");
});

test("as combinações oferecidas estão no formato que o helper entende (KeyCombo, ADR 0001)", () => {
  for (const { value, label } of NOTES_SHORTCUTS) {
    // Modificadores conhecidos, sem repetir, com pelo menos ⌃/⌥/⌘, e uma letra no fim.
    const parts = value.split("+");
    const mods = parts.slice(0, -1);
    expect(mods.every((m) => ["control", "option", "command", "shift"].includes(m))).toBe(true);
    expect(new Set(mods).size).toBe(mods.length);
    expect(mods.some((m) => m !== "shift")).toBe(true);
    expect(parts.at(-1)).toMatch(/^[a-z0-9]$/);
    expect(label.endsWith(parts.at(-1)!.toUpperCase())).toBe(true);
  }
});

test("gravações ao mesmo tempo (T2503, revisão #2582): uma por vez, sem perder campo nem corromper o arquivo", async () => {
  fresh();
  const store = new SettingsStore(dir);
  await Promise.all([
    store.save({ appearance: { font: "inter" } }),
    store.save({ appearance: { mode: "dark" } }),
    store.save({ pinned: ["A.md"] }),
    store.save({ appearance: { textSize: "large" } }),
    store.save({ notesShortcut: null }),
  ]);
  const raw = readFileSync(store.file, "utf8");
  expect(raw.endsWith("}\n")).toBe(true);
  expect(await new SettingsStore(dir).load()).toEqual({
    ...notesOff,
    pinned: ["A.md"],
    appearance: { ...DEFAULT_APPEARANCE, font: "inter", mode: "dark", textSize: "large" },
    templatesFolder: "Modelos",
    dailyFolder: "Diário",
    attachmentsFolder: "Anexos",
    savedSearches: [],
    ocr: true,
    semanticSearch: true,
    checkUpdates: true,
    startWithoutWindow: false,
    trayIcon: "waves",
    language: "auto",
    microphone: "auto",
    showExtensions: false,
    cues: true,
    liveText: false,
    island: { on: true, appearance: "black" as const, dictation: "wings" as const, kiwi: "grow" as const },
    preciseDictation: false, catVoiceProvider: "local" as const, elevenLabsVoiceId: "XrExE9yKIg1WjnnlVkGX", elevenLabsModel: "eleven_v4_turbo" as const, googleTtsVoice: "Aoede",
    meetings: DEFAULT_MEETING_SETTINGS,
    noteWidth: 760,
    kiwicat: { show: true, overlay: true, cor: "prisma-original" as const, posicao: "center" as const, tamanho: 1, voz: "pt-a" }, agent: DEFAULT_AGENT_SETTINGS, firstRun: "done",
  });
});

test("o agente (T8678): desligado e sem aceite de fábrica, modelo e esforço no padrão; um valor ruim volta ao padrão", () => {
  expect(DEFAULT_AGENT_SETTINGS).toEqual({ kind: "claude", enabled: false, consented: false, model: "default", modelByKind: {}, effort: "default", effortByModel: {}, notifyWaiting: true, economy: false, controlShortcut: false, showSpokenText: true, showSpokenTextChosen: false, catSpeaks: false, meetings: DEFAULT_AGENT_MEETING_SETTINGS, summary: DEFAULT_SUMMARY_SETTINGS, instructions: "", webSearch: true, webSearchChosen: false, terminalMcp: {}, onboarding: { state: "pending", step: 1 }, routines: DEFAULT_AGENT_ROUTINES });
  expect(sanitizeSettings({ agent: { enabled: true, consented: true, model: "opus", effort: "high" } }).agent).toEqual({
    kind: "claude",
    enabled: true,
    consented: true,
    model: "opus",
    modelByKind: {},
    effort: "high",
    effortByModel: {},
    notifyWaiting: true,
    economy: false,
    controlShortcut: false,
    showSpokenText: true,
    showSpokenTextChosen: false,
    catSpeaks: false,
    meetings: DEFAULT_AGENT_MEETING_SETTINGS,
    summary: DEFAULT_SUMMARY_SETTINGS,
    instructions: "",
    webSearch: true,
    webSearchChosen: false,
    terminalMcp: {},
    onboarding: { state: "pending", step: 1 },
    routines: DEFAULT_AGENT_ROUTINES,
  });
  // Os servidores MCP do terminal (spec #104, L5): desligados de fábrica; só nomes válidos, das três configurações, sem
  // repetir. O `kiwi` (o servidor do próprio Kiwi) e um nome com `__` ficam de fora.
  expect(sanitizeSettings({ agent: { terminalMcp: { claude: ["notas-x", "notas-x", "kiwi", "a__b", "ok_1", 3], agy: "x", outro: ["y"] } } }).agent.terminalMcp).toEqual({ claude: ["notas-x", "ok_1"] });
  // O agente escolhido (spec #24666): o Claude de fábrica; só "gemini" troca, e um valor ruim volta ao Claude.
  expect(sanitizeSettings({ agent: { kind: "gemini" } }).agent.kind).toBe("gemini");
  expect(sanitizeSettings({ agent: { kind: "codex" } }).agent.kind).toBe("claude");
  expect(sanitizeSettings({ agent: { modelByKind: { claude: "opus", gemini: "x y", outro: "a" } } }).agent.modelByKind).toEqual({ claude: "opus" });
  // O onboarding (spec #11955): pendente de fábrica; um passo fora de 1 a 10 volta para dentro.
  expect(sanitizeSettings({ agent: { onboarding: { state: "open", step: 12 } } }).agent.onboarding).toEqual({ state: "open", step: 10 });
  expect(sanitizeSettings({ agent: { onboarding: { state: "x", step: "2" } } }).agent.onboarding).toEqual({ state: "pending", step: 1 });
  // O modo econômico (spec #11084): desligado de fábrica, e só um true o liga.
  expect(sanitizeSettings({ agent: { economy: true } }).agent.economy).toBe(true);
  expect(sanitizeSettings({ agent: { economy: "sim" } }).agent.economy).toBe(false);
  // As instruções (spec #11469): texto, até 2.000 caracteres, sem \r.
  expect(sanitizeSettings({ agent: { instructions: "sempre em português\r\nsem emoji" } }).agent.instructions).toBe("sempre em português\nsem emoji");
  expect(sanitizeSettings({ agent: { instructions: "x".repeat(2500) } }).agent.instructions).toHaveLength(2000);
  expect(sanitizeSettings({ agent: { instructions: 3 } }).agent.instructions).toBe("");
  expect(sanitizeSettings({ agent: { enabled: "sim", model: "../x", effort: 3 } }).agent).toEqual(DEFAULT_AGENT_SETTINGS);
});

test("o esforço por modelo (spec #16793): um ajuste antigo, só com o effort, migra sem perder o valor", () => {
  // O de antes: um esforço para todos. Ele continua lá, e vale para todo modelo sem esforço próprio.
  const old = sanitizeSettings({ agent: { model: "opus", effort: "high" } }).agent;
  expect(old.effort).toBe("high");
  expect(old.effortByModel).toEqual({});
  expect(effortOf(old, "opus")).toBe("high");
  expect(effortOf(old, "sonnet")).toBe("high");
  // Com o esforço de um modelo salvo, ele vale para esse modelo; os outros seguem com o de antes.
  const now = sanitizeSettings({ agent: { model: "opus", effort: "high", effortByModel: { sonnet: "low" } } }).agent;
  expect(effortOf(now, "sonnet")).toBe("low");
  expect(effortOf(now, "opus")).toBe("high");
  // Um valor ruim, dos dois lados, sai; a lista tem teto.
  expect(sanitizeSettings({ agent: { effortByModel: { "../x": "low", opus: 3, sonnet: "baixo demais!", haiku: "medium" } } }).agent.effortByModel).toEqual({ haiku: "medium" });
  expect(sanitizeSettings({ agent: { effortByModel: ["low"] } }).agent.effortByModel).toEqual({});
  // O sublinhado vale (T25553): um agente como o `agy` pode dar ids assim; o `_` no começo e a barra, não.
  expect(sanitizeSettings({ agent: { effortByModel: { "modelo_x": "nivel_baixo", "_x": "low", "a/b": "low" } } }).agent.effortByModel).toEqual({ modelo_x: "nivel_baixo" });
  const many = Object.fromEntries(Array.from({ length: MAX_EFFORT_MODELS + 10 }, (_, i) => [`m${i}`, "low"]));
  expect(Object.keys(sanitizeSettings({ agent: { effortByModel: many } }).agent.effortByModel)).toHaveLength(MAX_EFFORT_MODELS);
});

test("o aviso quando o agente espera (spec #9839): ligado por padrão, e só um false o desliga", () => {
  expect(sanitizeSettings({ agent: { notifyWaiting: false } }).agent.notifyWaiting).toBe(false);
  expect(sanitizeSettings({ agent: { notifyWaiting: "não" } }).agent.notifyWaiting).toBe(true);
  expect(sanitizeSettings({}).agent.notifyWaiting).toBe(true);
  // Spec #9876: o atalho Control vem desligado, e só `true` o liga.
  expect(sanitizeSettings({}).agent.controlShortcut).toBe(false);
  expect(sanitizeSettings({ agent: { controlShortcut: true } }).agent.controlShortcut).toBe(true);
  expect(sanitizeSettings({ agent: { controlShortcut: "sim" } }).agent.controlShortcut).toBe(false);
  // "Mostrar o que eu falei" (spec #26055; ligado por padrão desde o #32534, T33177): a escolha salva vale; sem ela, ligado.
  expect(sanitizeSettings({}).agent.showSpokenText).toBe(true);
  expect(sanitizeSettings({ agent: { showSpokenText: true, showSpokenTextChosen: true } }).agent.showSpokenText).toBe(true);
  expect(sanitizeSettings({ agent: { showSpokenText: "sim", showSpokenTextChosen: true } }).agent.showSpokenText).toBe(false);
  // "O gato fala" (spec #26687, T26709): desligado por padrão; só o `true` liga.
  expect(sanitizeSettings({}).agent.catSpeaks).toBe(false);
  expect(sanitizeSettings({ agent: { catSpeaks: true } }).agent.catSpeaks).toBe(true);
  expect(sanitizeSettings({ agent: { catSpeaks: 1 } }).agent.catSpeaks).toBe(false);
});

test("a largura da nota (T5299): arredonda, fica nos limites e um valor ruim volta ao padrão", () => {
  expect(sanitizeSettings({ noteWidth: 900.4 }).noteWidth).toBe(900);
  expect(sanitizeSettings({ noteWidth: 100 }).noteWidth).toBe(480);
  expect(sanitizeSettings({ noteWidth: 99999 }).noteWidth).toBe(1400);
  expect(sanitizeSettings({ noteWidth: "largo" }).noteWidth).toBe(760);
  expect(sanitizeSettings({ noteWidth: Number.NaN }).noteWidth).toBe(760);
});

test("a pasta de anexos (T2594): padrão Anexos, e um valor que sai do vault volta ao padrão", async () => {
  fresh();
  writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ version: 1, attachmentsFolder: "../fora" }));
  expect((await new SettingsStore(dir).load()).attachmentsFolder).toBe("Anexos");
  expect(sanitizeSettings({ attachmentsFolder: "Arquivos/Imagens" }).attachmentsFolder).toBe("Arquivos/Imagens");
  expect(sanitizeSettings({ attachmentsFolder: "" }).attachmentsFolder).toBe("");
  expect(sanitizeSettings({}).attachmentsFolder).toBe("Anexos");
});

test("os ajustes de reunião (R6, T4947): o padrão, um campo ruim volta sozinho, e a lista de apps sem repetir", () => {
  expect(DEFAULT_SETTINGS.meetings.shortcut).toBe("control+option+r");
  expect(DEFAULT_SETTINGS.meetings.pauseShortcut).toBe("control+option+m");
  expect(DEFAULT_SETTINGS.meetings.suggest).toBe(true);
  expect(DEFAULT_SETTINGS.meetings.apps.map((a) => a.name)).toContain("Teams");
  const m = sanitizeSettings({ meetings: { shortcut: "q", pauseShortcut: null, suggest: "sim", apps: [{ bundleId: "com.hnc.Discord", name: " Discord " }, { bundleId: "com.hnc.discord", name: "De novo" }, { bundleId: "não vale", name: "x" }] } }).meetings;
  expect(m).toEqual({ shortcut: "control+option+r", pauseShortcut: null, suggest: true, apps: [{ bundleId: "com.hnc.Discord", name: "Discord" }] });
});

test("os atalhos (T5349): um settings.json de antes deles traz os campos antigos, e os novos ganham deles", () => {
  // De antes do T5349: o das Notas e os das reuniões.
  const old = sanitizeSettings({ notesShortcut: "control+command+n", meetings: { shortcut: null, pauseShortcut: "option+command+m" } });
  expect(old.shortcuts).toEqual({ ...DEFAULT_SHORTCUTS, notes: "control+command+n", meeting: null, meetingPause: "option+command+m" });
  expect(old.meetings.shortcut).toBeNull();
  // Com `shortcuts`, eles mandam, e os campos de antes repetem.
  const now = sanitizeSettings({ notesShortcut: "control+command+n", shortcuts: { notes: "double:rightCommand", dictation: "control+option+d", palette: "q" } });
  expect(now.shortcuts.notes).toBe("double:rightCommand");
  expect(now.notesShortcut).toBe("double:rightCommand");
  expect(now.shortcuts.dictation).toBe("control+option+d");
  expect(now.shortcuts.palette).toBe("command+k"); // uma letra sozinha volta ao padrão
});

test("os atalhos (T5349): o save muda só os dados, e os campos de antes entram neles", async () => {
  fresh();
  const store = new SettingsStore(dir);
  const a = await store.save({ shortcuts: { ...DEFAULT_SHORTCUTS, dictation: "rightOption" } });
  expect(a.shortcuts.dictation).toBe("rightOption");
  const b = await store.save({ notesShortcut: "f5" });
  expect(b.shortcuts).toEqual({ ...DEFAULT_SHORTCUTS, dictation: "rightOption", notes: "f5" });
  const c = await store.save({ meetings: { ...b.meetings, pauseShortcut: null } });
  expect(c.shortcuts.meetingPause).toBeNull();
  expect((await new SettingsStore(dir).load()).shortcuts).toEqual(c.shortcuts);
});

test("o modo preciso do ditado (T6602): desligado por padrão, e só um true liga", () => {
  expect(DEFAULT_SETTINGS.preciseDictation).toBe(false);
  expect(sanitizeSettings({}).preciseDictation).toBe(false);
  expect(sanitizeSettings({ preciseDictation: true }).preciseDictation).toBe(true);
  expect(sanitizeSettings({ preciseDictation: "sim" }).preciseDictation).toBe(false);
});

test("os sons de início e de fim (T5833): ligados por padrão, e só um false desliga", () => {
  expect(DEFAULT_SETTINGS.cues).toBe(true);
  expect(sanitizeSettings({}).cues).toBe(true);
  expect(sanitizeSettings({ cues: false }).cues).toBe(false);
  expect(sanitizeSettings({ cues: "não" }).cues).toBe(true);
});

test("o texto ao vivo (spec #71, harry #3093): desligado por padrão, e só um true liga", () => {
  expect(DEFAULT_SETTINGS.liveText).toBe(false);
  expect(sanitizeSettings({}).liveText).toBe(false);
  expect(sanitizeSettings({ liveText: true }).liveText).toBe(true);
  expect(sanitizeSettings({ liveText: false }).liveText).toBe(false);
  expect(sanitizeSettings({ liveText: "sim" }).liveText).toBe(false);
});

test("a migração da versão 1 (T3098): o liveText do padrão de antes volta a desligado, e o resto fica igual", async () => {
  fresh();
  // Um settings.json da v2026.12.3: o objeto inteiro, com o `liveText: true` do padrão de antes, e outros ajustes mudados.
  const v1 = { ...DEFAULT_SETTINGS, liveText: true, cues: false, ocr: false, noteWidth: 900, language: "en" as const, island: { ...DEFAULT_SETTINGS.island, dictation: "center" as const } };
  writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ version: 1, ...v1 }));
  const store = new SettingsStore(dir);
  expect(await store.load()).toEqual({ ...v1, liveText: false });
  // A próxima gravação já sai como a 2, e quem liga depois fica com ligado.
  await store.save({ liveText: true });
  expect(JSON.parse(readFileSync(store.file, "utf8"))).toMatchObject({ version: 2, liveText: true, cues: false, noteWidth: 900 });
  expect((await new SettingsStore(dir).load()).liveText).toBe(true);
  // Sem a versão (bem antigo), como a 1; quem tinha desligado continua desligado.
  expect(migrateSettings({ liveText: true })).toEqual({ liveText: false });
  expect(migrateSettings({ version: 1, liveText: false })).toEqual({ version: 1, liveText: false });
  expect(migrateSettings({ version: 2, liveText: true })).toEqual({ version: 2, liveText: true });
  expect(migrateSettings(undefined)).toBeUndefined();
});

test("o ditado na ilha (T2440): as asas de fábrica; as três formas guardam, e o resto vira o padrão", () => {
  expect(DEFAULT_SETTINGS.island.dictation).toBe("wings");
  for (const dictation of ["wings", "drop", "center"] as const) {
    expect(sanitizeSettings({ island: { dictation } }).island).toEqual({ on: true, appearance: "black", dictation, kiwi: "grow" });
  }
  expect(sanitizeSettings({ island: { on: false, dictation: "bolha" } }).island).toEqual({ on: false, appearance: "black", dictation: "wings", kiwi: "grow" });
  // Os Ajustes de antes do T2440 (sem o campo) abrem nas asas, sem perder o resto.
  expect(sanitizeSettings({ island: { on: false, appearance: "glass" } }).island).toEqual({ on: false, appearance: "glass", dictation: "wings", kiwi: "grow" });
});

test("a ilha no notch (spec #1957): ligada de fábrica, preta, com o ditado nas asas e o Kiwi que cresce; o que não vale vira o padrão, campo a campo", () => {
  const d = { on: true, appearance: "black", dictation: "wings", kiwi: "grow" } as const;
  expect(DEFAULT_SETTINGS.island).toEqual(d);
  expect(sanitizeSettings({}).island).toEqual(d);
  expect(sanitizeSettings({ island: { on: false } }).island).toEqual({ ...d, on: false });
  expect(sanitizeSettings({ island: { appearance: "glass" } }).island).toEqual({ ...d, appearance: "glass" });
  // O Kiwi na ilha (T2441): a conversa que cresce ou o gato que sai de trás dela.
  expect(sanitizeSettings({ island: { kiwi: "cat" } }).island).toEqual({ ...d, kiwi: "cat" });
  expect(sanitizeSettings({ island: { on: "não", appearance: "rosa", kiwi: "cachorro" } }).island).toEqual(d);
  expect(sanitizeSettings({ island: "off" }).island).toEqual(d);
});

// T7442: um settings.json que não é JSON (editado à mão, cortado por um disco cheio) não pode derrubar o app. O engine
// lê os ajustes em todo canto (a busca pelo sentido, as pastas das notas); um erro aqui virava rejeição sem dono, e o
// processo caía ao abrir as Notas. Os ajustes voltam ao padrão, e o arquivo da pessoa não é apagado calado.
test("settings.json que não é JSON: load devolve o padrão e o arquivo torto fica guardado", async () => {
  fresh();
  const broken = '{"cues": false, "dailyFolder": "Diário/2026", ';
  writeFileSync(path.join(dir, "settings.json"), broken);
  const store = new SettingsStore(dir);
  expect(await store.load()).toEqual(DEFAULT_SETTINGS);
  await store.update(() => ({ ocr: false }));
  expect((await store.load()).ocr).toBe(false);
  const { readdirSync } = await import("node:fs");
  const kept = readdirSync(dir).filter((f) => f !== "settings.json").map((f) => readFileSync(path.join(dir, f), "utf8"));
  expect(kept).toContain(broken);
});

 test("Kiwi-cat defaults on, persists off, and malformed fields fall back without enabling agent", async () => {
  fresh(); const store = new SettingsStore(dir);
  expect(sanitizeSettings({}).kiwicat).toEqual({ show: true, overlay: true, cor: "prisma-original", posicao: "center", tamanho: 1, voz: "pt-a" });
  expect(sanitizeSettings({ kiwicat: { show: "false" } }).kiwicat).toEqual({ show: true, overlay: true, cor: "prisma-original", posicao: "center", tamanho: 1, voz: "pt-a" });
  // O overlay (spec #9810) desliga sozinho, separado do gato do canto.
  expect(sanitizeSettings({ kiwicat: { show: true, overlay: false } }).kiwicat).toEqual({ show: true, overlay: false, cor: "prisma-original", posicao: "center", tamanho: 1, voz: "pt-a" });
  await store.save({ kiwicat: { show: false, overlay: true, cor: "prisma-original", posicao: "center", tamanho: 1, voz: "en-a" } });
  expect((await new SettingsStore(dir).load()).kiwicat).toEqual({ show: false, overlay: true, cor: "prisma-original", posicao: "center", tamanho: 1, voz: "en-a" });
  expect((await store.load()).agent.enabled).toBe(false);
 });

test("Suas reuniões (spec #8360): o padrão é propor sozinho, na pasta do projeto, data · tema e todos os blocos; o resto é saneado", () => {
  expect(DEFAULT_AGENT_MEETING_SETTINGS).toEqual({
    propose: "auto",
    folder: { kind: "project" },
    name: "date-theme",
    blocks: { summary: true, decisions: true, actions: true, participants: true, nextSteps: true },
  });
  expect(sanitizeAgentMeetingSettings({ propose: "on-request", folder: { kind: "single", path: "/Atas/2026/" }, name: "theme-date", blocks: { actions: false, x: 1 } })).toEqual({
    propose: "on-request",
    folder: { kind: "single", path: "Atas/2026" },
    name: "theme-date",
    blocks: { summary: true, decisions: true, actions: false, participants: true, nextSteps: true },
  });
  for (const path of ["../fora", "a/../b", ".kiwi", "", 3, "a//b"]) expect(sanitizeAgentMeetingSettings({ folder: { kind: "single", path } }).folder).toEqual({ kind: "project" });
  expect(sanitizeAgentMeetingSettings({ propose: "sempre", name: "x" })).toEqual(DEFAULT_AGENT_MEETING_SETTINGS);
});

 test("a paleta do gato: prisma-original por padrão, só as 5, e continua depois de reabrir (spec #14963)", async () => {
  fresh(); const store = new SettingsStore(dir);
  expect(sanitizeSettings({}).kiwicat.cor).toBe("prisma-original");
  for (const cor of ["#ffffff", "branco", "", 3, null, "padrao"]) expect(sanitizeSettings({ kiwicat: { cor } }).kiwicat.cor).toBe("prisma-original");
  await store.save({ kiwicat: { show: true, overlay: true, cor: "nevoa-violeta", posicao: "center", tamanho: 1, voz: "en-a" } });
  expect((await new SettingsStore(dir).load()).kiwicat).toEqual({ show: true, overlay: true, cor: "nevoa-violeta", posicao: "center", tamanho: 1, voz: "en-a" });
 });

 test("a escolha antiga (a do agente ou um dos 7 presets do spec #9349) vira prisma-original ao reabrir, sem erro (spec #14963)", async () => {
  for (const cor of ["agente", "azul", "violeta", "verde", "rosa", "ciano", "ambar", "coral"]) {
   fresh();
   writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ version: 1, kiwicat: { show: false, overlay: true, cor, posicao: "top-right", tamanho: 1.2, voz: "en-a" } }));
   expect((await new SettingsStore(dir).load()).kiwicat).toEqual({ show: false, overlay: true, cor: "prisma-original", posicao: "top-right", tamanho: 1.2, voz: "en-a" });
  }
 });

test("a posição e o tamanho do gato (spec #12949): o centro e 1× por padrão, e o que vier errado volta ao padrão ou ao limite", async () => {
  fresh(); const store = new SettingsStore(dir);
  expect(sanitizeSettings({}).kiwicat).toMatchObject({ posicao: "center", tamanho: 1, voz: "pt-a" });
  for (const posicao of ["meio", "", 3, null, "TOP-LEFT"]) expect(sanitizeSettings({ kiwicat: { posicao } }).kiwicat.posicao).toBe("center");
  expect(sanitizeSettings({ kiwicat: { tamanho: 0.1 } }).kiwicat.tamanho).toBe(0.6);
  expect(sanitizeSettings({ kiwicat: { tamanho: 9 } }).kiwicat.tamanho).toBe(1.6);
  expect(sanitizeSettings({ kiwicat: { tamanho: 1.234 } }).kiwicat.tamanho).toBe(1.2);
  expect(sanitizeSettings({ kiwicat: { tamanho: "2" } }).kiwicat.tamanho).toBe(1);
  // A voz do gato (T27778): só um id do catálogo; o resto volta à padrão.
  expect(sanitizeSettings({ kiwicat: { voz: "en-b" } }).kiwicat.voz).toBe("en-b");
  for (const voz of ["ana", "", 3, null, "EN-A"]) expect(sanitizeSettings({ kiwicat: { voz } }).kiwicat.voz).toBe("pt-a");
  await store.save({ kiwicat: { show: true, overlay: true, cor: "prisma-original", posicao: "top-right", tamanho: 1.4, voz: "en-a" } });
  expect((await new SettingsStore(dir).load()).kiwicat).toMatchObject({ posicao: "top-right", tamanho: 1.4, voz: "en-a" });
 });

test("Pesquisar na web (spec #11908, #19273): ligado por padrão; quem escolheu fica com a escolha, e só `true` liga", () => {
  expect(DEFAULT_AGENT_SETTINGS.webSearch).toBe(true);
  // Um arquivo de antes: o `false` era só o padrão velho, gravado junto com o resto. Vale o padrão novo.
  expect(sanitizeSettings({ agent: { webSearch: false } }).agent.webSearch).toBe(true);
  // Quem desligou no interruptor continua desligado.
  expect(sanitizeSettings({ agent: { webSearch: false, webSearchChosen: true } }).agent.webSearch).toBe(false);
  expect(sanitizeSettings({ agent: { webSearch: true, webSearchChosen: true } }).agent.webSearch).toBe(true);
  expect(sanitizeSettings({ agent: { webSearch: "sim", webSearchChosen: true } }).agent.webSearch).toBe(false);
});

test("Mostrar o que eu falei (spec #32534, T33177): ligado para quem nunca mexeu; uma escolha guardada não muda", () => {
  expect(DEFAULT_AGENT_SETTINGS.showSpokenText).toBe(true);
  // Um arquivo de antes: o `false` era o padrão velho, gravado junto com o resto. Vale o padrão novo.
  expect(sanitizeSettings({ agent: { showSpokenText: false } }).agent.showSpokenText).toBe(true);
  // Quem escolheu no interruptor fica com a escolha.
  expect(sanitizeSettings({ agent: { showSpokenText: false, showSpokenTextChosen: true } }).agent.showSpokenText).toBe(false);
  expect(sanitizeSettings({ agent: { showSpokenText: true, showSpokenTextChosen: true } }).agent.showSpokenText).toBe(true);
  expect(sanitizeSettings({ agent: { showSpokenText: "sim", showSpokenTextChosen: true } }).agent.showSpokenText).toBe(false);
});

test("a primeira abertura (T20796): pending só sem settings.json, e segue pending até o fim do passo", async () => {
  fresh();
  const store = new SettingsStore(dir);
  expect(await store.beginFirstRun()).toBe("pending");
  // O app fechou no meio do passo: na próxima abertura, o arquivo já existe e o passo volta.
  expect(await new SettingsStore(dir).beginFirstRun()).toBe("pending");
  await store.save({ firstRun: "done" });
  expect(await new SettingsStore(dir).beginFirstRun()).toBe("done");
});

test("quem já usa o app (settings.json sem firstRun) não vê o passo", async () => {
  fresh();
  const store = new SettingsStore(dir);
  await store.save({ cues: false });
  expect(await new SettingsStore(dir).beginFirstRun()).toBe("done");
  expect(sanitizeSettings({ firstRun: "outro" }).firstRun).toBe("done");
});

test("sem settings.json, mas com o permissions.json de um app já usado: não é a primeira abertura", async () => {
  fresh();
  const trace = path.join(dir, "permissions.json");
  writeFileSync(trace, "{}");
  expect(await new SettingsStore(dir).beginFirstRun([trace])).toBe("done");
});

test("Buscar atualizações (T25110): ligado por padrão; só um false guardado desliga", () => {
  expect(sanitizeSettings({}).checkUpdates).toBe(true);
  expect(sanitizeSettings({ checkUpdates: false }).checkUpdates).toBe(false);
  expect(sanitizeSettings({ checkUpdates: "false" }).checkUpdates).toBe(true);
  expect(DEFAULT_SETTINGS.checkUpdates).toBe(true);
});

test("Abrir sem janela (T37363): desligado por padrão; só um true guardado liga", () => {
  expect(sanitizeSettings({}).startWithoutWindow).toBe(false);
  expect(sanitizeSettings({ startWithoutWindow: true }).startWithoutWindow).toBe(true);
  expect(sanitizeSettings({ startWithoutWindow: "true" }).startWithoutWindow).toBe(false);
  expect(DEFAULT_SETTINGS.startWithoutWindow).toBe(false);
});

test("o ícone da barra de menus (T37021): as ondas por padrão; um id que não é da lista volta a elas", () => {
  expect(DEFAULT_SETTINGS.trayIcon).toBe("waves");
  expect(sanitizeSettings({}).trayIcon).toBe("waves");
  expect(sanitizeSettings({ trayIcon: "note" }).trayIcon).toBe("note");
  for (const bad of ["gato", "", 1, null, "Note"]) expect(sanitizeSettings({ trayIcon: bad }).trayIcon).toBe("waves");
});

test("um idioma que o app não tem volta ao Automático; os que ele tem ficam (T28297, revisão do #360)", () => {
  for (const bad of ["es", "", 3, null, "PT", "pt-BR"]) expect(sanitizeSettings({ language: bad }).language).toBe("auto");
  for (const ok of ["auto", "pt", "en"] as const) expect(sanitizeSettings({ language: ok }).language).toBe(ok);
});
