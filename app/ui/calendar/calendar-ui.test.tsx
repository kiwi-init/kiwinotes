// A tela do Calendário desenhada (T32155): os ganchos que os roteiros da parte 4 usam (#32168), a caixa só com o
// fundo na cor do tipo, o cartão com um só ⤢, e o inglês sem sobra de português. A animação e o arrastar são da
// tela viva: o roteiro `cli ui` da T32157 os prova.

import { afterEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { type CalendarItem, parseWhen } from "../../src/shared/calendar.ts";
import { setAppLocale } from "../src/i18n.ts";
import { type DetailActions, HoverCard } from "./Detail.tsx";
import { memorySource, nowOf, todayOf } from "./source.ts";
import { freeKey, NewItem, newEnd, nextHour, placeNear, whereOf } from "./NewItem.tsx";
import { AgendaList, columnStyle, columnsThatFit, type ItemHandlers, type ItemState, MonthGrid, TimeGrid } from "./views.tsx";
import { viewRange } from "./model.ts";

const english = () => setAppLocale({ setting: "en", locale: "en", system: "en" });
afterEach(() => setAppLocale({ setting: "auto", locale: "pt", system: "pt" }));

const item = (over: Partial<CalendarItem> = {}): CalendarItem => ({
  id: "n:Projeto X/Pendências.md#4:abc",
  kind: "meeting",
  title: "Plano do jardim",
  project: "Projeto X",
  start: "2026-11-25T10:00",
  end: "2026-11-25T11:00",
  allDay: false,
  notify: "10m",
  readOnly: false,
  source: { path: "Projeto X/Pendências.md", line: 4, internal: false },
  ...over,
});

const items: CalendarItem[] = [
  item(),
  item({ id: "n:a#1:x", kind: "task", title: "Regar as mudas", start: "2026-11-25T10:30", end: null, notify: "none" }),
  item({ id: "n:a#2:y", kind: "reminder", title: "Feira", start: "2026-11-26", end: null, allDay: true, notify: "atTime", source: null }),
  item({ id: "m:r", kind: "meeting", title: "Conversa com a Ana", start: "2026-11-27T15:00", end: "2026-11-27T15:30", readOnly: true, source: { path: "Reuniões/Conversa.md", line: 0, internal: true } }),
];

const h: ItemHandlers = { onEnter() {}, onLeave() {}, onPointerDown() {}, onOpen() {} };
const s: ItemState = { openId: null, dragId: null, pulseId: null, kiwiFace: "data:image/png;base64,AA==" };
const a: DetailActions = { openNote() {}, snooze() {}, toggleDone() {}, setNotify() {}, edit: async () => {}, remove() {}, duplicate() {} };
const ctx = { projects: ["Projeto X"], source: memorySource([]) };
const week = viewRange("week", "2026-11-25");
const now = Date.parse("2026-11-25T12:00");

describe("as vistas do Calendário", () => {
  test("a Semana: sete colunas, o hoje, a faixa do dia todo, a linha do agora e os ganchos do item", () => {
    const html = renderToStaticMarkup(<TimeGrid days={week.days} items={items} today="2026-11-25" now={now} h={h} s={s} />);
    expect(html.match(/class="kn-cal-col"/g)?.length).toBe(7);
    expect(html).toContain('class="kn-cal-col" data-day="2026-11-25" data-today=""');
    expect(html).toContain('class="kn-cal-now"');
    expect(html).toMatch(/kn-cal-allday-cell" data-day="2026-11-26">.*Feira/);
    // O item leva o tipo, a nota e a linha 1-based dela (a mesma que as Notas marcam com `data-flash-line`).
    expect(html).toContain('data-kind="meeting" data-path="Projeto X/Pendências.md" data-line="5"');
    // As duas coisas das 10h ficam lado a lado, metade da coluna cada (ponto 9 do spec #34706); a das 15h, cheia.
    expect(html).toMatch(/Plano do jardim[\s\S]*kn-cal-resize/);
    expect(html).toMatch(/data-id="n:Projeto X\/Pendências.md#4:abc"[^>]*style="[^"]*left:calc\(0% \+ 3px\);width:calc\(50% - 4px\)/);
    expect(html).toMatch(/data-id="n:a#1:x"[^>]*style="[^"]*left:calc\(50% \+ 3px\);width:calc\(50% - 6px\)/);
    expect(html).toMatch(/data-id="m:r"[^>]*style="[^"]*width:calc\(100% - 6px\)/);
    expect(html).not.toContain("data-depth");
    expect(html).not.toContain("kn-cal-more");
    expect(html).toMatch(/data-id="m:r"[^>]*data-readonly=""/);
    // As duas bordas de cada item que se muda (spec #34706, ponto 5); o só de leitura não tem nenhuma.
    expect(html.match(/class="kn-cal-resize"/g)?.length).toBe(2);
    // A borda de cima só no item de 1 h: o de meia hora ("Regar as mudas", 21 px) é curto, e ela tomaria o lugar de arrastar.
    expect(html.match(/class="kn-cal-resize kn-cal-resize-top"/g)?.length).toBe(1);
    expect(html).toContain('aria-label="Esticar o começo"');
    // O Kiwi marca só o que ele avisa.
    expect(html.match(/kn-cal-kiwi-mark/g)?.length).toBe(3);
  });

  test("a faixa do dia todo tem teto: até três à vista, e mais que isso dois e o +N (10.8)", () => {
    const allDay = (day: string, n: number) =>
      Array.from({ length: n }, (_, i) => item({ id: `n:d#${day}-${i}:z`, kind: "reminder", title: `Lembrete ${i + 1}`, start: day, end: null, allDay: true, source: null }));
    const html = renderToStaticMarkup(<TimeGrid days={week.days} items={[...allDay("2026-11-24", 3), ...allDay("2026-11-26", 5)]} today="2026-11-25" now={now} h={h} s={s} />);
    const cell = (day: string) => html.split(`kn-cal-allday-cell" data-day="${day}">`)[1]!.split("kn-cal-allday-cell")[0]!;
    expect(cell("2026-11-24").match(/kn-cal-chip/g)?.length).toBe(3);
    expect(cell("2026-11-24")).not.toContain("kn-cal-allday-more");
    expect(cell("2026-11-26").match(/kn-cal-chip/g)?.length).toBe(2);
    expect(cell("2026-11-26")).toMatch(/kn-cal-allday-more" aria-label="Mais 3 no dia todo">\+3</);
    expect(html).not.toContain("kn-cal-allday-less");
  });

  test("o teto da faixa conta as barras de vários dias (10.8, T34781): cinco barras na quarta, duas à vista e o +3", () => {
    const bars = ["a", "b", "c", "d", "e"].map((x, i) => item({ id: `n:d#${x}:z`, kind: "reminder", title: `Viagem ${i + 1}`, start: "2026-11-24", end: "2026-11-27", allDay: true, source: null }));
    const html = renderToStaticMarkup(<TimeGrid days={week.days} items={bars} today="2026-11-25" now={now} h={h} s={s} />);
    const cell = (day: string) => html.split(`kn-cal-allday-cell" data-day="${day}">`)[1]!.split("kn-cal-allday-cell")[0]!;
    expect(cell("2026-11-25").match(/kn-cal-chip kn-cal-bar(?!-)/g)?.length).toBe(2);
    expect(cell("2026-11-25")).toMatch(/kn-cal-allday-more" aria-label="Mais 3 no dia todo">\+3</);
    expect(cell("2026-11-23")).not.toContain("kn-cal-allday-more");
  });

  test("o Mês e a Agenda", () => {
    const month = viewRange("month", "2026-11-25");
    const html = renderToStaticMarkup(<MonthGrid days={month.days} anchor="2026-11-25" items={items} today="2026-11-25" h={h} s={s} onDay={() => {}} />);
    expect(html.match(/class="kn-cal-cell"/g)?.length).toBe(42);
    expect(html).toContain('data-day="2026-12-01" data-out=""');
    const agenda = renderToStaticMarkup(<AgendaList days={viewRange("agenda", "2026-11-25").days} items={items} today="2026-11-25" h={h} s={s} />);
    expect(agenda.match(/kn-cal-agenda-day/g)?.length).toBe(3);
    expect(agenda).toContain("kn-cal-row");
    // A coluna da hora é a mesma em toda a lista (T35825): larga só quando um item passa da meia-noite.
    expect(agenda).not.toContain('data-times="wide"');
    const night = item({ id: "n:d#noite:z", kind: "meeting", title: "Show no galpão", start: "2026-11-26T22:00", end: "2026-11-27T02:00", allDay: false, source: null });
    const wide = renderToStaticMarkup(<AgendaList days={viewRange("agenda", "2026-11-25").days} items={[...items, night]} today="2026-11-25" h={h} s={s} />);
    expect(wide).toContain('class="kn-cal-agenda" data-times="wide"');
  });

  test("o cartão: um só ⤢, no canto, e o link da nota com a linha", () => {
    const html = renderToStaticMarkup(<HoverCard item={items[0]!} at={{ left: 0, top: 0, width: 300, height: 0 }} face={null} a={a} ctx={ctx} onExpand={() => {}} onEnter={() => {}} onLeave={() => {}} onClose={() => {}} />);
    expect(html.match(/kn-cal-expand/g)?.length).toBe(1);
    expect(html.match(/⤢/g)?.length).toBe(1);
    expect(html).toContain('data-note-link="Projeto X/Pendências.md"');
    expect(html).toContain("Projeto X / Pendências");
    expect(html).toContain("10 min antes");
  });

  test("em inglês, nada em português", () => {
    english();
    const html =
      renderToStaticMarkup(<TimeGrid days={week.days} items={items} today="2026-11-25" now={now} h={h} s={s} />) +
      renderToStaticMarkup(<HoverCard item={items[0]!} at={{ left: 0, top: 0, width: 300, height: 0 }} face={null} a={a} ctx={ctx} onExpand={() => {}} onEnter={() => {}} onLeave={() => {}} onClose={() => {}} />);
    for (const text of ["all day", "Meeting", "Open the note", "10 min before"]) expect(html).toContain(text);
    for (const text of ["Dia todo", "Reunião", "Abrir a nota"]) expect(html).not.toContain(text);
  });
});

describe("o item que passa da meia-noite (#533)", () => {
  const show = item({ id: "n:c#1:s", kind: "meeting", title: "Show no galpão", start: "2026-12-04T22:00", end: "2026-12-05T02:00", notify: "none", source: null });
  const cell = (html: string, d: string) => {
    const i = html.indexOf(`data-day="${d}"`);
    return html.slice(i, html.indexOf('data-day="', i + 10));
  };

  test("no Mês, fica só no dia em que começa, sem um \"22:00\" no dia seguinte", () => {
    const html = renderToStaticMarkup(<MonthGrid days={viewRange("month", "2026-12-04").days} anchor="2026-12-04" items={[show]} today="2026-12-04" h={h} s={s} onDay={() => {}} />);
    expect(cell(html, "2026-12-04")).toContain("Show no galpão");
    expect(cell(html, "2026-12-05")).not.toContain("Show no galpão");
  });

  test("na Agenda, o item sem fim das 23:45 não aparece de novo no dia seguinte", () => {
    const late = item({ id: "n:c#2:t", kind: "task", title: "Fechar o caixa", start: "2026-12-06T23:45", end: null, notify: "none", source: null });
    const html = renderToStaticMarkup(<AgendaList days={viewRange("agenda", "2026-12-04").days} items={[late]} today="2026-12-04" h={h} s={s} />);
    expect(html).toContain('data-day="2026-12-06"');
    expect(html).not.toContain('data-day="2026-12-07"');
  });
});

describe("criar no vazio (spec #34706, ponto 5)", () => {
  test("o rascunho aparece na coluna do dia, na hora marcada, com o horário", () => {
    const html = renderToStaticMarkup(<TimeGrid days={week.days} items={items} today="2026-11-25" now={now} h={h} s={s} draft={{ day: "2026-11-26", from: 9 * 60 + 30, to: 10 * 60 + 45 }} />);
    expect(html.match(/kn-cal-draft/g)?.length).toBe(1); // 1 h 15: não é curto
    // Dentro da coluna do dia 26, 9,5 h × 48 px do topo e 1,25 h de altura (menos a folga de 3 px).
    expect(html).toMatch(/data-day="2026-11-26"[^>]*>(?:(?!kn-cal-col).)*class="kn-cal-draft" style="top:456px;height:57px"/);
    expect(html).toContain("(sem título)");
    expect(html).toContain("09:30–10:45");
    expect(renderToStaticMarkup(<TimeGrid days={week.days} items={items} today="2026-11-25" now={now} h={h} s={s} />)).not.toContain("kn-cal-draft");
  });

  test("o rascunho entra lado a lado com o item do mesmo horário, sem cobri-lo (#35348)", () => {
    // No dia 25, o item das 10h às 11h e a pendência das 10h30: o rascunho das 10h às 11h ganha a coluna dele.
    const html = renderToStaticMarkup(<TimeGrid days={week.days} items={items} today="2026-11-25" now={now} h={h} s={s} draft={{ day: "2026-11-25", from: 10 * 60, to: 11 * 60 }} />);
    const draft = html.match(/class="kn-cal-draft[^"]*" style="([^"]*)"/)?.[1] ?? "";
    expect(draft).toContain("left:calc(");
    expect(draft).toContain("width:calc(");
    // As três caixas do grupo têm larguras de colunas, e nenhuma é a largura cheia.
    const day = html.slice(html.indexOf('class="kn-cal-col" data-day="2026-11-25"'), html.indexOf('class="kn-cal-col" data-day="2026-11-26"'));
    const lefts = [...day.matchAll(/left:calc\(([\d.]+)% \+ 3px\)/g)].map((m) => Number(m[1]));
    expect(lefts.length).toBe(3);
    expect(new Set(lefts).size).toBe(3);
    // Sem nada no horário, o rascunho fica na largura cheia, como antes.
    const alone = renderToStaticMarkup(<TimeGrid days={week.days} items={items} today="2026-11-25" now={now} h={h} s={s} draft={{ day: "2026-11-25", from: 14 * 60, to: 15 * 60 }} />);
    expect(alone).toMatch(/class="kn-cal-draft" style="top:672px;height:45px"/);
  });

  test("o rascunho em inglês", () => {
    english();
    const html = renderToStaticMarkup(<TimeGrid days={week.days} items={items} today="2026-11-25" now={now} h={h} s={s} draft={{ day: "2026-11-26", from: 0, to: 30 }} />);
    expect(html).toContain("(no title)");
    expect(html).toContain('aria-label="Stretch the start"');
    // Meia hora: o rascunho curto põe a hora na mesma linha do título.
    expect(html).toMatch(/class="kn-cal-draft kn-cal-draft-short"/);
    expect(html).not.toContain("sem título");
  });

  test("o dia do Mês que está criando fica marcado", () => {
    const month = viewRange("month", "2026-11-25");
    const html = renderToStaticMarkup(<MonthGrid days={month.days} anchor="2026-11-25" items={items} today="2026-11-25" h={h} s={s} onDay={() => {}} draftDay="2026-11-12" />);
    expect(html.match(/data-drafting/g)?.length).toBe(1);
    expect(html).toMatch(/data-day="2026-11-12"[^>]*data-drafting=""/);
  });

  test("o formulário abre à direita do rascunho, ou à esquerda quando não cabe, sem sair da tela", () => {
    const box = { width: 340, height: 400 };
    const area = { width: 1200, height: 800 };
    expect(placeNear({ left: 100, top: 200, width: 150, height: 48 }, box, area)).toEqual({ left: 258, top: 200 });
    // Na última coluna, vai para a esquerda.
    expect(placeNear({ left: 1000, top: 200, width: 150, height: 48 }, box, area)).toEqual({ left: 652, top: 200 });
    // Embaixo, sobe para caber; em cima, desce até a folga.
    expect(placeNear({ left: 100, top: 700, width: 150, height: 48 }, box, area)).toEqual({ left: 258, top: 392 });
    expect(placeNear({ left: 100, top: -300, width: 150, height: 48 }, box, area)).toEqual({ left: 258, top: 8 });
    // Sem lado livre (o Dia, ou a janela estreita): encosta na borda da direita e deixa o começo do rascunho à vista.
    expect(placeNear({ left: 20, top: 10, width: 300, height: 48 }, box, { width: 500, height: 800 }).left).toBe(152);
    expect(placeNear({ left: 60, top: 10, width: 900, height: 48 }, box, area).left).toBe(852);
    // Mais estreita que o formulário: não sai pela esquerda.
    expect(placeNear({ left: 20, top: 10, width: 300, height: 48 }, box, { width: 300, height: 800 }).left).toBe(8);
  });
});

describe("o + Novo: dia todo à vista (#531)", () => {
  const form = (time?: string, end?: string) => renderToStaticMarkup(<NewItem day="2026-11-25" time={time} end={end} projects={[]} onCancel={() => {}} onCreate={() => {}} />);
  test("sem hora, o Dia todo vem marcado e os campos de hora vazios ficam em branco", () => {
    const html = form();
    expect(html).toMatch(/<input type="checkbox" name="allDay" checked=""/);
    expect(html).toContain("Dia todo");
    // O React põe o name e o value no fim da tag.
    expect(html).toMatch(/<input type="time"[^>]*data-empty=""[^>]*name="time"/);
    expect(html).toMatch(/<input type="time"[^>]*data-empty="" disabled=""[^>]*name="end"/);
  });
  test("com a hora do vazio, o Dia todo vem desmarcado e os campos cheios", () => {
    const html = form("09:30", "10:00");
    expect(html).toMatch(/<input type="checkbox" name="allDay"\/?>/);
    expect(html).not.toMatch(/data-empty/);
    expect(html).toContain('value="09:30"');
  });
  test("em inglês", () => {
    english();
    expect(form()).toContain("All day");
    expect(form()).toContain("10 min before");
  });
  test("o aviso vem no + Novo, no padrão do tipo (régua 11.7)", () => {
    const html = form();
    // A Pendência, o tipo que o + Novo abre, não avisa; as cinco escolhas estão lá.
    expect(html).toMatch(/<select name="notify">.*<option value="none" selected="">não avisa<\/option>/);
    for (const n of ["atTime", "10m", "30m", "dayBefore"]) expect(html).toContain(`value="${n}"`);
  });
  test("desmarcar sugere a próxima hora cheia, até as 23:00", () => {
    expect(nextHour(new Date(2026, 10, 25, 9, 40))).toBe("10:00");
    expect(nextHour(new Date(2026, 10, 25, 0, 0))).toBe("01:00");
    expect(nextHour(new Date(2026, 10, 25, 23, 10))).toBe("23:00");
  });
});

test("lado a lado: as colunas dividem a largura, o item esticado soma as dele, e o dia estreito corta no +N", () => {
  expect(columnStyle(0, 1)).toEqual({ left: "calc(0% + 3px)", width: "calc(100% - 6px)" });
  expect(columnStyle(1, 3)).toEqual({ left: "calc(33.3333% + 3px)", width: "calc(33.3333% - 4px)" });
  expect(columnStyle(1, 3, 2)).toEqual({ left: "calc(33.3333% + 3px)", width: "calc(66.6667% - 6px)" });
  // Sem medida (o desenho no servidor), todas; um dia de 140 px leva 3; nunca menos de 2 (um à vista e o +N).
  expect(columnsThatFit(null)).toBe(Infinity);
  expect(columnsThatFit(140)).toBe(3);
  expect(columnsThatFit(40)).toBe(2);
});

describe("a fonte na memória", () => {
  test("lê o período, muda, avisa e dá E_CONFLICT num id que sumiu", async () => {
    const src = memorySource(items, { "Projeto X/Pendências.md": "# Pendências\n\n- [ ] Plano do jardim" });
    let calls = 0;
    const off = src.onChanged(() => calls++);
    const r = await src.items("2026-11-25", "2026-11-26");
    expect(r.items.map((i) => i.title)).toEqual(["Plano do jardim", "Regar as mudas"]);
    expect((await src.update({ id: items[0]!.id, notify: "30m" })).notify).toBe("30m");
    expect(calls).toBe(1);
    await expect(src.update({ id: "n:sumiu#1:z", notify: "none" })).rejects.toMatchObject({ code: "E_CONFLICT" });
    expect((await src.source(items[0]!.id))?.text).toContain("Plano do jardim");
    expect(await src.resolve("Pendências")).toBe("Projeto X/Pendências.md");
    off();
  });
});

test("o cartão de uma repetição com vezes feitas não mostra o ⏭ (#450)", () => {
  const w = parseWhen("Regar as plantas @ 2026-11-25 10:00 🔁 dia ⏭ 2026-11-26 ⏭️ 2026-11-27")!;
  const rep = item({ id: "n:a#3:z~2026-11-25", title: w.title, repeat: "daily", skip: w.skip });
  const agenda = renderToStaticMarkup(<AgendaList days={viewRange("agenda", "2026-11-25").days} items={[rep]} today="2026-11-25" h={h} s={s} />);
  expect(agenda).toContain("Regar as plantas");
  expect(agenda).not.toContain("⏭");
});

describe("o fim do + Novo depois da meia-noite (régua 11.8, T34781)", () => {
  test("o fim antes do começo é na madrugada seguinte; igual ao começo, não fecha", () => {
    expect(newEnd("2026-12-02", "22:00", "01:00")).toBe("2026-12-03T01:00");
    expect(newEnd("2026-12-02", "10:00", "11:30")).toBe("2026-12-02T11:30");
    expect(newEnd("2026-12-31", "23:00", "00:30")).toBe("2027-01-01T00:30");
    expect(newEnd("2026-12-02", "10:00", "10:00")).toBeNull();
    expect(newEnd("2026-12-02", "", "10:00")).toBeNull();
  });
});

describe("o hoje fixo dos roteiros (T35893)", () => {
  // Domingo, 29/11/2026, 23:59:30: perto da meia-noite, e no fim da semana.
  const real = new Date(2026, 10, 29, 23, 59, 30).getTime();
  test("sem ?day=, o relógio; com ?day=, o mesmo relógio naquele dia; com ?time=, naquela hora", () => {
    expect(nowOf(real, "")).toBe(real);
    expect(nowOf(real, "?section=calendar")).toBe(real);
    expect(new Date(nowOf(real, "?day=2026-12-02")).toString()).toBe(new Date(2026, 11, 2, 23, 59, 30).toString());
    expect(new Date(nowOf(real, "?day=2026-12-02&time=09:15")).toString()).toBe(new Date(2026, 11, 2, 9, 15, 30).toString());
    // O dia mal escrito é ignorado, e a hora sem o dia também.
    expect(nowOf(real, "?day=2026-12")).toBe(real);
    expect(nowOf(real, "?time=09:15")).toBe(real);
  });
  test("o hoje é o dia do nowOf, e o relógio que passa da meia-noite segue no dia fixo", () => {
    const next = real + 60_000; // 00:00:30 do dia seguinte, no relógio
    expect(todayOf(nowOf(next, "?day=2026-12-02"))).toBe("2026-12-02");
    expect(todayOf(next)).toBe("2026-11-30");
  });
  test("sem argumento, o hoje e o agora leem o ?day= e o ?time= da janela", () => {
    const g = globalThis as { location?: unknown };
    const had = "location" in g;
    const old = g.location;
    g.location = { search: "?section=calendar&day=2026-12-06&time=23:59" };
    try {
      expect(todayOf()).toBe("2026-12-06");
      const at = new Date(nowOf());
      expect([at.getDate(), at.getHours(), at.getMinutes()]).toEqual([6, 23, 59]);
    } finally {
      if (had) g.location = old;
      else delete g.location;
    }
  });
});

describe("o nome livre da Nota no + Novo (#517, T36556)", () => {
  test("o rodapé diz o nome que o main deu; sem ele, o do título", () => {
    expect(whereOf("note", "Projeto X", "Plano", "Projeto X/Plano 2.md")).toEqual({ key: "calendar.new.whereNote", path: "Projeto X/Plano 2.md" });
    expect(whereOf("note", "Projeto X", "Plano", null)).toEqual({ key: "calendar.new.whereNote", path: "Projeto X/Plano.md" });
    // O nome livre não vale para os outros tipos nem para o título vazio.
    expect(whereOf("task", "Projeto X", "Plano", "Projeto X/Plano 2.md").path).toBe("Projeto X/Pendências.md");
    expect(whereOf("note", "", " ", "Plano 2.md")).toEqual({ key: "calendar.new.whereNoteBlank" });
  });

  test("a resposta vale só para o mesmo projeto e o mesmo título", () => {
    expect(freeKey("Projeto X", "Plano ")).toBe(freeKey("Projeto X", "Plano"));
    expect(freeKey("Projeto X", "Plano")).not.toBe(freeKey("", "Plano"));
    expect(freeKey("Projeto X", "Plano")).not.toBe(freeKey("Projeto X", "Plano B"));
  });

  test("a fonte na memória conta as notas que já existem", async () => {
    const mem = memorySource([], { "Projeto X/Plano.md": "# Plano", "Projeto X/Plano 2.md": "# Plano" });
    expect(await mem.freeName("Projeto X", "Plano")).toBe("Projeto X/Plano 3.md");
    expect(await mem.freeName(null, "Plano")).toBe("Plano.md");
    expect(await mem.freeName("Projeto X", "Plano: Q1")).toBe("Projeto X/Plano Q1.md");
  });
});
