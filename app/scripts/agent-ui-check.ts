// A seção Agente dos Ajustes (spec #8373, T8762), de ponta a ponta e fora da tela: o headless com o agente falso e um
// registro do npm falso, lento e local (as chaves de teste do #8339, que só valem no headless), e a janela de verdade num
// WebKit headless. Nada abre o Claude Code nem vai à internet.
//
//   bun scripts/agent-ui-check.ts [pasta-dos-prints]
//
// Roda os roteiros de `scripts/ui-scripts/`:
// - `ajustes-agente.json`: ligar com a tela do aviso, baixar, cancelar e tentar de novo, testar, cancelar no meio, os
//   erros do agente, trocar o modelo, desligar e remover;
// - `ajustes-agente-estado.json`, com o `claude` falso não instalado, não logado e numa versão antiga;
// - `ajustes-agente-sem-rede.json`, com o registro fora do ar;
// - `ajustes-agente-gemini-esforco*.json` (T25729): o Esforço do Gemini aparece na hora, sem pedido, ao escolher o
//   Gemini, ao trocar de modelo e com o app reaberto num modelo que nunca abriu numa sessão;
// - `ajustes-agente-notas.json` (spec #7496): o Testar pergunta sobre uma nota, e o agente falso lê pelas ferramentas
//   do Kiwi ("Lendo Projetos/Kiwi.md…");
// - a escrita (spec #8356), na janela Notas: com a nota aberta, o agente falso acrescenta numa seção, troca outra com a
//   versão lida e cria uma nota nova, e a janela mostra cada mudança. O roteiro é montado aqui, com a versão da nota.
// - o desfazer (spec #9353), na janela Notas: o agente falso troca o prazo e cria uma nota, cada um num pedido; com a
//   nota aberta, o `agent.undo` volta o texto de antes, e a nota criada sai da árvore (vai para a Lixeira). O roteiro é
//   montado depois dos pedidos, com o id de cada um.
// - a tela "Atividade do agente" (spec #9480), em Ajustes › Agente: cinco pedidos do agente falso (só leu; trocou o
//   prazo; duas escritas na mesma nota; criou uma nota; acrescentou numa nota que a pessoa editou depois), a lista, o
//   [Ver] da 1ª de duas escritas, os desfazer recusados com o motivo, o pedido inteiro desfeito, um desfazer de fora
//   que a lista vê sozinha, um pedido novo que aparece sozinho, o agente desligado, o teclado e o escuro. O roteiro é
//   montado depois dos pedidos, com o id de cada um. E a seção vazia, com o agente desligado (`atividade-vazia`), e o
//   pedido que passa dos 30 dias com a tela aberta (`atividade-prazo`).
// - o filtro do guardrail (spec #9818), em Ajustes › Agente: uma nota com um token e uma senha inventados; o agente
//   falso lê (e recebe os marcadores), troca a seção da senha sem o marcador, e um pedido chega com um token colado. A
//   Atividade diz quantos segredos o Kiwi segurou e onde, e avisa a escrita que tirou um segredo (`guardrail`).
// - a pergunta na dúvida (spec #9873), na janela principal: o cartão com o trecho, "Pode mandar", um cartão com duas
//   dúvidas e "É tudo segredo" (no escuro), uma dúvida sem resposta no prazo, que vai para a Atividade, a resposta
//   depois e a lista "O que você já respondeu" (`duvida`); a linha do aviso quando o agente espera (`aviso` e
//   `aviso-negado`, spec #9839), com o aviso falso.
// - `ajustes-gato-fala.json` (spec #26687, T26736): "O gato fala" desligado por padrão; abrir os Ajustes e ligar não
//   baixam nada; o botão com o tamanho, o andamento, cancelar, baixar de novo, "Preparando" e "Pronta", desligar e
//   remover. A voz vem de um servidor falso e local (a chave `KIWI_CAT_VOICE_MANIFEST`), com um modelo e duas vozes
//   inventados, e o `kiwi-voice` é o falso: nada fala. As vozes (T27778): o idioma, só as vozes dele, o "Usar" que grava
//   o `kiwicat.voz`, o Ouvir (Parar enquanto toca, numa saída muda) sem mudar a escolhida, e a PT-1, a padrão, que abre no Português.
// - `ajustes-agente-ingles.json` (T29271): o agente pronto e o app em inglês; os rótulos, a cor do gato, o Testar e o
//   medidor em inglês, e nenhum rótulo em português.
// - `ajustes-agente-mcp.json` (T560, spec #104, L5): os servidores MCP do terminal numa casa inventada
//   (`KIWI_MCP_HOME`): a lista com o nome e o tipo, todos desligados, o aviso, nenhum valor do `env`, dos headers, da URL
//   nem do comando na tela, e ligar um.
// Sai com 1 se algum roteiro falhar. `KIWI_AGENT_UI_ONLY=escrita` roda só um cenário (pelo nome).

import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { fakeRegistry } from "../src/agent/fake/registry.ts";

const app = path.resolve(import.meta.dir, "..");
const scripts = path.join(app, "scripts", "ui-scripts");
const out = path.resolve(process.argv[2] ?? path.join(tmpdir(), "kiwi-agent-ui"));
const work = mkdtempSync(path.join(tmpdir(), "kiwi-agent-ui-"));
mkdirSync(out, { recursive: true });

// Uns 4,4 MB, como a lista fixa de verdade, servidos aos poucos: dá tempo de ver o progresso e de cancelar.
const random = (n: number) => {
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i += 65536) crypto.getRandomValues(b.subarray(i, Math.min(n, i + 65536)));
  return b;
};
const reg = fakeRegistry(
  [
    { name: "@agentclientprotocol/claude-agent-acp", version: "0.106.0", files: { "dist/index.js": "", "dist/blob.bin": random(3_000_000) } },
    { name: "zod", version: "4.6.7", files: { "blob.bin": random(1_400_000) } },
  ],
  { slow: { chunk: 64 * 1024, delayMs: 60 } },
);
const packages = path.join(work, "packages.json");
writeFileSync(packages, JSON.stringify(reg.pinned));

