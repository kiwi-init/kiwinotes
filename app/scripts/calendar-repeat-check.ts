// T34775 (spec #34706, régua 11.5, 11.7 e 11.2): as repetições novas no hub de verdade, com o headless, o agente falso e
// notas inventadas. Nunca abre janela, nem liga o mic, nem o agente de verdade.
// - novo: o "+ Novo" mostra as prontas (todo dia, toda semana, todo mês, todo ano, nos dias úteis) e o "Personalizar…";
//   a regra "a cada 2 semanas, seg e qua, 10 vezes" vai na linha (`🔁 2w:mo,we/10x`) e as vezes caem na seg e na qua,
//   pulando uma semana. O "até" vazio desliga o Criar. Prints em claro e escuro.
// - cartao: o Editar do cartão mostra a regra do item no "Personalizar…"; trocar por "todo mês" e depois montar "a cada
//   3 dias, 5 vezes" reescreve a linha, e as vezes seguem a regra nova.
// Em pt e en. Da raiz do app: `bun scripts/calendar-repeat-check.ts [pasta]`. Pegue `kiwi lock bench`.
// - fora: com o painel largo aberto numa série de seg e qua, o ⌥ + → anda a série; o campo mostra ter e qui, e o próximo
//   clique grava a partir deles (revisão #35473).
// `ONLY=novo|cartao|fora` (separados por vírgula) roda só essas partes; sem o "novo", o item vem do `calendar.create`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { webkit, type Page } from "playwright-core";
import { connect, request } from "./cli";
import { openWindow, type UiContext } from "./ui-page";
import { enCalendar as calendarEn } from "../src/shared/i18n/calendar.en";
import { ptCalendar as calendarPt } from "../src/shared/i18n/calendar.pt";

const app = resolve(import.meta.dir, "..");
const out = resolve(process.argv[2] ?? join(tmpdir(), "kiwi-T34775-repeticao"));
mkdirSync(out, { recursive: true });
const data = mkdtempSync(join(tmpdir(), "kiwi-cal-repeat-"));
const env = { ...process.env, KIWI_FAKE_AGENT: "1" };
const ONLY = new Set((process.env.ONLY ?? "novo,cartao,fora").split(",").map((x) => x.trim()));

async function cli(args: string[]) {
  const p = Bun.spawn([process.execPath, join(app, "scripts/cli.ts"), ...args, "--data", data], { cwd: app, stdout: "pipe", stderr: "pipe", env });
  const text = await new Response(p.stdout).text();
  const err = await new Response(p.stderr).text();
  assert.equal(await p.exited, 0, text + err);
  return text;
}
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
/** A próxima segunda (nunca hoje): a 1ª vez da regra cai num dia certo qualquer que seja o dia de hoje. */
const mon = (8 - new Date().getDay()) % 7 || 7;
const pane = '.kn-hub-pane[data-section="calendar"]';
/** O › da barra, pelo nome que ele tem em cada língua. */
const NEXT = { pt: calendarPt["calendar.next"], en: calendarEn["calendar.next"] };
const item = (title: string) => `${pane} .kn-cal-item:has-text("${title}")`;

/** As vezes do item nas próximas três semanas, a partir da 1ª. */
async function times(title: string) {
  const its = (await invoke("calendar.items", { from: day(mon), to: day(mon + 21) })).items as { title: string; start: string }[];
  return its.filter((i) => i.title === title).map((i) => i.start.slice(0, 10));
}
/** A linha do item no Calendário.md, esperando o que a tela gravou. */
async function lineUntil(title: string, re: RegExp, what: string) {
  const line = async () => ((await invoke("notes.get", { path: "Calendário.md" }).catch(() => ({ content: "" }))).content as string).split("\n").find((l) => l.includes(title)) ?? "";
  for (let n = 0; !re.test(await line()); n++) { assert.ok(n < 50, `${what}: ${await line()}`); await Bun.sleep(100); }
  return line();
}

