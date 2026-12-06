// As prévias das escolhas visuais nos Ajustes (spec #4418, T4428), num navegador headless, sem janela na tela de
// ninguém. Serve o build de verdade (dist/settings, de `bun run ui:build`) com a CSP das views e um engine de mentira,
// e confere, em cada prévia (a aparência da ilha, o ditado na ilha, onde o Kiwi responde e o texto ao vivo):
//   - ao abrir, ela mostra o quadro final, parada;
//   - trocar a opção a toca uma vez, e ela para no fim (sem loop: nenhuma animação depois, e a CPU volta à de repouso);
//   - o quadro final é o mesmo da opção aberta parada e o mesmo com o Reduzir movimento;
//   - o [Ver de novo] toca de novo;
//   - com o Reduzir movimento (do macOS ou o Movimento Reduzido do app), mostra o quadro final sem animar;
//   - nada chama a ilha nem o Kiwi de verdade: o engine só recebe o `settings.set`.
//
//   bun scripts/settings-previews-check.ts [--shots <pasta>] [--video <pasta>] [--cpu]
//   bun scripts/settings-previews-check.ts --demo <pasta>
//
// `--demo` só grava o passeio do vídeo do PR (cada opção trocada com calma, o Ver de novo) e sai, sem conferir nada.
// `--video` grava a sessão de cada prévia (WebM; o PR leva o MP4). `--cpu` mede a CPU do navegador headless parado e
// tocando a prévia sem parar (o [Ver de novo] a cada fim), e depois do fim. Usa o WebKit do cache do Playwright, o mais
// perto do WKWebView do app.
//
// A CPU se mede sem o `--video`: o gravador entra na conta (passa de 30 % tocando), e o roteiro recusa os dois juntos.

import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

import { webkit, type Page } from "playwright-core";

import { VIEWS_CSP } from "../src/bun/window-security.ts";
import { DEFAULT_SUMMARY_SETTINGS } from "../src/shared/summary-settings.ts";
import type { AgentStatus } from "../src/shared/ui-contract.ts";
import { DEFAULT_AGENT_ROUTINES } from "../src/shared/agent-routines.ts";
import { DEFAULT_AGENT_MEETING_SETTINGS } from "../src/store/settings.ts";
import { PREVIEW_KINDS, type PreviewKind, previewMs } from "../ui/settings/previews/previewModel.ts";

const appDir = resolve(import.meta.dir, "..");
const dist = join(appDir, "dist/settings");
if (!existsSync(join(dist, "index.html"))) throw new Error("sem dist/settings: rode `bun run ui:build` antes");
const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i > 0 && process.argv[i + 1] ? resolve(process.argv[i + 1]!) : undefined;
};
const shots = arg("--shots");
const video = arg("--video");
const cpu = process.argv.includes("--cpu");
const demo = arg("--demo");
if (cpu && video) throw new Error("--cpu com --video: o gravador entra na medida da CPU. Rode um de cada vez.");
for (const dir of [shots, video, demo]) if (dir) mkdirSync(dir, { recursive: true });

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(req) {
    const rel = new URL(req.url).pathname.replace(/^\/+/, "") || "index.html";
    const file = Bun.file(join(dist, rel));
    if (!rel.startsWith("..") && (await file.exists())) return new Response(file, { headers: { "Content-Security-Policy": VIEWS_CSP } });
    return new Response("not found", { status: 404 });
  },
});

type Start = { appearance: string; dictation: string; kiwi: string; liveText: boolean; locale?: "pt" | "en"; agent?: AgentStatus };
/**
 * O agente desligado, na forma do `agent.status` (a mesma base do `ui/settings/agent.test.ts`): basta para a aba Agente ›
 * Kiwi, onde mora "Quando você chama pela ilha" (T4426). Nada liga o agente.
 */
const AGENT_OFF: AgentStatus = {
  name: "Claude Code", kind: "claude", enabled: false, consented: false, economy: false,
  meetings: DEFAULT_AGENT_MEETING_SETTINGS, routines: DEFAULT_AGENT_ROUTINES, summary: DEFAULT_SUMMARY_SETTINGS,
  instructions: "", webSearch: true, terminalMcp: { source: "claude", servers: [] }, onboarding: { state: "pending", step: 1 },
  claude: { installed: true, version: "2.1.322", loggedIn: true, method: "claude.ai", versionOk: true }, gemini: null,
  adapter: { version: "0.106.0", phase: "missing" }, program: "closed", busy: false, controlShortcut: false, showSpokenText: false,
  catSpeaks: false, model: "default", effort: "default", effortByModel: {}, session: null, models: [], efforts: {},
};
const START: Start = { appearance: "black", dictation: "wings", kiwi: "grow", liveText: false };

