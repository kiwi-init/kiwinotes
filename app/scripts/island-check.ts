// A ilha no notch (spec #1957, T2439 e o Kiwi do T2441), sem mic, sem atalho, sem diálogo e nada na tela de ninguém:
//
// 1. Os Ajustes pelo IPC: o helper `--stdio --headless` (KIWI_DEBUG=1) recusa um `config.set {island}` que não vale,
//    aceita o que vale (os campos das partes B e C passam), e no headless nunca põe a ilha na tela. O atalho Kiwi vira o
//    `island.shortcut` que o app usa (o campo na ilha, ou a Início); o "Áudio do Mac" sem mic não começa nada. A forma do
//    Kiwi (`island.kiwi`) vale e fica guardada, e o `island.kiwi {open}` sem a ilha de pé volta `island_off`.
// 2. A ilha de verdade fora da tela (`kiwi-helper --island-probe --checks`): os tempos do hover (espiar na hora, abrir aos
//    0,3 s, fechar 0,1 s depois de sair), o clique que passa fora da forma, o "saiu" falso, o interruptor, o "Reduzir
//    movimento" e o "Reduzir transparência" (injetado, sem mexer no ajuste do Mac). O Kiwi (T2441), com a página do gato
//    de verdade (`dist/catoverlay`, feita aqui pelo Vite) e o agente só de mentira: o campo, a conversa que cresce, a
//    janela de hoje com a ilha desligada, e o gato que sai de trás da ilha e volta.
// 3. A CPU parada (`--island-cpu`): o processo inteiro, em cada cena. Os tetos são o medido com folga para o ruído da
//    máquina; o que passar deles é regressão. Medidos com o helper release, o que vai no app.
// 4. `--video <pasta>`: as cenas em vídeo (WebP e MP4), com e sem notch, preta e vidro, para o `evidence/T<n>/`.
// 5. A margem interna (spec #4418, harry #4409, `--margins`): em cada estado parado de cada cena, com e sem notch, preta e
//    vidro, a menor distância do texto e dos ícones até a borda da forma (e da gota), linha por linha; o piso é
//    `IslandLayout.inset` (16 pt) menos 1 de antialias. Leva ~5 min: `--margins-only` só esta parte, `--no-margins` sem
//    ela (as duas cabem cada uma num lease de 10 min do bench).
//
// Máquina compartilhada: pegue `kiwi lock bench --ttl 10m` antes (AGENTS.md).
//
//   (cd ../native && swift build -c release --product kiwi-helper)
//   bun scripts/island-check.ts [--seconds 6] [--video <pasta> [--video-only kiwi]] [--no-checks] [--margins-only | --no-margins] [--json <arquivo>]
//
// `--json <arquivo>`: o JSON inteiro da sondagem das conferências, como o helper o devolveu (para achar uma falha que só
// aparece de vez em quando, #3154). Um `ok: false` fora das conferências (o ditado, o gato numa tela de verdade) também
// faz o check falhar, com o motivo.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { helperForScripts } from "../src/headless/release-sdk.ts";

const app = path.resolve(import.meta.dirname, "..");
// O SDK do release (spec #2980); KIWI_HELPER_SDK=local desliga.
const helper = helperForScripts(process.env.KIWI_HELPER ?? path.join(app, "..", "native", ".build", "release", "kiwi-helper"));
if (!existsSync(helper)) {
  console.error(`sem o helper release em ${helper}: os tetos valem para ele. Rode \`swift build -c release --product kiwi-helper\` em native/.`);
  process.exit(2);
}
if (process.env.KIWI_HELPER) console.log(`aviso: KIWI_HELPER=${helper}; os tetos foram medidos com o release`);
const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const SECONDS = Number(arg("--seconds") ?? 6);
const VIDEO = arg("--video");
/** `--video-only kiwi`: só os conjuntos de vídeo cujas cenas têm o nome (os do T2439 já estão no evidence dele). */
const VIDEO_ONLY = arg("--video-only");

/** O teto de cada cena, em % de um núcleo (o medido com folga). */
const CPU_CEILING: Record<string, number> = {
  "repouso, com notch": 0.3,
  "repouso, sem notch": 0.3,
  "aberta, parada": 0.5,
  gravando: 2,
  "kiwi, resposta parada": 0.5,
};

let failed = false;
const fail = (what: string) => {
  console.log(`FALHOU ${what}`);
  failed = true;
};
const tmp = mkdtempSync(path.join(tmpdir(), "kiwi-island-"));

