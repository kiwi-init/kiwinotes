// O Calendário (T32154, spec #32129): os itens lidos das notas e das reuniões, criar, mudar a linha e os avisos. Um
// vault de verdade num tmp, com notas inventadas (Ana, Projeto X), para o `save` pela versão e o `create` serem os do
// app.
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { Vault } from "../notes/vault.ts";
import { addDays, type CalendarItem, type CalendarUndo, dayCountOf, dayOf, foldText, isCalendarNotify, isCalendarRepeat, itemTextOf, lastDayOf, normalNotify, normalRepeat, notifyAt, notifyMinutes, notifyText, parseWhen, redoOf, repeatDays, repeatRule, rewriteWhen, searchHit, searchOrder, searchTerms, titleProblem, toMs, whenToken } from "../shared/calendar.ts";
import { translate } from "../shared/i18n/index.ts";
import { tempDir } from "../../test/tmp.ts";
import { whereOf } from "../../ui/calendar/NewItem.tsx";
import { alertsBetween, calendarService, hitOf, occurrences, setFrontmatter } from "./calendar.ts";
import { startMs, suggestion } from "../shared/calendar-kiwi.ts";
import { answerYes } from "../../ui/calendar/kiwi-panel.ts";

const dirs: string[] = [];
const vaults: Vault[] = [];
afterEach(() => {
  for (const v of vaults.splice(0)) v.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** O "hoje" fixo dos testes: antes de todas as datas daqui, para nenhum resultado depender do relógio. */
const EARLY = { day: "2026-11-01" };

async function open(files: Record<string, string>, opts: { meetings?: Record<string, string>; locale?: "pt" | "en"; live?: string | null; today?: { day: string } | "relógio" } = {}) {
  const mk = async (fs: Record<string, string>) => {
    const d = tempDir("kiwinotes-calendar-test-");
    dirs.push(d);
    const root = path.join(d, "Notas");
    mkdirSync(root, { recursive: true });
    for (const [rel, content] of Object.entries(fs)) {
      mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
      writeFileSync(path.join(root, rel), content);
    }
    const v = new Vault({ root, debounceMs: 20, trash: async (abs) => rmSync(abs, { recursive: true }) });
    vaults.push(v);
    await v.open();
    return { v, root };
  };
  const notes = await mk(files);
  const meetings = opts.meetings ? await mk(opts.meetings) : notes;
  // "relógio": sem o hoje injetado, o serviço usa o padrão dele (a data local de agora).
  const today = opts.today === "relógio" ? undefined : (opts.today ?? EARLY);
  const cal = calendarService(async () => ({ notes: notes.v, meetings: meetings.v, liveSession: opts.live ?? null, locale: opts.locale ?? "pt" }), today && (() => today.day));
  const read = (rel: string) => readFileSync(path.join(notes.root, rel), "utf8");
  const write = async (rel: string, content: string) => {
    const cur = await notes.v.get(rel);
    const r = await notes.v.save(rel, content, cur.version);
    if (!r.saved) throw new Error("não gravou");
  };
  return { cal, read, write, vault: notes.v };
}

const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return (e as { code?: string }).code ?? String(e);
  }
};

const PROJETO = `# Projeto X

- [ ] Revisar o orçamento @ 2026-11-27 10:00
- [ ] Ligar para a Ana @ 2026-11-27 14:00-14:30 #lembrete 🔔 30m
- [x] Mandar o convite @ 2026-11-26
- Café com a equipe @ 2026-11-28 09:00 #reuniao
- Uma frase qualquer @ 2026-11-28 que não é item
- [ ] Escrever o roteiro
- [ ] Bloco de escrita @ 2026-11-24 08:00-09:00 #foco 🔁 semana
`;

describe("parseWhen e rewriteWhen", () => {
  test("lê a data, o fim, o tipo, o aviso e a repetição, e o título fica sem eles", () => {
    expect(parseWhen("Ligar para a Ana @ 2026-11-27 14:00-14:30 #lembrete 🔔 30m 🔁 semana")).toEqual({
      title: "Ligar para a Ana",
      kind: "reminder",
      start: "2026-11-27T14:00",
      end: "2026-11-27T14:30",
      allDay: false,
      notify: "30m",
      repeat: "weekly",
      skip: [],
    });
    expect(parseWhen("Entrega @ 2026-11-27")).toMatchObject({ allDay: true, start: "2026-11-27", end: null, kind: null, notify: null });
    expect(parseWhen("Plantão @ 2026-11-27 22:00-02:00")?.end).toBe("2026-11-28T02:00");
    expect(parseWhen("Silêncio @ 2026-11-27 🔕")?.notify).toBe("none");
    // Outra tag fica no título; data que não existe não é data.
    expect(parseWhen("Ler o #livro @ 2026-11-27")?.title).toBe("Ler o #livro");
    expect(parseWhen("Nada @ 2026-02-30")).toBeNull();
    expect(parseWhen("Nada @ 2026-11-27 25:00")).toBeNull();
    expect(parseWhen("e-mail ana@2026-11-27.exemplo")).toBeNull();
  });

  test("rewriteWhen troca só o pedaço que mudou e deixa o resto da linha", () => {
    const rest = "Revisar o [[Orçamento]] com **Ana** @ 2026-11-27 10:00 #lembrete #importante";
    expect(rewriteWhen(rest, { start: "2026-11-28T15:30", end: "2026-11-28T16:00" }, "pt")).toBe(
      "Revisar o [[Orçamento]] com **Ana** @ 2026-11-28 15:30-16:00 #lembrete #importante",
    );
    expect(rewriteWhen(rest, { notify: "10m" }, "pt")).toBe(`${rest} 🔔 10m`);
    expect(rewriteWhen(`${rest} 🔔 10m`, { notify: "none" }, "pt")).toBe(`${rest} 🔕`);
    expect(rewriteWhen(rest, { kind: "meeting" }, "en")).toBe("Revisar o [[Orçamento]] com **Ana** @ 2026-11-27 10:00 #meeting #importante");
    expect(rewriteWhen(rest, { kind: "task" }, "pt")).toBe("Revisar o [[Orçamento]] com **Ana** @ 2026-11-27 10:00 #importante");
    expect(rewriteWhen("Sem data", { start: "2026-11-30" }, "pt")).toBe("Sem data @ 2026-11-30");
    expect(rewriteWhen(rest, { allDay: true }, "pt")).toBe("Revisar o [[Orçamento]] com **Ana** @ 2026-11-27 #lembrete #importante");
  });

  test("setFrontmatter troca, põe e tira uma chave sem mexer no resto", () => {
    const n = "---\ntitulo: x\nagenda: 2026-11-27\n---\n\ncorpo\n";
    expect(setFrontmatter(n, "agenda", "2026-11-28 10:00")).toBe('---\ntitulo: x\nagenda: "2026-11-28 10:00"\n---\n\ncorpo\n');
    expect(setFrontmatter(n, "aviso", "10m")).toBe('---\ntitulo: x\nagenda: 2026-11-27\naviso: "10m"\n---\n\ncorpo\n');
    expect(setFrontmatter(n, "agenda", null)).toBe("---\ntitulo: x\n---\n\ncorpo\n");
  });
});

describe("calendar.items", () => {
  test("as linhas com data, o tipo pela tag, o aviso padrão, os projetos e as pendências sem data", async () => {
    const { cal } = await open({ "Projeto X/Planejamento.md": PROJETO, "Ideias.md": "- [ ] Pensar no nome @ 2026-11-29\n", "Projeto Y/.gitkeep.md": "" });
    const r = await cal.items({ from: "2026-11-26", to: "2026-11-30" });
    const by = Object.fromEntries(r.items.map((i) => [i.title, i]));
    expect(Object.keys(by).sort()).toEqual(["Café com a equipe", "Ligar para a Ana", "Mandar o convite", "Pensar no nome", "Revisar o orçamento"].sort());
    expect(by["Revisar o orçamento"]).toMatchObject({ kind: "task", project: "Projeto X", start: "2026-11-27T10:00", end: null, allDay: false, done: false, notify: "none", readOnly: false });
    expect(by["Revisar o orçamento"]!.source).toEqual({ path: "Projeto X/Planejamento.md", line: 2, internal: false });
    expect(by["Ligar para a Ana"]).toMatchObject({ kind: "reminder", notify: "30m", end: "2026-11-27T14:30" });
    expect(by["Mandar o convite"]).toMatchObject({ done: true, allDay: true, start: "2026-11-26" });
    expect(by["Café com a equipe"]).toMatchObject({ kind: "meeting", notify: "10m" });
    expect(by["Café com a equipe"]!.done).toBeUndefined();
    expect(by["Pensar no nome"]!.project).toBeNull();
    // A repetição semanal de 24/11 não tem vez entre 26 e 30.
    expect(r.items.map((i) => i.start)).toEqual([...r.items.map((i) => i.start)].sort((a, b) => toMs(a) - toMs(b)));
    expect(r.undated.map((i) => i.title)).toEqual(["Escrever o roteiro"]);
    expect(r.projects).toEqual(["Projeto X", "Projeto Y"]);
  });

  test("a repetição: cada vez no período, com o dia no id, e nada antes do começo", async () => {
    const { cal } = await open({ "Projeto X/Planejamento.md": PROJETO });
    const r = await cal.items({ from: "2026-11-16", to: "2026-12-15" });
    const reps = r.items.filter((i) => i.title === "Bloco de escrita");
    expect(reps.map((i) => i.start)).toEqual(["2026-11-24T08:00", "2026-12-01T08:00", "2026-12-08T08:00"]);
    expect(reps.map((i) => i.end)).toEqual(["2026-11-24T09:00", "2026-12-01T09:00", "2026-12-08T09:00"]);
    expect(reps[1]!.id).toMatch(/~2026-12-01$/);
    const daily = occurrences({ ...reps[0]!, id: "n:a#0:00000000", repeat: "daily" }, "2027-03-01", "2027-03-04");
    expect(daily.map((i) => i.start)).toEqual(["2027-03-01T08:00", "2027-03-02T08:00", "2027-03-03T08:00"]);
  });

  test("a nota com agenda: e as reuniões gravadas, só leitura, da pasta interna", async () => {
    const start = new Date(2026, 10, 27, 15, 0).toISOString();
    const end = new Date(2026, 10, 27, 15, 45).toISOString();
    const { cal } = await open(
      { "Projeto X/Pauta do lançamento.md": '---\nagenda: "2026-11-27 09:00-09:30"\naviso: "10m"\n---\n\n# Pauta do lançamento\n\nTrazer os números do mês.\n' },
      { meetings: { "Reuniões/Conversa com a Ana.md": `---\ntype: meeting\nstart: ${start}\nend: ${end}\nparticipants: [Ana, Bruno]\n---\n\n- [ ] Mandar o resumo @ 2026-11-28\n` } },
    );
    const r = await cal.items({ from: "2026-11-27", to: "2026-11-29" });
    const nota = r.items.find((i) => i.kind === "note")!;
    expect(nota).toMatchObject({ id: "f:Projeto X/Pauta do lançamento.md", title: "Pauta do lançamento", start: "2026-11-27T09:00", end: "2026-11-27T09:30", notify: "10m", project: "Projeto X" });
    expect(nota.detail).toContain("Trazer os números");
    const reuniao = r.items.find((i) => i.id.startsWith("m:"))!;
    expect(reuniao).toMatchObject({ kind: "meeting", readOnly: true, start: "2026-11-27T15:00", end: "2026-11-27T15:45", people: ["Ana", "Bruno"], project: null, notify: "none" });
    expect(reuniao.source).toEqual({ path: "Reuniões/Conversa com a Ana.md", line: null, internal: true });
    // As linhas de dentro de uma nota de reunião não viram itens.
    expect(r.items.some((i) => i.title === "Mandar o resumo")).toBe(false);
    const src = await cal.source(reuniao.id);
    expect(src).toMatchObject({ path: "Reuniões/Conversa com a Ana.md", internal: true, line: null });
    expect(src.text).toContain("participants");
  });

  test("os limites do período", async () => {
    const { cal } = await open({});
    expect(await code(cal.items({ from: "2026-11-27", to: "2026-11-27" }))).toBe("E_BAD_ARGS");
    expect(await code(cal.items({ from: "2026-11-27", to: "2027-02-27" }))).toBe("E_BAD_ARGS");
    expect(await code(cal.items({ from: "ontem", to: "2026-11-27" }))).toBe("E_BAD_ARGS");
    expect(await cal.items({ from: "2026-11-01", to: "2026-12-01" })).toEqual({ items: [], undated: [], projects: [] });
  });
});

describe("calendar.update", () => {
  test("arrastar muda só a data da linha; o resto da nota fica igual", async () => {
    const { cal, read } = await open({ "Projeto X/Planejamento.md": PROJETO });
    const it = (await cal.items({ from: "2026-11-27", to: "2026-11-28" })).items.find((i) => i.title === "Ligar para a Ana")!;
    const moved = await cal.update({ id: it.id, start: "2026-11-28T16:00", end: "2026-11-28T16:30" });
    expect(moved).toMatchObject({ start: "2026-11-28T16:00", end: "2026-11-28T16:30", kind: "reminder", notify: "30m" });
    expect(read("Projeto X/Planejamento.md")).toBe(PROJETO.replace("@ 2026-11-27 14:00-14:30", "@ 2026-11-28 16:00-16:30"));
  });

  test("Feito marca a caixa; o aviso grava o 🔔 ou o 🔕; uma linha sem caixa ganha uma", async () => {
    const { cal, read } = await open({ "Projeto X/Planejamento.md": PROJETO });
    const items = (await cal.items({ from: "2026-11-27", to: "2026-11-29" })).items;
    const rev = items.find((i) => i.title === "Revisar o orçamento")!;
    expect(await cal.update({ id: rev.id, done: true })).toMatchObject({ done: true });
    expect(read("Projeto X/Planejamento.md")).toContain("- [x] Revisar o orçamento @ 2026-11-27 10:00\n");
    const cafe = items.find((i) => i.title === "Café com a equipe")!;
    expect(await cal.update({ id: cafe.id, notify: "none" })).toMatchObject({ notify: "none" });
    expect(read("Projeto X/Planejamento.md")).toContain("- Café com a equipe @ 2026-11-28 09:00 #reuniao 🔕\n");
    const cafe2 = (await cal.items({ from: "2026-11-28", to: "2026-11-29" })).items.find((i) => i.title === "Café com a equipe")!;
    expect(await cal.update({ id: cafe2.id, done: true })).toMatchObject({ done: true });
    expect(read("Projeto X/Planejamento.md")).toContain("- [x] Café com a equipe @ 2026-11-28 09:00 #reuniao 🔕\n");
  });

  test("o id: a mesma linha, a linha que desceu e a que mudou ou sumiu (#32169)", async () => {
    const { cal, read, write } = await open({ "Projeto X/Planejamento.md": PROJETO });
    const it = (await cal.items({ from: "2026-11-27", to: "2026-11-28" })).items.find((i) => i.title === "Revisar o orçamento")!;
    // Entrou uma linha acima: o hash acha a linha nova.
    await write("Projeto X/Planejamento.md", PROJETO.replace("# Projeto X\n", "# Projeto X\n\nUma linha nova em cima.\n"));
    const moved = await cal.update({ id: it.id, start: "2026-11-27T11:00" });
    expect(moved.source?.line).toBe(4);
    expect(read("Projeto X/Planejamento.md")).toContain("- [ ] Revisar o orçamento @ 2026-11-27 11:00\n");
    // A linha mudou (outro texto): o id velho dá conflito, e a nota não muda.
    const before = read("Projeto X/Planejamento.md");
    expect(await code(cal.update({ id: moved.id.replace(/:[0-9a-f]{8}$/, ":00000000"), done: true }))).toBe("E_CONFLICT");
    await write("Projeto X/Planejamento.md", before.replace("Revisar o orçamento", "Revisar o orçamento de novo"));
    expect(await code(cal.update({ id: moved.id, done: true }))).toBe("E_CONFLICT");
    expect(read("Projeto X/Planejamento.md")).not.toContain("[x] Revisar");
  });

  test("a rebusca só olha os itens: a cópia num bloco de código ou num %% %% não muda (#32219)", async () => {
    const linha = "- [ ] Revisar o orçamento @ 2026-11-27 10:00";
    for (const copia of [`\`\`\`md\n${linha}\n\`\`\``, `%%\n${linha}\n%%`, `~~~~\n${linha}\n~~~~`]) {
      const nota = `# Projeto X\n\n${linha}\n\nExemplo:\n\n${copia}\n`;
      const { cal, read, write } = await open({ "Projeto X/Planejamento.md": nota });
      const its = (await cal.items({ from: "2026-11-27", to: "2026-11-28" })).items;
      expect(its.length).toBe(1);
      const sem = nota.replace(`${linha}\n\nExemplo`, "Exemplo");
      await write("Projeto X/Planejamento.md", sem);
      expect(await code(cal.update({ id: its[0]!.id, done: true }))).toBe("E_CONFLICT");
      expect(read("Projeto X/Planejamento.md")).toBe(sem);
    }
  });

  test("o id que aponta para uma linha que deixou de ser item dá conflito sem gravar", async () => {
    const nota = "# Projeto X\n\n- [ ] Revisar o orçamento @ 2026-11-27 10:00\n";
    const { cal, read, write } = await open({ "Projeto X/Planejamento.md": nota });
    const id = (await cal.items({ from: "2026-11-27", to: "2026-11-28" })).items[0]!.id;
    // A mesma linha, agora dentro de um bloco de código: o índice e o hash batem, mas ela não é item.
    const presa = "# Projeto X\n```\n- [ ] Revisar o orçamento @ 2026-11-27 10:00\n```\n";
    await write("Projeto X/Planejamento.md", presa);
    expect(await code(cal.update({ id, done: true }))).toBe("E_CONFLICT");
    expect(read("Projeto X/Planejamento.md")).toBe(presa);
  });

  test("numa repetição: mover uma vez move a série; Feito na 1ª vez em aberto passa para a próxima", async () => {
    const { cal, read } = await open({ "Projeto X/Planejamento.md": PROJETO });
    const rep = (await cal.items({ from: "2026-12-01", to: "2026-12-02" })).items.find((i) => i.title === "Bloco de escrita")!;
    expect(rep.id).toMatch(/~2026-12-01$/);
    await cal.update({ id: rep.id, start: "2026-12-01T09:00", end: "2026-12-01T10:00" });
    expect(read("Projeto X/Planejamento.md")).toContain("- [ ] Bloco de escrita @ 2026-11-24 09:00-10:00 #foco 🔁 semana\n");
    const again = (await cal.items({ from: "2026-12-01", to: "2026-12-02" })).items.find((i) => i.title === "Bloco de escrita")!;
    await cal.update({ id: again.id, done: true });
    // A 1ª vez (24/11) segue aberta: a de 01/12 sai sozinha (#450).
    expect(read("Projeto X/Planejamento.md")).toContain("- [ ] Bloco de escrita @ 2026-11-24 09:00-10:00 #foco 🔁 semana ⏭ 2026-12-01\n");
    const first = (await cal.items({ from: "2026-11-24", to: "2026-11-25" })).items.find((i) => i.title === "Bloco de escrita")!;
    await cal.update({ id: first.id, done: true });
    expect(read("Projeto X/Planejamento.md")).toContain("- [ ] Bloco de escrita @ 2026-12-08 09:00-10:00 #foco 🔁 semana\n");
  });

  test("a nota com agenda: muda o frontmatter; a reunião gravada não muda", async () => {
    const start = new Date(2026, 10, 27, 15).toISOString();
    const { cal, read } = await open({
      "Pauta.md": "---\nagenda: 2026-11-27\n---\n\n# Pauta\n",
      "Reunião.md": `---\ntype: meeting\nstart: ${start}\nend: ${start}\n---\n`,
    });
    const r = await cal.items({ from: "2026-11-27", to: "2026-11-28" });
    const nota = r.items.find((i) => i.id === "f:Pauta.md")!;
    expect(await cal.update({ id: nota.id, start: "2026-11-27T10:00", end: "2026-11-27T11:00", allDay: false, notify: "30m" })).toMatchObject({
      start: "2026-11-27T10:00",
      end: "2026-11-27T11:00",
      notify: "30m",
    });
    expect(read("Pauta.md")).toBe('---\nagenda: "2026-11-27 10:00-11:00"\naviso: "30m"\n---\n\n# Pauta\n');
    expect(await code(cal.update({ id: nota.id, done: true }))).toBe("E_BAD_ARGS");
    const m = r.items.find((i) => i.id.startsWith("m:"))!;
    expect(await code(cal.update({ id: m.id, start: "2026-11-28T10:00" }))).toBe("E_READONLY");
  });

  test("os argumentos errados", async () => {
    const { cal } = await open({ "Projeto X/Planejamento.md": PROJETO });
    const id = (await cal.items({ from: "2026-11-27", to: "2026-11-28" })).items[0]!.id;
    expect(await code(cal.update({ id }))).toBe("E_BAD_ARGS");
    expect(await code(cal.update({ id, start: "amanhã" }))).toBe("E_BAD_ARGS");
    expect(await code(cal.update({ id, start: "2026-11-27T10:00", end: "2026-11-27T09:00" }))).toBe("E_BAD_ARGS");
    expect(await code(cal.update({ id, notify: "31d" as never }))).toBe("E_BAD_ARGS");
    expect(await code(cal.update({ id, notify: "1w" as never }))).toBe("E_BAD_ARGS");
    expect(await code(cal.update({ id, title: "Duas\nlinhas" }))).toBe("E_BAD_ARGS");
    expect(await code(cal.update({ id, title: "Com data @ 2026-11-30" }))).toBe("E_BAD_ARGS");
    expect(await code(cal.update({ id: "n:Nada.md#0:00000000", done: true }))).toBe("E_NOT_FOUND");
    expect(await code(cal.update({ id: "x:qualquer", done: true }))).toBe("E_BAD_ARGS");
  });
});

