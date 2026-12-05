// A página do gato no overlay (spec #9810): roda dentro da janela do helper (`native/.../CatOverlay.swift`), que a
// carrega dos arquivos do app, sem rede. O helper fala com ela por `window.kiwiOverlay.set(...)`.
//
// - Nasce pausada (`visibility(true)`): entre os pedidos, nada desenha.
// - `set({estado, visible: true})` volta a desenhar e muda o estado; `set({visible: false})` pausa antes de a janela
//   sumir. O desenho, os estados e a cor são os do gato do app (o mesmo módulo, recortado).
// - `window.kiwiOverlayStats` diz quanto levou do último `show` ao primeiro quadro apresentado (o `requestAnimationFrame`
//   depois do desenho), e qual caminho o gato usou (WebGL2, ou o desenho sem ele).
// - O gato entra condensando da névoa (420 ms) e sai nela (280 ms), a `materializacao-nevoa` do pacote (spec #14813);
//   o desenho para depois da saída.

import "../src/styles/tokens.css";
import "../kiwicat-v2/bubble.css";
import "../kiwicat-v2/bubble-md.css";
import { DEFAULT_CAT_COLOR, catPalette, isCatColorChoice } from "../../src/shared/kiwicat-colors";
import { createKiwiCat } from "../kiwicat/cat";
import { openPlacement, openShellWidth, overlayPlacement } from "./placement";
import { tailSvg } from "../kiwicat-v2/bubbleTail";
import type { BubbleLink } from "../../src/shared/ui-contract";
import { plainMarkdown, renderMarkdown } from "../src/bubbleMarkdown";
import { bubblePlain, summaryOf } from "../hub/bubble-state";
import { BubblePeek } from "../hub/bubble-peek";
import { EXIT_MS, exitStyle, HIDDEN_STYLE, shownStyle, type CatTransitionStyle } from "./transition";
import { GLASS_SPRING_EASE, GLASS_SPRING_MS, glassShape, sameShape, type GlassShape } from "./glass";
import type { FogState } from "../kiwicat/visual";
import { ptCatOverlay } from "../../src/shared/i18n/catoverlay.pt";
import { enCatOverlay } from "../../src/shared/i18n/catoverlay.en";

const STATES: readonly string[] = ["repouso", "acordou", "ouvindo", "thinking", "agindo", "pronto", "erro"];

interface OverlayStats {
  ready: boolean;
  backend: string | null;
  /** Do `set({visible: true})` ao primeiro quadro apresentado, em ms (o último). */
  firstFrameMs: number | null;
  shows: number;
  visible: boolean;
  estado: string;
  cor: string;
  /** O balão na tela agora (spec #12938), ou null. */
  /** `links` (spec #17683): as notas e os arquivos que o main achou na resposta, que viram link no balão aberto. */
  /** `summary` (spec #27881, T28010): de onde sai o resumo do fechado (a fala do `cat_speak` ou a resposta final). */
  bubble: { text: string; error: boolean; links: BubbleLink[]; summary?: string; progress?: true; heard?: string } | null;
  /** O texto não cabe nas três linhas: o "Ver mais" aparece (spec #13378). */
  bubbleMore: boolean;
  /** O balão aberto no "Ver mais". */
  bubbleOpen: boolean;
  /** O espaço do balão na janela, em pontos (o helper manda: `set({sala})`). */
  sala: number;
  /** A casca do balão aberto, de 280 a 480 (o helper manda: `set({largura})`, spec #17673). */
  largura: number;
  /** A pergunta "Precisa de mais alguma coisa?" no balão (spec #13380). */
  bubbleAsk: boolean;
  /** O mouse sobre o gato: o × da cabeça aparece (o helper manda: `set({catHover})`). */
  catHover: boolean;
  /** O mouse sobre o balão (o helper manda: `set({bubbleHover})`, spec #32534). */
  bubbleHover: boolean;
  /** O balão à vista (spec #32534): com o mouse no gato ou no balão, ou o "Ver mais" aberto, e 250 ms depois. */
  peek: boolean;
  /** Um balão que a pessoa ainda não viu: a marca no gato, na cor de destaque. */
  unseen: boolean;
  /** A voz do gato (T26829): o nível que chegou por último, ou `null` sem voz. */
  fala: number | null;
  /** A língua dos textos da página (T29351): a do helper, na URL (`lang=`) e depois por `set({lang})`. */
  lang: Lang;
  /** O vidro nativo atrás do balão (spec #33, T543): o helper manda `set({glass})` no macOS 26, sem "Reduzir transparência". */
  glass: boolean;
  /** A última forma que a página mandou ao helper (`null`: sem vidro na tela). */
  glassShape: GlassShape | null;
  /** Quantas formas a página mandou: a animação do "Ver mais" manda uma por quadro. */
  glassSent: number;
}

