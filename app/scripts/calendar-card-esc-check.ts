// T35642 (#35627): o Esc no cartão do hover fecha o cartão, no hub de verdade, com o headless e notas inventadas, em pt e
// en. Nunca abre janela, nem liga o mic, nem o agente.
// - Editando no cartão, o Esc num campo igual fecha o cartão na hora, com o ponteiro parado onde ele estava, e o foco
//   volta ao item da grade. Antes, o cartão encolhia sob o ponteiro e ficava na tela.
// - Sem editar, com o foco num botão do cartão, o Esc também fecha.
// - O Esc num campo mudado só volta o valor: o cartão segue aberto e editando.
// Da raiz do app: `bun scripts/calendar-card-esc-check.ts [pasta]`. Pegue `kiwi lock bench`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Page, webkit } from "playwright-core";
import { ifDark } from "./calendar-dark";
import { request } from "./cli";
import { day, pageClock, todayEnv, todayQuery } from "./calendar-today";
import { openWindow, type UiContext } from "./ui-page";

const app = resolve(import.meta.dir, "..");
const out = resolve(process.argv[2] ?? join(tmpdir(), "kiwi-T35642-esc-cartao"));
mkdirSync(out, { recursive: true });
const data = mkdtempSync(join(tmpdir(), "kiwi-calendar-card-esc-"));

async function cli(args: string[]) {
  const p = Bun.spawn([process.execPath, join(app, "scripts/cli.ts"), ...args, "--data", data], { cwd: app, stdout: "pipe", stderr: "pipe", env: { ...process.env, ...todayEnv } });
  const text = await new Response(p.stdout).text();
  const err = await new Response(p.stderr).text();
  assert.equal(await p.exited, 0, text + err);
  return text;
}
const ctx: UiContext = {
  data,
  send: async (msg) => { const r = await request(data, msg); assert.ok(r); return r; },
  subscribe: async () => () => {},
};
async function invoke(cap: string, args: unknown = {}) {
  const r = await ctx.send({ cmd: "invoke", cap, args });
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.value as any;
}


const pane = '.kn-hub-pane[data-section="calendar"]';
const card = (p: Page) => p.locator(`${pane} .kn-cal-card`);
const tile = (p: Page, t: string) => p.locator(`${pane} .kn-cal-main .kn-cal-item:has-text("${t}")`).first();
/** O cartão do item, pelo canto de cima do bloco (o item curto é estreito). */
async function hoverCard(p: Page, t: string) {
  await tile(p, t).evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
  await tile(p, t).hover({ position: { x: 8, y: 8 } });
  await card(p).waitFor();
}
/** O cartão sumiu e não volta: espera mais que o timer de esconder (250 ms), com o ponteiro parado. */
async function gone(p: Page, what: string) {
  await card(p).waitFor({ state: "detached", timeout: 1500 }).catch(() => assert.fail(`${what}: o cartão ficou na tela`));
  await p.waitForTimeout(500);
  assert.equal(await card(p).count(), 0, `${what}: o cartão voltou`);
}
const focusedItem = (p: Page) => p.evaluate(() => (document.activeElement as HTMLElement | null)?.closest(".kn-cal-item")?.textContent ?? "");

const browser = await webkit.launch({ headless: true });
const checks: string[] = [];
try {
  await cli(["start", "--no-helper"]);
  await invoke("notes.create", { folder: "Projeto X", title: "Pendências", content: `# Pendências\n\n- [ ] Revisar o orçamento @ ${day(0)} 10:00-11:30\n- [ ] Ligar para a Ana @ ${day(0)} 14:00-15:00\n` });
  await invoke("settings.set", { kiwicat: { overlay: false, show: true } });

  // O pt no claro e o en no escuro, como os outros roteiros do Calendário (régua 8.2).
  for (const [lang, theme] of [["pt", "light"], ["en", "dark"]] as const) {
    await invoke("settings.set", { language: lang });
    const w = await openWindow(browser, ctx, { window: "hub", scale: 2, theme, width: 1300, height: 800, motion: false, browser: "webkit", ...pageClock, query: { section: "calendar", ...todayQuery } });
    const p = w.page;
    try {
      await p.waitForSelector(`${pane}:not([hidden]) .kn-cal[data-view="week"]`);
      await p.locator(`${pane} .kn-cal-views [data-view="day"]`).click();
      await p.waitForSelector(`${pane} .kn-cal[data-view="day"]`);
      await tile(p, "Revisar o orçamento").waitFor();

      // 1. Editando: o Esc no título igual fecha o cartão na hora, e o ponteiro fica parado em cima de onde ele estava.
      await hoverCard(p, "Revisar o orçamento");
      await card(p).locator(".kn-cal-edit").click();
      await p.waitForSelector(`${pane} .kn-cal-card[data-editing]`);
      await p.waitForFunction((s) => !!document.activeElement?.closest(s), `${pane} .kn-cal-card .kn-cal-editor`);
      await p.screenshot({ path: join(out, `${lang}-editando.png`) });
      { const dark = await ifDark(p, theme, pane, `${lang}: o Dia com o cartão editando`); if (dark) checks.push(dark); }
      await p.keyboard.press("Escape");
      await gone(p, `${lang}: Esc editando`);
      assert.match(await focusedItem(p), /Revisar o orçamento/, `${lang}: o foco não voltou ao item`);
      await p.screenshot({ path: join(out, `${lang}-depois-do-esc.png`) });
      checks.push(`${lang}: editando no cartão, o Esc fecha o cartão na hora, com o ponteiro parado, e o foco volta ao item`);

      // 2. O Esc num campo mudado só volta o valor; o cartão segue aberto e editando. O 2º Esc fecha.
      await p.mouse.move(2, 2);
      await hoverCard(p, "Ligar para a Ana");
      await card(p).locator(".kn-cal-edit").click();
      await p.waitForSelector(`${pane} .kn-cal-card[data-editing] input[name="title"]`);
      await p.keyboard.type(" xyz");
      await p.keyboard.press("Escape");
      assert.equal(await p.inputValue(`${pane} .kn-cal-card input[name="title"]`), "Ligar para a Ana", `${lang}: o Esc não voltou o título`);
      assert.equal(await p.locator(`${pane} .kn-cal-card[data-editing]`).count(), 1, `${lang}: o Esc no campo mudado fechou o cartão`);
      await p.keyboard.press("Escape");
      await gone(p, `${lang}: o 2º Esc`);
      checks.push(`${lang}: o Esc num campo mudado só volta o valor, e o 2º Esc fecha o cartão`);

      // 3. Sem editar, com o foco num botão do cartão, o Esc fecha também.
      await p.mouse.move(2, 2);
      await hoverCard(p, "Revisar o orçamento");
      await card(p).locator(".kn-cal-edit").focus();
      await p.keyboard.press("Escape");
      await gone(p, `${lang}: Esc sem editar`);
      checks.push(`${lang}: sem editar, com o foco no cartão, o Esc o fecha`);

      assert.deepEqual(w.report.problems, [], "problemas na página");
    } finally {
      await w.close();
    }
  }
  await invoke("settings.set", { language: "pt" });
  for (const c of checks) console.log(`ok  ${c}`);
  console.log(`prints em ${out}`);
} finally {
  await browser.close();
  await cli(["stop"]).catch(() => {});
  rmSync(data, { recursive: true, force: true });
}