describe("calendar.update: a duração (#449)", () => {
  const NOTA = "# Projeto X\n\n- Ensaio da banda @ 2026-12-02 10:00-11:00 #reuniao\n";
  const first = async (cal: Awaited<ReturnType<typeof open>>["cal"]) => (await cal.items({ from: "2026-12-01", to: "2026-12-03" })).items[0]!;

  test("mudar só o start (o calendar_update do agente) mantém a duração de 1 h", async () => {
    const { cal, read } = await open({ "Projeto X/Pendências.md": NOTA });
    const moved = await cal.update({ id: (await first(cal)).id, start: "2026-12-02T15:00" });
    expect(moved.end).toBe("2026-12-02T16:00");
    expect(read("Projeto X/Pendências.md")).toContain("@ 2026-12-02 15:00-16:00");
  });

  test("só o start, para tarde da noite: o fim passa da meia-noite com a mesma duração", async () => {
    const { cal, read } = await open({ "Projeto X/Pendências.md": NOTA });
    const moved = await cal.update({ id: (await first(cal)).id, start: "2026-12-02T23:30" });
    expect(moved.end).toBe("2026-12-03T00:30");
    expect(read("Projeto X/Pendências.md")).toContain("@ 2026-12-02 23:30-00:30");
  });

  test("um end a mais de 62 dias do começo da linha é recusado, e não vira outro horário calado (T34781; antes, 24 h)", async () => {
    const { cal, read } = await open({ "Projeto X/Pendências.md": NOTA });
    expect(await code(cal.update({ id: (await first(cal)).id, end: "2027-02-10T12:00" }))).toBe("E_BAD_ARGS");
    expect(read("Projeto X/Pendências.md")).toBe(NOTA);
  });

  test("um end antes do começo da linha é recusado; um end depois dele, até 24 h, grava", async () => {
    const { cal, read } = await open({ "Projeto X/Pendências.md": NOTA });
    const id = (await first(cal)).id;
    expect(await code(cal.update({ id, end: "2026-12-02T09:00" }))).toBe("E_BAD_ARGS");
    expect(await code(cal.update({ id, end: "2026-12-02T10:00" }))).toBe("E_BAD_ARGS");
    expect(read("Projeto X/Pendências.md")).toBe(NOTA);
    const longer = await cal.update({ id, end: "2026-12-02T12:30" });
    expect(longer).toMatchObject({ start: "2026-12-02T10:00", end: "2026-12-02T12:30" });
    expect(read("Projeto X/Pendências.md")).toContain("@ 2026-12-02 10:00-12:30");
  });

  test("numa repetição, mudar só o start de uma vez move a série e mantém a duração", async () => {
    const { cal, read } = await open({ "Projeto X/Planejamento.md": PROJETO });
    const rep = (await cal.items({ from: "2026-12-01", to: "2026-12-02" })).items.find((i) => i.title === "Bloco de escrita")!;
    const moved = await cal.update({ id: rep.id, start: "2026-12-01T14:00" });
    expect(moved).toMatchObject({ start: "2026-11-24T14:00", end: "2026-11-24T15:00" });
    expect(read("Projeto X/Planejamento.md")).toContain("- [ ] Bloco de escrita @ 2026-11-24 14:00-15:00 #foco 🔁 semana\n");
  });
});

describe("calendar.update numa nota com agenda: a duração (#484)", () => {
  const ENSAIO = `---\nagenda: "2026-12-02 10:00-11:00"\n---\n\n# Ensaio da banda\n`;
  const ID = "f:Ensaio da banda.md";

  test("mudar só o start mantém a duração de 1 h", async () => {
    const { cal, read } = await open({ "Ensaio da banda.md": ENSAIO });
    const moved = await cal.update({ id: ID, start: "2026-12-02T15:00" });
    expect(moved).toMatchObject({ start: "2026-12-02T15:00", end: "2026-12-02T16:00" });
    expect(read("Ensaio da banda.md")).toContain('agenda: "2026-12-02 15:00-16:00"');
  });

  test("só o start, para tarde da noite: o fim passa da meia-noite com a mesma duração", async () => {
    const { cal, read } = await open({ "Ensaio da banda.md": ENSAIO });
    const moved = await cal.update({ id: ID, start: "2026-12-02T23:30" });
    expect(moved.end).toBe("2026-12-03T00:30");
    expect(read("Ensaio da banda.md")).toContain('agenda: "2026-12-02 23:30-00:30"');
  });

  test("um end antes do start da nota, igual a ele ou a mais de 62 dias é recusado, e nada muda", async () => {
    const { cal, read } = await open({ "Ensaio da banda.md": ENSAIO });
    for (const end of ["2026-12-02T09:00", "2026-12-02T10:00", "2027-02-10T12:00"]) expect(await code(cal.update({ id: ID, end }))).toBe("E_BAD_ARGS");
    expect(read("Ensaio da banda.md")).toBe(ENSAIO);
  });

  test("start e end juntos gravam os dois (o fim pedido, e não o da nota); a mais de 62 dias, recusa", async () => {
    const { cal, read } = await open({ "Ensaio da banda.md": ENSAIO });
    expect(await code(cal.update({ id: ID, start: "2026-12-03T15:00", end: "2027-02-10T16:00" }))).toBe("E_BAD_ARGS");
    expect(read("Ensaio da banda.md")).toBe(ENSAIO);
    expect(await cal.update({ id: ID, start: "2026-12-02T15:00", end: "2026-12-02T17:00" })).toMatchObject({ start: "2026-12-02T15:00", end: "2026-12-02T17:00" });
    expect(read("Ensaio da banda.md")).toContain('agenda: "2026-12-02 15:00-17:00"');
  });

  test("um end depois do start, até 24 h, grava; o aviso sozinho não mexe no horário", async () => {
    const { cal, read } = await open({ "Ensaio da banda.md": ENSAIO });
    expect(await cal.update({ id: ID, end: "2026-12-02T12:30" })).toMatchObject({ start: "2026-12-02T10:00", end: "2026-12-02T12:30" });
    expect(read("Ensaio da banda.md")).toContain('agenda: "2026-12-02 10:00-12:30"');
    await cal.update({ id: ID, notify: "none" });
    expect(read("Ensaio da banda.md")).toContain('agenda: "2026-12-02 10:00-12:30"');
  });

  test("o dia inteiro e a volta para um horário seguem como antes", async () => {
    const { cal, read } = await open({ "Ensaio da banda.md": ENSAIO });
    expect(await cal.update({ id: ID, allDay: true })).toMatchObject({ start: "2026-12-02", end: null, allDay: true });
    expect(await cal.update({ id: ID, allDay: false, start: "2026-12-03T09:00" })).toMatchObject({ start: "2026-12-03T09:00", end: null });
    expect(read("Ensaio da banda.md")).toContain('agenda: "2026-12-03 09:00"');
  });
});

describe("calendar.create", () => {
  test("com projeto vai para Pendências.md; sem, para Calendário.md; a linha na língua do app", async () => {
    const { cal, read } = await open({ "Projeto X/Planejamento.md": PROJETO });
    const a = await cal.create({ kind: "reminder", title: "Pagar a conta", project: "Projeto X", start: "2026-11-30T09:00" });
    expect(a).toMatchObject({ kind: "reminder", title: "Pagar a conta", project: "Projeto X", start: "2026-11-30T09:00", notify: "atTime", done: false });
    expect(read("Projeto X/Pendências.md")).toBe("# Pendências\n\n- [ ] Pagar a conta @ 2026-11-30 09:00 #lembrete\n");
    const b = await cal.create({ kind: "task", title: "Comprar café", project: "Projeto X", start: "2026-12-01", notify: "dayBefore" });
    expect(b).toMatchObject({ allDay: true, notify: "dayBefore", source: { path: "Projeto X/Pendências.md", line: 3, internal: false } });
    expect(read("Projeto X/Pendências.md")).toBe("# Pendências\n\n- [ ] Pagar a conta @ 2026-11-30 09:00 #lembrete\n- [ ] Comprar café @ 2026-12-01 🔔 1d\n");
    await cal.create({ kind: "focus", title: "Estudar", start: "2026-11-30T07:00", end: "2026-11-30T08:00", repeat: "daily" });
    expect(read("Calendário.md")).toBe("# Calendário\n\n- Estudar @ 2026-11-30 07:00-08:00 #foco 🔁 dia\n");
    const r = await cal.items({ from: "2026-11-30", to: "2026-12-02" });
    expect(r.items.filter((i) => i.title === "Estudar").length).toBe(2);
  });

  test("em inglês, as tags em inglês; o tipo nota cria uma nota com agenda:", async () => {
    const { cal, read } = await open({ "Projeto X/a.md": "" }, { locale: "en" });
    await cal.create({ kind: "meeting", title: "Sync with Ana", start: "2026-11-30T10:00", end: "2026-11-30T10:30", notify: "10m" });
    expect(read("Calendário.md")).toContain("- Sync with Ana @ 2026-11-30 10:00-10:30 #meeting\n");
    const n = await cal.create({ kind: "note", title: "Plano do trimestre", project: "Projeto X", start: "2026-12-02T14:00", notify: "30m" });
    expect(n).toMatchObject({ id: "f:Projeto X/Plano do trimestre.md", kind: "note", start: "2026-12-02T14:00", notify: "30m" });
    expect(read("Projeto X/Plano do trimestre.md")).toBe('---\nagenda: "2026-12-02 14:00"\naviso: "30m"\n---\n\n# Plano do trimestre\n');
  });

  test("o rodapé do + Novo diz o arquivo que o create escreve, em todo tipo (#492)", async () => {
    const { cal, read } = await open({ "Projeto X/a.md": "" });
    const title = "  Plano: Q1/Q2 #2027?  ";
    for (const kind of ["meeting", "reminder", "task", "note", "focus"] as const)
      for (const project of ["", "Projeto X"]) {
        const w = whereOf(kind, project, title);
        expect(w.path).toBeDefined();
        await cal.create({ kind, title: kind === "note" ? title : `${kind} ${project || "raiz"}`, project: project || null, start: "2026-12-02" });
        expect(read(w.path!)).toContain(kind === "note" ? "agenda:" : `${kind} ${project || "raiz"}`);
      }
    expect(whereOf("note", "", title)).toEqual({ key: "calendar.new.whereNote", path: "Plano Q1 Q2 2027.md" });
    expect(whereOf("note", "Projeto X", " ")).toEqual({ key: "calendar.new.whereNoteBlank" });
    expect(whereOf("task", "", "")).toEqual({ key: "calendar.new.where", path: "Calendário.md" });
  });

  test("o nome livre da Nota é o que o create escreve, com \" 2\" quando o nome já existe, e não cria nada (#517, T36556)", async () => {
    const { cal, read } = await open({ "Projeto X/Plano.md": "# Plano\n", "Plano.md": "# Plano\n" });
    expect(await cal.freeName({ project: "Projeto X", title: "  Plano  " })).toEqual({ path: "Projeto X/Plano 2.md" });
    expect(await cal.freeName({ project: null, title: "Plano" })).toEqual({ path: "Plano 2.md" });
    expect(await cal.freeName({ project: "Projeto X", title: "Ideia nova" })).toEqual({ path: "Projeto X/Ideia nova.md" });
    // Não criou nada: o próximo create da Nota escreve no nome que ele disse.
    expect(() => read("Projeto X/Plano 2.md")).toThrow();
    const made = await cal.create({ kind: "note", title: "Plano", project: "Projeto X", start: "2026-12-02" });
    expect(made.source?.path).toBe("Projeto X/Plano 2.md");
    // E o seguinte já é o " 3".
    expect(await cal.freeName({ project: "Projeto X", title: "Plano" })).toEqual({ path: "Projeto X/Plano 3.md" });
    // O título pelo nome de arquivo, como no create (os dois-pontos e a barra saem).
    expect(await cal.freeName({ project: null, title: "Plano: Q1/Q2" })).toEqual({ path: whereOf("note", "", "Plano: Q1/Q2").path! });
    // Os argumentos que o create recusa, ele também.
    expect(await code(cal.freeName({ project: "Projeto Z", title: "Plano" }))).toBe("E_NOT_FOUND");
    expect(await code(cal.freeName({ project: "Projeto X/Sub", title: "Plano" }))).toBe("E_BAD_ARGS");
    expect(await code(cal.freeName({ project: null, title: " " }))).toBe("E_BAD_ARGS");
    expect(await code(cal.freeName({ project: null, title: "Plano @ 2026-12-02" }))).toBe("E_BAD_ARGS");
  });

  test("os argumentos errados e o projeto que não existe", async () => {
    const { cal } = await open({ "Projeto X/a.md": "" });
    expect(await code(cal.create({ kind: "reminder", title: "x", project: "Projeto Z", start: "2026-11-30" }))).toBe("E_NOT_FOUND");
    expect(await code(cal.create({ kind: "outro" as never, title: "x", start: "2026-11-30" }))).toBe("E_BAD_ARGS");
    expect(await code(cal.create({ kind: "task", title: "", start: "2026-11-30" }))).toBe("E_BAD_ARGS");
    expect(await code(cal.create({ kind: "task", title: "x #lembrete", start: "2026-11-30" }))).toBe("E_BAD_ARGS");
    expect(await code(cal.create({ kind: "task", title: "x 🔔 10m", start: "2026-11-30" }))).toBe("E_BAD_ARGS");
    expect(await code(cal.create({ kind: "task", title: "x", start: "2026-11-30T10:00", end: "2027-02-01T12:00" }))).toBe("E_BAD_ARGS");
    expect(await code(cal.create({ kind: "note", title: "x", start: "2026-11-30", repeat: "daily" }))).toBe("E_BAD_ARGS");
    expect(await code(cal.create({ kind: "task", title: "x", project: "a/b", start: "2026-11-30" }))).toBe("E_BAD_ARGS");
  });
});

