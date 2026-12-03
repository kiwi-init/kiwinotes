// O `.md` que chega pelo Finder (spec #1141 A, T1337): o duplo clique, o "Abrir com" ou soltar no Dock mandam ao app um
// `file://` pelo evento `open-url`. Aqui ele vira o que as Notas abrem.
//
// - **Dentro do cofre** (a pasta de notas aberta agora): a nota de sempre, pelo caminho relativo.
// - **Fora do cofre (D1, harry #1328):** um arquivo avulso. Ele abre nas Notas, é editado e salvo no lugar, e fica fora
//   do índice, da busca, das Versões e de tudo o que o agente lê: só esta lista o conhece, na memória, e só pelas
//   capacidades `opened.*`, que o leitor do agente não tem (`src/agent/tools/reader.ts`). Fechar tira da lista; nada
//   entra no cofre.
// - O arquivo que não existe, que não se lê, grande demais ou que não é Markdown: um aviso na lista, sem quebrar.
// - Vários de uma vez: todos entram na lista, e as Notas mostram o primeiro.
//
// O caminho de um avulso nas Notas é `//avulso/<id>/<nome>.md`: o `notePath` do cofre recusa um caminho absoluto, então
// nenhuma capacidade `notes.*` chega a um avulso por ele.

import { isUtf8 } from "node:buffer";
import { createHash, randomBytes } from "node:crypto";
import { constants, realpathSync } from "node:fs";
import { access, chmod, mkdir, open as openFile, readdir, readFile, realpath, rename, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { Note, NoteMeta, SaveResult } from "./vault.ts";
import { versionOf, writeDurable } from "./vault.ts";
import { notePath, VaultError } from "./paths.ts";
import { dataDir } from "../store/files.ts";

import { LOOSE_PREFIX } from "../shared/opened-path.ts";

export { LOOSE_PREFIX };
/** As extensões que o app declara (D3): as mesmas do `app-plist.ts`. */
export const OPENED_EXTENSIONS = ["md", "markdown"] as const;
/** O teto de um avulso, o mesmo da nota (`Vault.save`). */
export const LOOSE_MAX_BYTES = 5_000_000;
/** Quanto uma cópia de antes que sobrou fica em `avulsos-antes/` (lead #1603). */
export const BACKUP_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export type OpenedProblem = "missing" | "unreadable" | "notMarkdown" | "tooLarge" | "notFile";

/** Uma linha da lista "Abertos pelo Finder". */
export type OpenedItem =
  /** Uma nota do cofre: `path` relativo, como no resto das Notas. */
  | { id: string; kind: "note"; name: string; path: string }
  /**
   * Um avulso: `path` é o `//avulso/…` das Notas; `where`, a pasta dele para a tela (`~/Documentos`). `inVault`: está
   * no cofre, mas o cofre não o abre como nota (um `.markdown`, uma pasta oculta).
   */
  | { id: string; kind: "loose"; name: string; path: string; where: string; inVault?: true }
  /** O que não abriu, com o motivo. */
  | { id: string; kind: "problem"; name: string; reason: OpenedProblem };

/** Um avulso lido como nota: a nota, e a pasta dele para a tela. */
export type LooseNote = Note & { outside: string; inVault?: true };

/** O que um `file://` é, antes de entrar na lista. */
export type Classified =
  | { kind: "note"; abs: string; rel: string }
  | { kind: "loose"; abs: string; inVault?: true; where?: string }
  | { kind: "problem"; abs: string; reason: OpenedProblem };

const within = (p: string, root: string) => {
  const a = p.toLowerCase();
  const b = root.toLowerCase();
  return a === b || a.startsWith(b.endsWith(path.sep) ? b : b + path.sep);
};

/** O `file://` como caminho; `null` para outra coisa (um esquema de link, que o app não declara). */
export function fileOfUrl(url: string): string | null {
  if (typeof url !== "string" || !/^file:\/\//i.test(url)) return null;
  try {
    const p = fileURLToPath(url);
    return path.isAbsolute(p) && !p.includes("\0") ? p : null;
  } catch {
    return null;
  }
}

export const isOpenedMarkdown = (p: string) => new RegExp(`\\.(${OPENED_EXTENSIONS.join("|")})$`, "i").test(p);

/**
 * O que o arquivo é: nota do cofre `root` (a pasta aberta agora), avulso ou um problema. Segue o link simbólico: um
 * link de dentro do cofre para fora é avulso, e um de fora para dentro é a nota.
 */
export async function classifyOpened(file: string, root: string | null): Promise<Classified> {
  if (!isOpenedMarkdown(file)) return { kind: "problem", abs: file, reason: "notMarkdown" };
  // O `realpath` do Bun abre o arquivo: sem permissão de leitura, ele falha com EACCES, não com ENOENT.
  let abs: string;
  try {
    abs = await realpath(file);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    return { kind: "problem", abs: file, reason: code === "EACCES" || code === "EPERM" ? "unreadable" : "missing" };
  }
  const st = await stat(abs).catch(() => null);
  if (!st) return { kind: "problem", abs, reason: "missing" };
  if (!st.isFile()) return { kind: "problem", abs, reason: "notFile" };
  if (!(await access(abs, constants.R_OK).then(() => true, () => false))) return { kind: "problem", abs, reason: "unreadable" };
  if (st.size > LOOSE_MAX_BYTES) return { kind: "problem", abs, reason: "tooLarge" };
  const realRoot = root ? await realpath(root).catch(() => null) : null;
  if (realRoot && within(abs, realRoot) && abs.toLowerCase() !== realRoot.toLowerCase()) {
    const rel = path.relative(realRoot, abs).split(path.sep).join("/");
    // Só o que o cofre abre como nota vira nota: a regra é a do próprio `notePath` (nada de cópia dela), e o `rel` é o
    // que ele devolve (em NFC), o que o `notes.get` espera. O que ele recusa (um `.markdown`, uma pasta oculta, um `\`
    // no nome, um nome longo demais) abre como avulso, senão a nota pedida não abria (revisão do T1337, #1592, #1644).
    try {
      return { kind: "note", abs, rel: notePath(rel) };
    } catch {
      // segue como avulso do cofre
    }
    // Na tela, a pasta pelo cofre (`Notas/Trabalho`), como as notas: o caminho do disco não diz nada a quem está nas Notas.
    const dir = path.posix.dirname(rel);
    return { kind: "loose", abs, inVault: true, where: dir === "." ? path.basename(realRoot) : `${path.basename(realRoot)}/${dir}` };
  }
  return { kind: "loose", abs };
}

/**
 * A pasta para a tela, com `~` no lugar da pasta da pessoa. A pasta vem do `realpath`; a casa também passa por ele
 * (uma casa atrás de um link, como o `/var` → `/private/var`, não deixava o `~`).
 */
export function tildePath(dir: string, home = os.homedir()): string {
  if (!home) return dir;
  for (const h of new Set([home, realHome(home)])) if (within(dir, h)) return `~${dir.slice(h.length)}` || "~";
  return dir;
}
const realHome = (home: string) => {
  try {
    return realpathSync(home);
  } catch {
    return home;
  }
};

/** O nome de um avulso nas Notas: sempre `.md`, para as Notas o abrirem no editor (um `.markdown` também). */
const looseTitle = (abs: string) => path.basename(abs).replace(/\.(md|markdown)$/i, "");
const idOf = (abs: string) => createHash("sha256").update(abs).digest("hex").slice(0, 16);

interface Entry {
  item: OpenedItem;
  abs: string;
}

export interface OpenedOptions {
  /** A raiz do cofre aberto agora (a pasta de notas), ou null sem cofre. */
  root(): Promise<string | null>;
  home?: string;
  /** Onde fica a cópia de antes enquanto o avulso é gravado no lugar; por padrão, `<dados do Kiwi>/avulsos-antes`. */
  backupDir?: string;
  /** Só para os testes: chamada com a cópia de antes já gravada, antes de truncar o arquivo. */
  onBackup?: (file: string) => void | Promise<void>;
}

/**
 * A lista "Abertos pelo Finder", na memória do processo: some quando o app sai. É a única porta de um avulso: as Notas
 * leem e gravam por `get` e `save`, e só o que está na lista.
 */
export class OpenedFiles {
  private entries: Entry[] = [];
  private listeners = new Set<(items: OpenedItem[]) => void>();

  constructor(private readonly options: OpenedOptions) {}

  /**
   * Recebe os `file://` de uma abertura (um ou vários) e devolve o que as Notas mostram: o caminho do primeiro que
   * abriu, ou null se nenhum abriu. Os outros ficam na lista; o mesmo arquivo de novo não repete.
   */
  async receive(urls: string[]): Promise<{ show: string | null; items: OpenedItem[] }> {
    const files = urls.map(fileOfUrl).filter((f): f is string => f !== null);
    const root = files.length ? await this.options.root().catch(() => null) : null;
    let show: string | null = null;
    const got: OpenedItem[] = [];
    for (const file of files) {
      const c = await classifyOpened(file, root);
      const item = this.add(c);
      got.push(item);
      if (show === null && item.kind !== "problem") show = item.path;
    }
    if (got.length) this.emit();
    return { show, items: got };
  }

  private add(c: Classified): OpenedItem {
    const id = idOf(`${c.kind}:${c.abs}`);
    const old = this.entries.find((e) => e.item.id === id);
    if (old) return old.item;
    const item: OpenedItem =
      c.kind === "note"
        ? { id, kind: "note", name: path.basename(c.abs).replace(/\.md$/i, ""), path: c.rel }
        : c.kind === "loose"
          ? { id, kind: "loose", name: looseTitle(c.abs), path: `${LOOSE_PREFIX}${id}/${looseTitle(c.abs)}.md`, where: c.where ?? tildePath(path.dirname(c.abs), this.options.home), ...(c.inVault ? { inVault: true as const } : {}) }
          : { id, kind: "problem", name: path.basename(c.abs), reason: c.reason };
    this.entries.push({ item, abs: c.abs });
    return item;
  }

  list(): OpenedItem[] {
    return this.entries.map((e) => e.item);
  }

  /** Tira da lista. O avulso deixa de abrir; o arquivo no disco fica como está. */
  close(id: unknown): boolean {
    if (typeof id !== "string") throw new VaultError("E_BAD_ARGS", "id must be a string");
    const before = this.entries.length;
    this.entries = this.entries.filter((e) => e.item.id !== id);
    const gone = this.entries.length !== before;
    if (gone) this.emit();
    return gone;
  }

  onChange(fn: (items: OpenedItem[]) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit() {
    const items = this.list();
    for (const fn of this.listeners) {
      try {
        fn(items);
      } catch (e) {
        console.error("[opened] listener failed:", e);
      }
    }
  }

  /** O avulso aberto por `path` (`//avulso/<id>/…`); fora da lista, E_NOT_FOUND. */
  private loose(p: unknown): Entry & { item: Extract<OpenedItem, { kind: "loose" }> } {
    if (typeof p !== "string" || !p.startsWith(LOOSE_PREFIX)) throw new VaultError("E_BAD_ARGS", "not a loose file");
    const id = p.slice(LOOSE_PREFIX.length).split("/")[0];
    const e = this.entries.find((x) => x.item.id === id && x.item.kind === "loose");
    if (!e) throw new VaultError("E_NOT_FOUND", "the file is no longer open");
    return e as Entry & { item: Extract<OpenedItem, { kind: "loose" }> };
  }

  /** O avulso como nota, para o editor: o caminho das Notas, o texto e a versão (o mesmo hash das notas). */
  async get(p: unknown): Promise<LooseNote> {
    const e = this.loose(p);
    let bytes: Buffer;
    let st: Awaited<ReturnType<typeof stat>>;
    try {
      st = await stat(e.abs);
      if (st.size > LOOSE_MAX_BYTES) throw new VaultError("E_BAD_ARGS", "the file is larger than 5 MB");
      bytes = await readFile(e.abs);
    } catch (err) {
      if (err instanceof VaultError) throw err;
      throw new VaultError("E_NOT_FOUND", "the file is gone");
    }
    const content = bytes.toString("utf8");
    const meta: NoteMeta = {
      path: e.item.path,
      title: e.item.name,
      folder: "",
      mtime: st.mtime.toISOString(),
      ctime: (st.birthtime ?? st.ctime).toISOString(),
      size: st.size,
      version: versionOf(content),
      tags: [],
    };
    return { ...meta, content, outside: e.item.where, ...(e.item.inVault ? { inVault: true as const } : {}), ...(isUtf8(bytes) ? {} : { readOnly: true as const }) };
  }

  /**
   * Salva no lugar, se ninguém mudou o arquivo desde `baseVersion`; senão devolve o de agora, sem escrever. Como no
   * cofre: um temporário ao lado, conferido e renomeado por cima, com as permissões do arquivo. Numa pasta em que o Kiwi
   * não pode criar o temporário (só o arquivo é gravável), escreve no próprio arquivo, depois da mesma conferência.
   */
  async save(p: unknown, content: unknown, baseVersion: unknown): Promise<SaveResult> {
    const e = this.loose(p);
    if (typeof content !== "string") throw new VaultError("E_BAD_ARGS", "content must be a string");
    if (content.length > LOOSE_MAX_BYTES) throw new VaultError("E_BAD_ARGS", "content is larger than 5 MB");
    if (typeof baseVersion !== "string") throw new VaultError("E_BAD_ARGS", "baseVersion must be a string");
    const current = await this.get(p);
    if (current.version !== baseVersion) return { saved: false, current };
    if (current.readOnly) throw new VaultError("E_NOT_UTF8", "the file is not UTF-8; Kiwi won't write over it");
    // Primeiro direto no arquivo (lead #1520): criar um arquivo novo em Documentos ou na Mesa dispara o pedido de
    // permissão do macOS, e gravar no arquivo que a pessoa abriu não. O temporário ao lado só quando isso falha.
    const wrote = await this.writeInPlace({ id: e.item.id, abs: e.abs }, content, baseVersion);
    if (wrote === "conflict") return { saved: false, current: await this.get(p) };
    if (wrote === "denied") {
      const dir = path.dirname(e.abs);
      const temp = path.join(dir, `.kiwi-${randomBytes(6).toString("hex")}.tmp`);
      try {
        await writeDurable(temp, content);
        // A conferência logo antes de trocar: uma edição de fora no meio não se perde.
        if (!(await this.unchanged(e.abs, baseVersion))) {
          await rm(temp, { force: true }).catch(() => {});
          return { saved: false, current: await this.get(p) };
        }
        const old = await stat(e.abs);
        await chmod(temp, old.mode & 0o7777);
        await rename(temp, e.abs);
      } catch (err) {
        await rm(temp, { force: true }).catch(() => {});
        throw err;
      }
    }
    const { content: _c, outside: _o, inVault: _v, readOnly: _r, ...meta } = await this.get(p);
    return { saved: true, meta };
  }
  /**
   * Apaga as cópias de antes com mais de `maxAgeMs` (30 dias), ao abrir o app (lead #1603). Uma cópia só sobra se a
   * gravação caiu no meio: nesse prazo, dá para recuperá-la à mão. Só os arquivos `.antes` da pasta; o resto fica.
   * Devolve quantas apagou; um erro de leitura da pasta não quebra a abertura.
   */
  async pruneBackups(maxAgeMs = BACKUP_MAX_AGE_MS, now = Date.now()): Promise<number> {
    const dir = this.backupDir();
    const names = await readdir(dir).catch(() => [] as string[]);
    let removed = 0;
    for (const name of names) {
      if (!name.endsWith(".antes")) continue;
      const file = path.join(dir, name);
      const st = await stat(file).catch(() => null);
      if (!st?.isFile() || now - st.mtimeMs <= maxAgeMs) continue;
      if (await rm(file).then(() => true, () => false)) removed++;
    }
    return removed;
  }

  /** A pasta das cópias de antes: dentro da pasta de dados do Kiwi, só da pessoa (0700). */
  private backupDir(): string {
    return this.options.backupDir ?? path.join(process.env.KIWI_DATA_DIR || dataDir(), "avulsos-antes");
  }

  private async unchanged(abs: string, baseVersion: string): Promise<boolean> {
    const raw = await readFile(abs).catch(() => null);
    return raw !== null && versionOf(raw.toString("utf8")) === baseVersion;
  }

  /**
   * Grava no próprio arquivo: abre para escrita, guarda o conteúdo de antes na pasta de dados, trunca, grava e faz o
   * `fsync`; só então apaga a cópia. Se a luz cair no meio, a cópia fica. Sem permissão de escrita no arquivo, volta
   * "denied" sem ter tocado em nada, e o `save` tenta o temporário ao lado.
   */
  private async writeInPlace(e: { id: string; abs: string }, content: string, baseVersion: string): Promise<"saved" | "denied" | "conflict"> {
    let fh;
    try {
      fh = await openFile(e.abs, "r+");
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "EACCES" || code === "EPERM" || code === "EROFS") return "denied";
      throw err;
    }
    try {
      const before = await fh.readFile();
      // A conferência logo antes de gravar: uma edição de fora no meio não se perde.
      if (versionOf(before.toString("utf8")) !== baseVersion) return "conflict";
      const dir = this.backupDir();
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const backup = path.join(dir, `${e.id}-${randomBytes(4).toString("hex")}.antes`);
      await writeDurable(backup, before);
      await chmod(backup, 0o600).catch(() => {});
      await this.options.onBackup?.(backup);
      try {
        await fh.truncate(0);
        await fh.write(content, 0, "utf8");
        await fh.sync();
      } catch (err) {
        // A gravação parou no meio (disco cheio, por exemplo): o conteúdo de antes volta, e a cópia fica se nem isso der.
        try {
          await fh.truncate(0);
          await fh.write(before, 0, before.length, 0);
          await fh.sync();
          await rm(backup, { force: true });
        } catch {}
        throw err;
      }
      await rm(backup, { force: true });
      return "saved";
    } finally {
      await fh.close();
    }
  }
}
