// As vistas da aba Calendário (T32155): a grade das horas (Dia e Semana), o Mês e a Agenda. Cada item é uma caixa
// arredondada só com o fundo na cor do tipo, sem barra de cor do lado (harry #32145). O hover, o arrastar e o painel
// largo são da tela (Calendar.tsx); aqui só se desenha.

import { createContext, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";

import { type CalendarItem, dayCountOf } from "../../src/shared/calendar.ts";
import { useT } from "../src/i18n.ts";
import { hourLabel, timeText, useClock } from "./clock.ts";
import { agendaHead, dayHead, daysLater, spokenItem, timeRange, weekdayNames } from "./format.ts";
import { HOUR_PX_DEFAULT, scrollToMinute } from "./gestures.ts";
import { type BarPiece, barLanes, clockOf, fitColumns, isBar, itemsOfDay, layoutDay, type MoreRun, nowMinutes, stripFit } from "./model.ts";

/**
 * A altura de uma hora na grade, em px (T34768): a pinça e o ⌘+ e ⌘− a mudam, e ela fica guardada. A tela
 * (Calendar.tsx) a dá; as vistas a leem daqui.
 */
export const HourContext = createContext(HOUR_PX_DEFAULT);
const useHourPx = () => useContext(HourContext);

/** O minuto do dia no ponto `y` (em px da janela) de uma coluna de dia, que tem as 24 horas de altura. */
export const minuteAt = (col: Element, y: number): number => {
  const r = col.getBoundingClientRect();
  return r.height > 0 ? ((y - r.top) / r.height) * 24 * 60 : 0;
};
/** A largura mínima de um item lado a lado, em px: com menos, o grupo mostra um "+N" no lugar das últimas colunas. */
export const MIN_ITEM_PX = 44;

/**
 * Onde um item fica na coluna do dia: as `cols` colunas do grupo dividem a largura, e ele ocupa `span` delas a partir
 * da `col`. Sozinho (1 coluna), a largura cheia. Os 3 px de cada lado e o 1 px entre vizinhos são o respiro.
 */
export function columnStyle(col: number, cols: number, span = 1): CSSProperties {
  const w = 100 / cols;
  return { left: `calc(${+(w * col).toFixed(4)}% + 3px)`, width: `calc(${+(w * span).toFixed(4)}% - ${cols > 1 && col + span < cols ? 4 : 6}px)` };
}

/** Quantas colunas de item cabem num dia de `px` de largura (sem medida ainda, todas). */
export const columnsThatFit = (px: number | null) => (px == null ? Infinity : Math.max(2, Math.floor((px - 6) / MIN_ITEM_PX)));

/** Quantos itens cabem num dia do Mês antes do "+n". */
const MONTH_MAX = 3;

export type DragMode = "move" | "resize" | "resize-top";

/** O rascunho do clique ou do arrastar no vazio (spec #34706, ponto 5): o dia e os minutos desde a meia-noite. */
export interface Draft {
  day: string;
  from: number;
  to: number;
}

/** O que as vistas avisam à tela. */
export interface ItemHandlers {
  onEnter(item: CalendarItem, el: HTMLElement): void;
  onLeave(): void;
  onPointerDown(e: ReactPointerEvent<HTMLElement>, item: CalendarItem, mode: DragMode): void;
  onOpen(item: CalendarItem, el: HTMLElement): void;
  /** O botão apertado no vazio de uma coluna da grade, nos minutos desde a meia-noite. */
  onSlotDown?(e: ReactPointerEvent<HTMLElement>, day: string, minute: number): void;
  /** O clique no vazio de um dia do Mês. */
  onEmptyDay?(day: string, el: HTMLElement): void;
  /** As setas no item com o foco: andar entre os itens, e com o ⌥, mover o item (1.7, 1.8). */
  onArrow?(e: ReactKeyboardEvent<HTMLElement>, item: CalendarItem): void;
}

export interface ItemState {
  openId: string | null;
  dragId: string | null;
  pulseId: string | null;
  kiwiFace: string | null;
}

/** As linhas das barras de vários dias num dia (T34781): o pedaço de cada barra, ou o espaço da linha vazia. */
function BarSlots({ pieces, h, s }: { pieces: readonly (BarPiece | null)[]; h: ItemHandlers; s: ItemState }) {
  return (
    <>
      {pieces.map((p, lane) =>
        p ? (
          <ItemBox key={p.item.id} item={p.item} h={h} s={s} className="kn-cal-chip kn-cal-bar" piece={p}>
            <b>{p.head ? p.item.title : "\u00a0"}</b>
          </ItemBox>
        ) : (
          <div key={`gap-${lane}`} className="kn-cal-chip kn-cal-bar-gap" aria-hidden="true">
            <b>{"\u00a0"}</b>
          </div>
        ),
      )}
    </>
  );
}

function ItemBox({ item, h, s, style, children, className = "", piece }: { item: CalendarItem; h: ItemHandlers; s: ItemState; style?: CSSProperties; children: ReactNode; className?: string; piece?: BarPiece }) {
  const { t, locale } = useT();
  useClock();
  const line = item.source?.line;
  return (
    <div
      className={`kn-cal-item ${className}`}
      role="button"
      // Uma barra de vários dias tem um pedaço por dia: só o primeiro à vista entra no Tab (T34781).
      tabIndex={piece && !piece.head ? -1 : 0}
      data-bar-first={piece?.first ? "" : undefined}
      data-bar-last={piece?.last ? "" : undefined}
      data-bar-head={piece?.head ? "" : undefined}
      data-id={item.id}
      data-kind={item.kind}
      data-path={item.source?.path}
      data-line={line == null ? undefined : line + 1}
      data-open={s.openId === item.id ? "" : undefined}
      data-dragging={s.dragId === item.id ? "" : undefined}
      data-pulse={s.pulseId === item.id ? "" : undefined}
      data-done={item.done ? "" : undefined}
      data-readonly={item.readOnly ? "" : undefined}
      aria-label={spokenItem(item, locale, t)}
      style={style}
      onMouseEnter={(e) => h.onEnter(item, e.currentTarget)}
      onMouseLeave={() => h.onLeave()}
      onFocus={(e) => h.onEnter(item, e.currentTarget)}
      onBlur={() => h.onLeave()}
      onPointerDown={(e) => h.onPointerDown(e, item, "move")}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          h.onOpen(item, e.currentTarget);
        } else h.onArrow?.(e, item);
      }}
    >
      {children}
      {item.notify !== "none" && s.kiwiFace && (!piece || piece.head) ? <img className="kn-cal-kiwi-mark" src={s.kiwiFace} alt="" /> : null}
    </div>
  );
}

