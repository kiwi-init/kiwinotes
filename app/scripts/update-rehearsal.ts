// O ensaio do atualizador (T36714, spec #35624, #544): antes do tag, prova que um app instalado baixa, prepara, confere e
// aplica uma versão mais nova pelo caminho de verdade do Electrobun. A 2026.11.16 recusou a 2026.11.17 ("the update
// has no readable version.json", #521) porque conferia a pasta preparada como se fosse o app, e os testes, com a
// árvore montada à mão, não pegaram. Aqui quem monta a árvore é o helper nativo de verdade.
//
// - **O app "instalado"** (`--from`) vai para um HOME temporário. O helper do Electrobun acha o canal pelo `HOME` do
//   ambiente (`identifierRoot` no `prepare_update.zig`), e nada sai dali: o Application Support de verdade e o
//   `/Applications` são fotografados antes e depois, e o ensaio falha se algo mudou.
// - **A versão nova** (`--to`) é servida num feed em `http://127.0.0.1`, o único http que o Electrobun aceita.
// - **O `AppUpdates` de verdade** checa, baixa e confere. Por baixo, o Updater do ensaio faz o que o `Updater.ts` do
//   Electrobun faz: escreve o pedido e roda o helper do app instalado com `--prepare-update`, sem janela.
// - **O `verifyPrepared` de verdade** confere a pasta `<app>.prepared-<hash>/`. O verificador da 11.16 e da 11.17 tem
//   de recusar a mesma pasta, e a árvore tem de bater com a fixture que o `updates.test.ts` usa.
// - **O `--apply-update`** só no runner do CI (`--apply`): ele troca o app e o reabre com `/usr/bin/open`, o que
//   apareceria na tela de quem usa o Mac. Num Mac, o ensaio recusa o `--apply`.
//
//   bun scripts/update-rehearsal.ts --from latest --to derive    # local: a última versão publicada contra ela mesma,
//                                                                # com outra versão e assinatura ad hoc
//   bun scripts/update-rehearsal.ts --from latest --to out/      # o out/ do `release.ts`; no CI, com o Developer ID
//   … --ad-hoc          # o requisito só do identificador (uma versão nova assinada ad hoc, num Mac)
//   … --apply           # só no CI: o --apply-update, e o app trocado tem de ser a versão nova
//   … --record <json>   # grava a árvore preparada de verdade (a fixture do updates.test.ts)
//   … --orphan          # o canal com um registro preparado órfão (#559): o AppUpdates o tira, e o ensaio passa
//   … --orphan-no-fix   # o mesmo, sem o conserto: o helper tem de sair com FileNotFound (e o ensaio diz "tudo certo")
//   bun scripts/update-rehearsal.ts version 2026.11.17           # a versão do build de ensaio: 2026.11.18-ensaio
//   bun scripts/update-rehearsal.ts stamp 2026.11.18-ensaio package.json  # a mesma versão no package.json do build

import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import path from "node:path";

import { AppUpdates, compareVersions, IDENTIFIER, type LocalInfo, preparedUpdate, type UpdateCheck, type UpdaterApi, verifyPrepared, verifyUpdateApp } from "../src/bun/updates.ts";
import { SERVICE_APP, SERVICE_EXECUTABLE } from "./app-plist.ts";
import { pack, unpack } from "./signing.ts";

const APP = "Kiwi Notes.app";
const CHANNEL = "stable";
const PLATFORM = "macos";
const ARCH = "arm64";
/** O erro da 11.16 e da 11.17 (#521): o verificador antigo procura o version.json na pasta preparada. */
export const OLD_VERIFIER_ERROR = "the update has no readable version.json";

export interface Manifest {
  schemaVersion: 1;
  identifier: string;
  channel: string;
  version: string;
  hash: string;
  platform: string;
  arch: string;
  artifact: { file: string };
}

type Run = (cmd: string, args: string[]) => { code: number; out: string };

const runTool: Run = (cmd, args) => {
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return { code: r.status ?? 1, out: `${r.stdout ?? ""}${r.stderr ?? ""}`.trim() };
};

