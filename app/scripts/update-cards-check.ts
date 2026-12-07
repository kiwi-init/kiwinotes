// Os cartões de atualização do hub (spec #5000, T5005): o hub de verdade com o AppEngine headless, o atualizador de
// mentira (`KIWI_FAKE_UPDATES`, sem rede), a aparência de mentira (`KIWI_FAKE_UI`) e o agente falso, num WebKit
// headless. Nada na tela de ninguém. O que o app manda ao hub quando o estado muda (`updates.status`,
// `ui.updateReady`) vai direto à página, como o main entrega.
//
// Cada estado, com um passo próprio:
// - baixando: a aparência nova [Trocar] e "Baixando o Kiwi Notes {versão} · {pct}%", com a barra; o % anda, e sem os
//   bytes a barra fica sem número; em toda aba, no mesmo lugar, sem cobrir o Kiwi nem o balão (o pequeno e o do
//   [Ver mais]); o [Trocar] chama o `ui.reload` e o cartão sai; no hub, a faixa "Nova aparência pronta" não aparece;
// - pronta: [Reiniciar] chama o `updates.apply` e vira "Reiniciando…", e o cartão fica;
// - erro de uma versão nova: o cartão leva ao Sobre; o erro da checagem (sem internet) não tem cartão;
// - desligado: no build sem atualizador e em Ajustes (ao vivo), nenhum cartão; nas outras janelas, a faixa continua;
// - em inglês.
// Os prints de cada estado, no claro e no escuro, saem na pasta, em WebP.
//
//   bun scripts/update-cards-check.ts [pasta]
//   ONLY=baixando,pronta bun scripts/update-cards-check.ts     # só esses estados
//   bun scripts/update-cards-check.ts --demo [pasta]           # o vídeo do PR (baixando → pronta → Reiniciando)
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { webkit, type Page } from "playwright-core";
import { connect, request } from "./cli";
import { openWindow, peekKiwi, type OpenedPage, type UiContext } from "./ui-page";
import { fakeRegistry } from "../src/agent/fake/registry";

const app = resolve(import.meta.dir, "..");
const args = process.argv.slice(2);
const DEMO = args.includes("--demo");
const out = resolve(args.find((a) => !a.startsWith("--")) ?? join(tmpdir(), "kiwi-T5005-cartoes"));
mkdirSync(out, { recursive: true });
const ONLY = new Set((process.env.ONLY ?? "").split(",").filter(Boolean));
const want = (scene: string) => !ONLY.size || ONLY.has(scene);

const data = mkdtempSync(join(tmpdir(), "kiwi-update-cards-"));
const registry = fakeRegistry([
  { name: "@agentclientprotocol/claude-agent-acp", version: "0.106.0", files: { "dist/index.js": "" } },
  { name: "zod", version: "4.6.7", files: { "index.js": "" } },
]);
const packages = join(data, "packages.json");
writeFileSync(packages, JSON.stringify(registry.pinned));

/** Os estados de mentira: só exemplos, sem rede. */
const V = "2026.12.6";
const LOOK = { uiVersion: "2026.12.5", builtIn: false, pending: "2026.12.7", factory: "2026.12.1" };
const MB = 1024 * 1024;
// 100 MB: o % de cada passo sai exato (o cartão arredonda para baixo).
const TOTAL = 100 * MB;
const DOWNLOADING = { state: "downloading", version: V, done: 65 * MB, total: TOTAL, lastCheck: null };
const READY = { state: "ready", version: V, lastCheck: { at: "2026-12-07T10:00:00.000Z", result: "available", version: V } };
const REFUSED = { state: "idle", lastCheck: { at: "2026-12-07T10:00:00.000Z", result: "error", message: `A ${V} foi recusada: a assinatura não confere.`, version: V } };
const OFFLINE = { state: "idle", lastCheck: { at: "2026-12-07T10:05:00.000Z", result: "error", message: "Sem internet: não deu para falar com o GitHub." } };

