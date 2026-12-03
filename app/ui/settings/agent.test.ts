// Os textos da seção Agente (spec #8373, T8762), estado por estado. A tela inteira roda no roteiro
// `scripts/ui-scripts/ajustes-agente.json`, com o agente falso.

import { DEFAULT_AGENT_ROUTINES } from "../../src/shared/agent-routines.ts";
import { DEFAULT_SUMMARY_SETTINGS } from "../../src/shared/summary-settings.ts";
import { describe, expect, test } from "bun:test";

import { translate } from "../../src/shared/i18n/index.ts";
import type { AgentStatus, AgentTurnEvent } from "../../src/shared/ui-contract.ts";
import { DEFAULT_AGENT_MEETING_SETTINGS } from "../../src/store/settings.ts";
import {
  prepareHint,
  adapterLine,
  applyTurn,
  canTest,
  claudeLine,
  consentText,
  IDLE_TEST,
  effortHint,
  effortOptions,
  effortValue,
  economyHint,
  agentLine,
  AGENTS,
  KIND_OPTIONS,
  kindHint,
  kindOf,
  programOf,
  switchText,
  webHint,
  modelAbout,
  modelHint,
  modelOptions,
  noticeHint,
  switchHint,
  TEST_HINT,
  type TestState,
} from "./agentText.ts";

const base: AgentStatus = {
  name: "Claude Code",
  kind: "claude",
  enabled: false,
  consented: false,
  economy: false,
  meetings: DEFAULT_AGENT_MEETING_SETTINGS,
  routines: DEFAULT_AGENT_ROUTINES,
  summary: DEFAULT_SUMMARY_SETTINGS,
  instructions: "",
  webSearch: true,
  terminalMcp: { source: "claude", servers: [] },
  onboarding: { state: "pending", step: 1 },
  claude: { installed: true, version: "2.1.322", loggedIn: true, method: "claude.ai", versionOk: true },
  gemini: null,
  adapter: { version: "0.106.0", phase: "missing" },
  program: "closed",
  busy: false,
  controlShortcut: false,
  showSpokenText: false,
  catSpeaks: false,
  model: "default",
  effort: "default",
  effortByModel: {},
  session: null,
  models: [],
  efforts: {},
};

describe("o Claude Code instalado", () => {
  test("conferindo, antes da primeira leitura", () => {
    expect(claudeLine("Claude Code", null)).toEqual({ text: "Conferindo o Claude Code…", ok: false });
  });

  test("pronto: a versão e o login, e o Kiwi nunca vê a senha", () => {
    const l = claudeLine("Claude Code", base.claude);
    expect(l.ok).toBe(true);
    expect(l.text).toBe("Claude Code 2.1.322 instalado e logado com a sua conta do Claude. O login é dele: o Kiwi Notes nunca vê a sua senha.");
  });

  test("não instalado: o que fazer", () => {
    const l = claudeLine("Claude Code", { installed: false, loggedIn: false, versionOk: false });
    expect(l.ok).toBe(false);
    expect(l.text).toContain("não está instalado neste Mac");
    expect(l.text).toContain("Tentar de novo");
  });

  test("não logado: diz como entrar pelo próprio Claude Code, sem o Kiwi pedir senha", () => {
    const l = claudeLine("Claude Code", { installed: true, version: "2.1.322", loggedIn: false, versionOk: true });
    expect(l.ok).toBe(false);
    expect(l.text).toContain("não está logado");
    expect(l.text).toContain("digite “claude”");
    expect(l.text).toContain("O Kiwi Notes nunca pede a sua senha.");
  });

  test("o aviso de versão: antigo (atualize) e de série nova (espere o Kiwi)", () => {
    const old = claudeLine("Claude Code", { installed: true, version: "2.0.9", loggedIn: true, versionOk: false, versionError: "E_AGENT_TOO_OLD" });
    expect(old.text).toBe("O Claude Code 2.0.9 é mais antigo que o que o Kiwi Notes precisa. No Terminal, digite “claude update” e toque em Tentar de novo.");
    const newer = claudeLine("Claude Code", { installed: true, version: "3.0.0", loggedIn: true, versionOk: false, versionError: "E_AGENT_TOO_NEW" });
    expect(newer.text).toContain("série nova");
    expect(newer.text).toContain("atualização do Kiwi Notes");
    expect(old.ok || newer.ok).toBe(false);
  });

  test("a versão vem antes do login: um Claude Code antigo e deslogado pede para atualizar primeiro", () => {
    expect(claudeLine("Claude Code", { installed: true, version: "2.0.9", loggedIn: false, versionOk: false, versionError: "E_AGENT_TOO_OLD" }).text).toContain(
      "claude update",
    );
  });
});

