// O [Ver mais] do balão do Hub pela mola do vidro (spec #4418, parte 5, T4430; harry #4417): a janela do Hub num WebKit
// headless, com o agente falso, e o vidro de CSS ligado (`data-glass` no `.kn-hub`, o que o app faz quando o helper diz
// que o vidro vale). Um amostrador na página anota cada quadro (`requestAnimationFrame`): o tamanho do grande, se o
// pequeno está à vista, a ponta do rabo e a largura do texto. Confere:
//
// - abrir: o 1º quadro do grande tem o tamanho do pequeno (±2 px), e ele cresce até o dele sem salto isolado (um passo
//   > 3 px e 3× os vizinhos, a régua dos filmes do #1942); nunca um quadro sem balão nem com os dois;
// - o rabo em seta no grande, com a ponta no mesmo lugar da do pequeno (±1,5 px), em todos os quadros;
// - o texto na mesma largura durante toda a mola (não se refaz nem pula de linha), esmaecendo para dentro no abrir e
//   para fora no fechar (a borda da moldura não corta letras à vista);
// - fechar (Esc): encolhe até o pequeno, sem salto, e o pequeno volta no mesmo quadro em que o grande sai;
// - o vidro: o contorno do grande e do pequeno sem a cor do Kiwi (como o overlay, T3020);
// - "Reduzir movimento": abre e fecha na hora, sem mola.
// - a CPU do WebKit (todos os processos dele: a página, a GPU, a rede) abrindo e fechando o [Ver mais] sem parar, com o
//   vidro, em rodadas: o número sai por rodada. Só os processos que este roteiro abriu; pegue o `kiwi lock bench`.
//   `CPU_ONLY=1` pula os quadros e só mede (funciona também no código de antes do T4430, para o A/B com a base:
//   o mesmo roteiro nos dois worktrees, alternados no mesmo lease).
//
// Sai na pasta: `mola.webm` (o vídeo do PR), `quadros.json` e os prints.
//
//   bun scripts/bubble-more-spring-check.ts [pasta]
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { webkit, type Page } from "playwright-core";
import { connect, request } from "./cli";
import { openWindow, peekKiwi, type UiContext } from "./ui-page";
import { fakeRegistry } from "../src/agent/fake/registry";
import { GLASS_SPRING_EASE } from "../ui/catoverlay/glass";

const app = resolve(import.meta.dir, "..");
const out = resolve(process.argv[2] ?? join(tmpdir(), "kiwi-T4430-mola"));
mkdirSync(out, { recursive: true });

const LONGA = [
  "## A mudança da Ana",
  "",
  "Juntei o que a **Ana** anotou sobre a mudança para o apartamento novo, no fim do mês. O caminhão está marcado para o sábado de manhã, e a chave fica com o porteiro a partir de sexta.",
  "",
  "- as caixas da cozinha, embaladas e com o nome do cômodo",
  "- a internet nova, que precisa de uma visita do técnico na semana",
  "",
  "Os móveis grandes vão primeiro, e as plantas ficam para o domingo, no carro. Se chover, a Ana prefere adiar as plantas e levar só os livros.",
].join("\n");

const data = mkdtempSync(join(tmpdir(), "kiwi-mola-"));
const registry = fakeRegistry([
  { name: "@agentclientprotocol/claude-agent-acp", version: "0.106.0", files: { "dist/index.js": "" } },
  { name: "zod", version: "4.6.7", files: { "index.js": "" } },
]);
const packages = join(data, "packages.json");
writeFileSync(packages, JSON.stringify(registry.pinned));
async function cli(args: string[]) {
  const p = Bun.spawn([process.execPath, join(app, "scripts/cli.ts"), ...args, "--data", data], {
    cwd: app, stdout: "pipe", stderr: "pipe", env: { ...process.env, KIWI_FAKE_AGENT: "1", KIWI_ADAPTER_REGISTRY: registry.url, KIWI_ADAPTER_PACKAGES: packages },
  });
  const text = await new Response(p.stdout).text();
  const err = await new Response(p.stderr).text();
  assert.equal(await p.exited, 0, text + err);
  return text;
}
const ctx: UiContext = {
  data,
  send: async (msg) => { const r = await request(data, msg); assert.ok(r); return r; },
  subscribe: async (topics, onMsg) => {
    const c = await connect(data, (line) => { if (!("id" in line)) onMsg(line); });
    assert.ok(c);
    c.write({ id: 0, cmd: "subscribe", topics, follow: true, backlog: false });
    return () => c.close();
  },
};
async function invoke(cap: string, args: unknown = {}) {
  const r = await ctx.send({ cmd: "invoke", cap, args });
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.value as any;
}

