// Os cartões de atualização do hub (spec #5000, T5005), como os do Channels (`SideCards`): empilhados no canto de baixo
// à esquerda, longe do Kiwi e do balão (do outro lado), iguais em toda aba, e só somem quando o estado muda. Cada um é
// uma linha de texto com o botão à direita. A conta de quais cartões aparecem fica no `updateCards.ts`.

import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { formatNumber } from "../../src/shared/i18n/index.ts";
import type { UpdatesView } from "../../src/shared/ui-contract.ts";
import { api, has, reportError } from "../src/api.ts";
import { appLocale, useT } from "../src/i18n.ts";
import { Button } from "../src/kit/index.tsx";
import { cardKey, type UpdateCard, updateCards } from "./updateCards.ts";

/** O estado das atualizações do app: o do `app.about` ao abrir, e cada `updates.status` depois. */
function useUpdatesView(): [UpdatesView | null, (v: UpdatesView) => void] {
  const [view, setView] = useState<UpdatesView | null>(null);
  useEffect(() => {
    let alive = true;
    let heard = false;
    const off = api.updates.onStatus((v) => {
      heard = true;
      if (alive) setView(v);
    });
    // Um extra: sem resposta (um engine sem o Sobre), só não há cartão do app.
    if (has("app.about")) {
      api.app.about().then(
        (a) => alive && !heard && setView(a.updates),
        () => {},
      );
    }
    return () => {
      alive = false;
      off();
    };
  }, []);
  return [view, setView];
}

/** A aparência nova que espera (a mesma da faixa das outras janelas): o `ui.status` ao abrir e o `ui.updateReady`. */
function useLookPending(): [string | null, (v: string | null) => void] {
  const [pending, setPending] = useState<string | null>(null);
  useEffect(() => {
    if (!has("ui.status")) return;
    let alive = true;
    let heard = false;
    const off = api.ui.onUpdateReady((s) => {
      heard = true;
      if (alive) setPending(s.pending);
    });
    api.ui.status().then(
      (s) => alive && !heard && setPending(s.pending),
      () => {},
    );
    return () => {
      alive = false;
      off();
    };
  }, []);
  return [pending, setPending];
}

/**
 * O "Buscar atualizações" de Ajustes (T25110): desligado, nenhum cartão, também com uma versão já baixada (o app a segue
 * `ready` para o menu e o Sobre). Sem a resposta, ligado, como o padrão.
 */
function useCheckUpdates(): boolean {
  const [on, setOn] = useState(true);
  useEffect(() => {
    // Fora do app (o Vite dos roteiros) não há engine, e o `invoke` lança na hora: o hub segue, sem cartão nenhum.
    if (!has("settings.get")) return;
    let alive = true;
    let heard = false;
    const off = api.settings.onChanged((s) => {
      heard = true;
      if (alive) setOn(s.checkUpdates !== false);
    });
    api.settings.get().then(
      (s) => alive && !heard && setOn(s.checkUpdates !== false),
      () => {},
    );
    return () => {
      alive = false;
      off();
    };
  }, []);
  return on;
}

/**
 * O espaço dos cartões no fim das listas: com eles à vista, a altura deles vai ao `.kn-hub` (`--kn-update-cards-h` e o
 * `data-update-cards`), e o hub.css a soma ao fim das áreas que rolam. Assim o último item de uma lista sobe acima dos
 * cartões e dá para clicar.
 */
function useReserve() {
  const [el, setEl] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const hub = el?.closest<HTMLElement>(".kn-hub");
    if (!el || !hub) return;
    const place = () => hub.style.setProperty("--kn-update-cards-h", `${Math.ceil(el.getBoundingClientRect().height)}px`);
    place();
    hub.dataset.updateCards = "true";
    const ro = new ResizeObserver(place);
    ro.observe(el);
    return () => {
      ro.disconnect();
      delete hub.dataset.updateCards;
      hub.style.removeProperty("--kn-update-cards-h");
    };
  }, [el]);
  return setEl;
}

