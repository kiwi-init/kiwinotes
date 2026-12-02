// A busca no conteúdo de todo arquivo de texto (T21240, spec #21165): o `.txt`, o código, o json, o yaml, o log, o csv e
// o tsv entram na mesma busca das notas, do ⌘K e do Kiwi Cat.
//
// - Um SQLite FTS5 num arquivo dos dados do app (`<dados>/text-index/index.sqlite`, ou `folders/<pasta>/text-index/`),
//   nunca na pasta da pessoa. Cada arquivo guarda o mtime e o tamanho: na abertura seguinte, só o que mudou é lido.
// - O índice guarda só as palavras, não o texto (`content=''`, `detail=column`): com 2.000 arquivos e 97 MB de texto,
//   o banco caiu de 70 MB para uns 10 MB. A busca lê do disco só os candidatos, para conferir o termo e achar a linha.
// - Em segundo plano: lotes pequenos, com uma pausa entre eles, para a busca e a tela seguirem respondendo.
// - Acima de `MAX_VIEW_TEXT_BYTES` (5 MB), ou com cara de binário, o arquivo entra só pelo nome.
// - O `.env` e afins (`isSecretFile`) ficam de fora, nem pelo nome.
// - O cache do SQLite fica pequeno (o relatório da RAM, #159, pôs o FTS5 entre as causas).
// - O pdf, o docx e o xlsx (T22218, issue #156): o texto de dentro sai pelo `docText`, um pedaço (a página, o parágrafo,
//   a célula) por linha. Como tirar o texto custa (o pdf, ~30 ms), o índice guarda também o texto tirado, com o lugar
//   de cada linha (`docs`), e a busca confere por ele, sem abrir o arquivo de novo. Até `MAX_VIEW_BYTES` (25 MB).