const SMALL = '.kn-bubble-slot:not([data-phase="exit"]) > .kn-bubble[data-answer]';
/** O pequeno da resposta também no código de antes do T4430 (sem o `data-answer`), para o A/B da CPU. */
const SMALL_ANY = '.kn-bubble-slot:not([data-phase="exit"]) > .kn-bubble:not(.kn-proposal-bubble)';
const CPU_ONLY = process.env.CPU_ONLY === "1";
const settle = (p: Page) => p.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));

type Frame = {
  t: number;
  big: { x: number; y: number; w: number; h: number } | null;
  bigTip: { x: number; y: number } | null;
  small: boolean;
  smallBox: { w: number; h: number } | null;
  smallTip: { x: number; y: number } | null;
  textW: number | null;
  textOp: number | null;
  /** A mola da moldura neste quadro: o tempo dela, o início no relógio da página e os tamanhos do começo e do fim. */
  spring: { ct: number; start: number; dur: number; from: { w: number; h: number }; to: { w: number; h: number } } | null;
};

/** O amostrador: um quadro por `requestAnimationFrame`, até o `stop`. */
const startFrames = (p: Page) =>
  p.evaluate((SMALL) => {
    const w = window as unknown as { __frames: unknown[]; __stop: boolean };
    w.__frames = [];
    w.__stop = false;
    // A ponta do rabo: a quina de baixo do SVG do lado do gato (o rabo do pacote, 34 × 24, a ponta em 28,5; 19,5).
    const tip = (svg: Element | null | undefined) => {
      if (!svg) return null;
      const r = svg.getBoundingClientRect();
      const side = svg.getAttribute("data-side") ?? "bottom-right";
      return { x: side.endsWith("right") ? r.left + 28.5 : r.right - 28.5, y: side.startsWith("bottom") ? r.top + 19.5 : r.bottom - 19.5 };
    };
    const t0 = performance.now();
    const loop = () => {
      const big = document.querySelector<HTMLElement>(".kn-bubble-big.kn-bubble-answer");
      const small = document.querySelector<HTMLElement>(SMALL);
      const b = big?.getBoundingClientRect();
      const s = small?.getBoundingClientRect();
      const text = big?.querySelector<HTMLElement>(".kn-bubble-big-text");
      w.__frames.push({
        t: Math.round(performance.now() - t0),
        big: b ? { x: b.x, y: b.y, w: b.width, h: b.height } : null,
        bigTip: tip(big?.querySelector(":scope > .kn-bubble-tail")),
        small: !!small && getComputedStyle(small).visibility === "visible" && Number(getComputedStyle(small.parentElement!).opacity) > 0.5,
        smallBox: s ? { w: s.width, h: s.height } : null,
        smallTip: tip(small?.querySelector(".kn-bubble-tail")),
        textW: text ? text.getBoundingClientRect().width : null,
        // O esmaecer é do invólucro do texto (`bigText` no CatBubble).
        textOp: text?.parentElement ? Number(getComputedStyle(text.parentElement).opacity) : null,
        spring: (() => {
          const a = big?.getAnimations().find((x) => (x.effect as KeyframeEffect | null)?.getKeyframes().some((k) => k.width !== undefined));
          if (!a || a.currentTime === null || a.startTime === null) return null;
          const effect = a.effect as KeyframeEffect;
          const ks = effect.getKeyframes();
          const size = (k: ComputedKeyframe) => ({ w: parseFloat(String(k.width)), h: parseFloat(String(k.height)) });
          return { ct: Number(a.currentTime), start: Number(a.startTime) / a.playbackRate, dur: Number(effect.getTiming().duration), from: size(ks[0]!), to: size(ks.at(-1)!) };
        })(),
      });
      if (!w.__stop) requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }, SMALL);
const stopFrames = (p: Page) =>
  p.evaluate(() => {
    const w = window as unknown as { __frames: Frame[]; __stop: boolean };
    w.__stop = true;
    return w.__frames;
  }) as Promise<Frame[]>;

/**
 * Os saltos de uma série de quadros, com o tempo de cada um (revisão do T4430, rodada 1).
 * - **Salto isolado** (a régua dos filmes do #1942, no tempo): o passo > 3 px, numa velocidade (px/ms) > 3× a dos
 *   vizinhos. Os quadros do WebKit headless não têm intervalo fixo (5 a 30 ms), e a mola do overlay começa a ~3,75× a
 *   velocidade média: em px por quadro, um passo de 23 ms ao lado de um de 9 ms parecia um corte sem ser. O quadro que
 *   a máquina perde no meio da mola anda mais por ter mais tempo, na mesma velocidade, e também não é corte.
 * - **A mola que contou antes de pintar** (a queda da rodada 1): o 1º passo da mola veio depois de um quadro longo
 *   (> 2× o intervalo mediano). Ali a mola já andava sem nada na tela, e o 1º quadro pintado sai com um pedaço dela.
 */
function jumps(values: number[], times: number[]): { i: number; step: number; dt: number; why: string }[] {
  const steps = values.slice(1).map((v, i) => Math.abs(v - values[i]!));
  const dts = times.slice(1).map((t, i) => t - times[i]!);
  const speed = steps.map((st, i) => st / Math.max(dts[i]!, 8));
  const median = [...dts].sort((a, b) => a - b)[Math.floor(dts.length / 2)] ?? 16;
  const found: { i: number; step: number; dt: number; why: string }[] = [];
  const add = (i: number, why: string) => found.push({ i: i + 1, step: Math.round(steps[i]! * 10) / 10, dt: Math.round(dts[i]!), why });
  for (let i = 0; i < steps.length; i++) {
    const near = Math.max(speed[i - 1] ?? 0, speed[i + 1] ?? 0);
    if (steps[i]! > 3 && speed[i]! > 3 * near) add(i, "salto isolado");
  }
  const firstMove = steps.findIndex((st) => st > 0.5);
  if (firstMove >= 0 && dts[firstMove]! > 2 * median) add(firstMove, `a mola contou num quadro de ${Math.round(dts[firstMove]!)} ms antes de pintar`);
  return found;
}

/** A curva `cubic-bezier(x1, y1, x2, y2)`: o progresso na hora `p` (0 a 1). */
function bezier(ease: string): (p: number) => number {
  const [x1, y1, x2, y2] = /cubic-bezier\(([^)]*)\)/.exec(ease)![1]!.split(",").map(Number) as [number, number, number, number];
  const at = (a: number, b: number, s: number) => 3 * a * s * (1 - s) ** 2 + 3 * b * s ** 2 * (1 - s) + s ** 3;
  return (p) => {
    let lo = 0, hi = 1;
    for (let k = 0; k < 40; k++) { const mid = (lo + hi) / 2; if (at(x1, x2, mid) < p) lo = mid; else hi = mid; }
    return at(y1, y2, (lo + hi) / 2);
  };
}
const springCurve = bezier(GLASS_SPRING_EASE);

