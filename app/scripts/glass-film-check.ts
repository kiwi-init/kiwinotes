// O filme do vidro líquido como roteiro (spec #1942, T3694): `kiwi-helper --glass-probe <pasta> --film <cena>`, com e
// sem o "Reduzir movimento", nos três fundos, pelo helper com o SDK do release (`helperForScripts`, spec #2980).
//
// A sonda já confere, e sai com 1 se algo falha:
// - que nenhuma janela chega a uma tela;
// - o movimento quadro a quadro: com o Reduzir, a moldura nunca passa da forma nova e o toque não cresce;
// - o ✓ verde, pelos painéis de verdade.
//
// Este roteiro confere, sobre os quadros (T3021, rodada 2):
// - **quadros cheios:** nenhum take curto (a carga da máquina), com quadros quase vazios ou pretos (a captura em branco
//   no começo, ou o WindowServer que por um instante não desenha as janelas fora da tela). Esses são da captura, não do
//   app: a cena se filma de novo uma vez, e só falha se repetir;
// - **nenhum salto isolado:** uma troca de conteúdo num quadro só, como o corte do "Gravar" da rodada 1. É um quadro
//   cuja diferença para o anterior passa de 3 (a média do cinza, de 0 a 255) e de 3 vezes a dos dois vizinhos. A medida
//   é sobre o cinza do RGB cru: a diferença do `blend` do ffmpeg em PNG com alfa inventa saltos.
// - **o vidro deixa o fundo passar** (#3709): uma captura que tira a janela da peça sozinha mostra o vidro cinza, e o
//   vídeo mente. Num quadro parado, a peça é onde o take claro difere do seu primeiro quadro (o fundo sem a peça). Ali
//   dentro, o take foto menos o claro tem de ser a foto atrás do vidro: a diferença média passa de 8 (de 0 a 255) e
//   acompanha a do fundo (correlação ≥ 0,15). Com a captura sozinha, as duas ficam perto de 0.
//
// Nada na tela de ninguém (as janelas da sonda ficam fora de todas as telas), sem mic, sem colar. Precisa do `ffmpeg`.
// Máquina compartilhada: pegue `kiwi lock bench --ttl 10m` antes (AGENTS.md); ~25 s por cena e modo.
//
//   (cd ../native && swift build)
//   bun scripts/glass-film-check.ts [--scenes reuniao,cartao] [--reduce on|off|both] [--out <pasta>] [--videos <pasta>]
//
// `--out` guarda os quadros (senão, uma pasta temporária que some no fim); `--videos` grava o MP4 e o WebP de cada take,
// os do `evidence/`.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { helperForScripts } from "../src/headless/release-sdk.ts";

const app = path.resolve(import.meta.dirname, "..");
const opt = (name: string, d: string) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : d;
};
/** As cenas do `--film` (o `GlassFilm.Scene` do helper). */
const SCENES = opt("--scenes", "reuniao,cartao").split(",").filter(Boolean);
const REDUCE = opt("--reduce", "both");
if (!["on", "off", "both"].includes(REDUCE)) throw new Error(`--reduce ${REDUCE}: use on, off ou both`);
const modes = REDUCE === "both" ? [false, true] : [REDUCE === "on"];
const keep = opt("--out", "");
const videos = opt("--videos", "");

/** Um take é curto abaixo desta fração do mais longo da mesma cena: a máquina não deu conta de gravar a 30. */
const MIN_SHARE = 0.95;
/** Um quadro quase vazio: o PNG de um fundo liso, sem a peça. */
const EMPTY_PNG = 6_000;
/** O vidro mostra o fundo: a diferença média foto − claro dentro da peça e a correlação dela com a dos fundos. */
const BACKDROP_MIN = 8;
const BACKDROP_CORR = 0.15;
/**
 * O salto isolado: mais que `JUMP` (a média do cinza de 0 a 255) e mais que `JUMP_RATIO` vezes os dois vizinhos, o
 * critério da revisão (honest-swan, #4040; lead #4078).
 */
const JUMP = 3;
const JUMP_RATIO = 3;

if (spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status !== 0) {
  console.error("sem o ffmpeg: ele lê os quadros para a conferência dos saltos (brew install ffmpeg)");
  process.exit(2);
}
const helper = helperForScripts(process.env.KIWI_HELPER ?? path.join(app, "..", "native", ".build", "debug", "kiwi-helper"));
if (!existsSync(helper)) {
  console.error(`sem o helper em ${helper}: rode \`swift build\` em native/`);
  process.exit(2);
}

const out = keep ? path.resolve(keep) : mkdtempSync(path.join(tmpdir(), "kiwi-glass-film-"));
mkdirSync(out, { recursive: true });
if (videos) mkdirSync(path.resolve(videos), { recursive: true });