async function cli(cmd: string[], env: Record<string, string> = {}) {
  const p = Bun.spawn([process.execPath, join(app, "scripts/cli.ts"), ...cmd, "--data", data], {
    cwd: app,
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, KIWI_FAKE_AGENT: "1", KIWI_ADAPTER_REGISTRY: registry.url, KIWI_ADAPTER_PACKAGES: packages, KIWI_LANGUAGE_CHOICE: "1", ...env },
  });
  const text = await new Response(p.stdout).text();
  assert.equal(await p.exited, 0, text + (await new Response(p.stderr).text()));
  return text;
}
const ctx: UiContext = {
  data,
  send: async (msg) => {
    const r = await request(data, msg);
    assert.ok(r);
    return r;
  },
  subscribe: async (topics, onMsg) => {
    const c = await connect(data, (line) => {
      if (!("id" in line)) onMsg(line);
    });
    assert.ok(c);
    c.write({ id: 0, cmd: "subscribe", topics, follow: true, backlog: false });
    return () => c.close();
  },
};
async function invoke(cap: string, a: unknown = {}) {
  const r = await ctx.send({ cmd: "invoke", cap, args: a });
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.value as any;
}

/** O headless com um estado de mentira; o agente ligado e o Kiwi no hub ficam no `data` de uma vez para a outra. */
let agentReady = false;
async function start(env: { updates?: object; ui?: object }) {
  await cli(["stop"]).catch(() => {});
  await cli(["start", "--no-helper"], {
    ...(env.updates ? { KIWI_FAKE_UPDATES: JSON.stringify(env.updates) } : {}),
    ...(env.ui ? { KIWI_FAKE_UI: JSON.stringify(env.ui) } : {}),
  });
  if (agentReady) return;
  await invoke("agent.enable", { consent: true });
  await invoke("agent.configure", { onboarding: { state: "done" } });
  // O gato do overlay entra quando um pedido começa e o hub não está na frente (o headless nunca está): aqui é o do hub.
  await invoke("settings.set", { kiwicat: { overlay: false } });
  await invoke("agent.download");
  for (let n = 0; (await invoke("agent.status")).adapter.phase !== "ready"; n++) {
    assert.ok(n < 200, "o adaptador falso não ficou pronto");
    await Bun.sleep(100);
  }
  agentReady = true;
}

const browser = await webkit.launch({ headless: true });
const problems: string[] = [];
const pages: OpenedPage[] = [];
async function hub(theme: "light" | "dark", opts: { video?: string; motion?: boolean } = {}) {
  const h = await openWindow(browser, ctx, { window: "hub", scale: 2, theme, width: 1100, height: 720, motion: opts.motion ?? false, browser: "webkit", query: {}, video: opts.video });
  pages.push(h);
  await h.page.waitForSelector('.kn-kiwicat[data-ready="true"]', { timeout: 20000 });
  return h;
}
const emit = (p: Page, name: string, payload: unknown) => p.evaluate(([n, v]) => (window as any).__kiwiEmit(n, v), [name, payload] as const);

const CARDS = ".kn-update-cards";
const card = (kind: string) => `${CARDS} .kn-update-card[data-kind="${kind}"]`;
/** Os cartões na tela: o tipo, o texto, os botões e a barra. */
/** Os cartões cujo botão não ficou na linha do texto (a tela larga de 1100: tem de caber). */
const wrapped = (p: Page) =>
  p.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".kn-update-card")].flatMap((c) => {
      const t = c.querySelector(".kn-update-card-text")!.getBoundingClientRect();
      const b = c.querySelector("button")?.getBoundingClientRect();
      return b && (b.top >= t.bottom || b.left < t.right) ? [c.dataset.kind!] : [];
    }),
  );
const cardsNow = (p: Page) =>
  p.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".kn-update-card")].map((c) => ({
      kind: c.dataset.kind,
      text: c.querySelector(".kn-update-card-text")?.textContent ?? "",
      buttons: [...c.querySelectorAll("button")].map((b) => ({ text: b.textContent, disabled: b.disabled })),
      bar: (() => {
        const b = c.querySelector<HTMLElement>('[role="progressbar"]');
        return b ? { now: b.getAttribute("aria-valuenow"), indeterminate: b.hasAttribute("data-indeterminate"), label: b.getAttribute("aria-label") } : null;
      })(),
    })),
  );
type Rect = { x: number; y: number; width: number; height: number };
const rectOf = (p: Page, sel: string) =>
  p.evaluate((s) => {
    const e = document.querySelector(s);
    if (!e) return null;
    const r = e.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  }, sel);
