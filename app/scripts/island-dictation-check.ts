// O ditado na ilha (spec #1957, T2440), sem mic, sem atalho, sem diálogo e nada na tela de ninguém. Sala limpa.
//
// 1. Os Ajustes pelo IPC: o helper `--stdio --headless` (KIWI_DEBUG=1) guarda a forma do `config.set {island: {dictation}}`
//    e recusa a que não existe, sem mudar a que estava.
// 2. A ilha de verdade fora da tela (`kiwi-helper --island-probe --checks`, as `dictationChecks`): o ditado vai para a ilha
//    e a pílula não abre, a forma é a que o ditado pede, o ✕ e o ✓ no hover, o processando sem os atalhos, o erro em cada
//    forma, a gota fora da forma e pegando o clique, a volta ao ponto, e nenhum relógio depois.
// 3. A CPU (`--island-cpu`, a `dictationCpu`): o processo inteiro, ouvindo em cada forma (os níveis de mentira, no ritmo do
//    `audio.level`) e parado depois, com o helper release, o que vai no app. A máquina é dividida e o absoluto muda muito
//    de uma medida para outra, então são 3 rodadas, vale a mediana, e o teto de "ouvindo" é relativo: cada forma no máximo
//    1,2× a pílula de hoje, medida do mesmo jeito nas mesmas rodadas. Parada, depois, o teto é absoluto (perto de 0).
// 4. `--video <pasta>`: as três formas em vídeo (WebP e MP4), com e sem notch, preta e vidro, e com o "Reduzir movimento",
//    para o `evidence/T2440/`. Com ele, a CPU fica de fora, para cada lote caber no `kiwi lock bench` (até 8 min).
//
// Máquina compartilhada: pegue `kiwi lock bench --ttl 10m` antes (AGENTS.md).
//
//   (cd ../native && swift build -c release --product kiwi-helper)
//   bun scripts/island-dictation-check.ts [--seconds 6] [--video <pasta>]
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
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
const FORMS = ["wings", "drop", "center"] as const;

const ROUNDS = 3;
/** Ouvindo: no máximo isto vezes a pílula de hoje. */
const LISTENING_VS_TODAY = 1.2;
/** Parada, depois do ditado: em % de um núcleo. */
const IDLE_CEILING = 0.3;

let failed = false;
const fail = (what: string) => {
  console.log(`FALHOU ${what}`);
  failed = true;
};
const tmp = mkdtempSync(path.join(tmpdir(), "kiwi-island-dictation-"));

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
  const form = async (id: string) => (await send(id, { type: "debug.island" }))?.data?.dictation;
  try {
    if (!(await waitFor((m) => m.type === "ready"))) return fail("ipc: o helper não ficou de pé");
    if ((await form("d0")) !== "wings") fail("ipc: de fábrica, as asas");
    for (const [i, dictation] of FORMS.entries()) {
      const r = await send(`set${i}`, { type: "config.set", island: { on: true, dictation } });
      if (!r?.ok) fail(`ipc: config.set {island: {dictation: ${dictation}}} recusado (${JSON.stringify(r)})`);
      if ((await form(`get${i}`)) !== dictation) fail(`ipc: o helper não guardou ${dictation}`);
    }
    for (const [i, dictation] of ["bolha", 1, null, true].entries()) {
      const r = await send(`bad${i}`, { type: "config.set", island: { dictation } });
      if (r?.ok !== false || r.error !== "invalid_value") fail(`ipc: config.set {island: {dictation: ${JSON.stringify(dictation)}}} devia ser recusado (${JSON.stringify(r)})`);
    }
    if ((await form("after")) !== "center") fail("ipc: uma forma recusada mudou a que estava");
    if (!failed) console.log("ok ipc: as três formas guardadas, e a que não existe recusada");
  } finally {
    child.kill("SIGTERM");
  }
}

// MARK: 2 e 3. A ilha fora da tela: as conferências e a CPU

type Row = { check: string; ok: boolean; detail: unknown };
type Probe = { ok: boolean; dictationFailures?: string[]; dictationChecks?: Row[]; dictationCpu?: Record<string, number>; scenes?: { name: string; frames: number }[] };

