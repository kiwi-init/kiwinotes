// A voz do Kiwi pelo Google Cloud Text-to-Speech (spec #36976): as vozes Chirp 3 HD, a língua e os motivos de falha. A
// UI e o main leem daqui. A chave da API não passa por aqui: ela só existe no Keychain (`src/bun/keychain.ts`), e a UI
// só sabe se há uma.

import type { Locale } from "./i18n/index.ts";

/**
 * A voz Chirp 3 HD, pelo nome curto (`Aoede`, `Kore`…). O nome inteiro que a API pede junta a língua do app:
 * `pt-BR-Chirp3-HD-Aoede`. Assim a mesma escolha vale nas duas línguas, e trocar a língua do app não perde a voz.
 */
export const DEFAULT_GOOGLE_TTS_VOICE = "Aoede";
/** O nome curto de uma voz Chirp 3 HD: só letras (o Google os tira de nomes de estrelas e luas). */
export const isGoogleTtsVoice = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z]{1,32}$/.test(v);

/** O pedaço do nome das vozes Chirp 3 HD, entre a língua e o nome curto. */
export const CHIRP3_HD = "Chirp3-HD";

/** A língua da API para a língua do app: as duas que o lab mediu (#419) e que o Chirp 3 HD fala. */
export function googleTtsLanguage(locale: Locale): "pt-BR" | "en-US" {
  return locale === "en" ? "en-US" : "pt-BR";
}

/** `pt-BR` + `Aoede` → `pt-BR-Chirp3-HD-Aoede`, o `voice.name` do `text:synthesize`. */
export const googleTtsVoiceName = (languageCode: string, voice: string) => `${languageCode}-${CHIRP3_HD}-${voice}`;

/** `pt-BR-Chirp3-HD-Aoede` → `Aoede`; `null` para uma voz que não é Chirp 3 HD. */
export function chirpVoiceOf(name: string): string | null {
  const m = /-Chirp3-HD-([A-Za-z]+)$/.exec(name);
  return m ? m[1]! : null;
}

/** Uma voz da lista dos Ajustes (`googleTts.voices`). */
export interface GoogleTtsVoice {
  /** O nome curto, o que vai às settings (`googleTtsVoice`). */
  voice: string;
  /** O nome inteiro da API (`pt-BR-Chirp3-HD-Aoede`). */
  name: string;
  /** O gênero que a API diz (`FEMALE`, `MALE`…), para a lista mostrar. */
  gender: string;
}

/**
 * Por que o Google não falou (spec #36976): o `.reason` do `GoogleTtsError` do provedor, o motivo do "Testar" e o da
 * linha dos Ajustes quando o Kiwi cai na voz local.
 * - `no_key`: ligado sem chave no Keychain.
 * - `invalid_api_key`: a chave não existe ou expirou.
 * - `key_restricted`: a chave existe, mas as restrições dela não deixam usar o Text-to-Speech (ou não deste Mac).
 * - `api_not_enabled`: a API Cloud Text-to-Speech não está ativada no projeto da chave.
 * - `billing_disabled`: o projeto da chave não tem faturamento.
 * - `quota_exceeded`: a cota ou o limite de pedidos acabou.
 * - `voice_not_found`: a voz não existe na língua do app.
 * - `network`: sem rede, ou o Google não respondeu.
 */
export const GOOGLE_TTS_REASONS = [
  "no_key",
  "invalid_api_key",
  "key_restricted",
  "api_not_enabled",
  "billing_disabled",
  "quota_exceeded",
  "voice_not_found",
  "network",
  "unknown",
] as const;
export type GoogleTtsReason = (typeof GOOGLE_TTS_REASONS)[number];
export const isGoogleTtsReason = (v: unknown): v is GoogleTtsReason => (GOOGLE_TTS_REASONS as readonly unknown[]).includes(v);

/**
 * A chave colada nos Ajustes: a mesma regra do Keychain (`KEY` em `src/bun/keychain.ts`), letras, números, `_`, `-` e
 * `.`, de 8 a 256. Não confere com o Google: isso é o "Testar".
 */
export const isGoogleTtsKeyShape = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_.-]{8,256}$/.test(v);
