// Ajustes › Aparência › Ilha (spec #1957): a ilha do Kiwi no notch, ligada de fábrica (harry #2421), e a aparência, preta
// ou de vidro (#2410). O helper recebe no `config.set {island}`. O ditado na ilha (parte B) fica abaixo da aparência.
// Onde o Kiwi responde (T2441) foi para Agente › Kiwi, junto da posição dele (spec #4418, harry #4413): aqui, só o link.
import { useEffect, useState } from "react";

import type { IslandAppearance, IslandDictation, IslandSettings } from "../../src/store/settings.ts";
import { api, has } from "../src/api.ts";
import { useHubNav } from "../src/hubNav.ts";
import { useT } from "../src/i18n.ts";
import { Button, Row, Section, Segmented, Switch } from "../src/kit/index.tsx";
import { ChoicePreview, PreviewRow } from "./previews/ChoicePreview.tsx";
import { IslandDictationDrawing, IslandLookDrawing } from "./previews/drawings.tsx";

export function IslandSection() {
  const { t } = useT();
  const nav = useHubNav();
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
      {/* As prévias (spec #4418, T4428): um desenho pequeno ao lado da escolha, que toca quando ela muda. */}
      <PreviewRow
        label={t("island.appearance.label")}
        hint={t("island.appearance.hint")}
        preview={
          <ChoicePreview kind="island-look" value={island.appearance} name={t(`island.appearance.${island.appearance}`)}>
            <IslandLookDrawing look={island.appearance} />
          </ChoicePreview>
        }
      >
        <Segmented<IslandAppearance>
          label={t("island.appearance.label")}
          value={island.appearance}
          onChange={(appearance) => change({ appearance })}
          options={[
            { value: "black", label: t("island.appearance.black") },
            { value: "glass", label: t("island.appearance.glass") },
          ]}
        />
      </PreviewRow>
      {island.dictation !== undefined && (
        // O ditado na ilha (T2440, harry #2413). Um engine de antes do 1.129.0 não manda o campo: a linha não aparece.
        <PreviewRow
          label={t("island.dictation.label")}
          hint={t("island.dictation.hint")}
          preview={
            <ChoicePreview kind="island-dictation" value={island.dictation} name={t(`island.dictation.${island.dictation}`)}>
              <IslandDictationDrawing form={island.dictation} look={island.appearance} />
            </ChoicePreview>
          }
        >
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
        </PreviewRow>
      )}
      {/* O Kiwi na ilha (T2441) mora em Agente › Kiwi (spec #4418): o link abre a aba e rola até a linha. Fora do hub (a
          janela de Ajustes sozinha) não há para onde ir, e fica só o texto. Um engine de antes do 1.130.0 não manda o
          `kiwi`: a linha não aparece. */}
      {island.kiwi !== undefined && (
        <Row label={t("island.kiwi.moved.label")} hint={t("island.kiwi.moved.hint")}>
          {nav ? <Button onClick={() => nav.openSettings("agent", t("island.kiwi.label"))}>{t("island.kiwi.moved.open")}</Button> : null}
        </Row>
      )}
    </Section>
  );
}