/** O "+ Novo": as prontas, o Personalizar…, o "até" vazio, e o Criar com a regra (régua 11.5 e 11.7). */
async function novo(p: Page, lang: "pt" | "en", shots: string, title: string, checks: string[]) {
  const form = `${pane} .kn-cal-newform`;
  await p.locator(`${pane} .kn-cal-new`).click();
  await p.fill(`${form} input[name="title"]`, title);
  // O dia primeiro: a próxima segunda, que o Personalizar… já traz marcada (#35473).
  await p.fill(`${form} input[name="day"]`, day(mon));
  const presets = await p.locator(`${form} select[name="repeat"] option`).allTextContents();
  assert.deepEqual(presets, lang === "pt" ? ["não repete", "todo dia", "toda semana", "todo mês", "todo ano", "nos dias úteis", "Personalizar…"] : ["doesn't repeat", "every day", "every week", "every month", "every year", "on weekdays", "Custom…"]);
  await p.selectOption(`${form} select[name="repeat"]`, "custom");
  await p.fill(`${form} input[name="every"]`, "2");
  await p.selectOption(`${form} select[name="unit"]`, "w");
  const pressed = () => p.locator(`${form} [data-weekday][aria-pressed="true"]`).evaluateAll((els) => els.map((e) => e.getAttribute("data-weekday")));
  assert.deepEqual(await pressed(), ["1"], `${lang}: o Personalizar… abre com a segunda do começo marcada`);
  // O Dia muda com o Personalizar… aberto (T35521): o dia marcado segue o começo novo, ida e volta.
  await p.fill(`${form} input[name="day"]`, day(mon + 1));
  for (let n = 0; JSON.stringify(await pressed()) !== '["2"]'; n++) { assert.ok(n < 30, `${lang}: com a terça no Dia, a terça marcada: ${await pressed()}`); await Bun.sleep(100); }
  await p.fill(`${form} input[name="day"]`, day(mon));
  for (let n = 0; JSON.stringify(await pressed()) !== '["1"]'; n++) { assert.ok(n < 30, `${lang}: de volta à segunda: ${await pressed()}`); await Bun.sleep(100); }
  await p.locator(`${form} [data-weekday="3"]`).click();
  assert.deepEqual(await pressed(), ["1", "3"]);
  await p.locator(`${form} input[name="ends"][value="count"]`).check();
  await p.fill(`${form} input[name="count"]`, "10");
  const says = lang === "pt" ? "a cada 2 semanas, seg e qua, 10 vezes" : "every 2 weeks, Mon and Wed, 10 times";
  assert.equal((await p.locator(`${form} .kn-cal-repeat-says`).textContent())?.trim(), says);
  await p.locator(form).screenshot({ path: join(shots, "repeticao-claro.png") });
  await p.emulateMedia({ colorScheme: "dark" });
  await p.locator(form).screenshot({ path: join(shots, "repeticao-escuro.png") });
  await p.emulateMedia({ colorScheme: "light" });
  // O "até" vazio desliga o Criar; de volta às 10 vezes, liga.
  await p.locator(`${form} input[name="ends"][value="until"]`).check();
  await p.fill(`${form} input[name="until"]`, "");
  assert.ok(await p.locator(`${form} button[type="submit"]`).isDisabled(), "o 'até' vazio desliga o Criar");
  await p.locator(`${form} input[name="ends"][value="count"]`).check();
  await p.locator(`${form} button[type="submit"]`).click();
  await p.waitForSelector(form, { state: "detached" });
  await lineUntil(title, new RegExp(`- \\[ \\] ${title} @ ${day(mon)} 🔁 2w:mo,we/10x`), "o Criar grava a regra");
  assert.deepEqual(await times(title), [day(mon), day(mon + 2), day(mon + 14), day(mon + 16)], `${lang}: as vezes de "${says}"`);
  checks.push(`${lang}: o + Novo mostra as repetições prontas e, com a segunda do começo já marcada (que segue o Dia: terça e de volta, T35521), monta "${says}", em claro e escuro; o "até" vazio desliga o Criar; a linha leva 🔁 2w:mo,we/10x, e as vezes caem na seg e na qua, pulando uma semana`);
}

/** A Semana da próxima segunda: criar fora da semana à vista já leva até lá; senão, o › anda uma semana. */
async function nextWeek(p: Page, lang: "pt" | "en") {
  await p.locator(`${pane} .kn-cal-views [data-view="week"]`).click();
  await p.waitForSelector(`${pane} .kn-cal[data-view="week"]`);
  if (!(await p.locator(`${pane} .kn-cal-col[data-day="${day(mon)}"]`).count())) await p.locator(`${pane} .kn-cal-tool [aria-label="${lang === "pt" ? NEXT.pt : NEXT.en}"]`).click();
  await p.waitForSelector(`${pane} .kn-cal-col[data-day="${day(mon)}"]`);
}

