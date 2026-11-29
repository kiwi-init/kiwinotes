// O Calendário com 500 itens na tela de verdade (T34789, spec #34706, régua 13.3): abrir a aba, trocar de vista, rolar
// a Semana e arrastar um item, cada um com o teto em ms. Os 500 itens inventados são os do `bun test` (o
// `test/helpers/calendar-500.ts`), em 10 notas de projeto, em dezembro de 2026. Em pt (claro) e en (escuro), no WebKit
// headless, com dados num tmp, sem mic e sem o agente: `bun scripts/calendar-carga-check.ts [pasta dos prints]`.
// Pegue `kiwi lock bench`: a medida não vale com outro roteiro rodando junto.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { type Page, webkit } from "playwright-core";
import { calendar500, LOAD_ITEMS } from "../test/helpers/calendar-500.ts";
import { ifDark } from "./calendar-dark";
import { connect, request } from "./cli";
import { NOW } from "./calendar-today";
import { openWindow, type UiContext } from "./ui-page";

const app = resolve(import.meta.dir, "..");
const data = mkdtempSync(join(tmpdir(), "kiwi-cal-carga-"));
const out = resolve(process.argv[2] ?? mkdtempSync(join(tmpdir(), "kiwi-cal-carga-shots-")));
// O "hoje" fixo da tela e do main: uma quarta, no meio dos itens.
const D = "2026-12-09";
async function cli(args: string[]) {
  const p = Bun.spawn([process.execPath, join(app, "scripts/cli.ts"), ...args, "--data", data], { cwd: app, stdout: "pipe", stderr: "pipe", env: { ...process.env, KIWI_TODAY: D } });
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

/**
 * Os tetos, em ms. No M1 Pro, com o lock (4 medidas): abrir 145–165, trocar de vista 40–215, o pior quadro da rolagem
 * 19, cada passo do arrastar 16–18 e soltar até a nota gravar 16–32. Uns 4× o pior, para a máquina ocupada não dar
 * falso alarme; o que cresce com o quadrado dos itens, quem pega é a razão do `ui/calendar/carga.test.tsx`.
 */
const CEILING_MS = { open: 700, view: 900, scrollFrame: 80, dragStep: 80, drop: 250 } as const;
const HOUR_PX = 48;

const pane = '.kn-hub-pane[data-section="calendar"]';
const main = `${pane} .kn-cal-main`;
const files = calendar500();
// Uma pendência com hora no dia de hoje: a que o roteiro arrasta uma hora para baixo.
const [dragPath, dragLine] = (() => {
  for (const [path, content] of Object.entries(files)) {
    const line = content.split("\n").find((l) => l.startsWith("- [ ] ") && new RegExp(`@ ${D} \\d{2}:00$`).test(l));
    if (line) return [path, line] as const;
  }
  throw new Error(`nenhuma pendência com hora em ${D}`);
})();
const dragTitle = dragLine.slice("- [ ] ".length, dragLine.indexOf(" @ "));
const dragHour = Number(dragLine.slice(-5, -3));

/** Mede `run` até `done` valer, em ms; `done` é conferido a cada quadro, dentro da página. */
async function timed(p: Page, run: () => Promise<void>, done: string, arg: unknown): Promise<number> {
  const t0 = performance.now();
  await run();
  await p.waitForFunction(new Function("a", `return (${done})(a)`) as (a: unknown) => unknown, arg, { timeout: 15_000, polling: "raf" });
  return performance.now() - t0;
}
/** A vista principal já tem os itens da semana (são mais de 100). */
const SHOWN = `([main]) => document.querySelectorAll(main + " .kn-cal-item").length > 20`;

const browser = await webkit.launch({ headless: true });
const checks: string[] = [];
const report: string[] = [];
try {
  await cli(["start", "--no-helper"]);
  await invoke("settings.set", { kiwicat: { overlay: false, show: true } });
  for (const [rel, content] of Object.entries(files)) await invoke("notes.create", { folder: dirname(rel), title: basename(rel, ".md"), content });
  const all = await invoke<{ items: unknown[] }>("calendar.items", { from: "2026-12-01", to: "2027-01-01" }); // o `to` não entra
  assert.equal(all.items.length, LOAD_ITEMS, "os 500 itens no main");

  for (const [lang, theme] of [["pt", "light"], ["en", "dark"]] as const) {
    await invoke("settings.set", { language: lang });
    const shots = join(out, lang);
    mkdirSync(shots, { recursive: true });
    const w = await openWindow(browser, ctx, { window: "hub", scale: 2, theme, width: 1300, height: 860, motion: false, browser: "webkit", query: { day: D, time: NOW } });
    const p = w.page;
    try {
      const ms: Record<string, number> = {};
      // Abrir: do clique na aba à Semana com os itens.
      ms.open = await timed(p, () => p.locator('.kn-tab[data-section="calendar"]').click(), SHOWN, [main]);
      assert.equal(await p.locator(`${pane} .kn-cal`).getAttribute("data-view"), "week", `${lang}: abre na Semana`);
      const inWeek = await p.locator(`${main} .kn-cal-item`).count();

      // Trocar de vista: o Mês, a Agenda, o Dia e a Semana de novo, cada um até os itens dele chegarem.
      for (const v of ["month", "agenda", "day", "week"] as const) {
        ms[v] = await timed(
          p,
          () => p.locator(`${pane} .kn-cal-views [data-view="${v}"]`).click(),
          `([pane, main, v]) => document.querySelector(pane + " .kn-cal")?.getAttribute("data-view") === v && document.querySelectorAll(main + " .kn-cal-item").length > 0`,
          [pane, main, v],
        );
        if (v === "month") {
          await p.screenshot({ path: join(shots, "mes-500.png") });
          // Fora do tempo medido: o escuro com os 500 itens (régua 8.2).
          const dark = await ifDark(p, theme, pane, `${lang}: o Mês com 500 itens`);
          if (dark) checks.push(dark);
        }
      }
      await p.screenshot({ path: join(shots, "semana-500.png") });
      { const dark = await ifDark(p, theme, pane, `${lang}: a Semana com 500 itens`); if (dark) checks.push(dark); }

      // Rolar a Semana de cima a baixo, um quadro por passo: o pior intervalo entre dois quadros.
      ms.scrollFrame = await p.evaluate(async (sel) => {
        const el = document.querySelector<HTMLElement>(sel)!;
        el.scrollTop = 0;
        const frame = () => new Promise<number>((r) => requestAnimationFrame(r));
        let last = await frame();
        let worst = 0;
        for (let i = 0; i < 40 && el.scrollTop + el.clientHeight < el.scrollHeight; i++) {
          el.scrollTop += 40;
          const t = await frame();
          worst = Math.max(worst, t - last);
          last = t;
        }
        return worst;
      }, `${pane} .kn-cal-scroll`);

      // Arrastar: uma pendência de hoje desce 1 h. Cada passo do ponteiro redesenha a Semana; soltar grava a nota.
      await p.evaluate(([s, top]) => { document.querySelector(s)!.scrollTop = top; }, [`${pane} .kn-cal-scroll`, (dragHour - 2) * HOUR_PX] as const);
      const tile = p.locator(`${main} .kn-cal-item[data-path="${dragPath}"]:has-text("${dragTitle}")`).first();
      const b = (await tile.boundingBox())!;
      assert.ok(b, `${lang}: o item de arrastar na Semana (${dragTitle})`);
      const from = { x: b.x + b.width / 2, y: b.y + Math.min(8, b.height / 3) };
      await p.mouse.move(from.x, from.y);
      await p.mouse.down();
      const steps = 12;
      const t0 = performance.now();
      for (let i = 1; i <= steps; i++) {
        await p.mouse.move(from.x, from.y + (HOUR_PX * i) / steps);
        await p.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
      }
      ms.dragStep = (performance.now() - t0) / steps;
      await p.waitForSelector(`${main} .kn-cal-item[data-dragging]`);
      const moved = `${String(dragHour + 1).padStart(2, "0")}:00`;
      const t1 = performance.now();
      await p.mouse.up();
      for (let n = 0; ; n++) {
        const note = (await invoke<{ content: string }>("notes.get", { path: dragPath })).content;
        if (note.includes(`${dragTitle} @ ${D} ${moved}`)) break;
        assert.ok(n < 200, `${lang}: soltar grava ${dragTitle} às ${moved}`);
        await Bun.sleep(10);
      }
      ms.drop = performance.now() - t1;
      // De volta, para a outra língua começar igual.
      const cur = await invoke<{ content: string; version: string }>("notes.get", { path: dragPath });
      await invoke("notes.save", { path: dragPath, content: files[dragPath], baseVersion: cur.version });

      report.push(`${lang} (${theme}): ${Object.entries(ms).map(([k, v]) => `${k} ${v.toFixed(0)}`).join(" · ")} ms; ${inWeek} itens na Semana`);
      assert.deepEqual(w.report.problems, [], `${lang}: erros na página`);
      for (const [k, v] of Object.entries(ms)) {
        const cap = k in CEILING_MS ? CEILING_MS[k as keyof typeof CEILING_MS] : CEILING_MS.view;
        assert.ok(v < cap, `${lang}: ${k} levou ${v.toFixed(0)} ms (teto ${cap})`);
      }
      checks.push(`${lang} (${theme}): com 500 itens, abrir, as quatro vistas, rolar e arrastar abaixo do teto (${Object.entries(ms).map(([k, v]) => `${k} ${v.toFixed(0)}`).join(", ")} ms)`);
    } finally {
      await w.close();
    }
  }
} finally {
  await browser.close();
  await cli(["stop"]).catch(() => {});
}
for (const r of report) console.log(`tempo  ${r}`);
for (const c of checks) console.log(`ok  ${c}`);
console.log(`prints em ${out}`);
