// T34768 (spec #34706, régua 3.4, 4.2, 4.3 e 13.2): no hub de verdade, com o headless e notas inventadas, a 1300 px,
// em pt e en, no claro e no escuro:
// - o "Hoje" leva a linha do agora a um terço da altura, mesmo já na semana de hoje;
// - deslizar dois dedos para o lado troca o período uma vez por gesto (a inércia não troca de novo), e a vista nova
//   entra deslizando; com o "Reduzir movimento", sem animação;
// - a pinça (a rolagem com ctrl) e o ⌘+, ⌘− e ⌘0 mudam a altura da hora, com o minuto embaixo do ponteiro parado, e
//   ela fica guardada depois de recarregar.
// Nunca abre janela, nem liga o mic, nem o agente de verdade. Da raiz do app:
// `bun scripts/calendar-gestures-check.ts [pasta]` (`ONLY=pt-light,en-light-still` para só algumas). Pegue `kiwi lock bench`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { webkit, type Page } from "playwright-core";
import { connect, request } from "./cli";
import { at, day as today, now, todayEnv, todayQuery } from "./calendar-today";
import { ifDark } from "./calendar-dark";
import { openWindow, type UiContext } from "./ui-page";

const app = resolve(import.meta.dir, "..");
const out = resolve(process.argv[2] ?? join(tmpdir(), "kiwi-T34768-gestos"));
mkdirSync(out, { recursive: true });
const pane = '.kn-hub-pane[data-section="calendar"]';
const item = (title: string) => `${pane} .kn-cal-item:has-text("${title}")`;

/** Os dados de uma língua: o headless (com o agente falso, desligado) e as notas inventadas. */
async function start(lang: "pt" | "en") {
  const data = mkdtempSync(join(tmpdir(), `kiwi-cal-gestures-${lang}-`));
  writeFileSync(join(data, "settings.json"), JSON.stringify({ version: 1, firstRun: "done", language: lang }));
  const env = {
    ...process.env, ...todayEnv, KIWI_FAKE_AGENT: "1", KIWI_SYSTEM_LANG: lang === "en" ? "en-US" : "pt-BR", KIWI_LANGUAGE_CHOICE: "1",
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

const title = (p: Page) => p.locator(`${pane} .kn-cal-title`).innerText();
const settle = (p: Page) => p.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));

/** A grade: a rolagem, onde está a linha do agora e a altura das 24 horas. */
const grid = (p: Page) => p.evaluate((sel) => {
  const sc = document.querySelector<HTMLElement>(`${sel} .kn-cal-scroll`)!;
  const now = document.querySelector(`${sel} .kn-cal-now`)?.getBoundingClientRect();
  const s = sc.getBoundingClientRect();
  const hours = document.querySelector(`${sel} .kn-cal-hours`)!.getBoundingClientRect();
  return { top: sc.scrollTop, max: sc.scrollHeight - sc.clientHeight, view: sc.clientHeight, nowAt: now ? now.top - s.top : null, hours: hours.height, hoursTop: hours.top, scrollTop: s.top, scrollLeft: s.left, width: s.width };
}, pane);

/** Uma rajada de rolagem para o lado, como os dedos no trackpad, com a inércia (eventos colados). */
async function swipe(p: Page, dx: number, events = 12) {
  for (let i = 0; i < events; i++) await p.mouse.wheel(dx, 0);
}

