// O placeholder da busca do Ditado (#520, T36873). Na barra do hub, numa janela estreita, a busca encolhe para as abas
// caberem, e o texto inteiro ("Buscar nos ditados") sairia cortado no meio da palavra. Ele só aparece quando cabe na
// caixa; senão, o curto ("Buscar"). O nome acessível (`aria-label`) fica sempre o inteiro.

import { useLayoutEffect, useState } from "react";

/** O texto inteiro quando a largura dele cabe no espaço de texto da caixa; senão, o curto. */
export function pickPlaceholder(full: string, short: string, textWidth: number, room: number): string {
  return textWidth <= room ? full : short;
}

/**
 * O placeholder que cabe na caixa, medido com a fonte dela e de novo a cada mudança de largura. Devolve o `ref` da
 * caixa e o texto.
 */
export function useFittingPlaceholder(full: string, short: string) {
  const [el, setEl] = useState<HTMLInputElement | null>(null);
  const [text, setText] = useState(full);
  useLayoutEffect(() => {
    if (!el) return;
    const ctx = document.createElement("canvas").getContext("2d");
    const measure = () => {
      const s = getComputedStyle(el);
      // Escondida (outra aba na tela), a caixa tem 0 px: o curto, até ela aparecer e o observador medir de novo.
      const room = el.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
      if (!ctx) return setText(full);
      // O `font` computado sai vazio no WebKit; as partes, não.
      ctx.font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
      setText(pickPlaceholder(full, short, ctx.measureText(full).width, room));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    let live = true;
    document.fonts?.ready.then(() => live && measure());
    return () => {
      live = false;
      ro.disconnect();
    };
  }, [el, full, short]);
  return [setEl, text] as const;
}
