// Os dados do Calendário (spec #32129, T32154): ler os itens das notas e das reuniões, criar e mudar, e os avisos. A
// tela (`calendar.*` do AppEngine, T32155) e as ferramentas do agente (T32156) chamam este serviço, e nada mais mexe
// nos itens.
//
// - **A fonte é o que já está no Mac:** as linhas `- [ ] … @ 2026-11-27 10:00` das notas (o mesmo leitor de linhas das
//   Pendências da Início, `listItems`), as notas com `agenda:` no frontmatter e as reuniões gravadas (`listMeetings`).
// - **Tudo volta para a nota:** criar escreve uma linha (ou uma nota), e mover, esticar ou concluir muda só aquela
//   linha, pelo `save` com a versão, como o editor. Uma linha que mudou de lugar é achada pelo hash do texto dela; uma
//   que sumiu ou mudou dá `E_CONFLICT`, e quem chamou lê de novo.
// - **Os projetos são as pastas de primeiro nível das Notas.**
// - Nada aqui chama o agente nem a rede.
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";

import {
  addDays,
  blockEndOf,
  bodyStartOf,
  CALENDAR_LIMITS,
  type CalendarCreate,
  type CalendarDelete,
  type CalendarDuplicate,
  type CalendarItem,
  type CalendarItems,
  type CalendarKind,
  type CalendarNotify,
  type CalendarRepeat,
  type CalendarSearchResult,
  type CalendarSource,
  type CalendarUndo,
  type CalendarUpdate,
  type CalendarUpdated,
  DEFAULT_NOTIFY,
  dayOf,
  formatWhen,
  isCalendarKind,
  normalNotify,
  isCalendarRepeat,
  repeatDays,
  repeatOfRule,
  repeatRule,
  itemTextOf,
  isDay,
  searchHit,
  searchOrder,
  searchTerms,
  isDayTime,
  notifyAt,
  parseAgenda,
  parseWhen,
  rewriteWhen,
  sortedDays,
  titleProblem,
  toMs,
  whenToken,
} from "../shared/calendar.ts";
import { isMeetingNote } from "../shared/meeting-note.ts";
import { frontmatterOf } from "../shared/meetings.ts";
import type { Note, NoteMeta, SaveResult } from "../notes/vault.ts";
import { excerptOf, type HomeNotes } from "./home.ts";
import { isMinutes, listItems, plain } from "./home-pending.ts";
import { listMeetings } from "./meetings.ts";

/** O pedaço do vault que o Calendário usa: o que a Início lê, mais as pastas, gravar e criar. */
export interface CalendarVault extends HomeNotes {
  list(opts: { lazy: true }): { notes: NoteMeta[]; folders?: string[] };
  save(path: string, content: string, baseVersion: string): Promise<SaveResult>;
  create(folder: string, title: string, content: string): Promise<Note>;
  /** O caminho que o `create` daria agora, sem criar (T36556): o rodapé do "+ Novo" do tipo Nota. */
  freeNotePath(folder: string, title: string): Promise<string>;
  /** Só o Desfazer de uma nota que a ação criou (T34767): ela vai para a lixeira das Notas. */
  delete(path: string, baseVersion?: string): Promise<true>;
}

export interface CalendarSources {
  /** As Notas da pessoa: onde os itens moram e para onde os novos vão. */
  notes: CalendarVault;
  /** A pasta das reuniões gravadas; pode ser a mesma de `notes`. Só se lê dela. */
  meetings: HomeNotes;
  /** O `session` da gravação de agora: ela entra no calendário quando terminar. */
  liveSession: string | null;
  /** A língua das tags que o Kiwi escreve (`#lembrete` ou `#reminder`). */
  locale: "pt" | "en";
}

