// A hora e a semana do sistema (T34771, régua 7.2 e 7.3): o ajuste da pessoa ganha; sem ele, a região (o CLDR).
import { describe, expect, test } from "bun:test";

import { clockFromPrefs, DEFAULT_CLOCK, isSystemClock, localeTags, parseClockEnv, regionHour12, regionWeekStart } from "./system-clock.ts";
import { clockPrefs, parseFirstWeekday } from "../bun/system-clock.ts";

describe("a hora e a semana do sistema", () => {
  test("a região: 12 h nos EUA, 24 h no Brasil e no Reino Unido; a semana no domingo nos EUA e no Brasil, na segunda na Alemanha", () => {
    expect(regionHour12("en_US")).toBe(true);
    expect(regionHour12("pt_BR")).toBe(false);
    expect(regionHour12("en_GB")).toBe(false);
    expect(regionWeekStart("en_US")).toBe(0);
    expect(regionWeekStart("pt_BR")).toBe(0);
    expect(regionWeekStart("de_DE")).toBe(1);
    expect(regionWeekStart("en_GB")).toBe(1);
    // A região trocada nos Ajustes do Mac (`@rg=`) vale no lugar da da língua.
    expect(localeTags("en_US@rg=gbzzzz")).toEqual({ lang: "en", region: "GB" });
    expect(regionHour12("en_US@rg=gbzzzz")).toBe(false);
    expect(regionWeekStart("en_US@rg=dezzzz")).toBe(1);
    // Sem região, ou sem nada: 24 h e a segunda.
    expect(regionWeekStart("pt")).toBe(1);
    expect(regionHour12(undefined)).toBe(false);
    expect(localeTags("")).toBeNull();
  });

  test("o ajuste da pessoa ganha da região", () => {
    expect(clockFromPrefs({ locale: "en_US" })).toEqual({ hour12: true, weekStart: 0 });
    expect(clockFromPrefs({ locale: "en_US", force24: true })).toEqual({ hour12: false, weekStart: 0 });
    expect(clockFromPrefs({ locale: "pt_BR", force12: true })).toEqual({ hour12: true, weekStart: 0 });
    // O `AppleFirstWeekday` conta do domingo como 1: 2 é a segunda, 7 é o sábado.
    expect(clockFromPrefs({ locale: "pt_BR", firstWeekday: 2 })).toEqual({ hour12: false, weekStart: 1 });
    expect(clockFromPrefs({ locale: "pt_BR", firstWeekday: 7 })).toEqual({ hour12: false, weekStart: 6 });
    expect(clockFromPrefs({ firstWeekday: 9 })).toEqual(DEFAULT_CLOCK);
    expect(clockFromPrefs({})).toEqual(DEFAULT_CLOCK);
  });

  test("o KIWI_SYSTEM_CLOCK do headless", () => {
    expect(parseClockEnv("12h")).toEqual({ hour12: true, weekStart: 1 });
    expect(parseClockEnv(" 24h , 0 ")).toEqual({ hour12: false, weekStart: 0 });
    expect(parseClockEnv("12H,6")).toEqual({ hour12: true, weekStart: 6 });
    for (const bad of [undefined, "", "13h", "12h,7", "12"]) expect(parseClockEnv(bad)).toBeNull();
    expect(isSystemClock({ hour12: true, weekStart: 3 })).toBe(true);
    for (const bad of [null, {}, { hour12: 1, weekStart: 1 }, { hour12: true, weekStart: 7 }, { hour12: true, weekStart: 1.5 }]) expect(isSystemClock(bad)).toBe(false);
  });

  test("o que o defaults read devolve: o dicionário do 1º dia e as chaves que faltam", () => {
    expect(parseFirstWeekday("{\n    gregorian = 2;\n}")).toBe(2);
    expect(parseFirstWeekday("")).toBeUndefined();
    const keys: Record<string, string> = { AppleICUForce12HourTime: "1", AppleFirstWeekday: "{\n    gregorian = 1;\n}", AppleLocale: "pt_BR" };
    const prefs = clockPrefs((k) => keys[k]);
    expect(prefs).toEqual({ force24: undefined, force12: true, firstWeekday: 1, locale: "pt_BR" });
    expect(clockFromPrefs(prefs)).toEqual({ hour12: true, weekStart: 0 });
    expect(clockPrefs(() => undefined)).toEqual({ force24: undefined, force12: undefined, firstWeekday: undefined, locale: undefined });
  });
});