export function UpdateCards({ onAbout }: { onAbout: () => void }) {
  const { t } = useT();
  const [view, setView] = useUpdatesView();
  const [look, setLook] = useLookPending();
  const checkUpdates = useCheckUpdates();
  // O `applying` não diz a versão: o cartão "pronta" fica com a do último `ready`, com o "Reiniciando…".
  const lastReady = useRef<string | null>(null);
  if (view?.state === "ready") lastReady.current = view.version;
  const [busy, setBusy] = useState<"look" | "restart" | null>(null);
  const reserve = useReserve();

  const cards = updateCards(view, look, lastReady.current, checkUpdates);
  if (!cards.length) return null;

  const switchLook = () => {
    setBusy("look");
    // No app, a página recarrega na UI nova e a promessa pode não voltar.
    api.ui.reload().then((s) => setLook(s.pending), reportError).finally(() => setBusy(null));
  };
  const restart = () => {
    setBusy("restart");
    // No app, ele fecha, troca e reabre; se a promessa voltar, é que não reiniciou, e o estado novo diz o porquê.
    api.updates.apply().then(setView, reportError).finally(() => setBusy(null));
  };

  return (
    <section className="kn-update-cards" aria-label={t("updateCards.label")} ref={reserve}>
      <ul role="status">
        {cards.map((c) => (
          <Card key={cardKey(c)} card={c} busy={busy} onSwitch={switchLook} onRestart={restart} onAbout={onAbout} />
        ))}
      </ul>
    </section>
  );
}

function Card({ card, busy, onSwitch, onRestart, onAbout }: { card: UpdateCard; busy: "look" | "restart" | null; onSwitch: () => void; onRestart: () => void; onAbout: () => void }) {
  const { t } = useT();
  const percent = (pct: number) => formatNumber(appLocale().locale, pct / 100, { style: "percent" });
  switch (card.kind) {
    case "look":
      return (
        <li className="kn-update-card" data-kind="look">
          <span className="kn-update-card-text">{t("uiUpdate.ready")}</span>
          <Button variant="primary" disabled={busy === "look"} onClick={onSwitch}>
            {t("updateCards.switch")}
          </Button>
        </li>
      );
    case "downloading":
      return (
        <li className="kn-update-card" data-kind="downloading">
          <span className="kn-update-card-text">
            {t("updateCards.downloading", { version: card.version })}
            {/* O número muda a cada pedaço: o leitor de tela o lê na barra, e não a cada mudança do texto. */}
            {card.pct !== null ? <span className="kn-update-card-pct" aria-hidden="true">{` · ${percent(card.pct)}`}</span> : null}
          </span>
          <span
            className="kn-update-card-bar"
            role="progressbar"
            aria-label={t("updateCards.downloading", { version: card.version })}
            aria-valuemin={0}
            aria-valuemax={100}
            {...(card.pct === null ? { "data-indeterminate": "" } : { "aria-valuenow": card.pct })}
          >
            <span className="kn-update-card-fill" style={card.pct === null ? undefined : { inlineSize: `${card.pct}%` }} />
          </span>
        </li>
      );
    case "ready": {
      const restarting = card.applying || busy === "restart";
      return (
        <li className="kn-update-card" data-kind="ready" data-restarting={restarting ? "true" : undefined}>
          <span className="kn-update-card-text">{t("updateCards.ready", { version: card.version })}</span>
          <Button variant="primary" disabled={restarting} onClick={onRestart}>
            {restarting ? t("updateCards.restarting") : t("updateCards.restart")}
          </Button>
        </li>
      );
    }
    case "error":
      return (
        <li className="kn-update-card" data-kind="error">
          <span className="kn-update-card-text">{t("updateCards.failed", { version: card.version })}</span>
          <Button onClick={onAbout}>{t("updateCards.why")}</Button>
        </li>
      );
  }
}