/** O engine de mentira: as Configurações na memória, e cada capacidade chamada anotada (a prova de que nada vai além do `settings.set`). */
function fakeEngine(start: Start) {
  let settings: Record<string, any> = {
    island: { on: true, appearance: start.appearance, dictation: start.dictation, kiwi: start.kiwi },
    liveText: start.liveText,
    cues: true,
  };
  const invoked: string[] = [];
  const listeners: ((s: unknown) => void)[] = [];
  const caps: Record<string, (args: any) => unknown> = {
    "agent.status": () => structuredClone(start.agent),
    "app.locale": () => ({ setting: start.locale ?? "pt", locale: start.locale ?? "pt", system: "pt" }),
    "settings.get": () => structuredClone(settings),
    "settings.set": (args) => {
      settings = { ...settings, ...args, island: { ...settings.island, ...args.island } };
      for (const fn of listeners) fn(structuredClone(settings));
      return structuredClone(settings);
    },
  };
  (window as any).__invoked = invoked;
  (window as any).engine = {
    invoke: async (cap: string, args: unknown) => {
      invoked.push(cap);
      if (!(cap in caps)) throw new Error(`no ${cap}`);
      return caps[cap]!(args);
    },
    has: (cap: string) => cap in caps,
    ready: () => {},
    reportError: () => {},
    on: (name: string, fn: (s: unknown) => void) => {
      if (name === "settings.changed") listeners.push(fn);
      return () => {};
    },
  };
}

const browser = await webkit.launch({ headless: true });
let failed = 0;
async function step(name: string, fn: () => Promise<unknown>) {
  try {
    await fn();
    console.log(`ok      ${name}`);
  } catch (e) {
    failed++;
    console.log(`FALHOU  ${name}: ${String(e).split("\n")[0]}`);
  }
}

type Opened = { page: Page; problems: string[]; close: () => Promise<void> };
async function open(opts: { start?: Partial<Start>; reduced?: boolean; locale?: "pt" | "en"; record?: string } = {}): Promise<Opened> {
  const context = await browser.newContext({
    viewport: { width: 760, height: 900 },
    reducedMotion: opts.reduced ? "reduce" : "no-preference",
    ...(opts.record ? { recordVideo: { dir: opts.record, size: { width: 760, height: 900 } } } : {}),
  });
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(String(e)));
  page.on("console", (m) => /Content Security Policy|Refused to/i.test(m.text()) && problems.push(m.text()));
  await page.addInitScript(() => document.addEventListener("securitypolicyviolation", (e) => console.error(`Refused to load: CSP ${e.violatedDirective} ${e.blockedURI}`)));
  await page.addInitScript(fakeEngine, { ...START, ...opts.start, locale: opts.locale, agent: AGENT_OFF });
  await page.goto(`http://127.0.0.1:${server.port}/index.html`);
  await page.waitForSelector(".kn-prefs-item");
  return { page, problems, close: () => context.close() };
}

/** Onde mora cada prévia: o assunto e a aba dos Ajustes. */
const WHERE: Record<PreviewKind, [string, string]> = {
  "island-look": ["appearance", "island"],
  "island-dictation": ["appearance", "island"],
  // "Quando você chama pela ilha" mora em Agente › Kiwi (spec #4418, T4426).
  "island-kiwi": ["agent", "kiwi"],
  "live-text": ["dictation", "transcription"],
};
/** As opções de cada prévia, na ordem em que o roteiro as troca (a primeira é a do começo). */
const OPTIONS: Record<PreviewKind, { value: string; label: string }[]> = {
  "island-look": [{ value: "black", label: "Preta" }, { value: "glass", label: "Vidro" }],
  "island-dictation": [{ value: "wings", label: "Asas" }, { value: "drop", label: "Gota" }, { value: "center", label: "Centro" }],
  "island-kiwi": [{ value: "grow", label: "Na ilha" }, { value: "cat", label: "Saindo dela" }],
  "live-text": [{ value: "off", label: "" }, { value: "on", label: "" }],
};