describe("alertsBetween", () => {
  const item = (o: Partial<CalendarItem>): CalendarItem => ({
    id: "n:a.md#0:00000000",
    kind: "reminder",
    title: "Ligar para a Ana",
    project: null,
    start: "2026-11-27T14:00",
    end: null,
    allDay: false,
    notify: "atTime",
    readOnly: false,
    source: { path: "a.md", line: 0, internal: false },
    ...o,
  });

  test("a hora de cada aviso; sem os feitos, os sem aviso e as reuniões gravadas", () => {
    const day = toMs("2026-11-26T00:00");
    const list = [
      item({}),
      item({ id: "b", title: "Café", notify: "10m", kind: "meeting" }),
      item({ id: "c", title: "Véspera", notify: "dayBefore", start: "2026-11-28T08:00" }),
      item({ id: "d", title: "Dia todo", notify: "30m", allDay: true, start: "2026-11-27" }),
      item({ id: "e", title: "Feito", done: true }),
      item({ id: "f", title: "Mudo", notify: "none" }),
      item({ id: "g", title: "Gravada", readOnly: true, notify: "10m" }),
    ];
    const got = alertsBetween(list, day, day + 3 * 86_400_000);
    expect(got.map((a) => [a.item.title, new Date(a.at).toTimeString().slice(0, 5)])).toEqual([
      ["Véspera", "08:00"],
      ["Dia todo", "08:30"],
      ["Café", "13:50"],
      ["Ligar para a Ana", "14:00"],
    ]);
    // A janela é [from, to).
    const at = notifyAt(list[0]!)!;
    expect(alertsBetween([list[0]!], at, at + 1).length).toBe(1);
    expect(alertsBetween([list[0]!], at - 1, at).length).toBe(0);
  });

  test("a chave do aviso não muda com uma linha acima nem com o 🔔 gravado (#32185)", () => {
    const a = alertsBetween([item({ id: "n:a.md#3:11111111" })], 0, Number.MAX_SAFE_INTEGER)[0]!;
    const b = alertsBetween([item({ id: "n:a.md#5:22222222", source: { path: "a.md", line: 5, internal: false } })], 0, Number.MAX_SAFE_INTEGER)[0]!;
    expect(a.key).toBe(b.key);
    const c = alertsBetween([item({ start: "2026-11-27T15:00" })], 0, Number.MAX_SAFE_INTEGER)[0]!;
    expect(c.key).not.toBe(a.key);
  });
});

describe("calendar.update: a vez esquecida de um lembrete repetido (#483)", () => {
  const REGAR = "# Projeto X\n\n- [ ] Regar as plantas @ 2026-12-07 08:00 #lembrete 🔁 dia\n";
  const vez = async (cal: Awaited<ReturnType<typeof open>>["cal"], day: string) => (await cal.items({ from: day, to: addDays(day, 1) })).items[0]!;

  test("esqueceu o dia 7 e marca o de hoje todo dia: a série anda, e a linha não junta ⏭", async () => {
    const today = { day: "2026-12-08" };
    const { cal, read } = await open({ "Projeto X/Pendências.md": REGAR }, { today });
    for (const day of ["2026-12-08", "2026-12-09", "2026-12-10"]) {
      today.day = day;
      await cal.update({ id: (await vez(cal, day)).id, done: true });
    }
    expect(read("Projeto X/Pendências.md")).toBe("# Projeto X\n\n- [ ] Regar as plantas @ 2026-12-11 08:00 #lembrete 🔁 dia\n");
  });

  test("a linha que já juntou ⏭ antes da correção: o Feito de hoje tira os ⏭ que ficaram para trás", async () => {
    const { cal, read } = await open(
      { "Projeto X/Pendências.md": "# Projeto X\n\n- [ ] Regar as plantas @ 2026-12-07 08:00 #lembrete 🔁 dia ⏭ 2026-12-08 ⏭ 2026-12-09\n" },
      { today: { day: "2026-12-10" } },
    );
    await cal.update({ id: (await vez(cal, "2026-12-10")).id, done: true });
    expect(read("Projeto X/Pendências.md")).toBe("# Projeto X\n\n- [ ] Regar as plantas @ 2026-12-11 08:00 #lembrete 🔁 dia\n");
  });

  test("um Feito adiantado, depois de hoje, ainda vira ⏭: a vez de hoje segue aberta", async () => {
    const { cal, read } = await open({ "Projeto X/Pendências.md": REGAR }, { today: { day: "2026-12-08" } });
    await cal.update({ id: (await vez(cal, "2026-12-10")).id, done: true });
    expect(read("Projeto X/Pendências.md")).toBe("# Projeto X\n\n- [ ] Regar as plantas @ 2026-12-07 08:00 #lembrete 🔁 dia ⏭ 2026-12-10\n");
  });

  test("marcar a própria vez esquecida anda a série a partir dela", async () => {
    const { cal, read } = await open({ "Projeto X/Pendências.md": REGAR }, { today: { day: "2026-12-09" } });
    await cal.update({ id: (await vez(cal, "2026-12-07")).id, done: true });
    expect(read("Projeto X/Pendências.md")).toBe("# Projeto X\n\n- [ ] Regar as plantas @ 2026-12-08 08:00 #lembrete 🔁 dia\n");
  });

  test("com o relógio de verdade (o hoje padrão do serviço): a vez de 3 dias atrás não segura a série", async () => {
    const hoje = dayOf(Date.now());
    const { cal, read } = await open({ "Projeto X/Pendências.md": `# Projeto X\n\n- [ ] Regar as plantas @ ${addDays(hoje, -3)} 08:00 #lembrete 🔁 dia\n` }, { today: "relógio" });
    await cal.update({ id: (await vez(cal, hoje)).id, done: true });
    expect(read("Projeto X/Pendências.md")).toBe(`# Projeto X\n\n- [ ] Regar as plantas @ ${addDays(hoje, 1)} 08:00 #lembrete 🔁 dia\n`);
  });

  test("numa pendência repetida, a vez atrasada continua segurando: o Feito de hoje vira ⏭", async () => {
    const { cal, read } = await open({ "Projeto X/Pendências.md": "# Projeto X\n\n- [ ] Revisar o orçamento @ 2026-12-07 08:00 🔁 dia\n" }, { today: { day: "2026-12-08" } });
    await cal.update({ id: (await vez(cal, "2026-12-08")).id, done: true });
    expect(read("Projeto X/Pendências.md")).toBe("# Projeto X\n\n- [ ] Revisar o orçamento @ 2026-12-07 08:00 🔁 dia ⏭ 2026-12-08\n");
  });
});

describe("o Sim da sugestão atrasada numa repetição (#485)", () => {
  // O painel lê de 13/11 a 02/12 (`panelRange`) com o relógio em 27/11, 12h.
  const NOW = startMs("2026-11-27T12:00");
  const CASA = "# Casa\n\n- [ ] Regar as plantas @ 2026-11-20 08:00 🔁 dia\n";
  const late = async (cal: Awaited<ReturnType<typeof open>>["cal"], answered: Set<string>) =>
    suggestion((await cal.items({ from: "2026-11-13", to: "2026-12-02" })).items, NOW, "pt", answered);
  const yes = (cal: Awaited<ReturnType<typeof open>>["cal"]) => async (u: Parameters<typeof cal.update>[0]) => void (await cal.update(u));

  // Era o teste da issue: ele pedia a série em `@ 2026-11-28 09:00`, o que muda a hora dela. Pelo spec #34320 (#34367), o
  // Sim leva só a vez para amanhã, numa linha avulsa, e a série fica.
  test("o Sim da atrasada numa repetição diária passa só a vez para amanhã, e ela não volta", async () => {
    const { cal, read } = await open({ "Casa.md": CASA });
    const answered = new Set<string>();
    const first = await late(cal, answered);
    expect(first?.rule).toBe("overdue");
    expect(first!.itemId.endsWith("~2026-11-27")).toBe(true);
    expect(first!.accept.patch).toEqual({ start: "2026-11-28T09:00", only: true });
    await answerYes(first!, yes(cal), answered);
    expect((await late(cal, answered))?.rule).not.toBe("overdue");
    expect(read("Casa.md")).toBe("# Casa\n\n- [ ] Regar as plantas @ 2026-11-20 08:00 🔁 dia ⏭ 2026-11-27\n- [ ] Regar as plantas @ 2026-11-28 09:00\n");
  });

  test("a vez do dia anterior, ainda atrasada, não traz a sugestão de volta", async () => {
    const { cal } = await open({ "Casa.md": CASA });
    const answered = new Set<string>();
    await answerYes((await late(cal, answered))!, yes(cal), answered);
    const items = (await cal.items({ from: "2026-11-13", to: "2026-12-02" })).items;
    const de26 = items.find((i) => i.start === "2026-11-26T08:00");
    expect(de26?.done).toBeFalsy();
    // Sem a resposta guardada, a do dia 26 seria a próxima "atrasada"; com ela, a série inteira fica quieta.
    expect(suggestion(items, NOW, "pt")?.itemId).toBe(de26!.id);
    expect(suggestion(items, NOW, "pt", answered)?.rule).not.toBe("overdue");
  });

  test("o Agora não numa vez vale para as outras vezes da série", async () => {
    const { cal } = await open({ "Casa.md": CASA });
    const answered = new Set<string>();
    answered.add((await late(cal, answered))!.key);
    expect((await late(cal, answered))?.rule).not.toBe("overdue");
  });

  test("fora de uma repetição, o Sim continua movendo o item, sem o only", async () => {
    const { cal, read } = await open({ "Casa.md": "# Casa\n\n- [ ] Pagar a conta @ 2026-11-27 08:00\n" });
    const answered = new Set<string>();
    const first = (await late(cal, answered))!;
    expect(first.accept.patch).toEqual({ start: "2026-11-28T09:00" });
    await answerYes(first, yes(cal), answered);
    expect(read("Casa.md")).toBe("# Casa\n\n- [ ] Pagar a conta @ 2026-11-28 09:00\n");
  });
});

describe("calendar.update com only: só esta vez (#485)", () => {
  const vez = async (cal: Awaited<ReturnType<typeof open>>["cal"], day: string) => (await cal.items({ from: day, to: addDays(day, 1) })).items[0]!;

  test("a linha avulsa leva a duração, o tipo e o aviso; a série guarda os ⏭ em ordem", async () => {
    const { cal, read } = await open({ "Projeto X/Plano.md": "# Projeto X\n\n  - [ ] Ligar para a Ana @ 2026-12-07 08:00-08:30 #lembrete 🔔 10m 🔁 semana ⏭ 2026-12-21\n" });
    const item = await cal.update({ id: (await vez(cal, "2026-12-14")).id, start: "2026-12-15T10:00", only: true });
    expect(item.start).toBe("2026-12-15T10:00");
    expect(item.end).toBe("2026-12-15T10:30");
    expect(item.repeat).toBeUndefined();
    expect(read("Projeto X/Plano.md")).toBe(
      "# Projeto X\n\n  - [ ] Ligar para a Ana @ 2026-12-07 08:00-08:30 #lembrete 🔔 10m 🔁 semana ⏭ 2026-12-14 ⏭ 2026-12-21\n  - [ ] Ligar para a Ana @ 2026-12-15 10:00-10:30 #lembrete 🔔 10m\n",
    );
    expect((await cal.items({ from: "2026-12-07", to: "2026-12-29" })).items.map((i) => i.start)).toEqual(["2026-12-07T08:00", "2026-12-15T10:00", "2026-12-28T08:00"]);
  });

  test("a 1ª vez da série também: ela sai, e a série segue nas outras", async () => {
    const { cal, read } = await open({ "Casa.md": "# Casa\n\n- [ ] Regar as plantas @ 2026-12-07 #lembrete 🔁 dia\n" });
    await cal.update({ id: (await vez(cal, "2026-12-07")).id, start: "2026-12-08", only: true });
    expect(read("Casa.md")).toBe("# Casa\n\n- [ ] Regar as plantas @ 2026-12-07 #lembrete 🔁 dia ⏭ 2026-12-07\n- [ ] Regar as plantas @ 2026-12-08 #lembrete\n");
  });

  test("recusa fora de uma repetição, sem start e com outros campos", async () => {
    const { cal, read } = await open({ "Casa.md": "# Casa\n\n- [ ] Pagar a conta @ 2026-12-07 08:00\n- [ ] Regar as plantas @ 2026-12-07 08:00 🔁 dia\n" });
    const items = (await cal.items({ from: "2026-12-07", to: "2026-12-08" })).items;
    const avulsa = items.find((i) => i.title === "Pagar a conta")!;
    const vezDe7 = items.find((i) => i.title === "Regar as plantas")!;
    await expect(cal.update({ id: avulsa.id, start: "2026-12-08T09:00", only: true })).rejects.toThrow("only is for one time of a repetition");
    await expect(cal.update({ id: vezDe7.id, only: true })).rejects.toThrow("only takes start");
    await expect(cal.update({ id: vezDe7.id, start: "2026-12-08T09:00", title: "Outra", only: true })).rejects.toThrow("only takes start");
    expect(read("Casa.md")).toBe("# Casa\n\n- [ ] Pagar a conta @ 2026-12-07 08:00\n- [ ] Regar as plantas @ 2026-12-07 08:00 🔁 dia\n");
  });
});

describe("calendar.update: Feito numa repetição (#450)", () => {
  const REGAR = "# Projeto X\n\n- [ ] Regar as plantas @ 2026-12-07 08:00 #lembrete 🔁 dia\n";
  const starts = async (cal: Awaited<ReturnType<typeof open>>["cal"], from = "2026-12-07", to = "2026-12-10") =>
    (await cal.items({ from, to })).items.map((i) => i.start);

  test("o Feito na 3ª vez não apaga a 1ª e a 2ª, que ainda estão abertas", async () => {
    const { cal, read } = await open({ "Projeto X/Pendências.md": REGAR });
    const vezes = (await cal.items({ from: "2026-12-07", to: "2026-12-10" })).items;
    expect(vezes.map((i) => i.start)).toEqual(["2026-12-07T08:00", "2026-12-08T08:00", "2026-12-09T08:00"]);
    await cal.update({ id: vezes[2]!.id, done: true });
    expect(await starts(cal)).toEqual(["2026-12-07T08:00", "2026-12-08T08:00"]);
    expect(await starts(cal, "2026-12-10", "2026-12-11")).toEqual(["2026-12-10T08:00"]);
    expect(read("Projeto X/Pendências.md")).toBe("# Projeto X\n\n- [ ] Regar as plantas @ 2026-12-07 08:00 #lembrete 🔁 dia ⏭ 2026-12-09\n");
  });

  test("os ⏭ vão em ordem de dia, seja qual for a ordem dos cliques", async () => {
    const { cal, read } = await open({ "Projeto X/Pendências.md": REGAR });
    const vezes = (await cal.items({ from: "2026-12-07", to: "2026-12-10" })).items;
    await cal.update({ id: vezes[2]!.id, done: true });
    const de8 = (await cal.items({ from: "2026-12-08", to: "2026-12-09" })).items[0]!;
    await cal.update({ id: de8.id, done: true });
    expect(read("Projeto X/Pendências.md")).toContain("🔁 dia ⏭ 2026-12-08 ⏭ 2026-12-09\n");
    expect(await starts(cal)).toEqual(["2026-12-07T08:00"]);
  });

  test("o Feito na 1ª vez em aberto anda a série, pula as já feitas e tira os ⏭ que ficaram para trás", async () => {
    const { cal, read } = await open({ "Projeto X/Pendências.md": "# Projeto X\n\n- [ ] Regar as plantas @ 2026-12-07 08:00 #lembrete 🔁 dia ⏭ 2026-12-08 ⏭ 2026-12-10\n" });
    const primeira = (await cal.items({ from: "2026-12-07", to: "2026-12-08" })).items[0]!;
    await cal.update({ id: primeira.id, done: true });
    expect(read("Projeto X/Pendências.md")).toBe("# Projeto X\n\n- [ ] Regar as plantas @ 2026-12-09 08:00 #lembrete 🔁 dia ⏭ 2026-12-10\n");
    expect(await starts(cal, "2026-12-07", "2026-12-12")).toEqual(["2026-12-09T08:00", "2026-12-11T08:00"]);
  });

  test("o ⏭ com e sem U+FE0F, fora de ordem: a linha lê os dois, e o título fica limpo", () => {
    const w = parseWhen("Regar as plantas @ 2026-12-07 08:00 🔁 dia ⏭️ 2026-12-09 ⏭ 2026-12-08")!;
    expect(w.skip).toEqual(["2026-12-08", "2026-12-09"]);
    expect(w.title).toBe("Regar as plantas");
    expect(rewriteWhen("Regar as plantas @ 2026-12-07 08:00 🔁 dia ⏭️ 2026-12-09", { skip: [...w.skip, "2026-12-11"] }, "pt")).toBe(
      "Regar as plantas @ 2026-12-07 08:00 🔁 dia ⏭ 2026-12-08 ⏭ 2026-12-09 ⏭ 2026-12-11",
    );
  });

  test("mover a série leva os ⏭ junto; tirar a repetição tira os ⏭; o título não aceita ⏭", async () => {
    const { cal, read } = await open({ "Projeto X/Pendências.md": "# Projeto X\n\n- [ ] Regar as plantas @ 2026-12-07 08:00 #lembrete 🔁 dia ⏭ 2026-12-09\n" });
    const de8 = (await cal.items({ from: "2026-12-08", to: "2026-12-09" })).items[0]!;
    await cal.update({ id: de8.id, start: "2026-12-09T08:00" });
    expect(read("Projeto X/Pendências.md")).toContain("@ 2026-12-08 08:00 #lembrete 🔁 dia ⏭ 2026-12-10\n");
    const de9 = (await cal.items({ from: "2026-12-09", to: "2026-12-10" })).items[0]!;
    expect(await code(cal.update({ id: de9.id, title: "Regar ⏭ 2026-12-12" }))).toBe("E_BAD_ARGS");
    await cal.update({ id: de9.id, repeat: null });
    expect(read("Projeto X/Pendências.md")).toBe("# Projeto X\n\n- [ ] Regar as plantas @ 2026-12-08 08:00 #lembrete\n");
  });

  test("o cartão do Calendário e a Início não mostram o ⏭", async () => {
    const { cal } = await open({ "Projeto X/Pendências.md": "# Projeto X\n\n- [ ] Regar as plantas @ 2026-12-07 08:00 #lembrete 🔁 dia ⏭ 2026-12-09\n" });
    const its = (await cal.items({ from: "2026-12-07", to: "2026-12-12" })).items;
    expect(its.map((i) => i.title)).toEqual(Array(4).fill("Regar as plantas"));
    expect(its[0]!.skip).toEqual(["2026-12-09"]);
  });
});

