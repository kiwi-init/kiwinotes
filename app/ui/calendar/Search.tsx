// A busca de itens do Calendário (T34778, spec #34706, régua 1.11): a folha da tecla `/` e da lupa. O campo busca em
// todas as notas, em qualquer data (o `calendar.search` do main), pelo título, pelo projeto e pelo texto; a lista anda
// com ↑ e ↓, e o Enter ou o clique vão até o item e o abrem (quem abre é a tela, pelo `onPick`). Como as outras folhas,
// leva o foco, fecha com o Esc e com o clique fora, e devolve o foco para onde estava.

import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useId, useRef, useState } from "react";

import { CALENDAR_LIMITS, type CalendarItem, type CalendarSearchResult } from "../../src/shared/calendar.ts";
import { useT } from "../src/i18n.ts";
import { NO_TEXT_ASSIST } from "../src/textAssist.ts";
import { whenLine } from "./format.ts";
import { useSheet } from "./KeySheets.tsx";
import { nowOf } from "./source.ts";

/** A espera depois da última tecla antes de buscar: cada letra não vira uma leitura de todas as notas. */
export const SEARCH_WAIT_MS = 120;

export function ItemSearch({ search, onPick, onClose }: { search(query: string): Promise<CalendarSearchResult>; onPick(item: CalendarItem): void; onClose(): void }) {
  const { t, locale } = useT();
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const list = useId();
  const [query, setQuery] = useState("");
  // `null`: nada buscado ainda (o campo vazio); o resultado fica até o próximo chegar, sem piscar a lista.
  const [found, setFound] = useState<CalendarSearchResult | null>(null);
  const [failed, setFailed] = useState(false);
  const [active, setActive] = useState(0);
  useSheet(box, onClose);
  useEffect(() => field.current?.focus(), []);

  const seq = useRef(0);
  useEffect(() => {
    const mine = ++seq.current;
    if (!query.trim()) {
      setFound(null);
      setFailed(false);
      return;
    }
    const timer = setTimeout(() => {
      search(query).then(
        (r) => {
          if (mine !== seq.current) return;
          setFound(r);
          setFailed(false);
          setActive(0);
        },
        (e) => {
          console.error("[calendar] busca", e);
          if (mine === seq.current) setFailed(true);
        },
      );
    }, SEARCH_WAIT_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  const hits = found?.items ?? [];
  const optionId = (i: number) => `${list}-${i}`;
  // A opção ativa fica à vista quando a lista rola.
  useEffect(() => document.getElementById(optionId(active))?.scrollIntoView({ block: "nearest" }), [active, found]);

  const onKey = (e: ReactKeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!hits.length) return;
      e.preventDefault();
      const by = e.key === "ArrowDown" ? 1 : -1;
      setActive((a) => (a + by + hits.length) % hits.length);
      return;
    }
    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      const hit = hits[active];
      if (!hit) return;
      e.preventDefault();
      onPick(hit);
    }
  };

  const thisYear = new Date(nowOf()).getFullYear();
  const status = failed
    ? t("calendar.search.failed")
    : found && !hits.length
      ? t("calendar.search.none")
      : found && found.total > hits.length
        ? t("calendar.search.more", { shown: hits.length, total: found.total })
        : !query.trim()
          ? t("calendar.search.hint")
          : "";

  return (
    <div ref={box} className="kn-cal-sheet kn-cal-search" role="dialog" aria-modal="true" aria-label={t("calendar.search.title")} onKeyDown={onKey}>
      <input
        ref={field}
        type="search"
        name="search"
        role="combobox"
        aria-label={t("calendar.search.title")}
        aria-expanded={hits.length > 0}
        aria-controls={list}
        aria-autocomplete="list"
        aria-activedescendant={hits.length ? optionId(active) : undefined}
        placeholder={t("calendar.search.placeholder")}
        maxLength={CALENDAR_LIMITS.searchQuery}
        {...NO_TEXT_ASSIST}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <ul id={list} role="listbox" aria-label={t("calendar.search.results")} hidden={!hits.length}>
        {hits.map((h, i) => (
          <li key={h.id} id={optionId(i)} role="option" aria-selected={i === active} data-kind={h.kind} data-id={h.id} data-done={h.done ? "" : undefined} onPointerMove={() => setActive(i)} onClick={() => onPick(h)}>
            <span className="kn-cal-search-dot" aria-hidden="true" />
            <span className="kn-cal-search-title">{h.title}</span>
            <span className="kn-cal-search-when">
              {whenLine(h, locale, t("calendar.allDay"), t("calendar.nextDay"), (n) => t("calendar.nextDays", { n }), Number(h.start.slice(0, 4)) !== thisYear)}
              {h.project ? ` · ${h.project}` : ""}
            </span>
          </li>
        ))}
      </ul>
      <p className="kn-cal-muted" role="status" aria-live="polite">
        {status}
      </p>
    </div>
  );
}
