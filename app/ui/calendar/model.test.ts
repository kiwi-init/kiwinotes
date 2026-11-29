// O lado puro da aba Calendário (T32155): os períodos, a grade e o arrastar. Datas fixas, sem relógio.

import { describe, expect, test } from "bun:test";

import type { CalendarItem } from "../../src/shared/calendar.ts";
import { allDayFit, stripFit, ASK_MIN_PX, barLanes, isBar, type Box, clockOf, fitColumns, GRID_MIN_PX, GRID_WIDE_MIN_PX, itemsOfDay, KIWI_SIDE_PX, kiwiSideFits, layoutDay, mondayOf, moveItem, movePatch, nearestBox, newItemDay, noteLine, nowMinutes, nudgeOf, onDay, resizeItem, resizeTop, sameNote, SIDE_GAP_PX, slotSpan, snoozePatch, stepAnchor, toolFits, viewRange, wideCoversGrid } from "./model.ts";

const item = (o: Partial<CalendarItem> & Pick<CalendarItem, "id" | "start">): CalendarItem => ({
  kind: "task",
  title: o.id,
  project: null,
  end: null,
  allDay: false,
  notify: "none",
  readOnly: false,
  source: null,
  ...o,
});

describe("os períodos", () => {
  test("a semana começa na segunda", () => {
    expect(mondayOf("2026-11-26")).toBe("2026-11-23");
    expect(mondayOf("2026-11-23")).toBe("2026-11-23");
    expect(mondayOf("2026-11-29")).toBe("2026-11-23");
    expect(viewRange("week", "2026-11-26")).toMatchObject({ from: "2026-11-23", to: "2026-11-30" });
  });

  test("o mês mostra 6 semanas a partir da segunda do dia 1", () => {
    const r = viewRange("month", "2026-11-26");
    expect(r.days).toHaveLength(42);
    expect(r.from).toBe("2026-10-26");
    expect(r.days).toContain("2026-11-30");
  });

  test("o dia e a agenda partem do dia âncora", () => {
    expect(viewRange("day", "2026-11-26")).toEqual({ days: ["2026-11-26"], from: "2026-11-26", to: "2026-11-27" });
    expect(viewRange("agenda", "2026-11-26").days).toHaveLength(14);
  });

  test("‹ › andam o período da vista", () => {
    expect(stepAnchor("day", "2026-11-30", 1)).toBe("2026-12-01");
    expect(stepAnchor("week", "2026-11-26", -1)).toBe("2026-11-19");
    expect(stepAnchor("month", "2026-01-31", -1)).toBe("2025-12-01");
    expect(stepAnchor("agenda", "2026-11-26", 1)).toBe("2026-12-10");
  });
});

