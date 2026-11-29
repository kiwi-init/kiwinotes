// A hora e a semana do sistema na tela (T34771, régua 6.2, 7.2 e 7.3): 12 h ou 24 h nas horas, o dia que abre a Semana
// e o Mês, a ordem dos dias da repetição, e o nome lido de cada item com o dia e a hora. O resto vivo é do roteiro
// `scripts/calendar-clock-check.ts`.

import { afterEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import type { CalendarItem } from "../../src/shared/calendar.ts";
import { DEFAULT_CLOCK } from "../../src/shared/system-clock.ts";
import { setAppLocale } from "../src/i18n.ts";
import { hourLabel, setClock, timeText, weekOrder } from "./clock.ts";
import { spokenItem, timeRange, weekdayNames } from "./format.ts";
import { viewRange, weekStartOf } from "./model.ts";
import { type ItemHandlers, type ItemState, MonthGrid, TimeGrid } from "./views.tsx";
import { translate } from "../../src/shared/i18n/index.ts";

afterEach(() => {
  setClock(DEFAULT_CLOCK);
  setAppLocale({ setting: "auto", locale: "pt", system: "pt" });
});

const SUN12 = { hour12: true, weekStart: 0 };
const item = (o: Partial<CalendarItem> = {}): CalendarItem => ({
  id: "n:a#0:00000000",
  kind: "task",
  title: "Revisar o orçamento",
  project: "Projeto X",
  start: "2026-11-28T10:00",
  end: "2026-11-28T14:30",
  allDay: false,
  notify: "none",
  readOnly: false,
  source: null,
  ...o,
});
const h: ItemHandlers = { onEnter() {}, onLeave() {}, onPointerDown() {}, onOpen() {} };
const s: ItemState = { openId: null, dragId: null, pulseId: null, kiwiFace: null };
const pt = (k: Parameters<typeof translate>[1], p?: Parameters<typeof translate>[2]) => translate("pt", k, p);
const en = (k: Parameters<typeof translate>[1], p?: Parameters<typeof translate>[2]) => translate("en", k, p);

describe("12 h ou 24 h, como o sistema (7.2)", () => {
  test("em 24 h, como antes; em 12 h, com AM e PM, nas duas línguas", () => {
    expect(timeText("14:30", "pt")).toBe("14:30");
    expect(timeText("09:00", "en")).toBe("09:00");
    expect(hourLabel(13, "pt")).toBe("13:00");
    setClock(SUN12);
    expect(timeText("14:30", "pt")).toBe("2:30 PM");
    expect(timeText("09:00", "en")).toBe("9:00 AM");
    expect(timeText("00:15", "en")).toBe("12:15 AM");
    expect(hourLabel(13, "en")).toBe("1 PM");
    expect(hourLabel(12, "pt")).toBe("12 PM");
  });

  test("a hora do item e a régua da grade seguem o relógio", () => {
    setClock(SUN12);
    expect(timeRange(item(), "dia todo", "(+1 dia)")).toBe("10:00 AM–2:30 PM");
    const html = renderToStaticMarkup(<TimeGrid days={["2026-11-28"]} items={[item()]} today="2026-11-28" now={Date.parse("2026-11-28T09:00")} h={h} s={s} />);
    expect(html).toContain(">1 PM<");
    expect(html).not.toContain(">13:00<");
  });
});

describe("o 1º dia da semana, como o sistema (7.3)", () => {
  test("a Semana e o Mês abrem no dia do sistema; a Início segue na segunda", () => {
    // 2026-11-28 é um sábado.
    expect(weekStartOf("2026-11-28")).toBe("2026-11-23");
    expect(viewRange("week", "2026-11-28").from).toBe("2026-11-23");
    setClock(SUN12);
    expect(weekStartOf("2026-11-28")).toBe("2026-11-22");
    expect(viewRange("week", "2026-11-28").days).toEqual(["2026-11-22", "2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27", "2026-11-28"]);
    // O Mês de novembro de 2026: o dia 1 é um domingo, e a grade abre nele.
    expect(viewRange("month", "2026-11-15").from).toBe("2026-11-01");
    setClock({ hour12: false, weekStart: 6 });
    expect(weekStartOf("2026-11-28")).toBe("2026-11-28");
    expect(weekStartOf("2026-11-27")).toBe("2026-11-21");
  });

  test("os nomes da cabeça do Mês e a ordem dos dias da repetição", () => {
    expect(weekdayNames("pt")[0]).toMatch(/^seg/i);
    expect(weekOrder()).toEqual([1, 2, 3, 4, 5, 6, 0]);
    setClock(SUN12);
    expect(weekdayNames("pt")[0]).toMatch(/^dom/i);
    expect(weekdayNames("en")).toEqual(["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]);
    expect(weekOrder()).toEqual([0, 1, 2, 3, 4, 5, 6]);
    const html = renderToStaticMarkup(<MonthGrid days={viewRange("month", "2026-11-15").days} anchor="2026-11-15" items={[]} today="2026-11-28" h={h} s={s} onDay={() => {}} />);
    expect(html.indexOf(">Dom<")).toBeGreaterThan(-1);
    expect(html.indexOf(">Dom<")).toBeLessThan(html.indexOf(">Seg<"));
  });
});

describe("o nome lido de cada item (6.2)", () => {
  test("o tipo, o título, o dia e a hora, sem o · e o –", () => {
    expect(spokenItem(item(), "pt", pt)).toBe("Pendência, Revisar o orçamento, sábado, 28 de novembro, das 10:00 às 14:30");
    expect(spokenItem(item({ end: null }), "en", en)).toBe("To-do, Revisar o orçamento, Saturday, November 28, at 10:00");
    expect(spokenItem(item({ allDay: true, start: "2026-11-28", end: null, done: true }), "pt", pt)).toBe("Pendência, Revisar o orçamento, sábado, 28 de novembro, dia todo, feito");
    // Vários dias (T34781): as duas pontas.
    expect(spokenItem(item({ allDay: true, start: "2026-11-28", end: "2026-11-30" }), "pt", pt)).toBe("Pendência, Revisar o orçamento, de sábado, 28 de novembro a segunda-feira, 30 de novembro, dia todo");
    expect(spokenItem(item({ end: "2026-11-29T02:00" }), "pt", pt)).toBe("Pendência, Revisar o orçamento, das 10:00 de sábado, 28 de novembro às 02:00 de domingo, 29 de novembro");
    setClock(SUN12);
    expect(spokenItem(item(), "en", en)).toBe("To-do, Revisar o orçamento, Saturday, November 28, from 10:00 AM to 2:30 PM");
    expect(spokenItem(item({ end: "2026-11-29T02:00" }), "en", en)).toBe("To-do, Revisar o orçamento, from 10:00 AM on Saturday, November 28 to 2:00 AM on Sunday, November 29");
  });

  test("o aria-label do item na grade é esse nome", () => {
    const html = renderToStaticMarkup(<TimeGrid days={["2026-11-28"]} items={[item()]} today="2026-11-28" now={Date.parse("2026-11-28T09:00")} h={h} s={s} />);
    expect(html).toContain('aria-label="Pendência, Revisar o orçamento, sábado, 28 de novembro, das 10:00 às 14:30"');
  });
});
