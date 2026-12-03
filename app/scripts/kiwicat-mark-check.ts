// A marca do Kiwi só sem emote na cabeça (spec #70 D2, T997): mede, em cada estado × paleta × tamanho × tema, a caixa
// da marca de balão não visto e a do emote que o gato desenha, e falha se as duas aparecem juntas e se cruzam. Também
// confere a regra: com um balão não visto, a marca acende sem emote e apaga com ele.
//
// - o overlay: a página de verdade (dist/catoverlay), com os comandos como o helper manda (`set`), nos 7 estados que o
//   helper usa e no dormindo (o repouso longo, pelo relógio do Playwright), nas 5 paletas, nas escalas 0,6, 1 e 1,6 e
//   nos dois temas;
// - o Hub: o de verdade, no headless com o agente falso (`/diga`, `/lento`, `/sem-rede`), no repouso, dormindo, agindo,
//   pronto e erro, nas 5 paletas, nas escalas 1 e 2 da janela e nos dois temas.
//
// O emote visível é o grupo dos emotes com desenho (não o `data-emote-shown`): rodado na base, o roteiro mede o de hoje
// e lista os cruzamentos. Nada nativo na tela, nenhum agente de verdade, nenhum microfone. Tudo inventado.
//
//   bun scripts/kiwicat-mark-check.ts [pasta]            # tudo
//   ONLY=overlay bun scripts/kiwicat-mark-check.ts       # só o overlay (ou ONLY=hub)
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { webkit, type Page } from "playwright-core";
import { connect, request } from "./cli";
import { openWindow, type UiContext } from "./ui-page";
import { fakeRegistry } from "../src/agent/fake/registry";
import { CAT_PALETTES } from "../src/shared/kiwicat-colors";
import { overlayPlacement } from "../ui/catoverlay/placement";

const app = resolve(import.meta.dir, "..");
const out = resolve(process.argv[2] ?? join(tmpdir(), "kiwi-T997-marca"));
mkdirSync(out, { recursive: true });
const only = process.env.ONLY ?? "";

type Box = { x: number; y: number; w: number; h: number };
type Sample = {
  where: string; theme: string; cor: string; size: string; estado: string; emote: string;
  unseen: boolean; emoteShown: boolean; markShown: boolean; mark: Box; emoteBox: Box | null; crosses: boolean;
};
const samples: Sample[] = [];
const problems: string[] = [];

/** A marca, o emote e o estado, como a pessoa os vê: a opacidade da marca e o desenho do grupo dos emotes. */
async function measure(p: Page, o: { mark: string; cat: string; unseen: () => Promise<boolean> }) {
  // Dois quadros e o fim da transição da marca (140 ms; com o Reduzir movimento, nenhuma).
  await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await Bun.sleep(220);
  const m = await p.evaluate(({ mark, cat }) => {
    const box = (r: DOMRect) => ({ x: r.x, y: r.y, w: r.width, h: r.height });
    const markEl = document.querySelector<HTMLElement>(mark)!;
    const root = document.querySelector<HTMLElement>(cat)!;
    const group = root.querySelector("svg > g");
    const drawn = !!group && group.childElementCount > 0;
    const r = drawn ? group!.getBoundingClientRect() : null;
    return {
      estado: root.dataset.estado ?? "", emote: root.dataset.emote ?? "",
      markShown: Number(getComputedStyle(markEl).opacity) > 0.05, mark: box(markEl.getBoundingClientRect()),
      emoteShown: !!r && r.width > 0 && r.height > 0, emoteBox: r ? box(r) : null,
    };
  }, { mark: o.mark, cat: o.cat });
  const e = m.emoteBox;
  const crosses = !!e && m.mark.x < e.x + e.w && e.x < m.mark.x + m.mark.w && m.mark.y < e.y + e.h && e.y < m.mark.y + m.mark.h;
  return { ...m, unseen: await o.unseen(), crosses };
}

/** O repouso até o Kiwi dormir (240–360 s, no `CatVisual`), pelo relógio do Playwright, em passos de 10 s. */
async function fallAsleep(p: Page, cat: string) {
  for (let i = 0; i < 50; i++) {
    await p.clock.runFor(10_000);
    if (await p.evaluate((c) => document.querySelector<HTMLElement>(c)?.dataset.emote === "dormindo", cat)) return;
  }
  assert.fail(`${cat}: o Kiwi não dormiu em 500 s de repouso`);
}

