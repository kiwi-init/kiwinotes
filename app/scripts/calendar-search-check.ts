// T34778 (spec #34706, régua 1.11): a busca de itens no hub de verdade, com o headless e notas inventadas, em pt e en,
// no claro e no escuro. Nunca abre janela, nem liga o mic, nem o agente.
// - O / (e a lupa) abre a folha com o foco no campo; o Esc e o clique fora fecham e devolvem o foco.
// - Acha pelo título sem acento, pelo texto do item, pelo projeto e pelo corpo da nota com agenda:, em qualquer data.
// - ↑ e ↓ andam na lista, o Enter e o clique escolhem: a grade vai ao dia e o item abre no painel largo.
// - Numa repetição, a próxima vez; o item que o filtro esconde abre também (saindo da lupa); "Nada encontrado".
// Os prints da folha com os achados e do item aberto, em cada língua e tema.
// Da raiz do app: `bun scripts/calendar-search-check.ts [pasta]`. Pegue `kiwi lock bench`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Page, webkit } from "playwright-core";
import { request } from "./cli";
import { day, far as farDay, pageClock, todayEnv, todayQuery } from "./calendar-today";
import { ifDark } from "./calendar-dark";
import { openWindow, type UiContext } from "./ui-page";

const app = resolve(import.meta.dir, "..");
const out = resolve(process.argv[2] ?? join(tmpdir(), "kiwi-T34778-busca"));
mkdirSync(out, { recursive: true });
const data = mkdtempSync(join(tmpdir(), "kiwi-calendar-search-"));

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

const far = farDay();

const pane = '.kn-hub-pane[data-section="calendar"]';
const title = (p: Page) => p.locator(`${pane} .kn-cal-title`).innerText();
/** Tira o foco de qualquer campo: a tecla cai no corpo da página, como depois de um clique no vazio. */
const blur = (p: Page) => p.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
const search = (p: Page) => p.locator(`${pane} .kn-cal-search`);
const field = (p: Page) => p.locator(`${pane} .kn-cal-search input[type="search"]`);
const options = (p: Page) => p.locator(`${pane} .kn-cal-search [role="option"]`);
const optionTitles = (p: Page) => p.locator(`${pane} .kn-cal-search [role="option"] .kn-cal-search-title`).allInnerTexts();
/** Os títulos dos achados ficam iguais a `want`: espera a busca (o atraso de 120 ms e o main), sem `sleep`. */
async function found(p: Page, want: string[], what: string) {
  await p
    .waitForFunction(([s, w]) => JSON.stringify([...document.querySelectorAll(s)].map((e) => e.textContent)) === JSON.stringify(w), [`${pane} .kn-cal-search [role="option"] .kn-cal-search-title`, want] as const, { timeout: 4000 })
    .catch(async () => assert.fail(`${what}: os achados ficaram ${JSON.stringify(await optionTitles(p))}`));
}
async function ask(p: Page, q: string, want: string[]) {
  await field(p).fill(q);
  await found(p, want, `"${q}"`);
}
/** O painel largo aberto com o item, e o período que a grade mostra. */
async function opened(p: Page, itemTitle: string, what: string) {
  await p.waitForSelector(`${pane} .kn-cal-wide[data-state="open"]`).catch(() => assert.fail(`${what}: o painel largo não abriu`));
  assert.equal(await p.locator(`${pane} .kn-cal-wide-title`).innerText(), itemTitle, `${what}: o painel abriu outro item`);
}
async function closeWide(p: Page) {
  await p.keyboard.press("Escape");
  await p.waitForSelector(`${pane} .kn-cal-wide`, { state: "detached" });
}

