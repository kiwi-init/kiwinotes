// Ajustes › Aparência › Barra de menus (spec #37008, T37021): o ícone do Kiwi na barra de menus do macOS. Cada opção
// aparece sobre uma barra clara e uma escura, como o macOS pinta a imagem template (preta na clara, branca na escura).
// Escolher salva o `trayIcon`, e o main troca o ícone na hora.
import "./trayIcon.css";

import { useEffect, useState } from "react";

import { TRAY_ICON_LABEL_KEYS, TRAY_ICONS, type TrayIconId } from "../../src/shared/tray-icons.ts";
import { api, has } from "../src/api.ts";
import { useT } from "../src/i18n.ts";
import { Row, Section } from "../src/kit/index.tsx";
import { TRAY_ICON_IMAGES } from "./trayIcons.ts";

export function TrayIconSection() {
  const { t } = useT();
  const [icon, setIcon] = useState<TrayIconId | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!has("settings.get")) return;
    api.settings.get().then(
      // Um engine de antes do 1.119.0 não manda o `trayIcon`: a seção não aparece.
      (s) => setIcon(typeof s.trayIcon === "string" ? s.trayIcon : null),
      () => setFailed(true),
    );
  }, []);

  if (icon === null) return null;

  const pick = (next: TrayIconId) => {
    if (next === icon) return;
    const before = icon;
    setIcon(next);
    setFailed(false);
    api.settings.set({ trayIcon: next }).then(
      (s) => setIcon(s.trayIcon),
      () => {
        setIcon(before);
        setFailed(true);
      },
    );
  };

  // ← e → andam pelas opções e já escolhem, como num grupo de rádio do macOS.
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const i = TRAY_ICONS.indexOf(icon);
    const next = TRAY_ICONS[Math.min(TRAY_ICONS.length - 1, Math.max(0, i + (e.key === "ArrowRight" ? 1 : -1)))]!;
    pick(next);
    (e.currentTarget as HTMLElement).querySelector<HTMLElement>(`[data-icon="${next}"]`)?.focus();
  };

  return (
    <Section title={t("appearance.trayIcon.section")}>
      <Row label={t("appearance.trayIcon")} hint={failed ? t("common.saveFailed") : t("appearance.trayIcon.hint")} />
      <div className="kn-tray-icons" role="radiogroup" aria-label={t("appearance.trayIcon")} onKeyDown={onKey}>
        {TRAY_ICONS.map((id) => {
          const on = id === icon;
          const name = t(TRAY_ICON_LABEL_KEYS[id]);
          return (
            <button key={id} type="button" role="radio" aria-checked={on} aria-label={name} tabIndex={on ? 0 : -1} data-icon={id} className="kn-tray-icon" onClick={() => pick(id)}>
              <span className="kn-tray-bars" aria-hidden="true">
                <span className="kn-tray-bar" data-bar="light">
                  <img src={TRAY_ICON_IMAGES[id]} alt="" width={18} height={18} draggable={false} />
                </span>
                <span className="kn-tray-bar" data-bar="dark">
                  <img src={TRAY_ICON_IMAGES[id]} alt="" width={18} height={18} draggable={false} />
                </span>
              </span>
              <span className="kn-tray-icon-name">{name}</span>
            </button>
          );
        })}
      </div>
    </Section>
  );
}
