# O que o Kiwi não consegue fazer (inventário, spec #104, T138)

O inventário dos limites do Kiwi (o agente do Kiwi Notes), feito pelo código e pelo agente falso, sem ligar o agente de
verdade. Para cada limite: o que a pessoa vê, de onde vem, se é uma escolha de privacidade (ADR 0011), o que mudaria se
fosse liberado e o risco. **O harry decide, item por item, o que passa a valer (D3).**

Código lido: `app/src/agent/host.ts`, `service.ts`, `gemini.ts`, `agy.ts`, `tools/`, `store/settings.ts` e o adaptador
fixado, `@agentclientprotocol/claude-agent-acp` 0.106.0 (`adapter/pinned.ts`).

## 1. A pesquisa na web não funciona: a causa provável

**É um defeito, não o ajuste.** O "Pesquisar na web" vem **ligado** desde o spec #19273 (`DEFAULT_AGENT_SETTINGS.webSearch:
true`, `store/settings.ts`). O spec #104 diz que ele começa desligado: isso era antes do #19273. Quem nunca mexeu no
interruptor tem a web ligada.

Com ela ligada, a sessão abre com as ferramentas `WebSearch` e `WebFetch` (`tools`, `sessionBase` do `host.ts`), mas
**o Kiwi recusa todo pedido de permissão delas:**

1. O `allowedTools` só pré-aprova as ferramentas do Kiwi (`mcp__kiwi__*`). A `WebSearch` e a `WebFetch` passam pelo
   pedido de permissão (`session/request_permission`).
2. O host decide pelo nome da ferramenta (`toolName()` no `host.ts`): primeiro o `_meta.claudeCode.toolName`, depois o
   título.
3. O adaptador 0.106.0 **só põe o `_meta.claudeCode.toolName` no pedido de permissão de uma ferramenta MCP** (ou de um
   subagente): `permissionToolCallMeta`, em `dist/permissions/presentation.js`. Numa ferramenta embutida, o pedido vem
   sem `_meta`, mas com o nome no campo `name` do ACP (`renderer.permissionToolCall`, `dist/tool-calls/renderer.js`):
   `{ toolCallId, name: "WebSearch", status: "pending", rawInput, title: "Search \"<a busca>\"", kind: "fetch", content }`.
   O título da `WebFetch` é `Fetch <url>` (`dist/tool-calls/reporters/web.js`).
4. **O host não lê o `name`.** Ele cai no título, `isWebTool('Search "…"')` dá `false`, e a resposta é o `reject_once`.
   O agente ouve "User refused permission" e diz à pessoa que não consegue pesquisar.

**Por que os testes não pegaram:** o agente falso (`fake/agent.ts`, `webSearchFake`) manda o pedido de permissão
**com** o `_meta.claudeCode.toolName: "WebSearch"`. O real manda o `name`, sem o `_meta`. O falso não imita o real nesse
ponto.

**A prova, sem o agente de verdade:** um agente ACP mínimo que pede a permissão nos dois formatos, contra o `AgentHost`
com `webTools: () => true` (um roteiro local, fora do repo):

| Formato do pedido | O host de hoje | O host lendo o `name` |
|---|---|---|
| o do falso (`_meta.claudeCode.toolName: "WebSearch"`) | permitiu | permitiu |
| o do adaptador 0.106.0 (`name: "WebSearch"`, título `Search "…"`, sem `_meta`) | **recusou** (`permission Search "…" denied`) | permitiu |

**A correção recomendada para a task 2:** o `toolName()` lê o `call.name` depois do `_meta` e antes do título. É uma
linha, sem estado, e o `name` é do esquema do ACP (`ToolCallUpdate.name`, "the programmatic name of the tool", no
`@agentclientprotocol/sdk` 2.6.0), não um detalhe do adaptador. O mapa pelo `toolCallId` (o nome do `tool_call` de
antes) fica só como alternativa, se um agente mandar o pedido sem o `name`; hoje não há esse caso. E o falso passa a
mandar o pedido como o real (o `name` e o título `Search "…"`, sem o `_meta`), senão o teste repete o buraco.

**O que falta confirmar:** o teste com o agente de verdade, que é do harry (Done when do spec). A leitura do adaptador e
a prova acima não dependem da conta dele.

**Outro ponto que a pessoa vê:** a recusa não aparece no balão. O evento `permission` só vira texto no "Testar" de
Ajustes › Agente (`agent.turn.refused`: "Recusei o {tool}: o agente só usa as suas notas e reuniões…"); no balão, fica só
o que o agente disser.

## 2. A tabela dos limites

| # | Limite | O que a pessoa vê | De onde vem | Privacidade (ADR 0011) | Se fosse liberado | Risco |
|---|---|---|---|---|---|---|
| L1 | **Pesquisar na web e ler páginas** (Claude Code) | "Não consigo pesquisar na internet", mesmo com o interruptor ligado | **Defeito** (seção 1). O ajuste `webSearch` liga o `tools: ["WebSearch","WebFetch"]` | Sim, é o que o ADR já aceita: quem busca é o agente, com o login dele; vai só o texto da busca | Corrigido, a pessoa pesquisa com o interruptor ligado, como o spec #11908 prometia | Baixo: o pedido vira uma busca na conta do agente; nada do Kiwi chama a rede. Uma página pode trazer texto que tenta mandar no agente (prompt injection), mas ele não tem shell nem arquivos |
| L2 | **Web no Gemini e no Antigravity** | **Liberado** (T557, harry #529): pesquisa com o interruptor ligado, como o Claude; desligado, o aviso com o botão de ligar | Ligado, a regra do Gemini (`geminiPolicy`, `gemini.ts`) libera a `google_web_search` e a `web_fetch` em `ask_user`, e o agente do `agy` (`agyAgentFile`, `agy.ts`) ganha a `search_web`. O host confere o interruptor a cada pedido de permissão (a segunda trava). No Gemini, o tipo `search` também é o do grep, do glob e do ls: a busca se reconhece pelo tipo e pelo título (`Searching the web for: `), e um título novo numa versão futura cai recusado (falha fechada); o `fetch` é só a `WebFetchTool`. Trocar o interruptor reabre o programa, que só lê a regra ao abrir | Mesma do L1 | **agy: busca sim, leitura de página não** (não existe na sessão dele, harry #617). A permissão `read_url` segue negada | Baixo, como o L1. O formato do pedido do `agy` não está na doc dele: o host o reconhece só pelo tipo `search`, e isso se apoia no `tools: [search_web]` do agente (a primeira trava, que tira dele as outras embutidas). O falso segue o do ACP; o risco fecha no teste do harry com o agy de verdade |
| L3 | **Rodar comandos (shell)** | Recusa "rodar um script", "ver o que está no Downloads" etc. | `tools: []` (Claude), a regra do Gemini, o `command(*)` negado (agy); o host recusa todo pedido que não é do Kiwi | Sim: "sem as ferramentas que mexem no Mac" (host.ts) | O agente rodaria qualquer comando no Mac | **Alto:** apaga e lê qualquer arquivo, rede livre, sai do filtro de segredos. Só com permissão por comando na tela, e ainda assim arriscado |
| L4 | **Ler e editar arquivos fora das notas** | "Não tenho acesso a essa pasta" | `tools: []`; `clientCapabilities.fs` desligado; as ferramentas do Kiwi só veem o cofre (`tools/reader.ts`) | Sim: vai ao agente só o que ele lê **pelo Kiwi**, pelo filtro de segredos | Leria e mudaria qualquer arquivo do Mac | **Alto:** os arquivos fora do cofre não passam pelo filtro de segredos nem pelas Versões (sem desfazer). Uma pasta a mais no cofre resolve a maior parte, sem abrir o Mac |
| L5 | **Outros servidores MCP** (os da pessoa) | **Desde o T560:** uma lista em Ajustes › Agente com os servidores da configuração do agente, todos desligados de fábrica; o agente vê só os que a pessoa ligar | `terminalMcp` nos ajustes (só os nomes); `mcpServers` do `session/new` (Claude, com o isolamento de sempre); `--allowed-mcp-server-names kiwi <ligados>` e a regra de administrador (Gemini); `mcpServers: [<ligados>]` no agente do Kiwi (agy). O host aceita só `mcp__<ligado>__…` | Sim: emenda do ADR 0011 (spec #104) | Ligado, o agente usa o servidor do terminal (Slack, banco, nuvem…) com a configuração da pessoa | **Médio a alto:** cada servidor tem os próprios dados e ações, fora do filtro e do desfazer do Kiwi. Por isso um por um, com o aviso na tela, e nunca "todos" |
| L6 | **As configurações e os hooks do `~/.claude`** | As regras, os hooks, as skills e o modo de permissão do terminal não valem no Kiwi | `settingSources: []`; `allowDangerouslySkipPermissions: false` | Sim: o agente do Kiwi é isolado do terminal da pessoa | Valeriam as regras e os hooks do terminal | **Alto:** um `bypassPermissions` no `settings.json` liberaria tudo (o motivo do `allowDangerouslySkipPermissions: false`, spec #8368); hooks rodam comandos. O adaptador ainda lê o modelo, o `apiKeyHelper` e o modo padrão dali |
| L7 | **Subagentes, skills, plano e perguntas de múltipla escolha** (`Task`, `Skill`, `ExitPlanMode`, `AskUserQuestion`) | Não aparecem | `tools: []`; o `AskUserQuestion` sai porque o Kiwi não anuncia o `elicitation` | Não é de privacidade: é o isolamento | O agente faria tarefas mais longas e perguntaria por botões | Médio: gasto maior e mais idas; a pergunta por botões pede tela nova |
| L8 | **Apagar notas** | **Feito (T558):** o Kiwi apaga uma nota para a lixeira dele, e a pessoa desfaz pela Atividade | `kiwi escrever/apagar` (`notes_trash`, só com o escritor) leva a nota, com a versão lida, para `.kiwi-lixeira/` no cofre (`notes/vault.ts`); as Versões vão junto. `kiwi achar/lixeira` lista o que está lá | Não muda: a nota fica no Mac, no cofre | Na lixeira, a nota sai da busca, do agente, do calendário, das rotinas, das sugestões e dos links (pasta com ponto). Não expira nem vai ao Lixo do macOS. O [Desfazer] a devolve ao caminho de antes, ou como "Título 2" se o nome estiver ocupado, também depois de reiniciar | Baixo: nada some de vez; a reunião e a nota que mudou depois de lida não se apagam |
| L9 | **Escrever sem o escritor** | "O Kiwi só lê" | `writes` só com o escritor e o registro (`tools/server.ts`) | Não | — | Nenhum: é o modo de só leitura, de propósito |
| L10 | **Propostas e memória fora da sessão do app** | "Sem propostas" / "sem a memória" | `proposes` e `memory` ligados só com o app (`server.ts`); a memória pede o cofre | Não | — | Nenhum: é a CLI/headless |
| L11 | **Falar (o `cat_speak`) fora de um pedido** | "Só vale dentro de um pedido" | `speech` só num pedido em andamento (`kiwi-tool.ts`) | Não | — | Nenhum |
| L12 | **Calendário** | Lista, cria, muda e desmarca os itens do calendário do Kiwi (as linhas das notas), com desfazer pela Atividade; não convida ninguém nem manda e-mail | `calendar-tools.ts`, só com o calendário ligado (`this.calendar`) | Não | Convidar pessoas mandaria e-mail em nome da pessoa | Médio: ação para fora do Mac, sem desfazer |
| L13 | **Rotinas** | Propõe a rotina, que entra desligada; a pessoa cria, ajusta ou descarta | `routine_propose` (`tools.ts`) | Não | Criaria e ligaria rotinas sem aprovação | Baixo a médio: rotinas rodam sozinhas e gastam o plano |
| L14 | **Ler imagens, áudio e vídeo** | "Não consigo ver essa imagem" | O `files_read` só lê texto (pdf, planilha, docx, pptx, html, json, xml, canvas, drawio, zip); o áudio nunca vai (ADR 0011) | Sim, o áudio: "o áudio nunca vai" | A imagem iria ao agente | Imagem: médio (um print pode ter dado sensível que o filtro de texto não pega). Áudio: vetado pelo ADR |
| L15 | **O que o Kiwi diz quando não pode** | No balão, só o que o agente disser; o "Testar" mostra "Recusei o {tool}…" | O evento `permission` não vai ao balão (`ui/settings/agentText.ts` é o único que o trata) | Não | O balão diria o que foi recusado e por quê, e (spec #104, D1) ofereceria ligar a web | Nenhum |

## 3. Recomendação (para o cartão D3)

| # | Recomendação |
|---|---|
| L1 | **Corrigir** (task 2): o host lê o `name` do pedido, o falso igual ao real, aviso e botão no balão (D1) |
| L2 | **Liberado** (T557): o Gemini (busca e página) e o Antigravity (só a busca) pelo mesmo interruptor |
| L15 | Corrigir junto com o L1: a recusa da web no balão, com o botão de ligar |
| L8 | **Feito** (T558, spec #104): "apagar" é mover para a lixeira do Kiwi, com desfazer |
| L5 | **Feito** (T560, harry #534): uma lista de servidores MCP do terminal em Ajustes › Agente, um por um, desligados de fábrica; só os ligados vão ao agente, e o host recusa o resto (emenda do ADR 0011) |
| L7 | Manter fechado por ora; o `AskUserQuestion` com botões pode virar um spec de tela |
| L12, L13 | Manter como estão (a pessoa aprova o que sai do Mac) |
| L3, L4, L6 | **Manter fechados:** são o isolamento do ADR 0011 e do spec #8368 |
| L9, L10, L11, L14 | Manter (o áudio é vetado pelo ADR 0011; a imagem pede um spec próprio, com o filtro) |