import { Database } from "bun:sqlite";
import { chmod, mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";

import { drawioPages } from "../../ui/notes/files/drawio.ts";
import { isSecretFile, textNoteTitle } from "../agent/tools/reader.ts";
import { isEditableText, MAX_VIEW_BYTES, MAX_VIEW_TEXT_BYTES } from "../shared/file-view.ts";
import { canvasTexts, parseCanvas } from "../shared/json-canvas.ts";
import { parseQuery } from "../shared/query.ts";
import { fold, foldWithMap } from "../store/text.ts";
import { type DocPlace, docText, isDocText } from "./doc-text.ts";
import { inside } from "./paths.ts";
import type { VaultFile } from "./vault.ts";

/** O quadro branco e o diagrama (T22217): a busca vê o texto dos cartões e os rótulos, não o JSON nem o XML. */
const isDrawing = (p: string): boolean => /\.(canvas|drawio)$/i.test(p);

/**
 * O arquivo que entra no índice: os textos que as Notas editam, o csv, o tsv, o quadro branco e o diagrama; nunca um
 * arquivo de segredos.
 */
export const isIndexedText = (p: string): boolean => (isEditableText(p) || /\.(csv|tsv)$/i.test(p) || isDrawing(p)) && !isSecretFile(p);

/**
 * O texto que a busca vê. No quadro branco, o texto de cada cartão, seta e grupo (`canvasTexts`); no diagrama, o nome
 * de cada página e os rótulos (`drawioPages`, que descompacta a página do draw.io). Assim a palavra do cartão é achada
 * e o `"id"`, o `"x"` e o `mxCell` não. O que não abre como quadro ou diagrama fica só pelo nome. No resto, o texto
 * como está.
 */
export function searchableText(p: string, raw: string): string {
  if (/\.canvas$/i.test(p)) {
    try {
      return canvasTexts(parseCanvas(raw)).map((t) => t.text).join("\n");
    } catch {
      return "";
    }
  }
  if (/\.drawio$/i.test(p)) return (drawioPages(raw) ?? []).flatMap((pg) => [pg.name, ...pg.labels.map((l) => l.text)]).filter(Boolean).join("\n");
  return raw;
}

/** O que o índice lê: os textos acima, o pdf, o docx e o xlsx (T22218). */
export const isIndexedFile = (p: string): boolean => isIndexedText(p) || (isDocText(p) && !isSecretFile(p));

/** O lugar de uma linha do texto tirado, guardado numa linha só: `p3`, `§12`, `cA1\tAba`. */
const placeKey = (at: DocPlace): string => ("page" in at ? `p${at.page}` : "paragraph" in at ? `§${at.paragraph}` : `c${at.cell}\t${at.sheet}`);
function placeOf(key: string): DocPlace | undefined {
  if (key[0] === "p") return { page: Number(key.slice(1)) };
  if (key[0] === "§") return { paragraph: Number(key.slice(1)) };
  if (key[0] === "c") {
    const tab = key.indexOf("\t");
    return { sheet: key.slice(tab + 1), cell: key.slice(1, tab) };
  }
  return undefined;
}

/** O formato que a busca mostra: "py", "json", "csv"… */
export const formatOf = (p: string): string => (/\.([a-z0-9]+)$/i.exec(p)?.[1] ?? "").toLowerCase();

/** Muda quando o esquema muda: o índice velho é apagado e refeito. */
const SCHEMA = 4;
/** Quantos arquivos por lote. */
const BATCH = 40;
/**
 * O teto do ritmo (spec #24228, T24286): o índice trabalha no máximo esta fração do tempo, como a busca pelo sentido
 * (#248). Depois de um lote que levou `t`, a pausa é `t × (1 − DUTY) / DUTY`: com 0,25, um lote de 20 ms descansa 60.
 * Na pasta de código do harry, a 1ª passada ia a 70–90% de um núcleo, a ~600 arquivos por segundo.
 */
export const DUTY = 0.25;
/** A menor pausa entre os lotes, mesmo num lote rápido. */
const MIN_PAUSE_MS = 5;
/** A pausa depois de um lote que levou `workMs`, no teto `duty`. */
export const pauseAfter = (workMs: number, duty = DUTY): number => Math.max(MIN_PAUSE_MS, (workMs * (1 - duty)) / duty);
/**
 * As saídas de build e as dependências copiadas (o `SKIP` do `project-finder.ts`): entram só pelo nome. A busca ainda as
 * acha pelo caminho, mas o índice não lê nem tokeniza milhares de arquivos gerados (spec #24228, T24286).
 */
const BUILD_DIRS = new Set(["build", "dist", "target", "DerivedData", "Pods", "venv", "vendor", "__pycache__"]);
export const isBuildOutput = (p: string): boolean => p.split("/").slice(0, -1).some((s) => BUILD_DIRS.has(s));
/**
 * O texto (em caracteres) de uma transação. O FTS5 tokeniza tudo dentro dela, de uma vez, na thread do main: com 40 logs de
 * 2 MB, o laço do Bun ficava preso 1,1 s por lote, e o histórico do Ditado e a colagem esperavam atrás (P0 #23988). Com
 * 1 MB, uma transação fica em uns 15 ms. Um arquivo maior que isto vai sozinho.
 */
export const BATCH_TEXT = 1024 * 1024;
/** O cache de páginas do SQLite, em KB (o padrão é 2 MB por conexão; aqui 512 KB). */
const CACHE_KB = 512;
/**
 * O que uma busca lê do disco para conferir os candidatos (revisão do T21240, como o #524 pôs na busca antiga dos
 * `.txt`): no total e por arquivo. Passado um deles, o candidato vem só pelo índice: aproximado, sem trecho nem linha.
 * Sem isso, 80 logs de 4,8 MB davam meio segundo e +230 MB a cada tecla.
 */
export const SEARCH_READ_TOTAL = 4 * 1024 * 1024;
export const SEARCH_READ_FILE = 512 * 1024;

export interface TextHit {
  path: string;
  title: string;
  snippet: string;
  score: number;
  /** A linha do 1º termo achado, contada de 1. Sem ela (achou só pelo nome), o arquivo abre no começo. */
  line?: number;
  /** No pdf, no docx e no xlsx (T22218), onde o arquivo abre: a página, o parágrafo ou a célula. */
  at?: DocPlace;
  /** Veio só pelo índice, sem ler o arquivo (passou do que a busca lê): as palavras estão nele, a frase não é conferida. */
  approx?: boolean;
  file: { format: string; size: number; mtime: string };
}

export interface TextIndexOptions {
  /** A raiz da pasta de notas. */
  root: string;
  /** `<dados do app>/text-index` (ou o da pasta). */
  dir: string;
  /** O maior texto lido; acima disto, só o nome (testes usam um menor). */
  maxBytes?: number;
  /** O maior pdf, docx ou xlsx lido (o arquivo, não o texto); acima disto, só o nome. */
  maxDocBytes?: number;
  /** A pausa depois de um lote que levou `workMs` (o padrão segue o `DUTY`; nos testes, nenhuma). */
  pause?(workMs: number): Promise<void>;
  /** O relógio que mede o lote para a pausa (o padrão é o `performance.now`; os testes passam um que não depende da máquina, T25945). */
  now?(): number;
  /**
   * Espera antes de cada lote, enquanto a pessoa usa o Mac (o portão do #248, `BackgroundGate.wait`). No worker, é a
   * pergunta ao main (`text-index-client.ts`).
   */
  gate?(): Promise<void>;
  /** O texto de uma transação (`BATCH_TEXT`; testes usam menos). */
  batchText?: number;
  /** O que uma busca lê no total e por arquivo (testes usam menos). */
  readTotal?: number;
  readFile?: number;
  /**
   * Coleta o lixo do heap onde o índice roda e devolve a memória ao sistema, no fim de cada passada inteira (`sync`),
   * antes do `idle()` (T37462). `files`: quantos arquivos a lista da passada tinha. O padrão é o `collectAfterPass`; os
   * testes contam as chamadas.
   */
  collect?(files: number): void | Promise<void>;
}

interface FileRow {
  path: string;
  mtime: string;
  size: number;
}

const quote = (s: string) => `"${s.replace(/"/g, '""')}"`;

/** Binário disfarçado de texto: um NUL nos primeiros 8 KB. */
const looksBinary = (b: Uint8Array) => b.subarray(0, 8192).includes(0);

/** O texto do arquivo: UTF-8; se não for UTF-8 válido, latin1 (um `.txt` antigo do Windows). */
function decode(b: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(b);
  } catch {
    return new TextDecoder("latin1").decode(b);
  }
}