/**
 * A mola de verdade, quadro a quadro (lead #4841: a régua tem de pegar a mola que pula no meio):
 * - **na curva**: o tamanho de cada quadro é o da curva do overlay no tempo da mola (até 3 px; a sobra da mola
 *   passa do fim e a moldura pode parar no máximo dela, então os dois lados ficam entre o começo e o fim). Um corte, um
 *   pulo nos quadros-chave ou a moldura que vai direto ao fim saem da curva;
 * - **sem pulo no tempo**: o início da mola no relógio da página é o mesmo em todos os quadros. A mola que pula para a
 *   frente, ou que recomeça, muda o início.
 */
function offSpring(seq: Frame[]): string[] {
  const out: string[] = [];
  const withSpring = seq.filter((f) => f.spring && f.big);
  const start = withSpring[0]?.spring!.start;
  for (const f of withSpring) {
    const sp = f.spring!;
    if (Math.abs(sp.start - start!) > 1) out.push(`a mola pulou ou recomeçou (${f.t} ms: o início foi de ${Math.round(start!)} a ${Math.round(sp.start)} ms)`);
    const e = springCurve(Math.min(1, Math.max(0, sp.ct / sp.dur)));
    for (const k of ["w", "h"] as const) {
      const lo = Math.min(sp.from[k], sp.to[k]), hi = Math.max(sp.from[k], sp.to[k]);
      const clamp = (v: number) => Math.min(hi, Math.max(lo, v));
      const want = clamp(sp.from[k] + (sp.to[k] - sp.from[k]) * e);
      const got = clamp(f.big![k]);
      if (Math.abs(got - want) > 3) out.push(`fora da curva (${f.t} ms, mola em ${Math.round(sp.ct)} ms: ${k === "w" ? "largura" : "altura"} ${got.toFixed(1)} × ${want.toFixed(1)})`);
    }
  }
  return out.slice(0, 4);
}