/** A página do gato, como o app a leva (T2441): a forma B da ilha a carrega no painel do gato, fora da tela. */
function catPage(): string {
  execFileSync("bun", ["x", "vite", "build"], { cwd: app, env: { ...process.env, KIWI_UI_WINDOW: "catoverlay" }, stdio: "ignore" });
  const dir = path.join(app, "dist", "catoverlay");
  if (!existsSync(path.join(dir, "index.html"))) throw new Error("a página do gato não saiu do vite");
  return dir;
}
const CAT_PAGE = catPage();

// MARK: 1. Os Ajustes pelo IPC, no headless

async function ipc(): Promise<void> {
  const env = { ...process.env, KIWI_DEBUG: "1" };
  const child = spawn(helper, ["--stdio", "--headless"], { env, stdio: ["pipe", "pipe", "ignore"] });
  const lines: Record<string, unknown>[] = [];
  let buf = "";
  child.stdout.on("data", (d: Buffer) => {
    buf += d.toString();
    for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      try {
        lines.push(JSON.parse(line));
      } catch {}
    }
  });
  const waitFor = async (pred: (m: Record<string, unknown>) => boolean, ms = 15_000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const m = lines.find(pred);
      if (m) return m;
      await Bun.sleep(20);
    }
    return undefined;
  };
  const send = async (id: string, msg: Record<string, unknown>) => {
    child.stdin.write(`${JSON.stringify({ v: 1, id, ...msg })}\n`);
    return (await waitFor((m) => m.type === "result" && m.id === id)) as { ok: boolean; error?: string; data?: Record<string, unknown> } | undefined;
  };
  try {
    if (!(await waitFor((m) => m.type === "ready"))) return fail("ipc: o helper não ficou de pé");
    const before = await send("s0", { type: "debug.island" });
    if (before?.data?.running !== false) fail(`ipc: antes do config.set, a ilha não podia estar de pé (${JSON.stringify(before)})`);
    for (const [i, island] of [{ on: "x" }, { appearance: "rosa" }, { kiwi: "rosa" }, { kiwi: true }, "on", true].entries()) {
      const r = await send(`bad${i}`, { type: "config.set", island });
      if (r?.ok !== false || r.error !== "invalid_value") fail(`ipc: config.set {island: ${JSON.stringify(island)}} devia ser recusado (${JSON.stringify(r)})`);
    }
    const ok = await send("set", { type: "config.set", island: { on: true, appearance: "glass", dictation: "drop" } });
    if (!ok?.ok) fail(`ipc: config.set {island} válido recusado (${JSON.stringify(ok)})`);
    const state = await send("state", { type: "debug.island" });
    const d = state?.data ?? {};
    if (d.on !== true || d.appearance !== "glass") fail(`ipc: o helper não guardou a ilha (${JSON.stringify(d)})`);
    if (d.enabled !== false || d.running !== false) fail(`ipc: no headless a ilha nunca vai à tela (${JSON.stringify(d)})`);
    // O Kiwi na ilha (T2441): a conversa de fábrica, o gato guardado, e o campo que não abre sem a ilha de pé.
    if (d.kiwi !== "grow" || d.kiwiShown !== false) fail(`ipc: o Kiwi da ilha começa na conversa, sem nada à vista (${JSON.stringify(d)})`);
    if (!(await send("setKiwi", { type: "config.set", island: { kiwi: "cat" } }))?.ok) fail("ipc: config.set {island: {kiwi: cat}} recusado");
    const cat = (await send("stateKiwi", { type: "debug.island" }))?.data ?? {};
    if (cat.kiwi !== "cat" || cat.appearance !== "glass") fail(`ipc: a forma do Kiwi não ficou guardada sozinha (${JSON.stringify(cat)})`);
    const open = await send("kiwiOpen", { type: "island.kiwi", open: true });
    if (open?.ok !== false || open.error !== "island_off") fail(`ipc: o campo do Kiwi no headless devia voltar island_off (${JSON.stringify(open)})`);
    for (const [i, cmd] of [{}, { open: false }, { error: 3 }].entries()) {
      const r = await send(`kiwiBad${i}`, { type: "island.kiwi", ...cmd });
      if (r?.ok !== false || r.error !== "invalid_value") fail(`ipc: island.kiwi ${JSON.stringify(cmd)} devia ser recusado (${JSON.stringify(r)})`);
    }
    const kiwi = await send("kiwi", { type: "debug.island", shortcut: "kiwi" });
    if (!kiwi?.ok || !(await waitFor((m) => m.type === "island.shortcut" && m.shortcut === "kiwi"))) fail("ipc: o atalho Kiwi não avisou o app");
    await send("mac", { type: "debug.island", shortcut: "macAudio" });
    if (!(await waitFor((m) => m.type === "meeting.error" && m.error === "headless_no_mic", 3000))) fail("ipc: o Áudio do Mac no headless devia ser recusado");
    if (lines.some((m) => m.type === "meeting.started")) fail("ipc: uma gravação começou no headless");
    const bad = await send("badShortcut", { type: "debug.island", shortcut: "outro" });
    if (bad?.ok !== false) fail("ipc: um atalho que não existe devia ser recusado");
    if (!failed) console.log("ok ipc: os Ajustes, o atalho Kiwi e o headless");
  } finally {
    child.kill("SIGTERM");
  }
}