describe("a grade das horas", () => {
  test("o que se cruza fica lado a lado; o que vem depois volta à largura toda", () => {
    const placed = layoutDay(
      [
        item({ id: "a", start: "2026-11-26T10:00", end: "2026-11-26T11:00" }),
        item({ id: "b", start: "2026-11-26T10:30", end: "2026-11-26T11:30" }),
        item({ id: "c", start: "2026-11-26T11:00", end: "2026-11-26T12:00" }),
        item({ id: "d", start: "2026-11-26T14:00" }),
      ],
      "2026-11-26",
    );
    const by = Object.fromEntries(placed.map((p) => [p.item.id, p]));
    expect([by.a!.col, by.b!.col, by.c!.col]).toEqual([0, 1, 0]);
    expect([by.a!.cols, by.b!.cols, by.c!.cols]).toEqual([2, 2, 2]);
    expect(by.d).toMatchObject({ col: 0, cols: 1, top: 14 * 60, bottom: 14 * 60 + 30 });
  });

  const at = (id: string, from: string, to: string) => item({ id, start: `2026-11-26T${from}`, end: `2026-11-26T${to}` });
  const place = (list: CalendarItem[]) => Object.fromEntries(layoutDay(list, "2026-11-26").map((p) => [p.item.id, p]));

  // Ponto 9 do spec #34706: lado a lado, como no Teams e no Google Agenda, em vez da cascata.
  test("dois no mesmo horário: metade da largura cada; o que vem depois volta à largura cheia", () => {
    const by = place([at("a", "09:00", "10:00"), at("b", "09:00", "10:00"), at("c", "11:00", "12:00")]);
    expect(by.a).toMatchObject({ col: 0, cols: 2, span: 1, top: 9 * 60, bottom: 10 * 60 });
    expect(by.b).toMatchObject({ col: 1, cols: 2, span: 1, top: 9 * 60 });
    expect(by.c).toMatchObject({ col: 0, cols: 1, span: 1 });
    expect(by.c!.group).not.toBe(by.a!.group);
  });

  test("três cruzados: um terço cada, cada um na hora de verdade", () => {
    const by = place([at("a", "14:00", "15:00"), at("b", "14:30", "16:00"), at("c", "14:45", "15:15")]);
    expect([by.a!.col, by.b!.col, by.c!.col]).toEqual([0, 1, 2]);
    for (const p of Object.values(by)) expect(p).toMatchObject({ cols: 3, span: 1 });
    expect(by.b!.top).toBe(14 * 60 + 30);
  });

  test("cinco no mesmo horário: cinco colunas, e o que não cabe vira um +N só", () => {
    const five = ["a", "b", "c", "d", "e"].map((id) => at(id, "10:00", "11:00"));
    const placed = layoutDay(five, "2026-11-26");
    expect(placed.map((p) => p.col)).toEqual([0, 1, 2, 3, 4]);
    expect(placed.every((p) => p.cols === 5)).toBe(true);
    // Cabem 5: nada muda.
    expect(fitColumns(placed, 5)).toEqual({ shown: placed, more: [] });
    // Cabem 3: duas à vista, e o +3 na terceira coluna com as outras.
    const { shown, more } = fitColumns(placed, 3);
    expect(shown.map((p) => [p.item.id, p.col, p.cols])).toEqual([["a", 0, 3], ["b", 1, 3]]);
    expect(more).toEqual([{ top: 10 * 60, bottom: 11 * 60, col: 2, cols: 3, items: [five[2], five[3], five[4]] }]);
  });

  test("a cadeia A–B–C: A e C não se cruzam, dividem a coluna e ficam no mesmo grupo de B", () => {
    const by = place([at("a", "10:00", "11:00"), at("b", "10:30", "11:30"), at("c", "11:00", "12:00"), at("d", "14:00", "14:30")]);
    expect([by.a!.col, by.b!.col, by.c!.col]).toEqual([0, 1, 0]);
    expect([by.a!.cols, by.b!.cols, by.c!.cols]).toEqual([2, 2, 2]);
    expect(new Set([by.a!.group, by.b!.group, by.c!.group]).size).toBe(1);
    expect(by.d).toMatchObject({ col: 0, cols: 1, span: 1, top: 14 * 60, bottom: 14 * 60 + 30 });
  });

  test("na cadeia, o item sem vizinho à direita se estica pelas colunas livres", () => {
    // A 09–12 cruza com B 09–10 e C 09:30–10:30; D 11–12 só cruza com A e fica com as colunas 1 e 2.
    const by = place([at("a", "09:00", "12:00"), at("b", "09:00", "10:00"), at("c", "09:30", "10:30"), at("d", "11:00", "12:00")]);
    expect([by.a!.col, by.b!.col, by.c!.col, by.d!.col]).toEqual([0, 1, 2, 1]);
    expect(by.d).toMatchObject({ cols: 3, span: 2 });
    expect(by.b!.span).toBe(1);
    // Com só 2 colunas à vista, o D não estica por cima do +N, e o +N junta só a faixa do C.
    const { shown, more } = fitColumns(layoutDay([at("a", "09:00", "12:00"), at("b", "09:00", "10:00"), at("c", "09:30", "10:30"), at("d", "11:00", "12:00")], "2026-11-26"), 2);
    expect(shown.map((p) => [p.item.id, p.col, p.span])).toEqual([["a", 0, 1]]);
    expect(more.map((r) => [r.top, r.bottom, r.items.map((i) => i.id)])).toEqual([[9 * 60, 10 * 60 + 30, ["b", "c"]], [11 * 60, 12 * 60, ["d"]]]);
  });

  test("o +N só em quem não cabe: o grupo que cabe no mesmo dia continua inteiro", () => {
    const placed = layoutDay([at("a", "08:00", "09:00"), at("b", "08:00", "09:00"), ...["c", "d", "e", "f"].map((id) => at(id, "15:00", "16:00"))], "2026-11-26");
    const { shown, more } = fitColumns(placed, 2);
    expect(shown.map((p) => p.item.id)).toEqual(["a", "b", "c"]);
    expect(more).toHaveLength(1);
    expect(more[0]).toMatchObject({ col: 1, cols: 2, top: 15 * 60 });
    expect(more[0]!.items.map((i) => i.id)).toEqual(["d", "e", "f"]);
  });

  test("o que passa da meia-noite aparece cortado nos dois dias", () => {
    const late = item({ id: "x", start: "2026-11-26T23:00", end: "2026-11-27T01:00" });
    expect(layoutDay([late], "2026-11-26")[0]).toMatchObject({ top: 23 * 60, bottom: 24 * 60 });
    expect(layoutDay([late], "2026-11-27")[0]).toMatchObject({ top: 0, bottom: 60 });
  });

  test("o item sem fim fica só no dia dele, mesmo perto da meia-noite (#533)", () => {
    // Os 30 min padrão de um item das 23:45 sem fim não o levam ao dia seguinte, nem na grade nem nas listas.
    const late = item({ id: "x", start: "2026-12-06T23:45", end: null });
    expect(onDay(late, "2026-12-06")).toBe(true);
    expect(onDay(late, "2026-12-07")).toBe(false);
    expect(itemsOfDay([late], "2026-12-07")).toEqual([]);
    expect(layoutDay([late], "2026-12-07")).toEqual([]);
    expect(layoutDay([late], "2026-12-06")[0]).toMatchObject({ top: 23 * 60 + 45, bottom: 24 * 60 });
  });

  test("o dia todo não entra na grade das horas, e vem primeiro na lista do dia", () => {
    const all = item({ id: "aniv", start: "2026-11-27", allDay: true });
    const t = item({ id: "t", start: "2026-11-27T08:00" });
    expect(layoutDay([all, t], "2026-11-27").map((p) => p.item.id)).toEqual(["t"]);
    expect(itemsOfDay([t, all], "2026-11-27").map((i) => i.id)).toEqual(["aniv", "t"]);
    expect(onDay(all, "2026-11-28")).toBe(false);
  });

  test("a linha do agora só aparece hoje", () => {
    const now = new Date(2026, 10, 26, 11, 36).getTime();
    expect(nowMinutes("2026-11-26", now)).toBe(11 * 60 + 36);
    expect(nowMinutes("2026-11-27", now)).toBeNull();
  });
});