const overlap = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
/** O que está por cima no centro e nos quatro cantos (2 px para dentro) de um elemento: tem de ser ele mesmo. */
const onTop = (p: Page, sel: string) =>
  p.evaluate((s) => {
    const e = document.querySelector(s)!;
    const r = e.getBoundingClientRect();
    const pts = [[r.x + r.width / 2, r.y + r.height / 2], [r.x + 2, r.y + 2], [r.right - 2, r.y + 2], [r.x + 2, r.bottom - 2], [r.right - 2, r.bottom - 2]];
    return pts.filter(([x, y]) => {
      const hit = document.elementFromPoint(x!, y!);
      return !!hit && !e.contains(hit) && !!hit.closest(".kn-update-cards");
    }).length;
  }, sel);
const settle = (p: Page) => p.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
/** O canto dos cartões, para o print. */
async function cornerShot(p: Page, file: string) {
  await settle(p);
  const r = await rectOf(p, CARDS);
  assert.ok(r, "os cartões na tela");
  await p.screenshot({ path: join(out, file), clip: { x: 0, y: Math.max(0, r.y - 24), width: Math.min(p.viewportSize()!.width, r.x + r.width + 24), height: p.viewportSize()!.height - Math.max(0, r.y - 24) } });
}
const luma = (c: string) => {
  const [r, g, b] = (c.match(/\d+(\.\d+)?/g) ?? ["0", "0", "0"]).map(Number);
  return (0.2126 * r! + 0.7152 * g! + 0.0722 * b!) / 255;
};
const cardLook = (p: Page) =>
  p.evaluate(() => {
    const c = getComputedStyle(document.querySelector(".kn-update-card")!);
    return { bg: c.backgroundColor, color: c.color };
  });

const steps: { name: string; ok: boolean; why?: string }[] = [];
async function step(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    steps.push({ name, ok: true });
    console.log(`ok      ${name}`);
  } catch (e) {
    const why = (e instanceof Error ? e.message : String(e)).split("\n").filter((l) => l.trim()).slice(0, 8).join(" | ");
    steps.push({ name, ok: false, why });
    console.log(`FALHOU  ${name}: ${why}`);
  }
}
async function closeAll() {
  for (const h of pages.splice(0)) {
    problems.push(...h.report.problems);
    await h.close().catch(() => {});
  }
}

const TABS = ["home", "notes", "meetings", "dictation", "calendar", "settings"];
const LONGA = [
  "## A mudança da Ana",
  "",
  "Juntei o que a **Ana** anotou sobre a mudança para o apartamento novo, no fim do mês. O caminhão está marcado para o sábado de manhã, e a chave fica com o porteiro a partir de sexta.",
  "",
  "- as caixas da cozinha, embaladas e com o nome do cômodo",
  "- a internet nova, que precisa de uma visita do técnico na semana",
  "",
  "Os móveis grandes vão primeiro, e as plantas ficam para o domingo, no carro.",
].join("\n");

try {
  if (DEMO) {
    await demo();
  } else {
    if (want("baixando")) await downloading();
    if (want("pronta")) await ready();
    if (want("erro")) await failed();
    if (want("desligado")) await off();
    if (want("ingles")) await english();
    if (want("fim")) await endOfLists();
  }
} catch (e) {
  problems.push(String((e as Error).stack ?? e));
} finally {
  await closeAll();
  await browser.close();
  await cli(["stop"]).catch(() => {});
  registry.stop();
  rmSync(data, { recursive: true, force: true });
}

