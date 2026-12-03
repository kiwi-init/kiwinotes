// "Abrir .md no Kiwi Notes" (spec #1141 B, T1338): a linha de Ajustes › Geral › Arquivos em cada estado do app padrão
// de Markdown, no hub de verdade com o AppEngine headless, num WebKit headless. O macOS é sempre o falso do headless
// (`KIWI_FAKE_MD_DEFAULT`): nada muda o app padrão do Mac, nada aparece na tela de ninguém.
//
//   bun scripts/md-default-check.ts [pasta]      (ONLY=off,finder,on,unavailable,fail para só alguns)
//
// Sai na pasta: `md-default-<estado>-<língua>.png` (desligado, ligado depois do clique, desabilitado no build de dev).
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { webkit, type Browser, type Page } from "playwright-core";
import { connect, request } from "./cli";
import { openWindow, type UiContext } from "./ui-page";
import { translate, type TextKey } from "../src/shared/i18n/index.ts";

const app = resolve(import.meta.dir, "..");
const out = resolve(process.argv[2] ?? join(tmpdir(), "kiwi-T1338-md-default"));
mkdirSync(out, { recursive: true });
const only = process.env.ONLY?.split(",").filter(Boolean);

type Lang = "pt" | "en";
const ROW = ".kn-prefs-topic[data-topic=general] .kn-prefs-tabpanel[data-tab=files]";
const SWITCH = `${ROW} .kn-row [role=switch]`;

async function withHeadless(fake: string | null, lang: Lang, browser: Browser, run: (p: Page, invoke: (cap: string, args?: unknown) => Promise<any>, clicks: () => string[], data: string) => Promise<void>) {
  const data = mkdtempSync(join(tmpdir(), "kiwi-md-default-"));
  writeFileSync(join(data, "settings.json"), JSON.stringify({ version: 1, firstRun: "done", language: lang }));
  const env: Record<string, string | undefined> = { ...process.env, KIWI_FAKE_AGENT: "1", KIWI_SYSTEM_LANG: lang === "en" ? "en-US" : "pt-BR", KIWI_LANGUAGE_CHOICE: "1" };
  if (fake) env.KIWI_FAKE_MD_DEFAULT = fake;
  else delete env.KIWI_FAKE_MD_DEFAULT;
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
    const w = await openWindow(browser, ctx, { window: "hub", scale: 2, theme: "light", width: 1000, height: 640, motion: false, browser: "webkit", query: { section: "settings", topic: "general", tab: "files" } });
    try {
      await w.page.waitForSelector(`${ROW}:not([hidden]) .kn-row [role=switch]`, { timeout: 20000 });
      await run(w.page, invoke, () => fakeClicks(data), data);
      assert.deepEqual(w.report.problems, [], "a página não teve erros");
    } finally {
      await w.close();
    }
  } finally {
    await cli(["stop"]).catch(() => {});
    rmSync(data, { recursive: true, force: true });
  }
}

async function row(p: Page) {
  return p.evaluate((sel) => {
    const r = document.querySelector(`${sel} .kn-row`)!;
    const sw = r.querySelector<HTMLButtonElement>("[role=switch]")!;
    return {
      section: document.querySelector(`${sel} .kn-section-title`)?.textContent ?? null,
      label: r.querySelector(".kn-row-label")?.textContent ?? null,
      hint: r.querySelector(".kn-row-hint")?.textContent ?? null,
      checked: sw.getAttribute("aria-checked"),
      disabled: sw.disabled,
    };
  }, ROW);
}

/** As linhas do falso no headless.log: cada troca que teria ido ao macOS. */
function fakeClicks(data: string): string[] {
  const file = join(data, "headless.log");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => (JSON.parse(l) as { log: string }).log)
    .filter((l) => l.startsWith("[headless] md default:"));
}

async function waitChecked(p: Page, value: "true" | "false") {
  await p.waitForSelector(`${SWITCH}[aria-checked=${value}]:not([disabled])`, { timeout: 10000 });
}

