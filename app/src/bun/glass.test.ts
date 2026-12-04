import { describe, expect, test } from "bun:test";

import { attachGlass } from "./glass.ts";

function fakeHelper() {
  let ready: (e: { glass?: boolean }) => void = () => {};
  let glass: (on: boolean) => void = () => {};
  return {
    helper: { onReady: (fn: typeof ready) => (ready = fn), onGlass: (fn: typeof glass) => (glass = fn) },
    ready: (e: { glass?: boolean }) => ready(e),
    glass: (on: boolean) => glass(on),
  };
}

describe("o vidro do helper no main (spec #33, T543)", () => {
  test("antes do ready, sem vidro; o ready diz o valor, e o evento, a troca", () => {
    const h = fakeHelper();
    const changes: boolean[] = [];
    const g = attachGlass(h.helper, (on) => changes.push(on));
    expect(g.on).toBe(false);
    h.ready({ glass: true });
    expect(g.on).toBe(true);
    h.glass(false);
    h.glass(true);
    expect(changes).toEqual([true, false, true]);
  });

  test("o mesmo valor não avisa de novo", () => {
    const h = fakeHelper();
    const changes: boolean[] = [];
    attachGlass(h.helper, (on) => changes.push(on));
    h.ready({ glass: false });
    h.glass(false);
    expect(changes).toEqual([]);
  });

  test("um helper de antes (sem o campo no ready) é sem vidro, também depois de um helper com vidro", () => {
    const h = fakeHelper();
    const g = attachGlass(h.helper, () => {});
    h.ready({ glass: true });
    h.ready({});
    expect(g.on).toBe(false);
  });
});