describe("arrastar e esticar", () => {
  const meeting = item({ id: "m", start: "2026-11-26T10:00", end: "2026-11-26T11:00" });

  test("arrastar anda em passos de 15 min e mantém a duração", () => {
    expect(moveItem(meeting, 37, 0)).toEqual({ start: "2026-11-26T10:30", end: "2026-11-26T11:30" });
    expect(moveItem(meeting, -60, 1)).toEqual({ start: "2026-11-27T09:00", end: "2026-11-27T10:00" });
    expect(moveItem(meeting, 5, 0)).toBeNull();
  });

  test("o sem fim continua sem fim, e o dia todo só troca de dia", () => {
    expect(moveItem(item({ id: "s", start: "2026-11-26T09:00" }), 30, 0)).toEqual({ start: "2026-11-26T09:30", end: null });
    const all = item({ id: "a", start: "2026-11-26", allDay: true });
    expect(moveItem(all, 120, 0)).toBeNull();
    expect(moveItem(all, 0, 2)).toEqual({ start: "2026-11-28", end: null });
  });

  test("esticar tem 15 min no mínimo", () => {
    expect(resizeItem(meeting, 30)).toEqual({ end: "2026-11-26T11:30" });
    expect(resizeItem(meeting, -500)).toEqual({ end: "2026-11-26T10:15" });
    expect(resizeItem(meeting, 4)).toBeNull();
    // Sem fim: esticar grava o fim (a meia hora da grade mais o que andou).
    expect(resizeItem(item({ id: "s", start: "2026-11-26T09:00" }), 15)).toEqual({ end: "2026-11-26T09:45" });
  });

  test("esticar passa de 24 h (T34781) e para em 62 dias, o teto do calendar.update", () => {
    // meeting: 26/11 10:00–11:00. Trinta horas a mais: o fim vai ao dia seguinte, às 17:00.
    expect(resizeItem(meeting, 30 * 60)).toEqual({ end: "2026-11-27T17:00" });
    expect(resizeItem(meeting, 22 * 60)).toEqual({ end: "2026-11-27T09:00" });
    // O teto: 62 dias depois do começo.
    expect(resizeItem(meeting, 100 * 24 * 60)).toEqual({ end: "2027-01-27T10:00" });
    // Já no teto: esticar mais não muda nada, e a tela não grava.
    expect(resizeItem({ ...meeting, end: "2027-01-27T10:00" }, 120)).toBeNull();
  });

  test("esticar a borda de cima muda o começo e deixa o fim (spec #34706, ponto 5)", () => {
    const m = item({ id: "m", start: "2026-11-26T10:00", end: "2026-11-26T11:00" });
    expect(resizeTop(m, -30)).toEqual({ start: "2026-11-26T09:30", end: "2026-11-26T11:00" });
    expect(resizeTop(m, 20)).toEqual({ start: "2026-11-26T10:15", end: "2026-11-26T11:00" });
    // 15 min no mínimo: puxar o começo para depois do fim para a 15 min dele.
    expect(resizeTop(m, 500)).toEqual({ start: "2026-11-26T10:45", end: "2026-11-26T11:00" });
    expect(resizeTop(m, 5)).toBeNull();
    // Atravessa a meia-noite para trás, passa de 24 h (T34781) e para em 62 dias.
    expect(resizeTop(m, -11 * 60)).toEqual({ start: "2026-11-25T23:00", end: "2026-11-26T11:00" });
    expect(resizeTop(m, -40 * 60)).toEqual({ start: "2026-11-24T18:00", end: "2026-11-26T11:00" });
    expect(resizeTop(m, -100 * 24 * 60)).toEqual({ start: "2026-09-25T11:00", end: "2026-11-26T11:00" });
    // Sem fim: grava o fim da meia hora da grade, para ele não andar junto.
    expect(resizeTop(item({ id: "s", start: "2026-11-26T09:00" }), -15)).toEqual({ start: "2026-11-26T08:45", end: "2026-11-26T09:30" });
    expect(resizeTop(item({ id: "a", start: "2026-11-26", allDay: true }), -60)).toBeNull();
  });

  test("o clique no vazio marca meia hora a partir do quarto de hora", () => {
    expect(slotSpan(9 * 60 + 40, 9 * 60 + 40, false)).toEqual({ from: 9 * 60 + 30, to: 10 * 60 });
    expect(slotSpan(0, 0, false)).toEqual({ from: 0, to: 30 });
    // No fim do dia, não passa da meia-noite.
    expect(slotSpan(23 * 60 + 50, 23 * 60 + 50, false)).toEqual({ from: 23 * 60 + 45, to: 24 * 60 });
    expect(slotSpan(-30, -30, false)).toEqual({ from: 0, to: 30 });
  });

  test("o arrastar no vazio vai do começo ao fim, em passos de 15 min, para baixo ou para cima", () => {
    expect(slotSpan(9 * 60 + 5, 10 * 60 + 20, true)).toEqual({ from: 9 * 60, to: 10 * 60 + 30 });
    expect(slotSpan(10 * 60 + 20, 9 * 60 + 5, true)).toEqual({ from: 9 * 60, to: 10 * 60 + 30 });
    // Arrastar pouco ainda dá 15 min.
    expect(slotSpan(9 * 60 + 1, 9 * 60 + 2, true)).toEqual({ from: 9 * 60, to: 9 * 60 + 15 });
    // Para dentro do dia.
    expect(slotSpan(22 * 60, 30 * 60, true)).toEqual({ from: 22 * 60, to: 24 * 60 });
    expect(slotSpan(60, -100, true)).toEqual({ from: 0, to: 60 });
  });

  test("a hora dos campos", () => {
    expect(clockOf(0)).toBe("00:00");
    expect(clockOf(9 * 60 + 5)).toBe("09:05");
    expect(clockOf(24 * 60)).toBe("23:59");
  });

  test("o link abre na linha 1-based da nota", () => {
    expect(noteLine(item({ id: "n", start: "2026-11-26", source: { path: "Projeto X/Pendências.md", line: 13, internal: false } }))).toBe(14);
    expect(noteLine(item({ id: "f", start: "2026-11-26", source: { path: "Projeto X/Ideias.md", line: null, internal: false } }))).toBeUndefined();
  });
});