// Os avisos conferem a cada 30 s e liam do disco toda nota com caixa aberta (#486): só a nota que mudou é relida.
describe("calendar.items: só relê a nota que mudou (#486)", () => {
  const TAREFAS = "# Tarefas\n\n- [ ] Escolher o fornecedor\n";
  async function counted() {
    const t = await open({ "Projeto X/Pendências.md": PROJETO, "Projeto X/Tarefas.md": TAREFAS, "Casa.md": "# Casa\n\n- [ ] Levar a geladeira\n" });
    const read: string[] = [];
    const get = t.vault.get.bind(t.vault);
    t.vault.get = (p: unknown) => (read.push(String(p)), get(p));
    const items = async () => {
      read.length = 0;
      const r = await t.cal.items({ from: "2026-11-23", to: "2026-11-30" });
      return { r, read: [...read].sort() };
    };
    return { ...t, items };
  }

  test("sem mudança, a conferência seguinte não lê nenhuma nota, e os itens são os mesmos", async () => {
    const { items } = await counted();
    const a = await items();
    expect(a.read).toEqual(["Casa.md", "Projeto X/Pendências.md", "Projeto X/Tarefas.md"]);
    const b = await items();
    expect(b.read).toEqual([]);
    expect(b.r).toEqual(a.r);
  });

  test("a nota gravada pelo app é relida, e só ela", async () => {
    const { items, write } = await counted();
    await items();
    await write("Projeto X/Tarefas.md", "# Tarefas\n\n- [ ] Escolher o fornecedor @ 2026-11-25 09:00\n");
    const b = await items();
    expect(b.read).toEqual(["Projeto X/Tarefas.md"]);
    expect(b.r.items.find((i) => i.title === "Escolher o fornecedor")?.start).toBe("2026-11-25T09:00");
    expect(b.r.undated.map((i) => i.title)).not.toContain("Escolher o fornecedor");
  });

  test("a nota mudada fora do app é relida quando o vigia a vê, e a apagada sai", async () => {
    const t = await counted();
    t.vault.watch(); // o app liga o vigia (stores.ts, folders-workspace.ts)
    await Bun.sleep(1_200); // a conferida do watch(), depois de 1 s (T6412)
    await t.items();
    writeFileSync(path.join(t.vault.root, "Casa.md"), "# Casa\n\n- [ ] Levar a geladeira @ 2026-11-26\n");
    rmSync(path.join(t.vault.root, "Projeto X/Tarefas.md"));
    let b = await t.items();
    for (let n = 0; n < 250 && !b.r.items.some((i) => i.title === "Levar a geladeira"); n++) {
      await Bun.sleep(20);
      b = await t.items();
    }
    expect(b.r.items.find((i) => i.title === "Levar a geladeira")?.start).toBe("2026-11-26");
    for (let n = 0; n < 250 && b.r.undated.some((i) => i.title === "Escolher o fornecedor"); n++) {
      await Bun.sleep(20);
      b = await t.items();
    }
    expect(b.r.undated.map((i) => i.title)).not.toContain("Escolher o fornecedor");
  }, 15_000);

  test("mudar um item devolvido não muda o que a próxima leitura dá", async () => {
    const { items } = await counted();
    const a = await items();
    a.r.items[0]!.title = "Outro";
    a.r.items[0]!.source!.path = "x.md";
    a.r.undated[0]!.title = "Outro";
    const b = await items();
    expect(b.read).toEqual([]);
    expect(b.r.items[0]!.title).not.toBe("Outro");
    expect(b.r.items[0]!.source!.path).not.toBe("x.md");
    expect(b.r.undated.map((i) => i.title)).not.toContain("Outro");
  });
});

// O título que a linha leria como outra coisa (#493): o "+ Novo" mostra o pedaço, e o create recusa pelo mesmo teste.
describe("titleProblem: o pedaço que não pode ir no título (#493)", () => {
  test("os da issue: a tag do tipo, o sino e a data com @, em pt e en", () => {
    expect(titleProblem("Revisar #foco do mês")).toBe("#foco");
    expect(titleProblem("Revisar o #lembrete")).toBe("#lembrete");
    expect(titleProblem("Pagar conta @ 2")).toBe("@ 2");
    // A data inteira, com a hora e o fim, aparece toda no aviso (lead #34500).
    expect(titleProblem("Ler @ 2026-01-01")).toBe("@ 2026-01-01");
    expect(titleProblem("Ler @2026-01-01 e depois")).toBe("@2026-01-01");
    expect(titleProblem("Aula @ 2026-01-01 10:00-11:30 sala 3")).toBe("@ 2026-01-01 10:00-11:30");
    expect(titleProblem("Aula @ 2026-01-01 9:00")).toBe("@ 2026-01-01 9:00");
    expect(titleProblem("Ler 🔔 0")).toBe("🔔");
    expect(titleProblem("Plan the #meeting")).toBe("#meeting");
    expect(titleProblem("Regar 🔁 dia")).toBe("🔁");
    expect(titleProblem("Silêncio 🔕")).toBe("🔕");
    expect(titleProblem("Feito ⏭ ontem")).toBe("⏭");
  });

  test("um título comum passa: outras tags, o @ de e-mail, o # no meio da palavra", () => {
    for (const ok of ["Revisar o orçamento", "Ligar para a Ana #casa", "Escrever para ana@exemplo.com", "Curso de C# básico", "Sala 3", "Rever o @ana"]) expect(titleProblem(ok)).toBeNull();
  });

  test("o create recusa o título da issue, e a nota não muda", async () => {
    const { cal, read } = await open({ "Projeto X/Pendências.md": PROJETO });
    expect(await code(cal.create({ kind: "task", title: "Revisar #foco do mês", project: "Projeto X", start: "2026-11-30" }))).toBe("E_BAD_ARGS");
    expect(read("Projeto X/Pendências.md")).toBe(PROJETO);
  });
});

describe("o aviso livre (spec #34706, T34753)", () => {
  test("normalNotify: os de antes, a antecedência livre na forma curta, e o que não vale", () => {
    for (const n of ["none", "atTime", "10m", "30m", "dayBefore"]) expect(normalNotify(n)).toBe(n as never);
    expect(normalNotify("50m")).toBe("50m");
    expect(normalNotify("50 min")).toBe("50m");
    expect(normalNotify("60m")).toBe("1h");
    expect(normalNotify("90m")).toBe("90m");
    expect(normalNotify("2 horas")).toBe("2h");
    expect(normalNotify("24h")).toBe("dayBefore");
    expect(normalNotify("1d")).toBe("dayBefore");
    expect(normalNotify("3d")).toBe("3d");
    expect(normalNotify("0m")).toBe("atTime");
    expect(normalNotify(45)).toBe("45m");
    expect(normalNotify("30d")).toBe("30d");
    for (const bad of ["31d", "1w", "-5m", "dez", "", null, 1.5, "10x"]) expect(normalNotify(bad)).toBeNull();
    expect(isCalendarNotify("2h")).toBe(true);
    expect(isCalendarNotify("120m")).toBe(false); // a forma curta é 2h
    expect(notifyMinutes("3d")).toBe(3 * 24 * 60);
    expect(notifyMinutes("none")).toBeNull();
  });

  test("a linha lê e escreve 🔔 50m, 🔔 2h e 🔔 3d; os de antes seguem iguais", () => {
    expect(parseWhen("Ligar para a Ana @ 2026-11-27 10:00 #lembrete 🔔 50m")).toMatchObject({ title: "Ligar para a Ana", start: "2026-11-27T10:00", notify: "50m" });
    expect(parseWhen("Entrega @ 2026-11-27 🔔 3d")?.notify).toBe("3d");
    expect(parseWhen("Entrega @ 2026-11-27 🔔 1d")?.notify).toBe("dayBefore");
    expect(parseWhen("Entrega @ 2026-11-27 🔔 0")?.notify).toBe("atTime");
    expect(parseWhen("Entrega @ 2026-11-27 🔔 120m")?.notify).toBe("2h");
    // Mais de 30 dias: a linha não avisa por ele, e o título não fica com o 🔔.
    expect(parseWhen("Entrega @ 2026-11-27 🔔 45d")).toMatchObject({ title: "Entrega", notify: null });
    expect(rewriteWhen("Ligar para a Ana @ 2026-11-27 10:00 #lembrete 🔔 30m", { notify: "50m" }, "pt")).toBe("Ligar para a Ana @ 2026-11-27 10:00 #lembrete 🔔 50m");
    expect(rewriteWhen("Ligar para a Ana @ 2026-11-27 10:00 🔔 50m", { notify: "dayBefore" }, "pt")).toBe("Ligar para a Ana @ 2026-11-27 10:00 🔔 1d");
    expect(notifyAt({ start: "2026-11-27T10:00", allDay: false, notify: "50m" })).toBe(toMs("2026-11-27T09:10"));
    expect(notifyAt({ start: "2026-11-27", allDay: true, notify: "2h" })).toBe(toMs("2026-11-27T07:00"));
  });

  test("criar e mudar com o aviso livre: a linha, o frontmatter da nota e o aviso na hora certa", async () => {
    const { cal, read } = await open({});
    const a = await cal.create({ kind: "reminder", title: "Ligar para a Ana", start: "2026-11-27T10:00", notify: "50 min" as never });
    expect(a).toMatchObject({ start: "2026-11-27T10:00", end: null, notify: "50m" });
    expect(read("Calendário.md")).toContain("- [ ] Ligar para a Ana @ 2026-11-27 10:00 #lembrete 🔔 50m");
    const b = await cal.update({ id: a.id, notify: "120m" as never });
    expect(b.notify).toBe("2h");
    expect(read("Calendário.md")).toContain("🔔 2h");
    const nota = await cal.create({ kind: "note", title: "Pauta", start: "2026-11-30T09:00", notify: "3d" });
    expect(nota.notify).toBe("3d");
    expect(read("Pauta.md")).toContain('aviso: "3d"');
    expect((await cal.update({ id: nota.id, notify: "45m" })).notify).toBe("45m");
    expect(read("Pauta.md")).toContain('aviso: "45m"');
    const got = alertsBetween([b, { ...nota, notify: "45m" }], toMs("2026-11-27T00:00"), toMs("2026-12-01T00:00"));
    expect(got.map((x) => [x.item.title, new Date(x.at).toTimeString().slice(0, 5)])).toEqual([
      ["Ligar para a Ana", "08:00"],
      ["Pauta", "08:15"],
    ]);
    expect(await code(cal.create({ kind: "reminder", title: "X", start: "2026-11-27T10:00", notify: "31d" as never }))).toBe("E_BAD_ARGS");
  });

  test("a frase do aviso na tela, em pt e em en", () => {
    const say = (l: "pt" | "en", n: Parameters<typeof notifyText>[0]) => translate(l, notifyText(n).key, notifyText(n).params);
    expect(["50m", "2h", "3d", "1d", "dayBefore", "10m", "atTime"].map((n) => say("pt", n as never))).toEqual(["50 min antes", "2 h antes", "3 dias antes", "na véspera", "na véspera", "10 min antes", "na hora"]);
    expect(say("en", "3d")).toBe("3 days before");
    expect(say("en", "90m")).toBe("90 min before");
  });

  test("a sugestão da reunião cedo vê o aviso livre: 15m ainda é pouco, 45m e 1h já bastam", () => {
    const now = new Date(2026, 10, 26, 15, 0).getTime();
    const meeting = (notify: string) => ({ id: "n:a.md#0:00000000", kind: "meeting" as const, title: "Revisão", start: "2026-11-27T08:30", allDay: false, notify: notify as never, source: { path: "a.md" } });
    expect(suggestion([meeting("15m")], now, "pt")?.rule).toBe("meetingTomorrow");
    expect(suggestion([meeting("45m")], now, "pt")).toBeNull();
    expect(suggestion([meeting("1h")], now, "pt")).toBeNull();
  });
});

describe("calendar.delete (T34753)", () => {
  test("a linha sai e o resto da nota fica; numa repetição, a série", async () => {
    const { cal, read } = await open({ "Projeto X/Plano.md": "# Plano\n\n- [ ] Revisar @ 2026-11-27 10:00\n- [ ] Ligar para a Ana @ 2026-11-27 14:00 #lembrete\n- [ ] Café @ 2026-11-27 08:00 🔁 dia\n\nTexto do fim.\n" });
    const r = await cal.items({ from: "2026-11-27", to: "2026-11-29" });
    const ana = r.items.find((i) => i.title === "Ligar para a Ana")!;
    expect(await cal.delete({ id: ana.id })).toMatchObject({ id: ana.id, path: "Projeto X/Plano.md" });
    expect(read("Projeto X/Plano.md")).toBe("# Plano\n\n- [ ] Revisar @ 2026-11-27 10:00\n- [ ] Café @ 2026-11-27 08:00 🔁 dia\n\nTexto do fim.\n");
    const cafe = (await cal.items({ from: "2026-11-28", to: "2026-11-29" })).items.find((i) => i.title === "Café")!;
    expect(cafe.id).toContain("~2026-11-28");
    await cal.delete({ id: cafe.id });
    expect(read("Projeto X/Plano.md")).toBe("# Plano\n\n- [ ] Revisar @ 2026-11-27 10:00\n\nTexto do fim.\n");
    // O mesmo id de novo: a linha não está mais lá.
    expect(await code(cal.delete({ id: ana.id }))).toBe("E_CONFLICT");
  });

  test("a nota com agenda: fica, sem o agenda: e o aviso:; a reunião gravada e o id estranho não", async () => {
    const start = new Date(2026, 10, 27, 15, 0).toISOString();
    const { cal, read } = await open(
      { "Pauta.md": '---\ntags: [x]\nagenda: "2026-11-27 09:00"\naviso: "2h"\n---\n\n# Pauta\n\nOs números.\n' },
      { meetings: { "Reuniões/Conversa.md": `---\ntype: meeting\nstart: ${start}\n---\n\nnada\n` } },
    );
    const r = await cal.items({ from: "2026-11-27", to: "2026-11-28" });
    await cal.delete({ id: "f:Pauta.md" });
    expect(read("Pauta.md")).toBe("---\ntags: [x]\n---\n\n# Pauta\n\nOs números.\n");
    expect((await cal.items({ from: "2026-11-27", to: "2026-11-28" })).items.some((i) => i.id === "f:Pauta.md")).toBe(false);
    expect(await code(cal.delete({ id: "f:Pauta.md" }))).toBe("E_CONFLICT");
    expect(await code(cal.delete({ id: r.items.find((i) => i.id.startsWith("m:"))!.id }))).toBe("E_READONLY");
    expect(await code(cal.delete({ id: "x:qualquer" }))).toBe("E_BAD_ARGS");
    expect(await code(cal.delete({ id: "" }))).toBe("E_BAD_ARGS");
  });
});