/** O texto antes do termo no trecho de um documento (T22218): umas quatro palavras. */
const DOC_SNIPPET_LEAD = 24;

/**
 * A linha (de 1) e o trecho em volta do 1º termo que aparece numa linha, sem diferenciar maiúscula nem acento. A posição
 * vem do mesmo texto que o trecho corta (os espaços já juntados), pelo mapa da dobra: numa linha com recuo ou com
 * espaços no meio, o trecho não se perde (revisão do T21240). `lead`: quanto do texto antes do termo o trecho leva; a
 * linha do pdf é a página inteira, e a lista do ⌘K corta o trecho numa linha só, então o documento leva menos (T22218).
 */
export function lineOf(text: string, terms: readonly string[], lead = 60): { line: number; snippet: string } | null {
  const lines = text.split(/\r?\n/);
  for (const t of terms) {
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i]!;
      if (!fold(raw).includes(t)) continue;
      const flat = raw.replace(/\s+/g, " ");
      const { folded, map } = foldWithMap(flat);
      const k = folded.indexOf(t);
      if (k < 0) continue;
      const at = map[k] ?? 0;
      const to = (map[k + t.length - 1] ?? at) + 1;
      const start = Math.max(0, at - lead);
      const end = Math.min(flat.length, to + 100);
      return { line: i + 1, snippet: `${start > 0 ? "…" : ""}${flat.slice(start, end).trim()}${end < flat.length ? "…" : ""}` };
    }
  }
  return null;
}

/** Um arquivo lido para o lote: o texto (`null` entra só pelo nome) e, no pdf, docx e xlsx, os lugares. */
type Item = { f: VaultFile; text: string | null; places?: string };
const itemText = (it: Item): number => (it.text?.length ?? 0) + (it.places?.length ?? 0);

/** Quanto o `shrinkHeap` espera a memória voltar ao sistema, no mínimo e no máximo, e o passo da conferência (ms). */
export const SHRINK_SETTLE = { minMs: 1000, maxMs: 3000, stepMs: 100, stillBytes: 1_000_000 } as const;
/**
 * A partir de quantos arquivos na lista a coleta espera a memória voltar (o `settle` do `shrinkHeap`). Uma passada
 * pequena deixa pouco lixo, e esperar 1 s nela só atrasaria (os testes e as pastas pequenas).
 */
export const SETTLE_FROM_FILES = 5000;
/** A coleta do fim de uma passada com `files` arquivos na lista: o `shrinkHeap`, com a espera só nas grandes. */
export const collectAfterPass = (files: number): Promise<void> => shrinkHeap(REAL_SHRINK, files >= SETTLE_FROM_FILES);

export interface ShrinkDeps {
  shrink(): void;
  /** A RAM do processo (o `phys_footprint`, a coluna "Memória" do Monitor de Atividade), em bytes. */
  footprint(): number;
  sleep(ms: number): Promise<void>;
}
export const REAL_SHRINK: ShrinkDeps = {
  shrink: () => (Bun as unknown as { shrink(): void }).shrink(),
  footprint: () => (Bun as unknown as { unsafe: { memoryFootprint(): number } }).unsafe.memoryFootprint(),
  sleep: (ms) => Bun.sleep(ms),
};

