// O host do agente (spec #4576) contra o agente falso, que fala ACP de verdade. Nenhum teste abre o Claude Code.

import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { FAKE_AGENT_COMMAND } from "./fake/index.ts";
import { AGY_WEB_KINDS, AgentHost, GEMINI_WEB_KINDS, ISOLATION_META, LEAN_SESSION_OPTIONS, sessionFileOf, WEB_TOOLS, type AgentEvent } from "./host.ts";

/** O `_meta` que toda sessão leva: o enxuto por baixo, o isolamento por cima. */
const SESSION_META = { claudeCode: { options: { ...LEAN_SESSION_OPTIONS, ...ISOLATION_META.claudeCode.options } } };
import type { AgentError } from "./errors.ts";
import { tempDir } from "../../test/tmp.ts";

/**
 * O tempo de cada teste que abre o agente falso (T935). Cada abertura é um `bun agent.ts` (~0,25 s com a máquina
 * parada), e os testes abrem de 1 a 3, alguns com o `/lento` (2 s fixos). Com a máquina cheia, o tempo cresce junto com
 * a carga: 12 cópias deste arquivo ao mesmo tempo levaram o maior a 4,1 s, e com os outros agentes compilando cinco
 * testes diferentes passaram dos 5 s padrão do bun (#916). Nada trava: é só a máquina. Daí os 20 s.
 */
const AGENTE_MS = 20_000;

const dirs: string[] = [];
const hosts: AgentHost[] = [];

