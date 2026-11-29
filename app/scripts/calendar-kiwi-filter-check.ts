// A sugestão do painel do Kiwi segue o filtro da tela (T36281, spec #34706, achado B da varredura #36274), como o Hoje e
// o sem data (T32408): ela não oferece mexer num item que a pessoa escondeu. No hub de verdade, com o headless e notas
// inventadas, em pt (claro) e en (escuro), com o hoje fixo (calendar-today.ts). Duas pendências atrasadas, em projetos
// diferentes: a sugestão é a mais nova; escondido o projeto dela, passa à outra; escondidos os dois, nenhuma; mostrados
// de novo, volta a primeira.
// `bun scripts/calendar-kiwi-filter-check.ts [pasta dos prints]`. Pegue `kiwi lock bench`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Page, webkit } from "playwright-core";
import { connect, request } from "./cli";
import { day, pageClock, todayEnv, todayQuery } from "./calendar-today";
import { ifDark } from "./calendar-dark";
import { openWindow, type UiContext } from "./ui-page";

const app = resolve(import.meta.dir, "..");
const data = mkdtempSync(join(tmpdir(), "kiwi-cal-kiwi-filter-"));
const out = resolve(process.argv[2] ?? mkdtempSync(join(tmpdir(), "kiwi-cal-kiwi-filter-shots-")));
async function cli(args: string[]) {
  const p = Bun.spawn([process.execPath, join(app, "scripts/cli.ts"), ...args, "--data", data], { cwd: app, stdout: "pipe", stderr: "pipe", env: { ...process.env, ...todayEnv } });
  const t = (await new Response(p.stdout).text()) + (await new Response(p.stderr).text());
  assert.equal(await p.exited, 0, t);
}
const ctx: UiContext = {
  data,
  send: async (m) => { const r = await request(data, m); assert.ok(r); return r; },
  subscribe: async (topics, on) => {
    const c = await connect(data, (l) => { if (!("id" in l)) on(l); });
    assert.ok(c);
    c.write({ id: 0, cmd: "subscribe", topics, follow: true, backlog: false });
    return () => c.close();
  },
};
const invoke = async <T = any>(cap: string, args: unknown = {}): Promise<T> => {
  const r = await ctx.send({ cmd: "invoke", cap, args });
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.value as T;
};
const pane = '.kn-hub-pane[data-section="calendar"]';
const sug = `${pane} .kn-cal-kiwi-sug`;
const sugText = (p: Page) => p.locator(sug).innerText({ timeout: 4_000 }).catch(() => "");
const project = (p: Page, name: string) => p.locator(`${pane} .kn-cal-projects [data-project="${name}"] input`);
async function until(ok: () => Promise<boolean>, what: string) {
  for (let n = 0; !(await ok()); n++) {
    if (n >= 60) assert.fail(what);
    await Bun.sleep(100);
  }
}

const browser = await webkit.launch({ headless: true });
const checks: string[] = [];
try {
  await cli(["start", "--no-helper"]);
  await invoke("settings.set", { kiwicat: { overlay: false, show: true } });
  await invoke("notes.create", { folder: "Projeto X", title: "Pendências", content: `# Pendências\n\n- [ ] Mandar a proposta @ ${day(0)} 08:00\n` });
  await invoke("notes.create", { folder: "Casa", title: "Lista", content: `# Lista\n\n- [ ] Pagar a conta de luz @ ${day(-1)} 09:00\n` });

  for (const [lang, theme] of [["pt", "light"], ["en", "dark"]] as const) {
    await invoke("settings.set", { language: lang });
    const shots = join(out, lang);
    mkdirSync(shots, { recursive: true });
    const w = await openWindow(browser, ctx, { window: "hub", scale: 2, theme, width: 1300, height: 860, motion: false, browser: "webkit", ...pageClock, query: { ...todayQuery, section: "calendar" } });
    const p = w.page;
    try {
      await p.waitForSelector(`${pane}:not([hidden]) .kn-cal[data-view]`);
      // 1. Sem filtro: a sugestão é a atrasada mais nova, a do Projeto X.
      await p.waitForSelector(`${sug}[data-rule="overdue"]`);
      await until(async () => (await sugText(p)).includes("Mandar a proposta"), `${lang}: a sugestão não é a do Projeto X: ${await sugText(p)}`);
      checks.push(`${lang}: sem filtro, a sugestão é "Mandar a proposta", do Projeto X`);

      // 2. O Projeto X escondido: a sugestão passa à atrasada da Casa.
      await p.locator(`${pane} .kn-cal-projects-bt`).click();
      await project(p, "Projeto X").uncheck();
      await until(async () => (await sugText(p)).includes("Pagar a conta de luz"), `${lang}: com o Projeto X escondido, a sugestão ficou: ${await sugText(p)}`);
      assert.ok(!(await sugText(p)).includes("Mandar a proposta"), `${lang}: a sugestão ainda fala do item escondido`);
      await p.screenshot({ path: join(shots, `sem-projeto-x-${theme}.png`) });
      { const dark = await ifDark(p, theme, `${pane} .kn-cal-side`, `${lang}: o painel do Kiwi com o filtro`); if (dark) checks.push(dark); }
      checks.push(`${lang}: com o Projeto X escondido, a sugestão passa a "Pagar a conta de luz", da Casa`);

      // 3. A Casa também escondida: nenhuma sugestão (nada à vista tem motivo).
      await project(p, "Casa").uncheck();
      await p.waitForSelector(sug, { state: "detached" });
      checks.push(`${lang}: com os dois projetos escondidos, o painel não sugere nada`);

      // 4. Mostrar tudo de novo: a primeira sugestão volta.
      await p.locator(`${pane} .kn-cal-projects [data-project-all] input`).check();
      await until(async () => (await sugText(p)).includes("Mandar a proposta"), `${lang}: ao mostrar os projetos, a sugestão não voltou: ${await sugText(p)}`);
      await p.keyboard.press("Escape");
      checks.push(`${lang}: ao mostrar os projetos, a sugestão do Projeto X volta`);

      // 5. O tipo escondido (as pendências) vale igual.
      await p.locator(`${pane} .kn-cal-legend [data-kind="task"]`).click();
      await p.waitForSelector(sug, { state: "detached" });
      await p.locator(`${pane} .kn-cal-legend [data-kind="task"]`).click();
      await p.waitForSelector(`${sug}[data-rule="overdue"]`);
      checks.push(`${lang}: com as pendências escondidas pelo tipo, também nenhuma sugestão, e ela volta`);
      assert.deepEqual(w.report.problems, [], "problemas na página");
    } finally {
      await w.close();
    }
  }
  for (const c of checks) console.log(`ok  ${c}`);
  console.log(`prints em ${out}`);
} finally {
  await browser.close();
  await cli(["stop"]).catch(() => {});
  rmSync(data, { recursive: true, force: true });
}
