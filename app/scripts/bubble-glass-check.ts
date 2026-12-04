// O balão do overlay com o vidro (spec #33, parte D, T543): a página de verdade num WebKit headless, recebendo o que o
// helper manda (`set({glass, visible, bubble, …})`), como o CatOverlay.swift. Nada nativo na tela, nenhum agente.
//
// - sem o `glass` (o helper antes do macOS 26, ou o "Reduzir transparência"): o balão de sempre, e a página não manda
//   forma nenhuma;
// - com `glass: true`: o balão sem fundo, borda, sombra e rabicho, as cores no tema do Mac, e a forma da casca no
//   `kiwiCat` (`glass: {x, y, w, h, tail, outline, error}`), igual ao retângulo dela; `null` quando o balão sai;
// - o "Ver mais" anda pela mola (~0,4 s), com uma forma por quadro; no "Ver menos", o resumo só entra no fim;
// - "Reduzir movimento": troca na hora; `glass: false`: o balão de sempre de novo, e um `glass: null` ao helper.
//
// O vidro do headless é de mentira: um retângulo atrás da página, na forma que ela manda (o de verdade é o
// `CatBubbleGlass` do helper, com o `swift test`). Sai na pasta: os prints, `ver-mais.webm` e `vidro.webp`.
//
//   bun scripts/bubble-glass-check.ts [pasta]
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, renameSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { webkit, type Page } from "playwright-core";
import { DEFAULT_CAT_COLOR, catPalette } from "../src/shared/kiwicat-colors";
import { overlayPlacement, openPlacement } from "../ui/catoverlay/placement";

const app = resolve(import.meta.dir, "..");
const out = resolve(process.argv[2] ?? join(tmpdir(), "kiwi-T543-vidro"));
mkdirSync(out, { recursive: true });
const ONLY = process.env.ONLY?.split(",");
const step = (n: string) => !ONLY || ONLY.includes(n);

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

const LONG =
  "Li as três receitas da pasta Cozinha. A do bolo de laranja leva 3 ovos e assa por 40 minutos; a de pão de queijo, " +
  "polvilho azedo e meia xícara de leite; a de torta de limão pede massa pronta e 4 limões. Juntei as compras numa " +
  "lista só, na nota Cozinha/compras.md, separada por receita, com o que já tem na despensa riscado. Se quiser, eu marco " +
  "um lembrete para sábado às 9h, antes da feira, e deixo a lista no topo das notas para abrir no celular. Também dá " +
  "para dobrar a receita do bolo: aí são 6 ovos, 4 laranjas e uma forma maior, e o forno fica no médio por 50 minutos.";
const SHORT = "Pronto: a lista está em Cozinha/compras.md.";
const QUERY = "escala=1.00&lado=right&balao=acima";
const SALA = 360;
const ACCENT = catPalette(DEFAULT_CAT_COLOR).accentColor.toLowerCase();

const browser = await webkit.launch({ headless: true });
const report: { scope: string; checks: string[]; problems: string[] } = {
  scope: "WebKit headless, the real overlay page (dist/catoverlay), commands as the helper sends them; the glass behind is a stand-in drawn from the shape the page sends",
  checks: [],
  problems: [],
};

type Shape = { x: number; y: number; w: number; h: number; tail: string; outline: string; error: boolean };
type Post = { bubble?: { x: number; y: number; w: number; h: number } | null; open?: boolean; glass?: Shape | null };

async function openPage(o: { theme: "light" | "dark"; reduced?: boolean; video?: string }) {
  const place = overlayPlacement(new URLSearchParams(QUERY));
  const width = openPlacement(place, 380).winW;
  const height = place.catH + SALA;
  const ctx = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 2,
    colorScheme: o.theme,
    reducedMotion: o.reduced ? "reduce" : "no-preference",
    ...(o.video ? { recordVideo: { dir: o.video, size: { width: width * 2, height: height * 2 } } } : {}),
  });
  // O `kiwiCat` do helper: guarda o que a página manda e, como o helper, desenha um "vidro" atrás dela na forma.
  await ctx.addInitScript(() => {
    const posts: unknown[] = [];
    (window as any).__posts = posts;
    let glass: HTMLDivElement | null = null;
    (window as any).webkit = {
      messageHandlers: {
        kiwiCat: {
          postMessage: (m: any) => {
            posts.push(JSON.parse(JSON.stringify(m)));
            if (!("glass" in m)) return;
            if (!glass) {
              glass = document.createElement("div");
              glass.id = "fake-glass";
              glass.style.cssText = "position:fixed;z-index:-1;border-radius:22px;pointer-events:none;backdrop-filter:blur(18px) saturate(1.6);" +
                "background:color-mix(in srgb, Canvas 55%, transparent);";
              document.documentElement.append(glass);
            }
            const s = m.glass;
            glass.style.display = s ? "block" : "none";
            if (s) Object.assign(glass.style, { left: `${s.x}px`, top: `${s.y}px`, width: `${s.w}px`, height: `${s.h}px`, boxShadow: `0 0 0 2px ${s.error ? "#d1342a" : s.outline}` });
          },
        },
      },
    };
  });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => report.problems.push(`pageerror: ${e.message}`));
  await p.goto(`http://127.0.0.1:${server.port}/index.html?backend=none&${QUERY}`);
  await p.waitForFunction(() => (window as any).kiwiCatReady === true, undefined, { timeout: 20_000 });
  // Um fundo de "mesa" atrás de tudo, para o vidro de mentira ter o que borrar nos prints.
  await p.evaluate(() => {
    document.documentElement.style.background =
      "linear-gradient(135deg, #f59e0b 0%, #ec4899 35%, #6366f1 70%, #0ea5e9 100%)";
  });
  return { ctx, p, width, height };
}

