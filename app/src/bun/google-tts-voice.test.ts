// O provedor do Google Cloud TTS (spec #36976, T37000) contra o servidor falso (`fake-google-tts.ts`): nenhuma chave de
// verdade, nenhuma chamada ao Google real. A chave dos testes é inventada.
import { afterEach, describe, expect, test } from "bun:test";

import { FAKE_GOOGLE_VOICES, type FakeGoogleFailure, fakeGoogleTtsServer, parseFakeGoogleTts, wavOf } from "../headless/fake-google-tts.ts";
import { type GoogleTtsReason, isGoogleTtsReason } from "../shared/google-tts.ts";
import { sinteseComQueda } from "./elevenlabs-voice.ts";
import { GoogleTtsError, googleReasonOf, googleTtsVoice, pcmOfLinear16 } from "./google-tts-voice.ts";
import type { SinteseFala } from "./voice-process.ts";

const KEY = "AIzaExemplo0123456789abcdefghijklmnop";
// Um token no formato do GitHub, montado em partes, como no filter.test.ts: o guardrail o reconhece.
const GH = "ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8";

let fake: ReturnType<typeof fakeGoogleTtsServer> | undefined;
afterEach(() => {
  fake?.stop();
  fake = undefined;
});

function montar(o: Partial<Parameters<typeof fakeGoogleTtsServer>[0]> = {}, cfg = { voice: "Aoede", languageCode: "pt-BR" }) {
  fake = fakeGoogleTtsServer({ key: KEY, ...o });
  let key: string | null = KEY;
  const conf = { ...cfg };
  const voz = googleTtsVoice({ getKey: async () => key, config: async () => conf, baseUrl: fake.url });
  return { fake, voz, conf, semChave: () => (key = null), trocarChave: (k: string) => (key = k) };
}

async function tudo(s: SinteseFala, frase: string, signal = new AbortController().signal) {
  const out: Int16Array[] = [];
  for await (const p of s.sintetizar(frase, signal)) out.push(p);
  return out;
}

async function motivo(p: Promise<unknown>): Promise<GoogleTtsReason | "ok"> {
  try {
    await p;
    return "ok";
  } catch (e) {
    expect(e).toBeInstanceOf(GoogleTtsError);
    return (e as GoogleTtsError).reason;
  }
}

describe("a fala pelo text:synthesize", () => {
  test("o pedido leva só o texto, a voz Chirp 3 HD e a língua; a chave vai no cabeçalho, nunca na URL", async () => {
    const m = montar();
    const out = await tudo(m.voz, "Oi, Ana.");
    expect(m.fake.requests).toHaveLength(1);
    const r = m.fake.requests[0]!;
    expect(r).toMatchObject({ method: "POST", path: "/v1/text:synthesize", query: {}, keyHeader: true, keyInUrl: false });
    expect(r.body).toEqual({
      input: { text: "Oi, Ana." },
      voice: { languageCode: "pt-BR", name: "pt-BR-Chirp3-HD-Aoede" },
      audioConfig: { audioEncoding: "LINEAR16", sampleRateHertz: 24000 },
    });
    // 4000 amostras em fatias de 80 ms (1920): 1920, 1920 e o resto.
    expect(out.map((p) => p.length)).toEqual([1920, 1920, 160]);
    expect(out[0]![0]).toBe(-100);
    expect(out[2]![159]).toBe(((3999 % 200) - 100));
  });

  test("a língua do app escolhe a voz: en-US com a mesma voz", async () => {
    const m = montar({}, { voice: "Kore", languageCode: "en-US" });
    await tudo(m.voz, "Hi, Ana.");
    expect((m.fake.requests[0]!.body as { voice: unknown }).voice).toEqual({ languageCode: "en-US", name: "en-US-Chirp3-HD-Kore" });
  });

  test("o texto passa pelo guardrail; uma frase só de segredo não chama a API", async () => {
    const m = montar();
    await tudo(m.voz, `Guardei o token ${GH} na nota.`);
    const text = (m.fake.requests[0]!.body as { input: { text: string } }).input.text;
    expect(text).toBe("Guardei o token na nota.");
    expect(await tudo(m.voz, `  ${GH}  `)).toEqual([]);
    expect(m.fake.requests).toHaveLength(1);
  });

  test("sem cabeçalho WAV, os bytes já são as amostras", async () => {
    const m = montar({ rawPcm: true, samples: Int16Array.from([1, -2, 3]) });
    const out = await tudo(m.voz, "Oi.");
    expect(out.map((p) => [...p])).toEqual([[1, -2, 3]]);
  });

  test("um WAV numa taxa que o player não toca é unknown", async () => {
    const m = montar({ wavRate: 16000 });
    expect(await motivo(tudo(m.voz, "Oi."))).toBe("unknown");
  });

  test("abortar no meio não lança e não entrega mais nada", async () => {
    const m = montar({ delayMs: 200 });
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 30);
    expect(await tudo(m.voz, "Oi.", ac.signal)).toEqual([]);
  });

  test("abortado antes, nem chama a API", async () => {
    const m = montar();
    const ac = new AbortController();
    ac.abort();
    expect(await tudo(m.voz, "Oi.", ac.signal)).toEqual([]);
    expect(m.fake.requests).toHaveLength(0);
  });
});