// A voz do gato (T26736): um "modelo" e uma "voz" inventados, servidos aos poucos (64 KB a cada 60 ms, uns 3 s), para dar
// tempo de ver o andamento e de cancelar; e o `kiwi-voice` falso, que demora 2,5 s no warmup.
const voiceFiles: Record<string, Uint8Array> = {
  "/exemplo/voz-modelo/resolve/rev-exemplo/config.json": new TextEncoder().encode('{"exemplo":true}'),
  "/exemplo/voz-modelo/resolve/rev-exemplo/model.safetensors": random(3_000_000),
  "/vozes/ana-exemplo.wav": random(200_000),
  "/vozes/bia-exemplo.wav": random(150_000),
  "/vozes/cris-exemplo.wav": random(120_000),
};
const voiceServer = Bun.serve({
  port: 0,
  fetch(req) {
    const body = voiceFiles[new URL(req.url).pathname];
    if (!body) return new Response("não há", { status: 404 });
    let at = 0;
    return new Response(
      new ReadableStream({
        async pull(c) {
          if (at >= body.length) return c.close();
          await Bun.sleep(60);
          c.enqueue(body.subarray(at, at + 64 * 1024));
          at += 64 * 1024;
        },
      }),
    );
  },
});
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const voiceFile = (p: string) => ({ size: voiceFiles[p]!.length, sha256: sha(voiceFiles[p]!) });
const catVoiceKey = path.join(work, "cat-voice.json");
writeFileSync(
  catVoiceKey,
  JSON.stringify({
    host: `http://127.0.0.1:${voiceServer.port}`,
    model: {
      id: "voz-modelo-exemplo",
      repo: "exemplo/voz-modelo",
      revision: "rev-exemplo",
      files: [
        { name: "config.json", ...voiceFile("/exemplo/voz-modelo/resolve/rev-exemplo/config.json") },
        { name: "model.safetensors", ...voiceFile("/exemplo/voz-modelo/resolve/rev-exemplo/model.safetensors") },
      ],
    },
    // As vozes (T27778, T28150): três inventadas no lugar da en-a, da en-b e da pt-a.
    voices: Object.fromEntries(
      (["ana", "bia", "cris"] as const).map((nome, i) => [
        (["en-a", "en-b", "pt-a"] as const)[i]!,
        {
          manifest: {
            id: `voz-${nome}-exemplo`,
            repo: "-",
            revision: "v1",
            files: [{ name: `${nome}-exemplo.wav`, ...voiceFile(`/vozes/${nome}-exemplo.wav`), url: `http://127.0.0.1:${voiceServer.port}/vozes/${nome}-exemplo.wav` }],
          },
          text: `Oi, eu sou a ${nome[0]!.toUpperCase() + nome.slice(1)}, uma voz inventada.`,
          language: nome === "cris" ? "portuguese" : "english",
          preview: ["Uma frase de exemplo.", "Outra frase de exemplo."],
        },
      ]),
    ),
  }),
);
const fakeVoice = path.join(work, "kiwi-voice-falso");
writeFileSync(fakeVoice, `#!/bin/sh\nexec "${process.execPath}" "${path.join(app, "test", "helpers", "fake-kiwi-voice.ts")}"\n`);
chmodSync(fakeVoice, 0o755);
// Uma pasta de modelos só do cenário: o "Remover a voz" nunca apaga a pasta de modelos que os agentes dividem.
const catVoiceEnv = { KIWI_CAT_VOICE_MANIFEST: catVoiceKey, KIWI_VOICE: fakeVoice, FAKE_WARM_MS: "2500", KIWI_MODELS_DIR: path.join(work, "models-gato") };

async function cli(args: string[], env: Record<string, string> = {}): Promise<{ code: number; out: string }> {
  const p = Bun.spawn([process.execPath, path.join(app, "scripts", "cli.ts"), ...args], {
    cwd: app,
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, ...env },
  });
  const text = await new Response(p.stdout).text();
  return { code: await p.exited, out: text };
}

/** Um cenário: o headless com o ambiente dele, um roteiro, e os prints com um prefixo. */
async function scenario(
  name: string,
  script: string,
  env: Record<string, string>,
  o: { window?: string; before?: (data: string, env: Record<string, string>) => Promise<void>; prefix?: string } = {},
): Promise<boolean> {
  if (process.env.KIWI_AGENT_UI_ONLY && process.env.KIWI_AGENT_UI_ONLY !== name) return true;
  const data = path.join(work, name);
  const shots = path.join(work, `shots-${name}`);
  const base = { KIWI_FAKE_AGENT: "1", KIWI_ADAPTER_REGISTRY: reg.url, KIWI_ADAPTER_PACKAGES: packages, ...env };
  try {
    const up = await cli(["start", "--no-helper", "--data", data], base);
    if (up.code !== 0) throw new Error(`o headless não subiu: ${up.out}`);
    await o.before?.(data, base);
    const r = await cli(["ui", o.window ?? "hub", "--script", path.isAbsolute(script) ? script : path.join(scripts, script), "--out", shots, "--data", data]);
    const report = JSON.parse(r.out.slice(r.out.indexOf("{"))) as { ok: boolean; failedAt?: number; problems?: string[]; steps?: { error?: string }[] };
    for (const f of new Bun.Glob("*.png").scanSync(shots)) {
      const to = o.prefix ? `${o.prefix}${f}` : script === "ajustes-agente.json" ? f : script === "ajustes-agente-notas.json" ? `notas-${f}` : `0-${name}.png`;
      renameSync(path.join(shots, f), path.join(out, to));
    }
    const failed = report.steps?.find((s) => s.error)?.error;
    console.log(`${report.ok ? "ok  " : "FALHOU"} ${name}${failed ? `: ${failed}` : ""}${report.problems?.length ? ` · ${report.problems.join(" | ")}` : ""}`);
    return report.ok && !report.problems?.length;
  } finally {
    await cli(["stop", "--data", data]);
  }
}

const KIWI = "# Kiwi\n\nO app de notas do harry.\n\n## Prazo\n\nO prazo do Kiwi é março.\n\n## Equipe\n\nharry e jow.\n";
const APPENDED = KIWI.replace("O prazo do Kiwi é março.\n", "O prazo do Kiwi é março.\nPode mudar para abril, diz o agente.\n");
const versionOf = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);

/** Antes da janela: a nota no cofre, e o agente ligado com o adaptador baixado. */
async function agentReady(data: string, env: Record<string, string>): Promise<void> {
  const invoke = async (cap: string, args: unknown) => {
    const r = await cli(["invoke", cap, JSON.stringify(args), "--data", data], env);
    if (r.code !== 0) throw new Error(`${cap}: ${r.out}`);
    return JSON.parse(r.out) as { value: any };
  };
  await invoke("notes.create", { folder: "Projetos", title: "Kiwi", content: KIWI });
  await invoke("agent.enable", { consent: true });
  // O onboarding (spec #11955) abre na primeira vez que o agente liga e cobre o hub: aqui ele já foi feito (T12273).
  await invoke("agent.configure", { onboarding: { state: "done" } });
  await invoke("agent.download", {});
  for (const end = Date.now() + 60_000; (await invoke("agent.status", {})).value.adapter.phase !== "ready"; ) {
    if (Date.now() > end) throw new Error("o adaptador não baixou");
    await Bun.sleep(200);
  }
}