const set = (p: Page, input: Record<string, unknown>) => p.evaluate((i) => (window as any).kiwiOverlay.set(i), input);
const stats = (p: Page) => p.evaluate(() => (window as any).kiwiOverlayStats);
const posts = (p: Page) => p.evaluate(() => (window as any).__posts as Post[]);
const glassPosts = async (p: Page) => (await posts(p)).filter((m) => "glass" in m);
const shell = (p: Page) => p.evaluate(() => {
  const r = document.getElementById("bubble")!.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
});
const style = (p: Page) => p.evaluate(() => {
  const b = getComputedStyle(document.getElementById("bubble")!);
  const tail = document.querySelector("#bubble .kn-bubble-tail");
  return {
    bg: b.backgroundColor,
    border: b.borderTopColor,
    shadow: b.boxShadow,
    color: b.color,
    tail: tail ? getComputedStyle(tail).display : "",
    side: (tail as HTMLElement | null)?.dataset.side ?? "",
  };
});
const frames = (p: Page, n = 2) => p.evaluate((k) => new Promise((r) => {
  let left = k;
  const f = () => (--left <= 0 ? r(null) : requestAnimationFrame(f));
  requestAnimationFrame(f);
}), n);
const settle = async (p: Page) => { await frames(p); await Bun.sleep(260); };
const near = (a: number, b: number, d = 1) => Math.abs(a - b) <= d;
const sameRect = (s: { x: number; y: number; w: number; h: number }, r: { x: number; y: number; w: number; h: number }) =>
  near(s.x, r.x) && near(s.y, r.y) && near(s.w, r.w) && near(s.h, r.h);
const transparent = (c: string) => c === "transparent" || /rgba\(.*,\s*0\)$/.test(c);
const SPRING_DONE = 400 + 120;