describe("os dois agentes (spec #24666)", () => {
  const gemini: AgentStatus = {
    ...base,
    kind: "gemini",
    name: "Gemini",
    enabled: true,
    consented: true,
    gemini: { installed: true, version: "0.70.0", loggedIn: true, versionOk: true },
  };

  test("a linha do Gemini: instalar, atualizar e entrar pelo próprio Antigravity (spec #25046), sem o Kiwi pedir senha nem chave", () => {
    expect(agentLine("gemini", "Gemini", null).text).toBe("Conferindo o Gemini…");
    expect(agentLine("gemini", "Gemini", { installed: false, loggedIn: false, versionOk: false }).text).toContain("Instale o Antigravity CLI (antigravity.google)");
    const old = agentLine("gemini", "Gemini", { installed: true, version: "0.1.0", loggedIn: true, versionOk: false, versionError: "E_AGENT_TOO_OLD" });
    expect(old).toEqual({ text: expect.stringContaining("Atualize o Antigravity CLI"), ok: false });
    const out = agentLine("gemini", "Gemini", { installed: true, version: "0.70.0", loggedIn: false, versionOk: true });
    expect(out.ok).toBe(false);
    expect(out.text).toContain("Abra o Antigravity no Terminal e entre com a sua conta");
    // O comando que a pessoa digita no Terminal: sem login, é o que diz o que fazer.
    expect(out.text).toContain("(digite “agy”)");
    expect(out.text).not.toContain("Gemini CLI");
    expect(out.text).toContain("nunca pede a sua senha nem a sua chave");
    expect(out.text).not.toContain("claude");
    expect(agentLine("gemini", "Gemini", gemini.gemini).text).toBe("Gemini 0.70.0 instalado e logado. O login é dele: o Kiwi Notes nunca vê a sua senha.");
  });

  test("o login que o Gemini ainda não disse não vira \"não logado\", e o Testar fica liberado", () => {
    const unknown = { installed: true, version: "0.70.0", loggedIn: false, versionOk: true, loginKnown: false as const };
    const l = agentLine("gemini", "Gemini", unknown);
    expect(l.ok).toBe(true);
    expect(l.text).toContain("O login se confere no primeiro pedido");
    expect(l.text).not.toContain("não está logado");
    expect(canTest({ ...gemini, gemini: unknown })).toBe(true);
  });

  test("o Gemini testa sem o adaptador, e o Claude pronto não conta quando o escolhido é o Gemini", () => {
    expect(gemini.adapter.phase).toBe("missing");
    expect(canTest(gemini)).toBe(true);
    expect(canTest({ ...gemini, gemini: null, adapter: { version: "0.106.0", phase: "ready" } })).toBe(false);
    expect(canTest({ ...gemini, gemini: { ...gemini.gemini!, loggedIn: false } })).toBe(false);
    expect(canTest({ ...gemini, enabled: false })).toBe(false);
    // E o contrário: com o Claude escolhido, o Gemini pronto não conta.
    expect(canTest({ ...gemini, kind: "claude", name: "Claude Code", claude: null })).toBe(false);
  });

  test("o estado de cada um sai do programa certo, e um engine sem `kind` é o Claude", () => {
    expect(programOf(gemini)).toBe(gemini.gemini);
    expect(programOf({ ...gemini, kind: "claude" })).toBe(gemini.claude);
    expect(kindOf({})).toBe("claude");
    expect(kindOf(gemini)).toBe("gemini");
  });

  test("a escolha diz para onde o texto vai, e a troca pede a confirmação com o nome do novo", () => {
    expect(KIND_OPTIONS.map((o) => o.label)).toEqual(["Claude Code", "Gemini (Antigravity)"]);
    expect(kindHint("gemini", true)).toContain("vale a política de dados da Google");
    expect(kindHint("claude", true)).toContain("vale a política de dados da Anthropic");
    expect(kindHint("gemini", false)).toStartWith("Desligado: nada vai para o Gemini (Antigravity).");
    expect(switchText("gemini")).toEqual({ title: "Trocar para o Gemini (Antigravity)", yes: "Trocar para o Gemini (Antigravity)" });
  });

  test("os textos com o nome do agente: a web e o Esforço do onboarding", () => {
    expect(webHint({ webSearch: true, name: "Gemini" })).toContain("feita pelo Gemini");
    expect(prepareHint("opening", "Gemini")).toBe("Abrindo o Gemini para ver os níveis de esforço deste modelo…");
  });
});

