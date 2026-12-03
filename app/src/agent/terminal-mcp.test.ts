// Os servidores MCP do terminal (spec #104, L5): a leitura das configurações (só leitura, só o nome e o tipo), o que
// vai a cada agente com o servidor ligado e desligado, e o host aceitando e recusando pelo nome. As configurações são
// inventadas, num HOME tmp; nenhum agente de verdade abre.

import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { AGY_AGENT_FILE, agyAgentFile, writeAgyWorkspace } from "./agy.ts";
import { FAKE_AGENT_COMMAND } from "./fake/index.ts";
import { GEMINI_POLICY, geminiArgs, geminiPolicy, writeGeminiPolicy } from "./gemini.ts";
import { AgentHost, type AgentEvent } from "./host.ts";
import { enabledNow, mcpPrefix, readTerminalMcp, sessionServers, terminalMcpFile, validMcpName } from "./terminal-mcp.ts";
import { sanitizeMcpNames } from "../shared/terminal-mcp.ts";
import { tempDir } from "../../test/tmp.ts";

const dirs: string[] = [];
const hosts: AgentHost[] = [];

afterEach(async () => {
  await Promise.all(hosts.splice(0).map((h) => h.stop()));
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function tmp(): string {
  const d = tempDir("kn-mcp-");
  dirs.push(d);
  return d;
}

/** Os valores que nunca podem sair do arquivo do agente: o `env`, os headers, a URL e o comando. */
const SECRETS = ["valor-secreto-inventado-1", "valor-secreto-inventado-2", "exemplo.invalid/mcp", "/opt/exemplo/bin/servidor-notas"];

function write(file: string, value: unknown): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value));
}

/** Um HOME inventado, com os servidores do Claude Code, do Gemini CLI e do Antigravity. */
function fakeHome(): string {
  const home = tmp();
  write(terminalMcpFile("claude", home), {
    numStartups: 3,
    projects: { "/tmp/exemplo": { mcpServers: { "do-projeto": { command: "x" } } } },
    mcpServers: {
      "notas-x": { type: "stdio", command: "/opt/exemplo/bin/servidor-notas", args: ["--modo", "leitura"], env: { TOKEN_EXEMPLO: "valor-secreto-inventado-1" } },
      "tarefas-y": { type: "http", url: "https://exemplo.invalid/mcp", headers: { "X-Exemplo": "valor-secreto-inventado-2" } },
      "eventos-z": { type: "sse", url: "https://exemplo.invalid/mcp/sse" },
      kiwi: { command: "outro-kiwi" },
      "a__b": { command: "x" },
      "sem-nada": { description: "sem comando nem URL" },
    },
  });
  write(terminalMcpFile("gemini", home), {
    theme: "Exemplo",
    mcpServers: {
      "notas-g": { command: "/opt/exemplo/bin/servidor-notas", env: { TOKEN_EXEMPLO: "valor-secreto-inventado-1" } },
      "web-g": { httpUrl: "https://exemplo.invalid/mcp", headers: { "X-Exemplo": "valor-secreto-inventado-2" } },
      "antigo-g": { url: "https://exemplo.invalid/mcp/sse" },
    },
  });
  write(terminalMcpFile("agy", home), {
    mcpServers: {
      "notas-a": { command: "/opt/exemplo/bin/servidor-notas", args: [], env: { TOKEN_EXEMPLO: "valor-secreto-inventado-1" } },
      "remoto-a": { serverUrl: "https://exemplo.invalid/mcp", headers: { "X-Exemplo": "valor-secreto-inventado-2" } },
    },
  });
  return home;
}

