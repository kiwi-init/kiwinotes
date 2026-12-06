// As prévias das escolhas visuais (spec #4418, T4428): as escolhas que têm prévia e quanto tempo cada uma toca. A lista
// foi confirmada pelo lead na rodada 1 (#4451): a aparência da ilha, o ditado na ilha, onde o Kiwi responde e o texto
// ao vivo. "Mostrar o que eu falei" e o Movimento ficaram fora.

export const PREVIEW_KINDS = ["island-look", "island-dictation", "island-kiwi", "live-text"] as const;
export type PreviewKind = (typeof PREVIEW_KINDS)[number];

/**
 * Quanto a prévia toca, do começo ao quadro final. Cada peça do desenho acaba antes ou junto, e o relógio da prévia usa
 * este número. O `scripts/settings-previews-check.ts` confere, no navegador, o fim de cada animação de cada opção.
 */
const MS: Record<PreviewKind, number> = {
  "island-look": 900,
  "island-dictation": 1800,
  "island-kiwi": 1900,
  "live-text": 1600,
};

export const previewMs = (kind: PreviewKind): number => MS[kind];

/** O Movimento Reduzido do app (`data-motion` na raiz) ou o Reduzir movimento do macOS. */
export function reducedMotionNow(): boolean {
  if (typeof document !== "undefined" && document.documentElement.dataset.motion === "reduced") return true;
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}
