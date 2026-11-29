// T34758 (a varredura do Calendário, spec #34706): o cartão do item fecha quando o período ou a vista mudam. Antes, ele
// ficava por cima da semana nova, de um item que já não estava na tela. No hub de verdade, com o headless e uma nota
// inventada, em pt (claro) e en (escuro): com o cartão aberto, o J, o deslizar para o lado e o D o fecham.
// Nunca abre janela, nem liga o mic, nem o agente de verdade. Da raiz do app: `bun scripts/calendar-card-period-check.ts`.
// Pegue `kiwi lock bench`.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { webkit, type Page } from "playwright-core";
import { ifDark } from "./calendar-dark";
import { connect, request } from "./cli";
import { openWindow, type UiContext } from "./ui-page";

const app = resolve(import.meta.dir, "..");
const pane = '.kn-hub-pane[data-section="calendar"]';

/** Os dados de uma língua: o headless (com o agente falso, desligado) e as notas inventadas. */
async function start(lang: "pt" | "en") {
  const data = mkdtempSync(join(tmpdir(), `kiwi-cal-card-period-${lang}-`));
  writeFileSync(join(data, "settings.json"), JSON.stringify({ version: 1, firstRun: "done", language: lang }));
  const env = {
    ...process.env, KIWI_FAKE_AGENT: "1", KIWI_SYSTEM_LANG: lang === "en" ? "en-US" : "pt-BR", KIWI_LANGUAGE_CHOICE: "1",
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
    await invoke("notes.create", { folder: "Projeto X", title: "Pendências", content: "# Pendências\n\n- [ ] Revisar o orçamento @ 2026-12-02 10:00-11:00\n" });
  } catch (e) {
    await stop();
    throw e;
  }
  return { ctx, invoke, stop };
}


const title = (p: Page) => p.locator(`${pane} .kn-cal-title`).innerText();
const cards = (p: Page) => p.locator(`${pane} .kn-cal-card`).count();

/** Passa o mouse no item até o cartão aparecer. */
async function openCard(p: Page, where: string) {
  await p.mouse.move(2, 2);
  await p.waitForSelector(`${pane} .kn-cal-card`, { state: "detached", timeout: 5_000 });
  await p.locator(`${pane} .kn-cal-main .kn-cal-item`, { hasText: "Revisar o orçamento" }).first().hover();
  await p.waitForSelector(`${pane} .kn-cal-card`, { timeout: 5_000 }).catch(() => assert.fail(`${where}: o cartão não abriu`));
}

async function step(p: Page, lang: string, theme: "light" | "dark"): Promise<string[]> {
  const where = `${lang}, ${theme}`;
  await p.waitForSelector(`${pane}:not([hidden]) .kn-cal`);
  await p.locator(`${pane} .kn-cal-views [data-view="week"]`).click();
  await p.waitForSelector(`${pane} .kn-cal-main .kn-cal-item`);
  const week = await title(p);
  // O J com o cartão aberto: a semana seguinte, sem o cartão.
  await openCard(p, where);
  // O cartão aberto sobre a Semana, no escuro (régua 8.2).
  const dark = await ifDark(p, theme, pane, `${where}: a Semana com o cartão aberto`);
  await p.keyboard.press("j");
  await p.waitForFunction((t) => document.querySelector(".kn-hub-pane[data-section=calendar] .kn-cal-title")?.textContent !== t, week);
  assert.equal(await cards(p), 0, `${where}: o J trocou a semana, e o cartão ficou`);
  await p.keyboard.press("k");
  assert.equal(await title(p), week, `${where}: o K não voltou`);
  // Deslizar para o lado com o cartão aberto.
  await openCard(p, where);
  for (let i = 0; i < 12; i++) await p.mouse.wheel(30, 0);
  await p.waitForFunction((t) => document.querySelector(".kn-hub-pane[data-section=calendar] .kn-cal-title")?.textContent !== t, week);
  assert.equal(await cards(p), 0, `${where}: o deslizar trocou a semana, e o cartão ficou`);
  await p.waitForTimeout(400);
  await p.keyboard.press("k");
  assert.equal(await title(p), week, `${where}: o K não voltou depois do deslizar`);
  // O D (o Dia) com o cartão aberto.
  await openCard(p, where);
  await p.keyboard.press("d");
  await p.waitForSelector(`${pane} .kn-cal-views [data-view="day"][aria-pressed="true"], ${pane} .kn-cal-time[data-days="1"]`);
  assert.equal(await cards(p), 0, `${where}: o D trocou a vista, e o cartão ficou`);
  return [`${where}: com o cartão aberto, o J, o deslizar e o D trocam o período ou a vista e fecham o cartão`, ...(dark ? [dark] : [])];
}

const browser = await webkit.launch({ headless: true });
const checks: string[] = [];
try {
  for (const [lang, theme] of [["pt", "light"], ["en", "dark"]] as const) {
    const s = await start(lang);
    try {
      const w = await openWindow(browser, s.ctx, { window: "hub", scale: 1, theme, width: 1300, height: 820, motion: false, browser: "webkit", query: { section: "calendar", day: "2026-12-02" } });
      try {
        checks.push(...(await step(w.page, lang, theme)));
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
// O headless e o navegador já fecharam; a conexão do `subscribe` ainda prende o processo.
process.exit(0);
