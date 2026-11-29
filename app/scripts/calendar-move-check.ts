// Arrastar e mover no Calendário (T34765, spec #34706, régua 2.7, 2.8, 1.7 e 1.8): o item com hora vai à faixa do dia
// todo e o de dia todo vai às horas; o Esc no meio do arrastar desiste; as setas andam entre os itens, e o ⌥ + seta move
// o item com o foco; numa vez de uma repetição, o arrastar e o ⌥ + seta perguntam "só esta vez" ou "a série" (lead #35123).
// Em pt (claro) e en (escuro), no WebKit headless, com dados num tmp: `bun scripts/calendar-move-check.ts [pasta dos prints]`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Page, webkit } from "playwright-core";
import { addDays } from "../src/shared/calendar.ts";
import { connect, request } from "./cli";
import { NOW, pageClock } from "./calendar-today";
import { ifDark } from "./calendar-dark";
import { openWindow, type UiContext } from "./ui-page";

const app = resolve(import.meta.dir, "..");
const data = mkdtempSync(join(tmpdir(), "kiwi-cal-move-"));
const out = resolve(process.argv[2] ?? mkdtempSync(join(tmpdir(), "kiwi-cal-move-shots-")));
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

// O "hoje" da tela é fixo (`?day=`): uma quarta, com a semana de segunda 30/11 a domingo 06/12.
const D = "2026-12-02";
const d = (n: number) => addDays(D, n);
const HOUR_PX = 48;
const PATH = "Oficina/Mover.md";
const TITLES = {
  pt: { saw: "Afiar a serra", door: "Lixar a porta", yard: "Varrer o quintal", hens: "Dar milho às galinhas" },
  en: { saw: "Sharpen the saw", door: "Sand the door", yard: "Sweep the yard", hens: "Feed the hens" },
} as const;
const seed = (t: { saw: string; door: string; yard: string; hens: string }) =>
  `# Mover\n\n- [ ] ${t.saw} @ ${D} 09:00-10:00\n- [ ] ${t.door} @ ${D} 13:00-14:00\n- [ ] ${t.yard} @ ${d(1)}\n- [ ] ${t.hens} @ ${d(1)} 08:00 🔁 dia\n`;

const pane = '.kn-hub-pane[data-section="calendar"]';
const item = (title: string) => `${pane} .kn-cal-main .kn-cal-item:has-text("${title}")`;
const note = async () => (await invoke<{ content: string }>("notes.get", { path: PATH })).content;
const lineOf = async (title: string, series = false) => (await note()).split("\n").find((l) => l.includes(title) && l.includes("🔁") === series) ?? "";
/** A página da língua da vez: a falha de um `until` diz também o aviso da tela e a pergunta aberta. */
let page: Page | null = null;
async function until(ok: () => Promise<boolean>, what: string) {
  for (let n = 0; !(await ok()); n++) {
    if (n >= 60) {
      const screen = page ? await page.locator(`${pane} .kn-cal-notice`).allTextContents() : [];
      assert.fail(`${what}: ${await note()}\nna tela: ${JSON.stringify(screen)} · foco: ${page ? await focused(page) : ""}`);
    }
    await Bun.sleep(100);
  }
}

/** Sem o cartão do hover no caminho: o mouse sai da grade e o foco sai dos itens. */
async function clear(p: Page) {
  await p.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await p.mouse.move(2, 2);
  await p.waitForSelector(`${pane} .kn-cal-card`, { state: "detached", timeout: 5_000 });
}
/** Rola a grade até a hora `h` ficar perto do topo. */
const scrollTo = (p: Page, h: number) =>
  p.evaluate(([s, top]) => { document.querySelector(s)!.scrollTop = top; }, [`${pane} .kn-cal-scroll`, (h - 1) * HOUR_PX] as const);
/** O meio de cima de um item (a borda de baixo é o esticar). */
async function grip(p: Page, sel: string) {
  const b = await p.locator(sel).first().boundingBox();
  assert.ok(b, sel);
  return { x: b.x + b.width / 2, y: b.y + Math.min(8, b.height / 3) };
}
async function dragTo(p: Page, sel: string, to: { x: number; y: number }, release = true) {
  const from = await grip(p, sel);
  await p.mouse.move(from.x, from.y);
  await p.mouse.down();
  await p.mouse.move(to.x, to.y, { steps: 10 });
  if (release) await p.mouse.up();
}
const focused = (p: Page) => p.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute("aria-label") ?? "");
const focusedId = (p: Page) => p.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.id ?? "");
/** Espera o foco chegar onde `ok` diz; a falha diz o passo, o foco e a nota. */
async function focusOn(p: Page, ok: string, arg: unknown, what: string) {
  await p.waitForFunction(new Function("a", `return (${ok})(a)`) as (a: unknown) => unknown, arg, { timeout: 5_000 }).catch(async () =>
    assert.fail(`${what}: o foco está em "${await focused(p)}" (${await focusedId(p)})\n${await note()}`),
  );
}

