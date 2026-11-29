// O Calendário com 500 itens (T34789, spec #34706, régua 13.3): a leitura do main, a Semana, o Mês e a Agenda
// desenhados, e o arrastar (mover um item e ler de novo) ficam abaixo de um teto em ms. Roda no CI, com o `bun test`.
// Os tetos em ms são largos, porque a máquina do CI é mais lenta e divide a CPU, e só pegam o que trava de vez. O que
// cresce com o quadrado dos itens, quem pega é a razão: desenhar 500 itens custa uns 4× o que custam 125 (linear),
// e uma conta quadrática passa de 6×, em qualquer máquina. A tela de verdade, no WebKit, é o `calendar-carga-check`.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";

import { calendarService } from "../../src/bun/calendar.ts";
import { Vault } from "../../src/notes/vault.ts";
import type { CalendarItem } from "../../src/shared/calendar.ts";
import { calendar500, LOAD_ITEMS, LOAD_MONTH } from "../../test/helpers/calendar-500.ts";
import { tempDir } from "../../test/tmp.ts";
import { moveItem, viewRange } from "./model.ts";
import { AgendaList, type ItemHandlers, type ItemState, MonthGrid, TimeGrid } from "./views.tsx";

/**
 * O teto de cada medida, em ms: uns 5× o que o M1 Pro mede (a 1ª leitura ~15, a Semana ~10, o Mês ~30, a Agenda ~16, o
 * arrastar ~8). A leitura conta a 1ª volta, sem nada guardado; as outras, a melhor de 5.
 */
export const LOAD_CEILING_MS = { read: 150, week: 60, month: 150, agenda: 90, drag: 60 } as const;
/** O teto da razão entre desenhar 500 e 125 itens (as três vistas somadas): ~3,6 no M1 Pro; quadrático, ~7. */
export const LOAD_CEILING_RATIO = 5.5;

const h: ItemHandlers = { onEnter() {}, onLeave() {}, onPointerDown() {}, onOpen() {} };
const s: ItemState = { openId: null, dragId: null, pulseId: null, kiwiFace: "data:image/png;base64,AA==" };
const TODAY = `${LOAD_MONTH}-09`;
const NOW = Date.parse(`${TODAY}T12:00`);
const MONTH = viewRange("month", TODAY);

/** O melhor de 5 voltas, em ms, e o que a última devolveu. */
async function best<T>(run: () => T | Promise<T>): Promise<{ ms: number; value: T }> {
  let ms = Infinity;
  let value!: T;
  for (let i = 0; i < 5; i++) {
    const t0 = performance.now();
    value = await run();
    ms = Math.min(ms, performance.now() - t0);
  }
  return { ms, value };
}

let dir = "";
let vault: Vault;
let cal: ReturnType<typeof calendarService>;
let items: CalendarItem[] = [];
const report: string[] = [];

beforeAll(async () => {
  dir = tempDir("kiwinotes-calendar-500-");
  const root = path.join(dir, "Notas");
  for (const [rel, content] of Object.entries(calendar500())) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), content);
  }
  vault = new Vault({ root, debounceMs: 20, trash: async (abs) => rmSync(abs, { recursive: true }) });
  await vault.open();
  cal = calendarService(async () => ({ notes: vault, meetings: vault, liveSession: null, locale: "pt" }), () => TODAY);
});

afterAll(() => {
  vault?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
  if (process.env.KIWI_LOAD_REPORT === "1") console.log(report.join("\n"));
});

describe("o Calendário com 500 itens (régua 13.3)", () => {
  test("o main lê o mês inteiro, a 1ª vez", async () => {
    const t0 = performance.now();
    items = (await cal.items({ from: MONTH.from, to: MONTH.to })).items;
    const ms = performance.now() - t0;
    report.push(`1ª leitura do mês: ${ms.toFixed(1)} ms`);
    expect(items.length).toBe(LOAD_ITEMS);
    expect(ms).toBeLessThan(LOAD_CEILING_MS.read);
  });

  test("a Semana, o Mês e a Agenda desenhados", async () => {
    expect(items.length).toBe(LOAD_ITEMS);
    const week = viewRange("week", TODAY);
    const w = await best(() => renderToStaticMarkup(<TimeGrid days={week.days} items={items} today={TODAY} now={NOW} h={h} s={s} />));
    const m = await best(() => renderToStaticMarkup(<MonthGrid days={MONTH.days} anchor={TODAY} items={items} today={TODAY} h={h} s={s} onDay={() => {}} />));
    const agenda = viewRange("agenda", TODAY);
    const a = await best(() => renderToStaticMarkup(<AgendaList days={agenda.days} items={items} today={TODAY} h={h} s={s} />));
    report.push(`Semana: ${w.ms.toFixed(1)} ms · Mês: ${m.ms.toFixed(1)} ms · Agenda: ${a.ms.toFixed(1)} ms`);
    // Desenharam os itens de verdade: a Semana tem as 7 colunas, o Mês as células com o "+N", a Agenda os 14 dias.
    expect(w.value.match(/class="kn-cal-col"/g)?.length).toBe(7);
    expect((w.value.match(/data-id="/g)?.length ?? 0) > 50).toBe(true);
    expect(m.value).toContain("kn-cal-cell-more");
    expect(a.value.match(/kn-cal-agenda-day/g)?.length).toBe(14);
    const quarter = items.filter((_, i) => i % 4 === 0);
    const w4 = await best(() => renderToStaticMarkup(<TimeGrid days={week.days} items={quarter} today={TODAY} now={NOW} h={h} s={s} />));
    const m4 = await best(() => renderToStaticMarkup(<MonthGrid days={MONTH.days} anchor={TODAY} items={quarter} today={TODAY} h={h} s={s} onDay={() => {}} />));
    const a4 = await best(() => renderToStaticMarkup(<AgendaList days={agenda.days} items={quarter} today={TODAY} h={h} s={s} />));
    const ratio = (w.ms + m.ms + a.ms) / (w4.ms + m4.ms + a4.ms);
    report.push(`razão 500/125: ${ratio.toFixed(1)} (Semana ${(w.ms / w4.ms).toFixed(1)} · Mês ${(m.ms / m4.ms).toFixed(1)} · Agenda ${(a.ms / a4.ms).toFixed(1)})`);
    expect(ratio).toBeLessThan(LOAD_CEILING_RATIO);
    expect(w.ms).toBeLessThan(LOAD_CEILING_MS.week);
    expect(m.ms).toBeLessThan(LOAD_CEILING_MS.month);
    expect(a.ms).toBeLessThan(LOAD_CEILING_MS.agenda);
  });

  test("arrastar: mover um item uma hora e ler o mês de novo", async () => {
    let moved = 0;
    const { ms } = await best(async () => {
      // Um item diferente por volta, para cada uma gravar de verdade.
      const it = items.filter((i) => !i.allDay && i.kind === "task")[moved++]!;
      const to = moveItem(it, 60, 0)!;
      await cal.update({ id: it.id, start: to.start, end: to.end });
      return (await cal.items({ from: MONTH.from, to: MONTH.to })).items;
    });
    report.push(`arrastar e reler: ${ms.toFixed(1)} ms`);
    expect(ms).toBeLessThan(LOAD_CEILING_MS.drag);
  });
});
