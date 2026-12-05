// Ajustes › Aparência › Ilha (spec #1957): a ilha do Kiwi no notch, ligada de fábrica (harry #2421), e a aparência, preta
// ou de vidro (#2410). O helper recebe no `config.set {island}`. As escolhas do ditado e do Kiwi na ilha (partes B e C)
// entram nesta seção, abaixo da aparência: o Kiwi (T2441) responde dentro da ilha ou saindo dela.
import { useEffect, useState } from "react";

import type { IslandAppearance, IslandDictation, IslandKiwiForm, IslandSettings } from "../../src/store/settings.ts";
import { api, has } from "../src/api.ts";
import { useT } from "../src/i18n.ts";
import { Row, Section, Segmented, Switch } from "../src/kit/index.tsx";

export function IslandSection() {
  const { t } = useT();
  const [island, setIsland] = useState<IslandSettings | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!has("settings.get")) return;
    api.settings.get().then(
      // Um engine de antes do 1.128.0 não manda a `island`: a seção não aparece.
      (s) => setIsland(s.island && typeof s.island === "object" ? s.island : null),
      () => setFailed(true),
    );
  }, []);

  if (island === null) return null;

  const change = (patch: Partial<IslandSettings>) => {
    const before = island;
    setIsland({ ...island, ...patch });
    setFailed(false);
    api.settings.set({ island: patch }).then(
      (s) => setIsland(s.island),
      () => {
        setIsland(before);
        setFailed(true);
      },
    );
  };

  return (
    <Section title={t("island.section")}>
      <Row label={t("island.on.label")} hint={failed ? t("common.saveFailed") : t("island.on.hint")}>
        <Switch label={t("island.on.label")} checked={island.on} onChange={(on) => change({ on })} />
      </Row>
      <Row label={t("island.appearance.label")} hint={t("island.appearance.hint")}>
        <Segmented<IslandAppearance>
          label={t("island.appearance.label")}
          value={island.appearance}
          onChange={(appearance) => change({ appearance })}
          options={[
            { value: "black", label: t("island.appearance.black") },
            { value: "glass", label: t("island.appearance.glass") },
          ]}
        />
      </Row>
      {island.dictation !== undefined && (
        // O ditado na ilha (T2440, harry #2413). Um engine de antes do 1.129.0 não manda o campo: a linha não aparece.
        <Row label={t("island.dictation.label")} hint={t("island.dictation.hint")}>
          <Segmented<IslandDictation>
            label={t("island.dictation.label")}
            value={island.dictation}
            onChange={(dictation) => change({ dictation })}
            options={[
              { value: "wings", label: t("island.dictation.wings") },
              { value: "drop", label: t("island.dictation.drop") },
              { value: "center", label: t("island.dictation.center") },
            ]}
          />
        </Row>
      )}
      {/* O Kiwi na ilha (T2441, harry #2416). Um engine de antes do 1.130.0 não manda o `kiwi`: a linha não aparece. */}
      {island.kiwi !== undefined && (
        <Row label={t("island.kiwi.label")} hint={t("island.kiwi.hint")}>
          <Segmented<IslandKiwiForm>
            label={t("island.kiwi.label")}
            value={island.kiwi}
            onChange={(kiwi) => change({ kiwi })}
            options={[
              { value: "grow", label: t("island.kiwi.grow") },
              { value: "cat", label: t("island.kiwi.cat") },
            ]}
          />
        </Row>
      )}
    </Section>
  );
}
