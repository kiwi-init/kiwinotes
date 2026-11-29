// T34758 (a varredura do Calendário, spec #34706): o ⌘+, o ⌘− e o ⌘0 de um arquivo aberto nas Notas só valem com ele à
// vista. No hub, as Notas ficam montadas e escondidas quando outra aba está na frente, e o ⌘+ no Mês do Calendário mudava
// o zoom da nota que ninguém via. No hub de verdade, com o headless e uma nota inventada, em pt e en:
// - nas Notas, o ⌘+ muda o zoom da nota (o zoom funciona);
// - no Mês do Calendário, o ⌘+ não muda o zoom da nota escondida;
// - na Semana, o ⌘+ muda a altura da hora (T34768), e a nota segue igual.
// Nunca abre janela, nem liga o mic, nem o agente de verdade. Da raiz do app: `bun scripts/hub-zoom-hidden-check.ts`.
// Pegue `kiwi lock bench`.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { webkit } from "playwright-core";
import { connect, request } from "./cli";
import { openWindow, type UiContext } from "./ui-page";

const app = resolve(import.meta.dir, "..");
const pane = '.kn-hub-pane[data-section="calendar"]';
const NAV = { pt: { cal: "Calendário", notes: "Notas" }, en: { cal: "Calendar", notes: "Notes" } } as const;

/** Os dados de uma língua: o headless (com o agente falso, desligado) e as notas inventadas. */
async function start(lang: "pt" | "en") {
  const data = mkdtempSync(join(tmpdir(), `kiwi-zoom-hidden-${lang}-`));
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
    const d = new Date();
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const at14 = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 14).toISOString();
    await invoke("notes.create", { folder: "Projeto X", title: "Pendências", content: `# Pendências\n\n- [ ] Revisar o orçamento @ ${day} 10:00\n- [ ] Escolher o fornecedor\n` });
    await invoke("notes.create", { folder: "Reuniões", title: "Revisão do Projeto X", content: `---\ntype: meeting\ndate: "${day}"\nstart: "${at14}"\nduration: 1800\nparticipants: [Ana, Bruno]\n---\n\nPauta: o orçamento e a data da entrega.\n` });
  } catch (e) {
    await stop();
    throw e;
  }
  return { ctx, invoke, stop };
}

async function step(lang: "pt" | "en", browser: Awaited<ReturnType<typeof webkit.launch>>) {
  const s = await start(lang);
  try {
    const w = await openWindow(browser, s.ctx, { window: "hub", scale: 1, theme: "light", width: 1300, height: 800, motion: false, browser: "webkit", query: { section: "notes", note: "Projeto X/Pendências.md" } });
    const p = w.page;
    try {
      const notes = '.kn-hub-pane[data-section="notes"]';
      const zoom = () => p.evaluate(() => Number(document.querySelector<HTMLElement>(".kn-page")!.style.zoom || "1"));
      const tab = (name: string) => p.getByRole("tab", { name }).or(p.getByRole("button", { name })).first();
      await p.waitForSelector(`${notes}:not([hidden]) .kn-page`);
      // Com a nota à vista, o ⌘+ muda o zoom dela; o ⌘0 volta.
      await p.keyboard.press("Meta+Equal");
      assert.ok((await zoom()) > 1, `${lang}: o ⌘+ nas Notas não mudou o zoom da nota`);
      await p.keyboard.press("Meta+0");
      assert.equal(await zoom(), 1, `${lang}: o ⌘0 nas Notas não voltou o zoom`);
      // No Mês do Calendário, a nota está escondida: o ⌘+ não a muda.
      await tab(NAV[lang].cal).click();
      await p.waitForSelector(`${pane}:not([hidden]) .kn-cal`);
      await p.locator(`${pane} .kn-cal-views [data-view="month"]`).click();
      await p.keyboard.press("Meta+Equal");
      await p.keyboard.press("Meta+Equal");
      assert.equal(await zoom(), 1, `${lang}: o ⌘+ no Mês do Calendário mudou o zoom da nota escondida`);
      // Na Semana, o ⌘+ é do Calendário (a altura da hora), e a nota segue igual.
      await p.locator(`${pane} .kn-cal-views [data-view="week"]`).click();
      const hour = () => p.evaluate((sel) => document.querySelector(`${sel} .kn-cal-hours`)!.getBoundingClientRect().height / 24, pane);
      const before = await hour();
      await p.keyboard.press("Meta+Equal");
      assert.ok((await hour()) > before, `${lang}: o ⌘+ na Semana não mudou a altura da hora`);
      await p.keyboard.press("Meta+0");
      assert.equal(await zoom(), 1, `${lang}: o ⌘+ na Semana mudou o zoom da nota escondida`);
      // De volta às Notas, a nota está como estava, e o ⌘+ volta a valer nela.
      await tab(NAV[lang].notes).click();
      await p.waitForSelector(`${notes}:not([hidden]) .kn-page`);
      assert.equal(await zoom(), 1, `${lang}: a nota voltou com outro zoom`);
      await p.keyboard.press("Meta+Equal");
      assert.ok((await zoom()) > 1, `${lang}: de volta às Notas, o ⌘+ não mudou o zoom`);
      return `${lang}: o ⌘+ muda o zoom da nota à vista; no Mês e na Semana do Calendário, a nota escondida fica em 100%, e a Semana muda a altura da hora`;
    } finally {
      await w.close();
    }
  } finally {
    await s.stop();
  }
}

const browser = await webkit.launch({ headless: true });
const checks: string[] = [];
try {
  for (const lang of ["pt", "en"] as const) checks.push(await step(lang, browser));
} finally {
  await browser.close();
}
for (const c of checks) console.log(`ok ${c}`);
// O headless e o navegador já fecharam; a conexão do `subscribe` ainda prende o processo.
process.exit(0);