describe("o dia todo que ganha uma hora (#528)", () => {
  test("na linha: o start com hora tira o dia todo, com e sem o fim; o allDay: false sozinho é recusado", async () => {
    const { cal, read } = await open({});
    const a = await cal.create({ kind: "reminder", title: "Pagar a conta", start: "2026-11-27" });
    expect(a.allDay).toBe(true);
    expect(await code(cal.update({ id: a.id, allDay: false }))).toBe("E_BAD_ARGS");
    expect(await code(cal.update({ id: a.id, allDay: false, start: "2026-11-27" }))).toBe("E_BAD_ARGS");
    expect(read("Calendário.md")).toContain("- [ ] Pagar a conta @ 2026-11-27 #lembrete\n");
    const b = await cal.update({ id: a.id, start: "2026-11-27T10:00" });
    expect(b).toMatchObject({ start: "2026-11-27T10:00", allDay: false });
    expect(read("Calendário.md")).toContain("- [ ] Pagar a conta @ 2026-11-27 10:00 #lembrete");
    const c = await cal.create({ kind: "task", title: "Revisar o exemplo", start: "2026-11-28" });
    const d = await cal.update({ id: c.id, start: "2026-11-28T14:00", end: "2026-11-28T15:00" });
    expect(d).toMatchObject({ start: "2026-11-28T14:00", end: "2026-11-28T15:00", allDay: false });
    // O que já tinha hora segue como antes, e o allDay: true continua levando ao dia todo.
    const e = await cal.update({ id: d.id, start: "2026-11-28T16:00" });
    expect(e).toMatchObject({ start: "2026-11-28T16:00", end: "2026-11-28T17:00", allDay: false });
    expect(await cal.update({ id: e.id, allDay: true })).toMatchObject({ start: "2026-11-28", allDay: true });
  });

  test("na nota com agenda: o mesmo", async () => {
    const { cal, read } = await open({ "Pauta.md": '---\nagenda: "2026-11-27"\n---\n\n# Pauta\n' });
    expect(await code(cal.update({ id: "f:Pauta.md", allDay: false }))).toBe("E_BAD_ARGS");
    expect(await cal.update({ id: "f:Pauta.md", start: "2026-11-27T09:00" })).toMatchObject({ start: "2026-11-27T09:00", allDay: false });
    expect(read("Pauta.md")).toContain('agenda: "2026-11-27 09:00"');
  });
});

// ---------------------------------------------------------------- editar o projeto, apagar e desfazer (T34745)

describe("calendar.update: o projeto (T34745)", () => {
  test("a linha e o texto embaixo dela vão para a nota do outro projeto; a de onde saiu perde só elas", async () => {
    const nota = "# Projeto X\n\n- [ ] Revisar o orçamento @ 2026-11-27 10:00\n  - ver a planilha da Ana\n- Café com a equipe @ 2026-11-28 09:00 #reuniao\n";
    const { cal, read } = await open({ "Projeto X/Planejamento.md": nota, "Projeto Y/Ideias.md": "# Y\n" });
    const it = (await cal.items({ from: "2026-11-27", to: "2026-11-28" })).items.find((i) => i.title === "Revisar o orçamento")!;
    const moved = await cal.update({ id: it.id, project: "Projeto Y" });
    expect(moved).toMatchObject({ title: "Revisar o orçamento", project: "Projeto Y", start: "2026-11-27T10:00" });
    expect(moved.source?.path).toBe("Projeto Y/Pendências.md");
    expect(read("Projeto Y/Pendências.md")).toBe("# Pendências\n\n- [ ] Revisar o orçamento @ 2026-11-27 10:00\n  - ver a planilha da Ana\n");
    expect(read("Projeto X/Planejamento.md")).toBe("# Projeto X\n\n- Café com a equipe @ 2026-11-28 09:00 #reuniao\n");
    // Sem projeto: vai para o Calendário.md da raiz, no fim, sem o recuo.
    const back = await cal.update({ id: moved.id, project: null });
    expect(back.source?.path).toBe("Calendário.md");
    expect(read("Calendário.md")).toContain("- [ ] Revisar o orçamento @ 2026-11-27 10:00\n  - ver a planilha da Ana\n");
    expect(read("Projeto Y/Pendências.md")).toBe("# Pendências\n\n");
  });

  test("projeto que não existe, junto de outro campo ou numa nota com agenda: é recusado, e nada muda", async () => {
    const { cal, read } = await open({ "Projeto X/Planejamento.md": PROJETO, "Projeto X/Pauta.md": '---\nagenda: "2026-11-27 09:00"\n---\n\n# Pauta\n' });
    const items = (await cal.items({ from: "2026-11-27", to: "2026-11-28" })).items;
    const it = items.find((i) => i.title === "Revisar o orçamento")!;
    expect(await code(cal.update({ id: it.id, project: "Projeto Z" }))).toBe("E_NOT_FOUND");
    expect(await code(cal.update({ id: it.id, project: "Projeto X/sub" }))).toBe("E_BAD_ARGS");
    expect(await code(cal.update({ id: it.id, project: null, title: "Outro" }))).toBe("E_BAD_ARGS");
    const pauta = items.find((i) => i.id.startsWith("f:"))!;
    expect(await code(cal.update({ id: pauta.id, project: null }))).toBe("E_BAD_ARGS");
    expect(read("Projeto X/Planejamento.md")).toBe(PROJETO);
  });
});

describe("calendar.delete e calendar.restore (T34745)", () => {
  test("apaga a linha e o texto embaixo; o Desfazer põe tudo de volta, igual", async () => {
    const nota = "# Projeto X\n\n- [ ] Revisar o orçamento @ 2026-11-27 10:00\n  - ver a planilha da Ana\n\n- Café com a equipe @ 2026-11-28 09:00 #reuniao\n";
    const { cal, read } = await open({ "Projeto X/Planejamento.md": nota });
    const it = (await cal.items({ from: "2026-11-27", to: "2026-11-28" })).items.find((i) => i.title === "Revisar o orçamento")!;
    const undo = await cal.delete({ id: it.id });
    expect(read("Projeto X/Planejamento.md")).toBe("# Projeto X\n\n\n- Café com a equipe @ 2026-11-28 09:00 #reuniao\n");
    expect((await cal.items({ from: "2026-11-27", to: "2026-11-28" })).items.some((i) => i.title === "Revisar o orçamento")).toBe(false);
    expect(await cal.restore(undo)).toBe(true);
    expect(read("Projeto X/Planejamento.md")).toBe(nota);
  });

  test("o Desfazer acha o lugar quando a nota ganhou linhas em cima, e recusa quando o trecho mudou", async () => {
    const { cal, read, write } = await open({ "Projeto X/Planejamento.md": PROJETO });
    const it = (await cal.items({ from: "2026-11-28", to: "2026-11-29" })).items.find((i) => i.title === "Café com a equipe")!;
    const undo = await cal.delete({ id: it.id });
    const after = read("Projeto X/Planejamento.md");
    await write("Projeto X/Planejamento.md", after.replace("# Projeto X\n", "# Projeto X\n\nUma linha nova.\nOutra.\n"));
    await cal.restore(undo);
    expect(read("Projeto X/Planejamento.md")).toBe(PROJETO.replace("# Projeto X\n", "# Projeto X\n\nUma linha nova.\nOutra.\n"));
    // De novo, e agora a linha de cima do lugar mudou: E_CONFLICT, e a nota fica.
    const it2 = (await cal.items({ from: "2026-11-28", to: "2026-11-29" })).items.find((i) => i.title === "Café com a equipe")!;
    const undo2 = await cal.delete({ id: it2.id });
    const mid = read("Projeto X/Planejamento.md").replace("- [x] Mandar o convite @ 2026-11-26", "- [x] Mandar o convite para a Ana @ 2026-11-26");
    await write("Projeto X/Planejamento.md", mid);
    expect(await code(cal.restore(undo2))).toBe("E_CONFLICT");
    expect(read("Projeto X/Planejamento.md")).toBe(mid);
  });

  test("a linha em branco de cima não bate com o fim da nota: sem o lugar, E_CONFLICT, e a nota fica (T34758)", async () => {
    const nota = "# Projeto X\n\n- [ ] Revisar o contrato @ 2026-12-03 10:00\n- [ ] Outra coisa @ 2026-12-04 10:00\n";
    const { cal, read, write } = await open({ "Projeto X/Pendências.md": nota });
    const it = (await cal.items({ from: "2026-12-03", to: "2026-12-04" })).items.find((i) => i.title === "Revisar o contrato")!;
    const undo = await cal.delete({ id: it.id });
    expect(undo.prev).toBe("");
    // A linha em branco de cima virou texto: o único "" que sobra é o do fim do split.
    const mid = "# Projeto X\nNotas do mês.\n- [ ] Outra coisa @ 2026-12-04 10:00\n";
    await write("Projeto X/Pendências.md", mid);
    expect(await code(cal.restore(undo))).toBe("E_CONFLICT");
    expect(read("Projeto X/Pendências.md")).toBe(mid);
    // Com a linha em branco no fim de verdade, o trecho volta depois dela, e o \n final fica.
    await write("Projeto X/Pendências.md", mid + "\n");
    await cal.restore(undo);
    expect(read("Projeto X/Pendências.md")).toBe(mid + "\n- [ ] Revisar o contrato @ 2026-12-03 10:00\n");
  });

  test("uma vez da repetição: só ela ganha o ⏭; sem only, sai a série; Desfazer volta cada um", async () => {
    const { cal, read } = await open({ "Projeto X/Planejamento.md": PROJETO });
    const rep = (await cal.items({ from: "2026-12-01", to: "2026-12-02" })).items.find((i) => i.title === "Bloco de escrita")!;
    expect(rep.id).toMatch(/~2026-12-01$/);
    const undo = await cal.delete({ id: rep.id, only: true });
    expect(read("Projeto X/Planejamento.md")).toContain("- [ ] Bloco de escrita @ 2026-11-24 08:00-09:00 #foco 🔁 semana ⏭ 2026-12-01\n");
    expect((await cal.items({ from: "2026-12-01", to: "2026-12-02" })).items.some((i) => i.title === "Bloco de escrita")).toBe(false);
    expect((await cal.items({ from: "2026-12-08", to: "2026-12-09" })).items.some((i) => i.title === "Bloco de escrita")).toBe(true);
    await cal.restore(undo);
    expect(read("Projeto X/Planejamento.md")).toBe(PROJETO);
    const all = await cal.delete({ id: rep.id });
    expect(read("Projeto X/Planejamento.md")).not.toContain("Bloco de escrita");
    await cal.restore(all);
    expect(read("Projeto X/Planejamento.md")).toBe(PROJETO);
  });

  test("a nota com agenda: perde só o agenda: e o aviso:, e o corpo fica; reunião gravada e only fora de repetição são recusados", async () => {
    const pauta = '---\ntitulo: Pauta\nagenda: "2026-11-27 09:00-09:30"\naviso: "10m"\n---\n\n# Pauta do lançamento\n\nTrazer os números do mês.\n';
    const { cal, read } = await open(
      { "Projeto X/Pauta.md": pauta, "Projeto X/Planejamento.md": PROJETO },
      { meetings: { "Reuniões/2026-11-27 Conversa.md": `---\ntype: meeting\nstart: ${new Date(2026, 10, 27, 15, 0).toISOString()}\nend: ${new Date(2026, 10, 27, 15, 30).toISOString()}\n---\n\n# Conversa\n` } },
    );
    const items = (await cal.items({ from: "2026-11-27", to: "2026-11-28" })).items;
    const f = items.find((i) => i.id.startsWith("f:"))!;
    const undo = await cal.delete({ id: f.id });
    expect(read("Projeto X/Pauta.md")).toBe("---\ntitulo: Pauta\n---\n\n# Pauta do lançamento\n\nTrazer os números do mês.\n");
    await cal.restore(undo);
    expect(read("Projeto X/Pauta.md")).toBe(pauta);
    const m = items.find((i) => i.id.startsWith("m:"))!;
    expect(m).toBeDefined();
    expect(await code(cal.delete({ id: m.id }))).toBe("E_READONLY");
    const one = items.find((i) => i.title === "Revisar o orçamento")!;
    expect(await code(cal.delete({ id: one.id, only: true }))).toBe("E_BAD_ARGS");
    expect(await code(cal.delete({ id: "" }))).toBe("E_BAD_ARGS");
    expect(await code(cal.restore({ id: "x", path: "Projeto X/Planejamento.md", at: -1, removed: [], added: [], prev: null }))).toBe("E_BAD_ARGS");
    expect(read("Projeto X/Planejamento.md")).toBe(PROJETO);
  });
});

describe("calendar.update: o texto do item (T34745)", () => {
  test("numa linha, o texto vira as linhas embaixo dela, com recuo; as em branco saem; o resto da nota fica", async () => {
    const nota = "# Projeto X\n\n- [ ] Revisar o orçamento @ 2026-11-27 10:00\n  - ver a planilha\n- Café com a equipe @ 2026-11-28 09:00 #reuniao\n";
    const { cal, read } = await open({ "Projeto X/Planejamento.md": nota });
    const it = (await cal.items({ from: "2026-11-27", to: "2026-11-28" })).items.find((i) => i.title === "Revisar o orçamento")!;
    const src = (await cal.source(it.id))!;
    expect(itemTextOf(src.text, src.line)).toBe("- ver a planilha");
    const got = await cal.update({ id: it.id, text: "Levar os números do mês.\n\n- [ ] perguntar à Ana\n" });
    expect(got).toMatchObject({ title: "Revisar o orçamento", start: "2026-11-27T10:00" });
    expect(read("Projeto X/Planejamento.md")).toBe(
      "# Projeto X\n\n- [ ] Revisar o orçamento @ 2026-11-27 10:00\n  Levar os números do mês.\n  - [ ] perguntar à Ana\n- Café com a equipe @ 2026-11-28 09:00 #reuniao\n",
    );
    const again = (await cal.source(got.id))!;
    expect(itemTextOf(again.text, again.line)).toBe("Levar os números do mês.\n- [ ] perguntar à Ana");
    // Texto vazio tira as linhas de baixo.
    await cal.update({ id: got.id, text: "" });
    expect(read("Projeto X/Planejamento.md")).toBe("# Projeto X\n\n- [ ] Revisar o orçamento @ 2026-11-27 10:00\n- Café com a equipe @ 2026-11-28 09:00 #reuniao\n");
  });

  test("numa nota com agenda:, troca o corpo e deixa o frontmatter; junto de outro campo é recusado", async () => {
    const pauta = '---\nagenda: "2026-11-27 09:00-09:30"\n---\n\n# Pauta\n\nTrazer os números.\n';
    const { cal, read } = await open({ "Projeto X/Pauta.md": pauta });
    const f = (await cal.items({ from: "2026-11-27", to: "2026-11-28" })).items.find((i) => i.id.startsWith("f:"))!;
    const src = (await cal.source(f.id))!;
    expect(itemTextOf(src.text, src.line)).toBe("# Pauta\n\nTrazer os números.");
    await cal.update({ id: f.id, text: "# Pauta\n\nTrazer os números e a lista da Ana." });
    expect(read("Projeto X/Pauta.md")).toBe('---\nagenda: "2026-11-27 09:00-09:30"\n---\n\n# Pauta\n\nTrazer os números e a lista da Ana.\n');
    expect(await code(cal.update({ id: f.id, text: "x", title: "y" }))).toBe("E_BAD_ARGS");
    expect(await code(cal.update({ id: f.id, text: "x".repeat(20_001) }))).toBe("E_BAD_ARGS");
  });
});

describe("calendar.update: o título e o tipo não estragam a linha (#527, #529)", () => {
  test("o título novo troca só o começo; [[links]], outras tags e o texto depois da data ficam (#527)", () => {
    const rest = "Regar @ 2026-11-02 #lembrete 🔁 dia ⏭ 2026-11-04 [[Plantas]] #casa";
    expect(rewriteWhen(rest, { title: "Regar as plantas" }, "pt")).toBe("Regar as plantas @ 2026-11-02 #lembrete 🔁 dia ⏭ 2026-11-04 [[Plantas]] #casa");
    // O cartão mostra o título inteiro (com o resto) e devolve o resto junto: não duplica.
    expect(rewriteWhen(rest, { title: "Regar as plantas [[Plantas]] #casa" }, "pt")).toBe("Regar as plantas @ 2026-11-02 #lembrete 🔁 dia ⏭ 2026-11-04 [[Plantas]] #casa");
    // O título com o link no meio fica onde está; sem data, o mesmo.
    expect(rewriteWhen("Ler o [[Guia]] @ 2026-11-02 10:00 #foco", { title: "Reler o [[Guia]]" }, "en")).toBe("Reler o [[Guia]] @ 2026-11-02 10:00 #foco");
    expect(rewriteWhen("Escolher o fornecedor #casa", { title: "Escolher a loja" }, "pt")).toBe("Escolher a loja #casa");
    // O título com outra troca junto: as duas entram.
    expect(rewriteWhen(rest, { title: "Regar", kind: "task" }, "pt")).toBe("Regar @ 2026-11-02 🔁 dia ⏭ 2026-11-04 [[Plantas]] #casa");
    expect(rewriteWhen("Sem data [[Plantas]]", { title: "Ainda sem data", start: "2026-11-30" }, "pt")).toBe("Ainda sem data [[Plantas]] @ 2026-11-30");
  });

  test("pelo calendar.update, a nota guarda o resto da linha (#527)", async () => {
    const { cal, read } = await open({ "Casa/Rotina.md": "# Rotina\n\n- [ ] Regar @ 2026-11-02 #lembrete 🔁 dia ⏭ 2026-11-04 [[Plantas]] #casa\n" });
    const it = (await cal.items({ from: "2026-11-02", to: "2026-11-03" })).items[0]!;
    await cal.update({ id: it.id.replace(/~.*$/, ""), title: "Regar as plantas" });
    expect(read("Casa/Rotina.md")).toBe("# Rotina\n\n- [ ] Regar as plantas @ 2026-11-02 #lembrete 🔁 dia ⏭ 2026-11-04 [[Plantas]] #casa\n");
  });

  test("o tipo pendência ou lembrete põe a caixa; reunião e foco tiram (#529)", async () => {
    const { cal, read } = await open({});
    const made = await cal.create({ kind: "meeting", title: "Café com a Ana", start: "2026-11-27T10:00", end: "2026-11-27T11:00" });
    const path = made.source!.path;
    const line = () => read(path).split("\n").find((l) => l.includes("Café com a Ana"));
    expect(line()).toBe("- Café com a Ana @ 2026-11-27 10:00-11:00 #reuniao");
    const task = await cal.update({ id: made.id, kind: "task" });
    expect(task).toMatchObject({ kind: "task", done: false });
    expect(line()).toBe("- [ ] Café com a Ana @ 2026-11-27 10:00-11:00");
    const focus = await cal.update({ id: task.id, kind: "focus" });
    expect(focus.kind).toBe("focus");
    expect(focus.done).toBeUndefined();
    expect(line()).toBe("- Café com a Ana @ 2026-11-27 10:00-11:00 #foco");
    const rem = await cal.update({ id: focus.id, kind: "reminder" });
    expect(line()).toBe("- [ ] Café com a Ana @ 2026-11-27 10:00-11:00 #lembrete");
    // O lembrete feito vira pendência feita: a caixa marcada fica.
    const done = await cal.update({ id: rem.id, done: true });
    await cal.update({ id: done.id, kind: "task" });
    expect(line()).toBe("- [x] Café com a Ana @ 2026-11-27 10:00-11:00");
  });
});

