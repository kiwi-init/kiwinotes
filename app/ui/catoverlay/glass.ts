// O vidro do balão do overlay (spec #33, parte D, T543): a página desenha o conteúdo, e o helper desenha o vidro
// nativo atrás dela, na forma que a página manda a cada quadro em que o balão muda (T539, `CatBubbleGlass.parse`).
//
// A forma: `glass: {x, y, w, h, tail, outline, error}`, em px da página, com a origem em cima à esquerda. `x, y, w, h` é
// a casca, sem o rabicho; `tail` é o `TailSide` da página; `outline`, a cor do Kiwi da paleta (`#rrggbb`). `glass: null`
// quando o balão sai. Sem o vidro (o Hub, os testes, o macOS antes do 26), a página não manda o campo.

import type { TailSide } from "../kiwicat-v2/bubbleTail";

export interface GlassShape {
  x: number;
  y: number;
  w: number;
  h: number;
  tail: TailSide;
  outline: string;
  error: boolean;
}

/** A mola do "Ver mais" com o vidro (harry #514): a altura anda ~0,4 s, com um passo de sobra no fim. */
export const GLASS_SPRING_MS = 400;
export const GLASS_SPRING_EASE = "cubic-bezier(0.32, 1.2, 0.5, 1)";

/**
 * A forma do vidro para a casca na tela, ou `null` sem balão. A cor sai em minúsculas e com 6 dígitos (`#rgb` vira
 * `#rrggbb`); uma cor que não é hex vira a rosa de sempre do balão.
 */
export function glassShape(
  rect: { x: number; y: number; w: number; h: number } | null,
  tail: TailSide,
  outline: string,
  error: boolean,
): GlassShape | null {
  if (!rect || !(rect.w > 1) || !(rect.h > 1)) return null;
  return { x: rect.x, y: rect.y, w: rect.w, h: rect.h, tail, outline: hexColor(outline), error };
}

function hexColor(text: string): string {
  const hex = text.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(hex)) return hex;
  if (/^#[0-9a-f]{3}$/.test(hex)) return `#${[...hex.slice(1)].map((c) => c + c).join("")}`;
  return "#f472b6";
}

/** A mesma forma: a página não manda de novo o que o helper já tem. */
export function sameShape(a: GlassShape | null, b: GlassShape | null): boolean {
  if (a === null || b === null) return a === b;
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h && a.tail === b.tail && a.outline === b.outline && a.error === b.error;
}
