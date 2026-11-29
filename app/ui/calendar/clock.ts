// A hora e a semana do sistema na tela do Calendário (T34771, régua 7.2 e 7.3): o `app.clock` do engine, lido uma vez,
// e as horas escritas como o macOS mostra (12 h ou 24 h). Fora do React, como a língua (`ui/src/i18n.ts`): as contas
// das vistas (`model.ts`) e as datas (`format.ts`) leem daqui; a tela redesenha pelo `useClock()` quando ele chega.
// Sem engine (os testes) ou num engine antigo, 24 h e a segunda, como o Kiwi era antes.

import { useSyncExternalStore } from "react";

import { DEFAULT_CLOCK, isSystemClock, type SystemClock } from "../../src/shared/system-clock.ts";

let current: SystemClock = DEFAULT_CLOCK;
const listeners = new Set<() => void>();

/** A hora e a semana de agora. */
export const clock = (): SystemClock => current;

/** Troca (o engine respondeu; nos testes, à mão) e avisa quem desenha. */
export function setClock(next: SystemClock): void {
  if (next.hour12 === current.hour12 && next.weekStart === current.weekStart) return;
  current = next;
  for (const fn of listeners) fn();
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};

/** A hora e a semana numa tela: redesenha quando o `app.clock` chega. */
export const useClock = (): SystemClock => useSyncExternalStore(subscribe, clock, clock);

let started: Promise<void> | null = null;

/** Lê o `app.clock` do engine, uma vez. Chamado pelo Calendário ao montar. */
export function startClock(): Promise<void> {
  if (started) return started;
  const engine = typeof window === "undefined" ? undefined : window.engine;
  if (!engine?.has("app.clock")) return (started = Promise.resolve());
  started = engine.invoke("app.clock", {}).then(
    (c) => {
      if (isSystemClock(c)) setClock(c);
    },
    () => {},
  );
  return started;
}

type Locale = "pt" | "en";
const tag = (l: Locale) => (l === "pt" ? "pt-BR" : "en-US");

/** "14:30" como o sistema mostra: igual em 24 h; "2:30 PM" em 12 h. */
export function timeText(hhmm: string, l: Locale, c: SystemClock = current): string {
  if (!c.hour12) return hhmm;
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  return new Intl.DateTimeFormat(tag(l), { hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(2000, 0, 1, h, m));
}

/** A hora cheia na régua da grade: "14:00" em 24 h; "2 PM" em 12 h. */
export function hourLabel(hr: number, l: Locale, c: SystemClock = current): string {
  if (!c.hour12) return `${String(hr).padStart(2, "0")}:00`;
  return new Intl.DateTimeFormat(tag(l), { hour: "numeric", hour12: true }).format(new Date(2000, 0, 1, hr, 0));
}

/** Os dias da semana na ordem do sistema, como o `getDay()`: `[1…6, 0]` com a semana na segunda, `[0…6]` no domingo. */
export const weekOrder = (c: SystemClock = current): number[] => Array.from({ length: 7 }, (_, i) => (c.weekStart + i) % 7);