function record(s: Sample) {
  samples.push(s);
  const at = `${s.where} ${s.theme} ${s.cor} ${s.size} ${s.estado}/${s.emote}`;
  if (s.markShown && s.emoteShown && s.crosses) problems.push(`${at}: a marca e o emote visíveis e cruzados`);
  if (s.markShown && s.emoteShown) problems.push(`${at}: a marca acesa com emote na cabeça`);
  if (s.unseen && !s.emoteShown && !s.markShown) problems.push(`${at}: balão não visto, sem emote, e a marca apagada`);
  if (!s.unseen && s.markShown) problems.push(`${at}: a marca acesa sem balão não visto`);
}

const browser = await webkit.launch({ headless: true });
const shots: string[] = [];
try {
  // ------------------------------------------------------------------------------------------------------------ overlay
  if (only !== "hub") {
    const page = join(app, "dist", "catoverlay");
    const build = spawnSync("bun", ["x", "vite", "build"], { cwd: app, stdio: "ignore", env: { ...process.env, KIWI_UI_WINDOW: "catoverlay" } });
    assert.ok(build.status === 0 && existsSync(join(page, "index.html")), "o build da página catoverlay");
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(r) {
        const file = Bun.file(join(page, new URL(r.url).pathname.replace(/^\/$/, "/index.html")));
        return (await file.exists()) ? new Response(file) : new Response("", { status: 404 });
      },
    });
    const STATES = ["repouso", "acordou", "ouvindo", "thinking", "agindo", "pronto", "erro"];
    let n = 0;
    try {
      for (const theme of ["dark", "light"] as const) {
        for (const escala of ["0.60", "1.00", "1.60"]) {
          const query = `escala=${escala}&lado=right&balao=acima`;
          const place = overlayPlacement(new URLSearchParams(query));
          const ctx = await browser.newContext({ viewport: { width: place.winW + 300, height: place.winH }, deviceScaleFactor: 2, colorScheme: theme, reducedMotion: "reduce" });
          await ctx.addInitScript(() => {
            (window as any).webkit = { messageHandlers: { kiwiCat: { postMessage: () => {} } } };
          });
          // O relógio do Playwright (o tempo corre normal): o dormindo chega pulando os 240–360 s de repouso.
          await ctx.clock.install();
          const p = await ctx.newPage();
          const errors: string[] = [];
          p.on("pageerror", (e) => errors.push(e.message));
          await p.goto(`http://127.0.0.1:${server.port}/index.html?backend=none&${query}`);
          await p.waitForFunction(() => (window as any).kiwiCatReady === true, undefined, { timeout: 20_000 });
          const set = (i: Record<string, unknown>) => p.evaluate((x) => (window as any).kiwiOverlay.set(x), i);
          for (const pal of CAT_PALETTES) {
            await set({ cor: pal.id, visible: true });
            // Acordado: o dormindo da paleta de antes não fica no repouso desta (o `set` do repouso não acorda o Kiwi).
            await set({ estado: "agindo" });
            await p.waitForFunction(() => document.querySelector<HTMLElement>("#root")?.dataset.emote !== "dormindo");
            for (const estado of STATES) {
              // Uma resposta nova com o mouse longe: o balão espera, não visto.
              await set({ estado, bubble: { text: `Exemplo ${++n}: a lista da Ana está pronta.`, error: false } });
              const m = await measure(p, { mark: "#cat-mark", cat: "#root", unseen: () => p.evaluate(() => (window as any).kiwiOverlayStats.unseen) });
              record({ where: "overlay", theme, cor: pal.id, size: `escala ${escala}`, ...m, estado: `${estado}:${m.estado}` });
              if (escala === "1.00" && pal.id === "prisma-original") {
                const file = `overlay-${theme}-${estado}.png`;
                await p.locator("#cat").screenshot({ path: join(out, file) });
                shots.push(file);
              }
            }
            // Dormindo (#550, o caso do harry): a resposta fica não vista no repouso, e o Kiwi pega no sono; o zZ vence.
            await set({ estado: "repouso", bubble: { text: `Exemplo ${++n}: a lista da Ana está pronta.`, error: false } });
            await fallAsleep(p, "#root");
            const m = await measure(p, { mark: "#cat-mark", cat: "#root", unseen: () => p.evaluate(() => (window as any).kiwiOverlayStats.unseen) });
            record({ where: "overlay", theme, cor: pal.id, size: `escala ${escala}`, ...m, estado: `dormindo:${m.estado}` });
            if (escala === "1.00" && pal.id === "prisma-original") {
              const file = `overlay-${theme}-dormindo.png`;
              await p.locator("#cat").screenshot({ path: join(out, file) });
              shots.push(file);
            }
          }
          assert.deepEqual(errors, [], `overlay ${theme} ${escala}: erros na página`);
          await ctx.close();
        }
      }
    } finally {
      server.stop(true);
    }
  }

  // ---------------------------------------------------------------------------------------------------------------- hub
  if (only !== "overlay") {
    const data = mkdtempSync(join(tmpdir(), "kiwi-T997-hub-"));
    const registry = fakeRegistry([
      { name: "@agentclientprotocol/claude-agent-acp", version: "0.106.0", files: { "dist/index.js": "" } },
      { name: "zod", version: "4.6.7", files: { "index.js": "" } },
    ]);
    const packages = join(data, "packages.json");
    writeFileSync(packages, JSON.stringify(registry.pinned));
    const cli = async (args: string[]) => {
      const p = Bun.spawn([process.execPath, join(app, "scripts/cli.ts"), ...args, "--data", data], {
        cwd: app, stdout: "pipe", stderr: "pipe",
        env: { ...process.env, KIWI_FAKE_AGENT: "1", KIWI_ADAPTER_REGISTRY: registry.url, KIWI_ADAPTER_PACKAGES: packages },
      });
      const text = await new Response(p.stdout).text();
      const err = await new Response(p.stderr).text();
      assert.equal(await p.exited, 0, text + err);
      return text;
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
    try {
      await cli(["start", "--no-helper"]);
      await invoke("agent.enable", { consent: true });
      await invoke("agent.download");
      await invoke("agent.configure", { onboarding: { state: "done" } });
      // O gato fica no Hub: o do overlay entraria com o pedido, e o do Hub iria embora (como no kiwicat-hub-check).
      await invoke("settings.set", { kiwicat: { overlay: false } });
      for (let n = 0; (await invoke("agent.status")).adapter.phase !== "ready"; n++) { assert.ok(n < 200); await Bun.sleep(100); }
      let n = 0;
      for (const theme of ["dark", "light"] as const) {
        for (const scale of [1, 2] as const) {
          const w = await openWindow(browser, ctx, { window: "hub", scale, theme, width: 1000, height: 700, motion: false, browser: "webkit", query: {}, clock: true });
          const p = w.page;
          try {
            await p.waitForSelector('.kn-kiwicat[data-ready="true"]');
            await p.locator('[role="tab"][data-section="notes"]').click();
            await p.waitForFunction(() => !document.querySelector<HTMLElement>(".kn-hub")?.dataset.catAt);
            await p.mouse.move(40, 120);
            await p.waitForFunction(() => document.querySelector<HTMLElement>(".kn-hub")!.dataset.bubblePeek === "false");
            const unseen = () => p.evaluate(() => document.querySelector<HTMLElement>(".kn-hub")!.dataset.bubbleUnseen === "true");
            const take = async (cor: string, label: string) => {
              const m = await measure(p, { mark: ".kn-kiwicat-mark", cat: ".kn-kiwicat", unseen });
              record({ where: "hub", theme, cor, size: `janela ${scale}×`, ...m, estado: `${label}:${m.estado}` });
              if (scale === 2 && cor === "prisma-original") {
                const file = `hub-${theme}-${label}.png`;
                const clip = await p.locator(".kn-kiwicat").evaluate((c) => { const r = c.getBoundingClientRect(); return { x: r.x - 16, y: r.y - 16, width: r.width + 32, height: r.height + 32 }; });
                await p.screenshot({ path: join(out, file), clip });
                shots.push(file);
              }
            };
            for (const pal of CAT_PALETTES) {
              await invoke("settings.set", { kiwicat: { cor: pal.id } });
              await p.waitForSelector(`.kn-kiwicat[data-cor="${pal.id}"]`);
              // Terminou: a resposta nova, não vista, com as estrelas do feliz; depois o repouso, sem emote.
              await invoke("agent.ask", { text: `/diga Exemplo ${++n}: a lista da Ana está pronta.` });
              await p.waitForSelector('.kn-kiwicat[data-emote="feliz"]', { timeout: 30_000 });
              await take(pal.id, "pronto");
              await p.waitForSelector('.kn-kiwicat[data-emote="repouso"]', { timeout: 10_000 });
              await take(pal.id, "repouso");
              // Dormindo: o Kiwi pega no sono no repouso, com o zZ e sem a marca. O balão da resposta já saiu pelo relógio
              // dele (spec #32534) e levou o "não visto"; o caso do balão não visto dormindo é o do overlay.
              await fallAsleep(p, ".kn-kiwicat");
              await take(pal.id, "dormindo");
              // Fazendo algo, com o balão de antes ainda não visto.
              await invoke("agent.ask", { text: "/lento" });
              await p.waitForSelector('.kn-kiwicat[data-state="agindo"]', { timeout: 30_000 });
              await take(pal.id, "agindo");
              await p.waitForSelector('.kn-kiwicat[data-emote="repouso"]', { timeout: 30_000 });
              // O erro: a nuvem do confuso, com o balão do erro não visto.
              await invoke("agent.ask", { text: "/sem-rede" });
              await p.waitForSelector('.kn-kiwicat[data-emote="confuso"]', { timeout: 30_000 });
              await take(pal.id, "erro");
            }
            assert.deepEqual(w.report.problems, [], `hub ${theme} ${scale}×: erros na página`);
          } finally {
            await w.close();
          }
        }
      }
    } finally {
      await cli(["stop"]).catch(() => {});
      registry.stop();
      rmSync(data, { recursive: true, force: true });
    }
  }
} finally {
  await browser.close();
}