async function show(page: Page, kind: PreviewKind) {
  const [topic, tab] = WHERE[kind];
  if (!(await page.locator(`.kn-prefs-topic[data-topic=${topic}]:not([hidden])`).count())) {
    await page.locator(`.kn-prefs-item[data-topic=${topic}]`).click();
    await page.locator(`.kn-prefs-topic[data-topic=${topic}]:not([hidden])`).waitFor();
  }
  await page.locator(`.kn-prefs-topic[data-topic=${topic}] .kn-prefs-tab[data-tab=${tab}]`).click();
  await preview(page, kind).waitFor();
  await preview(page, kind).scrollIntoViewIfNeeded();
}
const VISIBLE_TAB = ".kn-prefs-topic:not([hidden]) .kn-prefs-tabpanel:not([hidden])";
const preview = (page: Page, kind: PreviewKind) => page.locator(`${VISIBLE_TAB} .kn-pv[data-kind="${kind}"]`);
const rowOf = (page: Page, kind: PreviewKind) => page.locator(`${VISIBLE_TAB} .kn-pv-row:has(.kn-pv[data-kind="${kind}"])`);

/** Escolhe a opção pelo controle da linha (o seletor, ou o interruptor do texto ao vivo). */
async function choose(page: Page, kind: PreviewKind, value: string) {
  if (kind === "live-text") {
    const sw = rowOf(page, kind).getByRole("switch");
    if ((await sw.getAttribute("aria-checked")) !== String(value === "on")) await sw.click();
  } else {
    const label = OPTIONS[kind].find((o) => o.value === value)!.label;
    await rowOf(page, kind).getByRole("radio", { name: label, exact: true }).click();
  }
  await page.waitForFunction(([k, v]) => document.querySelector(`.kn-prefs-tabpanel:not([hidden]) .kn-pv[data-kind="${k}"]`)?.getAttribute("data-value") === v, [kind, value] as const);
}

const state = (page: Page, kind: PreviewKind) => preview(page, kind).getAttribute("data-state");
/** As animações rodando dentro da prévia, agora. */
const running = (page: Page, kind: PreviewKind) =>
  page.evaluate((k) => {
    const pv = document.querySelector(`.kn-prefs-tabpanel:not([hidden]) .kn-pv[data-kind="${k}"]`)!;
    return document.getAnimations().filter((a) => a.playState === "running" && pv.contains((a.effect as KeyframeEffect | null)?.target ?? null)).length;
  }, kind);
/**
 * Onde cada animação da prévia acaba (delay + duração × repetições), lida do navegador no começo do toque: pega também
 * os atrasos por variável (`--start`, `--step`, `--i`). Uma peça que acaba depois do relógio pularia para o quadro final
 * num quadro só quando a prévia vira `done` (o corte isolado do #1942), e o quadro do fim não mostra isso.
 */
const lateParts = (page: Page, kind: PreviewKind, limit: number) =>
  page.evaluate(([k, max]) => {
    const pv = document.querySelector(`.kn-prefs-tabpanel:not([hidden]) .kn-pv[data-kind="${k}"]`)!;
    const all = document.getAnimations().filter((a) => {
      const t = (a.effect as KeyframeEffect | null)?.target;
      return t && pv.contains(t) && !(t as Element).classList.contains("kn-pv-clock");
    });
    const late = all
      .map((a) => ({ who: `${((a.effect as KeyframeEffect).target as Element).className} ${(a as CSSAnimation).animationName}`, end: Number(a.effect!.getComputedTiming().endTime) }))
      .filter((x) => !(x.end <= max));
    return { count: all.length, late: late.map((x) => `${x.who} acaba em ${Math.round(x.end)} ms`) };
  }, [kind, limit] as const);
async function allEndInTime(page: Page, kind: PreviewKind, what: string) {
  const { count, late } = await lateParts(page, kind, previewMs(kind));
  if (!count) throw new Error(`${what}: nenhuma animação para medir`);
  if (late.length) throw new Error(`${what}: peça depois do fim da prévia (${previewMs(kind)} ms): ${late.join("; ")}`);
}