/** A diferença entre cada quadro e o anterior, na média do RGB cru (a imagem reduzida a 1/4, que basta para a média). */
function frameDiffs(dir: string, count: number): number[] {
  const r = spawnSync("ffmpeg", ["-loglevel", "error", "-framerate", "30", "-i", path.join(dir, "%04d.png"), "-vf", "scale=iw/4:ih/4,format=rgb24,format=gray", "-f", "rawvideo", "-"], {
    maxBuffer: 1 << 30,
  });
  if (r.status !== 0) throw new Error(`ffmpeg em ${dir}: ${r.stderr}`);
  const raw = r.stdout as Buffer;
  const size = raw.length / count;
  const diffs: number[] = [];
  for (let i = 1; i < count; i++) {
    let sum = 0;
    for (let b = 0; b < size; b++) sum += Math.abs(raw[i * size + b] - raw[(i - 1) * size + b]);
    diffs.push(sum / size);
  }
  return diffs;
}

/** Os quadros em cinza, a 1/4 do tamanho. */
function grayFrames(dir: string): Buffer[] {
  const count = readdirSync(dir).filter((f) => f.endsWith(".png")).length;
  const r = spawnSync("ffmpeg", ["-loglevel", "error", "-framerate", "30", "-i", path.join(dir, "%04d.png"), "-vf", "scale=iw/4:ih/4,format=rgb24,format=gray", "-f", "rawvideo", "-"], {
    maxBuffer: 1 << 30,
  });
  if (r.status !== 0) throw new Error(`ffmpeg em ${dir}: ${r.stderr}`);
  const raw = r.stdout as Buffer;
  const size = raw.length / count;
  return Array.from({ length: count }, (_, i) => raw.subarray(i * size, (i + 1) * size));
}

function meanDiff(a: Buffer, b: Buffer): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
}

function correlation(xs: number[], ys: number[]): number {
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sx = 0, sy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sx += (xs[i] - mx) ** 2;
    sy += (ys[i] - my) ** 2;
  }
  return sx && sy ? sxy / Math.sqrt(sx * sy) : 0;
}

/** O vidro deixa o fundo passar: no quadro parado com a peça maior, foto − claro dentro dela segue a foto. */
function backdropThrough(claroDir: string, fotoDir: string): { frame: number; amplitude: number; corr: number } {
  const c = grayFrames(claroDir);
  const f = grayFrames(fotoDir);
  let best: { k: number; mask: number[] } | null = null;
  for (let k = 10; k < Math.min(c.length, f.length) - 10; k++) {
    if (meanDiff(c[k], c[k - 1]) > 0.5 || meanDiff(f[k], f[k - 1]) > 0.5) continue;
    const mask: number[] = [];
    for (let i = 0; i < c[k].length; i++) if (Math.abs(c[k][i] - c[0][i]) > 6) mask.push(i);
    if (!best || mask.length > best.mask.length) best = { k, mask };
  }
  if (!best || best.mask.length === 0) return { frame: 0, amplitude: 0, corr: 0 };
  const { k, mask } = best;
  const piece = mask.map((i) => f[k][i] - c[k][i]);
  const backdrop = mask.map((i) => f[0][i] - c[0][i]);
  const amplitude = piece.reduce((a, b) => a + Math.abs(b), 0) / piece.length;
  return { frame: k, amplitude, corr: correlation(piece, backdrop) };
}

/** Os quadros (1-based, como os PNGs a partir de 0001) cuja troca é um salto isolado. */
function isolatedJumps(diffs: number[]): Array<{ frame: number; diff: number }> {
  const jumps: Array<{ frame: number; diff: number }> = [];
  for (let i = 0; i < diffs.length; i++) {
    const before = diffs[i - 1] ?? 0;
    const after = diffs[i + 1] ?? 0;
    if (diffs[i] > JUMP && diffs[i] > JUMP_RATIO * before && diffs[i] > JUMP_RATIO * after) jumps.push({ frame: i + 1, diff: diffs[i] });
  }
  return jumps;
}

/** Um quadro preto: a média do cinza abaixo disto (a captura sem as janelas). */
const BLACK = 12;

type Run = { rows: string[]; backdrops: string[]; failed: boolean; glitch: boolean };

/**
 * Uma cena num modo. `glitch`: algum take com quadros pretos, quase vazios ou curto, defeitos da captura (a máquina
 * carregada, o WindowServer sem desenhar as janelas fora da tela por um instante), não do app: vale filmar de novo.
 */
