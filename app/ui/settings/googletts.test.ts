// As linhas do Google Cloud TTS nos Ajustes (T37002, spec #36976): o que cada linha diz, em pt e en. A tela inteira, com
// o servidor falso, está no `google-tts-settings-check.ts`.
import { expect, test } from "bun:test";

import { GOOGLE_TTS_REASONS } from "../../src/shared/google-tts.ts";
import { catSpeaksHint } from "./CatSpeaksRow.tsx";
import { googleFallbackHint, googleKeyHint, googleReasonText, googleTestHint, googleVoiceLabel, googleVoiceOptions, googleVoicesHint } from "./GoogleTtsRows.tsx";

const VOICES = [
  { voice: "Kore", name: "pt-BR-Chirp3-HD-Kore", gender: "FEMALE" },
  { voice: "Charon", name: "pt-BR-Chirp3-HD-Charon", gender: "MALE" },
  { voice: "Aoede", name: "pt-BR-Chirp3-HD-Aoede", gender: "FEMALE" },
];

test("cada motivo tem uma frase própria nas duas línguas", () => {
  for (const locale of ["pt", "en"] as const) {
    const texts = GOOGLE_TTS_REASONS.map((r) => googleReasonText(r, locale));
    for (const t of texts) expect(t).not.toMatch(/^agent\./);
    expect(new Set(texts).size).toBe(GOOGLE_TTS_REASONS.length);
  }
  expect(googleReasonText("api_not_enabled")).toBe("A API Cloud Text-to-Speech não está ativada no projeto da chave.");
  expect(googleReasonText("billing_disabled", "en")).toBe("The key's project has no billing.");
});

test("a linha da chave: sem chave, guardada, com cara errada e as falhas do Keychain", () => {
  expect(googleKeyHint(false, null)).toContain("Keychain do Mac, e só lá");
  expect(googleKeyHint(false, null, "en")).toContain("Cloud Text-to-Speech API turned on");
  expect(googleKeyHint(true, null)).toBe("Chave guardada no Keychain do Mac.");
  expect(googleKeyHint(false, "invalid")).toBe("Isso não parece uma chave de API do Google Cloud.");
  expect(googleKeyHint(true, "failed", "en")).toBe("Couldn't save the key to the Keychain.");
  expect(googleKeyHint(true, "deleteFailed")).toBe("Não deu para apagar a chave do Keychain.");
});

test("o seletor de voz: em ordem de nome, com o gênero, e a escolhida mesmo fora da lista", () => {
  expect(googleVoiceOptions(VOICES, "Aoede")).toEqual([
    { value: "Aoede", label: "Aoede · feminina" },
    { value: "Charon", label: "Charon · masculina" },
    { value: "Kore", label: "Kore · feminina" },
  ]);
  expect(googleVoiceOptions(VOICES, "Kore", "en").map((o) => o.label)).toEqual(["Aoede · female", "Charon · male", "Kore · female"]);
  // A lista ainda não veio (ou falhou): só a gravada, para o seletor nunca mostrar outra.
  expect(googleVoiceOptions([], "Puck")).toEqual([{ value: "Puck", label: "Puck" }]);
  expect(googleVoiceOptions(VOICES, "Puck")[0]).toEqual({ value: "Puck", label: "Puck" });
  expect(googleVoiceLabel({ voice: "Zephyr", gender: "SSML_VOICE_GENDER_UNSPECIFIED" })).toBe("Zephyr");
});

test("a linha das vozes: sem chave, buscando, a língua do app, a lista vazia e a falha com o motivo", () => {
  expect(googleVoicesHint(false, { phase: "idle" })).toBe("Guarde a chave para ver as vozes.");
  expect(googleVoicesHint(true, { phase: "loading" })).toBe("Buscando as vozes no Google…");
  expect(googleVoicesHint(true, { phase: "done", result: { ok: true, languageCode: "pt-BR", voices: VOICES } })).toBe("As vozes Chirp 3 HD em português do Brasil, a língua do app.");
  expect(googleVoicesHint(true, { phase: "done", result: { ok: true, languageCode: "en-US", voices: VOICES } }, "en")).toBe("The Chirp 3 HD voices in US English, the app's language.");
  expect(googleVoicesHint(true, { phase: "done", result: { ok: true, languageCode: "pt-BR", voices: [] } })).toBe("O Google não tem vozes Chirp 3 HD em português do Brasil para essa chave.");
  expect(googleVoicesHint(true, { phase: "done", result: { ok: false, reason: "api_not_enabled" } })).toBe(
    "Não deu para buscar as vozes. A API Cloud Text-to-Speech não está ativada no projeto da chave.",
  );
});

test("o Testar: a dica, falando, deu certo e o motivo de não ter falado", () => {
  expect(googleTestHint({ phase: "idle" })).toBe("O Kiwi fala uma frase curta com essa voz.");
  expect(googleTestHint({ phase: "running" }, "en")).toBe("Speaking…");
  expect(googleTestHint({ phase: "done", result: { ok: true } })).toBe("Funcionou: essa é a voz do Kiwi.");
  expect(googleTestHint({ phase: "done", result: { ok: false, reason: "quota_exceeded" } })).toBe("Não falou. A cota do projeto acabou.");
});

test("a queda para a voz local: a hora e o motivo, e nada sem queda ou com a hora quebrada", () => {
  expect(googleFallbackHint(null)).toBeNull();
  expect(googleFallbackHint({ reason: "network", at: "não é hora" })).toBeNull();
  const hint = googleFallbackHint({ reason: "network", at: "2026-11-26T10:00:00Z" })!;
  expect(hint).toMatch(/^Às .+, o Kiwi falou com a voz local\. Sem conexão com o Google Cloud\.$/);
  expect(googleFallbackHint({ reason: "invalid_api_key", at: "2026-11-26T10:00:00Z" }, "en")).toMatch(/Kiwi used the local voice\. The key isn't valid\.$/);
});

test("O Kiwi fala: com o Google escolhido, a linha diz que a voz é a do Google Cloud", () => {
  expect(catSpeaksHint(true, false, "pt", "google")).toBe("Quando você pede por voz, o Kiwi responde em voz alta, em 1 ou 2 frases, com a voz do Google Cloud.");
  expect(catSpeaksHint(true, false, "en", "google")).toContain("with the Google Cloud voice");
  expect(catSpeaksHint(true, true, "pt", "google")).not.toContain("Google");
});