/**
 * Os textos da página (T29351, spec #28171): só o catálogo do overlay, não o do app inteiro. A língua é a do app, que o
 * helper recebe no `app.locale` e passa aqui; uma que não é `en` fica em português, como a página era antes.
 */
type Lang = "pt" | "en";
const TEXTS = { pt: ptCatOverlay, en: enCatOverlay } as const;
const langOf = (v: unknown): Lang => (v === "en" ? "en" : "pt");
const t = (key: keyof typeof ptCatOverlay) => TEXTS[stats.lang][key];

const stats: OverlayStats = {
  ready: false, backend: null, firstFrameMs: null, shows: 0, visible: false, estado: "repouso", cor: "", bubble: null,
  bubbleMore: false, bubbleOpen: false, sala: 112, largura: 280, bubbleAsk: false, catHover: false, bubbleHover: false, peek: false, unseen: false, fala: null,
  lang: langOf(new URLSearchParams(location.search).get("lang")),
  glass: false, glassShape: null, glassSent: 0,
};
const bubbleEl = document.getElementById("bubble")!;
const bubbleText = document.getElementById("bubble-text")!;
const moreButton = document.getElementById("bubble-more") as HTMLButtonElement;
const bubbleSr = document.getElementById("bubble-sr")!;
const catEl = document.getElementById("cat")!;
const bubbleAskEl = document.getElementById("bubble-ask")!;
const bubbleClose = document.getElementById("bubble-close")!;
const bubbleHeard = document.getElementById("bubble-heard")!;
const stopButton = document.getElementById("bubble-stop") as HTMLButtonElement;
const webButton = document.getElementById("bubble-web") as HTMLButtonElement;
const webOnEl = document.getElementById("bubble-web-on")!;

/** Os textos fixos na língua de agora: o "Ver mais"/"Ver menos", a pergunta, o ×, o gato e o `lang` do documento. */
function paintTexts() {
  document.documentElement.lang = stats.lang === "en" ? "en" : "pt-BR";
  moreButton.textContent = t(stats.bubbleOpen ? "catOverlay.less" : "catOverlay.more");
  bubbleAskEl.textContent = t("catOverlay.ask");
  bubbleClose.setAttribute("aria-label", t("catOverlay.closeBubble"));
  catEl.setAttribute("aria-label", t("catOverlay.closeCat"));
  stopButton.textContent = t("catOverlay.stop");
  webButton.textContent = t("catOverlay.webOn");
  webOnEl.textContent = t("catOverlay.webTurnedOn");
  bubbleHeard.title = t("catOverlay.heard");
}
paintTexts();
type KiwiCatMessage = {
  bubble?: unknown; open?: boolean; touch?: true; closed?: true; link?: string; openPath?: string; glass?: GlassShape | null; webOn?: true; ready?: true;
};
const post = (m: KiwiCatMessage) =>
  (window as { webkit?: { messageHandlers?: { kiwiCat?: { postMessage(m: unknown): void } } } }).webkit?.messageHandlers?.kiwiCat?.postMessage(m);
const rectOf = (el: Element) => {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? { x: Math.floor(r.left), y: Math.floor(r.top), w: Math.ceil(r.width), h: Math.ceil(r.height) } : null;
};