async function downloading() {
  await start({ updates: DOWNLOADING, ui: LOOK });
  const { page: p, report } = await hub("light");
  await step("baixando: a aparência nova [Trocar] e o download com o % e a barra, nessa ordem; sem a faixa no hub", async () => {
    await p.waitForSelector(card("downloading"), { timeout: 10000 });
    const cards = await cardsNow(p);
    assert.deepEqual(cards.map((c) => c.kind), ["look", "downloading"]);
    assert.equal(cards[0]!.text, "Nova aparência pronta");
    assert.deepEqual(cards[0]!.buttons, [{ text: "Trocar", disabled: false }]);
    assert.equal(cards[1]!.text, `Baixando o Kiwi Notes ${V} · 65%`);
    assert.deepEqual(cards[1]!.buttons, []);
    assert.deepEqual(cards[1]!.bar, { now: "65", indeterminate: false, label: `Baixando o Kiwi Notes ${V}` });
    assert.equal(await p.locator("[data-testid=ui-update-ready]").count(), 0, "a faixa não aparece no hub");
    assert.equal(await p.locator(`${CARDS} [role="status"]`).count(), 1, "o anúncio para o VoiceOver");
  });
  await step("em toda aba, os cartões ficam no mesmo canto (embaixo à esquerda) e longe do Kiwi", async () => {
    let first: Rect | null = null;
    for (const tab of TABS) {
      await p.locator(`.kn-tab[data-section=${tab}]`).click();
      await settle(p);
      const r = await rectOf(p, CARDS);
      assert.ok(r, `${tab}: sem os cartões`);
      first ??= r;
      assert.ok(Math.abs(r.x - first.x) < 1 && Math.abs(r.y - first.y) < 1, `${tab}: os cartões mudaram de lugar (${JSON.stringify(r)} × ${JSON.stringify(first)})`);
      const vw = p.viewportSize()!;
      assert.ok(r.x <= 16 && vw.height - (r.y + r.height) <= 16, `${tab}: fora do canto de baixo à esquerda: ${JSON.stringify(r)}`);
      for (const kiwi of [".kn-kiwicat", ".kn-kiwicat-hit"]) {
        const k = await rectOf(p, kiwi);
        assert.ok(k, `${tab}: o Kiwi na tela`);
        assert.ok(!overlap(r, k), `${tab}: o cartão cobre o ${kiwi}`);
      }
      assert.equal(await onTop(p, ".kn-update-card"), 0, `${tab}: o cartão está por baixo de outra coisa`);
      await p.screenshot({ path: join(out, `1-aba-${tab}.png`) });
    }
  });
  await step("ao vivo: o % anda, e sem os bytes a barra fica sem número", async () => {
    await emit(p, "updates.status", { ...DOWNLOADING, done: 90 * MB });
    await p.waitForFunction(() => document.querySelector('.kn-update-card[data-kind="downloading"] [role="progressbar"]')?.getAttribute("aria-valuenow") === "90");
    assert.equal((await cardsNow(p))[1]!.text, `Baixando o Kiwi Notes ${V} · 90%`);
    await emit(p, "updates.status", { state: "downloading", version: V, lastCheck: null });
    await p.waitForSelector('.kn-update-card[data-kind="downloading"] [data-indeterminate]');
    const c = (await cardsNow(p))[1]!;
    assert.equal(c.text, `Baixando o Kiwi Notes ${V}`);
    assert.equal(c.bar?.now, null);
    await emit(p, "updates.status", DOWNLOADING);
    await p.waitForFunction(() => document.querySelector('.kn-update-card[data-kind="downloading"] [role="progressbar"]')?.getAttribute("aria-valuenow") === "65");
  });
  await step("o balão pequeno e o do [Ver mais] ficam por cima, sem tocar nos cartões", async () => {
    await p.locator(".kn-tab[data-section=notes]").click();
    await p.waitForFunction(() => !document.querySelector<HTMLElement>(".kn-hub")?.dataset.catAt);
    // O vidro de CSS do hub, como o app liga quando o helper diz que ele vale (`app.glass`): o print sai como no app.
    await p.evaluate(() => document.querySelector<HTMLElement>(".kn-hub")!.setAttribute("data-glass", "true"));
    await peekKiwi(p);
    await invoke("agent.ask", { text: `/diga ${LONGA}` });
    const small = '.kn-bubble-slot:not([data-phase="exit"]) > .kn-bubble[data-answer]';
    // A resposta inteira, com o agente parado (o "Pensando" também é um balão do canto).
    for (let n = 0; (await invoke("agent.status")).busy; n++) {
      assert.ok(n < 300, "o agente falso não terminou");
      await Bun.sleep(100);
    }
    await peekKiwi(p);
    await p.waitForSelector(`${small} .kn-bubble-more`, { timeout: 30000 });
    await p.waitForTimeout(700);
    await settle(p);
    const cards = (await rectOf(p, CARDS))!;
    const s = (await rectOf(p, small))!;
    assert.ok(!overlap(cards, s), `o balão pequeno toca os cartões: ${JSON.stringify(s)} × ${JSON.stringify(cards)}`);
    assert.equal(await onTop(p, small), 0, "um cartão por cima do balão pequeno");
    await p.screenshot({ path: join(out, "2-balao-pequeno.png") });
    await p.locator(`${small} .kn-bubble-more`).click();
    await p.waitForSelector(".kn-bubble-big.kn-bubble-answer");
    await settle(p);
    const big = (await rectOf(p, ".kn-bubble-big.kn-bubble-answer"))!;
    assert.ok(!overlap(cards, big), `o balão grande toca os cartões: ${JSON.stringify(big)} × ${JSON.stringify(cards)}`);
    assert.equal(await onTop(p, ".kn-bubble-big.kn-bubble-answer"), 0, "um cartão por cima do balão grande");
    await p.screenshot({ path: join(out, "3-balao-ver-mais.png") });
    await p.keyboard.press("Escape");
  });
  await step("[Trocar] chama o ui.reload, e o cartão da aparência sai", async () => {
    const before = report.invokes["ui.reload"] ?? 0;
    await p.locator(`${card("look")} button`).click();
    await p.waitForSelector(card("look"), { state: "detached", timeout: 5000 });
    assert.equal((report.invokes["ui.reload"] ?? 0) - before, 1, "o ui.reload uma vez");
    assert.deepEqual((await cardsNow(p)).map((c) => c.kind), ["downloading"]);
    // O engine trocou: a UI nova já não espera.
    assert.equal((await invoke("ui.status")).pending, null);
  });
  await closeAll();
  await start({ updates: DOWNLOADING, ui: LOOK });
  await step("no claro e no escuro, nas cores do tema", async () => {
    for (const theme of ["light", "dark"] as const) {
      const { page } = await hub(theme);
      await page.waitForSelector(card("downloading"));
      const c = await cardLook(page);
      assert.ok(theme === "light" ? luma(c.bg) > 0.85 && luma(c.color) < 0.3 : luma(c.bg) < 0.3 && luma(c.color) > 0.7, `${theme}: ${JSON.stringify(c)}`);
      assert.deepEqual(await wrapped(page), [], "o botão desceu para outra linha");
      await cornerShot(page, `4-baixando-${theme}.png`);
    }
    await closeAll();
  });
}

