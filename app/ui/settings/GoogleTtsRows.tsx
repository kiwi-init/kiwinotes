// A voz do Kiwi pelo Google Cloud TTS (spec #36976, T37002), em Ajustes › Agente › Voz, embaixo do "Voz: Local |
// ElevenLabs | Google Cloud": a chave da API (vai ao Keychain pelo main e nunca volta; a UI só sabe `hasKey`), a lista das
// vozes Chirp 3 HD da língua do app, o "Testar", o aviso de que vale a política de dados do Google e a linha discreta de
// quando o Kiwi caiu na voz local.
//
// Abrir os Ajustes com o Google escolhido e uma chave guardada lê a lista das vozes (`googleTts.voices`, que não gasta
// caractere). Só o "Testar" fala.
import { type FormEvent, useEffect, useState } from "react";

import { DEFAULT_GOOGLE_TTS_VOICE, type GoogleTtsReason, type GoogleTtsVoice, isGoogleTtsKeyShape } from "../../src/shared/google-tts.ts";
import { formatTime, type Locale, type TextKey, translate } from "../../src/shared/i18n/index.ts";
import type { GoogleTtsStatus, GoogleTtsTestResult, GoogleTtsVoicesResult } from "../../src/shared/ui-contract.ts";
import { api, has } from "../src/api.ts";
import { useT } from "../src/i18n.ts";
import { Button, Row, Select } from "../src/kit/index.tsx";

export const googleReasonText = (r: GoogleTtsReason, locale: Locale = "pt") => translate(locale, `agent.voice.gg.reason.${r}` as TextKey);

export type GoogleKeyProblem = "invalid" | "failed" | "deleteFailed" | null;

/** O que a linha da chave diz. */
export function googleKeyHint(hasKey: boolean, problem: GoogleKeyProblem, locale: Locale = "pt"): string {
  if (problem === "invalid") return translate(locale, "agent.voice.gg.key.invalid");
  if (problem === "failed") return translate(locale, "agent.voice.gg.key.failed");
  if (problem === "deleteFailed") return translate(locale, "agent.voice.gg.key.deleteFailed");
  return translate(locale, hasKey ? "agent.voice.gg.key.saved" : "agent.voice.gg.key.none");
}

export type GoogleVoicesState = { phase: "idle" } | { phase: "loading" } | { phase: "done"; result: GoogleTtsVoicesResult };

/** "Aoede · feminina": o nome curto e o gênero que a API diz (sem gênero conhecido, só o nome). */
export function googleVoiceLabel(v: Pick<GoogleTtsVoice, "voice" | "gender">, locale: Locale = "pt"): string {
  const g = v.gender === "FEMALE" || v.gender === "MALE" ? translate(locale, `agent.voice.gg.gender.${v.gender}`) : null;
  return g ? `${v.voice} · ${g}` : v.voice;
}

/**
 * As opções do seletor: as vozes Chirp 3 HD que vieram, em ordem de nome. A escolhida entra mesmo fora da lista (a lista
 * ainda não veio, falhou, ou não tem mais essa voz), para o seletor nunca mostrar outra que não a gravada.
 */
export function googleVoiceOptions(voices: readonly GoogleTtsVoice[], chosen: string, locale: Locale = "pt"): { value: string; label: string }[] {
  const sorted = [...voices].sort((a, b) => a.voice.localeCompare(b.voice));
  const options = sorted.map((v) => ({ value: v.voice, label: googleVoiceLabel(v, locale) }));
  if (!sorted.some((v) => v.voice === chosen)) options.unshift({ value: chosen, label: chosen });
  return options;
}

/** O que a linha da voz diz: sem chave, carregando, a lista da língua do app, a lista vazia ou o motivo da falha. */
export function googleVoicesHint(hasKey: boolean, s: GoogleVoicesState, locale: Locale = "pt"): string {
  if (!hasKey) return translate(locale, "agent.voice.gg.voice.needsKey");
  if (s.phase !== "done") return translate(locale, "agent.voice.gg.voice.loading");
  if (!s.result.ok) return translate(locale, "agent.voice.gg.voice.failed", { reason: googleReasonText(s.result.reason, locale) });
  const lang = translate(locale, s.result.languageCode === "en-US" ? "agent.voice.gg.lang.enUS" : "agent.voice.gg.lang.ptBR");
  if (!s.result.voices.length) return translate(locale, "agent.voice.gg.voice.empty", { lang });
  return translate(locale, "agent.voice.gg.voice.hint", { lang });
}

export type GoogleTestState = { phase: "idle" } | { phase: "running" } | { phase: "done"; result: GoogleTtsTestResult };

/** O que a linha do "Testar" diz. */
export function googleTestHint(s: GoogleTestState, locale: Locale = "pt"): string {
  if (s.phase === "running") return translate(locale, "agent.voice.el.test.running");
  if (s.phase === "done")
    return s.result.ok ? translate(locale, "agent.voice.el.test.ok") : translate(locale, "agent.voice.el.test.failed", { reason: googleReasonText(s.result.reason, locale) });
  return translate(locale, "agent.voice.gg.test.hint");
}