/** O desenho como está agora: o lugar, o tamanho, a opacidade e o fundo de cada peça (o "quadro"). */
const frame = (page: Page, kind: PreviewKind) =>
  page.evaluate((k) => {
    const stage = document.querySelector(`.kn-prefs-tabpanel:not([hidden]) .kn-pv[data-kind="${k}"] .kn-pv-stage`)!;
    const base = stage.getBoundingClientRect();
    return [...stage.querySelectorAll("*")]
      .filter((e) => !e.classList.contains("kn-pv-clock"))
      .map((e) => {
        const r = e.getBoundingClientRect();
        const cs = getComputedStyle(e);
        return `${e.className}:${Math.round(r.x - base.x)},${Math.round(r.y - base.y)},${Math.round(r.width)}x${Math.round(r.height)},o${Number(cs.opacity).toFixed(2)},${cs.backgroundColor}`;
      })
      .join(" | ");
  }, kind);

/** Confere o quadro com a referência, e diz quais peças mudaram. */
function sameFrame(what: string, got: string, want: string | undefined) {
  if (got === want) return;
  const a = got.split(" | "), b = (want ?? "").split(" | ");
  const diff = a.map((x, i) => (x === b[i] ? null : `${x}  ≠  ${b[i]}`)).filter(Boolean);
  throw new Error(`${what}: não é o quadro final: ${diff.join(" ; ")}`);
}

async function waitDone(page: Page, kind: PreviewKind) {
  await page.waitForFunction((k) => document.querySelector(`.kn-prefs-tabpanel:not([hidden]) .kn-pv[data-kind="${k}"]`)?.getAttribute("data-state") === "done", kind, {
    timeout: previewMs(kind) + 1500,
  });
}

// ------------------------------------------------------------------ o passeio do vídeo

if (demo) {
  const d = await open({ record: demo });
  const pause = (ms: number) => d.page.waitForTimeout(ms);
  const tour: [PreviewKind, string[]][] = [
    ["island-look", ["glass", "black"]],
    ["island-dictation", ["drop", "center", "wings"]],
    ["island-kiwi", ["cat", "grow"]],
    ["live-text", ["on", "off"]],
  ];
  for (const [kind, values] of tour) {
    await show(d.page, kind);
    await d.page.evaluate((k) => document.querySelector(`.kn-prefs-tabpanel:not([hidden]) .kn-pv[data-kind="${k}"]`)?.closest(".kn-pv-row")?.scrollIntoView({ block: "center" }), kind);
    await pause(900);
    for (const v of values) {
      await choose(d.page, kind, v);
      await pause(previewMs(kind) + 700);
    }
    if (kind === "island-dictation") {
      await preview(d.page, kind).getByRole("button", { name: /^Ver de novo a prévia: / }).click();
      await pause(previewMs(kind) + 700);
    }
  }
  const path = await d.page.video()?.path();
  await d.close();
  console.log(`vídeo   ${path}`);
  await browser.close();
  server.stop();
  process.exit(0);
}

// ------------------------------------------------------------------ os quadros finais de referência

/** O quadro final de cada opção, aberto parado: a referência do fim de cada animação. */
const rest: Record<string, string> = {};
await step("ao abrir, cada prévia mostra o quadro final da opção, parada (nada anima)", async () => {
  for (const kind of PREVIEW_KINDS) {
    for (const o of OPTIONS[kind]) {
      const start = kind === "island-look" ? { appearance: o.value } : kind === "island-dictation" ? { dictation: o.value } : kind === "island-kiwi" ? { kiwi: o.value } : { liveText: o.value === "on" };
      const w = await open({ start });
      await show(w.page, kind);
      await w.page.waitForTimeout(250);
      if ((await state(w.page, kind)) !== "rest") throw new Error(`${kind}=${o.value}: ${await state(w.page, kind)}, devia ser rest`);
      if (await running(w.page, kind)) throw new Error(`${kind}=${o.value}: anima ao abrir`);
      rest[`${kind}=${o.value}`] = await frame(w.page, kind);
      if (shots) await preview(w.page, kind).locator(".kn-pv-stage").screenshot({ path: join(shots, `${kind}-${o.value}.png`) });
      if (w.problems.length) throw new Error(w.problems.join(" | "));
      await w.close();
    }
  }
});

await step("cada opção tem um quadro final diferente das outras da mesma escolha", async () => {
  for (const kind of PREVIEW_KINDS) {
    const frames = OPTIONS[kind].map((o) => rest[`${kind}=${o.value}`]);
    if (new Set(frames).size !== frames.length) throw new Error(`${kind}: duas opções com o mesmo desenho`);
  }
});

// ------------------------------------------------------------------ tocar, parar no fim, ver de novo