/** A grade das horas: os dias em colunas, a faixa do dia todo em cima e a linha vermelha do agora. */
/** Abaixo disto, a caixa tem uma linha só: o item curto e o rascunho curto (meia hora tem 21 px). */
const SHORT_PX = 34;
const draftHeight = (d: Draft, hourPx: number) => Math.max(18, ((d.to - d.from) / 60) * hourPx - 3);
/** O id do rascunho no arranjo do dia: nunca é o de um item de verdade. */
const DRAFT_ID = "\u0000rascunho";
/** O rascunho como um item, só para o arranjo lado a lado (`layoutDay`). */
const draftItem = (day: string, d: Draft): CalendarItem => ({
  id: DRAFT_ID, kind: "task", title: "", project: null, start: `${day}T${clockOf(d.from)}`, end: `${day}T${clockOf(d.to)}`, allDay: false, notify: "none", readOnly: true, source: null,
});

export function TimeGrid({ days, items, today, now, h, s, draft, nowTick = 0, scrollRef }: { days: string[]; items: CalendarItem[]; today: string; now: number; h: ItemHandlers; s: ItemState; draft?: Draft | null; nowTick?: number; scrollRef?: (el: HTMLDivElement | null) => void }) {
  const { t, locale } = useT();
  const hourPx = useHourPx();
  const scroller = useRef<HTMLDivElement>(null);
  const cols = { gridTemplateColumns: `52px repeat(${days.length}, minmax(0, 1fr))` };
  // A faixa do dia todo abre inteira pelo "+N" de qualquer dia, e fecha pelo "Mostrar menos" (10.8).
  const [allOpen, setAllOpen] = useState(false);
  // Vários dias (T34781): na Semana e no Dia, o dia todo de mais de um dia e o com hora de 24 h ou mais viram barras na
  // faixa de cima, e saem da grade. No Dia, o pedaço daquele dia leva o título (na grade, o bloco de 00:00 a 24:00 o
  // deixava na meia-noite, fora da vista).
  const bars = barLanes(items, days);
  const grid = items.filter((i) => i.allDay || !isBar(i));
  const allDay = days.map((d) => itemsOfDay(items, d).filter((i) => i.allDay && !isBar(i)));
  // O teto da faixa (10.8) conta as linhas de barra e os itens de um dia; o que passa vai para o "+N".
  const strip = stripFit(bars.pieces, bars.lanes, allDay, allOpen);
  const allFolds = strip.folds;
  // Com hoje à vista, abre (e o "Hoje" leva, `nowTick`) com a linha do agora a um terço da altura (3.4, T34768); num
  // período sem hoje, no começo do dia útil.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const nowMin = nowMinutes(today, now);
    const max = el.scrollHeight - el.clientHeight;
    if (days.includes(today) && nowMin !== null) el.scrollTop = scrollToMinute(nowMin, hourPx, el.clientHeight, max);
    else el.scrollTop = Math.min(7 * 60 + 30, 17 * 60) * (hourPx / 60);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days.length, days[0], nowTick]);
  // A largura de um dia, para saber quantos itens lado a lado cabem antes do "+N".
  const hours = useRef<HTMLDivElement>(null);
  const [colPx, setColPx] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = hours.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => setColPx((el.clientWidth - 52) / days.length);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [days.length]);
  const fit = columnsThatFit(colPx);
  const [openMore, setOpenMore] = useState<string | null>(null);
  const nowMin = nowMinutes(today, now);
  return (
    <div className="kn-cal-time" data-days={days.length}>
      <div className="kn-cal-head" style={cols}>
        <span />
        {days.map((d) => {
          const head = dayHead(d, locale);
          return (
            <span key={d} className="kn-cal-dayhead" data-day={d} data-today={d === today ? "" : undefined}>
              <span className="kn-cal-dayhead-in">
                <b>{head.n}</b>
                <span className="kn-cal-dayname">{head.weekday}</span>
              </span>
            </span>
          );
        })}
      </div>
      <div className="kn-cal-allday" style={cols}>
        <span className="kn-cal-allday-label">{t("calendar.allDay")}</span>
        {days.map((d, di) => {
          const fit = strip.days[di]!;
          return (
            <div key={d} className="kn-cal-allday-cell" data-day={d}>
              <BarSlots pieces={bars.pieces[di]!.slice(0, strip.lanes)} h={h} s={s} />
              {fit.chips.map((i) => (
                <ItemBox key={i.id} item={i} h={h} s={s} className="kn-cal-chip">
                  <b>{i.title}</b>
                </ItemBox>
              ))}
              {fit.hidden ? (
                <button type="button" className="kn-cal-cell-more kn-cal-allday-more" aria-label={t("calendar.allDayMore", { n: fit.hidden })} onClick={() => setAllOpen(true)}>
                  {t("calendar.more", { n: fit.hidden })}
                </button>
              ) : null}
              {allOpen && allFolds && di === days.length - 1 ? (
                <button type="button" className="kn-cal-cell-more kn-cal-allday-less" onClick={() => setAllOpen(false)}>
                  {t("calendar.allDayLess")}
                </button>
              ) : null}
            </div>
          );
        })}
      </div>
      <div
        className="kn-cal-scroll"
        ref={(el) => {
          scroller.current = el;
          scrollRef?.(el);
        }}
      >
        <div className="kn-cal-hours" ref={hours} style={{ ...cols, height: 24 * hourPx, "--cal-hour": `${hourPx}px` } as CSSProperties}>
          <div className="kn-cal-gutter">
            {Array.from({ length: 24 }, (_, hr) => (
              <span key={hr} className="kn-cal-hour" style={{ top: hr * hourPx }}>
                {hr ? hourLabel(hr, locale) : ""}
              </span>
            ))}
          </div>
          {days.map((d, di) => (
            <div
              key={d}
              className="kn-cal-col"
              data-day={d}
              data-today={d === today ? "" : undefined}
              onPointerDown={(e) => {
                // Só o vazio da coluna: o item, as bordas e o rascunho têm o deles.
                if (e.target !== e.currentTarget || !h.onSlotDown) return;
                const top = e.currentTarget.getBoundingClientRect().top;
                h.onSlotDown(e, d, ((e.clientY - top) / hourPx) * 60);
              }}
            >
              <DayColumn day={d} items={grid} fit={fit} last={di === days.length - 1} h={h} s={s} openMore={openMore} setOpenMore={setOpenMore} draft={draft && draft.day === d ? draft : null} />
              {d === today && nowMin !== null ? <div className="kn-cal-now" style={{ top: (nowMin / 60) * hourPx }} /> : null}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Os itens com hora de um dia: lado a lado quando se cruzam, e o "+N" quando o dia é estreito demais para todos. */
function DayColumn({ day, items, fit, last, h, s, openMore, setOpenMore, draft }: { day: string; items: CalendarItem[]; fit: number; last: boolean; h: ItemHandlers; s: ItemState; openMore: string | null; setOpenMore(key: string | null): void; draft: Draft | null }) {
  const { t } = useT();
  const hourPx = useHourPx();
  // O rascunho do criar no vazio entra no arranjo como um item: lado a lado com o que já está no horário, em vez de
  // cobri-lo (#35348). Se o dia estreito o mandasse para o "+N", ele volta à largura cheia, por cima.
  const placed = layoutDay(draft ? [...items, draftItem(day, draft)] : items, day);
  const { shown, more } = fitColumns(placed, fit);
  const draftAt = shown.find((p) => p.item.id === DRAFT_ID);
  return (
    <>
      {draft ? (
        <div
          className={draftHeight(draft, hourPx) < SHORT_PX ? "kn-cal-draft kn-cal-draft-short" : "kn-cal-draft"}
          style={{ top: (draft.from / 60) * hourPx, height: draftHeight(draft, hourPx), ...(draftAt && draftAt.cols > 1 ? columnStyle(draftAt.col, draftAt.cols, draftAt.span) : null) }}
          aria-hidden="true"
        >
          <b>{t("calendar.draft")}</b>
          <span>
            {clockOf(draft.from)}–{clockOf(draft.to)}
          </span>
        </div>
      ) : null}
      {shown.map((p) => {
        if (p.item.id === DRAFT_ID) return null;
        const top = (p.top / 60) * hourPx;
        const height = Math.max(18, ((p.bottom - p.top) / 60) * hourPx - 3);
        const short = height < SHORT_PX;
        return (
          <ItemBox
            key={p.item.id}
            item={p.item}
            h={h}
            s={s}
            className={short ? "kn-cal-block kn-cal-short" : "kn-cal-block"}
            style={{ top, height, ...columnStyle(p.col, p.cols, p.span) }}
          >
            <b>{p.item.title}</b>
            {short ? null : <span>{timeRange(p.item, t("calendar.allDay"), t("calendar.nextDay"), (n) => t("calendar.nextDays", { n }))}{p.item.project ? ` · ${p.item.project}` : ""}</span>}
            {/* No item curto (meia hora tem 21 px), o puxador de cima tomaria o lugar de arrastar: só a borda de baixo estica. */}
            {p.item.readOnly || short ? null : (
              <i
                className="kn-cal-resize kn-cal-resize-top"
                aria-label={t("calendar.resizeTop")}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  h.onPointerDown(e, p.item, "resize-top");
                }}
              />
            )}
            {p.item.readOnly ? null : (
              <i
                className="kn-cal-resize"
                aria-label={t("calendar.resize")}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  h.onPointerDown(e, p.item, "resize");
                }}
              />
            )}
          </ItemBox>
        );
      })}
      {more.map((r) => {
        const key = `${day}@${r.top}`;
        return <MoreSlot key={key} run={r} open={openMore === key || r.items.some((i) => i.id === s.dragId)} last={last} h={h} s={s} onToggle={(on) => setOpenMore(on ? key : null)} />;
      })}
    </>
  );
}

