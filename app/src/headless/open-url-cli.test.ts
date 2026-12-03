// O `.md` aberto pelo Finder (spec #1141 A, T1337), pelo headless de ponta a ponta: o `cli open-url` faz o papel do
// `open-url` da engine. Nada abre janela, nada muda o app padrão do Mac: --no-helper, dados e arquivos num tmp, com
// nomes e textos inventados.

import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { tempDir } from "../../test/tmp.ts";

const appDir = path.resolve(import.meta.dirname, "..", "..");
const PER_CALL_MS = 10_000;

describe("o .md aberto pelo Finder, pelo headless (spec #1141 A)", () => {
  const scratch = tempDir("kn-open-url-");
  const data = path.join(scratch, "data");
  const outside = path.join(scratch, "Documentos", "Projeto X");
  mkdirSync(outside, { recursive: true });
  afterAll(async () => {
    await cli(["stop"]);
    rmSync(scratch, { recursive: true, force: true });
  }, PER_CALL_MS * 2);

  async function cli(args: string[]): Promise<{ code: number; out: string; json: Record<string, unknown> | null }> {
    const p = Bun.spawn([process.execPath, path.join(appDir, "scripts", "cli.ts"), ...args, "--data", data], {
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, KIWI_HEADLESS_DATA: "", KIWI_FAKE_AGENT: "1" },
    });
    const out = await new Response(p.stdout).text();
    const code = await p.exited;
    let json: Record<string, unknown> | null = null;
    try {
      json = JSON.parse(out);
    } catch {
      json = null;
    }
    return { code, out, json };
  }

  test(
    "dentro do cofre, fora dele, o que não existe e vários de uma vez; o avulso salvo no lugar e fora da busca",
    async () => {
      // Uma cópia de antes de 40 dias, que sobrou de uma gravação que caiu: a abertura do app a apaga (lead #1603).
      const stale = path.join(data, "avulsos-antes", "0123456789abcdef-00000000.antes");
      mkdirSync(path.dirname(stale), { recursive: true });
      writeFileSync(stale, "# de antes\n");
      const old = (Date.now() - 40 * 24 * 60 * 60 * 1000) / 1000;
      utimesSync(stale, old, old);
      expect((await cli(["start", "--no-helper"])).code).toBe(0);
      expect(await cli(["invoke", "notes.create", JSON.stringify({ title: "Plano", content: "# Plano\n\nmarço\n" })])).toMatchObject({ code: 0 });
      const vaultNote = path.join(data, "vault", "Plano.md");
      const loose = path.join(outside, "Leia-me.md");
      writeFileSync(loose, "# Leia-me\n\nexemplo de fora com xilofonequadrado\n");

      for (let i = 0; i < 50 && existsSync(stale); i++) await Bun.sleep(20);
      expect(existsSync(stale)).toBe(false);

      // Uso errado: sem arquivo.
      expect((await cli(["open-url"])).code).toBe(2);

      // Vários de uma vez, com um caminho e dois file:// (o que não existe vira aviso, sem quebrar).
      const r = await cli(["open-url", loose, pathToFileURL(vaultNote).href, pathToFileURL(path.join(outside, "sumiu.md")).href]);
      expect(r.code).toBe(0);
      const value = r.json!.value as { show: string; items: { id: string; kind: string; path?: string; reason?: string; where?: string }[] };
      expect(value.items.map((i) => i.kind)).toEqual(["loose", "note", "problem"]);
      expect(value.items[1]).toMatchObject({ path: "Plano.md" });
      expect(value.items[2]).toMatchObject({ reason: "missing" });
      expect(value.show).toMatch(/^\/\/avulso\/[0-9a-f]{16}\/Leia-me\.md$/);

      // O hub ligado iria às Notas no primeiro que abriu, pelo `hub.navigate` de sempre; a lista nova vai às janelas.
      const events = await cli(["events"]);
      expect(events.out).toContain('"opened.changed"');
      const navigate = events.out.split("\n").filter((l) => l.includes('"hub.navigate"'));
      expect(navigate.at(-1)).toContain(`"path":"${value.show}"`);

      // A janela lê e salva o avulso pelas opened.*, no próprio arquivo.
      const got = await cli(["invoke", "opened.get", JSON.stringify({ path: value.show })]);
      expect(got.json).toMatchObject({ ok: true, value: { title: "Leia-me", outside: expect.stringContaining("Projeto X") } });
      const version = (got.json!.value as { version: string }).version;
      const saved = await cli(["invoke", "opened.save", JSON.stringify({ path: value.show, content: "# Leia-me\n\neditado no Kiwi\n", baseVersion: version })]);
      expect(saved.json).toMatchObject({ ok: true, value: { saved: true } });
      expect(readFileSync(loose, "utf8")).toBe("# Leia-me\n\neditado no Kiwi\n");

      // Nenhuma notes.* chega ao avulso, e ele não entra no cofre nem na busca.
      expect(await cli(["invoke", "notes.get", JSON.stringify({ path: value.show })])).toMatchObject({ code: 1, json: { code: "E_OUTSIDE_VAULT" } });
      const list = await cli(["invoke", "notes.list"]);
      expect(JSON.stringify(list.json)).not.toContain("Leia-me");
      writeFileSync(loose, "# Leia-me\n\nde novo com xilofonequadrado\n");
      const search = await cli(["invoke", "notes.search", JSON.stringify({ query: "xilofonequadrado" })]);
      expect(search.json).toMatchObject({ ok: true });
      expect(JSON.stringify(search.json)).not.toContain("Leia-me");

      // Fechar tira da lista; o avulso deixa de abrir e o arquivo fica no disco.
      expect(await cli(["invoke", "opened.close", JSON.stringify({ id: value.items[0]!.id })])).toMatchObject({ json: { ok: true, value: { closed: true } } });
      expect(await cli(["invoke", "opened.get", JSON.stringify({ path: value.show })])).toMatchObject({ code: 1, json: { code: "E_NOT_FOUND" } });
      expect(readFileSync(loose, "utf8")).toContain("xilofonequadrado");
      const after = await cli(["invoke", "opened.list", "{}"]);
      expect((after.json!.value as { items: { kind: string }[] }).items.map((i) => i.kind)).toEqual(["note", "problem"]);

      // Dentro do cofre, o que o cofre não abre como nota (revisão do T1337: abria outra nota sem aviso): o `.markdown` e
      // o `.md` numa pasta oculta viram avulso no cofre, e o que abre é ele, com o texto dele, nunca a nota de reserva.
      mkdirSync(path.join(data, "vault", ".oculta"), { recursive: true });
      writeFileSync(path.join(data, "vault", "Ideias.markdown"), "# Ideias\n\ntexto do markdown longo\n");
      writeFileSync(path.join(data, "vault", ".oculta", "Segredo.md"), "# Segredo\n\ntexto da pasta oculta\n");
      for (const [file, title, text, where] of [
        ["Ideias.markdown", "Ideias", "texto do markdown longo", "vault"],
        [".oculta/Segredo.md", "Segredo", "texto da pasta oculta", "vault/.oculta"],
      ] as const) {
        const opened = await cli(["open-url", path.join(data, "vault", ...file.split("/"))]);
        const v = opened.json!.value as { show: string; items: { kind: string; inVault?: boolean }[] };
        expect(v.show).toMatch(new RegExp(`^//avulso/[0-9a-f]{16}/${title}\\.md$`));
        expect(v.items.at(-1)).toMatchObject({ kind: "loose", inVault: true, where });
        const shown = await cli(["invoke", "opened.get", JSON.stringify({ path: v.show })]);
        expect(shown.json).toMatchObject({ ok: true, value: { title, inVault: true, content: expect.stringContaining(text) } });
        const nav = (await cli(["events"])).out.split("\n").filter((l) => l.includes('"hub.navigate"'));
        expect(nav.at(-1)).toContain(`"path":"${v.show}"`);
      }

      // Só o que não abriu: nada a mostrar, e o hub vai às Notas com a lista.
      const none = await cli(["open-url", path.join(outside, "outro.txt")]);
      expect(none.json).toMatchObject({ ok: true, value: { show: null, items: [{ kind: "problem", reason: "notMarkdown" }] } });
    },
    PER_CALL_MS * 20,
  );
});
