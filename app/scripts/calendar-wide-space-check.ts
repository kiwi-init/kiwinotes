// T34741 (spec #34706, pontos 1 e 8): o painel largo do Calendário no hub de verdade, com o headless, o agente falso
// (`/diga`) e notas inventadas. Nunca abre janela, nem liga o mic, nem o agente de verdade.
// - Sem espaço morto: com o painel largo aberto, a grade vai até o painel, com a folga de sempre (14 px) e nenhuma
//   faixa vazia, em 4 larguras e nas 4 vistas (Dia, Semana, Mês, Agenda). O painel do Kiwi (`.kn-cal-side`) estica
//   embaixo do painel largo, em vez de guardar o lugar dele ao lado.
// - O Kiwi por cima: com o painel largo aberto e o balão do Kiwi à vista, cada ponto onde o Kiwi ou o balão cruzam o
//   painel mostra o Kiwi (ou o balão), nunca o painel.
// - Na janela estreita (9.4): o painel do Kiwi recolhe e a grade fica com o corpo todo; o botão do Kiwi, na barra, abre o
//   painel por cima da grade, e o Esc ou um clique fora o fecham. Na janela larga, o painel fica ao lado, sem botão.
// Prints em pt e en. Da raiz do app: `bun scripts/calendar-wide-space-check.ts [pasta]`. Pegue `kiwi lock bench`.
// - Na janela estreita (T35144), a 1300, 900 e 760 px, no claro e no escuro: a barra de cima sem nada por cima de nada
//   nem cortado, o painel largo por cima da grade quando ela ficaria com menos de 300 px, e o cartão do hover que fecha
//   quando a janela muda de tamanho.
// `ONLY=space|kiwi|narrow|estreita` (separados por vírgula) roda só essas partes, para a mutação.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { webkit, type Page } from "playwright-core";
import { connect, request } from "./cli";
import { at, day as today, pageClock, todayEnv, todayQuery } from "./calendar-today";
import { ifDark } from "./calendar-dark";
import { openWindow, peekKiwi, type UiContext } from "./ui-page";
import { fakeRegistry } from "../src/agent/fake/registry";

const app = resolve(import.meta.dir, "..");
const out = resolve(process.argv[2] ?? join(tmpdir(), "kiwi-T34741-calendario"));
mkdirSync(out, { recursive: true });

const WIDTHS = [900, 1100, 1300, 1600];
/** As larguras do 9.4: duas estreitas (o painel recolhe) e uma larga (ele fica ao lado). */
const NARROW = [760, 900, 1300];
const ONLY = new Set((process.env.ONLY ?? "space,kiwi,narrow,estreita").split(",").map((x) => x.trim()));
const VIEWS = ["day", "week", "month", "agenda"] as const;
/** A folga entre a grade e o que fica à direita dela (o `gap` do `.kn-cal-body`). */
const GAP = 14;
const pane = '.kn-hub-pane[data-section="calendar"]';
const item = (title: string) => `${pane} .kn-cal-item:has-text("${title}")`;