/**
 * O GC cheio e a memória livre de volta ao sistema, e só então resolve (T37462).
 *
 * - O `Bun.shrink()` pede ao JSC o `shrinkFootprintWhenIdle`: um GC cheio, o código JIT descartado e as páginas livres
 *   devolvidas. Ele roda quando a pilha do JS esvazia, no fim da tarefa de agora; o `setTimeout` espera essa tarefa.
 * - Parte da memória ainda volta depois, pelo `mi-scavenger` do mimalloc (o `madvise`, ~40 ms de CPU, a RAM caindo
 *   ~80 MB). Por isso a espera: no mínimo `minMs`, e enquanto a RAM ainda cai mais de `stillBytes` por passo, até
 *   `maxMs`. É a RAM do próprio processo, não a CPU, que diz que acabou.
 * - Só o `Bun.gc(true)` deixava toda essa volta para depois, e ela caía na janela do "parado" do perf-check; o
 *   `gcAndSweep()` do `bun:jsc` também (revisão #37632).
 */
export async function shrinkHeap(d: ShrinkDeps = REAL_SHRINK, settle = true): Promise<void> {
  d.shrink();
  await new Promise((r) => setTimeout(r, 0));
  if (!settle) return;
  const { minMs, maxMs, stepMs, stillBytes } = SHRINK_SETTLE;
  let last = d.footprint();
  for (let waited = 0; waited < maxMs; waited += stepMs) {
    await d.sleep(stepMs);
    const now = d.footprint();
    if (waited + stepMs >= minMs && last - now < stillBytes) return;
    last = now;
  }
}

export class TextIndex {
  private db: Database | null = null;
  private opening: Promise<Database> | null = null;
  /** Uma passada por vez: a abertura e os avisos do watcher entram na fila. */
  private chain: Promise<void> = Promise.resolve();
  private closed = false;
  private readonly maxBytes: number;
  private readonly pause: (workMs: number) => Promise<void>;
  /** Passadas (`sync`) na fila ou andando: um `update` no meio entra entre os lotes, sem esperar o portão. */
  private syncing = 0;
  private readonly saved: { paths: readonly string[]; stat: (p: string) => VaultFile | undefined; done: () => void }[] = [];
  private wake: (() => void) | null = null;
  private gateWait: Promise<void> | null = null;
  /** O que a sessão fez (o teste da 2ª abertura e a medição). */
  readonly stats = { read: 0, nameOnly: 0, removed: 0, skipped: 0, batches: 0, maxBatchText: 0, overCap: 0, alone: 0, docs: 0, collects: 0 };
  /** Os bytes que a última busca leu do disco (o teste do orçamento). */
  lastSearchBytes = 0;

  constructor(private readonly o: TextIndexOptions) {
    this.maxBytes = o.maxBytes ?? MAX_VIEW_TEXT_BYTES;
    this.pause = o.pause ?? ((ms) => new Promise((r) => setTimeout(r, pauseAfter(ms))));
  }

  /** Fechou: o portão para de esperar (o `createTextIndex` no main). */
  get isClosed(): boolean {
    return this.closed;
  }

  get file(): string {
    return path.join(this.o.dir, "index.sqlite");
  }

  private async open(): Promise<Database> {
    if (this.db) return this.db;
    this.opening ??= (async () => {
      await mkdir(this.o.dir, { recursive: true, mode: 0o700 });
      let db: Database;
      try {
        db = this.connect();
      } catch {
        // Corrompido ou de outro formato: apaga e refaz (é só um cache).
        await rm(this.o.dir, { recursive: true, force: true });
        await mkdir(this.o.dir, { recursive: true, mode: 0o700 });
        db = this.connect();
      }
      await chmod(this.file, 0o600).catch(() => {});
      this.db = db;
      return db;
    })();
    return this.opening;
  }

