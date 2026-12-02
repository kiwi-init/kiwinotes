// A voz do Kiwi pelo Google Cloud Text-to-Speech (spec #36976, T37000): o cliente REST das vozes Chirp 3 HD.
//
// - **Uma chamada por frase**, `POST /v1/text:synthesize`
//   (https://docs.cloud.google.com/text-to-speech/docs/reference/rest/v1/text/synthesize), sem gRPC nem
//   `google-auth-library`. O áudio vem em `LINEAR16` a 24 kHz, a taxa do player (`VOICE_SAMPLE_RATE`), em base64 e com
//   o cabeçalho WAV (https://docs.cloud.google.com/text-to-speech/docs/reference/rest/v1/AudioEncoding): o provedor lê
//   o `fmt ` e entrega só o `data`, em fatias de 80 ms, como a voz local e o ElevenLabs.
// - **As vozes** vêm de `GET /v1/voices?languageCode=…`
//   (https://docs.cloud.google.com/text-to-speech/docs/reference/rest/v1/voices/list), filtradas pelas Chirp 3 HD.
// - **O texto passa pelo filtro do guardrail** (`textoSeguro`, o mesmo do ElevenLabs) antes de sair. Vão só o texto, a
//   voz e a língua.
// - **A chave** vem do Keychain (`getKey`, injetado) a cada frase, vai só no cabeçalho `x-goog-api-key`
//   (https://docs.cloud.google.com/docs/authentication/api-keys-use) e nunca entra em URL, erro ou log. Nada fica
//   guardado: sem cache de áudio, sem o texto no log.
// - **Os erros** viram um motivo curto (`GoogleTtsReason`), pelo erro padrão das APIs do Google: o `reason` do
//   `google.rpc.ErrorInfo` em `error.details`, senão o `error.status` e o código HTTP.

import { CHIRP3_HD, GOOGLE_TTS_REASONS, type GoogleTtsReason, type GoogleTtsVoice, chirpVoiceOf, googleTtsVoiceName } from "../shared/google-tts.ts";
import { textoSeguro } from "./elevenlabs-voice.ts";
import { type SinteseFala, VOICE_SAMPLE_RATE } from "./voice-process.ts";

export const GOOGLE_TTS_BASE_URL = "https://texttospeech.googleapis.com";
/** 80 ms a 24 kHz: o tamanho das fatias da voz local, para o player e a boca do gato verem o mesmo ritmo. */
const SLICE = 1920;

export { GOOGLE_TTS_REASONS, type GoogleTtsReason } from "../shared/google-tts.ts";

/** Uma falha do Google, só com o motivo e o código HTTP: nunca a chave nem o texto. */
export class GoogleTtsError extends Error {
  constructor(
    readonly reason: GoogleTtsReason,
    readonly status?: number,
  ) {
    super(`google-tts: ${reason}${status ? ` (HTTP ${status})` : ""}`);
  }
}

export interface GoogleTtsVoiceOpts {
  /** A chave do Keychain (`src/bun/keychain.ts`), lida a cada frase: trocar ou apagar vale na próxima. */
  getKey(): Promise<string | null>;
  /** A voz (nome curto) e a língua da API de agora, das settings e da língua do app. */
  config(): Promise<{ voice: string; languageCode: string }>;
  fetch?: typeof fetch;
  baseUrl?: string;
}

export interface GoogleTtsProvider extends SinteseFala {
  /** As vozes Chirp 3 HD de uma língua, com a chave de agora: a lista dos Ajustes. Rejeita com o motivo. */
  listVoices(languageCode: string, signal?: AbortSignal): Promise<GoogleTtsVoice[]>;
  /** Confere que a voz das settings existe na língua de agora: o "Testar" dos Ajustes. Rejeita com o motivo. */
  checkVoice(signal?: AbortSignal): Promise<void>;
}

/** Os `reason` do `ErrorInfo` (domínio `googleapis.com`) que viram um motivo nosso. */
const ERROR_INFO: Record<string, GoogleTtsReason> = {
  API_KEY_INVALID: "invalid_api_key",
  API_KEY_EXPIRED: "invalid_api_key",
  API_KEY_SERVICE_BLOCKED: "key_restricted",
  API_KEY_API_BLOCKED: "key_restricted",
  API_KEY_HTTP_REFERRER_BLOCKED: "key_restricted",
  API_KEY_IP_ADDRESS_BLOCKED: "key_restricted",
  API_KEY_ANDROID_APP_BLOCKED: "key_restricted",
  API_KEY_IOS_APP_BLOCKED: "key_restricted",
  SERVICE_DISABLED: "api_not_enabled",
  ACCESS_TOKEN_SCOPE_INSUFFICIENT: "key_restricted",
  BILLING_DISABLED: "billing_disabled",
  RATE_LIMIT_EXCEEDED: "quota_exceeded",
  RESOURCE_EXHAUSTED: "quota_exceeded",
};