/**
 * A casa inventada dos servidores MCP do terminal (T560): um `~/.claude.json` com um stdio e um http, com valores que
 * nunca podem aparecer na tela. O headless a lê pelo `KIWI_MCP_HOME`, nunca o HOME de verdade.
 */
const mcpHome = path.join(work, "mcp-home");
mkdirSync(mcpHome, { recursive: true });
writeFileSync(
  path.join(mcpHome, ".claude.json"),
  JSON.stringify({
    mcpServers: {
      "notas-exemplo": { command: "/opt/exemplo/bin/servidor-notas", args: ["--leitura"], env: { TOKEN_EXEMPLO: "valor-secreto-inventado-1" } },
      "tarefas-exemplo": { type: "http", url: "https://exemplo.invalid/mcp", headers: { "X-Exemplo": "valor-secreto-inventado-2" } },
    },
  }),
);

/** O agente pronto e o app em inglês (T29271): o Idioma do app só aparece com o `KIWI_LANGUAGE_CHOICE`. */
async function englishReady(data: string, env: Record<string, string>): Promise<void> {
  await agentReady(data, env);
  const r = await cli(["invoke", "settings.set", JSON.stringify({ language: "en" }), "--data", data], env);
  if (r.code !== 0) throw new Error(`settings.set: ${r.out}`);
}

/**
 * O Gemini escolhido e ligado, sem pedido e sem o `agent.prepare` (T25729): o Kiwi ainda não viu o esforço de modelo
 * nenhum dele. `reopen`: e no Hydrogen, com a lista só do modelo de antes, e o app reaberto (o caso da 2026.11.12).
 */
function geminiEffortReady(reopen: boolean) {
  return async (data: string, env: Record<string, string>): Promise<void> => {
    const invoke = async (cap: string, args: unknown) => {
      const r = await cli(["invoke", cap, JSON.stringify(args), "--data", data], env);
      if (r.code !== 0) throw new Error(`${cap}: ${r.out}`);
      return JSON.parse(r.out) as { value: any };
    };
    await invoke("agent.configure", { kind: "gemini" });
    await invoke("agent.enable", { consent: true });
    await invoke("agent.configure", { onboarding: { state: "done" } });
    const efforts = (await invoke("agent.status", {})).value.efforts;
    if (Object.keys(efforts ?? {}).length) throw new Error(`o Gemini já tem esforços antes da tela: ${JSON.stringify(efforts)}`);
    if (!reopen) return;
    await invoke("agent.prepare", {});
    await invoke("agent.configure", { model: "gemini-hydrogen" });
    await cli(["stop", "--data", data]);
    const up = await cli(["start", "--no-helper", "--data", data], env);
    if (up.code !== 0) throw new Error(`o headless não voltou: ${up.out}`);
    const s = (await invoke("agent.status", {})).value;
    if (s.model !== "gemini-hydrogen" || s.efforts?.["gemini-hydrogen"] || s.session) throw new Error(`o reaberto não é o caso: ${JSON.stringify({ model: s.model, efforts: s.efforts, session: s.session })}`);
  };
}

/** O roteiro da escrita na janela Notas (spec #8356), com a versão que o notes_write pede. */
function writeScript(): string {
  const ask = (name: string, args: unknown) => ({ invoke: "agent.ask", args: { text: `/tool ${name} ${JSON.stringify(args)}` }, name: `o agente: ${name}` });
  const editor = ".kn-note-editor .cm-content";
  const steps = [
    { waitFor: ".kn-crumb-bt", name: "a janela Notas abre" },
    { click: ".kn-crumb-bt", name: "abre a árvore" },
    { click: ".kn-tree-pop .kn-side-item[data-kind='folder']:has-text('Projetos')", name: "abre a pasta Projetos" },
    { click: ".kn-tree-pop .kn-side-item[data-kind='note']:has-text('Kiwi')", name: "abre a nota Kiwi" },
    { expectText: editor, text: "O prazo do Kiwi é março.", name: "a nota aberta, como estava" },
    { screenshot: "1-antes.png" },
    ask("notes_append", { path: "Projetos/Kiwi.md", section: "Prazo", text: "Pode mudar para abril, diz o agente." }),
    { expectText: editor, text: "Pode mudar para abril, diz o agente.", timeout: 20000, name: "a janela mostra o que o agente acrescentou na seção" },
    { screenshot: "2-acrescentou.png" },
    { wait: 1500 },
    ask("notes_write", { path: "Projetos/Kiwi.md", section: "Equipe", text: "harry, jow e o Kiwi-cat.", version: versionOf(APPENDED) }),
    { expectText: editor, text: "harry, jow e o Kiwi-cat.", timeout: 20000, name: "a janela mostra a seção trocada pelo agente" },
    { screenshot: "3-trocou.png" },
    { wait: 1500 },
    ask("notes_create", { folder: "Projetos", title: "Resumo do Kiwi", text: "# Resumo do Kiwi\n\nPrazo: março, talvez abril.\n" }),
    { wait: 1500 },
    { click: ".kn-crumb-bt", name: "abre a árvore" },
    { waitFor: ".kn-tree-pop .kn-side-item[data-kind='note']:has-text('Resumo do Kiwi')", timeout: 20000, name: "a nota que o agente criou aparece na árvore" },
    { click: ".kn-tree-pop .kn-side-item[data-kind='note']:has-text('Resumo do Kiwi')", name: "abre a nota criada" },
    { expectText: editor, text: "Prazo: março, talvez abril.", name: "com o texto do agente" },
    { screenshot: "4-criou.png" },
  ];
  const file = path.join(work, "notas-agente-escreve.json");
  writeFileSync(file, JSON.stringify({ window: "notes", size: "1100x800", steps }, null, 2));
  return file;
}

/** O roteiro do desfazer (spec #9353): o arquivo sai do `undoReady`, que sabe o id dos pedidos. */
const undoFile = path.join(work, "notas-agente-desfaz.json");