/**
 * Rola até o fim toda área que rola (a aba à vista e o que abre por cima, como a árvore das Notas) e devolve os itens
 * que dá para clicar cuja caixa toca a dos cartões, com a área que rola de cada um. A caixa inteira, e não só o centro:
 * um tema com o centro logo acima dos cartões ainda fica com a metade de baixo tampada.
 */
function coveredAtEnd(p: Page) {
  return p.evaluate(async () => {
    const cards = document.querySelector(".kn-update-cards");
    if (!cards) return [];
    const c = cards.getBoundingClientRect();
    const visible = (e: Element) => !e.closest("[hidden]") && !cards.contains(e);
    const scrollers = [...document.querySelectorAll<HTMLElement>("*")].filter((e) => {
      const o = getComputedStyle(e).overflowY;
      return visible(e) && (o === "auto" || o === "scroll") && e.scrollHeight > e.clientHeight + 1;
    });
    for (const e of scrollers) e.scrollTop = e.scrollHeight;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const items = [...document.querySelectorAll<HTMLElement>('button, a[href], input, textarea, select, [role="button"], [role="treeitem"], [role="option"], [role="row"], [role="link"], [role="radio"], [role="checkbox"], [role="switch"], [role="menuitem"], [tabindex="0"]')];
    const out: string[] = [];
    for (const it of items) {
      if (!visible(it)) continue;
      const r = it.getBoundingClientRect();
      if (r.width < 2 || r.height < 2 || getComputedStyle(it).visibility === "hidden") continue;
      if (!(r.x < c.right && c.x < r.right && r.y < c.bottom && c.y < r.bottom)) continue;
      // Fora da tela de verdade (recortado pela área que rola), não conta.
      const sc = scrollers.find((e) => e.contains(it));
      if (sc) {
        const v = sc.getBoundingClientRect();
        if (r.bottom <= v.top || r.top >= v.bottom) continue;
      }
      const name = (it.getAttribute("aria-label") || it.textContent || "").trim().replace(/\s+/g, " ").slice(0, 40);
      out.push(`${it.tagName.toLowerCase()}.${[...it.classList].join(".")} "${name}" (rola em: ${sc ? sc.tagName.toLowerCase() + "." + [...sc.classList].join(".") : "nada"})`);
    }
    if ((window as any).__debugScrollers) {
      for (const e of document.querySelectorAll<HTMLElement>("*")) {
        const o = getComputedStyle(e).overflowY;
        const r = e.getBoundingClientRect();
        if (visible(e) && (o === "auto" || o === "scroll") && r.x < c.right && c.x < r.right && r.y < c.bottom && c.y < r.bottom)
          out.push(`SCROLLER ${e.tagName.toLowerCase()}.${[...e.classList].join(".")} pb=${getComputedStyle(e).paddingBottom} ${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)} over=${e.scrollHeight > e.clientHeight + 1}`);
      }
    }
    return out;
  });
}