describe("a leitura da configuração do terminal", () => {
  test("cada agente no arquivo dele: só o nome, o tipo e de onde veio", () => {
    const home = fakeHome();
    expect(readTerminalMcp("claude", home)).toEqual([
      { name: "notas-x", transport: "stdio", source: "claude" },
      { name: "tarefas-y", transport: "http", source: "claude" },
      { name: "eventos-z", transport: "sse", source: "claude" },
    ]);
    expect(readTerminalMcp("gemini", home)).toEqual([
      { name: "notas-g", transport: "stdio", source: "gemini" },
      { name: "web-g", transport: "http", source: "gemini" },
      { name: "antigo-g", transport: "sse", source: "gemini" },
    ]);
    expect(readTerminalMcp("agy", home)).toEqual([
      { name: "notas-a", transport: "stdio", source: "agy" },
      { name: "remoto-a", transport: "http", source: "agy" },
    ]);
  });

  test("nenhum segredo do arquivo na lista: nem o env, nem os headers, nem a URL, nem o comando", () => {
    const home = fakeHome();
    const all = JSON.stringify((["claude", "gemini", "agy"] as const).map((s) => readTerminalMcp(s, home)));
    for (const secret of SECRETS) expect(all).not.toContain(secret);
  });

  test("o servidor do Kiwi, um nome com `__` e um servidor sem comando nem URL ficam de fora; os do projeto também", () => {
    const names = readTerminalMcp("claude", fakeHome()).map((s) => s.name);
    expect(names).not.toContain("kiwi");
    expect(names).not.toContain("a__b");
    expect(names).not.toContain("sem-nada");
    expect(names).not.toContain("do-projeto");
  });

  test("um nome que termina em `_` fica de fora: ele colidiria no prefixo de outro (`a_` no do `a`, `kiwi_` no do Kiwi)", () => {
    for (const name of ["kiwi_", "a_", "notas_", "Kiwi", "a__b", "_a", "-a", ""]) expect(validMcpName(name)).toBe(false);
    for (const name of ["a", "notas-x", "a_b", "a-", "ok_1"]) expect(validMcpName(name)).toBe(true);
    expect(sanitizeMcpNames(["kiwi_", "a_", "a", "a-"])).toEqual(["a", "a-"]);
    const home = tmp();
    write(terminalMcpFile("claude", home), { mcpServers: { "kiwi_": { command: "x" }, "a_": { command: "x" }, a: { command: "x" } } });
    expect(readTerminalMcp("claude", home).map((s) => s.name)).toEqual(["a"]);
    expect(sessionServers(["kiwi_", "a_", "a"], {}, home).map((s) => s.name)).toEqual(["a"]);
  });

  test("sem o arquivo, ou com um que não é JSON: lista vazia, sem erro", () => {
    const home = tmp();
    expect(readTerminalMcp("claude", home)).toEqual([]);
    mkdirSync(path.join(home, ".gemini"), { recursive: true });
    writeFileSync(terminalMcpFile("gemini", home), "{ não é json");
    expect(readTerminalMcp("gemini", home)).toEqual([]);
    write(terminalMcpFile("agy", home), { mcpServers: ["notas"] });
    expect(readTerminalMcp("agy", home)).toEqual([]);
  });

  test("só leitura: o arquivo do agente fica igual, byte por byte", () => {
    const home = fakeHome();
    const before = readFileSync(terminalMcpFile("claude", home), "utf8");
    readTerminalMcp("claude", home);
    sessionServers(["notas-x", "tarefas-y"], { http: true, sse: true }, home);
    expect(readFileSync(terminalMcpFile("claude", home), "utf8")).toBe(before);
  });

  test("os ligados que existem agora: um nome apagado do terminal não vai", () => {
    expect(enabledNow("claude", ["tarefas-y", "apagado", "notas-x"], fakeHome())).toEqual(["notas-x", "tarefas-y"]);
  });
});

describe("o Claude Code: as definições dos ligados no session/new", () => {
  test("só os ligados, inteiros; um http ou sse só para quem diz saber", () => {
    const home = fakeHome();
    expect(sessionServers([], { http: true, sse: true }, home)).toEqual([]);
    expect(sessionServers(["notas-x", "tarefas-y"], { http: true }, home)).toEqual([
      { name: "notas-x", command: "/opt/exemplo/bin/servidor-notas", args: ["--modo", "leitura"], env: [{ name: "TOKEN_EXEMPLO", value: "valor-secreto-inventado-1" }] },
      { type: "http", name: "tarefas-y", url: "https://exemplo.invalid/mcp", headers: [{ name: "X-Exemplo", value: "valor-secreto-inventado-2" }] },
    ]);
    expect(sessionServers(["tarefas-y", "eventos-z"], {}, home)).toEqual([]);
    expect(sessionServers(["eventos-z"], { sse: true }, home)).toEqual([{ type: "sse", name: "eventos-z", url: "https://exemplo.invalid/mcp/sse", headers: [] }]);
  });
});

