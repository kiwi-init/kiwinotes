// O lado puro da aba Calendário (T32155, spec #32129): o período de cada vista, a posição dos itens na grade das horas
// (com as sobreposições lado a lado), e a conta do arrastar e do esticar em passos de 15 min. A tela (Calendar.tsx)
// só desenha o que sai daqui; os testes ficam em model.test.ts.

import { clock } from "./clock.ts";
import { addDays, CALENDAR_KINDS, CALENDAR_LIMITS, type CalendarItem, type CalendarKind, dayOf, dayTimeOf, lastDayOf, toMs } from "../../src/shared/calendar.ts";

// O Ano (T34785, régua 10.7) vem depois do Mês, como no Mac e no Google.
export const CALENDAR_VIEWS = ["day", "week", "month", "year", "agenda"] as const;
export type CalendarView = (typeof CALENDAR_VIEWS)[number];
export const isCalendarView = (v: unknown): v is CalendarView => (CALENDAR_VIEWS as readonly unknown[]).includes(v);

/** O passo do arrastar e do esticar, e a menor duração de um item. */
export const SNAP_MIN = 15;
/** O item sem fim ocupa meia hora na grade (o contrato: `end` null). */
export const DEFAULT_MIN = 30;
/** Quantos dias a Agenda mostra a partir do dia âncora. */
export const AGENDA_DAYS = 14;

const MIN = 60_000;
const DAY_MIN = 24 * 60;

/** O dia da semana de um `AAAA-MM-DD`, 0 = domingo. */
export function weekday(day: string): number {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, d, 12).getDay();
}

/** O 1º dia da semana do dia: a segunda, ou o que o sistema diz (`weekStart`, 0 é domingo; T34771, régua 7.3). */
export const weekStartOf = (day: string, start = clock().weekStart) => addDays(day, -((weekday(day) - start + 7) % 7));
/** A segunda-feira da semana do dia (a semana da Início, que não segue o sistema). */
export const mondayOf = (day: string) => weekStartOf(day, 1);

/** Os dias que uma vista mostra, do primeiro ao último, e o `to` (exclusivo) que vai ao `calendar.items`. */
export function viewRange(view: CalendarView, anchor: string): { days: string[]; from: string; to: string } {
  let from: string;
  let n: number;
  if (view === "day") [from, n] = [anchor, 1];
  else if (view === "week") [from, n] = [weekStartOf(anchor), 7];
  else if (view === "agenda") [from, n] = [anchor, AGENDA_DAYS];
  else if (view === "year") {
    // O Ano (T34785): de 1º de janeiro a 31 de dezembro, sem bordas (cada mês em miniatura só mostra os dias dele).
    const y = Number(anchor.slice(0, 4));
    from = `${anchor.slice(0, 4)}-01-01`;
    n = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 366 : 365;
  } else {
    // O Mês: 6 semanas a partir do dia que abre a semana do dia 1 (as bordas dos meses vizinhos aparecem).
    from = weekStartOf(`${anchor.slice(0, 7)}-01`);
    n = 42;
  }
  const days = Array.from({ length: n }, (_, i) => addDays(from, i));
  return { days, from, to: addDays(from, n) };
}

/**
 * O dia que o "+ Novo" sugere: no Dia, o dia à vista; hoje, se ele está no período à vista;
 * senão, o 1º dia do período. No Mês, o período é o mês, não a grade: as bordas cinza dos
 * meses vizinhos não contam (#491).
 */
export function newItemDay(view: CalendarView, anchor: string, today: string): string {
  if (view === "day") return anchor;
  if (view === "month") {
    const first = `${anchor.slice(0, 7)}-01`;
    return today.slice(0, 7) === anchor.slice(0, 7) ? today : first;
  }
  const { from, to } = viewRange(view, anchor);
  return today >= from && today < to ? today : from;
}

