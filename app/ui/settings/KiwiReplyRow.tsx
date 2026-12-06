// "Quando você chama pela ilha" (spec #4418, parte 3, harry #4413): onde o Kiwi responde quando a pessoa o chama pelo
// atalho da ilha. Morava na seção da ilha (T2441) e parecia brigar com "Posição e tamanho do Kiwi"; agora fica em
// Agente › Kiwi, logo abaixo dela, e a seção da ilha leva um link para cá. O valor salvo é o mesmo (`island.kiwi`), sem
// migração. Com a ilha desligada, a linha fica desligada, com o motivo.
import { useEffect, useRef, useState } from "react";

import type { IslandKiwiForm, IslandSettings } from "../../src/store/settings.ts";
import { api } from "../src/api.ts";
import { useT } from "../src/i18n.ts";
import { Segmented } from "../src/kit/index.tsx";
import { ChoicePreview, PreviewRow } from "./previews/ChoicePreview.tsx";
import { IslandKiwiDrawing } from "./previews/drawings.tsx";

export function KiwiReplyRow() {
  const { t } = useT();
  const [island, setIsland] = useState<IslandSettings | null>(null);
  const [failed, setFailed] = useState(false);
  const pending = useRef(0);

  useEffect(() => {
    let alive = true;
    let changes = 0;
    // Um engine de antes do 1.130.0 não manda o `kiwi` da ilha: a linha não aparece. Ligar a ilha em Aparência › Ilha
    // chega por aqui, com a aba já montada.
    const take = (s: { island?: IslandSettings }) => setIsland(s.island && typeof s.island === "object" && s.island.kiwi !== undefined ? s.island : null);
    const off = api.settings.onChanged((s) => {
      changes++;
      if (alive && !pending.current) take(s);
    });
    void api.settings.get().then(
      (s) => {
        if (alive && !changes) take(s);
      },
      () => {},
    );
    return () => {
      alive = false;
      off();
    };
  }, []);

  if (island === null) return null;

  const change = (kiwi: IslandKiwiForm) => {
    const before = island;
    pending.current++;
    setIsland({ ...island, kiwi });
    setFailed(false);
    api.settings
      .set({ island: { kiwi } })
      .then(
        (s) => setIsland(s.island),
        () => {
          setIsland(before);
          setFailed(true);
        },
      )
      .finally(() => {
        pending.current--;
      });
  };

  const hint = failed ? t("common.saveFailed") : island.on ? t("island.kiwi.hint") : t("island.kiwi.offHint");
  return (
    <PreviewRow
      label={t("island.kiwi.label")}
      hint={hint}
      preview={
        // A prévia (spec #4418, T4428): a resposta crescendo na ilha, ou o Kiwi descendo dela com o balão.
        <ChoicePreview kind="island-kiwi" value={island.kiwi} name={t(`island.kiwi.${island.kiwi}`)}>
          <IslandKiwiDrawing form={island.kiwi} look={island.appearance} />
        </ChoicePreview>
      }
    >
      <Segmented<IslandKiwiForm>
        label={t("island.kiwi.label")}
        value={island.kiwi}
        disabled={!island.on}
        onChange={change}
        options={[
          { value: "grow", label: t("island.kiwi.grow") },
          { value: "cat", label: t("island.kiwi.cat") },
        ]}
      />
    </PreviewRow>
  );
}