/** O "+N" de uma faixa com itens escondidos: abre a lista deles, cada um com o cartão e o arrastar de sempre. */
/** A largura da lista do "+N" e o respiro dela até o "+N" e até a borda da grade. */
const LIST_PX = 220;
const LIST_GAP = 4;
/** A altura máxima da lista (o `max-height` do calendar.css). */
const LIST_MAX_PX = 260;

function MoreSlot({ run, open, last, h, s, onToggle }: { run: MoreRun; open: boolean; last: boolean; h: ItemHandlers; s: ItemState; onToggle(on: boolean): void }) {
  const { t } = useT();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node) && !(e.target as Element | null)?.closest?.(".kn-cal-card")) onToggle(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onToggle(false);
    addEventListener("pointerdown", away);
    addEventListener("keydown", esc);
    return () => {
      removeEventListener("pointerdown", away);
      removeEventListener("keydown", esc);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  // A lista abre do lado pedido, mas sempre dentro da grade (a área que rola): medida ao abrir, ela encosta na borda
  // e fica mais estreita se a grade não tem 220 px (o Dia estreito, revisão do T34737). Na altura, ela desce do "+N" e,
  // perto do fim da parte à vista, sobe o que falta para caber (T34741).
  const list = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<CSSProperties | null>(null);
  useLayoutEffect(() => {
    const slot = ref.current;
    const grid = slot?.closest(".kn-cal-scroll");
    if (!open || !slot || !grid) return setPlace(null);
    const a = slot.getBoundingClientRect();
    const g = grid.getBoundingClientRect();
    const w = Math.min(LIST_PX, g.width - 2 * LIST_GAP);
    const want = last ? a.left - LIST_GAP - w : a.right + LIST_GAP;
    const left = Math.max(g.left + LIST_GAP, Math.min(want, g.right - LIST_GAP - w));
    const h = Math.min(list.current?.offsetHeight ?? 0, g.height - 2 * LIST_GAP);
    const top = Math.max(g.top + LIST_GAP, Math.min(a.top, g.bottom - LIST_GAP - h));
    setPlace({ left: left - a.left, right: "auto", width: w, top: top - a.top, maxHeight: Math.min(LIST_MAX_PX, g.height - 2 * LIST_GAP) });
  }, [open, last]);
  const hourPx = useHourPx();
  const top = (run.top / 60) * hourPx;
  const height = Math.max(18, ((run.bottom - run.top) / 60) * hourPx - 3);
  return (
    <div ref={ref} className="kn-cal-more" style={{ top, height, ...columnStyle(run.col, run.cols) }} data-open={open ? "" : undefined}>
      <button type="button" className="kn-cal-more-btn" aria-expanded={open} aria-label={t("calendar.moreHidden", { n: run.items.length })} onClick={() => onToggle(!open)}>
        {t("calendar.more", { n: run.items.length })}
      </button>
      {open ? (
        <div ref={list} className="kn-cal-more-list" role="group" data-side={last ? "left" : "right"} style={place ?? undefined}>
          {run.items.map((i) => (
            <ItemBox key={i.id} item={i} h={h} s={s} className="kn-cal-row kn-cal-more-item">
              <b>{i.title}</b>
              <small>{timeRange(i, t("calendar.allDay"), t("calendar.nextDay"), (n) => t("calendar.nextDays", { n }))}</small>
            </ItemBox>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** O Mês: 6 semanas, de segunda a domingo, com até 3 itens por dia e o "+n". */
export function MonthGrid({ days, anchor, items, today, h, s, onDay, draftDay }: { days: string[]; anchor: string; items: CalendarItem[]; today: string; h: ItemHandlers; s: ItemState; onDay(day: string): void; draftDay?: string | null }) {
  const { t, locale } = useT();
  const month = anchor.slice(0, 7);
  // As barras de vários dias (T34781), por semana: cada linha do Mês tem as linhas de barra dela.
  const weeks = Array.from({ length: Math.ceil(days.length / 7) }, (_, w) => barLanes(items, days.slice(w * 7, w * 7 + 7)));
  return (
    <div className="kn-cal-month">
      <div className="kn-cal-month-head">
        {weekdayNames(locale).map((w) => (
          <span key={w}>{w}</span>
        ))}
      </div>
      <div className="kn-cal-month-grid">
        {days.map((d, k) => {
          const lanes = weeks[Math.floor(k / 7)]!.pieces[k % 7]!;
          const shownLanes = lanes.slice(0, MONTH_MAX);
          const hiddenBars = lanes.slice(MONTH_MAX).filter(Boolean).length;
          // O que só passa da meia-noite fica no dia em que começa, como no Google e no Mac: no dia seguinte, o "22:00"
          // parecia um item novo daquele dia (#533). O de 24 h ou mais é uma barra.
          const list = itemsOfDay(items, d).filter((i) => !isBar(i) && (i.allDay || i.start.slice(0, 10) === d));
          const room = Math.max(0, MONTH_MAX - shownLanes.length);
          const hidden = hiddenBars + Math.max(0, list.length - room);
          return (
            <div
              key={d}
              className="kn-cal-cell"
              data-day={d}
              data-today={d === today ? "" : undefined}
              data-out={d.slice(0, 7) !== month ? "" : undefined}
              data-drafting={draftDay === d ? "" : undefined}
              onClick={(e) => {
                // O vazio do dia cria nele (spec #34706, ponto 5); o número abre o Dia e o item abre o cartão.
                if (e.target === e.currentTarget) h.onEmptyDay?.(d, e.currentTarget);
              }}
            >
              <button type="button" className="kn-cal-cell-n" onClick={() => onDay(d)}>
                {Number(d.slice(8))}
              </button>
              <BarSlots pieces={shownLanes} h={h} s={s} />
              {list.slice(0, room).map((i) => (
                <ItemBox key={i.id} item={i} h={h} s={s} className="kn-cal-chip">
                  <b>{i.title}</b>
                  {i.allDay ? null : <small>{timeText(i.start.slice(11, 16), locale)}</small>}
                </ItemBox>
              ))}
              {hidden ? (
                <button type="button" className="kn-cal-cell-more" onClick={() => onDay(d)}>
                  {t("calendar.more", { n: hidden })}
                </button>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** A Agenda: os próximos dias em lista, só os que têm algo. */
export function AgendaList({ days, items, today, h, s }: { days: string[]; items: CalendarItem[]; today: string; h: ItemHandlers; s: ItemState }) {
  const { t, locale } = useT();
  const withItems = days.map((d) => [d, itemsOfDay(items, d)] as const).filter(([, l]) => l.length);
  const first = useRef<HTMLDivElement>(null);
  useEffect(() => first.current?.scrollIntoView?.({ block: "nearest" }), []);
  if (!withItems.length) return <p className="kn-cal-empty">{t("calendar.agendaEmpty")}</p>;
  // A coluna da hora tem a mesma largura em todas as linhas, para os títulos ficarem numa coluna (T35825). Com um item
  // que passa da meia-noite ("22:00–02:00 (+2 dias)"), ela fica larga na lista inteira.
  const wide = withItems.some(([, list]) => list.some((i) => !i.allDay && !!i.end && daysLater(i) > 0));
  return (
    <div className="kn-cal-agenda" data-times={wide ? "wide" : undefined}>
      {withItems.map(([d, list], n) => (
        <section key={d} className="kn-cal-agenda-day" data-day={d} data-today={d === today ? "" : undefined} ref={n ? undefined : first}>
          <h3>{agendaHead(d, locale)}</h3>
          {list.map((i) => (
            <ItemBox key={i.id} item={i} h={h} s={s} className="kn-cal-row">
              <span className="kn-cal-row-time">{timeRange(i, t("calendar.allDay"), t("calendar.nextDay"), (n) => t("calendar.nextDays", { n }))}</span>
              <b>{i.title}</b>
              {dayCountOf(i, d).of > 1 ? <small className="kn-cal-row-days">{t("calendar.dayOf", dayCountOf(i, d))}</small> : null}
              {i.project ? <small>{i.project}</small> : null}
            </ItemBox>
          ))}
        </section>
      ))}
    </div>
  );
}