async function endOfLists() {
  await start({ updates: READY, ui: LOOK });
  // As listas longas: 40 notas inventadas, em duas pastas.
  for (let i = 1; i <= 40; i++) await invoke("notes.create", { folder: i % 2 ? "Receitas" : "Viagens", title: `Exemplo ${i}`, content: `# Exemplo ${i}\n\nTexto de exemplo.\n` });
  const { page: p } = await hub("light");
  await p.waitForSelector(card("ready"), { timeout: 10000 });
  if (process.env.DEBUG_SCROLLERS) await p.evaluate(() => ((window as any).__debugScrollers = true));
  await step("no fim de cada lista, nada que dá para clicar fica embaixo dos cartões (as abas, as Notas com a barra lateral e Ajustes › Aparência)", async () => {
    const found: string[] = [];
    for (const tab of TABS) {
      await p.locator(`.kn-tab[data-section=${tab}]`).click();
      await settle(p);
      await Bun.sleep(400);
      for (const c of await coveredAtEnd(p)) found.push(`${tab}: ${c}`);
      if (tab === "settings") {
        for (const topic of ["appearance", "agent", "about"]) {
          await p.locator(`.kn-prefs-item[data-topic=${topic}]`).click();
          await settle(p);
          await Bun.sleep(400);
          for (const c of await coveredAtEnd(p)) found.push(`settings/${topic}: ${c}`);
          if (topic === "appearance") await p.screenshot({ path: join(out, "10-fim-aparencia.png") });
        }
      }
      if (tab === "notes") {
        // A árvore das Notas, aberta pela pasta no canto de cima à esquerda, com a lista longa.
        await p.locator('.kn-hub-pane[data-section="notes"] .kn-crumb, .kn-hub-start button').first().click();
        await p.waitForSelector('[role="tree"], .kn-tree', { timeout: 5000 }).catch(() => {});
        await settle(p);
        for (const c of await coveredAtEnd(p)) found.push(`notes/árvore: ${c}`);
        await p.screenshot({ path: join(out, "10-fim-notas.png") });
        await p.keyboard.press("Escape");
      }
    }
    for (const f of found) console.log(`        tampado: ${f}`);
    assert.equal(found.filter((f) => !f.includes("SCROLLER")).length, 0, `${found.length} itens embaixo dos cartões no fim da rolagem`);
  });
  await closeAll();
}

async function ready() {
  await start({ updates: READY });
  for (const theme of ["light", "dark"] as const) {
    const { page: p, report } = await hub(theme);
    await step(`(${theme}) pronta: "Kiwi Notes ${V} está pronto" com o [Reiniciar]`, async () => {
      await p.waitForSelector(card("ready"), { timeout: 10000 });
      const cards = await cardsNow(p);
      assert.deepEqual(cards.map((c) => c.kind), ["ready"]);
      assert.equal(cards[0]!.text, `Kiwi Notes ${V} está pronto`);
      assert.deepEqual(cards[0]!.buttons, [{ text: "Reiniciar", disabled: false }]);
      assert.deepEqual(await wrapped(p), [], "o botão desceu para outra linha");
      await cornerShot(p, `5-pronta-${theme}.png`);
    });
    if (theme === "dark") break;
    await step("[Reiniciar] chama o updates.apply uma vez e vira \"Reiniciando…\"; o cartão fica", async () => {
      await p.locator(`${card("ready")} button`).click();
      await p.waitForFunction(() => document.querySelector('.kn-update-card[data-kind="ready"] button')?.textContent === "Reiniciando…");
      assert.equal(report.invokes["updates.apply"], 1);
      // O engine passou a aplicar (no app, ele fecha e reabre), e o cartão segue com a versão e o botão parado.
      assert.equal((await invoke("app.about")).updates.state, "applying");
      await Bun.sleep(600);
      assert.deepEqual(await cardsNow(p), [{ kind: "ready", text: `Kiwi Notes ${V} está pronto`, buttons: [{ text: "Reiniciando…", disabled: true }], bar: null }]);
      await cornerShot(p, "6-reiniciando.png");
    });
    await closeAll();
    await start({ updates: READY });
  }
  await closeAll();
}

