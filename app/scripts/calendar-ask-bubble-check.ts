// T35285 (spec #34706, ponto 7, decisão do harry #35283): a resposta de um pedido da barra "Peça ao Kiwi" do Calendário
// fica só na barra. O balão do canto não a repete, nem com o mouse no Kiwi. Um pedido do gato (sem `origin`) segue no
// balão, como antes, e não mexe na barra. No hub de verdade, com o headless e o agente falso; nunca abre janela, nem
// liga o mic, nem o agente de verdade. Prints em pt e en.
// Da raiz do app: `bun scripts/calendar-ask-bubble-check.ts [pasta]`. Pegue `kiwi lock bench`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { webkit, type Page } from "playwright-core";
import { ifDark } from "./calendar-dark";
import { connect, request } from "./cli";
import { openWindow, peekKiwi, type UiContext } from "./ui-page";
import { fakeRegistry } from "../src/agent/fake/registry";

const app = resolve(import.meta.dir, "..");
const out = resolve(process.argv[2] ?? join(tmpdir(), "kiwi-T35285-balao"));
mkdirSync(out, { recursive: true });
const pane = '.kn-hub-pane[data-section="calendar"]';
const ASK = `${pane} .kn-cal-ask`;
const BUBBLE = ".kn-bubble-slot:not([data-phase='exit']) .kn-bubble";

/** Os dados de uma língua: o headless, o agente falso pronto e as notas inventadas. */
async function start(lang: "pt" | "en") {
  const data = mkdtempSync(join(tmpdir(), `kiwi-cal-ask-bubble-${lang}-`));
  writeFileSync(join(data, "settings.json"), JSON.stringify({ version: 1, firstRun: "done", language: lang }));
  const registry = fakeRegistry([
    { name: "@agentclientprotocol/claude-agent-acp", version: "0.106.0", files: { "dist/index.js": "" } },
    { name: "zod", version: "4.6.7", files: { "index.js": "" } },
  ]);
  const packages = join(data, "packages.json");
  writeFileSync(packages, JSON.stringify(registry.pinned));
  const env = {
    ...process.env, KIWI_FAKE_AGENT: "1", KIWI_ADAPTER_REGISTRY: registry.url, KIWI_ADAPTER_PACKAGES: packages,
    KIWI_SYSTEM_LANG: lang === "en" ? "en-US" : "pt-BR", KIWI_LANGUAGE_CHOICE: "1",
  };
  const cli = async (args: string[]) => {
    const p = Bun.spawn([process.execPath, join(app, "scripts/cli.ts"), ...args, "--data", data], { cwd: app, stdout: "pipe", stderr: "pipe", env });
    const text = await new Response(p.stdout).text();
    const err = await new Response(p.stderr).text();
    assert.equal(await p.exited, 0, text + err);
  };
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
  const invoke = async (cap: string, args: unknown = {}) => {
    const r = await ctx.send({ cmd: "invoke", cap, args });
    assert.equal(r.ok, true, JSON.stringify(r));
    return r.value as any;
  };
  const stop = async () => {
    await cli(["stop"]).catch(() => {});
    rmSync(data, { recursive: true, force: true });
  };
  try {
    await cli(["start", "--no-helper"]);
    await invoke("agent.enable", { consent: true });
    await invoke("agent.download");
    await invoke("agent.configure", { onboarding: { state: "done" } });
    await invoke("settings.set", { kiwicat: { overlay: false, show: true } });
    for (let n = 0; (await invoke("agent.status")).adapter.phase !== "ready"; n++) { assert.ok(n < 200); await Bun.sleep(100); }
  } catch (e) {
    await stop();
    throw e;
  }
  return { ctx, invoke, stop };
}

/** O texto do balão do canto à vista agora, ou null. */
const bubbleText = (p: Page) => p.evaluate((sel) => document.querySelector(sel)?.textContent ?? null, BUBBLE);