describe("o interruptor e o adaptador", () => {
  test("desligado de fábrica: ligar mostra o aviso antes", () => {
    expect(switchHint(base)).toBe("Desligado. Ligar mostra antes o que vai para o Claude Code e o que nunca vai.");
    expect(switchHint({ ...base, consented: true })).toBe("Desligado. Nada vai para o Claude Code.");
    expect(switchHint({ ...base, enabled: true, consented: true })).toContain("Ligado.");
    expect(switchHint(base, true)).toBe("Leia abaixo o que vai para o Claude Code e confirme para ligar.");
  });

  test("falta baixar, baixando com a porcentagem, pronto, cancelado e o erro do engine", () => {
    expect(adapterLine(base)).toBe("Falta baixar o adaptador do Claude Code (4,4 MB), uma vez só. Nada seu vai junto.");
    expect(adapterLine({ ...base, adapter: { version: "0.106.0", phase: "downloading", done: 1_117_000, total: 4_468_000 } })).toBe(
      "Baixando o adaptador: 25% de 4,5 MB.",
    );
    expect(adapterLine({ ...base, adapter: { version: "0.106.0", phase: "ready" } })).toContain("sem outra cópia");
    expect(adapterLine({ ...base, adapter: { version: "0.106.0", phase: "error", error: { code: "E_ADAPTER_CANCELLED", message: "x" } } })).toBe(
      "Download cancelado. Nada foi instalado.",
    );
    const offline = "Sem conexão com a internet. O Kiwi Notes precisa de rede para baixar o adaptador do Claude Code.";
    expect(adapterLine({ ...base, adapter: { version: "0.106.0", phase: "error", error: { code: "E_ADAPTER_OFFLINE", message: offline } } })).toBe(offline);
  });
});

describe("o modelo", () => {
  const models = [
    { value: "default", name: "Default (recommended)", description: "Sonnet · Best for everyday, complex tasks" },
    { value: "opus", name: "Opus" },
  ];

  test("antes do primeiro pedido: só o padrão, e diz que a lista vem depois", () => {
    expect(modelOptions(base)).toEqual([{ value: "default", label: "Padrão do Claude Code" }]);
    expect(modelHint(base)).toBe("Um modelo maior gasta mais do seu plano. A lista completa aparece depois do primeiro pedido.");
  });

  test("com a lista do agente: o padrão com o nome do Kiwi, e a descrição do escolhido na dica", () => {
    expect(modelOptions({ ...base, models })).toEqual([
      { value: "default", label: "Padrão do Claude Code" },
      { value: "opus", label: "Opus" },
    ]);
    expect(modelHint({ ...base, models })).toBe("Sonnet · o melhor para o dia a dia e tarefas complexas. Um modelo maior gasta mais do seu plano.");
    expect(modelHint({ ...base, model: "opus", models })).toBe("Um modelo maior gasta mais do seu plano.");
  });

  test("um modelo guardado que o agente não oferece mais continua na lista, para não sumir da tela", () => {
    expect(modelOptions({ ...base, model: "antigo", models }).map((o) => o.value)).toEqual(["antigo", "default", "opus"]);
  });
});

