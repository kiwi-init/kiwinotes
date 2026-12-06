// O balão do Kiwi Cat no overlay (T13424, spec #13378): a página do overlay de verdade num WebKit headless, recebendo o
// que o helper manda (`set({visible, estado, sala, bubble})`), como o CatOverlay.swift. Nada nativo na tela, nenhum
// agente. A prova:
//
// - uma resposta longa chega inteira: fechado, o balão mostra o começo e o "Ver mais"; uma curta não tem o botão;
// - "Ver mais" abre o balão até o espaço da janela (`sala`), e o texto rola dentro dele com a roda do mouse; "Ver menos"
//   volta ao resumo;
// - a página manda ao helper (o `kiwiCat`) o retângulo do balão e se ele está aberto: é com isso que só o balão pega o
//   clique e o gato espera enquanto a pessoa lê;
// - nas 6 posições e nos 2 limites de tamanho, o balão aberto fica dentro da janela (o swift test prova que a janela
//   fica dentro da área útil, `CatOverlayModelTests`).
//
// Sai na pasta: `balao.webp` (a folha com os prints: fechado, aberto e rolando).
//
//   bun scripts/kiwicat-bubble-check.ts [pasta]
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { webkit, type Page } from "playwright-core";
import { BUBBLE_H, OPEN_SHELL_W, openPlacement, overlayPlacement, SHELL_W } from "../ui/catoverlay/placement";
import { CAT_BODY } from "../ui/kiwicat-v2/bubbleTail";

const app = resolve(import.meta.dir, "..");
const out = resolve(process.argv[2] ?? join(tmpdir(), "kiwi-T13424-balao"));
mkdirSync(out, { recursive: true });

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
  "Li as três notas da reunião de ontem. O prazo do Kiwi ficou para abril, e a Ana fica com o roteiro do teste com as " +
  "pessoas. Faltam duas coisas: o orçamento do estúdio, que o Pedro manda até sexta, e a decisão sobre o nome da versão " +
  "paga, que ficou para a próxima reunião. Deixei uma lista com as ações em aberto na nota Reuniões/Kiwi.md, com quem " +
  "cuida de cada uma e a data. Também marquei o lembrete da reunião de quinta às 10h. Se quiser, eu resumo as conversas " +
  "anteriores sobre o nome, para você chegar na reunião com as opções que já apareceram e o que cada pessoa achou delas. " +
  "Sobre o teste com as pessoas: a Ana sugeriu cinco sessões de meia hora, duas com quem já usa o app e três com quem " +
  "nunca viu, e pediu que alguém ficasse com as anotações. Eu posso preparar o roteiro com as tarefas e as perguntas, " +
  "a partir do que vocês combinaram, e deixar na mesma pasta para ela revisar antes de marcar as sessões.";
const SHORT = "Pronto: mudei o prazo para abril.";

const browser = await webkit.launch({ headless: true });
const report: { scope: string; checks: string[]; problems: string[] } = {
  scope: "WebKit headless, the real overlay page (dist/catoverlay), commands as the helper sends them; no native window",
  checks: [],
  problems: [],
};
const shots: { file: string; caption: string; w: number; h: number }[] = [];

type Posts = { bubble: { x: number; y: number; w: number; h: number } | null; open: boolean }[];
/** `largura` (spec #17673): a casca aberta que o helper daria; a janela já vem com o espaço a mais do lado do balão. */
async function openPage(query: string, theme: "light" | "dark", sala: number, largura = SHELL_W) {
  const q = new URLSearchParams(query);
  const place = overlayPlacement(q);
  const width = openPlacement(place, largura).winW;
  const height = place.catH + sala;
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, colorScheme: theme });
  // O `kiwiCat` do helper: guarda o que a página manda.
  await ctx.addInitScript(() => {
    const posts: unknown[] = [];
    (window as any).__posts = posts;
    (window as any).webkit = { messageHandlers: { kiwiCat: { postMessage: (m: unknown) => posts.push(JSON.parse(JSON.stringify(m))) } } };
  });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => report.problems.push(`pageerror: ${e.message}`));
  await p.goto(`http://127.0.0.1:${server.port}/index.html?backend=none&${query}`);
  await p.waitForFunction(() => (window as any).kiwiCatReady === true, undefined, { timeout: 20_000 });
  return { ctx, p, width, height, place };
}
const stats = (p: Page) => p.evaluate(() => (window as any).kiwiOverlayStats);
const posts = (p: Page) => p.evaluate(() => (window as any).__posts as Posts);
const bubbleBox = (p: Page) => p.evaluate(() => {
  const r = document.getElementById("bubble")!.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height, bottom: r.bottom, right: r.right };
});
/** Dois quadros e o fim das transições do balão (140 ms). */
/** O corpo do gato na página (`CAT_BODY`): o balão aberto não pode passar por cima dele. */
const catBody = (p: Page) =>
  p.evaluate((b) => {
    const c = document.getElementById("cat")!.getBoundingClientRect();
    return { x: c.left + c.width * b.x0, y: c.top + c.height * b.y0, right: c.left + c.width * b.x1, bottom: c.top + c.height * b.y1 };
  }, CAT_BODY);
