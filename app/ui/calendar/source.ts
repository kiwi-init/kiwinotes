// De onde a aba Calendário lê e para onde escreve (T32155). No app, as capacidades `calendar.*` do main (T32154); nos
// testes, uma lista na memória. A tela só conhece esta interface.

import type { CalendarCreate, CalendarDelete, CalendarDuplicate, CalendarItem, CalendarItems, CalendarSearchResult, CalendarSource, CalendarUndo, CalendarUpdate, CalendarUpdated } from "../../src/shared/calendar.ts";
import { addDays, blockEndOf, bodyStartOf, CALENDAR_LIMITS, dayOf, itemTextOf, searchHit, searchOrder, searchTerms, toMs } from "../../src/shared/calendar.ts";
import { api } from "../src/api.ts";
import { noteFileName } from "../../src/shared/note-name.ts";

export interface CalendarStore {
  items(from: string, to: string): Promise<CalendarItems>;
  /** Busca em todas as notas, sem limite de período (T34778). */
  search(query: string): Promise<CalendarSearchResult>;
  /** Muda um item; com `undo`, ele volta com o Desfazer do que gravou (T34767). */
  update(u: CalendarUpdate): Promise<CalendarUpdated>;
  create(c: CalendarCreate): Promise<CalendarUpdated>;
  /** O arquivo que o tipo Nota do `create` escreveria agora (`Plano 2.md` se a `Plano.md` existe; T36556, #517). */
  freeName(project: string | null, title: string): Promise<string>;
  /** Duplica um item logo abaixo dele (T34767, régua 11.6); com `undo`, como no `update`. */
  duplicate(d: CalendarDuplicate): Promise<CalendarUpdated>;
  /** Apaga um item (T34745) e devolve o Desfazer. */
  remove(d: CalendarDelete): Promise<CalendarUndo>;
  /** Põe de volta o que um `remove` apagou, ou o que um `undo` diz (o Refazer é o mesmo, trocado: `redoOf`). */
  restore(u: CalendarUndo): Promise<true>;
  /** O texto da nota de onde o item veio, para a aba "Nota" do painel largo. */
  source(id: string): Promise<CalendarSource | null>;
  /** O caminho de uma nota pelo nome de um `[[link]]`, para a aba "Ligações"; `null` sem nota. */
  resolve(link: string): Promise<string | null>;
  onChanged(fn: () => void): () => void;
}

