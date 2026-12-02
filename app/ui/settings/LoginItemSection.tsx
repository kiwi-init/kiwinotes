// Ajustes › Geral › Ao iniciar (issue #3, T36876): "Abrir ao iniciar a sessão", o item de início do macOS pelo
// `SMAppService.mainApp`. Quem manda é o macOS: a linha lê o estado ao abrir e quando a janela volta ao foco (a pessoa
// pode ter mudado em Ajustes do Sistema), e só o clique no interruptor liga ou desliga. Quando o macOS espera a
// permissão da pessoa, o interruptor dá lugar ao botão que abre os Ajustes do Sistema (o painel muda de nome entre
// versões do macOS, então a dica não diz o caminho).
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
  // Um engine de antes do 1.119.0 não tem o item de início: a seção não aparece.
  const supported = has("app.loginItem") && has("app.setLoginItem");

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

  if (!supported || state === null) return null;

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
      <Row label={t("settings.loginItem.label")} hint={hint}>
        {state === "needsApproval" ? (
          <Button onClick={openSettings}>{t("settings.loginItem.openSettings")}</Button>
        ) : (
          <Switch label={t("settings.loginItem.label")} checked={state === "on"} disabled={busy || state === "unavailable"} onChange={change} />
        )}
      </Row>
    </Section>
  );
}