describe("newItemDay: o dia que o + Novo sugere (#491)", () => {
  const today = "2026-11-28";
  test("no Mês de outro mês, o dia 1 dele, não a segunda da grade (30/11)", () => {
    expect(viewRange("month", "2026-12-01").from).toBe("2026-11-30");
    expect(newItemDay("month", "2026-12-01", today)).toBe("2026-12-01");
    expect(newItemDay("month", "2026-10-15", today)).toBe("2026-10-01");
  });
  test("no Mês de hoje, hoje", () => {
    expect(newItemDay("month", "2026-11-03", today)).toBe(today);
  });
  test("no Mês seguinte, hoje na borda cinza da grade não conta", () => {
    // A grade de Dezembro começa em 30/11; hoje 30/11 está nela, mas não no mês.
    expect(newItemDay("month", "2026-12-01", "2026-11-30")).toBe("2026-12-01");
  });
  test("na Semana e na Agenda, hoje se está no período, senão o 1º dia", () => {
    expect(newItemDay("week", "2026-11-26", today)).toBe(today);
    expect(newItemDay("week", "2026-12-09", today)).toBe("2026-12-07");
    expect(newItemDay("agenda", "2026-12-10", today)).toBe("2026-12-10");
  });
  test("no Dia, o dia à vista", () => {
    expect(newItemDay("day", "2026-12-24", today)).toBe("2026-12-24");
  });
});