  private connect(): Database {
    const db = new Database(this.file, { create: true });
    db.exec(`PRAGMA cache_size=-${CACHE_KB}; PRAGMA mmap_size=0; PRAGMA temp_store=FILE; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL`);
    const v = (db.query("PRAGMA user_version").get() as { user_version: number }).user_version;
    if (v !== SCHEMA) {
      db.exec("DROP TABLE IF EXISTS files; DROP TABLE IF EXISTS body; DROP TABLE IF EXISTS docs");
      // O texto tirado do pdf, do docx e do xlsx: `places` tem o lugar de cada linha de `text`, na mesma ordem.
      db.exec("CREATE TABLE docs(id INTEGER PRIMARY KEY, bytes INTEGER NOT NULL, text TEXT NOT NULL, places TEXT NOT NULL)");
      db.exec("CREATE TABLE files(id INTEGER PRIMARY KEY, path TEXT NOT NULL UNIQUE, mtime TEXT NOT NULL, size INTEGER NOT NULL, name_only INTEGER NOT NULL)");
      const fts = "name, text, detail=column, tokenize='unicode61 remove_diacritics 2'";
      try {
        db.exec(`CREATE VIRTUAL TABLE body USING fts5(${fts}, content='', contentless_delete=1)`);
      } catch {
        // Um SQLite antes do 3.43 não tem o `contentless_delete`: o FTS guarda o texto também (maior, mas funciona).
        db.exec(`CREATE VIRTUAL TABLE body USING fts5(${fts})`);
      }
      db.exec(`PRAGMA user_version=${SCHEMA}`);
    }
    return db;
  }

  private queue(job: () => Promise<void>): Promise<void> {
    const next = this.chain.then(job, job).catch((e) => console.error("[text-index]", e instanceof Error ? e.message : e));
    this.chain = next;
    return next;
  }

  /** Todos os arquivos da pasta (na abertura): lê só os novos e os que mudaram, e tira os que saíram. */
  sync(files: Iterable<VaultFile>): Promise<void> {
    const want = new Map<string, VaultFile>();
    for (const f of files) if (isIndexedFile(f.path)) want.set(f.path, f);
    this.syncing++;
    return this.queue(async () => {
      try {
        await this.pass(want);
      } finally {
        await this.drainSaved();
        this.syncing--;
        await this.collect(want.size);
      }
    });
  }

  /**
   * O lixo da passada sai agora, não quando o GC do JSC decidir (T37462). A 1ª passada num cofre de 150 mil arquivos
   * deixa o heap cheio (a lista, o texto lido, as linhas do banco), e o coletor e a volta da memória ao sistema
   * passavam por ele uns segundos depois, já com o app parado. Aqui, o custo fica na passada, e o "parado" começa com a
   * memória devolvida. Só no `sync`, uma vez por abertura: os avisos do watcher são pequenos.
   */
  private async collect(files: number) {
    if (this.closed) return;
    this.stats.collects++;
    try {
      await (this.o.collect ?? collectAfterPass)(files);
    } catch (e) {
      console.warn("[text-index] collect:", e instanceof Error ? e.message : e);
    }
  }

  /** A passada: tira o que saiu e indexa o que é novo ou mudou, com o portão antes de cada lote. */
  private async pass(want: ReadonlyMap<string, VaultFile>): Promise<void> {
    const db = await this.open();
    if (this.closed) return;
    const have = new Map((db.query("SELECT path, mtime, size FROM files").all() as FileRow[]).map((r) => [r.path, r]));
    const gone = [...have.keys()].filter((p) => !want.has(p));
    if (gone.length) this.remove(db, gone);
    const changed = [...want.values()].filter((f) => {
      const h = have.get(f.path);
      return !h || h.mtime !== f.mtime || h.size !== f.size;
    });
    this.stats.skipped += want.size - changed.length;
    await this.index(changed, true);
  }

  /**
   * Os caminhos que o watcher avisou: `stat` diz o arquivo de agora, ou `undefined` (saiu). O que não é texto é
   * ignorado.
   */
  update(paths: readonly string[], stat: (p: string) => VaultFile | undefined): Promise<void> {
    // Com uma passada parada no portão, o salvo não espera atrás dela na fila: entra entre os lotes (revisão do #252).
    if (this.syncing) {
      const list = paths.filter(isIndexedFile);
      if (!list.length) return Promise.resolve();
      return new Promise<void>((done) => {
        this.saved.push({ paths: list, stat, done });
        this.wake?.();
      });
    }
    const list = paths.filter(isIndexedFile);
    if (!list.length) return Promise.resolve();
    return this.queue(async () => {
      const db = await this.open();
      if (this.closed) return;
      await this.apply(db, list, stat);
    });
  }

  /** Tira o que saiu e indexa o que mudou, sem o portão: o que a pessoa acabou de salvar. */
  private async apply(db: Database, list: readonly string[], stat: (p: string) => VaultFile | undefined): Promise<void> {
    const now: VaultFile[] = [];
    const gone: string[] = [];
    for (const p of list) {
      const f = stat(p);
      if (f) now.push(f);
      else gone.push(p);
    }
    if (gone.length) this.remove(db, gone);
    await this.index(now, false);
  }