export type CalendarErrorCode = "E_BAD_ARGS" | "E_NOT_FOUND" | "E_CONFLICT" | "E_READONLY";
export class CalendarError extends Error {
  constructor(
    readonly code: CalendarErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/** Onde vai um item criado: a nota de pendências do projeto, ou o `Calendário.md` na raiz (spec #32129). */
export const PROJECT_NOTE = "Pendências"; // i18n-ok: nome de arquivo na pasta da pessoa, o mesmo em qualquer língua (spec #32129)
export const ROOT_NOTE = "Calendário"; // i18n-ok: nome de arquivo na pasta da pessoa, o mesmo em qualquer língua (spec #32129)

const lineHash = (raw: string) => createHash("sha256").update(raw.trim()).digest("hex").slice(0, 8);
/** A pasta de primeiro nível de um caminho; `null` na raiz. */
const projectOf = (path: string) => (path.includes("/") ? path.split("/")[0]! : null);
/** A linha de lista: o começo (recuo, citação, marcador), a caixa e o texto. */
const LIST_LINE = /^(\s*(?:>\s?)*\s*(?:[-*+]|\d+[.)])\s+)(\[([ xX])\]\s+)?(.*)$/;

interface Located {
  vault: HomeNotes;
  internal: boolean;
}

/** O dia de hoje (AAAA-MM-DD, na hora local); os testes passam um fixo. */
export type CalendarToday = () => string;

/** Uma escrita de uma ação, para o Desfazer (T34767): a nota antes e depois. `before` `null`: a nota nasceu na ação. */
interface Edit {
  path: string;
  /** `undefined`: não deu para saber o que havia antes (a nota mudou entre ler e gravar); a ação fica sem Desfazer. */
  before: string | null | undefined;
  after: string;
}

/**
 * As fontes com as Notas que anotam cada escrita no diário da ação: o `calendar.update` e o `calendar.duplicate` com
 * `undo` devolvem o Desfazer de tudo o que gravaram (uma nota, ou duas no projeto que muda), sem cada caminho do
 * `update` montar o seu.
 */
function recording(s: CalendarSources, journal: Edit[]): CalendarSources {
  const notes = new Proxy(s.notes, {
    get(t, k) {
      if (k === "save")
        return async (path: string, content: string, base: string) => {
          const was = await t.get(path).catch(() => null);
          const res = await t.save(path, content, base);
          // A versão confere: o que se leu é o que a gravação trocou. Senão, `undefined`, e a ação fica sem Desfazer.
          if (res.saved) journal.push({ path, before: was && was.version === base ? was.content : undefined, after: content });
          return res;
        };
      if (k === "create")
        return async (folder: string, title: string, content: string) => {
          const made = await t.create(folder, title, content);
          journal.push({ path: made.path, before: null, after: made.content });
          return made;
        };
      const v = Reflect.get(t, k, t);
      return typeof v === "function" ? v.bind(t) : v;
    },
  });
  return { ...s, notes, meetings: s.meetings === s.notes ? notes : s.meetings };
}

export function calendarService(openSources: () => Promise<CalendarSources>, today: CalendarToday = () => dayOf(Date.now())) {
  // O diário da ação em curso (T34767), por ação: o agente e a tela podem gravar ao mesmo tempo.
  const journal = new AsyncLocalStorage<Edit[]>();
  const sources = async () => {
    const s = await openSources();
    const j = journal.getStore();
    return j ? recording(s, j) : s;
  };
  /** Roda a ação anotando as escritas, e devolve o Desfazer de cada uma, na ordem em que gravaram; `null` se uma não deu para ler. */
  async function undoable<T>(id: string, run: () => Promise<T>): Promise<{ value: T; undo: CalendarUndo[] | null }> {
    const edits: Edit[] = [];
    const value = await journal.run(edits, run);
    if (edits.some((e) => e.before === undefined)) return { value, undo: null };
    return {
      value,
      undo: edits.map((e) => {
        const u = undoOf(id, e.path, e.before ? e.before.split("\n") : [], e.after.split("\n"));
        // A nota que a ação criou: o Desfazer a apaga, em vez de deixá-la vazia nas Notas.
        return e.before === null ? { ...u, at: 0, removed: [], added: e.after.split("\n"), prev: null, gone: "removed" as const } : u;
      }),
    };
  }

  /** As pastas onde ler: as Notas, e a das reuniões se for outra. */
  const vaults = (src: CalendarSources): Located[] =>
    src.meetings === src.notes ? [{ vault: src.notes, internal: false }] : [{ vault: src.notes, internal: false }, { vault: src.meetings, internal: true }];

  function projectsOf(src: CalendarSources): string[] {
    const l = src.notes.list({ lazy: true });
    const set = new Set<string>();
    for (const f of l.folders ?? []) {
      const top = f.split("/")[0];
      if (top && !top.startsWith(".")) set.add(top);
    }
    for (const n of l.notes) {
      const top = projectOf(n.path);
      if (top && !top.startsWith(".")) set.add(top);
    }
    return [...set].sort((a, b) => a.localeCompare(b, "pt-BR"));
  }

  /** Os itens de uma nota (linhas e `agenda:`), com e sem data, e o texto de cada item com data, para a busca. */
  function itemsOfNote(note: Note, where: Located): NoteItems {
    const dated: CalendarItem[] = [];
    const undated: CalendarItem[] = [];
    const texts: Record<string, string> = {};
    if (isMeetingNote(note.content)) return { dated, undated, texts };
    const project = where.internal ? null : projectOf(note.path);
    const source = (line: number | null) => ({ path: note.path, line, internal: where.internal });
    const agenda = parseAgenda(frontmatterOf(note.content)?.agenda);
    if (agenda) {
      const fm = frontmatterOf(note.content)!;
      dated.push({
        id: `f:${note.path}`,
        kind: "note",
        title: note.title,
        project,
        ...agenda,
        notify: noteNotify(fm.aviso) ?? DEFAULT_NOTIFY.note,
        detail: excerptOf(note.content, note.title),
        readOnly: false,
        source: source(null),
      });
      texts[`f:${note.path}`] = itemTextOf(note.content, null);
    }
    const raw = note.content.split("\n");
    for (const it of listItems(note.content, isMinutes(note.content))) {
      const id = `n:${note.path}#${it.line}:${lineHash(raw[it.line] ?? "")}`;
      const when = parseWhen(it.rest);
      if (!when) {
        // Sem data: só a pendência aberta entra, no "sem data" do painel.
        if (it.box === " " || (it.box === null && it.inNextSteps)) {
          const title = plain(it.rest);
          if (title) undated.push({ id, kind: "task", title, project, start: "", end: null, allDay: true, done: false, notify: "none", readOnly: false, source: source(it.line) });
        }
        continue;
      }
      // Sem tag de tipo, só a caixa (ou um próximo passo da ata) faz um item: um tópico qualquer com uma data não.
      const kind: CalendarKind | null = when.kind ?? (it.box !== null || it.inNextSteps ? "task" : null);
      if (!kind) continue;
      const title = plain(when.title);
      if (!title) continue;
      dated.push({
        id,
        kind,
        title,
        project,
        start: when.start,
        end: when.end,
        allDay: when.allDay,
        ...(it.box !== null || kind === "task" ? { done: it.box === "x" } : {}),
        notify: when.notify ?? DEFAULT_NOTIFY[kind],
        ...(when.repeat ? { repeat: when.repeat } : {}),
        ...(when.repeat && when.skip.length ? { skip: when.skip } : {}),
        readOnly: false,
        source: source(it.line),
      });
      const text = itemTextOf(note.content, it.line);
      if (text) texts[id] = text;
    }
    return { dated, undated, texts };
  }

  /**
   * Os itens já lidos de cada nota, pela versão do índice (#486). A conferência dos avisos roda a cada 30 s e lia do disco
   * toda nota com uma caixa aberta; agora só lê a que mudou desde a última vez. O `save` e o vigia de arquivos trocam a
   * versão no índice, então a nota mudada (no app ou fora dele) é relida na conferência seguinte.
   */
  const parsed = new Map<string, { version: string; got: NoteItems }>();

  /** Todas as notas que podem ter um item: uma data na linha, uma caixa aberta ou o `agenda:`. */
  async function readAll(src: CalendarSources): Promise<{ dated: CalendarItem[]; undated: CalendarItem[]; texts: Map<string, string> }> {
    const dated: CalendarItem[] = [];
    const undated: CalendarItem[] = [];
    const texts = new Map<string, string>();
    const seen = new Set<string>();
    for (const where of vaults(src)) {
      const candidates = new Map<string, NoteMeta>();
      for (const needle of ["@ 1", "@ 2", "@1", "@2", "[ ]", "agenda:", "reuniao:"]) for (const m of where.vault.notesContaining(needle)) candidates.set(m.path, m);
      for (const meta of candidates.values()) {
        const key = `${where.internal}:${meta.path}`;
        if (seen.has(key)) continue;
        seen.add(key);
        let cached = parsed.get(key);
        if (cached?.version !== meta.version) {
          const note = await where.vault.get(meta.path).catch(() => null);
          if (!note) {
            parsed.delete(key);
            continue; // sumiu entre o índice e a leitura
          }
          // A versão da leitura, não a do índice: se o arquivo mudou no meio, a próxima conferência relê.
          cached = { version: note.version, got: itemsOfNote(note, where) };
          parsed.set(key, cached);
        }
        // Cópias: quem recebe os itens pode mudá-los, e o guardado tem de ficar como a nota está.
        dated.push(...cached.got.dated.map((it) => structuredClone(it)));
        undated.push(...cached.got.undated.map((it) => structuredClone(it)));
        for (const [id, text] of Object.entries(cached.got.texts)) texts.set(id, text);
      }
    }
    // A nota que saiu das candidatas (apagada, ou sem caixa nem data) sai do guardado.
    for (const key of parsed.keys()) if (!seen.has(key)) parsed.delete(key);
    for (const m of await listMeetings(src.meetings, src.liveSession)) {
      if (m.live) continue;
      const startMs = m.start ? Date.parse(m.start) : Number.NaN;
      const endMs = m.end ? Date.parse(m.end) : Number.NaN;
      const timed = !Number.isNaN(startMs);
      dated.push({
        id: `m:${m.path}`,
        kind: "meeting",
        title: m.title,
        project: src.meetings === src.notes ? projectOf(m.path) : null,
        start: timed ? dayTimeOfMs(startMs) : m.date,
        end: timed && !Number.isNaN(endMs) && endMs > startMs ? dayTimeOfMs(endMs) : null,
        allDay: !timed,
        notify: "none",
        ...(m.participants.length ? { people: m.participants } : {}),
        readOnly: true,
        source: { path: m.path, line: null, internal: src.meetings !== src.notes },
      });
    }
    return { dated, undated, texts };
  }

  async function items(args: { from: string; to: string }): Promise<CalendarItems> {
    if (!isDay(args.from) || !isDay(args.to) || args.to <= args.from) throw new CalendarError("E_BAD_ARGS", "from and to must be days (AAAA-MM-DD), from before to");
    if (args.to > addDays(args.from, CALENDAR_LIMITS.rangeDays)) throw new CalendarError("E_BAD_ARGS", `at most ${CALENDAR_LIMITS.rangeDays} days`);
    const src = await sources();
    const { dated, undated } = await readAll(src);
    const out: CalendarItem[] = [];
    for (const it of dated) out.push(...occurrences(it, args.from, args.to));
    out.sort((a, b) => toMs(a.start) - toMs(b.start) || a.title.localeCompare(b.title, "pt-BR") || a.id.localeCompare(b.id));
    undated.sort((a, b) => a.id.localeCompare(b.id));
    return { items: out, undated: undated.slice(0, CALENDAR_LIMITS.undated), projects: projectsOf(src) };
  }

  /**
   * A busca (T34778, régua 1.11): em todas as notas, sem limite de período, pelo título, pelo projeto, pelo texto do item
   * e por quem estava na reunião; sem acento nem maiúscula, cada palavra em qualquer ordem. Cada achado é a vez que a
   * grade mostra: numa repetição, a próxima a partir de hoje (ou a primeira, se a série acabou). As pendências sem data
   * ficam de fora: não têm dia para onde ir.
   */
  async function search(args: { query: string }): Promise<CalendarSearchResult> {
    if (typeof args.query !== "string") throw new CalendarError("E_BAD_ARGS", "calendar.search: query must be a string");
    const terms = searchTerms(args.query);
    if (!terms.length) return { items: [], total: 0 };
    const { dated, texts } = await readAll(await sources());
    const now = today();
    const hits = dated.filter((it) => searchHit(terms, it, texts.get(it.id))).map((it) => hitOf(it, now));
    const all = searchOrder(hits, now);
    return { items: all.slice(0, CALENDAR_LIMITS.searchHits), total: all.length };
  }

  /** Acha a nota e a linha do item pelo id; a linha que mudou de lugar, pelo hash. */
  async function locate(src: CalendarSources, id: string) {
    const m = /^n:(.+)#(\d+):([0-9a-f]{8})(?:~(\d{4}-\d{2}-\d{2}))?$/.exec(id);
    if (!m) return null;
    const [, path, lineStr, hash, occurrence] = m as unknown as [string, string, string, string, string | undefined];
    for (const where of vaults(src)) {
      const note = await where.vault.get(path).catch(() => null);
      if (!note) continue;
      const raw = note.content.split("\n");
      // Só as linhas que o leitor das Pendências conta como item: nunca uma cópia num bloco de código, num `%% … %%` ou
      // no frontmatter (revisão #32219).
      const itemLines = listItems(note.content, isMinutes(note.content)).map((it) => it.line);
      let line = Number(lineStr);
      if (!itemLines.includes(line) || lineHash(raw[line] ?? "") !== hash) {
        line = itemLines.find((n) => lineHash(raw[n] ?? "") === hash) ?? -1;
        if (line < 0) throw new CalendarError("E_CONFLICT", "the item changed in the note; read again");
      }
      return { note, where, raw, line, occurrence: occurrence ?? null };
    }
    throw new CalendarError("E_NOT_FOUND", `no note ${path}`);
  }

  /** O `calendar.update`; com `undo`, devolve também o Desfazer do que gravou (T34767). */
  async function update(u: CalendarUpdate): Promise<CalendarUpdated> {
    if (u && typeof u === "object" && u.undo !== undefined) {
      if (typeof u.undo !== "boolean") throw new CalendarError("E_BAD_ARGS", "calendar.update: undo must be true or false");
      const { undo: want, ...rest } = u;
      if (want) {
        const r = await undoable(u.id, () => updateNow(rest));
        return r.undo ? { ...r.value, undo: r.undo } : r.value;
      }
      return updateNow(rest);
    }
    return updateNow(u);
  }

  async function updateNow(u: CalendarUpdate): Promise<CalendarItem> {
    checkUpdate(u);
    // O aviso na forma curta (`60m` vira `1h`): a linha e o item dizem o mesmo.
    if (u.notify !== undefined) u = { ...u, notify: normalNotify(u.notify)! };
    // Um start com hora tira o dia todo (#528): "passa para as 10h" num item de dia todo vira 10:00, nunca um ok calado.
    if (u.allDay === undefined && typeof u.start === "string" && !isDay(u.start)) u = { ...u, allDay: false };
    const src = await sources();
    if (u.id.startsWith("m:")) throw new CalendarError("E_READONLY", "a recorded meeting can't change");
    if (u.text !== undefined) return setText(src, u);
    if (u.project !== undefined) {
      if (u.id.startsWith("f:")) throw new CalendarError("E_BAD_ARGS", "calendar.update: a note with agenda changes folder in Notes");
      return moveToProject(src, u);
    }
    if (u.id.startsWith("f:")) return updateNote(src, u);
    // Duas tentativas: se a nota mudou entre ler e gravar, lê de novo e acha a linha pelo hash.
    for (let attempt = 0; attempt < 2; attempt++) {
      const at = await locate(src, u.id);
      if (!at) throw new CalendarError("E_BAD_ARGS", "unknown id");
      if (at.where.internal) throw new CalendarError("E_READONLY", "the meetings folder is read-only here");
      const raw = at.raw[at.line]!;
      const cr = raw.endsWith("\r") ? "\r" : "";
      const parts = LIST_LINE.exec(raw.slice(0, raw.length - cr.length));
      if (!parts) throw new CalendarError("E_CONFLICT", "the item changed in the note; read again");
      const [, lead, , box, rest] = parts as unknown as [string, string, string | undefined, string | undefined, string];
      const cur = parseWhen(rest);
      if (u.only) {
        if (!cur?.repeat || !at.occurrence) throw new CalendarError("E_BAD_ARGS", "calendar.update: only is for one time of a repetition");
        const content = onlyThisTime(at.raw, at.line, { lead, box, rest, cr }, cur, at.occurrence, u, src.locale);
        const fresh = itemsOfNote({ ...at.note, content }, at.where);
        const item = [...fresh.dated, ...fresh.undated].find((i) => i.source?.line === at.line + 1);
        if (!item) throw new CalendarError("E_CONFLICT", "the item left the calendar");
        const res = await src.notes.save(at.note.path, content, at.note.version);
        if (!res.saved) continue;
        return item;
      }
      let patch: Parameters<typeof rewriteWhen>[1] = {};
      let newBox = box === undefined ? null : box === " " ? " " : "x";
      if (u.title !== undefined) patch.title = u.title;
      if (u.kind !== undefined) {
        patch.kind = u.kind;
        // A caixa acompanha o tipo, como no `create` (#529): pendência e lembrete têm, reunião e foco não. Sem a caixa, a
        // pendência (que não tem tag) deixaria de ser item.
        newBox = u.kind === "task" || u.kind === "reminder" ? (newBox ?? " ") : null;
      }
      if (u.notify !== undefined) patch.notify = u.notify === DEFAULT_NOTIFY[u.kind ?? cur?.kind ?? "task"] && !cur?.notify ? null : u.notify;
      if (u.repeat !== undefined) patch.repeat = u.repeat;
      if (u.start !== undefined || u.end !== undefined || u.allDay !== undefined) {
        if (u.allDay === false && u.start === undefined && (!cur || cur.allDay)) throw new CalendarError("E_BAD_ARGS", NEEDS_TIME);
        // Mover uma vez de uma repetição move a série inteira pelo mesmo tanto.
        const shift = at.occurrence && cur && u.start !== undefined ? toMs(u.start) - toMs(at.occurrence === cur.start.slice(0, 10) ? cur.start : `${at.occurrence}${cur.start.slice(10)}`) : 0;
        // A série de dia todo que ganha hora (o arrastar para as horas, T34765): o `shiftBy` de um dia não tem hora para
        // levar. A série anda os mesmos dias, e a hora vem do pedido; o fim também, contado da 1ª vez.
        const back = at.occurrence && cur && isDay(cur.start) ? Math.round((toMs(at.occurrence) - toMs(cur.start)) / 86_400_000) : 0;
        const fromDay = (v: string) => `${addDays(v.slice(0, 10), -back)}${v.slice(10)}`;
        const gainsTime = !!at.occurrence && !!cur && isDay(cur.start) && u.start !== undefined && !isDay(u.start);
        const start = u.start !== undefined ? (gainsTime ? fromDay(u.start) : at.occurrence && cur ? shiftBy(cur.start, shift) : u.start) : undefined;
        const asked =
          u.end !== undefined
            ? gainsTime && u.end
              ? fromDay(u.end)
              : u.end && at.occurrence && cur?.end
                ? shiftBy(cur.end, toMs(u.end) - toMs(occurrenceOf(cur.end, cur.start, at.occurrence)))
                : u.end
            : undefined;
        // Só o start: o fim anda junto, e a duração fica, como no arrastar da tela (#449).
        const timed = u.allDay !== true && !!cur && !isDay(cur.start);
        // O dia todo de vários dias (T34781) que só anda: o último dia vai junto.
        const days = u.allDay !== false && !!cur && isDay(cur.start) && !!cur.end && isDay(cur.end) && start !== undefined && isDay(start);
        const end =
          asked === undefined && start !== undefined && cur?.end && ((timed && !isDay(start)) || days) ? shiftBy(cur.end, toMs(start) - toMs(cur.start)) : asked;
        // Só um dos dois: o outro vem da linha, e o par passa pela mesma régua do checkTimes.
        const from = start ?? cur?.start;
        if (typeof end === "string" && from && isDay(end) === isDay(from) && (timed || gainsTime || isDay(end))) checkSpan(from, end, "calendar.update");
        patch = { ...patch, ...(start !== undefined ? { start } : {}), ...(end !== undefined ? { end } : {}), ...(u.allDay !== undefined ? { allDay: u.allDay } : {}) };
        if (!cur && start === undefined) throw new CalendarError("E_BAD_ARGS", "an undated item needs start");
      }
      // Mover a série leva junto as vezes já feitas (`⏭`), pelos mesmos dias, e os dias da semana escolhidos (T34775).
      if (cur?.repeat && patch.start !== undefined && u.repeat === undefined) {
        const days = Math.round((toMs(patch.start.slice(0, 10)) - toMs(cur.start.slice(0, 10))) / 86_400_000);
        if (days && cur.skip.length) patch.skip = cur.skip.map((d) => addDays(d, days));
        const rule = repeatRule(cur.repeat);
        if (days % 7 && rule?.days.length) patch.repeat = repeatOfRule({ ...rule, days: rule.days.map((d) => (((d + days) % 7) + 7) % 7) });
      }
      if (u.done !== undefined) {
        if (u.done && cur?.repeat && at.occurrence) {
          const rule = repeatRule(cur.repeat)!;
          const day0 = cur.start.slice(0, 10);
          // A próxima vez em aberto no dia `d` ou depois (pulando as já feitas); `null` quando a regra acabou.
          const openFrom = (d: string) => repeatDays(rule, day0, d, "9999-12-31", cur.skip.length + 1).find((x) => !cur.skip.includes(x)) ?? null;
          // A 1ª vez em aberto. Num lembrete, a vez que já passou sem o Feito não segura a série (#483): conta de hoje,
          // ou da vez marcada, se ela for antes. Numa pendência, a vez atrasada continua segurando.
          const from = cur.kind === "reminder" ? (at.occurrence < today() ? at.occurrence : today()) : day0;
          const first = openFrom(from > day0 ? from : day0);
          if (first !== null && at.occurrence !== first) {
            // Uma vez depois da 1ª em aberto: só ela sai da agenda (`⏭`), e as de antes seguem abertas (#450).
            patch = { ...patch, skip: [...cur.skip, at.occurrence] };
          } else {
            // O Feito na 1ª vez em aberto passa a série para a próxima (pulando as já feitas), e a caixa continua aberta.
            // Sem próxima (o fim da regra, T34775), a série acabou: a caixa marca.
            const next = openFrom(addDays(first ?? at.occurrence, 1));
            if (next === null) newBox = "x";
            else {
              const start = `${next}${cur.start.slice(10)}`;
              // O número de vezes conta da 1ª: as que ficaram para trás saem da conta.
              const repeat = rule.count !== null ? repeatOfRule({ ...rule, count: rule.count - repeatDays(rule, day0, day0, next).length }) : undefined;
              patch = { ...patch, start, ...(cur.end ? { end: shiftBy(cur.end, toMs(start) - toMs(cur.start)) } : {}), skip: cur.skip.filter((d) => d > next), ...(repeat ? { repeat } : {}) };
            }
          }
        } else newBox = u.done ? "x" : " ";
      }
      const newRest = Object.keys(patch).length ? rewriteWhen(rest, patch, src.locale) : rest;
      const line = `${lead}${newBox ? `[${newBox}] ` : ""}${newRest}${cr}`;
      const lines = [...at.raw];
      lines[at.line] = line;
      const content = lines.join("\n");
      // Confere antes de gravar: a linha nova ainda é um item (senão, nada muda na nota).
      const fresh = itemsOfNote({ ...at.note, content }, at.where);
      const item = [...fresh.dated, ...fresh.undated].find((i) => i.source?.line === at.line);
      if (!item) throw new CalendarError("E_CONFLICT", "the item left the calendar");
      const res = await src.notes.save(at.note.path, content, at.note.version);
      if (!res.saved) continue;
      return item;
    }
    throw new CalendarError("E_CONFLICT", "the note changed while saving; read again");
  }

  /** O item de uma nota inteira (`agenda:`): muda o frontmatter, e o título não (é o nome do arquivo). */
  async function updateNote(src: CalendarSources, u: CalendarUpdate): Promise<CalendarItem> {
    const path = u.id.slice(2);
    if (u.title !== undefined || u.done !== undefined || u.kind !== undefined || u.repeat !== undefined)
      throw new CalendarError("E_BAD_ARGS", "a note item only changes start, end, allDay and notify");
    for (let attempt = 0; attempt < 2; attempt++) {
      const note = await src.notes.get(path).catch(() => null);
      if (!note) throw new CalendarError("E_NOT_FOUND", `no note ${path}`);
      const cur = parseAgenda(frontmatterOf(note.content)?.agenda);
      if (!cur) throw new CalendarError("E_CONFLICT", "the note has no agenda anymore; read again");
      if (u.allDay === false && u.start === undefined && cur.allDay) throw new CalendarError("E_BAD_ARGS", NEEDS_TIME);
      const allDay = u.allDay ?? cur.allDay;
      const start = u.start ?? cur.start;
      // Como nas linhas (#449, #484): só o start leva o fim junto, e a duração fica; também no dia todo de vários dias.
      const same = allDay === cur.allDay && isDay(start) === isDay(cur.start);
      const moved = u.end === undefined && u.start !== undefined && same && cur.end ? shiftBy(cur.end, toMs(start) - toMs(cur.start)) : undefined;
      const want = moved ?? (u.end !== undefined ? u.end : same ? cur.end : null);
      const end = want && isDay(want) === allDay ? want : null;
      // Só um dos dois: o outro vem da nota, e o par passa pela mesma régua do checkTimes.
      if (u.start !== undefined || u.end !== undefined) checkSpan(start, end, "calendar.update");
      let content = setFrontmatter(note.content, "agenda", agendaValue(start, end, allDay));
      if (u.notify !== undefined) content = setFrontmatter(content, "aviso", u.notify === DEFAULT_NOTIFY.note ? null : noteNotifyValue(u.notify));
      const res = await src.notes.save(path, content, note.version);
      if (!res.saved) continue;
      const item = itemsOfNote({ ...note, ...res.meta, content }, { vault: src.notes, internal: false }).dated.find((i) => i.id === u.id);
      if (!item) throw new CalendarError("E_CONFLICT", "the item left the calendar");
      return item;
    }
    throw new CalendarError("E_CONFLICT", "the note changed while saving; read again");
  }

  async function create(c: CalendarCreate): Promise<CalendarUpdated> {
    if (c && typeof c === "object" && c.undo !== undefined) {
      if (typeof c.undo !== "boolean") throw new CalendarError("E_BAD_ARGS", "calendar.create: undo must be true or false");
      const { undo: want, ...rest } = c;
      if (!want) return createNow(rest);
      // O id do item só existe depois: o Desfazer leva o dele (T36278).
      const r = await undoable("", () => createNow(rest));
      return r.undo ? { ...r.value, undo: r.undo.map((u) => ({ ...u, id: r.value.id })) } : r.value;
    }
    return createNow(c);
  }

  async function createNow(c: CalendarCreate): Promise<CalendarItem> {
    checkCreate(c);
    if (c.notify !== undefined) c = { ...c, notify: normalNotify(c.notify)! };
    const src = await sources();
    const project = c.project ?? null;
    if (project !== null && !projectsOf(src).includes(project)) throw new CalendarError("E_NOT_FOUND", `no project ${project}`);
    const allDay = c.allDay ?? isDay(c.start);
    const start = allDay ? c.start.slice(0, 10) : c.start;
    // O dia todo de vários dias leva o último dia (T34781); o item com hora, o fim com hora.
    const end = c.end && isDay(c.end) === allDay ? c.end : null;
    const notify = c.notify === undefined || c.notify === DEFAULT_NOTIFY[c.kind] ? null : c.notify;
    if (c.kind === "note") {
      const fm = [`agenda: "${agendaValue(start, end, allDay)}"`, ...(notify ? [`aviso: "${noteNotifyValue(notify)}"`] : [])];
      const note = await src.notes.create(project ?? "", c.title.trim(), `---\n${fm.join("\n")}\n---\n\n# ${c.title.trim()}\n`);
      return itemsOfNote(note, { vault: src.notes, internal: false }).dated[0]!;
    }
    const text = formatWhen({ title: c.title, kind: c.kind, start, end, allDay, notify, repeat: c.repeat ?? null }, src.locale);
    const line = `- ${c.kind === "task" || c.kind === "reminder" ? "[ ] " : ""}${text}`;
    const got = await appendBlock(src, project, [line]);
    const item = got && itemsOfNote(got.saved, { vault: src.notes, internal: false }).dated.find((i) => i.source?.line === got.line);
    if (item) return item;
    throw new CalendarError("E_CONFLICT", "the note changed while saving; try again");
  }

  /**
   * Põe as linhas no fim da nota do projeto (`<projeto>/Pendências.md`, ou `Calendário.md` na raiz), criando-a se não
   * existe. Devolve a nota gravada e a linha (0-based) da primeira; `null` se a nota mudou nas três tentativas.
   */
  async function appendBlock(src: CalendarSources, project: string | null, block: string[]): Promise<{ saved: Note; line: number } | null> {
    const name = project ? PROJECT_NOTE : ROOT_NOTE;
    const path = `${project ? `${project}/` : ""}${name}.md`;
    const text = block.join("\n");
    for (let attempt = 0; attempt < 3; attempt++) {
      const note = await src.notes.get(path).catch(() => null);
      let saved: Note;
      if (!note) {
        const made = await src.notes.create(project ?? "", name, `# ${name}\n\n${text}\n`);
        // Outro criou a nota no meio: o vault deu "Pendências 2"; tenta de novo na de verdade.
        if (made.path !== path) continue;
        saved = made;
      } else {
        const body = note.content.length && !note.content.endsWith("\n") ? `${note.content}\n` : note.content;
        const content = `${body}${text}\n`;
        const res = await src.notes.save(path, content, note.version);
        if (!res.saved) continue;
        saved = { ...note, ...res.meta, content };
      }
      const lines = saved.content.split("\n");
      return { saved, line: lines.length - 1 - block.length };
    }
    return null;
  }

  const blockEnd = blockEndOf;

  /**
   * O texto do item (T34745): numa linha, troca as linhas embaixo dela pelas do texto, com o recuo da linha mais dois
   * espaços (as em branco saem: acabariam o bloco); numa nota com `agenda:`, troca o corpo e deixa o frontmatter.
   */
  async function setText(src: CalendarSources, u: CalendarUpdate): Promise<CalendarItem> {
    const text = u.text!.replace(/\r\n?/g, "\n");
    for (let attempt = 0; attempt < 2; attempt++) {
      if (u.id.startsWith("f:")) {
        const path = u.id.slice(2);
        const note = await src.notes.get(path).catch(() => null);
        if (!note) throw new CalendarError("E_NOT_FOUND", `no note ${path}`);
        const lines = note.content.split("\n");
        const head = lines.slice(0, bodyStartOf(lines));
        const content = `${head.length ? `${head.join("\n")}\n\n` : ""}${text.replace(/\n+$/, "")}\n`;
        const res = await src.notes.save(path, content, note.version);
        if (!res.saved) continue;
        const item = itemsOfNote({ ...note, ...res.meta, content }, { vault: src.notes, internal: false }).dated.find((i) => i.id === u.id);
        if (!item) throw new CalendarError("E_CONFLICT", "the item left the calendar");
        return item;
      }
      const at = await locate(src, u.id);
      if (!at) throw new CalendarError("E_BAD_ARGS", "unknown id");
      if (at.where.internal) throw new CalendarError("E_READONLY", "the meetings folder is read-only here");
      const raw = at.raw[at.line]!;
      const cr = raw.endsWith("\r") ? "\r" : "";
      const pad = `${/^[ \t]*/.exec(raw)![0]}  `;
      const kids = text.split("\n").filter((l) => l.trim()).map((l) => `${pad}${l.trimEnd()}${cr}`);
      const lines = [...at.raw];
      lines.splice(at.line + 1, blockEnd(at.raw, at.line) - at.line - 1, ...kids);
      const content = lines.join("\n");
      const res = await src.notes.save(at.note.path, content, at.note.version);
      if (!res.saved) continue;
      const fresh = itemsOfNote({ ...at.note, ...res.meta, content }, at.where);
      const series = u.id.replace(/~\d{4}-\d{2}-\d{2}$/, "");
      const item = [...fresh.dated, ...fresh.undated].find((i) => i.id === series || i.source?.line === at.line);
      if (!item) throw new CalendarError("E_CONFLICT", "the item left the calendar");
      return item;
    }
    throw new CalendarError("E_CONFLICT", "the note changed while saving; read again");
  }

  /** O projeto de um item de linha (T34745): o bloco sai da nota dele e vai para o fim da nota do outro projeto. */
  async function moveToProject(src: CalendarSources, u: CalendarUpdate): Promise<CalendarItem> {
    const target = u.project ?? null;
    if (target !== null && !projectsOf(src).includes(target)) throw new CalendarError("E_NOT_FOUND", `no project ${target}`);
    for (let attempt = 0; attempt < 2; attempt++) {
      const at = await locate(src, u.id);
      if (!at) throw new CalendarError("E_BAD_ARGS", "unknown id");
      if (at.where.internal) throw new CalendarError("E_READONLY", "the meetings folder is read-only here");
      const series = u.id.replace(/~\d{4}-\d{2}-\d{2}$/, "");
      if (projectOf(at.note.path) === target) {
        const same = itemsOfNote(at.note, at.where);
        const item = [...same.dated, ...same.undated].find((i) => i.id === series);
        if (item) return item;
        throw new CalendarError("E_CONFLICT", "the item changed in the note; read again");
      }
      const end = blockEnd(at.raw, at.line);
      // O bloco vai sem o recuo da linha do item (um item dentro de outro vira um item da lista nova), e sem o `\r`.
      const cut = /^[ \t]*/.exec(at.raw[at.line]!)![0].length;
      const block = at.raw.slice(at.line, end).map((l) => l.replace(/\r$/, "").slice(Math.min(cut, /^[ \t]*/.exec(l)![0].length)));
      const rest = [...at.raw];
      rest.splice(at.line, end - at.line);
      // Primeiro tira da nota de onde sai, pela versão: se ela mudou, nada foi escrito em lugar nenhum e tenta de novo.
      const res = await src.notes.save(at.note.path, rest.join("\n"), at.note.version);
      if (!res.saved) continue;
      const got = await appendBlock(src, target, block);
      const item = got && [...itemsOfNote(got.saved, { vault: src.notes, internal: false }).dated, ...itemsOfNote(got.saved, { vault: src.notes, internal: false }).undated].find((i) => i.source?.line === got.line);
      if (item) return item;
      // A nota do projeto não aceitou: o bloco volta para onde estava, para nada se perder.
      await restore(undoOf(u.id, at.note.path, at.raw, rest)).catch(() => undefined);
      throw new CalendarError("E_CONFLICT", "the project's note changed while saving; try again");
    }
    throw new CalendarError("E_CONFLICT", "the note changed while saving; read again");
  }

  /**
   * Apaga um item (T34745): a linha e o texto embaixo dela, ou só uma vez da repetição (`only`, um `⏭`), ou o `agenda:`
   * de uma nota (a nota fica). Devolve o Desfazer para o `restore`.
   */
  async function remove(d: CalendarDelete): Promise<CalendarUndo> {
    if (!d || typeof d !== "object" || typeof d.id !== "string" || !d.id) throw new CalendarError("E_BAD_ARGS", "calendar.delete: id is required");
    if (d.only !== undefined && typeof d.only !== "boolean") throw new CalendarError("E_BAD_ARGS", "calendar.delete: only must be true or false");
    const src = await sources();
    if (d.id.startsWith("m:")) throw new CalendarError("E_READONLY", "a recorded meeting can't change");
    if (d.id.startsWith("f:")) {
      if (d.only) throw new CalendarError("E_BAD_ARGS", "calendar.delete: only is for one time of a repetition");
      const path = d.id.slice(2);
      for (let attempt = 0; attempt < 2; attempt++) {
        const note = await src.notes.get(path).catch(() => null);
        if (!note) throw new CalendarError("E_NOT_FOUND", `no note ${path}`);
        if (!parseAgenda(frontmatterOf(note.content)?.agenda)) throw new CalendarError("E_CONFLICT", "the note has no agenda anymore; read again");
        const content = setFrontmatter(setFrontmatter(note.content, "agenda", null), "aviso", null);
        const res = await src.notes.save(path, content, note.version);
        if (res.saved) return undoOf(d.id, path, note.content.split("\n"), content.split("\n"));
      }
      throw new CalendarError("E_CONFLICT", "the note changed while saving; read again");
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      const at = await locate(src, d.id);
      if (!at) throw new CalendarError("E_BAD_ARGS", "unknown id");
      if (at.where.internal) throw new CalendarError("E_READONLY", "the meetings folder is read-only here");
      const lines = [...at.raw];
      if (d.only) {
        const raw = at.raw[at.line]!;
        const cr = raw.endsWith("\r") ? "\r" : "";
        const parts = LIST_LINE.exec(raw.slice(0, raw.length - cr.length));
        const cur = parts ? parseWhen(parts[4]!) : null;
        if (!parts || !cur?.repeat || !at.occurrence) throw new CalendarError("E_BAD_ARGS", "calendar.delete: only is for one time of a repetition");
        lines[at.line] = `${parts[1]}${parts[2] ?? ""}${rewriteWhen(parts[4]!, { skip: sortedDays([...cur.skip, at.occurrence]) }, src.locale)}${cr}`;
      } else lines.splice(at.line, blockEnd(at.raw, at.line) - at.line);
      const res = await src.notes.save(at.note.path, lines.join("\n"), at.note.version);
      if (res.saved) return undoOf(d.id, at.note.path, at.raw, lines);
    }
    throw new CalendarError("E_CONFLICT", "the note changed while saving; read again");
  }

  /** O Desfazer de um apagar: o trecho que mudou volta, se ainda está lá (achado pela linha de cima, se a nota andou). */
  async function restore(u: CalendarUndo): Promise<true> {
    const strs = (v: unknown) => Array.isArray(v) && v.length <= 500 && v.every((s) => typeof s === "string" && !s.includes("\n"));
    if (!u || typeof u !== "object" || typeof u.path !== "string" || !u.path || !Number.isInteger(u.at) || u.at < 0 || !strs(u.removed) || !strs(u.added) || (u.prev !== null && typeof u.prev !== "string"))
      throw new CalendarError("E_BAD_ARGS", "calendar.restore: give an undo from calendar.delete, calendar.update or calendar.duplicate");
    if (u.gone !== undefined && u.gone !== "removed" && u.gone !== "added") throw new CalendarError("E_BAD_ARGS", "calendar.restore: gone is removed or added");
    const src = await sources();
    if (u.gone === "removed") {
      // A nota nasceu na ação: o Desfazer a apaga (para a lixeira), se ela ainda está como a ação a deixou.
      const note = await src.notes.get(u.path).catch(() => null);
      if (!note) return true;
      if (note.content !== u.added.join("\n")) throw new CalendarError("E_CONFLICT", "the note changed there; can't undo");
      await src.notes.delete(u.path, note.version);
      return true;
    }
    if (u.gone === "added") {
      // O Refazer dela: a nota volta, com o mesmo nome; se outra já tem o nome, não mexe.
      if (await src.notes.get(u.path).catch(() => null)) throw new CalendarError("E_CONFLICT", "a note has that name now; can't redo");
      const slash = u.path.lastIndexOf("/");
      const made = await src.notes.create(slash < 0 ? "" : u.path.slice(0, slash), u.path.slice(slash + 1).replace(/\.md$/i, ""), u.removed.join("\n"));
      if (made.path !== u.path) {
        await src.notes.delete(made.path, made.version);
        throw new CalendarError("E_CONFLICT", "the note couldn't come back with its name");
      }
      return true;
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      const note = await src.notes.get(u.path).catch(() => null);
      if (!note) throw new CalendarError("E_NOT_FOUND", `no note ${u.path}`);
      const lines = note.content.split("\n");
      // A nota que acaba em \n deixa um "" de sobra no fim do split: não é uma linha em branco, e depois dele não é lugar.
      // Senão a linha em branco de cima (o `prev` mais comum) batia com ele, e o trecho ia para depois do fim, sem o \n
      // final, em vez de dar E_CONFLICT (T34758).
      const end = note.content.endsWith("\n") ? lines.length - 1 : lines.length;
      const fits = (i: number) => i <= end && (u.prev === null ? i === 0 : lines[i - 1] === u.prev) && u.added.every((l, k) => lines[i + k] === l);
      let i = fits(u.at) ? u.at : -1;
      if (i < 0) {
        // A nota andou: o lugar mais perto do de antes onde o trecho e a linha de cima ainda batem.
        const all = lines.map((_, k) => k).concat(lines.length).filter(fits);
        i = all.sort((a, b) => Math.abs(a - u.at) - Math.abs(b - u.at))[0] ?? -1;
      }
      if (i < 0) throw new CalendarError("E_CONFLICT", "the note changed there; can't undo");
      lines.splice(i, u.added.length, ...u.removed);
      const res = await src.notes.save(u.path, lines.join("\n"), note.version);
      if (res.saved) return true;
    }
    throw new CalendarError("E_CONFLICT", "the note changed while saving; read again");
  }

  /** A nota de onde o item veio, para a aba "Nota" do painel (#32193): também a reunião da pasta interna. */
  async function source(id: unknown): Promise<CalendarSource> {
    if (typeof id !== "string" || !id) throw new CalendarError("E_BAD_ARGS", "calendar.source: id is required");
    const src = await sources();
    const bare = id.replace(/~\d{4}-\d{2}-\d{2}$/, "");
    if (bare.startsWith("n:")) {
      const at = await locate(src, bare);
      if (!at) throw new CalendarError("E_BAD_ARGS", "unknown id");
      return { path: at.note.path, internal: at.where.internal, text: at.note.content, line: at.line };
    }
    const kind = bare.slice(0, 2);
    if (kind !== "f:" && kind !== "m:") throw new CalendarError("E_BAD_ARGS", "unknown id");
    const path = bare.slice(2);
    const order = kind === "m:" ? [...vaults(src)].reverse() : vaults(src);
    for (const where of order) {
      const note = await where.vault.get(path).catch(() => null);
      if (note) return { path, internal: where.internal, text: note.content, line: null };
    }
    throw new CalendarError("E_NOT_FOUND", `no note ${path}`);
  }

  /**
   * Duplicar um item (11.6, T34767): a linha e o texto embaixo dela, logo abaixo, com o mesmo tipo, a hora, o aviso, o
   * projeto e as tags, e a caixa em aberto. Uma vez de uma repetição vira um item avulso naquela vez, sem repetir. A nota
   * com `agenda:` e a reunião gravada não se duplicam.
   */
  async function duplicate(d: CalendarDuplicate): Promise<CalendarUpdated> {
    if (!d || typeof d !== "object" || typeof d.id !== "string" || !d.id) throw new CalendarError("E_BAD_ARGS", "calendar.duplicate: id is required");
    if (d.undo !== undefined && typeof d.undo !== "boolean") throw new CalendarError("E_BAD_ARGS", "calendar.duplicate: undo must be true or false");
    if (d.id.startsWith("m:")) throw new CalendarError("E_READONLY", "a recorded meeting can't change");
    if (!d.id.startsWith("n:")) throw new CalendarError("E_BAD_ARGS", "calendar.duplicate: only an item on a line of a note");
    const run = async (): Promise<CalendarItem> => {
      const src = await sources();
      for (let attempt = 0; attempt < 2; attempt++) {
        const at = await locate(src, d.id);
        if (!at) throw new CalendarError("E_BAD_ARGS", "unknown id");
        if (at.where.internal) throw new CalendarError("E_READONLY", "the meetings folder is read-only here");
        const raw = at.raw[at.line]!;
        const cr = raw.endsWith("\r") ? "\r" : "";
        const parts = LIST_LINE.exec(raw.slice(0, raw.length - cr.length));
        if (!parts) throw new CalendarError("E_CONFLICT", "the item left the calendar");
        let rest = parts[4]!;
        const cur = parseWhen(rest);
        if (at.occurrence && cur?.repeat) {
          const start = at.occurrence === cur.start.slice(0, 10) ? cur.start : `${at.occurrence}${cur.start.slice(10)}`;
          const end = cur.end ? occurrenceOf(cur.end, cur.start, at.occurrence) : null;
          rest = rewriteWhen(rest, { start, end, allDay: isDay(cur.start), repeat: null }, src.locale);
        }
        const end = blockEnd(at.raw, at.line);
        const copy = [`${parts[1]}${parts[2] === undefined ? "" : "[ ] "}${rest}${cr}`, ...at.raw.slice(at.line + 1, end)];
        const lines = [...at.raw];
        lines.splice(end, 0, ...copy);
        const content = lines.join("\n");
        const fresh = itemsOfNote({ ...at.note, content }, at.where);
        const item = [...fresh.dated, ...fresh.undated].find((i) => i.source?.line === end);
        if (!item) throw new CalendarError("E_CONFLICT", "the copy isn't an item");
        const res = await src.notes.save(at.note.path, content, at.note.version);
        if (res.saved) return item;
      }
      throw new CalendarError("E_CONFLICT", "the note changed while saving; read again");
    };
    if (!d.undo) return run();
    const r = await undoable(d.id, run);
    return r.undo ? { ...r.value, undo: r.undo } : r.value;
  }

  /**
   * O arquivo que o tipo Nota do `create` escreveria agora (T36556, #517): `<projeto>/<título>.md`, ou com " 2" quando
   * o nome já existe. A tela diz esse no rodapé do "+ Novo", sem precisar da lista de todas as notas.
   */
  async function freeName(a: { project: string | null; title: string }): Promise<{ path: string }> {
    if (!a || typeof a !== "object") throw new CalendarError("E_BAD_ARGS", "calendar.freeName: give an object");
    checkTitle(a.title, "calendar.freeName");
    const project = a.project ?? null;
    if (project !== null && (typeof project !== "string" || !project || project.includes("/")))
      throw new CalendarError("E_BAD_ARGS", "calendar.freeName: project is a top-level folder name or null");
    const src = await sources();
    if (project !== null && !projectsOf(src).includes(project)) throw new CalendarError("E_NOT_FOUND", `no project ${project}`);
    return { path: await src.notes.freeNotePath(project ?? "", a.title.trim()) };
  }

  return { items, search, create, update, duplicate, delete: remove, restore, source, freeName };
}

/** Os itens de uma nota, e o texto de cada item com data (as linhas recuadas embaixo dele, ou o corpo da nota). */
interface NoteItems {
  dated: CalendarItem[];
  undated: CalendarItem[];
  texts: Record<string, string>;
}

/**
 * A vez de um item que a busca mostra: ele mesmo, ou, numa repetição, a próxima a partir de `today`, pulando as feitas
 * (`⏭`). A série que já acabou mostra a primeira vez. O id é o da grade (`~AAAA-MM-DD`), para a tela abrir o mesmo.
 */
export function hitOf(it: CalendarItem, today: string): CalendarItem {
  const rule = it.repeat && !it.done ? repeatRule(it.repeat) : null;
  if (!rule) return it;
  const first = it.start.slice(0, 10);
  const skip = new Set(it.skip ?? []);
  const next = repeatDays(rule, first, today, "9999-12-31", skip.size + 1).find((d) => !skip.has(d));
  const day = next ?? repeatDays(rule, first, first, "9999-12-31", skip.size + 1).find((d) => !skip.has(d)) ?? first;
  return occurrences(it, day, addDays(day, 1)).find((o) => o.id === `${it.id}~${day}`) ?? it;
}


export type CalendarService = ReturnType<typeof calendarService>;

// ---------------------------------------------------------------- repetições e avisos

/** As vezes de um item dentro de `[from, to)`: ele mesmo, ou cada vez de uma repetição (com `~AAAA-MM-DD` no id). */
export function occurrences(it: CalendarItem, from: string, to: string): CalendarItem[] {
  const day = it.start.slice(0, 10);
  const endDay = (it.end ?? it.start).slice(0, 10);
  if (!it.repeat) return day < to && endDay >= from ? [it] : [];
  // Uma repetição concluída (a caixa marcada) acabou: só a primeira vez aparece, feita.
  if (it.done) return day < to && endDay >= from ? [it] : [];
  const rule = repeatRule(it.repeat);
  if (!rule) return day < to && endDay >= from ? [it] : [];
  const out: CalendarItem[] = [];
  // O item que passa da meia-noite, ou dura vários dias (T34781), começa antes do `from`: tantos dias antes quanto dura.
  const back = Math.max(1, Math.round((toMs(endDay) - toMs(day)) / 86_400_000));
  for (const d of repeatDays(rule, day, addDays(from, -back), to)) {
    if (it.skip?.includes(d)) continue;
    const shift = toMs(d) - toMs(day);
    const s = shiftBy(it.start, shift);
    const e = it.end ? shiftBy(it.end, shift) : null;
    if ((e ?? s).slice(0, 10) < from) continue;
    out.push({ ...it, id: `${it.id}~${d}`, start: s, end: e });
  }
  return out;
}

export interface CalendarAlert {
  item: CalendarItem;
  /** Quando avisar, em epoch ms. */
  at: number;
  /**
   * Para o agendador guardar o que já avisou: o caminho, o título e a hora do aviso. Não muda quando entra uma linha
   * acima nem quando o `🔔` é gravado na linha (#32185).
   */
  key: string;
}

/** Os avisos que caem em `[fromMs, toMs)`: sem os feitos, os sem aviso e as reuniões gravadas. */
export function alertsBetween(items: readonly CalendarItem[], fromMs: number, toMs_: number): CalendarAlert[] {
  const out: CalendarAlert[] = [];
  for (const item of items) {
    if (item.done || item.readOnly || item.notify === "none" || !item.start) continue;
    const at = notifyAt(item);
    if (at === null || at < fromMs || at >= toMs_) continue;
    out.push({ item, at, key: `${item.source?.path ?? ""}|${item.title}|${at}` });
  }
  return out.sort((a, b) => a.at - b.at || a.key.localeCompare(b.key));
}

// ---------------------------------------------------------------- miúdos

function dayTimeOfMs(ms: number): string {
  const t = new Date(ms);
  return `${dayOf(ms)}T${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}`;
}

/** Um `start`/`end` andado `ms`, no mesmo formato (com ou sem hora). */
function shiftBy(v: string, ms: number): string {
  const moved = toMs(v) + ms;
  return v.length === 10 ? dayOf(moved) : dayTimeOfMs(moved);
}

/**
 * O "só esta vez" (#485): a série ganha o `⏭` da vez, e uma linha avulsa logo abaixo leva a vez para o `start` novo,
 * com a mesma duração e sem a repetição. A série, a hora dela e as outras vezes não mudam.
 */
function onlyThisTime(
  raw: readonly string[],
  at: number,
  l: { lead: string; box: string | undefined; rest: string; cr: string },
  cur: NonNullable<ReturnType<typeof parseWhen>>,
  occurrence: string,
  u: CalendarUpdate,
  locale: "pt" | "en",
): string {
  const start = u.start!;
  const allDay = u.allDay ?? isDay(start);
  const timed = !allDay && !isDay(start) && !isDay(cur.start);
  // O fim anda com a vez: com hora, ou o último dia do dia todo de vários dias (T34781).
  const days = allDay && isDay(start) && isDay(cur.start) && !!cur.end && isDay(cur.end);
  const want = u.end !== undefined ? u.end : (timed || days) && cur.end ? shiftBy(cur.end, toMs(start) - toMs(cur.start)) : null;
  const end = want && isDay(want) === allDay ? want : null;
  checkSpan(start, end, "calendar.update");
  const box = l.box === undefined ? "" : "[ ] ";
  const series = `${l.lead}${l.box === undefined ? "" : `[${l.box === " " ? " " : "x"}] `}${rewriteWhen(l.rest, { skip: [...cur.skip, occurrence] }, locale)}${l.cr}`;
  const once = `${l.lead}${box}${rewriteWhen(l.rest, { start, end, allDay, repeat: null }, locale)}${l.cr}`;
  const lines = [...raw];
  lines.splice(at, 1, series, once);
  return lines.join("\n");
}

/** O `end` de uma vez da repetição (o fim da série andado até aquela vez). */
function occurrenceOf(end: string, start: string, day: string): string {
  return shiftBy(end, toMs(day) - toMs(start.slice(0, 10)));
}

/** O `agenda:` de uma nota: o mesmo `@ …` de uma linha, sem o `@` (também o de vários dias, T34781). */
function agendaValue(start: string, end: string | null, allDay: boolean): string {
  return whenToken(start, end, allDay).replace(/^@ /, "");
}

/** O fim depois do começo, e no máximo `spanDays` (T34781; antes, 24 h). Vale para hora e para dia. */
function checkSpan(start: string, end: string | null, cap: string): void {
  if (!end) return;
  if (toMs(end) <= toMs(start)) throw new CalendarError("E_BAD_ARGS", `${cap}: end must be after start`);
  if (toMs(end) - toMs(start) > CALENDAR_LIMITS.spanDays * 86_400_000) throw new CalendarError("E_BAD_ARGS", `${cap}: at most ${CALENDAR_LIMITS.spanDays} days`);
}

/** O `aviso:` do frontmatter: `nenhum`, `0` (na hora), `1d` (na véspera) ou a antecedência livre (`50m`, `2h`, `3d`). */
const noteNotifyValue = (n: CalendarNotify) => (n === "none" ? "nenhum" : n === "atTime" ? "0" : n === "dayBefore" ? "1d" : n);
function noteNotify(v: unknown): CalendarNotify | null {
  const s = typeof v === "number" ? String(v) : typeof v === "string" ? v.trim() : null;
  if (s === null) return null;
  if (s === "nenhum" || s === "none") return "none";
  if (s === "0") return "atTime";
  return normalNotify(s);
}

/** Troca (ou põe, ou tira com `null`) uma chave de uma linha só no frontmatter, sem mexer no resto. */
/**
 * O Desfazer de uma troca de `before` por `after` (T34745): o menor trecho que mudou, sem as linhas iguais do começo e
 * do fim, e a linha logo acima dele.
 */
export function undoOf(id: string, path: string, before: string[], after: string[]): CalendarUndo {
  let a = 0;
  while (a < before.length && a < after.length && before[a] === after[a]) a++;
  let z = 0;
  while (z < before.length - a && z < after.length - a && before[before.length - 1 - z] === after[after.length - 1 - z]) z++;
  return { id, path, at: a, removed: before.slice(a, before.length - z), added: after.slice(a, after.length - z), prev: a > 0 ? before[a - 1]! : null };
}

export function setFrontmatter(content: string, key: string, value: string | null): string {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---(\r?\n|$)/.exec(content);
  const line = value === null ? null : `${key}: "${value}"`;
  if (!fm) return line ? `---\n${line}\n---\n\n${content}` : content;
  const lines = fm[1]!.split(/\r?\n/);
  const i = lines.findIndex((l) => new RegExp(`^${key}\\s*:`).test(l));
  if (i >= 0) {
    if (line) lines[i] = line;
    else lines.splice(i, 1);
  } else if (line) lines.push(line);
  return `---\n${lines.join("\n")}\n---${fm[2]}${content.slice(fm[0].length)}`;
}

function checkTimes(start: unknown, end: unknown, allDay: unknown, cap: string) {
  if (start !== undefined && !isDay(start) && !isDayTime(start)) throw new CalendarError("E_BAD_ARGS", `${cap}: start must be AAAA-MM-DD or AAAA-MM-DDTHH:MM`);
  // O fim de um dia todo de vários dias é o último dia (T34781).
  if (end !== undefined && end !== null && !isDayTime(end) && !(isDay(end) && (start === undefined || isDay(start))))
    throw new CalendarError("E_BAD_ARGS", `${cap}: end must be AAAA-MM-DDTHH:MM, the last day AAAA-MM-DD of an all-day item, or null`);
  if (allDay !== undefined && typeof allDay !== "boolean") throw new CalendarError("E_BAD_ARGS", `${cap}: allDay must be true or false`);
  if (typeof start === "string" && typeof end === "string" && toMs(end) <= toMs(start)) throw new CalendarError("E_BAD_ARGS", `${cap}: end must be after start`);
  if (typeof start === "string" && typeof end === "string" && toMs(end) - toMs(start) > CALENDAR_LIMITS.spanDays * 86_400_000) throw new CalendarError("E_BAD_ARGS", `${cap}: at most ${CALENDAR_LIMITS.spanDays} days`);
}

/** Um título vai numa linha da nota: sem quebra, sem os pedaços que a linha lê (`@ data`, `🔔`, `🔁`). */
function checkTitle(title: unknown, cap: string): void {
  if (typeof title !== "string" || !title.trim() || title.length > CALENDAR_LIMITS.title || /[\r\n]/.test(title))
    throw new CalendarError("E_BAD_ARGS", `${cap}: title must be one line, 1 to ${CALENDAR_LIMITS.title} characters`);
  if (titleProblem(title))
    throw new CalendarError("E_BAD_ARGS", `${cap}: title can't have a date, a kind tag, 🔔, 🔕, 🔁 or ⏭`);
}

const REPEAT_HELP = (cap: string) =>
  `${cap}: repeat is null, daily, weekly, monthly, yearly, weekdays or a rule like 2w:mo,we, 3d/10x, 1m/2026-12-31 (in the short form)`;

const NOTIFY_HELP = (cap: string) => `${cap}: notify is none, atTime, dayBefore or a lead time like 10m, 2h, 3d (up to 30 days)`;

function checkCreate(c: CalendarCreate): void {
  if (!c || typeof c !== "object") throw new CalendarError("E_BAD_ARGS", "calendar.create: give an object");
  if (!isCalendarKind(c.kind)) throw new CalendarError("E_BAD_ARGS", "calendar.create: unknown kind");
  checkTitle(c.title, "calendar.create");
  if (c.start === undefined) throw new CalendarError("E_BAD_ARGS", "calendar.create: start is required");
  checkTimes(c.start, c.end, c.allDay, "calendar.create");
  if (c.allDay === false && isDay(c.start)) throw new CalendarError("E_BAD_ARGS", "calendar.create: a timed item needs AAAA-MM-DDTHH:MM");
  if (c.notify !== undefined && normalNotify(c.notify) === null) throw new CalendarError("E_BAD_ARGS", NOTIFY_HELP("calendar.create"));
  if (c.repeat !== undefined && c.repeat !== null && !isCalendarRepeat(c.repeat)) throw new CalendarError("E_BAD_ARGS", REPEAT_HELP("calendar.create"));
  if (c.repeat && c.kind === "note") throw new CalendarError("E_BAD_ARGS", "calendar.create: a note doesn't repeat");
  if (c.project !== undefined && c.project !== null && (typeof c.project !== "string" || !c.project || c.project.includes("/")))
    throw new CalendarError("E_BAD_ARGS", "calendar.create: project is a top-level folder name or null");
}

/** O dia todo não sai sem uma hora (#528): o `allDay: false` vem com o start da hora. */
const NEEDS_TIME = "calendar.update: to leave all day, send start with the time (AAAA-MM-DDTHH:MM)";

function checkUpdate(u: CalendarUpdate): void {
  if (!u || typeof u !== "object" || typeof u.id !== "string" || !u.id) throw new CalendarError("E_BAD_ARGS", "calendar.update: id is required");
  if (u.title !== undefined) checkTitle(u.title, "calendar.update");
  checkTimes(u.start, u.end, u.allDay, "calendar.update");
  if (u.allDay === false && typeof u.start === "string" && isDay(u.start)) throw new CalendarError("E_BAD_ARGS", NEEDS_TIME);
  if (u.done !== undefined && typeof u.done !== "boolean") throw new CalendarError("E_BAD_ARGS", "calendar.update: done must be true or false");
  if (u.notify !== undefined && normalNotify(u.notify) === null) throw new CalendarError("E_BAD_ARGS", NOTIFY_HELP("calendar.update"));
  if (u.kind !== undefined && (!isCalendarKind(u.kind) || u.kind === "note")) throw new CalendarError("E_BAD_ARGS", "calendar.update: kind is meeting, reminder, task or focus");
  if (u.repeat !== undefined && u.repeat !== null && !isCalendarRepeat(u.repeat)) throw new CalendarError("E_BAD_ARGS", REPEAT_HELP("calendar.update"));
  if (u.text !== undefined) {
    if (typeof u.text !== "string" || u.text.length > CALENDAR_LIMITS.text) throw new CalendarError("E_BAD_ARGS", `calendar.update: text is a string up to ${CALENDAR_LIMITS.text} characters`);
    if (Object.keys(u).some((k) => k !== "id" && k !== "text")) throw new CalendarError("E_BAD_ARGS", "calendar.update: text goes alone");
  }
  if (u.project !== undefined) {
    if (u.project !== null && (typeof u.project !== "string" || !u.project || u.project.includes("/")))
      throw new CalendarError("E_BAD_ARGS", "calendar.update: project is a top-level folder name or null");
    if (Object.keys(u).some((k) => k !== "id" && k !== "project")) throw new CalendarError("E_BAD_ARGS", "calendar.update: project goes alone");
  }
  if (u.only !== undefined) {
    if (typeof u.only !== "boolean") throw new CalendarError("E_BAD_ARGS", "calendar.update: only must be true or false");
    const extra = Object.keys(u).filter((k) => !["id", "only", "start", "end", "allDay"].includes(k));
    if (u.only && (u.start === undefined || extra.length)) throw new CalendarError("E_BAD_ARGS", "calendar.update: only takes start (and end, allDay)");
  }
  const keys = Object.keys(u).filter((k) => k !== "id");
  if (!keys.length) throw new CalendarError("E_BAD_ARGS", "calendar.update: nothing to change");
}

export type { CalendarRepeat };