describe("as repetições no cartão e no painel largo", () => {
  const vez = (day: string) => item({ id: `n:Casa/Rotina.md#2:abc~${day}`, start: `${day}T09:00`, repeat: "daily", source: { path: "Casa/Rotina.md", line: 2, internal: false } });

  test("o Adiar numa vez leva só aquela vez para amanhã; no item avulso, o item (#530)", () => {
    expect(snoozePatch(vez("2026-11-16"))).toEqual({ start: "2026-11-17T09:00", end: null, only: true });
    expect(snoozePatch(item({ id: "n:a#1:x", start: "2026-11-16T09:00", end: "2026-11-16T10:00" }))).toEqual({ start: "2026-11-17T09:00", end: "2026-11-17T10:00" });
    expect(snoozePatch(item({ id: "d", start: "2026-11-16", allDay: true }))).toEqual({ start: "2026-11-17", end: null });
  });

  test("as Ligações: uma linha por série, sem a série do próprio item, e só da mesma nota (#532)", () => {
    const cafe = item({ id: "n:Casa/Rotina.md#4:def", start: "2026-11-18T10:00", source: { path: "Casa/Rotina.md", line: 4, internal: false } });
    const outra = item({ id: "n:Casa/Mudança.md#2:ghi", start: "2026-11-18T11:00", source: { path: "Casa/Mudança.md", line: 2, internal: false } });
    const vezes = ["2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20"].map(vez);
    expect(sameNote(cafe, [...vezes, cafe, outra]).map((i) => i.id)).toEqual([vezes[0]!.id]);
    // Aberta uma vez da série, as outras vezes não são "ligações" dela.
    expect(sameNote(vezes[2]!, [...vezes, cafe, outra]).map((i) => i.id)).toEqual([cafe.id]);
    expect(sameNote({ ...cafe, source: null }, vezes)).toEqual([]);
  });
});

