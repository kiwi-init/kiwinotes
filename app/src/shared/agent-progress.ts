// A linha de andamento do balão do Kiwi (spec #32534, Cena 2, T33177): o passo atual do pedido em poucas palavras
// ("Pensando", "Procurando nas suas notas", "Lendo 3 notas", "Pesquisando na web", "Escrevendo a resposta"), trocado a
// cada ferramenta. O mesmo no Hub (o `BubbleFeed`) e fora dele (o `CatOverlay` do main).
//
// Nunca o nome nem o texto de uma nota: o `target` dos eventos só conta quantas notas diferentes foram lidas, e nunca
// sai daqui. TypeScript puro, sem relógio.

import type { AgentTurnEvent } from "./ui-contract";
import { type Locale, translate } from "./i18n";

export type ProgressStep = "thinking" | "search" | "read" | "meetings" | "web" | "write" | "answer";

/** O passo de cada ferramenta do Kiwi (o nome sem o `mcp__kiwi__`) e da web. A que não está aqui não troca o passo. */
const TOOL_STEPS: Record<string, ProgressStep> = {
  notes_search: "search",
  notes_list: "search",
  projects_list: "search",
  project_status: "search",
  notes_read: "read",
  notes_outline: "read",
  meetings_list: "meetings",
  meetings_get: "meetings",
  notes_create: "write",
  notes_append: "write",
  notes_write: "write",
  notes_edit: "write",
  notes_section_move: "write",
  notes_section_rename: "write",
  notes_section_merge: "write",
  project_diary_add: "write",
  cat_speak: "answer",
  web: "web",
};

export class AgentProgress {
  private step: ProgressStep | null = null;
  /** As notas lidas no pedido, só para contar: o caminho nunca vai à tela. */
  private readonly reads = new Set<string>();

  /** Lê um evento do pedido; devolve se o passo (ou a conta de notas) mudou. */
  event(e: AgentTurnEvent): boolean {
    const before = this.key();
    if (e.type === "started") {
      this.step = null;
      this.reads.clear();
    } else if (e.type === "status" && (e.status === "opening" || e.status === "thinking")) {
      // O "pensando" de quando uma ferramenta acaba não apaga o passo dela: só o primeiro vira "Pensando".
      this.step ??= "thinking";
    } else if (e.type === "status" && e.status === "running") {
      const step = TOOL_STEPS[e.tool];
      if (step) this.step = step;
      // A ferramenta do Kiwi sai duas vezes: no começo, sem o `target`, e no fim, com ele. Só o do fim conta a nota.
      if (step === "read" && e.target) this.reads.add(e.target);
    } else if (e.type === "text" && e.text.trim()) {
      this.step = "answer";
    }
    return this.key() !== before;
  }

  /** O pedido começou (a fala chegou antes do `started`, ou o pedido já está no ar): "Pensando" até o próximo passo. */
  begin(): void {
    this.step ??= "thinking";
  }

  /** O texto do passo, na língua pedida; null antes do primeiro. */
  text(locale: Locale): string | null {
    if (!this.step) return null;
    if (this.step === "read") return translate(locale, "hub.step.read", { n: Math.max(1, this.reads.size) });
    return translate(locale, `hub.step.${this.step}`);
  }

  private key(): string {
    return `${this.step}:${this.step === "read" ? this.reads.size : 0}`;
  }
}

/** As ferramentas de web dos agentes (spec #104, T235): o `WebSearch` e o `WebFetch` do Claude Code, e a busca do Gemini. */
/** As ferramentas de web do Claude Code: as únicas que o "Pesquisar na web" libera no Kiwi Notes. */
const WEB_REFUSALS = new Set(["WebSearch", "WebFetch"]);
/** As do Gemini: a regra do Kiwi (`GEMINI_POLICY`) as fecha sempre, e o interruptor não muda isso (L2, revisão do T235). */
const NO_WEB_REFUSALS = new Set(["google_web_search", "web_fetch"]);
/** As ferramentas de arquivo do Claude Code: fora das notas, o Kiwi Notes não deixa. */
const FILE_REFUSALS = new Set(["Read", "Write", "Edit", "MultiEdit", "Glob", "Grep", "NotebookEdit", "LS"]);

/**
 * A recusa foi de uma ferramenta de web que o "Pesquisar na web" liga (spec #104, T235): o balão oferece ligá-lo. A do
 * Gemini não conta: ligar não a abriria, e o botão prometeria uma busca que não existe (revisão do T235).
 */
export const isWebRefusal = (tool: string): boolean => WEB_REFUSALS.has(tool);

/**
 * O que o balão diz quando o Kiwi Notes recusou uma ferramenta do agente (spec #104, L15): uma frase curta, sem o nome
 * cru da ferramenta. A web, o Terminal e os arquivos têm a frase deles; o resto, a geral.
 */
export function refusalText(tool: string, locale: Locale): string {
  if (isWebRefusal(tool)) return translate(locale, "hub.refused.web");
  if (NO_WEB_REFUSALS.has(tool)) return translate(locale, "hub.refused.noWeb");
  if (tool === "Bash" || tool === "BashOutput" || tool === "KillShell" || tool === "run_shell_command") return translate(locale, "hub.refused.shell");
  if (FILE_REFUSALS.has(tool)) return translate(locale, "hub.refused.files");
  return translate(locale, "hub.refused.other");
}
