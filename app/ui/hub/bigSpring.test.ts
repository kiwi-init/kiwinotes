import { describe, expect, test } from "bun:test";

import { GLASS_SPRING_EASE, GLASS_SPRING_MS } from "../catoverlay/glass";
import { springPlan, springSize } from "./bigSpring";

describe("a mola do [Ver mais] no Hub (spec #4418, parte 5)", () => {
  test("anda do tamanho do pequeno ao do grande, com a mola do overlay", () => {
    const plan = springPlan({ w: 280, h: 74 }, { w: 480, h: 300 }, false);
    expect(plan).not.toBeNull();
    expect(plan!.frames).toEqual([
      { width: "280px", height: "74px" },
      { width: "480px", height: "300px" },
    ]);
    // O mesmo tempo e a mesma curva do balão do overlay: os dois balões andam igual.
    expect(plan!.timing.duration).toBe(GLASS_SPRING_MS);
    expect(plan!.timing.easing).toBe(GLASS_SPRING_EASE);
  });

  test("o texto esmaece para dentro no abrir e para fora no fechar, sem passar da mola", () => {
    const open = springPlan({ w: 280, h: 74 }, { w: 480, h: 300 }, false)!;
    expect(open.text.frames).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    const close = springPlan({ w: 480, h: 300 }, { w: 280, h: 74 }, false)!;
    expect(close.text.frames).toEqual([{ opacity: 1 }, { opacity: 0 }]);
    // O fechar fica em 0 até o grande sair (o resumo do pequeno entra no fim).
    expect(close.text.timing.fill).toBe("forwards");
    for (const p of [open, close]) expect(Number(p.text.timing.duration)).toBeLessThan(GLASS_SPRING_MS);
  });

  test("com o Reduzir movimento, sem mola", () => {
    expect(springPlan({ w: 280, h: 74 }, { w: 480, h: 300 }, true)).toBeNull();
  });

  test("sem tamanho, ou o mesmo tamanho, não anda", () => {
    expect(springPlan({ w: 0, h: 0 }, { w: 480, h: 300 }, false)).toBeNull();
    expect(springPlan({ w: 480, h: 300 }, { w: 480.4, h: 299.7 }, false)).toBeNull();
  });

  test("sem mola, o fim vem na hora (o grande abre ou sai sem esperar)", () => {
    let done = 0;
    const el = { animate: () => { throw new Error("não devia animar"); }, dataset: {} } as unknown as HTMLElement;
    springSize(el, null, { w: 280, h: 74 }, { w: 480, h: 300 }, { reduced: true, done: () => done++ });
    expect(done).toBe(1);
  });

  test("com mola: marca a moldura, prende o texto na largura e solta no fim", async () => {
    let finish!: () => void;
    let cancelled = 0;
    const anim = { finished: new Promise<void>((r) => (finish = r)), cancel: () => cancelled++ };
    const frames: unknown[] = [];
    const shell = { dataset: {} as Record<string, string>, animate: (f: unknown) => (frames.push(f), anim) };
    let faded = 0;
    const text = { style: { width: "" }, getBoundingClientRect: () => ({ width: 446 }), animate: () => (faded++, { cancel: () => faded-- }) };
    let done = 0;
    springSize(shell as unknown as HTMLElement, text as unknown as HTMLElement, { w: 280, h: 74 }, { w: 480, h: 300 }, { reduced: false, done: () => done++ });
    expect(frames).toHaveLength(1);
    expect(shell.dataset.sizing).toBe("true");
    expect(text.style.width).toBe("446px");
    expect(done).toBe(0);
    finish();
    await anim.finished;
    await Promise.resolve();
    expect(done).toBe(1);
    expect(shell.dataset.sizing).toBeUndefined();
    expect(text.style.width).toBe("");
    expect(cancelled).toBe(1);
    expect(faded).toBe(0); // o esmaecer do texto também sai no fim
  });

  test("o fechar (`hold`) fica no tamanho do pequeno até sair da tela", async () => {
    let finish!: () => void;
    let cancelled = 0;
    const anim = { finished: new Promise<void>((r) => (finish = r)), cancel: () => cancelled++ };
    const shell = { dataset: {} as Record<string, string>, animate: () => anim };
    let done = 0;
    springSize(shell as unknown as HTMLElement, null, { w: 480, h: 300 }, { w: 280, h: 74 }, { reduced: false, hold: true, done: () => done++ });
    finish();
    await anim.finished;
    await Promise.resolve();
    expect(done).toBe(1);
    expect(cancelled).toBe(0);
    expect(shell.dataset.sizing).toBe("true");
  });
});
