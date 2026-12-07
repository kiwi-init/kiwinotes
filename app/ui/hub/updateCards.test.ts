// Os cartões de atualização do hub (spec #5000, T5005): quais aparecem em cada estado, os textos nas duas línguas e o
// lugar deles no CSS (longe do Kiwi e abaixo dele e dos balões). O hub de verdade, com cada estado, cliques e prints, é
// o `scripts/update-cards-check.ts`.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { translate } from "../../src/shared/i18n/index.ts";
import { UPDATES_OFF_BY_SETTING, type UpdatesView } from "../../src/shared/ui-contract.ts";
import { updateCards } from "./updateCards.ts";

const at = "2026-12-07T10:00:00.000Z";
const MB = 1024 * 1024;

describe("quais cartões aparecem", () => {
  test("nada antes da 1ª resposta e nada parado, procurando ou na última versão", () => {
    expect(updateCards(null, null)).toEqual([]);
    expect(updateCards({ state: "idle", lastCheck: null }, null)).toEqual([]);
    expect(updateCards({ state: "checking", lastCheck: null }, null)).toEqual([]);
    expect(updateCards({ state: "idle", lastCheck: { at, result: "latest" } }, null)).toEqual([]);
    // A disponível que ainda não baixou: o app baixa sozinho, e o cartão vem com o download.
    expect(updateCards({ state: "idle", lastCheck: { at, result: "available", version: "2026.12.6" } }, null)).toEqual([]);
  });

  test("baixando: a versão e o %, para baixo; sem os bytes, sem número", () => {
    expect(updateCards({ state: "downloading", version: "2026.12.6", done: 39.9 * MB, total: 61 * MB, lastCheck: null }, null)).toEqual([
      { kind: "downloading", version: "2026.12.6", pct: 65 },
    ]);
    expect(updateCards({ state: "downloading", version: "2026.12.6", lastCheck: null }, null)).toEqual([{ kind: "downloading", version: "2026.12.6", pct: null }]);
    expect(updateCards({ state: "downloading", version: "2026.12.6", done: 5, total: 0, lastCheck: null }, null)).toEqual([{ kind: "downloading", version: "2026.12.6", pct: null }]);
  });

  test("pronta: o Reiniciar; aplicando, o mesmo cartão com o Reiniciando e a versão do último pronta", () => {
    expect(updateCards({ state: "ready", version: "2026.12.6", lastCheck: { at, result: "available", version: "2026.12.6" } }, null)).toEqual([
      { kind: "ready", version: "2026.12.6", applying: false },
    ]);
    expect(updateCards({ state: "applying", lastCheck: null }, null, "2026.12.6")).toEqual([{ kind: "ready", version: "2026.12.6", applying: true }]);
    // Aplicando sem ter visto o pronta (o hub abriu no meio): não há versão para dizer.
    expect(updateCards({ state: "applying", lastCheck: null }, null)).toEqual([]);
  });

  test("o erro de uma versão nova leva ao Sobre; o da checagem (sem internet) não tem cartão", () => {
    const refused = { at, result: "error" as const, message: "A 2026.12.6 foi recusada: a assinatura não confere.", version: "2026.12.6" };
    expect(updateCards({ state: "idle", lastCheck: refused }, null)).toEqual([{ kind: "error", version: "2026.12.6" }]);
    expect(updateCards({ state: "checking", lastCheck: refused }, null)).toEqual([{ kind: "error", version: "2026.12.6" }]);
    // A troca que voltou: pronta de novo, mas com o erro; o Sobre tem o porquê e o botão de tentar.
    expect(updateCards({ state: "ready", version: "2026.12.6", lastCheck: refused }, null)).toEqual([{ kind: "error", version: "2026.12.6" }]);
    // Um download novo passa na frente do erro de antes.
    expect(updateCards({ state: "downloading", version: "2026.12.7", lastCheck: refused }, null)).toEqual([{ kind: "downloading", version: "2026.12.7", pct: null }]);
    const offline = { at, result: "error" as const, message: "Sem internet: não deu para falar com o GitHub." };
    expect(updateCards({ state: "idle", lastCheck: offline }, null)).toEqual([]);
  });

  test("a aparência nova vem primeiro, junto com a do app", () => {
    expect(updateCards(null, "2026.12.7")).toEqual([{ kind: "look", version: "2026.12.7" }]);
    expect(updateCards({ state: "ready", version: "2026.12.6", lastCheck: null }, "2026.12.7").map((c) => c.kind)).toEqual(["look", "ready"]);
  });

  test("com as atualizações desligadas (em Ajustes ou no build), nenhum cartão, nem o da aparência", () => {
    const off: UpdatesView = { state: "off", reason: UPDATES_OFF_BY_SETTING, lastCheck: { at, result: "error", message: "x", version: "2026.12.6" } };
    expect(updateCards(off, "2026.12.7")).toEqual([]);
    expect(updateCards({ state: "off", reason: "KIWI_DEBUG=1", lastCheck: null }, "2026.12.7")).toEqual([]);
    // O Buscar desligado com uma versão já baixada: o app a segue `ready` (o menu e o Sobre), e o hub não mostra nada.
    const ready: UpdatesView = { state: "ready", version: "2026.12.6", lastCheck: null };
    expect(updateCards(ready, "2026.12.7", null, false)).toEqual([]);
    expect(updateCards({ state: "idle", lastCheck: { at, result: "error", message: "x", version: "2026.12.6" } }, null, null, false)).toEqual([]);
    expect(updateCards(ready, null, null, true).map((c) => c.kind)).toEqual(["ready"]);
  });
});

