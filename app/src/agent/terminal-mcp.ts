// Os servidores MCP do terminal (spec #104, L5, harry #534): os que a pessoa já configurou para o Claude Code, o Gemini
// CLI e o Antigravity (`agy`), numa lista em Ajustes › Agente, cada um desligado de fábrica.
//
// - **Só leitura.** O Kiwi lê o arquivo de configuração do próprio agente e nunca escreve nele.
// - **Na tela, no log e nos ajustes do Kiwi, só o nome, o tipo (stdio, http ou sse) e de onde veio.** O `env`, os
//   headers, a URL e o comando nunca saem daqui: o Kiwi guarda só o nome e o liga/desliga (`AgentSettings.terminalMcp`).
// - **Só os ligados vão ao agente.** O Claude Code abre com `strictMcpConfig` e `settingSources: []`, então o Kiwi lê a
//   definição inteira na hora de abrir a sessão e a manda no `mcpServers` do `session/new`, em memória (`sessionServers`).
//   O Gemini e o `agy` leem os servidores da própria configuração: o Kiwi passa só os nomes ligados.
// - **Fora do filtro de segredos e do desfazer do Kiwi:** cada servidor tem os próprios dados e ações. Por isso a lista
//   é escolhida na tela, um por um, e não "todos" (a emenda do ADR 0011).

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

import type { McpServer } from "@agentclientprotocol/sdk";

import { type McpSource, type McpTransport, type TerminalMcp, TERMINAL_MCP_MAX, validMcpName } from "../shared/terminal-mcp.ts";

export { type McpSource, type TerminalMcp, validMcpName };

/**
 * O arquivo de cada agente, pela doc de cada um:
 * - o Claude Code guarda os servidores do escopo do usuário no `~/.claude.json` (`mcpServers`);
 * - o Gemini CLI, no `~/.gemini/settings.json` (`mcpServers`);
 * - o Antigravity, no `~/.gemini/config/mcp_config.json` (`mcpServers`; ADR 0012, "O que não se isola").
 */
export function terminalMcpFile(source: McpSource, home: string = homedir()): string {
  if (source === "claude") return path.join(home, ".claude.json");
  if (source === "gemini") return path.join(home, ".gemini", "settings.json");
  return path.join(home, ".gemini", "config", "mcp_config.json");
}

type Raw = Record<string, unknown>;

/** O `mcpServers` cru do arquivo, ou vazio se ele não existe ou não é JSON. Nunca vai ao log. */
function rawServers(source: McpSource, home: string): [string, Raw][] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(terminalMcpFile(source, home), "utf8"));
  } catch {
    return [];
  }
  const servers = parsed && typeof parsed === "object" ? (parsed as { mcpServers?: unknown }).mcpServers : undefined;
  if (!servers || typeof servers !== "object" || Array.isArray(servers)) return [];
  return Object.entries(servers as Record<string, unknown>)
    .filter((e): e is [string, Raw] => validMcpName(e[0]) && !!e[1] && typeof e[1] === "object" && !Array.isArray(e[1]))
    .slice(0, TERMINAL_MCP_MAX);
}

const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

/**
 * O tipo do servidor, pelo formato de cada agente: um `command` é stdio; um `httpUrl` (Gemini) ou `serverUrl`
 * (Antigravity) é http; um `url` é http ou sse pelo `type` (Claude Code), e sse sem ele (o `url` do Gemini). Sem nada
 * disso, o servidor não entra.
 */
function transportOf(raw: Raw): McpTransport | null {
  const type = str(raw.type);
  if (str(raw.command) && (!type || type === "stdio")) return "stdio";
  if (str(raw.httpUrl) || str(raw.serverUrl)) return "http";
  if (str(raw.url)) return type === "http" || type === "streamable-http" ? "http" : "sse";
  return null;
}

/** Os servidores do terminal de um agente: só o nome, o tipo e de onde veio. */
export function readTerminalMcp(source: McpSource, home: string = homedir()): TerminalMcp[] {
  const out: TerminalMcp[] = [];
  for (const [name, raw] of rawServers(source, home)) {
    const transport = transportOf(raw);
    if (transport) out.push({ name, transport, source });
  }
  return out;
}

const pairs = (v: unknown): { name: string; value: string }[] =>
  v && typeof v === "object" && !Array.isArray(v)
    ? Object.entries(v as Record<string, unknown>).flatMap(([name, value]) => (typeof value === "string" ? [{ name, value }] : []))
    : [];

/**
 * Os servidores ligados do Claude Code, inteiros, para o `mcpServers` do `session/new` (o `strictMcpConfig` só usa os
 * que o Kiwi manda). Lidos na hora de abrir a sessão, em memória: o `env` e os headers vão ao agente e a nenhum outro
 * lugar. Um http ou sse só vai a um agente que diz saber (`mcpCapabilities`), como o do Kiwi.
 */
export function sessionServers(
  enabled: readonly string[],
  caps: { http?: boolean; sse?: boolean } = {},
  home: string = homedir(),
): McpServer[] {
  const on = new Set(enabled);
  const out: McpServer[] = [];
  for (const [name, raw] of rawServers("claude", home)) {
    if (!on.has(name)) continue;
    const transport = transportOf(raw);
    if (transport === "stdio") {
      const args = Array.isArray(raw.args) ? raw.args.filter((a): a is string => typeof a === "string") : [];
      out.push({ name, command: str(raw.command)!, args, env: pairs(raw.env) });
    } else if (transport && caps[transport]) {
      out.push({ type: transport, name, url: str(raw.url)!, headers: pairs(raw.headers) });
    }
  }
  return out;
}

/** Os nomes ligados que existem na configuração de agora: um que a pessoa apagou do terminal não vai ao agente. */
export function enabledNow(source: McpSource, enabled: readonly string[], home: string = homedir()): string[] {
  const on = new Set(enabled);
  return readTerminalMcp(source, home).filter((s) => on.has(s.name)).map((s) => s.name);
}

/** O prefixo das ferramentas de um servidor (`mcp__<servidor>__`), o mesmo do Kiwi (`KIWI_TOOL_PREFIX`). */
export const mcpPrefix = (name: string) => `mcp__${name}__`;