/**
 * O helper acompanha o balão (spec #13378): onde ele está na página e se está aberto. Com isso, só o balão pega o
 * clique, e o gato espera enquanto a pessoa lê. Fora do helper (a prova no WebKit headless), não há para quem mandar.
 */
function report() {
  // Escondido (spec #32534), o balão não pega o clique: o lugar dele vai como nenhum, e o clique passa ao app de trás.
  const on = stats.bubble !== null && stats.peek;
  const m: KiwiCatMessage = { bubble: on ? rectOf(bubbleEl) : null, open: on && stats.bubbleOpen };
  // A forma do vidro (spec #33, T543), só quando mudou: a casca de verdade, com o deslize da entrada e a altura da mola.
  if (stats.glass) {
    const shape = on ? shellShape() : null;
    if (glassStale || !sameShape(shape, stats.glassShape)) {
      glassStale = false;
      stats.glassShape = m.glass = shape;
      stats.glassSent++;
    }
  }
  post(m);
}

/** O helper perdeu a forma (o vidro ligou, o gato entrou de novo): a próxima vai mesmo igual. */
let glassStale = false;
function shellShape(): GlassShape | null {
  const r = bubbleEl.getBoundingClientRect();
  return glassShape({ x: r.left, y: r.top, w: r.width, h: r.height }, place.tail, catPalette(colour).accentColor, stats.bubble?.error === true);
}

/**
 * Durante uma passagem do balão (a entrada, a saída, a mola do "Ver mais"), a forma vai a cada quadro: o vidro anda
 * junto com a página, e não só no fim.
 */
let followUntil = 0;
let followFrame = 0;
function followFrames(ms: number) {
  if (!stats.glass) return;
  followUntil = Math.max(followUntil, performance.now() + ms);
  if (followFrame) return;
  const tick = () => {
    report();
    followFrame = performance.now() < followUntil ? requestAnimationFrame(tick) : 0;
  };
  followFrame = requestAnimationFrame(tick);
}

/** Clicar ou rolar no balão conta como interação (spec #13380): a espera do gato recomeça. No máximo duas por segundo. */
let lastTouch = 0;
function touched() {
  const now = performance.now();
  if (now - lastTouch < 500) return;
  lastTouch = now;
  post({ touch: true });
}
bubbleEl.addEventListener("click", touched);
bubbleText.addEventListener("scroll", touched, { passive: true });
/** Um link do markdown (spec #17679) não tem `href` e não abre sozinho: só o clique da pessoa manda o endereço ao helper. */
bubbleText.addEventListener("click", (e) => {
  const a = (e.target as Element | null)?.closest?.(".kn-md-link") as HTMLElement | null;
  // Uma nota ou um arquivo da pasta (spec #17683): o caminho vai ao helper, que pede ao app para abrir.
  if (a?.dataset.path) {
    e.preventDefault();
    post({ openPath: a.dataset.path });
    return;
  }
  if (!a?.dataset.href) return;
  e.preventDefault();
  post({ link: a.dataset.href });
});
/**
 * O × do balão: o gato sai na hora. Com o pedido em andamento, ele e o [Parar] (T33177) cancelam: quem decide é o main
 * (o `catOverlay.close`).
 */
for (const x of [bubbleClose, stopButton]) {
  x.addEventListener("click", (e) => {
    e.stopPropagation();
    post({ closed: true });
  });
}
/**
 * O clique no gato o fecha, com balão ou sem (T3020, harry #3014, lead #3126), no lugar do × da cabeça. O helper só
 * deixa o clique chegar com o mouse sobre o gato; fora dele, o clique passa ao app de trás.
 */
catEl.addEventListener("click", (e) => {
  if (!stats.catHover) return;
  e.stopPropagation();
  post({ closed: true });
});
/** O [Ligar a pesquisa na web] (spec #104, T235): quem liga é o main (o `catOverlay.webOn`), que troca o botão pela frase. */
webButton.addEventListener("click", (e) => {
  e.stopPropagation();
  post({ webOn: true });
});
new ResizeObserver(report).observe(bubbleEl);
// A entrada desliza 4 px: no fim dela, o lugar de verdade (o clique conta só em cima do balão).
bubbleEl.addEventListener("transitionend", report);
// Com o vidro, cada passagem do próprio balão é seguida quadro a quadro.
bubbleEl.addEventListener("transitionrun", (e) => { if (e.target === bubbleEl) followFrames(GLASS_SPRING_MS + 80); });