/** Os processos do WebKit do Playwright (os XPC dele são filhos do launchd, então se acham pelo caminho). */
function webkitCpu(): Map<number, number> {
  const out = new Map<number, number>();
  const ps = spawnSync("ps", ["-axo", "pid=,time=,command="], { encoding: "utf8" }).stdout;
  for (const line of ps.split("\n")) {
    const m = /^\s*(\d+)\s+(\S+)\s+(.*)$/.exec(line);
    if (!m || !m[3]!.includes("ms-playwright/webkit")) continue;
    const parts = m[2]!.split(":").map(Number);
    out.set(Number(m[1]), parts.reduce((a, v) => a * 60 + v, 0));
  }
  return out;
}
const CPU_LOOP_MS = 8000;
/** As rodadas da CPU. */
const CPU_RUNS = Number(process.env.CPU_RUNS ?? 1);
const cpu: number[] = [];

const others = new Set(webkitCpu().keys());
const browser = await webkit.launch({ headless: true });
/** Uma janela do Hub nas Notas, com o vidro e a resposta longa no balão pequeno. */
async function hubWithAnswer(motion: boolean, video?: string, appReduced = false) {
  // O Reduzir movimento do app (Ajustes › Aparência), separado do do macOS (`motion` do `openWindow`).
  await invoke("settings.set", { appearance: { ...(await invoke("settings.get")).appearance, motion: appReduced ? "reduced" : "full" } });
  const w = await openWindow(browser, ctx, { window: "hub", scale: 2, theme: "dark", width: 1000, height: 740, motion, browser: "webkit", query: {}, video });
  const p = w.page;
  await p.waitForSelector('.kn-kiwicat[data-ready="true"]');
  // Nas Notas, com o gato no canto (como o `bubble-wide-check`).
  await p.locator('[role="tab"][data-section="notes"]').click();
  await p.waitForFunction(() => !document.querySelector<HTMLElement>(".kn-hub")?.dataset.catAt);
  await p.keyboard.press("Escape");
  // O vidro de CSS do Hub, como o app liga quando o helper diz que o vidro vale (`app.glass`).
  await p.evaluate(() => document.querySelector<HTMLElement>(".kn-hub")!.setAttribute("data-glass", "true"));
  await peekKiwi(p);
  await invoke("agent.ask", { text: `/diga ${LONGA}` });
  await p.waitForSelector(`${SMALL_ANY} .kn-bubble-more`, { timeout: 30_000 });
  await p.waitForTimeout(700);
  await settle(p);
  return w;
}

