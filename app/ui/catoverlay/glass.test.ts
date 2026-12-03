import { describe, expect, test } from "bun:test";

import { glassShape, sameShape } from "./glass.ts";

describe("a forma do vidro do balão (spec #33, T543)", () => {
  test("a casca na tela vira a forma, com o lado do rabicho, a cor do Kiwi em minúsculas e o erro", () => {
    expect(glassShape({ x: 10, y: 20, w: 280, h: 96 }, "bottom-right", "#F472B6", false)).toEqual({
      x: 10,
      y: 20,
      w: 280,
      h: 96,
      tail: "bottom-right",
      outline: "#f472b6",
      error: false,
    });
    expect(glassShape({ x: 0, y: 0, w: 280, h: 96 }, "top-left", "#A3E635", true)).toMatchObject({ tail: "top-left", outline: "#a3e635", error: true });
  });

  test("sem balão, ou com a casca vazia, não há forma (o helper tira o vidro)", () => {
    expect(glassShape(null, "bottom-right", "#f472b6", false)).toBeNull();
    expect(glassShape({ x: 0, y: 0, w: 0, h: 96 }, "bottom-right", "#f472b6", false)).toBeNull();
    expect(glassShape({ x: 0, y: 0, w: 280, h: 1 }, "bottom-right", "#f472b6", false)).toBeNull();
  });

  test("a cor sai sempre como #rrggbb, que o helper lê", () => {
    expect(glassShape({ x: 0, y: 0, w: 9, h: 9 }, "bottom-left", "#abc", false)!.outline).toBe("#aabbcc");
    expect(glassShape({ x: 0, y: 0, w: 9, h: 9 }, "bottom-left", " #FB7185 ", false)!.outline).toBe("#fb7185");
    expect(glassShape({ x: 0, y: 0, w: 9, h: 9 }, "bottom-left", "rosa", false)!.outline).toBe("#f472b6");
  });

  test("a mesma forma não sai de novo; qualquer campo diferente sai", () => {
    const a = glassShape({ x: 1, y: 2, w: 280, h: 96 }, "bottom-right", "#f472b6", false);
    expect(sameShape(a, { ...a! })).toBe(true);
    expect(sameShape(a, { ...a!, h: 97 })).toBe(false);
    expect(sameShape(a, { ...a!, tail: "bottom-left" })).toBe(false);
    expect(sameShape(a, { ...a!, error: true })).toBe(false);
    expect(sameShape(a, null)).toBe(false);
    expect(sameShape(null, null)).toBe(true);
  });
});
