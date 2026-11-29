// Desfazer, refazer e duplicar no Calendário (T34767, spec #34706, régua 1.12 e 11.6): o ⌘Z desfaz mover, esticar,
// editar e apagar, com o aviso "Desfeito: …", e o ⇧⌘Z refaz; o Duplicar do cartão e o ⌘D copiam o item logo abaixo, e
// o foco vai à cópia. Em pt (claro) e en (escuro), no WebKit headless, com dados num tmp:
// `bun scripts/calendar-undo-check.ts [pasta dos prints]`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Page, webkit } from "playwright-core";
import { connect, request } from "./cli";
import { NOW, pageClock } from "./calendar-today";
import { ifDark } from "./calendar-dark";
import { openWindow, type UiContext } from "./ui-page";

const app = resolve(import.meta.dir, "..");
const data = mkdtempSync(join(tmpdir(), "kiwi-cal-undo-"));
const out = resolve(process.argv[2] ?? mkdtempSync(join(tmpdir(), "kiwi-cal-undo-shots-")));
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

// O "hoje" da tela é fixo (`?day=`): uma quarta.
const D = "2026-12-02";
const HOUR_PX = 48;
const PATH = "Oficina/Desfazer.md";
const TITLES = {
  pt: { saw: "Afiar a serra", door: "Lixar a porta", gate: "Pintar o portão", renamed: "Pintar o portão de verde", made: "Furar a parede" },
  en: { saw: "Sharpen the saw", door: "Sand the door", gate: "Paint the gate", renamed: "Paint the gate green", made: "Drill the wall" },
} as const;
const WORDS = {
  pt: { undone: "Desfeito", redone: "Refeito", move: "mover", resize: "esticar", edit: "editar", del: "apagar", dup: "Duplicado", create: "criar" },
  en: { undone: "Undone", redone: "Redone", move: "move", resize: "resize", edit: "edit", del: "delete", dup: "Duplicated", create: "create" },
} as const;
const seed = (t: (typeof TITLES)["pt" | "en"]) =>
  `# Desfazer\n\n- [ ] ${t.saw} @ ${D} 09:00-10:00\n  - a lima fina\n- [ ] ${t.door} @ ${D} 13:00-14:00\n- [ ] ${t.gate} @ ${D} 16:00-17:00\n`;

const pane = '.kn-hub-pane[data-section="calendar"]';
const item = (title: string) => `${pane} .kn-cal-main .kn-cal-item:has-text("${title}")`;
const note = async () => (await invoke<{ content: string }>("notes.get", { path: PATH })).content;
const lines = async (title: string) => (await note()).split("\n").filter((l) => l.includes(`${title} @`));
const lineOf = async (title: string) => (await lines(title))[0] ?? "";
/** A nota que o + Novo do projeto Oficina faz nascer (T36278): o conteúdo, ou `null` se não existe. */
const MADE = "Oficina/Pendências.md";
const made = async () => {
  const r = await ctx.send({ cmd: "invoke", cap: "notes.get", args: { path: MADE } });
  return r.ok ? (r.value as { content: string }).content : null;
};
let page: Page | null = null;
const notices = async () => (page ? await page.locator(`${pane} .kn-cal-notice`).allTextContents() : []);
/** Espera a nota (ou a tela) chegar onde `ok` diz; a falha diz a nota, o aviso e o foco. */
async function until(ok: () => Promise<boolean>, what: string) {
  for (let n = 0; !(await ok()); n++) {
    if (n >= 60) assert.fail(`${what}:\n${await note()}\nna tela: ${JSON.stringify(await notices())} · foco: ${page ? await focused(page) : ""}`);
    await Bun.sleep(100);
  }
}
/** O aviso da tela diz `want` (o "Desfeito: mover …"). */
const says = (want: RegExp, what: string) => until(async () => (await notices()).some((n) => want.test(n)), what);

async function clear(p: Page) {
  await p.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await p.mouse.move(2, 2);
  // O cartão que abriu pelo foco só some quando o ponteiro sai dele (#35627): se ele ficou, o ponteiro passa por ele e sai.
  const card = p.locator(`${pane} .kn-cal-card`);
  if (await card.waitFor({ state: "detached", timeout: 2_000 }).then(() => false, () => true)) {
    await card.hover();
    await p.mouse.move(2, 2);
    await card.waitFor({ state: "detached", timeout: 5_000 });
  }
}
const scrollTo = (p: Page, h: number) =>
  p.evaluate(([s, top]) => { document.querySelector(s)!.scrollTop = top; }, [`${pane} .kn-cal-scroll`, (h - 1) * HOUR_PX] as const);
