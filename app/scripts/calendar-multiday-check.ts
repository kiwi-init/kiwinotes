// Itens de vários dias no Calendário (T34781, spec #34706, régua 10.4): o dia todo de três dias e o com hora de mais de
// 24 h viram uma barra na Semana e no Mês (um pedaço por dia, na mesma linha, encostados); o que só passa da meia-noite
// fica na grade; no Dia, o pedaço daquele dia, com o título, na faixa de cima; na Agenda, "dia 2 de 3". O arrastar da barra leva o último dia junto, e o
// "Até o dia" do editor estica a viagem. Em pt (claro) e en (escuro), no WebKit headless, com dados num tmp:
// `bun scripts/calendar-multiday-check.ts [pasta dos prints]`.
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
const data = mkdtempSync(join(tmpdir(), "kiwi-cal-days-"));
const out = resolve(process.argv[2] ?? mkdtempSync(join(tmpdir(), "kiwi-cal-days-shots-")));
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

// O "hoje" da tela é fixo (`?day=`): uma quarta, na semana de 30/11 a 06/12.
const D = "2026-12-02";
const d = (n: number) => addDays(D, n);
const PATH = "Oficina/Dias.md";
const TITLES = {
  pt: { trip: "Viagem à serra", shift: "Plantão na oficina", night: "Show no galpão" },
  en: { trip: "Trip to the hills", shift: "Workshop shift", night: "Gig at the barn" },
} as const;
const DAY_OF = { pt: "dia 2 de 3", en: "day 2 of 3" } as const;
const seed = (t: (typeof TITLES)["pt" | "en"]) =>
  `# Dias\n\n- [ ] ${t.trip} @ ${d(-1)}..${d(1)} #lembrete\n- ${t.shift} @ ${d(1)} 22:00..${d(3)} 02:00 #foco\n- ${t.night} @ ${D} 22:00-02:00 #reuniao\n`;

const pane = '.kn-hub-pane[data-section="calendar"]';
const main = `${pane} .kn-cal-main`;
const note = async () => (await invoke<{ content: string }>("notes.get", { path: PATH })).content;
const lineOf = async (title: string) => (await note()).split("\n").find((l) => l.includes(title)) ?? "";
async function until(ok: () => Promise<boolean>, what: string) {
  for (let n = 0; !(await ok()); n++) {
    if (n >= 60) assert.fail(`${what}:\n${await note()}`);
    await Bun.sleep(100);
  }
}
/** Os pedaços de uma barra, na ordem da tela, com a caixa de cada um e as marcas de começo, fim e título. */
async function pieces(p: Page, scope: string, title: string) {
  const loc = p.locator(`${scope} .kn-cal-bar`);
  const all = await loc.evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      const e = el as HTMLElement;
      return { id: e.dataset.id ?? "", x: r.x, y: r.y, w: r.width, first: "barFirst" in e.dataset, last: "barLast" in e.dataset, head: "barHead" in e.dataset, text: e.textContent ?? "", label: e.getAttribute("aria-label") ?? "" };
    }),
  );
  return all.filter((b) => b.label.includes(`, ${title}, `)).sort((a, b) => a.x - b.x);
}
/** Os pedaços formam uma barra só: a mesma altura, encostados (no máximo a linha de 1 px entre os dias), o título só no 1º. */
function oneBar(list: Awaited<ReturnType<typeof pieces>>, n: number, what: string) {
  assert.equal(list.length, n, `${what}: ${n} pedaços (${JSON.stringify(list.map((b) => b.x))})`);
  for (const b of list) assert.ok(Math.abs(b.y - list[0]!.y) < 1, `${what}: todos na mesma linha (${list.map((x) => x.y).join(", ")})`);
  for (let k = 1; k < list.length; k++) {
    const gap = list[k]!.x - (list[k - 1]!.x + list[k - 1]!.w);
    assert.ok(gap >= -0.5 && gap <= 1.5, `${what}: os pedaços encostam (vão de ${gap.toFixed(1)} px entre o ${k} e o ${k + 1})`);
  }
  assert.deepEqual(list.map((b) => b.head), list.map((_, k) => k === 0), `${what}: o título só no 1º pedaço`);
}
const view = async (p: Page, v: string) => {
  await p.locator(`${pane} .kn-cal-views [data-view="${v}"]`).click();
  await p.waitForSelector(`${pane} .kn-cal-main[data-view="${v}"], ${pane} .kn-cal-main`);
};