const w = await open({ record: video });
await step("trocar a opção toca a prévia uma vez: anima, cada peça acaba antes do fim dela, para no fim, e o fim é o quadro final da opção", async () => {
  for (const kind of PREVIEW_KINDS) {
    await show(w.page, kind);
    for (const o of OPTIONS[kind].slice(1).concat(OPTIONS[kind][0]!)) {
      const t0 = Date.now();
      await choose(w.page, kind, o.value);
      if ((await state(w.page, kind)) !== "playing") throw new Error(`${kind}=${o.value}: não tocou`);
      await allEndInTime(w.page, kind, `${kind}=${o.value}`);
      await w.page.waitForTimeout(Math.round(previewMs(kind) * 0.3));
      const mid = await frame(w.page, kind);
      const n = await running(w.page, kind);
      if (!n) throw new Error(`${kind}=${o.value}: nada anima no meio`);
      if (mid === rest[`${kind}=${o.value}`]) throw new Error(`${kind}=${o.value}: o meio já é o quadro final`);
      await waitDone(w.page, kind);
      const took = Date.now() - t0;
      if (took < previewMs(kind) * 0.8) throw new Error(`${kind}=${o.value}: acabou em ${took} ms (${previewMs(kind)} ms)`);
      // Sem loop: depois do fim, nada anima, nem meio segundo depois.
      await w.page.waitForTimeout(500);
      if (await running(w.page, kind)) throw new Error(`${kind}=${o.value}: ainda anima depois do fim`);
      if ((await state(w.page, kind)) !== "done") throw new Error(`${kind}=${o.value}: saiu do fim`);
      const end = await frame(w.page, kind);
      if (end !== rest[`${kind}=${o.value}`]) throw new Error(`${kind}=${o.value}: o fim não é o quadro final\n fim:  ${end}\n base: ${rest[`${kind}=${o.value}`]}`);
      console.log(`        ${kind}=${o.value}: ${n} animações no meio, fim em ${took} ms`);
    }
  }
});

await step("o [Ver de novo] toca de novo, uma vez, e volta ao mesmo quadro final", async () => {
  for (const kind of PREVIEW_KINDS) {
    await show(w.page, kind);
    const before = await frame(w.page, kind);
    const run = Number(await preview(w.page, kind).getAttribute("data-run"));
    await preview(w.page, kind).getByRole("button", { name: /^Ver de novo a prévia: / }).click();
    if ((await state(w.page, kind)) !== "playing") throw new Error(`${kind}: não tocou`);
    if (Number(await preview(w.page, kind).getAttribute("data-run")) !== run + 1) throw new Error(`${kind}: não recomeçou`);
    await allEndInTime(w.page, kind, `${kind} (Ver de novo)`);
    await w.page.waitForTimeout(80);
    if (!(await running(w.page, kind))) throw new Error(`${kind}: nada anima`);
    await waitDone(w.page, kind);
    await w.page.waitForTimeout(300);
    if (await running(w.page, kind)) throw new Error(`${kind}: ainda anima depois do fim`);
    if ((await frame(w.page, kind)) !== before) throw new Error(`${kind}: o fim mudou`);
  }
});

await step("as prévias só mudam o ajuste: o engine recebe só o settings.get e o settings.set (nada da ilha nem do Kiwi)", async () => {
  const invoked = (await w.page.evaluate(() => (window as any).__invoked)) as string[];
  const others = [...new Set(invoked)].filter((c) => c !== "settings.get" && c !== "settings.set" && !c.startsWith("settings."));
  const visual = others.filter((c) => /island|cat|overlay|kiwi|record|helper/i.test(c));
  if (visual.length) throw new Error(`chamou ${visual.join(", ")}`);
  if (!invoked.includes("settings.set")) throw new Error("não salvou nada");
});

await step("sem erro nem violação de CSP no caminho todo", async () => {
  if (w.problems.length) throw new Error(w.problems.join(" | "));
});

// ------------------------------------------------------------------ CPU