/** Antes da janela: o agente pronto, e dois pedidos dele (troca o prazo; cria uma nota), já terminados. */
async function undoReady(data: string, env: Record<string, string>): Promise<void> {
  await agentReady(data, env);
  const invoke = async (cap: string, args: unknown) => {
    const r = await cli(["invoke", cap, JSON.stringify(args), "--data", data], env);
    if (r.code !== 0) throw new Error(`${cap}: ${r.out}`);
    return JSON.parse(r.out) as { value: any };
  };
  const ask = async (name: string, args: unknown) => {
    const { id } = (await invoke("agent.ask", { text: `/tool ${name} ${JSON.stringify(args)}` })).value as { id: string };
    for (const end = Date.now() + 30_000; ; ) {
      const done = (await cli(["events", "--data", data], env)).out
        .split("\n")
        .some((l) => l.includes('"agent.turn"') && l.includes(`"${id}"`) && /"type":"(done|error)"/.test(l));
      if (done) return id;
      if (Date.now() > end) throw new Error(`o pedido ${name} não terminou`);
      await Bun.sleep(200);
    }
  };
  const write = await ask("notes_write", { path: "Projetos/Kiwi.md", section: "Prazo", text: "O prazo é abril, diz o agente.", version: versionOf(KIWI) });
  const create = await ask("notes_create", { folder: "Projetos", title: "Resumo do Kiwi", text: "# Resumo do Kiwi\n\nPrazo: abril.\n" });
  await invoke("agent.disable", {});
  const editor = ".kn-note-editor .cm-content";
  const resumo = ".kn-tree-pop .kn-side-item[data-kind='note']:has-text('Resumo do Kiwi')";
  const steps = [
    { waitFor: ".kn-crumb-bt", name: "a janela Notas abre" },
    { click: ".kn-crumb-bt", name: "abre a árvore" },
    { click: ".kn-tree-pop .kn-side-item[data-kind='folder']:has-text('Projetos')", name: "abre a pasta Projetos" },
    { expectCount: resumo, count: 1, name: "a nota que o agente criou está na árvore" },
    { click: ".kn-tree-pop .kn-side-item[data-kind='note']:has-text('Kiwi'):not(:has-text('Resumo'))", name: "abre a nota Kiwi" },
    { expectText: editor, text: "O prazo é abril, diz o agente.", name: "a nota com a troca do agente" },
    { screenshot: "1-o-agente-mudou.png" },
    { invoke: "agent.undo", args: { request: write }, name: "desfaz o pedido que trocou o prazo" },
    { expectText: editor, text: "O prazo do Kiwi é março.", timeout: 20000, name: "a janela mostra o texto de antes" },
    { screenshot: "2-desfeito.png" },
    { invoke: "agent.undo", args: { request: create }, name: "desfaz o pedido que criou a nota" },
    { wait: 1500 },
    { click: ".kn-crumb-bt", name: "abre a árvore" },
    { waitFor: ".kn-tree-pop .kn-side-item[data-kind='note']:has-text('Kiwi')", name: "a árvore abriu" },
    { expectCount: resumo, count: 0, name: "a nota criada saiu da árvore (foi para a Lixeira)" },
    { screenshot: "3-criada-na-lixeira.png" },
  ];
  writeFileSync(undoFile, JSON.stringify({ window: "notes", size: "1100x800", steps }, null, 2));
}

/** O roteiro da Atividade do agente (spec #9480): sai do `activityReady`, que sabe o id dos pedidos. */
const activityFile = path.join(work, "ajustes-atividade.json");