/** O próximo período (‹ ›): um dia, uma semana, um mês, ou a Agenda inteira. */
export function stepAnchor(view: CalendarView, anchor: string, dir: 1 | -1): string {
  if (view === "day") return addDays(anchor, dir);
  if (view === "week") return addDays(anchor, 7 * dir);
  if (view === "agenda") return addDays(anchor, AGENDA_DAYS * dir);
  if (view === "year") {
    // O mesmo dia no ano vizinho; o 29 de fevereiro vira o 28.
    const [y, m, d] = anchor.split("-").map(Number) as [number, number, number];
    const last = new Date(y + dir, m, 0).getDate();
    return dayOf(new Date(y + dir, m - 1, Math.min(d, last), 12).getTime());
  }
  const [y, m] = anchor.split("-").map(Number) as [number, number];
  return dayOf(new Date(y, m - 1 + dir, 1, 12).getTime());
}

/**
 * As marcas do Ano (T34785, régua 10.7): para cada dia de `from` a `to` (exclusivo) com algum item, os tipos que ele tem,
 * na ordem dos tipos, e quantos itens. O item de vários dias marca cada dia dele; o que passa da meia-noite, os dois.
 */
export function dayMarks(items: readonly CalendarItem[], from: string, to: string): Map<string, { kinds: CalendarKind[]; count: number }> {
  const seen = new Map<string, { kinds: Set<CalendarKind>; count: number }>();
  for (const it of items) {
    const { start, end } = spanOf(it);
    for (let d = dayOf(start) < from ? from : dayOf(start); d < to && toMs(d) < end; d = addDays(d, 1)) {
      const m = seen.get(d) ?? { kinds: new Set<CalendarKind>(), count: 0 };
      m.kinds.add(it.kind);
      m.count++;
      seen.set(d, m);
    }
  }
  return new Map([...seen].map(([d, m]) => [d, { kinds: CALENDAR_KINDS.filter((k) => m.kinds.has(k)), count: m.count }]));
}

/**
 * Começo e fim do item em ms; o sem fim dura `DEFAULT_MIN`, o de dia todo vai da meia-noite à meia-noite (do último dia,
 * no de vários dias, T34781).
 */
export function spanOf(item: Pick<CalendarItem, "start" | "end" | "allDay">): { start: number; end: number } {
  if (item.allDay) {
    const start = toMs(item.start.slice(0, 10));
    return { start, end: toMs(addDays(lastDayOf(item), 1)) };
  }
  const start = toMs(item.start);
  const end = item.end ? toMs(item.end) : start + DEFAULT_MIN * MIN;
  return { start, end: Math.max(end, start + SNAP_MIN * MIN) };
}

/** Se o item aparece no dia (o que passa da meia-noite aparece nos dois). */
export function onDay(item: Pick<CalendarItem, "start" | "end" | "allDay">, day: string): boolean {
  // O item com hora e sem fim é um momento: os 30 min padrão de um das 23:45 não o levam ao dia seguinte (#533).
  if (!item.allDay && !item.end) return item.start.slice(0, 10) === day;
  const { start, end } = spanOf(item);
  return start < toMs(addDays(day, 1)) && end > toMs(day);
}

/** Um item na grade de um dia: o começo e o fim em minutos desde a meia-noite (cortados no dia), e onde ele fica. */
export interface Placed {
  item: CalendarItem;
  top: number;
  bottom: number;
  /** A coluna do item no grupo dele, a contar da esquerda. */
  col: number;
  /** Quantas colunas o grupo tem: a largura do dia se divide por elas. 1 é a largura cheia. */
  cols: number;
  /** Quantas colunas o item ocupa: ele se estica para a direita enquanto nada do grupo cruza com ele ali. */
  span: number;
  /** O grupo de sobreposição (os que se cruzam, direto ou em cadeia), contado na ordem do dia. */
  group: number;
}

/**
 * Os itens com hora de um dia, na grade. Os que se cruzam ficam lado a lado, dividindo a largura do dia, como no Teams
 * e no Google Agenda (ponto 9 do spec #34706): cada grupo de sobreposição (A cruza B, B cruza C) tem as colunas dele, e
 * cada item fica na primeira coluna livre na hora em que começa. O que não cruza com nada tem a largura cheia.
 */
