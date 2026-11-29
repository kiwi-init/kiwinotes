// As datas da aba Calendário na língua do app (T32155): o título do período, a cabeça de cada dia e a hora dos itens.

import { CALENDAR_REPEATS, type CalendarItem, lastDayOf, type CalendarRepeat, type CalendarRepeatPreset, repeatRule } from "../../src/shared/calendar.ts";
import type { Params, TextKey } from "../../src/shared/i18n/index.ts";
import { appLocale } from "../src/i18n.ts";
import { clock, timeText } from "./clock.ts";
import type { CalendarView } from "./model.ts";

type Locale = "pt" | "en";
const tag = (l: Locale) => (l === "pt" ? "pt-BR" : "en-US");
const at = (day: string) => {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, d, 12);
};
/** Sem o ponto do "nov." e com a primeira maiúscula onde abre a frase. */
const clean = (s: string) => s.replace(/\./g, "");
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const fmt = (l: Locale, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(tag(l), o);

/** "23 – 29 nov", "26 nov – 2 dez", "Novembro de 2026", "Quinta, 26 de novembro". */
export function periodTitle(view: CalendarView, days: string[], anchor: string, l: Locale): string {
  if (view === "month") return cap(fmt(l, { month: "long", year: "numeric" }).format(at(anchor)));
  if (view === "year") return anchor.slice(0, 4);
  if (view === "day") return cap(fmt(l, { weekday: "long", day: "numeric", month: "long" }).format(at(anchor)));
  const a = at(days[0]!);
  const b = at(days[days.length - 1]!);
  const dm = fmt(l, { day: "numeric", month: "short" });
  if (a.getMonth() === b.getMonth()) {
    const month = clean(fmt(l, { month: "short" }).format(b));
    return l === "pt" ? `${a.getDate()} – ${b.getDate()} ${month}` : `${cap(month)} ${a.getDate()} – ${b.getDate()}`;
  }
  return `${clean(dm.format(a))} – ${clean(dm.format(b))}`;
}

/** A cabeça de um dia: "Seg" e 23. */
export function dayHead(day: string, l: Locale): { weekday: string; n: number } {
  return { weekday: cap(clean(fmt(l, { weekday: "short" }).format(at(day)))), n: Number(day.slice(8)) };
}

/** As iniciais dos dias ("S", "T", "Q"…; "M", "T", "W"…), na ordem da semana do sistema: a cabeça de cada mês do Ano (T34785). */
export const weekdayLetters = (l: Locale, start = clock().weekStart) =>
  Array.from({ length: 7 }, (_, i) => cap(fmt(l, { weekday: "narrow" }).format(at(`2026-11-${String(22 + ((start + i) % 7)).padStart(2, "0")}`))));

/** O nome do mês de um `AAAA-MM`: "Novembro", "November" (a cabeça de cada mês do Ano). */
export const monthName = (ym: string, l: Locale) => cap(fmt(l, { month: "long" }).format(at(`${ym}-01`)));

/** O dia por extenso, para o nome lido de um dia do Ano: "sábado, 28 de novembro". */
export const longDay = (day: string, l: Locale) => fmt(l, { weekday: "long", day: "numeric", month: "long" }).format(at(day));

/** Os nomes curtos dos dias, a partir do que abre a semana no sistema (a cabeça do Mês e os dias da repetição; T34771). */
export const weekdayNames = (l: Locale, start = clock().weekStart) =>
  Array.from({ length: 7 }, (_, i) => dayHead(`2026-11-${String(22 + ((start + i) % 7)).padStart(2, "0")}`, l).weekday);

/** A hora de um `start`/`end`, como o sistema mostra (12 h ou 24 h; T34771, régua 7.2). */
const hm = (v: string) => timeText(v.slice(11, 16), appLocale().locale);

/** Quantos dias depois do começo o fim cai (0 no mesmo dia; 1 em 22:00–02:00 ou no item de 24 h, 11:00–11:00). */
export const daysLater = (item: Pick<CalendarItem, "start" | "end">) =>
  item.end ? Math.round((Date.parse(`${item.end.slice(0, 10)}T12:00`) - Date.parse(`${item.start.slice(0, 10)}T12:00`)) / 86_400_000) : 0;

/**
 * "10:00–11:00", "10:00", ou o "dia todo" que a tela passa. Quando o fim cai noutro dia, o `nextDay` que a tela passa
 * ("(+1 dia)") vem depois, senão o item de 24 h parecia ter duração zero (#480); dois dias ou mais (T34781), o
 * `nextDays(n)` ("(+2 dias)").
 */
export function timeRange(item: Pick<CalendarItem, "start" | "end" | "allDay">, allDay: string, nextDay: string, nextDays?: (n: number) => string): string {
  if (item.allDay) return allDay;
  if (!item.end) return hm(item.start);
  const n = daysLater(item);
  const after = n <= 0 ? "" : n === 1 || !nextDays ? ` ${nextDay}` : ` ${nextDays(n)}`;
  return `${hm(item.start)}–${hm(item.end)}${after}`;
}

/**
 * "Qui, 26 nov · 10:00–11:00", "Sex, 27 nov · 11:00–11:00 (+1 dia)", ou, no dia todo de vários dias (T34781),
 * "Ter, 1 dez – Qui, 3 dez · dia todo"; com `year` (a busca, T34778), "Qua, 10 de mai de 2028 · dia todo".
 */
export function whenLine(item: Pick<CalendarItem, "start" | "end" | "allDay">, l: Locale, allDay: string, nextDay: string, nextDays?: (n: number) => string, year = false): string {
  const dayOf = (d: string) => cap(clean(fmt(l, { weekday: "short", day: "numeric", month: "short", ...(year ? { year: "numeric" as const } : {}) }).format(at(d))));
  const first = item.start.slice(0, 10);
  const last = item.allDay ? lastDayOf(item) : first;
  const days = last > first ? `${dayOf(first)} – ${dayOf(last)}` : dayOf(first);
  return `${days} · ${timeRange(item, allDay, nextDay, nextDays)}`;
}

/** A cabeça de um dia na Agenda: "Quinta, 26 de novembro". */
export const agendaHead = (day: string, l: Locale) => cap(fmt(l, { weekday: "long", day: "numeric", month: "long" }).format(at(day)));

/** Os dias da semana numa lista: "seg, qua e sex", "Mon, Wed and Fri" (0 = domingo). */
function weekdayList(days: readonly number[], l: Locale, and: string): string {
  const names = days.map((d) => clean(fmt(l, { weekday: "short" }).format(at(`2026-11-${String(22 + d).padStart(2, "0")}`))));
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} ${and} ${names[names.length - 1]}` : (names[0] ?? "");
}

/** "26 nov 2026": o dia do fim de uma repetição. */
const shortDate = (day: string, l: Locale) => clean(fmt(l, { day: "numeric", month: "short", year: "numeric" }).format(at(day)));

/**
 * Como a tela diz uma repetição (T34775): "toda semana", "nos dias úteis", "a cada 2 semanas, seg e qua, até 31 dez
 * 2026", "every 3 days, 10 times". `t` é o tradutor da tela.
 */
export function repeatLabel(rep: CalendarRepeat, l: Locale, t: (key: TextKey, params?: Params) => string): string {
  if ((CALENDAR_REPEATS as readonly string[]).includes(rep)) return t(`calendar.repeat.${rep as CalendarRepeatPreset}`);
  const r = repeatRule(rep);
  if (!r) return rep;
  const parts = [t(`calendar.repeat.every.${r.unit}`, { n: r.every })];
  if (r.days.length) parts.push(weekdayList(r.days, l, t("calendar.repeat.and")));
  if (r.until) parts.push(t("calendar.repeat.until", { date: shortDate(r.until, l) }));
  else if (r.count !== null) parts.push(t("calendar.repeat.times", { n: r.count }));
  return parts.join(", ");
}

/**
 * O nome que o VoiceOver lê de um item (T34771, régua 6.2): o tipo, o título, o dia e a hora, como o Google e o Mac:
 * "Pendência, Revisar o orçamento, sábado, 28 de novembro, das 10:00 às 11:30". Sem o "·" e o "–", que o leitor de
 * tela soletra.
 */
export function spokenItem(
  item: Pick<CalendarItem, "kind" | "title" | "start" | "end" | "allDay" | "done">,
  l: Locale,
  t: (key: TextKey, params?: Params) => string,
): string {
  const long = (d: string) => fmt(l, { weekday: "long", day: "numeric", month: "long" }).format(at(d));
  const first = item.start.slice(0, 10);
  // Vários dias (T34781): o dia todo diz o primeiro e o último; o de hora, o dia de cada ponta.
  const last = item.allDay ? lastDayOf(item) : (item.end?.slice(0, 10) ?? first);
  const when = item.allDay
    ? [last > first ? t("calendar.spoken.days", { from: long(first), to: long(last) }) : long(first), t("calendar.allDay")]
    : !item.end
      ? [long(first), t("calendar.spoken.at", { time: hm(item.start) })]
      : last > first
        ? [t("calendar.spoken.fromToDays", { from: hm(item.start), fromDay: long(first), to: hm(item.end), toDay: long(last) })]
        : [long(first), t("calendar.spoken.fromTo", { from: hm(item.start), to: hm(item.end) })];
  const parts = [t(`calendar.kind.${item.kind}`), item.title, ...when];
  if (item.done) parts.push(t("calendar.spoken.done"));
  return parts.join(", ");
}