/** A linha discreta da última queda para a voz local, ou `null` (não caiu). */
export function googleFallbackHint(fb: GoogleTtsStatus["lastFallback"], locale: Locale = "pt"): string | null {
  if (!fb) return null;
  const at = new Date(fb.at);
  if (Number.isNaN(at.getTime())) return null;
  return translate(locale, "agent.voice.el.fallback.hint", { time: formatTime(locale, at), reason: googleReasonText(fb.reason, locale) });
}

export function GoogleTtsRows({ voice }: { voice: string }) {
  const { t, locale } = useT();
  const [status, setStatus] = useState<GoogleTtsStatus | null>(null);
  const [draftKey, setDraftKey] = useState("");
  const [keyProblem, setKeyProblem] = useState<GoogleKeyProblem>(null);
  const [voices, setVoices] = useState<GoogleVoicesState>({ phase: "idle" });
  const [test, setTest] = useState<GoogleTestState>({ phase: "idle" });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!has("googleTts.status")) return;
    let alive = true;
    void api.googleTts.status().then((s) => alive && setStatus(s), () => {});
    return () => {
      alive = false;
    };
  }, []);

  const hasKey = status?.hasKey === true;
  // A lista das vozes: com a chave guardada, e de novo quando a língua do app muda (a lista é da língua).
  useEffect(() => {
    if (!hasKey || !has("googleTts.voices")) return setVoices({ phase: "idle" });
    let alive = true;
    setVoices({ phase: "loading" });
    void api.googleTts.voices().then(
      (result) => alive && setVoices({ phase: "done", result }),
      () => alive && setVoices({ phase: "done", result: { ok: false, reason: "unknown" } }),
    );
    return () => {
      alive = false;
    };
  }, [hasKey, locale]);

  const saveKey = (e: FormEvent) => {
    e.preventDefault();
    const k = draftKey.trim();
    if (!isGoogleTtsKeyShape(k)) return setKeyProblem("invalid");
    setBusy(true);
    void api.googleTts
      .setKey(k)
      .then(
        (s) => {
          setStatus(s);
          setKeyProblem(null);
          setTest({ phase: "idle" });
        },
        () => setKeyProblem("failed"),
      )
      // O campo se esvazia de todo jeito: a chave não fica na tela.
      .finally(() => {
        setDraftKey("");
        setBusy(false);
      });
  };
  const removeKey = () => {
    setBusy(true);
    void api.googleTts
      .deleteKey()
      .then((s) => {
        setStatus(s);
        // Um "apagar" que falhou antes não fica dizendo que falhou (revisão #37436).
        setKeyProblem(null);
        setTest({ phase: "idle" });
      }, () => setKeyProblem("deleteFailed"))
      .finally(() => setBusy(false));
  };
  const chooseVoice = (v: string) => {
    if (v === voice) return;
    setTest({ phase: "idle" });
    void api.settings.set({ googleTtsVoice: v });
  };
  const runTest = () => {
    setTest({ phase: "running" });
    void api.googleTts.test().then(
      (result) => setTest({ phase: "done", result }),
      () => setTest({ phase: "done", result: { ok: false, reason: "unknown" } }),
    );
  };
  const list = voices.phase === "done" && voices.result.ok ? voices.result.voices : [];
  const fallback = googleFallbackHint(status?.lastFallback ?? null, locale);

  return (
    <>
      <Row label={t("agent.voice.el.key")} hint={googleKeyHint(hasKey, keyProblem, locale)}>
        {hasKey ? (
          <Button disabled={busy} onClick={removeKey}>
            {t("agent.voice.el.key.remove")}
          </Button>
        ) : (
          <form className="kn-gg-key" onSubmit={saveKey} style={{ display: "flex", gap: 8 }}>
            <input
              className="kn-input"
              type="password"
              autoComplete="off"
              spellCheck={false}
              aria-label={t("agent.voice.el.key")}
              placeholder={t("agent.voice.el.key.placeholder")}
              value={draftKey}
              maxLength={256}
              disabled={busy}
              onChange={(e) => {
                setDraftKey(e.target.value);
                setKeyProblem(null);
              }}
            />
            <Button variant="primary" type="submit" disabled={busy || !draftKey.trim()}>
              {t("agent.voice.el.key.save")}
            </Button>
          </form>
        )}
      </Row>
      <Row label={t("agent.voice.gg.voice")} hint={googleVoicesHint(hasKey, voices, locale)}>
        <span className="kn-gg-voice" style={{ display: "flex", gap: 8 }}>
          <Select label={t("agent.voice.gg.voice")} value={voice} options={googleVoiceOptions(list, voice, locale)} onChange={chooseVoice} />
          {voice !== DEFAULT_GOOGLE_TTS_VOICE ? (
            <Button onClick={() => chooseVoice(DEFAULT_GOOGLE_TTS_VOICE)}>{t("agent.voice.gg.voice.reset", { name: DEFAULT_GOOGLE_TTS_VOICE })}</Button>
          ) : null}
        </span>
      </Row>
      <Row label={t("agent.voice.el.test.label")} hint={googleTestHint(test, locale)}>
        <Button disabled={!hasKey || test.phase === "running"} onClick={runTest}>
          {t("agent.voice.el.test")}
        </Button>
      </Row>
      <Row label={t("agent.voice.el.privacy")} hint={t("agent.voice.gg.privacy.hint")} />
      {fallback ? <Row label={t("agent.voice.el.fallback")} hint={fallback} /> : null}
    </>
  );
}