/** Uma fonte na memória: os testes da tela e o print sem o main. `texts` é o conteúdo de cada nota, por caminho. */
export function memorySource(seed: CalendarItem[], texts: Record<string, string> = {}): CalendarStore & { list: CalendarItem[] } {
  const list = seed.map((i) => ({ ...i }));
  const subs = new Set<() => void>();
  const changed = () => subs.forEach((f) => f());
  let n = 0;
  // O Desfazer na memória (T34767): a lista e as notas inteiras, antes e depois. O `restore` põe o `removed`.
  const snap = () => JSON.stringify({ list, texts });
  const put = (s: string) => {
    const back = JSON.parse(s) as { list: CalendarItem[]; texts: Record<string, string> };
    list.splice(0, list.length, ...back.list);
    for (const k of Object.keys(texts)) delete texts[k];
    Object.assign(texts, back.texts);
  };
  const token = (id: string, path: string, before: string): CalendarUndo => ({ id, path, at: 0, removed: [before], added: [snap()], prev: null });
  const change = async (id: string, path: (it: CalendarItem) => string, want: boolean | undefined, run: () => Promise<CalendarItem>): Promise<CalendarUpdated> => {
    const before = snap();
    const out = await run();
    return want ? { ...out, undo: [token(id, path(out), before)] } : out;
  };
  async function updateNow(u: CalendarUpdate): Promise<CalendarItem> {
    const i = list.find((x) => x.id === u.id);
    if (!i) throw Object.assign(new Error("mudou"), { code: "E_CONFLICT" });
    if (u.project !== undefined) {
      i.project = u.project;
      i.source = { path: u.project ? `${u.project}/Pendências.md` : "Calendário.md", line: 0, internal: false }; // i18n-ok: o arquivo que o main escreve (T32154)
      changed();
      return { ...i };
    }
    if (u.text !== undefined) {
      // O texto do item (T34745), como o main grava: numa linha, as de baixo com recuo; na nota com agenda:, o corpo.
      const path = i.source?.path;
      if (!path) throw Object.assign(new Error("sem nota"), { code: "E_BAD_ARGS" });
      const lines = (texts[path] ?? "").split("\n");
      const body = u.text.split("\n").filter((l) => l.trim());
      if (i.id.startsWith("f:")) {
        texts[path] = [...lines.slice(0, bodyStartOf(lines)), ...(bodyStartOf(lines) ? [""] : []), ...body, ""].join("\n");
      } else {
        const at = i.source!.line ?? 0;
        const pad = `${/^[ \t]*/.exec(lines[at] ?? "")![0]}  `;
        lines.splice(at + 1, blockEndOf(lines, at) - at - 1, ...body.map((l) => pad + l));
        texts[path] = lines.join("\n");
      }
      changed();
      return { ...i };
    }
    const { id: _id, repeat, text: _text, ...rest } = u;
    Object.assign(i, rest, repeat === null ? { repeat: undefined } : repeat ? { repeat } : {});
    changed();
    return { ...i };
  }
  return {
    list,
    async search(query) {
      // Como o main, sem as repetições: na memória, cada item já é uma vez.
      const terms = searchTerms(query);
      const text = (i: CalendarItem) => (i.source?.path && texts[i.source.path] !== undefined ? itemTextOf(texts[i.source.path]!, i.id.startsWith("f:") ? null : (i.source.line ?? 0)) : "");
      const all = searchOrder(list.filter((i) => searchHit(terms, i, text(i))).map((i) => ({ ...i })), todayOf());
      return { items: all.slice(0, CALENDAR_LIMITS.searchHits), total: all.length };
    },
    async items(from, to) {
      const a = toMs(from);
      const b = toMs(to);
      const items = list.filter((i) => {
        const s = toMs(i.start);
        return s < b && (i.end ? toMs(i.end) : s) >= a;
      });
      return { items, undated: [], projects: [...new Set(list.map((i) => i.project).filter((p): p is string => !!p))].sort() };
    },
    async update({ undo, ...u }) {
      return change(u.id, (it) => it.source?.path ?? "", undo, () => updateNow(u));
    },
    async duplicate(d) {
      return change(d.id, (it) => it.source?.path ?? "", d.undo, async () => {
        const k = list.findIndex((x) => x.id === d.id || x.id === d.id.replace(/~\d{4}-\d{2}-\d{2}$/, ""));
        const i = list[k];
        if (!i) throw Object.assign(new Error("mudou"), { code: "E_CONFLICT" });
        if (i.readOnly) throw Object.assign(new Error("só leitura"), { code: "E_READONLY" });
        const copy: CalendarItem = { ...structuredClone(i), id: `${i.id.replace(/~.*$/, "")}+${++n}`, done: i.done === undefined ? undefined : false, repeat: undefined, skip: undefined };
        list.splice(k + 1, 0, copy);
        changed();
        return { ...copy };
      });
    },
    async create(c) {
      return change("", (it) => it.source?.path ?? "", c.undo, async () => {
        const item: CalendarItem = {
          id: `n:Calendário.md#${list.length}:${++n}`, // i18n-ok: o arquivo que o main escreve (T32154)
          kind: c.kind,
          title: c.title,
          project: c.project ?? null,
          start: c.start,
          end: c.end ?? null,
          allDay: c.allDay ?? c.start.length === 10,
          notify: c.notify ?? "none",
          readOnly: false,
          source: { path: c.project ? `${c.project}/Pendências.md` : "Calendário.md", line: 0, internal: false }, // i18n-ok: o arquivo que o main escreve (T32154)
        };
        list.push(item);
        changed();
        return { ...item };
      });
    },
    // Os nomes que já existem na memória: as notas de `texts` e as de onde os itens vêm (T36556).
    async freeName(project, title) {
      const taken = new Set([...Object.keys(texts), ...list.map((i) => i.source?.path ?? "")]);
      const name = noteFileName(title);
      for (let k = 1; ; k++) {
        const p = `${project ? `${project}/` : ""}${k === 1 ? name : `${name} ${k}`}.md`;
        if (!taken.has(p)) return p;
      }
    },
    async remove(d) {
      const series = d.id.replace(/~\d{4}-\d{2}-\d{2}$/, "");
      const k = list.findIndex((x) => x.id === d.id || x.id === series);
      const i = list[k];
      if (!i) throw Object.assign(new Error("mudou"), { code: "E_CONFLICT" });
      if (i.readOnly) throw Object.assign(new Error("só leitura"), { code: "E_READONLY" });
      const before = snap();
      const day = d.id.slice(series.length + 1);
      if (d.only && i.repeat && day) i.skip = [...(i.skip ?? []), day].sort();
      else list.splice(k, 1);
      changed();
      return token(d.id, i.source?.path ?? "", before);
    },
    async restore(u) {
      put(u.removed[0]!);
      changed();
      return true;
    },
    async source(id) {
      const i = list.find((x) => x.id === id);
      if (!i?.source) return null;
      return { ...i.source, text: texts[i.source.path] ?? "" };
    },
    async resolve(link) {
      const hit = Object.keys(texts).find((p) => p.replace(/\.md$/, "").split("/").pop() === link);
      return hit ?? null;
    },
    onChanged(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
  };
}

/**
 * Os itens de um período de qualquer tamanho (o Ano, T34785): o `calendar.items` aceita até `CALENDAR_LIMITS.rangeDays`
 * dias, então o período vai em pedaços, todos ao mesmo tempo, e as listas se juntam. Um item que cruza a borda de dois
 * pedaços (o de vários dias) volta nos dois e entra uma vez só, pelo id. Até um pedaço, é o próprio `items`.
 */
export async function itemsOver(store: Pick<CalendarStore, "items">, from: string, to: string): Promise<CalendarItems> {
  const cuts: [string, string][] = [];
  for (let a = from; a < to; ) {
    const b = addDays(a, CALENDAR_LIMITS.rangeDays) < to ? addDays(a, CALENDAR_LIMITS.rangeDays) : to;
    cuts.push([a, b]);
    a = b;
  }
  if (cuts.length <= 1) return store.items(from, to);
  const parts = await Promise.all(cuts.map(([a, b]) => store.items(a, b)));
  const ids = new Set<string>();
  const items = parts.flatMap((p) => p.items).filter((i) => !ids.has(i.id) && !!ids.add(i.id));
  return { items, undated: parts[0]!.undated, projects: parts[0]!.projects };
}

/** O main (T32154): as capacidades `calendar.*` e o `notes.resolve` para os `[[links]]`. */
export function apiStore(): CalendarStore {
  return {
    items: (from, to) => api.calendar.items(from, to),
    search: (query) => api.calendar.search(query),
    update: (u) => api.calendar.update(u),
    duplicate: (d) => api.calendar.duplicate(d),
    create: (c) => api.calendar.create(c),
    freeName: async (project, title) => (await api.calendar.freeName(project, title)).path,
    remove: (d) => api.calendar.delete(d),
    restore: (u) => api.calendar.restore(u),
    source: (id) => api.calendar.source(id),
    resolve: (link) => api.notes.resolve(link),
    onChanged: (fn) => api.calendar.onChanged(fn),
  };
}

/**
 * Agora, em ms. A CLI e os roteiros fixam o dia com `?day=` (e a hora com `?time=HH:MM`, T35893): o relógio anda, mas
 * fica naquele dia, para o "hoje", a linha do agora, as sugestões do Kiwi e o "+ Novo" baterem com o dia do roteiro, em
 * qualquer dia da semana e perto da meia-noite.
 */
export function nowOf(real = Date.now(), search = typeof location !== "undefined" ? location.search : ""): number {
  const q = new URLSearchParams(search);
  const day = q.get("day");
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return real;
  const r = new Date(real);
  const time = /^(\d{2}):(\d{2})$/.exec(q.get("time") ?? "");
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, d, time ? Number(time[1]) : r.getHours(), time ? Number(time[2]) : r.getMinutes(), r.getSeconds(), r.getMilliseconds()).getTime();
}

/** Hoje, `AAAA-MM-DD`: o dia do `nowOf` (o `?day=` da CLI e dos roteiros, ou o relógio). */
export function todayOf(now = nowOf()): string {
  return dayOf(now);
}