describe("o Gemini CLI e o Antigravity: só os nomes ligados", () => {
  test("desligados, os argumentos, a regra e o agente ficam iguais aos de hoje", () => {
    const dir = tmp();
    expect(geminiArgs(dir)).toEqual(geminiArgs(dir, []));
    expect(geminiPolicy(false, [])).toBe(GEMINI_POLICY);
    expect(agyAgentFile(false, [])).toBe(AGY_AGENT_FILE);
    expect(AGY_AGENT_FILE).toContain("mcpServers: []\n");
  });

  test("Gemini: os ligados depois do `kiwi` no --allowed-mcp-server-names, e liberados na regra pelo mcpName", () => {
    const dir = tmp();
    const args = geminiArgs(dir, ["notas-g", "web-g"]);
    const at = args.indexOf("--allowed-mcp-server-names");
    expect(args.slice(at, at + 4)).toEqual(["--allowed-mcp-server-names", "kiwi", "notas-g", "web-g"]);
    expect(args[at + 4]).toBe("--admin-policy");
    const policy = readFileSync(path.join(writeGeminiPolicy(dir, false, ["notas-g"]), "kiwi.toml"), "utf8");
    expect(policy.startsWith(GEMINI_POLICY)).toBe(true);
    expect(policy).toContain('toolName = "*"\nmcpName = "notas-g"\ndecision = "allow"\npriority = 999');
    expect(policy).not.toContain("web-g");
  });

  test("Antigravity: os ligados no mcpServers do agente do Kiwi", () => {
    const work = tmp();
    writeAgyWorkspace(work, false, ["notas-a", "remoto-a"]);
    const agent = readFileSync(path.join(work, ".agents", "agents", "kiwi.md"), "utf8");
    expect(agent).toContain("mcpServers: [notas-a, remoto-a]\n");
    expect(agent).toContain("tools: []\n");
    writeAgyWorkspace(work, false, []);
    expect(readFileSync(path.join(work, ".agents", "agents", "kiwi.md"), "utf8")).toBe(AGY_AGENT_FILE);
  });

  test("um nome fora da regra nunca chega aos argumentos, à regra nem ao agente", () => {
    const bad = ['x"\n[[rule]]', "a__b", "kiwi", "--admin-policy"];
    const dir = tmp();
    expect(geminiArgs(dir, bad)).toEqual(geminiArgs(dir));
    expect(geminiPolicy(false, bad)).toBe(GEMINI_POLICY);
    expect(agyAgentFile(false, bad)).toBe(AGY_AGENT_FILE);
  });

  test("a web (L2) e os servidores do terminal (L5) juntos: um não apaga o outro", () => {
    const policy = geminiPolicy(true, ["notas-g"]);
    expect(policy).toContain('toolName = "google_web_search"');
    expect(policy).toContain('mcpName = "notas-g"');
    expect(geminiPolicy(true, [])).not.toContain('mcpName = "notas-g"');
    expect(geminiPolicy(false, ["notas-g"])).not.toContain("google_web_search");

    const agent = agyAgentFile(true, ["notas-a"]);
    expect(agent).toContain("tools: [search_web]\n");
    expect(agent).toContain("mcpServers: [notas-a]\n");
    expect(agent).toContain("e as dos servidores MCP acima e a busca na web");
    expect(agyAgentFile(true)).toContain("mcpServers: []\n");
    expect(agyAgentFile(false, ["notas-a"])).toContain("tools: []\n");
  });
});

