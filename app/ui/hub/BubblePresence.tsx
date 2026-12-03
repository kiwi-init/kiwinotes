// A troca entre os balões do gato (spec #11652): uma passagem contínua. O balão que sai encolhe e esmaece em direção à
// ponta enquanto o novo cresce dela, com mola; a caixa de um mesmo balão muda de tamanho suave quando o texto chega.
// Só `transform` e `opacity`.
//
// - **A troca:** a `itemKey` mudou. O balão de antes fica na tela pelo tempo da saída (180 ms), e o novo entra com 60 ms
//   de atraso, numa mola de 250 ms. Os tempos garantem que nunca há um quadro sem balão nem dois balões cheios.
// - **A saída parte de onde o balão está:** um balão que ainda entrava (no atraso, ou no meio da mola) sai da opacidade e
//   da escala em que está, e não do cheio.
// - **Um relógio só:** a entrada e a saída são da Web Animations e nascem no mesmo commit, então partem do mesmo quadro,
//   mesmo com a página travada (T16835).
// - **O tamanho:** com a mesma `itemKey`, a caixa que mudou de tamanho parte do tamanho de antes (o FLIP: a casca escala
//   e o conteúdo dela escala ao contrário, para o texto não deformar).
// - **Reduzir movimento** (o da Aparência ou o do macOS): a troca é só um esmaecer de 120 ms, sem escala, e o tamanho muda
//   na hora. O esmaecer é da Web Animations: o `base.css` corta toda animação de CSS com o Reduzir movimento.

import { type ReactNode, useLayoutEffect, useReducer, useRef } from "react";

export const BUBBLE_ENTER_MS = 250;
export const BUBBLE_ENTER_DELAY_MS = 60;
export const BUBBLE_EXIT_MS = 180;
export const BUBBLE_FADE_MS = 120;
export const BUBBLE_RESIZE_MS = 240;
/** A mola: passa um pouco do tamanho final e assenta. */
export const BUBBLE_SPRING = "cubic-bezier(0.34, 1.4, 0.64, 1)";
/** A saída: acelera, sem mola. */
export const BUBBLE_EXIT_EASING = "cubic-bezier(0.4, 0, 1, 1)";
/** A escala para onde o balão encolhe ao sair (e de onde cresce ao entrar, no CSS). */
export const BUBBLE_FROM_SCALE = 0.82;

interface Item {
  key: string;
  /**
   * A instância: a chave de render. Um balão que volta enquanto saía é um nó novo (com a mesma chave, o React
   * reaproveitaria o nó marcado como saindo, preso na opacidade 0 da saída).
   */
  id: number;
  node: ReactNode;
  leaving: boolean;
}
let instances = 0;

/**
 * As camadas da passagem, puras (testadas no `bun test`): a chave nova entra, a de antes sai, e uma chave igual só
 * troca o conteúdo.
 */
export function nextItems(items: readonly Item[], key: string | null, node: ReactNode): Item[] {
  const current = items.find((i) => !i.leaving);
  if (key === (current?.key ?? null)) return current ? items.map((i) => (i === current ? { ...i, node } : i)) : [...items];
  const out = items.map((i) => (i === current ? { ...i, leaving: true } : i)).filter((i) => !(i.leaving && i.key === key));
  return key === null ? out : [...out, { key, id: ++instances, node, leaving: false }];
}

/** As escalas do FLIP em alguns pontos da curva, para o conteúdo seguir o inverso da casca sem deformar. */
export function flipFrames(sx: number, sy: number, steps = 8): { shell: Keyframe[]; content: Keyframe[] } {
  const shell: Keyframe[] = [];
  const content: Keyframe[] = [];
  for (let k = 0; k <= steps; k++) {
    const t = k / steps;
    const x = sx + (1 - sx) * t;
    const y = sy + (1 - sy) * t;
    shell.push({ offset: t, transform: `scale(${x}, ${y})` });
    content.push({ offset: t, transform: `scale(${1 / x}, ${1 / y})` });
  }
  return { shell, content };
}

/**
 * De onde o FLIP parte (T1186): do tamanho que está na tela, e não do layout de antes. Com o texto chegando em dois
 * pedaços seguidos, o segundo FLIP começava no layout do primeiro (215 px) enquanto a tela ainda mostrava o começo da mola
 * (101 px): a caixa saltava 113 px num quadro. Na tela está o layout de antes vezes a escala em que o FLIP andava
 * (`scale` 1 sem FLIP). Devolve a escala inicial do novo, em relação ao tamanho novo.
 */
export function flipStart(before: { w: number; h: number }, scale: { x: number; y: number }, now: { w: number; h: number }): { sx: number; sy: number } {
  return { sx: (before.w * scale.x) / now.w, sy: (before.h * scale.y) / now.h };
}

/** A escala que o FLIP em andamento põe na casca agora (1, sem FLIP). */
function shellScale(shell: HTMLElement): { x: number; y: number } {
  const t = getComputedStyle(shell).transform;
  if (!t || t === "none" || typeof DOMMatrixReadOnly !== "function") return { x: 1, y: 1 };
  const m = new DOMMatrixReadOnly(t);
  return { x: m.a || 1, y: m.d || 1 };
}