describe("o cabeçalho WAV do LINEAR16", () => {
  test("acha o data depois de outros pedaços, com o byte de enchimento", () => {
    const wav = wavOf(Int16Array.from([7, 8]), 24000);
    // Um pedaço LIST de tamanho ímpar (3) entre o fmt e o data: ocupa 4 bytes.
    const list = new Uint8Array([..."LIST"].map((c) => c.charCodeAt(0)).concat([3, 0, 0, 0, 1, 2, 3, 0]));
    const out = new Uint8Array(wav.length + list.length);
    out.set(wav.subarray(0, 36));
    out.set(list, 36);
    out.set(wav.subarray(36), 36 + list.length);
    const pcm = pcmOfLinear16(out);
    expect([...new Int16Array(pcm.slice().buffer)]).toEqual([7, 8]);
  });

  test("um data com o tamanho errado vai até o fim do arquivo", () => {
    const wav = wavOf(Int16Array.from([5, 6]), 24000);
    new DataView(wav.buffer).setUint32(40, 0xffffffff, true);
    expect([...new Int16Array(pcmOfLinear16(wav).slice().buffer)]).toEqual([5, 6]);
  });

  test("estéreo, 8 bits ou sem o fmt: unknown", () => {
    const stereo = wavOf(Int16Array.from([1, 2]), 24000);
    new DataView(stereo.buffer).setUint16(22, 2, true);
    expect(() => pcmOfLinear16(stereo)).toThrow(GoogleTtsError);
    const bits8 = wavOf(Int16Array.from([1, 2]), 24000);
    new DataView(bits8.buffer).setUint16(34, 8, true);
    expect(() => pcmOfLinear16(bits8)).toThrow(GoogleTtsError);
    const semFmt = wavOf(Int16Array.from([1, 2]), 24000);
    semFmt.set([..."junk"].map((c) => c.charCodeAt(0)), 12);
    expect(() => pcmOfLinear16(semFmt)).toThrow(GoogleTtsError);
  });
});