export function layoutDay(items: CalendarItem[], day: string): Placed[] {
  const d0 = toMs(day);
  const timed: Placed[] = items
    .filter((i) => !i.allDay && onDay(i, day))
    .map((item) => {
      const { start, end } = spanOf(item);
      return { item, top: Math.max(0, (start - d0) / MIN), bottom: Math.min(DAY_MIN, (end - d0) / MIN), col: 0, cols: 1, span: 1, group: 0 };
    })
    .sort((a, b) => a.top - b.top || b.bottom - a.bottom || a.item.id.localeCompare(b.item.id));
  let group: Placed[] = [];
  let groupEnd = -1;
  let n = 0;
  const ends: number[] = [];
  const close = () => {
    const cols = Math.max(1, ...group.map((p) => p.col + 1));
    for (const p of group) {
      p.cols = cols;
      // Estica para a direita pelas colunas onde nada do grupo cruza com ele.
      while (p.col + p.span < cols && !group.some((q) => q.col === p.col + p.span && q.top < p.bottom && q.bottom > p.top)) p.span++;
    }
    group = [];
    ends.length = 0;
    n++;
  };
  for (const p of timed) {
    if (p.top >= groupEnd && group.length) close();
    let col = ends.findIndex((e) => e <= p.top);
    if (col < 0) col = ends.length;
    ends[col] = p.bottom;
    p.col = col;
    p.group = n;
    group.push(p);
    groupEnd = Math.max(groupEnd, p.bottom);
  }
  if (group.length) close();
  return timed;
}

/** O "+N" de um grupo que não cabe: a faixa de horas dos itens escondidos, na última coluna à vista. */
export interface MoreRun {
  top: number;
  bottom: number;
  col: number;
  cols: number;
  items: CalendarItem[];
}

/**
 * Quando o dia é estreito demais para as colunas de um grupo (`max` é quantas cabem), as primeiras `max - 1` ficam à
 * vista e a última vira um "+N" para cada faixa de horas que tem item escondido. O grupo que cabe não muda.
 */
export function fitColumns(placed: Placed[], max: number): { shown: Placed[]; more: MoreRun[] } {
  const fit = Math.max(2, Math.floor(max));
  const shown: Placed[] = [];
  const more: MoreRun[] = [];
  const hidden = new Map<number, Placed[]>();
  for (const p of placed) {
    if (p.cols <= fit) {
      shown.push(p);
      continue;
    }
    const keep = fit - 1;
    if (p.col < keep) shown.push({ ...p, cols: fit, span: Math.min(p.span, keep - p.col) });
    else hidden.set(p.group, [...(hidden.get(p.group) ?? []), p]);
  }
  for (const list of hidden.values()) {
    let run: MoreRun | null = null;
    for (const p of [...list].sort((a, b) => a.top - b.top)) {
      if (run && p.top < run.bottom) {
        run.bottom = Math.max(run.bottom, p.bottom);
        run.items.push(p.item);
      } else {
        run = { top: p.top, bottom: p.bottom, col: fit - 1, cols: fit, items: [p.item] };
        more.push(run);
      }
    }
  }
  return { shown, more };
}

/** Quantas linhas a faixa do dia todo mostra em cada dia, com o "+N" contado como uma (10.8 do spec #34706). */
export const ALLDAY_MAX = 3;

/**
 * A faixa do dia todo com teto: até `max` itens, todos à vista; mais que isso, os `max - 1` primeiros e um "+N" com o
 * resto, para a faixa não empurrar a grade das horas para baixo (10.8). Aberta (`open`), mostra todos.
 */
export function allDayFit<T>(list: T[], open: boolean, max = ALLDAY_MAX): { shown: T[]; hidden: number } {
  if (open || list.length <= max) return { shown: list, hidden: 0 };
  return { shown: list.slice(0, max - 1), hidden: list.length - (max - 1) };
}

/**
 * O teto da faixa do dia todo (10.8) com as barras de vários dias (T34781): fechada, cada dia mostra até `max` linhas,
 * contando as linhas de barra e os itens de um dia. Quando um dia passa do teto, as linhas de barra além de `max - 1`
 * dobram no "+N" (o mesmo que abre a faixa inteira); o número de linhas de barra é o mesmo em todos os dias, para elas
 * seguirem alinhadas. Sem barra, é o `allDayFit` de sempre.
 */