/** O codesign com o requisito de um ad hoc (só o identificador), como nos testes do `updates.test.ts`. */
export const adHocRun: Run = (cmd, args) => runTool(cmd, args.map((a) => (a.startsWith("=anchor") ? `=identifier "${IDENTIFIER}"` : a)));

function must(cmd: string, args: string[], what: string): string {
  const r = runTool(cmd, args);
  if (r.code !== 0) throw new Error(`ensaio: ${what} falhou (${r.code}): ${r.out.slice(-800)}`);
  return r.out;
}

/**
 * A versão do ensaio, sempre mais nova que a de partida e nunca a de um release: o próximo N do mês, como pré-versão
 * (`2026.11.17` → `2026.11.18-ensaio`). O `compareVersions` põe `2026.11.18-ensaio` acima da `2026.11.17`.
 */
export function rehearsalVersion(from: string): string {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.]+)?$/.exec(from);
  if (!m) throw new Error(`ensaio: a versão de partida ${from} não é ANO.MÊS.N`);
  const next = `${m[1]}.${m[2]}.${Number(m[3]) + 1}-ensaio`;
  if (compareVersions(next, from) !== 1) throw new Error(`ensaio: ${next} não é mais nova que ${from}`);
  return next;
}

/**
 * O `package.json` do build de ensaio com a versão do ensaio (`update-rehearsal.yml`). O `release.ts` exige que a versão
 * do app e a do `package.json` sejam a mesma, e o release carimba a do tag pelo `update-feed.ts stamp`, que só aceita
 * `vANO.MÊS.N`. Aqui só vale uma versão de ensaio, nunca a de um release.
 */
export function stampRehearsalVersion(pkg: string, version: string): string {
  if (!/^\d+\.\d+\.\d+-ensaio$/.test(version)) throw new Error(`ensaio: ${version} não é uma versão de ensaio (ANO.MÊS.N-ensaio)`);
  const re = /^(\s*"version"\s*:\s*)"[^"]*"/m;
  if (!re.test(pkg)) throw new Error('ensaio: o package.json não tem "version"');
  const out = pkg.replace(re, `$1"${version}"`);
  if ((JSON.parse(out) as { version?: unknown }).version !== version) throw new Error("ensaio: a versão carimbada não pegou");
  return out;
}

/** Um hash de ensaio no formato que o helper aceita (`validHash`: até 13, minúsculas e dígitos). */
export function rehearsalHash(): string {
  return `ensaio${randomBytes(4).toString("hex").slice(0, 7)}`;
}

/** Onde o Electrobun guarda o canal no macOS: `$HOME/Library/Application Support/<identificador>/<canal>`. */
export function channelRootFor(home: string, identifier = IDENTIFIER, channel = CHANNEL): string {
  return path.join(home, "Library", "Application Support", identifier, channel);
}

/**
 * O pedido de preparação, como o `prepareNativeUpdate` do `Updater.ts` (Electrobun 2026.11.5) escreve: o helper só o
 * aceita em `<canal>/.electrobun-prepare-<transação>.json`, com a transação de 32 hex, o artifact com o prefixo
 * `<canal>-<plataforma>-<arch>-` e o `baseUrl` igual ao do app instalado.
 */
export function prepareRequest(o: { local: LocalInfo; manifest: Manifest; channelRoot: string; appBundle: string; transactionId: string }) {
  if (!/^[0-9a-f]{32}$/.test(o.transactionId)) throw new Error("ensaio: a transação tem de ter 32 hex");
  return {
    path: path.join(o.channelRoot, `.electrobun-prepare-${o.transactionId}.json`),
    body: {
      schema_version: 1,
      transaction_id: o.transactionId,
      identifier: o.manifest.identifier,
      channel: o.manifest.channel,
      platform: o.manifest.platform,
      arch: o.manifest.arch,
      version: o.manifest.version,
      hash: o.manifest.hash,
      base_hash: o.local.hash,
      base_url: o.local.baseUrl,
      artifact_file: o.manifest.artifact.file,
      channel_root: o.channelRoot,
      app_bundle_path: o.appBundle,
    },
  };
}

