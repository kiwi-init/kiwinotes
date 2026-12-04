// O Kiwi apaga uma nota para a lixeira dele (spec #104, L8, T558), sobre um cofre de verdade num tmp, as mesmas
// capacidades das janelas (`uiCapabilities`), o histórico de versões e o registro do agente. As escritas são as
// ferramentas do Kiwi de verdade (`runKiwiTool`), como o agente falso as chama; nenhum agente roda aqui. Notas inventadas.
//
// - apagar → a nota vai para `.kiwi-lixeira/`, e não para o Lixo do macOS; o desfazer a traz de volta, também com o app
//   reiniciado no meio;
// - na lixeira, ela não é nota viva: fora da busca, da lista e do ler do agente, do calendário e dos links;
// - o nome ocupado na volta: "Ideias 2", com as Versões certas em cada uma;
// - a versão que mudou, a reunião e a sessão só de leitura: nada é apagado.

import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { uiCapabilities } from "../bun/ui-capabilities.ts";
import { calendarService } from "../bun/calendar.ts";
import { homeToday } from "../bun/home.ts";
import { homePending } from "../bun/home-pending.ts";
import { KIWI_TRASH_DIR, Vault } from "../notes/vault.ts";
import { NoteVersions } from "../notes/versions.ts";
import { DEFAULT_SETTINGS } from "../store/settings.ts";
import { AgentActivity } from "./activity.ts";
import { viewChange } from "./change-view.ts";
import { LiveWrites, liveWriter } from "./live-write.ts";
import { readerFromCapabilities } from "./tools/reader.ts";
import { runKiwiCall } from "./tools/kiwi-tool.ts";
import { runKiwiTool, ToolError } from "./tools/tools.ts";
import { writerFromCapabilities } from "./tools/writer.ts";
import { undo, undoNotesFromCapabilities } from "./undo.ts";
import { tempDir } from "../../test/tmp.ts";

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

const RASCUNHO = "# Rascunho\n\nUma ideia velha.\n\n- [ ] Revisar a proposta @ 2026-11-27 10:00\n";
const INDICE = "# Índice\n\nVer [[Rascunho]] e [[Plano]].\n";
const PLANO = "# Plano\n\nO plano do Projeto X.\n";
const MEETING = "---\ntype: meeting\ndate: 2026-11-10\nduration: 60\n---\n\n## Minhas notas\n\norçamento\n";

type Caps = Record<string, (a: unknown) => unknown>;

/** O app aberto sobre `base`: o cofre, as capacidades, o registro e o agente. Abrir de novo é o app reiniciado. */
async function boot(base: string) {
  const root = path.join(base, "KiwiNotes");
  const v = new Vault({ root, debounceMs: 20, trash: async () => { throw new Error("nada vai ao Lixo do macOS aqui"); } });
  const versions = new NoteVersions({ dir: path.join(base, "history"), minGapMs: 0 });
  const caps = uiCapabilities({
    dictionary: { load: async () => [], save: async (t) => t },
    snippets: { load: async () => [], save: async (s) => s },
    history: { search: async () => ({ entries: [] }), delete: async () => true, get: async () => null },
    dictationNotes: { toNew: async () => { throw new Error("not used"); }, append: async () => { throw new Error("not used"); } },
    settings: { load: async () => ({ ...DEFAULT_SETTINGS, notesShortcut: null }), save: async () => ({ ...DEFAULT_SETTINGS, notesShortcut: null }) },
    clipboardWrite: () => {},
    notes: v,
    versions,
  }) as Caps;
  cleanups.push(() => v.close());
  await caps["notes.list"]!({});
  const activity = new AgentActivity({ dir: path.join(base, "agent", "activity") });
  const reader = readerFromCapabilities(caps as never);
  // O escritor como o serviço do agente o usa: embrulhado pelo Kiwi ao vivo (o app real perdia o apagar aí).
  const writer = liveWriter(writerFromCapabilities(caps as never), new LiveWrites(), () => null);
  const notes = undoNotesFromCapabilities(caps as never);
  const journal = (id: string) => ({ keep: (_p: string, before: string) => activity.keep(id, before), drop: (c: string) => activity.drop(c) });
  return {
    root,
    v,
    caps,
    versions,
    activity,
    reader,
    /** Uma ação do Kiwi no pedido `id`, e o registro anota a mudança, como o serviço faz. */
    run: async (id: string, tool: string, args: unknown) => {
      const r = await runKiwiTool({ reader, writer, journal: journal(id) }, tool, args);
      if (r.change) await activity.change(id, r.change);
      return r;
    },
    undo: (id: string, change?: number) => undo({ activity, notes }, id, change),
    view: (id: string, change: number) => viewChange({ activity, notes }, id, change),
    read: (rel: string) => readFileSync(path.join(root, rel), "utf8"),
    has: (rel: string) => existsSync(path.join(root, rel)),
    versionTexts: async (p: string) => {
      const list = ((await caps["notes.versions"]!({ path: p })) as { versions: { id: string }[] }).versions;
      const out: string[] = [];
      for (const x of list) out.push(((await caps["notes.version"]!({ path: p, id: x.id })) as { content: string }).content);
      return out;
    },
  };
}