if (cpu) {
  /** O tempo de CPU somado do navegador headless (os processos filhos deste roteiro), em segundos. */
  const cpuTime = async () => {
    const out = await new Response(Bun.spawn(["ps", "-A", "-o", "pid=,ppid=,time="]).stdout).text();
    const rows = out.trim().split("\n").map((l) => l.trim().split(/\s+/)).map(([pid, ppid, time]) => ({ pid: Number(pid), ppid: Number(ppid), time: time! }));
    const mine = new Set([process.pid]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const r of rows) if (!mine.has(r.pid) && mine.has(r.ppid)) (mine.add(r.pid), (grew = true));
    }
    mine.delete(process.pid);
    const secs = (t: string) => t.split(":").reduce((acc, p) => acc * 60 + Number(p), 0);
    return rows.filter((r) => mine.has(r.pid)).reduce((acc, r) => acc + secs(r.time), 0);
  };
  const measure = async (ms: number, during?: () => Promise<void>) => {
    const c0 = await cpuTime(), t0 = Date.now();
    if (during) while (Date.now() - t0 < ms) await during();
    else await w.page.waitForTimeout(ms);
    return ((await cpuTime()) - c0) / ((Date.now() - t0) / 1000) * 100;
  };
  for (const kind of PREVIEW_KINDS) {
    await show(w.page, kind);
    await w.page.waitForTimeout(500);
    const idle = await measure(6000);
    const playing = await measure(6000, async () => {
      await preview(w.page, kind).getByRole("button", { name: /^Ver de novo a prévia: / }).click();
      await waitDone(w.page, kind);
    });
    const after = await measure(6000);
    console.log(`cpu     ${kind}: parada ${idle.toFixed(1)} % · tocando sem parar ${playing.toFixed(1)} % · depois do fim ${after.toFixed(1)} %`);
    await step(`${kind}: depois do fim a CPU volta à de parada (sem loop escondido)`, async () => {
      if (after > idle + 3) throw new Error(`depois do fim ${after.toFixed(1)} %, parada ${idle.toFixed(1)} %`);
    });
  }
}
const recorded = await w.page.video()?.path();
await w.close();
if (recorded) console.log(`vídeo   ${recorded}`);

// ------------------------------------------------------------------ Reduzir movimento

await step("Reduzir movimento do macOS: trocar a opção mostra o quadro final na hora, sem animar", async () => {
  const r = await open({ reduced: true });
  for (const kind of PREVIEW_KINDS) {
    await show(r.page, kind);
    for (const o of OPTIONS[kind].slice(1)) {
      await choose(r.page, kind, o.value);
      if ((await state(r.page, kind)) !== "done") throw new Error(`${kind}=${o.value}: ${await state(r.page, kind)}, devia ser done`);
      if (await running(r.page, kind)) throw new Error(`${kind}=${o.value}: anima`);
      sameFrame(`${kind}=${o.value}`, await frame(r.page, kind), rest[`${kind}=${o.value}`]);
      await preview(r.page, kind).getByRole("button", { name: /^Ver de novo a prévia: / }).click();
      if (await running(r.page, kind)) throw new Error(`${kind}=${o.value}: o Ver de novo anima`);
    }
    // De volta à primeira: a aparência da ilha vale também nas prévias do ditado e do Kiwi.
    await choose(r.page, kind, OPTIONS[kind][0]!.value);
  }
  if (r.problems.length) throw new Error(r.problems.join(" | "));
  await r.close();
});

await step("Movimento Reduzido do app (Ajustes › Aparência): o mesmo, com o macOS sem o Reduzir movimento", async () => {
  const r = await open();
  await r.page.evaluate(() => (document.documentElement.dataset.motion = "reduced"));
  for (const kind of PREVIEW_KINDS) {
    await show(r.page, kind);
    const o = OPTIONS[kind][1]!;
    await choose(r.page, kind, o.value);
    if ((await state(r.page, kind)) !== "done") throw new Error(`${kind}: ${await state(r.page, kind)}, devia ser done`);
    if (await running(r.page, kind)) throw new Error(`${kind}: anima`);
    sameFrame(`${kind}=${o.value}`, await frame(r.page, kind), rest[`${kind}=${o.value}`]);
    await choose(r.page, kind, OPTIONS[kind][0]!.value);
  }
  await r.close();
});

await step("em inglês: o botão e o nome da prévia", async () => {
  const e = await open({ locale: "en" });
  await show(e.page, "island-dictation");
  const pv = preview(e.page, "island-dictation");
  if ((await pv.getByRole("button").textContent()) !== "Play again") throw new Error(`botão: ${await pv.getByRole("button").textContent()}`);
  if ((await pv.getByRole("img").getAttribute("aria-label")) !== "Preview: Wings") throw new Error(`nome: ${await pv.getByRole("img").getAttribute("aria-label")}`);
  await e.close();
});

await browser.close();
server.stop();
console.log(failed ? `\n${failed} passo(s) falharam` : "\ntudo certo");
process.exit(failed ? 1 : 0);
