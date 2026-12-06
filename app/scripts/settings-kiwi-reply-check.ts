// "Quando você chama pela ilha" em Agente › Kiwi (spec #4418, parte 3, T4426, harry #4413). No hub de verdade, com o
// AppEngine headless, num WebKit headless. Nada na tela de ninguém.
//
//   bun scripts/settings-kiwi-reply-check.ts [pasta]
//
// Confere: a linha fica logo abaixo de "Posição e tamanho do Kiwi", com o nome e o texto novos em pt e en; o valor já
// guardado vale (sem migração); trocar grava `island.kiwi`; com a ilha desligada, a linha fica desligada, com o motivo, e
// volta quando a ilha liga; a seção da ilha não tem mais a escolha, só o link, que abre a aba e destaca a linha.
// Sai na pasta: `kiwi-pt.png`, `kiwi-desligada-pt.png`, `ilha-link-pt.png` e `kiwi-en.png`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { webkit, type Page } from "playwright-core";
import { connect, request } from "./cli";
import { openWindow, type UiContext } from "./ui-page";
import { translate } from "../src/shared/i18n/index.ts";

const app = resolve(import.meta.dir, "..");
const out = resolve(process.argv[2] ?? join(tmpdir(), "kiwi-T4426-kiwi-reply"));
mkdirSync(out, { recursive: true });
const data = mkdtempSync(join(tmpdir(), "kiwi-reply-"));
async function cli(args: string[]) {
  const p = Bun.spawn([process.execPath, join(app, "scripts/cli.ts"), ...args, "--data", data], { cwd: app, stdout: "pipe", stderr: "pipe" });
  const text = await new Response(p.stdout).text();
  assert.equal(await p.exited, 0, text + (await new Response(p.stderr).text()));
}
const ctx: UiContext = {
  data,
  send: async (msg) => {
    const r = await request(data, msg);
    assert.ok(r);
    return r;
  },
  subscribe: async (topics, onMsg) => {
    const c = await connect(data, (line) => {
      if (!("id" in line)) onMsg(line);
    });
    assert.ok(c);
    c.write({ id: 0, cmd: "subscribe", topics, follow: true, backlog: false });
    return () => c.close();
  },
};
type Island = { on: boolean; kiwi?: string };
async function set(args: Record<string, unknown>) {
  const r = (await ctx.send({ cmd: "invoke", cap: "settings.set", args } as never)) as { ok?: boolean };
  assert.equal(r.ok, true, JSON.stringify(r));
}
async function island(): Promise<Island> {
  const r = (await ctx.send({ cmd: "invoke", cap: "settings.get", args: {} } as never)) as { value?: { island?: Island } };
  assert.ok(r.value?.island, "o engine manda a ilha");
  return r.value.island;
}

const kiwiTab = '.kn-prefs-topic[data-topic=agent] .kn-prefs-tabpanel[data-tab=kiwi]';
const islandTab = '.kn-prefs-topic[data-topic=appearance] .kn-prefs-tabpanel[data-tab=island]';
const rowOf = (p: Page, scope: string, label: string) => p.locator(`${scope} .kn-row:has(> .kn-row-text > .kn-row-label:text-is("${label}"))`);
async function untilFn(p: Page, fn: () => Promise<boolean>, what: string) {
  for (let i = 0; i < 100; i++) {
    if (await fn()) return;
    await p.waitForTimeout(50);
  }
  throw new Error(`esperei: ${what}`);
}

