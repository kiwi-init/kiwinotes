// A busca de itens na tela (T34778, régua 1.11): a folha vazia em pt e en, a busca da fonte na memória (a mesma regra do
// main) e a data com o ano. O resto vivo (digitar, a lista, ↑ ↓ e Enter, ir até o item e abri-lo) é do roteiro
// `scripts/calendar-search-check.ts`; a busca no main, do `src/bun/calendar.test.ts`.

import { afterEach, describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { CalendarItem } from "../../src/shared/calendar.ts";
import { setAppLocale } from "../src/i18n.ts";
import { whenLine } from "./format.ts";
import { calendarKey } from "./keys.ts";
import { ItemSearch } from "./Search.tsx";
import { memorySource } from "./source.ts";

afterEach(() => setAppLocale({ setting: "auto", locale: "pt", system: "pt" }));

const item = (id: string, title: string, start: string, o: Partial<CalendarItem> = {}): CalendarItem => ({
  id,
  kind: "task",
  title,
  project: "Projeto X",
  start,
  end: null,
  allDay: start.length === 10,
  notify: "none",
  readOnly: false,
  source: { path: "Projeto X/Pendências.md", line: 0, internal: false },
  ...o,
});

describe("a folha da busca", () => {
  const none = async () => ({ items: [], total: 0 });

  test("em português: o campo de busca (combobox) com o rótulo, e onde ela procura", () => {
    const html = renderToStaticMarkup(createElement(ItemSearch, { search: none, onPick() {}, onClose() {} }));
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-label="Buscar itens"');
    expect(html).toMatch(/<input[^>]*type="search"[^>]*role="combobox"/);
    expect(html).toContain('placeholder="Título, projeto ou texto"');
    expect(html).toContain('maxLength="200"');
    expect(html).toContain("Busca em todas as notas, em qualquer data.");
    // A lista vazia fica escondida até haver achados.
    expect(html).toMatch(/<ul[^>]*role="listbox"[^>]*hidden=""/);
  });

  test("em inglês, sem sobra de português", () => {
    setAppLocale({ setting: "en", locale: "en", system: "en" });
    const html = renderToStaticMarkup(createElement(ItemSearch, { search: none, onPick() {}, onClose() {} }));
    for (const s of ['aria-label="Search items"', "Title, project or text", "Searches every note, at any date."]) expect(html).toContain(s);
    for (const pt of ["Buscar", "Título", "notas"]) expect(html).not.toContain(pt);
  });

  test("o / abre a busca", () => {
    const body = { tagName: "BODY", closest: () => null };
    expect(calendarKey({ key: "/", metaKey: false, ctrlKey: false, altKey: false, target: body as never })).toEqual({ type: "search" });
  });
});

describe("a busca na fonte da memória (a regra do main)", () => {
  test("pelo título sem acento, pelo projeto e pelo texto da nota; cada palavra; os de hoje em diante primeiro", async () => {
    const texts = { "Projeto X/Pendências.md": "- [ ] Revisar o orçamento @ 2099-01-10\n  Levar a planilha\n- [ ] Ligar para a Ana @ 2001-01-01\n" };
    const src = memorySource(
      [
        item("n:a#0", "Revisar o orçamento", "2099-01-10", { source: { path: "Projeto X/Pendências.md", line: 0, internal: false } }),
        item("n:a#2", "Ligar para a Ana", "2001-01-01", { source: { path: "Projeto X/Pendências.md", line: 2, internal: false } }),
        item("n:b#0", "Café", "2099-01-02", { project: "Projeto Y", source: null }),
      ],
      texts,
    );
    expect((await src.search("ORCAMENTO")).items.map((i) => i.title)).toEqual(["Revisar o orçamento"]);
    expect((await src.search("planilha")).items.map((i) => i.title)).toEqual(["Revisar o orçamento"]);
    expect((await src.search("projeto")).items.map((i) => i.title)).toEqual(["Café", "Revisar o orçamento", "Ligar para a Ana"]);
    expect((await src.search("projeto y café")).items.map((i) => i.title)).toEqual(["Café"]);
    expect(await src.search("  ")).toEqual({ items: [], total: 0 });
  });
});

describe("a data do achado", () => {
  test("com o ano, quando ele não é o deste ano", () => {
    const it = item("x", "Revisão do contrato", "2028-05-10");
    expect(whenLine(it, "pt", "dia todo", "(+1 dia)", undefined, true)).toBe("Qua, 10 de mai de 2028 · dia todo");
    expect(whenLine(it, "pt", "dia todo", "(+1 dia)")).toBe("Qua, 10 de mai · dia todo");
    expect(whenLine(it, "en", "all day", "(+1 day)", undefined, true)).toBe("Wed, May 10, 2028 · all day");
  });
});