/** Antes da janela: o agente pronto, a nota Ideias, e os cinco pedidos dele, já terminados. */
async function activityReady(data: string, env: Record<string, string>): Promise<void> {
  await agentReady(data, env);
  const invoke = async (cap: string, args: unknown) => {
    const r = await cli(["invoke", cap, JSON.stringify(args), "--data", data], env);
    if (r.code !== 0) throw new Error(`${cap}: ${r.out}`);
    return JSON.parse(r.out) as { value: any };
  };
  const tool = (name: string, args: unknown) => `/tool ${name} ${JSON.stringify(args)}`;
  const ask = async (text: string) => {
    const { id } = (await invoke("agent.ask", { text })).value as { id: string };
    for (const end = Date.now() + 30_000; ; ) {
      const done = (await cli(["events", "--data", data], env)).out
        .split("\n")
        .some((l) => l.includes('"agent.turn"') && l.includes(`"${id}"`) && /"type":"(done|error)"/.test(l));
      if (done) return id;
      if (Date.now() > end) throw new Error(`o pedido não terminou: ${text}`);
      await Bun.sleep(200);
    }
  };
  await invoke("notes.create", { title: "Ideias", content: "# Ideias\n\n- um app de notas que escuta\n" });
  const kiwi = "Projetos/Kiwi.md";
  const read = await ask(`Qual é o prazo do Kiwi?\n${tool("notes_read", { path: kiwi })}`);
  const prazo = await ask(
    `Mude o prazo do Kiwi para abril\n${tool("notes_read", { path: kiwi })}\n${tool("notes_write", { path: kiwi, section: "Prazo", text: "O prazo do Kiwi é abril.", version: versionOf(KIWI) })}`,
  );
  const ideias = await ask(
    `Anote duas ideias para o gato\n${tool("notes_append", { path: "Ideias.md", text: "- o gato acorda quando o agente pensa" })}\n${tool("notes_append", { path: "Ideias.md", text: "- o gato dorme depois de 5 minutos" })}`,
  );
  const resumo = await ask(`Faça um resumo do Kiwi\n${tool("notes_create", { folder: "Projetos", title: "Resumo do Kiwi", text: "# Resumo do Kiwi\n\nPrazo: abril.\n" })}`);
  const equipe = await ask(`Ponha o gato na equipe\n${tool("notes_append", { path: kiwi, section: "Equipe", text: "E o Kiwi-cat." })}`);
  // A pessoa escreve no Kiwi depois do agente: o desfazer do último pedido não pode passar por cima.
  const now = (await invoke("notes.get", { path: kiwi })).value as { content: string; version: string };
  await invoke("notes.save", { path: kiwi, content: `${now.content}\nUma linha da pessoa.\n`, baseVersion: now.version });
  void read;

  const section = ".kn-section:has(h2:text-is('Atividade do agente'))";
  const req = (id: string) => `${section} .kn-activity-req[data-request='${id}']`;
  const steps = [
    { waitFor: ".kn-tab", name: "o hub abre" },
    { click: ".kn-tab:has-text('Configurações')" },
    { click: ".kn-prefs-item[data-topic=activity]", name: "o assunto activity da barra lateral (#11966)" },
    { waitFor: section, name: "a seção Atividade do agente" },
    { expectCount: `${section} .kn-activity-req`, count: 5, name: "os cinco pedidos" },
    { expectText: `${section} .kn-activity-req:first-child .kn-activity-text`, text: "Ponha o gato na equipe", name: "do mais novo ao mais velho" },
    { expectText: req(prazo), text: "Mude o prazo do Kiwi para abril", name: "o começo do pedido, sem as linhas do agente falso" },
    { expectText: req(prazo), text: "Leu 1 nota.", name: "o que foi lido" },
    { expectText: req(prazo), text: "Trocou Projetos/Kiwi › Prazo", name: "a mudança, com a seção" },
    { expectText: req(read), text: "Não mudou nada.", name: "o pedido que só leu" },
    { expectText: req(resumo), text: "Criou Projetos/Resumo do Kiwi", name: "a nota criada" },
    { screenshot: "1-lista.png", selector: section },
    { click: `${req(ideias)} .kn-activity-change:first-child button:has-text('Ver')`, name: "[Ver] da 1ª de duas escritas na mesma nota" },
    { expectText: `${req(ideias)} .kn-activity-view .kn-diff-add`, text: "o gato acorda quando o agente pensa", name: "a linha que a 1ª escrita pôs" },
    { expectCount: `${req(ideias)} .kn-activity-view .kn-diff-add`, count: 1, name: "só ela: não a 2ª escrita" },
    { click: `${req(prazo)} .kn-activity-change:first-child button:has-text('Ver')`, name: "[Ver] da troca do prazo" },
    { expectText: `${req(prazo)} .kn-activity-view .kn-diff-del`, text: "O prazo do Kiwi é março.", name: "o antes, riscado" },
    { expectText: `${req(prazo)} .kn-activity-view .kn-diff-add`, text: "O prazo do Kiwi é abril.", name: "o que o agente deixou" },
    // A pessoa e o agente mexeram no Kiwi depois, mas a escrita seguinte do agente guardou a cópia: o depois é exato.
    { expectCount: `${req(prazo)} .kn-activity-view .kn-activity-notice`, count: 0, name: "o depois é o texto exato do agente, sem aviso" },
    { screenshot: "2-ver.png", selector: section },
    { click: `${req(prazo)} .kn-activity-change:first-child button:has-text('Desfazer')`, name: "desfaz a troca do prazo" },
    { expectText: `${req(prazo)} .kn-activity-outcome`, text: "Desfaça antes aquele pedido", name: "recusado: o agente escreveu de novo no Kiwi depois" },
    { expectText: `${req(prazo)} .kn-activity-outcome`, text: "no pedido de hoje, ", name: "pela hora do pedido, não por um código" },
    { click: `${req(equipe)} .kn-activity-change:first-child button:has-text('Desfazer')`, name: "desfaz o pedido da equipe" },
    { expectText: `${req(equipe)} .kn-activity-outcome`, text: "mudou depois do agente, então ficou como está", name: "recusado: a pessoa escreveu depois" },
    { expectCount: `${req(equipe)} button:has-text('Desfazer')`, count: 1, name: "nada mudou: o botão continua" },
    { expectCount: `${req(prazo)} .kn-activity-view .kn-diff-add`, count: 1, name: "e o [Ver] aberto continua, porque nada mudou" },
    { screenshot: "3-recusado.png", selector: section },
    { click: `${req(ideias)} button:has-text('Desfazer o pedido')`, name: "desfaz o pedido inteiro das ideias" },
    { expectText: `${req(ideias)} .kn-activity-outcome`, text: "Ideias voltou ao texto de antes.", name: "a nota voltou" },
    { expectCount: `${req(ideias)} .kn-activity-undone`, count: 2, name: "as duas mudanças dizem Desfeito, com a hora" },
    { expectCount: `${req(ideias)} button:has-text('Desfazer')`, count: 0, name: "e os botões somem, o do pedido também" },
    { screenshot: "4-desfeito.png", selector: section },
    { invoke: "agent.undo", args: { request: resumo }, name: "um desfazer por fora (como a CLI): a nota criada vai para a Lixeira" },
    { waitFor: `${req(resumo)} .kn-activity-undone`, timeout: 10000, name: "a lista vê sozinha" },
    { invoke: "agent.ask", args: { text: `Releia a equipe\n${tool("notes_read", { path: kiwi })}` }, name: "um pedido novo" },
    { expectCount: `${section} .kn-activity-req`, count: 6, timeout: 20000, name: "aparece sozinho na lista" },
    { wait: 1500 },
    { invoke: "agent.disable", args: {}, name: "desliga o agente" },
    { waitFor: section, name: "a seção continua com o agente desligado" },
    // Pelo teclado: o Tab chega ao [Ver] (no WebKit, o Alt+Tab, como o Tab do Safari com o acesso total pelo teclado), e o
    // Enter abre e fecha.
    { click: `${req(resumo)} .kn-activity-when`, name: "o ponto de partida do Tab: a hora do pedido" },
    { press: "Alt+Tab", name: "o Tab vai para o [Ver]" },
    { expectText: `${req(resumo)} button:focus`, text: "Ver", name: "o foco está no [Ver]" },
    { press: "Enter", name: "o Enter abre o [Ver] da nota criada, já desfeita" },
    { expectText: `${req(resumo)} .kn-activity-view`, text: "nas Versões da nota", name: "o aviso do desfeito" },
    { press: "Enter", name: "o Enter fecha" },
    { expectCount: `${req(resumo)} .kn-activity-view`, count: 0, name: "fechado" },
    {
      invoke: "settings.set",
      args: { appearance: { mode: "dark", darkTheme: "channels-oled", lightTheme: "channels-light", textSize: "default", font: "system", motion: "full" } },
      name: "o escuro",
    },
    { waitFor: "html[data-theme='dark'] body", name: "a janela pinta no escuro" },
    // O [Ver] do prazo continua aberto: o desfazer dele foi recusado, e nada mudou.
    { expectCount: `${req(prazo)} .kn-activity-view`, count: 1, name: "o [Ver] do prazo, aberto desde antes da recusa" },
    { screenshot: "5-escuro.png", selector: section },
  ];
  writeFileSync(activityFile, JSON.stringify({ window: "hub", size: "900x2200", steps }, null, 2));
}

/** A seção vazia, com o agente desligado: ela aparece, e diz em uma linha que o agente ainda não fez nada. */
function emptyActivityScript(): string {
  const section = ".kn-section:has(h2:text-is('Atividade do agente'))";
  const steps = [
    { waitFor: ".kn-tab", name: "o hub abre" },
    { click: ".kn-tab:has-text('Configurações')" },
    { click: ".kn-prefs-item[data-topic=activity]", name: "o assunto activity da barra lateral (#11966)" },
    { waitFor: section, name: "a seção aparece com o agente desligado" },
    { expectText: section, text: "O agente ainda não fez nada.", name: "e diz que ainda não há nada" },
    { expectCount: `${section} .kn-activity-req`, count: 0 },
    { screenshot: "vazia.png", selector: section },
  ];
  const file = path.join(work, "ajustes-atividade-vazia.json");
  writeFileSync(file, JSON.stringify({ window: "hub", size: "900x1400", steps }, null, 2));
  return file;
}

