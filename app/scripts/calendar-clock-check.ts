// T34771 (spec #34706, régua 6.2, 7.2 e 7.3): a hora e a semana do sistema no hub de verdade, com o headless e notas
// inventadas, em pt e en. Nunca abre janela, nem liga o mic, nem o agente, nem lê os ajustes do Mac: o headless segue o
// `KIWI_SYSTEM_CLOCK`.
// - 12 h com a semana no domingo (`12h,0`, no claro e no escuro): a Semana e o Mês abrem no domingo, a régua da grade
//   diz "1 PM", o item "10:00 AM–11:30 AM", e os dias da repetição começam no domingo.
// - Sem o ajuste (24 h e a segunda, o de antes): a segunda, "13:00" e "10:00–11:30".
// - O nome lido de cada item (`aria-label`) traz o tipo, o título, o dia e a hora.
// Da raiz do app: `bun scripts/calendar-clock-check.ts [pasta]`. Pegue `kiwi lock bench`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Page, webkit } from "playwright-core";
import { request } from "./cli";
import { openWindow, type UiContext } from "./ui-page";

const app = resolve(import.meta.dir, "..");
const out = resolve(process.argv[2] ?? join(tmpdir(), "kiwi-T34771-relogio"));
mkdirSync(out, { recursive: true });
const data = mkdtempSync(join(tmpdir(), "kiwi-calendar-clock-"));

