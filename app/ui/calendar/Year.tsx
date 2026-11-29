// A vista do Ano (T34785, spec #34706, régua 10.7): os 12 meses em miniatura, como no Mac (⌘4) e no Google. O dia com
// itens fica tingido com a cor do 1º tipo dele, com um ponto por tipo (até três); o clique num dia abre o Dia, e o nome
// do mês abre o Mês. A semana abre no dia do sistema (T34771). Rola como as outras vistas, pelo WebKit, sem nada que
// segure o trackpad.
//
// Teclado: os dias são um grupo só no Tab (um dia com o foco por vez). As setas andam um dia (← →) ou uma semana (↑ ↓)
// dentro do ano; Enter ou espaço abrem o Dia. As setas são do Ano e não trocam o período (o `ARROW_OWNERS` de keys.ts).

import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";

import { addDays, type CalendarItem } from "../../src/shared/calendar.ts";
import { useT } from "../src/i18n.ts";
import { useClock } from "./clock.ts";
import { longDay, monthName, weekdayLetters } from "./format.ts";
import { dayMarks, weekday } from "./model.ts";

/** Quantos pontos um dia mostra: os tipos além disso já estão na tinta e no nome lido. */
export const YEAR_DOTS = 3;

const STEP: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

export function YearGrid({ anchor, items, today, onDay, onMonth }: { anchor: string; items: readonly CalendarItem[]; today: string; onDay(day: string): void; onMonth(day: string): void }) {
  const { t, locale } = useT();
  const { weekStart } = useClock();
  const year = anchor.slice(0, 4);
  const from = `${year}-01-01`;
  const to = `${Number(year) + 1}-01-01`;
  const marks = useMemo(() => dayMarks(items, from, to), [items, from, to]);
  const letters = weekdayLetters(locale, weekStart);
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`);

  // O dia que fica no Tab: o da âncora (o "Hoje", o "Ir para a data" e o ‹ › a mudam).
  const [focusDay, setFocusDay] = useState(anchor);
  useEffect(() => setFocusDay(anchor), [anchor]);
  const root = useRef<HTMLDivElement>(null);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = STEP[e.key];
    const cur = (e.target as HTMLElement).dataset?.day;
    if (step === undefined || !cur || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    e.preventDefault();
    const next = addDays(cur, step);
    if (next < from || next >= to) return;
    setFocusDay(next);
    root.current?.querySelector<HTMLElement>(`.kn-cal-yday[data-day="${next}"]`)?.focus();
  };

  return (
    <div className="kn-cal-year" ref={root} onKeyDown={onKeyDown}>
      {months.map((ym) => {
        const first = `${ym}-01`;
        const lead = (weekday(first) - weekStart + 7) % 7;
        const n = new Date(Number(year), Number(ym.slice(5)), 0).getDate();
        const name = monthName(ym, locale);
        return (
          <section key={ym} className="kn-cal-ymonth" data-month={ym} data-current={today.slice(0, 7) === ym ? "" : undefined} aria-label={name}>
            <h3>
              <button type="button" className="kn-cal-ymonth-name" onClick={() => onMonth(first)}>
                {name}
              </button>
            </h3>
            <div className="kn-cal-ygrid">
              {letters.map((l, i) => (
                <span key={`w${i}`} className="kn-cal-ywd" aria-hidden="true">
                  {l}
                </span>
              ))}
              {Array.from({ length: lead }, (_, i) => (
                <span key={`b${i}`} aria-hidden="true" />
              ))}
              {Array.from({ length: n }, (_, i) => {
                const d = `${ym}-${String(i + 1).padStart(2, "0")}`;
                const m = marks.get(d);
                const said = longDay(d, locale);
                return (
                  <button
                    key={d}
                    type="button"
                    className="kn-cal-yday"
                    data-day={d}
                    data-today={d === today ? "" : undefined}
                    data-kind={m?.kinds[0]}
                    data-kinds={m ? m.kinds.join(" ") : undefined}
                    aria-current={d === today ? "date" : undefined}
                    aria-label={m ? t("calendar.year.day", { day: said, n: m.count }) : t("calendar.year.empty", { day: said })}
                    tabIndex={d === focusDay ? 0 : -1}
                    onFocus={() => setFocusDay(d)}
                    onClick={() => onDay(d)}
                  >
                    <span className="kn-cal-yday-n">{i + 1}</span>
                    <span className="kn-cal-ydots" aria-hidden="true">
                      {m?.kinds.slice(0, YEAR_DOTS).map((k) => (
                        <i key={k} data-kind={k} />
                      ))}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