describe("o teto da faixa com as barras (10.8 e 10.4, T34781)", () => {
  const bar = (id: string, start: string, end: string) => ({ id, start, end, allDay: true }) as CalendarItem;
  const days = ["2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29"];
  test("cinco barras na quarta: duas linhas à vista e o +3; sem barra, o mesmo que o allDayFit", () => {
    const b = barLanes(["a", "b", "c", "d", "e"].map((x) => bar(x, "2026-11-24", "2026-11-27")), days);
    expect(b.lanes).toBe(5);
    const chips = days.map(() => [] as string[]);
    const fit = stripFit(b.pieces, b.lanes, chips, false);
    expect(fit.lanes).toBe(2);
    expect(fit.days[2]).toEqual({ chips: [], hidden: 3 });
    expect(fit.days[0]).toEqual({ chips: [], hidden: 0 });
    expect(fit.folds).toBe(true);
    // Aberta: todas as linhas, nada escondido, e o "Mostrar menos".
    expect(stripFit(b.pieces, b.lanes, chips, true)).toEqual({ lanes: 5, days: days.map(() => ({ chips: [], hidden: 0 })), folds: true });
    // Sem barra: até três, e mais que isso dois e o +N.
    const none = barLanes([], days);
    const list = [["x", "y", "z"], ["x", "y", "z", "w"], [], [], [], [], []];
    expect(stripFit(none.pieces, 0, list, false).days.slice(0, 2)).toEqual([{ chips: ["x", "y", "z"], hidden: 0 }, { chips: ["x", "y"], hidden: 2 }]);
  });
  test("uma barra e três itens num dia: a barra e um item, e o +2; os dias que cabem ficam inteiros", () => {
    const b = barLanes([bar("v", "2026-11-23", "2026-11-25")], days);
    const list = [["x"], ["x", "y", "z"], [], [], [], [], []];
    const fit = stripFit(b.pieces, b.lanes, list, false);
    expect(fit.lanes).toBe(1);
    expect(fit.days[0]).toEqual({ chips: ["x"], hidden: 0 });
    expect(fit.days[1]).toEqual({ chips: ["x"], hidden: 2 });
  });
});

describe("a faixa do dia todo (10.8)", () => {
  test("até três, todos; mais que isso, dois e o resto no +N; aberta, todos", () => {
    const l = ["a", "b", "c", "d", "e"];
    expect(allDayFit(l.slice(0, 3), false)).toEqual({ shown: ["a", "b", "c"], hidden: 0 });
    expect(allDayFit(l.slice(0, 4), false)).toEqual({ shown: ["a", "b"], hidden: 2 });
    expect(allDayFit(l, false)).toEqual({ shown: ["a", "b"], hidden: 3 });
    expect(allDayFit(l, true)).toEqual({ shown: l, hidden: 0 });
    expect(allDayFit([], false)).toEqual({ shown: [], hidden: 0 });
  });
});

describe("o painel do Kiwi na janela estreita (9.4, T34741)", () => {
  const edge = KIWI_SIDE_PX + SIDE_GAP_PX + GRID_MIN_PX;
  test("fica ao lado da grade só enquanto ela tem a largura mínima", () => {
    expect(kiwiSideFits(edge)).toBe(true);
    expect(kiwiSideFits(1067)).toBe(true);
    expect(kiwiSideFits(edge - 1)).toBe(false);
  });
  test("a 760 px e a 900 px de janela (o corpo com uns 527 e 667 px), o painel recolhe", () => {
    expect(kiwiSideFits(527)).toBe(false);
    expect(kiwiSideFits(667)).toBe(false);
  });
  test("a grade nunca fica abaixo do mínimo com o painel do lado", () => {
    for (let w = 300; w <= 1600; w += 7) if (kiwiSideFits(w)) expect(w - KIWI_SIDE_PX - SIDE_GAP_PX).toBeGreaterThanOrEqual(GRID_MIN_PX);
  });
});

