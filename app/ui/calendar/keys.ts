// O teclado do Calendário (T34762, spec #34706, régua 1.1–1.5 e 1.10): teclas simples, no estilo do Google Agenda,
// sem ⌘ (o ⌘ é das abas e da busca do hub) e só fora de campo de texto (lead #34756). As mesmas em pt e en: a letra é
// a do Google, não a da palavra. A tela (Calendar.tsx) só faz o que sai daqui; os testes ficam em keys.test.ts.

import type { TextKey } from "../../src/shared/i18n/index.ts";
import { type CalendarView, isCalendarView } from "./model.ts";

export type CalendarKeyAction =
  | { type: "today" }
  | { type: "step"; dir: 1 | -1 }
  | { type: "view"; view: CalendarView }
  | { type: "new" }
  | { type: "goto" }
  | { type: "search" }
  | { type: "help" };

/** Cada tecla e a vista dela. O `y` (o Ano) só vale quando a vista existir (T34785). */
const VIEW_KEYS: Record<string, string> = { d: "day", w: "week", m: "month", a: "agenda", y: "year" };

/** A tecla de cada vista, para o `aria-keyshortcuts` do botão dela. */
export const VIEW_KEY: Record<string, string> = Object.fromEntries(Object.entries(VIEW_KEYS).map(([k, v]) => [v, k.toUpperCase()]));

/**
 * A lista da folha do `?`, na ordem em que aparece. `keys` são as teclas como se mostram; `label`, a chave do texto.
 * `group`: "calendar" são as teclas simples daqui; "item", as do item com o foco, que outras tasks trouxeram (as setas e o
 * ⌥ + seta do T34765, o Delete do T34745 e o ⌘D do T34767; lead #35488). O ⌘Z, o ⇧⌘Z e o ⌘Y (T34767) valem no Calendário todo,
 * sem item com o foco, e ficam na parte dele (T35626). A folha só as mostra.
 */
export interface Shortcut {
  keys: readonly string[];
  label: TextKey;
  group: "calendar" | "item";
  view?: string;
  /** A 1ª tecla segura e as outras são a escolha: "⌥ + ↑ ↓ ← →". Sem isso, "J ou →". */
  combo?: true;
}
export const SHORTCUTS: readonly Shortcut[] = [
  { keys: ["T"], group: "calendar", label: "calendar.keys.today" },
  { keys: ["J", "→"], group: "calendar", label: "calendar.keys.next" },
  { keys: ["K", "←"], group: "calendar", label: "calendar.keys.prev" },
  { keys: ["D"], group: "calendar", label: "calendar.keys.day", view: "day" },
  { keys: ["W"], group: "calendar", label: "calendar.keys.week", view: "week" },
  { keys: ["M"], group: "calendar", label: "calendar.keys.month", view: "month" },
  { keys: ["A"], group: "calendar", label: "calendar.keys.agenda", view: "agenda" },
  { keys: ["Y"], group: "calendar", label: "calendar.keys.year", view: "year" },
  { keys: ["C"], group: "calendar", label: "calendar.keys.new" },
  { keys: ["G"], group: "calendar", label: "calendar.keys.goto" },
  { keys: ["/"], group: "calendar", label: "calendar.keys.search" },
  { keys: ["?"], group: "calendar", label: "calendar.keys.help" },
  { keys: ["⌘Z"], group: "calendar", label: "calendar.keys.undo" },
  { keys: ["⇧⌘Z", "⌘Y"], group: "calendar", label: "calendar.keys.redo" },
  { keys: ["Esc"], group: "calendar", label: "calendar.keys.close" },
  { keys: ["↑", "↓", "←", "→"], group: "item", label: "calendar.keys.walk" },
  { keys: ["Enter"], group: "item", label: "calendar.keys.open" },
  { keys: ["⌥", "↑", "↓", "←", "→"], group: "item", label: "calendar.keys.move", combo: true },
  { keys: ["Delete", "⌫"], group: "item", label: "calendar.keys.delete" },
  { keys: ["⌘D"], group: "item", label: "calendar.keys.duplicate" },
];

/** As linhas da folha que valem hoje: a do Ano só aparece com a vista. */
export const shownShortcuts = () => SHORTCUTS.filter((s) => !s.view || isCalendarView(s.view));

/** Os tipos de `<input>` em que a letra não é texto: neles a tecla é do Calendário. */
const NOT_TEXT = new Set(["button", "checkbox", "radio", "range", "color", "file", "image", "reset", "submit"]);

/** O foco está num lugar em que a letra é texto: um campo, uma caixa de texto, um `select` ou um editor. */
export function isTypingTarget(el: EventTarget | null): boolean {
  if (!el || typeof (el as Element).closest !== "function") return false;
  const e = el as HTMLElement;
  if (e.isContentEditable || e.closest("[contenteditable]:not([contenteditable='false'])")) return true;
  const tag = e.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") return !NOT_TEXT.has(((e as HTMLInputElement).type || "text").toLowerCase());
  return false;
}

/**
 * Os lugares em que as setas já têm dono: a escolha da vista e do tipo (`radiogroup`), o item com o foco (as setas do
 * item são do T34765), o painel do Kiwi e as folhas abertas. Fora deles, ← e → trocam o período.
 */
const ARROW_OWNERS = "[role='radiogroup'], .kn-cal-item, .kn-cal-side, [role='dialog'], .kn-cal-projects-pop";

export interface KeyLike {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey?: boolean;
  isComposing?: boolean;
  defaultPrevented?: boolean;
  target: EventTarget | null;
}

/** A ação de uma tecla no Calendário, ou `null` se a tecla não é dele. */
export function calendarKey(e: KeyLike): CalendarKeyAction | null {
  if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return null;
  if (isTypingTarget(e.target)) return null;
  // O `?` sai com o Shift (no ABNT2 e no americano); as letras, só sem ele: o ⇧T não é o T.
  if (e.key === "?") return { type: "help" };
  // O `/` da busca (T34778), como no Google Agenda: com ou sem o Shift, que muda de teclado para teclado.
  if (e.key === "/") return { type: "search" };
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    const t = e.target as Element | null;
    if (e.shiftKey || (t && typeof t.closest === "function" && t.closest(ARROW_OWNERS))) return null;
    return { type: "step", dir: e.key === "ArrowRight" ? 1 : -1 };
  }
  if (e.shiftKey || e.key.length !== 1) return null;
  const k = e.key.toLowerCase();
  if (k === "t") return { type: "today" };
  if (k === "j") return { type: "step", dir: 1 };
  if (k === "k") return { type: "step", dir: -1 };
  if (k === "c") return { type: "new" };
  if (k === "g") return { type: "goto" };
  const v = VIEW_KEYS[k];
  if (v && isCalendarView(v)) return { type: "view", view: v };
  return null;
}
