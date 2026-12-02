// A voz do Kiwi com o provedor que a pessoa escolheu (spec #31616, T31626; spec #36976, T37000): a voz local, o
// ElevenLabs ou o Google Cloud TTS, os dois da nuvem com a queda para a local. Lê o provedor, a voz e o modelo das
// settings a cada fala e a chave do Keychain a cada frase, então trocar nos Ajustes vale da próxima fala em diante. O
// app (`startCatVoiceOutput`) passa a síntese ao player, e os Ajustes usam o `speakOnce`/`googleSpeakOnce` (o
// "Testar"), o `googleVoices` (a lista das vozes) e o `lastFallback`/`lastGoogleFallback` (a linha do motivo).
import { type GoogleTtsVoice, googleTtsLanguage } from "../shared/google-tts.ts";
import type { Locale } from "../shared/i18n/index.ts";
import type { AppSettings } from "../store/settings.ts";
import {
  type ElevenLabsFallback,
  type ElevenLabsReason,
  type GoogleTtsFallback,
  elevenLabsVoice,
  sinteseComQueda,
} from "./elevenlabs-voice.ts";
import { type GoogleTtsReason, googleTtsVoice } from "./google-tts-voice.ts";
import type { SinteseFala } from "./voice-process.ts";

export interface VozDoKiwiOpts {
  vozLocal: SinteseFala;
  settings: {
    load(): Promise<Pick<AppSettings, "catVoiceProvider" | "elevenLabsVoiceId" | "elevenLabsModel" | "googleTtsVoice">>;
  };
  /** A chave do ElevenLabs (`elevenLabsKey()` no app; o `memoryKeychain` nos testes). */
  key: { getKey(): Promise<string | null> };
  /** A chave do Google Cloud TTS (`googleTtsKey()` no app). Sem ela, o Google fica sem chave (`no_key`). */
  googleKey?: { getKey(): Promise<string | null> };
  /** A língua do app agora (`mainLocale.get()`): ela escolhe a língua da voz do Google. Sem ela, português. */
  locale?(): Locale;
  /** A saída do gato para o "Testar": o `falarUmaVez` da voz ligada, ou nada antes de o helper subir. */
  falarUmaVez(): ((sintese: SinteseFala, texto: string) => Promise<void>) | undefined;
  aviso?(reason: ElevenLabsReason | null): void;
  avisoGoogle?(reason: GoogleTtsReason | null): void;
  log?(m: string): void;
  fetch?: typeof fetch;
  baseUrl?: string;
  /** O endereço do Google (o servidor falso nos testes). */
  googleBaseUrl?: string;
}

export interface VozDoKiwi {
  /** A síntese do player do gato. */
  sintese: SinteseFala;
  /**
   * Fala `texto` uma vez com a voz e o modelo de agora, pelo ElevenLabs e sem cair para a local: confere a voz antes
   * (`GET /v1/voices/{id}`). Rejeita com o `ElevenLabsError` (o `.reason`), ou `helper_unavailable` sem a saída.
   */
  speakOnce(texto: string): Promise<void>;
  /** A última queda do ElevenLabs para a voz local; `null` desde que ele voltou (ou se nunca caiu). */
  lastFallback(): ElevenLabsFallback | null;
  /**
   * O "Testar" do Google: confere que a voz das settings existe na língua do app e fala `texto` uma vez por ela, sem
   * cair para a local. Rejeita com o `GoogleTtsError` (o `.reason`), ou `helper_unavailable` sem a saída.
   */
  googleSpeakOnce(texto: string): Promise<void>;
  /** As vozes Chirp 3 HD da língua do app, com a chave de agora. Rejeita com o `GoogleTtsError`. */
  googleVoices(): Promise<{ languageCode: string; voices: GoogleTtsVoice[] }>;
  /** A última queda do Google para a voz local; `null` desde que ele voltou (ou se nunca caiu). */
  lastGoogleFallback(): GoogleTtsFallback | null;
}

export function vozDoKiwi(o: VozDoKiwiOpts): VozDoKiwi {
  const nuvem = elevenLabsVoice({
    getKey: () => o.key.getKey(),
    config: async () => {
      const s = await o.settings.load();
      return { voiceId: s.elevenLabsVoiceId, model: s.elevenLabsModel };
    },
    ...(o.fetch ? { fetch: o.fetch } : {}),
    ...(o.baseUrl ? { baseUrl: o.baseUrl } : {}),
  });
  const languageCode = () => googleTtsLanguage(o.locale?.() ?? "pt");
  const google = googleTtsVoice({
    getKey: async () => (o.googleKey ? o.googleKey.getKey() : null),
    config: async () => ({ voice: (await o.settings.load()).googleTtsVoice, languageCode: languageCode() }),
    ...(o.fetch ? { fetch: o.fetch } : {}),
    ...(o.googleBaseUrl ? { baseUrl: o.googleBaseUrl } : {}),
  });
  const sintese = sinteseComQueda({
    local: o.vozLocal,
    nuvem,
    google,
    provedor: async () => (await o.settings.load()).catVoiceProvider,
    aviso: (r) => o.aviso?.(r),
    avisoGoogle: (r) => o.avisoGoogle?.(r),
    ...(o.log ? { log: o.log } : {}),
  });
  return {
    sintese,
    lastFallback: () => sintese.lastFallback(),
    lastGoogleFallback: () => sintese.lastGoogleFallback(),
    async speakOnce(texto) {
      const falar = o.falarUmaVez();
      if (!falar) throw new Error("helper_unavailable");
      await nuvem.checkVoice();
      await falar(nuvem, texto);
    },
    async googleSpeakOnce(texto) {
      const falar = o.falarUmaVez();
      if (!falar) throw new Error("helper_unavailable");
      await google.checkVoice();
      await falar(google, texto);
    },
    async googleVoices() {
      const lang = languageCode();
      return { languageCode: lang, voices: await google.listVoices(lang) };
    },
  };
}