describe("os motivos", () => {
  const casos: [FakeGoogleFailure, GoogleTtsReason][] = [
    ["invalid_api_key", "invalid_api_key"],
    ["key_restricted", "key_restricted"],
    ["api_not_enabled", "api_not_enabled"],
    ["billing_disabled", "billing_disabled"],
    ["quota_exceeded", "quota_exceeded"],
    ["server_error", "unknown"],
  ];
  for (const [falha, esperado] of casos) {
    test(`${falha} → ${esperado}, na fala e na lista`, async () => {
      const m = montar({ fail: falha });
      expect(await motivo(tudo(m.voz, "Oi."))).toBe(esperado);
      expect(await motivo(m.voz.listVoices("pt-BR"))).toBe(esperado);
    });
  }

  test("a chave errada é invalid_api_key", async () => {
    const m = montar();
    m.trocarChave("AIzaOutraChave0123456789abcdefghijklm");
    expect(await motivo(tudo(m.voz, "Oi."))).toBe("invalid_api_key");
  });

  test("sem chave: no_key, sem chamar a API", async () => {
    const m = montar();
    m.semChave();
    expect(await motivo(tudo(m.voz, "Oi."))).toBe("no_key");
    expect(await motivo(m.voz.listVoices("pt-BR"))).toBe("no_key");
    expect(await motivo(m.voz.checkVoice())).toBe("no_key");
    expect(m.fake.requests).toHaveLength(0);
  });

  test("uma voz que não existe na língua: voice_not_found, na fala e no Testar", async () => {
    const m = montar({}, { voice: "Inexistente", languageCode: "pt-BR" });
    expect(await motivo(tudo(m.voz, "Oi."))).toBe("voice_not_found");
    expect(await motivo(m.voz.checkVoice())).toBe("voice_not_found");
  });

  test("sem rede: network", async () => {
    const m = montar();
    m.fake.stop();
    expect(await motivo(tudo(m.voz, "Oi."))).toBe("network");
    expect(await motivo(m.voz.listVoices("pt-BR"))).toBe("network");
  });

  test("o erro nunca leva a chave nem o texto", async () => {
    const m = montar({ fail: "quota_exceeded" });
    const e = await tudo(m.voz, "Texto de exemplo da Ana").then(
      () => null,
      (err: unknown) => err,
    );
    expect(e).toBeInstanceOf(GoogleTtsError);
    const s = `${String(e)} ${(e as Error).message} ${(e as Error).stack ?? ""} ${JSON.stringify(e)}`;
    expect(s).not.toContain(KEY);
    expect(s).not.toContain("Texto de exemplo");
  });

  test("o googleReasonOf lê o status e a mensagem quando falta o ErrorInfo", async () => {
    const r = (status: number, body: unknown) => googleReasonOf(Response.json(body, { status }));
    expect(await r(429, {})).toBe("quota_exceeded");
    expect(await r(401, {})).toBe("invalid_api_key");
    expect(await r(400, { error: { status: "INVALID_ARGUMENT", message: "API key not valid. Please pass a valid API key." } })).toBe("invalid_api_key");
    expect(await r(403, { error: { status: "PERMISSION_DENIED", message: "Cloud Text-to-Speech API has not been used in project exemplo before or it is disabled." } })).toBe("api_not_enabled");
    expect(await r(403, { error: { status: "PERMISSION_DENIED", message: "Caller does not have permission" } })).toBe("key_restricted");
    expect(await r(400, { error: { status: "INVALID_ARGUMENT", message: "Voice 'pt-BR-Chirp3-HD-X' does not exist." } })).toBe("voice_not_found");
    expect(await r(404, {})).toBe("voice_not_found");
    expect(await r(500, "não é json")).toBe("unknown");
  });
});

describe("as vozes", () => {
  test("só as Chirp 3 HD da língua, pelo nome curto, em ordem", async () => {
    const m = montar();
    expect(await m.voz.listVoices("pt-BR")).toEqual([
      { voice: "Aoede", name: "pt-BR-Chirp3-HD-Aoede", gender: "FEMALE" },
      { voice: "Charon", name: "pt-BR-Chirp3-HD-Charon", gender: "MALE" },
      { voice: "Kore", name: "pt-BR-Chirp3-HD-Kore", gender: "FEMALE" },
    ]);
    expect(m.fake.requests[0]).toMatchObject({ method: "GET", path: "/v1/voices", query: { languageCode: "pt-BR" }, keyHeader: true, keyInUrl: false });
  });

  test("uma voz de outra língua na resposta não entra, e uma repetida entra uma vez", async () => {
    const m = montar({
      voices: [
        ...FAKE_GOOGLE_VOICES,
        { name: "pt-BR-Chirp3-HD-Aoede", languageCodes: ["pt-BR"], ssmlGender: "FEMALE" },
        { name: "pt-PT-Chirp3-HD-Leda", languageCodes: ["pt-PT", "pt-BR"], ssmlGender: "FEMALE" },
        { name: "en-US-Chirp3-HD-Puck", languageCodes: ["en-US"], ssmlGender: "MALE" },
      ],
    });
    const vozes = (await m.voz.listVoices("pt-BR")).map((v) => v.voice);
    expect(vozes).toEqual(["Aoede", "Charon", "Kore", "Leda"]);
  });

  test("o Testar confere a voz das settings na língua de agora", async () => {
    const m = montar();
    expect(await motivo(m.voz.checkVoice())).toBe("ok");
    m.conf.languageCode = "en-US";
    m.conf.voice = "Charon";
    expect(await motivo(m.voz.checkVoice())).toBe("ok");
    expect(m.fake.requests.at(-1)!.query).toEqual({ languageCode: "en-US" });
  });
});