describe("a data e a hora de uma vez da repetição: só esta vez ou a série (T34745, lead #35115)", () => {
  // O que o editor manda: o `whenPatch` inteiro (start, end e allDay), com ou sem o `only`.
  const NOTA = "# Horta\n\n- [ ] Molhar a horta @ 2026-12-07 07:00 🔁 dia\n";
  const starts = async (cal: Awaited<ReturnType<typeof open>>["cal"]) => (await cal.items({ from: "2026-12-07", to: "2026-12-11" })).items.map((i) => i.start);

  test("só esta vez: a 3ª vez muda, e a 1ª e a 2ª ficam onde estavam", async () => {
    const { cal, read } = await open({ "Horta.md": NOTA });
    const terceira = (await cal.items({ from: "2026-12-09", to: "2026-12-10" })).items[0]!;
    expect(terceira.id).toContain("~2026-12-09");
    const item = await cal.update({ id: terceira.id, start: "2026-12-09T09:30", end: null, allDay: false, only: true });
    expect(item).toMatchObject({ start: "2026-12-09T09:30", allDay: false });
    expect(item.repeat).toBeUndefined();
    expect(read("Horta.md")).toBe("# Horta\n\n- [ ] Molhar a horta @ 2026-12-07 07:00 🔁 dia ⏭ 2026-12-09\n- [ ] Molhar a horta @ 2026-12-09 09:30\n");
    expect(await starts(cal)).toEqual(["2026-12-07T07:00", "2026-12-08T07:00", "2026-12-09T09:30", "2026-12-10T07:00"]);
  });

  test("a série: a 3ª vez muda, e todas as vezes andam junto", async () => {
    const { cal, read } = await open({ "Horta.md": NOTA });
    const terceira = (await cal.items({ from: "2026-12-09", to: "2026-12-10" })).items[0]!;
    await cal.update({ id: terceira.id, start: "2026-12-09T09:30", end: null, allDay: false });
    expect(read("Horta.md")).toBe("# Horta\n\n- [ ] Molhar a horta @ 2026-12-07 09:30 🔁 dia\n");
    expect(await starts(cal)).toEqual(["2026-12-07T09:30", "2026-12-08T09:30", "2026-12-09T09:30", "2026-12-10T09:30"]);
  });
});

describe("arrastar uma vez da repetição entre o dia todo e as horas (T34765, lead #35123)", () => {
  // O que a tela manda ao soltar na outra faixa: o `movePatch` (start, end e allDay), com ou sem o `only`.
  const NOTA = "# Horta\n\n- [ ] Molhar a horta @ 2026-12-07 07:00 🔁 dia\n";
  const DIA_TODO = "# Horta\n\n- [ ] Regar o canteiro @ 2026-12-07 🔁 dia\n";
  const vezes = async (cal: Awaited<ReturnType<typeof open>>["cal"]) =>
    (await cal.items({ from: "2026-12-07", to: "2026-12-10" })).items.map((i) => `${i.start}${i.allDay ? " (dia todo)" : ""}`);
  const terceira = async (cal: Awaited<ReturnType<typeof open>>["cal"]) => (await cal.items({ from: "2026-12-09", to: "2026-12-10" })).items[0]!;

  test("só esta vez para o dia todo: a 3ª vira de dia todo, e as outras ficam com a hora", async () => {
    const { cal, read } = await open({ "Horta.md": NOTA });
    await cal.update({ id: (await terceira(cal)).id, start: "2026-12-09", end: null, allDay: true, only: true });
    expect(read("Horta.md")).toBe("# Horta\n\n- [ ] Molhar a horta @ 2026-12-07 07:00 🔁 dia ⏭ 2026-12-09\n- [ ] Molhar a horta @ 2026-12-09\n");
    expect(await vezes(cal)).toEqual(["2026-12-07T07:00", "2026-12-08T07:00", "2026-12-09 (dia todo)"]);
  });

  test("a série para o dia todo: todas viram de dia todo", async () => {
    const { cal, read } = await open({ "Horta.md": NOTA });
    await cal.update({ id: (await terceira(cal)).id, start: "2026-12-09", end: null, allDay: true });
    expect(read("Horta.md")).toBe("# Horta\n\n- [ ] Molhar a horta @ 2026-12-07 🔁 dia\n");
    expect(await vezes(cal)).toEqual(["2026-12-07 (dia todo)", "2026-12-08 (dia todo)", "2026-12-09 (dia todo)"]);
  });

  test("do dia todo para as horas: só esta vez ganha a hora; a série, todas", async () => {
    const um = await open({ "Horta.md": DIA_TODO });
    await um.cal.update({ id: (await terceira(um.cal)).id, start: "2026-12-09T14:30", end: "2026-12-09T15:30", allDay: false, only: true });
    expect(um.read("Horta.md")).toBe("# Horta\n\n- [ ] Regar o canteiro @ 2026-12-07 🔁 dia ⏭ 2026-12-09\n- [ ] Regar o canteiro @ 2026-12-09 14:30-15:30\n");
    const todas = await open({ "Horta.md": DIA_TODO });
    await todas.cal.update({ id: (await terceira(todas.cal)).id, start: "2026-12-09T14:30", end: "2026-12-09T15:30", allDay: false });
    expect(todas.read("Horta.md")).toBe("# Horta\n\n- [ ] Regar o canteiro @ 2026-12-07 14:30-15:30 🔁 dia\n");
    expect(await vezes(todas.cal)).toEqual(["2026-12-07T14:30", "2026-12-08T14:30", "2026-12-09T14:30"]);
    // O fim antes do começo não passa, nem na série que ganha hora.
    const errado = await open({ "Horta.md": DIA_TODO });
    await expect(errado.cal.update({ id: (await terceira(errado.cal)).id, start: "2026-12-09T14:30", end: "2026-12-09T13:00", allDay: false })).rejects.toMatchObject({ code: "E_BAD_ARGS" });
  });
});

describe("as repetições novas (spec #34706, T34775)", () => {
  // 2026-12-07 é uma segunda.
  const rule = (v: string) => repeatRule(v)!;
  const days = (v: string, first: string, from: string, to: string) => repeatDays(rule(v), first, from, to);

  test("a forma curta: as prontas, as palavras da linha, a regra montada; o que não vale é null", () => {
    expect(["daily", "weekly", "monthly", "yearly", "weekdays"].map(normalRepeat)).toEqual(["daily", "weekly", "monthly", "yearly", "weekdays"]);
    expect(["1d", "1W", "mês", "ano", "úteis", "1w:fr,mo,tu,we,th", " 2w : we, mo "].map(normalRepeat)).toEqual(["daily", "weekly", "monthly", "yearly", "weekdays", "weekdays", "2w:mo,we"]);
    expect(["1d/10x", "1m/2026-12-31", "3d", "2w:mo,mo,su"].map(normalRepeat)).toEqual(["1d/10x", "1m/2026-12-31", "3d", "2w:mo,su"]);
    for (const no of ["0d", "100d", "1m:mo", "1w:xx", "1d/0x", "1d/1000x", "1d/2026-02-30", "2 semanas", "hourly", 7, null]) expect([no, normalRepeat(no)]).toEqual([no, null]);
    expect(isCalendarRepeat("2w:mo,we")).toBe(true);
    expect(isCalendarRepeat("1d")).toBe(false); // a forma curta é "daily"
  });

  test("os dias: a cada N, os dias da semana, o mês sem o dia, o 29 de fevereiro, o fim por dia e por vezes", () => {
    expect(days("3d", "2026-12-07", "2026-12-07", "2026-12-17")).toEqual(["2026-12-07", "2026-12-10", "2026-12-13", "2026-12-16"]);
    expect(days("weekdays", "2026-12-07", "2026-12-10", "2026-12-17")).toEqual(["2026-12-10", "2026-12-11", "2026-12-14", "2026-12-15", "2026-12-16"]);
    // A cada 2 semanas, segunda e quarta, começando numa quarta: a segunda da 1ª semana fica de fora.
    expect(days("2w:mo,we", "2026-12-09", "2026-12-01", "2027-01-01")).toEqual(["2026-12-09", "2026-12-21", "2026-12-23"]);
    expect(days("monthly", "2027-01-31", "2027-01-01", "2027-06-01")).toEqual(["2027-01-31", "2027-03-31", "2027-05-31"]);
    expect(days("yearly", "2028-02-29", "2028-01-01", "2037-01-01")).toEqual(["2028-02-29", "2032-02-29", "2036-02-29"]);
    expect(days("1w/3x", "2026-12-07", "2026-12-01", "2027-03-01")).toEqual(["2026-12-07", "2026-12-14", "2026-12-21"]);
    expect(days("1d/2026-12-09", "2026-12-07", "2026-12-01", "2027-01-01")).toEqual(["2026-12-07", "2026-12-08", "2026-12-09"]);
    // O número de vezes conta da 1ª, mesmo olhando depois: só a 3ª cai a partir de 21/12.
    expect(days("1w/3x", "2026-12-07", "2026-12-20", "2027-03-01")).toEqual(["2026-12-21"]);
    expect(days("1w:mo,we/3x", "2026-12-09", "2026-12-01", "2027-01-01")).toEqual(["2026-12-09", "2026-12-14", "2026-12-16"]);
    expect(days("1m/2x", "2027-01-31", "2027-01-01", "2027-12-01")).toEqual(["2027-01-31", "2027-03-31"]);
    // Anos à frente sem andar dia a dia.
    expect(days("daily", "2020-01-01", "2026-12-07", "2026-12-09")).toEqual(["2026-12-07", "2026-12-08"]);
  });

  test("a linha: lê e escreve cada uma, em pt e en; um 🔁 que não é repetição fica no título", () => {
    for (const [tok, rep] of [["mês", "monthly"], ["monthly", "monthly"], ["ano", "yearly"], ["úteis", "weekdays"], ["uteis", "weekdays"], ["weekdays", "weekdays"], ["2w:mo,we", "2w:mo,we"], ["1m/2026-12-31", "1m/2026-12-31"], ["3d/10x", "3d/10x"]] as const)
      expect([tok, parseWhen(`Pagar a conta @ 2026-12-10 #lembrete 🔁 ${tok}`)]).toMatchObject([tok, { title: "Pagar a conta", repeat: rep }]);
    expect(parseWhen("Pagar a conta @ 2026-12-10 🔁 talvez")).toMatchObject({ title: "Pagar a conta 🔁 talvez", repeat: null });
    expect(rewriteWhen("Pagar a conta @ 2026-12-10", { repeat: "monthly" }, "pt")).toBe("Pagar a conta @ 2026-12-10 🔁 mês");
    expect(rewriteWhen("Pagar a conta @ 2026-12-10", { repeat: "weekdays" }, "en")).toBe("Pagar a conta @ 2026-12-10 🔁 weekdays");
    expect(rewriteWhen("Pagar a conta @ 2026-12-10 🔁 semana", { repeat: "2w:mo,we/10x" }, "pt")).toBe("Pagar a conta @ 2026-12-10 🔁 2w:mo,we/10x");
  });

  test("criar e ler: a regra vai na linha, e o calendar.items abre as vezes; a repetição que não vale volta E_BAD_ARGS", async () => {
    const { cal, read } = await open({});
    await cal.create({ kind: "reminder", title: "Pagar a conta", start: "2027-01-31T09:00", repeat: "monthly" });
    await cal.create({ kind: "focus", title: "Escrever", start: "2026-12-09T08:00", end: "2026-12-09T09:00", repeat: "2w:mo,we" });
    await cal.create({ kind: "task", title: "Alongar", start: "2026-12-07", repeat: "weekdays" });
    expect(read("Calendário.md")).toContain("- [ ] Pagar a conta @ 2027-01-31 09:00 #lembrete 🔁 mês");
    expect(read("Calendário.md")).toContain("Escrever @ 2026-12-09 08:00-09:00 #foco 🔁 2w:mo,we");
    expect(read("Calendário.md")).toContain("- [ ] Alongar @ 2026-12-07 🔁 úteis");
    const its = (await cal.items({ from: "2026-12-07", to: "2026-12-26" })).items;
    expect(its.filter((i) => i.title === "Escrever").map((i) => i.start)).toEqual(["2026-12-09T08:00", "2026-12-21T08:00", "2026-12-23T08:00"]);
    expect(its.filter((i) => i.title === "Alongar")).toHaveLength(15); // 7 a 25/12: três semanas úteis
    const mar = (await cal.items({ from: "2027-02-01", to: "2027-04-01" })).items.filter((i) => i.title === "Pagar a conta");
    expect(mar.map((i) => i.start)).toEqual(["2027-03-31T09:00"]);
    for (const bad of ["2 semanas", "1d", "0w", "1m:mo"]) expect([bad, await code(cal.create({ kind: "task", title: "X", start: "2026-12-07", repeat: bad as never }))]).toEqual([bad, "E_BAD_ARGS"]);
  });

  test("os avisos saem em cada vez da regra montada", async () => {
    const { cal } = await open({ "Calendário.md": "- [ ] Tomar o remédio @ 2026-12-07 08:00 #lembrete 🔔 10m 🔁 1w:mo,fr\n" });
    const its = (await cal.items({ from: "2026-12-07", to: "2026-12-14" })).items;
    const al = alertsBetween(its, toMs("2026-12-07T00:00"), toMs("2026-12-14T00:00"));
    expect(al.map((a) => a.item.start)).toEqual(["2026-12-07T08:00", "2026-12-11T08:00"]);
    expect(al[0]!.at).toBe(toMs("2026-12-07T07:50"));
  });

  test("o Feito anda a série pela regra; com N vezes, a conta desce; na última vez, a série acaba e a caixa marca", async () => {
    const { cal, read } = await open({ "Calendário.md": "- [ ] Regar @ 2026-12-09 08:00 🔁 1w:mo,we/3x\n" });
    const done1 = async () => cal.update({ id: (await cal.items({ from: "2026-12-01", to: "2027-01-01" })).items[0]!.id, done: true });
    await done1();
    expect(read("Calendário.md")).toBe("- [ ] Regar @ 2026-12-14 08:00 🔁 1w:mo,we/2x\n");
    await done1();
    expect(read("Calendário.md")).toBe("- [ ] Regar @ 2026-12-16 08:00 🔁 1w:mo,we/1x\n");
    await done1();
    expect(read("Calendário.md")).toBe("- [x] Regar @ 2026-12-16 08:00 🔁 1w:mo,we/1x\n");
    expect((await cal.items({ from: "2026-12-17", to: "2027-01-01" })).items).toEqual([]);
  });

  test("o Feito na última vez antes do 'até' também acaba a série; o mês sem o dia é pulado", async () => {
    const { cal, read } = await open({ "Calendário.md": "- [ ] Fechar o mês @ 2027-01-31 🔁 1m/2027-04-01\n" });
    const first = async (from: string, to: string) => (await cal.items({ from, to })).items[0]!;
    await cal.update({ id: (await first("2027-01-01", "2027-02-01")).id, done: true });
    expect(read("Calendário.md")).toBe("- [ ] Fechar o mês @ 2027-03-31 🔁 1m/2027-04-01\n");
    await cal.update({ id: (await first("2027-03-01", "2027-04-01")).id, done: true });
    expect(read("Calendário.md")).toBe("- [x] Fechar o mês @ 2027-03-31 🔁 1m/2027-04-01\n");
  });

  test("mover uma vez move a série, e os dias escolhidos andam junto", async () => {
    const { cal, read } = await open({ "Calendário.md": "- [ ] Escrever @ 2026-12-07 08:00 #foco 🔁 1w:mo,we\n" });
    const seg = (await cal.items({ from: "2026-12-07", to: "2026-12-08" })).items[0]!;
    await cal.update({ id: seg.id, start: "2026-12-08T08:00" });
    expect(read("Calendário.md")).toBe("- [ ] Escrever @ 2026-12-08 08:00 #foco 🔁 1w:tu,th\n");
  });
});

