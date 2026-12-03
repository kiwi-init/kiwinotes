// O balão do gato (spec #9495, T10832; um balão só desde o spec #27881): o que ele mostra a partir dos eventos do agente
// (`agent.turn`), sem depender do desenho. TypeScript puro, testado no `bun test`; o tempo entra sempre como argumento
// (`now`), então o teste anda o relógio sem esperar.
//
// - Enquanto o agente trabalha (spec #32534, Cena 2, T33177), o balão mostra o passo atual ("Pensando", "Lendo 3 notas",
//   o `AgentProgress`), com o [Parar], e em cima, pequeno e apagado, o que a pessoa falou (spec #9876), até a resposta.
//   O balão do andamento é um só no pedido: o passo troca o texto, não o balão. O texto que o agente diz entre as
//   ferramentas não vai ao balão: fica no [Ver mais]. O aviso do limite fica pelo menos o tempo de leitura
//   (`readingMs`), mesmo que a resposta chegue antes (T28584).
// - Quando a resposta chega (`done`), entra um balão só, com o resumo, de uma vez: ele não troca de trecho, não digita
//   e não muda com o relógio. O resumo é a fala do `cat_speak` (o evento `speech`), quando o agente mandou; senão, o
//   começo da resposta final, cortado no fim de uma frase que caiba (`summaryOf`). O [Ver mais] aparece quando a
//   resposta inteira é maior que o resumo, e mostra tudo o que o agente disse no pedido.
// - No erro, o balão mostra a mensagem. Um pedido novo fecha o balão do anterior. O clique no balão não fecha (spec
//   #32534): quem fecha é o ×, o Esc e o relógio (`bubble-clock.ts`); a última resposta volta com o mouse no Kiwi.
// - O texto nunca é reescrito: só cortado. Nada aqui interpreta HTML (a tela mostra como texto).
// - O markdown (spec #17679): o balão pequeno mostra o texto corrido, sem `**`, `#`, `|` nem a crase. O corte é feito
//   nesse texto, e não no cru.

import type { AgentTurnEvent, BubbleLink } from "../../src/shared/ui-contract";
import { linkLabel } from "../../src/shared/bubble-links";
import { plainMarkdown } from "../src/bubbleMarkdown";
import type { Locale } from "../../src/shared/i18n";
import { limitBubble } from "../settings/usageText";
import { t } from "../src/i18n";
import { AgentProgress, isWebRefusal, refusalText } from "../../src/shared/agent-progress";

/** O que o balão diz enquanto o agente está na web (spec #11908): o passo da web do andamento (T33177). */
export const webLine = (): string => t("hub.step.web");

/**
 * Quanto a resposta fica na tela antes de dar lugar a um balão com ação (a memória, a rotina, a proposta; T28350): o
 * tempo de leitura de antes do balão único, 1,5 s mais 60 ms por caractere, entre 2 e 8 s. Sem balão esperando, a
 * resposta fica até o × ou o Esc, ou até o relógio do balão a tirar (spec #32534, Cena 3).
 */
export function readingMs(text: string): number {
  return Math.min(8000, Math.max(2000, 1500 + 60 * [...text].length));
}

/** A largura máxima do balão, em pixels, e quantas linhas cabem. */
export const BUBBLE_WIDTH = 320; // a do balão do pacote do KiwiCat (T14933)
export const BUBBLE_LINES = 3;