describe("o esforço de cada modelo (spec #16793)", () => {
  const efforts = {
    sonnet: [
      { value: "default", name: "Default" },
      { value: "low", name: "Low" },
      { value: "medium", name: "Medium" },
      { value: "high", name: "High" },
    ],
    opus: [
      { value: "default", name: "Default" },
      { value: "xhigh", name: "Xhigh" },
      { value: "max", name: "Max" },
      { value: "ultra-think", name: "Ultra Think" },
    ],
    "opus-legacy": [],
  };

  test("as escolhas do modelo escolhido, em português, e o nome do agente quando o Kiwi não tem a tradução", () => {
    expect(effortOptions({ ...base, model: "sonnet", efforts })).toEqual([
      { value: "default", label: "Padrão" },
      { value: "low", label: "Baixo" },
      { value: "medium", label: "Médio" },
      { value: "high", label: "Alto" },
    ]);
    expect(effortOptions({ ...base, model: "opus", efforts })?.map((o) => o.label)).toEqual(["Padrão", "Muito alto", "Máximo", "Ultra Think"]);
  });

  test("um esforço salvo que o modelo não tem não aparece como se valesse: o seletor mostra o que vale, e a linha diz (revisão #17024)", () => {
    // A migração: o ajuste antigo com `effort: "high"`, e o haiku, que vai até `medium`.
    const haiku = { ...efforts, haiku: [{ value: "low", name: "Low" }, { value: "medium", name: "Medium" }] };
    const s = { ...base, model: "haiku", effort: "high", efforts: haiku };
    expect(effortOptions(s)?.map((o) => o.value)).not.toContain("high");
    // Sem a sessão no modelo: o Padrão. Com ela: o esforço que o agente diz.
    expect(effortValue(s)).toBe("default");
    expect(effortHint(s)).toContain("O nível salvo, Alto, não existe neste modelo: vale o Padrão.");
    const live = { ...s, session: { model: "haiku", effort: "medium" } };
    expect(effortValue(live)).toBe("medium");
    expect(effortHint(live)).toContain("O nível salvo, Alto, não existe neste modelo: vale o Médio.");
    // O salvo que o modelo tem é o que aparece, sem a frase.
    expect(effortValue({ ...s, effort: "low" })).toBe("low");
    expect(effortHint({ ...s, effort: "low" })).not.toContain("não existe neste modelo");
  });

  test("o Padrão está sempre na lista, também quando o agente não manda o default (revisão #17024)", () => {
    const haiku = { haiku: [{ value: "low", name: "Low" }, { value: "medium", name: "Medium" }] };
    expect(effortOptions({ ...base, model: "haiku", efforts: haiku })).toEqual([
      { value: "default", label: "Padrão" },
      { value: "low", label: "Baixo" },
      { value: "medium", label: "Médio" },
    ]);
    expect(effortValue({ ...base, model: "haiku", effort: "default", efforts: haiku })).toBe("default");
  });

  test("um modelo sem esforço não tem seletor, e a linha diz por quê; um modelo ainda não usado diz quando aparece", () => {
    expect(effortOptions({ ...base, model: "opus-legacy", efforts })).toEqual([]);
    expect(effortHint({ ...base, model: "opus-legacy", efforts })).toBe("Este modelo não tem nível de esforço: ele responde sempre do mesmo jeito.");
    expect(effortOptions({ ...base, model: "haiku", efforts })).toBeNull();
    expect(effortHint({ ...base, model: "haiku", efforts })).toBe("As opções de esforço deste modelo aparecem depois do primeiro pedido com ele.");
  });

  test("um agente que não manda esforço em modelo nenhum: a linha diz que é ele que não deixa escolher (T25553)", () => {
    const gemini = { ...base, kind: "gemini" as const, name: "Gemini (Antigravity)" };
    const none = { default: [], "gemini-hydrogen": [] };
    expect(effortOptions({ ...gemini, model: "default", efforts: none })).toEqual([]);
    expect(effortHint({ ...gemini, model: "default", efforts: none })).toBe("O Gemini (Antigravity) não deixa escolher o esforço: ele decide sozinho quanto pensar.");
    // Um modelo do mesmo agente com esforço: aí é só este modelo que não tem.
    expect(effortHint({ ...gemini, model: "default", efforts: { ...none, "gemini-argon": [{ value: "low", name: "Low" }] } })).toBe(
      "Este modelo não tem nível de esforço: ele responde sempre do mesmo jeito.",
    );
  });

  test("o Padrão só promete o mais baixo quando o modelo tem um nível que o Kiwi conhece; senão, vale o que o agente escolhe (T25729)", () => {
    const what = "Mais esforço pensa mais antes de responder e gasta mais do seu plano. Fica salvo para este modelo e vale a partir do próximo pedido.";
    // Com nível conhecido (low…max), o host leva o Padrão ao mais baixo: a frase continua.
    expect(effortHint({ ...base, model: "sonnet", efforts })).toBe(`${what} No Padrão, vale o nível mais baixo do modelo, o que gasta menos.`);
    // O agy, com níveis que o Kiwi não conhece: o host deixa o esforço com que ele abriu, e a frase não promete o mais baixo.
    const gemini = { ...base, kind: "gemini" as const, name: "Gemini (Antigravity)", model: "default" };
    const agy = { default: [{ value: "fake_low", name: "Pouco" }, { value: "fake_high", name: "Muito" }] };
    expect(effortHint({ ...gemini, efforts: agy })).toBe(`${what} No Padrão, vale o esforço que o Gemini (Antigravity) escolhe.`);
    // Um nível escolhido: sem a frase do Padrão, nos dois casos.
    expect(effortHint({ ...gemini, efforts: agy, effort: "fake_low" })).toBe(what);
  });

  test("a frase de antes da lista em Ajustes: abrindo com o nome do agente, e a falha sem mandar a pessoa a Ajustes (T25729)", () => {
    expect(prepareHint("opening", "Gemini (Antigravity)", true)).toBe("Abrindo o Gemini (Antigravity) para ver os níveis de esforço deste modelo…");
    expect(prepareHint("failed", "Gemini (Antigravity)", true)).toBe(
      "Não deu para abrir o Gemini (Antigravity) agora, então fica no Padrão. Os níveis deste modelo aparecem depois do primeiro pedido com ele.",
    );
    // O do onboarding continua mandando a Ajustes.
    expect(prepareHint("failed", "Gemini (Antigravity)")).toContain("Dá para trocar em Ajustes › Agente");
  });

  test("a linha do Esforço, e a do modo econômico, dizem que no econômico vale o esforço do modelo barato", () => {
    const what = "Mais esforço pensa mais antes de responder e gasta mais do seu plano. Fica salvo para este modelo e vale a partir do próximo pedido.";
    // No Padrão (spec #19273), a linha diz que vale o mais baixo; com um nível escolhido, não.
    const lowest = " No Padrão, vale o nível mais baixo do modelo, o que gasta menos.";
    expect(effortHint({ ...base, model: "sonnet", efforts })).toBe(`${what}${lowest}`);
    expect(effortHint({ ...base, model: "sonnet", efforts, effort: "high" })).toBe(what);
    expect(effortHint({ ...base, model: "sonnet", efforts, economy: true })).toBe(`${what}${lowest} Com o modo econômico ligado, vale o esforço salvo do modelo mais barato.`);
    expect(economyHint(base)).toContain("O esforço é o que você salvou para o modelo barato.");
    expect(economyHint({ ...base, economy: true })).toContain("O esforço é o que você salvou para o modelo barato.");
  });

  test("a descrição do modelo fica toda em português: o que o Kiwi traduz entra, um nome de modelo fica, o resto sai", () => {
    // A linha que o harry viu misturada (#16793): "Most efficient for simpler tasks. Um modelo maior…".
    expect(modelHint({ ...base, model: "haiku", models: [{ value: "haiku", name: "Haiku", description: "Most efficient for simpler tasks" }] })).toBe(
      "O mais econômico, para tarefas simples. Um modelo maior gasta mais do seu plano.",
    );
    expect(modelAbout("Opus 5 · Legacy")).toBe("Opus 5 · versão antiga");
    expect(modelAbout("Opus 5.5 · 1M context - best for everyday, complex tasks")).toBe("Opus 5.5 · contexto de 1M · o melhor para o dia a dia e tarefas complexas");
    expect(modelAbout("Fastest for quick answers.")).toBe("O mais rápido, para respostas curtas");
    // Uma frase nova, em inglês, sai inteira em vez de misturar as línguas.
    expect(modelAbout("Sonnet 5.5 · $3/$15 per Mtok")).toBe("Sonnet 5.5");
    expect(modelAbout("Brand new phrasing")).toBe("");
    expect(modelAbout(undefined)).toBe("");
  });
});