// MARK: 2 e 3. A ilha fora da tela: as conferências e a CPU

type Row = { check: string; ok: boolean; detail: unknown };
type Probe = {
  ok: boolean;
  checks?: Row[];
  dictationChecks?: Row[];
  dictationFailures?: string[];
  catOnRealScreen?: number;
  cpu?: Record<string, number>;
  scenes?: { name: string; frames: number }[];
  margins?: { name: string; ok: boolean; samples: number; left?: number; right?: number; low?: unknown[] }[];
  error?: string;
};

function probe(args: string[], timeout = 240_000, json?: string): Probe {
  const r = spawnSync(helper, ["--island-probe", tmp, ...args], { encoding: "utf8", timeout });
  const line = r.stdout.trim().split("\n").at(-1) ?? "{}";
  if (json) writeFileSync(json, line + "\n");
  try {
    return JSON.parse(line) as Probe;
  } catch {
    return { ok: false };
  }
}

/** Por que a sondagem saiu `ok: false` sem nenhuma conferência dela vermelha: o ditado (T2440) ou o gato do probe. */
function outsideFailures(r: Probe): string[] {
  const out: string[] = [];
  for (const c of r.dictationChecks ?? []) if (!c.ok) out.push(`ditado ${c.check} (${JSON.stringify(c.detail)})`);
  for (const f of r.dictationFailures ?? []) out.push(`ditado ${f}`);
  if (r.catOnRealScreen) out.push(`catOnRealScreen ${r.catOnRealScreen}`);
  if (!out.length && !r.ok && (r.checks ?? []).every((c) => c.ok)) out.push("ok: false sem motivo no JSON");
  return out;
}

function checks(): void {
  const json = arg("--json");
  const r = probe(["--checks", "--cat-page", CAT_PAGE], 240_000, json && path.resolve(json));
  for (const c of r.checks ?? []) if (!c.ok) fail(`probe ${c.check} (${JSON.stringify(c.detail)})`);
  for (const f of outsideFailures(r)) fail(`probe ${f}`);
  if (!r.checks?.length) fail("probe: nenhuma conferência voltou");
  else if (r.ok) console.log(`ok probe: ${r.checks.length} conferências (o hover, o clique que passa, o interruptor, a acessibilidade, o Kiwi nas duas formas, o repouso sem nada à vista)`);
}

function cpu(): void {
  const r = probe(["--island-cpu", String(SECONDS)]);
  for (const [scene, ceiling] of Object.entries(CPU_CEILING)) {
    const v = r.cpu?.[scene];
    if (v === undefined) fail(`cpu: sem a cena "${scene}"`);
    else if (v > ceiling) fail(`cpu: ${scene} ${v.toFixed(2)} % > ${ceiling} %`);
    else console.log(`ok cpu: ${scene} ${v.toFixed(2)} % (teto ${ceiling} %)`);
  }
}

// MARK: 5. A margem interna

