// O gato no overlay (spec #9810): quando um pedido ao agente começa e a pessoa não está vendo o gato do canto (o hub
// não está na frente, ou está escondido ou minimizado), o gato aparece no centro da tela, por cima de qualquer app,
// numa janela do helper. Este módulo decide quando: TypeScript puro, com o relógio de fora, testado no `bun test`.
//
// - **Nunca dois gatos:** quem decide é o app. Com o hub à vista, vale o gato do canto; com o overlay na tela, o hub
//   esconde o dele (`where(true)`).
// - **Os tempos do roteiro** (`docs/design/brand/kiwi-cat/estados/roteiro.md`, "Passagens, interrupções e overlay"): entra com o
//   `acordou` em 180 ms; o `pronto` dura 1100 ms e o gato sai em 160 ms; o `erro` fica ao menos 2200 ms e sai em
//   180 ms; o cancelamento sai em 120 ms, sem `pronto`; um pedido novo durante a saída volta do ponto em que estava.
// - **A troca entre o canto e o overlay** no meio de um pedido não repete a entrada: o gato aparece (ou some) já no
//   estado em que está, sem fade.
// - **Sem pedido, nada na tela:** o `repouso` e o `dormindo` não aparecem no overlay.
// - **A pílula do ditado tem a vez:** quem sabe se ela está na tela é o helper, que segura o gato até ela sair.
// - **A fala pelo Control termina com um balão** (spec #12938): a resposta do agente (o que ele disse depois da última
//   ferramenta), ou o erro em palavras. Os outros pedidos (uma rotina, por exemplo) não mostram texto por cima dos apps.
// - **O balão não troca frase sozinho** (spec #13378): vai a resposta inteira, de uma vez. A página mostra o começo e o
//   "ver mais"; aberto, o texto todo rola dentro do balão.
// - **Uma conversa contínua** (spec #13380): depois da resposta, o gato fica. Enquanto a pessoa está com o balão (aberto
//   ou com o mouse em cima: o `catOverlay.hold`), ele espera; clicar ou rolar (`catOverlay.touch`) recomeça a espera.
//   Depois de `idleAsk` sem nada, o balão pergunta "Precisa de mais alguma coisa?"; mais `askLeave`, e ele sai. O × do
//   balão ou da cabeça (`catOverlay.close`) fecha na hora. O Control com o gato na tela volta a ouvir dali, sem a
//   entrada e com o balão onde estava; só depois que ele sai, o Control começa de novo, com a entrada.

import { BUBBLE_ASK_LEAVE_MS, BUBBLE_IDLE_ASK_MS } from "../../ui/hub/bubble-clock.ts";
import { readingMs } from "../../ui/hub/bubble-state.ts";
import { CAT_LIMIT_CODE, CatActivity, type CatState } from "../../ui/hub/cat-state.ts";
import { limitBubble } from "../../ui/settings/usageText.ts";
import { type Locale, translate } from "../shared/i18n/index.ts";
import { mainLocale } from "./locale.ts";
import { AgentProgress, isWebRefusal, refusalText } from "../shared/agent-progress.ts";
import { shortcutLabel } from "../shared/shortcuts.ts";
import { ptCatOverlay } from "../shared/i18n/catoverlay.pt.ts";
import type { Command } from "../shared/ipc.ts";
import { CAT_SIZE, type CatPosition, DEFAULT_CAT_POSITION } from "../shared/kiwicat-place.ts";
import type { AgentSpeechUi, AgentStatus, AgentTurnEvent, AgentVoiceUi, AppSettings, BubbleLink } from "../shared/ui-contract.ts";
import { turnInCorner } from "../shared/ui-contract.ts";

/** Os tempos do roteiro, em ms. */
export const OVERLAY_TIMES = {
  enter: 180,
  pronto: 1100,
  prontoExit: 160,
  erro: 2200,
  erroExit: 180,
  cancelExit: 120,
  /**
   * Sem interação depois da resposta, quanto o gato espera antes de perguntar se precisa de mais algo (spec #13380). O
   * relógio é o mesmo do balão do Hub (spec #32534, `bubble-clock.ts`).
   */
  idleAsk: BUBBLE_IDLE_ASK_MS,
  /** Depois da pergunta, sem resposta, quanto ele ainda fica antes de sair. */
  askLeave: BUBBLE_ASK_LEAVE_MS,
} as const;

/**
 * O texto do agente sem a marcação (spec #12938): texto corrido, sem `#` de título, `**`, crases, `[texto](link)` nem
 * `>` de citação. Um título vira uma frase; os itens de lista ficam com "•". Desde o spec #17679, o balão recebe o
 * markdown (a página monta os elementos e tira os símbolos do fechado); isto só diz se sobra algo para mostrar.
 */