async function step(p: Page, lang: string, theme: "light" | "dark", motion: boolean) {
  const where = `${lang}, ${theme}${motion ? "" : ", sem movimento"}`;
  await p.waitForSelector(`${pane}:not([hidden]) .kn-cal`);
  await p.locator(`${pane} .kn-cal-views [data-view="week"]`).click();
  await p.waitForSelector(item("Revisão do Projeto X"));
  // O relógio às 13h de hoje (o tique de um minuto da tela o pega): longe do fim do dia, o terço não cai no limite. A
  // hora vem do `?time=13:00` da janela (T35893); o relógio da página vai junto, no mesmo dia.
  const d = now();
  await p.clock.setSystemTime(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 13, 0));
  await p.clock.fastForward(61_000);
  await settle(p);
  const done: string[] = [];
  // 3.4. O "Hoje" já na semana de hoje: a linha do agora a um terço da altura (ou no limite da rolagem).
  await p.evaluate((sel) => { document.querySelector<HTMLElement>(`${sel} .kn-cal-scroll`)!.scrollTop = 0; }, pane);
  await p.locator(`${pane} .kn-cal-tool .kn-cal-btn`, { hasText: lang === "pt" ? "Hoje" : "Today" }).click();
  await settle(p);
  const g = await grid(p);
  assert.ok(g.nowAt !== null, `${where}: sem a linha do agora`);
  assert.ok(Math.abs(g.nowAt! - g.view / 3) <= 3, `${where}: o Hoje deixou o agora a ${Math.round(g.nowAt!)} px de ${g.view} (o terço é ${Math.round(g.view / 3)}): ${JSON.stringify(g)}`);
  done.push(`o Hoje leva o agora a ${Math.round(g.nowAt!)} px de ${g.view}`);
  // 4.2 e 13.2. Deslizar para o lado: um gesto, um período; a inércia não troca de novo.
  const before = await title(p);
  await p.mouse.move(g.scrollLeft + g.width / 2, g.scrollTop + 200);
  await swipe(p, 30);
  const anim = await p.evaluate((sel) => getComputedStyle(document.querySelector(`${sel} .kn-cal-time`)!).animationName, pane);
  const next = await title(p);
  assert.notEqual(next, before, `${where}: deslizar para o lado não trocou a semana`);
  if (motion) assert.match(anim, /^kn-cal-next-[01]$/, `${where}: a semana nova não entrou deslizando (${anim})`);
  else assert.equal(anim, "none", `${where}: com o Reduzir movimento, a troca animou (${anim})`);
  await settle(p);
  await p.waitForTimeout(400);
  assert.equal(await title(p), next, `${where}: a inércia trocou de novo`);
  await swipe(p, -30);
  await p.waitForTimeout(400);
  assert.equal(await title(p), before, `${where}: deslizar de volta não voltou à semana de hoje`);
  // A semana de hoje abre com o agora a um terço, também quando se chega nela de outra.
  const back = await grid(p);
  assert.ok(Math.abs(back.nowAt! - back.view / 3) <= 3, `${where}: a semana de hoje abriu com o agora a ${Math.round(back.nowAt!)} px`);
  done.push(`deslizar troca a semana uma vez por gesto (${before} → ${next} → ${before}), ${motion ? "com a animação" : "sem animação"}`);
  // 4.3. A pinça: a rolagem com ctrl. O minuto embaixo do ponteiro fica parado.
  const a = await grid(p);
  const y = a.scrollTop + 180;
  await p.mouse.move(a.scrollLeft + a.width / 2, y);
  const minuteAt = (h: typeof a) => ((y - h.hoursTop) / h.hours) * 24 * 60;
  const m0 = minuteAt(a);
  await p.keyboard.down("Control");
  for (let i = 0; i < 4; i++) await p.mouse.wheel(0, -25);
  await p.keyboard.up("Control");
  const b = await grid(p);
  assert.ok(b.hours > a.hours * 1.5, `${where}: a pinça não aumentou a hora (${a.hours / 24} → ${b.hours / 24} px)`);
  assert.ok(Math.abs(minuteAt(b) - m0) <= 3, `${where}: o minuto embaixo do ponteiro andou de ${Math.round(m0)} para ${Math.round(minuteAt(b))}`);
  if (theme === "light" || lang === "pt") await p.screenshot({ path: join(out, `pinca-${lang}-${theme}.png`) });
  { const dark = await ifDark(p, theme, pane, `${where}: a Semana depois da pinça`); if (dark) checks.push(dark); }
  // Guardada: depois de recarregar, a mesma altura.
  await p.reload();
  await p.waitForSelector(`${pane}:not([hidden]) .kn-cal .kn-cal-hours`);
  // A entrada da janela anima a escala: medir depois dela.
  await p.waitForTimeout(300);
  await settle(p);
  const c = await grid(p);
  assert.equal(Math.round(c.hours), Math.round(b.hours), `${where}: a altura da hora não ficou guardada`);
  // O ⌘0 volta à de sempre, e o ⌘+ e o ⌘− andam um degrau.
  await p.keyboard.press("Meta+0");
  assert.equal(Math.round((await grid(p)).hours / 24), 48, `${where}: o ⌘0 não voltou a 48 px`);
  await p.keyboard.press("Meta+Equal");
  assert.equal(Math.round((await grid(p)).hours / 24), 60, `${where}: o ⌘+ não foi a 60 px`);
  await p.keyboard.press("Meta+Minus");
  await p.keyboard.press("Meta+Minus");
  assert.equal(Math.round((await grid(p)).hours / 24), 38, `${where}: o ⌘− não foi a 38 px`);
  await p.keyboard.press("Meta+0");
  done.push(`a pinça leva a hora de ${Math.round(a.hours / 24)} a ${Math.round(b.hours / 24)} px com o minuto parado, guardada depois de recarregar; ⌘0, ⌘+ e ⌘− andam`);
  return `${where}: ${done.join("; ")}`;
}

// `ONLY=pt-light,en-dark-still`: só essas (a língua, o tema e `-still` para o "Reduzir movimento").
const only = process.env.ONLY?.split(",");
const browser = await webkit.launch({ headless: true });
const checks: string[] = [];
try {
  for (const lang of ["pt", "en"] as const) {
    const s = await start(lang);
    try {
      for (const [theme, motion] of [["light", true], ["dark", true], ["light", false]] as const) {
        if (only && !only.includes(`${lang}-${theme}${motion ? "" : "-still"}`)) continue;
        const w = await openWindow(browser, s.ctx, { window: "hub", scale: 2, theme, width: 1300, height: 800, motion, clock: true, browser: "webkit", query: { section: "calendar", ...todayQuery, time: "13:00" } });
        try {
          checks.push(await step(w.page, lang, theme, motion));
        } finally {
          await w.close();
        }
      }
    } finally {
      await s.stop();
    }
  }
} finally {
  await browser.close();
}
for (const c of checks) console.log(`ok ${c}`);
console.log(`prints em ${out}`);
// O headless e o navegador já fecharam; a conexão do `subscribe` ainda prende o processo.
process.exit(0);