/** A CPU (% de um núcleo) dos processos do WebKit deste roteiro enquanto `work` roda. */
async function cpuDuring(work: () => Promise<void>): Promise<number> {
  const mine = (m: Map<number, number>) => [...m].filter(([pid]) => !others.has(pid)).reduce((a, [, s]) => a + s, 0);
  const t0 = performance.now();
  const c0 = mine(webkitCpu());
  await work();
  return ((mine(webkitCpu()) - c0) / ((performance.now() - t0) / 1000)) * 100;
}
const checks: string[] = [];
const all: Record<string, Frame[]> = {};
try {
  await cli(["start", "--no-helper"]);
  await invoke("agent.enable", { consent: true });
  await invoke("agent.download");
  await invoke("agent.configure", { onboarding: { state: "done" } });
  await invoke("settings.set", { kiwicat: { overlay: false, show: true } });
  for (let n = 0; (await invoke("agent.status")).adapter.phase !== "ready"; n++) { assert.ok(n < 200); await Bun.sleep(100); }

  // A mola; o Reduzir do macOS; o Reduzir só do app (os Ajustes), com o macOS sem ele.
  const passes = [
    { tag: "mola", motion: true, page: true, app: false },
    { tag: "reduzir", motion: false, page: false, app: false },
    { tag: "reduzir-app", motion: false, page: true, app: true },
    // A mola com um quadro pesado (60 ms) logo depois do clique e do Esc: a máquina ocupada da rodada 1, sempre.
    { tag: "carga", motion: true, page: true, app: false },
  ] as const;
  /** O próximo quadro depois do `type` (clique ou tecla) leva 60 ms, como o quadro do React com a máquina ocupada. */
  const heavyNextFrame = (p: Page, type: "click" | "keydown") =>
    p.evaluate((type) => addEventListener(type, () => requestAnimationFrame(() => {
      const t0 = performance.now();
      while (performance.now() - t0 < 60) { /* o quadro pesado */ }
    }), { once: true, capture: true }), type);
  for (const pass of CPU_ONLY ? [] : passes) {
    const { tag, motion } = pass;
    const label = { mola: "(mola)", carga: "(mola, com um quadro de 60 ms logo depois do clique e do Esc)", reduzir: "(Reduzir movimento do macOS)", "reduzir-app": "(Reduzir movimento do app, o macOS sem ele)" }[tag];
    const video = tag === "mola" ? join(out, "video") : undefined;
    const w = await hubWithAnswer(pass.page, video, pass.app);
    const p = w.page;
    try {
      await p.screenshot({ path: join(out, `${tag}-1-fechado.png`) });

      // O vidro sem a cor do Kiwi no contorno (como o overlay, T3020): o fio neutro (`--kn-glass-edge`), e não a borda
      // de antes do T4430 (a cor do Kiwi a 85 %). As duas cores saem de uma sonda dentro do balão, com as variáveis dele.
      const edgeOf = (sel: string) => p.evaluate((sel) => {
        const el = document.querySelector<HTMLElement>(sel)!;
        const probe = document.createElement("i");
        el.append(probe);
        probe.style.color = "color-mix(in srgb, var(--kn-bubble-accent) 85%, transparent)";
        const old = getComputedStyle(probe).color;
        probe.style.color = "color-mix(in srgb, var(--text) 16%, transparent)";
        const neutral = getComputedStyle(probe).color;
        probe.remove();
        return { old, neutral, edge: getComputedStyle(el).borderTopColor };
      }, sel);
      const checkEdge = (e: { old: string; neutral: string; edge: string }, who: string) => {
        assert.notEqual(e.old, e.neutral, "a sonda do contorno não separa as duas cores");
        assert.notEqual(e.edge, e.old, `o contorno do ${who} no vidro ainda é a cor do Kiwi (${e.edge})`);
        assert.equal(e.edge, e.neutral, `o contorno do ${who} no vidro não é o fio neutro (${e.edge} × ${e.neutral})`);
      };
      checkEdge(await edgeOf(SMALL), "pequeno");

      // Abrir.
      await startFrames(p);
      if (tag === "carga") await heavyNextFrame(p, "click");
      await p.locator(`${SMALL} .kn-bubble-more`).click();
      await p.waitForSelector(".kn-bubble-big.kn-bubble-answer");
      await p.waitForTimeout(motion ? 700 : 200);
      await settle(p);
      const open = await stopFrames(p);
      all[`${tag}-abrir`] = open;
      await p.screenshot({ path: join(out, `${tag}-2-aberto.png`) });
      checkEdge(await edgeOf(".kn-bubble-big.kn-bubble-answer"), "grande");

      const firstBig = open.findIndex((f) => f.big);
      assert.ok(firstBig > 0, "o grande abriu");
      const pre = open[firstBig - 1]!;
      const seq = open.slice(firstBig);
      const end = seq.at(-1)!.big!;
      // Nunca vazio nem dobrado: até o grande, o pequeno à vista; com o grande, o pequeno escondido.
      assert.ok(pre.small, "abrir: o pequeno estava na tela até o grande");
      for (const f of seq) assert.ok(!f.small, `abrir: o pequeno à vista junto com o grande (${f.t} ms)`);
      // O rabo em seta no grande, com a ponta onde estava a do pequeno.
      for (const f of seq) {
        assert.ok(f.bigTip, `abrir: o grande sem o rabo (${f.t} ms)`);
        assert.ok(Math.hypot(f.bigTip.x - pre.smallTip!.x, f.bigTip.y - pre.smallTip!.y) <= 1.5, `abrir: a ponta do rabo saiu do lugar (${f.t} ms: ${JSON.stringify(f.bigTip)} × ${JSON.stringify(pre.smallTip)})`);
      }
      const first = seq[0]!.big!;
      if (motion) {
        assert.ok(Math.abs(first.w - pre.smallBox!.w) <= 2 && Math.abs(first.h - pre.smallBox!.h) <= 2,
          `abrir: o 1º quadro do grande (${Math.round(first.w)} × ${Math.round(first.h)}) não tem o tamanho do pequeno (${Math.round(pre.smallBox!.w)} × ${Math.round(pre.smallBox!.h)})`);
        const moving = seq.filter((f) => Math.abs(f.big!.w - end.w) > 0.5 || Math.abs(f.big!.h - end.h) > 0.5).length;
        assert.ok(moving >= 8, `abrir: a mola andou só ${moving} quadros`);
        const jw = jumps(seq.map((f) => f.big!.w), seq.map((f) => f.t));
        const jh = jumps(seq.map((f) => f.big!.h), seq.map((f) => f.t));
        assert.deepEqual([...jw, ...jh], [], `abrir: salto (largura ${JSON.stringify(jw)}, altura ${JSON.stringify(jh)})`);
        assert.deepEqual(offSpring(seq), [], "abrir: a mola não andou como a do overlay");
        const openCurve = seq.filter((f) => f.spring).length;
        assert.ok(openCurve >= 8, `abrir: só ${openCurve} quadros com a mola para conferir a curva`);
        const widths = new Set(seq.filter((f) => f.textW !== null).map((f) => Math.round(f.textW!)));
        assert.equal(widths.size, 1, `abrir: o texto mudou de largura durante a mola (${[...widths].join(", ")})`);
        assert.ok(seq[0]!.textOp! < 0.5 && seq.at(-1)!.textOp === 1, `abrir: o texto não esmaeceu para dentro (${seq[0]!.textOp} → ${seq.at(-1)!.textOp})`);
        checks.push(`${label} abrir: ${Math.round(first.w)} × ${Math.round(first.h)} → ${Math.round(end.w)} × ${Math.round(end.h)} px em ${moving} quadros (${seq.at(-1)!.t - seq[0]!.t} ms), sem salto isolado; o texto em ${[...widths][0]} px o tempo todo; o rabo em seta com a ponta no lugar; nunca vazio nem dobrado; ${openCurve} quadros na curva da mola, sem pulo no tempo`);
      } else {
        assert.ok(Math.abs(first.w - end.w) < 1 && Math.abs(first.h - end.h) < 1, `${tag}: o grande abriu com mola (${first.w} → ${end.w})`);
        checks.push(`${label} abrir: o grande já no tamanho dele no 1º quadro (${Math.round(end.w)} × ${Math.round(end.h)}), com o rabo em seta`);
      }

      // Fechar (Esc).
      await startFrames(p);
      if (tag === "carga") await heavyNextFrame(p, "keydown");
      await p.keyboard.press("Escape");
      await p.waitForSelector(".kn-bubble-big.kn-bubble-answer", { state: "detached" });
      await p.waitForTimeout(150);
      const close = await stopFrames(p);
      all[`${tag}-fechar`] = close;
      // Sem mola, o grande pode sair antes do 1º quadro amostrado (o Esc e o commit do React vêm antes dele).
      const lastBig = close.findLastIndex((f) => f.big);
      assert.ok(lastBig < close.length - 1, "fechar: o grande saiu");
      assert.ok(motion ? lastBig >= 0 : lastBig <= 1, `fechar: ${motion ? "o grande saiu sem mola" : `o grande ficou ${lastBig + 1} quadros`}`);
      const after = close[lastBig + 1]!;
      assert.ok(after.small, "fechar: o pequeno não voltou no quadro em que o grande saiu");
      for (const f of close.slice(0, lastBig + 1)) assert.ok(!f.small, `fechar: os dois à vista (${f.t} ms)`);
      const shrink = close.slice(0, lastBig + 1);
      if (motion) {
        const last = shrink.at(-1)!.big!;
        assert.ok(Math.abs(last.w - after.smallBox!.w) <= 2 && Math.abs(last.h - after.smallBox!.h) <= 2,
          `fechar: o último quadro do grande (${Math.round(last.w)} × ${Math.round(last.h)}) não chegou ao pequeno (${Math.round(after.smallBox!.w)} × ${Math.round(after.smallBox!.h)})`);
        assert.ok(shrink.at(-1)!.textOp! < 0.1, `fechar: o texto ainda à vista no fim da mola (${shrink.at(-1)!.textOp})`);
        // O vidro vazio (o texto já fora, o grande ainda na tela) só no fim, por pouco tempo, antes de o resumo entrar.
        const empty = shrink.filter((f) => f.textOp! < 0.05);
        const emptyMs = empty.length ? empty.at(-1)!.t - empty[0]!.t : 0;
        assert.ok(emptyMs <= 100, `fechar: o vidro ficou vazio ${emptyMs} ms antes do resumo`);
        const jw = jumps(shrink.map((f) => f.big!.w), shrink.map((f) => f.t));
        const jh = jumps(shrink.map((f) => f.big!.h), shrink.map((f) => f.t));
        assert.deepEqual([...jw, ...jh], [], `fechar: salto (largura ${JSON.stringify(jw)}, altura ${JSON.stringify(jh)})`);
        assert.deepEqual(offSpring(shrink), [], "fechar: a mola não andou como a do overlay");
        const closeCurve = shrink.filter((f) => f.spring).length;
        assert.ok(closeCurve >= 8, `fechar: só ${closeCurve} quadros com a mola para conferir a curva`);
        checks.push(`${label} fechar: ${Math.round(shrink[0]!.big!.w)} × ${Math.round(shrink[0]!.big!.h)} → ${Math.round(last.w)} × ${Math.round(last.h)} px em ${shrink.length} quadros, sem salto; o texto some no fim (vidro vazio ${emptyMs} ms); o pequeno volta no mesmo quadro em que o grande sai; ${closeCurve} quadros na curva da mola, sem pulo no tempo`);
      } else {
        checks.push(`${label} fechar: o grande sai na hora e o pequeno volta no mesmo quadro`);
      }
      await settle(p);
      await p.screenshot({ path: join(out, `${tag}-3-de-volta.png`) });

      if (video) {
        // Para o vídeo: abre e fecha mais uma vez, devagar o bastante para ver.
        await p.waitForTimeout(500);
        await peekKiwi(p); // depois do Esc, o mouse longe do Kiwi esconde o pequeno (spec #32534)
        await p.locator(`${SMALL} .kn-bubble-more`).click();
        await p.waitForTimeout(1200);
        await p.keyboard.press("Escape");
        await p.waitForTimeout(1000);
      }
      assert.deepEqual(w.report.problems, [], "problemas na página");
    } finally {
      await w.close();
    }
    if (video) {
      const webm = readdirSync(video).find((f) => f.endsWith(".webm"));
      if (webm) renameSync(join(video, webm), join(out, "mola.webm"));
    }
  }
  // A CPU: o [Ver mais] abrindo e fechando sem parar, com as animações e o vidro. O custo da mola se julga no A/B com a
  // base (`CPU_ONLY=1` nos dois worktrees, alternados), não aqui: o Reduzir movimento da página para também o gato.
  for (let run = 0; run < CPU_RUNS; run++) {
    const w = await hubWithAnswer(true);
    const p = w.page;
    try {
      cpu.push(await cpuDuring(async () => {
        const t0 = performance.now();
        while (performance.now() - t0 < CPU_LOOP_MS) {
          await peekKiwi(p);
          await p.locator(`${SMALL_ANY} .kn-bubble-more`).click();
          await p.waitForTimeout(500);
          await p.keyboard.press("Escape");
          await p.waitForTimeout(500);
        }
      }));
    } finally {
      await w.close();
    }
  }
  if (cpu.length) checks.push(`CPU do WebKit abrindo e fechando o Ver mais por ${CPU_LOOP_MS / 1000} s, com o vidro: ${cpu.map((x) => x.toFixed(1)).join(" / ")} %`);
  for (const c of checks) console.log(`ok  ${c}`);
  console.log(`o vídeo em ${join(out, "mola.webm")}`);
} finally {
  // Os quadros saem também quando um passo falha, para ver o salto.
  writeFileSync(join(out, "quadros.json"), JSON.stringify({ ...all, cpu }, null, 1));
  await browser.close();
  await cli(["stop"]).catch(() => {});
  registry.stop();
}
