// A aba Calendário do hub (T32155, spec #32129): as vistas Dia · Semana · Mês · Agenda (a Semana é a padrão), o
// cartão do hover, o painel largo com a animação de ida e volta, e o arrastar e o esticar dos itens. Os itens vêm das
// notas pelo main (T32154, `calendar.*`); o painel do Kiwi à direita é da parte 3 (T32156), no `.kn-cal-side`.

import "./calendar.css";

import { type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { addDays, type CalendarItem, type CalendarItems, type CalendarNotify, type CalendarUndo, type CalendarUpdate } from "../../src/shared/calendar.ts";
import { kiwiFace } from "../notes/editor/kiwi-face.ts";
import { useT } from "../src/i18n.ts";
import { type DetailActions, HIDE_MS, HoverCard, PULSE_MS, type Rect, rectIn, WIDE_PX, WidePanel, type WideState } from "./Detail.tsx";
import { actOf, applyStep, cardHeld, editable, isOccurrence, pushStep, type Step, typing } from "./edit.ts";
import { type CalendarFilter, filterStorage, type HiddenNotice, hiddenNotice, passes, readFilter, reveal, shownProjects, toggleAllProjects, toggleKind, toggleProject, writeFilter } from "./filter.ts";
import { periodTitle } from "./format.ts";
import {
  ARROW_DIRS,
  type ArrowDir,
  CALENDAR_VIEWS,
  type CalendarView,
  clockOf,
  isBar,
  isCalendarView,
  kiwiSideFits,
  type MoveTo,
  moveItem,
  movePatch,
  nearestBox,
  newItemDay,
  noteLine,
  nudgeOf,
  onDay,
  resizeItem,
  resizeTop,
  slotSpan,
  snoozePatch,
  stepAnchor,
  toolFits,
  viewRange,
  wideCoversGrid,
} from "./model.ts";
import { startClock, useClock } from "./clock.ts";
import { calendarKey, VIEW_KEY } from "./keys.ts";
import { GoToDate, KeysHelp } from "./KeySheets.tsx";
import { ItemSearch } from "./Search.tsx";
import { KiwiAskBox } from "./KiwiAsk.tsx";
import { KiwiPanel } from "./KiwiPanel.tsx";
import { trySave } from "./kiwi-panel.ts";
import { NewItem } from "./NewItem.tsx";
import { apiStore, type CalendarStore, itemsOver, nowOf, todayOf } from "./source.ts";
import { YearGrid } from "./Year.tsx";
import { AgendaList, type DragMode, type Draft, HourContext, type ItemHandlers, type ItemState, minuteAt, MonthGrid, TimeGrid } from "./views.tsx";
import { anchorHour, pinchHour, readHour, stepHour, SWIPE_IDLE, swipeStep, writeHour } from "./gestures.ts";
import { pinchFactor, zoomCommand } from "../notes/files/zoom.ts";

type Load = { state: "loading" } | { state: "ready"; data: CalendarItems } | { state: "error" };

interface Drag {
  id: string;
  mode: DragMode;
  x: number;
  y: number;
  day: string;
  moved: boolean;
  /** A prévia, em minutos e dias desde o começo do arrastar. */
  dm: number;
  dd: number;
  /** O item passou para a outra faixa da grade: do dia todo para as horas, ou das horas para o dia todo (2.7, T34765). */
  cross: MoveTo | null;
}

/** O que o arrastar faz com o item: a outra faixa, se ele passou para ela, ou o mesmo tanto em minutos e dias. */
const dragTo = (d: Drag): MoveTo => d.cross ?? { kind: "shift", dm: d.dm, dd: d.dd };
/** O que o arrastar muda no item: mover (também para a outra faixa), esticar o fim ou esticar o começo. */
const dragPatch = (item: CalendarItem, d: Drag) =>
  d.mode === "move" ? movePatch(item, dragTo(d)) : d.mode === "resize-top" ? resizeTop(item, d.dm) : resizeItem(item, d.dm);

/** O arrastar ou o ⌥ + seta numa vez de uma repetição, esperando o "só esta vez" ou "a série" (lead #35123). */
interface MoveAsk {
  item: CalendarItem;
  patch: { start: string; end?: string | null; allDay?: boolean };
  /** Do teclado: o ⌥ + seta soma aqui enquanto a pergunta está aberta, e o foco volta ao item no fim. */
  nudge?: { dm: number; dd: number };
}


/** O "+ Novo" aberto: pelo botão (sem nada), pelo vazio da grade (o dia, a hora e o rascunho) ou pelo vazio do Mês. */
interface Creating {
  day?: string;
  time?: string;
  end?: string;
  /** Onde o formulário abre, ao lado do rascunho ou do dia (na tela, relativo ao `.kn-cal`). */
  near?: Rect;
  draft?: Draft;
  monthDay?: string;
}

/** O botão apertado no vazio de uma coluna, enquanto o arrastar marca o horário. */
interface Slot {
  day: string;
  col: HTMLElement;
  y: number;
  start: number;
  moved: boolean;
}

interface Open {
  item: CalendarItem;
  from: Rect;
  to: Rect;
  state: WideState;
  /** A chave do painel: o título mudado muda o id (o hash da linha), e o painel não pode se remontar (T34745). */
  key: number;
}

const DRAG_START_PX = 4;
const KINDS = ["meeting", "reminder", "task", "note", "focus"] as const;

const initialView = (): CalendarView => {
  const q = typeof location !== "undefined" ? new URLSearchParams(location.search).get("view") : null;
  return isCalendarView(q) ? q : "week";
};

/** O dia sob o ponteiro: a coluna (ou a célula do Mês) que tem `data-day`. */
const dayAt = (x: number, y: number): string | null =>
  (document.elementFromPoint(x, y)?.closest("[data-day]") as HTMLElement | null)?.dataset.day ?? null;

/**
 * Uma janela do hub à vista por cima (a busca, o onboarding, uma folha das Notas): aí as teclas são dela. O cartão do
 * hover não conta, e o que está numa aba escondida não aparece (não tem caixa).
 */
const otherDialogShown = () =>
  [...document.querySelectorAll<HTMLElement>('[aria-modal="true"], [role="dialog"]')].some((d) => !d.closest(".kn-cal-card") && d.getClientRects().length > 0);

const errCode = (e: unknown) => (e && typeof e === "object" && "code" in e ? String((e as { code: unknown }).code) : "");

export function Calendar({ active, source: given, onOpenNote, catColor }: { active: boolean; source?: CalendarStore; onOpenNote(path: string, internal: boolean, line?: number): void; catColor?: unknown }) {
  const { t, locale } = useT();
  const [fallback] = useState(() => (given ? null : apiStore()));
  const source = given ?? fallback!;
  const [view, setView] = useState<CalendarView>(initialView);
  const [today, setToday] = useState(() => todayOf());
  const [anchor, setAnchor] = useState(today);
  const [now, setNow] = useState(() => nowOf());
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [notice, setNoticeText] = useState<string | null>(null);
  // O aviso que não é erro (o "Desfeito", o "Refeito", o "Duplicado", T34767) sai no tom neutro, não no vermelho.
  const [noticeInfo, setNoticeInfo] = useState(false);
  const setNotice = (text: string | null, info = false) => {
    setNoticeText(text);
    setNoticeInfo(info);
  };
  // O item recém-criado que o filtro esconde (régua 10.9): o aviso diz, e o "Mostrar" tira o filtro do tipo e do projeto dele.
  const [hiddenNew, setHiddenNew] = useState<HiddenNotice | null>(null);
  const [face, setFace] = useState<string | null>(null);
  const [creating, setCreating] = useState<Creating | null>(null);
  // Cada abertura do "+ Novo" é um formulário novo: o clique noutro horário troca o dia e a hora dele.
  const [createSeq, setCreateSeq] = useState(0);
  const create = (c: Creating) => {
    setCreating(c);
    setCreateSeq((n) => n + 1);
  };
  // As folhas do teclado (T34762): a lista dos atalhos e o "ir para uma data".
  const [sheet, setSheet] = useState<"help" | "goto" | "search" | null>(null);
  // O filtro por tipo e por projeto (T32408): vale nas quatro vistas e no painel do Kiwi, e fica no aparelho.
  const [filter, setFilterState] = useState<CalendarFilter>(() => readFilter(filterStorage()));
  const setFilter = (f: CalendarFilter) => {
    setFilterState(f);
    writeFilter(filterStorage(), f);
  };
  // A semana do sistema (T34771): o `app.clock` chega depois do 1º desenho, e a Semana e o Mês se refazem com ele.
  const { weekStart } = useClock();
  useEffect(() => void startClock(), []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const range = useMemo(() => viewRange(view, anchor), [view, anchor, weekStart]);
  const root = useRef<HTMLDivElement>(null);

  // ---------------------------------------------------------------- a troca de período, o Hoje e a pinça (T34768)
  // A troca de período desliza do lado para onde foi (13.2), e o "Reduzir movimento" a desliga (calendar.css). `n` troca
  // a animação a cada passo, para dois passos seguidos animarem os dois.
  const [slide, setSlide] = useState<{ dir: 1 | -1; n: number } | null>(null);
  const slideTo = (dir: 1 | -1) => setSlide((s) => ({ dir, n: (s?.n ?? 0) + 1 }));
  useEffect(() => {
    if (!slide) return;
    const id = setTimeout(() => setSlide(null), 260);
    return () => clearTimeout(id);
  }, [slide]);
  const rangeRef = useRef(range);
  rangeRef.current = range;
  /** O período seguinte (1) ou o anterior (-1), pelas setas, pelo teclado ou pelo deslizar. */
  const stepPeriod = (v: CalendarView, dir: 1 | -1) => {
    setAnchor((a) => stepAnchor(v, a, dir));
    slideTo(dir);
  };
  // O "Hoje" (3.4): vai ao período de hoje e, mesmo já nele, rola até a linha do agora (`nowTick`).
  const [nowTick, setNowTick] = useState(0);
  const goToday = () => {
    const d = todayOf();
    const r = rangeRef.current;
    if (d < r.from || d >= r.to) slideTo(d < r.from ? -1 : 1);
    setAnchor(d);
    setNowTick((n) => n + 1);
  };
  // A altura da hora (4.3): a pinça e o ⌘+, ⌘− e ⌘0 a mudam, com o minuto embaixo dos dedos parado, e ela fica guardada.
  const [hourPx, setHourPx] = useState(() => readHour(filterStorage()));
  const hourRef = useRef(hourPx);
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  scrollRef.current = scrollEl;
  /** Onde a rolagem estava quando a altura começou a mudar, para o minuto embaixo dos dedos ficar parado. */
  const anchorAt = useRef<{ y: number; from: number; top: number } | null>(null);
  const zoomHour = (to: number, y: number | null) => {
    if (to === hourRef.current) return;
    const el = scrollRef.current;
    if (el && !anchorAt.current) anchorAt.current = { y: y ?? el.clientHeight / 2, from: hourRef.current, top: el.scrollTop };
    hourRef.current = to;
    setHourPx(to);
  };
  useLayoutEffect(() => {
    const a = anchorAt.current;
    const el = scrollRef.current;
    anchorAt.current = null;
    if (a && el) el.scrollTop = anchorHour(a.top, a.y, a.from, hourPx);
    writeHour(filterStorage(), hourPx);
  }, [hourPx]);
  const side = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    kiwiFace(catColor).then((u) => alive && setFace(u), () => {});
    return () => {
      alive = false;
    };
  }, [catColor]);

  // A linha do agora anda a cada minuto, e o "hoje" vira à meia-noite.
  useEffect(() => {
    if (!active) return;
    const tick = () => {
      setNow(nowOf());
      setToday(todayOf());
    };
    tick();
    const id = setInterval(tick, 60_000);
    return () => clearInterval(id);
  }, [active]);

  const seq = useRef(0);
  /** O período dos itens que estão na tela: a busca espera os do dia escolhido chegarem (T34778). */
  const loadedFor = useRef("");
  const reload = useCallback(() => {
    const mine = ++seq.current;
    // O Ano passa do período de um `calendar.items`: vai em pedaços (T34785).
    itemsOver(source, range.from, range.to).then(
      (data) => {
        if (mine !== seq.current) return;
        loadedFor.current = `${range.from}|${range.to}`;
        setLoad({ state: "ready", data });
      },
      (e) => {
        console.error("[calendar]", e);
        if (mine === seq.current) setLoad((l) => (l.state === "ready" ? l : { state: "error" }));
      },
    );
  }, [source, range.from, range.to]);
  useEffect(() => {
    reload();
    return source.onChanged(reload);
  }, [reload, source]);

  const items = load.state === "ready" ? load.data.items : [];

  // ---------------------------------------------------------------- o cartão do hover

  // `key`: a mesma enquanto o cartão é do mesmo item; o título mudado muda o id, e o cartão não pode se remontar (T34745).
  const [hover, setHover] = useState<{ item: CalendarItem; at: Rect; key: number } | null>(null);
  const cardSeq = useRef(0);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [open, setOpen] = useState<Open | null>(null);
  const [pulse, setPulse] = useState<string | null>(null);
  const drag = useRef<Drag | null>(null);
  const [dragView, setDragView] = useState<Drag | null>(null);

  const keepCard = () => clearTimeout(hideTimer.current);
  /**
   * O Esc no cartão (T35642): fecha já, e o foco volta ao item da grade de onde ele abriu. Esse foco não abre o cartão
   * de novo (o foco num item o mostra, T34765): o `quietFocus` vale só durante o `focus()`, que dispara o evento ali.
   */
  const quietFocus = useRef<string | null>(null);
  const closeCard = () => {
    const id = hover?.item.id;
    clearTimeout(hideTimer.current);
    setHover(null);
    const el = id ? [...(root.current?.querySelectorAll<HTMLElement>(".kn-cal-main .kn-cal-item[data-id]") ?? [])].find((x) => x.dataset.id === id) : undefined;
    if (!el) return;
    quietFocus.current = id!;
    el.focus();
    quietFocus.current = null;
  };
  const hideCard = () => {
    // Editando no cartão (T34745): ele fica enquanto o foco está nele, mesmo com o mouse fora. O `:hover` só conta quando
    // o timer dispara: no mouseleave, o WebKit ainda marca o cartão como `:hover`, e ele nunca sumiria.
    const card = () => root.current?.querySelector(".kn-cal-card");
    if (card()?.contains(document.activeElement)) return;
    clearTimeout(hideTimer.current);
    // Confere de novo quando o timer dispara: o clique num chip não leva o foco no WebKit, e o foco que volta a um campo
    // do cartão depois disso não pode deixar o cartão sumir.
    hideTimer.current = setTimeout(() => {
      if (!cardHeld(card(), document.activeElement)) setHover(null);
    }, HIDE_MS);
  };

  // A janela muda de tamanho: o cartão fecha, em vez de ficar parado onde o item estava (e fora dela, T35144).
  const hovering = hover !== null;
  useEffect(() => {
    if (!hovering) return;
    const close = () => {
      clearTimeout(hideTimer.current);
      setHover(null);
    };
    addEventListener("resize", close);
    return () => removeEventListener("resize", close);
  }, [hovering]);
  // O período ou a vista mudam (as setas, J e K, o deslizar, o Hoje, D, W, M e A): o cartão fecha. Ele era de um item
  // que saiu da tela, e ficava por cima da semana nova (T34758).
  useEffect(() => {
    clearTimeout(hideTimer.current);
    setHover(null);
  }, [range.from, range.to]);

  const showCard = (item: CalendarItem, el: HTMLElement) => {
    if (quietFocus.current === item.id) return;
    if (open || drag.current?.moved || !root.current) return;
    keepCard();
    const r = rectIn(el, root.current);
    const W = 300;
    const box = root.current.getBoundingClientRect();
    // À esquerda do item, como no protótipo; sem espaço, à direita.
    const left = r.left - W - 12 >= 8 ? r.left - W - 12 : Math.min(r.left + r.width + 12, box.width - W - 8);
    const top = Math.max(8, Math.min(r.top - 20, box.height - 330));
    setHover((h) => ({ item, at: { left, top, width: W, height: 0 }, key: h && h.item.id === item.id ? h.key : ++cardSeq.current }));
  };

  // ---------------------------------------------------------------- o painel largo

  /** O lugar do painel largo: à direita, do topo da grade até o fim da tela. */
  const wideRect = (): Rect => {
    const r = root.current!.getBoundingClientRect();
    const body = root.current!.querySelector(".kn-cal-body");
    const top = body ? body.getBoundingClientRect().top - r.top : 64;
    const width = Math.min(WIDE_PX, r.width - 40);
    return { left: r.width - 20 - width, top, width, height: r.height - top - 18 };
  };
  const itemEl = (id: string) => root.current?.querySelector<HTMLElement>(`.kn-cal-item[data-id="${CSS.escape(id)}"]`) ?? null;

  /**
   * O retângulo do item quando a grade terminar de crescer: na volta, a grade e o painel do Kiwi mudam junto com o
   * painel largo, então a medida é a do fim. Corta a transição só para medir e a recomeça de onde estava.
   */
  const finalRect = (id: string): Rect | null => {
    const r = root.current;
    const main = r?.querySelector<HTMLElement>(".kn-cal-main");
    if (!r || !main) return null;
    // A grade e o painel do Kiwi vão para o tamanho final sem animar, medem e voltam ao ponto em que estavam.
    const aside = side.current;
    const was = getComputedStyle(main).marginRight;
    const basis = aside ? getComputedStyle(aside).flexBasis : "";
    main.style.transition = "none";
    if (aside) aside.style.transition = "none";
    const el = itemEl(id);
    const rect = el ? rectIn(el, r) : null;
    main.style.marginRight = was;
    if (aside) aside.style.flexBasis = basis;
    void main.offsetWidth;
    main.style.transition = "";
    main.style.marginRight = "";
    if (aside) {
      aside.style.transition = "";
      aside.style.flexBasis = "";
    }
    return rect;
  };

  const expand = (item: CalendarItem, from: HTMLElement) => {
    if (open || !root.current) return;
    clearTimeout(hideTimer.current);
    setHover(null);
    setOpen({ item, from: rectIn(from, root.current), to: wideRect(), state: "opening", key: ++cardSeq.current });
  };
  const collapse = () => setOpen((o) => (o && o.state === "open" ? { ...o, state: "closing" } : o));
  const closed = () => {
    setOpen((o) => {
      if (o) {
        setPulse(o.item.id);
        setTimeout(() => setPulse((p) => (p === o.item.id ? null : p)), PULSE_MS);
      }
      return null;
    });
  };
  // O item aberto acompanha o que o main devolve (o aviso mudado, o Feito).
  useEffect(() => {
    if (!open) return;
    const fresh = items.find((i) => i.id === open.item.id);
    if (fresh && fresh !== open.item) setOpen((o) => (o ? { ...o, item: fresh } : o));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);

  // ---------------------------------------------------------------- escrever

  // ---------------------------------------------------------------- desfazer e refazer (T34767, régua 1.12)

  // A pilha: cada mudança que a pessoa faz aqui (mover, esticar, editar, apagar, duplicar) entra com o trecho de cada
  // nota que ela gravou. O ⌘Z põe os trechos de volta, do último ao primeiro; o ⇧⌘Z os grava de novo. Refs: o teclado
  // lê a pilha de agora, sem esperar a tela.
  const past = useRef<Step[]>([]);
  const future = useRef<Step[]>([]);
  // As teclas entram numa fila: dois ⌘Z seguidos desfazem as duas últimas, uma depois da outra.
  const queue = useRef<Promise<void>>(Promise.resolve());
  const record = (undo: CalendarUndo[] | undefined, what: string) => {
    if (!undo?.length) return;
    ({ past: past.current, future: future.current } = pushStep(past.current, { undo, what }));
    // A barra "Apagado: … [Desfazer]" é do apagar que acabou de entrar: outra mudança na pilha a tira, senão o
    // Desfazer dela voltaria essa outra mudança (revisão do T34767).
    setUndo(null);
  };
  /** Desfaz (`back`) ou refaz a última da pilha, e diz no aviso. Na fila: uma de cada vez, na ordem das teclas. */
  const step = (back: boolean) => {
    queue.current = queue.current.then(() => stepNow(back));
    return queue.current;
  };
  const stepNow = async (back: boolean) => {
    const from = back ? past : future;
    const s = from.current.at(-1);
    if (!s) return;
    from.current = from.current.slice(0, -1);
    setUndo(null);
    try {
      await applyStep(s, back, (u) => source.restore(u));
      (back ? future : past).current.push(s);
      setNotice(t(back ? "calendar.history.undone" : "calendar.history.redone", { what: s.what }), true);
    } catch {
      // A nota mudou naquele trecho: a mudança sai da pilha, inteira (o applyStep volta o que já tinha entrado), e as de
      // antes ficam.
      setNotice(t(back ? "calendar.undoFailed" : "calendar.redoFailed"));
    } finally {
      reload();
    }
  };

  const save = (u: CalendarUpdate, after?: (fresh: CalendarItem) => void): Promise<boolean> =>
    trySave(
      async () => {
      const { undo: steps, ...fresh } = await source.update({ ...u, undo: true });
      record(steps, t(`calendar.act.${actOf(u)}`, { title: items.find((i) => i.id === u.id)?.title ?? fresh.title }));
      // A pendência sem data que ganhou dia (o arrasto do painel do Kiwi, T32156) ainda não está na grade: entra agora.
      setLoad((l) =>
        l.state !== "ready"
          ? l
          : l.data.items.some((i) => i.id === u.id)
            ? { state: "ready", data: { ...l.data, items: l.data.items.map((i) => (i.id === u.id ? fresh : i)) } }
            : { state: "ready", data: { ...l.data, items: [...l.data.items, fresh], undated: l.data.undated.filter((i) => i.id !== u.id) } },
      );
      setOpen((o) => (o && o.item.id === u.id ? { ...o, item: fresh } : o));
      setHover((h) => (h && h.item.id === u.id ? { ...h, item: fresh } : h));
      after?.(fresh);
      // Uma vez da repetição muda a linha da série (o `⏭`, ou a série inteira) e o "só esta vez" põe uma linha nova: os
      // ids das outras vezes e das linhas de baixo mudam. Sem ler de novo já, a próxima ação ia com um id velho e dava
      // "a nota mudou" (o `calendar.changed` só chega depois da rajada).
      if (u.only || isOccurrence(u.id)) reload();
      },
      (e) => {
        setNotice(t(errCode(e) === "E_CONFLICT" ? "calendar.conflict" : "calendar.saveFailed"));
        reload();
      },
    );

  // ---------------------------------------------------------------- apagar e desfazer (T34745)

  const [undo, setUndo] = useState<{ token: CalendarUndo; title: string; once: boolean } | null>(null);
  const undoBtn = useRef<HTMLButtonElement>(null);

  const remove = async (item: CalendarItem, only?: boolean) => {
    if (!editable(item).any) return;
    try {
      const token = await source.remove({ id: item.id, ...(only ? { only: true } : {}) });
      setHover((h) => (h && h.item.id === item.id ? null : h));
      // O painel fecha sem a volta: o item para onde ela iria não existe mais.
      setOpen((o) => (o && o.item.id === item.id ? null : o));
      setNotice(null);
      record([token], t("calendar.act.delete", { title: item.title }));
      setUndo({ token, title: item.title, once: !!only });
      reload();
    } catch (e) {
      setNotice(t(errCode(e) === "E_CONFLICT" ? "calendar.conflict" : "calendar.saveFailed"));
      reload();
    }
  };
  // O Desfazer da barra é o ⌘Z: o apagar é a última da pilha enquanto a barra está na tela.
  const doUndo = () => step(true);

  // ---------------------------------------------------------------- duplicar (T34767, régua 11.6)

  const duplicate = async (item: CalendarItem) => {
    if (!editable(item).line) return;
    try {
      const { undo: steps, ...copy } = await source.duplicate({ id: item.id, undo: true });
      record(steps, t("calendar.act.duplicate", { title: item.title }));
      setHover(null);
      setNotice(t("calendar.duplicated", { title: item.title }), true);
      // O foco vai à cópia: o ⌥ + seta já a leva para outro horário.
      focusAfter(copy, copy.start, false);
      reload();
    } catch (e) {
      setNotice(t(errCode(e) === "E_CONFLICT" ? "calendar.conflict" : "calendar.saveFailed"));
      reload();
    }
  };
  // O Desfazer recebe o foco: Enter desfaz, e o leitor de tela lê o aviso.
  useEffect(() => {
    if (undo) undoBtn.current?.focus();
  }, [undo]);

  const actions: DetailActions = {
    edit: async (item, patch) => {
      await save({ id: item.id, ...patch });
    },
    remove: (item, only) => void remove(item, only),
    duplicate: (item) => void duplicate(item),
    openNote: (item) => item.source && onOpenNote(item.source.path, item.source.internal, noteLine(item)),
    snooze: (item) => {
      const m = snoozePatch(item);
      if (m) void save({ id: item.id, ...m });
    },
    toggleDone: (item) => void save({ id: item.id, done: !item.done }),
    setNotify: (item, notify: CalendarNotify) => void save({ id: item.id, notify }),
  };

  // A tecla Delete (ou ⌫) apaga o item com o foco, o do painel largo ou o do cartão; numa repetição, só aquela vez. O
  // ⌘D duplica o mesmo item. O ⌘Z desfaz a última mudança e o ⇧⌘Z (ou ⌘Y) a refaz. Nunca dentro de um campo, onde
  // todas são do texto.
  useEffect(() => {
    if (!active) return;
    const key = (e: KeyboardEvent) => {
      if (typing(e.target) || e.altKey) return;
      const k = e.key.toLowerCase();
      const cmd = e.metaKey || e.ctrlKey;
      if (cmd && (k === "z" || (k === "y" && !e.shiftKey)) && !creating) {
        const back = k === "z" && !e.shiftKey;
        if (!(back ? past : future).current.length) return;
        e.preventDefault();
        void step(back);
        return;
      }
      const dup = cmd && k === "d" && !e.shiftKey;
      if (!dup && ((e.key !== "Delete" && e.key !== "Backspace") || cmd || creating)) return;
      if (dup && creating) return;
      const el = e.target instanceof Element ? e.target : null;
      const focused = el?.closest<HTMLElement>(".kn-cal-item[data-id]")?.dataset.id;
      const item = focused
        ? items.find((i) => i.id === focused)
        : open && open.state === "open" && el?.closest(".kn-cal-wide")
          ? open.item
          : hover && el?.closest(".kn-cal-card")
            ? hover.item
            : open && open.state === "open"
              ? open.item
              : undefined;
      if (dup) {
        if (!item || !editable(item).line) return;
        e.preventDefault();
        void duplicate(item);
        return;
      }
      if (!item || !editable(item).any) return;
      e.preventDefault();
      void remove(item, isOccurrence(item.id));
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, items, open, hover, undo, creating]);

  // ---------------------------------------------------------------- arrastar e esticar

  // Numa vez de uma repetição, o arrastar e o ⌥ + seta perguntam antes de gravar (lead #35123): o item fica na prévia.
  const [ask, setAsk] = useState<MoveAsk | null>(null);
  const askBox = useRef<HTMLDivElement>(null);
  /**
   * O item que ganha o foco quando aparecer na grade: o que o teclado moveu (o id muda com a linha). Um id só: a série
   * volta do main com o id dela, mas a grade mostra as vezes (`~dia`), e o item da série some no `reload` logo depois.
   * Vale por 3 s, para não roubar o foco mais tarde.
   */
  const focusWant = useRef<{ id: string; until: number } | null>(null);
  const focusAfter = (fresh: CalendarItem, start: string, series: boolean) => {
    focusWant.current = { id: series ? `${fresh.id}~${start.slice(0, 10)}` : fresh.id, until: Date.now() + 3_000 };
  };

  const startDrag = (e: ReactPointerEvent<HTMLElement>, item: CalendarItem, mode: DragMode) => {
    if (e.button !== 0 || item.readOnly || open || ask) return;
    const day = dayAt(e.clientX, e.clientY) ?? item.start.slice(0, 10);
    drag.current = { id: item.id, mode, x: e.clientX, y: e.clientY, day, moved: false, dm: 0, dd: 0, cross: null };
  };

  useEffect(() => {
    const move = (e: PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < DRAG_START_PX) return;
      if (!d.moved) {
        d.moved = true;
        clearTimeout(hideTimer.current);
        setHover(null);
      }
      const minutes = view === "month" || view === "agenda" ? 0 : ((e.clientY - d.y) / hourRef.current) * 60;
      const over = d.mode === "move" ? dayAt(e.clientX, e.clientY) : null;
      const dd = over ? Math.round((Date.parse(`${over}T12:00`) - Date.parse(`${d.day}T12:00`)) / 86_400_000) : d.dd;
      // Entre a faixa do dia todo e as horas (2.7): o item com hora vira de dia todo, e o de dia todo ganha a hora sob o
      // ponteiro (e uma hora de duração).
      let cross: MoveTo | null = null;
      if (d.mode === "move" && (view === "day" || view === "week")) {
        const item = items.find((i) => i.id === d.id);
        const el = document.elementFromPoint(e.clientX, e.clientY);
        const cell = el?.closest<HTMLElement>(".kn-cal-allday-cell");
        const col = el?.closest<HTMLElement>(".kn-cal-col");
        // A barra com hora (24 h ou mais, T34781) já mora na faixa de cima: arrastá-la ali só a muda de dia, sem tirar a hora.
        if (item && !item.allDay && !isBar(item) && cell?.dataset.day) cross = { kind: "allDay", day: cell.dataset.day };
        else if (item?.allDay && col?.dataset.day) cross = { kind: "timed", day: col.dataset.day, minute: minuteAt(col, e.clientY) };
      }
      const next = { ...d, dm: minutes, dd: d.mode === "move" ? dd : 0, cross };
      drag.current = next;
      setDragView(next);
    };
    const up = () => {
      const d = drag.current;
      drag.current = null;
      setDragView(null);
      if (!d?.moved) return;
      const item = items.find((i) => i.id === d.id);
      if (!item) return;
      const patch = dragPatch(item, d);
      if (!patch) return;
      // O `only` pede o `start`: no esticar, é o começo desta vez.
      if (isOccurrence(item.id)) return setAsk({ item, patch: { start: item.start, ...patch } });
      void save({ id: item.id, ...patch });
    };
    // O Esc no meio do arrastar desiste (2.8): o item volta, e soltar depois não grava. Na captura, para o Esc não fechar
    // também o painel ou o cartão.
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !drag.current) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      drag.current = null;
      setDragView(null);
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
    addEventListener("pointercancel", up);
    addEventListener("keydown", esc, true);
    return () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", up);
      removeEventListener("keydown", esc, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, view]);

  // ---------------------------------------------------------------- criar no vazio (spec #34706, ponto 5)

  // O clique num horário vazio abre o rascunho de meia hora ali; o arrastar marca o começo e o fim, de 15 em 15 min.
  const slot = useRef<Slot | null>(null);
  const [liveDraft, setLiveDraft] = useState<Draft | null>(null);
  const slotDown = (e: ReactPointerEvent<HTMLElement>, day: string, minute: number) => {
    // Com a pergunta da repetição aberta, o item ainda está na prévia: nada de rascunho novo por cima (T34765).
    if (e.button !== 0 || open || ask) return;
    e.preventDefault();
    clearTimeout(hideTimer.current);
    setHover(null);
    slot.current = { day, col: e.currentTarget, y: e.clientY, start: minute, moved: false };
    setLiveDraft({ day, ...slotSpan(minute, minute, false) });
  };
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const s = slot.current;
      if (!s) return;
      if (!s.moved && Math.abs(e.clientY - s.y) < DRAG_START_PX) return;
      s.moved = true;
      const minute = minuteAt(s.col, e.clientY);
      setLiveDraft({ day: s.day, ...slotSpan(s.start, minute, true) });
    };
    const up = (e: PointerEvent) => {
      const s = slot.current;
      if (!s) return;
      slot.current = null;
      const minute = minuteAt(s.col, e.clientY);
      const span = slotSpan(s.start, s.moved ? minute : s.start, s.moved);
      const draft = { day: s.day, ...span };
      setLiveDraft(null);
      const near = root.current ? rectIn(s.col, root.current) : undefined;
      create({ day: s.day, time: clockOf(span.from), end: clockOf(span.to), draft, near: near && { ...near, top: near.top + (span.from / 60) * hourRef.current, height: ((span.to - span.from) / 60) * hourRef.current } });
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
    addEventListener("pointercancel", up);
    return () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", up);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const draft = liveDraft ?? creating?.draft ?? null;

  /** Os itens com a prévia do arrastar aplicada (o item vai junto com o ponteiro, em passos de 15 min). */
  const visible = useMemo(() => items.filter((i) => passes(filter, i)), [items, filter]);
  const shown = useMemo(() => {
    const live = dragView?.moved ? dragView : null;
    if (!live && !ask) return visible;
    return visible.map((i) => {
      const p = live && i.id === live.id ? dragPatch(i, live) : ask && i.id === ask.item.id ? ask.patch : null;
      return p ? { ...i, ...p } : i;
    });
  }, [visible, dragView, ask]);

  // O foco vai ao item que o teclado moveu, quando ele aparece na grade (o id muda com a linha).
  useLayoutEffect(() => {
    const want = focusWant.current;
    if (!want || !root.current) return;
    if (Date.now() > want.until) return void (focusWant.current = null);
    const el = [...root.current.querySelectorAll<HTMLElement>(".kn-cal-main .kn-cal-item[data-id]")].find((x) => x.dataset.id === want.id);
    if (!el) return;
    focusWant.current = null;
    el.focus();
  }, [shown]);

  // ---------------------------------------------------------------- a busca (T34778, régua 1.11)

  // O item escolhido na busca: a grade vai ao dia dele e, quando os itens daquele período chegam, ele ganha o foco e
  // abre no painel largo, saindo dele. Fora da grade (o filtro o esconde, ou está no "+N" do Mês), abre saindo da lupa.
  const searchBtn = useRef<HTMLButtonElement>(null);
  const openWant = useRef<CalendarItem | null>(null);
  const pick = (hit: CalendarItem) => {
    openWant.current = hit;
    setSheet(null);
    setHover(null);
    if (open) setOpen(null);
    const day = hit.start.slice(0, 10);
    if (day < range.from || day >= range.to) setAnchor(day);
    // O achado que o filtro esconde abre no painel, mas não está na grade: o aviso diz por quê e tem o Mostrar (T34758).
    setHiddenNew(hiddenNotice(filter, hit, "found"));
  };
  // Um efeito passivo: a folha que fechou devolve o foco no passivo dela, que o React roda antes deste.
  useEffect(() => {
    const want = openWant.current;
    if (!want || sheet || open || !root.current || load.state !== "ready" || loadedFor.current !== `${range.from}|${range.to}`) return;
    const day = want.start.slice(0, 10);
    if (day < range.from || day >= range.to) return;
    openWant.current = null;
    const el = [...root.current.querySelectorAll<HTMLElement>(".kn-cal-main .kn-cal-item[data-id]")].find((x) => x.dataset.id === want.id);
    const fresh = items.find((i) => i.id === want.id) ?? want;
    el?.focus();
    expand(fresh, el ?? searchBtn.current ?? root.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, sheet, open, load, range.from, range.to]);

  // ---------------------------------------------------------------- andar e mover pelo teclado (1.7, 1.8, T34765)

  // O ⌥ + seta grava a cada tecla. Com uma gravação no caminho, as teclas seguintes somam e vão juntas no item novo.
  const nudgeBusy = useRef(false);
  const nudgeQueue = useRef<{ dm: number; dd: number } | null>(null);
  const runNudge = async (item: CalendarItem, dm: number, dd: number) => {
    if (nudgeBusy.current) {
      const q = nudgeQueue.current ?? { dm: 0, dd: 0 };
      nudgeQueue.current = { dm: q.dm + dm, dd: q.dd + dd };
      return;
    }
    const patch = moveItem(item, dm, dd);
    if (!patch) return;
    nudgeBusy.current = true;
    let fresh: CalendarItem | null = null;
    await save({ id: item.id, ...patch }, (f) => {
      fresh = f;
      focusAfter(f, patch.start, false);
    });
    nudgeBusy.current = false;
    const q = nudgeQueue.current;
    nudgeQueue.current = null;
    if (q && fresh) void runNudge(fresh, q.dm, q.dd);
  };
  const nudge = (item: CalendarItem, dir: ArrowDir) => {
    if (!editable(item).any) return;
    const n = nudgeOf(item, dir, view);
    if (!n) return;
    if (!isOccurrence(item.id)) return void runNudge(item, n.dm, n.dd);
    setAsk((a) => {
      const was = a && a.item.id === item.id && a.nudge ? a.nudge : { dm: 0, dd: 0 };
      const sum = { dm: was.dm + n.dm, dd: was.dd + n.dd };
      const patch = moveItem(item, sum.dm, sum.dd);
      return patch ? { item, patch, nudge: sum } : null;
    });
  };
  // As setas andam entre os itens à vista, pelo mais perto naquela direção; o ⌥ + seta move o item (⌃⌥, como no Mac).
  const onArrow = (e: ReactKeyboardEvent<HTMLElement>, item: CalendarItem) => {
    const dir = ARROW_DIRS[e.key];
    if (!dir || e.metaKey || e.shiftKey || (e.ctrlKey && !e.altKey)) return;
    e.preventDefault();
    if (e.altKey) return nudge(item, dir);
    const from = e.currentTarget;
    const others = [...(root.current?.querySelectorAll<HTMLElement>(".kn-cal-main .kn-cal-item") ?? [])].filter((x) => x !== from);
    const i = nearestBox(from.getBoundingClientRect(), others.map((x) => x.getBoundingClientRect()), dir);
    others[i]?.focus();
  };

  const chooseMove = (only: boolean) => {
    const a = ask;
    setAsk(null);
    if (!a) return;
    // "Só esta vez" volta com a linha nova dela; "a série", com a série, e o foco vai à vez do dia novo.
    void save({ id: a.item.id, ...a.patch, ...(only ? { only: true } : {}) }, a.nudge ? (f) => focusAfter(f, a.patch.start, !only) : undefined);
  };
  const cancelMove = () => {
    const a = ask;
    setAsk(null);
    if (a?.nudge) focusWant.current = { id: a.item.id, until: Date.now() + 3_000 };
  };
  // A pergunta recebe o foco: Enter escolhe "só esta vez", Tab passa para "a série".
  const asking = !!ask;
  useEffect(() => {
    if (asking) askBox.current?.querySelector<HTMLButtonElement>("button")?.focus();
  }, [asking]);

  const handlers: ItemHandlers = {
    onEnter: showCard,
    onLeave: hideCard,
    onPointerDown: startDrag,
    onOpen: (item, el) => expand(item, el),
    onSlotDown: slotDown,
    onEmptyDay: (day, el) => {
      if (open || !root.current) return;
      create({ day, near: rectIn(el, root.current), monthDay: day });
    },
    onArrow,
  };
  const st: ItemState = { openId: open?.item.id ?? null, dragId: dragView?.moved ? dragView.id : null, pulseId: pulse, kiwiFace: face };

  const goDay = (d: string) => {
    setAnchor(d);
    setView("day");
  };
  /** O nome de um mês no Ano abre o Mês dele (T34785). */
  const goMonth = (d: string) => {
    setAnchor(d);
    setView("month");
  };

  // ---------------------------------------------------------------- o teclado (T34762)

  // As teclas simples do keys.ts, só com a aba à vista e nada por cima: o "+ Novo", as folhas, o painel largo, o
  // arrastar e as janelas do hub (a busca, o onboarding) têm as teclas deles.
  const keyState = useRef({ active, busy: false, view });
  keyState.current = { active, busy: !!creating || !!sheet || !!open || !!dragView, view };
  const goTodayRef = useRef(goToday);
  goTodayRef.current = goToday;
  const stepPeriodRef = useRef(stepPeriod);
  stepPeriodRef.current = stepPeriod;

  // Deslizar dois dedos para o lado troca o período (4.2, T34768), uma vez por gesto: a inércia do trackpad não troca
  // de novo. Só na grade, sem nada aberto por cima, e não com a pinça (a rolagem com ctrl).
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    let swipe = SWIPE_IDLE;
    const wheel = (e: WheelEvent) => {
      const k = keyState.current;
      if (e.ctrlKey || !k.active || k.busy || !(e.target as Element | null)?.closest?.(".kn-cal-main")) return;
      const r = swipeStep(swipe, e.deltaX, e.deltaY, e.timeStamp || performance.now());
      swipe = r.s;
      if (r.step) stepPeriodRef.current(k.view, r.step);
    };
    el.addEventListener("wheel", wheel, { passive: true });
    return () => el.removeEventListener("wheel", wheel);
  }, []);

  // A pinça na grade das horas (4.3): os gestos do WebKit no app, e a rolagem com ctrl fora dele (como nos arquivos,
  // useViewerZoom.ts). Durante um gesto do WebKit, a rolagem com ctrl não conta duas vezes.
  const zoomRef = useRef(zoomHour);
  zoomRef.current = zoomHour;
  useEffect(() => {
    const el = scrollEl;
    if (!el) return;
    let gesture = false;
    let base = hourRef.current;
    const local = (e: { clientY: number }) => e.clientY - el.getBoundingClientRect().top;
    const start = (e: Event) => {
      e.preventDefault();
      gesture = true;
      base = hourRef.current;
    };
    const change = (e: Event) => {
      e.preventDefault();
      const g = e as Event & { scale: number; clientY: number };
      if (!g.scale || !Number.isFinite(g.scale)) return;
      zoomRef.current(pinchHour(base, g.scale), local(g));
    };
    const end = (e: Event) => {
      e.preventDefault();
      gesture = false;
    };
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      if (gesture) return;
      zoomRef.current(pinchHour(hourRef.current, pinchFactor(e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY)), local(e));
    };
    el.addEventListener("gesturestart", start);
    el.addEventListener("gesturechange", change);
    el.addEventListener("gestureend", end);
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      el.removeEventListener("gesturestart", start);
      el.removeEventListener("gesturechange", change);
      el.removeEventListener("gestureend", end);
      el.removeEventListener("wheel", wheel);
    };
  }, [scrollEl]);

  // O ⌘+, o ⌘− e o ⌘0 no Dia e na Semana (4.3). Na captura e só com o Calendário à vista: o zoom de um arquivo aberto
  // nas Notas (que fica montado, escondido) vê o `defaultPrevented` e não reage junto.
  useEffect(() => {
    if (!active) return;
    const key = (e: KeyboardEvent) => {
      const k = keyState.current;
      if (e.defaultPrevented || k.busy || (k.view !== "day" && k.view !== "week")) return;
      const command = zoomCommand(e);
      if (!command) return;
      e.preventDefault();
      zoomRef.current(stepHour(hourRef.current, command === "in" ? 1 : command === "out" ? -1 : 0), null);
    };
    addEventListener("keydown", key, true);
    return () => removeEventListener("keydown", key, true);
  }, [active]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = keyState.current;
      if (!s.active || s.busy) return;
      if (otherDialogShown()) return;
      const act = calendarKey(e);
      if (!act) return;
      e.preventDefault();
      if (act.type === "today") goTodayRef.current();
      else if (act.type === "step") stepPeriodRef.current(s.view, act.dir);
      else if (act.type === "view") setView(act.view);
      else if (act.type === "new") create({});
      else setSheet(act.type);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  // Com o painel largo aberto na Semana, o fim de semana vazio sai da grade, para os dias úteis caberem (lead #32229).
  const wide = !!open && open.state !== "closing";

  // ---------------------------------------------------------------- o painel do Kiwi na janela estreita (9.4, T34741)
  // Quando a grade ficaria estreita demais com o painel do Kiwi ao lado, ele recolhe e a grade fica com o corpo todo,
  // como no Google Agenda e no Teams. O botão do Kiwi, na barra, abre o painel por cima da grade, à direita.

  const body = useRef<HTMLDivElement>(null);
  const kiwiToggle = useRef<HTMLButtonElement>(null);
  const [compact, setCompact] = useState(false);
  const [bodyWidth, setBodyWidth] = useState(0);
  const [kiwiOpen, setKiwiOpen] = useState(false);
  useEffect(() => {
    const el = body.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const fit = () => {
      setCompact(!kiwiSideFits(el.clientWidth));
      setBodyWidth(el.clientWidth);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Fecha sozinho quando volta a caber ao lado, e quando o painel largo abre (ele fica no mesmo lugar).
  useEffect(() => {
    if (!compact || open) setKiwiOpen(false);
  }, [compact, open]);
  useEffect(() => {
    if (!kiwiOpen) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setKiwiOpen(false);
      kiwiToggle.current?.focus();
    };
    // Um clique fora do painel e do botão o fecha. O arrastar de uma pendência começa dentro dele, e não fecha.
    const down = (e: PointerEvent) => {
      const at = e.target as Node | null;
      if (at && (side.current?.contains(at) || kiwiToggle.current?.contains(at))) return;
      setKiwiOpen(false);
    };
    addEventListener("keydown", key);
    addEventListener("pointerdown", down);
    return () => {
      removeEventListener("keydown", key);
      removeEventListener("pointerdown", down);
    };
  }, [kiwiOpen]);
  // ---------------------------------------------------------------- a janela estreita (T35144)
  // Com a grade estreita demais ao lado do painel largo, ele vai por cima dela, e ela não muda.
  const wideOver = wide && bodyWidth > 0 && wideCoversGrid(bodyWidth, WIDE_PX);
  // A barra de cima: sem lugar para a caixa do Kiwi na mesma linha, as vistas e o "+ Novo" descem para a 2ª linha.
  const tool = useRef<HTMLDivElement>(null);
  const [toolWrap, setToolWrap] = useState(false);
  useEffect(() => {
    const el = tool.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const fit = () => {
      const kids = [...el.children].filter((c) => !c.matches(".kn-cal-sp, .kn-cal-ask-slot, .kn-cal-tool-break"));
      const gap = parseFloat(getComputedStyle(el).columnGap) || 0;
      // Só a margem da direita (a do título). A da esquerda das vistas é `auto` na barra quebrada, e o WebKit devolve o
      // valor usado dela (o vazio da 2ª linha): somada, a barra nunca mais voltava a uma linha (revisão do T35144).
      const used = kids.reduce((sum, c) => sum + c.getBoundingClientRect().width + (parseFloat(getComputedStyle(c).marginRight) || 0), 0) + gap * kids.length;
      setToolWrap(!toolFits(el.clientWidth, used));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    // O título muda de largura com o período.
    const title = el.querySelector(".kn-cal-title");
    if (title) ro.observe(title);
    return () => ro.disconnect();
  }, []);
  const gridDays = useMemo(
    () => (wide && !wideOver && view === "week" ? range.days.filter((d, i) => i < 5 || shown.some((it) => onDay(it, d))) : range.days),
    [wide, wideOver, view, range.days, shown],
  );

  // A conta de cada tipo segue o filtro de projeto, não o de tipo: o tipo escondido ainda mostra quantos tem.
  const counts = useMemo(() => {
    const inProjects = items.filter((i) => passes({ kinds: [], projects: filter.projects }, i));
    return Object.fromEntries(KINDS.map((k) => [k, inProjects.filter((i) => i.kind === k).length]));
  }, [items, filter.projects]);
  const projects = load.state === "ready" ? load.data.projects : [];

  return (
    <div
      className="kn-cal"
      ref={root}
      data-view={view}
      data-wide={wide ? "" : undefined}
      data-panel={open ? "" : undefined}
      data-compact={compact ? "" : undefined}
      data-kiwi-open={kiwiOpen ? "" : undefined}
      data-wide-over={wideOver ? "" : undefined}
      data-slide={slide ? `${slide.dir > 0 ? "next" : "prev"}${slide.n % 2}` : undefined}
      data-tool-wrap={toolWrap ? "" : undefined}
      aria-label={t("calendar.aria")}
    >
      <div className="kn-cal-tool" ref={tool}>
        <h1 className="kn-cal-title">{periodTitle(view, range.days, anchor, locale)}</h1>
        <button type="button" className="kn-cal-ic" aria-label={t("calendar.prev")} aria-keyshortcuts="K ArrowLeft" onClick={() => stepPeriod(view, -1)}>
          ‹
        </button>
        <button type="button" className="kn-cal-btn" aria-keyshortcuts="T" onClick={goToday}>
          {t("calendar.today")}
        </button>
        <button type="button" className="kn-cal-ic" aria-label={t("calendar.next")} aria-keyshortcuts="J ArrowRight" onClick={() => stepPeriod(view, 1)}>
          ›
        </button>
        <span className="kn-cal-sp" />
        {/* A busca do Kiwi (⌘K), entre o período e as vistas, como no protótipo (T32156). */}
        <div className="kn-cal-ask-slot">
          <KiwiAskBox active={active} face={face} />
        </div>
        <span className="kn-cal-sp" />
        <span className="kn-cal-tool-break" aria-hidden="true" />
        <button ref={searchBtn} type="button" className="kn-cal-ic kn-cal-search-btn" aria-label={t("calendar.search.title")} title={`${t("calendar.search.title")} (/)`} aria-keyshortcuts="/" aria-haspopup="dialog" aria-expanded={sheet === "search"} onClick={() => setSheet((s) => (s === "search" ? null : "search"))}>
          <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
            <circle cx="7" cy="7" r="4.6" />
            <path d="M10.4 10.4 14 14" />
          </svg>
        </button>
        <div className="kn-cal-views" role="radiogroup" aria-label={t("calendar.views")}>
          {CALENDAR_VIEWS.map((v) => (
            <button type="button" role="radio" key={v} data-view={v} aria-keyshortcuts={VIEW_KEY[v]} aria-checked={view === v} onClick={() => setView(v)}>
              {t(`calendar.view.${v}`)}
            </button>
          ))}
        </div>
        <button type="button" className="kn-cal-btn kn-cal-primary kn-cal-new" aria-keyshortcuts="C" onClick={() => create({})}>
          {t("calendar.new")}
        </button>
      </div>
      <div className="kn-cal-legend">
        {KINDS.map((k) => (
          <button
            type="button"
            key={k}
            data-kind={k}
            aria-pressed={!filter.kinds.includes(k)}
            title={t(filter.kinds.includes(k) ? "calendar.filter.show" : "calendar.filter.hide", { kind: t(`calendar.kind.${k}`) })}
            onClick={() => setFilter(toggleKind(filter, k))}
          >
            <i />
            {t(`calendar.kind.${k}`)}
            {counts[k] ? <em>{counts[k]}</em> : null}
          </button>
        ))}
        {projects.length ? <ProjectPicker projects={projects} filter={filter} onChange={setFilter} /> : null}
        <span className="kn-cal-legend-kiwi">
          {face ? <img src={face} alt="" /> : null}
          {t("calendar.legend.kiwi")}
        </span>
        {compact ? (
          <button
            type="button"
            ref={kiwiToggle}
            className="kn-cal-kiwi-toggle"
            aria-expanded={kiwiOpen}
            aria-controls="kn-cal-side"
            onClick={() => setKiwiOpen((o) => !o)}
          >
            {face ? <img src={face} alt="" /> : null}
            {t("calendar.kiwiPanel")}
          </button>
        ) : null}
      </div>
      {ask ? (
        <div
          ref={askBox}
          className="kn-cal-notice kn-cal-move-ask"
          role="dialog"
          aria-label={t("calendar.edit.scopeAsk")}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              e.nativeEvent.stopImmediatePropagation();
              return cancelMove();
            }
            // O ⌥ + seta continua somando enquanto a pergunta está aberta.
            const dir = ARROW_DIRS[e.key];
            if (dir && e.altKey && ask.nudge) {
              e.preventDefault();
              nudge(ask.item, dir);
            }
          }}
        >
          <span>{t("calendar.edit.scopeAsk")}</span>
          <button type="button" className="kn-cal-btn" data-scope="once" onClick={() => chooseMove(true)}>
            {t("calendar.edit.scopeOnce")}
          </button>
          <button type="button" className="kn-cal-btn" data-scope="series" onClick={() => chooseMove(false)}>
            {t("calendar.edit.scopeSeries")}
          </button>
          <button type="button" className="kn-cal-btn" data-scope="cancel" onClick={cancelMove}>
            {t("calendar.edit.scopeCancel")}
          </button>
        </div>
      ) : null}
      {undo ? (
        <div className="kn-cal-notice" role="status" data-undo="" data-tone="info">
          {t(undo.once ? "calendar.deletedOnce" : "calendar.deleted", { title: undo.title })}
          <button type="button" className="kn-cal-btn kn-cal-undo" ref={undoBtn} onClick={() => void doUndo()}>
            {t("calendar.undoDelete")}
          </button>
          <button type="button" className="kn-cal-ic" aria-label={t("calendar.close")} onClick={() => setUndo(null)}>
            ✕
          </button>
        </div>
      ) : null}
      {hiddenNew ? (
        <div className="kn-cal-notice" role="status" data-hidden-new="">
          {t(hiddenNew.why === "found" ? "calendar.foundHidden" : "calendar.createdHidden", { title: hiddenNew.title })}
          <button
            type="button"
            className="kn-cal-btn"
            onClick={() => {
              setFilter(reveal(filter, hiddenNew));
              setHiddenNew(null);
            }}
          >
            {t("calendar.showIt")}
          </button>
          <button type="button" className="kn-cal-ic" aria-label={t("calendar.close")} onClick={() => setHiddenNew(null)}>
            ✕
          </button>
        </div>
      ) : null}
      {notice ? (
        <div className="kn-cal-notice" role="status" data-tone={noticeInfo ? "info" : undefined}>
          {notice}
          <button type="button" className="kn-cal-ic" aria-label={t("calendar.close")} onClick={() => setNotice(null)}>
            ✕
          </button>
        </div>
      ) : null}
      <div className="kn-cal-body" ref={body}>
        <div className="kn-cal-main">
          {load.state === "loading" ? (
            <p className="kn-cal-empty">{t("calendar.loading")}</p>
          ) : load.state === "error" ? (
            <p className="kn-cal-empty">
              {t("calendar.loadFailed")}{" "}
              <button type="button" className="kn-cal-btn" onClick={reload}>
                {t("calendar.retry")}
              </button>
            </p>
          ) : view === "month" ? (
            <MonthGrid days={range.days} anchor={anchor} items={shown} today={today} h={handlers} s={st} onDay={goDay} draftDay={creating?.monthDay ?? null} />
          ) : view === "year" ? (
            <YearGrid anchor={anchor} items={shown} today={today} onDay={goDay} onMonth={goMonth} />
          ) : view === "agenda" ? (
            <AgendaList days={range.days} items={shown} today={today} h={handlers} s={st} />
          ) : (
            <HourContext.Provider value={hourPx}>
              <TimeGrid days={gridDays} items={shown} today={today} now={now} h={handlers} s={st} draft={draft} nowTick={nowTick} scrollRef={setScrollEl} />
            </HourContext.Provider>
          )}
        </div>
        {/* O lugar do painel do Kiwi (T32156): ele estica embaixo do painel largo e contrai junto na volta. */}
        <aside className="kn-cal-side" id="kn-cal-side" ref={side}>
          <KiwiPanel source={source} today={today} now={now} face={face} save={save} filter={filter} />
        </aside>
      </div>
      {hover && !open ? (
        <HoverCard key={hover.key} item={hover.item} at={hover.at} face={face} a={actions} ctx={{ projects, source }} onExpand={(card) => expand(hover.item, card)} onEnter={keepCard} onLeave={hideCard} onClose={closeCard} />
      ) : null}
      {open ? (
        <WidePanel
          key={open.key}
          item={open.item}
          from={open.from}
          to={open.to}
          state={open.state}
          back={() => finalRect(open.item.id)}
          face={face}
          a={actions}
          items={items}
          projects={projects}
          source={source}
          openPath={onOpenNote}
          openItem={(i) => {
            const el = itemEl(i.id);
            setOpen((o) => (o ? { ...o, item: i, ...(el && root.current ? {} : {}) } : o));
          }}
          onOpened={() => setOpen((o) => (o && o.state === "opening" ? { ...o, state: "open" } : o))}
          onClosed={closed}
          onCollapse={collapse}
        />
      ) : null}
      {creating ? (
        <NewItem
          key={createSeq}
          day={creating.day ?? newItemDay(view, anchor, today)}
          time={creating.time}
          end={creating.end}
          near={creating.near}
          projects={load.state === "ready" ? load.data.projects : []}
          freeName={source.freeName}
          onCancel={() => setCreating(null)}
          onCreate={async (c) => {
            try {
              // O criar entra na pilha (T36278): o ⌘Z logo depois tira o item novo, não a mudança de antes.
              const { undo: steps } = await source.create({ ...c, undo: true });
              record(steps, t("calendar.act.create", { title: c.title }));
              setCreating(null);
              const made = { title: c.title, kind: c.kind, project: c.project ?? null };
              setHiddenNew(hiddenNotice(filter, made, "created"));
              if (c.start.slice(0, 10) < range.from || c.start.slice(0, 10) >= range.to) setAnchor(c.start.slice(0, 10));
              reload();
            } catch {
              setNotice(t("calendar.saveFailed"));
            }
          }}
        />
      ) : null}
      {sheet === "help" ? <KeysHelp onClose={() => setSheet(null)} /> : null}
      {sheet === "search" ? <ItemSearch search={(q) => source.search(q)} onPick={pick} onClose={() => setSheet(null)} /> : null}
      {sheet === "goto" ? (
        <GoToDate
          day={anchor}
          onClose={() => setSheet(null)}
          onGo={(d) => {
            setAnchor(d);
            setSheet(null);
          }}
        />
      ) : null}
    </div>
  );
}