describe("o Testar", () => {
  const ev = (e: Record<string, unknown>) => ({ id: "t1", ...e }) as AgentTurnEvent;
  const run = (events: AgentTurnEvent[], from: TestState = IDLE_TEST) => events.reduce((t, e) => applyTurn(t, e, "Claude Code"), from);

  test("o status ao vivo e a resposta", () => {
    const mid = run([ev({ type: "started" }), ev({ type: "status", status: "opening" })]);
    expect(mid).toMatchObject({ id: "t1", phase: "running", status: "Abrindo o Claude Code…" });
    expect(run([ev({ type: "status", status: "thinking" })], mid).status).toBe("Pensando…");
    expect(run([ev({ type: "status", status: "running", tool: "Read" })], mid).status).toBe("Usando Read…");
    const done = run([ev({ type: "text", text: "Oi" }), ev({ type: "text", text: "!" }), ev({ type: "done", stopReason: "end_turn", text: "Oi!" })], mid);
    expect(done).toMatchObject({ phase: "done", status: "", text: "Oi!" });
  });

  test("cancelado e erro, com a mensagem do engine", () => {
    const mid = run([ev({ type: "started" }), ev({ type: "text", text: "meio" })]);
    expect(run([ev({ type: "done", stopReason: "cancelled", text: "" })], mid)).toMatchObject({ phase: "cancelled", status: "Cancelado.", text: "meio" });
    const err = run([ev({ type: "error", code: "E_AGENT_LIMIT", message: "O Claude Code atingiu o limite de uso da sua conta." })], mid);
    expect(err).toMatchObject({ phase: "error", error: { code: "E_AGENT_LIMIT" } });
  });

  test("a permissão recusada aparece no status: o agente só lê as notas e as reuniões", () => {
    expect(run([ev({ type: "started" }), ev({ type: "permission", tool: "Bash", decision: "denied" })]).status).toBe(
      "Recusei o Bash: o agente só usa as suas notas e reuniões, pelo Kiwi Notes.",
    );
  });

  test("as ferramentas do Kiwi dizem o que foi lido ou procurado (spec #7496)", () => {
    const mid = run([ev({ type: "started" })]);
    const st = (tool: string, target?: string) => run([ev({ type: "status", status: "running", tool, ...(target ? { target } : {}) })], mid).status;
    expect(st("notes_read", "Projetos/Kiwi.md")).toBe("Lendo Projetos/Kiwi.md…");
    expect(st("notes_read", "Projetos/Kiwi.md › Prazo")).toBe("Lendo Projetos/Kiwi.md › Prazo…");
    expect(st("notes_search", '"prazo"')).toBe('Procurando "prazo" nas notas…');
    expect(st("notes_outline", "Projetos/Kiwi.md")).toBe("Vendo o sumário de Projetos/Kiwi.md…");
    expect(st("notes_list", "Projetos")).toBe("Olhando Projetos…");
    expect(st("meetings_list")).toBe("Vendo as reuniões…");
    expect(st("meetings_get", "Reuniões/Orçamento.md")).toBe("Lendo a reunião Reuniões/Orçamento.md…");
    expect(st("projects_list")).toBe("Vendo os projetos…");
    expect(st("project_status", "Kiwi")).toBe("Vendo o projeto Kiwi…");
    expect(st("project_status")).toBe("Vendo um projeto…");
    expect(st("Read")).toBe("Usando Read…");
  });

  test("as ferramentas de escrita dizem o que estão mudando (spec #8356)", () => {
    const mid = run([ev({ type: "started" })]);
    const st = (tool: string, target?: string) => run([ev({ type: "status", status: "running", tool, ...(target ? { target } : {}) })], mid).status;
    expect(st("notes_create", "Projetos/Novo.md")).toBe("Criando Projetos/Novo.md…");
    expect(st("notes_append", "Projetos/Kiwi.md › Prazo")).toBe("Acrescentando em Projetos/Kiwi.md › Prazo…");
    expect(st("notes_write", "Projetos/Kiwi.md")).toBe("Escrevendo em Projetos/Kiwi.md…");
    expect(st("notes_write")).toBe("Escrevendo numa nota…");
  });

  test("a dica do Testar diz que o agente lê e muda as notas, onde fica o texto de antes, e que as senhas e os tokens ficam de fora (spec #9818)", () => {
    expect(TEST_HINT).toContain("ler e mudar as suas notas");
    expect(TEST_HINT).toContain("ler as reuniões");
    expect(TEST_HINT).toContain("não apaga nada");
    expect(TEST_HINT).toContain("Versões da nota");
    expect(TEST_HINT).toContain("ficam de fora, trocados por um marcador");
    expect(TEST_HINT).not.toContain("não muda nada");
  });

  test("sem pedido próprio, um evento atrasado de um pedido antigo não entra; só o started abre um teste (revisão)", () => {
    expect(applyTurn(IDLE_TEST, { id: "antigo", type: "done", stopReason: "cancelled", text: "" }, "Claude Code")).toBe(IDLE_TEST);
    expect(applyTurn(IDLE_TEST, { id: "antigo", type: "text", text: "velho" }, "Claude Code")).toBe(IDLE_TEST);
    const sending: TestState = { ...IDLE_TEST, phase: "running", status: "Mandando o pedido…" };
    expect(applyTurn(sending, { id: "novo", type: "started" }, "Claude Code")).toMatchObject({ id: "novo", phase: "running" });
  });

  test("os eventos de outro pedido ficam de fora", () => {
    const mid = run([ev({ type: "started" })]);
    expect(applyTurn(mid, { id: "outro", type: "text", text: "x" }, "Claude Code")).toBe(mid);
  });

  test("só dá para testar com o Claude Code pronto, ligado e com o adaptador baixado", () => {
    const ready: AgentStatus = { ...base, enabled: true, consented: true, adapter: { version: "0.106.0", phase: "ready" } };
    expect(canTest(ready)).toBe(true);
    expect(canTest({ ...ready, enabled: false })).toBe(false);
    expect(canTest({ ...ready, adapter: { version: "0.106.0", phase: "missing" } })).toBe(false);
    expect(canTest({ ...ready, claude: { ...ready.claude!, loggedIn: false } })).toBe(false);
    expect(canTest({ ...ready, claude: { ...ready.claude!, versionOk: false } })).toBe(false);
    expect(canTest({ ...ready, claude: null })).toBe(false);
  });
});

