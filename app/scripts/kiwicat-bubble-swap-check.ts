// A troca entre os balões do gato (spec #11652, T11683): proposta → pergunta → resposta → aviso, no hub de verdade,
// com o AppEngine headless e o agente falso, num WebKit headless. As notas são de teste, num tmp; nada na tela de
// ninguém. Mede quadro a quadro (requestAnimationFrame) a opacidade e a escala de cada lugar de balão:
// - nenhum quadro de troca sem balão (enquanto um sai e outro entra, um deles está visível);
// - nunca dois balões cheios no mesmo quadro;
// - com o Reduzir movimento, só o esmaecer de 120 ms, sem escala (e sem corte seco).
// E o tempo de CPU dos processos do WebKit na sequência (para comparar com a `main`, rode `--cpu-only` lá).
//
//   bun scripts/kiwicat-bubble-swap-check.ts [pasta] [--cpu-only]
// Pegue `kiwi lock bench` antes (a CPU é medida).
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { webkit, type Page } from "playwright-core";
import { connect, request } from "./cli";
import { escapeBubble, openWindow, type UiContext } from "./ui-page";
import { fakeRegistry } from "../src/agent/fake/registry";

const argv = process.argv.slice(2);
const cpuOnly = argv.includes("--cpu-only");
const app = resolve(import.meta.dir, "..");
const out = resolve(argv.find((a) => !a.startsWith("--")) ?? join(tmpdir(), "kiwi-T11683-swap"));
mkdirSync(out, { recursive: true });
const data = mkdtempSync(join(tmpdir(), "kiwi-bubble-swap-"));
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
  assert.equal(await p.exited, 0, text + (await new Response(p.stderr).text()));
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
async function idle() {
  for (let n = 0; (await invoke("agent.status")).busy; n++) { assert.ok(n < 300); await Bun.sleep(100); }
}

/** O tempo de CPU (s) de cada processo do WebKit do Playwright: só os dele, nunca o WebKit de outro app. */
function webkitCpu(): Map<number, number> {
  const ps = Bun.spawnSync(["ps", "-Ao", "pid=,time=,command="], { stdout: "pipe" });
  const out = new Map<number, number>();
  for (const line of new TextDecoder().decode(ps.stdout).split("\n")) {
    const m = /^\s*(\d+)\s+([\d:.]+)\s+(.*)$/.exec(line);
    if (!m || !m[3]!.includes("ms-playwright/webkit")) continue;
    let s = 0;
    for (const v of m[2]!.split(":").map(Number)) s = s * 60 + v;
    out.set(Number(m[1]), s);
  }
  return out;
}
/** O que os processos gastaram entre as duas medidas (só os que existem nas duas: um que fechou no meio não conta). */
const cpuDelta = (a: Map<number, number>, b: Map<number, number>) => [...b].reduce((n, [pid, s]) => n + (a.has(pid) ? s - a.get(pid)! : s), 0);

/**
 * Espera um balão vivo do canto, pela classe: não o que está saindo, e já visível. Um balão que só passou por um render
 * (a proposta que chega com a resposta e sai ainda no atraso da entrada) não conta (#12404).
 */
async function live(p: Page, sel: string, timeout = 30000) {
  await p.waitForFunction(
    (s) =>
      [...document.querySelectorAll(s)].some((e) => {
        const slot = e.closest(".kn-bubble-slot");
        return !!slot && slot.getAttribute("data-phase") !== "exit" && Number(getComputedStyle(slot).opacity) > 0.9;
      }),
    sel,
    { timeout },
  );
}

