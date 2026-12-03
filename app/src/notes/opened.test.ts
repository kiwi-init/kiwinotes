// O `.md` que chega pelo Finder (spec #1141 A, T1337): o que vira nota, avulso ou aviso, e o avulso salvo no lugar.
// Tudo num tmp, com arquivos inventados; nada abre nem mexe no app padrão do Mac.

import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import path from "node:path";

import { tempDir } from "../../test/tmp.ts";
import { classifyOpened, fileOfUrl, LOOSE_PREFIX, OpenedFiles, tildePath } from "./opened.ts";
import { versionOf } from "./vault.ts";

function world() {
  const base = tempDir("kiwi-opened-");
  const vault = path.join(base, "Notas");
  const outside = path.join(base, "Documentos", "Projeto X");
  mkdirSync(path.join(vault, "Trabalho"), { recursive: true });
  mkdirSync(outside, { recursive: true });
  writeFileSync(path.join(vault, "Trabalho", "Plano.md"), "# Plano\n\nmarço\n");
  writeFileSync(path.join(outside, "Leia-me.md"), "# Leia-me\n\nexemplo de fora\n");
  writeFileSync(path.join(outside, "Notas da Ana.markdown"), "# Ana\n");
  const url = (p: string) => pathToFileURL(p).href;
  const backupDir = path.join(base, "dados", "avulsos-antes");
  const opened = new OpenedFiles({ root: async () => vault, home: base, backupDir });
  return { base, vault, outside, url, opened, backupDir };
}

describe("o file:// do Finder", () => {
  test("só file://, com espaço e acento no caminho; outro esquema é nada", () => {
    expect(fileOfUrl("file:///Users/exemplo/Projeto%20X/Ata%20de%20mar%C3%A7o.md")).toBe("/Users/exemplo/Projeto X/Ata de março.md");
    expect(fileOfUrl("kiwinotes://abrir")).toBeNull();
    expect(fileOfUrl("https://example.com/a.md")).toBeNull();
    expect(fileOfUrl("")).toBeNull();
  });

  test("dentro do cofre é a nota; fora é avulso; .md e .markdown, em qualquer caixa", async () => {
    const { vault, outside } = world();
    expect(await classifyOpened(path.join(vault, "Trabalho", "Plano.md"), vault)).toMatchObject({ kind: "note", rel: "Trabalho/Plano.md" });
    expect(await classifyOpened(path.join(outside, "Leia-me.md"), vault)).toMatchObject({ kind: "loose" });
    expect(await classifyOpened(path.join(outside, "Notas da Ana.markdown"), vault)).toMatchObject({ kind: "loose" });
    writeFileSync(path.join(outside, "GRITO.MD"), "x");
    expect(await classifyOpened(path.join(outside, "GRITO.MD"), vault)).toMatchObject({ kind: "loose" });
    // Sem cofre aberto, tudo é avulso.
    expect(await classifyOpened(path.join(vault, "Trabalho", "Plano.md"), null)).toMatchObject({ kind: "loose" });
  });

  test("um irmão do cofre com o mesmo começo de nome não é do cofre", async () => {
    const { vault, base } = world();
    mkdirSync(`${vault} antigas`);
    writeFileSync(path.join(`${vault} antigas`, "Velha.md"), "x");
    expect(await classifyOpened(path.join(base, "Notas antigas", "Velha.md"), vault)).toMatchObject({ kind: "loose" });
  });

  test("o link simbólico vale pelo destino", async () => {
    const { vault, outside } = world();
    symlinkSync(path.join(vault, "Trabalho", "Plano.md"), path.join(outside, "atalho.md"));
    symlinkSync(path.join(outside, "Leia-me.md"), path.join(vault, "Trabalho", "de-fora.md"));
    expect(await classifyOpened(path.join(outside, "atalho.md"), vault)).toMatchObject({ kind: "note", rel: "Trabalho/Plano.md" });
    expect(await classifyOpened(path.join(vault, "Trabalho", "de-fora.md"), vault)).toMatchObject({ kind: "loose", abs: expect.stringContaining("Leia-me.md") });
  });

  test("o que não abre vira aviso: não existe, não é Markdown, é pasta, não se lê, grande demais", async () => {
    const { vault, outside } = world();
    expect(await classifyOpened(path.join(outside, "sumiu.md"), vault)).toMatchObject({ kind: "problem", reason: "missing" });
    writeFileSync(path.join(outside, "lista.txt"), "x");
    expect(await classifyOpened(path.join(outside, "lista.txt"), vault)).toMatchObject({ kind: "problem", reason: "notMarkdown" });
    mkdirSync(path.join(outside, "pasta.md"));
    expect(await classifyOpened(path.join(outside, "pasta.md"), vault)).toMatchObject({ kind: "problem", reason: "notFile" });
    writeFileSync(path.join(outside, "fechado.md"), "x");
    chmodSync(path.join(outside, "fechado.md"), 0o000);
    expect(await classifyOpened(path.join(outside, "fechado.md"), vault)).toMatchObject({ kind: "problem", reason: "unreadable" });
    chmodSync(path.join(outside, "fechado.md"), 0o600);
    writeFileSync(path.join(outside, "enorme.md"), "a".repeat(5_000_001));
    expect(await classifyOpened(path.join(outside, "enorme.md"), vault)).toMatchObject({ kind: "problem", reason: "tooLarge" });
  });

  test("a pasta na tela com ~", () => {
    expect(tildePath("/Users/exemplo/Documentos", "/Users/exemplo")).toBe("~/Documentos");
    expect(tildePath("/Users/exemplo", "/Users/exemplo")).toBe("~");
    expect(tildePath("/Volumes/Pendrive", "/Users/exemplo")).toBe("/Volumes/Pendrive");
    expect(tildePath("/Users/exemplo2/x", "/Users/exemplo")).toBe("/Users/exemplo2/x");
  });
});