const browser = await webkit.launch({ headless: true });
const checks: string[] = [];
try {
  await cli(["start", "--no-helper"]);
  await invoke("notes.create", {
    folder: "Projeto X",
    title: "Pendências",
    content: `# Pendências\n\n- [ ] Revisar o orçamento @ ${day(0)} 10:00\n  Levar a planilha de custos\n- [ ] Revisão do contrato @ ${far} 09:00\n- [x] Mandar o convite à Ana @ ${day(-40)}\n- [ ] Ginástica @ ${day(-13)} 07:00-08:00 #foco 🔁 semana\n`,
  });
  await invoke("notes.create", { folder: "Projeto Y", title: "Conversa com a Bia", content: `---\nagenda: ${day(2)} 15:00-16:00\n---\n# Conversa com a Bia\n\nFalar sobre o lançamento na semana.\n` });
  await invoke("settings.set", { kiwicat: { overlay: false, show: true } });

  for (const lang of ["pt", "en"] as const) {
    await invoke("settings.set", { language: lang });
    for (const theme of ["light", "dark"] as const) {
      const tag = `${lang}/${theme}`;
      const shots = join(out, lang);
      mkdirSync(shots, { recursive: true });
      const w = await openWindow(browser, ctx, { window: "hub", scale: 2, theme, width: 1300, height: 800, motion: false, browser: "webkit", ...pageClock, query: { section: "calendar", ...todayQuery } });
      const p = w.page;
      try {
        await p.waitForSelector(`${pane}:not([hidden]) .kn-cal[data-view="week"]`);
        await p.waitForSelector(`${pane} .kn-cal-item:has-text("Revisar o orçamento")`);
        await blur(p);
        const start = await title(p);
        const lupa = p.locator(`${pane} .kn-cal-search-btn`);

        // 1. O / abre a folha com o foco no campo, e diz onde ela busca; o / dentro do campo é texto.
        await p.keyboard.press("/");
        await search(p).waitFor();
        assert.ok(await field(p).evaluate((el) => el === document.activeElement), `${tag}: o foco no campo`);
        assert.equal(await lupa.getAttribute("aria-expanded"), "true", `${tag}: a lupa diz que a folha está aberta`);
        assert.match(await search(p).locator('[role="status"]').innerText(), lang === "pt" ? /todas as notas/ : /every note/);
        await p.keyboard.type("a/b");
        assert.equal(await field(p).inputValue(), "a/b", `${tag}: o / no campo virou atalho`);
        checks.push(`${tag}: o / abre a busca com o foco no campo, e no campo o / é texto`);

        // 2. Pelo título sem acento, pelo texto do item, pelo projeto e pelo corpo da nota com agenda:.
        await ask(p, "ORCAMENTO", ["Revisar o orçamento"]);
        await ask(p, "planilha", ["Revisar o orçamento"]);
        await ask(p, "projeto y", ["Conversa com a Bia"]);
        await ask(p, "lancamento", ["Conversa com a Bia"]);
        // Pelo começo de cada palavra (T35736): "ana" acha a Ana, e não a "semana" do texto da conversa.
        await ask(p, "ana", ["Mandar o convite à Ana"]);
        await field(p).fill("zzz exemplo");
        await p.waitForFunction(([s, w]) => document.querySelector(s)?.textContent === w, [`${pane} .kn-cal-search [role="status"]`, lang === "pt" ? "Nada encontrado." : "Nothing found."] as const, { timeout: 4000 }).catch(async () => assert.fail(`${tag}: sem "Nada encontrado": ${await search(p).locator('[role="status"]').innerText()}`));
        assert.equal(await options(p).count(), 0);
        checks.push(`${tag}: acha pelo título sem acento, pelo texto do item, pelo projeto e pelo corpo da nota, pelo começo de cada palavra; sem achado, "Nada encontrado"`);

        // 3. A ordem (de hoje em diante primeiro), ↑ e ↓ na lista, e o print.
        await ask(p, "projeto x", ["Revisar o orçamento", "Ginástica", "Revisão do contrato", "Mandar o convite à Ana"]);
        const selected = () => options(p).evaluateAll((els) => els.findIndex((e) => e.getAttribute("aria-selected") === "true"));
        assert.equal(await selected(), 0, `${tag}: o 1º achado já vem escolhido`);
        await p.keyboard.press("ArrowDown");
        await p.keyboard.press("ArrowDown");
        assert.equal(await selected(), 2, `${tag}: o ↓ não andou`);
        await p.keyboard.press("ArrowUp");
        assert.equal(await selected(), 1, `${tag}: o ↑ não voltou`);
        assert.equal(await field(p).getAttribute("aria-activedescendant"), await options(p).nth(1).getAttribute("id"), `${tag}: o aria-activedescendant`);
        // Numa repetição, a próxima vez: hoje em diante, com o id da grade.
        const gym = await options(p).nth(1).getAttribute("data-id");
        assert.ok(gym && /~(\d{4}-\d{2}-\d{2})$/.exec(gym)![1]! >= day(0), `${tag}: a Ginástica não é a próxima vez: ${gym}`);
        assert.ok((await options(p).nth(3).getAttribute("data-done")) !== null, `${tag}: o feito sem a marca`);
        await search(p).screenshot({ path: join(shots, `busca-${theme}.png`) });
        { const dark = await ifDark(p, theme, "body", `${tag}: a busca`); if (dark) checks.push(dark); }
        checks.push(`${tag}: os de hoje em diante primeiro, a repetição na próxima vez; ↑ e ↓ andam na lista`);

        // 4. O Enter vai ao dia (fora da vista) e abre o item no painel largo; o Esc fecha.
        await p.keyboard.press("ArrowDown");
        await p.keyboard.press("Enter");
        await search(p).waitFor({ state: "detached" });
        await opened(p, "Revisão do contrato", `${tag}: Enter`);
        assert.notEqual(await title(p), start, `${tag}: a grade não foi ao dia do contrato`);
        assert.equal(await p.locator(`${pane} .kn-cal-wide`).getAttribute("data-id"), await p.locator(`${pane} .kn-cal-item:has-text("Revisão do contrato")`).first().getAttribute("data-id"), `${tag}: o painel não é o item da grade`);
        await p.screenshot({ path: join(shots, `aberto-${theme}.png`) });
        { const dark = await ifDark(p, theme, pane, `${tag}: o achado aberto no painel largo`); if (dark) checks.push(dark); }
        await closeWide(p);
        checks.push(`${tag}: o Enter vai ao dia do item, fora da vista, e o abre no painel largo`);

        // 5. A lupa abre, o clique num achado escolhe; o item que o filtro esconde abre também.
        await p.keyboard.press("t");
        await titleBack(p, start, tag);
        const task = p.locator(`${pane} .kn-cal-legend [data-kind="task"]`);
        await task.click();
        await p.waitForSelector(`${pane} .kn-cal-main .kn-cal-item:has-text("Revisar o orçamento")`, { state: "detached" });
        await lupa.click();
        await search(p).waitFor();
        await ask(p, "orçamento", ["Revisar o orçamento"]);
        await options(p).first().click();
        await opened(p, "Revisar o orçamento", `${tag}: clique com o filtro`);
        // O aviso diz que o filtro o esconde, e o Mostrar o põe na grade (T34758).
        const warn = p.locator(`${pane} .kn-cal-notice[data-hidden-new]`);
        await warn.waitFor().catch(() => assert.fail(`${tag}: o achado escondido sem o aviso do filtro`));
        assert.equal(await warn.evaluate((el) => el.firstChild?.textContent), lang === "pt" ? "“Revisar o orçamento” está escondido pelo filtro." : "“Revisar o orçamento” is hidden by the filter.", `${tag}: o texto do aviso`);
        await closeWide(p);
        await warn.locator("button.kn-cal-btn").click();
        await p.waitForSelector(`${pane} .kn-cal-main .kn-cal-item:has-text("Revisar o orçamento")`);
        await warn.waitFor({ state: "detached" });
        checks.push(`${tag}: a lupa abre a busca, o clique escolhe, e o item escondido pelo filtro abre também, com o aviso e o Mostrar`);

        // 6. O Esc e o clique fora fecham, e o foco volta.
        await lupa.focus();
        await p.keyboard.press("/");
        await search(p).waitFor();
        await p.keyboard.press("Escape");
        await search(p).waitFor({ state: "detached" });
        assert.ok(await lupa.evaluate((el) => el === document.activeElement), `${tag}: o foco volta à lupa`);
        await p.keyboard.press("/");
        await search(p).waitFor();
        await p.locator(`${pane} .kn-cal-title`).click();
        await search(p).waitFor({ state: "detached" });
        checks.push(`${tag}: o Esc e o clique fora fecham a busca, e o foco volta`);

        assert.deepEqual(w.report.problems, [], "problemas na página");
      } finally {
        await w.close();
      }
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

async function titleBack(p: Page, want: string, tag: string) {
  await p
    .waitForFunction(([s, w]) => document.querySelector(s)?.textContent === w, [`${pane} .kn-cal-title`, want] as const, { timeout: 3000 })
    .catch(async () => assert.fail(`${tag}: o T não voltou a hoje: ${await title(p)}`));
}
