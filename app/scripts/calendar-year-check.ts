// A vista do Ano (T34785, spec #34706, régua 10.7) no hub de verdade, com o headless e notas inventadas, em pt (claro)
// e en (escuro), no WebKit headless, com dados num tmp. O "hoje" é fixo, como nos outros roteiros (calendar-today.ts): 10
// de junho de 2026 na tela (`?day=`, com a hora do `NOW`) e no main (`KIWI_TODAY`).
// - A tecla Y abre o Ano: 12 meses, o título "2026", e os dias com itens tingidos pela cor do 1º tipo, um ponto por tipo.
// - O de vários dias marca cada dia; o filtro por tipo vale no Ano também.
// - As setas andam pelos dias (e não trocam o ano); o Enter abre o Dia; o nome do mês abre o Mês; › vai a 2027.
// - Rola com a roda (o trackpad), e deslizar dois dedos para o lado troca o ano (T34768), entrando deslizando (en, com
//   movimento) ou sem animar (pt, sem movimento).
// `bun scripts/calendar-year-check.ts [pasta dos prints]`. Pegue `kiwi lock bench`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Page, webkit } from "playwright-core";
import { connect, request } from "./cli";
import { ifDark } from "./calendar-dark";
import { NOW, pageClock } from "./calendar-today";
import { openWindow, type UiContext } from "./ui-page";

const app = resolve(import.meta.dir, "..");
const data = mkdtempSync(join(tmpdir(), "kiwi-cal-year-"));
const out = resolve(process.argv[2] ?? mkdtempSync(join(tmpdir(), "kiwi-cal-year-shots-")));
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
const D = "2026-06-10";
const SEED = [
  "# Ano",
  "",
  "- Revisão do orçamento @ 2026-03-10 10:00-11:00 #reuniao",
  "- [ ] Mandar o relatório @ 2026-03-10 15:00",
  "- Férias na serra @ 2026-08-03..2026-08-05 #lembrete",
  "- Plantão da virada @ 2026-12-31 22:00..2027-01-01 01:00 #foco",
  "- Planejar o ano @ 2027-02-15 09:00 #reuniao",
  "",
].join("\n");

const pane = '.kn-hub-pane[data-section="calendar"]';
const year = `${pane} .kn-cal-year`;
const dayBtn = (d: string) => `${year} .kn-cal-yday[data-day="${d}"]`;
const title = (p: Page) => p.locator(`${pane} .kn-cal-title`).innerText();
const kindsOf = (p: Page, d: string) => p.locator(dayBtn(d)).getAttribute("data-kinds");
const focused = (p: Page) => p.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset?.day ?? null);