describe("as repetições novas: o começo e o 🔁 da pessoa (revisão #35473, T34775)", () => {
  const days = (v: string, first: string, from: string, to: string) => repeatDays(repeatRule(v)!, first, from, to);

  test("o começo é sempre a 1ª vez, mesmo num dia fora da regra, e conta no número de vezes", () => {
    // 2026-12-01 é uma terça; 2026-12-05, um sábado.
    expect(days("1w:mo,we", "2026-12-01", "2026-12-01", "2026-12-10")).toEqual(["2026-12-01", "2026-12-02", "2026-12-07", "2026-12-09"]);
    expect(days("weekdays", "2026-12-05", "2026-12-01", "2026-12-10")).toEqual(["2026-12-05", "2026-12-07", "2026-12-08", "2026-12-09"]);
    expect(days("1w:mo,we/3x", "2026-12-01", "2026-12-01", "2027-01-01")).toEqual(["2026-12-01", "2026-12-02", "2026-12-07"]);
    expect(days("2w:mo,we", "2026-12-01", "2026-12-08", "2026-12-20")).toEqual(["2026-12-14", "2026-12-16"]);
    // Olhando depois do começo, ele não volta.
    expect(days("1w:mo,we", "2026-12-01", "2026-12-03", "2026-12-10")).toEqual(["2026-12-07", "2026-12-09"]);
  });

  test("pelo calendar.items, a terça do item aparece; o Feito nela anda para a quarta", async () => {
    const { cal, read } = await open({ "Calendário.md": "- [ ] Nadar @ 2026-12-01 08:00 🔁 1w:mo,we/3x\n" });
    const its = (await cal.items({ from: "2026-12-01", to: "2026-12-15" })).items;
    expect(its.map((i) => i.start)).toEqual(["2026-12-01T08:00", "2026-12-02T08:00", "2026-12-07T08:00"]);
    await cal.update({ id: its[0]!.id, done: true });
    expect(read("Calendário.md")).toBe("- [ ] Nadar @ 2026-12-02 08:00 🔁 1w:mo,we/2x\n");
  });

  test("um 🔁 que não é repetição, antes ou depois, fica no texto; o da repetição é lido e trocado sozinho", () => {
    expect(parseWhen("Ver o filme 🔁 talvez @ 2026-12-02 🔁 semana")).toMatchObject({ title: "Ver o filme 🔁 talvez", repeat: "weekly" });
    expect(parseWhen("Ver o filme @ 2026-12-02 🔁 mês 🔁 talvez")).toMatchObject({ title: "Ver o filme 🔁 talvez", repeat: "monthly" });
    expect(rewriteWhen("Ver o filme 🔁 talvez @ 2026-12-02", { repeat: "weekly" }, "pt")).toBe("Ver o filme 🔁 talvez @ 2026-12-02 🔁 semana");
    expect(rewriteWhen("Ver o filme 🔁 talvez @ 2026-12-02 🔁 semana", { repeat: "monthly" }, "pt")).toBe("Ver o filme 🔁 talvez @ 2026-12-02 🔁 mês");
    expect(rewriteWhen("Ver o filme 🔁 talvez @ 2026-12-02 🔁 semana", { repeat: null }, "pt")).toBe("Ver o filme 🔁 talvez @ 2026-12-02");
  });
});

describe("desfazer, refazer e duplicar (T34767, régua 1.12 e 11.6)", () => {
  const undoAll = async (cal: Awaited<ReturnType<typeof open>>["cal"], undo: CalendarUndo[]) => {
    for (const u of [...undo].reverse()) await cal.restore(u);
  };
  const redoAll = async (cal: Awaited<ReturnType<typeof open>>["cal"], undo: CalendarUndo[]) => {
    for (const u of undo) await cal.restore(redoOf(u));
  };
  const find = async (cal: Awaited<ReturnType<typeof open>>["cal"], day: string, title: string) =>
    (await cal.items({ from: day, to: addDays(day, 1) })).items.find((i) => i.title === title)!;

  test("mover, esticar e editar: o Desfazer volta a nota igual, e o Refazer refaz igual", async () => {
    const { cal, read } = await open({ "Projeto X/Planejamento.md": PROJETO });
    const P = "Projeto X/Planejamento.md";
    const it = await find(cal, "2026-11-27", "Ligar para a Ana");
    const cases = [
      { id: it.id, start: "2026-11-28T09:00", end: "2026-11-28T09:30", undo: true },
      { id: it.id, end: "2026-11-27T16:00", undo: true },
      { id: it.id, title: "Ligar para o Bruno", undo: true },
      { id: it.id, text: "levar a pauta\nconferir o horário", undo: true },
      { id: it.id, done: true, notify: "1h" as const, undo: true },
    ];
    for (const u of cases) {
      const moved = await cal.update(u);
      const after = read(P);
      expect(after).not.toBe(PROJETO);
      expect(moved.undo?.length).toBe(1);
      expect(moved.undo![0]!.path).toBe(P);
      await undoAll(cal, moved.undo!);
      expect(read(P)).toBe(PROJETO);
      await redoAll(cal, moved.undo!);
      expect(read(P)).toBe(after);
      await undoAll(cal, moved.undo!);
      expect(read(P)).toBe(PROJETO);
    }
  });

  test("sem undo, o update volta só o item, como antes; undo que não é true ou false é recusado", async () => {
    const { cal } = await open({ "Projeto X/Planejamento.md": PROJETO });
    const it = await find(cal, "2026-11-27", "Ligar para a Ana");
    const r = await cal.update({ id: it.id, end: "2026-11-27T15:00" });
    expect("undo" in r).toBe(false);
    expect(await code(cal.update({ id: r.id, end: "2026-11-27T15:30", undo: "sim" as unknown as boolean }))).toBe("E_BAD_ARGS");
  });

  test("criar (T36278): o Desfazer tira a linha nova e não mexe no resto; o Refazer a põe de volta", async () => {
    const { cal, read } = await open({ "Projeto X/Pendências.md": PROJETO });
    const P = "Projeto X/Pendências.md";
    const made = await cal.create({ kind: "task", title: "Mandar a proposta", project: "Projeto X", start: "2026-11-30T10:00", undo: true });
    const after = read(P);
    expect(after).toBe(`${PROJETO}- [ ] Mandar a proposta @ 2026-11-30 10:00\n`);
    expect(made.undo?.length).toBe(1);
    expect(made.undo![0]!).toMatchObject({ id: made.id, path: P });
    await undoAll(cal, made.undo!);
    expect(read(P)).toBe(PROJETO);
    expect(await find(cal, "2026-11-30", "Mandar a proposta")).toBeUndefined();
    await redoAll(cal, made.undo!);
    expect(read(P)).toBe(after);
    expect((await find(cal, "2026-11-30", "Mandar a proposta")).id).toBe(made.id);
  });

  test("criar numa nota que ainda não existe, e a nota com agenda: o Desfazer a leva à lixeira, e o Refazer a traz (T36278)", async () => {
    const { cal, read } = await open({ "Casa/Rotina.md": "# Rotina\n" });
    const has = (rel: string) => {
      try {
        read(rel);
        return true;
      } catch {
        return false;
      }
    };
    for (const c of [
      { kind: "reminder" as const, title: "Regar as plantas", project: "Casa", start: "2026-11-30T08:00", note: "Casa/Pendências.md" },
      { kind: "task" as const, title: "Devolver o livro", project: null, start: "2026-11-30", note: "Calendário.md" },
      { kind: "note" as const, title: "Pauta da reunião", project: "Casa", start: "2026-11-30T15:00", note: "Casa/Pauta da reunião.md" },
    ]) {
      const { note, ...args } = c;
      const made = await cal.create({ ...args, undo: true });
      const after = read(note);
      expect(made.undo).toEqual([expect.objectContaining({ id: made.id, path: note, gone: "removed" })]);
      await undoAll(cal, made.undo!);
      expect(has(note)).toBe(false);
      expect(await find(cal, "2026-11-30", c.title)).toBeUndefined();
      await redoAll(cal, made.undo!);
      expect(read(note)).toBe(after);
      expect(await find(cal, "2026-11-30", c.title)).toBeDefined();
    }
    expect(read("Casa/Rotina.md")).toBe("# Rotina\n");
  });

  test("sem undo, o create volta só o item; undo que não é true ou false é recusado (T36278)", async () => {
    const { cal } = await open({ "Projeto X/Pendências.md": PROJETO });
    const r = await cal.create({ kind: "task", title: "Mandar a proposta", project: "Projeto X", start: "2026-11-30T10:00" });
    expect("undo" in r).toBe(false);
    expect("undo" in (await cal.create({ kind: "task", title: "Outra", start: "2026-11-30T11:00", undo: false }))).toBe(false);
    expect(await code(cal.create({ kind: "task", title: "Mais uma", start: "2026-11-30T12:00", undo: "sim" as unknown as boolean }))).toBe("E_BAD_ARGS");
  });

  test("mudar de projeto grava duas notas: o Desfazer volta as duas, do fim ao começo, e o Refazer refaz as duas", async () => {
    const { cal, read } = await open({ "Projeto X/Planejamento.md": PROJETO, "Projeto Y/Pendências.md": "# Projeto Y\n" });
    const it = await find(cal, "2026-11-27", "Revisar o orçamento");
    const moved = await cal.update({ id: it.id, project: "Projeto Y", undo: true });
    expect(moved.undo!.map((u) => u.path).sort()).toEqual(["Projeto X/Planejamento.md", "Projeto Y/Pendências.md"]);
    const x = read("Projeto X/Planejamento.md");
    const y = read("Projeto Y/Pendências.md");
    expect(y).toContain("Revisar o orçamento");
    await undoAll(cal, moved.undo!);
    expect(read("Projeto X/Planejamento.md")).toBe(PROJETO);
    expect(read("Projeto Y/Pendências.md")).toBe("# Projeto Y\n");
    await redoAll(cal, moved.undo!);
    expect(read("Projeto X/Planejamento.md")).toBe(x);
    expect(read("Projeto Y/Pendências.md")).toBe(y);
  });

  test("o projeto sem Pendências.md: o Desfazer apaga a nota que a mudança criou, e o Refazer a cria de novo", async () => {
    const { cal, read, vault } = await open({ "Projeto X/Planejamento.md": PROJETO, "Projeto Y/Ideias.md": "# Ideias\n" });
    const it = await find(cal, "2026-11-27", "Revisar o orçamento");
    const moved = await cal.update({ id: it.id, project: "Projeto Y", undo: true });
    const made = read("Projeto Y/Pendências.md");
    expect(made).toContain("Revisar o orçamento");
    expect(moved.undo!.find((u) => u.path === "Projeto Y/Pendências.md" && u.gone === "removed")).toBeDefined();
    await undoAll(cal, moved.undo!);
    expect(read("Projeto X/Planejamento.md")).toBe(PROJETO);
    expect(vault.list({ lazy: true }).notes.map((n) => n.path)).not.toContain("Projeto Y/Pendências.md");
    expect(await vault.get("Projeto Y/Pendências.md").catch(() => null)).toBeNull();
    await redoAll(cal, moved.undo!);
    expect(read("Projeto Y/Pendências.md")).toBe(made);
    expect(read("Projeto X/Planejamento.md")).not.toContain("Revisar o orçamento");
    // Se a nota criada mudou depois, o Desfazer não a apaga.
    const again = await cal.update({ id: (await find(cal, "2026-11-27", "Revisar o orçamento")).id, project: "Projeto X", undo: true });
    await undoAll(cal, again.undo!);
    const ped = await vault.get("Projeto Y/Pendências.md");
    await vault.save("Projeto Y/Pendências.md", `${ped.content}\nUma linha da pessoa.\n`, ped.version);
    const back = moved.undo!.filter((u) => u.path === "Projeto Y/Pendências.md").reverse();
    let failed = "";
    for (const u of back) failed = (await code(cal.restore(u))) === "ok" ? failed : "E_CONFLICT";
    expect(failed).toBe("E_CONFLICT");
    expect(read("Projeto Y/Pendências.md")).toContain("Uma linha da pessoa.");
  });

  test("só esta vez de uma repetição: o Desfazer tira a vez avulsa e o ⏭ juntos", async () => {
    const { cal, read } = await open({ "Projeto X/Planejamento.md": PROJETO });
    const rep = await find(cal, "2026-12-01", "Bloco de escrita");
    const r = await cal.update({ id: rep.id, start: "2026-12-01T10:00", only: true, undo: true });
    expect(read("Projeto X/Planejamento.md")).toContain("⏭ 2026-12-01");
    await undoAll(cal, r.undo!);
    expect(read("Projeto X/Planejamento.md")).toBe(PROJETO);
  });

  test("o Desfazer de duas ações ao mesmo tempo: cada uma leva só o que gravou", async () => {
    const { cal, read } = await open({ "Projeto X/Planejamento.md": PROJETO, "Projeto Y/Ideias.md": "# Ideias\n\n- [ ] Rascunho do texto @ 2026-11-27 16:00\n" });
    const a = await find(cal, "2026-11-27", "Ligar para a Ana");
    const b = await find(cal, "2026-11-27", "Rascunho do texto");
    const [ra, rb] = await Promise.all([cal.update({ id: a.id, title: "Ligar para a Bia", undo: true }), cal.update({ id: b.id, title: "Rascunho final", undo: true })]);
    expect(ra.undo!.map((u) => u.path)).toEqual(["Projeto X/Planejamento.md"]);
    expect(rb.undo!.map((u) => u.path)).toEqual(["Projeto Y/Ideias.md"]);
    await undoAll(cal, rb.undo!);
    expect(read("Projeto Y/Ideias.md")).toBe("# Ideias\n\n- [ ] Rascunho do texto @ 2026-11-27 16:00\n");
    expect(read("Projeto X/Planejamento.md")).toContain("Ligar para a Bia");
  });

  test("o Desfazer recusa quando a linha mudou depois, e a nota fica", async () => {
    const { cal, read, write } = await open({ "Projeto X/Planejamento.md": PROJETO });
    const it = await find(cal, "2026-11-27", "Ligar para a Ana");
    const r = await cal.update({ id: it.id, title: "Ligar para a Bia", undo: true });
    const mid = read("Projeto X/Planejamento.md").replace("Ligar para a Bia", "Ligar para a Bia e o Caio");
    await write("Projeto X/Planejamento.md", mid);
    expect(await code(cal.restore(r.undo![0]!))).toBe("E_CONFLICT");
    expect(read("Projeto X/Planejamento.md")).toBe(mid);
  });

  test("duplicar: a linha e o texto logo abaixo, com a caixa em aberto; o Desfazer tira a cópia", async () => {
    const nota = "# Projeto X\n\n- [x] Revisar o orçamento @ 2026-11-27 10:00-11:00 #lembrete 🔔 30m\n  - ver a planilha da Ana\n- Café com a equipe @ 2026-11-28 09:00 #reuniao\n";
    const { cal, read } = await open({ "Projeto X/Planejamento.md": nota });
    const it = await find(cal, "2026-11-27", "Revisar o orçamento");
    const copy = await cal.duplicate({ id: it.id, undo: true });
    expect(read("Projeto X/Planejamento.md")).toBe(
      "# Projeto X\n\n- [x] Revisar o orçamento @ 2026-11-27 10:00-11:00 #lembrete 🔔 30m\n  - ver a planilha da Ana\n- [ ] Revisar o orçamento @ 2026-11-27 10:00-11:00 #lembrete 🔔 30m\n  - ver a planilha da Ana\n- Café com a equipe @ 2026-11-28 09:00 #reuniao\n",
    );
    expect(copy.id).not.toBe(it.id);
    expect(copy).toMatchObject({ title: "Revisar o orçamento", kind: it.kind, start: it.start, end: it.end, notify: it.notify, project: "Projeto X", done: false });
    const both = (await cal.items({ from: "2026-11-27", to: "2026-11-28" })).items.filter((i) => i.title === "Revisar o orçamento");
    expect(both.length).toBe(2);
    await undoAll(cal, copy.undo!);
    expect(read("Projeto X/Planejamento.md")).toBe(nota);
    await redoAll(cal, copy.undo!);
    expect((await cal.items({ from: "2026-11-27", to: "2026-11-28" })).items.filter((i) => i.title === "Revisar o orçamento").length).toBe(2);
  });

  test("duplicar uma vez de uma repetição dá um item avulso naquela vez, e a série fica", async () => {
    const { cal, read } = await open({ "Projeto X/Planejamento.md": PROJETO });
    const rep = await find(cal, "2026-12-01", "Bloco de escrita");
    const copy = await cal.duplicate({ id: rep.id });
    expect({ start: copy.start, end: copy.end, repeat: copy.repeat ?? null }).toEqual({ start: "2026-12-01T08:00", end: "2026-12-01T09:00", repeat: null });
    expect(read("Projeto X/Planejamento.md")).toContain("- [ ] Bloco de escrita @ 2026-11-24 08:00-09:00 #foco 🔁 semana\n- [ ] Bloco de escrita @ 2026-12-01 08:00-09:00 #foco\n");
    expect((await cal.items({ from: "2026-12-01", to: "2026-12-02" })).items.filter((i) => i.title === "Bloco de escrita").length).toBe(2);
    expect((await cal.items({ from: "2026-12-08", to: "2026-12-09" })).items.filter((i) => i.title === "Bloco de escrita").length).toBe(1);
  });

  test("duplicar recusa a reunião gravada, a nota com agenda:, o id que não existe e os argumentos errados", async () => {
    const pauta = '---\nagenda: "2026-11-27 09:00-09:30"\n---\n\n# Pauta\n';
    const { cal, read } = await open(
      { "Projeto X/Pauta.md": pauta, "Projeto X/Planejamento.md": PROJETO },
      { meetings: { "Reuniões/2026-11-27 Conversa.md": `---\ntype: meeting\nstart: ${new Date(2026, 10, 27, 15, 0).toISOString()}\nend: ${new Date(2026, 10, 27, 15, 30).toISOString()}\n---\n\n# Conversa\n` } },
    );
    const items = (await cal.items({ from: "2026-11-27", to: "2026-11-28" })).items;
    expect(await code(cal.duplicate({ id: items.find((i) => i.id.startsWith("m:"))!.id }))).toBe("E_READONLY");
    expect(await code(cal.duplicate({ id: items.find((i) => i.id.startsWith("f:"))!.id }))).toBe("E_BAD_ARGS");
    // Um id velho (a linha mudou) é E_CONFLICT, como no update; um id sem forma é E_BAD_ARGS.
    expect(await code(cal.duplicate({ id: "n:Projeto X/Planejamento.md#2:00000000" }))).toBe("E_CONFLICT");
    expect(await code(cal.duplicate({ id: "n:sem forma" }))).toBe("E_BAD_ARGS");
    expect(await code(cal.duplicate({ id: "" }))).toBe("E_BAD_ARGS");
    expect(await code(cal.duplicate({ id: items[0]!.id, undo: 1 as unknown as boolean }))).toBe("E_BAD_ARGS");
    expect(read("Projeto X/Planejamento.md")).toBe(PROJETO);
    expect(read("Projeto X/Pauta.md")).toBe(pauta);
  });
});