/**
 * O pedido que passa dos 30 dias com a tela aberta (revisão do T9493): um pedido gravado direto no registro, a 30 dias
 * menos 45 s, sem agente. A seção abre com ele; passado o prazo, o [Desfazer] diz que não há mais o que desfazer, fora
 * da lista, e o pedido sai dela.
 */
const EXPIRES_IN_MS = 45_000;
async function expiringReady(data: string): Promise<void> {
  const at = new Date(Date.now() - 30 * 24 * 3600_000 + EXPIRES_IN_MS);
  const iso = at.toISOString();
  const dir = path.join(data, "agent", "activity", `${iso.replace(/[:.]/g, "-")}_velho`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "copy-1.md"), "# Ideias\n");
  writeFileSync(
    path.join(dir, "request.json"),
    JSON.stringify({
      id: "velho",
      at: iso,
      request: "Um pedido de quase 30 dias",
      reads: [],
      copies: 1,
      changes: [{ at: iso, kind: "appended", path: "Ideias.md", before: 9, after: 20, version: versionOf("# Ideias\n- do agente\n"), copy: "velho/copy-1.md" }],
    }),
  );
}
function expiringScript(): string {
  const section = ".kn-section:has(h2:text-is('Atividade do agente'))";
  const req = `${section} .kn-activity-req[data-request='velho']`;
  const steps = [
    { waitFor: ".kn-tab", name: "o hub abre" },
    { click: ".kn-tab:has-text('Configurações')" },
    { click: ".kn-prefs-item[data-topic=activity]", name: "o assunto activity da barra lateral (#11966)" },
    { waitFor: req, name: "o pedido de quase 30 dias está na lista" },
    // O roteiro espera no máximo 10 s por passo: o prazo passa em vários.
    ...Array.from({ length: Math.ceil((EXPIRES_IN_MS + 3000) / 10_000) }, () => ({ wait: 10_000, name: "o prazo passa com a tela aberta" })),
    { click: `${req} button:has-text('Desfazer')`, name: "o clique depois do prazo" },
    { expectText: `${section} .kn-activity-gone`, text: "passou dos 30 dias: não há mais o que desfazer", name: "a seção diz, fora da lista" },
    { expectCount: req, count: 0, name: "e tira o pedido da lista" },
    { expectCount: `${section} .kn-activity-empty`, count: 0, name: "sem dizer que o agente nunca fez nada" },
    { screenshot: "prazo.png", selector: section },
  ];
  const file = path.join(work, "ajustes-atividade-prazo.json");
  writeFileSync(file, JSON.stringify({ window: "hub", size: "900x1400", steps }, null, 2));
  return file;
}

/** O roteiro do filtro do guardrail (spec #9818): sai do `guardrailReady`. */
const guardrailFile = path.join(work, "ajustes-guardrail.json");
// Inventados, no formato de verdade.
const FAKE_GH = "ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8";
const ACESSOS = `# Acessos\n\n## SILO\n\nservidor srv-silo-01 (10.0.0.12)\nsenha: Kiwi#2024\n\n## GitHub\n\ntoken: ${FAKE_GH}\n`;

async function guardrailReady(data: string, env: Record<string, string>): Promise<void> {
  await agentReady(data, env);
  const invoke = async (cap: string, args: unknown) => {
    const r = await cli(["invoke", cap, JSON.stringify(args), "--data", data], env);
    if (r.code !== 0) throw new Error(`${cap}: ${r.out}`);
    return JSON.parse(r.out) as { value: any };
  };
  const tool = (name: string, args: unknown) => `/tool ${name} ${JSON.stringify(args)}`;
  /** Um pedido até o fim; devolve o texto que o agente falso respondeu. */
  const ask = async (text: string) => {
    const { id } = (await invoke("agent.ask", { text })).value as { id: string };
    for (const end = Date.now() + 30_000; ; ) {
      const done = (await cli(["events", "--data", data], env)).out
        .split("\n")
        .find((l) => l.includes('"agent.turn"') && l.includes(`"${id}"`) && /"type":"(done|error)"/.test(l));
      if (done) return (JSON.parse(done.slice(done.indexOf("{"))).payload?.text as string) ?? "";
      if (Date.now() > end) throw new Error(`o pedido não terminou: ${text}`);
      await Bun.sleep(200);
    }
  };
  await invoke("notes.create", { title: "Acessos", content: ACESSOS });
  const said = await ask(`Leia os acessos do SILO\n${tool("notes_read", { path: "Acessos.md" })}`);
  if (said.includes(FAKE_GH) || said.includes("Kiwi#2024")) throw new Error("o segredo chegou ao agente");
  const versao = /"versao":"([0-9a-f]{16})"/.exec(said)?.[1];
  if (!versao) throw new Error(`sem a versão na leitura: ${said}`);
  await ask(`Anote que a senha do SILO foi trocada\n${tool("notes_write", { path: "Acessos.md", section: "SILO", text: "servidor srv-silo-01 (10.0.0.12)\nsenha: trocada em novembro", version: versao })}`);
  await ask(`Guarde este token na nota: ${FAKE_GH}`);
  await invoke("agent.disable", {});
  const section = ".kn-section:has(h2:text-is('Atividade do agente'))";
  const steps = [
    { waitFor: ".kn-tab", name: "o hub abre" },
    { click: ".kn-tab:has-text('Configurações')" },
    { click: ".kn-prefs-item[data-topic=activity]", name: "o assunto activity da barra lateral (#11966)" },
    { waitFor: section, name: "a seção Atividade do agente" },
    { expectText: section, text: "O Kiwi Notes segurou 2 segredos em Acessos.", name: "a leitura: 2 segredos segurados na nota" },
    { expectText: section, text: "O Kiwi Notes segurou 1 segredo no pedido.", name: "o pedido com um token colado" },
    { expectText: section, text: "Esta mudança tirou 1 segredo da nota.", name: "a escrita que tirou a senha, avisada" },
    { expectText: section, text: "Guarde este token na nota: ‹segredo", name: "o pedido aparece já filtrado" },
    { screenshot: "guardrail.png", selector: section },
  ];
  writeFileSync(guardrailFile, JSON.stringify({ window: "hub", size: "900x1600", steps }, null, 2));
}

