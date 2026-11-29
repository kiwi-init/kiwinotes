// O Calendário no escuro (T34789, spec #34706, régua 8.2), medido na página e não só no print: o fundo da aba é
// escuro, nenhuma superfície grande ficou clara (uma cor do claro esquecida no escuro) e cada texto à vista tem
// contraste com o fundo que está mesmo atrás dele. Os roteiros do Calendário chamam o `darkCheck` na vez do escuro.
import assert from "node:assert/strict";
import type { Page } from "playwright-core";

/**
 * O contraste mínimo de cada texto, como o WCAG pede para texto grande e para os controles (o AA de 3:1). Fica de fora
 * o que é apagado de propósito nos dois temas: os dias de fora do mês no Mês (`[data-out]`, ~2,1:1 no claro e ~2,4:1
 * no escuro, como no Calendário do Mac).
 */
export const DARK_MIN_CONTRAST = 3;

export interface DarkReport {
  /** A luminância do fundo da aba (0 é preto, 1 é branco). */
  background: number;
  /** Quantos textos à vista foram medidos. */
  texts: number;
  /** O texto de menor contraste. */
  worst: { text: string; ratio: number; where: string };
  /** Os textos abaixo do mínimo. */
  low: { text: string; ratio: number; where: string }[];
  /** As superfícies claras (luminância acima de 0,5) com mais de 2000 px² à vista. */
  light: { where: string; luminance: number; area: number }[];
}

/** Mede o escuro dentro de `scope` (um seletor), na página como está agora. */
export function darkReport(p: Page, scope: string, min = DARK_MIN_CONTRAST): Promise<DarkReport> {
  return p.evaluate(
    ([scope, min]) => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const c = canvas.getContext("2d", { willReadFrequently: true })!;
      /** Qualquer cor do CSS (rgb, oklch, color-mix…) em [r, g, b, a], de 0 a 255 e de 0 a 1. */
      const rgba = (css: string): [number, number, number, number] => {
        c.clearRect(0, 0, 1, 1);
        c.fillStyle = "#000";
        c.fillStyle = css;
        c.fillRect(0, 0, 1, 1);
        const [r, g, b, a] = c.getImageData(0, 0, 1, 1).data as unknown as number[];
        return [r!, g!, b!, a! / 255];
      };
      const over = (top: number[], under: number[]) => [0, 1, 2].map((i) => top[i]! * top[3]! + under[i]! * (1 - top[3]!)).concat(1);
      const lum = (x: number[]) => {
        const ch = x.slice(0, 3).map((v) => {
          const s = v / 255;
          return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
      };
      const ratio = (a: number[], b: number[]) => {
        const [l1, l2] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
        return (l1 + 0.05) / (l2 + 0.05);
      };
      /** O fundo que está atrás de `el`: as camadas dos ancestrais, da de baixo para a de cima. */
      const backOf = (el: Element) => {
        const layers: number[][] = [];
        for (let e: Element | null = el; e; e = e.parentElement) {
          const bg = rgba(getComputedStyle(e).backgroundColor);
          if (bg[3] > 0) layers.push(bg);
          if (bg[3] >= 1) break;
        }
        let base = [0, 0, 0, 1];
        if (!layers.length || layers[layers.length - 1]![3]! < 1) base = rgba(getComputedStyle(document.documentElement).backgroundColor || "#000");
        if (base[3]! < 1) base = over(base, [255, 255, 255, 1]);
        return layers.reverse().reduce((under, top) => over(top, under), base);
      };
      const opacityOf = (el: Element) => {
        let o = 1;
        for (let e: Element | null = el; e; e = e.parentElement) o *= Number(getComputedStyle(e).opacity);
        return o;
      };
      const where = (el: Element) => {
        const cls = (el.getAttribute("class") ?? "").split(/\s+/).filter(Boolean).slice(0, 2).join(".");
        return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ""}`;
      };
      const root = document.querySelector(scope);
      if (!root) throw new Error(`sem ${scope}`);
      const view = { w: innerWidth, h: innerHeight };
      const visible = (el: Element) => {
        const r = el.getBoundingClientRect();
        if (r.width < 1 || r.height < 1 || r.bottom < 0 || r.right < 0 || r.top > view.h || r.left > view.w) return false;
        const s = getComputedStyle(el);
        return s.visibility !== "hidden" && s.display !== "none" && !el.closest("[aria-hidden='true'], [hidden]");
      };
      const dimmed = (el: Element) => !!el.closest("[data-out]");

      const texts: { text: string; ratio: number; where: string }[] = [];
      const light: { where: string; luminance: number; area: number }[] = [];
      for (const el of [root, ...root.querySelectorAll("*")]) {
        if (!visible(el)) continue;
        const s = getComputedStyle(el);
        const bg = rgba(s.backgroundColor);
        if (bg[3] >= 0.5) {
          const r = el.getBoundingClientRect();
          const area = Math.max(0, Math.min(r.right, view.w) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, view.h) - Math.max(r.top, 0));
          const l = lum(backOf(el));
          if (l > 0.5 && area > 2000) light.push({ where: where(el), luminance: Math.round(l * 100) / 100, area: Math.round(area) });
        }
        const own = [...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent ?? "").join("").trim();
        if (!own || dimmed(el)) continue;
        const back = backOf(el);
        const fg = rgba(s.color);
        fg[3] *= opacityOf(el);
        texts.push({ text: own.slice(0, 40), ratio: Math.round(ratio(over(fg, back), back) * 100) / 100, where: where(el) });
      }
      texts.sort((a, b) => a.ratio - b.ratio);
      return {
        background: Math.round(lum(backOf(root)) * 1000) / 1000,
        texts: texts.length,
        worst: texts[0] ?? { text: "", ratio: 0, where: "" },
        low: texts.filter((t) => t.ratio < min),
        light,
      };
    },
    [scope, min] as const,
  );
}

/** O escuro de verdade em `scope`: fundo escuro, nenhuma superfície clara e todo texto com o contraste mínimo. */
export async function darkCheck(p: Page, scope: string, what: string, min = DARK_MIN_CONTRAST): Promise<DarkReport> {
  const r = await darkReport(p, scope, min);
  assert.ok(r.texts > 0, `${what}: nenhum texto à vista em ${scope}`);
  assert.ok(r.background < 0.05, `${what}: o fundo não é escuro (luminância ${r.background})`);
  assert.deepEqual(r.light, [], `${what}: superfície clara no escuro`);
  assert.deepEqual(r.low, [], `${what}: texto com contraste abaixo de ${min}:1 no escuro`);
  return r;
}

/**
 * Na vez do escuro de um roteiro, o `darkCheck` de `scope`, e a linha do `ok`; no claro, nada (`null`). O `what` diz
 * a tela, como "en: a Semana com as barras".
 */
export async function ifDark(p: Page, theme: "light" | "dark", scope: string, what: string): Promise<string | null> {
  if (theme !== "dark") return null;
  const r = await darkCheck(p, scope, what);
  return `${what}, no escuro: fundo ${r.background}, ${r.texts} textos com contraste de ${r.worst.ratio}:1 ou mais, nenhuma superfície clara`;
}