describe("a lista Abertos pelo Finder", () => {
  test("vários de uma vez: todos entram, na ordem, e as Notas mostram o primeiro que abriu", async () => {
    const { vault, outside, url, opened } = world();
    const seen: number[] = [];
    opened.onChange((items) => seen.push(items.length));
    const r = await opened.receive([url(path.join(outside, "sumiu.md")), url(path.join(outside, "Leia-me.md")), url(path.join(vault, "Trabalho", "Plano.md"))]);
    expect(r.items.map((i) => i.kind)).toEqual(["problem", "loose", "note"]);
    expect(r.show).toStartWith(LOOSE_PREFIX);
    expect(r.show).toEndWith("/Leia-me.md");
    expect(opened.list()).toEqual(r.items);
    expect(opened.list()[1]).toMatchObject({ kind: "loose", name: "Leia-me", where: "~/Documentos/Projeto X" });
    expect(opened.list()[2]).toMatchObject({ kind: "note", name: "Plano", path: "Trabalho/Plano.md" });
    // Uma mudança só, para a abertura inteira.
    expect(seen).toEqual([3]);
    // O mesmo arquivo de novo não repete.
    await opened.receive([url(path.join(outside, "Leia-me.md"))]);
    expect(opened.list()).toHaveLength(3);
    // Só o que não abriu: nada a mostrar.
    expect((await opened.receive([url(path.join(outside, "outro-que-sumiu.md"))])).show).toBeNull();
  });

  test("o .markdown abre como .md nas Notas, e o nome fica sem a extensão", async () => {
    const { outside, url, opened } = world();
    const r = await opened.receive([url(path.join(outside, "Notas da Ana.markdown"))]);
    expect(r.show).toMatch(/^\/\/avulso\/[0-9a-f]{16}\/Notas da Ana\.md$/);
    const n = await opened.get(r.show!);
    expect(n).toMatchObject({ title: "Notas da Ana", folder: "", content: "# Ana\n", outside: "~/Documentos/Projeto X" });
  });

  test("fechar tira da lista, e o avulso deixa de abrir; o arquivo fica no disco", async () => {
    const { outside, url, opened } = world();
    const r = await opened.receive([url(path.join(outside, "Leia-me.md"))]);
    const [item] = opened.list();
    expect(opened.close(item!.id)).toBe(true);
    expect(opened.list()).toEqual([]);
    expect(opened.get(r.show!)).rejects.toMatchObject({ code: "E_NOT_FOUND" });
    expect(readFileSync(path.join(outside, "Leia-me.md"), "utf8")).toContain("exemplo de fora");
    expect(opened.close(item!.id)).toBe(false);
    expect(() => opened.close(3)).toThrow();
  });

  test("só o que está na lista: um id inventado ou um caminho do cofre não abrem", async () => {
    const { opened } = world();
    expect(opened.get(`${LOOSE_PREFIX}0123456789abcdef/x.md`)).rejects.toMatchObject({ code: "E_NOT_FOUND" });
    expect(opened.get("Trabalho/Plano.md")).rejects.toMatchObject({ code: "E_BAD_ARGS" });
    expect(opened.save("Trabalho/Plano.md", "x", "v")).rejects.toMatchObject({ code: "E_BAD_ARGS" });
  });
});

