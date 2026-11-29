// A altura da hora, o deslizar e o "rolar até agora" do Calendário (T34768, spec #34706, régua 3.4, 4.2, 4.3 e 13.2).
// Só as contas; a tela (Calendar.tsx e views.tsx) liga os eventos. Os testes ficam em gestures.test.ts.

type Store = Pick<Storage, "getItem" | "setItem">;

/** A altura de uma hora na grade, em px: a de sempre, e os limites da pinça e do ⌘+ e ⌘−. */
export const HOUR_PX_DEFAULT = 48;
export const HOUR_PX_MIN = 28;
export const HOUR_PX_MAX = 120;

export const clampHour = (px: number): number => Math.round(Math.max(HOUR_PX_MIN, Math.min(HOUR_PX_MAX, px)));

/** A pinça: a altura de quando ela começou vezes a escala do gesto, nos limites. */
export const pinchHour = (start: number, scale: number): number => clampHour(start * scale);

/** O ⌘+ (1), o ⌘− (-1) e o ⌘0 (0, a de sempre). */
export const stepHour = (px: number, dir: 1 | -1 | 0): number => (dir === 0 ? HOUR_PX_DEFAULT : clampHour(px * (dir > 0 ? 1.25 : 0.8)));

/**
 * O `scrollTop` que deixa o mesmo minuto embaixo do ponteiro quando a hora muda de `from` para `to` px. `y` é onde o
 * ponteiro está, em px do topo da parte que rola.
 */
export const anchorHour = (top: number, y: number, from: number, to: number): number => Math.max(0, ((top + y) * to) / from - y);

/** O `scrollTop` que põe o minuto `min` a um terço da altura à vista (o "Hoje" e a abertura, 3.4). */
export const scrollToMinute = (min: number, hourPx: number, viewHeight: number, maxTop: number): number =>
  Math.round(Math.max(0, Math.min(maxTop, (min / 60) * hourPx - viewHeight / 3)));

/** O que o deslizar já andou: um gesto troca o período uma vez só, e a inércia do trackpad não troca de novo. */
export interface Swipe {
  acc: number;
  fired: boolean;
  last: number;
}
export const SWIPE_IDLE: Swipe = { acc: 0, fired: false, last: -Infinity };
/** Quanto o deslizar anda até trocar o período. */
export const SWIPE_PX = 80;
/** Sem rolagem por isto, o gesto acabou (a inércia do trackpad manda eventos colados, uns 16 ms entre eles). */
export const SWIPE_QUIET_MS = 240;

/**
 * Um evento de rolagem (`dx`, `dy`, no instante `t`, em ms). Só a rolagem mais para o lado que para cima conta. `step`:
 * 1 vai ao período seguinte (os dedos para a esquerda, como no Calendário do Mac), -1 ao anterior.
 */
export function swipeStep(s: Swipe, dx: number, dy: number, t: number): { s: Swipe; step: -1 | 0 | 1 } {
  if (Math.abs(dx) <= Math.abs(dy)) return { s, step: 0 };
  const fresh = t - s.last > SWIPE_QUIET_MS;
  const acc = (fresh ? 0 : s.acc) + dx;
  const fired = fresh ? false : s.fired;
  if (!fired && Math.abs(acc) >= SWIPE_PX) return { s: { acc, fired: true, last: t }, step: acc > 0 ? 1 : -1 };
  return { s: { acc, fired, last: t }, step: 0 };
}

export const HOUR_STORAGE_KEY = "kn.calendar.hourPx";

export function readHour(storage: Store | null): number {
  try {
    const v = Number(storage?.getItem(HOUR_STORAGE_KEY));
    return Number.isFinite(v) && v > 0 ? clampHour(v) : HOUR_PX_DEFAULT;
  } catch {
    return HOUR_PX_DEFAULT;
  }
}

export function writeHour(storage: Store | null, px: number): void {
  try {
    storage?.setItem(HOUR_STORAGE_KEY, String(px));
  } catch {
    // Sem o armazenamento, a altura vale só até recarregar a tela.
  }
}