const browser = await webkit.launch({ headless: true });
const checks: string[] = [];
try {
  await cli(["start", "--no-helper"]);
  await invoke("settings.set", { kiwicat: { overlay: false, show: true } });
  await invoke("notes.create", { folder: "Oficina", title: "Dias", content: seed(TITLES.pt) });

  for (const [lang, theme] of [["pt", "light"], ["en", "dark"]] as const) {
    const t = TITLES[lang];
    const cur = await invoke<{ version: string }>("notes.get", { path: PATH });
    await invoke("notes.save", { path: PATH, content: seed(t), baseVersion: cur.version });
    await invoke("settings.set", { language: lang });
    const shots = join(out, lang);
    mkdirSync(shots, { recursive: true });
    const w = await openWindow(browser, ctx, { window: "hub", scale: 2, theme, width: 1300, height: 860, motion: false, browser: "webkit", ...pageClock, query: { day: D, time: NOW } });
    const p = w.page;
    try {
      await p.locator('.kn-tab[data-section="calendar"]').click();
      await view(p, "week");
      await p.waitForSelector(`${main} .kn-cal-bar`);

      // 10.4. Na Semana: a viagem (dia todo, 3 dias) e o plantão (com hora, 28 h) são barras na faixa de cima, cada uma
      // numa linha; o show (22:00–02:00) fica na grade, nos dois dias.
      const strip = `${main} .kn-cal-allday`;
      oneBar(await pieces(p, strip, t.trip), 3, `${lang}: a viagem na Semana`);
      // O nome lido da barra diz as duas pontas (T34771, régua 6.2).
      const tripName = (await pieces(p, strip, t.trip))[0]!.label;
      const ends = lang === "pt" ? [`, de terça-feira, 1 de dezembro a quinta-feira, 3 de dezembro, dia todo`] : [`, from Tuesday, December 1 to Thursday, December 3, all day`];
      assert.ok(tripName.endsWith(ends[0]!), `${lang}: o nome lido da viagem: ${tripName}`);
      oneBar(await pieces(p, strip, t.shift), 3, `${lang}: o plantão na Semana`);
      // O gato do aviso aparece uma vez por barra, no pedaço do título, e não em cada dia.
      assert.equal(await p.locator(`${strip} .kn-cal-bar[aria-label*=", ${t.trip}, "] .kn-cal-kiwi-mark`).count(), 1, `${lang}: o gato do aviso só no 1º pedaço`);
      const tripY = (await pieces(p, strip, t.trip))[0]!.y;
      const shiftY = (await pieces(p, strip, t.shift))[0]!.y;
      assert.notEqual(Math.round(tripY), Math.round(shiftY), `${lang}: as duas barras se cruzam no dia ${d(1)}, e cada uma tem a sua linha`);
      assert.equal(await p.locator(`${main} .kn-cal-col .kn-cal-item:has-text("${t.shift}")`).count(), 0, `${lang}: o plantão sai da grade`);
      assert.deepEqual(
        await p.locator(`${main} .kn-cal-col .kn-cal-item:has-text("${t.night}")`).evaluateAll((els) => els.map((e) => (e.closest("[data-day]") as HTMLElement).dataset.day)),
        [D, d(1)],
        `${lang}: o show fica na grade, no dia dele e na madrugada seguinte`,
      );
      // Só o 1º pedaço entra no Tab.
      assert.deepEqual(
        await p.locator(`${strip} .kn-cal-bar[aria-label*=", ${t.trip}, "]`).evaluateAll((els) => els.map((e) => e.getAttribute("tabindex"))),
        ["0", "-1", "-1"],
        `${lang}: só o 1º pedaço da viagem entra no Tab`,
      );
      await p.mouse.move(2, 2);
      await p.screenshot({ path: join(shots, "semana-barras.png") });
      { const dark = await ifDark(p, theme, pane, `${lang}: a Semana com as barras`); if (dark) checks.push(dark); }
      checks.push(`${lang}: na Semana, a viagem (3 dias) e o plantão (28 h) são barras de 3 pedaços encostados, cada uma na sua linha; o show de 22:00–02:00 fica na grade`);

      // O cartão diz o 1º e o último dia.
      await p.locator(`${strip} .kn-cal-bar[aria-label*=", ${t.trip}, "]`).first().hover();
      const card = p.locator(`${pane} .kn-cal-card .kn-cal-when`);
      await card.waitFor();
      assert.match((await card.textContent()) ?? "", lang === "pt" ? /Ter, 1 de dez – Qui, 3 de dez · dia todo/ : /Tue, Dec 1 – Thu, Dec 3 · all day/, `${lang}: o cartão diz os dias`);
      checks.push(`${lang}: o cartão da viagem diz "${(await card.textContent())?.trim()}"`);

      // Arrastar a barra (pelo pedaço do meio) dois dias para a direita: o último dia vai junto. Antes, o cartão fecha.
      await p.mouse.move(2, 2);
      await p.waitForSelector(`${pane} .kn-cal-card`, { state: "detached", timeout: 5_000 });
      const mid = (await pieces(p, strip, t.trip))[1]!;
      const colW = mid.w;
      await p.mouse.move(mid.x + mid.w / 2, mid.y + 6);
      await p.mouse.down();
      await p.mouse.move(mid.x + mid.w / 2 + 2 * colW + 4, mid.y + 6, { steps: 10 });
      await p.mouse.up();
      await until(async () => (await lineOf(t.trip)).includes(`@ ${d(1)}..${d(3)}`), `${lang}: arrastar a barra dois dias`);
      await until(async () => (await pieces(p, strip, t.trip)).length === 3 && (await pieces(p, strip, t.trip))[0]!.x > mid.x, `${lang}: a barra na tela`);
      checks.push(`${lang}: arrastar a barra dois dias leva o último dia junto: ${(await lineOf(t.trip)).trim()}`);

      // O plantão (com hora) arrastado um dia na faixa de cima muda de dia e guarda as horas: não vira de dia todo. Antes,
      // o cartão da viagem fecha.
      await p.mouse.move(2, 2);
      await p.waitForSelector(`${pane} .kn-cal-card`, { state: "detached", timeout: 5_000 });
      const sh = (await pieces(p, strip, t.shift))[0]!;
      await p.mouse.move(sh.x + sh.w / 2, sh.y + 6);
      await p.mouse.down();
      await p.mouse.move(sh.x + sh.w / 2 + colW + 4, sh.y + 6, { steps: 10 });
      await p.mouse.up();
      await until(async () => (await lineOf(t.shift)).includes(`@ ${d(2)} 22:00..${d(4)} 02:00`), `${lang}: arrastar o plantão um dia`).catch(async (e) => {
        await p.screenshot({ path: join(shots, "falha-plantao.png") });
        throw e;
      });
      checks.push(`${lang}: arrastar o plantão um dia na faixa guarda as horas: ${(await lineOf(t.shift)).trim()}`);

      // O "Até o dia" do editor estica a viagem até o domingo.
      await p.mouse.move(2, 2);
      await p.locator(`${strip} .kn-cal-bar[aria-label*=", ${t.trip}, "]`).first().hover();
      await p.locator(`${pane} .kn-cal-card .kn-cal-edit`).click();
      const toDay = `${pane} .kn-cal-card .kn-cal-editor input[name="toDay"]`;
      await p.waitForSelector(toDay);
      assert.equal(await p.inputValue(toDay), d(3), `${lang}: o Até o dia mostra o último dia`);
      await p.fill(toDay, d(4));
      await p.keyboard.press("Enter");
      await until(async () => (await lineOf(t.trip)).includes(`@ ${d(1)}..${d(4)}`), `${lang}: o Até o dia`);
      // O editor fica aberto depois de gravar. O Esc num campo fecha o cartão na hora (T35642), e ele não cobre as barras
      // dos próximos passos.
      await p.locator(toDay).focus();
      await p.keyboard.press("Escape");
      await p.waitForSelector(`${pane} .kn-cal-card`, { state: "detached", timeout: 5_000 });
      await p.mouse.move(2, 2);
      await until(async () => (await pieces(p, strip, t.trip)).length === 4, `${lang}: a barra com 4 dias`);
      oneBar(await pieces(p, strip, t.trip), 4, `${lang}: a viagem esticada`);
      checks.push(`${lang}: o Até o dia do editor estica a viagem: ${(await lineOf(t.trip)).trim()}`);

      // No Mês: as mesmas barras, um pedaço por dia, na mesma linha.
      await view(p, "month");
      await p.waitForSelector(`${main} .kn-cal-month .kn-cal-bar`);
      oneBar(await pieces(p, `${main} .kn-cal-month`, t.trip), 4, `${lang}: a viagem no Mês`);
      oneBar(await pieces(p, `${main} .kn-cal-month`, t.shift), 3, `${lang}: o plantão no Mês`);
      await p.screenshot({ path: join(shots, "mes-barras.png") });
      { const dark = await ifDark(p, theme, pane, `${lang}: o Mês com as barras`); if (dark) checks.push(dark); }
      checks.push(`${lang}: no Mês, a viagem (4 dias) e o plantão (3 dias) são barras na mesma linha em cada dia`);

      // Na Agenda: uma linha por dia, com "dia 2 de 3" no plantão (que o arrastar levou para d(2)..d(4)).
      await view(p, "agenda");
      const row = p.locator(`${main} .kn-cal-agenda-day[data-day="${d(3)}"] .kn-cal-row:has-text("${t.shift}")`);
      await row.waitFor();
      assert.equal(((await row.locator(".kn-cal-row-days").textContent()) ?? "").trim(), DAY_OF[lang], `${lang}: a Agenda diz o dia do plantão`);
      assert.equal(await p.locator(`${main} .kn-cal-row:has-text("${t.shift}")`).count(), 3, `${lang}: o plantão tem uma linha por dia`);
      // A hora numa linha só: o "22:00–02:00 (+2 dias)" não quebra, e o título começa depois dela (revisão do T34781).
      const lines = await row.locator(".kn-cal-row-time").evaluate((el) => {
        const r = el.getBoundingClientRect();
        const lh = parseFloat(getComputedStyle(el).lineHeight) || parseFloat(getComputedStyle(el).fontSize) * 1.3;
        const title = el.parentElement!.querySelector("b")!.getBoundingClientRect();
        return { lines: Math.round(r.height / lh), text: el.textContent, gap: title.left - r.right };
      });
      assert.equal(lines.lines, 1, `${lang}: a hora da Agenda numa linha só (${lines.text}: ${lines.lines} linhas)`);
      assert.ok(lines.gap >= 0, `${lang}: o título depois da hora (${lines.gap.toFixed(1)} px)`);
      // Os títulos numa coluna (T35825): todos começam no mesmo x, e nenhuma hora passa da coluna dela.
      const cols = await p.locator(`${main} .kn-cal-agenda .kn-cal-row`).evaluateAll((rows) =>
        rows.map((r) => {
          const time = r.querySelector<HTMLElement>(".kn-cal-row-time")!;
          return { title: r.querySelector("b")!.getBoundingClientRect().left, over: time.scrollWidth - time.clientWidth, text: time.textContent };
        }),
      );
      const xs = [...new Set(cols.map((c) => Math.round(c.title)))];
      assert.equal(xs.length, 1, `${lang}: os títulos da Agenda numa coluna (x: ${xs.join(", ")})`);
      const over = cols.filter((c) => c.over > 1);
      assert.deepEqual(over, [], `${lang}: a hora cabe na coluna`);
      // O mais largo que a coluna recebe, o fim 61 dias depois, também cabe.
      const widest = lang === "pt" ? "22:00–02:00 (+61 dias)" : "22:00–02:00 (+61 days)";
      const spare = await row.locator(".kn-cal-row-time").evaluate((el, text) => {
        const probe = el.cloneNode() as HTMLElement;
        probe.textContent = text;
        el.parentElement!.append(probe);
        const left = probe.clientWidth - probe.scrollWidth;
        probe.remove();
        return left;
      }, widest);
      assert.ok(spare >= 0, `${lang}: "${widest}" cabe na coluna (${spare} px)`);
      await row.scrollIntoViewIfNeeded();
      await p.screenshot({ path: join(shots, "agenda-dias.png") });
      { const dark = await ifDark(p, theme, pane, `${lang}: a Agenda com os dias`); if (dark) checks.push(dark); }
      checks.push(`${lang}: na Agenda, o plantão tem uma linha em cada um dos 3 dias, com "${DAY_OF[lang]}" no do meio, e a hora "${lines.text}" numa linha só; os ${cols.length} títulos começam no mesmo x`);

      // No Dia do meio do plantão: o pedaço daquele dia, na faixa de cima e com o título (na grade, o título ficava na
      // meia-noite, fora da vista); a grade não tem o plantão.
      await view(p, "day");
      const next = p.getByRole("button", { name: lang === "pt" ? "Próximo" : "Next", exact: true });
      await next.click();
      await next.click();
      await next.click();
      const piece = p.locator(`${main} .kn-cal-allday-cell[data-day="${d(3)}"] .kn-cal-bar[aria-label*=", ${t.shift}, "]`);
      await piece.waitFor();
      assert.equal((await piece.locator("b").first().textContent())?.trim(), t.shift, `${lang}: no Dia, o pedaço do plantão tem o título`);
      assert.equal(await p.locator(`${main} .kn-cal-col[data-day="${d(3)}"] .kn-cal-item:has-text("${t.shift}")`).count(), 0, `${lang}: no Dia, o plantão não está na grade`);
      await p.screenshot({ path: join(shots, "dia-plantao.png") });
      { const dark = await ifDark(p, theme, pane, `${lang}: o Dia com o plantão`); if (dark) checks.push(dark); }
      checks.push(`${lang}: no Dia ${d(3)}, o plantão é um pedaço na faixa de cima, com o título, e não está na grade`);

      // 11.8. O "+ Novo" com o fim antes do começo: a madrugada seguinte, com o (+1 dia) ao lado, e o Criar ligado.
      const form = `${pane} .kn-cal-newform`;
      const late = lang === "pt" ? "Montar o palco" : "Set up the stage";
      await p.locator(`${pane} .kn-cal-new`).click();
      await p.fill(`${form} input[name="title"]`, late);
      await p.fill(`${form} input[name="time"]`, "22:00");
      await p.fill(`${form} input[name="end"]`, "01:00");
      await p.waitForSelector(`${form} .kn-cal-new-next`);
      await p.screenshot({ path: join(shots, "novo-madrugada.png") });
      { const dark = await ifDark(p, theme, pane, `${lang}: o + Novo da madrugada`); if (dark) checks.push(dark); }
      const create = p.locator(`${form} button.kn-cal-primary`);
      assert.equal(await create.isDisabled(), false, `${lang}: o Criar fica ligado com o fim depois da meia-noite`);
      await create.click();
      const root = async () => (await invoke<{ content: string }>("notes.get", { path: "Calendário.md" }).catch(() => ({ content: "" }))).content;
      await until(async () => (await root()).includes(`${late} @ ${d(3)} 22:00-01:00`), `${lang}: o + Novo até 01:00`);
      checks.push(`${lang}: o + Novo das 22:00 à 01:00 cria ${late} @ ${d(3)} 22:00-01:00 (régua 11.8)`);
      // A nota que o + Novo criou sai, para o item não aparecer nos prints da outra língua.
      await invoke("notes.delete", { path: "Calendário.md" });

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
