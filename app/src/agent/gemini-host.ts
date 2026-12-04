// Abrir o Gemini CLI (spec #24666): o par do `adapter/open.ts` do Claude Code. O Gemini fala ACP sozinho
// (`gemini --acp`), então não há adaptador a baixar: o Kiwi abre o `gemini` que a pessoa instalou, com os argumentos e o
// ambiente do isolamento (`gemini.ts`, T24671).
//
// - **Antes de abrir,** a ordem é a das mensagens que a pessoa vê: instalado e a versão. O login não tem conferência à
//   parte: o Gemini só diz na abertura da sessão (o `authRequired` do ACP), e o Kiwi nunca lê o login do `~/.gemini`.
// - A sessão fica em `session-gemini.json`, separada da do Claude (`host.ts`).

import path from "node:path";

import { agentDir } from "./adapter/open.ts";
import { agyArgs, agyEnv, programKind, writeAgyWorkspace } from "./agy.ts";
import { AgentError } from "./errors.ts";
import { geminiArgs, geminiEnv, geminiStatus, GEMINI_MIN_VERSION, writeGeminiPolicy, type GeminiStatus } from "./gemini.ts";
import { AGY_WEB_KINDS, AgentHost, GEMINI_WEB_KINDS, type AgentHostOptions } from "./host.ts";
import { AGENT_NAMES } from "./kinds.ts";
import type { ProgramArgv } from "./claude.ts";
import { mainLocale } from "../bun/locale.ts";
import { type TextKey, translate } from "../shared/i18n/index.ts";

export const GEMINI = AGENT_NAMES.gemini;

/** Como entrar no `agy` sem login (spec #25046): o login é o dele, no Terminal; o Kiwi nunca pede nem usa chave. */
// A chave do catálogo (T30986): a frase sai na língua do app.
export const AGY_LOGIN_HELP: TextKey = "agent.error.login.agy";

export interface GeminiHostOptions {
  /** A pasta de dados do app (ou a de teste). */
  data: string;
  /** Como abrir: o `agy` instalado (`findAgy()`), o `gemini` antigo, o falso nos testes, ou null se não há nenhum. */
  program: ProgramArgv | null;
  /** O ambiente base (o do Kiwi); o do isolamento vai por cima. */
  env?: Record<string, string | undefined>;
  host?: Partial<Pick<AgentHostOptions, "kiwiVersion" | "onUpdate" | "configOptions" | "kiwiTools" | "webTools" | "terminalMcp" | "onExit">>;
}

/** Confere o Gemini e devolve o host pronto para o `start()`, ou o erro que a pessoa vai ler. Não abre a sessão. */
export async function geminiHost(o: GeminiHostOptions): Promise<{ host: AgentHost; status: GeminiStatus }> {
  const status = await geminiStatus(o.program);
  if (!status.installed || !o.program) throw new AgentError("E_AGENT_NOT_INSTALLED", GEMINI);
  const agy = programKind(o.program) === "agy";
  if (status.tooOld) {
    throw new AgentError("E_AGENT_TOO_OLD", GEMINI, undefined, { instalada: status.version ?? "?", esperada: agy ? translate(mainLocale.get(), "agent.error.agyAcp") : GEMINI_MIN_VERSION });
  }
  const dir = agentDir(o.data);
  const env = o.env ?? process.env;
  // O `agy` (spec #25046): o agente e os ajustes do Kiwi na pasta de trabalho (o cwd do filho e o da sessão), refeitos
  // a cada abertura. O `gemini` antigo: a regra de administrador (T24671).
  // A web pelo interruptor (spec #104, L2): a regra do Gemini ou o agente do `agy` saem com ela, ou sem ela.
  // Os servidores MCP do terminal que a pessoa ligou (L5): os nomes vão no agente do `agy`, ou nos argumentos e na regra
  // do `gemini`. Valem até o programa fechar: trocar um interruptor fecha o programa (`AgentService`).
  const web = o.host?.webTools?.() === true;
  const terminal = o.host?.terminalMcp?.() ?? [];
  const args = agy
    ? (writeAgyWorkspace(path.join(dir, "work"), web, terminal), agyArgs())
    : geminiArgs(writeGeminiPolicy(dir, web, terminal), terminal);
  const host = new AgentHost({
    name: GEMINI,
    kind: "gemini",
    command: [...o.program, ...args],
    dir,
    ...(agy ? { loginHelp: AGY_LOGIN_HELP } : {}),
    webKinds: agy ? AGY_WEB_KINDS : GEMINI_WEB_KINDS,
    // O `agy` sem as variáveis do Gemini e do Google da pessoa (`agyEnv`): o login é o dele, nunca uma chave do ambiente.
    env: { ...(agy ? agyEnv(env) : env), ...geminiEnv(o.program, env) },
    ...o.host,
  });
  return { host, status };
}

/**
 * A marca que vai antes de um pedido que começaria por `/`. O Gemini roda os comandos da pessoa
 * (`~/.gemini/commands`) quando o pedido começa por `/` (ADR 0012), e o que a pessoa escreve ao Kiwi nunca vira um.
 */
export const GEMINI_NOT_A_COMMAND = "[Pedido da pessoa ao Kiwi, não um comando:]";

/** O pedido como vai ao Gemini: nunca começando por `/`. */
export function geminiPrompt(prompt: string): string {
  return /^\s*\//.test(prompt) ? `${GEMINI_NOT_A_COMMAND}\n${prompt}` : prompt;
}
