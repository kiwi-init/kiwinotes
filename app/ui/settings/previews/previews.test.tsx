// As prévias das escolhas visuais (spec #4418, T4428), sem o navegador: a marcação de cada desenho e as regras do CSS
// que fazem a prévia parar no fim. O movimento de verdade (toca uma vez, para, Ver de novo, Reduzir movimento) fica no
// roteiro `scripts/settings-previews-check.ts`.

import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";

import { setAppLocale } from "../../src/i18n.ts";
import { ChoicePreview, PreviewRow } from "./ChoicePreview.tsx";
import { IslandDictationDrawing, IslandKiwiDrawing, IslandLookDrawing, LiveTextDrawing } from "./drawings.tsx";
import { PREVIEW_KINDS, previewMs } from "./previewModel.ts";

afterEach(() => setAppLocale({ setting: "auto", locale: "pt", system: "pt" }));

const css = readFileSync(join(import.meta.dir, "previews.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
/** As regras de fora dos @keyframes: [seletor, corpo]. */
const rules = [...css.replace(/@keyframes[^{]+\{(?:[^{}]*\{[^}]*\})*\s*\}/g, "").matchAll(/([^{}]+)\{([^}]*)\}/g)].map((m) => [m[1]!.trim(), m[2]!] as const);

describe("prévia: a marcação", () => {
  test("abre parada, com o nome da opção e o Ver de novo", () => {
    const html = renderToStaticMarkup(
      <ChoicePreview kind="island-dictation" value="drop" name="Gota">
        <IslandDictationDrawing form="drop" look="black" />
      </ChoicePreview>,
    );
    expect(html).toContain('data-state="rest"');
    expect(html).toContain('aria-label="Prévia: Gota"');
    expect(html).toContain('aria-label="Ver de novo a prévia: Gota"');
    expect(html).toContain(">Ver de novo<");
    // Parada, sem o relógio: nada para acabar.
    expect(html).not.toContain("kn-pv-clock");
  });

  test("em inglês", () => {
    setAppLocale({ setting: "en", locale: "en", system: "pt" });
    const html = renderToStaticMarkup(
      <ChoicePreview kind="live-text" value="on" name="with the words">
        <LiveTextDrawing on />
      </ChoicePreview>,
    );
    expect(html).toContain('aria-label="Preview: with the words"');
    expect(html).toContain(">Play again<");
  });

  test("cada opção desenha uma coisa diferente", () => {
    const draw = (node: React.ReactNode) => renderToStaticMarkup(<>{node}</>);
    const sets = [
      [draw(<IslandLookDrawing look="black" />), draw(<IslandLookDrawing look="glass" />)],
      [draw(<IslandDictationDrawing form="wings" look="black" />), draw(<IslandDictationDrawing form="drop" look="black" />), draw(<IslandDictationDrawing form="center" look="black" />)],
      [draw(<IslandKiwiDrawing form="grow" />), draw(<IslandKiwiDrawing form="cat" />)],
      [draw(<LiveTextDrawing on />), draw(<LiveTextDrawing on={false} />)],
    ];
    for (const set of sets) expect(new Set(set).size).toBe(set.length);
    // O texto ao vivo desligado: só as ondas, nenhuma palavra.
    expect(draw(<LiveTextDrawing on={false} />)).not.toContain("kn-pv-word");
    // O desenho é só forma: nenhum texto de verdade dentro dele.
    for (const set of sets) for (const html of set) expect(html.replace(/<[^>]*>/g, "")).toBe("");
  });

  test("a linha: o título e a frase em cima, a prévia ao lado do controle", () => {
    const html = renderToStaticMarkup(
      <PreviewRow label="O ditado na ilha" hint="Asas, Gota ou Centro" preview={<span className="p" />}>
        <span className="c" />
      </PreviewRow>,
    );
    expect(html).toMatch(/kn-row-label">O ditado na ilha<.*kn-row-hint">Asas, Gota ou Centro<.*kn-pv-body"><span class="p"><\/span><div class="kn-pv-control"><span class="c">/);
  });
});

describe("prévia: o CSS para no fim", () => {
  test("só anima tocando: toda animação está num seletor com data-state=playing (fora o relógio)", () => {
    const animated = rules.filter(([, body]) => /(^|;|\s)animation(-name)?\s*:/.test(body));
    expect(animated.length).toBeGreaterThan(10);
    for (const [sel] of animated) {
      if (sel === ".kn-pv-clock") continue;
      for (const part of sel.split(",")) expect(part.trim()).toStartWith('.kn-pv[data-state="playing"]');
    }
  });

  test("nada em loop: nenhuma animação infinite, e cada repetição tem um número", () => {
    expect(css).not.toMatch(/infinite/);
    for (const [, body] of rules) for (const m of body.matchAll(/animation:\s*([^;]+)/g)) expect(m[1]!.split(",").every((a) => !/\binfinite\b/.test(a))).toBe(true);
  });

  test("o quadro final é a base: os keyframes só dizem o começo ou o meio, nunca o `to`/100% (fora o relógio)", () => {
    const frames = [...css.matchAll(/@keyframes\s+([\w-]+)\s*\{((?:[^{}]*\{[^}]*\})*)\s*\}/g)];
    expect(frames.length).toBeGreaterThan(10);
    for (const [, name, body] of frames) {
      if (name === "kn-pv-clock") continue;
      expect(`${name}: ${body}`).not.toMatch(/(^|[\s}])(to|100%)\s*[{,]/);
    }
  });

  test("cada prévia tem a sua duração, de menos de 2 s", () => {
    for (const kind of PREVIEW_KINDS) {
      expect(previewMs(kind)).toBeGreaterThan(500);
      expect(previewMs(kind)).toBeLessThanOrEqual(2000);
    }
  });
});
