// As imagens dos ícones da barra de menus na tela (spec #37008, T37021): os mesmos PNG template que o tray carrega, de
// `app/assets/`. O `Record` obriga todo ícone de `TRAY_ICONS` a ter a sua.
import type { TrayIconId } from "../../src/shared/tray-icons.ts";
import noteIcon from "../../assets/tray-noteTemplate@2x.png";
import wavesIcon from "../../assets/trayTemplate@2x.png";

export const TRAY_ICON_IMAGES: Record<TrayIconId, string> = {
  waves: wavesIcon,
  note: noteIcon,
};