const FILES = { "Projetos/Rascunho.md": RASCUNHO, "Índice.md": INDICE, "Plano.md": PLANO, "Reuniões/Orçamento.md": MEETING };

async function setup(files: Record<string, string> = FILES) {
  const base = tempDir("kiwi-lixeira-");
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(base, "KiwiNotes", rel)), { recursive: true });
    writeFileSync(path.join(base, "KiwiNotes", rel), content);
  }
  return { base, ...(await boot(base)) };
}

/** O agente lê e apaga a nota no pedido `id`. */
async function trash(t: Awaited<ReturnType<typeof boot>>, id: string, p: string) {
  await t.activity.begin(id, `apague ${p}`);
  const { versao } = (await t.run(id, "notes_read", { path: p })).value as { versao: string };
  return t.run(id, "notes_trash", { path: p, version: versao });
}

describe("a lixeira do Kiwi (spec #104, L8, T558)", () => {
  test("apagar leva a nota para a lixeira do Kiwi, e o desfazer a traz de volta, também com o app reiniciado no meio", async () => {
    const t = await setup();
    const r = await trash(t, "p1", "Projetos/Rascunho.md");
    expect(r.value).toMatchObject({ path: "Projetos/Rascunho.md", apagada: true });
    expect(r.change).toMatchObject({ kind: "trashed", path: `${KIWI_TRASH_DIR}/Projetos/Rascunho.md`, from: "Projetos/Rascunho.md", before: RASCUNHO.length, after: 0 });
    expect(t.has("Projetos/Rascunho.md")).toBe(false);
    expect(t.read(`${KIWI_TRASH_DIR}/Projetos/Rascunho.md`)).toBe(RASCUNHO);
    // A Atividade: o [Ver] mostra o texto apagado.
    expect(await t.view("p1", 1)).toMatchObject({ kind: "trashed", from: "Projetos/Rascunho.md", state: "exact", before: RASCUNHO, after: "" });

    // O app reinicia: o cofre, as capacidades e o registro novos, sobre os mesmos arquivos. A nota segue na lixeira.
    t.v.close();
    const again = await boot(t.base);
    expect(again.has(`${KIWI_TRASH_DIR}/Projetos/Rascunho.md`)).toBe(true);
    expect(await again.undo("p1")).toEqual({ request: "p1", notes: [{ path: "Projetos/Rascunho.md", result: "untrashed", changes: [1] }] });
    expect(again.read("Projetos/Rascunho.md")).toBe(RASCUNHO);
    expect(again.has(`${KIWI_TRASH_DIR}/Projetos`)).toBe(false);
    // De volta, ela é nota viva de novo.
    expect(((await again.caps["notes.get"]!({ path: "Projetos/Rascunho.md" })) as { content: string }).content).toBe(RASCUNHO);
    // Desfazer de novo: nada muda.
    expect((await again.undo("p1")).notes[0]).toMatchObject({ result: "already" });
  });

  test("na lixeira, a nota não é nota viva: fora da busca, da lista e do ler do agente, do calendário e dos links", async () => {
    const t = await setup();
    const cal = calendarService(async () => ({ notes: t.v, meetings: t.v, liveSession: null, locale: "pt" }), () => "2026-11-01");
    const titles = async () => (await cal.items({ from: "2026-11-26", to: "2026-11-30" })).items.map((i) => i.title);
    expect(await titles()).toEqual(["Revisar a proposta"]);

    await trash(t, "p1", "Projetos/Rascunho.md");
    // A busca das Notas e a lista.
    expect(JSON.stringify(await t.caps["notes.search"]!({ query: "ideia velha" }))).not.toContain("Rascunho");
    expect(JSON.stringify(await t.caps["notes.list"]!({}))).not.toContain("Rascunho");
    // A busca pelo sentido: mesmo com o modelo apontando para ela (um vetor velho, ou o caminho na lixeira), não vem.
    const near = [{ path: "Projetos/Rascunho.md", chunk: 0, score: 0.9, near: true }, { path: `${KIWI_TRASH_DIR}/Projetos/Rascunho.md`, chunk: 0, score: 0.8, near: true }];
    expect(t.v.search("ideia velha", 20, near).map((h) => h.path)).toEqual([]);
    expect(t.v.semanticDocuments().map((d) => d.path)).not.toContain("Projetos/Rascunho.md");
    // O agente: o achar pelo nome, a busca no texto, a pasta e o ler.
    const kiwi = (raw: unknown) => runKiwiCall({ reader: t.reader }, raw, { writes: false, proposes: false, memory: false }).then((r) => JSON.stringify(r.value), (e: ToolError) => e.code);
    expect(await kiwi({ fazer: "achar", alvo: "Rascunho" })).not.toContain(KIWI_TRASH_DIR);
    expect(await kiwi({ fazer: "achar", alvo: "ideia velha", opcoes: { como: "texto" } })).not.toContain("Rascunho");
    expect(await kiwi({ fazer: "achar", alvo: "Projetos", opcoes: { como: "pasta" } })).not.toContain("Rascunho");
    expect(await kiwi({ fazer: "ler", alvo: "Projetos/Rascunho.md" })).toBe("E_NOT_FOUND");
    expect(await kiwi({ fazer: "ler", alvo: `${KIWI_TRASH_DIR}/Projetos/Rascunho.md` })).not.toMatch(/Uma ideia velha/);
    // O calendário: a linha com data da nota apagada não vira item.
    expect(await titles()).toEqual([]);
    // Os links: o [[Rascunho]] do Índice fica quebrado, sem apontar para a lixeira, e o Índice não muda.
    expect(await t.caps["notes.resolve"]!({ link: "Rascunho" })).toBeNull();
    expect(t.read("Índice.md")).toBe(INDICE);

    await t.undo("p1");
    expect(await titles()).toEqual(["Revisar a proposta"]);
    expect(await t.caps["notes.resolve"]!({ link: "Rascunho" })).toBe("Projetos/Rascunho.md");
  });

  test("na lixeira, as rotinas e as sugestões da aba Início não a veem: nem o projeto, nem as pendências, nem as recentes", async () => {
    // A pasta Projetos é um projeto, com o Rascunho como nota principal.
    const t = await setup({ ...FILES, ".kiwi/projects.json": JSON.stringify({ version: 1, projects: [{ folder: "Projetos", main: "Projetos/Rascunho.md" }] }) });
    const src = { notes: t.v, meetings: t.v, history: { search: async () => ({ entries: [] }) }, liveSession: null, now: Date.now() } as never;
    const projeto = () => runKiwiCall({ reader: t.reader }, { fazer: "ler", alvo: "Projetos", opcoes: { como: "projeto" } }, { writes: false, proposes: false, memory: false }).then((r) => JSON.stringify(r.value), (e: ToolError) => e.code);
    const pendentes = async () => (await homePending(src)).groups.map((g) => g.path);
    const recentes = async () => {
      const h = await homeToday(src);
      return [h.continue?.path, ...h.editedToday.map((n) => n.path)];
    };
    expect(await projeto()).toContain("Rascunho");
    expect(await pendentes()).toContain("Projetos/Rascunho.md");
    expect(await recentes()).toContain("Projetos/Rascunho.md");

    await trash(t, "p1", "Projetos/Rascunho.md");
    // A rotina lê pelas ferramentas do Kiwi: o ler/projeto (e o achar/pasta, no teste de cima) não a mostram.
    expect(await projeto()).not.toContain("Rascunho");
    // A aba Início: as pendências (o "- [ ]" dela) e o "continuar"/editadas hoje.
    expect(await pendentes()).not.toContain("Projetos/Rascunho.md");
    expect(JSON.stringify(await recentes())).not.toContain("Rascunho");
  });

  test("o caminho reaproveitado: a nota nova começa sem histórico, e a apagada volta como \"Plano 2\" com o dela", async () => {
    const t = await setup();
    // O Plano tem uma versão de antes (a pessoa o mudou pelas Notas).
    const cur = (await t.caps["notes.get"]!({ path: "Plano.md" })) as { version: string };
    await t.caps["notes.save"]!({ path: "Plano.md", content: `${PLANO}\nMais uma linha.\n`, baseVersion: cur.version, snapshot: true });
    expect(await t.versionTexts("Plano.md")).toContain(PLANO);

    await trash(t, "p1", "Plano.md");
    // A pessoa cria outro "Plano" no mesmo lugar: ele não herda as Versões do apagado.
    await t.caps["notes.create"]!({ folder: "", title: "Plano", content: "# Plano novo\n" });
    expect(await t.versionTexts("Plano.md")).toEqual([]);

    expect(await t.undo("p1")).toEqual({ request: "p1", notes: [{ path: "Plano.md", result: "untrashed", changes: [1], as: "Plano 2.md" }] });
    expect(t.read("Plano.md")).toBe("# Plano novo\n");
    expect(t.read("Plano 2.md")).toBe(`${PLANO}\nMais uma linha.\n`);
    // As Versões do apagado voltaram com ele.
    expect(await t.versionTexts("Plano 2.md")).toContain(PLANO);
    expect(await t.versionTexts("Plano.md")).toEqual([]);
  });

  test("a nota aberta no editor: a janela fica sabendo, o salvar dela não recria a nota, e na volta ele grava", async () => {
    const t = await setup();
    // A janela das Notas abriu o Plano e ouve as mudanças do cofre.
    const opened = (await t.caps["notes.get"]!({ path: "Plano.md" })) as { version: string };
    const heard: string[][] = [];
    const off = t.v.onChanged((paths) => heard.push(paths));
    cleanups.push(off);

    await trash(t, "p1", "Plano.md");
    expect(heard.flat()).toContain("Plano.md");
    // O salvar da janela com a versão que ela tinha (a pessoa digitou depois): a nota não existe mais, e nada é criado
    // no caminho dela. A janela mostra o aviso de nota apagada e guarda o texto (NotesApp, "notes.gone").
    const save = await Promise.resolve(t.caps["notes.save"]!({ path: "Plano.md", content: `${PLANO}digitado\n`, baseVersion: opened.version })).then(
      () => "ok",
      (e: { code?: string }) => e.code,
    );
    expect(save).toBe("E_NOT_FOUND");
    expect(t.has("Plano.md")).toBe(false);

    // O desfazer: a nota volta na mesma versão que a janela tinha, e o salvar dela passa.
    heard.length = 0;
    await t.undo("p1");
    expect(heard.flat()).toContain("Plano.md");
    expect(((await t.caps["notes.get"]!({ path: "Plano.md" })) as { version: string }).version).toBe(opened.version);
    expect(await t.caps["notes.save"]!({ path: "Plano.md", content: `${PLANO}digitado\n`, baseVersion: opened.version })).toMatchObject({ saved: true });
    expect(t.read("Plano.md")).toBe(`${PLANO}digitado\n`);
  });

  test("dois apagados com o mesmo nome: o segundo ganha um número na lixeira, e cada um volta ao seu", async () => {
    const t = await setup();
    await trash(t, "p1", "Plano.md");
    await t.caps["notes.create"]!({ folder: "", title: "Plano", content: "# Outro plano\n" });
    const r = await trash(t, "p2", "Plano.md");
    expect(r.change!.path).toBe(`${KIWI_TRASH_DIR}/Plano 2.md`);
    // A lista diz de onde cada uma saiu (revisão #837): as duas vieram de "Plano.md", e não do "Plano 2" da lixeira.
    const list = ((await t.caps["notes.kiwiTrashList"]!({})) as { items: { path: string; trashPath: string }[] }).items;
    expect(list.map((i) => [i.trashPath, i.path]).sort()).toEqual([[`${KIWI_TRASH_DIR}/Plano 2.md`, "Plano.md"], [`${KIWI_TRASH_DIR}/Plano.md`, "Plano.md"]]);
    expect((await t.run("p2", "notes_trash_list", {})).value).toMatchObject({ total: 2, notas: [{ de: "Plano.md" }, { de: "Plano.md" }] });
    expect((await t.undo("p2")).notes[0]).toMatchObject({ result: "untrashed", path: "Plano.md" });
    expect(t.read("Plano.md")).toBe("# Outro plano\n");
    expect((await t.undo("p1")).notes[0]).toMatchObject({ result: "untrashed", as: "Plano 2.md" });
    expect(t.read("Plano 2.md")).toBe(PLANO);
  });

  test("a versão que mudou, uma reunião e um arquivo que não é nota: nada é apagado", async () => {
    const t = await setup();
    await t.activity.begin("p1", "apague");
    const err = (p: Promise<unknown>) => p.then(() => "ok", (e: ToolError) => e.code);
    expect(await err(t.run("p1", "notes_trash", { path: "Plano.md", version: "0000000000000000" }))).toBe("E_CHANGED");
    const { versao } = (await t.run("p1", "notes_read", { path: "Reuniões/Orçamento.md" })).value as { versao: string };
    expect(await err(t.run("p1", "notes_trash", { path: "Reuniões/Orçamento.md", version: versao }))).toBe("E_MEETING_NOTE");
    expect(await err(t.run("p1", "notes_trash", { path: "Plano.txt", version: "x" }))).toBe("E_BAD_ARGS");
    expect(t.read("Plano.md")).toBe(PLANO);
    expect(t.has("Reuniões/Orçamento.md")).toBe(true);
    expect(t.has(KIWI_TRASH_DIR)).toBe(false);
    expect((await t.activity.get("p1"))!.changes).toEqual([]);
  });

  test("mudada na lixeira depois de apagada, ela fica lá; e a sessão só de leitura não tem o apagar nem a lixeira", async () => {
    const t = await setup();
    await trash(t, "p1", "Plano.md");
    writeFileSync(path.join(t.root, KIWI_TRASH_DIR, "Plano.md"), "mudou por fora\n");
    expect((await t.undo("p1")).notes[0]).toMatchObject({ result: "refused", reason: "E_CHANGED" });
    expect(t.has("Plano.md")).toBe(false);

    for (const raw of [{ fazer: "escrever", alvo: "Índice.md", opcoes: { como: "apagar", versao: "x" } }, { fazer: "achar", opcoes: { como: "lixeira" } }]) {
      const code = await runKiwiCall({ reader: t.reader }, raw, { writes: false, proposes: false, memory: false }).then(() => "ok", (e: ToolError) => e.code);
      expect(code).toBe("E_NOT_ALLOWED");
    }
    expect(t.read("Índice.md")).toBe(INDICE);
  });
});
