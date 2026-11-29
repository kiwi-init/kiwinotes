// As contas da altura da hora, do deslizar e do "rolar até agora" (T34768, spec #34706).

import { describe, expect, test } from "bun:test";

import {
  anchorHour,
  clampHour,
  HOUR_PX_DEFAULT,
  HOUR_PX_MAX,
  HOUR_PX_MIN,
  HOUR_STORAGE_KEY,
  pinchHour,
  readHour,
  scrollToMinute,
  stepHour,
  SWIPE_IDLE,
  SWIPE_PX,
  SWIPE_QUIET_MS,
  swipeStep,
  writeHour,
} from "./gestures.ts";

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};

describe("a altura da hora (4.3)", () => {
  test("a pinça e o ⌘+ e ⌘− ficam nos limites; o ⌘0 volta à de sempre", () => {
    expect(pinchHour(48, 2)).toBe(96);
    expect(pinchHour(48, 10)).toBe(HOUR_PX_MAX);
    expect(pinchHour(48, 0.1)).toBe(HOUR_PX_MIN);
    expect(stepHour(48, 1)).toBe(60);
    expect(stepHour(48, -1)).toBe(38);
    expect(stepHour(HOUR_PX_MAX, 1)).toBe(HOUR_PX_MAX);
    expect(stepHour(HOUR_PX_MIN, -1)).toBe(HOUR_PX_MIN);
    expect(stepHour(90, 0)).toBe(HOUR_PX_DEFAULT);
    expect(clampHour(47.6)).toBe(48);
  });

  test("o minuto embaixo do ponteiro fica parado", () => {
    // O ponteiro a 100 px do topo, rolado 300: o minuto (400 / 48) * 60 = 500. Com 96 px, ele fica em 800 px.
    expect(anchorHour(300, 100, 48, 96)).toBe(700);
    expect(((700 + 100) / 96) * 60).toBeCloseTo(500);
    expect(anchorHour(0, 10, 48, 28)).toBe(0);
  });

  test("fica guardada; um valor ruim volta à de sempre", () => {
    const s = memory();
    expect(readHour(s)).toBe(HOUR_PX_DEFAULT);
    writeHour(s, 72);
    expect(s.m.get(HOUR_STORAGE_KEY)).toBe("72");
    expect(readHour(s)).toBe(72);
    s.setItem(HOUR_STORAGE_KEY, "x");
    expect(readHour(s)).toBe(HOUR_PX_DEFAULT);
    s.setItem(HOUR_STORAGE_KEY, "999");
    expect(readHour(s)).toBe(HOUR_PX_MAX);
    expect(readHour(null)).toBe(HOUR_PX_DEFAULT);
  });
});

describe("o Hoje rola até agora (3.4)", () => {
  test("o agora fica a um terço da altura, sem passar do topo nem do fim", () => {
    // 15h com 48 px: 720 px; a 600 px de altura, um terço é 200.
    expect(scrollToMinute(15 * 60, 48, 600, 2000)).toBe(520);
    expect(scrollToMinute(60, 48, 600, 2000)).toBe(0);
    expect(scrollToMinute(23 * 60, 48, 600, 552)).toBe(552);
  });
});

describe("deslizar para o lado troca o período (4.2)", () => {
  test("um gesto troca uma vez só, mesmo com a inércia; o próximo, depois da pausa, troca de novo", () => {
    let s = SWIPE_IDLE;
    let steps: number[] = [];
    let t = 1000;
    const go = (dx: number, dy = 0) => {
      const r = swipeStep(s, dx, dy, t);
      s = r.s;
      if (r.step) steps.push(r.step);
      t += 16;
    };
    for (let i = 0; i < 4; i++) go(30);
    expect(steps).toEqual([1]);
    // A inércia: mais eventos colados, no mesmo sentido.
    for (let i = 0; i < 20; i++) go(25);
    expect(steps).toEqual([1]);
    t += SWIPE_QUIET_MS + 1;
    for (let i = 0; i < 4; i++) go(-30);
    expect(steps).toEqual([1, -1]);
    steps = [];
    // A rolagem mais para cima que para o lado não conta.
    t += SWIPE_QUIET_MS + 1;
    for (let i = 0; i < 10; i++) go(20, 40);
    expect(steps).toEqual([]);
    // Pouco para o lado não troca.
    t += SWIPE_QUIET_MS + 1;
    go(SWIPE_PX - 1);
    expect(steps).toEqual([]);
  });
});
