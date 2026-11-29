// Editar à mão (T34745, spec #34706, pontos 3 e 4): os campos de data e hora do cartão e do painel largo viram o
// `start`, o `end` e o `allDay` do `calendar.update`. Sem React, para os testes.

import { addDays, type CalendarItem, type CalendarUndo, type CalendarUpdate, isDay, lastDayOf, redoOf } from "../../src/shared/calendar.ts";

/** O que os campos mostram: o dia, a hora de início e a de fim (`""` sem hora), o dia todo e o último dia. */
export interface WhenFields {
  day: string;
  from: string;
  to: string;
  allDay: boolean;
  /**
   * O "Até o dia" (T34781, régua 10.4): o último dia do item. Sem ele (ou igual ao de antes), anda junto com o `day`, e o
   * fim segue a regra de sempre (um fim antes do início é no dia seguinte).
   */
  toDay?: string;
}

const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
/** A hora que um item ganha quando sai do dia todo. */
export const DEFAULT_FROM = "09:00";

export function fieldsOf(item: Pick<CalendarItem, "start" | "end" | "allDay">): WhenFields {
  const allDay = item.allDay || item.start.length === 10;
  return {
    day: item.start.slice(0, 10),
    from: allDay ? "" : item.start.slice(11, 16),
    to: allDay || !item.end || item.end.length === 10 ? "" : item.end.slice(11, 16),
    allDay,
    toDay: allDay ? lastDayOf({ ...item, allDay }) : (item.end ?? item.start).slice(0, 10),
  };
}

const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00`) - Date.parse(`${a}T12:00`)) / 86_400_000);

/**
 * O pedaço do `calendar.update` dos campos, ou `null` se eles não fecham (dia que não existe, hora pela metade, o fim
 * igual ao início). Um fim antes do início é no dia seguinte (uma reunião até 00:30). Sem nada mudado, `{}`.
 * O dia todo de vários dias leva o fim junto, pelo mesmo tanto.
 */
/** O pedaço de data e hora do `calendar.update`. */
export type WhenPatch = Pick<CalendarUpdate, "start" | "end" | "allDay">;

export function whenPatch(item: Pick<CalendarItem, "start" | "end" | "allDay">, f: WhenFields): WhenPatch | null {
  if (!isDay(f.day)) return null;
  const was = fieldsOf(item);
  // O último dia que a pessoa não mexeu anda com o dia; o que ela pôs vale como está.
  const moved = f.toDay === undefined || f.toDay === was.toDay;
  const toDay = moved ? addDays(was.toDay!, daysBetween(was.day, f.day)) : f.toDay!;
  if (!isDay(toDay) || toDay < f.day) return null;
  if (f.allDay) {
    // O dia todo de vários dias (T34781): o fim é o último dia; com o mesmo dia, um dia só.
    const end = (was.allDay || !moved) && toDay > f.day ? toDay : null;
    if (was.allDay && f.day === was.day && toDay === was.toDay) return {};
    return { start: f.day, end, allDay: true };
  }
  const from = f.from || DEFAULT_FROM;
  if (!HM.test(from) || (f.to && !HM.test(f.to))) return null;
  const start = `${f.day}T${from}`;
  let end: string | null;
  if (moved || toDay === f.day) {
    if (f.to === from) return null;
    end = f.to ? `${f.to > from ? f.day : addDays(f.day, 1)}T${f.to}` : null;
    // O item que já era de vários dias e só andou leva o mesmo último dia, andado.
    if (moved && f.to && toDay > addDays(f.day, 1)) end = `${toDay}T${f.to}`;
  } else {
    // Vários dias com hora: o fim no último dia, na hora do Fim (ou na do Início, sem ela).
    end = `${toDay}T${f.to || from}`;
    if (end <= start) return null;
  }
  if (!was.allDay && start === item.start && end === (item.end ?? null)) return {};
  return { start, end, allDay: false };
}

/** Os tipos que uma linha pode ter: a nota com `agenda:` é sempre nota. */
export const LINE_KINDS = ["meeting", "reminder", "task", "focus"] as const;

/** O que se pode mudar em cada item: a reunião gravada nada; a nota com `agenda:` só a data, o aviso e o texto. */
export function editable(item: Pick<CalendarItem, "id" | "readOnly">): { any: boolean; line: boolean } {
  if (item.readOnly || item.id.startsWith("m:")) return { any: false, line: false };
  return { any: true, line: item.id.startsWith("n:") };
}

/** O nome da mudança no aviso do Desfazer (T34767): mover quando muda o começo, esticar quando só o fim, editar no resto. */
export function actOf(u: { start?: unknown; end?: unknown }): "move" | "resize" | "edit" {
  if (u.start !== undefined) return "move";
  if (u.end !== undefined) return "resize";
  return "edit";
}

/** As mudanças que o ⌘Z desfaz (T34767): as últimas, até este tanto. */
export const HISTORY = 50;

/** Uma mudança na pilha do Desfazer: os trechos das notas e o nome dela no aviso. */
export interface Step {
  undo: CalendarUndo[];
  what: string;
}

/** A pilha depois de uma mudança nova: entra no fim, as mais velhas saem além de `HISTORY`, e o Refazer se esvazia. */
export function pushStep(past: readonly Step[], step: Step): { past: Step[]; future: Step[] } {
  return { past: [...past, step].slice(-HISTORY), future: [] };
}

/**
 * Desfaz (`back`, do último trecho ao primeiro) ou refaz um passo da pilha. Um passo pode mexer em duas notas (a troca
 * de projeto tira a linha de uma e põe na outra): se um trecho dá erro, os que já entraram voltam, e o erro sobe. Senão
 * o Desfazer da troca de projeto tirava a linha da nota nova e, sem lugar na velha, o item sumia das duas (T34758).
 */
export async function applyStep(s: Step, back: boolean, restore: (u: CalendarUndo) => Promise<unknown>): Promise<void> {
  const pieces = back ? [...s.undo].reverse() : s.undo.map(redoOf);
  const done: CalendarUndo[] = [];
  try {
    for (const u of pieces) {
      await restore(u);
      done.push(u);
    }
  } catch (e) {
    for (const u of done.reverse()) await restore(redoOf(u)).catch(() => {});
    throw e;
  }
}

/** Uma vez de uma repetição (o id com `~AAAA-MM-DD`): o apagar pergunta se é só ela ou a série. */
export const isOccurrence = (id: string) => /~\d{4}-\d{2}-\d{2}$/.test(id);

/** O alvo da tecla Delete: nunca quando o foco está num campo de texto, onde ela apaga letras. */
export function typing(el: EventTarget | null): boolean {
  if (!el || typeof (el as Element).closest !== "function") return false;
  const e = el as HTMLElement;
  return !!e.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']");
}

/**
 * O cartão segura (não some) enquanto o foco está nele ou o mouse está em cima. Conferido também na hora em que o
 * timer de esconder dispara: no WebKit do Mac, o clique num botão não leva o foco, e o campo que perde o foco pede
 * para esconder, mesmo com o mouse ainda no cartão; e o foco que volta a um campo depois não desliga o timer.
 */
export function cardHeld(card: Pick<Element, "contains" | "matches"> | null | undefined, active: Element | null): boolean {
  if (!card) return false;
  return (!!active && card.contains(active)) || card.matches(":hover");
}