describe("o host aceita e recusa pelo nome", () => {
  function host(dir: string, o: { flavor?: "gemini"; on: () => readonly string[]; home?: string }) {
    const log = path.join(dir, "fake-log.jsonl");
    const h = new AgentHost({
      name: "Agente falso",
      command: FAKE_AGENT_COMMAND,
      dir: path.join(dir, "agent"),
      ...(o.flavor ? { kind: "gemini" as const } : {}),
      env: { ...process.env, KIWI_FAKE_AGENT_LOG: log, ...(o.flavor ? { KIWI_FAKE_AGENT_FLAVOR: o.flavor } : {}) },
      terminalMcp: o.on,
      ...(o.home ? { terminalServers: (names, caps) => sessionServers(names, caps, o.home) } : {}),
    });
    hosts.push(h);
    const opened = () =>
      existsSync(log)
        ? readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { method: string; params: Record<string, unknown> }).filter((l) => l.method !== "session/prompt")
        : [];
    return { h, opened };
  }

  async function ask(h: AgentHost, server: string): Promise<{ text: string; events: AgentEvent[] }> {
    const events: AgentEvent[] = [];
    const { text } = await h.ask(`/permissao-mcp ${server}`, (e) => events.push(e));
    return { text, events };
  }

  test("Claude Code: o ligado vai no session/new e passa; o desligado é recusado pelo nome", async () => {
    const dir = tmp();
    const home = fakeHome();
    const { h, opened } = host(dir, { on: () => ["notas-x"], home });
    await h.start();
    const servers = opened().find((l) => l.method === "session/new")!.params.mcpServers as { name: string }[];
    expect(servers.map((s) => s.name)).toEqual(["notas-x"]);
    expect(h.sessionMcp).toEqual(["notas-x"]);
    expect((await ask(h, "notas-x")).text).toBe("permissão: allow");
    const off = await ask(h, "tarefas-y");
    expect(off.text).toBe("permissão: reject");
    expect(off.events).toContainEqual({ type: "permission", tool: "mcp__tarefas-y__listar", decision: "denied" });
  });

  test("desligado no meio da sessão: recusado já no pedido seguinte", async () => {
    let on = ["notas-x"];
    const { h } = host(tmp(), { on: () => on, home: fakeHome() });
    await h.start();
    expect((await ask(h, "notas-x")).text).toBe("permissão: allow");
    on = [];
    expect((await ask(h, "notas-x")).text).toBe("permissão: reject");
  });

  test("ligado depois de a sessão abrir: recusado até a sessão nova (ele não estava no session/new)", async () => {
    let on: string[] = [];
    const { h } = host(tmp(), { on: () => on, home: fakeHome() });
    await h.start();
    on = ["notas-x"];
    expect((await ask(h, "notas-x")).text).toBe("permissão: reject");
    await h.newSession();
    expect((await ask(h, "notas-x")).text).toBe("permissão: allow");
  });

  test("um nome que só começa igual não passa pelo prefixo de outro", async () => {
    const { h } = host(tmp(), { on: () => ["notas"], home: fakeHome() });
    await h.start();
    expect(mcpPrefix("notas")).toBe("mcp__notas__");
    expect((await ask(h, "notas-x")).text).toBe("permissão: reject");
  });

  test("Gemini: o pedido vem pelo _meta do Gemini; o ligado passa e o outro é recusado, sem nada a mais no session/new", async () => {
    const dir = tmp();
    const { h, opened } = host(dir, { flavor: "gemini", on: () => ["notas-g"] });
    await h.start();
    expect(opened().find((l) => l.method === "session/new")!.params.mcpServers).toEqual([]);
    expect((await ask(h, "notas-g")).text).toBe("permissão: proceed_once");
    const off = await ask(h, "web-g");
    expect(off.text).toBe("permissão: cancel");
    expect(off.events).toContainEqual({ type: "permission", tool: "mcp__web-g__listar", decision: "denied" });
  });

  test("sem a opção (o de hoje): toda ferramenta de outro servidor é recusada", async () => {
    const dir = tmp();
    const h = new AgentHost({ name: "Agente falso", command: FAKE_AGENT_COMMAND, dir: path.join(dir, "agent") });
    hosts.push(h);
    await h.start();
    expect((await h.ask("/permissao-mcp notas-x")).text).toBe("permissão: reject");
  });
});