/** Os dados de uma língua: o headless, o agente falso pronto e as notas inventadas. */
async function start(lang: "pt" | "en") {
  const data = mkdtempSync(join(tmpdir(), `kiwi-cal-wide-${lang}-`));
  writeFileSync(join(data, "settings.json"), JSON.stringify({ version: 1, firstRun: "done", language: lang }));
  const registry = fakeRegistry([
    { name: "@agentclientprotocol/claude-agent-acp", version: "0.106.0", files: { "dist/index.js": "" } },
    { name: "zod", version: "4.6.7", files: { "index.js": "" } },
  ]);
  const packages = join(data, "packages.json");
  writeFileSync(packages, JSON.stringify(registry.pinned));
  const env = {
    ...process.env, ...todayEnv, KIWI_FAKE_AGENT: "1", KIWI_ADAPTER_REGISTRY: registry.url, KIWI_ADAPTER_PACKAGES: packages,
    KIWI_SYSTEM_LANG: lang === "en" ? "en-US" : "pt-BR", KIWI_LANGUAGE_CHOICE: "1",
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
    await invoke("agent.enable", { consent: true });
    await invoke("agent.download");
    await invoke("agent.configure", { onboarding: { state: "done" } });
    await invoke("settings.set", { kiwicat: { overlay: false, show: true } });
    for (let n = 0; (await invoke("agent.status")).adapter.phase !== "ready"; n++) { assert.ok(n < 200); await Bun.sleep(100); }
    const day = today();
    const at14 = at(0, 14);
    await invoke("notes.create", { folder: "Projeto X", title: "Pendências", content: `# Pendências\n\n- [ ] Revisar o orçamento @ ${day} 10:00\n- [ ] Escolher o fornecedor\n` });
    await invoke("notes.create", { folder: "Reuniões", title: "Revisão do Projeto X", content: `---\ntype: meeting\ndate: "${day}"\nstart: "${at14}"\nduration: 1800\nparticipants: [Ana, Bruno]\n---\n\nPauta: o orçamento e a data da entrega.\n` });
  } catch (e) {
    await stop();
    throw e;
  }
  return { ctx, invoke, stop };
}

/** O painel largo aberto no item da reunião, parado (o `data-state` sai de `opening` no fim da animação). */
async function openWide(p: Page) {
  const tile = p.locator(item("Revisão do Projeto X")).first();
  await tile.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
  await tile.hover({ position: { x: 8, y: 8 } });
  await p.waitForSelector(`${pane} .kn-cal-card .kn-cal-expand`);
  await p.locator(`${pane} .kn-cal-card .kn-cal-expand`).click();
  await p.waitForSelector(`${pane} .kn-cal-wide[data-state="open"]`);
  // A grade e o painel do Kiwi terminam de mudar junto com o painel largo.
  await p.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
}
async function closeWide(p: Page) {
  await p.locator(`${pane} .kn-cal-collapse`).click();
  await p.waitForSelector(`${pane} .kn-cal-wide`, { state: "detached" });
}

/** A grade, o painel largo e a faixa entre eles. `dead`: o que sobra além da folga de 14 px (tem que ser 0). */
const space = (p: Page) => p.evaluate((sel) => {
  const box = (s: string) => {
    const e = document.querySelector(`${sel} ${s}`);
    if (!e) return null;
    const b = e.getBoundingClientRect();
    return { left: Math.round(b.left * 10) / 10, right: Math.round(b.right * 10) / 10, width: Math.round(b.width * 10) / 10 };
  };
  const main = box(".kn-cal-main")!;
  const wide = box(".kn-cal-wide")!;
  const body = box(".kn-cal-body")!;
  return { main, wide, body, side: box(".kn-cal-side"), between: Math.round((wide.left - main.right) * 10) / 10 };
}, pane);

/**
 * Onde o Kiwi e o balão cruzam o painel largo, quem está por cima em cada ponto (uma grade de 6 × 6 em cada cruzamento).
 * O Kiwi e o balão deixam o clique passar (`pointer-events: none`); só para a medida, eles o pegam de volta.
 */
