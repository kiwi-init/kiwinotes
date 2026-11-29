// A vista do Ano (T34785, régua 10.7): o período, o passo, as marcas de cada dia, a carga em pedaços e o desenho dos
// 12 meses. O vivo (o clique, as setas, a rolagem, as cores) é do roteiro `scripts/calendar-year-check.ts`.

import { afterEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { addDays, CALENDAR_LIMITS, type CalendarItem, type CalendarItems } from "../../src/shared/calendar.ts";
import { DEFAULT_CLOCK } from "../../src/shared/system-clock.ts";
import { setClock } from "./clock.ts";
import { periodTitle } from "./format.ts";
import { calendarKey, type KeyLike } from "./keys.ts";
import { CALENDAR_VIEWS, dayMarks, newItemDay, stepAnchor, viewRange } from "./model.ts";
import { itemsOver } from "./source.ts";
import { YEAR_DOTS, YearGrid } from "./Year.tsx";

afterEach(() => setClock(DEFAULT_CLOCK));

let seq = 0;
const item = (o: Partial<CalendarItem>): CalendarItem => ({
  id: `n:a#${seq++}:00000000`,
  kind: "meeting",
  title: "Reunião com a Ana",
  project: "Projeto X",
  start: "2026-03-10T10:00",
  end: "2026-03-10T11:00",
  allDay: false,
  notify: "none",
  readOnly: false,
  source: null,
  ...o,
});

describe("o período e o passo do Ano", () => {
  test("vem depois do Mês, de 1º de janeiro a 31 de dezembro, com o 29 de fevereiro no bissexto", () => {
    expect(CALENDAR_VIEWS).toEqual(["day", "week", "month", "year", "agenda"]);
    const r = viewRange("year", "2026-07-15");
    expect([r.from, r.to, r.days.length, r.days.at(-1)]).toEqual(["2026-01-01", "2027-01-01", 365, "2026-12-31"]);
    expect(viewRange("year", "2028-02-01").days.length).toBe(366);
    expect(viewRange("year", "2100-02-01").days.length).toBe(365);
    expect(periodTitle("year", r.days, "2026-07-15", "pt")).toBe("2026");
  });

  test("‹ › trocam o ano e guardam o dia; o 29 de fevereiro vira o 28", () => {
    expect(stepAnchor("year", "2026-07-15", 1)).toBe("2027-07-15");
    expect(stepAnchor("year", "2026-07-15", -1)).toBe("2025-07-15");
    expect(stepAnchor("year", "2028-02-29", 1)).toBe("2029-02-28");
  });

  test("o + Novo sugere hoje no ano de hoje, e o 1º de janeiro nos outros", () => {
    expect(newItemDay("year", "2026-03-01", "2026-11-28")).toBe("2026-11-28");
    expect(newItemDay("year", "2027-03-01", "2026-11-28")).toBe("2027-01-01");
  });

  test("as setas dentro do Ano são dele, e não trocam o período", () => {
    const inYear = { tagName: "BUTTON", type: "button", isContentEditable: false, closest: (s: string) => (s.includes(".kn-cal-year") ? {} : null) };
    const k = (key: string): KeyLike => ({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, target: inYear as never });
    expect(calendarKey(k("ArrowRight"))).toBeNull();
    expect(calendarKey(k("ArrowLeft"))).toBeNull();
    expect(calendarKey(k("y"))).toEqual({ type: "view", view: "year" });
  });
});

describe("as marcas de cada dia", () => {
  test("os tipos na ordem dos tipos, sem repetir, e quantos itens", () => {
    const m = dayMarks([item({ kind: "task" }), item({ kind: "meeting" }), item({ kind: "task", start: "2026-03-10T15:00", end: null })], "2026-01-01", "2027-01-01");
    expect(m.get("2026-03-10")).toEqual({ kinds: ["meeting", "task"], count: 3 });
    expect(m.size).toBe(1);
  });

  test("o de vários dias marca cada dia; o que passa da meia-noite, os dois; o de fora do ano, nada", () => {
    const m = dayMarks(
      [
        item({ kind: "reminder", allDay: true, start: "2026-12-30", end: "2027-01-02" }),
        item({ kind: "focus", start: "2026-05-01T22:00", end: "2026-05-02T02:00" }),
        item({ start: "2027-02-01T10:00", end: null }),
      ],
      "2026-01-01",
      "2027-01-01",
    );
    expect([...m.keys()].sort()).toEqual(["2026-05-01", "2026-05-02", "2026-12-30", "2026-12-31"]);
  });
});

describe("a carga do ano em pedaços", () => {
  const store = (seen: [string, string][], over: (from: string, to: string) => CalendarItem[] = () => []) => ({
    items: async (from: string, to: string): Promise<CalendarItems> => {
      seen.push([from, to]);
      expect(Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)).toBeLessThanOrEqual(CALENDAR_LIMITS.rangeDays);
      return { items: over(from, to), undated: [], projects: ["Projeto X"] };
    },
  });

  test("um ano vai em pedaços de até 62 dias, sem buraco nem sobra", async () => {
    const seen: [string, string][] = [];
    await itemsOver(store(seen), "2026-01-01", "2027-01-01");
    expect(seen.length).toBe(6);
    expect(seen[0]![0]).toBe("2026-01-01");
    expect(seen.at(-1)![1]).toBe("2027-01-01");
    for (let i = 1; i < seen.length; i++) expect(seen[i]![0]).toBe(seen[i - 1]![1]);
  });

  test("o item que cruza a borda de dois pedaços entra uma vez só; um período curto é um pedido só", async () => {
    const long = item({ allDay: true, start: "2026-03-01", end: "2026-03-05" });
    const seen: [string, string][] = [];
    const r = await itemsOver(store(seen, (from, to) => (long.start < to && addDays(long.end!, 0) > from ? [long] : [])), "2026-01-01", "2027-01-01");
    expect(r.items.map((i) => i.id)).toEqual([long.id]);
    const one: [string, string][] = [];
    await itemsOver(store(one), "2026-11-01", "2026-12-13");
    expect(one).toEqual([["2026-11-01", "2026-12-13"]]);
  });
});