/** Vigia o balão desde já: guarda cada texto que ele mostrou, até o `stop`. */
async function watchBubble(p: Page) {
  await p.evaluate((sel) => {
    const w = window as unknown as { __seen: string[]; __watch: number };
    w.__seen = [];
    w.__watch = window.setInterval(() => {
      const t = document.querySelector(sel)?.textContent;
      if (t && !w.__seen.includes(t)) w.__seen.push(t);
    }, 50);
  }, BUBBLE);
  return () => p.evaluate(() => {
    const w = window as unknown as { __seen: string[]; __watch: number };
    clearInterval(w.__watch);
    return w.__seen;
  });
}

const browser = await webkit.launch({ headless: true });
const checks: string[] = [];
try {
  // O pt no claro e o en no escuro, como os outros roteiros do Calendário (régua 8.2).
  for (const [lang, theme] of [["pt", "light"], ["en", "dark"]] as const) {
    const s = await start(lang);
    try {
      const w = await openWindow(browser, s.ctx, { window: "hub", scale: 2, theme, width: 1300, height: 800, motion: false, browser: "webkit", query: { section: "calendar" } });
      const p = w.page;
      try {
        await p.waitForSelector(`${pane}:not([hidden]) .kn-cal`);
        await p.waitForSelector('.kn-kiwicat[data-ready="true"]');
        await p.waitForSelector(ASK);
        // 1. O pedido pela barra: a resposta debaixo dela, e o balão do canto nunca aparece com ela.
        const pedido = lang === "pt" ? "boa tarde, Kiwi" : "good afternoon, Kiwi";
        const seen = await watchBubble(p);
        const input = p.locator(`${ASK} .kn-cal-ask-input`);
        await input.click();
        await input.fill(pedido);
        await input.press("Enter");
        await p.waitForSelector(`${ASK}[data-phase="done"]`, { timeout: 30_000 });
        const answer = await p.locator(`${ASK} .kn-cal-ask-text`).innerText();
        assert.ok(answer.includes(`Você disse: "${pedido}"`), `${lang}: a barra sem a resposta: ${answer}`);
        // O mouse no Kiwi traz de volta a última resposta do balão: a da barra não pode vir.
        await peekKiwi(p);
        await p.waitForTimeout(1500);
        const during = await seen();
        assert.deepEqual(during.filter((t) => t.includes(pedido)), [], `${lang}: o balão do canto mostrou a resposta da barra: ${JSON.stringify(during)}`);
        assert.equal(await bubbleText(p).then((t) => t?.includes(pedido) ?? false), false, `${lang}: o balão do canto, com o mouse no Kiwi, tem a resposta da barra`);
        await p.screenshot({ path: join(out, `barra-sem-balao-${lang}.png`) });
        checks.push(`${lang}: o pedido pela barra responde nela, e o balão do canto não a mostra (nem com o mouse no Kiwi)`);
        { const dark = await ifDark(p, theme, pane, `${lang}: a barra do Kiwi com a resposta`); if (dark) checks.push(dark); }
        await p.mouse.move(400, 400);
        // 2. O pedido do gato (sem origin): o balão mostra, e a barra fica com a resposta dela.
        const fala = lang === "pt" ? "A Ana confirmou a reunião das 14h." : "Ana confirmed the 2 pm meeting.";
        await s.invoke("agent.ask", { text: `/diga ${fala}` });
        await peekKiwi(p);
        await p.waitForFunction(({ sel, fala }) => document.querySelector(sel)?.textContent?.includes(fala) ?? false, { sel: BUBBLE, fala }, { timeout: 30_000 });
        assert.ok((await p.locator(`${ASK} .kn-cal-ask-text`).innerText()).includes(`Você disse: "${pedido}"`), `${lang}: o pedido do gato mexeu na barra`);
        assert.equal(await p.locator(`${ASK}`).getAttribute("data-phase"), "done", `${lang}: o pedido do gato mudou a fase da barra`);
        await p.screenshot({ path: join(out, `gato-no-balao-${lang}.png`) });
        checks.push(`${lang}: o pedido do gato aparece no balão do canto, e a barra segue com a resposta dela`);
      } finally {
        await w.close();
      }
    } finally {
      await s.stop();
    }
  }
} finally {
  await browser.close();
}
for (const c of checks) console.log(`ok ${c}`);
console.log(`prints em ${out}`);
// O headless e o navegador já fecharam; a conexão do `subscribe` ainda prende o processo.
process.exit(0);