const checks: string[] = [];
const browser = await webkit.launch({ headless: true });
const step = (name: string) => !only || only.includes(name);
try {
  for (const lang of ["pt", "en"] as const) {
    const tr = (k: TextKey, vars?: Record<string, string>) => translate(lang, k, vars);
    const base = { section: tr("settings.mdDefault.section"), label: tr("settings.mdDefault.label") };
    const offHint = `${tr("settings.mdDefault.hint")} ${tr("settings.mdDefault.current", { app: "Editor Exemplo" })}`;

    // 1. Desligado (o falso de sempre: outro app abre .md): a dica diz qual; o clique liga, o outro desliga, e o app de
    //    antes volta. Cada troca chega ao falso, e o md-default.json guarda o app de antes.
    if (step("off")) {
      await withHeadless(null, lang, browser, async (p, invoke, clicks, data) => {
        const names = await p.locator(".kn-prefs-topic[data-topic=general] .kn-prefs-tab").allTextContents();
        assert.deepEqual(names, [tr("settings.tab.language"), tr("settings.tab.startup"), tr("settings.tab.files")], "as abas do Geral");
        assert.deepEqual(await row(p), { ...base, hint: offHint, checked: "false", disabled: false });
        await Bun.sleep(150);
        await p.screenshot({ path: join(out, `md-default-desligado-${lang}.png`) });
        await p.locator(SWITCH).click();
        await waitChecked(p, "true");
        assert.deepEqual(await invoke("app.mdDefault"), { state: "on", current: null });
        assert.deepEqual(await row(p), { ...base, hint: tr("settings.mdDefault.on"), checked: "true", disabled: false });
        assert.deepEqual(JSON.parse(readFileSync(join(data, "md-default.json"), "utf8")), { previous: "com.exemplo.editor" });
        await Bun.sleep(150);
        await p.screenshot({ path: join(out, `md-default-ligado-${lang}.png`) });
        await p.locator(SWITCH).click();
        await waitChecked(p, "false");
        assert.deepEqual(await invoke("app.mdDefault"), { state: "off", current: "Editor Exemplo" });
        assert.equal((await row(p)).hint, offHint);
        assert.deepEqual(clicks(), ["[headless] md default: set com.exemplo.kiwinotes (fake, nothing changed)", "[headless] md default: set com.exemplo.editor (fake, nothing changed)"]);
      });
      checks.push(`${lang}: Geral › Arquivos shows the row off with today's app; a click makes the Kiwi the default (the previous app saved), another gives .md back to it`);
    }

    // 1b. A troca feita fora da tela (a pessoa no Finder; aqui, um invoke): a janela volta ao foco e a linha relê o
    //     macOS, nos dois sentidos (revisão do T1338).
    if (step("finder")) {
      await withHeadless(null, lang, browser, async (p, invoke) => {
        const hintIs = (text: string) =>
          p.waitForFunction(([sel, t]) => document.querySelector(`${sel} .kn-row-hint`)?.textContent === t, [ROW, text] as const, { timeout: 10000 });
        assert.deepEqual(await row(p), { ...base, hint: offHint, checked: "false", disabled: false });
        assert.deepEqual(await invoke("app.setMdDefault", { on: true }), { state: "on", current: null });
        await Bun.sleep(300);
        assert.equal((await row(p)).checked, "false", "sem o foco, a linha ainda não releu");
        await p.evaluate(() => window.dispatchEvent(new Event("focus")));
        await waitChecked(p, "true");
        await hintIs(tr("settings.mdDefault.on"));
        assert.deepEqual(await invoke("app.setMdDefault", { on: false }), { state: "off", current: "Editor Exemplo" });
        await p.evaluate(() => window.dispatchEvent(new Event("focus")));
        await waitChecked(p, "false");
        await hintIs(offHint);
        assert.deepEqual(await row(p), { ...base, hint: offHint, checked: "false", disabled: false });
      });
      checks.push(`${lang}: a change made outside the screen shows up when the window gets focus again, both ways`);
    }

    // 2. Já ligado: a linha abre ligada.
    if (step("on")) {
      await withHeadless("on", lang, browser, async (p) => {
        assert.deepEqual(await row(p), { ...base, hint: tr("settings.mdDefault.on"), checked: "true", disabled: false });
      });
      checks.push(`${lang}: already the default, the row opens on`);
    }

    // 3. O build de dev e as worktrees (D4): desligado e travado, com o motivo; nada chega ao falso.
    if (step("unavailable")) {
      await withHeadless("unavailable", lang, browser, async (p, _invoke, clicks) => {
        assert.deepEqual(await row(p), { ...base, hint: tr("settings.mdDefault.unavailable"), checked: "false", disabled: true });
        await Bun.sleep(150);
        await p.screenshot({ path: join(out, `md-default-desabilitado-${lang}.png`) });
        assert.deepEqual(clicks(), []);
      });
      checks.push(`${lang}: a build that doesn't declare Markdown shows the switch off and disabled, with the reason`);
    }

    // 4. O macOS recusou: "Não deu para salvar", e o interruptor volta a desligado.
    if (step("fail")) {
      await withHeadless("fail", lang, browser, async (p, invoke) => {
        await p.locator(SWITCH).click();
        await p.waitForFunction(([sel, text]) => document.querySelector(`${sel} .kn-row-hint`)?.textContent === text, [ROW, tr("common.saveFailed")] as const, { timeout: 10000 });
        await waitChecked(p, "false");
        assert.deepEqual(await invoke("app.mdDefault"), { state: "off", current: "Editor Exemplo" });
      });
      checks.push(`${lang}: when macOS refuses, the hint says the save failed and the switch stays off`);
    }
  }
} finally {
  await browser.close();
}

for (const c of checks) console.log(`ok: ${c}`);
console.log(`prints em ${out}`);
