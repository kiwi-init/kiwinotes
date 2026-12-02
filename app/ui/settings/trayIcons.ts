// As imagens dos ícones da barra de menus na tela (spec #37008, T37021): os mesmos PNG template que o tray carrega, de
// `app/assets/`. O `Record` obriga todo ícone de `TRAY_ICONS` a ter a sua.
import type { TrayIconId } from "../../src/shared/tray-icons.ts";
import catLineIcon from "../../assets/tray-cat-lineTemplate@2x.png";
import catSmileIcon from "../../assets/tray-cat-smileTemplate@2x.png";
import catIcon from "../../assets/tray-catTemplate@2x.png";
import kiwiIcon from "../../assets/tray-kiwiTemplate@2x.png";
import noteIcon from "../../assets/tray-noteTemplate@2x.png";
import wavesIcon from "../../assets/trayTemplate@2x.png";

export const TRAY_ICON_IMAGES: Record<TrayIconId, string> = {
  waves: wavesIcon,
  cat: catIcon,
  "cat-smile": catSmileIcon,
  "cat-line": catLineIcon,
  kiwi: kiwiIcon,
  note: noteIcon,
};
