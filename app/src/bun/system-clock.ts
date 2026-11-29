// A hora (12 h ou 24 h) e o dia que abre a semana do macOS (T34771, régua 7.2 e 7.3), para o `app.clock`. Lidos uma vez
// por processo, como a língua (`system-language.ts`): só `defaults read`, sem pedido de permissão nem diálogo.
//
// `KIWI_SYSTEM_CLOCK` (`12h`, `24h,0`…) passa por cima: o headless e os roteiros escolhem sem ler o Mac.

import { spawnSync } from "node:child_process";

import { type ClockPrefs, clockFromPrefs, DEFAULT_CLOCK, parseClockEnv, type SystemClock } from "../shared/system-clock.ts";

/** A saída de `defaults read -g AppleFirstWeekday` (um dicionário do plist: `{\n    gregorian = 2;\n}`). */
export function parseFirstWeekday(out: string): number | undefined {
  const m = /gregorian\s*=\s*(\d)\s*;/.exec(out);
  return m ? Number(m[1]) : undefined;
}

/** Um `defaults read -g <chave>`: o texto, ou `undefined` quando a chave não existe. */
export type ReadDefault = (key: string) => string | undefined;

const readDefault: ReadDefault = (key) => {
  try {
    const r = spawnSync("/usr/bin/defaults", ["read", "-g", key], { encoding: "utf8", timeout: 2000 });
    return r.status === 0 ? r.stdout.trim() : undefined;
  } catch {
    return undefined;
  }
};

/** Os ajustes do macOS que contam, pelo `read` (no teste, um falso). */
export function clockPrefs(read: ReadDefault): ClockPrefs {
  const on = (v: string | undefined) => (v === undefined ? undefined : v === "1" || v.toLowerCase() === "true");
  return {
    force24: on(read("AppleICUForce24HourTime")),
    force12: on(read("AppleICUForce12HourTime")),
    firstWeekday: parseFirstWeekday(read("AppleFirstWeekday") ?? ""),
    locale: read("AppleLocale"),
  };
}

export function envSystemClock(env: Record<string, string | undefined> = process.env): SystemClock | null {
  return parseClockEnv(env.KIWI_SYSTEM_CLOCK);
}

let cached: SystemClock | null = null;

/** A hora e a semana do macOS. Sem conseguir ler, 24 h e a segunda. */
export function systemClock(read: ReadDefault = readDefault): SystemClock {
  const fromEnv = envSystemClock();
  if (fromEnv) return fromEnv;
  if (cached) return cached;
  try {
    cached = clockFromPrefs(clockPrefs(read));
  } catch {
    cached = DEFAULT_CLOCK;
  }
  return cached;
}
