// "Mostrar o texto enquanto eu falo" (spec #71): o texto na pílula durante o ditado. Ligado por padrão; desligado, o
// helper não decodifica durante a fala. Vale a partir do próximo ditado.
import { useEffect, useState } from "react";

import { api, has } from "../src/api.ts";
import { useT } from "../src/i18n.ts";
import { Row, Switch } from "../src/kit/index.tsx";

export function LiveTextRow() {
  const { t } = useT();
  const [on, setOn] = useState<boolean | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!has("settings.get")) return;
    api.settings.get().then(
      // Um engine de antes do 1.125.0 não manda `liveText`: a linha não aparece.
      (s) => setOn(typeof s.liveText === "boolean" ? s.liveText : null),
      () => setFailed(true),
    );
  }, []);

  if (on === null) return null;

  const change = (next: boolean) => {
    setOn(next);
    setFailed(false);
    api.settings.set({ liveText: next }).then(
      (s) => setOn(s.liveText),
      () => {
        setOn(!next);
        setFailed(true);
      },
    );
  };

  return (
    <Row label={t("liveText.label")} hint={failed ? t("common.saveFailed") : t("liveText.hint")}>
      <Switch label={t("liveText.label")} checked={on} onChange={change} />
    </Row>
  );
}
