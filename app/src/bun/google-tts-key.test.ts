// A chave do Google Cloud TTS só no Keychain (spec #36976, T37000): o caminho inteiro do app com uma chave falsa (as
// settings num diretório temporário, o Keychain falso, o provedor de verdade contra o servidor falso e as capacidades
// `googleTts.*`), e depois a chave procurada em tudo o que o app escreveu: os arquivos, o log, o console e cada
// resposta à UI. Também as capacidades, com o Google de mentira.
import { afterEach, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { tempDir } from "../../test/tmp.ts";
import { fakeGoogleTtsServer } from "../headless/fake-google-tts.ts";
import { DEFAULT_SETTINGS, SettingsStore } from "../store/settings.ts";
import { vozDoKiwi } from "./cat-voice-provider.ts";
import { GOOGLE_TTS_KEYCHAIN, elevenLabsKey, googleTtsKey, memoryKeychain } from "./keychain.ts";
import { type CapabilityDeps, uiCapabilities } from "./ui-capabilities.ts";
import { directInvoke } from "./ui-engine.ts";
import type { SinteseFala } from "./voice-process.ts";

// Inventada, no formato de uma chave de API do Google (AIza + 35).
const KEY = "AIzaExemploKiwi0123456789abcdefghijk";

let fake: ReturnType<typeof fakeGoogleTtsServer> | undefined;
afterEach(() => {
  fake?.stop();
  fake = undefined;
});

/** As capacidades mínimas, com as settings de verdade (`dir`) ou na memória. */
function deps(settings: CapabilityDeps["settings"], googleTts?: CapabilityDeps["googleTts"]): CapabilityDeps {
  return {
    dictionary: { load: async () => [], save: async (t: unknown) => t },
    snippets: { load: async () => [], save: async (s: unknown) => s },
    history: { search: async () => ({ entries: [] }), delete: async () => true, get: async () => null },
    dictationNotes: {
      toNew: async () => {
        throw new Error("not used");
      },
      append: async () => {
        throw new Error("not used");
      },
    },
    settings,
    clipboardWrite: () => {},
    ...(googleTts ? { googleTts } : {}),
  } as unknown as CapabilityDeps;
}

/** Todos os arquivos debaixo de `dir`, com o conteúdo. */
function arquivos(dir: string): { file: string; text: string }[] {
  const out: { file: string; text: string }[] = [];
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) out.push(...arquivos(p));
    else out.push({ file: p, text: readFileSync(p).toString("latin1") });
  }
  return out;
}