export function stripFit<T>(
  pieces: readonly (readonly (BarPiece | null)[])[],
  lanes: number,
  chips: readonly (readonly T[])[],
  open: boolean,
  max = ALLDAY_MAX,
): { lanes: number; days: { chips: T[]; hidden: number }[]; folds: boolean } {
  const over = chips.some((list) => lanes + list.length > max);
  const shownLanes = open || !over ? lanes : Math.min(lanes, max - 1);
  const days = chips.map((list, k) => {
    if (open) return { chips: [...list], hidden: 0 };
    const hiddenBars = (pieces[k] ?? []).slice(shownLanes).filter(Boolean).length;
    const avail = max - shownLanes;
    if (!hiddenBars && list.length <= avail) return { chips: [...list], hidden: 0 };
    const room = Math.max(0, avail - 1);
    return { chips: list.slice(0, room), hidden: hiddenBars + Math.max(0, list.length - room) };
  });
  // O "Mostrar menos" aparece com a faixa aberta quando, fechada, algum dia dobraria.
  const folds = open ? stripFit(pieces, lanes, chips, false, max).days.some((d) => d.hidden > 0) : days.some((d) => d.hidden > 0);
  return { lanes: shownLanes, days, folds };
}

/**
 * O item de vários dias que vira uma barra na Semana e no Mês (régua 10.4, T34781): o dia todo de mais de um dia, e o
 * com hora de 24 h ou mais. O que só passa da meia-noite (22:00–02:00) segue em pedaços na grade, como no Google.
 */
export function isBar(item: Pick<CalendarItem, "start" | "end" | "allDay">): boolean {
  if (item.allDay) return lastDayOf(item) > item.start.slice(0, 10);
  const { start, end } = spanOf(item);
  return end - start >= DAY_MIN * MIN;
}

/** Um pedaço de uma barra num dia: `first`/`last` dizem se a barra começa ou acaba ali; `head` leva o título. */
export interface BarPiece {
  item: CalendarItem;
  first: boolean;
  last: boolean;
  head: boolean;
}

/**
 * As barras de vários dias de uma faixa de dias (a semana do Mês, ou os dias da Semana): cada uma numa linha (`lane`),
 * a mesma em todos os dias dela, a primeira livre na ordem do começo (a mais longa antes). `pieces[d][lane]` é o pedaço
 * no dia `d`, ou `null` (o espaço vazio, para as linhas não pularem).
 */
export function barLanes(items: readonly CalendarItem[], days: readonly string[]): { lanes: number; pieces: (BarPiece | null)[][] } {
  const first = days[0]!;
  const last = days[days.length - 1]!;
  const bars = items
    .filter((i) => isBar(i) && i.start.slice(0, 10) <= last && lastDayOf(i) >= first)
    .sort((a, b) => a.start.localeCompare(b.start) || lastDayOf(b).localeCompare(lastDayOf(a)) || a.id.localeCompare(b.id));
  const pieces: (BarPiece | null)[][] = days.map(() => []);
  let lanes = 0;
  for (const item of bars) {
    const a = item.start.slice(0, 10);
    const z = lastDayOf(item);
    const cols = days.map((d, k) => (d >= a && d <= z ? k : -1)).filter((k) => k >= 0);
    let lane = 0;
    while (cols.some((k) => pieces[k]![lane])) lane++;
    lanes = Math.max(lanes, lane + 1);
    for (const k of cols) pieces[k]![lane] = { item, first: days[k] === a, last: days[k] === z, head: k === cols[0] };
  }
  for (const p of pieces) for (let l = 0; l < lanes; l++) p[l] ??= null;
  return { lanes, pieces };
}

/** Os itens de dia todo de um dia, e os de cada dia na ordem da Agenda e do Mês (dia todo primeiro, depois a hora). */
export function itemsOfDay(items: CalendarItem[], day: string): CalendarItem[] {
  return items
    .filter((i) => onDay(i, day))
    .sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start.localeCompare(b.start) || a.title.localeCompare(b.title));
}

