// "Abrir ao iniciar a sessão" (issue #3, T36876): a linha de Ajustes › Geral › Ao iniciar em cada estado do item de
// início, no hub de verdade com o AppEngine headless, num WebKit headless. O item é sempre o falso do headless
// (`KIWI_FAKE_LOGIN_ITEM`): nada registra um item de início no Mac, nada aparece na tela de ninguém.
//
//   bun scripts/login-item-check.ts [pasta]
//
// Sai na pasta: `login-item-<estado>-<língua>.png`, e o `login-item-ligado-pt.png` depois do clique.
//
// "Abrir sem janela" (issue #550, T37363), a 2ª linha da seção: o clique liga e desliga o `startWithoutWindow` no
// settings.json da pasta do headless (o app só lê ao subir; nada abre nem fecha aqui). Sai o `sem-janela-<língua>.png`.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { webkit, type Browser, type Page } from "playwright-core";
import { connect, request } from "./cli";
import { openWindow, type UiContext } from "./ui-page";
import { translate, type TextKey } from "../src/shared/i18n/index.ts";

const app = resolve(import.meta.dir, "..");
const out = resolve(process.argv[2] ?? join(tmpdir(), "kiwi-T36876-login-item"));
mkdirSync(out, { recursive: true });
const only = process.env.ONLY?.split(",").filter(Boolean);

type Lang = "pt" | "en";
const ROW = ".kn-prefs-topic[data-topic=general] .kn-prefs-tabpanel[data-tab=startup]";

async function withHeadless(fake: string | null, lang: Lang, browser: Browser, run: (p: Page, invoke: (cap: string, args?: unknown) => Promise<any>, clicks: () => string[], saved: () => Record<string, unknown>) => Promise<void>) {
  const data = mkdtempSync(join(tmpdir(), "kiwi-login-item-"));
  writeFileSync(join(data, "settings.json"), JSON.stringify({ version: 1, firstRun: "done", language: lang }));
  const env: Record<string, string | undefined> = { ...process.env, KIWI_FAKE_AGENT: "1", KIWI_SYSTEM_LANG: lang === "en" ? "en-US" : "pt-BR", KIWI_LANGUAGE_CHOICE: "1" };
  if (fake) env.KIWI_FAKE_LOGIN_ITEM = fake;
  else delete env.KIWI_FAKE_LOGIN_ITEM;
  const cli = async (args: string[]) => {
    const p = Bun.spawn([process.execPath, join(app, "scripts/cli.ts"), ...args, "--data", data], { cwd: app, stdout: "pipe", stderr: "pipe", env });
    const text = await new Response(p.stdout).text();
    assert.equal(await p.exited, 0, text + (await new Response(p.stderr).text()));
  };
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
  const invoke = async (cap: string, args: unknown = {}) => {
    const r = await ctx.send({ cmd: "invoke", cap, args });
    assert.equal(r.ok, true, JSON.stringify(r));
    return r.value as any;
  };
  await cli(["start", "--no-helper"]);
  try {
    const w = await openWindow(browser, ctx, { window: "hub", scale: 2, theme: "light", width: 1000, height: 640, motion: false, browser: "webkit", query: { section: "settings", topic: "general", tab: "startup" } });
    try {
      // O interruptor, ou o botão quando o macOS espera a permissão.
      await w.page.waitForSelector(`${ROW}:not([hidden]) .kn-row :is([role=switch], .kn-button)`, { timeout: 20000 });
      await run(w.page, invoke, () => fakeClicks(data), () => JSON.parse(readFileSync(join(data, "settings.json"), "utf8")));
      assert.deepEqual(w.report.problems, [], "a página não teve erros");
    } finally {
      await w.close();
    }
  } finally {
    await cli(["stop"]).catch(() => {});
    rmSync(data, { recursive: true, force: true });
  }
}

async function row(p: Page, n = 0) {
  return p.evaluate(([sel, n]) => {
    const r = document.querySelectorAll(`${sel} .kn-row`)[n]!;
    const sw = r.querySelector<HTMLButtonElement>("[role=switch]");
    const button = r.querySelector<HTMLButtonElement>(".kn-button");
    return {
      section: document.querySelector(`${sel} .kn-section-title`)?.textContent ?? null,
      label: r.querySelector(".kn-row-label")?.textContent ?? null,
      hint: r.querySelector(".kn-row-hint")?.textContent ?? null,
      checked: sw ? sw.getAttribute("aria-checked") : null,
      disabled: sw ? sw.disabled : null,
      button: button?.textContent ?? null,
    };
  }, [ROW, n] as const);
}