/** O roteiro da pergunta na dúvida (spec #9873): sai do `doubtReady`. */
const doubtFile = path.join(work, "hub-duvida.json");
// Sequências longas e aleatórias, sem nada em volta: o detector fica em dúvida.
const DOUBT_A = "Qx7Lm2Vb9Rt4Wz8Np3Kd6Hs1Fg5Jc0Ya";
const DOUBT_B = "Zk4Pw8Rn2Tb6Ym1Vc5Xs9Lq3Hd7Gf0Ja";
const DOUBT_C = "Mv3Qs7Tx1Wb5Yn9Rc2Kp6Lh0Jd4Fg8Ze";
const DOUBT_D = "Nb6Hk2Sw9Pq4Xm7Ty1Vr5Lc3Jd8Fg0Za";

async function doubtReady(data: string, env: Record<string, string>): Promise<void> {
  await agentReady(data, env);
  const invoke = async (cap: string, args: unknown) => {
    const r = await cli(["invoke", cap, JSON.stringify(args), "--data", data], env);
    if (r.code !== 0) throw new Error(`${cap}: ${r.out}`);
    return JSON.parse(r.out) as { value: any };
  };
  await invoke("notes.create", { title: "Servidores", content: `# Servidores\n\nO id do SILO novo: ${DOUBT_A}\n` });
  await invoke("notes.create", { title: "Chaves", content: `# Chaves\n\nprimeira ${DOUBT_B}\nsegunda ${DOUBT_C}\n` });
  await invoke("notes.create", { title: "Rascunho", content: `# Rascunho\n\numa coisa ${DOUBT_D}\n` });
  const tool = (name: string, args: unknown) => `/tool ${name} ${JSON.stringify(args)}`;
  const card = ".kn-doubt";
  const activity = ".kn-section:has(h2:text-is('Atividade do agente'))";
  const answers = ".kn-section:has(h2:text-is('O que você já respondeu'))";
  const steps = [
    { waitFor: ".kn-tab", name: "o hub abre" },
    { invoke: "agent.ask", args: { text: `Qual é o id do SILO novo?\n${tool("notes_read", { path: "Servidores.md" })}` }, name: "um pedido que lê uma nota com um trecho em dúvida" },
    { waitFor: card, timeout: 20000, name: "o cartão abre e o pedido espera" },
    { expectText: card, text: DOUBT_A, name: "com o trecho" },
    { expectText: card, text: "em Servidores, linha 3", name: "e de onde ele vem" },
    // Os dois botões com o mesmo peso, e nenhum com o foco: um Enter não manda nada (#10168).
    { expectCount: `${card} .kn-button[data-variant='primary']`, count: 0, name: "nenhum botão principal" },
    { press: "Enter", name: "um Enter apressado" },
    { wait: 500 },
    { expectCount: `${card} .kn-doubt-item:not([data-answer])`, count: 1, name: "não respondeu nada" },
    { screenshot: "1-cartao.png", selector: card },
    { click: `${card} button:has-text('Pode mandar')`, name: "Pode mandar" },
    { waitFor: card, state: "detached", name: "o cartão fecha, e o pedido segue" },
    {
      invoke: "settings.set",
      args: { appearance: { mode: "dark", darkTheme: "channels-oled", lightTheme: "channels-light", textSize: "default", font: "system", motion: "full" } },
      name: "o escuro",
    },
    { wait: 1500 },
    { invoke: "agent.ask", args: { text: `Leia as chaves\n${tool("notes_read", { path: "Chaves.md" })}` }, name: "um pedido com duas dúvidas na mesma leitura" },
    { waitFor: card, timeout: 20000, name: "um cartão só" },
    { expectCount: `${card} .kn-doubt-item`, count: 2, name: "com as duas" },
    { screenshot: "2-duas-no-escuro.png", selector: card },
    { click: `${card} button:has-text('É tudo segredo')`, name: "É tudo segredo" },
    { waitFor: card, state: "detached", name: "o cartão fecha" },
    { wait: 1500 },
    { invoke: "agent.ask", args: { text: `Leia o rascunho\n${tool("notes_read", { path: "Rascunho.md" })}` }, name: "uma dúvida que ninguém responde" },
    { waitFor: card, timeout: 20000, name: "o cartão abre" },
    { waitFor: card, state: "detached", timeout: 20000, name: "o prazo passa, o Kiwi segura e o pedido segue" },
    {
      invoke: "settings.set",
      args: { appearance: { mode: "light", darkTheme: "channels-oled", lightTheme: "channels-light", textSize: "default", font: "system", motion: "full" } },
      name: "o claro",
    },
    { click: ".kn-tab:has-text('Configurações')" },
    { click: ".kn-prefs-item[data-topic=activity]", name: "o assunto activity da barra lateral (#11966)" },
    { waitFor: `${activity} .kn-activity-doubt`, timeout: 10000, name: "a dúvida aparece na Atividade, para responder depois" },
    { expectText: `${activity} .kn-activity-doubt`, text: "em Rascunho, linha 3", name: "com a nota e a máscara, sem o trecho" },
    { screenshot: "3-atividade.png", selector: `${activity} .kn-activity-req:has(.kn-activity-doubt)` },
    { click: `${activity} .kn-activity-doubt button:has-text('É segredo')`, name: "responde depois: é segredo" },
    { expectText: `${activity} .kn-activity-doubt`, text: "Você disse que é segredo.", name: "a resposta fica" },
    { click: ".kn-prefs-item[data-topic=agent]", name: "as respostas ficam no assunto Agente (#11966)" },
    { click: ".kn-prefs-topic[data-topic=agent] .kn-prefs-tab[data-tab=memory]", name: "na aba Memória (spec #31754)" },
    { expectCount: `${answers} .kn-row`, count: 4, name: "a lista tem as quatro respostas" },
    { screenshot: "4-respostas.png", selector: answers },
    { click: `${answers} .kn-row:first-child button:has-text('Desfazer')`, name: "desfaz uma resposta" },
    { expectCount: `${answers} .kn-row`, count: 3, name: "ela sai da lista" },
  ];
  writeFileSync(doubtFile, JSON.stringify({ window: "hub", size: "1000x1600", steps }, null, 2));
}

