// A mola do [Ver mais] no balão do Hub (spec #4418, parte 5, T4430; harry #4417): o balão grande nasce do tamanho do
// pequeno e cresce até o dele, e no fechar encolhe de volta até o pequeno, como o balão do overlay da v2026.12.4
// (`catoverlay/main.ts`, `resize`). A mesma curva e o mesmo tempo do overlay (`GLASS_SPRING_*`).
//
// - Só a moldura anda (largura e altura), presa na quina do rabo: o rabo e a ponta dele ficam no gato.
// - O texto fica na largura final durante a mola, e a moldura o revela: ele não se refaz a cada quadro nem pula de linha.
//   No abrir, ele esmaece para dentro junto com a moldura; no fechar, esmaece para fora antes de ela chegar ao pequeno,
//   e o resumo do pequeno entra no fim (como o "Ver menos" do overlay). Sem isso, a borda da moldura cortava as letras.
// - Com o "Reduzir movimento" (o da Aparência ou o do macOS), sem mola: troca na hora, como antes.
// - Pela Web Animations, e não por transição de CSS: o `base.css` corta as transições com o Reduzir movimento, e os
//   roteiros esperam o fim pelo `document.getAnimations()`.

import { GLASS_SPRING_EASE, GLASS_SPRING_MS } from "../catoverlay/glass";

/** O texto entrando no abrir: mais curto que a mola, para estar inteiro antes de ela assentar. */
export const TEXT_IN_MS = Math.round(GLASS_SPRING_MS * 0.65);
/**
 * O texto saindo no fechar: some no fim da mola, e não na metade. A moldura chega perto do pequeno com ~55 % da mola e
 * assenta no resto; um texto que sumisse na metade deixava o vidro vazio ~200 ms antes de o resumo entrar.
 */
export const TEXT_OUT_MS = Math.round(GLASS_SPRING_MS * 0.85);

export interface Size {
  w: number;
  h: number;
}

/** O plano da mola de um tamanho ao outro, ou `null` quando não anda (Reduzir movimento, ou o mesmo tamanho). */
export function springPlan(
  from: Size,
  to: Size,
  reduced: boolean,
): { frames: Keyframe[]; timing: KeyframeAnimationOptions; text: { frames: Keyframe[]; timing: KeyframeAnimationOptions } } | null {
  if (reduced) return null;
  if (!(from.w > 0 && from.h > 0 && to.w > 0 && to.h > 0)) return null;
  if (Math.abs(from.w - to.w) < 1 && Math.abs(from.h - to.h) < 1) return null;
  return {
    frames: [
      { width: `${from.w}px`, height: `${from.h}px` },
      { width: `${to.w}px`, height: `${to.h}px` },
    ],
    timing: { duration: GLASS_SPRING_MS, easing: GLASS_SPRING_EASE, fill: "forwards" },
    text: to.w * to.h >= from.w * from.h
      ? { frames: [{ opacity: 0 }, { opacity: 1 }], timing: { duration: TEXT_IN_MS, easing: "ease-out", fill: "backwards" } }
      : { frames: [{ opacity: 1 }, { opacity: 0 }], timing: { duration: TEXT_OUT_MS, easing: "ease-in", fill: "forwards" } },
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
 *
 * A mola só começa a contar dois quadros depois (revisão do T4430, rodada 1): o quadro do Esc ou do clique leva o
 * render do React e o layout do texto preso, e com a máquina ocupada ele demorava 55–60 ms. Com a mola já contando, o
 * 1º quadro pintado saía com ~¼ dela andada (um salto de ~75 px). Agora o trabalho pesado vem antes (o texto preso e a
 * moldura parada em `from`, no estilo), esse quadro pinta parado, e a mola parte do quadro seguinte.
 */
export function springSize(
  shell: HTMLElement,
  text: HTMLElement | null,
  from: Size,
  to: Size,
  o: { reduced: boolean; hold?: boolean; done: () => void; raf?: (cb: () => void) => void },
): () => void {
  const plan = springPlan(from, to, o.reduced);
  if (!plan || typeof shell.animate !== "function") {
    o.done();
    return () => {};
  }
  const raf = o.raf ?? ((cb: () => void) => (typeof requestAnimationFrame === "function" ? requestAnimationFrame(() => cb()) : setTimeout(cb, 16)));
  shell.dataset.sizing = "true";
  // O texto na largura que ele tem agora: no abrir, a do grande já medido; no fechar, também.
  if (text) text.style.width = `${text.getBoundingClientRect().width}px`;
  // Parada em `from` até a mola partir: no abrir, o grande pinta do tamanho do pequeno; no fechar, do tamanho em que está.
  shell.style.width = `${from.w}px`;
  shell.style.height = `${from.h}px`;
  if (text) text.style.opacity = String(plan.text.frames[0]!.opacity);
  let a: Animation | null = null;
  let fade: Animation | null = null;
  let over = false;
  const unpin = () => {
    shell.style.width = shell.style.height = "";
    if (text) text.style.opacity = "";
  };
  const release = () => {
    if (over) return;
    over = true;
    delete shell.dataset.sizing;
    if (text) text.style.width = "";
    unpin();
    a?.cancel();
    fade?.cancel();
  };
  raf(() =>
    raf(() => {
      if (over) return;
      a = shell.animate(plan.frames, plan.timing);
      fade = text && typeof text.animate === "function" ? text.animate(plan.text.frames, plan.text.timing) : null;
      // A animação já vale neste quadro (no tempo 0 dela): o estilo parado pode sair.
      unpin();
      a.finished.then(
        () => {
          if (over) return;
          if (!o.hold) release();
          o.done();
        },
        () => {},
      );
    }),
  );
  return release;
}