const KNOWN = new Set<string>(GOOGLE_TTS_REASONS);

/** O motivo de uma resposta de erro: o `ErrorInfo.reason`, senão o `error.status`, a mensagem e o código HTTP. */
export async function googleReasonOf(res: Response): Promise<GoogleTtsReason> {
  let err: { status?: unknown; message?: unknown; details?: unknown } | undefined;
  try {
    err = ((await res.json()) as { error?: typeof err })?.error;
  } catch {}
  const details = Array.isArray(err?.details) ? (err.details as { reason?: unknown }[]) : [];
  for (const d of details) {
    const r = typeof d?.reason === "string" ? ERROR_INFO[d.reason] : undefined;
    if (r && KNOWN.has(r)) return r;
  }
  const status = typeof err?.status === "string" ? err.status : "";
  const message = typeof err?.message === "string" ? err.message : "";
  if (status === "RESOURCE_EXHAUSTED" || res.status === 429) return "quota_exceeded";
  if (status === "UNAUTHENTICATED" || res.status === 401) return "invalid_api_key";
  if (/API key not valid|API key expired/i.test(message)) return "invalid_api_key";
  if (/has not been used in project|is disabled/i.test(message)) return "api_not_enabled";
  if (/billing/i.test(message)) return "billing_disabled";
  if (res.status === 404 || status === "NOT_FOUND") return "voice_not_found";
  // Uma voz que não existe na língua volta como INVALID_ARGUMENT, com a voz na mensagem.
  if ((status === "INVALID_ARGUMENT" || res.status === 400) && /voice/i.test(message)) return "voice_not_found";
  if (status === "PERMISSION_DENIED" || res.status === 403) return "key_restricted";
  return "unknown";
}

/**
 * As amostras de um `LINEAR16` do Google: o `data` do WAV, conferido pelo `fmt ` (PCM, mono, 16 bits, a taxa pedida).
 * Sem o `RIFF` no começo, os bytes já são as amostras. Um WAV em outro formato é `unknown`: o player não o toca.
 */
export function pcmOfLinear16(bytes: Uint8Array, rate = VOICE_SAMPLE_RATE): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at: number) => String.fromCharCode(bytes[at]!, bytes[at + 1]!, bytes[at + 2]!, bytes[at + 3]!);
  if (bytes.length < 12 || tag(0) !== "RIFF" || tag(8) !== "WAVE") return bytes;
  let fmtOk = false;
  for (let at = 12; at + 8 <= bytes.length; ) {
    const id = tag(at);
    const size = view.getUint32(at + 4, true);
    const body = at + 8;
    if (id === "fmt ") {
      if (size < 16 || body + 16 > bytes.length) break;
      const format = view.getUint16(body, true);
      const channels = view.getUint16(body + 2, true);
      const sampleRate = view.getUint32(body + 4, true);
      const bits = view.getUint16(body + 14, true);
      fmtOk = format === 1 && channels === 1 && bits === 16 && sampleRate === rate;
      if (!fmtOk) throw new GoogleTtsError("unknown");
    } else if (id === "data") {
      if (!fmtOk) break;
      // Um `data` de tamanho 0 ou maior que o arquivo (o Google às vezes não o preenche): vai até o fim.
      const end = size > 0 && body + size <= bytes.length ? body + size : bytes.length;
      return bytes.subarray(body, end);
    }
    // Os pedaços do RIFF têm tamanho par: um ímpar leva um byte de enchimento.
    at = body + size + (size & 1);
  }
  throw new GoogleTtsError("unknown");
}

const aborted = (signal: AbortSignal | undefined, e: unknown) =>
  signal?.aborted === true || (e instanceof Error && e.name === "AbortError");