/** O texto corrido, como o balão pequeno mostra: sem `**`, `#`, `|` nem a crase (o que sobra de um negrito aberto também). */
function plainOf(raw: string): string {
  return plainMarkdown(raw).replace(/\*\*|__|~~|`+/g, "");
}

const words = (s: string) => s.split(/\s+/).filter(Boolean);
const sameWords = (a: string, b: string) => words(a).join(" ") === words(b).join(" ");

/** O texto corrido de uma resposta inteira (spec #17679): o que o balão pequeno corta. */
export function bubblePlain(raw: string): string {
  return plainOf(raw);
}

/** O fim de cada frase de `text`: depois do `.`, `!`, `?` ou `…` (e das aspas ou parênteses que fecham), ou numa quebra. */
function sentenceEnds(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(/[.!?…]+["”’')\]]*(?=\s)|\n/g)) out.push(m.index! + (m[0] === "\n" ? 0 : m[0].length));
  return out;
}

/**
 * A linha que pode ser título no texto corrido (o `#` já saiu): curta, sem pontuação no fim, sem ser item de lista nem
 * linha de tabela (as células vêm com " · ").
 */
const TITLE_LINE = /^(?![•◦▪]\s|\d+[.)]\s)(?!.* · )[^\n]{1,60}(?<![.!?…:;,])$/;
/** Quantas linhas curtas do começo contam como título: o título e um subtítulo. Mais que isso é conteúdo (#28077). */
const MAX_TITLES = 2;

/**
 * Onde o corpo começa depois dos títulos do começo (#28009, #28077): até `MAX_TITLES` linhas curtas, e só quando a
 * linha seguinte é corpo (um parágrafo, um item de lista ou uma linha de tabela). Linhas curtas seguidas de outra
 * linha curta, ou sem nada depois, não são título: o resumo começa no começo. 0 quando não há título a pular.
 */
function titlesEnd(t: string): number {
  let at = 0;
  for (let n = 0; n <= MAX_TITLES; n++) {
    const nl = t.indexOf("\n", at);
    const line = (nl < 0 ? t.slice(at) : t.slice(at, nl)).trim();
    if (!TITLE_LINE.test(line)) return n > 0 && line ? at : 0;
    if (nl < 0) return 0;
    at = nl + 1;
    while (/\s/.test(t[at] ?? "")) at++;
  }
  return 0;
}

/**
 * O resumo de um texto corrido (spec #27881): ele inteiro, se cabe no balão (`fits`); senão, as frases do começo que
 * cabem; senão, as palavras do começo que cabem com "…" (e, se nem a primeira palavra cabe, as letras dela). No corte,
 * os títulos do começo ficam de fora: o resumo sai do parágrafo (#28009). `from` é onde ele começa em `plain`.
 */
export function summarize(plain: string, fits: (s: string) => boolean): { text: string; from: number } {
  const t = plain.trim();
  let from = plain.length - plain.trimStart().length;
  if (!t || fits(t)) return { text: t, from };
  const skip = titlesEnd(t);
  return { text: cut(t.slice(skip), fits), from: from + skip };
}

export function summaryOf(plain: string, fits: (s: string) => boolean): string {
  return summarize(plain, fits).text;
}

function cut(t: string, fits: (s: string) => boolean): string {
  if (fits(t)) return t;
  let best = "";
  for (const end of sentenceEnds(t)) {
    const cand = t.slice(0, end).trimEnd();
    if (!cand) continue;
    if (!fits(cand)) break;
    best = cand;
  }
  if (best) return best;
  // Nem a primeira frase cabe: entre palavras, com "…". A vírgula ou os dois-pontos do fim saem antes das reticências.
  const ell = (s: string) => `${s.replace(/[\s,;:–—-]+$/, "")}…`;
  for (const m of t.matchAll(/\S+/g)) {
    const cand = ell(t.slice(0, m.index! + m[0].length));
    if (!fits(cand)) break;
    best = cand;
  }
  if (best) return best;
  // Uma palavra sozinha maior que o balão (um link, um código): as letras dela que cabem.
  const chars = [...t];
  let n = 1;
  while (n < chars.length && fits(`${chars.slice(0, n + 1).join("")}…`)) n++;
  return `${chars.slice(0, n).join("")}…`;
}

export interface BubbleView {
  /** O que aparece no balão. */
  text: string;
  /** O mesmo texto, inteiro (a tela mede o balão por ele). */
  full: string;
  error: boolean;
  /** A resposta inteira é maior que o balão: o [Ver mais] aparece. */
  more: boolean;
  /** Muda a cada balão novo (a troca de um balão para outro, spec #11652). */
  key: number;
  /** As notas e os arquivos do resumo (spec #17683), nas posições do `full`: só no balão da resposta. */
  links?: ChunkLink[];
  /** O balão do andamento (spec #32534, T33177): o `text` é o passo, e o [Parar] cancela o pedido. */
  stop?: boolean;
  /** O que a pessoa falou, entre aspas: a linha pequena em cima, do pedido até a resposta. */
  heard?: string;
  /** A web estava desligada no pedido (spec #104, T235): a resposta leva o botão de ligar o "Pesquisar na web". */
  webOff?: boolean;
}

/** Uma nota ou um arquivo dentro do balão pequeno: o rótulo em `full.slice(from, to)`. */
export type ChunkLink = { from: number; to: number; path: string };

/**
 * Onde cada link do `done` cai no texto corrido de `raw` (spec #17683). O main dá a posição no texto cru, a partir de
 * `base`; aqui se acha o rótulo, na ordem, a partir da palavra em que a menção começa (e não o primeiro "Plano" do
 * texto). O que não se acha fica sem link.
 */
export function plainLinks(raw: string, links: readonly BubbleLink[], base = 0): ChunkLink[] {
  const plain = plainOf(raw);
  const starts = [...plain.matchAll(/\S+/g)].map((m) => m.index!);
  const out: ChunkLink[] = [];
  let at = 0;
  for (const l of [...links].sort((a, b) => a.from - b.from)) {
    const from = l.from - base;
    if (from < 0 || l.to - base > raw.length) continue;
    const label = plainOf(linkLabel(l.text)).trim();
    if (!label) continue;
    // A palavra da menção no corrido, contada pelo corrido do que vem antes dela; duas de folga para trás.
    const word = words(plainOf(raw.slice(0, from))).length;
    const near = starts[Math.max(0, Math.min(word - 2, starts.length - 1))] ?? 0;
    const i = plain.indexOf(label, Math.max(at, near));
    if (i < 0) continue;
    out.push({ from: i, to: i + label.length, path: l.path });
    at = i + label.length;
  }
  return out;
}

/**
 * O que está no balão: `line` é o aviso do limite, `step` o passo do pedido (o andamento, T33177), `notice` um aviso
 * curto que sai sozinho (o "Não ouvi", spec #32534, Cena 4).
 */
interface Head {
  key: number;
  text: string;
  kind: "line" | "step" | "answer" | "error" | "notice";
  links?: ChunkLink[];
  /** A resposta de um pedido em que a web estava desligada (spec #104, T235): leva o botão de ligar. */
  webOff?: boolean;
}

/**
 * Quanto a resposta de antes fica no canto depois do `started` de um pedido novo, à espera do primeiro balão dele
 * (T15377). Cobre a ida e volta do pedido, não a espera do agente: com mais que isso, o canto fica vazio.
 */
export const ANSWER_HOLD_MS = 1500;

/** Quanto o "Não ouvi" fica (spec #32534, Cena 4): o mesmo do erro do gato do overlay (`OVERLAY_TIMES.erro`). */
export const NOT_HEARD_MS = 2200;

export class BubbleFeed {
  private request: string | null = null;
  /** Até quando o aviso curto (`notice`) fica no balão. */
  private noticeUntil = 0;
  /** O que o aviso cobriu (a resposta de antes): volta quando ele sai, se nada novo chegou no meio. */
  private underNotice: { head: Head | null; dismissed: boolean } | null = null;
  private readonly finished = new Set<string>();
  private head: Head | null = null;
  private keys = 0;
  /** Tudo o que o agente disse no pedido (o [Ver mais]). */
  private said = "";
  /** As notas e os arquivos que o `done` achou no `said` (spec #17683): viram link no balão grande. */
  private saidLinks: readonly BubbleLink[] = [];
  /** O que foi dito antes da última ferramenta: a resposta final é o que vem depois. */
  private closedLen = 0;
  /** A fala do `cat_speak` deste pedido (spec #27881): o resumo do balão. */
  private speech = "";
  /**
   * O balão da fala (T33053, Cena 1): nasce no evento `speech`, junto com o 1º pedaço da voz, e fica até o `done`, que
   * só lhe dá o [Ver mais] (o mesmo `key`, o mesmo texto). A ferramenta que corre depois da fala não o troca.
   */
  private spoken: Head | null = null;
  /** O passo do pedido (T33177) e o `key` do balão do andamento: um só no pedido, o passo só troca o texto. */
  private progress = new AgentProgress();
  private stepKey = 0;
  /** O que a pessoa falou neste pedido, entre aspas (spec #9876); vai em cima do andamento até a resposta. */
  private heardText = "";
  private ended = false;
  private dismissed = false;
  /** A resposta que saiu da tela, para voltar com o mouse no Kiwi (`recall`). */
  private last: Head | null = null;
  private announced: string | null = null;
  /** O limite acabado com a hora de volta (spec #11084): o erro de limite que vem depois mostra esta linha. */
  private outLine: string | null = null;
  /** A web estava desligada neste pedido (spec #104, T235): o agente a pediu, ou ela foi recusada. */
  private webOff = false;
  /**
   * A resposta do pedido anterior, parada no canto depois do `started` do novo (T15377): ela sai no mesmo quadro em que
   * o primeiro balão do novo entra, e não antes, com o canto vazio entre elas. Sai também no fim do pedido, no × ou
   * no `ANSWER_HOLD_MS`.
   */
  private held: { view: BubbleView; until: number } | null = null;
  /**
   * O aviso de limite fica o tempo de leitura (T28584): o que vem depois dele no pedido (a resposta, a linha de outra
   * ferramenta, o canto vazio) espera em `afterWarning` até `warnUntil`. Sem isso, uma resposta rápida o tirava da tela
   * antes de dar para ler. O erro não espera.
   */
  private warnUntil = 0;
  private afterWarning: { head: Head | null } | null = null;

  constructor(
    private readonly fits: (s: string) => boolean,
    /** Sem digitação desde o spec #27881: fica pela assinatura de quem cria o balão. */
    _reduced = false,
    /** O relógio de parede, para dizer a hora de volta do limite (spec #11084). */
    private readonly wall: () => number = Date.now,
    /** A língua do app, lida na hora do aviso (T29063): o aviso de limite sai nela. */
    private readonly locale: () => Locale = () => "pt",
  ) {}

  /** O balão não anima mais o texto (spec #27881); a tela ainda avisa quando o movimento reduzido muda. */
  setReduced(_on: boolean): void {}

  /**
   * O pedido do balão ainda corre (spec #32534, decisão #33542): o × e o Esc fazem o mesmo que o [Parar], como no
   * overlay. Fora do pedido (acabou, ou o balão já foi fechado), os dois só fecham.
   */
  working(): boolean {
    return this.request !== null && !this.ended && !this.dismissed;
  }

  /** O texto inteiro do pedido, para o [Ver mais]. */
  all(): string {
    return this.said;
  }

  /** Os links do `done` (spec #17683), nas posições do `all()`. Vazio enquanto a resposta chega. */
  links(): readonly BubbleLink[] {
    return this.saidLinks;
  }

  /** O que o leitor de tela anuncia: uma vez, no fim, com o texto inteiro. Quem lê consome. */
  takeAnnouncement(): string | null {
    const a = this.announced;
    this.announced = null;
    return a;
  }

  event(e: AgentTurnEvent, now: number): void {
    if (this.finished.has(e.id)) return;
    if (e.type === "started") {
      if (this.request && this.request !== e.id) this.finished.add(this.request);
      // O que está no canto agora fica até o primeiro balão do pedido novo. Dois `started` seguidos não esticam o prazo.
      // O "Não ouvi" não fica segurando o canto do pedido novo: ele já disse o que tinha a dizer.
      const before = this.head?.kind === "notice" ? null : this.view(now);
      const until = this.held?.until ?? now + ANSWER_HOLD_MS;
      this.reset(e.id);
      this.held = before ? { view: { ...before, more: false }, until } : null;
      return;
    }
    if (this.request !== e.id) {
      // Um pedido que o balão não viu começar (o hub abriu no meio): só se não há outro.
      if (this.request !== null && !this.ended) return;
      if (this.request !== null) this.finished.add(this.request);
      this.reset(e.id);
    }
    const stepped = this.progress.event(e);
    if (e.type === "text") {
      // O texto vai ao [Ver mais], não ao balão: o andamento passa a "Escrevendo a resposta".
      this.said += e.text;
      if (stepped) this.showStep(now);
    } else if (e.type === "speech") {
      this.speech = plainOf(e.text).trim();
      if (this.dismissed || this.spoken) return;
      this.spoken = this.answer(0);
      if (this.spoken) this.put(this.spoken, now);
    } else if (e.type === "status" && e.status === "running") {
      // A ferramenta começou: o que foi dito antes não é a resposta final.
      this.closedLen = this.said.length;
      if (this.dismissed || this.spoken) return;
      // O passo da ferramenta (T33177; a web, spec #11908): o mesmo balão, até a próxima ferramenta ou a resposta.
      if (stepped) this.showStep(now);
    } else if (e.type === "status" && (e.status === "opening" || e.status === "thinking")) {
      if (stepped) this.showStep(now);
    } else if (e.type === "done") {
      this.finish(e.id);
      let base = this.closedLen;
      if (e.text) {
        // O `done` traz tudo; se ele não bate com o que chegou em pedaços, a resposta final é o texto inteiro.
        if (!e.text.startsWith(this.said.slice(0, this.closedLen))) base = 0;
        this.said = e.text;
        this.saidLinks = e.links ?? [];
      }
      // Fechar o balão é fechar o desenho: o leitor de tela ainda ouve a resposta, uma vez, no fim (revisão #10936).
      if (e.stopReason === "end_turn" && this.said.trim()) this.announced = this.said;
      this.put(e.stopReason !== "end_turn" || this.dismissed ? null : (this.spoken ?? this.answer(base)), now);
    } else if (e.type === "limit") {
      // O limite (spec #11084): o aviso do agente entra como a linha de estado, até a resposta; o limite acabado troca a
      // mensagem do erro que vem em seguida pela hora de volta, se o agente disse. A hora de volta se lê no relógio de
      // parede: o `now` daqui é o do balão (o `performance.now()` da tela).
      const line = limitBubble(e.status, e.percent, e.resetsAt, this.wall(), this.locale());
      if (e.status === "out") this.outLine = line;
      else if (!this.dismissed) {
        this.head = this.line(line);
        this.afterWarning = null;
        this.warnUntil = now + readingMs(line);
      }
    } else if (e.type === "webOff") {
      // O agente pediu a web, e ela está desligada (spec #104, T235): o andamento segue; a resposta leva o botão.
      this.webOff = true;
    } else if (e.type === "permission") {
      // A recusa (spec #104, L15): uma linha curta, sem o nome cru da ferramenta, que fica o tempo de leitura, como o
      // aviso do limite. A da web também dá o botão de ligar na resposta.
      if (isWebRefusal(e.tool)) this.webOff = true;
      if (!this.dismissed && !this.spoken) {
        const line = refusalText(e.tool, this.locale());
        this.head = this.line(line);
        this.afterWarning = null;
        this.warnUntil = now + readingMs(line);
      }
    } else if (e.type === "error") {
      this.finish(e.id);
      this.afterWarning = null;
      const line = (e.code === "E_AGENT_LIMIT" && this.outLine ? this.outLine : e.message || e.code).split("\n")[0]!.trim();
      this.head = { key: ++this.keys, text: line, kind: "error" };
      this.dismissed = false;
    }
  }

  /**
   * O texto entendido da fala pelo Control (spec #9876): aparece no balão, entre aspas, enquanto o pedido começa. Sai
   * quando o agente começa a responder.
   */
  heard(id: string, text: string, now: number): void {
    if (this.finished.has(id) || !text.trim()) return;
    if (this.request !== id) {
      if (this.request) this.finished.add(this.request);
      this.reset(id);
    }
    // A linha de cima (spec #32534, T33177): fica até a resposta, em cima do andamento, que já começa em "Pensando".
    this.heardText = `“${text.trim()}”`;
    this.progress.begin();
    this.showStep(now);
  }

  /**
   * A fala pelo Control curta demais ou vazia (spec #32534, Cena 4): o "Não ouvi" fica `NOT_HEARD_MS` e sai. Ele toma o
   * lugar do que estava no balão (a resposta de antes), como no overlay.
   */
  notHeard(text: string, now: number): void {
    if (this.head?.kind !== "notice") this.underNotice = { head: this.afterWarning?.head ?? this.head, dismissed: this.dismissed };
    this.held = null;
    this.afterWarning = null;
    this.dismissed = false;
    this.head = { key: ++this.keys, text, kind: "notice" };
    this.noticeUntil = now + NOT_HEARD_MS;
  }

  /**
   * O balão sai (o ×, o Esc, o relógio, a vez de um balão com ação): o resto deste pedido não aparece mais. A resposta
   * pronta fica guardada para voltar com o mouse no Kiwi (`recall`, spec #32534), até o próximo pedido; `keep: false`
   * (o pedido novo mandado pelo campo) a esquece. O "Não ouvi" fechado pelo × ou pelo Esc guarda a resposta que ele
   * cobria (#33986): ela também volta com o mouse.
   */
  close(keep = true): void {
    const under = this.head?.kind === "notice" ? this.underNotice : null;
    const h = under ? (under.dismissed ? null : under.head) : this.dismissed ? null : this.head;
    if (!keep) this.last = null;
    else if (h && this.ended && (h.kind === "answer" || h.kind === "error")) this.last = h;
    this.held = null;
    this.afterWarning = null;
    this.warnUntil = 0;
    this.dismissed = true;
    this.head = null;
  }

  /**
   * A última resposta de volta (spec #32534, Cena 3): depois que o balão saiu, o mouse no Kiwi a mostra de novo, até o
   * próximo pedido. Entra como um balão novo (outra `key`), sem anunciar de novo ao leitor de tela. Devolve se voltou.
   */
  recall(): boolean {
    const last = this.last;
    if (!last || !this.dismissed || !this.ended) return false;
    this.head = { ...last, key: ++this.keys };
    this.dismissed = false;
    return true;
  }

  /** O balão na tela é o do fim do pedido (a resposta ou o erro): é a hora do relógio (`bubble-clock.ts`). */
  settled(now: number): boolean {
    const v = this.view(now);
    const h = this.head;
    return !!v && !!h && v.key === h.key && this.ended && (h.kind === "answer" || h.kind === "error");
  }

  /** O que o balão mostra agora; null sem balão. */
  view(now: number): BubbleView | null {
    if (this.head?.kind === "notice" && now >= this.noticeUntil) {
      this.head = this.underNotice?.head ?? null;
      this.dismissed = this.underNotice?.dismissed ?? false;
      this.underNotice = null;
    }
    if (this.afterWarning && now >= this.warnUntil) {
      this.head = this.afterWarning.head;
      this.afterWarning = null;
    }
    if (this.held) {
      if (this.head || this.ended || this.dismissed || now >= this.held.until) this.held = null;
      else return this.held.view;
    }
    const h = this.head;
    if (!h || this.dismissed) return null;
    // O andamento (T33177): o passo com o [Parar] e, em cima, o que a pessoa falou. O aviso do limite também leva a fala.
    if (h.kind === "step" || h.kind === "line") {
      const heard = this.heardText && !this.ended ? { heard: this.heardText } : {};
      return { text: h.text, full: h.text, error: false, more: false, key: h.key, ...(h.kind === "step" ? { stop: true } : {}), ...heard };
    }
    // Só a resposta pede o [Ver mais]: a linha de estado e a fala da pessoa não são o que o agente disse.
    // A fala chega antes do fim (T33053): o [Ver mais] só com o `done`, quando o `said` já é a resposta inteira.
    const more = h.kind === "answer" && this.ended && !sameWords(plainOf(this.said), h.text);
    return { text: h.text, full: h.text, error: h.kind === "error", more, key: h.key, ...(h.links ? { links: h.links } : {}), ...(h.webOff ? { webOff: true } : {}) };
  }

  /** Quando o balão muda sozinho de novo: a resposta de antes, parada no canto, ou o que espera o aviso de limite; Infinity se nada muda. */
  nextWake(now: number): number {
    if (this.head?.kind === "notice" && now < this.noticeUntil) return this.noticeUntil;
    if (this.afterWarning && now < this.warnUntil) return this.warnUntil;
    if (this.held && !this.head && !this.ended && !this.dismissed && now < this.held.until) return this.held.until;
    return Infinity;
  }

  /** O próximo do balão; com o aviso de limite na tela, ele espera o tempo de leitura do aviso (T28584). */
  private put(head: Head | null, now: number): void {
    // Algo novo do pedido toma o lugar do "Não ouvi", e o que ele cobria já não volta.
    if (this.head?.kind === "notice") this.underNotice = null;
    if (this.head?.kind === "line" && now < this.warnUntil) this.afterWarning = { head };
    else this.head = head;
  }

  private line(text: string): Head {
    return { key: ++this.keys, text, kind: "line" };
  }

  /**
   * O balão do andamento com o passo de agora (T33177). Fica com o `key` do pedido: o passo troca o texto, e o balão não
   * sai e entra de novo. Depois da fala (T33053) ou do fim, o andamento não volta; fechado no clique, também não.
   */
  private showStep(now: number): void {
    if (this.dismissed || this.spoken || this.ended) return;
    // O passo novo do pedido também toma o lugar do "Não ouvi" (o `put` solta o que ele cobria).
    if (this.head && this.head.kind !== "step" && this.head.kind !== "line" && this.head.kind !== "notice") return;
    const text = this.progress.text(this.locale());
    if (!text) return;
    this.stepKey ||= ++this.keys;
    this.put({ key: this.stepKey, text, kind: "step" }, now);
  }

  /**
   * O balão da resposta: a fala do `cat_speak`, ou o começo da resposta final (o que veio depois da última ferramenta;
   * sem nada depois dela, o pedido inteiro), cortado para caber. Os links só no começo cortado, que é o texto do `done`.
   */
  private answer(base: number): Head | null {
    const web = this.webOff ? { webOff: true } : {};
    if (this.speech) {
      const text = summaryOf(this.speech, this.fits);
      return text ? { key: ++this.keys, text, kind: "answer", ...web } : null;
    }
    let raw = this.said.slice(base);
    if (!plainOf(raw).trim()) [raw, base] = [this.said, 0];
    const plain = plainOf(raw);
    const { text, from: lead } = summarize(plain, this.fits);
    if (!text) return this.webOff ? { key: ++this.keys, text: t("hub.refused.web"), kind: "answer", ...web } : null;
    // O texto cortado com "…" acaba antes delas: um rótulo cortado leva só o pedaço que aparece.
    const shown = text.endsWith("…") && !plain.slice(lead).startsWith(text) ? text.length - 1 : text.length;
    const links = this.saidLinks.length
      ? plainLinks(raw, this.saidLinks, base)
          .map((l) => ({ from: l.from - lead, to: Math.min(l.to - lead, shown), path: l.path }))
          .filter((l) => l.from >= 0 && l.from < shown)
      : [];
    return { key: ++this.keys, text, kind: "answer", ...(links.length ? { links } : {}), ...web };
  }

  private reset(id: string): void {
    this.request = id;
    this.head = null;
    this.last = null;
    this.underNotice = null;
    this.said = "";
    this.saidLinks = [];
    this.closedLen = 0;
    this.speech = "";
    this.spoken = null;
    this.progress = new AgentProgress();
    this.stepKey = 0;
    this.heardText = "";
    this.ended = false;
    this.dismissed = false;
    this.announced = null;
    this.outLine = null;
    this.webOff = false;
    this.afterWarning = null;
    this.warnUntil = 0;
  }

  private finish(id: string): void {
    this.ended = true;
    this.finished.add(id);
    if (this.finished.size > 64) this.finished.delete(this.finished.values().next().value!);
  }
}