describe("entre o dia todo e as horas, e o teclado (2.7, 1.7, 1.8, T34765)", () => {
  const timed = item({ id: "a", start: "2026-12-02T09:00", end: "2026-12-02T10:30" });
  const allDay = item({ id: "b", start: "2026-12-02", allDay: true });

  test("o item com hora que vai à faixa do dia todo fica só com o dia", () => {
    expect(movePatch(timed, { kind: "allDay", day: "2026-12-03" })).toEqual({ start: "2026-12-03", end: null, allDay: true });
    expect(movePatch(timed, { kind: "allDay", day: "2026-12-02" })).toEqual({ start: "2026-12-02", end: null, allDay: true });
  });

  test("o de dia todo que vai às horas começa no quarto de hora sob o ponteiro e dura uma hora", () => {
    expect(movePatch(allDay, { kind: "timed", day: "2026-12-04", minute: 14 * 60 + 40 })).toEqual({ start: "2026-12-04T14:30", end: "2026-12-04T15:30", allDay: false });
    // Perto da meia-noite, o fim passa para o dia seguinte; acima do 00:00, fica no 00:00.
    expect(movePatch(allDay, { kind: "timed", day: "2026-12-04", minute: 24 * 60 + 5 })).toEqual({ start: "2026-12-04T23:45", end: "2026-12-05T00:45", allDay: false });
    expect(movePatch(allDay, { kind: "timed", day: "2026-12-04", minute: -20 })).toMatchObject({ start: "2026-12-04T00:00" });
  });

  test("na mesma faixa, o arrastar segue o mesmo tanto", () => {
    expect(movePatch(allDay, { kind: "allDay", day: "2026-12-05" })).toEqual({ start: "2026-12-05", end: null });
    expect(movePatch(allDay, { kind: "allDay", day: "2026-12-02" })).toBeNull();
    expect(movePatch(timed, { kind: "timed", day: "2026-12-04", minute: 600 })).toBeNull();
    expect(movePatch(timed, { kind: "shift", dm: 30, dd: 1 })).toEqual(moveItem(timed, 30, 1));
  });

  test("o ⌥ + seta: 15 min na vertical, um dia na horizontal; no Mês, a vertical é uma semana", () => {
    expect(nudgeOf(timed, "down", "week")).toEqual({ dm: 15, dd: 0 });
    expect(nudgeOf(timed, "up", "day")).toEqual({ dm: -15, dd: 0 });
    expect(nudgeOf(timed, "right", "week")).toEqual({ dm: 0, dd: 1 });
    expect(nudgeOf(timed, "left", "month")).toEqual({ dm: 0, dd: -1 });
    expect(nudgeOf(timed, "down", "month")).toEqual({ dm: 0, dd: 7 });
    expect(nudgeOf(timed, "up", "agenda")).toEqual({ dm: 0, dd: -1 });
    // O de dia todo não tem hora: a vertical da grade não o mexe.
    expect(nudgeOf(allDay, "down", "week")).toBeNull();
    expect(nudgeOf(allDay, "right", "week")).toEqual({ dm: 0, dd: 1 });
  });

  test("as setas vão ao item mais perto daquele lado", () => {
    const box = (x: number, y: number): Box => ({ x, y, width: 100, height: 40 });
    const from = box(100, 100);
    // Embaixo na mesma coluna, embaixo na coluna do lado, à direita na mesma altura e em cima.
    const boxes = [box(100, 300), box(210, 160), box(210, 100), box(100, 20)];
    // O de baixo na mesma coluna ganha do que está na coluna do lado, mesmo um pouco mais perto.
    expect(nearestBox(from, boxes, "down")).toBe(0);
    // Sem nada embaixo na coluna, a seta vai ao da coluna do lado.
    expect(nearestBox(from, [boxes[1]!, boxes[3]!], "down")).toBe(0);
    expect(nearestBox(from, boxes, "right")).toBe(2);
    expect(nearestBox(from, boxes, "up")).toBe(3);
    expect(nearestBox(from, boxes, "left")).toBe(-1);
    // → vai à coluna do lado, mesmo com um item duas colunas adiante quase na mesma altura.
    expect(nearestBox(from, [box(320, 110), box(210, 300)], "right")).toBe(1);
    expect(nearestBox(from, [], "down")).toBe(-1);
  });
});

