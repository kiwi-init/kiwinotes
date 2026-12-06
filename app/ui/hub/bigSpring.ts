// A mola do [Ver mais] no balão do Hub (spec #4418, parte 5, T4430; harry #4417): o balão grande nasce do tamanho do
// pequeno e cresce até o dele, e no fechar encolhe de volta até o pequeno, como o balão do overlay da v2026.12.4
// (`catoverlay/main.ts`, `resize`). A mesma curva e o mesmo tempo do overlay (`GLASS_SPRING_*`).
//
// - Só a moldura anda (largura e altura), presa na quina do rabo: o rabo e a ponta dele ficam no gato.
// - O texto fica na largura final durante a mola, e a moldura o revela: ele não se refaz a cada quadro nem pula de linha.
// - Com o "Reduzir movimento" (o da Aparência ou o do macOS), sem mola: troca na hora, como antes.
// - Pela Web Animations, e não por transição de CSS: o `base.css` corta as transições com o Reduzir movimento, e os
//   roteiros esperam o fim pelo `document.getAnimations()`.

import { GLASS_SPRING_EASE, GLASS_SPRING_MS } from "../catoverlay/glass";

export interface Size {
  w: number;
  h: number;
}

/** O plano da mola de um tamanho ao outro, ou `null` quando não anda (Reduzir movimento, ou o mesmo tamanho). */
export function springPlan(from: Size, to: Size, reduced: boolean): { frames: Keyframe[]; timing: KeyframeAnimationOptions } | null {
  if (reduced) return null;
  if (!(from.w > 0 && from.h > 0 && to.w > 0 && to.h > 0)) return null;
  if (Math.abs(from.w - to.w) < 1 && Math.abs(from.h - to.h) < 1) return null;
  return {
    frames: [
      { width: `${from.w}px`, height: `${from.h}px` },
      { width: `${to.w}px`, height: `${to.h}px` },
    ],
    timing: { duration: GLASS_SPRING_MS, easing: GLASS_SPRING_EASE, fill: "forwards" },
  };
}

/** O Reduzir movimento do app ou o do macOS (como o `BubblePresence`). */
export function reducedNow(appReduced: boolean): boolean {
  return appReduced || (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);
}

/**
 * Anda a moldura `shell` de `from` a `to`. O `text` fica na largura do fim enquanto ela anda (a moldura o corta pelo
 * `data-sizing`). `done` vem no fim, ou na hora quando não há mola. `hold`: a moldura fica no tamanho do fim até quem
 * chamou tirá-la da tela (o fechar: soltar a mola antes de o React tirar o grande o mostraria cheio por um quadro).
 * Devolve o que cancela a mola no meio.
 */
export function springSize(
  shell: HTMLElement,
  text: HTMLElement | null,
  from: Size,
  to: Size,
  o: { reduced: boolean; hold?: boolean; done: () => void },
): () => void {
  const plan = springPlan(from, to, o.reduced);
  if (!plan || typeof shell.animate !== "function") {
    o.done();
    return () => {};
  }
  shell.dataset.sizing = "true";
  // O texto na largura que ele tem agora: no abrir, a do grande já medido; no fechar, também.
  if (text) text.style.width = `${text.getBoundingClientRect().width}px`;
  const a = shell.animate(plan.frames, plan.timing);
  let over = false;
  const release = () => {
    if (over) return;
    over = true;
    delete shell.dataset.sizing;
    if (text) text.style.width = "";
    a.cancel();
  };
  a.finished.then(
    () => {
      if (over) return;
      if (!o.hold) release();
      o.done();
    },
    () => {},
  );
  return release;
}