/** A 2ª linha, "Abrir sem janela" (T37363). */
const QUIET = `${ROW} .kn-row:nth-child(2) [role=switch]`;
/** A 1ª linha, o item de início: a seção tem dois interruptores desde o T37363. */
const LOGIN = `${ROW} .kn-row:nth-child(1)`;

/** As linhas do falso no headless.log: cada clique que teria ido ao macOS. */
function fakeClicks(data: string): string[] {
  const file = join(data, "headless.log");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => (JSON.parse(l) as { log: string }).log)
    .filter((l) => l.startsWith("[headless] login item:"));
}

async function waitChecked(p: Page, value: "true" | "false") {
  await p.waitForSelector(`${LOGIN} [role=switch][aria-checked=${value}]:not([disabled])`, { timeout: 10000 });
}

async function waitFor(ok: () => boolean, what: string, ms = 10000) {
  const until = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > until) throw new Error(`timeout: ${what}`);
    await Bun.sleep(100);
  }
}

const checks: string[] = [];
const browser = await webkit.launch({ headless: true });
const step = (name: string) => !only || only.includes(name);
try {
  for (const lang of ["pt", "en"] as const) {
    const tr = (k: TextKey) => translate(lang, k);

    // 1. Desligado (o falso de sempre do headless): o interruptor liga e desliga, e o engine diz o mesmo.
    if (step("off")) {
      await withHeadless(null, lang, browser, async (p, invoke, clicks) => {
        const names = await p.locator(".kn-prefs-topic[data-topic=general] .kn-prefs-tab").allTextContents();
        assert.deepEqual(names, [tr("settings.tab.language"), tr("settings.tab.startup"), tr("settings.tab.files")], "as abas do Geral");
        assert.deepEqual(await row(p), { section: tr("settings.loginItem.section"), label: tr("settings.loginItem.label"), hint: tr("settings.loginItem.hint"), checked: "false", disabled: false, button: null });
        await Bun.sleep(150);
        await p.screenshot({ path: join(out, `login-item-desligado-${lang}.png`) });
        await p.locator(`${LOGIN} [role=switch]`).click();
        await waitChecked(p, "true");
        assert.deepEqual(await invoke("app.loginItem"), { state: "on" });
        assert.equal((await row(p)).hint, tr("settings.loginItem.hint"));
        await Bun.sleep(150);
        await p.screenshot({ path: join(out, `login-item-ligado-${lang}.png`) });
        await p.locator(`${LOGIN} [role=switch]`).click();
        await waitChecked(p, "false");
        assert.deepEqual(await invoke("app.loginItem"), { state: "off" });
        assert.deepEqual(clicks(), ["[headless] login item: set true (fake, nothing registered)", "[headless] login item: set false (fake, nothing registered)"]);
      });
      checks.push(`${lang}: Geral › Ao iniciar shows the row off; a click turns it on (app.loginItem = on), another turns it off`);
    }

    // 1b. "Abrir sem janela" (T37363): abaixo do item de início, desligada; o clique guarda no settings.json e não mexe
    //     no item de início do macOS.
    if (step("quiet")) {
      await withHeadless(null, lang, browser, async (p, invoke, clicks, saved) => {
        const quietRow = { section: tr("settings.loginItem.section"), label: tr("settings.startWithoutWindow.label"), hint: tr("settings.startWithoutWindow.hint"), checked: "false", disabled: false, button: null };
        await p.waitForSelector(QUIET, { timeout: 10000 });
        assert.equal(await p.locator(`${ROW} .kn-row`).count(), 2, "as duas linhas de Ao iniciar");
        assert.equal((await row(p, 0)).label, tr("settings.loginItem.label"), "o item de início vem primeiro");
        assert.deepEqual(await row(p, 1), quietRow);
        assert.notEqual(saved().startWithoutWindow, true);
        await p.locator(QUIET).click();
        await p.waitForSelector(`${QUIET}[aria-checked=true]:not([disabled])`, { timeout: 10000 });
        assert.equal(saved().startWithoutWindow, true, "o settings.json guardou o ajuste");
        assert.equal((await invoke("settings.get")).startWithoutWindow, true);
        assert.deepEqual(await row(p, 1), { ...quietRow, checked: "true" });
        assert.deepEqual(await invoke("app.loginItem"), { state: "off" }, "o item de início não mudou");
        assert.deepEqual(clicks(), []);
        await Bun.sleep(150);
        await p.screenshot({ path: join(out, `sem-janela-${lang}.png`) });
        await p.locator(QUIET).click();
        await p.waitForSelector(`${QUIET}[aria-checked=false]:not([disabled])`, { timeout: 10000 });
        assert.equal(saved().startWithoutWindow, false);
      });
      checks.push(`${lang}: "Abrir sem janela" sits below the login item, off; a click saves startWithoutWindow = true in settings.json (the login item stays off), another saves false`);
    }

    // 2. Já ligado: a linha abre ligada.
    if (step("on")) {
      await withHeadless("on", lang, browser, async (p) => {
        assert.deepEqual(await row(p), { section: tr("settings.loginItem.section"), label: tr("settings.loginItem.label"), hint: tr("settings.loginItem.hint"), checked: "true", disabled: false, button: null });
      });
      checks.push(`${lang}: already on, the row opens on`);
    }

    // 3. O macOS espera a permissão: a dica sem caminho, e o botão no lugar do interruptor. O clique chega ao falso (o
    //    headless.log), e o foco da janela relê o estado.
    if (step("needsApproval")) {
      await withHeadless("needsApproval", lang, browser, async (p, invoke, clicks) => {
        assert.deepEqual(await row(p), { section: tr("settings.loginItem.section"), label: tr("settings.loginItem.label"), hint: tr("settings.loginItem.needsApproval"), checked: null, disabled: null, button: tr("settings.loginItem.openSettings") });
        await Bun.sleep(150);
        await p.screenshot({ path: join(out, `login-item-permissao-${lang}.png`) });
        assert.deepEqual(clicks(), []);
        await p.locator(`${LOGIN} .kn-button`).click();
        await waitFor(() => clicks().length === 1, "o clique no botão chega ao falso");
        assert.deepEqual(clicks(), ["[headless] login item: open System Settings (fake, nothing opened)"]);
        assert.equal((await row(p)).hint, tr("settings.loginItem.needsApproval"));
        // A pessoa resolve nos Ajustes do Sistema (aqui, o falso passa a `off`); o foco da janela relê.
        assert.deepEqual(await invoke("app.setLoginItem", { on: false }), { state: "off" });
        await p.evaluate(() => window.dispatchEvent(new Event("focus")));
        await p.waitForFunction(([sel, text]) => document.querySelector(`${sel} .kn-row-hint`)?.textContent === text, [ROW, tr("settings.loginItem.hint")] as const, { timeout: 10000 });
        assert.deepEqual(await row(p), { section: tr("settings.loginItem.section"), label: tr("settings.loginItem.label"), hint: tr("settings.loginItem.hint"), checked: "false", disabled: false, button: null });
      });
      checks.push(`${lang}: waiting for approval, the hint has no System Settings path and a button takes the switch's place; its click reaches the fake once (nothing opens); the window's focus re-reads the state`);
    }

    // 4. Fora do app de verdade: o interruptor desligado e travado, com o motivo.
    if (step("unavailable")) {
      await withHeadless("unavailable", lang, browser, async (p) => {
        assert.deepEqual(await row(p), { section: tr("settings.loginItem.section"), label: tr("settings.loginItem.label"), hint: tr("settings.loginItem.unavailable"), checked: "false", disabled: true, button: null });
        await Bun.sleep(150);
        await p.screenshot({ path: join(out, `login-item-indisponivel-${lang}.png`) });
      });
      checks.push(`${lang}: unavailable, the switch is off and disabled, with the reason`);
    }

    // 5. O macOS recusou: "Não deu para salvar", e o interruptor volta a desligado.
    if (step("fail")) {
      await withHeadless("fail", lang, browser, async (p, invoke) => {
        await p.locator(`${LOGIN} [role=switch]`).click();
        await p.waitForFunction(([sel, text]) => document.querySelector(`${sel} .kn-row-hint`)?.textContent === text, [ROW, tr("common.saveFailed")] as const, { timeout: 10000 });
        await waitChecked(p, "false");
        assert.deepEqual(await invoke("app.loginItem"), { state: "off" });
      });
      checks.push(`${lang}: when macOS refuses, the hint says the save failed and the switch stays off`);
    }
  }
} finally {
  await browser.close();
}

for (const c of checks) console.log(`ok: ${c}`);
console.log(`prints em ${out}`);