const onTop = (p: Page) => p.evaluate((sel) => {
  const style = document.createElement("style");
  style.textContent = ".kn-kiwicat, .kn-kiwicat *, .kn-bubble-slot, .kn-bubble-slot * { pointer-events: auto !important; }";
  document.head.append(style);
  try {
    const wide = document.querySelector(`${sel} .kn-cal-wide`)!.getBoundingClientRect();
    const res: { who: string; crossed: number; hidden: { x: number; y: number; top: string }[] } [] = [];
    for (const [who, s] of [["kiwi", ".kn-kiwicat"], ["balão", ".kn-bubble-slot:not([data-phase='exit'])"]] as const) {
      const el = document.querySelector(s);
      const r = el?.getBoundingClientRect();
      const x0 = Math.max(wide.left, r?.left ?? 0) + 2, x1 = Math.min(wide.right, r?.right ?? 0) - 2;
      const y0 = Math.max(wide.top, r?.top ?? 0) + 2, y1 = Math.min(wide.bottom, r?.bottom ?? 0) - 2;
      const hidden: { x: number; y: number; top: string }[] = [];
      let crossed = 0;
      if (el && x1 > x0 && y1 > y0) {
        for (let i = 0; i <= 5; i++) for (let j = 0; j <= 5; j++) {
          const x = x0 + ((x1 - x0) * i) / 5, y = y0 + ((y1 - y0) * j) / 5;
          // Só os pontos do Kiwi (ou do balão) de fato: o desenho dele, não o vazio da caixa.
          const mine = document.elementsFromPoint(x, y).some((e) => el.contains(e) && e !== el);
          if (!mine) continue;
          crossed++;
          const top = document.elementFromPoint(x, y);
          // Coberto é o ponto em que uma camada do Calendário (o painel largo, um cartão) fica por cima. A barra de
          // rolagem do app (`.kn-scrollbars`, fixa e acima de tudo) aparece por 700 ms depois de qualquer rolagem, e não
          // é do Calendário.
          if (!top || (!el.contains(top) && !!top.closest(sel))) hidden.push({ x: Math.round(x), y: Math.round(y), top: top ? `${top.tagName.toLowerCase()}.${[...top.classList].join(".")}` : "nada" });
        }
      }
      res.push({ who, crossed, hidden });
    }
    return res;
  } finally {
    style.remove();
  }
}, pane);

/** A grade, o corpo e o painel do Kiwi, e o botão do Kiwi na barra. */
const narrowBoxes = (p: Page) => p.evaluate((sel) => {
  const box = (s: string) => {
    const e = document.querySelector<HTMLElement>(`${sel} ${s}`);
    if (!e || getComputedStyle(e).display === "none") return null;
    const b = e.getBoundingClientRect();
    return { left: Math.round(b.left), right: Math.round(b.right), width: Math.round(b.width), top: Math.round(b.top), bottom: Math.round(b.bottom) };
  };
  return { body: box(".kn-cal-body")!, main: box(".kn-cal-main")!, side: box(".kn-cal-side"), toggle: box(".kn-cal-kiwi-toggle") };
}, pane);