export function plainBubbleText(markdown: string): string {
  const parts: string[] = [];
  for (const raw of markdown.split("\n")) {
    if (/^\s*(```|~~~)/.test(raw)) continue;
    let line = raw.trim().replace(/^>\s?/, "");
    const heading = /^#{1,6}\s+/.test(line);
    line = line
      .replace(/^#{1,6}\s+/, "")
      // Um título colado no meio da linha ("…: # Prazo"); um "#12" (sem espaço) fica.
      .replace(/(^|\s)#{1,6}\s+(?=\S)/g, "$1")
      .replace(/^[-*+]\s+/, "• ")
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/<(https?:\/\/[^>\s]+)>/g, "$1")
      .replace(/(\*\*|__|~~)(.+?)\1/g, "$2")
      .replace(/`([^`]+)`/g, "$1")
      .trim();
    if (!line) continue;
    parts.push(heading && !/[.!?:;…]$/.test(line) ? `${line}.` : line);
  }
  return parts.join(" ");
}

/** Os links que caem inteiros no trecho `text`, que começa em `start` da resposta, com as posições do trecho. */
export function shiftLinks(links: readonly BubbleLink[] | undefined, start: number, text: string): BubbleLink[] {
  if (!links?.length || start < 0) return [];
  return links
    .map((l) => ({ ...l, from: l.from - start, to: l.to - start }))
    .filter((l) => l.from >= 0 && l.to <= text.length && text.slice(l.from, l.to) === l.text);
}

/** A pergunta antes de sair (spec #13380). A página a mostra na língua do app (T29351); esta é a do catálogo em pt. */
export const ASK_LINE = ptCatOverlay["catOverlay.ask"];

/** O "Não ouvi" (spec #32534, Cena 4), com o atalho dos Ajustes como a tela o mostra ("Control", "⌥ Espaço"). */
export const notHeardLine = (shortcut: string, locale: Locale = mainLocale.get()) =>
  translate(locale, "catOverlay.notHeard", { key: shortcutLabel(shortcut, locale) });

/** O balão do erro: o que a pessoa lê quando a fala não virou resposta, na língua do app (T29351). */
export const voiceErrorLine = (message: string, locale: Locale = mainLocale.get()) =>
  translate(locale, "catOverlay.voiceError", { message: message.trim() || translate(locale, "catOverlay.unknownError") });

/** O que o app manda ao helper (os comandos `catOverlay.*` do IPC). */
export type CatOverlayCommand =
  | { type: "catOverlay.load" }
  | { type: "catOverlay.show"; estado: CatState; fadeMs: number }
  | { type: "catOverlay.state"; estado: CatState }
  | { type: "catOverlay.hide"; fadeMs: number }
  | { type: "catOverlay.unload" }
  | { type: "catOverlay.color"; cor: string }
  | { type: "catOverlay.place"; posicao: CatPosition; escala: number }
  /** `links` (spec #17683): as notas e os arquivos citados, nas posições de `text` (não da resposta inteira). */
  // `summary` (spec #27881, T28010): de onde a página tira o resumo do fechado (a fala do `cat_speak` ou a resposta
  // final), quando não é o `text` inteiro do aberto. `progress` (T33177): o andamento, com o [Parar]; `heard`, a fala.
  // `web` (spec #104, T235): "off", a resposta leva o [Ligar a pesquisa na web]; "on", ela foi ligada no botão.
  | { type: "catOverlay.bubble"; text: string | null; error?: boolean; ask?: boolean; links?: BubbleLink[]; summary?: string; progress?: boolean; heard?: string; web?: "off" | "on" }
  /** A voz do gato (T26829): o nível do que ela tocou, de 0 a 1; `null` quando para. */
  | { type: "catOverlay.fala"; nivel: number | null };

export interface CatOverlayHost {
  /** Manda um comando ao helper. */
  send(command: CatOverlayCommand): void;
  /** Avisa as janelas se o gato está no overlay (o hub esconde o do canto). */
  where(overlay: boolean): void;
  /** Cancela o pedido em andamento (o `agent.cancel`): o [Parar] e o fechar durante o trabalho (spec #32534, T33177). */
  cancel?(): void;
  /** Liga o "Pesquisar na web" (o `agent.configure {webSearch: true}`): o botão do balão (spec #104, T235). */
  webOn?(): Promise<unknown>;
}

export interface CatOverlayClock {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

const realClock: CatOverlayClock = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

type Phase =
  /** Sem pedido, ou o overlay desligado: nada na tela. */
  | "idle"
  /** Um pedido em andamento, com o gato no overlay. */
  | "shown"
  /** O pedido acabou; o gato fica o tempo do estado final e depois sai. */
  | "lingering"
  /** Um pedido em andamento, mas com o hub à vista: o gato é o do canto. */
  | "corner";

export class CatOverlay {
  private activity = new CatActivity(false);
  private phase: Phase = "idle";
  private enabled = false;
  private hubInView = false;
  private timer: unknown = null;
  /** O helper carregou a página (o overlay e o agente ligados). */
  private loaded = false;
  /** A paleta (o id, spec #14963), da escolha em Ajustes › Agente. */
  private cor: string | null = null;
  /** A posição e o tamanho (spec #12949): vão antes do `load`, como a cor. */
  private posicao: CatPosition = DEFAULT_CAT_POSITION;
  private escala: number = CAT_SIZE.default;
  private overlayShown = false;
  /** A voz do gato tocando (T26829). */
  private speaking = false;
  /** A espera sem balão (`linger`): com a voz tocando, ela só começa quando a voz para. */
  private lingerTimes: { stay: number; exit: number } | null = null;
  /** O balão está no overlay (spec #12938). */
  private bubbleShown = false;
  /** O texto que está no balão agora: volta a ele depois de uma recarga (revisão do #522). */
  private bubbleNow: { text: string; error: boolean; links?: BubbleLink[]; summary?: string; progress?: true; heard?: string; web?: "off" | "on" } | null = null;
  /** A pessoa está com o balão (spec #13378): aberto ou com o mouse em cima. */
  private held = false;
  /** Quando o gato sai, depois do balão: o tempo de `exit` do roteiro. */
  private bubbleExit = 0;
  /** O balão está com a pergunta "Precisa de mais alguma coisa?" (spec #13380). */
  private asking = false;
  /**
   * O balão de agora é um aviso curto (o "Não ouvi", spec #32534): o gato sai no `stay` dele, sem a espera da resposta,
   * e o mouse que sai do balão volta a esse `stay`.
   */
  private notice: { stay: number; exit: number } | null = null;
  /**
   * Os pedidos que vieram da fala pelo Control, pelo id do `asked` (um pedido que começou enquanto a pessoa segurava o
   * Control, como uma rotina, não entra). Cada um sai no `done` ou no `error` dele.
   */
  private readonly voiceRequests = new Set<string>();
  /**
   * O pedido escrito no campo da ilha (spec #1957, T2441): a pessoa olha para a ilha, então ele aparece (na ilha, que o
   * helper põe no lugar da janela do gato) mesmo com o hub à vista. `islandNext` marca o próximo `started`.
   */
  private islandNext = false;
  private islandTurn: string | null = null;
  /** O pedido em andamento: tudo o que o agente disse, e até onde antes da última ferramenta. */
  private turnId: string | null = null;
  private said = "";
  private closedLen = 0;
  private usedTool = false;
  /** A fala do `cat_speak` neste pedido (spec #27881): o resumo do balão fechado. */
  private speechText = "";
  /** A web estava desligada neste pedido (spec #104, T235): o agente a pediu, ou ela foi recusada. */
  private webOff = false;
  /** O pedido acabou (o `done` ou o `error` dele): o andamento não volta, e o fechar volta a só fechar. */
  private turnEnded = true;
  /**
   * O andamento do pedido (spec #32534, Cena 2, T33177): o passo atual, como no Hub. Nunca o nome de uma nota: só a conta.
   */
  private readonly progress = new AgentProgress();
  /** O que a pessoa falou (o `asked` com o texto, "Mostrar o que eu falei"): a linha de cima do andamento. */
  private heard: { id: string; text: string } | null = null;
  /**
   * O aviso de limite de uso na tela (T29063, como o hub desde o #370): até ele acabar o tempo de leitura (`readingMs`),
   * a resposta espera em `afterWarning`. O erro não espera.
   */
  private warnTimer: unknown = null;
  private afterWarning: (() => void) | null = null;
  /** O limite acabado (`limit` `out`): a frase com a hora de volta, que troca a mensagem do erro `E_AGENT_LIMIT`. */
  private outLine: string | null = null;

  constructor(
    private readonly host: CatOverlayHost,
    private readonly clock: CatOverlayClock = realClock,
  ) {}

  /** O estado do gato agora (para os testes e para o diagnóstico). */
  get state(): CatState {
    return this.activity.state;
  }

  get visible(): boolean {
    return this.overlayShown;
  }

  /** O agente e o "Mostrar o Kiwi por cima dos outros apps" ligados: o Kiwi da ilha pode responder. */
  get on(): boolean {
    return this.enabled;
  }

  /**
   * O próximo pedido vem do campo da ilha (T2441), ou não vem mais (`false`: o pedido falhou antes de começar). Ele
   * termina com o balão, como o da fala, e aparece mesmo com o hub à vista.
   */
  fromIsland(next = true): void {
    this.islandNext = next;
  }

  private get islandShowing(): boolean {
    return this.islandTurn !== null && this.islandTurn === this.turnId;
  }

  /**
   * O agente ligado e o interruptor "Mostrar o Kiwi Cat por cima dos outros apps". Ligado, o helper carrega a página
   * (pronta e pausada, para a entrada ser rápida); desligado, solta a página e o desenho.
   */
  configure(enabled: boolean): void {
    if (enabled === this.enabled) return;
    this.enabled = enabled;
    if (enabled) {
      this.load();
      return;
    }
    this.hideNow(0);
    this.phase = "idle";
    if (this.loaded) {
      this.loaded = false;
      this.host.send({ type: "catOverlay.unload" });
    }
  }

  /** O hub (o gato do canto) está à vista: na frente, aberto e não minimizado. */
  setHubInView(inView: boolean): void {
    if (inView === this.hubInView) return;
    this.hubInView = inView;
    if (!this.enabled) return;
    // O pedido da ilha fica na ilha: o hub que aparece não o leva para o canto.
    if (inView && this.islandShowing && this.phase !== "corner") return;
    if (inView) {
      // A pessoa voltou ao Kiwi: o gato do canto assume, no mesmo estado, sem fade nem a saída do roteiro.
      if (this.phase === "shown") {
        this.hideNow(0);
        this.phase = "corner";
      } else if (this.phase === "lingering") {
        this.hideNow(0);
        this.phase = "idle";
      }
      return;
    }
    // A pessoa saiu do Kiwi no meio de um pedido: o gato aparece no overlay já no estado em que está.
    if (this.phase === "corner") this.show(this.activity.state, 0);
  }

  /** Um evento do agente (`agent.turn`). */
  turn(e: AgentTurnEvent): void {
    // O pedido da barra do Calendário mostra a resposta só nela (T35285): o gato da área de trabalho não o segue.
    if (!turnInCorner(e)) return;
    const stepped = this.track(e);
    this.react(e);
    // O passo mudou (T33177): o balão do andamento troca o texto, no mesmo lugar.
    if (stepped) this.showProgress();
  }

  private react(e: AgentTurnEvent): void {
    if (e.type === "started") {
      this.islandTurn = this.islandNext ? e.id : null;
      this.islandNext = false;
    }
    const voice = this.voiceRequests.has(e.id);
    if (e.type === "done" || e.type === "error") this.voiceRequests.delete(e.id);
    const before = this.activity.state;
    const state = this.activity.event(e);
    if (!this.enabled) {
      this.phase = "idle";
      return;
    }
    if (e.type === "limit") return this.limit(e);
    if (e.type === "permission") return this.refused(e, voice);
    if (e.type === "speech") return this.spoke(voice);
    if (e.type === "started" && state === "acordou") {
      this.cancelTimer();
      if (this.hubInView && this.islandTurn !== e.id) {
        this.phase = "corner";
        return;
      }
      // Durante a saída de um pedido anterior, volta do ponto em que estava (o helper anima a partir da opacidade de
      // agora): sem piscar.
      this.show("acordou", OVERLAY_TIMES.enter);
      return;
    }
    if (state === before) return;
    if (this.phase === "corner") {
      if (e.type === "done" || e.type === "error") this.phase = "idle";
      return;
    }
    if (this.phase !== "shown") return;
    if (e.type === "done" && state === "repouso") {
      // Cancelado (ou outro motivo que não `end_turn`): sai já, sem `pronto`.
      this.phase = "idle";
      this.hideNow(OVERLAY_TIMES.cancelExit);
      return;
    }
    this.host.send({ type: "catOverlay.state", estado: state });
    if (voice && e.type === "done" && state === "pronto") {
      const a = this.answerOf(e.text, e.links);
      const web = this.webOff;
      const answer = () => this.speak(a.text, false, OVERLAY_TIMES.pronto, OVERLAY_TIMES.prontoExit, a.links, a.summary, web);
      // O aviso de limite ainda no tempo de leitura: a resposta entra quando ele acaba.
      if (this.warnTimer !== null) this.afterWarning = answer;
      else answer();
    }
    else if (voice && e.type === "error") {
      this.cancelWarning();
      const line = e.code === CAT_LIMIT_CODE && this.outLine ? this.outLine : voiceErrorLine(e.message);
      this.speak(line, true, OVERLAY_TIMES.erro, OVERLAY_TIMES.erroExit);
    }
    // O limite acabado sai no balão em qualquer pedido, como no hub (T29063): sem ele, o gato some com cara de erro.
    // Sem a fala não há conversa: nada de "Precisa de mais alguma coisa?", o gato fica o tempo de ler e sai.
    else if (e.type === "error" && e.code === CAT_LIMIT_CODE && this.outLine) {
      this.cancelWarning();
      this.bubbleShown = true;
      this.asking = false;
      this.bubbleNow = { text: this.outLine, error: true };
      this.host.send({ type: "catOverlay.bubble", ...this.bubbleNow });
      this.linger(Math.max(OVERLAY_TIMES.erro, readingMs(this.outLine)), OVERLAY_TIMES.erroExit);
    }
    else if (state === "pronto") {
      const leave = () => this.linger(OVERLAY_TIMES.pronto, OVERLAY_TIMES.prontoExit);
      if (this.warnTimer !== null) this.afterWarning = leave;
      else leave();
    }
    else if (state === "erro") {
      this.cancelWarning();
      this.linger(OVERLAY_TIMES.erro, OVERLAY_TIMES.erroExit);
    }
  }

  /**
   * O limite de uso (spec #11084, T29063): como no balão do hub. O aviso entra no balão enquanto o agente trabalha e
   * fica pelo menos o tempo de leitura; o limite acabado guarda a hora de volta para o erro que vem em seguida. Vale
   * para qualquer pedido com o gato no overlay, não só a fala: é da conta da pessoa, não uma resposta (spec #12938).
   */
  private limit(e: Extract<AgentTurnEvent, { type: "limit" }>): void {
    if (e.id !== this.turnId) return;
    const line = limitBubble(e.status, e.percent, e.resetsAt, Date.now(), mainLocale.get());
    if (e.status === "out") {
      this.outLine = line;
      return;
    }
    if (this.phase !== "shown") return;
    this.warnLine(line);
  }

  /**
   * A recusa de uma ferramenta (spec #104, L15): no pedido por voz, uma linha curta no balão, sem o nome cru, que fica o
   * tempo de leitura como o aviso de limite. A da web também põe o botão de ligar na resposta (o `webOff`, no `track`).
   */
  private refused(e: Extract<AgentTurnEvent, { type: "permission" }>, voice: boolean): void {
    if (e.id !== this.turnId || !voice || this.phase !== "shown" || this.speechText) return;
    this.warnLine(refusalText(e.tool, mainLocale.get()));
  }

  /** Uma linha que fica o tempo de leitura (o aviso de limite, a recusa): o que vem depois espera por ela. */
  private warnLine(line: string): void {
    this.bubbleShown = true;
    this.asking = false;
    this.bubbleNow = { text: line, error: false };
    this.host.send({ type: "catOverlay.bubble", ...this.bubbleNow });
    this.cancelWarning();
    this.warnTimer = this.clock.setTimeout(() => {
      this.warnTimer = null;
      const next = this.afterWarning;
      this.afterWarning = null;
      // Sem resposta nem fala esperando, o aviso dá lugar ao andamento de agora (T33177).
      if (next) next();
      else this.showProgress();
    }, readingMs(line));
  }

  /**
   * A fala (T33053, Cena 1): o balão nasce com ela, no mesmo instante do 1º pedaço da voz (e sem a voz também), com o
   * texto da fala. O `done` manda a resposta inteira com a fala de resumo: a página mantém o texto de cima e só põe o
   * "Ver mais". Como a resposta, só no pedido feito por voz.
   */
  private spoke(voice: boolean): void {
    if (!voice || this.phase !== "shown" || !this.speechText) return;
    const show = () => {
      if (this.phase !== "shown") return;
      this.bubbleShown = true;
      this.asking = false;
      this.bubbleNow = { text: this.speechText, error: false };
      this.host.send({ type: "catOverlay.bubble", ...this.bubbleNow });
    };
    // O aviso de limite ainda no tempo de leitura: a fala entra quando ele acaba.
    if (this.warnTimer !== null) this.afterWarning = show;
    else show();
  }

  /**
   * O andamento (spec #32534, Cena 2, T33177): enquanto o agente trabalha num pedido por voz, o balão diz o passo de
   * agora, com o [Parar] e, em cima, o que a pessoa falou. Sai com a fala, a resposta, o erro ou o cancelamento; o aviso
   * de limite fica o tempo de leitura dele, e o passo entra depois.
   */
  private showProgress(): void {
    const id = this.turnId;
    if (!this.enabled || this.phase !== "shown" || !id || this.turnEnded || this.speechText || !this.voiceRequests.has(id)) return;
    if (this.warnTimer !== null) return;
    const text = this.progress.text(mainLocale.get());
    if (!text) return;
    const heard = this.heard?.id === id ? this.heard.text : undefined;
    if (this.bubbleShown && this.bubbleNow?.progress && this.bubbleNow.text === text && this.bubbleNow.heard === heard) return;
    this.bubbleShown = true;
    this.asking = false;
    this.bubbleNow = { text, error: false, progress: true, ...(heard ? { heard } : {}) };
    this.host.send({ type: "catOverlay.bubble", ...this.bubbleNow });
  }

  /** O aviso de limite sai do caminho: a resposta que esperava por ele não entra mais. */
  private cancelWarning(): void {
    this.afterWarning = null;
    if (this.warnTimer === null) return;
    this.clock.clearTimeout(this.warnTimer);
    this.warnTimer = null;
  }

  /**
   * O que o agente disse no pedido, para o balão da resposta (o `done` traz o texto inteiro). Devolve se o passo do
   * andamento mudou (T33177).
   */
  private track(e: AgentTurnEvent): boolean {
    if (e.type === "started") {
      this.turnId = e.id;
      this.said = "";
      this.closedLen = 0;
      this.usedTool = false;
      this.speechText = "";
      this.webOff = false;
      this.outLine = null;
      this.turnEnded = false;
      if (this.heard?.id !== e.id) this.heard = null;
      this.progress.event(e);
      this.cancelWarning();
      return false;
    }
    if (e.id !== this.turnId) return false;
    if (e.type === "done" || e.type === "error") this.turnEnded = true;
    if (e.type === "webOff" || (e.type === "permission" && isWebRefusal(e.tool))) this.webOff = true;
    const stepped = this.progress.event(e);
    this.trackSaid(e);
    return stepped;
  }

  private trackSaid(e: AgentTurnEvent): void {
    if (e.type === "text") this.said += e.text;
    else if (e.type === "speech") this.speechText = e.text.trim();
    else if (e.type === "status" && e.status === "running") {
      this.closedLen = this.said.length;
      this.usedTool = true;
    }
  }

  /**
   * A resposta final: o que veio depois da última ferramenta; sem texto, o que ele fez. Vai o markdown (spec #17679): a
   * página do overlay monta a tabela, os títulos e as listas no aberto, e o fechado sai sem os símbolos.
   */
  private answerOf(full: string, links?: readonly BubbleLink[]): { text: string; links?: BubbleLink[]; summary?: string } {
    const fromFull = !!full && full.startsWith(this.said.slice(0, this.closedLen));
    const said = fromFull ? full : this.said;
    const tail = said.slice(this.closedLen).trim();
    // O balão único (spec #27881, T28010): o aberto tem a resposta inteira, com o que veio entre as ferramentas; o
    // fechado, o resumo, que sai da fala do `cat_speak` ou da resposta final (a página corta em frase).
    const text = plainBubbleText(said) ? said.trim() : "";
    if (!text) return this.speechText ? { text: this.speechText } : { text: mainLocale.t(this.usedTool ? "catOverlay.didIt" : "catOverlay.ready") };
    const summary = this.speechText || (plainBubbleText(tail) ? tail : text);
    // Sem a resposta inteira (o `done` veio diferente do que foi falado), as posições não valem: vai sem links.
    const shown = fromFull ? shiftLinks(links, said.length - said.trimStart().length, text) : [];
    return { text, ...(shown.length ? { links: shown } : {}), ...(summary !== text ? { summary } : {}) };
  }

  /** Um aviso curto no balão: fica `stay` (o mouse em cima segura) e o gato sai, sem a espera da resposta. */
  private shortNotice(text: string, stay: number, exit: number): void {
    this.bubbleShown = true;
    this.asking = false;
    this.bubbleNow = { text, error: false };
    this.bubbleExit = exit;
    this.notice = { stay, exit };
    this.host.send({ type: "catOverlay.bubble", ...this.bubbleNow });
    if (this.held) {
      this.phase = "lingering";
      this.cancelTimer();
    } else this.linger(stay, exit);
  }

  /**
   * O balão (spec #12938, #13378, #13380): a resposta inteira, de uma vez, sem troca de frase por tempo. O gato fica: a
   * espera (`idleAsk`, a pergunta e `askLeave`) começa agora, e a pessoa com o balão (`hold`) a segura. Um pedido novo, o
   * hub à vista, o fechar ou o overlay desligado tiram o balão.
   */
  private speak(text: string, error: boolean, stay: number, exit: number, links?: BubbleLink[], summary?: string, webOff = false): void {
    this.notice = null;
    if (!text) return this.linger(stay, exit);
    this.phase = "lingering";
    this.cancelTimer();
    this.bubbleShown = true;
    this.asking = false;
    this.bubbleNow = { text, error, ...(links?.length ? { links } : {}), ...(summary ? { summary } : {}), ...(webOff ? { web: "off" as const } : {}) };
    this.bubbleExit = exit;
    this.host.send({ type: "catOverlay.bubble", ...this.bubbleNow });
    this.waitIdle();
  }

  /** A espera depois da resposta: `idleAsk` até a pergunta, `askLeave` até sair. Com a pessoa no balão, nada corre. */
  private waitIdle(): void {
    this.cancelTimer();
    // Falando (T26829), a espera só começa quando a voz para.
    if (this.held || this.speaking || this.phase !== "lingering" || !this.bubbleShown) return;
    this.timer = this.clock.setTimeout(() => {
      this.timer = null;
      if (this.phase !== "lingering" || !this.bubbleNow) return;
      this.setAsking(true);
      this.timer = this.clock.setTimeout(() => {
        this.timer = null;
        if (this.phase !== "lingering") return;
        this.phase = "idle";
        this.hideNow(this.bubbleExit);
      }, OVERLAY_TIMES.askLeave);
    }, OVERLAY_TIMES.idleAsk);
  }

  /** A pergunta entra ou sai do balão, com a resposta onde estava. */
  private setAsking(on: boolean): void {
    if (on === this.asking || !this.bubbleNow) return;
    this.asking = on;
    this.host.send({ type: "catOverlay.bubble", ...this.bubbleNow, ...(on ? { ask: true } : {}) });
  }

  /**
   * A pessoa pegou o balão ou soltou (spec #13378, o `catOverlay.hold` do helper): aberto no "ver mais" ou com o mouse
   * em cima, o gato espera. A pergunta fica enquanto ela lê: desde o balão no mouse (spec #32534), é o mouse que a
   * mostra. Solto, a pergunta sai e a espera recomeça do zero.
   */
  hold(held: boolean): void {
    if (held === this.held) return;
    this.held = held;
    if (this.phase !== "lingering" || !this.bubbleShown) return;
    if (held) this.cancelTimer();
    else {
      this.setAsking(false);
      if (this.notice) this.linger(this.notice.stay, this.notice.exit);
      else this.waitIdle();
    }
  }

  /** Clicou ou rolou no balão (spec #13380, o `catOverlay.touch`): conta como interação, e a espera recomeça. */
  touch(): void {
    if (this.phase !== "lingering" || !this.bubbleShown) return;
    this.setAsking(false);
    this.waitIdle();
  }

  /**
   * O [Ligar a pesquisa na web] do balão (spec #104, T235, o `catOverlay.webOn` do helper): só no balão que mostra o
   * botão. Liga o "Pesquisar na web" e troca o botão pela frase "ligada, peça de novo", no mesmo balão.
   */
  turnOnWeb(): void {
    if (this.phase !== "lingering" || !this.bubbleShown || this.bubbleNow?.web !== "off" || !this.host.webOn) return;
    const shown = this.bubbleNow;
    this.touch();
    void this.host.webOn().then(
      () => {
        if (this.bubbleNow !== shown || !this.bubbleShown) return;
        this.bubbleNow = { ...shown, web: "on" };
        this.host.send({ type: "catOverlay.bubble", ...this.bubbleNow, ...(this.asking ? { ask: true } : {}) });
      },
      () => {},
    );
  }

  /**
   * O link de um caminho que o balão de agora mostra (spec #17683): só o que veio nos `links` dele. Um `kiwi-file:` que
   * a resposta escreveu sozinha, ou de um balão que já saiu, não abre.
   */
  shownPath(path: string): boolean {
    return this.phase === "lingering" && this.bubbleShown && !!this.bubbleNow?.links?.some((l) => l.path === path);
  }

  /**
   * A voz do gato (T26829): o nível vai à página, e o gato fica no `falando` com a boca nele; `null` (o fim, o corte, o
   * erro) volta ao estado de antes. Enquanto ela toca, o gato não sai do overlay: a espera da resposta recomeça no fim.
   */
  speech(e: AgentSpeechUi): void {
    if (!this.enabled) return;
    const nivel = typeof e.nivel === "number" && Number.isFinite(e.nivel) ? Math.max(0, Math.min(1, e.nivel)) : null;
    if (nivel === null) {
      if (!this.speaking) return;
      this.speaking = false;
      if (this.overlayShown) this.host.send({ type: "catOverlay.fala", nivel: null });
      if (this.phase === "lingering" && this.bubbleShown) this.waitIdle();
      else if (this.phase === "lingering" && this.lingerTimes) this.linger(this.lingerTimes.stay, this.lingerTimes.exit);
      return;
    }
    if (!this.speaking) {
      this.speaking = true;
      if (this.phase === "lingering") this.cancelTimer();
    }
    if (this.overlayShown) this.host.send({ type: "catOverlay.fala", nivel: Math.round(nivel * 1000) / 1000 });
  }

  /**
   * O fechar (spec #13380, o `catOverlay.close`: o Esc, o clique fora, o clique no gato; o × saiu, T4429): o gato sai na hora. Com o pedido em andamento
   * (spec #32534, T33177), ele e o [Parar] cancelam o pedido: o `done` cancelado tira o gato pela saída de cancelamento.
   */
  close(): void {
    if (!this.overlayShown || this.phase === "corner") return;
    if (this.phase === "shown" && this.turnId && !this.turnEnded && this.host.cancel) {
      this.host.cancel();
      return;
    }
    this.phase = "idle";
    this.hideNow(OVERLAY_TIMES.prontoExit);
  }

  /**
   * A fala pelo Control (spec #9876): sem pedido em andamento, o gato entra pelo `acordou` e fica no `ouvindo` (as ondas
   * o helper manda direto à página, do próprio mic). O pedido que começa daqui vai ao `thinking` sem repetir a entrada;
   * cancelada ou vazia, o gato sai pela saída de cancelamento, sem `pronto`.
   */
  voice(v: AgentVoiceUi): void {
    if (!this.enabled) return;
    const before = this.activity.state;
    if (v.phase === "listening") {
      if (this.activity.attend(true) === before) return;
      this.cancelTimer();
      if (this.hubInView) {
        this.phase = "corner";
        return;
      }
      // A conversa continua (spec #13380): com o gato na tela, ele volta a ouvir dali, sem a entrada, e o balão fica onde
      // estava (sem a pergunta) até a resposta nova.
      if (this.overlayShown && (this.phase === "lingering" || this.phase === "shown")) {
        this.phase = "shown";
        this.setAsking(false);
        // O "Não ouvi" já disse o que tinha a dizer: a fala nova o tira, em vez de ele ficar até a resposta.
        if (this.notice) {
          this.notice = null;
          this.bubbleShown = false;
          this.bubbleNow = null;
          this.held = false;
          this.host.send({ type: "catOverlay.bubble", text: null });
        }
        this.host.send({ type: "catOverlay.state", estado: "ouvindo" });
        return;
      }
      this.show("acordou", OVERLAY_TIMES.enter);
      this.host.send({ type: "catOverlay.state", estado: "ouvindo" });
    } else if (v.phase === "asked") {
      // O id do pedido marca a fala: só ele termina com o balão.
      this.voiceRequests.add(v.id);
      // O que a pessoa falou (T33177), se veio: a linha de cima do andamento, que já começa em "Pensando".
      const said = v.text?.trim();
      if (said) this.heard = { id: v.id, text: `“${said}”` };
      // Se o pedido já começou, só sai da atenção: o `sent()` ficaria marcado, e o próximo pedido pularia o `acordou`
      // (e nem apareceria no overlay).
      if (this.turnId === v.id) {
        this.activity.attend(false);
        this.progress.begin();
        this.showProgress();
      } else this.activity.sent();
    } else if (v.phase === "idle") {
      if (this.activity.attend(false) === before) return;
      if (this.phase === "corner") this.phase = "idle";
      if (this.phase !== "shown") return;
      if (v.notHeard) {
        // A fala curta ou vazia (spec #32534, Cena 4): o gato fica confuso e diz como tentar de novo, e sai no tempo do
        // erro. Um balão de antes (a conversa) dá lugar a este.
        this.host.send({ type: "catOverlay.state", estado: "erro" });
        this.shortNotice(notHeardLine(v.notHeard.shortcut), OVERLAY_TIMES.erro, OVERLAY_TIMES.erroExit);
        return;
      }
      if (v.error) {
        // O pedido não saiu: o gato diz por quê antes de sair (spec #12938).
        this.host.send({ type: "catOverlay.state", estado: "erro" });
        this.speak(voiceErrorLine(v.error), true, OVERLAY_TIMES.erro, OVERLAY_TIMES.erroExit);
        return;
      }
      // A fala cancelada no meio de uma conversa: o balão de antes continua, e a espera recomeça (spec #13380).
      if (this.bubbleShown && this.bubbleNow) {
        this.phase = "lingering";
        this.host.send({ type: "catOverlay.state", estado: this.activity.state });
        this.waitIdle();
        return;
      }
      this.phase = "idle";
      this.hideNow(OVERLAY_TIMES.cancelExit);
    }
  }

  /**
   * O helper (re)começou: a página e a janela dele sumiram. Carrega de novo e, com o gato na tela, volta no mesmo
   * estado, sem a entrada.
   */
  helperReady(): void {
    if (!this.loaded) return;
    this.load();
    if (this.overlayShown) this.host.send({ type: "catOverlay.show", estado: this.activity.state, fadeMs: 0 });
  }

  /** Solta tudo (o app saindo). */
  dispose(): void {
    this.cancelTimer();
    this.configure(false);
  }

  /**
   * A paleta do gato (o id, spec #14963). Com a página carregada, ela troca na hora, mesmo com o gato na tela; senão,
   * fica para o próximo `load`.
   */
  setColor(cor: string): void {
    if (cor === this.cor) return;
    this.cor = cor;
    if (this.loaded) this.host.send({ type: "catOverlay.color", cor });
  }

  /**
   * A posição e o tamanho do gato (spec #12949). O tamanho muda a janela e a página: com ela carregada, carrega de novo
   * e, com o gato na tela, ele volta no mesmo estado, já no lugar novo.
   */
  setPlace(posicao: CatPosition, escala: number): void {
    if (posicao === this.posicao && escala === this.escala) return;
    this.posicao = posicao;
    this.escala = escala;
    if (!this.loaded) return;
    this.load();
    if (!this.overlayShown) return;
    this.host.send({ type: "catOverlay.show", estado: this.activity.state, fadeMs: 0 });
    // A recarga zera o balão no helper: o trecho que estava nele volta (revisão do #522).
    if (this.bubbleShown && this.bubbleNow) this.host.send({ type: "catOverlay.bubble", ...this.bubbleNow });
  }

  /** A cor, a posição e o tamanho vão antes do `load`: o helper os passa à página que ele abre. */
  private load(): void {
    this.loaded = true;
    if (this.cor) this.host.send({ type: "catOverlay.color", cor: this.cor });
    this.host.send({ type: "catOverlay.place", posicao: this.posicao, escala: this.escala });
    this.host.send({ type: "catOverlay.load" });
  }

  private show(estado: CatState, fadeMs: number): void {
    if (this.bubbleShown) {
      this.bubbleShown = false;
      this.host.send({ type: "catOverlay.bubble", text: null });
    }
    // Sem balão, o helper solta o `hold` sem avisar.
    this.held = false;
    this.asking = false;
    this.notice = null;
    this.phase = "shown";
    this.overlayShown = true;
    this.host.where(true);
    this.host.send({ type: "catOverlay.show", estado, fadeMs });
  }

  private linger(stay: number, exit: number): void {
    this.phase = "lingering";
    this.cancelTimer();
    this.lingerTimes = { stay, exit };
    // A voz tocando segura o gato (T26829): a espera começa inteira quando ela para (o `speech(null)`).
    if (this.speaking) return;
    this.timer = this.clock.setTimeout(() => {
      this.timer = null;
      if (this.phase !== "lingering") return;
      this.phase = "idle";
      this.hideNow(exit);
    }, stay);
  }

  private hideNow(fadeMs: number): void {
    this.cancelTimer();
    this.cancelWarning();
    if (!this.overlayShown) return;
    this.overlayShown = false;
    // O helper tira o balão junto com o gato (e solta o `hold` sem avisar).
    this.bubbleShown = false;
    this.held = false;
    this.asking = false;
    this.notice = null;
    this.host.send({ type: "catOverlay.hide", fadeMs });
    this.host.where(false);
  }

  private cancelTimer(): void {
    if (this.timer === null) return;
    this.clock.clearTimeout(this.timer);
    this.timer = null;
  }
}

/** O que o app (e o headless) ligam ao controlador. */
export interface CatOverlayWiring {
  agent: {
    status(): Promise<AgentStatus>;
    onStatus(fn: (s: AgentStatus) => void): () => void;
    onTurn(fn: (e: AgentTurnEvent) => void): () => void;
    /** O [Parar] e o fechar durante o pedido (T33177). */
    cancel?(): Promise<unknown>;
    /** O [Ligar a pesquisa na web] do balão (spec #104, T235). */
    configure?(o: { webSearch: boolean }): Promise<unknown>;
  };
  settings: { load(): Promise<AppSettings> };
  /** O helper; sem ele (`--no-helper`), o controlador roda e nada sai. */
  helper?: {
    send(command: Command): Promise<{ ok: boolean; error?: string }>;
    onReady(fn: () => void): () => void;
    /** A pessoa pegou o balão ou soltou (spec #13378, o evento `catOverlay.hold`). */
    onHold?(fn: (held: boolean) => void): () => void;
    /** Clicou ou rolou no balão, ou o fechou (spec #13380: os eventos `catOverlay.touch` e `catOverlay.close`). */
    onTouch?(fn: () => void): () => void;
    onClose?(fn: () => void): () => void;
    /** Clicou num caminho do balão (spec #17683, o evento `catOverlay.openPath`). */
    onOpenPath?(fn: (path: string) => void): () => void;
    /** Clicou no [Ligar a pesquisa na web] do balão (spec #104, T235, o evento `catOverlay.webOn`). */
    onWebOn?(fn: () => void): () => void;
  };
  /** Abre um caminho da pasta (spec #17683, o `notes.openPath`, que confere de novo). */
  openPath?(path: string): Promise<unknown>;
  /** A pasta da página (`views/ui/catoverlay`). */
  pageDir: string;
  /** O gato foi para o overlay, ou voltou (o evento `kiwicat.where`). */
  where(overlay: boolean): void;
  log?(message: string): void;
  clock?: CatOverlayClock;
}

export interface AttachedCatOverlay {
  readonly overlay: CatOverlay;
  /** As Configurações mudaram (o interruptor `kiwicat.overlay`). */
  settingsChanged(settings: AppSettings): void;
  setHubInView(inView: boolean): void;
  stop(): void;
}

/**
 * Liga o controlador ao agente, às Configurações e ao helper: ligado só com o agente ligado e o interruptor
 * `kiwicat.overlay`; carrega a página de novo quando o helper reinicia.
 */
export function attachCatOverlay(w: CatOverlayWiring): AttachedCatOverlay {
  const toHelper = (c: CatOverlayCommand): Command => (c.type === "catOverlay.load" ? { type: "catOverlay.load", dir: w.pageDir } : c);
  const overlay = new CatOverlay(
    {
      send: (c) => {
        if (!w.helper) return;
        w.helper.send(toHelper(c)).then(
          (r) => r.ok || w.log?.(`[kiwicat] ${c.type}: ${r.error ?? "failed"}`),
          // Sem o helper agora: o `ready` dele carrega de novo.
          () => {},
        );
      },
      where: w.where,
      cancel: () => {
        void w.agent.cancel?.().catch((e) => w.log?.(`[cat-overlay] cancel: ${String((e as Error)?.message ?? e)}`));
      },
      ...(w.agent.configure
        ? {
            webOn: () =>
              w.agent.configure!({ webSearch: true }).catch((e) => {
                w.log?.(`[cat-overlay] webOn: ${String((e as { code?: string })?.code ?? (e as Error)?.message ?? e)}`);
                throw e;
              }),
          }
        : {}),
    },
    w.clock,
  );
  let agentOn: boolean | undefined;
  let overlayOn: boolean | undefined;
  const apply = () => overlay.configure(agentOn === true && overlayOn === true);
  const offs = [
    w.agent.onStatus((s) => {
      agentOn = s.enabled;
      apply();
    }),
    w.agent.onTurn((e) => overlay.turn(e)),
    w.helper?.onReady(() => overlay.helperReady()) ?? (() => {}),
    w.helper?.onHold?.((held) => overlay.hold(held)) ?? (() => {}),
    w.helper?.onTouch?.(() => overlay.touch()) ?? (() => {}),
    w.helper?.onClose?.(() => overlay.close()) ?? (() => {}),
    w.helper?.onOpenPath?.((path) => {
      if (typeof path !== "string" || !overlay.shownPath(path)) return w.log?.("[cat-overlay] openPath: fora do balão");
      overlay.touch();
      void w.openPath?.(path).catch((e) => w.log?.(`[cat-overlay] openPath: ${String((e as { code?: string })?.code ?? (e as Error)?.message ?? e)}`));
    }) ?? (() => {}),
    w.helper?.onWebOn?.(() => overlay.turnOnWeb()) ?? (() => {}),
  ];
  // A primeira leitura não passa por cima de um evento que chegou antes dela.
  void w.agent.status().then((s) => {
    if (agentOn === undefined) agentOn = s.enabled;
    apply();
  }, () => {});
  let colorSet = false;
  void w.settings.load().then((s) => {
    if (overlayOn === undefined) overlayOn = s.kiwicat.overlay;
    if (!colorSet) {
      overlay.setColor(s.kiwicat.cor);
      overlay.setPlace(s.kiwicat.posicao, s.kiwicat.tamanho);
    }
    apply();
  }, () => {});
  return {
    overlay,
    settingsChanged: (s) => {
      overlayOn = s.kiwicat.overlay;
      colorSet = true;
      overlay.setColor(s.kiwicat.cor);
      overlay.setPlace(s.kiwicat.posicao, s.kiwicat.tamanho);
      apply();
    },
    setHubInView: (inView) => overlay.setHubInView(inView),
    stop: () => {
      for (const off of offs) off();
      overlay.dispose();
    },
  };
}