describe("o desenho do Ano", () => {
  const draw = (items: CalendarItem[] = [], today = "2026-11-28") =>
    renderToStaticMarkup(<YearGrid anchor="2026-11-28" items={items} today={today} onDay={() => {}} onMonth={() => {}} />);

  test("12 meses, 365 dias, um só no Tab, e hoje marcado", () => {
    const html = draw();
    expect(html.match(/class="kn-cal-ymonth"/g)?.length).toBe(12);
    expect(html.match(/class="kn-cal-yday"/g)?.length).toBe(365);
    expect(html.match(/tabindex="0"/g)?.length).toBe(1);
    expect(html).toContain('data-day="2026-11-28" data-today="" aria-current="date"');
    expect(html).toContain(">Novembro<");
  });

  test("o 1º de novembro de 2026 é um domingo: na semana da segunda, 6 vazios antes; na do domingo, nenhum", () => {
    const blanks = (html: string) => (html.split('data-month="2026-11"')[1]!.split('class="kn-cal-yday"')[0]!.match(/<span aria-hidden="true"><\/span>/g) ?? []).length;
    expect(blanks(draw())).toBe(6);
    setClock({ hour12: false, weekStart: 0 });
    expect(blanks(draw())).toBe(0);
  });

  test("o dia com itens leva a cor do 1º tipo, um ponto por tipo (até três) e o nome lido com quantos", () => {
    const kinds = ["meeting", "reminder", "task", "note"] as const;
    const html = draw(kinds.map((kind) => item({ kind, start: "2026-03-10T09:00", end: null })));
    const day = html.split('data-day="2026-03-10"')[1]!.split("</button>")[0]!;
    expect(day).toContain('data-kind="meeting" data-kinds="meeting reminder task note"');
    expect(day).toContain('aria-label="terça-feira, 10 de março, 4 itens"');
    expect(day.match(/<i data-kind=/g)?.length).toBe(YEAR_DOTS);
    expect(html).toContain('aria-label="quarta-feira, 11 de março, nada marcado"');
  });
});