  /** Os salvos que chegaram durante uma passada (`update` com `syncing`). */
  private async drainSaved(): Promise<void> {
    while (this.saved.length) {
      const job = this.saved.shift()!;
      try {
        if (!this.closed && this.db) await this.apply(this.db, job.paths, job.stat);
      } catch (e) {
        console.error("[text-index]", e instanceof Error ? e.message : e);
      } finally {
        job.done();
      }
    }
  }

  /**
   * Espera o portão, mas um salvo que chega no meio entra na hora (revisão do #252): o portão segura só a passada. Uma
   * espera só por vez, reaproveitada: muitos salvos não abrem muitas esperas no main.
   */
  private async waitGate(): Promise<void> {
    const gate = this.o.gate;
    if (!gate) return this.drainSaved();
    for (;;) {
      await this.drainSaved();
      if (this.closed) return;
      this.gateWait ??= gate().finally(() => (this.gateWait = null));
      const woke = new Promise<false>((r) => (this.wake = () => r(false)));
      // Um salvo que chegou entre o fim do `drainSaved` e o `wake` acima não acordaria ninguém: confere antes de dormir.
      if (this.saved.length || this.closed) {
        this.wake = null;
        continue;
      }
      const open = await Promise.race([this.gateWait.then(() => true as const), woke]);
      this.wake = null;
      if (open) return;
    }
  }

  /** O arquivo como o índice o leu (o caminho, o tamanho e o mtime), ou `undefined`: o `stat` da busca no worker (P0 #23988). */
  stored(rel: string): VaultFile | undefined {
    return (this.db?.query("SELECT path, size, mtime FROM files WHERE path=?").get(rel) as FileRow | null) ?? undefined;
  }

  /** Espera as passadas da fila (testes e a medição). */
  idle(): Promise<void> {
    return this.chain;
  }

  private remove(db: Database, paths: readonly string[]) {
    const delFile = db.query("DELETE FROM files WHERE path=? RETURNING id");
    const delBody = db.query("DELETE FROM body WHERE rowid=?");
    const delDoc = db.query("DELETE FROM docs WHERE id=?");
    db.transaction(() => {
      for (const p of paths) {
        const row = delFile.get(p) as { id: number } | null;
        if (row) {
          delBody.run(row.id);
          delDoc.run(row.id);
        }
      }
    })();
    this.stats.removed += paths.length;
  }

  /** `gated`: a passada (`sync`) espera o portão antes de cada lote; o salvo (`update`) não. */
  private async index(files: readonly VaultFile[], gated: boolean): Promise<void> {
    const cap = this.o.batchText ?? BATCH_TEXT;
    let i = 0;
    /** O arquivo que não coube no lote de antes: abre o próximo. */
    let carry: Item | null = null;
    while (i < files.length || carry) {
      if (gated) await this.waitGate();
      if (this.closed) return;
      const now = this.o.now ?? (() => performance.now());
      const started = now();
      const batch: Item[] = [];
      // O lote fecha em `BATCH` arquivos ou antes de passar de `cap` de texto (P0 #23988: é o que a transação tokeniza
      // de uma vez no main; T22218: e o que ele segura na memória). O arquivo que passaria vai para o próximo lote.
      let held = 0;
      const add = (item: Item): boolean => {
        const size = itemText(item);
        if (batch.length && held + size > cap) {
          carry = item;
          return false;
        }
        batch.push(item);
        held += size;
        return true;
      };
      if (carry) {
        add(carry);
        carry = null;
      }
      while (i < files.length && batch.length < BATCH && !carry) {
        const f = files[i++]!;
        let text: string | null = null;
        if (isBuildOutput(f.path)) {
          add({ f, text: null });
          continue;
        }
        if (isDocText(f.path)) {
          const doc = await this.readDoc(f);
          if (doc === undefined) continue; // sumiu ou saiu da pasta por um link
          add(doc ? { f, text: doc.text, places: doc.places } : { f, text: null });
          continue;
        }
        if (f.size <= this.maxBytes) {
          let abs: string;
          try {
            abs = inside(this.o.root, f.path);
          } catch {
            continue; // passa por um link simbólico para fora: não entra
          }
          const bytes = await readFile(abs).catch(() => undefined);
          if (bytes === undefined) continue; // sumiu entre o aviso e a leitura: o próximo aviso diz
          if (bytes.byteLength <= this.maxBytes && !looksBinary(bytes)) text = searchableText(f.path, decode(bytes));
        }
        add({ f, text });
      }
      const db = this.db;
      if (!db || this.closed) return;
      const upFile = db.query(
        "INSERT INTO files(path, mtime, size, name_only) VALUES (?,?,?,?) ON CONFLICT(path) DO UPDATE SET mtime=excluded.mtime, size=excluded.size, name_only=excluded.name_only RETURNING id",
      );
      const delBody = db.query("DELETE FROM body WHERE rowid=?");
      const addBody = db.query("INSERT INTO body(rowid, name, text) VALUES (?,?,?)");
      const delDoc = db.query("DELETE FROM docs WHERE id=?");
      const addDoc = db.query("INSERT INTO docs(id, bytes, text, places) VALUES (?,?,?,?)");
      db.transaction(() => {
        for (const { f, text, places } of batch) {
          const { id } = upFile.get(f.path, f.mtime, f.size, text === null ? 1 : 0) as { id: number };
          delBody.run(id);
          delDoc.run(id);
          addBody.run(id, fold(f.path), text ?? "");
          if (text !== null && places !== undefined) addDoc.run(id, Buffer.byteLength(text), text, places);
          if (text === null) this.stats.nameOnly++;
          else this.stats.read++;
        }
      })();
      this.stats.batches++;
      this.stats.maxBatchText = Math.max(this.stats.maxBatchText, held);
      // Acima do teto, só um arquivo sozinho (`alone`); um lote de vários acima dele (`overCap`) é o que travava o laço.
      if (held > cap) this.stats[batch.length > 1 ? "overCap" : "alone"]++;
      if (i < files.length || carry) await this.pause(now() - started);
    }
  }