function probe(args: string[], timeout = 300_000): Probe {
  const r = spawnSync(helper, ["--island-probe", tmp, ...args], { encoding: "utf8", timeout, env: { ...process.env, KIWI_FAKE_AGENT: "1" } });
  const line = r.stdout.trim().split("\n").at(-1) ?? "{}";
  try {
    const p = JSON.parse(line) as Probe;
    // Uma cena em que o ditado não foi à ilha (a pílula abriria; no probe, longe das telas).
    for (const f of p.dictationFailures ?? []) fail(`probe ${f} (${args.join(" ")})`);
    return p;
  } catch {
    return { ok: false };
  }
}

function checks(): void {
  const r = probe(["--checks"]);
  const rows = r.dictationChecks ?? [];
  for (const c of rows) if (!c.ok) fail(`probe ${c.check} (${JSON.stringify(c.detail)})`);
  if (!rows.length) fail("probe: nenhuma conferência do ditado voltou");
  else if (rows.every((c) => c.ok)) console.log(`ok probe: ${rows.length} conferências do ditado, com e sem notch`);
}

function cpu(): void {
  const runs = Array.from({ length: ROUNDS }, () => probe(["--island-cpu", String(SECONDS)]).dictationCpu ?? {});
  const median = (key: string) => {
    const v = runs.map((r) => r[key]).filter((x): x is number => typeof x === "number").sort((a, b) => a - b);
    return v.length === ROUNDS ? v[Math.floor(ROUNDS / 2)] : undefined;
  };
  const today = median("pill-today-listening");
  if (today === undefined) return fail("cpu: sem a medida da pílula de hoje");
  console.log(`a pílula de hoje, ouvindo: ${today.toFixed(2)} % (mediana de ${ROUNDS})`);
  for (const form of FORMS) {
    const listening = median(`listening-${form}`);
    const idle = median(`idle-after-${form}`);
    const ceiling = today * LISTENING_VS_TODAY;
    if (listening === undefined) fail(`cpu: sem a medida listening-${form}`);
    else if (listening > ceiling) fail(`cpu: ouvindo, ${form} ${listening.toFixed(2)} % > ${ceiling.toFixed(2)} % (${LISTENING_VS_TODAY}× a pílula)`);
    else console.log(`ok cpu: ouvindo, ${form} ${listening.toFixed(2)} % (${(listening / today).toFixed(2)}× a pílula de hoje)`);
    if (idle === undefined) fail(`cpu: sem a medida idle-after-${form}`);
    else if (idle > IDLE_CEILING) fail(`cpu: parada depois, ${form} ${idle.toFixed(2)} % > ${IDLE_CEILING} %`);
    else console.log(`ok cpu: parada depois, ${form} ${idle.toFixed(2)} % (teto ${IDLE_CEILING} %)`);
  }
}

// MARK: 4. Os vídeos

function videos(out: string): void {
  mkdirSync(out, { recursive: true });
  const scenes = FORMS.map((f) => `ditado-${{ wings: "asas", drop: "gota", center: "centro" }[f]}`).join(",");
  const sets: string[][] = [
    ["--scenes", scenes, "--screens", "notch,no-notch", "--appearances", "black,glass", "--backdrops", "foto"],
    ["--scenes", scenes, "--screens", "notch", "--appearances", "black,glass", "--backdrops", "claro"],
    ["--scenes", scenes, "--screens", "notch", "--appearances", "black", "--backdrops", "foto", "--reduce-motion"],
    // Sem o texto ao vivo (T3098, harry #3093): só as ondas, em cada forma.
    ["--scenes", scenes.split(",").map((s) => `${s}-sem-texto`).join(","), "--screens", "notch,no-notch", "--appearances", "black", "--backdrops", "foto"],
  ];
  for (const set of sets) {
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
  await ipc();
  checks();
  if (VIDEO) videos(path.resolve(VIDEO));
  else cpu();
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
console.log(failed ? "island-dictation-check: FALHOU" : "island-dictation-check: tudo certo");
process.exit(failed ? 1 : 0);