/** A marca no gato (spec #32534): um balão que ainda não apareceu para a pessoa. */
function setUnseen(on: boolean) {
  stats.unseen = on;
  document.body.dataset.unseen = String(on);
}

/** O balão no mouse (spec #32534): a regra é a do Hub (`BubblePeek`). Aparecer com um balão conta como visto. */
const peek = new BubblePeek((shown) => {
  stats.peek = shown;
  bubbleEl.dataset.peek = String(shown);
  if (shown && stats.bubble) setUnseen(false);
  report();
});

const fits = () => bubbleText.scrollHeight <= bubbleText.clientHeight + 1;

/** O balão aberto (spec #17679): o markdown montado em elementos, nunca HTML. */
function showFull(text: string, links: readonly BubbleLink[]) {
  bubbleText.replaceChildren(renderMarkdown(text, undefined, links));
  bubbleText.classList.add("kn-md");
}

/**
 * O resumo do balão fechado (spec #27881, o mesmo do Hub): a fala do `cat_speak` ou, sem ela, as frases do começo da
 * resposta que cabem nas três linhas, sem o título (#28009). Devolve se o aberto tem mais que o resumo (o "Ver mais").
 */
function fitSummary(b: { text: string; summary?: string }): boolean {
  bubbleText.classList.remove("kn-md");
  const full = bubblePlain(b.text);
  const shown = summaryOf(bubblePlain(b.summary ?? b.text), (s) => {
    bubbleText.textContent = s;
    return fits();
  });
  bubbleText.textContent = shown;
  return words(shown) !== words(full);
}
const words = (s: string) => s.split(/\s+/).filter(Boolean).join(" ");

/** O degradê das bordas do texto aberto: só onde há mais para rolar. */
function fades() {
  const t = bubbleText;
  const open = stats.bubbleOpen;
  t.style.setProperty("--fade-top", open && t.scrollTop > 1 ? "16px" : "0px");
  t.style.setProperty("--fade-bottom", open && t.scrollTop + t.clientHeight < t.scrollHeight - 1 ? "16px" : "0px");
}
bubbleText.addEventListener("scroll", fades, { passive: true });

/**
 * Abre ou fecha o "Ver mais". `animate`: a pessoa clicou (o botão, o Esc, o clique fora). Com o vidro, o balão anda até
 * o tamanho novo pela mola (harry #514), e o vidro vai junto; no "Ver menos", o resumo só entra quando a altura chegou.
 * Sem o vidro, ou com "Reduzir movimento", troca na hora, como sempre.
 */
function setOpen(open: boolean, animate = false) {
  const from = animate && open !== stats.bubbleOpen && canResize() ? bubbleEl.getBoundingClientRect() : null;
  endResize();
  stats.bubbleOpen = open;
  // O "Ver mais" aberto fica até o ×, o Esc ou um clique fora (spec #32534).
  peek.pin(open);
  if (from && !open) {
    // O tamanho do resumo, medido sem pintar; o aberto volta onde a pessoa estava, e encolhe até lá.
    const top = bubbleText.scrollTop;
    paintOpen(false);
    const to = bubbleEl.getBoundingClientRect();
    paintOpen(true);
    bubbleText.scrollTop = top;
    resize(from, to, () => paintOpen(false));
  } else {
    paintOpen(open);
    if (from) resize(from, bubbleEl.getBoundingClientRect());
  }
  report();
}

function paintOpen(open: boolean) {
  bubbleEl.dataset.open = String(open);
  moreButton.textContent = t(open ? "catOverlay.less" : "catOverlay.more");
  moreButton.setAttribute("aria-expanded", String(open));
  if (stats.bubble) {
    if (open) showFull(stats.bubble.text, stats.bubble.links);
    else fitSummary(stats.bubble);
  }
  bubbleText.scrollTop = 0;
  fades();
}