/** 9.4: o painel do Kiwi recolhe na janela estreita, abre pelo botão por cima da grade e fecha com o Esc e o clique fora. */
async function narrowStep(p: Page, lang: string, width: number): Promise<string> {
  const where = `${lang} ${width} px`;
  await p.waitForSelector(`${pane}:not([hidden]) .kn-cal .kn-cal-kiwi`, { state: "attached" });
  await p.locator(`${pane} .kn-cal-views [data-view="week"]`).click();
  await p.waitForSelector(item("Revisão do Projeto X"));
  const b = await narrowBoxes(p);
  const fits = b.body.width >= 288 + 14 + 560;
  if (fits) {
    // Larga: o painel ao lado, com a largura de sempre, e nenhum botão.
    assert.ok(b.side && Math.abs(b.side.width - 288) <= 1, `${where}: o painel do Kiwi devia ficar ao lado com 288 px: ${JSON.stringify(b)}`);
    assert.equal(b.toggle, null, `${where}: o botão do Kiwi não devia aparecer com o painel ao lado`);
    assert.ok(Math.abs(b.side.left - b.main.right - 14) <= 1, `${where}: a folga entre a grade e o painel: ${JSON.stringify(b)}`);
    if (lang === "pt" || width === 1300) await p.screenshot({ path: join(out, `estreita-${width}-${lang}.png`) });
    return `o corpo com ${b.body.width} px: o painel do Kiwi fica ao lado (288 px), sem o botão`;
  }
  // Estreita: o painel recolhe, e a grade fica com o corpo todo.
  assert.equal(b.side, null, `${where}: o painel do Kiwi devia recolher (o corpo tem ${b.body.width} px): ${JSON.stringify(b)}`);
  assert.ok(Math.abs(b.main.width - b.body.width) <= 1, `${where}: a grade devia ocupar o corpo todo: ${JSON.stringify(b)}`);
  assert.ok(b.toggle, `${where}: falta o botão do Kiwi na barra`);
  await p.screenshot({ path: join(out, `estreita-${width}-${lang}.png`) });
  const toggle = p.locator(`${pane} .kn-cal-kiwi-toggle`);
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  // O botão abre o painel por cima da grade, à direita, dentro do corpo.
  await toggle.click();
  await p.waitForSelector(`${pane} .kn-cal[data-kiwi-open] .kn-cal-side`);
  await p.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
  const o = await narrowBoxes(p);
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  assert.ok(o.side, `${where}: o botão não abriu o painel do Kiwi`);
  assert.ok(o.side.width <= 288 && o.side.width >= Math.min(288, o.body.width) - 1, `${where}: a largura do painel aberto: ${JSON.stringify(o)}`);
  assert.ok(o.side.right <= o.body.right + 1 && o.side.left >= o.body.left - 1 && o.side.top >= o.body.top - 1 && o.side.bottom <= o.body.bottom + 1, `${where}: o painel aberto saiu do corpo: ${JSON.stringify(o)}`);
  assert.ok(Math.abs(o.main.width - o.body.width) <= 1, `${where}: a grade não devia encolher com o painel aberto por cima: ${JSON.stringify(o)}`);
  const onTopOf = await p.evaluate(({ sel, x, y }) => {
    const top = document.elementFromPoint(x, y);
    return !!top && !!document.querySelector(`${sel} .kn-cal-side`)?.contains(top);
  }, { sel: pane, x: (o.side.left + o.side.right) / 2, y: o.side.top + 30 });
  assert.ok(onTopOf, `${where}: o painel aberto não está por cima da grade`);
  await p.screenshot({ path: join(out, `estreita-${width}-${lang}-aberto.png`) });
  // O Esc fecha e devolve o foco ao botão.
  await p.keyboard.press("Escape");
  await p.waitForSelector(`${pane} .kn-cal:not([data-kiwi-open])`);
  assert.equal(await narrowBoxes(p).then((x) => x.side), null, `${where}: o Esc não fechou o painel`);
  assert.ok(await toggle.evaluate((el) => document.activeElement === el), `${where}: o foco não voltou ao botão do Kiwi`);
  // Um clique dentro do painel não o fecha; um clique na grade, sim.
  await toggle.click();
  await p.waitForSelector(`${pane} .kn-cal[data-kiwi-open]`);
  await p.locator(`${pane} .kn-cal-side .kn-cal-kiwi-card`).first().click({ position: { x: 4, y: 4 } });
  assert.ok(await p.locator(`${pane} .kn-cal[data-kiwi-open]`).count(), `${where}: um clique dentro do painel o fechou`);
  await p.mouse.click(o.main.left + 80, o.main.top + 200);
  await p.waitForSelector(`${pane} .kn-cal:not([data-kiwi-open])`);
  return `o corpo com ${b.body.width} px: o painel do Kiwi recolhe, a grade fica com ${b.main.width} px, e o botão o abre por cima (${o.side.width} px), com o Esc e o clique fora fechando`;
}

/** A barra de cima: cada controle, onde fica, e se o texto dele cabe. */
const toolBoxes = (p: Page) => p.evaluate((sel) => {
  const tool = document.querySelector(`${sel} .kn-cal-tool`)!.getBoundingClientRect();
  const pane = document.querySelector(sel)!.getBoundingClientRect();
  const parts = [...document.querySelectorAll<HTMLElement>(`${sel} .kn-cal-tool > .kn-cal-title, ${sel} .kn-cal-tool > button, ${sel} .kn-cal-tool .kn-cal-ask, ${sel} .kn-cal-tool .kn-cal-views button, ${sel} .kn-cal-tool > .kn-cal-new`)]
    .filter((e) => getComputedStyle(e).display !== "none")
    .map((e) => {
      const b = e.getBoundingClientRect();
      return { name: (e.className.split(" ").pop() ?? "") + (e.dataset.view ? `:${e.dataset.view}` : ""), left: Math.round(b.left), right: Math.round(b.right), top: Math.round(b.top), bottom: Math.round(b.bottom), cut: e.scrollWidth > e.clientWidth + 1 && !e.classList.contains("kn-cal-ask") };
    });
  const input = document.querySelector<HTMLElement>(`${sel} .kn-cal-ask-input`);
  return { tool: { left: Math.round(tool.left), right: Math.round(tool.right), height: Math.round(tool.height) }, paneRight: Math.round(pane.right), parts, input: input ? Math.round(input.getBoundingClientRect().width) : null, wrap: !!document.querySelector(`${sel} .kn-cal[data-tool-wrap]`) };
}, pane);

