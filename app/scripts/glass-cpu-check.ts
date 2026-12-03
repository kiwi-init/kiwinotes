// A CPU do vidro (spec #33, T1298): a pílula e o balão do gato com o vidro e sem ele (`KIWI_GLASS=off`), parados e
// animando, pelo `kiwi-helper --glass-probe --cpu` (as superfícies de verdade fora de todas as telas, sem mic, sem
// atalho, nada na tela de ninguém). As rodadas alternam com e sem vidro, para a deriva da máquina cair nos dois, e as
// metas julgam a mediana (como o perf-check, #548):
//
// - parado (a pílula com o ✓, o balão aberto): com vidro, no máximo +0,5 ponto sobre sem vidro (perto de 0 %);
// - animando (ouvindo, o texto ao vivo, processando, o "Ver mais" indo e voltando): no máximo +3 pontos (o T538 mediu
//   +1,5–2,5).
//
// A CPU é a do helper (o processo todo) e, no balão, mais a do `WebContent` da página. A composição do vidro numa
// janela fora da tela não passa pelo WindowServer como passaria na tela: o número é do app, não do sistema.
// Máquina compartilhada: pegue `kiwi lock bench --ttl 10m` antes (AGENTS.md).
//
//   bun scripts/glass-cpu-check.ts [--runs 5] [--seconds 4]       (precisa do `swift build` em native/)
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const app = path.resolve(import.meta.dirname, "..");
const helper = process.env.KIWI_HELPER ?? path.join(app, "..", "native", ".build", "debug", "kiwi-helper");
if (!existsSync(helper)) throw new Error(`sem o helper em ${helper}: rode \`swift build\` em native/`);
const opt = (name: string, d: number) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? Number(process.argv[i + 1]) : d;
};
const RUNS = opt("--runs", 5);
const SECONDS = opt("--seconds", 4);

const page = path.join(app, "dist", "catoverlay");
const build = spawnSync("bun", ["x", "vite", "build"], { cwd: app, stdio: "ignore", env: { ...process.env, KIWI_UI_WINDOW: "catoverlay" } });
if (build.status !== 0 || !existsSync(path.join(page, "index.html"))) throw new Error("o build da página catoverlay falhou");

type Scene = { helper: number; pagina?: number };
const SCENES: [string, "parado" | "animando"][] = [
  ["pilula-parada", "parado"],
  ["pilula-ouvindo", "animando"],
  ["pilula-texto-ao-vivo", "animando"],
  ["pilula-processando", "animando"],
  ["balao-parado", "parado"],
  ["balao-ver-mais", "animando"],
];
const LIMIT = { parado: 0.5, animando: 3 };
const samples: Record<"vidro" | "sem", Record<string, number[]>> = { vidro: {}, sem: {} };

const tmp = mkdtempSync(path.join(tmpdir(), "kiwi-glass-cpu-"));
let failed = false;
try {
  for (let i = 0; i < RUNS * 2; i++) {
    // Alternando: vidro, sem, sem, vidro, vidro, sem… (o mesmo número de cada lado, nas duas pontas).
    const glass = i % 4 === 0 || i % 4 === 3;
    const env = { ...process.env, KIWI_GLASS: glass ? "on" : "off" };
    const r = spawnSync(helper, ["--glass-probe", tmp, "--page", page, "--cpu", String(SECONDS)], { env, encoding: "utf8", timeout: 180_000 });
    const line = r.stdout.trim().split("\n").at(-1) ?? "{}";
    const res = JSON.parse(line) as { cpu?: Record<string, Scene | boolean> };
    const cpu = res.cpu ?? {};
    if (r.status !== 0 || cpu.glass !== glass) {
      console.log(`FALHOU rodada ${i + 1} (${glass ? "vidro" : "sem"}): exit ${r.status}, ${line.slice(0, 200)}`);
      failed = true;
      continue;
    }
    if (glass && cpu.glassShownAtEnd !== true) console.log(`aviso: rodada ${i + 1}, o vidro do balão não estava na tela no fim`);
    const side = samples[glass ? "vidro" : "sem"];
    for (const [name] of SCENES) {
      const s = cpu[name] as Scene | undefined;
      if (!s) continue;
      (side[name] ??= []).push(s.helper + (s.pagina ?? 0));
    }
    console.log(`rodada ${i + 1}/${RUNS * 2} (${glass ? "vidro" : "sem vidro"}): ${SCENES.map(([n]) => `${n} ${((cpu[n] as Scene)?.helper ?? NaN).toFixed(1)}${(cpu[n] as Scene)?.pagina !== undefined ? `+${(cpu[n] as Scene).pagina!.toFixed(1)}` : ""}`).join(", ")}`);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? NaN;
console.log(`\n| cena | sem vidro | com vidro | diferença | meta |\n|---|---|---|---|---|`);
for (const [name, kind] of SCENES) {
  const off = median(samples.sem[name] ?? []);
  const on = median(samples.vidro[name] ?? []);
  const diff = on - off;
  const ok = Number.isFinite(diff) && diff <= LIMIT[kind];
  failed ||= !ok;
  console.log(`| ${name} | ${off.toFixed(1)} % | ${on.toFixed(1)} % | ${diff >= 0 ? "+" : ""}${diff.toFixed(1)} | ${kind}: ≤ +${LIMIT[kind]} ${ok ? "ok" : "PASSOU"} |`);
}
console.log(`\nmediana de ${RUNS} rodadas de cada lado, ${SECONDS} s por cena; % de um núcleo (helper${" + página no balão"})`);
process.exit(failed ? 1 : 0);