describe("a queda para a voz local", () => {
  const local: SinteseFala = {
    async *sintetizar() {
      yield Int16Array.from([9]);
    },
  };

  test("o Google falhando: a local fala, o motivo vai à linha do Google e não à do ElevenLabs", async () => {
    const m = montar({ fail: "api_not_enabled" });
    const avisos: unknown[] = [];
    const avisosEl: unknown[] = [];
    const logs: string[] = [];
    const s = sinteseComQueda({
      local,
      nuvem: local,
      google: m.voz,
      provedor: async () => "google",
      aviso: (r) => avisosEl.push(r),
      avisoGoogle: (r) => avisos.push(r),
      log: (l) => logs.push(l),
      now: () => new Date("2026-01-02T03:04:05Z"),
    });
    const ac = new AbortController();
    expect((await tudo(s, "Oi.", ac.signal)).map((p) => [...p])).toEqual([[9]]);
    // O resto da fala segue na local, sem chamar o Google de novo.
    expect((await tudo(s, "Tudo bem?", ac.signal)).map((p) => [...p])).toEqual([[9]]);
    expect(m.fake.requests).toHaveLength(1);
    expect(avisos).toEqual(["api_not_enabled"]);
    expect(avisosEl).toEqual([]);
    expect(s.lastGoogleFallback()).toEqual({ reason: "api_not_enabled", at: "2026-01-02T03:04:05.000Z" });
    expect(s.lastFallback()).toBeNull();
    expect(logs).toEqual(["google-tts: api_not_enabled; a voz local segue esta fala"]);
    // Voltou: a próxima fala é do Google, e a linha do motivo some.
    m.fake.set({ fail: undefined });
    expect((await tudo(s, "Oi de novo.")).map((p) => p.length)).toEqual([1920, 1920, 160]);
    expect(avisos).toEqual(["api_not_enabled", null]);
    expect(s.lastGoogleFallback()).toBeNull();
  });

  test("cada motivo do Google é um motivo conhecido", async () => {
    for (const falha of ["invalid_api_key", "key_restricted", "api_not_enabled", "billing_disabled", "quota_exceeded", "server_error"] as const) {
      const m = montar({ fail: falha });
      const avisos: unknown[] = [];
      const s = sinteseComQueda({ local, nuvem: local, google: m.voz, provedor: async () => "google", aviso: () => {}, avisoGoogle: (r) => avisos.push(r) });
      await tudo(s, "Oi.");
      expect(isGoogleTtsReason(avisos[0])).toBe(true);
      m.fake.stop();
    }
  });

  test("o provedor google sem o Google ligado fala com a local, sem aviso", async () => {
    const avisos: unknown[] = [];
    const s = sinteseComQueda({ local, nuvem: local, provedor: async () => "google", aviso: (r) => avisos.push(r), avisoGoogle: (r) => avisos.push(r) });
    expect((await tudo(s, "Oi.")).map((p) => [...p])).toEqual([[9]]);
    expect(avisos).toEqual([]);
  });
});

describe("o estado de mentira do headless", () => {
  test("o JSON errado falha logo", () => {
    expect(() => parseFakeGoogleTts("[]")).toThrow();
    expect(() => parseFakeGoogleTts(`{"hasKey":"sim"}`)).toThrow();
    expect(() => parseFakeGoogleTts(`{"test":"talvez"}`)).toThrow();
    expect(() => parseFakeGoogleTts(`{"voices":"talvez"}`)).toThrow();
    expect(() => parseFakeGoogleTts(`{"fallback":{"reason":"network","at":"ontem"}}`)).toThrow();
    expect(parseFakeGoogleTts(`{"hasKey":true,"test":"quota_exceeded","voices":"ok","fallback":{"reason":"network","at":"2026-11-26T10:00:00Z"}}`)).toEqual({
      hasKey: true,
      test: "quota_exceeded",
      voices: "ok",
      fallback: { reason: "network", at: "2026-11-26T10:00:00Z" },
    });
  });
});