const checks: string[] = [];
const problems: string[] = [];
await cli(["start", "--no-helper"]);
const browser = await webkit.launch({ headless: true });
try {
  // O valor guardado antes desta mudança (a escolha que morava na seção da ilha): o "Saindo dela".
  await set({ island: { kiwi: "cat" } });
  assert.equal((await island()).kiwi, "cat");

  const w = await openWindow(browser, ctx, { window: "hub", scale: 2, theme: "light", width: 1100, height: 900, motion: false, browser: "webkit", query: { section: "settings", topic: "agent", tab: "kiwi" } });
  const p = w.page;
  const label = translate("pt", "island.kiwi.label");
  const row = rowOf(p, kiwiTab, label);
  await row.waitFor({ state: "visible", timeout: 15000 });

  // 1. Logo abaixo de "Posição e tamanho do Kiwi", com o texto novo.
  const before = await row.evaluate((e) => e.previousElementSibling?.querySelector(".kn-row-label")?.textContent ?? null);
  assert.equal(before, translate("pt", "agent.cat.place"), "a linha de cima é a da posição e do tamanho");
  assert.equal(label, "Quando você chama pela ilha");
  assert.equal(await row.locator(".kn-row-hint").textContent(), translate("pt", "island.kiwi.hint"));
  checks.push(`Agente › Kiwi: "${label}" sits right below "${translate("pt", "agent.cat.place")}", with the new hint`);

  // 2. O valor guardado vale, e trocar grava `island.kiwi`.
  const grow = row.getByRole("radio", { name: translate("pt", "island.kiwi.grow") });
  const cat = row.getByRole("radio", { name: translate("pt", "island.kiwi.cat") });
  assert.equal(await cat.getAttribute("aria-checked"), "true", "o valor guardado (Saindo dela) vale");
  await p.waitForTimeout(300);
  await row.screenshot({ path: join(out, "kiwi-pt.png") });
  await grow.click();
  await untilFn(p, async () => (await island()).kiwi === "grow", "island.kiwi = grow");
  assert.equal(await grow.getAttribute("aria-checked"), "true");
  checks.push("the saved value (cat) shows checked with no migration, and a click saves island.kiwi = grow");

  // 3. A ilha desligada: a linha fica, desligada, com o motivo; ligada de novo, volta.
  await set({ island: { on: false } });
  const group = row.getByRole("radiogroup");
  await untilFn(p, async () => (await group.getAttribute("aria-disabled")) === "true", "a linha desligada");
  assert.equal(await row.locator(".kn-row-hint").textContent(), translate("pt", "island.kiwi.offHint"));
  assert.ok(await cat.isDisabled(), "as opções não mudam com a ilha desligada");
  await cat.click({ force: true });
  await p.waitForTimeout(300);
  assert.equal((await island()).kiwi, "grow", "o clique numa opção desligada não grava");
  await row.screenshot({ path: join(out, "kiwi-desligada-pt.png") });
  await set({ island: { on: true } });
  await untilFn(p, async () => (await group.getAttribute("aria-disabled")) === null, "a linha ligada de novo");
  assert.equal(await row.locator(".kn-row-hint").textContent(), translate("pt", "island.kiwi.hint"));
  checks.push("with the island off the row is disabled with the reason (and a click saves nothing); turning the island on brings it back");

  // 4. A seção da ilha: sem a escolha, só o link, que abre Agente › Kiwi (vindo de outra aba dele) e destaca a linha.
  await p.locator('.kn-prefs-topic[data-topic=agent] .kn-prefs-tab[data-tab=general]').click();
  await p.locator(".kn-prefs-item[data-topic=appearance]").click();
  await p.locator('.kn-prefs-topic[data-topic=appearance] .kn-prefs-tab[data-tab=island]').click();
  const moved = rowOf(p, islandTab, translate("pt", "island.kiwi.moved.label"));
  await moved.waitFor({ state: "visible", timeout: 15000 });
  assert.equal(await p.locator(`${islandTab} [role=radio]:text-is("${translate("pt", "island.kiwi.grow")}")`).count(), 0, "a escolha saiu da seção da ilha");
  assert.equal(await moved.locator(".kn-row-hint").textContent(), translate("pt", "island.kiwi.moved.hint"));
  await p.waitForTimeout(300);
  await p.locator(`${islandTab} .kn-section`).first().screenshot({ path: join(out, "ilha-link-pt.png") });
  await moved.getByRole("button", { name: translate("pt", "island.kiwi.moved.open") }).click();
  await p.waitForSelector(`.kn-prefs-topic[data-topic=agent]:not([hidden]) .kn-prefs-tab[data-tab=kiwi][aria-selected=true]`, { timeout: 15000 });
  await untilFn(p, async () => (await row.getAttribute("data-flash")) === "true", "a linha destacada");
  checks.push("Aparência › Ilha has no choice anymore, only the link row, and its button opens Agente › Kiwi and flashes the row");
  problems.push(...w.report.problems);
  await w.close();

  // 5. Em inglês, o nome e o texto novos.
  await set({ language: "en" });
  const e = await openWindow(browser, ctx, { window: "hub", scale: 2, theme: "dark", width: 1100, height: 900, motion: false, browser: "webkit", query: { section: "settings", topic: "agent", tab: "kiwi" } });
  const en = rowOf(e.page, kiwiTab, translate("en", "island.kiwi.label"));
  await en.waitFor({ state: "visible", timeout: 15000 });
  assert.equal(translate("en", "island.kiwi.label"), "When you call from the island");
  assert.equal(await en.locator(".kn-row-hint").textContent(), translate("en", "island.kiwi.hint"));
  await e.page.waitForTimeout(300);
  await en.screenshot({ path: join(out, "kiwi-en.png") });
  problems.push(...e.report.problems);
  await e.close();
  checks.push(`en: "${translate("en", "island.kiwi.label")}" with its hint`);
} finally {
  await browser.close();
  await cli(["stop"]).catch(() => {});
  rmSync(data, { recursive: true, force: true });
}

assert.deepEqual(problems, [], "a página não teve erros");
for (const c of checks) console.log(`ok: ${c}`);
console.log(`prints em ${out}`);