  /**
   * Os arquivos com todas as palavras e "frases" no caminho ou no texto, sem os excluídos (`-palavra`, `-path:`), na
   * ordem do BM25. O `path:` vale; `tag:` é de nota, e com ele a busca fica só nas notas.
   */
  async search(query: string, limit: number, stat: (p: string) => VaultFile | undefined): Promise<TextHit[]> {
    if (limit <= 0) return [];
    const q = parseQuery(query);
    if (q.tags.length || q.notTags.length) return [];
    const terms = [...q.words, ...q.phrases].filter(Boolean);
    if (!terms.length) return [];
    const db = await this.open();
    if (this.closed) return [];
    // O FTS escolhe os candidatos (cada termo como prefixo, no nome ou no texto); a conferência abaixo exige o termo
    // inteiro no texto dobrado, como a busca das notas.
    // O índice não guarda posições (`detail=column`): a "frase" entra palavra por palavra, e a conferência pede a frase.
    const tokens = [...new Set(terms.flatMap((t) => t.split(/[^\p{L}\p{N}]+/u)).filter(Boolean))];
    if (!tokens.length) return [];
    // O `-palavra` também vai ao índice, para o candidato aproximado (que não é lido) já vir sem ela.
    const not = [...new Set(q.notText.map((t) => t.split(/[^\p{L}\p{N}]+/u).filter(Boolean)).filter((w) => w.length === 1).map((w) => w[0]!))];
    const match = tokens.map((t) => `{name text}: ${quote(t)}${/^\d+$/.test(t) ? "" : "*"}`).join(" AND ") + not.map((t) => ` NOT {name text}: ${quote(t)}`).join("");
    let rows: { path: string; nameOnly: number; rank: number }[];
    try {
      rows = db
        .query("SELECT f.path AS path, f.name_only AS nameOnly, bm25(body, 2, 1) AS rank FROM body JOIN files f ON f.id = body.rowid WHERE body MATCH ? ORDER BY rank LIMIT ?")
        .all(match, Math.max(limit * 4, 50)) as typeof rows;
    } catch {
      return [];
    }
    const out: TextHit[] = [];
    let budget = this.o.readTotal ?? SEARCH_READ_TOTAL;
    const perFile = this.o.readFile ?? SEARCH_READ_FILE;
    this.lastSearchBytes = 0;
    for (const r of rows) {
      if (out.length >= limit) break;
      const where = fold(r.path);
      if (q.paths.length && !q.paths.some((p) => where.startsWith(`${p}/`) || where === p)) continue;
      if (q.notPaths.some((p) => where.startsWith(`${p}/`) || where === p)) continue;
      const f = stat(r.path);
      if (!f) continue; // saiu e o aviso ainda não chegou
      const hit = { path: r.path, title: textNoteTitle(r.path), score: -r.rank, file: { format: formatOf(r.path), size: f.size, mtime: f.mtime } };
      // O pdf, o docx e o xlsx contam pelo texto já tirado, que é o que a busca lê (T22218).
      const isDoc = !r.nameOnly && isDocText(r.path);
      const cost = isDoc ? this.storedDocSize(db, r.path) : f.size;
      // Passou do que a busca lê: vem pelo índice só, aproximado (o FTS já tem todas as palavras e nenhuma do `-`).
      if (!r.nameOnly && (cost > perFile || cost > budget)) {
        out.push({ ...hit, snippet: "", approx: true });
        continue;
      }
      // O texto vem do disco (o índice só tem as palavras); o arquivo grande demais ou binário fica só pelo nome. O do
      // pdf, do docx e do xlsx vem do texto já tirado, com o lugar de cada linha.
      const doc = isDoc ? this.storedDoc(db, r.path) : null;
      const raw = r.nameOnly ? "" : isDoc ? (doc?.text ?? "") : await this.readText(r.path, perFile);
      if (!r.nameOnly) {
        budget -= cost;
        this.lastSearchBytes += cost;
      }
      if (raw === null) continue;
      const body = fold(raw).replace(/\s+/g, " ");
      if (q.notText.some((t) => body.includes(t))) continue;
      if (!terms.every((t) => body.includes(t) || where.includes(t))) continue;
      // No quadro e no diagrama, a linha é do texto extraído, não do arquivo: o trecho vai, a linha não.
      const at = raw ? lineOf(raw, terms, doc ? DOC_SNIPPET_LEAD : undefined) : null;
      if (at && isDrawing(r.path)) {
        out.push({ ...hit, snippet: at.snippet });
        continue;
      }
      const place = at && doc ? placeOf(doc.places.split("\n")[at.line - 1] ?? "") : undefined;
      out.push({ ...hit, snippet: at?.snippet ?? "", ...(at && !doc ? { line: at.line } : {}), ...(place ? { at: place } : {}) });
    }
    return out;
  }