/** As cenas, com e sem notch, preta e vidro (sem vidro neste Mac, a de vidro sai preta, e mede o mesmo). */
const MARGIN_SCENES = "abrir,clique,gravacao,audio-do-mac,kiwi-cresce,kiwi-gato,ditado-asas,ditado-gota,ditado-centro";
function margins(): void {
  const r = probe(["--margins", "--scenes", MARGIN_SCENES, "--screens", "notch,no-notch", "--appearances", "black,glass", "--cat-page", CAT_PAGE], 600_000);
  const list = r.margins ?? [];
  if (!list.length) fail(`margem: nenhuma cena voltou (${r.error ?? "sem erro"})`);
  for (const m of list) {
    if (!m.ok) fail(`margem: ${m.name} ${m.left ?? "?"}/${m.right ?? "?"} pt (${m.samples} estados) ${JSON.stringify(m.low ?? [])}`);
  }
  if (list.length && list.every((m) => m.ok)) {
    const low = Math.min(...list.map((m) => Math.min(m.left ?? 99, m.right ?? 99)));
    const states = list.reduce((n, m) => n + m.samples, 0);
    console.log(`ok margem: ${list.length} cenas, ${states} estados parados, a menor ${low} pt (piso 15)`);
  }
}

// MARK: 4. Os vídeos

function videos(out: string): void {
  mkdirSync(out, { recursive: true });
  const sets: string[][] = [
    ["--scenes", "abrir,clique,gravacao,audio-do-mac", "--screens", "notch,no-notch", "--appearances", "black,glass", "--backdrops", "foto"],
    ["--scenes", "abrir,gravacao", "--screens", "notch", "--appearances", "black,glass", "--backdrops", "claro,escuro"],
    ["--scenes", "abrir,gravacao", "--screens", "notch", "--appearances", "black", "--backdrops", "foto", "--reduce-motion"],
    // O Kiwi (T2441): as duas formas, com a página do gato.
    ["--scenes", "kiwi-cresce,kiwi-gato", "--screens", "notch,no-notch", "--appearances", "black,glass", "--backdrops", "foto", "--cat-page", CAT_PAGE],
    ["--scenes", "kiwi-cresce,kiwi-gato", "--screens", "notch", "--appearances", "black", "--backdrops", "claro", "--cat-page", CAT_PAGE],
    ["--scenes", "kiwi-cresce,kiwi-gato", "--screens", "notch", "--appearances", "black", "--backdrops", "foto", "--reduce-motion", "--cat-page", CAT_PAGE],
  ];
  for (const set of sets.filter((s) => !VIDEO_ONLY || s[1]!.includes(VIDEO_ONLY))) {
    const r = probe(set, 600_000);
    if (!r.ok) fail(`vídeo: ${set.join(" ")}`);
    for (const s of r.scenes ?? []) {
      const dir = path.join(tmp, s.name);
      const frames = readdirSync(dir).filter((f) => f.endsWith(".png")).length;
      // O MP4 inteiro, e o WebP animado com a metade dos pixels (o tamanho de um print do PR).
      const mp4 = spawnSync("ffmpeg", ["-loglevel", "error", "-y", "-framerate", "30", "-i", path.join(dir, "%04d.png"), "-vf", "scale=1520:-2", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "20", path.join(out, `${s.name}.mp4`)]);
      // O ffmpeg daqui não tem o WebP: ele reduz os quadros, e o `img2webp` (libwebp) junta a 30 quadros por segundo.
      const small = path.join(dir, "small");
      mkdirSync(small, { recursive: true });
      const scale = spawnSync("ffmpeg", ["-loglevel", "error", "-y", "-i", path.join(dir, "%04d.png"), "-vf", "scale=760:-2", path.join(small, "%04d.png")]);
      const list = readdirSync(small).filter((f) => f.endsWith(".png")).sort().map((f) => path.join(small, f));
      const webp = spawnSync("img2webp", ["-loop", "0", "-lossy", "-q", "80", "-m", "4", "-d", "33", ...list, "-o", path.join(out, `${s.name}.webp`)]);
      if (mp4.status !== 0 || scale.status !== 0 || webp.status !== 0) fail(`vídeo: ${s.name} não codificou`);
      else console.log(`ok vídeo: ${s.name} (${frames} quadros)`);
    }
  }
}

try {
  // `--no-checks`: só os vídeos (num lease do bench à parte, quando as conferências já passaram no mesmo sha).
  if (process.argv.includes("--margins-only")) margins();
  else if (!process.argv.includes("--no-checks")) {
    await ipc();
    checks();
    cpu();
    if (!process.argv.includes("--no-margins")) margins();
  }
  if (VIDEO) videos(path.resolve(VIDEO));
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
console.log(failed ? "island-check: FALHOU" : "island-check: tudo certo");
process.exit(failed ? 1 : 0);