/** O Editar do cartão: a regra aparece no Personalizar…, e trocar a repetição reescreve a linha (régua 11.2 e 11.5). */
async function cartao(p: Page, lang: "pt" | "en", shots: string, title: string, checks: string[]) {
  const ed = `${pane} .kn-cal-card .kn-cal-editor`;
  await nextWeek(p, lang);
  await p.waitForSelector(item(title));
  await p.locator(item(title)).first().evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
  await p.locator(item(title)).first().hover({ position: { x: 8, y: 8 } });
  await p.waitForSelector(`${pane} .kn-cal-card`);
  await p.locator(`${pane} .kn-cal-card .kn-cal-edit`).click();
  await p.waitForSelector(`${pane} .kn-cal-card[data-editing]`);
  assert.equal(await p.inputValue(`${ed} select[name="repeat"]`), "custom", `${lang}: o editor abre a regra no Personalizar…`);
  assert.deepEqual(await p.locator(`${ed} [data-weekday][aria-pressed="true"]`).evaluateAll((els) => els.map((e) => e.getAttribute("data-weekday"))), ["1", "3"]);
  // Uma pronta: todo mês.
  await p.selectOption(`${ed} select[name="repeat"]`, "monthly");
  await lineUntil(title, /🔁 (mês|monthly)(\s|$)/, `${lang}: o todo mês na linha`);
  // A regra montada no cartão: a cada 3 dias, 5 vezes.
  await p.selectOption(`${ed} select[name="repeat"]`, "custom");
  // O Personalizar… parte do todo mês de agora: a cada 1 mês, sem fim, e não a regra antiga com as 10 vezes.
  assert.deepEqual([await p.inputValue(`${ed} input[name="every"]`), await p.inputValue(`${ed} select[name="unit"]`), await p.isChecked(`${ed} input[name="ends"][value="never"]`)], ["1", "m", true], `${lang}: o Personalizar… parte do todo mês`);
  // O "3" e o "dias" no mesmo instante, como quem digita rápido: o 2º save sai antes de o 1º voltar, e tem de ir com o
  // item que o 1º devolveu (o id muda com a linha), sem cair em conflito.
  await p.locator(ed).evaluate((box) => {
    const set = (el: HTMLInputElement | HTMLSelectElement, v: string, ev: string) => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, v);
      el.dispatchEvent(new Event(ev, { bubbles: true }));
    };
    set(box.querySelector<HTMLInputElement>('input[name="every"]')!, "3", "input");
    set(box.querySelector<HTMLSelectElement>('select[name="unit"]')!, "d", "change");
  });
  await lineUntil(title, /🔁 3d(\s|$)/, `${lang}: a cada 3 dias na linha`);
  assert.equal(await p.locator(`${pane} .kn-cal-notice`).count(), 0, `${lang}: sem aviso de conflito: ${await p.locator(`${pane} .kn-cal-notice`).allTextContents()}`);
  await p.locator(`${ed} input[name="ends"][value="count"]`).check();
  await p.fill(`${ed} input[name="count"]`, "5");
  const line = await lineUntil(title, /🔁 3d\/5x(\s|$)/, `${lang}: 5 vezes na linha`);
  assert.deepEqual(await times(title), [0, 3, 6, 9, 12].map((n) => day(mon + n)), `${lang}: as vezes de 3d/5x`);
  const says = (await p.locator(`${ed} .kn-cal-repeat-says`).textContent())?.trim() ?? "";
  assert.ok(says.includes("3") && says.includes("5"), `${lang}: o que a regra diz no cartão: ${says}`);
  // O "Termina" no cartão: o texto de cada opção depois da bolinha, com folga, como no "+ Novo".
  const gaps = await p.locator(`${ed} .kn-cal-repeat-ends label`).evaluateAll((ls) => ls.map((l) => {
    const dot = l.querySelector('input[type="radio"]')!.getBoundingClientRect();
    const text = [...l.childNodes].find((n) => n.nodeType === 3 && n.textContent!.trim())!;
    const r = document.createRange();
    r.selectNodeContents(text);
    return Math.round(r.getBoundingClientRect().left - dot.right);
  }));
  assert.ok(gaps.length === 3 && gaps.every((g) => g >= 4), `${lang}: a folga entre a bolinha e o texto do "Termina": ${gaps}`);
  await p.locator(`${pane} .kn-cal-card`).screenshot({ path: join(shots, "repeticao-cartao.png") });
  checks.push(`${lang}: o Editar do cartão abre "2w:mo,we/10x" no Personalizar… (seg e qua marcadas); o todo mês e depois "${says}" reescrevem a linha (${line.trim()}), e as vezes caem a cada 3 dias, 5 vezes`);
}