const reducedMotionNow = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const canResize = () => stats.glass && stats.bubble !== null && stats.peek && !reducedMotionNow();

/** A mola em andamento: o que falta fazer no fim (o resumo do "Ver menos"). */
let resizing: { timer: number; done?: () => void } | null = null;

/** Do tamanho `from` ao `to`, pela mola; o conteúdo novo já está no lugar (o "Ver mais") ou entra no fim (`done`). */
function resize(from: DOMRect, to: DOMRect, done?: () => void) {
  const s = bubbleEl.style;
  bubbleEl.dataset.sizing = "true";
  s.minWidth = "0";
  s.width = `${from.width}px`;
  s.height = `${from.height}px`;
  void bubbleEl.offsetWidth;
  s.transition = `width ${GLASS_SPRING_MS}ms ${GLASS_SPRING_EASE}, height ${GLASS_SPRING_MS}ms ${GLASS_SPRING_EASE}`;
  s.width = `${to.width}px`;
  s.height = `${to.height}px`;
  resizing = { timer: window.setTimeout(() => { endResize(); report(); }, GLASS_SPRING_MS + 30), done };
  followFrames(GLASS_SPRING_MS + 80);
}

/** O fim da mola (ou um clique no meio dela): o balão volta ao tamanho do CSS, e o que faltava entra. */
function endResize() {
  if (!resizing) return;
  const { timer, done } = resizing;
  resizing = null;
  clearTimeout(timer);
  const s = bubbleEl.style;
  s.transition = s.width = s.height = s.minWidth = "";
  bubbleEl.dataset.sizing = "false";
  done?.();
  fades();
}

/** O texto passa das três linhas: só aí o "Ver mais" aparece. */
function measureMore() {
  // O andamento (T33177) é uma linha: sem "Ver mais".
  stats.bubbleMore = stats.bubble !== null && fitSummary(stats.bubble) && !stats.bubble.progress;
  bubbleEl.dataset.more = String(stats.bubbleMore);
  if (stats.bubbleOpen && stats.bubble) showFull(stats.bubble.text, stats.bubble.links);
}

moreButton.addEventListener("click", (e) => {
  e.stopPropagation();
  setOpen(!stats.bubbleOpen, true);
});

/** A pergunta antes de sair (spec #13380): entra e sai sem mexer na resposta, aberta ou não. */
function setAsk(on: boolean) {
  // A pergunta é texto novo (spec #32534, Cena 3): com o mouse longe, a marca acende.
  if (on && !stats.bubbleAsk && stats.bubble && !stats.peek) setUnseen(true);
  stats.bubbleAsk = on;
  bubbleEl.dataset.ask = String(on);
  bubbleSr.textContent = stats.bubble ? `${plainMarkdown(stats.bubble.text)}${on ? ` ${t("catOverlay.ask")}` : ""}` : "";
}

/**
 * O balão (spec #12938): só texto (`textContent`) ou o markdown montado em elementos (spec #17679), nunca HTML. Uma resposta nova chega fechada; a mesma resposta com ou
 * sem a pergunta (spec #13380) só muda a pergunta, e o balão fica como a pessoa deixou.
 */