async function failed() {
  await start({ updates: REFUSED });
  for (const theme of ["light", "dark"] as const) {
    const { page: p } = await hub(theme);
    await step(`(${theme}) erro de uma versão nova: o cartão diz em uma linha, com o [Ver por quê]`, async () => {
      await p.waitForSelector(card("error"), { timeout: 10000 });
      const cards = await cardsNow(p);
      assert.deepEqual(cards.map((c) => c.kind), ["error"]);
      assert.equal(cards[0]!.text, `Não deu para instalar o Kiwi Notes ${V}`);
      assert.deepEqual(cards[0]!.buttons, [{ text: "Ver por quê", disabled: false }]);
      const h = await p.locator(".kn-update-card-text").evaluate((e) => ({ h: e.getBoundingClientRect().height, line: parseFloat(getComputedStyle(e).lineHeight) }));
      assert.ok(h.h < h.line * 1.5, `mais de uma linha: ${JSON.stringify(h)}`);
      assert.deepEqual(await wrapped(p), [], "o botão desceu para outra linha");
      await cornerShot(p, `7-erro-${theme}.png`);
    });
    if (theme === "dark") break;
    await step("[Ver por quê] abre Ajustes › Sobre, com a faixa do erro", async () => {
      await p.locator(`${card("error")} button`).click();
      await p.waitForSelector('.kn-hub-pane[data-section="settings"]:not([hidden]) .kn-about-band[data-tone="error"]', { timeout: 10000 });
      assert.match(await p.locator(".kn-about-band .kn-about-line").first().innerText(), /recusada|não deu|Não deu/i);
      await p.screenshot({ path: join(out, "8-erro-sobre.png") });
    });
    await step("o erro da checagem (sem internet) não tem cartão: ele sai ao vivo", async () => {
      await emit(p, "updates.status", OFFLINE);
      await p.waitForSelector(CARDS, { state: "detached", timeout: 5000 });
    });
    await closeAll();
  }
  await closeAll();
}

async function off() {
  await start({ ui: LOOK });
  await step("build sem atualizador (o `off` do headless): nenhum cartão, nem o da aparência nova", async () => {
    const { page: p } = await hub("light");
    assert.equal((await invoke("app.about")).updates.state, "off");
    assert.ok((await invoke("ui.status")).pending, "a aparência nova espera");
    await Bun.sleep(1200);
    assert.equal(await p.locator(CARDS).count(), 0);
  });
  await closeAll();
  await start({ updates: READY, ui: LOOK });
  await step("Buscar atualizações desligado em Ajustes, com a versão já baixada: o app a segue `ready` (o menu e o Sobre), e os cartões saem na hora; voltam ao ligar", async () => {
    const { page: p } = await hub("light");
    await p.waitForSelector(card("ready"), { timeout: 10000 });
    assert.deepEqual((await cardsNow(p)).map((c) => c.kind), ["look", "ready"]);
    assert.equal(await p.locator(".kn-hub[data-update-cards]").count(), 1, "com os cartões, o espaço no fim das listas");
    await invoke("settings.set", { checkUpdates: false });
    await p.waitForSelector(CARDS, { state: "detached", timeout: 5000 });
    assert.equal(await p.locator(".kn-hub[data-update-cards]").count(), 0, "sem os cartões, o espaço sai");
    // O que o hub recebe segue `ready` (T25110): quem tira os cartões é o interruptor, e não o estado.
    assert.equal((await invoke("app.about")).updates.state, "ready");
    await invoke("settings.set", { checkUpdates: true });
    await p.waitForSelector(card("ready"), { timeout: 5000 });
    assert.deepEqual((await cardsNow(p)).map((c) => c.kind), ["look", "ready"]);
  });
  await closeAll();
  await start({ updates: REFUSED });
  await step("Buscar atualizações desligado em Ajustes, com o erro de uma versão nova: o cartão sai e volta", async () => {
    const { page: p } = await hub("light");
    await p.waitForSelector(card("error"), { timeout: 10000 });
    await invoke("settings.set", { checkUpdates: false });
    await p.waitForSelector(CARDS, { state: "detached", timeout: 5000 });
    assert.equal((await invoke("app.about")).updates.state, "off");
    await invoke("settings.set", { checkUpdates: true });
    await p.waitForSelector(card("error"), { timeout: 5000 });
  });
  await closeAll();
  await start({ updates: READY, ui: LOOK });
  await step("nas outras janelas (Notas, Ajustes), a faixa \"Nova aparência pronta\" continua", async () => {
    for (const window of ["notes", "settings"] as const) {
      const h = await openWindow(browser, ctx, { window, scale: 1, theme: "light", width: 900, height: 640, motion: false, browser: "webkit", query: {} });
      pages.push(h);
      await h.page.waitForSelector("[data-testid=ui-update-ready]", { timeout: 10000 });
      assert.equal(await h.page.locator(CARDS).count(), 0, `${window}: sem os cartões do hub`);
    }
  });
  await closeAll();
}