/** Os caminhos de fora do ensaio que não podem mudar: o Application Support do app e os `Kiwi Notes.app*` de /Applications. */
export function guardedPaths(realHome: string): { appSupport: string; applications: string } {
  return { appSupport: path.join(realHome, "Library", "Application Support", IDENTIFIER), applications: "/Applications" };
}

/** Uma foto (caminho → tamanho e mtime) do que o ensaio não pode tocar. */
export function snapshot(realHome: string): Map<string, string> {
  const shot = new Map<string, string>();
  const add = (p: string) => {
    try {
      const s = statSync(p, { throwIfNoEntry: false });
      if (s) shot.set(p, `${s.isDirectory() ? "d" : s.size}@${s.mtimeMs}`);
    } catch {
      shot.set(p, "?");
    }
  };
  const walk = (dir: string, depth: number) => {
    add(dir);
    if (depth === 0) return;
    let names: string[] = [];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const n of names) {
      const p = path.join(dir, n);
      const s = statSync(p, { throwIfNoEntry: false });
      if (s?.isDirectory()) walk(p, depth - 1);
      else add(p);
    }
  };
  const { appSupport, applications } = guardedPaths(realHome);
  walk(appSupport, 6);
  try {
    for (const n of readdirSync(applications)) if (n.startsWith(APP)) add(path.join(applications, n));
  } catch {
    // sem /Applications (um runner): nada a guardar
  }
  return shot;
}

/** O que mudou entre duas fotos, para o ensaio dizer o caminho e falhar. */
export function snapshotDiff(before: Map<string, string>, after: Map<string, string>): string[] {
  const out: string[] = [];
  for (const [p, v] of before) if (after.get(p) !== v) out.push(after.has(p) ? `mudou: ${p}` : `sumiu: ${p}`);
  for (const p of after.keys()) if (!before.has(p)) out.push(`apareceu: ${p}`);
  return out;
}

/** O `--apply-update` reabre o app com `/usr/bin/open`: só no runner do CI, nunca num Mac de alguém. */
export function applyAllowed(env: Record<string, string | undefined>): boolean {
  return env.GITHUB_ACTIONS === "true" && env.CI === "true";
}

/** A árvore da pasta preparada, só os nomes (a fixture do `updates.test.ts`). */
export function preparedTree(stage: string): { stage: string[]; contents: string[]; resources: string[] } {
  const items = readdirSync(stage).sort();
  const app = items.length === 1 ? path.join(stage, items[0]!) : "";
  const list = (p: string) => (app && existsSync(p) ? readdirSync(p).sort() : []);
  return { stage: items, contents: list(path.join(app, "Contents")), resources: list(path.join(app, "Contents", "Resources")).filter((n) => n === "version.json" || n === "uninstall") };
}

/** O Updater do ensaio: o pedaço do `Updater.ts` do Electrobun que o `AppUpdates` usa, com o helper de verdade. */
export class RehearsalUpdater implements UpdaterApi {
  private info: UpdateCheck = { version: "", hash: "", updateAvailable: false, updateReady: false, error: "" };
  private manifest: Manifest | undefined;
  constructor(private readonly o: { installed: LocalInfo; channelRoot: string; appBundle: string; helper: string; home: string; log: (s: string) => void }) {}

  async getLocalInfo(): Promise<LocalInfo> {
    return this.o.installed;
  }

  async checkForUpdate(): Promise<UpdateCheck> {
    const url = `${this.o.installed.baseUrl}/${CHANNEL}-${PLATFORM}-${ARCH}-update.json`;
    const res = await fetch(url);
    if (!res.ok) return (this.info = { ...this.info, error: `feed ${url}: ${res.status}` });
    const m = (await res.json()) as Manifest;
    this.manifest = m;
    return (this.info = { version: m.version, hash: m.hash, updateAvailable: m.hash !== this.o.installed.hash, updateReady: false, error: "" });
  }