const snap = (min: number) => Math.round(min / SNAP_MIN) * SNAP_MIN;

/**
 * Arrastar: o item vai `deltaMin` minutos (em passos de 15) e `deltaDays` dias; a duração não muda. Devolve o
 * `start`/`end` do `calendar.update`, ou `null` se nada mudou.
 */
export function moveItem(item: CalendarItem, deltaMin: number, deltaDays: number): { start: string; end: string | null } | null {
  const dm = snap(deltaMin);
  if (!dm && !deltaDays) return null;
  if (item.allDay) {
    if (!deltaDays) return null;
    // O de vários dias leva o último dia junto (T34781).
    const last = lastDayOf(item);
    const first = item.start.slice(0, 10);
    return { start: addDays(first, deltaDays), end: last > first ? addDays(last, deltaDays) : null };
  }
  const shift = (v: string) => {
    const [day, time] = v.split("T") as [string, string];
    return dayTimeOf(toMs(`${addDays(day, deltaDays)}T${time}`) + dm * MIN);
  };
  return { start: shift(item.start), end: item.end ? shift(item.end) : null };
}

/**
 * Para onde o arrastar leva o item: o mesmo tanto (`shift`, em minutos e dias), ou para a outra faixa da grade (2.7,
 * T34765): da faixa do dia todo para as horas (`timed`, no minuto sob o ponteiro) ou das horas para o dia todo (`allDay`).
 */
export type MoveTo =
  | { kind: "shift"; dm: number; dd: number }
  | { kind: "allDay"; day: string }
  | { kind: "timed"; day: string; minute: number };

/** A duração de um item de dia todo que vira item com hora: uma hora, como no Google Agenda. */
export const TIMED_DEFAULT_MIN = 60;

/**
 * O `start`/`end`/`allDay` do `calendar.update` para um `MoveTo`, ou `null` se nada muda. O item de dia todo que vai às
 * horas começa no minuto (em passos de 15) e dura uma hora; o item com hora que vai ao dia todo fica só com o dia.
 */
export function movePatch(item: CalendarItem, to: MoveTo): { start: string; end: string | null; allDay?: boolean } | null {
  if (to.kind === "shift") return moveItem(item, to.dm, to.dd);
  if (to.kind === "allDay") {
    if (item.allDay) return moveItem(item, 0, Math.round((toMs(to.day) - toMs(item.start.slice(0, 10))) / 86_400_000));
    return { start: to.day, end: null, allDay: true };
  }
  if (!item.allDay) return null;
  const minute = Math.min(24 * 60 - SNAP_MIN, Math.max(0, Math.floor(to.minute / SNAP_MIN) * SNAP_MIN));
  const hm = (n: number) => String(n).padStart(2, "0");
  const start = `${to.day}T${hm(Math.floor(minute / 60))}:${hm(minute % 60)}`;
  return { start, end: dayTimeOf(toMs(start) + TIMED_DEFAULT_MIN * MIN), allDay: false };
}

/** As setas: para onde o foco anda (1.7) e para onde o ⌥ + seta leva o item (1.8). */
export type ArrowDir = "up" | "down" | "left" | "right";
export const ARROW_DIRS: Readonly<Record<string, ArrowDir>> = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };

/**
 * O ⌥ + seta (1.8): 15 min na vertical e um dia na horizontal. No Mês, a vertical é uma semana (a linha de cima ou de
 * baixo); o item de dia todo não tem hora, e a vertical da grade das horas não o mexe (`null`).
 */
export function nudgeOf(item: Pick<CalendarItem, "allDay">, dir: ArrowDir, view: CalendarView): { dm: number; dd: number } | null {
  const sign = dir === "up" || dir === "left" ? -1 : 1;
  if (dir === "left" || dir === "right") return { dm: 0, dd: sign };
  if (view === "month") return { dm: 0, dd: 7 * sign };
  if (view === "agenda") return { dm: 0, dd: sign };
  return item.allDay ? null : { dm: SNAP_MIN * sign, dd: 0 };
}

