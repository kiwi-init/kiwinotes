// Ajustes › Geral › Ao iniciar (issue #3, T36876): "Abrir ao iniciar a sessão", o item de início do macOS pelo
// `SMAppService.mainApp`. Quem manda é o macOS: a linha lê o estado ao abrir e quando a janela volta ao foco (a pessoa
// pode ter mudado em Ajustes do Sistema), e só o clique no interruptor liga ou desliga. Quando o macOS espera a
// permissão da pessoa, o interruptor dá lugar ao botão que abre os Ajustes do Sistema (o painel muda de nome entre
// versões do macOS, então a dica não diz o caminho).
//
// Logo abaixo, "Abrir sem janela" (issue #550, T37363): o `startWithoutWindow` das settings. Ligado, o app sobe só com o
// ícone na barra; vale na próxima vez que ele abrir, então o clique não muda nada na tela agora. Um engine de antes do
// 1.121.0 não manda o campo no `settings.get`: a linha não aparece. A seção espera as duas linhas para aparecer inteira.
import { useEffect, useState } from "react";

import type { LoginItemState } from "../../src/shared/login-item.ts";
import { api, has } from "../src/api.ts";
import { useT } from "../src/i18n.ts";
import { Button, Row, Section, Switch } from "../src/kit/index.tsx";

export function LoginItemSection() {
  const { t } = useT();
  const [state, setState] = useState<LoginItemState | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  // Um engine de antes do 1.121.0 não tem o item de início: a linha dele não aparece.
  const supported = has("app.loginItem") && has("app.setLoginItem");
  // "Abrir sem janela": null enquanto lê, "none" num engine sem o campo (ou sem ler).
  const [quiet, setQuiet] = useState<boolean | null | "none">(null);
  const [quietFailed, setQuietFailed] = useState(false);
  const [quietBusy, setQuietBusy] = useState(false);

  useEffect(() => {
    let live = true;
    api.settings.get().then(
      (s) => live && setQuiet(typeof s.startWithoutWindow === "boolean" ? s.startWithoutWindow : "none"),
      () => live && setQuiet("none"),
    );
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (!supported) return;
    let live = true;
    const read = () =>
      api.app.loginItem().then(
        (v) => live && setState(v.state),
        () => live && setState("unavailable"),
      );
    void read();
    window.addEventListener("focus", read);
    return () => {
      live = false;
      window.removeEventListener("focus", read);
    };
  }, [supported]);

  if ((supported && state === null) || quiet === null) return null;
  const loginShown = supported && state !== null;
  if (!loginShown && quiet === "none") return null;

  const changeQuiet = (next: boolean) => {
    setQuietBusy(true);
    setQuietFailed(false);
    api.settings.set({ startWithoutWindow: next }).then(
      (s) => {
        setQuiet(s.startWithoutWindow);
        setQuietBusy(false);
      },
      () => {
        setQuietFailed(true);
        setQuietBusy(false);
      },
    );
  };

  const change = (next: boolean) => {
    setBusy(true);
    setFailed(false);
    api.app.setLoginItem(next).then(
      (v) => {
        setState(v.state);
        setBusy(false);
      },
      () => {
        setFailed(true);
        setBusy(false);
      },
    );
  };

  const openSettings = () => {
    setFailed(false);
    api.app.openLoginItemsSettings().then(
      (v) => setState(v.state),
      () => setFailed(true),
    );
  };

  const hint = failed
    ? t("common.saveFailed")
    : state === "needsApproval"
      ? t("settings.loginItem.needsApproval")
      : state === "unavailable"
        ? t("settings.loginItem.unavailable")
        : t("settings.loginItem.hint");

  return (
    <Section title={t("settings.loginItem.section")}>
      {loginShown ? (
        <Row label={t("settings.loginItem.label")} hint={hint}>
          {state === "needsApproval" ? (
            <Button onClick={openSettings}>{t("settings.loginItem.openSettings")}</Button>
          ) : (
            <Switch label={t("settings.loginItem.label")} checked={state === "on"} disabled={busy || state === "unavailable"} onChange={change} />
          )}
        </Row>
      ) : null}
      {quiet !== "none" ? (
        <Row label={t("settings.startWithoutWindow.label")} hint={quietFailed ? t("common.saveFailed") : t("settings.startWithoutWindow.hint")}>
          <Switch label={t("settings.startWithoutWindow.label")} checked={quiet} disabled={quietBusy} onChange={changeQuiet} />
        </Row>
      ) : null}
    </Section>
  );
}