const browser = await webkit.launch({ headless: true });
const checks: string[] = [];
try {
  await cli(["start", "--no-helper"]);
  await invoke("settings.set", { kiwicat: { overlay: false, show: true } });
  await invoke("notes.create", { folder: "Oficina", title: "Ano", content: SEED });

  for (const [lang, theme] of [["pt", "light"], ["en", "dark"]] as const) {
    await invoke("settings.set", { language: lang });
    const shots = join(out, lang);
    mkdirSync(shots, { recursive: true });
    const w = await openWindow(browser, ctx, { window: "hub", scale: 2, theme, width: 1300, height: 860, motion: lang === "en", browser: "webkit", ...pageClock, query: { day: D, time: NOW, section: "calendar" } });
    const p = w.page;
    try {
      await p.waitForSelector(`${pane}:not([hidden]) .kn-cal[data-view]`);
      // 1. A tecla Y abre o Ano.
      await p.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await p.keyboard.press("y");
      await p.waitForSelector(`${pane} .kn-cal[data-view="year"]`);
      await p.waitForSelector(`${dayBtn("2026-03-10")}[data-kind]`);
      assert.equal(await p.locator(`${year} .kn-cal-ymonth`).count(), 12, `${lang}: 12 meses`);
      assert.equal(await title(p), "2026", `${lang}: o título`);
      assert.equal(await p.locator(`${pane} .kn-cal-views [data-view="year"]`).getAttribute("aria-checked"), "true", `${lang}: o botão do Ano`);
      checks.push(`${lang}: a tecla Y abre o Ano: 12 meses e o título "2026"`);

      // 2. As marcas: a cor do 1º tipo, um ponto por tipo, o nome lido; o de vários dias marca cada dia; o que passa da
      // meia-noite marca o 31 (o 1º de janeiro é de 2027).
      assert.equal(await kindsOf(p, "2026-03-10"), "meeting task", `${lang}: 10/3 tem reunião e pendência`);
      assert.equal(await p.locator(`${dayBtn("2026-03-10")} .kn-cal-ydots i`).count(), 2, `${lang}: dois pontos em 10/3`);
      const label = (await p.locator(dayBtn("2026-03-10")).getAttribute("aria-label")) ?? "";
      assert.ok(label.endsWith(lang === "pt" ? ", 2 itens" : ", 2 items"), `${lang}: o nome lido de 10/3: ${label}`);
      for (const d of ["2026-08-03", "2026-08-04", "2026-08-05"]) assert.equal(await kindsOf(p, d), "reminder", `${lang}: as férias marcam ${d}`);
      assert.equal(await kindsOf(p, "2026-08-06"), null, `${lang}: 6/8 sem marca`);
      assert.equal(await kindsOf(p, "2026-12-31"), "focus", `${lang}: o plantão marca o 31`);
      const bg = (d: string) => p.locator(dayBtn(d)).evaluate((el) => getComputedStyle(el).backgroundColor);
      const [marked, plain] = [await bg("2026-03-10"), await bg("2026-03-11")];
      assert.notEqual(marked, plain, `${lang}: o dia com itens tem cor (${marked} contra ${plain})`);
      const dotOf = (d: string) => p.locator(`${dayBtn(d)} .kn-cal-ydots i`).first().evaluate((el) => getComputedStyle(el).backgroundColor);
      const [reminder, focus] = [await dotOf("2026-08-04"), await dotOf("2026-12-31")];
      assert.ok(reminder !== "rgba(0, 0, 0, 0)" && reminder !== focus, `${lang}: cada tipo com a sua cor (lembrete ${reminder}, foco ${focus})`);
      assert.equal(await p.locator(`${dayBtn(D)}`).getAttribute("aria-current"), "date", `${lang}: hoje marcado`);
      await p.screenshot({ path: join(shots, `ano-${theme}.png`) });
      checks.push(`${lang}: 10/3 tingido (${marked}) com 2 pontos e "${label}"; as férias marcam 3 a 5/8; o plantão marca o 31/12`);
      { const dark = await ifDark(p, theme, pane, `${lang}: o Ano`); if (dark) checks.push(dark); }

      // 3. O filtro por tipo vale no Ano: sem as reuniões, 10/3 fica só com a pendência.
      await p.locator(`${pane} .kn-cal-legend [data-kind="meeting"]`).click();
      await p.waitForFunction((s) => document.querySelector(s)?.getAttribute("data-kinds") === "task", dayBtn("2026-03-10"));
      await p.locator(`${pane} .kn-cal-legend [data-kind="meeting"]`).click();
      await p.waitForFunction((s) => document.querySelector(s)?.getAttribute("data-kinds") === "meeting task", dayBtn("2026-03-10"));
      checks.push(`${lang}: o filtro das reuniões tira a cor delas do Ano, e volta`);

      // 4. O teclado: um dia só no Tab (o de hoje); as setas andam um dia e uma semana, sem trocar o ano; Enter abre o Dia.
      assert.equal(await p.locator(`${year} .kn-cal-yday[tabindex="0"]`).count(), 1, `${lang}: um dia no Tab`);
      await p.locator(dayBtn(D)).focus();
      await p.keyboard.press("ArrowRight");
      assert.equal(await focused(p), "2026-06-11", `${lang}: → anda um dia`);
      await p.keyboard.press("ArrowDown");
      assert.equal(await focused(p), "2026-06-18", `${lang}: ↓ anda uma semana`);
      await p.keyboard.press("ArrowLeft");
      assert.equal(await focused(p), "2026-06-17", `${lang}: ← volta um dia`);
      assert.equal(await title(p), "2026", `${lang}: as setas não trocam o ano`);
      // Com o foco no nome de um mês, a seta também é do Ano (o `ARROW_OWNERS`): não troca o ano.
      await p.locator(`${year} .kn-cal-ymonth[data-month="2026-06"] .kn-cal-ymonth-name`).focus();
      await p.keyboard.press("ArrowRight");
      await p.waitForTimeout(150);
      assert.equal(await title(p), "2026", `${lang}: a seta no nome do mês trocou o ano`);
      await p.locator(dayBtn("2026-06-17")).focus();
      await p.keyboard.press("Enter");
      await p.waitForSelector(`${pane} .kn-cal[data-view="day"]`);
      assert.match(await title(p), lang === "pt" ? /17 de junho/ : /June 17/, `${lang}: o Enter abre o Dia`);
      checks.push(`${lang}: → ↓ ← andam pelos dias sem trocar o ano, e o Enter abre o Dia: "${await title(p)}"`);

      // 5. O clique num dia abre o Dia; o nome do mês abre o Mês.
      await p.locator(`${pane} .kn-cal-views [data-view="year"]`).click();
      await p.waitForSelector(dayBtn("2026-08-04"));
      await p.locator(dayBtn("2026-08-04")).click();
      await p.waitForSelector(`${pane} .kn-cal[data-view="day"]`);
      assert.match(await title(p), lang === "pt" ? /4 de agosto/ : /August 4/, `${lang}: o clique abre o Dia`);
      await p.keyboard.press("y");
      await p.waitForSelector(`${pane} .kn-cal[data-view="year"]`);
      await p.locator(`${year} .kn-cal-ymonth[data-month="2026-03"] .kn-cal-ymonth-name`).click();
      await p.waitForSelector(`${pane} .kn-cal[data-view="month"]`);
      assert.match(await title(p), lang === "pt" ? /Março de 2026/ : /March 2026/, `${lang}: o nome do mês abre o Mês`);
      checks.push(`${lang}: o clique em 4/8 abre o Dia, e o nome de março abre o Mês`);

      // 6. › vai a 2027 (o "Planejar o ano" de fevereiro e o fim do plantão no 1º de janeiro), e ‹ volta.
      await p.keyboard.press("y");
      await p.waitForSelector(`${pane} .kn-cal[data-view="year"]`);
      await p.locator(`${pane} [aria-keyshortcuts="J ArrowRight"]`).click();
      await p.waitForFunction((s) => document.querySelector(s)?.textContent === "2027", `${pane} .kn-cal-title`);
      await p.waitForSelector(`${dayBtn("2027-02-15")}[data-kind="meeting"]`);
      assert.equal(await kindsOf(p, "2027-01-01"), "focus", `${lang}: o plantão marca o 1º de janeiro de 2027`);
      await p.locator(`${pane} [aria-keyshortcuts="K ArrowLeft"]`).click();
      await p.waitForFunction((s) => document.querySelector(s)?.textContent === "2026", `${pane} .kn-cal-title`);
      checks.push(`${lang}: › vai a 2027, com 15/2 e o fim do plantão marcados, e ‹ volta`);

      // 6b. Deslizar dois dedos para o lado (4.2 e 13.2, T34768): um gesto, um ano; a inércia não troca de novo.
      const yb = (await p.locator(year).boundingBox())!;
      await p.mouse.move(yb.x + yb.width / 2, yb.y + 200);
      for (let i = 0; i < 12; i++) await p.mouse.wheel(30, 0);
      const anim = await p.evaluate((s) => getComputedStyle(document.querySelector(s)!).animationName, year);
      await p.waitForFunction((s) => document.querySelector(s)?.textContent === "2027", `${pane} .kn-cal-title`);
      if (lang === "en") assert.match(anim, /^kn-cal-next-[01]$/, `${lang}: o ano novo não entrou deslizando (${anim})`);
      else assert.equal(anim, "none", `${lang}: sem movimento, a troca animou (${anim})`);
      await p.waitForTimeout(400);
      assert.equal(await title(p), "2027", `${lang}: a inércia trocou de novo`);
      for (let i = 0; i < 12; i++) await p.mouse.wheel(-30, 0);
      await p.waitForFunction((s) => document.querySelector(s)?.textContent === "2026", `${pane} .kn-cal-title`);
      checks.push(`${lang}: deslizar para o lado vai a 2027 uma vez só (${anim}), e de volta a 2026`);

      // 7. Rola com a roda, como as outras vistas (numa janela baixa, os meses passam da altura).
      await p.setViewportSize({ width: 900, height: 560 });
      await p.waitForFunction((s) => { const e = document.querySelector(s); return !!e && e.scrollHeight > e.clientHeight + 40; }, year);
      const box = (await p.locator(year).boundingBox())!;
      await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      const top0 = await p.locator(year).evaluate((e) => e.scrollTop);
      await p.mouse.wheel(0, 400);
      await p.waitForFunction(([s, t]) => (document.querySelector(s as string)?.scrollTop ?? 0) > (t as number), [year, top0] as const);
      checks.push(`${lang}: numa janela baixa, o Ano rola com a roda (${top0} → ${await p.locator(year).evaluate((e) => e.scrollTop)} px)`);
      await p.screenshot({ path: join(shots, `ano-estreito-${theme}.png`) });
      { const dark = await ifDark(p, theme, pane, `${lang}: o Ano numa janela baixa`); if (dark) checks.push(dark); }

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