describe("a busca (T34778, régua 1.11)", () => {
  const BUSCA = {
    "Projeto X/Pendências.md": `# Pendências

- [ ] Revisar o orçamento @ 2026-12-04 10:00
  Levar a planilha de custos
- [x] Mandar o convite à Ana @ 2026-11-20
- [ ] Revisão do contrato @ 2028-05-10
- [ ] Escrever o roteiro
- [ ] Ginástica @ 2026-11-02 07:00-08:00 #foco 🔁 semana ⏭ 2026-12-07
- [ ] Aula de violão @ 2026-10-05 19:00 #lembrete 🔁 1w/2026-10-20
`,
    "Projeto Y/Conversa com a Bia.md": `---
agenda: 2026-12-03 15:00-16:00
---
# Conversa com a Bia

Falar sobre o lançamento.
`,
  };
  const HOJE = { day: "2026-12-01" };
  const titles = (r: { items: CalendarItem[] }) => r.items.map((i) => i.title);

  test("acha pelo título sem acento nem maiúscula, cada palavra em qualquer ordem", async () => {
    const { cal } = await open(BUSCA, { today: HOJE });
    expect(titles(await cal.search({ query: "orcamento" }))).toEqual(["Revisar o orçamento"]);
    expect(titles(await cal.search({ query: "ORÇAMENTO revisar" }))).toEqual(["Revisar o orçamento"]);
    // "revis" está nos dois títulos: o de 2026 vem antes do de 2028.
    expect(titles(await cal.search({ query: "  revis  " }))).toEqual(["Revisar o orçamento", "Revisão do contrato"]);
    expect(titles(await cal.search({ query: "orçamento contrato" }))).toEqual([]);
  });

  test("acha pelo projeto e pelo texto do item: as linhas recuadas embaixo dele, ou o corpo da nota com agenda:", async () => {
    const { cal } = await open(BUSCA, { today: HOJE });
    expect(titles(await cal.search({ query: "planilha" }))).toEqual(["Revisar o orçamento"]);
    expect(titles(await cal.search({ query: "lancamento" }))).toEqual(["Conversa com a Bia"]);
    expect(titles(await cal.search({ query: "projeto y" }))).toEqual(["Conversa com a Bia"]);
    // O texto da linha de outro item não conta: a "planilha" é só do orçamento.
    expect(titles(await cal.search({ query: "planilha convite" }))).toEqual([]);
  });

  test("em todo o período, além dos 62 dias do calendar.items, e sem as pendências sem data", async () => {
    const { cal } = await open(BUSCA, { today: HOJE });
    const r = await cal.search({ query: "contrato" });
    expect(r.items.map((i) => i.start)).toEqual(["2028-05-10"]);
    expect(titles(await cal.search({ query: "roteiro" }))).toEqual([]);
  });

  test("a ordem: de hoje em diante, do mais perto; depois os passados, do mais novo", async () => {
    const { cal } = await open(BUSCA, { today: HOJE });
    const r = await cal.search({ query: "projeto x" });
    expect(r.items.map((i) => `${i.title} ${i.start.slice(0, 10)}`)).toEqual([
      "Revisar o orçamento 2026-12-04",
      "Ginástica 2026-12-14",
      "Revisão do contrato 2028-05-10",
      "Mandar o convite à Ana 2026-11-20",
      "Aula de violão 2026-10-05",
    ]);
    expect(r.total).toBe(5);
  });

  test("numa repetição, a próxima vez a partir de hoje, pulando a feita (⏭), com o id que a grade mostra", async () => {
    const { cal } = await open(BUSCA, { today: HOJE });
    const [hit] = (await cal.search({ query: "ginastica" })).items;
    // A segunda 2026-12-07 está no ⏭: a próxima é a 2026-12-14, com a mesma hora e a mesma duração.
    expect(hit!.start).toBe("2026-12-14T07:00");
    expect(hit!.end).toBe("2026-12-14T08:00");
    expect(hit!.id).toMatch(/~2026-12-14$/);
    const week = await cal.items({ from: "2026-12-14", to: "2026-12-21" });
    expect(week.items.map((i) => i.id)).toContain(hit!.id);
    // A série que acabou (até 2026-10-20) mostra a primeira vez, também com o id da grade.
    const [ended] = (await cal.search({ query: "violao" })).items;
    expect(ended!.start).toBe("2026-10-05T19:00");
    const oct = await cal.items({ from: "2026-10-05", to: "2026-10-12" });
    expect(oct.items.map((i) => i.id)).toContain(ended!.id);
  });

  test("o pedido vazio não acha nada; o que não é texto é E_BAD_ARGS; até 30 achados, com o total", async () => {
    const lines = Array.from({ length: 35 }, (_, k) => `- [ ] Tarefa exemplo ${k + 1} @ ${addDays("2026-12-02", k)}`);
    const { cal } = await open({ ...BUSCA, "Projeto Z/Muitas.md": `# Muitas\n\n${lines.join("\n")}\n` }, { today: HOJE });
    expect(await cal.search({ query: "   " })).toEqual({ items: [], total: 0 });
    expect(await code(cal.search({ query: 42 as unknown as string }))).toBe("E_BAD_ARGS");
    const r = await cal.search({ query: "tarefa exemplo" });
    expect(r.items.length).toBe(30);
    expect(r.total).toBe(35);
    expect(r.items[0]!.title).toBe("Tarefa exemplo 1");
  });
});

describe("a busca, as peças (T34778)", () => {
  test("foldText tira o acento e a maiúscula; searchTerms divide e corta em 200 caracteres", () => {
    expect(foldText("Reunião ÁGIL Ção")).toBe("reuniao agil cao");
    expect(searchTerms("  Orçamento   Ana ")).toEqual(["orcamento", "ana"]);
    expect(searchTerms("a".repeat(250))).toEqual(["a".repeat(200)]);
    expect(searchTerms("")).toEqual([]);
  });
  test("searchHit: no título, no projeto, no texto ou em quem estava; sem palavras, nada", () => {
    const it = { title: "Retrospectiva", project: "Projeto X", people: ["Ana Souza"] };
    expect(searchHit(["ana"], it)).toBe(true);
    expect(searchHit(["projeto", "retro"], it)).toBe(true);
    expect(searchHit(["pauta"], it, "A pauta do mês")).toBe(true);
    expect(searchHit(["pauta"], it)).toBe(false);
    expect(searchHit([], it)).toBe(false);
  });
  test("pelo começo de cada palavra (T35736): \"ana\" acha Ana e análise, não semana nem banana", () => {
    const of = (title: string, text = "") => searchHit(searchTerms("ana"), { title, project: null }, text);
    expect(of("Ligar para a Ana")).toBe(true);
    expect(of("Análise de custos")).toBe(true);
    expect(of("Revisão da semana")).toBe(false);
    expect(of("Comprar banana")).toBe(false);
    // Depois de pontuação ou de outra linha também é começo; no meio de uma palavra do texto, não.
    expect(of("Café", "(Ana) confirmou")).toBe(true);
    expect(of("Café", "Fala com a Mariana")).toBe(false);
    // Cada palavra pelo começo, em qualquer ordem; um pedaço do começo basta.
    expect(searchHit(searchTerms("orc rev"), { title: "Revisar o orçamento", project: null })).toBe(true);
    expect(searchHit(searchTerms("visar"), { title: "Revisar o orçamento", project: null })).toBe(false);
    expect(searchHit(searchTerms("x"), { title: "Café", project: "Projeto X" })).toBe(true);
  });
  test("searchOrder e hitOf sem repetição", () => {
    const mk = (title: string, start: string): CalendarItem => ({ id: `n:a#0:${title}`, kind: "task", title, project: null, start, end: null, allDay: true, notify: "none", readOnly: false, source: null });
    const out = searchOrder([mk("b", "2026-11-30"), mk("c", "2026-12-05"), mk("a", "2026-12-01"), mk("d", "2026-11-02")], "2026-12-01");
    expect(out.map((i) => i.title)).toEqual(["a", "c", "b", "d"]);
    const one = mk("x", "2026-12-09");
    expect(hitOf(one, "2026-12-01")).toBe(one);
  });
});

describe("itens de vários dias (T34781, régua 10.4)", () => {
  test("trocar entre dia todo e com hora deixa cair o fim do outro tipo", () => {
    expect(rewriteWhen("Viagem @ 2026-12-01..2026-12-03", { allDay: false, start: "2026-12-01T10:00" }, "pt")).toBe("Viagem @ 2026-12-01 10:00");
    expect(rewriteWhen("Plantão @ 2026-12-01 22:00..2026-12-03 02:00", { allDay: true, start: "2026-12-01" }, "pt")).toBe("Plantão @ 2026-12-01");
  });

  test("a viagem de 3 dias que se repete toda semana aparece no Dia do meio dela, mesmo começando antes", () => {
    const it = parseWhen("Viagem @ 2026-12-01..2026-12-03 🔁 semana")!;
    const item = { ...it, id: "n:Oficina/Dias.md#1:x", path: "Oficina/Dias.md", line: 1 } as unknown as CalendarItem;
    expect(occurrences(item, "2026-12-10", "2026-12-11").map((o) => [o.start, o.end])).toEqual([["2026-12-08", "2026-12-10"]]);
    expect(occurrences(item, "2026-12-11", "2026-12-12")).toEqual([]);
  });

  test("a linha lê @ D..D2 (dia todo) e @ D HH:MM..D2 HH:MM, e escreve igual; o -HH:MM de sempre fica", () => {
    expect(parseWhen("Viagem @ 2026-12-01..2026-12-03")).toMatchObject({ title: "Viagem", start: "2026-12-01", end: "2026-12-03", allDay: true });
    expect(parseWhen("Plantão @ 2026-12-01 22:00..2026-12-03 02:00 #foco")).toMatchObject({ title: "Plantão", start: "2026-12-01T22:00", end: "2026-12-03T02:00", allDay: false, kind: "focus" });
    expect(parseWhen("Show @ 2026-12-01 22:00-02:00")).toMatchObject({ end: "2026-12-02T02:00" });
    // O fim antes do começo cai, e o item fica no começo; o fim sem hora no item com hora, ou com hora no dia todo, não é data.
    expect(parseWhen("Viagem @ 2026-12-03..2026-12-01")).toMatchObject({ start: "2026-12-03", end: null, allDay: true });
    expect(parseWhen("Plantão @ 2026-12-01 22:00..2026-12-03")).toBeNull();
    expect(parseWhen("Viagem @ 2026-12-01..2026-12-03 10:00")).toBeNull();
    expect(parseWhen("Show @ 2026-12-01 22:00-02:00..2026-12-03")).toBeNull();
    expect(whenToken("2026-12-01", "2026-12-03", true)).toBe("@ 2026-12-01..2026-12-03");
    expect(whenToken("2026-12-01", null, true)).toBe("@ 2026-12-01");
    expect(whenToken("2026-12-01T22:00", "2026-12-03T02:00", false)).toBe("@ 2026-12-01 22:00..2026-12-03 02:00");
    expect(whenToken("2026-12-01T22:00", "2026-12-02T02:00", false)).toBe("@ 2026-12-01 22:00-02:00");
    expect(whenToken("2026-12-01T11:00", "2026-12-02T11:00", false)).toBe("@ 2026-12-01 11:00-11:00");
    expect(whenToken("2026-12-01T11:00", "2026-12-02T12:00", false)).toBe("@ 2026-12-01 11:00..2026-12-02 12:00");
    for (const t of ["@ 2026-12-01..2026-12-03", "@ 2026-12-01 22:00..2026-12-03 02:00", "@ 2026-12-01 11:00..2026-12-02 12:00"]) {
      const w = parseWhen(`x ${t}`)!;
      expect(whenToken(w.start, w.end, w.allDay)).toBe(t);
    }
  });

  test("o último dia e o dia N de M", () => {
    expect(lastDayOf({ start: "2026-12-01", end: "2026-12-03", allDay: true })).toBe("2026-12-03");
    expect(lastDayOf({ start: "2026-12-01T22:00", end: "2026-12-03T00:00", allDay: false })).toBe("2026-12-02");
    expect(dayCountOf({ start: "2026-12-01", end: "2026-12-03", allDay: true }, "2026-12-02")).toEqual({ n: 2, of: 3 });
    expect(dayCountOf({ start: "2026-12-01T10:00", end: null, allDay: false }, "2026-12-01")).toEqual({ n: 1, of: 1 });
  });

  test("a viagem de três dias entra em cada dia; arrastar leva o último dia; o fim pelo update; o fim antes do começo, recusa", async () => {
    const nota = "# Viagens\n\n- [ ] Viagem à serra @ 2026-12-01..2026-12-03 #lembrete\n";
    const { cal, read } = await open({ "Projeto X/Viagens.md": nota });
    const dayItems = async (d: string) => (await cal.items({ from: d, to: addDays(d, 1) })).items.filter((i) => i.title === "Viagem à serra");
    for (const d of ["2026-12-01", "2026-12-02", "2026-12-03"]) expect((await dayItems(d)).length).toBe(1);
    expect((await dayItems("2026-12-04")).length).toBe(0);
    const it = (await dayItems("2026-12-02"))[0]!;
    expect(it).toMatchObject({ start: "2026-12-01", end: "2026-12-03", allDay: true });
    const moved = await cal.update({ id: it.id, start: "2026-12-08" });
    expect(moved).toMatchObject({ start: "2026-12-08", end: "2026-12-10", allDay: true });
    expect(read("Projeto X/Viagens.md")).toContain("- [ ] Viagem à serra @ 2026-12-08..2026-12-10 #lembrete\n");
    const longer = await cal.update({ id: moved.id, end: "2026-12-12" });
    expect(read("Projeto X/Viagens.md")).toContain("@ 2026-12-08..2026-12-12");
    expect(await code(cal.update({ id: longer.id, end: "2026-12-07" }))).toBe("E_BAD_ARGS");
    // O mesmo dia volta a um dia só pelo end null.
    await cal.update({ id: longer.id, end: null });
    expect(read("Projeto X/Viagens.md")).toContain("- [ ] Viagem à serra @ 2026-12-08 #lembrete\n");
  });

  test("criar com hora por mais de 24 h, e o dia todo de vários dias; a nota com agenda: de vários dias", async () => {
    const { cal, read } = await open({ "Projeto X/Pendências.md": "# Projeto X\n" });
    await cal.create({ kind: "focus", title: "Plantão", project: "Projeto X", start: "2026-12-01T22:00", end: "2026-12-03T02:00" });
    await cal.create({ kind: "reminder", title: "Feira de livros", project: "Projeto X", start: "2026-12-05", end: "2026-12-07", allDay: true });
    const txt = read("Projeto X/Pendências.md");
    expect(txt).toContain("Plantão @ 2026-12-01 22:00..2026-12-03 02:00 #foco");
    expect(txt).toContain("Feira de livros @ 2026-12-05..2026-12-07 #lembrete");
    const note = await cal.create({ kind: "note", title: "Congresso", project: "Projeto X", start: "2026-12-10", end: "2026-12-12", allDay: true });
    expect(note).toMatchObject({ start: "2026-12-10", end: "2026-12-12", allDay: true });
    expect(read("Projeto X/Congresso.md")).toContain('agenda: "2026-12-10..2026-12-12"');
    const moved = await cal.update({ id: note.id, start: "2026-12-11" });
    expect(moved).toMatchObject({ start: "2026-12-11", end: "2026-12-13" });
    // O fim de dia num item com hora, e um fim com hora num início de dia, são recusados.
    expect(await code(cal.create({ kind: "task", title: "x", start: "2026-12-01T10:00", end: "2026-12-03" }))).toBe("E_BAD_ARGS");
  });

  test("a repetição semanal de dois dias: cada vez tem os dois dias", async () => {
    const { cal } = await open({ "Projeto X/Rotina.md": "- Retiro @ 2026-12-05..2026-12-06 #foco 🔁 semana\n" });
    const got = (await cal.items({ from: "2026-12-05", to: "2026-12-20" })).items.filter((i) => i.title === "Retiro");
    expect(got.map((i) => `${i.start}..${i.end}`)).toEqual(["2026-12-05..2026-12-06", "2026-12-12..2026-12-13", "2026-12-19..2026-12-20"]);
  });
});
