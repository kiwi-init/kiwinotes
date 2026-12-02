// O Google Cloud TTS de mentira (T37000, spec #36976). Nada vai à rede de verdade nem ao Keychain.
//
// - `fakeGoogleTtsServer`: um servidor HTTP local que responde como a API REST (`text:synthesize` e `voices`), com o
//   erro padrão das APIs do Google em cada falha (`error.status` e o `ErrorInfo.reason`), o WAV do `LINEAR16` e um
//   atraso opcional. É o que os testes do provedor e o teste da chave usam.
// - `fakeGoogleTts`: as capacidades `googleTts.*` do headless. `KIWI_FAKE_GOOGLE_TTS` é um JSON com o estado dos
//   Ajustes, para os roteiros e os prints. A chave "guardada" fica só na memória deste processo, e o "Testar" não toca
//   som.
//     { "hasKey": true, "test": "ok" | "<motivo>", "voices": "ok" | "<motivo>",
//       "fallback": { "reason": "<motivo>", "at": "2026-11-26T10:00:00Z" } }

import type { CapabilityDeps } from "../bun/ui-capabilities.ts";
import { type GoogleTtsReason, type GoogleTtsVoice, chirpVoiceOf, isGoogleTtsReason } from "../shared/google-tts.ts";

/** As falhas que o servidor falso sabe dar, cada uma como a API real a devolve. */
export type FakeGoogleFailure = "invalid_api_key" | "key_restricted" | "api_not_enabled" | "billing_disabled" | "quota_exceeded" | "server_error";

export interface FakeGoogleVoice {
  name: string;
  languageCodes: string[];
  ssmlGender: string;
}

/** Vozes de exemplo: Chirp 3 HD nas duas línguas e uma de outra família, que a lista dos Ajustes não mostra. */
export const FAKE_GOOGLE_VOICES: FakeGoogleVoice[] = [
  ...["pt-BR", "en-US"].flatMap((lang) => [
    { name: `${lang}-Chirp3-HD-Aoede`, languageCodes: [lang], ssmlGender: "FEMALE" },
    { name: `${lang}-Chirp3-HD-Kore`, languageCodes: [lang], ssmlGender: "FEMALE" },
    { name: `${lang}-Chirp3-HD-Charon`, languageCodes: [lang], ssmlGender: "MALE" },
    { name: `${lang}-Neural2-A`, languageCodes: [lang], ssmlGender: "FEMALE" },
  ]),
];

export interface FakeGoogleServerOpts {
  /** A chave que o servidor aceita no `x-goog-api-key`. Outra chave é `API_KEY_INVALID`. */
  key: string;
  /** Uma falha em todo pedido, como a API real a devolve. */
  fail?: FakeGoogleFailure;
  /** Espera antes de responder, em ms: o tempo até o 1º som. */
  delayMs?: number;
  voices?: FakeGoogleVoice[];
  /** As amostras do áudio (16 bits). Padrão: 4000 amostras, um pouco mais de duas fatias de 80 ms. */
  samples?: Int16Array;
  /** A taxa do `fmt ` do WAV. Padrão: a pedida no `audioConfig`. */
  wavRate?: number;
  /** Sem o cabeçalho WAV: só as amostras. */
  rawPcm?: boolean;
}

export interface FakeGoogleRequest {
  method: string;
  path: string;
  query: Record<string, string>;
  /** A chave chegou no cabeçalho? O valor não fica guardado. */
  keyHeader: boolean;
  /** A chave apareceu na URL (não pode). */
  keyInUrl: boolean;
  body?: unknown;
}

const errorBody = (code: number, status: string, message: string, reason?: string) => ({
  error: {
    code,
    message,
    status,
    ...(reason
      ? { details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason, domain: "googleapis.com", metadata: { service: "texttospeech.googleapis.com" } }] }
      : {}),
  },
});

const FAILURES: Record<FakeGoogleFailure, () => Response> = {
  invalid_api_key: () => Response.json(errorBody(400, "INVALID_ARGUMENT", "API key not valid. Please pass a valid API key.", "API_KEY_INVALID"), { status: 400 }),
  key_restricted: () =>
    Response.json(errorBody(403, "PERMISSION_DENIED", "Requests to this API texttospeech method are blocked.", "API_KEY_SERVICE_BLOCKED"), { status: 403 }),
  api_not_enabled: () =>
    Response.json(
      errorBody(403, "PERMISSION_DENIED", "Cloud Text-to-Speech API has not been used in project exemplo before or it is disabled.", "SERVICE_DISABLED"),
      { status: 403 },
    ),
  billing_disabled: () =>
    Response.json(errorBody(403, "PERMISSION_DENIED", "This API method requires billing to be enabled.", "BILLING_DISABLED"), { status: 403 }),
  quota_exceeded: () => Response.json(errorBody(429, "RESOURCE_EXHAUSTED", "Quota exceeded.", "RATE_LIMIT_EXCEEDED"), { status: 429 }),
  server_error: () => Response.json(errorBody(500, "INTERNAL", "Internal error encountered."), { status: 500 }),
};