/** A janela estreita (T35144): as larguras, do largo ao mais estreito. */
const WINDOW = [1300, 900, 760];

/**
 * T35144, na Semana: a barra de cima sem nada por cima de nada nem cortado, a grade com o painel largo aberto sem as
 * cabeças dos dias umas sobre as outras, e o cartão do hover que não fica para fora da janela quando ela muda.
 */
async function windowStep(p: Page, lang: string, width: number, theme: string): Promise<string> {
  const where = `${lang} ${width} px, ${theme}`;
  const bad: string[] = [];
  await p.waitForSelector(`${pane}:not([hidden]) .kn-cal .kn-cal-kiwi`, { state: "attached" });
  await p.waitForSelector(`${pane} .kn-cal-ask`);
  await p.locator(`${pane} .kn-cal-views [data-view="week"]`).click();
  await p.waitForSelector(item("Revisão do Projeto X"));
  // A barra de cima: nada sai dela, nenhum texto cortado, nada por cima de nada, e a caixa do Kiwi com lugar para
  // escrever (sem ele, a barra quebra em duas linhas).
  const t = await toolBoxes(p);
  for (const a of t.parts) {
    if (a.left < t.tool.left - 1 || a.right > Math.min(t.tool.right, t.paneRight) + 1) bad.push(`${a.name} sai da barra (${a.left}–${a.right}, a barra ${t.tool.left}–${Math.min(t.tool.right, t.paneRight)})`);
    if (a.cut) bad.push(`o texto de ${a.name} sai cortado`);
  }
  for (const [i, a] of t.parts.entries()) for (const b of t.parts.slice(i + 1)) {
    const over = Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
    if (over) bad.push(`${a.name} e ${b.name} se sobrepõem`);
  }
  if ((t.input ?? 0) < 120) bad.push(`a caixa do Kiwi com ${t.input} px para escrever (a barra ${t.wrap ? "em duas linhas" : "numa linha só"})`);
  // O painel largo: a grade fica com o mínimo ao lado dele, ou ele vai por cima e ela não encolhe.
  await openWide(p);
  const g = await p.evaluate((sel) => {
    const r = (e: Element) => e.getBoundingClientRect();
    const main = r(document.querySelector(`${sel} .kn-cal-main`)!), body = r(document.querySelector(`${sel} .kn-cal-body`)!), wide = r(document.querySelector(`${sel} .kn-cal-wide`)!);
    const heads = [...document.querySelectorAll(`${sel} .kn-cal-dayhead`)].map((h) => {
      const hb = r(h);
      const out = [...h.querySelectorAll("b, .kn-cal-dayname")].some((c) => { const cb = r(c); return cb.width > 0 && (cb.left < hb.left - 0.5 || cb.right > hb.right + 0.5); });
      return { left: hb.left, right: hb.right, out };
    });
    return { main: Math.round(main.width), body: Math.round(body.width), between: Math.round(wide.left - main.right), wideLeft: Math.round(wide.left), heads: heads.length, spill: heads.filter((h) => h.out).length };
  }, pane);
  const covers = Math.abs(g.main - g.body) <= 1;
  if (g.spill) bad.push(`com o painel largo, ${g.spill} de ${g.heads} cabeças dos dias saem da coluna (a grade com ${g.main} px)`);
  if (!covers && g.main < 300) bad.push(`com o painel largo ao lado, a grade com ${g.main} px (o mínimo é 300)`);
  if (!covers && Math.abs(g.between - GAP) > 1) bad.push(`entre a grade e o painel largo, ${g.between} px`);
  await p.screenshot({ path: join(out, `janela-${width}-${lang}-${theme}.png`) });
  { const dark = await ifDark(p, theme as "light" | "dark", pane, `${lang} ${width} px: o painel largo`); if (dark) checks.push(dark); }
  await closeWide(p);
  // O cartão do hover, e a janela muda de tamanho: ele fecha (ou fica dentro dela).
  const tile = p.locator(item("Revisão do Projeto X")).first();
  await tile.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
  await tile.hover({ position: { x: 8, y: 8 } });
  await p.waitForSelector(`${pane} .kn-cal-card`);
  const narrower = width - 300;
  await p.setViewportSize({ width: narrower, height: 800 });
  await p.waitForTimeout(400);
  const card = await p.evaluate((sel) => {
    const c = document.querySelector(`${sel} .kn-cal-card`);
    if (!c) return null;
    const b = c.getBoundingClientRect();
    return { left: Math.round(b.left), right: Math.round(b.right), top: Math.round(b.top), bottom: Math.round(b.bottom), w: innerWidth, h: innerHeight };
  }, pane);
  if (card && (card.left < 0 || card.right > card.w || card.top < 0 || card.bottom > card.h)) bad.push(`o cartão do hover fica fora da janela de ${narrower} px: ${JSON.stringify(card)}`);
  await p.setViewportSize({ width, height: 800 });
  // A janela volta a crescer (revisão do T35144): a barra que quebrou volta a uma linha, com as vistas ao lado da caixa.
  let back = "";
  if (t.wrap) {
    await p.setViewportSize({ width: 1300, height: 800 });
    await p.waitForTimeout(300);
    const again = await toolBoxes(p);
    const ask = again.parts.find((x) => x.name === "kn-cal-ask"), views = again.parts.find((x) => x.name.endsWith(":week"));
    if (again.wrap || !ask || !views || Math.abs(ask.top - views.top) > 6) bad.push(`de volta a 1300 px, a barra segue em duas linhas: ${JSON.stringify({ wrap: again.wrap, ask, views })}`);
    else back = ", e volta a uma linha a 1300 px";
    await p.setViewportSize({ width, height: 800 });
  }
  report.push({ estreita: where, tool: t, grade: g, card });
  assert.deepEqual(bad, [], `${where}: ${bad.join("; ")}`);
  return `a barra de cima ${t.wrap ? "em duas linhas" : "numa linha"}${back}, com ${t.input} px para escrever, a grade com ${covers ? `o painel largo por cima (${g.main} px)` : `${g.main} px ao lado do painel largo`}, e o cartão do hover ${card ? "dentro" : "fechado"} na janela de ${narrower} px`;
}