function filmOnce(scene: string, reduce: boolean): Run | null {
  const run: Run = { rows: [], backdrops: [], failed: false, glitch: false };
  const args = ["--glass-probe", out, "--film", scene, ...(reduce ? ["--film-reduce-motion"] : [])];
  const r = spawnSync(helper, args, { encoding: "utf8", timeout: 180_000, env: { ...process.env, KIWI_FAKE_AGENT: "1" } });
  const line = r.stdout?.trim().split("\n").at(-1) ?? "{}";
  const res = JSON.parse(line) as { film?: Record<string, unknown> | string };
  if (typeof res.film === "string") {
    // O vidro desligado neste Mac (macOS < 26, "Reduzir transparência", KIWI_GLASS=off): não há o que filmar.
    console.log(`pulado: ${res.film}`);
    return null;
  }
  const film = (res.film ?? {}) as { ok?: boolean; conferencias?: Array<{ nome: string; ok: boolean; detalhe: string }>; takes?: Array<Record<string, any>> };
  const label = `${scene}${reduce ? " com o Reduzir" : ""}`;
  for (const c of film.conferencias ?? []) {
    if (!c.ok) console.log(`  ${label}: a conferência ${c.nome} falhou (${c.detalhe})`);
  }
  if (r.status !== 0 || film.ok !== true) {
    run.failed = true;
    console.log(`  ${label}: a sonda saiu com ${r.status}${r.status !== 0 && !film.takes ? `: ${(r.stderr ?? "").slice(-300)}` : ""}`);
  }
  const longest = Math.max(0, ...(film.takes ?? []).map((t) => Number(t.quadros ?? 0)));
  const claro = film.takes?.find((t) => t.fundo === "claro" && !t.escapou);
  const foto = film.takes?.find((t) => t.fundo === "foto" && !t.escapou);
  if (claro && foto) {
    const through = backdropThrough(claro.pasta as string, foto.pasta as string);
    const ok = through.amplitude >= BACKDROP_MIN && through.corr >= BACKDROP_CORR;
    if (!ok) run.failed = true;
    run.backdrops.push(`| ${label} | q${through.frame} | ${through.amplitude.toFixed(1)} | ${through.corr.toFixed(2)} | ${ok ? "ok" : "FALHOU: o vidro não mostra o fundo"} |`);
  }
  for (const take of film.takes ?? []) {
    const dir = take.pasta as string;
    if (take.escapou) {
      run.rows.push(`| ${label} | ${take.fundo} | escapou: ${take.escapou} | | | | |`);
      run.failed = true;
      continue;
    }
    const files = readdirSync(dir).filter((f) => f.endsWith(".png")).sort();
    const empty = files.filter((f) => statSync(path.join(dir, f)).size < EMPTY_PNG).length;
    const black = grayFrames(dir).filter((g) => g.reduce((a, b) => a + b, 0) / g.length < BLACK).length;
    const diffs = frameDiffs(dir, files.length);
    const jumps = isolatedJumps(diffs);
    const short = files.length < longest * MIN_SHARE;
    if (short || empty > 0 || black > 0) run.glitch = true;
    const ok = take.ok === true && !short && empty === 0 && black === 0 && jumps.length === 0;
    if (!ok) run.failed = true;
    const m = take.movimento ?? {};
    run.rows.push(
      `| ${label} | ${take.fundo} | ${files.length}${short ? " (curto)" : ""} | ${empty} | ${black} | ${jumps.length ? jumps.map((j) => `q${j.frame} ${j.diff.toFixed(1)}`).join(", ") : `nenhum (maior ${Math.max(...diffs).toFixed(1)})`} | ${m.passou} pt, ${m.toque}× | ${ok ? "ok" : "FALHOU"} |`,
    );
    if (videos) {
      const name = path.basename(dir);
      const mp4 = path.join(path.resolve(videos), `${name}.mp4`);
      spawnSync("ffmpeg", ["-loglevel", "error", "-y", "-framerate", "30", "-i", path.join(dir, "%04d.png"), "-c:v", "libx264", "-crf", "20", "-pix_fmt", "yuv420p", mp4]);
      // O WebP com um quadro sim, outro não, a 67 ms: o mesmo tempo, a metade do tamanho.
      const half = files.filter((_, i) => i % 2 === 0).map((f) => path.join(dir, f));
      spawnSync("img2webp", ["-loop", "0", "-lossy", "-q", "70", "-d", "67", ...half, "-o", path.join(path.resolve(videos), `${name}.webp`)]);
    }
  }
  return run;
}

let failed = false;
const rows: string[] = [];
const backdrops: string[] = [];
const retried: string[] = [];
try {
  for (const scene of SCENES) {
    for (const reduce of modes) {
      let run = filmOnce(scene, reduce);
      // Um defeito da captura: filma de novo, uma vez. Um salto isolado num take limpo é do app e não se repete.
      if (run?.glitch) {
        retried.push(`${scene}${reduce ? " com o Reduzir" : ""}`);
        run = filmOnce(scene, reduce);
      }
      if (!run) continue;
      rows.push(...run.rows);
      backdrops.push(...run.backdrops);
      if (run.failed) failed = true;
    }
  }
} finally {
  if (!keep) rmSync(out, { recursive: true, force: true });
}

if (retried.length) console.log(`filmado de novo (quadros pretos, quase vazios ou um take curto: a captura): ${retried.join(", ")}`);
console.log("| filme | fundo | quadros | quase vazios | pretos | salto isolado | passou da forma, toque | |");
console.log("|---|---|---|---|---|---|---|---|");
for (const row of rows) console.log(row);
console.log("");
console.log("| filme | quadro parado | foto − claro na peça | correlação com o fundo | o vidro mostra o fundo |");
console.log("|---|---|---|---|---|");
for (const row of backdrops) console.log(row);
console.log(failed ? "FALHOU" : "glass-film-check: tudo certo");
process.exit(failed ? 1 : 0);