/**
 * O valor que muda por fora com o editor aberto (revisão #35473): o painel largo aberto numa série de seg e qua, o
 * ⌥ + → anda a série um dia, e o main gira os dias para ter e qui. O campo mostra ter e qui, e o próximo clique nele
 * grava a partir deles, sem desfazer o ⌥ + →.
 */
async function fora(p: Page, lang: "pt" | "en", shots: string, checks: string[]) {
  const title = lang === "pt" ? "Treino de corrida" : "Running practice";
  await invoke("calendar.create", { kind: "focus", title, project: null, start: `${day(mon)}T07:00`, end: `${day(mon)}T08:00`, allDay: false, notify: "none", repeat: "1w:mo,we" });
  await nextWeek(p, lang);
  const tile = p.locator(`${pane} .kn-cal-col[data-day="${day(mon)}"] .kn-cal-item:has-text("${title}")`).first();
  await tile.waitFor();
  await tile.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
  await tile.hover({ position: { x: 8, y: 8 } });
  await p.locator(`${pane} .kn-cal-card .kn-cal-expand`).click();
  await p.waitForSelector(`${pane} .kn-cal-wide[data-state="open"]`);
  const ed = `${pane} .kn-cal-wide .kn-cal-editor`;
  const pressed = () => p.locator(`${ed} [data-weekday][aria-pressed="true"]`).evaluateAll((els) => els.map((e) => e.getAttribute("data-weekday")));
  assert.equal(await p.inputValue(`${ed} select[name="repeat"]`), "custom");
  assert.deepEqual(await pressed(), ["1", "3"], `${lang}: o painel abre com seg e qua`);
  // O ⌥ + → na vez de segunda, e "a série".
  await tile.focus();
  await p.keyboard.press("Alt+ArrowRight");
  await p.locator(`${pane} .kn-cal-move-ask [data-scope="series"]`).click();
  await lineUntil(title, new RegExp(`@ ${day(mon + 1)} 07:00-08:00 .*🔁 1w:tu,th(\\s|$)`), `${lang}: o ⌥ + → anda a série e gira os dias`);
  for (let n = 0; JSON.stringify(await pressed()) !== '["2","4"]'; n++) { assert.ok(n < 50, `${lang}: o painel mostra ter e qui: ${await pressed()}`); await Bun.sleep(100); }
  // O próximo clique parte de ter e qui: 10 vezes, sem voltar a seg e qua.
  await p.locator(`${ed} input[name="ends"][value="count"]`).check();
  const line = await lineUntil(title, /🔁 1w:tu,th\/10x(\s|$)/, `${lang}: o clique depois do ⌥ + → mantém ter e qui`);
  await p.locator(`${pane} .kn-cal-wide`).screenshot({ path: join(shots, "repeticao-fora.png") });
  checks.push(`${lang}: com o painel largo aberto em seg e qua, o ⌥ + → anda a série; o campo mostra ter e qui, e o "10 vezes" grava a partir deles (${line.trim()})`);
}

const browser = await webkit.launch({ headless: true });
const checks: string[] = [];
try {
  await cli(["start", "--no-helper"]);
  await invoke("settings.set", { kiwicat: { overlay: false, show: true } });
  for (const lang of ["pt", "en"] as const) {
    await invoke("settings.set", { language: lang });
    const shots = join(out, lang);
    mkdirSync(shots, { recursive: true });
    const title = lang === "pt" ? "Aula de violão" : "Guitar lesson";
    const w = await openWindow(browser, ctx, { window: "hub", scale: 2, theme: "light", width: 1300, height: 800, motion: false, browser: "webkit", query: { section: "calendar" } });
    try {
      const p = w.page;
      await p.waitForSelector(`${pane} .kn-cal`);
      if (ONLY.has("novo")) await novo(p, lang, shots, title, checks);
      else await invoke("calendar.create", { kind: "task", title, project: null, start: day(mon), end: null, allDay: true, notify: "none", repeat: "2w:mo,we/10x" });
      if (ONLY.has("cartao")) await cartao(p, lang, shots, title, checks);
      if (ONLY.has("fora")) await fora(p, lang, shots, checks);
    } finally {
      await w.close();
    }
    // A outra língua começa sem o item desta.
    await invoke("notes.delete", { path: "Calendário.md" });
  }
} finally {
  await browser.close();
  await cli(["stop"]).catch(() => {});
  rmSync(data, { recursive: true, force: true });
}
for (const c of checks) console.log(`ok ${c}`);
console.log(`prints em ${out}`);
// O headless e o navegador já fecharam; a conexão do `subscribe` ainda prende o processo.
process.exit(0);