async function cli(args: string[], clockEnv?: string) {
  const env = { ...process.env, KIWI_FAKE_AGENT: "1", ...(clockEnv ? { KIWI_SYSTEM_CLOCK: clockEnv } : {}) };
  if (!clockEnv) delete env.KIWI_SYSTEM_CLOCK;
  const p = Bun.spawn([process.execPath, join(app, "scripts/cli.ts"), ...args, "--data", data], { cwd: app, stdout: "pipe", stderr: "pipe", env });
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

/** A data de hoje mais `n` dias, como `AAAA-MM-DD`, no fuso do Mac. */
const day = (n = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const pane = '.kn-hub-pane[data-section="calendar"]';

const weekdayOf = (d: string) => new Date(`${d}T12:00`).getDay();
/** O 1º dia da semana de hoje, com a semana em `start` (0 é domingo). */
const weekFrom = (start: number) => day(-((weekdayOf(day(0)) - start + 7) % 7));
const item = (p: Page, t: string) => p.locator(`${pane} .kn-cal-main .kn-cal-item:has-text("${t}")`).first();
async function view(p: Page, v: string) {
  await p.locator(`${pane} .kn-cal-views [data-view="${v}"]`).click();
  await p.waitForSelector(`${pane} .kn-cal[data-view="${v}"]`);
}

const browser = await webkit.launch({ headless: true });
const checks: string[] = [];
const runs = [
  { env: "12h,0", tag: "12h-domingo", themes: ["light", "dark"] as const, hour12: true, start: 0 },
  { env: undefined, tag: "24h-segunda", themes: ["light"] as const, hour12: false, start: 1 },
];
try {
  for (const run of runs) {
    await cli(["start", "--no-helper"], run.env);
    try {
      // A pasta de dados é a mesma nas duas rodadas: a nota nasce só na primeira (senão vêm duas, e os itens dobram).
      if (run === runs[0]) await invoke("notes.create", { folder: "Projeto X", title: "Pendências", content: `# Pendências\n\n- [ ] Revisar o orçamento @ ${day(0)} 10:00-11:30\n- [ ] Ligar para a Ana @ ${day(0)} 14:00\n` });
      await invoke("settings.set", { kiwicat: { overlay: false, show: true } });
      for (const lang of ["pt", "en"] as const) {
        await invoke("settings.set", { language: lang });
        for (const theme of run.themes) {
          const tag = `${run.tag}/${lang}/${theme}`;
          const shots = join(out, run.tag, lang);
          mkdirSync(shots, { recursive: true });
          const w = await openWindow(browser, ctx, { window: "hub", scale: 2, theme, width: 1300, height: 800, motion: false, browser: "webkit", query: { section: "calendar" } });
          const p = w.page;
          try {
            await p.waitForSelector(`${pane}:not([hidden]) .kn-cal[data-view="week"]`);
            await item(p, "Revisar o orçamento").waitFor();
            assert.equal(await p.locator(`${pane} .kn-cal-main .kn-cal-item:has-text("Revisar o orçamento")`).count(), 1, `${tag}: o item uma vez só`);
            // 1. A Semana abre no dia do sistema (o app.clock chega e ela se refaz).
            const first = weekFrom(run.start);
            await p.waitForFunction(([s, d]) => document.querySelector(s)?.getAttribute("data-day") === d, [`${pane} .kn-cal-col[data-day]`, first] as const, { timeout: 4000 })
              .catch(async () => assert.fail(`${tag}: a Semana abre em ${await p.locator(`${pane} .kn-cal-col[data-day]`).first().getAttribute("data-day")}, e não em ${first}`));
            // 2. A régua da grade e a hora do item.
            const h13 = await p.locator(`${pane} .kn-cal-hour`).nth(13).innerText();
            assert.equal(h13, run.hour12 ? "1 PM" : "13:00", `${tag}: a hora 13 na régua`);
            const tile = await item(p, "Revisar o orçamento").innerText();
            assert.ok(tile.includes(run.hour12 ? "10:00 AM–11:30 AM" : "10:00–11:30"), `${tag}: a hora no item: ${tile}`);
            // 3. O nome lido: o tipo, o título, o dia e a hora.
            const label = (await item(p, "Revisar o orçamento").getAttribute("aria-label")) ?? "";
            const range = run.hour12 ? ["10:00 AM", "11:30 AM"] : ["10:00", "11:30"];
            const spoken = lang === "pt" ? `Pendência, Revisar o orçamento, ` : `To-do, Revisar o orçamento, `;
            assert.ok(label.startsWith(spoken) && label.endsWith(lang === "pt" ? `, das ${range[0]} às ${range[1]}` : `, from ${range[0]} to ${range[1]}`), `${tag}: o nome lido: ${label}`);
            const one = (await item(p, "Ligar para a Ana").getAttribute("aria-label")) ?? "";
            assert.ok(one.endsWith(lang === "pt" ? `às ${run.hour12 ? "2:00 PM" : "14:00"}` : `at ${run.hour12 ? "2:00 PM" : "14:00"}`), `${tag}: o nome lido sem fim: ${one}`);
            if (theme === "light") await p.screenshot({ path: join(shots, `semana-${theme}.png`) });
            checks.push(`${tag}: a Semana abre em ${run.start === 0 ? "domingo" : "segunda"}, a régua diz "${h13}", o item "${range.join("–")}", e o nome lido traz o dia e a hora`);
            // 4. O Mês: a cabeça e a grade abrem no mesmo dia.
            await view(p, "month");
            const headFirst = await p.locator(`${pane} .kn-cal-month-head span`).first().innerText();
            const want = run.start === 0 ? (lang === "pt" ? "Dom" : "Sun") : lang === "pt" ? "Seg" : "Mon";
            assert.equal(headFirst, want, `${tag}: a cabeça do Mês`);
            const firstCell = await p.locator(`${pane} .kn-cal-month-grid [data-day]`).first().getAttribute("data-day");
            assert.equal(weekdayOf(firstCell!), run.start, `${tag}: a grade do Mês abre em ${firstCell}`);
            await p.screenshot({ path: join(shots, `mes-${theme}.png`) });
            await view(p, "week");
            // 5. Os dias da repetição no "+ Novo", na ordem da semana.
            const form = `${pane} .kn-cal-newform`;
            await p.locator(`${pane} .kn-cal-new`).click();
            await p.waitForSelector(form);
            await p.selectOption(`${form} select[name="repeat"]`, "custom");
            await p.waitForSelector(`${form} [data-weekday]`);
            const order = await p.locator(`${form} [data-weekday]`).evaluateAll((els) => els.map((e) => Number(e.getAttribute("data-weekday"))));
            assert.deepEqual(order, Array.from({ length: 7 }, (_, i) => (run.start + i) % 7), `${tag}: a ordem dos dias da repetição`);
            await p.keyboard.press("Escape");
            await p.waitForSelector(form, { state: "detached" });
            checks.push(`${tag}: o Mês abre em ${want}, e os dias da repetição na mesma ordem`);
            assert.deepEqual(w.report.problems, [], "problemas na página");
          } finally {
            await w.close();
          }
        }
      }
    } finally {
      await cli(["stop"]).catch(() => {});
    }
  }
  for (const c of checks) console.log(`ok  ${c}`);
  console.log(`prints em ${out}`);
} finally {
  await browser.close();
  await cli(["stop"]).catch(() => {});
  rmSync(data, { recursive: true, force: true });
}