describe("os textos", () => {
  test("em pt e en, com a versão", () => {
    const say = (locale: "pt" | "en", key: Parameters<typeof translate>[1]) => translate(locale, key, { version: "2026.12.6" });
    expect(say("pt", "updateCards.downloading")).toBe("Baixando o Kiwi Notes 2026.12.6");
    expect(say("en", "updateCards.downloading")).toBe("Downloading Kiwi Notes 2026.12.6");
    expect(say("pt", "updateCards.ready")).toBe("Kiwi Notes 2026.12.6 está pronto");
    expect(say("en", "updateCards.ready")).toBe("Kiwi Notes 2026.12.6 is ready");
    expect([say("pt", "updateCards.restart"), say("pt", "updateCards.restarting")]).toEqual(["Reiniciar", "Reiniciando…"]);
    expect([say("en", "updateCards.restart"), say("en", "updateCards.restarting")]).toEqual(["Restart", "Restarting…"]);
    expect([say("pt", "uiUpdate.ready"), say("pt", "updateCards.switch")]).toEqual(["Nova aparência pronta", "Trocar"]);
    expect([say("en", "uiUpdate.ready"), say("en", "updateCards.switch")]).toEqual(["New look ready", "Switch"]);
    expect(say("pt", "updateCards.failed")).toBe("Não deu para instalar o Kiwi Notes 2026.12.6");
    expect(say("en", "updateCards.failed")).toBe("Couldn't install Kiwi Notes 2026.12.6");
  });
});

describe("o lugar no hub (hub.css)", () => {
  const css = readFileSync(join(import.meta.dir, "hub.css"), "utf8");
  const rule = (sel: string) => {
    const i = css.indexOf(`\n${sel} {`);
    expect(i, sel).toBeGreaterThan(-1);
    return css.slice(i, css.indexOf("}", i));
  };
  const z = (sel: string) => Number(/z-index:\s*(\d+)/.exec(rule(sel))?.[1]);

  test("no canto de baixo à esquerda, o oposto do Kiwi, e abaixo dele e dos balões", () => {
    const cards = rule(".kn-update-cards");
    expect(cards).toMatch(/left:\s*12px/);
    expect(cards).toMatch(/bottom:\s*12px/);
    expect(rule(".kn-kiwicat")).toMatch(/right:\s*12px/);
    expect(z(".kn-update-cards")).toBeLessThan(z(".kn-kiwicat"));
    expect(z(".kn-update-cards")).toBeLessThan(z(".kn-kiwicat-hit"));
    expect(z(".kn-update-cards")).toBeLessThan(z(".kn-bubble-big"));
  });

  test("com o Reduzir movimento (do macOS e do app), nada anima, e a barra sem os bytes não pisca", () => {
    for (const where of ["@media (prefers-reduced-motion: reduce) {", ':root[data-motion="reduced"]']) {
      const i = css.indexOf(where, css.indexOf(".kn-update-cards {"));
      expect(i, where).toBeGreaterThan(-1);
      const block = css.slice(i, i + 400);
      expect(block).toContain(".kn-update-card { animation: none; }");
      expect(block).toMatch(/\[data-indeterminate\] > \.kn-update-card-fill \{[^}]*animation: none/);
    }
  });
});
