// Os ícones da barra de menus (spec #37008, T37021): a lista que Ajustes › Aparência mostra e que o main põe no tray.
// Cada um é uma imagem *template* do macOS (preto com transparência; o macOS pinta de branco na barra escura), em
// `app/assets/`, com o @1x e o @2x. O tray carrega o @2x num quadrado de 18 pt. A parte B do spec completa a lista com
// as propostas que o harry aprovou (#37362, T37024): os três Kiwi Cat, o kiwi e a nota com ondas. Cada um tem um id
// aqui, o texto em pt e en, e os PNG (`scripts/tray-icons.ts` os gera do SVG em `docs/design/barra-de-menus/`).

import type { TextKey } from "./i18n/index.ts";

export const TRAY_ICONS = ["waves", "cat", "cat-smile", "cat-line", "kiwi", "note"] as const;
export type TrayIconId = (typeof TRAY_ICONS)[number];

/** O de sempre: as ondas do ditado. */
export const DEFAULT_TRAY_ICON: TrayIconId = "waves";

export const isTrayIconId = (v: unknown): v is TrayIconId => (TRAY_ICONS as readonly unknown[]).includes(v);

/**
 * O nome do arquivo em `app/assets/`. As ondas guardam o nome de antes (`trayTemplate`), que os builds e o `.app`
 * conhecem; os novos são `tray-<id>Template`. O "Template" no fim é a convenção do macOS para imagem template.
 */
export function trayIconFile(id: TrayIconId, scale: 1 | 2 = 2): string {
  const base = id === "waves" ? "trayTemplate" : `tray-${id}Template`;
  return scale === 2 ? `${base}@2x.png` : `${base}.png`;
}

/** O nome de cada ícone na tela (o `aria-label` da opção). */
export const TRAY_ICON_LABEL_KEYS: Record<TrayIconId, TextKey> = {
  waves: "appearance.trayIcon.waves",
  cat: "appearance.trayIcon.cat",
  "cat-smile": "appearance.trayIcon.catSmile",
  "cat-line": "appearance.trayIcon.catLine",
  kiwi: "appearance.trayIcon.kiwi",
  note: "appearance.trayIcon.note",
};