  async downloadUpdate(): Promise<void> {
    const m = this.manifest;
    if (!m) throw new Error("ensaio: download sem checagem");
    const req = prepareRequest({ local: this.o.installed, manifest: m, channelRoot: this.o.channelRoot, appBundle: this.o.appBundle, transactionId: randomBytes(16).toString("hex") });
    writeFileSync(req.path, JSON.stringify(req.body));
    const t0 = Date.now();
    // Assíncrono: o feed é servido por este mesmo processo, e um spawnSync travaria o servidor.
    const child = Bun.spawn([this.o.helper, "--prepare-update", req.path, "--quiet"], { env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", HOME: this.o.home }, stdout: "ignore", stderr: "pipe" });
    const killer = setTimeout(() => child.kill(), 5 * 60_000);
    const [code, err] = await Promise.all([child.exited, new Response(child.stderr).text()]);
    clearTimeout(killer);
    rmSync(req.path, { force: true });
    this.o.log(`o helper preparou em ${Date.now() - t0} ms (exit ${code})${err.trim() ? `: ${err.trim().slice(-400)}` : ""}`);
    this.info = code === 0
      ? { version: m.version, hash: m.hash, updateAvailable: true, updateReady: true, error: "" }
      : { ...this.info, updateReady: false, error: `Native update preparation failed (${code}): ${err.trim().slice(-400)}` };
  }

  async applyUpdate(): Promise<void> {
    throw new Error("ensaio: o apply é o passo --apply, fora do AppUpdates");
  }

  updateInfo(): UpdateCheck {
    return this.info;
  }

  async appDataFolder(): Promise<string> {
    return this.o.channelRoot;
  }
}

/**
 * O app do Serviço "Adicionar ao dicionário do Kiwi" (spec #71 B, T601) na atualização. `null` quando a versão nova
 * (`newApp`) não o tem: nada a conferir. Senão, o que falta no app preparado: o app do Serviço com o mesmo executável
 * e o mesmo Info.plist (com ou sem o NSServices, como a versão nova), e o selo do app preparado inteiro, com os
 * bundles de dentro (`codesign --verify --deep --strict`).
 */
export function serviceAppProblems(newApp: string, preparedApp: string, run: Run = runTool): string[] | null {
  const rel = path.join("Contents", "Helpers", SERVICE_APP);
  const files = [path.join(rel, "Contents", "Info.plist"), path.join(rel, "Contents", "MacOS", SERVICE_EXECUTABLE)];
  if (!existsSync(path.join(newApp, files[0]!))) return null;
  const problems: string[] = [];
  for (const f of files) {
    const want = path.join(newApp, f);
    const got = path.join(preparedApp, f);
    if (!existsSync(got)) problems.push(`${f}: missing in the prepared app`);
    else if (!readFileSync(got).equals(readFileSync(want))) problems.push(`${f}: differs from the new version`);
  }
  const seal = run("codesign", ["--verify", "--deep", "--strict", preparedApp]);
  if (seal.code !== 0) problems.push(`codesign --verify --deep --strict: ${seal.out.slice(-300)}`);
  return problems;
}

/** O app de um `.app` ou de um `.tar.zst`, aberto em `dir`. */
function openApp(source: string, dir: string): string {
  mkdirSync(dir, { recursive: true });
  if (source.endsWith(".app")) {
    must("ditto", [source, path.join(dir, APP)], `copiar ${source}`);
  } else {
    unpack(source, dir);
  }
  const app = path.join(dir, APP);
  if (!existsSync(path.join(app, "Contents", "Resources", "version.json"))) throw new Error(`ensaio: ${source} não tem o ${APP}`);
  return app;
}

/**
 * Uma versão de ensaio no feed: a árvore de `source` com outra versão e outro hash, assinada ad hoc e empacotada como o
 * release (`release.ts` → `signing.ts`: ustar, sem os atributos do macOS).
 */
function deriveVersion(source: string, stage: string, installed: LocalInfo, feed: string): { manifest: Manifest; app: string } {
  const appB = openApp(source, stage);
  const version = rehearsalVersion(installed.version);
  const hash = rehearsalHash();
  writeFileSync(path.join(appB, "Contents", "Resources", "version.json"), JSON.stringify({ ...installed, version, hash }));
  must("codesign", ["--force", "--deep", "--sign", "-", appB], "assinar ad hoc a versão de ensaio");
  const manifest: Manifest = { schemaVersion: 1, identifier: installed.identifier, channel: installed.channel, version, hash, platform: PLATFORM, arch: ARCH, artifact: { file: `${CHANNEL}-${PLATFORM}-${ARCH}-KiwiNotes.app.tar.zst` } };
  pack(stage, [APP], path.join(feed, manifest.artifact.file));
  return { manifest, app: appB };
}

/** A última versão publicada (o `latest`), o tar.zst que o app instalado de verdade tem. */
function downloadLatest(dir: string, repo: string): string {
  mkdirSync(dir, { recursive: true });
  must("gh", ["release", "download", "--repo", repo, "--pattern", `${CHANNEL}-${PLATFORM}-${ARCH}-*.tar.zst`, "--dir", dir], "baixar o latest");
  const tar = readdirSync(dir).find((f) => f.endsWith(".tar.zst"));
  if (!tar) throw new Error("ensaio: o latest não tem o tar.zst");
  return path.join(dir, tar);
}

const readJson = <T>(p: string): T => JSON.parse(readFileSync(p, "utf8")) as T;

interface Args {
  from: string;
  to: string;
  adHoc: boolean;
  apply: boolean;
  record: string;
  repo: string;
  /** O caso do registro órfão (#559): com o conserto (`fix`) ou sem (`no-fix`). */
  orphan: "" | "fix" | "no-fix";
}

function parseArgs(argv: string[]): Args {
  const a: Args = { from: "", to: "", adHoc: false, apply: false, record: "", repo: process.env.GITHUB_REPOSITORY ?? "kiwi-init/kiwinotes", orphan: "" };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === "--from") a.from = argv[++i] ?? "";
    else if (k === "--to") a.to = argv[++i] ?? "";
    else if (k === "--ad-hoc") a.adHoc = true;
    else if (k === "--apply") a.apply = true;
    else if (k === "--record") a.record = argv[++i] ?? "";
    else if (k === "--repo") a.repo = argv[++i] ?? "";
    else if (k === "--orphan") a.orphan = "fix";
    else if (k === "--orphan-no-fix") a.orphan = "no-fix";
    else throw new Error(`ensaio: argumento desconhecido ${k}`);
  }
  if (!a.from || !a.to) throw new Error("uso: bun scripts/update-rehearsal.ts --from <latest|.app|.tar.zst> --to <derive|out/> [--ad-hoc] [--apply] [--record <json>] [--orphan | --orphan-no-fix]");
  if (a.to === "derive") a.adHoc = true;
  return a;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.apply && !applyAllowed(process.env)) {
    throw new Error("ensaio: o --apply reabre o app com /usr/bin/open, e só roda no runner do CI (GITHUB_ACTIONS=true)");
  }
  // O HOME de verdade pelo getpwuid, não pelo ambiente: é ele que o ensaio não pode tocar.
  const realHome = userInfo().homedir;
  const before = snapshot(realHome);
  // Dentro de pastas `.noindex`: o Spotlight não registra os .app do ensaio na sessão de quem usa o Mac (lead #655).
  const noindex = (prefix: string) => {
    const dir = path.join(realpathSync(mkdtempSync(path.join(tmpdir(), prefix))), "ensaio.noindex");
    mkdirSync(dir);
    return dir;
  };
  const home = noindex("kiwi-ensaio-home-");
  const work = noindex("kiwi-ensaio-");
  if (home.startsWith(`${realHome}/Library`) || home === realHome) throw new Error(`ensaio: o HOME temporário ${home} não pode ficar no HOME de verdade`);
  const feed = path.join(work, "feed");
  mkdirSync(feed);
  const lines: string[] = [];
  const say = (s: string) => {
    lines.push(s);
    console.log(`ensaio: ${s}`);
  };
  let failed = false;
  const check = (ok: boolean, what: string) => {
    say(`${ok ? "ok  " : "FALHA"} ${what}`);
    if (!ok) failed = true;
  };

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (req) => {
      const name = decodeURIComponent(new URL(req.url).pathname.slice(1));
      const f = path.join(feed, name);
      return !name.includes("/") && existsSync(f) && statSync(f).isFile() ? new Response(Bun.file(f)) : new Response("not found", { status: 404 });
    },
  });
  const baseUrl = `http://127.0.0.1:${server.port}`;
  let launched = "";
  try {
    // 1. O app de partida, "instalado" no HOME temporário, com o feed do ensaio. O helper exige o mesmo baseUrl do pedido.
    const fromSource = args.from === "latest" ? downloadLatest(path.join(work, "latest"), args.repo) : path.resolve(args.from);
    const appA = openApp(fromSource, path.join(home, "Applications"));
    const versionFile = path.join(appA, "Contents", "Resources", "version.json");
    const vA = readJson<LocalInfo & { name?: string; displayName?: string }>(versionFile);
    // O helper sai do bundle antes da edição: de dentro de um bundle com o selo quebrado, o macOS o mata (137). Vai para
    // o lugar do gerenciador avulso do Electrobun (`<canal>/uninstall`), com os mesmos bytes e a mesma assinatura.
    const channelRoot = channelRootFor(home);
    mkdirSync(channelRoot, { recursive: true });
    const helper = path.join(channelRoot, "uninstall");
    cpSync(path.join(appA, "Contents", "Resources", "uninstall"), helper);
    chmodSync(helper, 0o755);
    writeFileSync(versionFile, JSON.stringify({ ...vA, baseUrl }));
    say(`instalada: ${vA.version} (${vA.hash}), de ${args.from === "latest" ? `latest de ${args.repo}` : args.from}`);

    // 1b. O registro órfão (#559), o estado do Mac do harry: uma versão anterior preparada de verdade pelo helper, e a
    // pasta preparada dela apagada à mão. Ficam o registro e a receita, que apontam para a pasta que sumiu.
    if (args.orphan) {
      const { manifest: prev } = deriveVersion(fromSource, path.join(work, "orphan"), vA, feed);
      writeFileSync(path.join(feed, `${CHANNEL}-${PLATFORM}-${ARCH}-update.json`), JSON.stringify(prev));
      const earlier = new RehearsalUpdater({ installed: { ...vA, baseUrl }, channelRoot, appBundle: appA, helper, home, log: say });
      await earlier.checkForUpdate();
      await earlier.downloadUpdate();
      const staged = preparedUpdate(channelRoot, prev.hash);
      if (!earlier.updateInfo().updateReady || !staged) throw new Error("ensaio: a preparação anterior, a do registro órfão, falhou");
      rmSync(staged, { recursive: true, force: true });
      say(`canal com um registro preparado órfão (${prev.hash}): a receita no lugar, a pasta preparada apagada${args.orphan === "no-fix" ? "; sem o conserto" : ""}`);
    }

    // 2. A versão nova no feed: o out/ do release.ts, ou a mesma árvore com outra versão, assinada ad hoc.
    let manifest: Manifest;
    let newApp: string;
    if (args.to === "derive") {
      ({ manifest, app: newApp } = deriveVersion(fromSource, path.join(work, "derive"), vA, feed));
    } else {
      const out = path.resolve(args.to);
      const json = readdirSync(out).find((f) => f.endsWith("-update.json"));
      if (!json) throw new Error(`ensaio: ${out} não tem o *-update.json`);
      manifest = readJson<Manifest>(path.join(out, json));
      cpSync(path.join(out, manifest.artifact.file), path.join(feed, manifest.artifact.file));
      newApp = openApp(path.join(out, manifest.artifact.file), path.join(work, "nova"));
      if (compareVersions(manifest.version, vA.version) !== 1) throw new Error(`ensaio: a versão nova ${manifest.version} não é mais nova que ${vA.version}`);
    }
    writeFileSync(path.join(feed, `${CHANNEL}-${PLATFORM}-${ARCH}-update.json`), JSON.stringify(manifest));
    say(`nova: ${manifest.version} (${manifest.hash}), no feed ${baseUrl}`);

    // O caso sem o conserto para depois do passo 3: o `break steps` pula a árvore, e o finally e o veredito seguem.
    steps: {
      // 3. O AppUpdates de verdade: checa, baixa (o helper prepara) e confere com o verifyPrepared de verdade.
      const run = args.adHoc ? adHocRun : runTool;
      const updates = new AppUpdates({
        updater: new RehearsalUpdater({ installed: { ...vA, baseUrl }, channelRoot, appBundle: appA, helper, home, log: say }),
        env: {},
        verify: (prepared, expected) => verifyPrepared(prepared, expected, run),
        log: (m) => say(`AppUpdates: ${m}`),
        enabled: () => true,
        ...(args.orphan === "no-fix" ? { discardOrphans: () => null } : {}),
      });
      const state = await updates.check();
      if (args.orphan === "no-fix") {
        // Sem o conserto, o helper tem de dar o erro da #559, e o resto do ensaio não se aplica.
        check(state.kind !== "ready" && lines.some((l) => l.includes("AppUpdates: download failed") && l.includes("FileNotFound")), "sem o conserto, o helper sai com FileNotFound diante do registro órfão (#559)");
        break steps;
      }
      if (args.orphan) check(lines.some((l) => l.includes("AppUpdates: discarded an orphaned prepared update record")), "o AppUpdates tirou o registro órfão antes de baixar (#559)");
      check(state.kind === "ready" && state.version === manifest.version, `o AppUpdates oferece a ${manifest.version} (${state.kind}), conferida com o requisito ${args.adHoc ? "ad hoc (só o identificador)" : "do Developer ID da Kiwi Init"}`);

      // 4. A árvore de verdade e o verificador antigo.
      const stage = preparedUpdate(channelRoot, manifest.hash);
      check(stage === `${appA}.prepared-${manifest.hash}`, `o registro 2 aponta para ${APP}.prepared-${manifest.hash}`);
      if (stage) {
        const tree = preparedTree(stage);
        check(tree.stage.length === 1 && tree.stage[0] === APP, `a pasta preparada tem um item só, o ${APP} (${JSON.stringify(tree.stage)})`);
        check(tree.resources.includes("version.json"), "o version.json está um nível abaixo, no app");
        // O app do Serviço (T601): a atualização o leva, igual, e o selo do app preparado cobre ele.
        const service = serviceAppProblems(newApp, path.join(stage, APP));
        if (service === null) say(`a versão nova não tem o ${SERVICE_APP}: nada a conferir dele`);
        else check(service.length === 0, `o ${SERVICE_APP} está no app preparado, igual ao da versão nova, e o codesign --verify --deep --strict dele passa${service.length ? `: ${service.join("; ")}` : ""}`);
        const old = verifyUpdateApp(stage, { hash: manifest.hash }, run);
        check(old === OLD_VERIFIER_ERROR, `o verificador da 11.16 e da 11.17 recusa esta pasta: "${old}"`);
        if (args.adHoc) {
          const real = verifyPrepared(stage, { hash: manifest.hash });
          check(real?.startsWith("the update isn't signed by the Kiwi Init Developer ID") ?? false, "com o requisito real, a versão ad hoc cai só na assinatura");
        }
        if (args.record) {
          const pin = readJson<{ electrobun: string }>(path.join(import.meta.dirname, "..", "hutch-pin.json"));
          writeFileSync(args.record, `${JSON.stringify({ electrobun: pin.electrobun, recordedFrom: `o helper da ${vA.version}, pelo scripts/update-rehearsal.ts (T36714)`, ...tree }, null, 2)}\n`);
          say(`árvore gravada em ${args.record}`);
        }

        // 5. Só no CI: o --apply-update, como o applyUpdate do Electrobun, e o app trocado tem de ser a versão nova.
        if (args.apply && state.kind === "ready") launched = await apply({ home, channelRoot, appA, manifest, helper, check, say });
      }
    }
  } finally {
    server.stop(true);
    if (launched) spawnSync("pkill", ["-f", `${launched}/Contents/MacOS/`]);
    const diff = snapshotDiff(before, snapshot(realHome));
    // O HOME de verdade sai como `~`: o nome de quem usa o Mac não vai para o log nem para o corpo do PR.
    const tilde = (p: string) => p.replace(realHome, "~");
    check(diff.length === 0, `nada mudou fora do HOME temporário (${tilde(guardedPaths(realHome).appSupport)}, /Applications/${APP}*)${diff.length ? `: ${diff.slice(0, 5).map(tilde).join("; ")}` : ""}`);
    rmSync(path.dirname(home), { recursive: true, force: true });
    rmSync(path.dirname(work), { recursive: true, force: true });
  }
  console.log(failed ? "ensaio: FALHOU" : "ensaio: tudo certo");
  process.exit(failed ? 1 : 0);
}