describe("a tela de aviso e a regra de privacidade (ADR 0011)", () => {
  test("o texto da tela é o do ADR 0011, com o nome e a empresa do agente", async () => {
    const adr = await Bun.file(new URL("../../../docs/adr/0011-agente-e-privacidade.md", import.meta.url)).text();
    const t = consentText("Claude Code");
    expect(t.title).toBe("Antes de ligar o Claude Code");
    const fromAdr = (line: string) => line.replaceAll("Claude Code", "{agente}").replaceAll("Anthropic", "{empresa}");
    for (const line of [...t.goes, ...t.never, ...t.who]) expect(adr).toContain(fromAdr(line));
  });

  test("com o Gemini, a tela diz o Google e não fala em adaptador (spec #24666)", async () => {
    const adr = await Bun.file(new URL("../../../docs/adr/0011-agente-e-privacidade.md", import.meta.url)).text();
    const t = consentText(AGENTS.gemini.name, AGENTS.gemini.company, AGENTS.gemini.adapter);
    expect(t.title).toBe("Antes de ligar o Gemini (Antigravity)");
    expect(t.who.join(" ")).toContain("vale a política de dados da Google");
    expect(t.who.join(" ")).not.toContain("adaptador");
    const fromAdr = (line: string) => line.replaceAll(AGENTS.gemini.name, "{agente}").replaceAll("Google", "{empresa}");
    for (const line of [...t.goes, ...t.never, ...t.who]) expect(adr).toContain(fromAdr(line));
  });

  // A regra vive no catálogo desde o spec #28171 (T28297): `privacy.rule`, nas duas línguas.
  test("a regra nova nos Ajustes e no Sobre", async () => {
    expect(translate("pt", "privacy.rule")).toBe("Tudo é local, menos o agente que você escolher");
    expect(translate("en", "privacy.rule")).toBe("Everything is local, except the agent you choose");
    const settings = await Bun.file(new URL("./Settings.tsx", import.meta.url)).text();
    const about = await Bun.file(new URL("../hub/About.tsx", import.meta.url)).text();
    expect(settings).not.toContain("100% local");
    expect(settings).toContain(`"privacy.rule"`);
    expect(about).toContain(`"privacy.rule"`);
  });
});