const focused = (p: Page) => p.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute("aria-label") ?? "");
const focusedId = (p: Page) => p.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.id ?? "");
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const browser = await webkit.launch({ headless: true });
const checks: string[] = [];
try {
  await cli(["start", "--no-helper"]);
  await invoke("settings.set", { kiwicat: { overlay: false, show: true } });
  await invoke("notes.create", { folder: "Oficina", title: "Desfazer", content: seed(TITLES.pt) });

  for (const [lang, theme] of [["pt", "light"], ["en", "dark"]] as const) {
    const t = TITLES[lang];
    const w8 = WORDS[lang];
    const cur = await invoke<{ version: string }>("notes.get", { path: PATH });
    await invoke("notes.save", { path: PATH, content: seed(t), baseVersion: cur.version });
    const start = await note();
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

      // 1.12. Mover (⌥↓), e o ⌘Z fora do item volta; o ⇧⌘Z refaz, e o ⌘Z de novo desfaz.
      await p.locator(item(t.saw)).focus();
      await p.keyboard.press("Alt+ArrowDown");
      await until(async () => (await lineOf(t.saw)).includes(`@ ${D} 09:15-10:15`), `${lang}: ⌥↓`);
      await clear(p);
      await p.keyboard.press("Meta+z");
      await until(async () => (await lineOf(t.saw)).includes(`@ ${D} 09:00-10:00`), `${lang}: ⌘Z do mover`);
      await says(new RegExp(`${w8.undone}: ${w8.move} “${esc(t.saw)}”`), `${lang}: o aviso do Desfazer do mover`);
      // O aviso de sucesso tem o tom neutro, não o vermelho do erro (revisão do T34767).
      assert.equal(await p.locator(`${pane} .kn-cal-notice`).first().getAttribute("data-tone"), "info", `${lang}: o Desfeito no tom neutro`);
      await p.screenshot({ path: join(shots, "desfeito-mover.png") });
      { const dark = await ifDark(p, theme, pane, `${lang}: o aviso do Desfeito`); if (dark) checks.push(dark); }
      await p.keyboard.press("Meta+Shift+z");
      await until(async () => (await lineOf(t.saw)).includes(`@ ${D} 09:15-10:15`), `${lang}: ⇧⌘Z do mover`);
      await says(new RegExp(`${w8.redone}: ${w8.move} “${esc(t.saw)}”`), `${lang}: o aviso do Refazer`);
      await p.keyboard.press("Meta+z");
      await until(async () => (await note()) === start, `${lang}: o ⌘Z depois do Refazer volta a nota igual`);
      checks.push(`${lang}: mover com o ⌥↓, o ⌘Z volta ("${w8.undone}: ${w8.move} …"), o ⇧⌘Z refaz e o ⌘Z de novo deixa a nota igual`);

      // 1.12. Esticar pela borda de baixo, e o ⌘Z volta o fim.
      await p.locator(item(t.door)).first().hover();
      const bb = await p.locator(`${item(t.door)} .kn-cal-resize:not(.kn-cal-resize-top)`).first().boundingBox();
      assert.ok(bb, `${lang}: a borda de baixo`);
      await p.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2);
      await p.mouse.down();
      await p.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2 + HOUR_PX, { steps: 8 });
      await p.mouse.up();
      await until(async () => (await lineOf(t.door)).includes(`@ ${D} 13:00-15:00`), `${lang}: esticar`);
      await clear(p);
      await p.keyboard.press("Meta+z");
      await until(async () => (await lineOf(t.door)).includes(`@ ${D} 13:00-14:00`), `${lang}: ⌘Z do esticar`);
      await says(new RegExp(`${w8.undone}: ${w8.resize} “${esc(t.door)}”`), `${lang}: o aviso do Desfazer do esticar`);
      checks.push(`${lang}: esticar até as 15h e o ⌘Z volta às 14h ("${w8.undone}: ${w8.resize} …")`);

      // 1.12. Editar o título no cartão; o ⌘Z dentro do campo é do texto, e fora dele volta o título na nota.
      await p.locator(item(t.gate)).first().hover({ position: { x: 8, y: 8 } });
      await p.waitForSelector(`${pane} .kn-cal-card`);
      await p.locator(`${pane} .kn-cal-card .kn-cal-edit`).click();
      const title = `${pane} .kn-cal-card .kn-cal-editor input[name="title"]`;
      await p.waitForSelector(title);
      await p.fill(title, t.renamed);
      await p.keyboard.press("Enter");
      await until(async () => (await lineOf(t.renamed)).includes(`@ ${D} 16:00-17:00`), `${lang}: o título novo`);
      await clear(p);
      await p.keyboard.press("Meta+z");
      await until(async () => !(await note()).includes(t.renamed) && (await lineOf(t.gate)).includes(`@ ${D} 16:00-17:00`), `${lang}: ⌘Z do título`);
      await says(new RegExp(`${w8.undone}: ${w8.edit} “${esc(t.gate)}”`), `${lang}: o aviso do Desfazer do editar`);
      checks.push(`${lang}: o título editado no cartão, e o ⌘Z o volta ("${w8.undone}: ${w8.edit} …")`);

      // 1.12. Apagar com Delete no item, ⌘Z volta (com o texto embaixo), ⇧⌘Z apaga de novo, ⌘Z volta.
      await p.locator(item(t.saw)).focus();
      await p.keyboard.press("Delete");
      await until(async () => !(await note()).includes(t.saw), `${lang}: Delete`);
      await clear(p);
      await p.keyboard.press("Meta+z");
      await until(async () => (await note()) === start, `${lang}: ⌘Z do apagar (a linha e o texto)`);
      await says(new RegExp(`${w8.undone}: ${w8.del} “${esc(t.saw)}”`), `${lang}: o aviso do Desfazer do apagar`);
      await p.keyboard.press("Meta+Shift+z");
      await until(async () => !(await note()).includes(t.saw), `${lang}: ⇧⌘Z do apagar`);
      await p.keyboard.press("Meta+z");
      await until(async () => (await note()) === start, `${lang}: ⌘Z depois do Refazer do apagar`);
      checks.push(`${lang}: apagar com Delete, ⌘Z volta a linha e o texto, ⇧⌘Z apaga de novo, ⌘Z volta`);

      // A barra "Apagado: … [Desfazer]" sai quando outra mudança entra na pilha: apagar a serra, mover a porta, e a barra
      // sumiu; o ⌘Z volta a porta, e o seguinte, a serra (revisão do T34767).
      await p.locator(item(t.saw)).first().focus();
      await p.keyboard.press("Delete");
      await until(async () => !(await note()).includes(t.saw), `${lang}: Delete da serra`);
      await p.waitForSelector(`${pane} .kn-cal-notice[data-undo]`);
      assert.equal(await p.locator(`${pane} .kn-cal-notice[data-undo]`).getAttribute("data-tone"), "info", `${lang}: o Apagado no tom neutro`);
      await p.locator(item(t.door)).first().focus();
      await p.keyboard.press("Alt+ArrowDown");
      await until(async () => (await lineOf(t.door)).includes(`@ ${D} 13:15-14:15`), `${lang}: ⌥↓ da porta`);
      await p.waitForSelector(`${pane} .kn-cal-notice[data-undo]`, { state: "detached", timeout: 5_000 }).catch(async () =>
        assert.fail(`${lang}: a barra do apagar ainda está na tela depois de mover outro item: ${JSON.stringify(await notices())}`),
      );
      await clear(p);
      await p.keyboard.press("Meta+z");
      await until(async () => (await lineOf(t.door)).includes(`@ ${D} 13:00-14:00`) && !(await note()).includes(t.saw), `${lang}: o ⌘Z volta a porta, e a serra segue apagada`);
      await p.keyboard.press("Meta+z");
      await until(async () => (await note()) === start, `${lang}: o ⌘Z seguinte volta a serra`);
      checks.push(`${lang}: apagar e depois mover outro item tira a barra do apagar; o ⌘Z volta o mover, e o seguinte, o apagado`);

      // 11.6. O ⌘D no item duplica logo abaixo, com o texto, e o foco vai à cópia; o ⌘Z tira a cópia.
      await p.waitForSelector(item(t.saw));
      await p.locator(item(t.saw)).first().focus();
      const was = await focusedId(p);
      await p.keyboard.press("Meta+d");
      await until(async () => (await lines(t.saw)).length === 2, `${lang}: ⌘D`);
      assert.ok((await note()).includes(`- [ ] ${t.saw} @ ${D} 09:00-10:00\n  - a lima fina\n- [ ] ${t.saw} @ ${D} 09:00-10:00\n  - a lima fina\n`), `${lang}: a cópia logo abaixo, com o texto:\n${await note()}`);
      await says(new RegExp(`${w8.dup}: “${esc(t.saw)}”`), `${lang}: o aviso do Duplicar`);
      await p.waitForFunction(([s, id]) => (document.activeElement as HTMLElement | null)?.getAttribute("aria-label")?.includes(s) && (document.activeElement as HTMLElement).dataset.id !== id, [t.saw, was] as const, { timeout: 5_000 }).catch(async () =>
        assert.fail(`${lang}: o foco vai à cópia: está em ${await focusedId(p)} (o original é ${was})`),
      );
      await p.screenshot({ path: join(shots, "duplicar.png") });
      await p.keyboard.press("Alt+ArrowDown");
      await until(async () => (await lines(t.saw)).some((l) => l.includes(`@ ${D} 09:15-10:15`)), `${lang}: o ⌥↓ move a cópia`);
      await clear(p);
      await p.keyboard.press("Meta+z");
      await p.keyboard.press("Meta+z");
      await until(async () => (await note()) === start, `${lang}: dois ⌘Z tiram o mover e a cópia`);
      checks.push(`${lang}: o ⌘D duplica logo abaixo (com o texto), o foco vai à cópia e o ⌥↓ a move; dois ⌘Z deixam a nota igual`);

      // 11.6. O Duplicar do cartão, ao lado do Editar.
      await p.locator(item(t.door)).first().hover({ position: { x: 8, y: 8 } });
      await p.waitForSelector(`${pane} .kn-cal-card`);
      const dup = p.locator(`${pane} .kn-cal-card .kn-cal-acts [data-duplicate]`);
      await dup.waitFor();
      await p.screenshot({ path: join(shots, "duplicar-cartao.png") });
      { const dark = await ifDark(p, theme, pane, `${lang}: o cartão do duplicado`); if (dark) checks.push(dark); }
      await dup.click();
      await until(async () => (await lines(t.door)).length === 2, `${lang}: o Duplicar do cartão`);
      await clear(p);
      await p.keyboard.press("Meta+z");
      await until(async () => (await note()) === start, `${lang}: ⌘Z do Duplicar do cartão`);
      checks.push(`${lang}: o Duplicar do cartão copia, e o ⌘Z tira a cópia`);

      // 1.12 (T36278). O + Novo entra na pilha: mover a porta, criar no projeto Oficina (a nota Pendências nasce), e o
      // ⌘Z tira só o item novo (a nota vai à lixeira, a porta segue movida); o ⇧⌘Z o traz; mais dois ⌘Z deixam tudo igual.
      await p.locator(item(t.door)).first().focus();
      await p.keyboard.press("Alt+ArrowDown");
      await until(async () => (await lineOf(t.door)).includes(`@ ${D} 13:15-14:15`), `${lang}: ⌥↓ da porta antes do + Novo`);
      await clear(p);
      const form = `${pane} .kn-cal-newform`;
      await p.locator(`${pane} .kn-cal-new`).click();
      await p.waitForSelector(form);
      await p.selectOption(`${form} select[name="project"]`, "Oficina");
      await p.fill(`${form} input[name="day"]`, D);
      await p.fill(`${form} input[name="time"]`, "11:00");
      await p.locator(`${form} input[name="title"]`).focus();
      await p.keyboard.type(t.made);
      await p.keyboard.press("Enter");
      await p.waitForSelector(form, { state: "detached" });
      await until(async () => (await made())?.includes(`${t.made} @ ${D} 11:00`) ?? false, `${lang}: o + Novo cria na Oficina/Pendências.md`);
      await p.waitForSelector(item(t.made));
      const created = (await made())!;
      await clear(p);
      await p.keyboard.press("Meta+z");
      await until(async () => (await made()) === null, `${lang}: o ⌘Z do + Novo leva a nota nova à lixeira`);
      await says(new RegExp(`${w8.undone}: ${w8.create} “${esc(t.made)}”`), `${lang}: o aviso do Desfazer do criar`);
      await p.waitForSelector(item(t.made), { state: "detached" });
      assert.ok((await lineOf(t.door)).includes(`@ ${D} 13:15-14:15`), `${lang}: o ⌘Z do + Novo não mexe no mover de antes`);
      await p.screenshot({ path: join(shots, "desfeito-criar.png") });
      { const dark = await ifDark(p, theme, pane, `${lang}: o Desfeito do criar`); if (dark) checks.push(dark); }
      await p.keyboard.press("Meta+Shift+z");
      await until(async () => (await made()) === created, `${lang}: o ⇧⌘Z do + Novo traz a nota igual`);
      await says(new RegExp(`${w8.redone}: ${w8.create} “${esc(t.made)}”`), `${lang}: o aviso do Refazer do criar`);
      await p.waitForSelector(item(t.made));
      await p.keyboard.press("Meta+z");
      await until(async () => (await made()) === null, `${lang}: o ⌘Z depois do Refazer tira de novo`);
      await p.keyboard.press("Meta+z");
      await until(async () => (await note()) === start, `${lang}: o ⌘Z seguinte volta o mover de antes`);
      checks.push(`${lang}: o + Novo entra na pilha: o ⌘Z tira só o item novo ("${w8.undone}: ${w8.create} …", a nota nova à lixeira), o ⇧⌘Z o traz, e o mover de antes fica para o ⌘Z seguinte`);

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
