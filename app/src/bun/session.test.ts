import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { DictionaryStore } from "../store/dictionary.ts";
import { SnippetStore } from "../store/snippets.ts";
import { DEFAULT_SETTINGS, SettingsStore } from "../store/settings.ts";
import { dictationConfig, helperLogLine, islandConfig, loadLists, Session, shortcutsConfig } from "./session.ts";
import { tempDir } from "../../test/tmp.ts";

let dir = "";
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = "";
});

test("do log do helper, só o diagnóstico do mic (ditado e reunião) vai para o log do app; o texto do dryRun nunca", () => {
  expect(helperLogLine("mic: diag · engine new · first audio 120 ms")).toBe("[sidecar] mic: diag · engine new · first audio 120 ms");
  expect(helperLogLine("meeting mic: diag · Teams")).toBe("[sidecar] meeting mic: diag · Teams");
  expect(helperLogLine("fn: the 🌐 action is off while Kiwi uses Fn (was 2)")).toBe("[sidecar] fn: the 🌐 action is off while Kiwi uses Fn (was 2)");
  expect(helperLogLine("paste: not landed (value_count_caret_unchanged) · typed instead · com.google.Chrome")).toBe("[sidecar] paste: not landed (value_count_caret_unchanged) · typed instead · com.google.Chrome");
  expect(helperLogLine("insert (dry run): bom dia a todos")).toBeNull();
  expect(helperLogLine("transcript: bom dia")).toBeNull();
});

describe("loadLists", () => {
  test("a hand-edited JSON that doesn't parse is an empty list, not a crash, and stays on disk (T914), kept aside (T7816)", async () => {
    dir = tempDir("kiwi-session-");
    const broken = '{ "version": 1, "terms": [ { "term": "ORBIT" } ';
    writeFileSync(path.join(dir, "dictionary.json"), broken);
    writeFileSync(path.join(dir, "snippets.json"), JSON.stringify({ version: 1, snippets: [{ trigger: "meu email", text: "a@b.c" }] }));
    const lists = await loadLists({ dictionary: new DictionaryStore(dir), snippets: new SnippetStore(dir) });
    expect(lists.terms).toEqual([]);
    // The other file still loads.
    expect(lists.snippets).toEqual([{ trigger: "meu email", text: "a@b.c" }]);
    // T7816: the person's file is kept as `dictionary.json.broken-<date>` (the readJson warns in the log), so the next
    // save writes a good dictionary.json without overwriting what they had.
    const kept = readdirSync(dir).filter((n) => n.startsWith("dictionary.json.broken-"));
    expect(kept.map((n) => readFileSync(path.join(dir, n), "utf8"))).toEqual([broken]);
  });

  test("missing files are empty lists without a warning", async () => {
    dir = tempDir("kiwi-session-");
    const warnings: string[] = [];
    const lists = await loadLists({ dictionary: new DictionaryStore(dir), snippets: new SnippetStore(dir) }, (m) => warnings.push(m));
    expect(lists).toEqual({ terms: [], snippets: [] });
    expect(warnings).toEqual([]);
  });
});

describe("shortcutsConfig (T5349)", () => {
  test("bug corrigido: a tecla do ditado escolhida é guardada e vai para o helper (antes ficava sempre no Fn)", async () => {
    dir = tempDir("kiwi-session-");
    expect(shortcutsConfig(DEFAULT_SETTINGS)).toEqual({
      type: "config.set",
      shortcuts: { dictation: "fn", cancel: "escape", pasteLast: "control+option+v", notes: "control+option+n", meeting: "control+option+r", meetingPause: "control+option+m" },
    });
    await new SettingsStore(dir).save({ shortcuts: { ...DEFAULT_SETTINGS.shortcuts, dictation: "rightOption" } });
    // Um app novo (outro boot) lê do arquivo e manda o ⌥ direito.
    const config = shortcutsConfig(await new SettingsStore(dir).load());
    expect(config.shortcuts?.dictation).toBe("rightOption");
    // Os do app (a paleta…) não vão: o helper não os vê.
    expect(Object.keys(config.shortcuts ?? {})).not.toContain("palette");
  });
});

describe("islandConfig (spec #1957)", () => {
  test("quem nunca mexeu nos Ajustes recebe a ilha ligada já na 1ª abertura (harry #2421)", async () => {
    dir = tempDir("kiwi-session-");
    // Sem settings.json: os de fábrica.
    const first = await new SettingsStore(dir).load();
    expect(islandConfig(first)).toEqual({ type: "config.set", island: { on: true, appearance: "black", dictation: "wings", kiwi: "grow" } });
    // O que a sessão manda ao helper de fato, pelo mesmo caminho da abertura e de cada mudança nos Ajustes.
    const sent: unknown[] = [];
    const fake = { sidecar: { send: async (c: unknown) => (sent.push(c), { ok: true }) }, precise: { apply: () => {} } };
    await Session.prototype.settingsChanged.call(fake as unknown as Session, first);
    expect(sent).toContainEqual({ type: "config.set", island: { on: true, appearance: "black", dictation: "wings", kiwi: "grow" } });
    // Num config.set só dele: um helper de antes da ilha que recusar o campo não leva junto os outros ajustes.
    const island = sent.filter((c) => (c as { island?: unknown }).island !== undefined);
    expect(island).toEqual([{ type: "config.set", island: { on: true, appearance: "black", dictation: "wings", kiwi: "grow" } }]);
  });

  test("a forma do ditado na ilha vai junto, no mesmo config.set (T2440)", async () => {
    dir = tempDir("kiwi-session-");
    await new SettingsStore(dir).save({ island: { on: true, appearance: "black", dictation: "center", kiwi: "grow" } });
    expect(islandConfig(await new SettingsStore(dir).load())).toEqual({ type: "config.set", island: { on: true, appearance: "black", dictation: "center", kiwi: "grow" } });
  });

  test("desligada, de vidro e com o gato (T2441), salvas, vão assim", async () => {
    dir = tempDir("kiwi-session-");
    await new SettingsStore(dir).save({ island: { on: false, appearance: "glass", dictation: "wings", kiwi: "cat" } });
    expect(islandConfig(await new SettingsStore(dir).load())).toEqual({ type: "config.set", island: { on: false, appearance: "glass", dictation: "wings", kiwi: "cat" } });
  });
});

describe("dictationConfig (spec #71)", () => {
  test("o texto ao vivo vai ao helper no config.set, ligado por padrão; desligado e salvo, vai false", async () => {
    dir = tempDir("kiwi-session-");
    expect(dictationConfig(DEFAULT_SETTINGS)).toMatchObject({ type: "config.set", cues: true, liveText: false });
    await new SettingsStore(dir).save({ liveText: true });
    expect(dictationConfig(await new SettingsStore(dir).load())).toMatchObject({ liveText: true });
    await new SettingsStore(dir).save({ liveText: false });
    const config = dictationConfig(await new SettingsStore(dir).load());
    expect(config).toMatchObject({ liveText: false, cues: true, meetingSuggest: DEFAULT_SETTINGS.meetings.suggest });
  });
});