export function BubblePresence({ itemKey, reduced: appReduced, children }: { itemKey: string | null; reduced: boolean; children: ReactNode }) {
  const reduced = appReduced || (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);
  const items = useRef<Item[]>([]);
  const entered = useRef(new Set<number>());
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  items.current = nextItems(items.current, itemKey, children);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const slots = useRef(new Map<number, HTMLDivElement>());
  const reducedRef = useRef(reduced);
  reducedRef.current = reduced;
  // A caixa do mesmo balão mudou de tamanho (o texto chegando): parte do tamanho de antes (FLIP). Pelo ResizeObserver, que
  // só avisa quando o tamanho muda e não força o layout (ler o tamanho a cada render, com a digitação a cada 18 ms, forçava
  // um layout por quadro).
  const sizes = useRef(new WeakMap<Element, { w: number; h: number }>());
  /** O FLIP em andamento de cada casca (o dela e o do conteúdo): um novo o substitui. */
  const flips = useRef(new WeakMap<Element, Animation[]>());
  const observer = useRef<ResizeObserver | null>(null);
  if (!observer.current && typeof ResizeObserver === "function")
    observer.current = new ResizeObserver((entries) => {
      for (const e of entries) {
        const slot = e.target as HTMLElement;
        const { width: w, height: h } = e.contentRect;
        const before = sizes.current.get(slot);
        sizes.current.set(slot, { w, h });
        const shell = slot.firstElementChild as HTMLElement | null;
        if (!before || !shell || reducedRef.current || slot.dataset.phase === "exit" || !w || !h) continue;
        if (Math.abs(before.w - w) < 1 && Math.abs(before.h - h) < 1) continue;
        if (typeof shell.animate !== "function") continue;
        // Parte do que está na tela: um FLIP ainda andando (o pedaço anterior) deixa a casca menor ou maior que o layout.
        const { sx, sy } = flipStart(before, shellScale(shell), { w, h });
        for (const a of flips.current.get(shell) ?? []) a.cancel();
        const { shell: outer, content } = flipFrames(sx, sy);
        const timing = { duration: BUBBLE_RESIZE_MS, easing: BUBBLE_SPRING };
        const running = [shell.animate(outer, timing)];
        for (const child of Array.from(shell.children)) running.push((child as HTMLElement).animate(content, timing));
        flips.current.set(shell, running);
      }
    });
  useLayoutEffect(() => () => observer.current?.disconnect(), []);
  /** Um ref por instância, estável (um ref novo a cada render faria o React soltar e prender o nó a cada render). */
  const refs = useRef(new Map<number, (el: HTMLDivElement | null) => void>());
  const slotRef = (id: number) => {
    let ref = refs.current.get(id);
    if (!ref) {
      ref = (el) => {
        if (el) {
          slots.current.set(id, el);
          observer.current?.observe(el);
        } else {
          const old = slots.current.get(id);
          if (old) observer.current?.unobserve(old);
          slots.current.delete(id);
          refs.current.delete(id);
        }
      };
      refs.current.set(id, ref);
    }
    return ref;
  };

  // O balão que entra: a mola (ou, com o Reduzir movimento, o esmaecer de 120 ms), pela Web Animations, e não pelo CSS
  // (T16835). A saída do balão de antes nasce no mesmo commit, também pela Web Animations, então as duas partem do
  // mesmo quadro mesmo com a página travada entre o commit e a pintura. Com a entrada no CSS, o relógio de cada uma
  // partia num momento, e uma trava no meio deixava o canto vazio (a saída já no fim) ou com dois balões cheios.
  useLayoutEffect(() => {
    for (const item of items.current) {
      if (item.leaving || entered.current.has(item.id)) continue;
      entered.current.add(item.id);
      const el = slots.current.get(item.id);
      if (!el || typeof el.animate !== "function") continue;
      if (reduced) el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: BUBBLE_FADE_MS, easing: "ease-out", fill: "backwards" });
      else
        el.animate([{ opacity: 0, transform: `scale(${BUBBLE_FROM_SCALE})` }, { opacity: 1, transform: "none" }], {
          duration: BUBBLE_ENTER_MS,
          delay: BUBBLE_ENTER_DELAY_MS,
          easing: BUBBLE_SPRING,
          fill: "backwards",
        });
    }
  });

  // O balão que sai: a saída parte do estado em que ele está (lido antes de marcar a saída), e ele some no fim dela.
  useLayoutEffect(() => {
    for (const item of items.current) {
      if (!item.leaving || timers.current.has(item.id)) continue;
      const el = slots.current.get(item.id);
      const exitMs = reduced ? BUBBLE_FADE_MS : BUBBLE_EXIT_MS;
      if (el) {
        const cs = getComputedStyle(el);
        const opacity = Number(cs.opacity);
        const transform = cs.transform === "none" ? "none" : cs.transform;
        el.dataset.phase = "exit";
        el.setAttribute("aria-hidden", "true");
        if (typeof el.animate === "function") {
          // A entrada dele, se ainda andava, sai de cena: a saída parte do ponto em que ela estava.
          for (const a of el.getAnimations?.() ?? []) a.cancel();
          el.animate(
            [
              { opacity, transform },
              { opacity: 0, transform: reduced ? transform : `scale(${BUBBLE_FROM_SCALE})` },
            ],
            { duration: exitMs, easing: reduced ? "ease-in" : BUBBLE_EXIT_EASING, fill: "forwards" },
          );
        } else el.style.opacity = "0";
      }
      timers.current.set(
        item.id,
        setTimeout(() => {
          timers.current.delete(item.id);
          entered.current.delete(item.id);
          items.current = items.current.filter((i) => i.id !== item.id);
          rerender();
        }, exitMs),
      );
    }
  });
  useLayoutEffect(() => () => timers.current.forEach(clearTimeout), []);

  return (
    <>
      {items.current.map((item) => (
        <div
          key={item.id}
          ref={slotRef(item.id)}
          className="kn-bubble-slot"
          // A saída é marcada no efeito acima, depois de ler o estado da entrada (o React não mexe neste atributo).
          data-phase="enter"
          data-reduced={reduced || undefined}
        >
          {item.node}
        </div>
      ))}
    </>
  );
}