async function english() {
  await start({ updates: READY, ui: LOOK });
  await invoke("settings.set", { language: "en" });
  await step("em inglês: os textos e os botões", async () => {
    const { page: p } = await hub("light");
    await p.waitForSelector(card("ready"), { timeout: 10000 });
    const cards = await cardsNow(p);
    assert.deepEqual(cards.map((c) => [c.text, c.buttons.map((b) => b.text)]), [["New look ready", ["Switch"]], [`Kiwi Notes ${V} is ready`, ["Restart"]]]);
    assert.equal(await p.locator(CARDS).getAttribute("aria-label"), "Updates");
    await emit(p, "updates.status", DOWNLOADING);
    await p.waitForSelector(card("downloading"));
    assert.equal((await cardsNow(p))[1]!.text, `Downloading Kiwi Notes ${V} · 65%`);
    await emit(p, "updates.status", REFUSED);
    await p.waitForSelector(card("error"));
    assert.deepEqual((await cardsNow(p)).map((c) => [c.text, c.buttons.map((b) => b.text)])[1], [`Couldn't install Kiwi Notes ${V}`, ["See why"]]);
    assert.deepEqual(await wrapped(p), [], "o botão desceu para outra linha");
    await cornerShot(p, "9-ingles.png");
  });
  await invoke("settings.set", { language: "pt" });
  await closeAll();
}

/** O vídeo do PR: o hub nas Notas; a aparência nova e o download andando, a versão pronta e o [Reiniciar]. */
async function demo() {
  await start({ updates: READY, ui: LOOK });
  const video = join(out, "video");
  const { page: p } = await hub("light", { video, motion: true });
  await p.locator(".kn-tab[data-section=notes]").click();
  await emit(p, "updates.status", { state: "downloading", version: V, done: 0, total: TOTAL, lastCheck: null });
  await p.waitForSelector(card("downloading"));
  await Bun.sleep(900);
  for (let pct = 8; pct <= 100; pct += 8) {
    await emit(p, "updates.status", { state: "downloading", version: V, done: Math.min(pct, 100) * MB, total: TOTAL, lastCheck: null });
    await Bun.sleep(260);
  }
  await emit(p, "updates.status", READY);
  await p.waitForSelector(card("ready"));
  await Bun.sleep(1400);
  const b = (await p.locator(`${card("ready")} button`).boundingBox())!;
  await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 });
  await Bun.sleep(300);
  await p.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await Bun.sleep(1600);
  const l = (await p.locator(`${card("look")} button`).boundingBox())!;
  await p.mouse.move(l.x + l.width / 2, l.y + l.height / 2, { steps: 12 });
  await Bun.sleep(300);
  await p.mouse.click(l.x + l.width / 2, l.y + l.height / 2);
  await Bun.sleep(1400);
  const path = await p.video()?.path();
  await closeAll();
  console.log(`vídeo: ${path}`);
}

for (const f of readdirSync(out).filter((f) => f.endsWith(".png"))) {
  const webp = Bun.spawnSync(["cwebp", "-quiet", "-q", "82", join(out, f), "-o", join(out, f.replace(/\.png$/, ".webp"))]);
  if (webp.exitCode !== 0) problems.push(`cwebp ${f}: ${webp.stderr.toString()}`);
}
for (const p of problems) console.log(`problema  ${p}`);
const failedSteps = steps.filter((s) => !s.ok);
console.log(failedSteps.length || problems.length ? `\n${failedSteps.length} passo(s) falharam, ${problems.length} problema(s)` : `\ntudo certo (${steps.length} passos)\nprints em ${out}`);
process.exit(failedSteps.length || problems.length ? 1 : 0);