describe("a janela estreita: o painel largo e a barra de cima (T35144)", () => {
  test("o painel largo cede o lugar enquanto a grade fica com o mínimo; abaixo, fica por cima", () => {
    // 1300 px (o corpo com 1068): a grade fica com 514 px ao lado do painel.
    expect(wideCoversGrid(1068, 540)).toBe(false);
    // 900 px (668): ficaria com 114 px, e o painel vai por cima.
    expect(wideCoversGrid(668, 540)).toBe(true);
    const edge = 540 + 14 + GRID_WIDE_MIN_PX;
    expect(wideCoversGrid(edge, 540)).toBe(false);
    expect(wideCoversGrid(edge - 1, 540)).toBe(true);
    // Mais estreito que o painel: ele ocupa o corpo, e a grade nunca fica negativa.
    expect(wideCoversGrid(400, 540)).toBe(true);
  });
  test("a barra de cima cabe numa linha só enquanto sobra o mínimo para o Peça ao Kiwi", () => {
    expect(toolFits(1068, 620)).toBe(true);
    expect(toolFits(548, 538)).toBe(false);
    expect(toolFits(620 + ASK_MIN_PX, 620)).toBe(true);
    expect(toolFits(620 + ASK_MIN_PX - 1, 620)).toBe(false);
  });
});

describe("itens de vários dias (T34781, régua 10.4)", () => {
  const days = (from: string, n: number) => Array.from({ length: n }, (_, k) => {
    const d = new Date(`${from}T12:00`);
    d.setDate(d.getDate() + k);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
  const trip = item({ id: "v", start: "2026-12-01", end: "2026-12-03", allDay: true });
  const long = item({ id: "l", start: "2026-12-02T22:00", end: "2026-12-04T02:00" });
  const night = item({ id: "n", start: "2026-12-02T22:00", end: "2026-12-03T02:00" });

  test("o dia todo de vários dias aparece em cada dia dele, e o fim é a meia-noite depois do último", () => {
    expect(["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"].map((d) => onDay(trip, d))).toEqual([false, true, true, true, false]);
    expect(itemsOfDay([trip], "2026-12-02").map((i) => i.id)).toEqual(["v"]);
  });

  test("vira barra: o dia todo de mais de um dia e o com hora de 24 h ou mais; o que só passa da meia-noite, não", () => {
    expect(isBar(trip)).toBe(true);
    expect(isBar(long)).toBe(true);
    expect(isBar(night)).toBe(false);
    expect(isBar(item({ id: "d", start: "2026-12-01", allDay: true }))).toBe(false);
    expect(isBar(item({ id: "24", start: "2026-12-01T11:00", end: "2026-12-02T11:00" }))).toBe(true);
  });

  test("arrastar o dia todo de vários dias leva o último dia junto", () => {
    expect(moveItem(trip, 0, 2)).toEqual({ start: "2026-12-03", end: "2026-12-05" });
    expect(moveItem(item({ id: "d", start: "2026-12-01", allDay: true }), 0, 2)).toEqual({ start: "2026-12-03", end: null });
  });

  test("as barras de uma semana: cada uma na 1ª linha livre, a mesma em todos os dias; o título no 1º pedaço à vista", () => {
    const week = days("2026-11-30", 7);
    const other = item({ id: "o", start: "2026-12-04", end: "2026-12-05", allDay: true });
    const r = barLanes([night, other, long, trip], week);
    expect(r.lanes).toBe(2);
    const at = (d: number) => r.pieces[d]!.map((p) => (p ? `${p.item.id}${p.first ? "<" : ""}${p.last ? ">" : ""}${p.head ? "*" : ""}` : "-"));
    expect(at(0)).toEqual(["-", "-"]);
    expect(at(1)).toEqual(["v<*", "-"]);
    expect(at(2)).toEqual(["v", "l<*"]);
    expect(at(3)).toEqual(["v>", "l"]);
    // O "o" começa no dia 4, onde a linha 1 ainda tem o fim do "l": ele vai à linha 0, livre depois do "v".
    expect(at(4)).toEqual(["o<*", "l>"]);
    expect(at(5)).toEqual(["o>", "-"]);
  });

  test("a barra que vem da semana de antes leva o título no 1º dia à vista, sem o começo", () => {
    const r = barLanes([trip], days("2026-12-02", 7));
    expect(r.pieces[0]![0]).toMatchObject({ first: false, last: false, head: true });
    expect(r.pieces[1]![0]).toMatchObject({ first: false, last: true, head: false });
    expect(r.pieces[2]![0]).toBeNull();
  });
});