function setBubble(b: { text?: unknown; error?: unknown; ask?: unknown; links?: unknown; summary?: unknown; progress?: unknown; heard?: unknown; web?: unknown } | null) {
  const text = b && typeof b.text === "string" ? b.text : "";
  // A web desligada (spec #104, T235): o botão ("off") ou a frase de ligada ("on"), embaixo da resposta.
  bubbleEl.dataset.web = text && (b?.web === "off" || b?.web === "on") ? b.web : "none";
  // O andamento (spec #32534, T33177): o passo, com o [Parar], e o que a pessoa falou em cima.
  const progress = b?.progress === true;
  const heard = progress && typeof b?.heard === "string" && b.heard.trim() ? b.heard : undefined;
  bubbleEl.dataset.progress = String(!!text && progress);
  bubbleEl.dataset.heard = String(!!text && !!heard);
  bubbleHeard.textContent = text ? heard ?? "" : "";
  const summary = b && typeof b.summary === "string" && b.summary.trim() ? b.summary : undefined;
  const links = linksOf(b?.links);
  const ask = b?.ask === true;
  if (!text) {
    stats.bubble = null;
    bubbleEl.dataset.on = "false";
    setUnseen(false);
    setOpen(false);
    measureMore();
    setAsk(false);
    return;
  }
  if (stats.bubble && stats.bubble.text === text && stats.bubble.summary === summary && stats.bubble.error === (b?.error === true)) {
    // Os links podem chegar depois do texto (com a pergunta): o aberto se monta de novo, no mesmo lugar.
    if (JSON.stringify(links) !== JSON.stringify(stats.bubble.links)) {
      stats.bubble.links = links;
      if (stats.bubbleOpen) {
        const top = bubbleText.scrollTop;
        showFull(text, links);
        bubbleText.scrollTop = top;
      }
    }
    setAsk(ask);
    report();
    return;
  }
  // A mesma resposta que cresceu (T33053, Cena 1): o balão nasceu com a fala e o `done` trouxe o texto inteiro, com a
  // fala de resumo. O de cima não muda, e a marca fica como estava: não é um balão novo.
  // O passo seguinte do andamento (T33177) também não é um balão novo: o mesmo pedido, outra linha.
  const grew = !!stats.bubble && !stats.bubble.error && b?.error !== true &&
    ((stats.bubble.summary ?? stats.bubble.text) === (summary ?? text) || (!!stats.bubble.progress && progress));
  stats.bubble = { text, error: b?.error === true, links, ...(summary ? { summary } : {}), ...(progress ? { progress: true as const } : {}), ...(heard ? { heard } : {}) };
  setAsk(ask);
  bubbleEl.dataset.error = String(stats.bubble.error);
  bubbleEl.dataset.on = "true";
  // Uma resposta nova com o mouse longe espera ser vista: a marca no gato (spec #32534).
  if (!grew) {
    setUnseen(!stats.peek);
    setOpen(false);
  }
  measureMore();
  report();
}
/** Os links que vieram do helper, conferidos na forma: o que não for um `BubbleLink` some. */
function linksOf(raw: unknown): BubbleLink[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (l): l is BubbleLink =>
      !!l && typeof l === "object" && typeof l.text === "string" && typeof l.path === "string" && l.path !== "" &&
      Number.isInteger(l.from) && Number.isInteger(l.to) && (l.kind === "note" || l.kind === "file"),
  );
}
const root = document.getElementById("root")!;
// Só a prova do helper (`kiwi-helper --cat-probe --backend …`) pede um caminho: o app usa o automático.
const query = new URLSearchParams(location.search);
const asked = query.get("backend");
/**
 * A paleta (spec #14963), pelo id, que o helper passa ao carregar (`cor=kiwi-neon`) e muda depois com `set({cor})`. Um id
 * que não é uma das 5 desenha a `prisma-original`.
 */
