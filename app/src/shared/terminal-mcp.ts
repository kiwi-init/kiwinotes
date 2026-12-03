// Os servidores MCP do terminal (spec #104, L5): o que a tela, os ajustes e o agente dividem. Puro, sem arquivo: a
// leitura das configurações fica em `src/agent/terminal-mcp.ts`.

/** De que configuração veio o servidor: a do Claude Code, a do Gemini CLI ou a do Antigravity (`agy`). */
export type McpSource = "claude" | "gemini" | "agy";

export const MCP_SOURCES: readonly McpSource[] = ["claude", "gemini", "agy"];

export type McpTransport = "stdio" | "http" | "sse";

/** Um servidor do terminal, como a tela e o log o veem: nunca o comando, a URL, o `env` nem os headers. */
export interface TerminalMcp {
  name: string;
  transport: McpTransport;
  source: McpSource;
}

/** No máximo isto de servidores lidos de um arquivo, e de ligados nos ajustes. */
export const TERMINAL_MCP_MAX = 50;

/**
 * Um nome que o Kiwi aceita: letras, dígitos, `-` e `_`, sem `__` e sem `_` no fim (o separador do
 * `mcp__<servidor>__<ferramenta>`: um servidor `a__b` ou `a_` passaria pelo prefixo do `a`, e um `kiwi_` pelo do Kiwi,
 * revisão do T560) e sem ser o `kiwi`, o servidor do próprio Kiwi. Os outros ficam fora.
 */
export function validMcpName(name: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(name) && !name.includes("__") && !name.endsWith("_") && name.toLowerCase() !== "kiwi";
}

/** Os nomes ligados, saneados: só os válidos, sem repetir, até o teto. */
export function sanitizeMcpNames(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.filter((n): n is string => typeof n === "string" && validMcpName(n)))].slice(0, TERMINAL_MCP_MAX);
}

/** Os ligados de cada configuração, saneados: só as três que existem. */
export function sanitizeTerminalMcp(v: unknown): Partial<Record<McpSource, string[]>> {
  const o = (v && typeof v === "object" && !Array.isArray(v) ? v : {}) as Record<string, unknown>;
  const out: Partial<Record<McpSource, string[]>> = {};
  for (const source of MCP_SOURCES) {
    const names = sanitizeMcpNames(o[source]);
    if (names.length) out[source] = names;
  }
  return out;
}
