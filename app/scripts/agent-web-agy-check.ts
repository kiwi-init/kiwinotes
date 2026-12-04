// A web do Antigravity pelo interruptor (spec #104, L2, T557): no hub de verdade, com o AppEngine headless e o `agy`
// falso (o headless abre o falso no lugar do Gemini). Desligado, o pedido de web vira o aviso com o
// [Ligar a pesquisa na web]; o clique liga, o `agy` reabre com a `search_web` e o pedido seguinte pesquisa. Num WebKit
// headless, com os dados num tmp; o agente falso nunca vai à rede; nada na tela de ninguém.
//
//   bun scripts/agent-web-agy-check.ts [pasta]
//
// Sai na pasta: `1-desligada.png`, `2-ligada.png` e `3-pesquisou.png`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { webkit, type Page } from "playwright-core";
import { connect, request } from "./cli";
import { openWindow, type UiContext } from "./ui-page";
import { fakeRegistry } from "../src/agent/fake/registry";

const app = resolve(import.meta.dir, "..");
const out = resolve(process.argv[2] ?? join(tmpdir(), "kiwi-T557-agy-web"));
mkdirSync(out, { recursive: true });
const data = mkdtempSync(join(tmpdir(), "kiwi-agy-web-"));
// O registro do npm falso (como no `references-check`): sem ele, o agente não fica pronto e o Kiwi não aparece no hub.
const registry = fakeRegistry([
  { name: "@agentclientprotocol/claude-agent-acp", version: "0.106.0", files: { "dist/index.js": "" } },
  { name: "zod", version: "4.6.7", files: { "index.js": "" } },
]);
const packages = join(data, "packages.json");
writeFileSync(packages, JSON.stringify(registry.pinned));
async function cli(args: string[]) {
  const p = Bun.spawn([process.execPath, join(app, "scripts/cli.ts"), ...args, "--data", data], {
    cwd: app,
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, KIWI_FAKE_AGENT: "1", KIWI_ADAPTER_REGISTRY: registry.url, KIWI_ADAPTER_PACKAGES: packages },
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
/** O texto da resposta de um pedido (o `done` do `agent.turn`, pelos eventos da CLI). */
async function answerOf(id: string): Promise<string> {
  for (const end = Date.now() + 30_000; ; ) {
    const done = (await cli(["events"])).split("\n").find((l) => l.includes('"agent.turn"') && l.includes(`"${id}"`) && /"type":"(done|error)"/.test(l));
    if (done) return (JSON.parse(done.slice(done.indexOf("{"))).payload?.text as string) ?? "";
    assert.ok(Date.now() < end, `o pedido ${id} não terminou`);
    await Bun.sleep(200);
  }
}
/** O balão e o Kiwi, no canto do hub. */
async function cornerShot(p: Page, file: string) {
  await Bun.sleep(300);
  const b = await p.locator(".kn-bubble").first().boundingBox();
  const c = await p.locator(".kn-kiwicat").boundingBox();
  assert.ok(b && c, "o balão e o Kiwi na tela");
  const x = Math.min(b.x, c.x) - 16;
  const y = Math.min(b.y, c.y) - 16;
  await p.screenshot({ path: join(out, file), clip: { x, y, width: Math.max(b.x + b.width, c.x + c.width) - x + 16, height: Math.max(b.y + b.height, c.y + c.height) - y + 16 } });
}

const browser = await webkit.launch({ headless: true });
const report: { checks: string[]; problems: string[] } = { checks: [], problems: [] };
try {
  await cli(["start", "--no-helper"]);
  await invoke("notes.create", { title: "Ideias", content: "# Ideias\n" });
  await invoke("agent.enable", { consent: true });
  // O onboarding (spec #11955) abre na primeira vez que o agente liga e cobre o hub: aqui ele já foi feito.
  await invoke("agent.configure", { onboarding: { state: "done" } });
  await invoke("agent.download");
  for (let n = 0; (await invoke("agent.status")).adapter.phase !== "ready"; n++) { assert.ok(n < 200); await Bun.sleep(100); }
  const h = await openWindow(browser, ctx, { window: "hub", scale: 2, theme: "light", width: 980, height: 760, motion: false, browser: "webkit", query: { section: "about" } });
  const q = h.page;
  await q.waitForSelector('.kn-kiwicat[data-ready="true"]', { timeout: 15000 });
  // O Antigravity escolhido, com a web desligada.
  await invoke("agent.configure", { kind: "gemini", webSearch: false });
  const status = await invoke("agent.status");
  assert.equal(status.kind, "gemini");
  assert.equal(status.webSearch, false);
  // O hub à vista (o WebKit headless não tem foco de janela): o gato fica no canto, com o balão, e não vai ao overlay.
  assert.equal((await ctx.send({ cmd: "hubView", view: true })).ok, true);
  // Os balões só aparecem com o mouse no Kiwi (spec #32534).
  await q.hover(".kn-kiwicat-hit");

  // 1. Desligada: o `agy` pede a web ao Kiwi, e a resposta leva o botão.
  const off = await invoke("agent.ask", { text: "/web documentação do ORBITweb" });
  assert.equal(await answerOf(off.id), "A pesquisa na web está desligada. Dá para ligar no botão do balão.");
  await idle();
  const button = q.locator(".kn-bubble-web");
  await button.waitFor({ timeout: 15000 });
  assert.equal(await button.textContent(), "Ligar a pesquisa na web");
  await cornerShot(q, "1-desligada.png");
  report.checks.push("Antigravity, web search off: the agent asks Kiwi for the web, and the answer has the turn-on button");

  // 2. O clique liga o "Pesquisar na web".
  await button.click();
  await q.waitForSelector(".kn-bubble-web-on", { timeout: 15000 });
  assert.equal((await invoke("agent.status")).webSearch, true);
  await cornerShot(q, "2-ligada.png");
  report.checks.push("the click turns web search on, and the bubble says to ask again");

  // 3. O pedido seguinte reabre o `agy` com a `search_web`, e ele pesquisa.
  await q.hover(".kn-kiwicat-hit");
  const on = await invoke("agent.ask", { text: "/web documentação do ORBITweb" });
  assert.equal(await answerOf(on.id), "busquei na web: documentação do ORBITweb");
  await idle();
  await q.waitForFunction(() => [...document.querySelectorAll(".kn-bubble-typed")].some((e) => e.textContent?.includes("busquei na web")), undefined, { timeout: 15000 });
  await cornerShot(q, "3-pesquisou.png");
  report.checks.push("the next request reopens the agy with search_web, and it searches (spec #104, L2)");
  report.problems.push(...h.report.problems);
  await h.close();
  assert.deepEqual(report.problems, []);
  console.log(JSON.stringify({ ok: true, ...report }, null, 2));
} finally {
  await browser.close().catch(() => {});
  await cli(["stop"]).catch(() => {});
  registry.stop();
  rmSync(data, { recursive: true, force: true });
}