let colour = isCatColorChoice(query.get("cor")) ? query.get("cor")! : DEFAULT_CAT_COLOR;
/** A borda e a sombra do balão (`bubble.css`) na cor de destaque da paleta. */
const paintAccent = () => document.documentElement.style.setProperty("--kn-cat-accent", catPalette(colour).accentColor);
paintAccent();
stats.cor = colour;
// A posição e o tamanho (spec #12949): a janela do helper já vem no tamanho; a página põe o gato e o balão no lugar.
const place = overlayPlacement(query);
const css = document.documentElement.style;
css.setProperty("--win-w", `${place.winW}px`);
css.setProperty("--win-h", `${place.winH}px`);
css.setProperty("--cat-w", `${place.catW}px`);
css.setProperty("--cat-h", `${place.catH}px`);
css.setProperty("--cat-x", `${place.catX}px`);
for (const [k, v] of Object.entries(place.bubble)) css.setProperty(`--bub-${k}`, `${v}px`);
document.body.dataset.lado = place.lado;
document.body.dataset.balao = place.balao;
// O rabo do balão (T14933, spec #14896): o do pacote, na quina do balão mais perto do gato (T16754).
bubbleEl.insertAdjacentHTML("beforeend", tailSvg(place.tail));
const cat = await createKiwiCat(root, {
  mode: "runtime",
  backend: asked === "webgl2" || asked === "none" ? asked : "auto",
  width: place.catW,
  height: place.catH,
  // O overlay fica por cima de tudo enquanto o agente trabalha: 30 quadros por segundo (spec #14813). O desenho é o
  // mesmo do hub.
  activeFPS: 30,
  // O painel do overlay nunca tem o foco: parado, ele segue desenhando enquanto aparece (e some quando o agente acaba).
  pauseUnfocused: false,
  // A tinta dos emotes vem do fundo de verdade (spec #14963): o overlay é escuro mesmo com o Mac no tema claro, então ela
  // é sempre a clara. O tema do sistema não entra.
  background: "dark",
  inputs: { estado: "repouso", cor: colour, voz: null, parado: false },
});
cat.visibility(true);
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
let exitTimer = 0;
function setTransition(style: CatTransitionStyle) {
  Object.assign(root.style, style);
}
setTransition(HIDDEN_STYLE);
stats.ready = true;
stats.backend = (cat.fogStats as { backend?: string }).backend ?? null;

/** O primeiro quadro depois do show: dois `requestAnimationFrame` (o desenho e a apresentação). */
function measureFirstFrame(start: number) {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    stats.firstFrameMs = Math.round((performance.now() - start) * 10) / 10;
  }));
}

