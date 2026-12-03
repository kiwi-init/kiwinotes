// O `.md` de fora do cofre aberto pelo Finder (spec #1141 A, D1, T1337) fica fora do agente: pelo servidor MCP de
// verdade, sobre as mesmas capacidades das janelas, com o avulso aberto na lista. O caminho `//avulso/…` volta recusado
// na leitura e na escrita, a busca não o acha, e nenhuma capacidade `opened.*` passa pelo leitor ou pelo escritor
// (lead #1359). Tudo num tmp, com texto inventado; nenhum agente, nenhuma rede além do 127.0.0.1.

import { afterEach, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { uiCapabilities } from "../../bun/ui-capabilities.ts";
import { directInvoke } from "../../bun/ui-engine.ts";
import { OpenedFiles } from "../../notes/opened.ts";
import { Vault } from "../../notes/vault.ts";
import { DEFAULT_SETTINGS } from "../../store/settings.ts";
import { tempDir } from "../../../test/tmp.ts";
import { asKiwi } from "./as-kiwi.ts";
import { READER_CAPABILITIES, readerFromCapabilities } from "./reader.ts";
import { KiwiToolServer, type KiwiMcpServerConfig } from "./server.ts";
import { writerFromCapabilities } from "./writer.ts";

const servers: KiwiToolServer[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.stop();
});

/** Uma palavra que só o avulso tem: se a busca do agente a achar, o avulso vazou. */
const ONLY_OUTSIDE = "xilofonequadrado";

async function setup() {
  const base = tempDir("kiwi-opened-agent-");
  const root = path.join(base, "Notas");
  const outside = path.join(base, "Documentos");
  mkdirSync(root, { recursive: true });
  mkdirSync(outside, { recursive: true });
  writeFileSync(path.join(root, "Ideias.md"), "# Ideias\n\nideias soltas sobre gatos\n");
  const looseFile = path.join(outside, "Leia-me.md");
  writeFileSync(looseFile, `# Leia-me\n\nexemplo de fora com ${ONLY_OUTSIDE}\n`);
  const v = new Vault({ root, debounceMs: 20, trash: async () => {} });
  const opened = new OpenedFiles({ root: async () => root });
  const caps = uiCapabilities({
    dictionary: { load: async () => [], save: async (t) => t },
    snippets: { load: async () => [], save: async (s) => s },
    history: { search: async () => ({ entries: [] }), delete: async () => true, get: async () => null },
    dictationNotes: { toNew: async () => { throw new Error("not used"); }, append: async () => { throw new Error("not used"); } },
    settings: { load: async () => ({ ...DEFAULT_SETTINGS, notesShortcut: null }), save: async () => ({ ...DEFAULT_SETTINGS, notesShortcut: null }) },
    clipboardWrite: () => {},
    notes: v,
    opened,
  });
  // As capacidades que o leitor e o escritor chamam, anotadas.
  const called = new Set<string>();
  const recorded = new Proxy(caps as Record<string, (a: unknown) => unknown>, {
    get: (t, cap: string) => (args: unknown) => {
      called.add(cap);
      return t[cap]!(args);
    },
  });
  // O escritor ligado, com um registro de mentira da cópia de antes: a escrita é recusada pelo caminho, não por estar desligada.
  const journal = { keep: async () => "copia-1", drop: async () => {} };
  const server = new KiwiToolServer({ reader: readerFromCapabilities(recorded as never), writer: writerFromCapabilities(recorded as never), journal });
  servers.push(server);
  const config = server.start();
  const r = await opened.receive([pathToFileURL(looseFile).href]);
  return { root, looseFile, caps, config, called, loosePath: r.show! };
}

let id = 0;
async function tool(config: KiwiMcpServerConfig, name: string, args: unknown = {}): Promise<{ value: any; error?: string }> {
  const h = Object.fromEntries(config.headers.map((x) => [x.name, x.value]));
  const res = await fetch(config.url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...h },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method: "tools/call", params: asKiwi(name, args) }),
  });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { result: { content: { text: string }[]; isError?: boolean } };
  const text = body.result.content[0]!.text;
  return body.result.isError ? { value: null, error: text } : { value: JSON.parse(text) };
}

test("o leitor do agente não conhece as opened.*", () => {
  expect(READER_CAPABILITIES.some((c) => c.startsWith("opened."))).toBe(false);
});

test("a janela abre o avulso pelas opened.*, e a notes.get recusa o mesmo caminho", async () => {
  const { caps, loosePath } = await setup();
  const call = (cap: string, args: unknown) => directInvoke(caps, cap, args);
  expect(loosePath).toStartWith("//avulso/");
  expect(await call("opened.get", { path: loosePath })).toMatchObject({ ok: true, value: { title: "Leia-me", outside: expect.any(String) } });
  expect(await call("opened.list", {})).toMatchObject({ ok: true, value: { items: [{ kind: "loose", name: "Leia-me" }] } });
  expect((await call("notes.get", { path: loosePath })).ok).toBe(false);
  expect((await call("notes.save", { path: loosePath, content: "x", baseVersion: "y" })).ok).toBe(false);
  expect((await call("notes.backlinks", { path: loosePath })).ok).toBe(false);
});

test("o agente pede //avulso/… pela ferramenta de ler nota e recebe a recusa (lead #1359)", async () => {
  const { config, called, loosePath } = await setup();
  const r = await tool(config, "notes_read", { path: loosePath });
  expect(r.value).toBeNull();
  expect(r.error).toStartWith("E_OUTSIDE_VAULT");
  expect(r.error).not.toContain(ONLY_OUTSIDE);
  // Nem pelo sumário, nem pelo arquivo (que tira as barras do começo e procura `avulso/…` dentro do cofre).
  const outline = await tool(config, "notes_outline", { path: loosePath });
  expect(outline.error).toStartWith("E_OUTSIDE_VAULT");
  const file = await tool(config, "files_read", { caminho: loosePath });
  expect(file.value).toBeNull();
  expect(file.error).toStartWith("E_BAD_ARGS");
  expect(file.error).not.toContain(ONLY_OUTSIDE);
  expect([...called].filter((c) => c.startsWith("opened."))).toEqual([]);
});

test("o agente não escreve no avulso, e o arquivo fica como estava", async () => {
  const { config, looseFile, called, loosePath } = await setup();
  const before = readFileSync(looseFile, "utf8");
  const r = await tool(config, "notes_write", { path: loosePath, text: "trocado pelo agente", version: "qualquer" });
  expect(r.value).toBeNull();
  expect(r.error).toStartWith("E_OUTSIDE_VAULT");
  expect(readFileSync(looseFile, "utf8")).toBe(before);
  expect([...called].filter((c) => c.startsWith("opened."))).toEqual([]);
});

test("a busca e a lista do agente não acham o avulso", async () => {
  const { config, called } = await setup();
  const search = await tool(config, "notes_search", { query: ONLY_OUTSIDE });
  expect(JSON.stringify(search.value ?? search.error)).not.toContain("Leia-me");
  const list = await tool(config, "notes_list", {});
  expect(JSON.stringify(list.value)).not.toContain("Leia-me");
  expect(JSON.stringify(list.value)).toContain("Ideias");
  expect([...called].filter((c) => c.startsWith("opened."))).toEqual([]);
});