/** O seletor de projetos ao lado da legenda: uma caixa por pasta de primeiro nível, e o "Todos". */
function ProjectPicker({ projects, filter, onChange }: { projects: readonly string[]; filter: CalendarFilter; onChange(f: CalendarFilter): void }) {
  const { t } = useT();
  const [isOpen, setIsOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const n = shownProjects(filter, projects);
  const all = n === projects.length;

  // Fecha com o clique fora e com o Esc.
  useEffect(() => {
    if (!isOpen) return;
    const down = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setIsOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsOpen(false);
    };
    addEventListener("pointerdown", down, true);
    addEventListener("keydown", key);
    return () => {
      removeEventListener("pointerdown", down, true);
      removeEventListener("keydown", key);
    };
  }, [isOpen]);

  return (
    <div className="kn-cal-projects" ref={box} data-open={isOpen ? "" : undefined} data-filtered={all ? undefined : ""}>
      <button type="button" className="kn-cal-projects-bt" aria-haspopup="true" aria-expanded={isOpen} onClick={() => setIsOpen((o) => !o)}>
        {all ? t("calendar.projects.all") : t("calendar.projects.some", { n, total: projects.length })}
        <span aria-hidden="true">▾</span>
      </button>
      {isOpen ? (
        <div className="kn-cal-projects-pop" role="group" aria-label={t("calendar.projects")}>
          <label data-project-all="">
            <input type="checkbox" checked={all} ref={(el) => {
              if (el) el.indeterminate = !all && n > 0;
            }} onChange={() => onChange(toggleAllProjects(filter, projects))} />
            {t("calendar.projects.allOption")}
          </label>
          {projects.map((p) => (
            <label key={p} data-project={p}>
              <input type="checkbox" checked={!filter.projects.includes(p)} onChange={() => onChange(toggleProject(filter, p))} />
              {p}
            </label>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export { addDays };