try {
  // 1. Sem o vidro: o balão de hoje, e nenhuma forma ao helper.
  if (step("1")) {
    const { ctx, p } = await openPage({ theme: "light" });
    await set(p, { estado: "pronto", visible: true, bubbleHover: true, sala: SALA, bubble: { text: LONG, error: false } });
    await settle(p);
    const st = await style(p);
    assert.ok(!transparent(st.bg), `sem vidro, o fundo escuro de sempre: ${st.bg}`);
    assert.notEqual(st.tail, "none", "sem vidro, o rabicho de CSS");
    const before = (await shell(p)).h;
    await p.click("#bubble-more");
    await frames(p, 1);
    const after = (await shell(p)).h;
    assert.ok(after > before * 2, `sem vidro, o Ver mais abre na hora: ${before} → ${after}`);
    assert.equal((await glassPosts(p)).length, 0, "sem vidro, nenhuma forma vai ao helper");
    assert.equal(await p.evaluate(() => document.body.dataset.glass ?? ""), "");
    await p.screenshot({ path: join(out, "1-sem-vidro.png") });
    report.checks.push("without glass: today's dark bubble with its CSS tail, 'Ver mais' opens at once, and no glass shape is sent");
    await ctx.close();
  }

  // 2. Com o vidro, claro e escuro: o balão sem fundo, a forma igual à casca, o lado do rabicho e a cor do Kiwi.
  for (const theme of ["light", "dark"] as const) {
    if (!step("2")) break;
    const { ctx, p } = await openPage({ theme });
    await set(p, { glass: true });
    await set(p, { estado: "pronto", visible: true, bubbleHover: true, sala: SALA, bubble: { text: SHORT, error: false } });
    await settle(p);
    const st = await style(p);
    assert.ok(transparent(st.bg) && transparent(st.border) && st.shadow === "none", `com vidro, sem fundo, borda e sombra: ${JSON.stringify(st)}`);
    assert.equal(st.tail, "none", "com vidro, o rabicho é do vidro");
    assert.equal(st.color, theme === "light" ? "rgb(17, 17, 20)" : "rgb(255, 255, 255)", `a tinta segue o tema: ${st.color}`);
    const g = (await glassPosts(p)).at(-1)!.glass!;
    const r = await shell(p);
    assert.ok(g && sameRect(g, r), `a forma é a casca: ${JSON.stringify(g)} × ${JSON.stringify(r)}`);
    assert.equal(g.tail, st.side, "o lado do rabicho é o da página");
    assert.equal(g.outline, ACCENT, "o contorno na cor do Kiwi");
    assert.equal(g.error, false);
    assert.deepEqual((await stats(p)).glassShape, g);
    await p.screenshot({ path: join(out, `2-vidro-${theme}.png`) });

    // A mesma forma não vai de novo (o ResizeObserver e o hover chamam o report à toa).
    const sent = (await stats(p)).glassSent;
    await set(p, { bubbleHover: true, catHover: true });
    await settle(p);
    await set(p, { catHover: false });
    await settle(p);
    assert.equal((await stats(p)).glassSent, sent, "a forma igual não sai de novo");

    // Erro e paleta nova: a forma muda.
    await set(p, { bubble: { text: "Não consegui abrir a nota.", error: true } });
    await settle(p);
    assert.equal((await glassPosts(p)).at(-1)!.glass!.error, true, "o erro vai na forma");
    await set(p, { cor: "nevoa-violeta" });
    await settle(p);
    assert.equal((await glassPosts(p)).at(-1)!.glass!.outline, catPalette("nevoa-violeta").accentColor.toLowerCase(), "a paleta nova muda o contorno");

    // O balão sai: `glass: null`.
    await set(p, { bubble: null });
    await settle(p);
    assert.equal((await glassPosts(p)).at(-1)!.glass, null, "sem balão, o helper tira o vidro");
    report.checks.push(`(${theme}) with glass: no background, border, shadow or CSS tail, the ink follows the theme; the shape sent equals the shell (±1 px), with the page's tail side and the Kiwi colour; an equal shape isn't sent twice; error and a new palette change it; no bubble sends glass: null`);
    await ctx.close();
  }

  // 3. O "Ver mais" com o vidro: a mola, uma forma por quadro, e o resumo só no fim do "Ver menos". Com o vídeo.
  if (step("3")) {
    const videoDir = join(out, "video-tmp");
    const { ctx, p } = await openPage({ theme: "light", video: videoDir });
    await set(p, { glass: true });
    await set(p, { estado: "pronto", visible: true, bubbleHover: true, sala: SALA, largura: 380, bubble: { text: LONG, error: false } });
    await settle(p);
    await Bun.sleep(500);
    const closed = await shell(p);
    const sent0 = (await stats(p)).glassSent;

    await p.click("#bubble-more");
    await Bun.sleep(150);
    const mid = await shell(p);
    assert.equal(await p.evaluate(() => document.getElementById("bubble-text")!.classList.contains("kn-md")), true, "abrindo, o texto inteiro já está no lugar");
    await Bun.sleep(SPRING_DONE);
    await settle(p);
    const open = await shell(p);
    assert.ok(mid.h > closed.h + 4 && mid.h < open.h - 4, `no meio da mola, a altura anda: ${closed.h} → ${mid.h} → ${open.h}`);
    const during = (await stats(p)).glassSent - sent0;
    assert.ok(during >= 6, `uma forma por quadro durante a mola: ${during}`);
    const gOpen = (await glassPosts(p)).at(-1)!.glass!;
    assert.ok(sameRect(gOpen, open), `no fim, a forma é a casca aberta: ${JSON.stringify(gOpen)} × ${JSON.stringify(open)}`);
    assert.equal(await p.evaluate(() => document.getElementById("bubble")!.style.height), "", "no fim, a altura volta ao CSS");
    await p.screenshot({ path: join(out, "3-aberto.png") });
    await Bun.sleep(400);

    const sent1 = (await stats(p)).glassSent;
    await p.click("#bubble-more");
    await Bun.sleep(150);
    const midClose = await shell(p);
    const textMid = await p.evaluate(() => ({
      md: document.getElementById("bubble-text")!.classList.contains("kn-md"),
      button: document.getElementById("bubble-more")!.textContent,
    }));
    assert.deepEqual(textMid, { md: true, button: "Ver menos" }, "no meio do Ver menos, o texto ainda é o aberto");
    await Bun.sleep(SPRING_DONE);
    await settle(p);
    const back = await shell(p);
    assert.ok(midClose.h < open.h - 4 && midClose.h > back.h + 4, `no meio da volta, a altura anda: ${open.h} → ${midClose.h} → ${back.h}`);
    assert.ok(near(back.h, closed.h, 1.5) && near(back.w, closed.w, 1.5), `volta ao tamanho do resumo: ${JSON.stringify(back)} × ${JSON.stringify(closed)}`);
    const textEnd = await p.evaluate(() => ({
      md: document.getElementById("bubble-text")!.classList.contains("kn-md"),
      button: document.getElementById("bubble-more")!.textContent,
    }));
    assert.deepEqual(textEnd, { md: false, button: "Ver mais" }, "no fim, o resumo e o Ver mais");
    assert.ok((await stats(p)).glassSent - sent1 >= 6, "a volta também manda uma forma por quadro");
    assert.ok(sameRect((await glassPosts(p)).at(-1)!.glass!, back), "no fim, a forma é a casca fechada");
    await Bun.sleep(500);
    const video = p.video();
    await ctx.close();
    if (video) {
      const path = await video.path();
      renameSync(path, join(out, "ver-mais.webm"));
    }
    report.checks.push(`with glass, 'Ver mais' goes by the spring (${closed.h} → ${mid.h} at 150 ms → ${open.h} px), one shape per frame (${during}), and the full text is there from the start; 'Ver menos' shrinks first and swaps to the summary only at the end, back to the closed size`);
    for (const f of readdirSync(videoDir)) report.problems.push(`vídeo a mais: ${f}`);
  }

  // 4. "Reduzir movimento": troca na hora, mesmo com o vidro. E o `glass: false` volta ao balão de sempre.
  if (step("4")) {
    const { ctx, p } = await openPage({ theme: "dark", reduced: true });
    await set(p, { glass: true });
    await set(p, { estado: "pronto", visible: true, bubbleHover: true, sala: SALA, bubble: { text: LONG, error: false } });
    await settle(p);
    const before = (await shell(p)).h;
    await p.click("#bubble-more");
    await frames(p, 1);
    const after = (await shell(p)).h;
    assert.ok(after > before * 2, `com "Reduzir movimento", o Ver mais abre na hora: ${before} → ${after}`);
    assert.equal(await p.evaluate(() => document.getElementById("bubble")!.dataset.sizing ?? "false"), "false", "sem mola");

    await set(p, { glass: false });
    await settle(p);
    const st = await style(p);
    assert.ok(!transparent(st.bg) && st.tail !== "none", `glass: false volta ao balão de sempre: ${JSON.stringify(st)}`);
    assert.equal((await glassPosts(p)).at(-1)!.glass, null, "e o helper recebe glass: null");
    const n = (await glassPosts(p)).length;
    await set(p, { bubble: { text: SHORT, error: false } });
    await settle(p);
    assert.equal((await glassPosts(p)).length, n, "desligado, nenhuma forma nova");
    report.checks.push("with 'Reduce motion', 'Ver mais' opens at once even with glass; glass: false brings back today's bubble, sends glass: null once and no more shapes");
    await ctx.close();
  }

  // 5. O gato sai e volta com o mesmo balão: a forma vai de novo (o helper a tirou no `dismiss`).
  if (step("5")) {
    const { ctx, p } = await openPage({ theme: "light" });
    await set(p, { glass: true });
    await set(p, { estado: "pronto", visible: true, bubbleHover: true, sala: SALA, bubble: { text: SHORT, error: false } });
    await settle(p);
    const n = (await stats(p)).glassSent;
    await set(p, { visible: false });
    await set(p, { visible: true, bubbleHover: true });
    await settle(p);
    assert.ok((await stats(p)).glassSent > n, "na volta, a forma vai de novo");
    assert.ok((await glassPosts(p)).at(-1)!.glass, "e não é null");
    report.checks.push("the cat leaves and comes back with the same bubble: the shape is sent again");
    await ctx.close();
  }
} catch (e) {
  report.problems.push(String((e as Error).stack ?? e));
} finally {
  await browser.close();
  server.stop(true);
}

for (const f of readdirSync(out).filter((f) => f.endsWith(".png"))) {
  const webp = Bun.spawnSync(["cwebp", "-quiet", "-q", "82", join(out, f), "-o", join(out, f.replace(/\.png$/, ".webp"))]);
  if (webp.exitCode !== 0) report.problems.push(`cwebp ${f}: ${webp.stderr.toString()}`);
}
const ok = report.problems.length === 0;
console.log(JSON.stringify({ ok, out, ...report }, null, 2));
process.exit(ok ? 0 : 1);
