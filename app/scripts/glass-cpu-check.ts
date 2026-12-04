// A CPU do vidro (spec #33, T1298): a pílula, a reunião e o cartão do dicionário (T3021) e o balão do gato, com o
// vidro e sem ele (`KIWI_GLASS=off`), parados e animando, pelo `kiwi-helper --glass-probe --cpu` (as superfícies de
// verdade fora de todas as telas, sem mic, sem atalho, nada na tela de ninguém). As rodadas alternam com e sem vidro, para a deriva da máquina cair nos dois, e as
// metas julgam a mediana (como o perf-check, #548):
//
// Os tetos são o custo medido do vidro com folga para o ruído da máquina (lead #1535, T1298): o que passar deles é
// regressão. A meta de antes (parado +0,5, animando +3) estourou em 4 cenas, e o lead aceitou os números de hoje:
// - a pílula parada (o ✓): ~+1,2 (o vidro fica ~1 ponto parado na tela, como o T538 já tinha medido);
// - ouvindo e o texto ao vivo: ~+3 a +7, o que dura o ditado; tentei tirar as barras de 30 Hz do grupo de vidro (num
//   objeto próprio e por cima do vidro), e a diferença ficou no ruído;
// - o "Ver mais" indo e voltando sem parar: +15 a +19, o vidro mudando de tamanho a cada quadro da mola (harry #514), só
//   durante a mola (~0,4 s por clique);
// - o balão parado e o processando: perto de 0 e +3.
//
// A CPU é a do helper (o processo todo) e, no balão, mais a do `WebContent` da página. A composição do vidro numa
// janela fora da tela não passa pelo WindowServer como passaria na tela: o número é do app, não do sistema.
// Máquina compartilhada: pegue `kiwi lock bench --ttl 10m` antes (AGENTS.md).
//
// Os tetos foram medidos com o helper release, o que vai no app (lead #1737): o padrão é ele. O debug (sem otimização)
// dá números mais altos e não se compara com os tetos; `KIWI_HELPER=<outro>` só para investigar.
//
//   (cd ../native && swift build -c release --product kiwi-helper)
//   bun scripts/glass-cpu-check.ts [--runs 5] [--seconds 4]
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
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
/** Cada cena e o teto da diferença com vidro sobre sem vidro, em pontos (o medido com folga). */
const SCENES: [string, number][] = [
  ["pilula-parada", 2],
  ["pilula-ouvindo", 10],
  ["pilula-texto-ao-vivo", 10],
  ["pilula-processando", 6],
  ["reuniao-parada", 2], // T3021: a peça única de vidro gravando, o relógio a cada segundo; medido +0,3
  ["cartao-parado", 2], // T3021: medido +0,0
  // T3021: trocando de forma sem parar (o convite e a pílula, a oferta e o pedido, a cada 0,6 s), a moldura do vidro e o
  // recorte do conteúdo mudam de tamanho a cada quadro da mola, como no "Ver mais" do balão. Medido +29,0 e +24,5
  // (mediana de 3, release). Na reunião de verdade, isso dura ~0,5 s por troca, umas poucas vezes por reunião.
  ["reuniao-trocando", 35],
  ["cartao-trocando", 35],
  ["balao-parado", 1.5],
  ["balao-ver-mais", 25], // medido +15 a +19 em 4 rodadas (T1298): o lado com vidro varia 25–28 %
];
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
console.log(`\n| cena | sem vidro | com vidro | diferença | teto |\n|---|---|---|---|---|`);
for (const [name, limit] of SCENES) {
  const off = median(samples.sem[name] ?? []);
  const on = median(samples.vidro[name] ?? []);
  const diff = on - off;
  const ok = Number.isFinite(diff) && diff <= limit;
  failed ||= !ok;
  console.log(`| ${name} | ${off.toFixed(1)} % | ${on.toFixed(1)} % | ${diff >= 0 ? "+" : ""}${diff.toFixed(1)} | ≤ +${limit} ${ok ? "ok" : "PASSOU"} |`);
}
console.log(`\nmediana de ${RUNS} rodadas de cada lado, ${SECONDS} s por cena; % de um núcleo (helper${" + página no balão"})`);
process.exit(failed ? 1 : 0);
