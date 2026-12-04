// O vidro dos balões do hub (spec #33, parte D, T543): o hub de verdade com o AppEngine headless e o agente falso, num
// WebKit headless. Nada na tela de ninguém.
//
// - sem o vidro (o headless não tem helper: o `app.glass` diz `false`): o balão de hoje, escuro, e nada de `data-glass`;
// - com o `KIWI_FAKE_GLASS=1` (no lugar do `ready` do helper): o hub põe o `data-glass`, e a resposta e o "Anotei" ficam
//   no vidro de CSS, com o contorno na cor do Kiwi e as cores do tema do app (claro e escuro).
//
// O "Sobre" é vazio no canto do gato: o roteiro põe um fundo de exemplo (um degradê) atrás dele, só para o print mostrar
// o desfoque. Sai na pasta: os prints de cada um, em WebP.
//
//   bun scripts/hub-glass-check.ts [pasta]
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { webkit, type Page } from "playwright-core";
import { connect, request } from "./cli";
import { openWindow, type UiContext } from "./ui-page";
import { fakeRegistry } from "../src/agent/fake/registry";

const app = resolve(import.meta.dir, "..");
const out = resolve(process.argv[2] ?? join(tmpdir(), "kiwi-T543-hub"));
mkdirSync(out, { recursive: true });
const data = mkdtempSync(join(tmpdir(), "kiwi-hub-glass-"));
const registry = fakeRegistry([
  { name: "@agentclientprotocol/claude-agent-acp", version: "0.106.0", files: { "dist/index.js": "" } },
  { name: "zod", version: "4.6.7", files: { "index.js": "" } },
]);
const packages = join(data, "packages.json");
writeFileSync(packages, JSON.stringify(registry.pinned));
let glassEnv = false;
async function cli(args: string[]) {
  const p = Bun.spawn([process.execPath, join(app, "scripts/cli.ts"), ...args, "--data", data], {
    cwd: app,
    stdout: "pipe",
    stderr: "pipe",
    env: {
      ...process.env,
      KIWI_FAKE_AGENT: "1",
      KIWI_ADAPTER_REGISTRY: registry.url,
      KIWI_ADAPTER_PACKAGES: packages,
      ...(glassEnv ? { KIWI_FAKE_GLASS: "1" } : {}),
    },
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

/** O recorte do canto do gato: o balão e o gato juntos. */
async function cornerShot(p: Page, sel: string, file: string) {
  await Bun.sleep(400);
  const b = await p.locator(sel).boundingBox();
  const c = await p.locator(".kn-kiwicat").boundingBox();
  assert.ok(b && c, `${sel} e o gato na tela`);
  const x = Math.max(0, Math.min(b.x, c.x) - 24);
  const y = Math.max(0, Math.min(b.y, c.y) - 24);
  await p.screenshot({ path: join(out, file), clip: { x, y, width: Math.max(b.x + b.width, c.x + c.width) - x + 24, height: Math.max(b.y + b.height, c.y + c.height) - y + 24 } });
}

/** O fundo e o contorno da casca, como o WebKit os pinta. */
const look = (p: Page, sel: string) => p.evaluate((s) => {
  const el = document.querySelector(s)!;
  const c = getComputedStyle(el);
  return { bg: c.backgroundColor, border: c.borderTopColor, blur: c.backdropFilter || (c as any).webkitBackdropFilter || "", color: c.color };
}, sel);

const browser = await webkit.launch({ headless: true });
const report: { checks: string[]; problems: string[] } = { checks: [], problems: [] };

/** Um fato novo a cada cena: o mesmo de novo não vira outro "Anotei". */
const FACTS = ["receitas sem lactose", "receitas com pouco sal", "bolos sem glúten", "pães de fermentação natural"];
let scenes = 0;

/** Sobe o headless, liga o agente falso e abre o hub; devolve a página com a resposta e o "Anotei" prontos. */
async function scene(theme: "light" | "dark", tag: string) {
  const h = await openWindow(browser, ctx, { window: "hub", scale: 2, theme, width: 980, height: 720, motion: false, browser: "webkit", query: { section: "about" } });
  const q = h.page;
  await q.waitForSelector('.kn-kiwicat[data-ready="true"]', { timeout: 15000 });
  // Um fundo de exemplo atrás do canto do gato (o "Sobre" é vazio ali), para o desfoque do vidro aparecer no print.
  await q.evaluate(() => {
    const d = document.createElement("div");
    d.style.cssText = "position:fixed;right:0;bottom:0;width:560px;height:320px;z-index:0;pointer-events:none;" +
      "background:linear-gradient(135deg,#f59e0b 0%,#ec4899 40%,#6366f1 75%,#0ea5e9 100%)";
    document.querySelector(".kn-hub")!.append(d);
  });
  // A resposta: o balão do canto.
  await invoke("agent.ask", { text: "o que tem na pasta Cozinha?" });
  await idle();
  await q.hover(".kn-kiwicat-hit");
  await q.waitForSelector(".kn-bubble", { timeout: 15000 });
  await cornerShot(q, ".kn-bubble", `${tag}-resposta-${theme}.png`);
  const answer = await look(q, ".kn-bubble");
  // O "Anotei" com o [Desfazer].
  await invoke("agent.ask", { text: `lembra que eu prefiro ${FACTS[scenes++ % FACTS.length]}` });
  await idle();
  await q.hover(".kn-kiwicat-hit");
  await q.waitForSelector(".kn-memory-bubble", { timeout: 30000 });
  await cornerShot(q, ".kn-memory-bubble", `${tag}-memoria-${theme}.png`);
  const memory = await look(q, ".kn-memory-bubble");
  const glass = await q.evaluate(() => document.querySelector(".kn-hub")?.getAttribute("data-glass") ?? null);
  // A troca ao vivo (T1298): o "Reduzir transparência" ligado com o hub aberto. O helper manda o `glass` e o main, o
  // `app.glassChanged`; aqui o evento vai direto à página, como o main o entrega. Sai o vidro, e volta quando desliga.
  let live: { off: Awaited<ReturnType<typeof look>>; offGlass: string | null; back: string | null } | null = null;
  if (glass === "true") {
    const emit = (on: boolean) => q.evaluate((v) => (window as any).__kiwiEmit("app.glassChanged", { on: v }), on);
    await emit(false);
    await q.waitForFunction(() => !document.querySelector(".kn-hub")?.hasAttribute("data-glass"), null, { timeout: 5000 });
    await cornerShot(q, ".kn-memory-bubble", `3-reduzir-ao-vivo-memoria-${theme}.png`);
    const off = await look(q, ".kn-memory-bubble");
    const offGlass = await q.evaluate(() => document.querySelector(".kn-hub")?.getAttribute("data-glass") ?? null);
    await emit(true);
    await q.waitForFunction(() => document.querySelector(".kn-hub")?.getAttribute("data-glass") === "true", null, { timeout: 5000 });
    const back = await q.evaluate(() => document.querySelector(".kn-hub")?.getAttribute("data-glass") ?? null);
    live = { off, offGlass, back };
  }
  report.problems.push(...h.report.problems);
  await h.close();
  return { answer, memory, glass, live };
}

/** A luz de uma cor `rgb(…)`, de 0 a 1. */
const luma = (c: string) => {
  const [r, g, b] = (c.match(/\d+(\.\d+)?/g) ?? ["0", "0", "0"]).map(Number);
  return (0.2126 * r! + 0.7152 * g! + 0.0722 * b!) / 255;
};
/** Um fundo translúcido: o alfa menor que 1, no `rgba(…)` ou no `color(srgb … / a)` que o `color-mix` dá. */
const transparentish = (c: string) => {
  if (c === "transparent") return true;
  const a = /\/\s*([\d.]+)\)$/.exec(c)?.[1] ?? /rgba\(.*,\s*([\d.]+)\)$/.exec(c)?.[1];
  return a !== undefined && Number(a) < 1;
};

try {
  // 1. Sem o vidro: o balão de hoje.
  await cli(["start", "--no-helper"]);
  await invoke("notes.create", { folder: "Cozinha", title: "Bolo", content: "# Bolo\n\n3 ovos e 2 laranjas.\n" });
  await invoke("agent.enable", { consent: true });
  await invoke("agent.configure", { onboarding: { state: "done" } });
  await invoke("agent.download");
  for (let n = 0; (await invoke("agent.status")).adapter.phase !== "ready"; n++) { assert.ok(n < 200); await Bun.sleep(100); }
  assert.deepEqual(await invoke("app.glass"), { on: false }, "sem helper, sem vidro");
  const off = await scene("light", "1-hoje");
  assert.equal(off.glass, null, "sem vidro, o hub não põe o data-glass");
  assert.equal(off.answer.bg, "rgb(7, 8, 11)", `o balão de hoje é escuro: ${off.answer.bg}`);
  assert.ok(!off.answer.blur || off.answer.blur === "none", `sem desfoque: ${off.answer.blur}`);
  report.checks.push("without the helper's glass (app.glass false): no data-glass on the hub, the answer and the memory bubble are today's dark bubble");
  await cli(["stop"]);

  // 2. Com o vidro (o KIWI_FAKE_GLASS no lugar do helper): claro e escuro.
  glassEnv = true;
  await cli(["start", "--no-helper"]);
  assert.deepEqual(await invoke("app.glass"), { on: true });
  for (const theme of ["light", "dark"] as const) {
    const on = await scene(theme, "2-vidro");
    assert.equal(on.glass, "true", "com o vidro, o hub põe o data-glass");
    for (const [name, l] of [["resposta", on.answer], ["memória", on.memory]] as const) {
      assert.ok(transparentish(l.bg), `${name} (${theme}): o fundo é um tint translúcido: ${l.bg}`);
      assert.ok(/blur/.test(l.blur), `${name} (${theme}): o desfoque do vidro: ${l.blur}`);
      assert.ok(theme === "light" ? luma(l.color) < 0.4 : luma(l.color) > 0.6, `${name} (${theme}): a tinta é a do tema: ${l.color}`);
    }
    report.checks.push(`(${theme}) with the glass: data-glass on the hub; the answer and the memory bubble have a translucent tint with the backdrop blur, the Kiwi-colour outline and the app theme's ink`);
    assert.ok(on.live, "a troca ao vivo rodou");
    assert.equal(on.live.offGlass, null, `(${theme}) "Reduzir transparência" ao vivo: o hub tira o data-glass`);
    assert.equal(on.live.off.bg, off.memory.bg, `(${theme}) ao vivo, o "Anotei" volta ao fundo de hoje: ${on.live.off.bg} × ${off.memory.bg}`);
    assert.ok(!on.live.off.blur || on.live.off.blur === "none", `(${theme}) ao vivo, sem desfoque: ${on.live.off.blur}`);
    assert.equal(on.live.back, "true", `(${theme}) desligado de novo, o vidro volta`);
    report.checks.push(`(${theme}) "Reduce transparency" live (app.glassChanged false, then true, with the hub open): the data-glass goes, the memory bubble is today's solid one without blur, and the glass comes back`);
  }
} catch (e) {
  report.problems.push(String((e as Error).stack ?? e));
} finally {
  await browser.close();
  await cli(["stop"]).catch(() => {});
  registry.stop();
  rmSync(data, { recursive: true, force: true });
}

for (const f of readdirSync(out).filter((f) => f.endsWith(".png"))) {
  const webp = Bun.spawnSync(["cwebp", "-quiet", "-q", "82", join(out, f), "-o", join(out, f.replace(/\.png$/, ".webp"))]);
  if (webp.exitCode !== 0) report.problems.push(`cwebp ${f}: ${webp.stderr.toString()}`);
}
const ok = report.problems.length === 0;
console.log(JSON.stringify({ ok, out, ...report }, null, 2));
process.exit(ok ? 0 : 1);