const browser = await webkit.launch({ headless: true });
const checks: string[] = [];
const report: unknown[] = [];
let crossedAny = 0;
try {
  for (const lang of ["pt", "en"] as const) {
    const s = await start(lang);
    try {
      for (const width of WIDTHS) {
        const w = await openWindow(browser, s.ctx, { window: "hub", scale: 2, theme: "light", width, height: 800, motion: false, browser: "webkit", ...pageClock, query: { section: "calendar", ...todayQuery } });
        const p = w.page;
        try {
          await p.waitForSelector(`${pane}:not([hidden]) .kn-cal`);
          await p.waitForSelector('.kn-kiwicat[data-ready="true"]');
          for (const v of ONLY.has("space") ? VIEWS : []) {
            await p.locator(`${pane} .kn-cal-views [data-view="${v}"]`).click();
            await p.waitForSelector(`${pane} .kn-cal[data-view="${v}"]`);
            await p.waitForSelector(item("Revisão do Projeto X"));
            await openWide(p);
            const sp = await space(p);
            report.push({ lang, width, view: v, ...sp });
            // 1. Sem espaço morto: a grade vai até a folga de 14 px antes do painel, nem mais nem menos. Com menos de 300 px
            // para ela ao lado do painel (T35144), ele vai por cima, e ela fica com o corpo todo.
            if (sp.body.width - sp.wide.width - GAP < 300) assert.ok(Math.abs(sp.main.width - sp.body.width) <= 1, `${lang} ${width} px, ${v}: o painel largo devia ir por cima da grade, sem ela encolher: ${JSON.stringify(sp)}`);
            else assert.ok(Math.abs(sp.between - GAP) <= 1, `${lang} ${width} px, ${v}: entre a grade e o painel largo, ${sp.between} px (a folga é ${GAP}): ${JSON.stringify(sp)}`);
            if (lang === "pt" && width === 1300) await p.screenshot({ path: join(out, `largo-${v}-${lang}.png`) });
            await closeWide(p);
          }
          if (ONLY.has("space")) checks.push(`${lang} ${width} px: nas 4 vistas, ${width <= 900 ? "o painel largo vai por cima da grade, que não encolhe" : "a grade vai até o painel largo, sem faixa vazia"}`);
          if (!ONLY.has("kiwi")) continue;
          // 8. O Kiwi por cima: o balão à vista (o mouse no Kiwi), com o painel largo aberto na Semana.
          await p.locator(`${pane} .kn-cal-views [data-view="week"]`).click();
          await openWide(p);
          await s.invoke("agent.ask", { text: `/diga A Ana confirmou a reunião das 14h com o Bruno, e a pauta é o orçamento do Projeto X e a data da entrega.` });
          await peekKiwi(p);
          await p.waitForSelector(".kn-bubble-slot:not([data-phase='exit']) .kn-bubble", { timeout: 30_000 });
          await p.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
          const top = await onTop(p);
          report.push({ lang, width, onTop: top });
          for (const t of top) {
            crossedAny += t.crossed;
            assert.deepEqual(t.hidden, [], `${lang} ${width} px: o painel largo cobre o ${t.who} em ${t.hidden.length} de ${t.crossed} pontos: ${JSON.stringify(t.hidden.slice(0, 3))}`);
          }
          await p.screenshot({ path: join(out, `kiwi-${width}-${lang}.png`) });
          checks.push(`${lang} ${width} px: o Kiwi e o balão por cima do painel largo (${top.map((t) => `${t.who} ${t.crossed} pontos`).join(", ")})`);
          await p.mouse.move(10, 400);
        } finally {
          await w.close();
        }
      }
      for (const width of ONLY.has("estreita") ? WINDOW : []) {
        for (const theme of ["light", "dark"] as const) {
          const w = await openWindow(browser, s.ctx, { window: "hub", scale: 2, theme, width, height: 800, motion: false, browser: "webkit", ...pageClock, query: { section: "calendar", ...todayQuery } });
          try {
            checks.push(`${lang} ${width} px, ${theme}: ${await windowStep(w.page, lang, width, theme)}`);
          } finally {
            await w.close();
          }
        }
      }
      for (const width of ONLY.has("narrow") ? NARROW : []) {
        const w = await openWindow(browser, s.ctx, { window: "hub", scale: 2, theme: "light", width, height: 800, motion: false, browser: "webkit", ...pageClock, query: { section: "calendar", ...todayQuery } });
        try {
          const r = await narrowStep(w.page, lang, width);
          report.push({ lang, width, narrow: r });
          checks.push(`${lang} ${width} px: ${r}`);
        } finally {
          await w.close();
        }
      }
    } finally {
      await s.stop();
    }
  }
  // O teste não vale se o balão nunca cruza o painel.
  if (ONLY.has("kiwi")) assert.ok(crossedAny > 0, "o balão e o Kiwi nunca cruzaram o painel largo: a medida do ponto 8 não testou nada");
} finally {
  writeFileSync(join(out, "medidas.json"), JSON.stringify(report, null, 2));
  await browser.close();
}
for (const c of checks) console.log(`ok ${c}`);
console.log(`prints e medidas em ${out}`);
// O headless e o navegador já fecharam; a conexão do `subscribe` ainda prende o processo.
process.exit(0);
