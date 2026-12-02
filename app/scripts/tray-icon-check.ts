// O ícone da barra de menus (spec #37008, T37021): Ajustes › Aparência › Barra de menus no hub de verdade, com o
// AppEngine headless, num WebKit headless. Nada aparece na tela de ninguém, e o headless não tem tray: aqui se confere a
// escolha, o salvo (também depois de reabrir) e o desenho de cada opção nas duas barras.
//
//   bun scripts/tray-icon-check.ts [pasta]
//
// Sai na pasta: `barra-de-menus-<língua>-<tema>.png`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { webkit, type Page } from "playwright-core";
import { connect, request } from "./cli";
import { openWindow, type UiContext } from "./ui-page";
import { translate } from "../src/shared/i18n/index.ts";
import { TRAY_ICON_LABEL_KEYS, TRAY_ICONS } from "../src/shared/tray-icons.ts";

const app = resolve(import.meta.dir, "..");
const out = resolve(process.argv[2] ?? join(tmpdir(), "kiwi-T37021-tray-icon"));
mkdirSync(out, { recursive: true });

const GROUP = ".kn-prefs-topic[data-topic=appearance] .kn-prefs-tabpanel[data-tab=menubar] [role=radiogroup]";

async function session(lang: "pt" | "en") {
  const data = mkdtempSync(join(tmpdir(), "kiwi-tray-icon-"));
  writeFileSync(join(data, "settings.json"), JSON.stringify({ version: 1, firstRun: "done", language: lang }));
  const env = { ...process.env, KIWI_FAKE_AGENT: "1", KIWI_SYSTEM_LANG: lang === "en" ? "en-US" : "pt-BR", KIWI_LANGUAGE_CHOICE: "1" };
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
  return { data, ctx, cli, invoke, done: () => rmSync(data, { recursive: true, force: true }) };
}

/** As opções na tela: o nome, se está escolhida e se as duas imagens carregaram. */
async function options(p: Page) {
  return p.locator(`${GROUP} [role=radio]`).evaluateAll((els) =>
    els.map((e) => ({
      icon: (e as HTMLElement).dataset.icon,
      name: e.getAttribute("aria-label"),
      checked: e.getAttribute("aria-checked"),
      images: [...e.querySelectorAll("img")].map((i) => (i as HTMLImageElement).complete && (i as HTMLImageElement).naturalWidth === 36),
    })),
  );
}

const checks: string[] = [];
const browser = await webkit.launch({ headless: true });
try {
  for (const lang of ["pt", "en"] as const) {
    const s = await session(lang);
    try {
      await s.cli(["start", "--no-helper"]);
      assert.equal((await s.invoke("settings.get")).trayIcon, "waves", "o padrão são as ondas");
      for (const theme of ["light", "dark"] as const) {
        const w = await openWindow(browser, s.ctx, { window: "hub", scale: 2, theme, width: 1000, height: 640, motion: false, browser: "webkit", query: { section: "settings", topic: "appearance", tab: "menubar" } });
        try {
          const p = w.page;
          await p.waitForSelector(`${GROUP} [role=radio]`, { timeout: 20000 });
          const tab = await p.locator(".kn-prefs-topic[data-topic=appearance] .kn-prefs-tab[data-tab=menubar]").textContent();
          assert.equal(tab, translate(lang, "settings.tab.menuBar"));
          await p.waitForFunction((sel) => [...document.querySelectorAll<HTMLImageElement>(`${sel} img`)].every((i) => i.complete && i.naturalWidth > 0), GROUP, { timeout: 10000 });
          const want = theme === "light" ? "waves" : "note";
          if (theme === "dark") {
            // Escolher o outro: salvo na hora, e a tela marca ele.
            await p.locator(`${GROUP} [data-icon=note]`).click();
            await p.waitForSelector(`${GROUP} [data-icon=note][aria-checked=true]`, { timeout: 10000 });
            assert.equal((await s.invoke("settings.get")).trayIcon, "note");
          }
          assert.deepEqual(
            await options(p),
            TRAY_ICONS.map((id) => ({ icon: id, name: translate(lang, TRAY_ICON_LABEL_KEYS[id]), checked: String(id === want), images: [true, true] })),
          );
          await Bun.sleep(150);
          await p.screenshot({ path: join(out, `barra-de-menus-${lang}-${theme === "light" ? "claro" : "escuro"}.png`) });
          // ← vai ao ícone de antes na lista pelo teclado, e → volta.
          if (theme === "dark") {
            const before = TRAY_ICONS[TRAY_ICONS.indexOf("note") - 1]!;
            await p.locator(`${GROUP} [data-icon=note]`).focus();
            await p.keyboard.press("ArrowLeft");
            await p.waitForSelector(`${GROUP} [data-icon=${before}][aria-checked=true]`, { timeout: 10000 });
            assert.equal((await s.invoke("settings.get")).trayIcon, before);
            assert.equal(await p.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.icon), before);
            await p.keyboard.press("ArrowRight");
            await p.waitForSelector(`${GROUP} [data-icon=note][aria-checked=true]`, { timeout: 10000 });
          }
          assert.deepEqual(w.report.problems, [], "a página não teve erros");
        } finally {
          await w.close();
        }
      }
      // Reabrir: a escolha fica.
      await s.cli(["stop"]);
      await s.cli(["start", "--no-helper"]);
      assert.equal((await s.invoke("settings.get")).trayIcon, "note", "a escolha fica salva depois de reabrir");
      checks.push(`${lang}: Aparência › ${translate(lang, "settings.tab.menuBar")} lists ${TRAY_ICONS.length} icons on a light and a dark bar; waves by default; a click and ←/→ save trayIcon; it's still there after reopening`);
    } finally {
      await s.cli(["stop"]).catch(() => {});
      s.done();
    }
  }
} finally {
  await browser.close();
}

for (const c of checks) console.log(`ok: ${c}`);
console.log(`prints em ${out}`);