/**
 * O `--apply-update`, como o `applyUpdateOperation` do `Updater.ts`: o plano em `<canal>/.electrobun-update-<t>.json`
 * (só leitura), o helper copiado para o tmp, e um processo-pai que sai para o helper trocar o app e reabrir.
 */
async function apply(o: { home: string; channelRoot: string; appA: string; manifest: Manifest; helper: string; check: (ok: boolean, what: string) => void; say: (s: string) => void }): Promise<string> {
  const rec = readJson<{ staging_path: string; recipe_path: string; recipe_sha256: string; version: string; hash: string }>(path.join(o.channelRoot, "self-extraction", ".electrobun-prepared-update.json"));
  const tx = randomBytes(16).toString("hex");
  const parent = Bun.spawn(["/bin/sleep", "600"]);
  const plan = {
    schema_version: 2,
    retained_tar_path: "",
    staging_path: rec.staging_path,
    recipe_path: rec.recipe_path,
    recipe_sha256: rec.recipe_sha256,
    transaction_id: tx,
    identifier: o.manifest.identifier,
    channel: o.manifest.channel,
    platform: PLATFORM,
    arch: ARCH,
    version: rec.version,
    hash: rec.hash,
    channel_root: o.channelRoot,
    app_bundle_path: o.appA,
    parent_pid: parent.pid,
    result_path: path.join(o.channelRoot, `.electrobun-update-${tx}.result.json`),
  };
  const planPath = path.join(o.channelRoot, `.electrobun-update-${tx}.json`);
  writeFileSync(planPath, JSON.stringify(plan));
  chmodSync(planPath, 0o400);
  const copy = path.join(realpathSync(tmpdir()), `electrobun-update-${tx}`);
  cpSync(o.helper, copy);
  chmodSync(copy, 0o700);
  const child = Bun.spawn([copy, "--apply-update", planPath, "--quiet"], { env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", HOME: o.home }, stdout: "ignore", stderr: "pipe" });
  await Bun.sleep(1000);
  parent.kill();
  const killer = setTimeout(() => child.kill(), 5 * 60_000);
  const [code, err] = await Promise.all([child.exited, new Response(child.stderr).text()]);
  clearTimeout(killer);
  o.say(`o --apply-update saiu com ${code}${err.trim() ? `: ${err.trim().slice(-400)}` : ""}`);
  const after = readJson<{ version: string; hash: string }>(path.join(o.appA, "Contents", "Resources", "version.json"));
  o.check(code === 0 && after.hash === o.manifest.hash && after.version === o.manifest.version, `o app instalado virou a ${after.version} (${after.hash})`);
  const result = existsSync(plan.result_path) ? readFileSync(plan.result_path, "utf8").slice(0, 300) : "(sem resultado)";
  o.say(`resultado do Electrobun: ${result}`);
  // O helper reabre o app com /usr/bin/open: no runner, ele é fechado pelo caminho logo depois.
  await Bun.sleep(5000);
  const running = spawnSync("pgrep", ["-f", `${o.appA}/Contents/MacOS/`], { encoding: "utf8" }).stdout.trim();
  o.check(running !== "", `o app trocado abriu de novo (${running ? `pid ${running.split("\n")[0]}` : "não abriu"})`);
  return o.appA;
}

if (import.meta.main && process.argv[2] === "version") {
  // A versão do build de ensaio no CI (`update-rehearsal.yml`): `2026.11.17` → `2026.11.18-ensaio`.
  console.log(rehearsalVersion(process.argv[3] ?? ""));
} else if (import.meta.main && process.argv[2] === "stamp") {
  // O package.json do build de ensaio, com a mesma versão do KIWI_VERSION (o release.ts confere os dois).
  const [version, file] = [process.argv[3] ?? "", process.argv[4] ?? ""];
  writeFileSync(file, stampRehearsalVersion(readFileSync(file, "utf8"), version));
} else if (import.meta.main) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  });
}