const settle = async (p: Page) => {
  await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await Bun.sleep(220);
};
async function shot(p: Page, file: string, caption: string, w: number, h: number) {
  await Bun.sleep(220); // a transição de 140 ms do balão
  await p.screenshot({ path: join(out, file), omitBackground: true });
  shots.push({ file, caption, w, h });
}

try {
  // 1. O canto de baixo à direita, 1×, numa tela grande: o espaço do balão é o máximo (360). No claro e no escuro.
  for (const theme of ["light", "dark"] as const) {
    const tema = theme === "light" ? "claro" : "escuro";
    const { ctx, p, width, height } = await openPage("escala=1.00&lado=right&balao=acima", theme, 360);
    await p.evaluate((t) => (window as any).kiwiOverlay.set({ estado: "pronto", visible: true, bubbleHover: true, sala: 360, bubble: { text: t, error: false } }), LONG);
    await settle(p);
    let s = await stats(p);
    assert.equal(s.bubble.text, LONG, "a resposta inteira chega de uma vez");
    assert.equal(s.bubbleMore, true, "uma resposta longa mostra o Ver mais");
    assert.equal(s.bubbleOpen, false);
    const closed = await bubbleBox(p);
    assert.ok(closed.h < 112, `fechado, o balão é pequeno: ${closed.h}`);
    // O resumo cortado numa palavra: "…" no fim, menos depois de um ponto (revisão do #526).
    const summary = (await p.textContent("#bubble-text"))!;
    assert.ok(LONG.startsWith(summary.replace(/…$/, "")) && summary.length < LONG.length, `o resumo é o começo: ${summary}`);
    assert.ok(!/[.!?]…$/.test(summary) && /[.!?…]$/.test(summary), `o fim do resumo: ${summary.slice(-20)}`);
    await shot(p, `1-fechado-${theme}.png`, `Fechado (${tema}): o começo da resposta e o Ver mais`, width, height);
    let last = (await posts(p)).at(-1)!;
    assert.ok(last.bubble && !last.open, `o helper sabe onde o balão está: ${JSON.stringify(last)}`);
    // O helper usa isso para o clique: até 1,5 pt de arredondamento.
    const near = (a: number, b: number) => Math.abs(a - b) <= 1.5;
    assert.ok(near(last.bubble.x, closed.x) && near(last.bubble.y, closed.y) && near(last.bubble.w, closed.w) && near(last.bubble.h, closed.h), `o retângulo que o helper recebe: ${JSON.stringify(last.bubble)} × ${JSON.stringify(closed)}`);
    report.checks.push("a long answer arrives whole, once; closed, the bubble shows its start and 'Ver mais', and tells the helper where it is");

    // Nada troca sozinho: um tempo depois, o mesmo texto no balão.
    await Bun.sleep(1000);
    s = await stats(p);
    assert.equal(s.bubble.text, LONG);

    await p.click("#bubble-more");
    await settle(p);
    s = await stats(p);
    assert.equal(s.bubbleOpen, true);
    assert.equal(await p.textContent("#bubble-more"), "Ver menos");
    const open = await bubbleBox(p);
    assert.ok(open.h > closed.h * 2, `aberto, o balão cresce: ${closed.h} → ${open.h}`);
    assert.ok(open.y >= 0 && open.bottom <= height && open.x >= 0 && open.right <= width, `aberto, dentro da janela: ${JSON.stringify(open)}`);
    const scroll = await p.evaluate(() => { const t = document.getElementById("bubble-text")!; return { sh: t.scrollHeight, ch: t.clientHeight }; });
    assert.ok(scroll.sh > scroll.ch, `o texto passa do balão aberto e rola: ${JSON.stringify(scroll)}`);
    last = (await posts(p)).at(-1)!;
    assert.ok(last.bubble && last.open && last.bubble.h >= Math.floor(open.h) - 1, `o helper sabe que abriu e o novo tamanho: ${JSON.stringify(last)}`);
    const fade = () => p.evaluate(() => { const t = document.getElementById("bubble-text")!; return [t.style.getPropertyValue("--fade-top"), t.style.getPropertyValue("--fade-bottom")]; });
    assert.deepEqual(await fade(), ["0px", "16px"], "no começo, só o degradê de baixo");
    await shot(p, `2-aberto-${theme}.png`, `Ver mais (${tema}): o balão no tamanho máximo`, width, height);
    report.checks.push("'Ver mais' opens the bubble up to the window's room; the text scrolls inside; the helper gets open: true and the new rect");

    await p.mouse.move(open.x + open.w / 2, open.y + open.h / 2);
    await p.mouse.wheel(0, 40);
    await p.waitForFunction(() => document.getElementById("bubble-text")!.scrollTop > 0, undefined, { timeout: 5000 });
    const top = await p.evaluate(() => document.getElementById("bubble-text")!.scrollTop);
    await settle(p); // o evento de rolagem vem no quadro seguinte
    assert.deepEqual(await fade(), ["16px", "16px"], "no meio, os dois degradês");
    await shot(p, `3-rolando-${theme}.png`, `Rolando (${tema}): o degradê nas bordas`, width, height);
    await p.evaluate(() => { const t = document.getElementById("bubble-text")!; t.scrollTop = t.scrollHeight; });
    await settle(p);
    assert.deepEqual(await fade(), ["16px", "0px"], "no fim, só o degradê de cima");
    report.checks.push(`the mouse wheel scrolls the text inside the open bubble (scrollTop ${top})`);

    await p.click("#bubble-more");
    await settle(p);
    s = await stats(p);
    assert.equal(s.bubbleOpen, false);
    assert.equal(await p.evaluate(() => document.getElementById("bubble-text")!.scrollTop), 0);
    last = (await posts(p)).at(-1)!;
    assert.ok(last.bubble && !last.open);
    report.checks.push("'Ver menos' goes back to the summary, at the top");

    // O balão sai com o gato: o helper fica sabendo que não há balão (e para de acompanhar o mouse).
    await p.evaluate(() => (window as any).kiwiOverlay.set({ visible: false, bubble: null }));
    await settle(p);
    last = (await posts(p)).at(-1)!;
    assert.deepEqual(last, { bubble: null, open: false });
    // Uma resposta curta: sem Ver mais.
    await p.evaluate((t) => (window as any).kiwiOverlay.set({ visible: true, bubbleHover: true, bubble: { text: t, error: false } }), SHORT);
    await settle(p);
    s = await stats(p);
    assert.equal(s.bubbleMore, false);
    assert.equal(await p.isVisible("#bubble-more"), false);
    report.checks.push("a short answer has no 'Ver mais'; when the bubble goes, the helper gets bubble: null");

    // O balão único (spec #27881, T28010): a fala do `cat_speak` é o resumo do fechado, e o "Ver mais" abre a resposta
    // inteira, com o título e o que veio antes da ferramenta.
    const FALA = "Achei o plano da semana do Projeto X.";
    const INTEIRA = `Vou ler a nota.\n\n## Plano\n\n${LONG}`;
    await p.evaluate(([t, f]) => (window as any).kiwiOverlay.set({ visible: true, bubbleHover: true, bubble: { text: t, error: false, summary: f } }), [INTEIRA, FALA]);
    await settle(p);
    s = await stats(p);
    assert.equal(await p.textContent("#bubble-text"), FALA, "fechado, a fala do cat_speak");
    assert.equal(s.bubbleMore, true, "a resposta inteira é maior que a fala: Ver mais");
    await shot(p, `8-fala-${theme}.png`, `Fechado (${tema}): a fala do cat_speak e o Ver mais`, width, height);
    await p.click("#bubble-more");
    await settle(p);
    const aberto = (await p.textContent("#bubble-text"))!;
    assert.ok(aberto.startsWith("Vou ler a nota.") && aberto.includes("Plano"), `aberto, a resposta inteira: ${aberto.slice(0, 40)}`);
    await shot(p, `9-fala-aberto-${theme}.png`, `Ver mais (${tema}): a resposta inteira`, width, height);
    await p.click("#bubble-more");
    // Sem a fala, o resumo sai da resposta e pula o título do começo (#28009).
    await p.evaluate((t) => (window as any).kiwiOverlay.set({ visible: true, bubbleHover: true, bubble: { text: t, error: false } }), `## Plano\n\n${LONG}`);
    await settle(p);
    const semFala = (await p.textContent("#bubble-text"))!;
    assert.ok(!semFala.startsWith("Plano") && LONG.startsWith(semFala.replace(/…$/, "")), `sem fala, o começo do parágrafo: ${semFala}`);
    report.checks.push("the cat_speak summary shows closed with 'Ver mais', which opens the whole answer; without it, the summary skips the leading title");

    // A web desligada (spec #104, T235): "off" põe o [Ligar a pesquisa na web] embaixo da resposta, e o clique manda o
    // `webOn` ao helper; "on" troca o botão pela frase de ligada. Sem o campo, nenhum dos dois.
    const DESLIGADA = "A pesquisa na web está desligada. Dá para ligar no botão do balão.";
    await p.evaluate((t) => (window as any).kiwiOverlay.set({ visible: true, bubbleHover: true, bubble: { text: t, error: false, web: "off" } }), DESLIGADA);
    await settle(p);
    assert.equal(await p.isVisible("#bubble-web"), true, "o botão de ligar a web");
    assert.equal(await p.textContent("#bubble-web"), "Ligar a pesquisa na web");
    assert.equal(await p.isVisible("#bubble-web-on"), false);
    await shot(p, `10-web-desligada-${theme}.png`, `Web desligada (${tema}): o [Ligar a pesquisa na web] embaixo da resposta`, width, height);
    await p.evaluate(() => ((window as any).__posts.length = 0));
    await p.click("#bubble-web");
    assert.ok((await posts(p)).some((m) => (m as { webOn?: boolean }).webOn === true), "o clique manda o webOn ao helper");
    await p.evaluate((t) => (window as any).kiwiOverlay.set({ bubble: { text: t, error: false, web: "on" } }), DESLIGADA);
    await settle(p);
    assert.equal(await p.isVisible("#bubble-web"), false);
    assert.equal(await p.textContent("#bubble-web-on"), "Pesquisa na web ligada. Peça de novo.");
    await shot(p, `11-web-ligada-${theme}.png`, `Ligada no botão (${tema}): a frase no lugar dele`, width, height);
    await p.evaluate((t) => (window as any).kiwiOverlay.set({ bubble: { text: t, error: false } }), SHORT);
    await settle(p);
    assert.equal(await p.isVisible("#bubble-web"), false, "outra resposta, sem o botão");
    assert.equal(await p.isVisible("#bubble-web-on"), false);
    report.checks.push("web search off: the answer has the turn-on button, the click posts webOn to the helper, and 'on' swaps it for the turned-on sentence (spec #104)");
    await ctx.close();
  }

  // 2. A conversa contínua (spec #13380): a pergunta sem fechar o Ver mais, o toque, o balão sem × (T4429) e o VoiceOver.
  for (const theme of ["light", "dark"] as const) {
    const tema = theme === "light" ? "claro" : "escuro";
    const { ctx, p, width, height } = await openPage("escala=1.00&lado=right&balao=acima", theme, 360);
    await p.evaluate((t) => (window as any).kiwiOverlay.set({ estado: "pronto", visible: true, bubbleHover: true, sala: 360, bubble: { text: t, error: false } }), LONG);
    await settle(p);
    // A pergunta com o balão fechado, e o mouse sobre o gato: sem o × da cabeça (T3020), o gato pega o clique.
    await p.evaluate((t) => (window as any).kiwiOverlay.set({ bubble: { text: t, error: false, ask: true }, catHover: true }), LONG);
    await settle(p);
    let s = await stats(p);
    assert.equal(s.bubbleAsk, true);
    assert.equal(s.catHover, true);
    assert.equal(await p.isVisible("#bubble-ask"), true);
    assert.equal(await p.textContent("#bubble-ask"), "Precisa de mais alguma coisa?");
    assert.equal(await p.evaluate(() => document.getElementById("cat-close")), null, "o × da cabeça saiu (harry #3014)");
    assert.equal(await p.evaluate(() => getComputedStyle(document.getElementById("cat")!).cursor), "pointer");
    let last = (await posts(p)).at(-1)!;
    assert.equal((last as any).close, undefined, `a página não manda mais o lugar de um ×: ${JSON.stringify(last)}`);
    const b = await bubbleBox(p);
    assert.ok(b.y >= 0 && b.bottom <= height, `com a pergunta, o balão fechado fica na janela: ${JSON.stringify(b)}`);
    await shot(p, `4-pergunta-${theme}.png`, `Sem interação (${tema}): a pergunta, com o mouse no gato e sem o ×`, width, height);
    // O VoiceOver lê a resposta inteira e a pergunta, não o resumo cortado (revisão do #526).
    const sr = await p.textContent("#bubble-sr");
    assert.equal(sr, `${LONG} Precisa de mais alguma coisa?`);

    // Aberto e rolado, a pergunta entra e sai sem fechar o balão nem voltar o texto.
    await p.evaluate((t) => (window as any).kiwiOverlay.set({ bubble: { text: t, error: false }, catHover: false }), LONG);
    await p.click("#bubble-more");
    await settle(p);
    const before = (await posts(p)).length;
    await p.mouse.move((await bubbleBox(p)).x + 100, (await bubbleBox(p)).y + 100);
    await p.mouse.wheel(0, 40);
    await settle(p);
    const scrolled = await p.evaluate(() => document.getElementById("bubble-text")!.scrollTop);
    assert.ok(scrolled > 0);
    assert.ok((await posts(p)).slice(before).some((m: any) => m.touch === true), "rolar conta como interação (touch)");
    await p.evaluate((t) => (window as any).kiwiOverlay.set({ bubble: { text: t, error: false, ask: true } }), LONG);
    await settle(p);
    s = await stats(p);
    assert.equal(s.bubbleOpen, true, "a pergunta não fecha o Ver mais");
    assert.equal(await p.evaluate(() => document.getElementById("bubble-text")!.scrollTop), scrolled, "nem volta o texto");
    await shot(p, `5-aberto-pergunta-${theme}.png`, `Aberto (${tema}): a pergunta embaixo, sem o ×`, width, height);
    // O balão sem × (harry #3014, #4415, T4429). O Esc com o mouse no balão: o primeiro fecha o Ver mais, o segundo, o
    // balão (o helper recebe o fechar).
    assert.equal(await p.locator("#bubble-close, .kn-x").count(), 0, "o balão sem ×");
    let n = (await posts(p)).length;
    await p.evaluate(() => (window as any).kiwiOverlay.escape());
    await settle(p);
    assert.equal((await stats(p)).bubbleOpen, false, "o Esc fecha o Ver mais primeiro");
    assert.equal((await posts(p)).slice(n).some((m: any) => m.closed), false, "o primeiro Esc não fecha o balão");
    await p.evaluate(() => (window as any).kiwiOverlay.escape());
    last = (await posts(p)).at(-1)!;
    assert.deepEqual(last, { closed: true });
    // O clique no gato (T3020, lead #3126): sem o mouse sobre ele, nada (no app, o clique nem chega: passa ao app de
    // trás); com o mouse sobre ele, fecha, com balão ou sem.
    await p.evaluate(() => (window as any).kiwiOverlay.set({ catHover: false }));
    n = (await posts(p)).length;
    await p.dispatchEvent("#cat", "click");
    assert.equal((await posts(p)).slice(n).some((m: any) => m.closed), false, "sem o mouse no gato, o clique não fecha");
    await p.evaluate(() => (window as any).kiwiOverlay.set({ catHover: true }));
    n = (await posts(p)).length;
    await p.dispatchEvent("#cat", "click");
    assert.ok((await posts(p)).slice(n).some((m: any) => m.closed === true), "com o mouse no gato, o clique fecha");
    await p.evaluate(() => (window as any).kiwiOverlay.set({ bubble: null }));
    n = (await posts(p)).length;
    await p.dispatchEvent("#cat", "click");
    assert.ok((await posts(p)).slice(n).some((m: any) => m.closed === true), "sem balão, o clique no gato também fecha");
    n = (await posts(p)).length;
    await p.evaluate(() => (window as any).kiwiOverlay.escape());
    assert.ok((await posts(p)).slice(n).some((m: any) => m.closed === true), "sem balão, o Esc com o mouse no gato fecha");
    await p.evaluate(() => (window as any).kiwiOverlay.set({ catHover: false }));
    report.checks.push(`(${theme}) the question appears under the answer without closing 'Ver mais' or moving the text; no head ×, the cat takes the click on hover and closes, with or without a bubble, and Esc too; scrolling sends touch; no bubble × (T4429): Esc closes 'Ver mais', then the bubble; VoiceOver gets the whole answer and the question`);
    await ctx.close();
  }

  // 3. As 6 posições × os 2 limites de tamanho, com o espaço que o helper daria (o máximo e o mínimo) e a largura do
  //    aberto (spec #17673: 280 de hoje, 380 quando a borda da tela corta, 480 no máximo): o balão, fechado e aberto,
  //    fica dentro da janela e fora do corpo do gato; aberto com espaço, ele alarga para o lado e não passa da largura.
  const sides = [
    ["center", "acima"], ["center", "acima"], ["left", "abaixo"], ["right", "abaixo"], ["left", "acima"], ["right", "acima"],
  ] as const;
  const names = ["center", "bottom-center", "top-left", "top-right", "bottom-left", "bottom-right"];
  let checked = 0;
  for (let i = 0; i < sides.length; i++) {
    for (const escala of ["0.60", "1.60"]) {
      for (const sala of [BUBBLE_H, 360]) for (const largura of [SHELL_W, 380, OPEN_SHELL_W]) {
        const [lado, balao] = sides[i]!;
        const { ctx, p, width, height } = await openPage(`escala=${escala}&lado=${lado}&balao=${balao}`, "light", sala, largura);
        await p.evaluate(([t, s, l]) => (window as any).kiwiOverlay.set({ estado: "pronto", visible: true, bubbleHover: true, sala: s, largura: l, bubble: { text: t, error: false } }), [LONG, sala, largura] as const);
        await settle(p);
        let closedW = 0;
        for (const open of [false, true]) {
          if (open) {
            await p.click("#bubble-more");
            await settle(p);
          }
          const b = await bubbleBox(p);
          const body = await catBody(p);
          const what = `${names[i]} ${escala} sala ${sala} largura ${largura} ${open ? "aberto" : "fechado"}`;
          assert.ok(b.x >= 0 && b.y >= 0 && b.right <= width + 0.5 && b.bottom <= height + 0.5, `balão fora da janela: ${what} ${JSON.stringify(b)} em ${width}×${height}`);
          const covers = b.x < body.right - 0.5 && b.right > body.x + 0.5 && b.y < body.bottom - 0.5 && b.bottom > body.y + 0.5;
          assert.ok(!covers, `o balão cobre o gato: ${what} ${JSON.stringify(b)} × corpo ${JSON.stringify(body)}`);
          if (!open) closedW = b.w;
          else {
            // O texto longo pede mais que 480, e a janela tem o espaço que o helper reserva (`openPlacement`): o aberto
            // chega à largura toda, nem 1 px a menos (um teto escondido de 380 passaria por um "alargou" frouxo).
            assert.ok(Math.abs(b.w - largura) <= 1, `o aberto não tem a largura do helper: ${what} ${b.w} ≠ ${largura}`);
            if (largura > SHELL_W) assert.ok(b.w > closedW + 50, `o aberto não alargou: ${what} ${closedW} → ${b.w}`);
          }
          checked++;
        }
        await ctx.close();
      }
    }
  }
  report.checks.push(`the bubble, closed and open, stays inside the window and off the cat body in the 6 positions × 0.6 and 1.6 × the smallest and largest room × open width 280, 380 and 480, and the open one is exactly the width the helper gives (±1 px) (${checked} cases)`);

  // 4. O rabo (T14933, spec #14896; T16754, harry #16786): nas 6 posições, a 1×, 0,6× e 1,6×, o rabo sai da quina do
  //    balão do lado do gato e a ponta encosta na quina do corpo dele (`CAT_BODY`). A ponta do traço, no SVG de 34 × 24,
  //    está em (28,5; 19,5); virado, o SVG espelha em volta do meio. O `bubble-tail-check` passa pelo hub também.
  let tails = 0;
  for (let i = 0; i < sides.length; i++) {
    for (const escala of ["1.00", "0.60", "1.60"]) for (const aberto of [false, true]) {
      const [lado, balao] = sides[i]!;
      // Aberto (spec #17673): o balão largo de 480, com a resposta longa; o rabo continua no gato.
      const sala = aberto ? 360 : BUBBLE_H;
      const largura = aberto ? OPEN_SHELL_W : SHELL_W;
      const { ctx, p, width, height } = await openPage(`escala=${escala}&lado=${lado}&balao=${balao}`, "light", sala, largura);
      await p.evaluate(([t, s, l]) => (window as any).kiwiOverlay.set({ estado: "pronto", visible: true, bubbleHover: true, sala: s, largura: l, bubble: { text: t, error: false } }), [aberto ? LONG : SHORT, sala, largura] as const);
      await settle(p);
      if (aberto) {
        await p.click("#bubble-more");
        await settle(p);
        // "Aberto a 480" é a 480 mesmo, antes de olhar o rabo.
        const w = (await bubbleBox(p)).w;
        assert.ok(w >= OPEN_SHELL_W - 1, `o aberto não chegou a 480: ${names[i]} ${escala} ${w}`);
      }
      const m = await p.evaluate(() => {
        const svg = document.querySelector("#bubble .kn-bubble-tail")!;
        const t = svg.getBoundingClientRect();
        const c = document.getElementById("cat")!.getBoundingClientRect();
        return { side: svg.getAttribute("data-side"), t: { x: t.left, y: t.top, w: t.width, h: t.height, bottom: t.bottom }, cat: { x: c.left, y: c.top, w: c.width, h: c.height } };
      });
      const what = `${names[i]} ${escala}${aberto ? " aberto 480" : ""}`;
      const up = balao === "abaixo";
      const right = lado !== "left";
      assert.equal(m.side, `${up ? "top" : "bottom"}-${right ? "right" : "left"}`, `o rabo na quina do lado do gato: ${what}`);
      assert.ok(Math.abs(m.t.w - 34) < 0.5 && Math.abs(m.t.h - 24) < 0.5, `o rabo do pacote, 34 × 24: ${what} ${JSON.stringify(m.t)}`);
      const tipX = m.t.x + (right ? 28.5 : 34 - 28.5);
      const tipY = m.t.y + (up ? 24 - 19.5 : 19.5);
      const bodyX = m.cat.x + m.cat.w * (right ? CAT_BODY.x0 : CAT_BODY.x1);
      const bodyY = m.cat.y + m.cat.h * (up ? CAT_BODY.y1 : CAT_BODY.y0);
      assert.ok(Math.hypot(tipX - bodyX, tipY - bodyY) <= 2, `a ponta encosta no corpo do gato: ${what} ponta ${tipX},${tipY} × corpo ${bodyX},${bodyY}`);
      assert.ok(m.t.x >= 0 && m.t.y >= 0 && m.t.bottom <= height && m.t.x + m.t.w <= width, `o rabo dentro da janela: ${what}`);
      if (escala === "1.00" && !aberto) await shot(p, `6-rabo-${names[i]}.png`, `O rabo: ${names[i]} (${m.side})`, width, height);
      if (escala === "1.00" && aberto) await shot(p, `7-largo-${names[i]}.png`, `Aberto, 480: ${names[i]} (${m.side})`, width, height);
      tails++;
      await ctx.close();
    }
  }
  report.checks.push(`the tail leaves the bubble corner next to the cat and its tip touches the cat body, in the 6 positions × 1, 0.6 and 1.6, closed and open at 480 (${tails} cases)`);

  // 5. O markdown (spec #17679, T17985): fechado, o resumo sai sem os símbolos; aberto, os elementos montados (título,
  //    lista, tabela, código e link), e um <script> ou <img onerror> do texto fica texto. O link não tem href e só manda
  //    o endereço ao helper com o clique. Texto inventado.
  {
    const MD = [
      "## Plano da semana",
      "",
      "Resumo das **três** tarefas do *Projeto X*:",
      "",
      "- [x] revisar o roteiro",
      "- [ ] marcar a reunião",
      "",
      "| Tarefa | Quem | Prazo |",
      "| --- | --- | --- |",
      "| Roteiro | Ana | sexta |",
      "| Orçamento | Pedro | segunda |",
      "",
      "Rode `bun test` antes. Mais em [exemplo](https://exemplo.com/plano).",
      "",
      "<script>window.__xss = 1</script> <img src=x onerror=\"window.__xss = 2\">",
    ].join("\n");
    const { ctx, p, width, height } = await openPage("escala=1.00&lado=right&balao=acima", "light", 360);
    await p.evaluate((t) => (window as any).kiwiOverlay.set({ estado: "pronto", visible: true, bubbleHover: true, sala: 360, bubble: { text: t, error: false } }), MD);
    await settle(p);
    const closed = (await p.textContent("#bubble-text"))!;
    for (const sym of ["**", "##", "|", "`", "[x]"]) assert.ok(!closed.includes(sym), `o resumo fechado sem "${sym}": ${closed}`);
    // O título do começo não é o resumo (#28009): o fechado começa no parágrafo; o aberto ainda tem o título (o h2).
    assert.ok(closed.startsWith("Resumo das três tarefas"), `o resumo começa pelo parágrafo, sem o título: ${closed}`);
    assert.equal(await p.locator("#bubble-text *").count(), 0, "fechado, só texto");
    await shot(p, "7-markdown-fechado.png", "Markdown, fechado: sem os símbolos", width, height);
    await p.click("#bubble-more");
    await settle(p);
    const open = await p.evaluate(() => {
      const t = document.getElementById("bubble-text")!;
      const q = (s: string) => t.querySelectorAll(s).length;
      return {
        h2: t.querySelector("h2")?.textContent, strong: q("strong"), em: q("em"), tasks: q(".kn-md-task"), table: q(".kn-md-scroll > table.kn-md-table"),
        th: [...t.querySelectorAll("th")].map((e) => e.textContent), rows: q("tbody tr"), code: t.querySelector("code")?.textContent,
        link: (() => { const a = t.querySelector("a.kn-md-link") as HTMLAnchorElement | null; return a && { text: a.textContent, href: a.getAttribute("href"), data: a.dataset.href }; })(),
        script: q("script"), img: q("img"), text: t.textContent, xss: (window as any).__xss ?? null, pipes: t.textContent!.includes("|"),
      };
    });
    assert.equal(open.h2, "Plano da semana");
    assert.ok(open.strong === 1 && open.em === 1 && open.tasks === 2, `negrito, itálico e as caixas: ${JSON.stringify(open)}`);
    assert.equal(open.table, 1, "a tabela, dentro do .kn-md-scroll");
    assert.deepEqual(open.th, ["Tarefa", "Quem", "Prazo"]);
    assert.equal(open.rows, 2);
    assert.equal(open.pipes, false, "aberto, a tabela sem pipes");
    assert.equal(open.code, "bun test");
    assert.deepEqual(open.link, { text: "exemplo", href: null, data: "https://exemplo.com/plano" });
    assert.ok(open.script === 0 && open.img === 0 && open.xss === null && open.text!.includes("<script>"), `o HTML do texto fica texto: ${JSON.stringify(open)}`);
    await shot(p, "7-markdown-aberto.png", "Markdown, aberto: título, caixas, tabela, código e link", width, height);
    await p.evaluate(() => ((window as any).__posts.length = 0));
    await p.click("#bubble-text a.kn-md-link");
    const sent = (await p.evaluate(() => (window as any).__posts)) as { link?: string }[];
    assert.deepEqual(sent.filter((m) => m.link), [{ link: "https://exemplo.com/plano" }], `o clique no link manda o endereço ao helper: ${JSON.stringify(sent)}`);
    assert.equal(p.url().startsWith(`http://127.0.0.1:${server.port}/`), true, "a página não navegou");
    assert.equal(await p.textContent("#bubble-more"), "Ver menos", "o clique no link não fecha o balão");
    await ctx.close();
  }
  report.checks.push("markdown: closed, the summary has no **, #, |, ` or [x]; open, the heading, bold, italics, tasks, the table (no pipes), code and link are elements; <script> and <img onerror> stay text; the link has no href and only a click sends it to the helper");

  // 8. O app em English (T29351, spec #28171): o helper passa a língua na URL (`lang=en`) e, quando ela muda, por
  // `set({lang})`. O "See more"/"See less", a pergunta, o rótulo do gato e o VoiceOver saem em inglês; a troca volta ao pt
  // sem mexer no balão aberto.
  {
    const EN = "I read the three notes from yesterday's meeting. The deadline moved to April, and Ana takes the test " +
      "script. Two things are still open: the studio budget, which Pedro sends by Friday, and the name of the paid " +
      "version, left for the next meeting. I put the open actions in a list in the note Meetings/Kiwi.md, with who " +
      "owns each one and the date. I also set the reminder for Thursday's meeting at 10 am. If you want, I can sum up " +
      "the earlier talks about the name, so you get to the meeting with the options and what each person thought.";
    const { ctx, p, width, height } = await openPage("escala=1.00&lado=right&balao=acima&lang=en", "dark", 360);
    assert.equal(await p.evaluate(() => document.documentElement.lang), "en");
    assert.equal(await p.getAttribute("#cat", "aria-label"), "Close Kiwi");
    await p.evaluate((t) => (window as any).kiwiOverlay.set({ estado: "pronto", visible: true, bubbleHover: true, sala: 360, bubble: { text: t, error: false, ask: true }, catHover: true }), EN);
    await settle(p);
    assert.equal(await p.textContent("#bubble-more"), "See more");
    assert.equal(await p.textContent("#bubble-ask"), "Need anything else?");
    assert.equal(await p.textContent("#bubble-sr"), `${EN} Need anything else?`);
    await shot(p, "8-ingles-fechado.png", "English, closed: See more and the question", width, height);
    await p.click("#bubble-more");
    await settle(p);
    assert.equal(await p.textContent("#bubble-more"), "See less");
    await shot(p, "8-ingles-aberto.png", "English, open: See less", width, height);
    const pt = ["Ver mais", "Ver menos", "Precisa de mais alguma coisa?", "Fechar"];
    const shown = await p.evaluate(() => [document.body.innerText, ...[...document.querySelectorAll("[aria-label]")].map((e) => e.getAttribute("aria-label"))].join("\n"));
    for (const line of pt) assert.ok(!shown.includes(line), `nenhum texto em pt com o app em English: ${line}`);
    // A língua troca com a página aberta: os textos mudam, o balão fica aberto e com a mesma resposta.
    await p.evaluate(() => (window as any).kiwiOverlay.set({ lang: "pt" }));
    await settle(p);
    const s = await stats(p);
    assert.equal(s.lang, "pt");
    assert.equal(s.bubbleOpen, true, "a troca de língua não fecha o balão");
    assert.equal(s.bubble.text, EN);
    assert.equal(await p.textContent("#bubble-more"), "Ver menos");
    assert.equal(await p.textContent("#bubble-ask"), "Precisa de mais alguma coisa?");
    assert.equal(await p.getAttribute("#cat", "aria-label"), "Fechar o Kiwi");
    assert.equal(await p.evaluate(() => document.documentElement.lang), "pt-BR");
    // Uma língua que não é do app fica em português, e nada quebra.
    await p.evaluate(() => (window as any).kiwiOverlay.set({ lang: "fr" }));
    assert.equal((await stats(p)).lang, "pt");
    await ctx.close();
  }
  report.checks.push("English (lang=en): See more/See less, the question, the cat's label and the VoiceOver line in English, no pt text on the page; set({lang}) switches back to pt with the bubble still open");

  // A folha em WebP: cada print sobre um fundo de mesa, como por cima de outro app.
  const sheet = await browser.newPage({ deviceScaleFactor: 1, viewport: { width: 1480, height: 900 } });
  const img = (f: string) => `data:image/png;base64,${readFileSync(join(out, f)).toString("base64")}`;
  await sheet.setContent(
    `<body style="margin:0;padding:24px;background:#eceae4;font:600 18px -apple-system,sans-serif;color:#222">` +
      `<h1 style="margin:0 0 16px;font-size:26px">O balão do Kiwi: a conversa contínua (spec #13378, #13380)</h1>` +
      `<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:20px;align-items:start">` +
      shots.map((x) =>
        `<figure style="margin:0"><figcaption style="margin-bottom:8px;min-height:44px">${x.caption}</figcaption>` +
        `<div style="border-radius:10px;padding:16px;background:linear-gradient(160deg,#9fb4c9,#c9b9a6);box-shadow:0 1px 4px #0003">` +
        `<img src="${img(x.file)}" style="display:block;width:${x.w}px;height:${x.h}px;margin:0 auto"></div></figure>`).join("") +
      `</div></body>`,
  );
  await sheet.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0), undefined, { timeout: 30000 });
  await sheet.screenshot({ path: join(out, "folha.png"), fullPage: true });
  await sheet.close();
  const webp = Bun.spawnSync(["cwebp", "-quiet", "-q", "80", join(out, "folha.png"), "-o", join(out, "balao.webp")]);
  if (webp.exitCode !== 0) report.problems.push(`cwebp: ${webp.stderr.toString()}`);
  assert.deepEqual(report.problems, []);
  console.log(JSON.stringify({ ok: true, ...report }, null, 2));
} finally {
  await browser.close().catch(() => {});
  server.stop(true);
}