test("a linha do aviso (spec #9839): o botão antes de pedir, o liga/desliga com a permissão, e onde mudar quando negada", () => {
  expect(noticeHint({ permission: "notDetermined", enabled: true }, false)).toContain("O macOS pergunta uma vez quando você liga.");
  expect(noticeHint({ permission: "notDetermined", enabled: true }, true)).toBe("O macOS está perguntando se o Kiwi Notes pode mandar notificações.");
  expect(noticeHint({ permission: "allowed", enabled: true }, false)).toContain("nunca o trecho");
  expect(noticeHint({ permission: "allowed", enabled: false }, false)).toContain("Desligado");
  expect(noticeHint({ permission: "denied", enabled: true }, false)).toContain("Ajustes do Sistema › Notificações › Kiwi Notes");
  expect(noticeHint({ permission: "unavailable", enabled: true }, false)).toContain("não estão disponíveis");
});

test("Pesquisar na web (spec #11908): o texto diz o que muda e que o Kiwi não chama serviço", async () => {
  const { WEB_LABEL, webHint, toolStatus } = await import("./agentText.ts");
  expect(WEB_LABEL).toBe("Pesquisar na web");
  expect(webHint({ webSearch: false })).toStartWith("Desligado: o Kiwi Notes recusa a busca");
  expect(webHint({ webSearch: true })).toContain("O Kiwi Notes não chama nenhum serviço");
  expect(toolStatus("web")).toBe("Pesquisando na web…");
  expect(toolStatus("notes_edit", "Ideias")).toBe("Trocando um trecho em Ideias…");
  expect(toolStatus("notes_section_merge")).toBe("Arrumando as seções de uma nota…");
});

test("o Esforço no onboarding antes de o agente dizer as opções: abrindo, ou Padrão com o porquê (spec #16793)", () => {
  expect(prepareHint("opening")).toContain("Abrindo o Claude Code");
  expect(prepareHint("failed")).toContain("fica no Padrão");
  expect(prepareHint("failed")).toContain("Ajustes › Agente");
});