const browser = await webkit.launch({ headless: true });
const checks: string[] = [];
try {
  await cli(["start", "--no-helper"]);
  await invoke("settings.set", { kiwicat: { overlay: false, show: true } });
  await invoke("notes.create", { folder: "Oficina", title: "Mover", content: seed(TITLES.pt) });

  for (const [lang, theme] of [["pt", "light"], ["en", "dark"]] as const) {
    const t = TITLES[lang];
    // Cada língua começa da nota do zero, com os títulos dela.
    const cur = await invoke<{ version: string }>("notes.get", { path: PATH });
    await invoke("notes.save", { path: PATH, content: seed(t), baseVersion: cur.version });
    await invoke("settings.set", { language: lang });
    const shots = join(out, lang);
    mkdirSync(shots, { recursive: true });
    const w = await openWindow(browser, ctx, { window: "hub", scale: 2, theme, width: 1300, height: 860, motion: false, browser: "webkit", ...pageClock, query: { day: D, time: NOW } });
    const p = w.page;
    page = p;
    try {
      await p.locator('.kn-tab[data-section="calendar"]').click();
      await p.locator(`${pane} .kn-cal-views [data-view="week"]`).click();
      await p.waitForSelector(item(t.saw));
      await scrollTo(p, 8);

      // 2.8. O Esc no meio do arrastar: a prévia volta, e soltar depois não grava.
      const was = await lineOf(t.saw);
      const sawBox = (await p.locator(item(t.saw)).boundingBox())!;
      const g = await grip(p, item(t.saw));
      await dragTo(p, item(t.saw), { x: g.x, y: g.y + 2 * HOUR_PX }, false);
      await p.waitForSelector(`${item(t.saw)}[data-dragging]`);
      assert.ok((await p.locator(item(t.saw)).boundingBox())!.y > sawBox.y + HOUR_PX, `${lang}: a prévia desce com o ponteiro`);
      await p.keyboard.press("Escape");
      await p.waitForSelector(`${item(t.saw)}[data-dragging]`, { state: "detached" });
      assert.ok(Math.abs((await p.locator(item(t.saw)).boundingBox())!.y - sawBox.y) < 2, `${lang}: o Esc volta o item ao lugar`);
      await p.mouse.up();
      await Bun.sleep(400);
      assert.equal(await lineOf(t.saw), was, `${lang}: soltar depois do Esc não grava`);
      checks.push(`${lang}: o Esc no meio do arrastar volta o item, e soltar depois não grava (${was.trim()})`);

      // 2.7. Das horas para a faixa do dia todo: o item fica só com o dia.
      await clear(p);
      const cell = (await p.locator(`${pane} .kn-cal-allday-cell[data-day="${d(2)}"]`).boundingBox())!;
      await dragTo(p, item(t.saw), { x: cell.x + cell.width / 2, y: cell.y + cell.height / 2 });
      await until(async () => (await lineOf(t.saw)).endsWith(`${t.saw} @ ${d(2)}`), `${lang}: das horas para o dia todo`);
      await p.waitForSelector(`${pane} .kn-cal-allday-cell[data-day="${d(2)}"] .kn-cal-item:has-text("${t.saw}")`);
      checks.push(`${lang}: arrastar das horas para a faixa do dia todo: ${(await lineOf(t.saw)).trim()}`);

      // 2.7. Da faixa do dia todo para as horas: começa no quarto de hora sob o ponteiro e dura uma hora.
      await clear(p);
      await scrollTo(p, 14);
      const col = (await p.locator(`${pane} .kn-cal-col[data-day="${D}"]`).boundingBox())!;
      const target = { x: col.x + col.width / 2, y: col.y + 15 * HOUR_PX + 10 };
      await dragTo(p, `${pane} .kn-cal-allday-cell .kn-cal-item:has-text("${t.yard}")`, target, false);
      // A prévia já está na coluna, como item com hora.
      await p.waitForSelector(`${pane} .kn-cal-col[data-day="${D}"] .kn-cal-item:has-text("${t.yard}")`);
      await p.screenshot({ path: join(shots, "dia-todo-para-as-horas.png") });
      await p.mouse.up();
      await until(async () => (await lineOf(t.yard)).endsWith(`${t.yard} @ ${D} 15:00-16:00`), `${lang}: do dia todo para as horas`);
      checks.push(`${lang}: arrastar da faixa do dia todo para as 15h: ${(await lineOf(t.yard)).trim()}`);

      // 1.7. As setas andam entre os itens: ↓ e ↑ na mesma coluna, → para o dia seguinte.
      await clear(p);
      await p.locator(item(t.door)).focus();
      await p.keyboard.press("ArrowDown");
      assert.match(await focused(p), new RegExp(t.yard), `${lang}: ↓ vai ao de baixo`);
      await p.keyboard.press("ArrowUp");
      assert.match(await focused(p), new RegExp(t.door), `${lang}: ↑ volta`);
      await p.keyboard.press("ArrowRight");
      const right = await p.evaluate(() => (document.activeElement as HTMLElement).closest<HTMLElement>("[data-day]")?.dataset.day);
      assert.equal(right, d(1), `${lang}: → vai a um item do dia seguinte (${await focused(p)})`);
      checks.push(`${lang}: as setas andam entre os itens (↓ ${t.yard}, ↑ ${t.door}, → um item de ${d(1)})`);

      // 1.8. O ⌥ + seta move o item com o foco: 15 min na vertical e um dia na horizontal, e o foco fica nele.
      await p.locator(item(t.door)).focus();
      await p.keyboard.press("Alt+ArrowDown");
      await until(async () => (await lineOf(t.door)).includes(`@ ${D} 13:15-14:15`), `${lang}: ⌥↓`);
      await focusOn(p, "(s) => document.activeElement?.getAttribute('aria-label')?.includes(s)", t.door, `${lang}: o foco fica no item depois do ⌥↓`);
      await p.keyboard.press("Alt+ArrowDown");
      await p.keyboard.press("Alt+ArrowRight");
      await until(async () => (await lineOf(t.door)).includes(`@ ${d(1)} 13:30-14:30`), `${lang}: ⌥↓ e ⌥→`);
      await focusOn(p, "(s) => document.activeElement?.getAttribute('aria-label')?.includes(s)", t.door, `${lang}: o foco fica no item depois do ⌥→`);
      await p.screenshot({ path: join(shots, "mover-pelo-teclado.png") });
      { const dark = await ifDark(p, theme, pane, `${lang}: a Semana depois de mover pelo teclado`); if (dark) checks.push(dark); }
      checks.push(`${lang}: o ⌥ + seta move e o foco fica no item: ${(await lineOf(t.door)).trim()}`);

      // lead #35123. Uma vez da repetição: o arrastar pergunta; o Esc volta, e "só esta vez" muda só ela.
      await clear(p);
      await scrollTo(p, 7);
      const occ = (n: number) => `${pane} .kn-cal-main .kn-cal-item[data-id$="~${d(n)}"]:has-text("${t.hens}")`;
      const s0 = await lineOf(t.hens, true);
      let o = await grip(p, occ(3));
      await dragTo(p, occ(3), { x: o.x, y: o.y + HOUR_PX });
      const ask = p.locator(`${pane} .kn-cal-move-ask`);
      await ask.waitFor();
      assert.match((await ask.textContent()) ?? "", lang === "pt" ? /só esta vez ou a série/ : /only this time or the series/);
      await focusOn(p, "(s) => document.activeElement?.closest(s)", `${pane} .kn-cal-move-ask`, `${lang}: a pergunta recebe o foco`);
      await p.screenshot({ path: join(shots, "mover-repeticao.png") });
      { const dark = await ifDark(p, theme, "body", `${lang}: a pergunta da repetição`); if (dark) checks.push(dark); }
      await p.keyboard.press("Escape");
      await ask.waitFor({ state: "detached" });
      await Bun.sleep(300);
      assert.equal(await lineOf(t.hens, true), s0, `${lang}: o Esc na pergunta não grava`);
      await clear(p);
      o = await grip(p, occ(3));
      await dragTo(p, occ(3), { x: o.x, y: o.y + HOUR_PX });
      await ask.locator('[data-scope="once"]').click();
      await until(async () => (await lineOf(t.hens, true)).includes(`⏭ ${d(3)}`) && (await lineOf(t.hens)).includes(`${t.hens} @ ${d(3)} 09:00`), `${lang}: só esta vez`);
      assert.ok((await lineOf(t.hens, true)).includes(`@ ${d(1)} 08:00`), `${lang}: a série fica: ${await lineOf(t.hens, true)}`);
      checks.push(`${lang}: arrastar uma vez da repetição pergunta; o Esc volta, e "só esta vez" muda só ela: ${(await lineOf(t.hens)).trim()}`);

      // lead #35123. O ⌥ + seta numa vez da repetição pergunta também; as teclas somam, e "a série" leva todas.
      await clear(p);
      await p.locator(occ(4)).focus();
      await p.keyboard.press("Alt+ArrowDown");
      await ask.waitFor();
      await focusOn(p, "(s) => document.activeElement?.closest(s)", `${pane} .kn-cal-move-ask`, `${lang}: a pergunta recebe o foco`);
      await p.keyboard.press("Alt+ArrowDown");
      await ask.locator('[data-scope="series"]').click();
      await until(async () => (await lineOf(t.hens, true)).includes(`@ ${d(1)} 08:30`), `${lang}: a série pelo teclado`);
      await focusOn(p, "([s, id]) => document.activeElement?.dataset.id?.endsWith(id) && document.activeElement?.textContent?.includes(s)", [t.hens, `~${d(4)}`], `${lang}: o foco volta à vez de ${d(4)} depois de "a série"`);
      checks.push(`${lang}: o ⌥↓ duas vezes numa vez da repetição pergunta, e "a série" leva todas: ${(await lineOf(t.hens, true)).trim()} (o foco fica em ${await focusedId(p)})`);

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
}