/** A caixa de um item na tela. */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * O item mais perto na direção da seta (1.7), entre as caixas dos itens à vista; `-1` quando não há nenhum. Conta o
 * centro de cada um, só os que estão para aquele lado. Na vertical, o desvio para o lado pesa o dobro: a seta fica na
 * coluna do dia quando há um item embaixo. Na horizontal, a distância pesa o quádruplo: → vai ao dia seguinte, mesmo
 * que um item dois dias adiante esteja mais perto na altura.
 */
export function nearestBox(from: Box, boxes: readonly Box[], dir: ArrowDir): number {
  const cx = from.x + from.width / 2;
  const cy = from.y + from.height / 2;
  let best = -1;
  let bestCost = Infinity;
  boxes.forEach((b, i) => {
    const dx = b.x + b.width / 2 - cx;
    const dy = b.y + b.height / 2 - cy;
    const along = dir === "up" ? -dy : dir === "down" ? dy : dir === "left" ? -dx : dx;
    const across = dir === "up" || dir === "down" ? Math.abs(dx) : Math.abs(dy);
    if (along < 1) return;
    const cost = dir === "up" || dir === "down" ? along + 2 * across : 4 * along + across;
    if (cost < bestCost) {
      bestCost = cost;
      best = i;
    }
  });
  return best;
}

/**
 * O "Adiar" (o cartão e o painel largo): o item vai para o dia seguinte, na mesma hora. Numa vez de repetição, só aquela
 * vez anda (`only`, #485); sem isso, o `calendar.update` mudava o começo da série inteira (#530).
 */
export function snoozePatch(item: CalendarItem): { start: string; end: string | null; only?: true } | null {
  const m = moveItem(item, 0, 1);
  if (!m) return null;
  return item.repeat ? { ...m, only: true } : m;
}

/** A série de um item: o id sem o `~AAAA-MM-DD` da vez (as vezes de uma repetição dividem a série). */
export const seriesOf = (id: string) => id.replace(/~\d{4}-\d{2}-\d{2}$/, "");

/**
 * As Ligações da mesma nota: os outros itens dela, uma linha por série. As vezes de uma repetição no período à vista
 * não se repetem, e a série do próprio item não entra (#532).
 */
export function sameNote(item: CalendarItem, items: CalendarItem[]): CalendarItem[] {
  if (!item.source) return [];
  const seen = new Set([seriesOf(item.id)]);
  return items.filter((i) => {
    if (i.source?.path !== item.source!.path || seen.has(seriesOf(i.id))) return false;
    seen.add(seriesOf(i.id));
    return true;
  });
}

/**
 * Esticar a borda de baixo: o fim vai `deltaMin` minutos (em passos de 15), com 15 min de duração no mínimo e
 * `spanDays` (62 dias, T34781) no máximo, o teto do `calendar.update` (#480): passou disso, o esticar para no teto, na
 * prévia e ao soltar.
 */
export function resizeItem(item: CalendarItem, deltaMin: number): { end: string } | null {
  if (item.allDay) return null;
  const { start, end } = spanOf(item);
  const next = Math.min(start + CALENDAR_LIMITS.spanDays * 24 * 60 * MIN, Math.max(start + SNAP_MIN * MIN, end + snap(deltaMin) * MIN));
  return next === end && item.end ? null : { end: dayTimeOf(next) };
}

/** Os minutos do agora desde a meia-noite, se `day` é hoje; `null` em outro dia. */
export function nowMinutes(day: string, now: number): number | null {
  return dayOf(now) === day ? (now - toMs(day)) / MIN : null;
}

/** A linha 1-based da nota de onde o item veio (o `source.line` do contrato é 0-based). */
export const noteLine = (item: Pick<CalendarItem, "source">): number | undefined =>
  item.source?.line == null ? undefined : item.source.line + 1;

/** A largura do painel do Kiwi ao lado da grade (o `--cal-side` do `kiwi-panel.css`) e a folga entre os dois. */
export const KIWI_SIDE_PX = 288;
export const SIDE_GAP_PX = 14;
/** A grade nunca fica mais estreita que isto por causa do painel do Kiwi: a Semana com 7 colunas de uns 72 px e as horas. */
export const GRID_MIN_PX = 560;