describe("o avulso salvo no lugar", () => {
  test("grava no próprio arquivo, com as permissões dele, sem sobrar temporário", async () => {
    const { outside, url, opened } = world();
    const file = path.join(outside, "Leia-me.md");
    chmodSync(file, 0o600);
    const r = await opened.receive([url(file)]);
    const n = await opened.get(r.show!);
    const saved = await opened.save(r.show!, "# Leia-me\n\neditado no Kiwi\n", n.version);
    expect(saved).toMatchObject({ saved: true, meta: { path: r.show, title: "Leia-me", version: versionOf("# Leia-me\n\neditado no Kiwi\n") } });
    expect(readFileSync(file, "utf8")).toBe("# Leia-me\n\neditado no Kiwi\n");
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const { readdirSync } = await import("node:fs");
    expect(readdirSync(outside).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  test("primeiro direto no arquivo: o mesmo arquivo (inode), nada novo na pasta dele (lead #1520)", async () => {
    const { outside, url, opened } = world();
    const file = path.join(outside, "Leia-me.md");
    const { readdirSync } = await import("node:fs");
    const before = { ino: statSync(file).ino, files: readdirSync(outside).sort() };
    const r = await opened.receive([url(file)]);
    const n = await opened.get(r.show!);
    expect(await opened.save(r.show!, "# Leia-me\n\nno lugar\n", n.version)).toMatchObject({ saved: true });
    expect(readFileSync(file, "utf8")).toBe("# Leia-me\n\nno lugar\n");
    expect(statSync(file).ino).toBe(before.ino);
    expect(readdirSync(outside).sort()).toEqual(before.files);
  });

  test("o arquivo sem permissão de escrita: aí sim o temporário ao lado e o rename, com o modo de antes", async () => {
    const { outside, url, opened, backupDir } = world();
    const file = path.join(outside, "Leia-me.md");
    const r = await opened.receive([url(file)]);
    const n = await opened.get(r.show!);
    const ino = statSync(file).ino;
    chmodSync(file, 0o444);
    expect(await opened.save(r.show!, "pelo temporário", n.version)).toMatchObject({ saved: true });
    expect(readFileSync(file, "utf8")).toBe("pelo temporário");
    expect(statSync(file).ino).not.toBe(ino);
    expect(statSync(file).mode & 0o777).toBe(0o444);
    const { existsSync, readdirSync } = await import("node:fs");
    expect(readdirSync(outside).filter((f) => f.endsWith(".tmp"))).toEqual([]);
    expect(existsSync(backupDir) ? readdirSync(backupDir) : []).toEqual([]);
  });

  test("a cópia de antes fica na pasta de dados (0600, pasta 0700) durante a gravação e é apagada depois (lead #1520)", async () => {
    const { outside, backupDir, vault, base } = world();
    const seen: { file: string; content: string; mode: number; dirMode: number; inFile: string }[] = [];
    const file = path.join(outside, "Leia-me.md");
    const opened = new OpenedFiles({
      root: async () => vault,
      home: base,
      backupDir,
      onBackup: (b) => {
        seen.push({ file: b, content: readFileSync(b, "utf8"), mode: statSync(b).mode & 0o777, dirMode: statSync(backupDir).mode & 0o777, inFile: readFileSync(file, "utf8") });
      },
    });
    const r = await opened.receive([pathToFileURL(file).href]);
    const n = await opened.get(r.show!);
    expect(await opened.save(r.show!, "versão nova", n.version)).toMatchObject({ saved: true });
    expect(seen).toHaveLength(1);
    expect(path.dirname(seen[0]!.file)).toBe(backupDir);
    expect(seen[0]).toMatchObject({ content: "# Leia-me\n\nexemplo de fora\n", mode: 0o600, dirMode: 0o700, inFile: "# Leia-me\n\nexemplo de fora\n" });
    const { existsSync, readdirSync } = await import("node:fs");
    expect(existsSync(seen[0]!.file)).toBe(false);
    expect(readdirSync(backupDir)).toEqual([]);
    expect(readFileSync(file, "utf8")).toBe("versão nova");
  });

  test("mudou fora desde a leitura: nem cópia nem gravação", async () => {
    const { outside, url, backupDir } = world();
    const file = path.join(outside, "Leia-me.md");
    const calls: string[] = [];
    const opened = new OpenedFiles({ root: async () => null, backupDir, onBackup: (b) => void calls.push(b) });
    const r = await opened.receive([url(file)]);
    const n = await opened.get(r.show!);
    writeFileSync(file, "mudou fora");
    expect(await opened.save(r.show!, "minha", n.version)).toMatchObject({ saved: false, current: { content: "mudou fora" } });
    expect(calls).toEqual([]);
  });

  test("mudou fora desde a leitura: não grava e devolve o de agora", async () => {
    const { outside, url, opened } = world();
    const file = path.join(outside, "Leia-me.md");
    const r = await opened.receive([url(file)]);
    const n = await opened.get(r.show!);
    writeFileSync(file, "# Leia-me\n\nmudou no outro editor\n");
    const saved = await opened.save(r.show!, "minha versão", n.version);
    expect(saved).toMatchObject({ saved: false, current: { content: "# Leia-me\n\nmudou no outro editor\n" } });
    expect(readFileSync(file, "utf8")).toBe("# Leia-me\n\nmudou no outro editor\n");
  });

  test("numa pasta em que o Kiwi não cria arquivo, grava no próprio arquivo", async () => {
    const { outside, url, opened } = world();
    const file = path.join(outside, "Leia-me.md");
    const r = await opened.receive([url(file)]);
    const n = await opened.get(r.show!);
    chmodSync(outside, 0o555);
    try {
      const saved = await opened.save(r.show!, "curto", n.version);
      expect(saved.saved).toBe(true);
      expect(readFileSync(file, "utf8")).toBe("curto");
    } finally {
      chmodSync(outside, 0o755);
    }
  });

  test("um arquivo que não é UTF-8 só se lê", async () => {
    const { outside, url, opened } = world();
    const file = path.join(outside, "Antigo.md");
    writeFileSync(file, Buffer.from([0x23, 0x20, 0x63, 0x61, 0xe7, 0xe3, 0x6f, 0x0a]));
    const r = await opened.receive([url(file)]);
    const n = await opened.get(r.show!);
    expect(n.readOnly).toBe(true);
    expect(opened.save(r.show!, "x", n.version)).rejects.toMatchObject({ code: "E_NOT_UTF8" });
  });

  test("o arquivo sumiu depois de aberto: E_NOT_FOUND, sem quebrar", async () => {
    const { outside, url, opened } = world();
    const file = path.join(outside, "Leia-me.md");
    const r = await opened.receive([url(file)]);
    const { rmSync } = await import("node:fs");
    rmSync(file);
    expect(opened.get(r.show!)).rejects.toMatchObject({ code: "E_NOT_FOUND" });
    expect(opened.save(r.show!, "x", "qualquer")).rejects.toMatchObject({ code: "E_NOT_FOUND" });
  });
});

test("a casa atrás de um link (o /var do macOS) também vira ~", () => {
  const base = tempDir("kiwi-opened-home-");
  const real = path.join(base, "real");
  mkdirSync(path.join(real, "Documentos"), { recursive: true });
  symlinkSync(real, path.join(base, "casa"));
  expect(tildePath(path.join(real, "Documentos"), path.join(base, "casa"))).toBe("~/Documentos");
});

test("dentro do cofre, só vira nota o que o cofre abre como nota; o .markdown e a pasta oculta viram avulso", async () => {
  const { vault } = world();
  const { notePath } = await import("./paths.ts");
  mkdirSync(path.join(vault, ".rascunhos"), { recursive: true });
  writeFileSync(path.join(vault, ".rascunhos", "Ideia.md"), "# Ideia\n");
  writeFileSync(path.join(vault, "Trabalho", "Ata.markdown"), "# Ata\n");
  writeFileSync(path.join(vault, "Trabalho", ".oculta.md"), "# Oculta\n");
  // O que o macOS aceita e o `notePath` recusa (#1644): um `\` no nome e um nome de 253 caracteres.
  const long = `${"a".repeat(250)}.md`;
  writeFileSync(path.join(vault, "Trabalho", "Ata\\1.md"), "# Ata\n");
  writeFileSync(path.join(vault, "Trabalho", long), "# Longo\n");
  for (const rel of [".rascunhos/Ideia.md", "Trabalho/Ata.markdown", "Trabalho/.oculta.md", "Trabalho/Ata\\1.md", `Trabalho/${long}`]) {
    const where = rel.startsWith(".rascunhos") ? "Notas/.rascunhos" : "Notas/Trabalho";
    expect(await classifyOpened(path.join(vault, ...rel.split("/")), vault)).toMatchObject({ kind: "loose", inVault: true, where });
  }
  const note = await classifyOpened(path.join(vault, "Trabalho", "Plano.md"), vault);
  expect(note).toMatchObject({ kind: "note", rel: "Trabalho/Plano.md" });
  expect(notePath((note as { rel: string }).rel)).toBe("Trabalho/Plano.md");
  // O rel é o do notePath, em NFC, mesmo com o nome do disco em NFD.
  const nfd = "Reunia\u0303o.md";
  writeFileSync(path.join(vault, "Trabalho", nfd), "# Reunião\n");
  expect(await classifyOpened(path.join(vault, "Trabalho", nfd), vault)).toMatchObject({ kind: "note", rel: "Trabalho/Reunião.md".normalize("NFC") });  // O de fora não leva o inVault: o aviso da tela é outro.
  expect(await classifyOpened(path.join(path.dirname(vault), "Documentos", "Projeto X", "Leia-me.md"), vault)).toEqual({ kind: "loose", abs: expect.any(String) });
});

test("ao abrir o app, as cópias de antes com mais de 30 dias saem; as novas e o resto ficam (lead #1603)", async () => {
  const { utimesSync, readdirSync } = await import("node:fs");
  const { BACKUP_MAX_AGE_MS } = await import("./opened.ts");
  const backupDir = path.join(tempDir("kiwi-opened-prune-"), "avulsos-antes");
  mkdirSync(backupDir, { recursive: true });
  const now = Date.now();
  const day = 24 * 60 * 60 * 1000;
  const at = (name: string, ageMs: number) => {
    const f = path.join(backupDir, name);
    writeFileSync(f, "# de antes\n");
    const t = (now - ageMs) / 1000;
    utimesSync(f, t, t);
  };
  at("aaaa-01.antes", 31 * day);
  at("bbbb-02.antes", 29 * day);
  at("cccc-03.antes", BACKUP_MAX_AGE_MS - 1000);
  at("outro.txt", 90 * day);
  const opened = new OpenedFiles({ root: async () => null, backupDir });
  expect(await opened.pruneBackups(undefined, now)).toBe(1);
  expect(readdirSync(backupDir).sort()).toEqual(["bbbb-02.antes", "cccc-03.antes", "outro.txt"]);
  // Sem a pasta (nenhuma gravação ainda), nada quebra.
  expect(await new OpenedFiles({ root: async () => null, backupDir: path.join(backupDir, "nao-existe") }).pruneBackups()).toBe(0);
});