describe("a chave do Google não aparece em nada do que o app escreve", () => {
  test("settings, log, console e respostas: só o Keychain tem a chave", async () => {
    const dir = tempDir("kiwi-gtts-key-");
    const store = new SettingsStore(dir);
    const kc = memoryKeychain();
    const secret = googleTtsKey({ run: kc.run });
    fake = fakeGoogleTtsServer({ key: KEY });
    const logs: string[] = [];
    const respostas: string[] = [];
    const tocados: number[] = [];
    let locale: "pt" | "en" = "pt";
    const local: SinteseFala = {
      async *sintetizar() {
        yield Int16Array.from([9]);
      },
    };
    const voz = vozDoKiwi({
      vozLocal: local,
      settings: store,
      key: elevenLabsKey({ run: kc.run }),
      googleKey: secret,
      locale: () => locale,
      googleBaseUrl: fake.url,
      falarUmaVez: () => async (s, texto) => {
        for await (const p of s.sintetizar(texto, new AbortController().signal)) tocados.push(p.length);
      },
      log: (m) => logs.push(m),
      avisoGoogle: (r) => logs.push(`aviso: ${r}`),
    });
    const caps = uiCapabilities(
      deps(store, {
        hasKey: () => secret.hasKey(),
        setKey: (k) => secret.setKey(k),
        deleteKey: () => secret.deleteKey(),
        speakOnce: (t) => voz.googleSpeakOnce(t),
        voices: () => voz.googleVoices(),
        lastFallback: () => voz.lastGoogleFallback(),
      }),
    );
    const call = async (cap: string, args: unknown) => {
      const r = await directInvoke(caps, cap, args);
      respostas.push(JSON.stringify(r));
      return r;
    };
    // O console do processo, enquanto o caminho roda.
    const original = { log: console.log, warn: console.warn, error: console.error, info: console.info };
    const console_: string[] = [];
    for (const k of ["log", "warn", "error", "info"] as const) console[k] = (...a: unknown[]) => void console_.push(a.map(String).join(" "));
    try {
      expect(await call("settings.set", { catVoiceProvider: "google", googleTtsVoice: "Kore" })).toMatchObject({ ok: true });
      // Uma chave colada com espaço no meio é recusada, e o erro não a repete.
      expect(await call("googleTts.setKey", { key: `${KEY} x` })).toMatchObject({ ok: false, code: "E_BAD_ARGS" });
      expect(await call("googleTts.setKey", { key: `  ${KEY}  ` })).toEqual({ ok: true, value: { hasKey: true, lastFallback: null } });
      expect(await call("googleTts.voices", {})).toMatchObject({ ok: true, value: { ok: true, languageCode: "pt-BR" } });
      expect(await call("googleTts.test", {})).toEqual({ ok: true, value: { ok: true } });
      locale = "en";
      expect(await call("googleTts.voices", {})).toMatchObject({ ok: true, value: { ok: true, languageCode: "en-US" } });
      // Uma fala do Kiwi, e a mesma com o Google falhando: cai para a local, com o motivo.
      for await (const p of voz.sintese.sintetizar("Oi, Ana.", new AbortController().signal)) tocados.push(p.length);
      fake.set({ fail: "api_not_enabled" });
      for await (const p of voz.sintese.sintetizar("Oi de novo.", new AbortController().signal)) tocados.push(p.length);
      expect(await call("googleTts.status", {})).toMatchObject({ ok: true, value: { hasKey: true, lastFallback: { reason: "api_not_enabled" } } });
      expect(await call("googleTts.test", {})).toEqual({ ok: true, value: { ok: false, reason: "api_not_enabled" } });
      expect(await call("settings.get", {})).toMatchObject({ ok: true });
    } finally {
      Object.assign(console, original);
    }

    // A chave foi usada de verdade: o servidor só responde bem a ela, sempre no cabeçalho.
    expect(fake.requests.length).toBeGreaterThan(4);
    expect(fake.requests.every((r) => r.keyHeader && !r.keyInUrl)).toBe(true);
    expect(tocados).toContain(1920);
    expect(logs).toContain("aviso: api_not_enabled");
    // Só o Keychain a tem, no serviço do spec.
    expect([...kc.items.entries()]).toEqual([[`${GOOGLE_TTS_KEYCHAIN.service}\u0000${GOOGLE_TTS_KEYCHAIN.account}`, KEY]]);

    const escrito = arquivos(dir);
    expect(escrito.map((f) => path.basename(f.file))).toContain("settings.json");
    expect(JSON.parse(readFileSync(path.join(dir, "settings.json"), "utf8"))).toMatchObject({ catVoiceProvider: "google", googleTtsVoice: "Kore" });
    for (const f of escrito) expect({ file: f.file, has: f.text.includes(KEY) }).toEqual({ file: f.file, has: false });
    for (const l of [...logs, ...console_, ...respostas]) expect(l).not.toContain(KEY);
    // Nem um pedaço: o começo e o fim da chave também não.
    for (const l of [...logs, ...console_, ...respostas, ...escrito.map((f) => f.text)]) {
      expect(l).not.toContain(KEY.slice(0, 16));
      expect(l).not.toContain(KEY.slice(-16));
    }
  });
});