/** Um WAV PCM mono de 16 bits, como o `LINEAR16` do Google. */
export function wavOf(samples: Int16Array, rate: number): Uint8Array {
  const data = samples.length * 2;
  const out = new Uint8Array(44 + data);
  const v = new DataView(out.buffer);
  const tag = (at: number, s: string) => [...s].forEach((c, i) => (out[at + i] = c.charCodeAt(0)));
  tag(0, "RIFF");
  v.setUint32(4, 36 + data, true);
  tag(8, "WAVE");
  tag(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  tag(36, "data");
  v.setUint32(40, data, true);
  samples.forEach((s, i) => v.setInt16(44 + i * 2, s, true));
  return out;
}

export function fakeGoogleTtsServer(opts: FakeGoogleServerOpts) {
  let o = { ...opts };
  const requests: FakeGoogleRequest[] = [];
  const samples = () => o.samples ?? Int16Array.from({ length: 4000 }, (_, i) => (i % 200) - 100);
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      const got = req.headers.get("x-goog-api-key");
      const body = req.method === "POST" ? await req.json().catch(() => undefined) : undefined;
      requests.push({
        method: req.method,
        path: url.pathname,
        query: Object.fromEntries(url.searchParams),
        keyHeader: got !== null,
        keyInUrl: req.url.includes(o.key),
        ...(body !== undefined ? { body } : {}),
      });
      if (o.delayMs) await Bun.sleep(o.delayMs);
      if (got !== o.key) return FAILURES.invalid_api_key();
      if (o.fail) return FAILURES[o.fail]();
      const voices = o.voices ?? FAKE_GOOGLE_VOICES;
      if (req.method === "GET" && url.pathname === "/v1/voices") {
        const lang = url.searchParams.get("languageCode");
        return Response.json({ voices: lang ? voices.filter((v) => v.languageCodes.includes(lang)) : voices });
      }
      if (req.method === "POST" && url.pathname === "/v1/text:synthesize") {
        const b = body as { input?: { text?: string }; voice?: { name?: string; languageCode?: string }; audioConfig?: { audioEncoding?: string; sampleRateHertz?: number } } | undefined;
        if (!b?.input?.text) return Response.json(errorBody(400, "INVALID_ARGUMENT", "Either `input.text` or `input.ssml` needs to be set."), { status: 400 });
        const name = b.voice?.name ?? "";
        if (!voices.some((v) => v.name === name && v.languageCodes.includes(b.voice?.languageCode ?? ""))) {
          return Response.json(errorBody(400, "INVALID_ARGUMENT", `Voice '${name}' does not exist. Is it misspelled?`), { status: 400 });
        }
        if (b.audioConfig?.audioEncoding !== "LINEAR16") return Response.json(errorBody(400, "INVALID_ARGUMENT", "Unsupported encoding."), { status: 400 });
        const rate = o.wavRate ?? b.audioConfig.sampleRateHertz ?? 24_000;
        const s = samples();
        const bytes = o.rawPcm ? new Uint8Array(s.buffer, s.byteOffset, s.byteLength) : wavOf(s, rate);
        return Response.json({ audioContent: Buffer.from(bytes).toString("base64") });
      }
      return Response.json(errorBody(404, "NOT_FOUND", "Not found."), { status: 404 });
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}`,
    requests,
    /** Muda o comportamento do servidor no meio de um teste. */
    set(patch: Partial<FakeGoogleServerOpts>) {
      o = { ...o, ...patch };
    },
    stop: () => server.stop(true),
  };
}

interface FakeGoogleTts {
  hasKey?: boolean;
  test?: "ok" | GoogleTtsReason;
  voices?: "ok" | GoogleTtsReason;
  fallback?: { reason: GoogleTtsReason; at: string } | null;
}

/** Lê o JSON; o que não for o formato acima lança, para o roteiro errado falhar logo. */
export function parseFakeGoogleTts(raw: string): FakeGoogleTts {
  const v = JSON.parse(raw) as Record<string, unknown>;
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("KIWI_FAKE_GOOGLE_TTS: esperava um objeto");
  if (v.hasKey !== undefined && typeof v.hasKey !== "boolean") throw new Error("KIWI_FAKE_GOOGLE_TTS: hasKey é true ou false");
  for (const k of ["test", "voices"] as const) {
    if (v[k] !== undefined && v[k] !== "ok" && !isGoogleTtsReason(v[k])) throw new Error(`KIWI_FAKE_GOOGLE_TTS: ${k} é ok ou um motivo`);
  }
  const f = v.fallback as { reason?: unknown; at?: unknown } | null | undefined;
  if (f != null && (!isGoogleTtsReason(f.reason) || typeof f.at !== "string" || Number.isNaN(Date.parse(f.at))))
    throw new Error("KIWI_FAKE_GOOGLE_TTS: fallback é { reason, at }");
  return v as FakeGoogleTts;
}

/** As vozes que o headless mostra: as Chirp 3 HD de exemplo da língua. */
const fakeVoices = (languageCode: string): GoogleTtsVoice[] =>
  FAKE_GOOGLE_VOICES.filter((v) => v.languageCodes.includes(languageCode) && chirpVoiceOf(v.name))
    .map((v) => ({ voice: chirpVoiceOf(v.name)!, name: v.name, gender: v.ssmlGender }))
    .sort((a, b) => a.voice.localeCompare(b.voice));

export function fakeGoogleTts(raw: string, languageCode: () => string = () => "pt-BR"): NonNullable<CapabilityDeps["googleTts"]> {
  const state = parseFakeGoogleTts(raw);
  let key: string | null = state.hasKey ? "chave-de-exemplo" : null;
  const fail = (r: GoogleTtsReason) => Object.assign(new Error(r), { reason: r });
  return {
    hasKey: async () => key !== null,
    setKey: async (k) => {
      key = k;
    },
    deleteKey: async () => {
      key = null;
    },
    speakOnce: async () => {
      const r = state.test ?? "ok";
      if (r !== "ok") throw fail(r);
    },
    voices: async () => {
      const r = state.voices ?? "ok";
      if (r !== "ok") throw fail(r);
      const lang = languageCode();
      return { languageCode: lang, voices: fakeVoices(lang) };
    },
    lastFallback: () => state.fallback ?? null,
  };
}
