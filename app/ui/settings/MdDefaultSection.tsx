// Ajustes › Geral › Arquivos (spec #1141 B, T1338): "Abrir .md no Kiwi Notes", o app padrão de `.md` e `.markdown`.
// Quem manda é o macOS: a linha lê o estado ao abrir e quando a janela volta ao foco (a pessoa pode ter trocado pelo
// Finder), e só o clique no interruptor liga ou desliga. Ligado, o Kiwi vira o padrão e guarda o app de antes; desligado,
// o de antes volta. Num build que não declara o Markdown (dev, as worktrees), o interruptor fica desabilitado, com a
// linha que explica. Um engine de antes do 1.126.0 não tem a capacidade: a seção não aparece.
import { useEffect, useState } from "react";

import type { MdDefaultView } from "../../src/shared/md-default.ts";
import { api, has } from "../src/api.ts";
import { useT } from "../src/i18n.ts";
import { Row, Section, Switch } from "../src/kit/index.tsx";

export function MdDefaultSection() {
  const { t } = useT();
  const supported = has("app.mdDefault") && has("app.setMdDefault");
  const [view, setView] = useState<MdDefaultView | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!supported) return;
    let live = true;
    const read = () =>
      api.app.mdDefault().then(
        (v) => live && setView(v),
        () => live && setView({ state: "unavailable", current: null }),
      );
    void read();
    window.addEventListener("focus", read);
    return () => {
      live = false;
      window.removeEventListener("focus", read);
    };
  }, [supported]);

  if (!supported || view === null) return null;

  const change = (next: boolean) => {
    setBusy(true);
    setFailed(false);
    api.app.setMdDefault(next).then(
      (v) => {
        setView(v);
        setBusy(false);
      },
      () => {
        setFailed(true);
        setBusy(false);
      },
    );
  };

  const hint = failed
    ? t("common.saveFailed")
    : view.state === "unavailable"
      ? t("settings.mdDefault.unavailable")
      : view.state === "on"
        ? t("settings.mdDefault.on")
        : view.current
          ? `${t("settings.mdDefault.hint")} ${t("settings.mdDefault.current", { app: view.current })}`
          : t("settings.mdDefault.hint");

  return (
    <Section title={t("settings.mdDefault.section")}>
      <Row label={t("settings.mdDefault.label")} hint={hint}>
        <Switch label={t("settings.mdDefault.label")} checked={view.state === "on"} disabled={busy || view.state === "unavailable"} onChange={change} />
      </Row>
    </Section>
  );
}