describe("as capacidades googleTts.*", () => {
  const memoria = () => {
    let s = { ...DEFAULT_SETTINGS };
    return {
      load: async () => s,
      save: async (p: object) => (s = { ...s, ...p }),
    } as unknown as CapabilityDeps["settings"];
  };
  const google = (over: { voices?: () => Promise<never>; speak?: () => Promise<void> } = {}) => {
    let key: string | null = null;
    const log: string[] = [];
    const g: NonNullable<CapabilityDeps["googleTts"]> = {
      hasKey: async () => key !== null,
      setKey: async (k) => {
        log.push("set");
        key = k;
      },
      deleteKey: async () => {
        log.push("delete");
        key = null;
      },
      speakOnce: async (t) => {
        log.push(`speak:${t}`);
        await over.speak?.();
      },
      voices: over.voices ?? (async () => ({ languageCode: "pt-BR", voices: [{ voice: "Aoede", name: "pt-BR-Chirp3-HD-Aoede", gender: "FEMALE" }] })),
      lastFallback: () => null,
    };
    return { g, log };
  };

  test("sem o Google no engine, E_UNAVAILABLE", async () => {
    const caps = uiCapabilities(deps(memoria()));
    for (const cap of ["googleTts.status", "googleTts.deleteKey", "googleTts.voices", "googleTts.test"])
      expect(await directInvoke(caps, cap, {})).toMatchObject({ ok: false, code: "E_UNAVAILABLE" });
  });

  test("a chave: formato conferido antes do Keychain; sem chave, as vozes e o Testar dizem no_key", async () => {
    const x = google();
    const caps = uiCapabilities(deps(memoria(), x.g));
    const call = (cap: string, args: unknown) => directInvoke(caps, cap, args);
    for (const key of ["", "curta", 42, null, "x".repeat(257), "chave com espaco"]) expect(await call("googleTts.setKey", { key })).toMatchObject({ ok: false, code: "E_BAD_ARGS" });
    expect(await call("googleTts.setKey", { key: "AIzaExemplo01234", extra: 1 })).toMatchObject({ ok: false, code: "E_BAD_ARGS" });
    expect(await call("googleTts.voices", {})).toEqual({ ok: true, value: { ok: false, reason: "no_key" } });
    expect(await call("googleTts.test", {})).toEqual({ ok: true, value: { ok: false, reason: "no_key" } });
    expect(x.log).toEqual([]);
    expect(await call("googleTts.setKey", { key: "AIzaExemplo01234" })).toEqual({ ok: true, value: { hasKey: true, lastFallback: null } });
    expect(await call("googleTts.voices", {})).toEqual({
      ok: true,
      value: { ok: true, languageCode: "pt-BR", voices: [{ voice: "Aoede", name: "pt-BR-Chirp3-HD-Aoede", gender: "FEMALE" }] },
    });
    expect(await call("googleTts.deleteKey", {})).toEqual({ ok: true, value: { hasKey: false, lastFallback: null } });
    expect(x.log).toEqual(["set", "delete"]);
  });

  test("o Testar fala a frase curta na língua do app; o motivo volta, e um erro estranho é unknown", async () => {
    let fail: unknown = null;
    const x = google({
      speak: async () => {
        if (fail) throw fail;
      },
    });
    const caps = uiCapabilities(deps(memoria(), x.g));
    const call = (cap: string, args: unknown) => directInvoke(caps, cap, args);
    await call("googleTts.setKey", { key: "AIzaExemplo01234" });
    await call("settings.set", { language: "pt" });
    expect(await call("googleTts.test", {})).toEqual({ ok: true, value: { ok: true } });
    await call("settings.set", { language: "en" });
    expect(await call("googleTts.test", {})).toEqual({ ok: true, value: { ok: true } });
    expect(x.log.filter((l) => l.startsWith("speak:"))).toEqual(["speak:Oi! Eu sou o Kiwi.", "speak:Hi! I'm Kiwi."]);
    for (const reason of ["invalid_api_key", "key_restricted", "api_not_enabled", "billing_disabled", "quota_exceeded", "voice_not_found", "network"]) {
      fail = Object.assign(new Error(reason), { reason });
      expect(await call("googleTts.test", {})).toEqual({ ok: true, value: { ok: false, reason } });
    }
    for (const odd of [new Error("boom"), Object.assign(new Error("x"), { reason: "outro" }), "texto"]) {
      fail = odd;
      expect(await call("googleTts.test", {})).toEqual({ ok: true, value: { ok: false, reason: "unknown" } });
    }
  });

  test("as vozes com a API falhando trazem o motivo", async () => {
    const x = google({ voices: async () => Promise.reject(Object.assign(new Error("q"), { reason: "quota_exceeded" })) });
    const caps = uiCapabilities(deps(memoria(), x.g));
    await directInvoke(caps, "googleTts.setKey", { key: "AIzaExemplo01234" });
    expect(await directInvoke(caps, "googleTts.voices", {})).toEqual({ ok: true, value: { ok: false, reason: "quota_exceeded" } });
  });

  test("as settings: o provedor google e a voz pelo nome curto", async () => {
    const caps = uiCapabilities(deps(memoria()));
    const call = (cap: string, args: unknown) => directInvoke(caps, cap, args);
    expect(await call("settings.set", { catVoiceProvider: "google", googleTtsVoice: "Charon" })).toMatchObject({ ok: true, value: { catVoiceProvider: "google", googleTtsVoice: "Charon" } });
    for (const googleTtsVoice of ["", "pt-BR-Chirp3-HD-Aoede", "Ao de", "x".repeat(33), 3, null])
      expect(await call("settings.set", { googleTtsVoice })).toMatchObject({ ok: false, code: "E_BAD_ARGS" });
    expect(await call("settings.set", { catVoiceProvider: "gcp" })).toMatchObject({ ok: false, code: "E_BAD_ARGS" });
  });
});
