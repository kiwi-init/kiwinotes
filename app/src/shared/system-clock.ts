// A hora e a semana do sistema (T34771, spec #34706, régua 7.2 e 7.3): 12 h ou 24 h, e o dia que abre a semana, como o
// macOS diz. O main lê os ajustes (`src/bun/system-clock.ts`); a tela só usa o resultado (`app.clock`). Aqui, a regra:
// o ajuste explícito da pessoa ganha; sem ele, vale a região (o CLDR, pelo `Intl`).

export interface SystemClock {
  /** A hora em 12 h ("2:30 PM"); `false`, em 24 h ("14:30"). */
  hour12: boolean;
  /** O dia que abre a semana, como o `Date.getDay()`: 0 é domingo, 1 é segunda… 6 é sábado. */
  weekStart: number;
}

/** Sem saber do sistema (um engine antigo, o teste): 24 h e a semana na segunda, como o Kiwi era antes. */
export const DEFAULT_CLOCK: SystemClock = { hour12: false, weekStart: 1 };

export function isSystemClock(v: unknown): v is SystemClock {
  const c = v as SystemClock | null;
  return !!c && typeof c.hour12 === "boolean" && Number.isInteger(c.weekStart) && c.weekStart >= 0 && c.weekStart <= 6;
}

/**
 * O `KIWI_SYSTEM_CLOCK` do headless e dos roteiros, que não leem o Mac: `12h` ou `24h`, e o dia que abre a semana depois
 * da vírgula (`12h,0` é domingo). Sem o dia, segunda. `null` quando não serve.
 */
export function parseClockEnv(v: string | undefined): SystemClock | null {
  const m = /^\s*(12|24)h\s*(?:,\s*([0-6]))?\s*$/i.exec(v ?? "");
  return m ? { hour12: m[1] === "12", weekStart: m[2] === undefined ? 1 : Number(m[2]) } : null;
}

/** `pt_BR`, `en_US@rg=gbzzzz` (a região trocada nos Ajustes) → a tag da língua e a da região. */
export function localeTags(appleLocale: string | null | undefined): { lang: string; region: string } | null {
  const m = /^([a-z]{2,3})(?:[_-]([A-Za-z]{4}))?(?:[_-]([A-Z]{2}|\d{3}))?(?:@.*?rg=([a-z]{2})zzzz)?/i.exec(appleLocale?.trim() ?? "");
  if (!m) return null;
  const region = (m[4] ?? m[3] ?? "").toUpperCase();
  return { lang: m[1]!.toLowerCase(), region };
}

/** 12 h na língua e região, pelo CLDR: `en-US` sim, `pt-BR` e `en-GB` não. */
export function regionHour12(appleLocale: string | null | undefined): boolean {
  const t = localeTags(appleLocale);
  if (!t) return DEFAULT_CLOCK.hour12;
  try {
    const cycle = new Intl.DateTimeFormat(t.region ? `${t.lang}-${t.region}` : t.lang, { hour: "numeric" }).resolvedOptions().hourCycle;
    return cycle === "h11" || cycle === "h12";
  } catch {
    return DEFAULT_CLOCK.hour12;
  }
}

/** O dia que abre a semana na região, pelo CLDR (`firstDay`: 1 é segunda… 7 é domingo). */
export function regionWeekStart(appleLocale: string | null | undefined): number {
  const t = localeTags(appleLocale);
  if (!t?.region) return DEFAULT_CLOCK.weekStart;
  try {
    const loc = new Intl.Locale(`${t.lang}-${t.region}`) as Intl.Locale & { getWeekInfo?(): { firstDay: number }; weekInfo?: { firstDay: number } };
    const first = (loc.getWeekInfo?.() ?? loc.weekInfo)?.firstDay;
    return typeof first === "number" && first >= 1 && first <= 7 ? first % 7 : DEFAULT_CLOCK.weekStart;
  } catch {
    return DEFAULT_CLOCK.weekStart;
  }
}

/** Os ajustes do macOS que contam (cada um `undefined` quando a pessoa não mexeu). */
export interface ClockPrefs {
  /** `AppleICUForce24HourTime` */
  force24?: boolean;
  /** `AppleICUForce12HourTime` */
  force12?: boolean;
  /** `AppleFirstWeekday` do calendário gregoriano: 1 é domingo… 7 é sábado, como no macOS. */
  firstWeekday?: number;
  /** `AppleLocale`: a língua e a região. */
  locale?: string;
}

/** A hora e a semana: o ajuste da pessoa ganha; sem ele, a região. */
export function clockFromPrefs(p: ClockPrefs): SystemClock {
  const hour12 = p.force24 ? false : p.force12 ? true : regionHour12(p.locale);
  const weekStart = p.firstWeekday !== undefined && p.firstWeekday >= 1 && p.firstWeekday <= 7 ? p.firstWeekday - 1 : regionWeekStart(p.locale);
  return { hour12, weekStart };
}