afterEach(async () => {
  await Promise.all(hosts.splice(0).map((h) => h.stop()));
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function tmp(): string {
  const d = tempDir("kn-agent-");
  dirs.push(d);
  return d;
}

/** Um host com o agente falso. `log` recebe cada abertura de sessão que o falso viu; `resume` muda como ele retoma. */
function fakeHost(
  dir: string,
  extra: { resume?: "resume" | "load" | "none"; command?: readonly string[]; sessionOptions?: Record<string, unknown>; webTools?: () => boolean } = {},
) {
  const log = path.join(dir, "fake-log.jsonl");
  const h = new AgentHost({
    name: "Agente falso",
    command: extra.command ?? FAKE_AGENT_COMMAND,
    dir: path.join(dir, "agent"),
    env: { ...process.env, KIWI_FAKE_AGENT_LOG: log, KIWI_FAKE_AGENT_RESUME: extra.resume ?? "resume" },
    sessionOptions: extra.sessionOptions,
    ...(extra.webTools ? { webTools: extra.webTools } : {}),
  });
  hosts.push(h);
  // Como as sessões abriram: o agente falso também anota cada `session/prompt` (spec #11084), que fica de fora aqui.
  const opened = () =>
    existsSync(log)
      ? readFileSync(log, "utf8")
          .trim()
          .split("\n")
          .map((l) => JSON.parse(l) as { method: string; params: Record<string, unknown> })
          .filter((l) => l.method !== "session/prompt")
      : [];
  return { h, opened };
}

async function rejection(p: Promise<unknown>): Promise<AgentError> {
  try {
    await p;
  } catch (e) {
    return e as AgentError;
  }
  throw new Error("era para falhar");
}

describe("o pedido", () => {
  test("devolve a resposta e os eventos, na ordem: thinking, o texto e o fim", async () => {
    const { h } = fakeHost(tmp());
    const s = await h.start();
    expect(s.resumed).toBe(false);
    expect(s.agent).toEqual({ name: "Agente falso", version: "1.0.0" });
    const events: AgentEvent[] = [];
    const a = await h.ask("oi", (e) => events.push(e));
    // O gasto que o agente informou no fim do pedido (spec #11084): no falso, de mentira.
    expect(a).toEqual({
      text: 'Você disse: "oi". Este é o turno 1 desta sessão.',
      stopReason: "end_turn",
      usage: { input: expect.any(Number), output: 120, cacheRead: expect.any(Number), cacheWrite: expect.any(Number) },
    });
    expect(events).toEqual([
      { type: "status", status: "thinking" },
      { type: "text", text: 'Você disse: "oi". ' },
      { type: "text", text: "Este é o turno 1 desta sessão." },
      { type: "done", stopReason: "end_turn" },
    ]);
  }, AGENTE_MS);

  test("o status diz a ferramenta que o agente está usando", async () => {
    const { h } = fakeHost(tmp());
    await h.start();
    const events: AgentEvent[] = [];
    await h.ask("/lento", (e) => events.push(e));
    expect(events.filter((e) => e.type === "status")).toEqual([
      { type: "status", status: "thinking" },
      { type: "status", status: "running", tool: "Read" },
      { type: "status", status: "thinking" },
    ]);
    expect(events.filter((e) => e.type === "text")).toHaveLength(20);
  }, AGENTE_MS);

  test("um pedido por vez: o segundo, com o primeiro em andamento, é recusado com E_AGENT_BUSY", async () => {
    const { h } = fakeHost(tmp());
    await h.start();
    const first = h.ask("/lento");
    expect(h.busy).toBe(true);
    const err = await rejection(h.ask("outro"));
    expect(err.code).toBe("E_AGENT_BUSY");
    expect(err.message).toContain("ainda está respondendo");
    expect((await first).stopReason).toBe("end_turn");
    expect(h.busy).toBe(false);
    expect((await h.ask("agora sim")).text).toContain("turno 2");
  }, AGENTE_MS);

  test("cancelar termina o pedido com stopReason cancelled, e o próximo pedido funciona", async () => {
    const { h } = fakeHost(tmp());
    await h.start();
    let pieces = 0;
    const answer = h.ask("/lento", (e) => {
      if (e.type === "text" && ++pieces === 1) void h.cancel();
    });
    const a = await answer;
    expect(a.stopReason).toBe("cancelled");
    expect(pieces).toBeLessThan(20);
    expect((await h.ask("depois")).stopReason).toBe("end_turn");
  }, AGENTE_MS);

  test("cancelar sem pedido em andamento não faz nada", async () => {
    const { h } = fakeHost(tmp());
    await h.start();
    await h.cancel();
    expect((await h.ask("oi")).stopReason).toBe("end_turn");
  }, AGENTE_MS);

  test("um pedido de permissão é recusado (sem tela, nenhuma ferramenta), e o evento diz qual", async () => {
    const { h } = fakeHost(tmp());
    await h.start();
    const events: AgentEvent[] = [];
    const a = await h.ask("/permissao", (e) => events.push(e));
    expect(events).toContainEqual({ type: "permission", tool: "Bash", decision: "denied" });
    expect(a.text).toBe("permissão: reject");
  }, AGENTE_MS);
});

describe("a sessão nova da janela (T13835)", () => {
  test("abre outra sessão na mesma conexão: o turno recomeça, e é ela que um start() depois retoma", async () => {
    const dir = tmp();
    const { h, opened } = fakeHost(dir);
    const first = await h.start();
    await h.ask("um");
    const next = await h.newSession();
    expect(next).not.toBe(first.sessionId);
    expect(h.session).toBe(next);
    expect((await h.ask("dois")).text).toContain("turno 1");
    await h.stop();

    const { h: again } = fakeHost(dir);
    expect(await again.start()).toMatchObject({ sessionId: next, resumed: true });
    expect((await again.ask("três")).text).toContain("turno 2");
    expect(opened().map((o) => o.method)).toEqual(["session/new", "session/new", "session/resume"]);
    // A sessão nova leva o mesmo servidor do Kiwi e o mesmo isolamento da primeira.
    const [a, b] = opened();
    expect(b!.params).toEqual(a!.params);
  }, AGENTE_MS);

  test("com o agente fechado, ou no meio de um pedido, não abre", async () => {
    const { h } = fakeHost(tmp());
    expect((await rejection(h.newSession())).message).toContain("não está aberto");
    await h.start();
    const asking = h.ask("um");
    expect((await rejection(h.newSession())).code).toBe("E_AGENT_BUSY");
    await asking;
  }, AGENTE_MS);
});

describe("a sessão retomada", () => {
  test("fechar e abrir de novo retoma a mesma sessão (session/resume), com o histórico do agente", async () => {
    const dir = tmp();
    const { h, opened } = fakeHost(dir);
    const first = await h.start();
    await h.ask("um");
    await h.stop();

    const { h: again } = fakeHost(dir);
    const second = await again.start();
    expect(second).toMatchObject({ sessionId: first.sessionId, resumed: true });
    expect((await again.ask("dois")).text).toContain("turno 2");
    expect(opened().map((o) => o.method)).toEqual(["session/new", "session/resume"]);
  }, AGENTE_MS);

  test("o agente falso diz uma fala pronta com /diga (T13933, o print do README)", async () => {
    const { h } = fakeHost(tmp());
    await h.start();
    expect((await h.ask("/diga O lançamento é em abril. Está na nota Prazo do lançamento.")).text).toBe(
      "O lançamento é em abril. Está na nota Prazo do lançamento.",
    );
    await h.stop();
  }, AGENTE_MS);

  test("um agente que só sabe session/load retoma por ele, e a conversa repetida não entra na resposta", async () => {
    const dir = tmp();
    const { h } = fakeHost(dir, { resume: "load" });
    const first = await h.start();
    await h.ask("um");
    await h.stop();

    const { h: again, opened } = fakeHost(dir, { resume: "load" });
    expect(await again.start()).toMatchObject({ sessionId: first.sessionId, resumed: true });
    const a = await again.ask("dois");
    expect(a.text).toBe('Você disse: "dois". Este é o turno 2 desta sessão.');
    expect(opened().map((o) => o.method)).toEqual(["session/new", "session/load"]);
  }, AGENTE_MS);

  test("um agente que não retoma começa uma sessão nova a cada abertura", async () => {
    const dir = tmp();
    const { h } = fakeHost(dir, { resume: "none" });
    const first = await h.start();
    await h.stop();
    const { h: again } = fakeHost(dir, { resume: "none" });
    const second = await again.start();
    expect(second.resumed).toBe(false);
    expect(second.sessionId).not.toBe(first.sessionId);
  }, AGENTE_MS);

  test("uma sessão guardada que o agente não conhece mais vira uma sessão nova, sem erro", async () => {
    const dir = tmp();
    const { h } = fakeHost(dir);
    const first = await h.start();
    await h.stop();
    rmSync(path.join(h.workDir, ".fake-agent-sessions.json")); // o agente esqueceu tudo
    const { h: again, opened } = fakeHost(dir);
    const second = await again.start();
    expect(second.resumed).toBe(false);
    expect(second.sessionId).not.toBe(first.sessionId);
    expect(opened().map((o) => o.method)).toEqual(["session/new", "session/resume", "session/new"]);
  }, AGENTE_MS);

  test("forgetSession faz a próxima abertura começar do zero", async () => {
    const dir = tmp();
    const { h } = fakeHost(dir);
    const first = await h.start();
    await h.stop();
    h.forgetSession();
    const { h: again } = fakeHost(dir);
    expect((await again.start()).sessionId).not.toBe(first.sessionId);
  }, AGENTE_MS);
});

describe("o isolamento", () => {
  test("a sessão abre na pasta de trabalho do agente, sem servidores MCP e com o isolamento no _meta", async () => {
    const dir = tmp();
    const { h, opened } = fakeHost(dir);
    await h.start();
    const [created] = opened();
    expect(created!.params.cwd).toBe(path.join(dir, "agent", "work"));
    expect(created!.params.mcpServers).toEqual([]);
    expect(created!.params._meta).toEqual(SESSION_META);
    expect(ISOLATION_META.claudeCode.options).toEqual({ settingSources: [], strictMcpConfig: true, tools: [], allowDangerouslySkipPermissions: false });
  }, AGENTE_MS);

  test("o enxuto (spec #19273): só a busca e a leitura de página entre as embutidas, e compacta em 200 mil", async () => {
    const dir = tmp();
    const { h, opened } = fakeHost(dir, { webTools: () => true });
    await h.start();
    const options = (opened()[0]!.params._meta as { claudeCode: { options: Record<string, unknown> } }).claudeCode.options;
    expect(options.tools).toEqual([...WEB_TOOLS]);
    expect(options.tools).not.toContain("Bash");
    expect(options.settings).toEqual({ autoCompactWindow: 200_000 });
    expect(h.sessionWeb).toBe(true);
  }, AGENTE_MS);

  test("web desligada: as ferramentas de web nem existem na sessão, e a sessão nova segue o interruptor (revisão do T19300)", async () => {
    const dir = tmp();
    let web = false;
    const { h, opened } = fakeHost(dir, { webTools: () => web });
    await h.start();
    const tools = (n: number) => (opened()[n]!.params._meta as { claudeCode: { options: { tools: string[] } } }).claudeCode.options.tools;
    expect(tools(0)).toEqual([]);
    expect(h.sessionWeb).toBe(false);
    web = true;
    await h.newSession();
    expect(tools(1)).toEqual([...WEB_TOOLS]);
    expect(h.sessionWeb).toBe(true);
    web = false;
    await h.newSession();
    expect(tools(2)).toEqual([]);
    expect(h.sessionWeb).toBe(false);
  }, AGENTE_MS);

  test("o pedido de permissão do adaptador 0.106.0 (o nome no `name`, sem o `_meta`): a web ligada passa, e desligada é recusada pelo nome (spec #104, T235)", async () => {
    const dir = tmp();
    let web = true;
    const { h } = fakeHost(dir, { webTools: () => web });
    await h.start();
    const events: AgentEvent[] = [];
    // Ligada: o falso manda o pedido como o adaptador real, só com o `name` e o título `Search "…"`, e o host aceita.
    expect((await h.ask("/web previsão do tempo", (e) => events.push(e))).text).toBe("busquei na web: previsão do tempo");
    expect(events.filter((e) => e.type === "permission")).toEqual([]);
    expect(events).toContainEqual({ type: "status", status: "running", tool: "WebSearch" });
    // Desligada: a recusa diz a ferramenta pelo nome, e não pelo título.
    web = false;
    events.length = 0;
    expect((await h.ask("/web! previsão do tempo", (e) => events.push(e))).text).toBe("web negada: a busca não aconteceu.");
    expect(events).toContainEqual({ type: "permission", tool: "WebSearch", decision: "denied" });
  }, AGENTE_MS);

  test("opções a mais vão junto, mas nunca trocam o isolamento (T8540)", async () => {
    const dir = tmp();
    const { h, opened } = fakeHost(dir, { sessionOptions: { persistSession: false, tools: ["Bash"], settingSources: ["user"] } });
    await h.start();
    const [created] = opened();
    expect(created!.params._meta).toEqual({ claudeCode: { options: { ...LEAN_SESSION_OPTIONS, persistSession: false, ...ISOLATION_META.claudeCode.options } } });
  }, AGENTE_MS);

  test("retomar a sessão manda o mesmo isolamento", async () => {
    const dir = tmp();
    const { h } = fakeHost(dir);
    await h.start();
    await h.stop();
    const { h: again, opened } = fakeHost(dir);
    await again.start();
    const resumed = opened().find((o) => o.method === "session/resume");
    expect(resumed!.params._meta).toEqual(SESSION_META);
    expect(resumed!.params.mcpServers).toEqual([]);
  }, AGENTE_MS);

  test("o processo do agente roda na pasta de trabalho dele", async () => {
    const dir = tmp();
    const { h } = fakeHost(dir);
    await h.start();
    await h.ask("oi");
    // O falso guarda as sessões na pasta onde roda: ela tem de ser a pasta de trabalho.
    expect(existsSync(path.join(dir, "agent", "work", ".fake-agent-sessions.json"))).toBe(true);
  }, AGENTE_MS);
});

describe("os erros", () => {
  test.each([
    ["/sem-login", "E_AGENT_NOT_LOGGED_IN", "não está logado"],
    ["/limite", "E_AGENT_LIMIT", "atingiu o limite de uso"],
    ["/sem-rede", "E_AGENT_OFFLINE", "Sem conexão com a internet"],
  ] as const)("%s chega como %s, com uma mensagem clara", async (prompt, code, words) => {
    const { h } = fakeHost(tmp());
    await h.start();
    const err = await rejection(h.ask(prompt));
    expect(err.code).toBe(code);
    expect(err.message).toContain(words);
    expect(err.message).toContain("Agente falso");
    expect(h.busy).toBe(false);
  });

  test("um agente que não existe chega como E_AGENT_NOT_INSTALLED, e nada fica aberto", async () => {
    const dir = tmp();
    const { h } = fakeHost(dir, { command: [path.join(dir, "nao-existe", "claude-agent-acp")] });
    const err = await rejection(h.start());
    expect(err.code).toBe("E_AGENT_NOT_INSTALLED");
    expect(err.message).toContain("não está instalado");
    expect(h.running).toBe(false);
  }, AGENTE_MS);

  test("o agente que cai no meio do pedido chega como E_AGENT_FAILED, sem travar", async () => {
    const { h } = fakeHost(tmp());
    await h.start();
    const err = await rejection(h.ask("/cai"));
    expect(err.code).toBe("E_AGENT_FAILED");
    expect(err.message).toContain("falhou ao responder");
    expect(h.busy).toBe(false);
  }, AGENTE_MS);

  test("depois de cair, o host volta a fechado: o pedido seguinte diz que falhou, e um start() abre de novo e retoma", async () => {
    const { h } = fakeHost(tmp());
    const first = await h.start();
    await rejection(h.ask("/cai"));
    expect(h.running).toBe(false);
    expect((await rejection(h.ask("oi"))).code).toBe("E_AGENT_FAILED");
    const again = await h.start();
    expect(again).toMatchObject({ sessionId: first.sessionId, resumed: true });
    expect((await h.ask("voltei")).text).toContain("turno 2");
  }, AGENTE_MS);

  test("um agente que sai antes da apresentação chega como E_AGENT_FAILED, e o processo é fechado", async () => {
    const { h } = fakeHost(tmp(), { command: [process.execPath, "-e", "process.exit(7)"] });
    const err = await rejection(h.start());
    expect(err.code).toBe("E_AGENT_FAILED");
    expect(h.running).toBe(false);
  }, AGENTE_MS);
});

describe("as opções da sessão: o modelo e o esforço (T8678)", () => {
  test("sem escolha da pessoa, o esforço vai no mais baixo que o modelo oferece (spec #19273, harry #19294)", async () => {
    const open = async (model: string) => {
      const dir = tmp();
      const h = new AgentHost({
        name: "Agente falso",
        command: FAKE_AGENT_COMMAND,
        dir: path.join(dir, "agent"),
        env: { ...process.env, KIWI_FAKE_AGENT_MODEL: model },
        configOptions: () => ({ model, effort: "default" }),
      });
      hosts.push(h);
      await h.start();
      return h.configValues.effort;
    };
    // O falso abre em "high"; o "Padrão" vira o "low", no modelo que tem o low.
    expect(await open("fable")).toBe("low");
    expect(await open("haiku")).toBe("low");
    // Um modelo sem nível de esforço continua sem.
    expect(await open("opus-legacy")).toBeUndefined();
  }, AGENTE_MS);

  test("a escolha da pessoa continua valendo", async () => {
    const dir = tmp();
    const h = new AgentHost({
      name: "Agente falso",
      command: FAKE_AGENT_COMMAND,
      dir: path.join(dir, "agent"),
      env: { ...process.env, KIWI_FAKE_AGENT_MODEL: "fable" },
      configOptions: () => ({ model: "fable", effort: "medium" }),
    });
    hosts.push(h);
    await h.start();
    expect(h.configValues.effort).toBe("medium");
  }, AGENTE_MS);

  test("o host aplica os valores do Kiwi ao abrir, só onde o atual é outro", async () => {
    const dir = tmp();
    const log = path.join(dir, "log.jsonl");
    const h = new AgentHost({
      name: "Agente falso",
      command: FAKE_AGENT_COMMAND,
      dir: path.join(dir, "agent"),
      env: { ...process.env, KIWI_FAKE_AGENT_LOG: log, KIWI_FAKE_AGENT_MODEL: "fable" },
      configOptions: () => ({ model: "default", effort: "high" }),
    });
    hosts.push(h);
    await h.start();
    expect(h.configValues).toEqual({ model: "default", effort: "high" });
    const sets = readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((l) => l.method === "session/set_config_option");
    expect(sets.map((l) => [l.params.configId, l.params.value])).toEqual([["model", "default"]]); // o esforço já era high
  }, AGENTE_MS);

  test("um valor que o agente não oferece fica de fora, e a sessão segue com o que tinha", async () => {
    const { h } = fakeHost(tmp());
    await h.start();
    expect(await h.applyConfig({ model: "nao-existe", effort: "low" })).toEqual({ applied: ["effort"], refused: ["model"] });
    expect(h.configValues).toEqual({ model: "fable", effort: "low" });
  }, AGENTE_MS);

  test("um agente que não responde ao abrir: o teto dá E_AGENT_FAILED claro, e o processo é fechado", async () => {
    const h = new AgentHost({ name: "Agente falso", command: ["/bin/sleep", "30"], dir: path.join(tmp(), "agent"), startTimeoutMs: 300 });
    hosts.push(h);
    const t0 = Date.now();
    const err = await rejection(h.start());
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(err.code).toBe("E_AGENT_FAILED");
    expect(err.detail).toContain("não abriu a sessão em 0 s");
    expect(h.running).toBe(false);
  }, AGENTE_MS);

  test("o killNow manda o SIGTERM na hora (a saída do app)", async () => {
    const { h } = fakeHost(tmp());
    await h.start();
    const pid = h.pid!;
    h.killNow();
    for (let i = 0; i < 100; i++) {
      try {
        process.kill(pid, 0);
      } catch {
        return;
      }
      await Bun.sleep(20);
    }
    throw new Error("o processo não saiu");
  }, AGENTE_MS);
});

describe("nada liga sozinho", () => {
  test("criar o host não abre o agente nem cria a pasta", () => {
    const dir = tmp();
    const { h } = fakeHost(dir);
    expect(h.running).toBe(false);
    expect(existsSync(path.join(dir, "agent"))).toBe(false);
  });

  test("pedir antes de abrir é um erro de uso, e não abre nada", async () => {
    const { h } = fakeHost(tmp());
    await expect(h.ask("oi")).rejects.toThrow("não está aberto");
    expect(h.running).toBe(false);
  }, AGENTE_MS);
});

describe("as ferramentas do Kiwi no host (spec #7496)", () => {
  const server = { type: "http" as const, name: "kiwi", url: "http://127.0.0.1:1/mcp", headers: [{ name: "X-Kiwi-Token", value: "t" }] };

  function kiwiHost(dir: string, env: Record<string, string> = {}) {
    const log = path.join(dir, "fake-log.jsonl");
    const h = new AgentHost({
      name: "Agente falso",
      command: FAKE_AGENT_COMMAND,
      dir: path.join(dir, "agent"),
      env: { ...process.env, KIWI_FAKE_AGENT_LOG: log, ...env },
      sessionOptions: { allowedTools: ["Bash"], tools: ["Bash"] },
      kiwiTools: { servers: () => [server], prefix: "mcp__kiwi__" },
    });
    hosts.push(h);
    const opened = () =>
      readFileSync(log, "utf8")
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l) as { method: string; params: Record<string, any> })
        .filter((l) => l.method !== "session/prompt");
    return { h, opened };
  }

  test("vai o servidor no session/new e o allowedTools só dele, por cima do que vier de fora", async () => {
    const { h, opened } = kiwiHost(tmp());
    await h.start();
    const p = opened().find((l) => l.method === "session/new")!.params;
    expect(p.mcpServers).toEqual([server]);
    expect(p._meta.claudeCode.options.allowedTools).toEqual(["mcp__kiwi__*"]);
    expect(p._meta.claudeCode.options.tools).toEqual([]);
  }, AGENTE_MS);

  test("um agente que não diz saber o HTTP do MCP não recebe o servidor", async () => {
    const { h, opened } = kiwiHost(tmp(), { KIWI_FAKE_AGENT_NO_MCP: "1" });
    await h.start();
    const p = opened().find((l) => l.method === "session/new")!.params;
    expect(p.mcpServers).toEqual([]);
    expect(p._meta.claudeCode.options.allowedTools).not.toContain("mcp__kiwi__*");
    expect(p._meta.claudeCode.options.tools).toEqual([]);
  }, AGENTE_MS);

  test("a permissão: aceita a ferramenta do Kiwi, recusa o Bash", async () => {
    const { h } = kiwiHost(tmp());
    await h.start();
    expect((await h.ask("/permissao-kiwi")).text).toBe("permissão: allow");
    const events: AgentEvent[] = [];
    expect((await h.ask("/permissao", (e) => events.push(e))).text).toBe("permissão: reject");
    expect(events).toContainEqual({ type: "permission", tool: "Bash", decision: "denied" });
  }, AGENTE_MS);
});