/** Os roteiros da linha do aviso (spec #9839), com o aviso falso (`KIWI_FAKE_NOTICES`): nada chama o macOS. */
const NOTICE_ROW = ".kn-row:has(.kn-row-label:text-is('Avisar quando o agente esperar uma resposta'))";
// O aviso fica na aba Kiwi do Agente (spec #31754): o print é a seção dela.
const AGENT_SECTION = ".kn-prefs-tabpanel[data-tab=kiwi] .kn-section";
function noticeScript(denied: boolean): string {
  const open = [
    { waitFor: ".kn-tab", name: "o hub abre" },
    { click: ".kn-tab:has-text('Configurações')" },
    { click: ".kn-prefs-item[data-topic=agent]", name: "o assunto agent da barra lateral (#11966)" },
    { click: ".kn-prefs-topic[data-topic=agent] .kn-prefs-tab[data-tab=kiwi]", name: "a aba Kiwi (spec #31754)" },
    { waitFor: NOTICE_ROW, timeout: 10000, name: "a linha do aviso, com o agente ligado" },
    // A troca de aba anima: o print espera ela terminar.
    { wait: 1000 },
  ];
  const steps = denied
    ? [
        ...open,
        { expectText: NOTICE_ROW, text: "Ajustes do Sistema › Notificações › Kiwi Notes", name: "negada: diz onde mudar" },
        { expectCount: `${NOTICE_ROW} button, ${NOTICE_ROW} [role=switch]`, count: 0, name: "sem botão nem liga/desliga" },
        { screenshot: "3-negado.png", selector: AGENT_SECTION },
      ]
    : [
        ...open,
        { expectText: NOTICE_ROW, text: "O macOS pergunta uma vez quando você liga.", name: "nunca pedida: o botão" },
        { expectCount: `${NOTICE_ROW} [role=switch]`, count: 0, name: "ainda sem o liga/desliga" },
        { screenshot: "1-botao.png", selector: AGENT_SECTION },
        { click: `${NOTICE_ROW} button:has-text('Ligar as notificações')`, name: "o clique: o único lugar que pede" },
        { waitFor: `${NOTICE_ROW} [role=switch][aria-checked=true]`, timeout: 5000, name: "dada: vira um liga/desliga, ligado" },
        { screenshot: "2-ligado.png", selector: AGENT_SECTION },
        { click: `${NOTICE_ROW} [role=switch]`, name: "desliga" },
        { expectText: NOTICE_ROW, text: "Desligado: a pergunta do agente aparece só no cartão", name: "desligado" },
        { invoke: "agent.notice", args: {}, name: "fica salvo" },
        { click: `${NOTICE_ROW} [role=switch]`, name: "liga de novo" },
        { waitFor: `${NOTICE_ROW} [role=switch][aria-checked=true]` },
      ];
  const file = path.join(work, denied ? "hub-aviso-negado.json" : "hub-aviso.json");
  writeFileSync(file, JSON.stringify({ window: "hub", size: "900x1600", steps }, null, 2));
  return file;
}

let ok = true;
try {
  ok = (await scenario("fluxo", "ajustes-agente.json", {})) && ok;
  ok = (await scenario("nao-instalado", "ajustes-agente-estado.json", { KIWI_FAKE_CLAUDE_VERSION: "x" })) && ok;
  ok = (await scenario("nao-logado", "ajustes-agente-estado.json", { KIWI_FAKE_CLAUDE_LOGGED_IN: "0" })) && ok;
  ok = (await scenario("versao-antiga", "ajustes-agente-estado.json", { KIWI_FAKE_CLAUDE_VERSION: "2.0.9" })) && ok;
  // O Gemini (spec #24666): a troca com o Claude Code ligado e pronto (o medidor e o adaptador dele somem), e o Testar
  // com o Gemini falso; e, com o agente desligado, a troca direta e o login que falta.
  ok = (await scenario("gemini", "ajustes-agente-gemini.json", {}, { before: agentReady, prefix: "gemini-" })) && ok;
  const loggedOut = path.join(work, "gemini-logged-out.flag");
  writeFileSync(loggedOut, "");
  ok = (await scenario("gemini-sem-login", "ajustes-agente-gemini-sem-login.json", { KIWI_FAKE_AGENT_LOGGED_OUT: loggedOut }, { prefix: "gemini-" })) && ok;
  // O Esforço na hora (T25729): a tela abre o Gemini sem pedido, ao escolher, ao trocar de modelo e ao reabrir o app.
  ok = (await scenario("gemini-esforco", "ajustes-agente-gemini-esforco.json", {}, { before: geminiEffortReady(false), prefix: "gemini-" })) && ok;
  ok = (await scenario("gemini-esforco-reabrir", "ajustes-agente-gemini-esforco-reabrir.json", {}, { before: geminiEffortReady(true), prefix: "gemini-" })) && ok;
  ok = (await scenario("sem-rede", "ajustes-agente-sem-rede.json", { KIWI_ADAPTER_REGISTRY: "http://127.0.0.1:9" })) && ok;
  ok = (await scenario("notas", "ajustes-agente-notas.json", { KIWI_FAKE_AGENT_TOOL_DELAY_MS: "1500" })) && ok;
  ok = (await scenario("escrita", writeScript(), {}, { window: "notes", before: agentReady, prefix: "escrita-" })) && ok;
  ok = (await scenario("desfazer", undoFile, {}, { window: "notes", before: undoReady, prefix: "desfazer-" })) && ok;
  ok = (await scenario("atividade", activityFile, {}, { before: activityReady, prefix: "atividade-" })) && ok;
  ok = (await scenario("atividade-vazia", emptyActivityScript(), {}, { prefix: "atividade-" })) && ok;
  ok = (await scenario("atividade-prazo", expiringScript(), {}, { before: expiringReady, prefix: "atividade-" })) && ok;
  ok = (await scenario("guardrail", guardrailFile, {}, { before: guardrailReady, prefix: "guardrail-" })) && ok;
  ok = (await scenario("aviso", noticeScript(false), { KIWI_FAKE_NOTICES: "notDetermined" }, { before: agentReady, prefix: "aviso-" })) && ok;
  ok = (await scenario("aviso-negado", noticeScript(true), { KIWI_FAKE_NOTICES: "denied" }, { before: agentReady, prefix: "aviso-" })) && ok;
  ok = (await scenario("duvida", doubtFile, { KIWI_DOUBT_TIMEOUT_MS: "4000" }, { before: doubtReady, prefix: "duvida-" })) && ok;
  ok = (await scenario("gato-fala", "ajustes-gato-fala.json", catVoiceEnv, { before: agentReady, prefix: "gato-fala-" })) && ok;
  // Ajustes › Agente em inglês (T29271): o agente pronto, o app em inglês, e nenhum rótulo em português.
  ok = (await scenario("mcp", "ajustes-agente-mcp.json", { KIWI_MCP_HOME: mcpHome }, { before: agentReady, prefix: "mcp-" })) && ok;
  ok = (await scenario("ingles", "ajustes-agente-ingles.json", { KIWI_LANGUAGE_CHOICE: "1" }, { before: englishReady, prefix: "ingles-" })) && ok;
} finally {
  reg.stop();
  voiceServer.stop(true);
  rmSync(work, { recursive: true, force: true });
}
console.log(`prints em ${out}`);
process.exit(ok ? 0 : 1);