type Slot = { phase: string; op: number; sc: number; kind: string; anim: string; vw: number; lw: number; vh: number; lh: number; stale?: boolean };
type Frame = { t: number; slots: Slot[] };
async function startSampler(p: Page) {
  await p.evaluate(() => {
    const w = window as any;
    w.__frames = [];
    w.__sampling = true;
    const t0 = performance.now();
    // Lido logo depois da pintura do quadro (uma tarefa depois do rAF): é o que se viu. Dentro do rAF a leitura viria antes
    // do layout e do ResizeObserver do quadro, e veria o tamanho novo antes do FLIP que o quadro pinta.
    // Mas uma tarefa que muda o texto pode rodar entre a pintura e a leitura: a leitura vê o tamanho novo antes do
    // ResizeObserver do quadro seguinte, que é quem começa o FLIP, e esse estado nunca é pintado (#12443). Por isso o rAF
    // guarda o tamanho que o quadro vai pintar, e a leitura que vê outro marca `stale` (a análise do tamanho a ignora).
    let painted = new WeakMap<Element, string>();
    const read = () => {
      const slots = [...document.querySelectorAll(".kn-bubble-slot")].map((s) => {
        const cs = getComputedStyle(s);
        const m = cs.transform === "none" ? null : new DOMMatrixReadOnly(cs.transform);
        const c = (s.firstElementChild as HTMLElement | null)?.className ?? "";
        const kind = c.includes("kn-cat-ask") ? "pergunta" : c.includes("kn-proposal") ? "proposta" : c.includes("kn-memory") ? "memoria" : "resposta";
        // O tamanho da casca: o visto (com o FLIP) e o do layout.
        const shell = s.firstElementChild as HTMLElement | null;
        const r = shell?.getBoundingClientRect();
        const k = m ? m.a : 1;
        const lw = shell?.offsetWidth ?? 0, lh = shell?.offsetHeight ?? 0;
        const stale = !!shell && painted.has(shell) && painted.get(shell) !== `${lw}x${lh}`;
        return { phase: (s as HTMLElement).dataset.phase ?? "", op: Number(cs.opacity), sc: k, kind, anim: cs.animationName,
          vw: r ? r.width / k : 0, lw, vh: r ? r.height / k : 0, lh, stale };
      });
      w.__frames.push({ t: performance.now() - t0, slots });
    };
    const tick = () => {
      painted = new WeakMap();
      for (const s of document.querySelectorAll(".kn-bubble-slot > *")) painted.set(s, `${(s as HTMLElement).offsetWidth}x${(s as HTMLElement).offsetHeight}`);
      setTimeout(read, 0);
      if (w.__sampling) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    // As mudanças do canto por tarefa (T16835): cada chamada do MutationObserver junta o que mudou numa mesma tarefa.
    // Um balão que começa a sair numa tarefa e o seguinte que monta em outra caem em pinturas diferentes, conforme a
    // máquina estiver. Os quadros acima só pegam isso quando ela está ocupada; aqui pega sempre.
    const kindOf = (slot: Element) => {
      const c = (slot.firstElementChild as HTMLElement | null)?.className ?? "";
      return c.includes("kn-cat-ask") ? "pergunta" : c.includes("kn-proposal") ? "proposta" : c.includes("kn-memory") ? "memoria" : "resposta";
    };
    w.__batches = [];
    w.__observer = new MutationObserver((records) => {
      const exits: string[] = [], adds: string[] = [];
      for (const r of records) {
        if (r.type === "attributes" && (r.target as HTMLElement).dataset.phase === "exit" && r.oldValue !== "exit") exits.push(kindOf(r.target as Element));
        if (r.type === "childList")
          for (const n of r.addedNodes) if (n instanceof HTMLElement && n.classList.contains("kn-bubble-slot")) adds.push(kindOf(n));
      }
      if (exits.length || adds.length) w.__batches.push({ t: performance.now() - t0, exits, adds });
    });
    w.__observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-phase"], attributeOldValue: true });
  });
}
type Batch = { t: number; exits: string[]; adds: string[] };
async function stopSampler(p: Page): Promise<{ frames: Frame[]; batches: Batch[] }> {
  return p.evaluate(() => {
    const w = window as any;
    w.__sampling = false;
    w.__observer.disconnect();
    return { frames: w.__frames, batches: w.__batches };
  });
}

/**
 * O canto parado: nenhum balão saindo, e os que estão lá cheios e iguais por 600 ms. Depois de uma rodada (`leftover`),
 * também com um balão: ao abrir, o canto fica vazio por um tempo antes de o balão da rodada anterior chegar, e com a
 * máquina carregada esse vazio passa dos 600 ms. Aceitar o vazio deixava a troca da abertura cair dentro da medida, e um
 * balão pego no meio da entrada contava como uma troca quase apagada (o 0,26 do spec #15352). Na primeira rodada não
 * sobrou nada, e o canto vazio é o parado.
 */
async function settled(p: Page, leftover: boolean) {
  const snap = () =>
    p.evaluate(() =>
      [...document.querySelectorAll(".kn-bubble-slot")]
        .map((e) => `${e.getAttribute("data-phase")}:${e.firstElementChild?.className}:${Number(getComputedStyle(e).opacity) > 0.9}`)
        .join("|"),
    );
  const deadline = Date.now() + 15000;
  let last = await snap();
  for (;;) {
    await Bun.sleep(600);
    const now = await snap();
    if (now === last && (now !== "" || !leftover) && !now.includes("exit") && !now.includes(":false")) return;
    assert.ok(Date.now() < deadline, `o canto não parou: ${now}`);
    last = now;
  }
}

/** Proposta → pergunta → resposta → aviso. */
async function sequence(p: Page) {
  await invoke("agent.ask", { text: "faz o resumo executivo do projeto Mudança" });
  // A resposta fica no canto, e a proposta espera por ela: o Esc com o mouse no balão troca uma pela outra (o clique no
  // balão não fecha, spec #32534, Cena 3; o × saiu, harry #4415, T4429).
  await live(p, ".kn-bubble:not(.kn-proposal-bubble):not(.kn-memory-bubble)");
  await Bun.sleep(600);
  await p.locator(".kn-bubble-slot:not([data-phase='exit']) .kn-bubble:not(.kn-proposal-bubble):not(.kn-memory-bubble)").hover();
  await escapeBubble(p);
  await live(p, ".kn-proposal-bubble");
  await Bun.sleep(1500);
  await p.locator(".kn-kiwicat-hit").click();
  await live(p, ".kn-cat-ask");
  await Bun.sleep(400);
  await p.keyboard.type("/conta Pronto: o resumo está no balão; quer que eu leia a reunião também?", { delay: 8 });
  await Bun.sleep(500);
  await p.keyboard.press("Enter");
  await p.waitForFunction(() => {
    const b = [...document.querySelectorAll(".kn-bubble")].find((e) => !e.closest('[data-phase="exit"]') && !e.matches(".kn-proposal-bubble, .kn-memory-bubble"));
    const g = b?.querySelector(".kn-bubble-ghost")?.textContent;
    return !!g && b!.querySelector(".kn-bubble-typed")?.textContent === g;
  }, undefined, { timeout: 30000 });
  await Bun.sleep(900);
  await invoke("agent.ask", { text: "/limite" });
  await live(p, ".kn-bubble[data-error]");
  await Bun.sleep(1500);
  // O texto chegando aos poucos: a caixa cresce suave (o FLIP). Para um salto certo e repetível, a caixa cresce aqui pelo
  // texto invisível que dá o tamanho dela (`.kn-bubble-ghost`): uma linha a mais, como um pedaço novo que chega.
  await idle();
  await invoke("agent.ask", { text: "/conta Um pedaço que chegou." });
  await p.waitForFunction(() => [...document.querySelectorAll(".kn-bubble-ghost")].some((g) => !g.closest('[data-phase="exit"]') && g.textContent?.includes("Um pedaço")), undefined, { timeout: 30000 });
  await Bun.sleep(500);
  await p.evaluate(() => {
    const g = [...document.querySelectorAll(".kn-bubble-ghost")].find((x) => !x.closest('[data-phase="exit"]'));
    g?.append(document.createTextNode(" E mais um pedaço, que chega depois e passa para a linha de baixo."));
  });
  await Bun.sleep(600);
  // Dois pedaços seguidos, dois quadros um do outro (T1186), numa resposta curta: o 1º alarga o balão, e o 2º chega com o
  // FLIP do 1º ainda no começo. O 2º FLIP tem de partir do tamanho que está na tela, e não do layout do 1º: partindo do
  // layout, a caixa saltava o alargamento inteiro num quadro (os 113 px de antes, que só apareciam quando o texto vinha
  // assim por acaso).
  await idle();
  await invoke("agent.ask", { text: "/conta Oi." });
  await p.waitForFunction(() => [...document.querySelectorAll(".kn-bubble-ghost")].some((g) => !g.closest('[data-phase="exit"]') && g.textContent === "Oi."), undefined, { timeout: 30000 });
  await Bun.sleep(900);
  await p.evaluate(() => new Promise<void>((done) => {
    const g = [...document.querySelectorAll(".kn-bubble-ghost")].find((x) => !x.closest('[data-phase="exit"]'));
    g?.append(document.createTextNode(" Um pedaço comprido que alarga o balão inteiro"));
    requestAnimationFrame(() => requestAnimationFrame(() => {
      // Mais uma linha: o 2º muda o tamanho de novo (o 1º já chegou à largura máxima).
      g?.append(document.createTextNode(" e desce para mais uma linha, com o resto do que o Kiwi tinha a dizer."));
      done();
    }));
  }));
  await Bun.sleep(600);
}

/** A caixa da resposta crescendo: o maior salto de tamanho (largura ou altura) entre dois quadros, no layout e no que se vê. */
function growth(frames: Frame[]) {
  let layout = 0, seen = 0, changes = 0, stale = 0;
  const pick = (f: Frame) => f.slots.find((s) => s.kind === "resposta" && s.phase === "enter" && s.op > 0.9);
  // Só os quadros pintados: o tamanho lido entre a pintura e o ResizeObserver seguinte nunca foi visto (#12443).
  const painted = frames.filter((f) => {
    const s = pick(f);
    if (s?.stale) stale++;
    return !s?.stale;
  });
  // O salto visto só entre dois quadros seguidos (até 40 ms); o do layout, entre quaisquer dois (ele é do texto, não do
  // tempo). Com a máquina ocupada, a página fica 100 a 200 ms sem amostra, e o FLIP de 240 ms anda nesse tempo; o par dos
  // dois lados da trava mostrava o FLIP quase inteiro como um salto de um quadro (T16835: 197 → 323 px em 115 ms). Os
  // pares mais longe ficam em `gaps`. Nas 54 gravações guardadas, só as duas com trava mudam de resultado.
  let gaps = 0;
  for (let i = 1; i < painted.length; i++) {
    const a = pick(painted[i - 1]!), b = pick(painted[i]!);
    if (!a || !b) continue;
    const dl = Math.max(Math.abs(b.lw - a.lw), Math.abs(b.lh - a.lh)), dv = Math.max(Math.abs(b.vw - a.vw), Math.abs(b.vh - a.vh));
    if (dl >= 4) changes++;
    layout = Math.max(layout, dl);
    if (painted[i]!.t - painted[i - 1]!.t > 40) { gaps++; continue; }
    seen = Math.max(seen, dv);
  }
  return { changes, maxLayoutJump: Math.round(layout), maxSeenJump: Math.round(seen), stale, gaps };
}

/** As trocas: quadros com um balão saindo e outro entrando. */
/**
 * As trocas que saem em duas tarefas (T16835): um balão começa a sair sem que outro monte na mesma tarefa, e o seguinte
 * monta numa tarefa depois (até 400 ms). As duas metades podem cair em pinturas diferentes, e o canto esvazia no meio.
 * A proposta → resposta fica de fora: a proposta sai sozinha no `started`, e a resposta só vem com o texto (#16046).
 */
function splitSwaps(batches: Batch[]): { from: string; to: string; ms: number }[] {
  const out: { from: string; to: string; ms: number }[] = [];
  batches.forEach((b, i) => {
    if (!b.exits.length || b.adds.length) return;
    const next = batches.slice(i + 1).find((n) => n.adds.length || n.exits.length);
    if (!next?.adds.length || next.t - b.t > 400) return;
    for (const from of b.exits)
      for (const to of next.adds) if (!(from === "proposta" && to === "resposta")) out.push({ from, to, ms: Math.round(next.t - b.t) });
  });
  return out;
}

function analyse(frames: Frame[]) {
  const vis = (f: Frame) => Math.max(0, ...f.slots.map((s) => s.op));
  const twoFull = frames.filter((f) => f.slots.filter((s) => s.op > 0.9).length >= 2);
  const swapFrames = frames.filter((f) => f.slots.some((s) => s.phase === "exit") && f.slots.some((s) => s.phase === "enter"));
  // As trocas seguidas viram uma: quadros a menos de 50 ms um do outro, ou sem outro quadro entre eles. Com a máquina
  // carregada, um quadro pode demorar mais de 50 ms, e a mesma troca virava duas; a segunda começava com o balão quase
  // fora, e o `head` dela acusava um canto vazio que não houve (T15377).
  const isSwap = new Set(swapFrames);
  const all: { from: string; to: string; start: number; end: number; minVisible: number; frames: number; seen: number; head: number }[] = [];
  for (const f of swapFrames) {
    const last = all.at(-1);
    const from = f.slots.find((s) => s.phase === "exit")!.kind, to = f.slots.find((s) => s.phase === "enter")!.kind;
    // Só o balão da troca (o `from`): com dois saindo no mesmo quadro (a proposta da rodada anterior e uma resposta
    // trocada no atraso da entrada), a opacidade do outro entrava aqui. A resposta que nunca apareceu (0) virava uma
    // troca "já a 0,062" com a opacidade da proposta (T1186).
    const out = Math.max(0, ...f.slots.filter((s) => s.phase === "exit" && s.kind === from).map((s) => s.op));
    // Colados mas de pares diferentes são duas trocas: a segunda tem a conferência do `head` dela (revisão #16143).
    const glued = isSwap.has(frames[frames.indexOf(f) - 1]!) && last?.from === from && last.to === to;
    if (last && (f.t - last.end < 50 || glued)) { last.end = f.t; last.minVisible = Math.min(last.minVisible, vis(f)); last.frames++; last.seen = Math.max(last.seen, out); }
    else {
      // O quanto o balão que sai chegou a aparecer: no quadro de antes da troca, e enquanto ele sai.
      const before = frames[frames.indexOf(f) - 1];
      // `head`: o quanto o balão que sai ainda estava visível quando o outro montou. Numa troca, os dois começam no mesmo
      // quadro e ele está cheio; abaixo disso, ele começou a sair sozinho, antes de o outro existir (T15377).
      const seenBefore = before ? Math.max(0, ...before.slots.filter((s) => s.kind === from).map((s) => s.op)) : 0;
      all.push({ from, to, start: f.t, end: f.t, minVisible: vis(f), frames: 1, seen: Math.max(out, seenBefore), head: out });
    }
  }
  // Uma troca que sai de um balão que nunca apareceu (o pedido traz a resposta e a proposta no mesmo render, e a proposta
  // sai ainda no atraso da entrada) é, para a pessoa, só a resposta entrando: não conta como troca (#12404).
  const swaps = all.filter((s) => s.seen >= 0.05);
  // A proposta sai sozinha no `started` do pedido (spec #11652: ela some enquanto o agente trabalha), e a resposta só
  // entra no `text`. Com o agente falso os dois eventos quase colam, mas não é uma troca: é "some e depois aparece",
  // e com o agente de verdade o canto fica vazio entre eles. Só esse par sai da medida da troca (T15377, #16046); a
  // pergunta e a resposta continuam tendo de começar juntas (a conferência do `head`, mais abaixo).
  const hideThenShow = swaps.filter((s) => s.from === "proposta" && s.to === "resposta" && s.head < 0.9);
  const unseen = all.filter((s) => s.seen < 0.05).map((s) => ({ from: s.from, to: s.to, start: Math.round(s.start) }));
  // Os quadros vazios depois que o primeiro balão apareceu (com o tempo e o que veio antes e depois).
  const first = frames.findIndex((f) => vis(f) > 0.02);
  const empties: { t: number; ms: number; after: string; before: string }[] = [];
  for (let i = Math.max(first, 0); i < frames.length; i++) {
    if (vis(frames[i]!) > 0.02) continue;
    let j = i;
    while (j + 1 < frames.length && vis(frames[j + 1]!) <= 0.02) j++;
    const before = frames[i - 1]?.slots.map((s) => s.kind).join("+") ?? "";
    const after = frames[j + 1]?.slots.map((s) => s.kind).join("+") ?? "(fim)";
    empties.push({ t: Math.round(frames[i]!.t), ms: Math.round(frames[j]!.t - frames[i]!.t + 16), after: before, before: after });
    i = j;
  }
  const detail = twoFull.slice(0, 6).map((f) => ({ t: Math.round(f.t), slots: f.slots.map((s) => `${s.kind}:${s.phase}:${s.op.toFixed(2)}`) }));
  const lowSwap = swapFrames.filter((f) => vis(f) < 0.3 && swaps.some((s) => f.t >= s.start && f.t <= s.end)).slice(0, 6).map((f) => ({ t: Math.round(f.t), slots: f.slots.map((s) => `${s.kind}:${s.phase}:${s.op.toFixed(2)}:${s.anim}`) }));
  const round = ({ seen: _, ...s }: (typeof all)[number]) => ({ ...s, start: Math.round(s.start), end: Math.round(s.end), minVisible: +s.minVisible.toFixed(3), head: +s.head.toFixed(3) });
  return {
    frames: frames.length, twoFull: twoFull.length, twoFullDetail: detail, lowSwap,
    swaps: swaps.filter((s) => !hideThenShow.includes(s)).map(round), hideThenShow: hideThenShow.map(round), unseen, empties,
  };
}

const browser = await webkit.launch({ headless: true });
const report: Record<string, unknown> = { scope: "WebKit headless hub with the fake ACP agent; no native app", cpuOnly };
const problems: string[] = [];
try {
  await cli(["start", "--no-helper"]);
  await invoke("notes.create", { folder: "Projetos/Mudança", title: "Mudança", content: "# Mudança\n\nA mudança do escritório antigo para o prédio novo.\n" });
  await invoke("projects.mark", { folder: "Projetos/Mudança" });
  await invoke("notes.create", { folder: "Projetos/Mudança", title: "2026-11-10 · Cronograma", content: "---\ntype: meeting\ndate: 2026-11-10\nstart: 2026-11-10T10:00:00.000Z\nend: 2026-11-10T10:45:00.000Z\nduration: 2700\napp: Zoom\nparticipants:\n  - Ana\n---\n\n## Transcrição\n\n**Ana** (00:00): Começamos pelo 3º andar.\n" });
  await invoke("agent.enable", { consent: true });
  await invoke("agent.download");
  // O onboarding (spec #11955) abre na primeira vez que o agente liga e cobre o hub: aqui ele já foi feito (T12273).
  await invoke("agent.configure", { onboarding: { state: "done" } });
  // O gato no overlay (spec #9810): no headless não há hub à vista, então a cada pedido o gato iria para o overlay e o do
  // canto (com o balão) sumiria até o fim. Aqui a prova é o gato do canto.
  await invoke("settings.set", { kiwicat: { overlay: false } });
  for (let n = 0; (await invoke("agent.status")).adapter.phase !== "ready"; n++) { assert.ok(n < 200); await Bun.sleep(100); }

  const runs = cpuOnly ? (["light"] as const) : (["light", "dark", "reduced"] as const);
  for (const run of runs) {
    const dark = run !== "light";
    await invoke("settings.set", { appearance: { mode: dark ? "dark" : "light", darkTheme: "channels-oled", lightTheme: "channels-light", textSize: "default", font: "system", motion: run === "reduced" ? "reduced" : "full" } });
    const videoDir = join(out, `video-${run}`);
    const w = await openWindow(browser, ctx, { window: "hub", scale: 2, theme: dark ? "dark" : "light", width: 900, height: 620, motion: run !== "reduced", browser: "webkit", query: { section: "about" }, ...(cpuOnly || run === "reduced" ? {} : { video: videoDir }) });
    const p = w.page;
    await p.waitForSelector('.kn-kiwicat[data-ready="true"]', { timeout: 15000 });
    // Ao abrir, o hub mostra o que ficou da rodada anterior (uma proposta que entra e a resposta que a troca logo em
    // seguida, ainda no atraso da entrada). Essa troca depende de quando a janela abre e não é a que se mede: a gravação
    // começa com o canto parado (#12404).
    await settled(p, run !== runs[0]);
    if (!cpuOnly) await startSampler(p);
    const cpu0 = webkitCpu(), t0 = performance.now();
    await sequence(p);
    const cpu = cpuDelta(cpu0, webkitCpu()), secs = (performance.now() - t0) / 1000;
    report[`cpu-${run}`] = { seconds: +secs.toFixed(2), cpuSeconds: +cpu.toFixed(2), percentOfCore: +((cpu / secs) * 100).toFixed(1) };
    if (!cpuOnly) {
      const { frames, batches } = await stopSampler(p);
      writeFileSync(join(out, `quadros-${run}.json`), JSON.stringify(frames));
      writeFileSync(join(out, `tarefas-${run}.json`), JSON.stringify(batches));
      const a = analyse(frames);
      report[run] = a;
      const split = splitSwaps(batches);
      report[`${run}-split`] = split;
      for (const s of split) problems.push(`${run}: na troca ${s.from} → ${s.to}, o balão que sai começou a sair ${s.ms} ms antes de o outro montar, em outra tarefa`);
      if (a.twoFull) problems.push(`${run}: ${a.twoFull} quadro(s) com dois balões cheios`);
      // As trocas da sequência têm de estar lá (uma espera que passasse por um balão de um render só pularia uma).
      for (const want of ["resposta → proposta", "proposta → pergunta", "pergunta → resposta"])
        if (!a.swaps.some((s) => `${s.from} → ${s.to}` === want)) problems.push(`${run}: faltou a troca ${want}`);
      for (const s of a.swaps) if (s.minVisible < 0.3) problems.push(`${run}: a troca ${s.from} → ${s.to} chega a ${s.minVisible} de opacidade`);
      // A pergunta e a resposta trocam no mesmo quadro: uma que começou a sair antes de a outra montar deixou o canto
      // vazio (o furo do T15377: o Enter tirava a pergunta, e a resposta vinha depois da ida e volta do pedido).
      for (const s of a.swaps)
        if ((s.from === "pergunta" || s.from === "resposta") && s.to === "resposta" && s.head < 0.9)
          problems.push(`${run}: na troca ${s.from} → ${s.to}, o balão que sai já estava a ${s.head} quando o outro montou`);
      if (run !== "reduced") {
        const g = growth(frames);
        report[`${run}-growth`] = g;
        if (!g.changes) problems.push(`${run}: a caixa da resposta não mudou de tamanho`);
        else if (g.maxSeenJump > g.maxLayoutJump * 0.6) problems.push(`${run}: a caixa salta (${g.maxSeenJump} px num quadro; o layout salta ${g.maxLayoutJump})`);
      }
      if (run === "reduced") {
        const scaled = frames.flatMap((f) => f.slots).filter((s) => Math.abs(s.sc - 1) > 0.001);
        if (scaled.length) problems.push(`reduced: ${scaled.length} amostra(s) com escala`);
        // A entrada e a saída são o esmaecer da Web Animations (o base.css corta as do CSS com o Reduzir movimento): sem
        // escala (acima), e com quadros no meio do esmaecer (não um corte seco).
        const fading = frames.filter((f) => f.slots.some((s) => s.op > 0.05 && s.op < 0.95)).length;
        report["reduced-fading-frames"] = fading;
        if (!fading) problems.push("reduced: nenhum quadro no meio do esmaecer (a troca foi seca)");
      }
    }
    problems.push(...w.report.problems.map((m) => `${run}: ${m}`));
    await w.close();
    if (!cpuOnly && run !== "reduced") {
      const webm = [...new Bun.Glob("*.webm").scanSync(videoDir)][0];
      if (webm) {
        const ff = Bun.spawnSync(["ffmpeg", "-y", "-loglevel", "error", "-i", join(videoDir, webm), "-vf", "scale=900:-2", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", join(out, `trocas-${run}.mp4`)]);
        if (ff.exitCode !== 0) problems.push(`ffmpeg: ${ff.stderr.toString()}`);
      }
      rmSync(videoDir, { recursive: true, force: true });
    }
  }
  report.problems = problems;
  writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report, null, 2));
  assert.deepEqual(problems, []);
} finally {
  await browser.close().catch(() => {});
  await cli(["stop"]).catch(() => {});
  registry.stop();
  rmSync(data, { recursive: true, force: true });
}