describe("o Gemini no host (spec #24666)", () => {
  const server = { type: "http" as const, name: "kiwi", url: "http://127.0.0.1:1/mcp", headers: [{ name: "X-Kiwi-Token", value: "t" }] };

  function geminiFake(dir: string, extra: Record<string, string> = {}, web?: { kinds: typeof GEMINI_WEB_KINDS; on: boolean }) {
    const log = path.join(dir, "fake-log.jsonl");
    const h = new AgentHost({
      name: "Gemini",
      kind: "gemini",
      command: FAKE_AGENT_COMMAND,
      dir: path.join(dir, "agent"),
      env: { ...process.env, KIWI_FAKE_AGENT_LOG: log, KIWI_FAKE_AGENT_FLAVOR: "gemini", ...extra },
      kiwiTools: { servers: () => [server], prefix: "mcp__kiwi__" },
      ...(web ? { webKinds: web.kinds, webTools: () => web.on } : {}),
    });
    hosts.push(h);
    const lines = () => readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { method: string; params: Record<string, any> });
    return { h, lines };
  }

  test("a sessão sem o _meta do Claude Code, e o servidor do Kiwi no session/new", async () => {
    const { h, lines } = geminiFake(tmp());
    await h.start();
    const p = lines().find((l) => l.method === "session/new")!.params;
    expect(p._meta).toBeUndefined();
    expect(p.mcpServers).toEqual([server]);
  }, AGENTE_MS);

  test("a ferramenta do Kiwi pelo nome do Gemini (_meta[\"gemini-cli\"].mcp): aceita, com o proceed_once dele", async () => {
    const { h } = geminiFake(tmp());
    await h.start();
    const events: AgentEvent[] = [];
    expect((await h.ask("/permissao-kiwi", (e) => events.push(e))).text).toBe("permissão: proceed_once");
    expect(events.filter((e) => e.type === "permission")).toEqual([]);
  }, AGENTE_MS);

  test("o Gemini com o `name` cru do ACP e o `_meta` dele: o nome do `_meta` vale, e a ferramenta do Kiwi passa (revisão do T235)", async () => {
    const { h } = geminiFake(tmp(), { KIWI_FAKE_AGENT_RAW_NAME: "1" });
    await h.start();
    const events: AgentEvent[] = [];
    expect((await h.ask("/permissao-kiwi", (e) => events.push(e))).text).toBe("permissão: proceed_once");
    expect(events.filter((e) => e.type === "permission")).toEqual([]);
  }, AGENTE_MS);

  test("com a web ligada, o Gemini só passa a busca e a página: o grep, o glob e o ls do tipo `search` seguem recusados (revisão do T557)", async () => {
    const { h } = geminiFake(tmp(), {}, { kinds: GEMINI_WEB_KINDS, on: true });
    await h.start();
    const ask = async (kind: string, title: string) => (await h.ask(`/pedido-gemini ${kind} ${title}`, () => {})).text;
    // Os títulos do Gemini CLI 0.72.0 (o `getDescription()` de cada uma).
    expect(await ask("search", 'Searching the web for: "receita de bolo"')).toBe("pedido: proceed_once");
    expect(await ask("fetch", "Fetching content from: https://exemplo.com")).toBe("pedido: proceed_once");
    expect(await ask("search", "'senha' within ./")).toBe("pedido: cancel");
    expect(await ask("search", "'**/*.env'")).toBe("pedido: cancel");
    expect(await ask("search", "Documentos")).toBe("pedido: cancel");
    // Com o título da web mas outro tipo, também não.
    expect(await ask("read", 'Searching the web for: "receita"')).toBe("pedido: cancel");
  }, AGENTE_MS);

  test("com a web desligada, nem a busca do Gemini passa", async () => {
    const { h } = geminiFake(tmp(), {}, { kinds: GEMINI_WEB_KINDS, on: false });
    await h.start();
    expect((await h.ask('/pedido-gemini search Searching the web for: "receita"', () => {})).text).toBe("pedido: cancel");
    expect((await h.ask("/pedido-gemini fetch Fetching content from: https://exemplo.com", () => {})).text).toBe("pedido: cancel");
  }, AGENTE_MS);

  test("o agy: o tipo `search` é a `search_web` (o formato dele não está na doc; a primeira trava é o `tools` do agente)", () => {
    expect(AGY_WEB_KINDS).toEqual([{ kind: "search", tool: "search_web" }]);
    expect(GEMINI_WEB_KINDS.find((k) => k.kind === "search")?.title).toBe("Searching the web for: ");
  });

  test("a sessão do Gemini fica em session-gemini.json, e a session.json antiga não vale para ele", async () => {
    const dir = tmp();
    mkdirSync(path.join(dir, "agent"), { recursive: true });
    writeFileSync(path.join(dir, "agent", "session.json"), JSON.stringify({ sessionId: "sessao-antiga-exemplo" }));
    const { h, lines } = geminiFake(dir);
    const s = await h.start();
    expect(s.resumed).toBe(false);
    expect(lines().map((l) => l.method)).not.toContain("session/load");
    expect(JSON.parse(readFileSync(sessionFileOf(path.join(dir, "agent"), "gemini"), "utf8")).sessionId).toBe(s.sessionId);
  }, AGENTE_MS);
});

describe("o onExit (revisão do T8956)", () => {
  test("avisa quando o agente cai sozinho, e não quando o Kiwi fecha com stop()", async () => {
    const dir = tmp();
    const exits: string[] = [];
    const h = new AgentHost({ name: "Agente falso", command: FAKE_AGENT_COMMAND, dir: path.join(dir, "agent"), onExit: (e) => exits.push(e.code) });
    hosts.push(h);
    await h.start();
    await h.ask("/cai").catch(() => {});
    for (const end = Date.now() + 5000; !exits.length && Date.now() < end; ) await Bun.sleep(10);
    expect(exits).toEqual(["E_AGENT_FAILED"]);
    await h.start();
    await h.stop();
    await Bun.sleep(100);
    expect(exits).toEqual(["E_AGENT_FAILED"]);
  }, AGENTE_MS);
});