  /**
   * O texto de dentro de um pdf, docx ou xlsx (T22218), uma linha por pedaço, e o lugar de cada linha. `null`: entra só
   * pelo nome (grande demais, quebrado, com senha, sem texto); `undefined`: sumiu ou saiu da pasta por um link.
   */
  private async readDoc(f: VaultFile): Promise<{ text: string; places: string } | null | undefined> {
    if (f.size > (this.o.maxDocBytes ?? MAX_VIEW_BYTES)) return null;
    let abs: string;
    try {
      abs = inside(this.o.root, f.path);
    } catch {
      return undefined;
    }
    const bytes = await readFile(abs).catch(() => undefined);
    if (bytes === undefined) return undefined;
    if (bytes.byteLength > (this.o.maxDocBytes ?? MAX_VIEW_BYTES)) return null;
    try {
      const d = await docText(f.path, new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), this.maxBytes);
      if (!d.segments.length) return null;
      this.stats.docs++;
      return { text: d.segments.map((s) => s.text).join("\n"), places: d.segments.map((s) => placeKey(s.at)).join("\n") };
    } catch {
      return null; // não abre: fica pelo nome, como o binário
    }
  }

  /** O tamanho (em bytes) do texto já tirado de um pdf, docx ou xlsx: o que a busca leria. */
  private storedDocSize(db: Database, rel: string): number {
    return (db.query("SELECT d.bytes AS bytes FROM docs d JOIN files f ON f.id = d.id WHERE f.path=?").get(rel) as { bytes: number } | null)?.bytes ?? 0;
  }

  /** O texto já tirado de um pdf, docx ou xlsx (T22218), para a busca conferir sem abrir o arquivo. */
  private storedDoc(db: Database, rel: string): { text: string; places: string } | null {
    return db.query("SELECT d.text AS text, d.places AS places FROM docs d JOIN files f ON f.id = d.id WHERE f.path=?").get(rel) as { text: string; places: string } | null;
  }

  /** O texto de um arquivo indexado, para a busca conferir; `null` se sumiu ou saiu da pasta por um link. */
  private async readText(rel: string, max: number): Promise<string | null> {
    let abs: string;
    try {
      abs = inside(this.o.root, rel);
    } catch {
      return null;
    }
    const bytes = await readFile(abs).catch(() => undefined);
    if (bytes === undefined) return null;
    return bytes.byteLength <= Math.min(max, this.maxBytes) && !looksBinary(bytes) ? searchableText(rel, decode(bytes)) : "";
  }

  /** Fecha o banco (a pasta saiu de cena). */
  async close(): Promise<void> {
    this.closed = true;
    this.wake?.();
    await this.chain;
    this.db?.close();
    this.db = null;
  }

  /** Fecha e apaga o índice (a pasta saiu do Kiwi). */
  async destroy(): Promise<void> {
    await this.close();
    await rm(this.o.dir, { recursive: true, force: true });
  }
}
