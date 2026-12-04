// Os servidores MCP do terminal em Ajustes › Agente (spec #104, L5): os que a pessoa já configurou para o agente
// escolhido, cada um com um interruptor, todos desligados de fábrica. A lista mostra só o nome e o tipo; o comando, a
// URL, o `env` e os headers ficam no arquivo do agente e nunca chegam à tela.

import type { McpSource } from "../../src/shared/terminal-mcp.ts";
import type { AgentStatus } from "../../src/shared/ui-contract.ts";
import { api } from "../src/api.ts";
import { useT } from "../src/i18n.ts";
import { Row, Switch } from "../src/kit/index.tsx";

/** O agente e o arquivo de cada configuração (nomes e caminhos, iguais nas duas línguas). */
const SOURCES: Record<McpSource, { agent: string; file: string }> = {
  claude: { agent: "Claude Code", file: "~/.claude.json" },
  gemini: { agent: "Gemini CLI", file: "~/.gemini/settings.json" },
  agy: { agent: "Antigravity", file: "~/.gemini/config/mcp_config.json" },
};

export function TerminalMcpRows({ status, run }: { status: AgentStatus; run: (call: () => Promise<unknown>) => Promise<void> }) {
  const { t } = useT();
  const list = status.terminalMcp;
  if (!list) return null;
  const where = SOURCES[list.source];
  return (
    <>
      <Row label={t("agent.mcp.label")} hint={`${list.servers.length ? t("agent.mcp.from", where) : t("agent.mcp.none", where)} ${t("agent.mcp.warning")}`} />
      {list.servers.map((s) => (
        <Row key={s.name} label={s.name} hint={t(`agent.mcp.transport.${s.transport}`)}>
          <Switch label={s.name} checked={s.on} onChange={(on) => void run(() => api.agent.configure({ terminalMcp: { name: s.name, on } }))} />
        </Row>
      ))}
    </>
  );
}