const api = {
  set(input: {
    estado?: string; visible?: boolean; voz?: number | null; fala?: number | null; cor?: string; sala?: number; largura?: number; catHover?: boolean;
    lang?: string; bubbleHover?: boolean; glass?: boolean;
    bubble?: { text?: unknown; error?: unknown; ask?: unknown; links?: unknown; summary?: unknown } | null;
  }) {
    // A língua do app (T29351): o helper manda a de agora ao carregar e a cada troca. Muda os textos, não o balão.
    if (input.lang !== undefined && langOf(input.lang) !== stats.lang) {
      stats.lang = langOf(input.lang);
      paintTexts();
      setAsk(stats.bubbleAsk);
    }
    // O mouse sobre o gato: o helper passa a deixar o clique nele, e o clique o fecha (T3020).
    if (typeof input.catHover === "boolean" && input.catHover !== stats.catHover) {
      stats.catHover = input.catHover;
      document.body.dataset.catHover = String(input.catHover);
      peek.hover("kiwi", input.catHover);
      requestAnimationFrame(report);
    }
    // O mouse sobre o balão (spec #32534): ele fica à vista enquanto a pessoa lê.
    if (typeof input.bubbleHover === "boolean" && input.bubbleHover !== stats.bubbleHover) {
      stats.bubbleHover = input.bubbleHover;
      peek.hover("balao", input.bubbleHover);
    }
    // O espaço do balão na janela (spec #13378), que o helper calcula para a tela de agora: a janela cresce para o lado
    // do balão, e o gato fica onde estava.
    if (typeof input.sala === "number" && Number.isFinite(input.sala) && input.sala >= 112 && input.sala <= 2000 && input.sala !== stats.sala) {
      stats.sala = Math.round(input.sala);
      css.setProperty("--sala", `${stats.sala}px`);
      css.setProperty("--win-h", `${place.catH + stats.sala}px`);
    }
    // A largura do balão aberto (spec #17673): a janela já tem o espaço a mais do lado do balão; o gato anda o mesmo
    // tanto na página para ficar onde estava na tela.
    if (input.largura !== undefined && openShellWidth(input.largura) !== stats.largura) {
      stats.largura = openShellWidth(input.largura);
      const open = openPlacement(place, stats.largura);
      css.setProperty("--largura", `${stats.largura}px`);
      css.setProperty("--win-w", `${open.winW}px`);
      css.setProperty("--cat-x", `${open.catX}px`);
    }
    // O vidro (spec #33, T543): o helper diz se ele está atrás do balão. Ligado, o balão perde o fundo e o rabicho e
    // manda a forma; desligado, o balão de sempre, e o helper tira o vidro.
    if (typeof input.glass === "boolean" && input.glass !== stats.glass) {
      stats.glass = input.glass;
      document.body.dataset.glass = String(input.glass);
      if (input.glass) glassStale = true;
      else {
        endResize();
        stats.glassShape = null;
        post({ glass: null });
      }
      requestAnimationFrame(report);
    }
    // O balão da resposta (spec #12938): `null` tira.
    if (input.bubble !== undefined) setBubble(input.bubble);
    // A paleta (spec #14963): troca no próximo quadro, sem reiniciar o gato.
    if (isCatColorChoice(input.cor) && input.cor !== colour) {
      colour = stats.cor = input.cor;
      paintAccent();
      // O contorno do vidro vai na cor nova.
      report();
      cat.update({ cor: colour });
    }
    // A fala pelo Control (spec #9876): o nível do mic, que o helper manda direto; null tira as ondas.
    if (input.voz !== undefined) cat.update({ voz: input.voz });
    // A voz do gato (T26829): o `falando`, com a boca no nível do que tocou; null volta ao estado de antes.
    if (input.fala !== undefined) {
      stats.fala = typeof input.fala === "number" && Number.isFinite(input.fala) ? input.fala : null;
      cat.update({ fala: stats.fala });
    }
    if (input.estado && STATES.includes(input.estado) && input.estado !== stats.estado) {
      stats.estado = input.estado;
      cat.update({ estado: input.estado as FogState });
    }
    if (input.visible === true && !stats.visible) {
      const start = performance.now();
      stats.visible = true;
      stats.shows++;
      // O helper tirou o vidro quando o gato saiu: a forma vai de novo, mesmo igual.
      glassStale = stats.glass;
      if (exitTimer) { clearTimeout(exitTimer); exitTimer = 0; }
      cat.visibility(false);
      // A entrada parte da névoa: o estilo de antes, um quadro, e a passagem.
      setTransition(HIDDEN_STYLE);
      void root.offsetWidth;
      setTransition(shownStyle(reducedMotion.matches));
      measureFirstFrame(start);
    } else if (input.visible === false && stats.visible) {
      stats.visible = false;
      // O mouse não segue para a próxima entrada: o helper zera o dele ao esconder a janela.
      stats.catHover = stats.bubbleHover = false;
      document.body.dataset.catHover = "false";
      peek.hover("kiwi", false);
      peek.hover("balao", false);
      // A voz que ainda tocava não segue para a próxima entrada (T26829): o helper não passa o `null` à página escondida.
      stats.fala = null;
      cat.update({ fala: null });
      const reduced = reducedMotion.matches;
      setTransition(exitStyle(reduced));
      // O desenho para quando a saída acaba.
      if (exitTimer) clearTimeout(exitTimer);
      if (reduced) cat.visibility(true);
      else exitTimer = window.setTimeout(() => { exitTimer = 0; if (!stats.visible) cat.visibility(true); }, EXIT_MS);
    }
  },
  /** O clique fora com o "Ver mais" aberto (spec #32534): o helper o vê pelo botão do mouse; o balão volta ao resumo. */
  collapse() {
    if (stats.bubbleOpen) setOpen(false, true);
  },
  /**
   * O Esc com o mouse no gato ou no balão (spec #32534, #32777): fecha o "Ver mais"; fechado, o balão, como o × dele.
   * Sem balão, com o mouse no gato, o gato sai (T3020, lead #3124).
   */
  escape() {
    if (stats.bubbleOpen) setOpen(false, true);
    else if (stats.bubble && stats.peek) post({ closed: true });
    else if (stats.catHover) post({ closed: true });
  },
  async dispose() {
    stats.visible = false;
    await cat.dispose();
  },
};

Object.assign(window, { kiwiOverlay: api, kiwiOverlayStats: stats, kiwiCatReady: true });
// O helper manda o vidro, a cor e a língua quando recebe este aviso (T1965): o `didFinish` do WebKit chega antes do
// `await` acima com o helper linkado no SDK 26, e o que ele mandava ali se perdia.
post({ ready: true });