export function googleTtsVoice(o: GoogleTtsVoiceOpts): GoogleTtsProvider {
  const doFetch = o.fetch ?? fetch;
  const base = (o.baseUrl ?? GOOGLE_TTS_BASE_URL).replace(/\/+$/, "");

  const key = async (): Promise<string> => {
    const k = await o.getKey();
    if (!k) throw new GoogleTtsError("no_key");
    return k;
  };

  /** O `fetch` com a queda de rede virando motivo; um abort devolve `null`. */
  const request = async (url: string, init: RequestInit, signal?: AbortSignal): Promise<Response | null> => {
    try {
      return await doFetch(url, { ...init, ...(signal ? { signal } : {}) });
    } catch (e) {
      if (aborted(signal, e)) return null;
      throw new GoogleTtsError("network");
    }
  };

  /** O corpo JSON de uma resposta boa; a rede caindo no meio vira `network`, e um abort, `null`. */
  const json = async <T>(res: Response, signal?: AbortSignal): Promise<T | null> => {
    try {
      return (await res.json()) as T;
    } catch (e) {
      if (aborted(signal, e)) return null;
      throw new GoogleTtsError(e instanceof SyntaxError ? "unknown" : "network", res.status);
    }
  };

  async function listVoices(languageCode: string, signal?: AbortSignal): Promise<GoogleTtsVoice[]> {
    const k = await key();
    const url = `${base}/v1/voices?languageCode=${encodeURIComponent(languageCode)}`;
    const res = await request(url, { headers: { "x-goog-api-key": k } }, signal);
    if (!res) throw new GoogleTtsError("network");
    if (!res.ok) throw new GoogleTtsError(await googleReasonOf(res), res.status);
    const body = await json<{ voices?: { name?: unknown; languageCodes?: unknown; ssmlGender?: unknown }[] }>(res, signal);
    if (!body) throw new GoogleTtsError("network");
    const seen = new Set<string>();
    const out: GoogleTtsVoice[] = [];
    for (const v of Array.isArray(body.voices) ? body.voices : []) {
      if (typeof v?.name !== "string" || !v.name.includes(`-${CHIRP3_HD}-`)) continue;
      const langs = Array.isArray(v.languageCodes) ? v.languageCodes : [];
      if (!langs.includes(languageCode)) continue;
      const voice = chirpVoiceOf(v.name);
      if (!voice || seen.has(voice)) continue;
      seen.add(voice);
      out.push({ voice, name: v.name, gender: typeof v.ssmlGender === "string" ? v.ssmlGender : "SSML_VOICE_GENDER_UNSPECIFIED" });
    }
    return out.sort((a, b) => a.voice.localeCompare(b.voice));
  }

  async function* sintetizar(frase: string, signal: AbortSignal): AsyncGenerator<Int16Array> {
    if (signal.aborted) return;
    const text = textoSeguro(frase);
    if (!text) return;
    const [k, { voice, languageCode }] = await Promise.all([key(), o.config()]);
    if (signal.aborted) return;
    const res = await request(
      `${base}/v1/text:synthesize`,
      {
        method: "POST",
        headers: { "x-goog-api-key": k, "content-type": "application/json; charset=utf-8" },
        body: JSON.stringify({
          input: { text },
          voice: { languageCode, name: googleTtsVoiceName(languageCode, voice) },
          audioConfig: { audioEncoding: "LINEAR16", sampleRateHertz: VOICE_SAMPLE_RATE },
        }),
      },
      signal,
    );
    if (!res) return;
    if (!res.ok) throw new GoogleTtsError(await googleReasonOf(res), res.status);
    const body = await json<{ audioContent?: unknown }>(res, signal);
    if (!body || signal.aborted) return;
    if (typeof body.audioContent !== "string") throw new GoogleTtsError("unknown", res.status);
    const pcm = pcmOfLinear16(Buffer.from(body.audioContent, "base64"));
    const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength & ~1);
    const total = view.byteLength / 2;
    for (let at = 0; at < total; at += SLICE) {
      const n = Math.min(SLICE, total - at);
      const slice = new Int16Array(n);
      for (let i = 0; i < n; i++) slice[i] = view.getInt16((at + i) * 2, true);
      yield slice;
      if (signal.aborted) return;
    }
  }

  return {
    sintetizar,
    listVoices,
    async checkVoice(signal) {
      const { voice, languageCode } = await o.config();
      const voices = await listVoices(languageCode, signal);
      if (!voices.some((v) => v.voice === voice)) throw new GoogleTtsError("voice_not_found");
    },
  };
}