/**
 * Cabe o painel do Kiwi ao lado da grade (9.4 do spec #34706)? Só quando a grade ainda fica com `GRID_MIN_PX`. Senão,
 * como no Google Agenda e no Teams, o painel recolhe: a grade fica com o corpo todo, e o botão do Kiwi abre o painel
 * por cima dela.
 */
export const kiwiSideFits = (bodyWidth: number): boolean => bodyWidth >= KIWI_SIDE_PX + SIDE_GAP_PX + GRID_MIN_PX;

/**
 * Esticar a borda de cima (spec #34706, ponto 5): o começo vai `deltaMin` minutos (em passos de 15) e o fim fica onde
 * está, com 15 min de duração no mínimo e `spanDays` (62 dias) no máximo, como a borda de baixo.
 */
export function resizeTop(item: CalendarItem, deltaMin: number): { start: string; end: string } | null {
  if (item.allDay) return null;
  const { start, end } = spanOf(item);
  const next = Math.max(end - CALENDAR_LIMITS.spanDays * 24 * 60 * MIN, Math.min(end - SNAP_MIN * MIN, start + snap(deltaMin) * MIN));
  return next === start ? null : { start: dayTimeOf(next), end: dayTimeOf(end) };
}

/**
 * O horário que o clique ou o arrastar no vazio marca (spec #34706, ponto 5), em minutos desde a meia-noite. O clique
 * abre meia hora a partir do quarto de hora de cima; o arrastar vai do quarto de hora onde começou até o quarto de hora
 * onde está, para cima ou para baixo, com 15 min no mínimo, sem sair do dia.
 */
export function slotSpan(fromMin: number, toMin: number, dragged: boolean): { from: number; to: number } {
  const clamp = (m: number) => Math.max(0, Math.min(DAY_MIN, m));
  const down = (m: number) => Math.floor(clamp(m) / SNAP_MIN) * SNAP_MIN;
  if (!dragged) {
    const from = Math.min(DAY_MIN - SNAP_MIN, down(fromMin));
    return { from, to: Math.min(DAY_MIN, from + DEFAULT_MIN) };
  }
  const lo = Math.min(DAY_MIN - SNAP_MIN, down(Math.min(fromMin, toMin)));
  const hi = Math.ceil(clamp(Math.max(fromMin, toMin)) / SNAP_MIN) * SNAP_MIN;
  return { from: lo, to: Math.min(DAY_MIN, Math.max(lo + SNAP_MIN, hi)) };
}

/** Os minutos como "HH:MM" para os campos de hora; o fim do dia (24:00) vira 23:59, o último que o campo aceita. */
export function clockOf(min: number): string {
  if (min >= DAY_MIN) return "23:59";
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}

/** A grade nunca fica mais estreita que isto ao lado do painel largo: a Semana com 6 dias de uns 40 px e as horas. */
export const GRID_WIDE_MIN_PX = 300;

/**
 * Com o painel largo aberto, a grade cede o lugar dele (o ponto 1) enquanto ainda fica com `GRID_WIDE_MIN_PX`. Numa
 * janela mais estreita, o painel largo fica por cima da grade, e ela não encolhe (T35144): a 900 px, ela ficava com
 * uns 113 px e as cabeças da Semana se sobrepunham. `wide` é a largura do painel largo.
 */
export const wideCoversGrid = (bodyWidth: number, wide: number): boolean => bodyWidth - Math.min(wide, bodyWidth) - SIDE_GAP_PX < GRID_WIDE_MIN_PX;

/** O espaço mínimo da barra "Peça ao Kiwi" na linha de cima: abaixo disso, ela desce para uma linha só dela. */
export const ASK_MIN_PX = 220;

/**
 * A barra de cima cabe numa linha só (T35144)? `width` é a largura dela, `used` o que o título, as setas, as vistas e o
 * "+ Novo" ocupam, com as folgas. Sem caber, a barra "Peça ao Kiwi" desce para uma linha só dela, e o resto quebra
 * na linha, em vez de cobrir as vistas e cortar o "+ Novo" (a 760 px).
 */
export const toolFits = (width: number, used: number): boolean => width - used >= ASK_MIN_PX;