// Cada lado mediu o que devia: o repouso com a marca, e os estados com emote com o balão não visto.
const by = (f: (s: Sample) => boolean) => samples.filter(f).length;
const summary = {
  samples: samples.length,
  overlay: by((s) => s.where === "overlay"),
  hub: by((s) => s.where === "hub"),
  unseenWithEmote: by((s) => s.unseen && s.emoteShown),
  unseenAtRest: by((s) => s.unseen && !s.emoteShown),
  crossesIfBothShown: by((s) => s.emoteShown && s.crosses),
  problems: problems.length,
};
writeFileSync(join(out, "relatorio.json"), `${JSON.stringify({ summary, problems, samples, shots }, null, 2)}\n`);
console.log(`kiwicat-mark: ${JSON.stringify(summary)}`);
console.log(`kiwicat-mark: o relatório em ${join(out, "relatorio.json")}`);
for (const p of problems.slice(0, 20)) console.log(`  ${p}`);
if (only !== "hub") assert.ok(by((s) => s.where === "overlay" && s.unseen && s.emoteShown) > 0 && by((s) => s.where === "overlay" && s.unseen && !s.emoteShown) > 0, "overlay: faltou estado com e sem emote");
if (only !== "overlay") assert.ok(by((s) => s.where === "hub" && s.unseen && s.emoteShown) > 0 && by((s) => s.where === "hub" && s.unseen && !s.emoteShown) > 0, "hub: faltou estado com e sem emote");
// O repouso de verdade, sem emote: é nele que a marca tem de acender (o Kiwi acordado, sem o zZ de antes).
for (const where of [only !== "hub" && "overlay", only !== "overlay" && "hub"].filter(Boolean)) {
  const rest = samples.filter((s) => s.where === where && s.estado.startsWith("repouso:"));
  assert.equal(rest.length, where === "overlay" ? 30 : 20, `${where}: as medidas do repouso`);
  assert.ok(rest.every((s) => s.unseen && !s.emoteShown), `${where}: o repouso com o balão não visto e sem emote`);
}
// O dormindo de verdade: em cada medida dele, o zZ desenhado e a marca apagada. No overlay, o balão segue não visto
// (o caso do #550). No Hub, não: o balão da resposta sai pelo relógio dele (spec #32534, ~1 min) e leva o "não visto"
// junto, bem antes dos 240–360 s do sono; lá, o dormindo é sem marca de qualquer jeito.
for (const where of [only !== "hub" && "overlay", only !== "overlay" && "hub"].filter(Boolean)) {
  const asleep = samples.filter((s) => s.where === where && s.estado.startsWith("dormindo:"));
  assert.equal(asleep.length, where === "overlay" ? 30 : 20, `${where}: as medidas do dormindo`);
  assert.ok(asleep.every((s) => s.emote === "dormindo" && s.emoteShown && !s.markShown), `${where}: o dormindo com o zZ e sem a marca`);
  if (where === "overlay") assert.ok(asleep.every((s) => s.unseen), "overlay: o dormindo com o balão não visto");
}
assert.deepEqual(problems, [], `${problems.length} problemas`);
console.log("kiwicat-mark: ok");
