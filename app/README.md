# app/

O app do Kiwi Notes: Electrobun Livewire (main em Bun) com a UI em React + TypeScript + Vite (`ui/`). Vive na barra de menu, sem ícone no Dock.

## Rodar

```sh
cd app
bun install
bun dev        # builda a UI, abre o app na barra de menu, com ELECTROBUN_AGENT_CONTROL=1
bun dev:hmr    # igual, mas as janelas carregam do Vite (porta 5178) com HMR
bun test       # lógica TS (IPC, limpeza, a lógica e o editor da janela Notas…)
bun run test:dictation   # a bateria do ditado pela CLI headless: test/dictation/casos.jsonl (texto), falados.jsonl (say → STT) e precisos.jsonl (o modo preciso, se o Whisper small já estiver baixado); --only text|wav|precise
bun scripts/notes-ui-check.ts   # a janela Notas num Chromium headless (sem janela na tela), contra o vault de mentira
bun scripts/settings-ui-check.ts   # o atalho das notas nas Configurações, num WebKit headless com a CSP das views
bun run typecheck   # pede o devkit: numa worktree nova, rode antes `bun run prepare:eb` (ou um build)
bun run ui:build    # as UIs do AppEngine, uma por janela, em dist/<janela> (ADR 0006)
```

### Ditar pela CLI (T1740)

Com o modo headless de pé (`bun run cli start`, T1739), um ditado inteiro sai sem microfone nem colagem. O `insert.text`
vai sempre em dryRun, e o campo é descrito, não lido:

```
bun run cli dictate /tmp/frase.wav --app slack             # STT de verdade (say -o /tmp/frase.wav --data-format=LEI16@16000 "…")
bun run cli dictate --text "hum manda o relatório" --app teams --field-before "Oi."
bun run cli dictate --text "git status" --app ghostty      # tom literal: sem espaço automático
bun run cli dictate --text "comprar pão" --note            # a nota rápida
bun run cli dictate --batch casos.jsonl                    # bateria: um caso por linha, com "expect"
bun run cli dictate /tmp/frase.wav --live                  # L22: toca em tempo real; o relatório traz os "partials" da pílula
```

O relatório traz `raw`, `text`, `tone`, `latencyMs` e `insert {plan, reason, autoSpace, spaced, typed}`. O `typed` é
exatamente o que entraria no campo (null no `clipboardOnly`, quando nada entra). Um ditado que falhou
(`skipped: "error"`) sai com exit 1, e a bateria também, se algum caso falhar ou algum `expect` (`text`, `typed`,
`tone`, `plan`, `spaced`, `contains`) não bater. Um WAV relativo é da pasta de onde a CLI roda (no `bun run cli`, a
`app/`). Áudio só sintético.

As janelas são UIs do AppEngine (ADR 0006). Para testar uma troca de UI sem rebuild, num canal **local**: `bun run ui:publish settings --ui-version 0.1.1-local`, `bun run ui:serve` e o app com `KIWI_UI_CHANNEL=http://127.0.0.1:5179`. Nunca abra janela do app na tela de outra pessoa sem combinar (AGENTS.md).

Na primeira vez, `scripts/hutch.ts` baixa o Hutch fixado em `hutch-pin.json` (confere o sha256) para `~/.hutch/kiwinotes/`, e o Hutch baixa o Livewire 2026.11.5 de `kiwi-init/electrobun-livewire`.

**Pastas temporárias nos testes (spec #10077):** use `tempDir("kiwi-algo-")` de `test/tmp.ts`, e não `mkdtemp` solto. Ela apaga a pasta no fim do teste, mesmo quando ele falha ou estoura o tempo; criada num `beforeAll`, sai no fim da suíte. O preload (`test/preload.ts`, ligado no `bunfig.toml`) põe cada rodada do `bun test` numa pasta própria (o `TMPDIR` dos testes e dos processos que eles abrem). No fim, se sobrar alguma pasta `kiwi-*` ou `kn-*`, a suíte falha e diz o prefixo. `KIWI_TMP_STRICT=0` só mostra, e `KIWI_TMP_KEEP=1` mantém a pasta da rodada para olhar.

## Testar sem tela: a CLI headless (agentes, T1739)

O jeito padrão de um agente testar o app inteiro. Roda o motor do app (o `Session`, o helper Swift e as capacidades do contrato do AppEngine) no **Bun puro, fora do Electrobun**: não existe ícone na barra, janela nem pílula. Fica forçado:
- `KIWI_DEBUG=1`: todo `insert.text` é dryRun e nenhuma permissão é pedida;
- `KIWI_HEADLESS=1`: o helper sobe com `--headless`, sem tap do atalho, sem pílula e sem mic, e recusa `permissions.request` e `record.start`;
- os dados e o vault em `--data`: nunca o `~/Library/Application Support/KiwiNotes` nem o `~/KiwiNotes`.

```sh
cd app
bun run prepare:eb                         # uma vez por worktree (o contrato do AppEngine vem do devkit)
(cd ../native && swift build)              # o helper; ou use --no-helper para só as capacidades
bun run cli start --data /tmp/kn-test      # sobe em segundo plano e espera ficar de pé
bun run cli invoke notes.create '{"title":"Oi","content":"texto"}' --data /tmp/kn-test
bun run cli invoke notes.list --data /tmp/kn-test
bun run cli events --data /tmp/kn-test     # notes.changed, history.added, dictation.done, status, helper.event
bun run cli logs --follow --data /tmp/kn-test
bun run cli dictate …                      # T1740: ditar um wav ou um texto, com dryRun
bun run cli screenshot … / ui …            # T1742: prints e roteiros das janelas
bun run cli mem --data /tmp/kn-test        # a RAM do principal e do helper (spec #20953)
bun run cli stop --data /tmp/kn-test
```

- **A RAM (spec #20953):** o `cli mem` devolve, em bytes, o `phys_footprint` de agora (`now`) e o pico desde que o processo abriu (`peak`), o mesmo número do Monitor de Atividade, do principal (com o `heapUsed` e o `heapTotal` do JS) e do helper (`null` sem ele). Só números. O `bun run mem:scenarios [--only 1,3] [--out arquivo.json]` roda os seis roteiros (pasta grande, ditados, reunião, agente, janelas e os quatro sem a reunião somados numa sessão), cada um num headless próprio, e dá antes, pico e 30 s depois. Os roteiros 2, 3 e 6 pegam `kiwi lock bench` sozinhos. A reunião são dois processos (o `kiwi-helper --meeting-live --realtime --segments-live --linger`, que manda cada segmento na hora e fica de pé depois do fim, e um principal com o `MeetingNotes`), e precisa do banco das reuniões (`scripts/meeting-bench`).

- **A busca no texto dos arquivos (T21240, spec #21165):** `bun scripts/text-index-bench.ts [--out arquivo.json]`, com o `kiwi lock bench --ttl 10m`, cria 2.000 arquivos de texto inventados (py, ts, json, csv, txt e log, uns 100 MB) e dois csv de 20 MB num tmp, e dá a primeira indexação (direto no `TextIndex` e pelo app sem tela), a RAM do principal pelo `cli mem` (antes, o pico, depois e a 2ª abertura), o tempo de 20 buscas e o tamanho do índice em disco. O roteiro da tela é o `scripts/ui-scripts/busca-arquivos-texto.json`: o ⌘K lista um .py, um csv e um json, com o tipo e a linha, e abre cada um na linha achada. Ele precisa dos arquivos na pasta antes do `start`: `bun scripts/busca-arquivos-texto-seed.ts DIR`.
- **Saída e exit codes:** a saída é JSON. O exit code é 0 se deu certo, 1 se a capacidade respondeu erro (o JSON traz o `code`: `E_BAD_ARGS`, `E_NO_CAPABILITY`, `E_OUTSIDE_VAULT`…), 2 para uso errado e 3 quando não há headless de pé.
- **A pasta dos dados:** sem `--data`, vale `KIWI_HEADLESS_DATA`, senão `$TMPDIR/kiwinotes-headless`. Uma pasta que é (ou fica dentro de) `~/Library/Application Support/KiwiNotes`, `…/app.kiwinotes.desktop` ou `~/KiwiNotes`, symlinks resolvidos, é recusada com `E_REAL_DATA` (T1827).
- **O protocolo** (o socket `<data>/control.sock`, 0600, um JSON por linha: `status`, `mem`, `invoke`, `dictate`, `subscribe`, `stop`) está em `src/headless/server.ts` e no #1745.

### O host do agente pela CLI (T8478)

O host que conversa com o agente pelo ACP (`src/agent/`, [ADR 0012](../docs/adr/0012-host-do-agente.md)) roda pela CLI sem o headless de pé. **Para os agentes do time, tudo usa os falsos** (ADR 0011): o `claude` falso e o agente falso, que fala ACP. O Claude Code de verdade, só o harry abre.

```sh
bun run cli agent status --data /tmp/kn-test            # instalado? qual versão? logado? (sem ler credencial)
bun run cli agent ask "oi" --data /tmp/kn-test          # os eventos, um por linha, e a resposta no fim
bun run cli agent ask "de novo" --data /tmp/kn-test     # retoma a sessão (turno 2); --new começa outra
bun run cli agent ask "/limite" --data /tmp/kn-test     # o agente falso falha: /sem-login, /limite, /sem-rede, /cai
```

**O Gemini (spec #24666)** vai pelas mesmas duas, com `--agent gemini` e o `gemini` falso (`src/agent/fake/gemini.ts`); `--gemini PATH` aponta outro programa no lugar dele. Não há adaptador: o Gemini fala ACP sozinho. O login só se sabe ao abrir a sessão (`loginKnown: false` no `status`), e o Kiwi nunca lê o `~/.gemini`. A sessão dele fica em `<data>/agent/session-gemini.json`, separada da do Claude (`session-claude.json`). `KIWI_FAKE_AGENT_LOGGED_OUT=<arquivo>` faz o falso responder `authRequired` enquanto o arquivo existir.

```sh
bun run cli agent status --agent gemini --data /tmp/kn-test
bun run cli agent ask "oi" --agent gemini --data /tmp/kn-test
```

O agente falso também tem `/lento` (20 pedaços, um a cada 100 ms; Ctrl-C cancela) e `/permissao` (o host recusa). `KIWI_FAKE_CLAUDE_LOGGED_IN=0` faz o `claude` falso dizer que não está logado, e `--claude PATH` aponta outro programa no lugar dele. A sessão fica em `<data>/agent/`.

**O adaptador do Claude Code (T8540, spec #8368).** O Kiwi liga o Claude Code pelo adaptador ACP, baixado a pedido numa versão fixa, com cada pacote conferido e sem a cópia do Claude Code que viria junto ([ADR 0012](../docs/adr/0012-host-do-agente.md)):

```sh
bun run cli agent download --data /tmp/kn-test          # a lista fixa do npm (4,4 MB), conferida; a única ida à rede
bun run cli agent status --data /tmp/kn-test            # inclui o adaptador baixado e se a versão do Claude Code serve
bun run cli agent proof --data /tmp/kn-test             # a prova do builder: o adaptador de verdade com um claude falso
bun run cli agent proof --tools --data /tmp/kn-test     # o mesmo, com as ferramentas do Kiwi: o claude pediu a lista?
bun run cli agent remove --data /tmp/kn-test
```

O `proof` abre uma sessão sem mandar pedido e mostra o processo que o adaptador abriu, as opções de isolamento e o que a sessão recebeu. **O `proof --real` abre o Claude Code de verdade: só o harry roda, quando o lead pede** (ADR 0011). `KIWI_ADAPTER_PROOF=1 bun test src/agent/adapter` roda a mesma prova do builder como teste (ela vai ao npm, por isso fica fora do `bun test` comum).

**O agente dentro do app (T8678, spec #8339)**, pelas capacidades do contrato, com o headless de pé. **No headless, o agente é sempre o falso** (T32699, issue #461): o agente falso, o `claude` e o `agy` falsos, e o download sem `KIWI_ADAPTER_REGISTRY` falha (`E_ADAPTER_OFFLINE`) em vez de ir ao npm. O de verdade só com `KIWI_REAL_AGENT=1`, que só o harry usa, a pedido do lead; nenhum roteiro do repo a passa. `KIWI_FAKE_AGENT=1`, que os roteiros antigos passam, não muda mais nada. As outras chaves de teste só valem no headless: `KIWI_ADAPTER_REGISTRY` e `KIWI_ADAPTER_PACKAGES` (um registro do npm falso e a lista dele) e `KIWI_AGENT_IDLE_MS`:

```sh
bun run cli invoke agent.enable '{"consent":true}' --data /tmp/kn-test   # liga (a 1ª vez pede o aceite)
bun run cli invoke agent.download '{}' --data /tmp/kn-test               # volta logo; o progresso sai no evento agent.status
bun run cli invoke agent.ask '{"text":"oi"}' --data /tmp/kn-test         # volta com o id; a resposta sai no agent.turn
bun run cli events --follow --data /tmp/kn-test                          # os eventos agent.status e agent.turn, ao vivo
bun run cli invoke agent.disable '{}' --data /tmp/kn-test                # fecha o programa do agente na hora
```

**O agente escreve nas notas (T9251, spec #8356)** pelas ferramentas `notes_create`, `notes_append` e `notes_write`, com a versão lida e a cópia de antes nas Versões da nota e no registro do agente. Com o agente falso, `/tool <nome> <json>` chama uma ferramenta. O registro, o que cada pedido leu e mudou, sai pela capacidade e pela CLI:

```sh
bun run cli invoke agent.ask '{"text":"/tool notes_append {\"path\":\"Ideias.md\",\"text\":\"mais uma\"}"}' --data /tmp/kn-test
bun run cli invoke agent.activity '{"limit":10}' --data /tmp/kn-test    # os pedidos, do mais novo para o mais velho
bun run cli agent activity --limit 10 --data /tmp/kn-test               # o mesmo registro, lido direto dos dados
```

**O Kiwi escrevendo ao vivo (T20868, spec #20843):** cada escrita aceita solta um `agent.wrote` logo antes do `notes.changed` dela (ou do `files.changed`, num `.txt`). Ele leva o `turnId` do pedido, o `baseVersion` e a `version`, e os `edits` (`{from, to, removed, inserted}`, no texto de antes). Um arquivo que não é nota vem sem `edits`. O `applyLiveEdits` (`src/shared/live-edits.ts`) aplica os trechos ao texto de antes:

```sh
bun run cli events --data /tmp/kn-test | grep -A1 '"agent.wrote"'     # o aviso e, logo depois, o notes.changed da mesma escrita
```

**O desfazer (T9398, spec #9353)** volta o que um pedido mudou, nota por nota, só se a nota está como o agente deixou. Vai pelo headless de pé, e a janela das Notas vê a nota voltar:

```sh
bun run cli agent undo <pedido> --data /tmp/kn-test                     # o pedido inteiro (o id está no agent activity)
bun run cli agent undo <pedido> --change 2 --data /tmp/kn-test          # só a 2ª mudança dele
bun run cli invoke agent.undo '{"request":"<pedido>"}' --data /tmp/kn-test
```

Na janela, num WebKit headless: `KIWI_AGENT_UI_ONLY=desfazer bun scripts/agent-ui-check.ts`.

**O detector de segredos (T9701, spec #9690)** diz, trecho por trecho, o que o guardrail seguraria antes de o texto ir ao agente: **segredo** (tokens e chaves pelo formato, senhas pelo contexto, linhas de configuração, CPF e cartão válidos), **dúvida** (uma sequência aleatória solta, ou "senha:" seguida de uma palavra comum) ou limpo. IP, máquina, VPN, CSV de trabalho, nomes, e-mail, telefone, endereço, UUID, hash, UID ORBIT, recursos do Google Cloud, base64 de imagem e chave pública passam. Local, sem IA, em `src/guardrail/detector.ts`; ainda não é ligado ao agente (o filtro é o spec seguinte). Para conferir num texto, sem o headless:

```sh
bun run cli guardrail scan nota.md                 # cada trecho com a linha, o veredito, o tipo e a máscara
pbpaste | bun run cli guardrail scan -             # o texto copiado
```

A saída nunca traz o segredo: só o prefixo público do formato (`ghp_`, `AKIA`…) e o tamanho.

**A tela "Atividade do agente" (T9493, spec #9480)**, em Ajustes › Agente: a lista dos pedidos, o [Ver] e o [Desfazer]. O [Ver] é o `agent.change`, só de leitura, e a lista se atualiza pelo evento `agent.activityChanged`. Com o agente falso, um pedido pode chamar várias ferramentas, uma linha `/tool` para cada:

```sh
bun run cli invoke agent.change '{"request":"<pedido>","change":1}' --data /tmp/kn-test   # o antes e o depois da 1ª mudança
KIWI_AGENT_UI_ONLY=atividade bun scripts/agent-ui-check.ts                              # a seção, num WebKit headless
KIWI_AGENT_UI_ONLY=atividade-vazia bun scripts/agent-ui-check.ts                        # sem pedidos, com o agente desligado
```

**O filtro do guardrail (T9833, spec #9818)**: o que o agente lê e o que a pessoa pede saem sem os segredos (`src/guardrail/filter.ts`), cada um trocado por um marcador `‹segredo N · cccc›`, e a escrita do agente põe o original de volta, só na nota de onde ele saiu. Com o agente falso:

```sh
bun run cli invoke agent.ask '{"text":"/tool notes_read {\"path\":\"Acessos.md\"}"}' --data /tmp/kn-test   # a resposta traz o marcador, não o token
KIWI_AGENT_UI_ONLY=guardrail bun scripts/agent-ui-check.ts                                               # a Atividade diz o que o Kiwi segurou
```

**A pergunta na dúvida (T10122, spec #9873)**: o trecho em dúvida é perguntado à pessoa num cartão da janela principal, e a resposta fica lembrada por uma impressão digital com chave. Pela capacidade e num WebKit headless (o prazo menor, `KIWI_DOUBT_TIMEOUT_MS`, só vale com o agente falso):

```sh
bun run cli invoke agent.question '{}' --data /tmp/kn-test                                       # o cartão aberto, com os trechos
bun run cli invoke agent.answer '{"card":"<id>","fingerprint":"<fp>","answer":"send"}' --data /tmp/kn-test
bun run cli invoke agent.answers '{}' --data /tmp/kn-test                                        # o que já foi respondido, com a máscara
KIWI_AGENT_UI_ONLY=duvida bun scripts/agent-ui-check.ts                                          # o cartão, a Atividade e a lista
```

**A notificação quando o agente espera uma resposta (T10525, spec #9839)**: com a janela principal fora da vista, a pergunta na dúvida vira uma notificação do macOS, uma por cartão, que diz só de qual nota vem a dúvida. Quem notifica é o próprio app, pela dylib `libKiwiNotify.dylib` (native/Sources/KiwiNotify, ao lado do helper em `bin/`); o helper não é um `.app` e não pode. A permissão só é pedida no botão "Ligar as notificações" de Ajustes › Agente. Na CLI, o aviso falso `KIWI_FAKE_NOTICES=<notDetermined|denied|allowed>` registra cada pedido em `<dados>/fake-notices.jsonl`, e nada chama o macOS:

```sh
KIWI_FAKE_NOTICES=notDetermined KIWI_FAKE_AGENT=1 bun run cli start --no-helper --data /tmp/kn-test
bun run cli invoke agent.noticeAllow '{}' --data /tmp/kn-test          # o "clique" no botão: o pedido falso
bun run cli notice '{"view":false}' --data /tmp/kn-test                # a janela de mentira fora da vista
bun run cli notice '{"click":"kiwi.doubt.<cartão>"}' --data /tmp/kn-test  # o clique na notificação
KIWI_AGENT_UI_ONLY=aviso bun scripts/agent-ui-check.ts                 # a linha de Ajustes (e aviso-negado)
```

**A faixa da atualização do Sobre (T17098, spec #16837)**: `KIWI_FAKE_UPDATES` é o `UpdatesView` em JSON que o headless mostra no Sobre, para ver cada estado sem rede. O "Verificar" devolve o mesmo estado, e o "Atualizar e reiniciar" só passa a `applying`:

```sh
KIWI_FAKE_UPDATES='{"state":"downloading","version":"2026.11.3","done":39845888,"total":63963136}' bun run cli start --no-helper --data /tmp/kn-test
```

**"Abrir ao iniciar a sessão" (T36876, issue #3)**: o headless nunca registra um item de início do macOS. O dele é falso e começa desligado; `KIWI_FAKE_LOGIN_ITEM` dá outro estado (`on`, `needsApproval`, `unavailable`, ou `fail`, em que ligar falha). Um build com `KIWI_DEBUG=1` também usa um falso. `bun scripts/login-item-check.ts` roda a linha de Ajustes › Geral › Início em cada estado e tira os prints:

```sh
KIWI_FAKE_LOGIN_ITEM=needsApproval bun run cli start --no-helper --data /tmp/kn-test
```

**O passo da primeira abertura (T20796, spec #20780)**: `KIWI_FAKE_SETUP` é o `{permissions, model}` em JSON que o `setup.status` mostra; o botão de uma permissão só a marca como dada, sem helper nem macOS. O headless não grava o `firstRun` sozinho: um `settings.json` com `"firstRun": "pending"` na pasta de dados mostra o passo no hub. `bun scripts/first-run-check.ts [pasta]` faz isso e tira os prints:

```sh
KIWI_FAKE_SETUP='{"permissions":{"inputMonitoring":"undetermined","accessibility":"denied"},"model":{"state":"loading","phase":"downloading","fraction":0.42}}' bun run cli start --no-helper --data /tmp/kn-test
```

**A seção Agente dos Ajustes (T8762, spec #8373)**, de ponta a ponta, num comando só: `bun scripts/agent-ui-check.ts [pasta]` sobe o headless com o agente falso e um registro falso e lento, e roda na janela de verdade, num WebKit headless, os roteiros `ajustes-agente*.json`:
- o fluxo inteiro: ligar com a tela do aviso, baixar, cancelar, testar, os erros, o modelo, desligar e remover;
- os estados do Claude Code: não instalado, não logado e numa versão antiga, que o `claude` falso finge com `KIWI_FAKE_CLAUDE_VERSION` e `KIWI_FAKE_CLAUDE_LOGGED_IN=0`;
- o download sem rede;
- a escrita (spec #8356), na janela Notas: o agente falso acrescenta numa seção, troca outra e cria uma nota, e a janela mostra cada mudança.

Os prints de cada estado ficam na pasta. `KIWI_AGENT_UI_ONLY=escrita` roda só um cenário.

### Ver as janelas pela CLI, fora da tela (T1742)

Com o headless de pé (`bun run cli start --data DIR --no-helper`), as janelas de verdade abrem num WebKit headless, sem nada na tela de ninguém:

```sh
bun run cli screenshot notes --scale 1,2 --theme light,dark --note Pessoas/Ana.md --data DIR
bun run cli ui notes --script passos.json --out /tmp/prints --data DIR
```

- **O que roda:** o build da janela (o mesmo `vite build` do `ui:build`, guardado em `node_modules/.cache/kiwi-cli-ui/` e refeito quando `ui/` ou `src/` mudam), servido com a `VIEWS_CSP`. O `window.engine` imita o do preload e leva cada `invoke` ao headless, e os eventos do headless (`notes.changed`, `history.added`) chegam à página.
- **O padrão:** WebKit, porque o Chromium headless ignora o `-webkit-font-smoothing` (#1765), em 2x, claro, no tamanho da janela (`src/shared/window-specs.ts`) e com reduced motion, sem animação no print. Para mudar: `--browser chromium`, `--size WxH`, `--motion`. Com `--dist DIR`, usa um build pronto, como o de outro worktree para o antes e depois.
- **A saída:** JSON com os PNGs (um `--note` que não abre vira um aviso em `problems`), se a UI chamou `engine.ready()`, os erros da página e de CSP (`problems`), o que tentou sair para a rede (`blocked`) e as capacidades chamadas. Qualquer problema dá exit 1, e o PNG sai assim mesmo.
- **Isolamento:** a página não sai para a rede, e o `clipboard.write` nunca chega ao engine: o texto fica em `clipboard` no relatório. O `blocked` não lista WebSocket, porque a rota do Playwright não pega esse tipo de conexão. Mesmo assim, nada sai do Mac: a CSP só deixa `ws://127.0.0.1:*`.
- **Os passos** (`scripts/ui-steps.ts`): `click`, `fill`, `type`, `press` (⌘K é `"Meta+k"`), `hover`, `scroll` (o mouse no elemento e a roda, `"y": 400`), `expectScroll` (o `scrollTop` entre `min` e `max`), `waitFor`, `wait`, `expectText`, `expectCount`, `screenshot` e `invoke`, que é uma capacidade direto no engine, como uma edição no Obsidian. No `notes.save`, `"baseVersion": "current"` usa a versão de agora; um save que não grava faz o passo falhar. O script para no primeiro passo que falha e deixa `falhou-passo-N.png`.

```json
{ "window": "notes", "theme": "dark", "steps": [
  { "press": "Meta+k" }, { "type": "projeto" }, { "press": "Enter" },
  { "expectText": ".kn-side-item[aria-current=page]", "text": "Projeto X" },
  { "screenshot": "projeto.png" }
] }
```

Os roteiros prontos ficam em `scripts/ui-scripts/`. Por exemplo, `bun run cli ui hub --script scripts/ui-scripts/hub-notas-teclas.json` confere que o ⌘N das Notas não age com outra seção do hub na tela (T2200) e que o ⌘K abre a busca por cima do Ditado sem trocar de aba, mas não nas Configurações (spec #16821). O `hub-busca-abas` (T16841) passa o ⌘K pelas quatro abas e pelo clique na barra da Início: a busca abre por cima sem trocar de aba, o Esc e o clique fora fecham, o Enter abre a nota nas Notas e as Configurações não abrem a busca. A intro tem três: `intro-fim` (o padrão da CLI, Reduzir movimento, termina em menos de 8 s), `intro-pular` (um clique fecha) e `intro-movimento` (T4136, T14851), que toca a intro inteira do KiwiCat com animação, 5,35 s, e por isso roda com `--motion`: `bun run cli ui intro --script scripts/ui-scripts/intro-movimento.json --motion`. O fim que vira o hub (T16769) tem um check próprio, `bun scripts/intro-hub-check.ts`: a moldura termina no retângulo do hub (o padrão e um salvo), com os cantos e a cor dele, e o hub aparece só com o fade. O `barra-rolagem` (T4505) rola os Ajustes e confere que a barra fina aparece ao rolar, que a roda sobre ela continua rolando, que ela fica com o mouse em cima e que some sozinha.

Na primeira vez: `bunx playwright-core install webkit`. Num worktree novo: `bun run prepare:eb`, sem o qual o Vite não builda.

## Dirigir o app (agentes)

Com o app de pé:

```sh
bun run agent apps
bun run agent call actions.invoke '{"name":"open-window","params":{"window":"settings"}}'
bun run agent screenshot /tmp/settings.png 1
```

As janelas têm CSP sem `'unsafe-eval'` (T1378): um eval com resposta pela ponte (`evaluateJavascriptWithResponse`, que usa `new Function`) devolve erro, e não é bug do app. Para ler ou mexer na página, use o Agent Control (`bun run agent …`) ou o `executeJavascript`, que vem do WebView e não passa pela CSP.

## O ditado (T58)

O app sobe o helper Swift (`native/`) e fala com ele por um socket unix (`src/bun/sidecar.ts`, [ADR 0001](../docs/adr/0001-ipc.md)). Um ditado faz `transcript.final` → limpeza (regras, LLM local opcional, tom do app em que a pessoa ditou) → snippets → `insert.text` → histórico → pílula em `done` (`src/bun/dictation.ts`).

**Ditado vira nota (T1320).** Com ⌥ segurado ao apertar o atalho, o ditado vira uma nota nova em `~/KiwiNotes/Caixa de entrada/`, em vez de ser colado. O título sai da 1ª frase, e o frontmatter leva `date` e `source: dictation`. No Histórico, o ícone de nota de cada ditado ("Enviar para nota…") manda o texto para uma nota nova ou para o fim de uma que existe. O trecho entra com a legenda `*🎙 ditado às HH:MM*` e, nela, o id do ditado num comentário do Obsidian (`%%dictation:<id>%%`, que ele esconde). É pelo id que mandar de novo não duplica, mesmo com dois ditados iguais no mesmo minuto (T1565). Para conferir o Histórico sem abrir o app: `bun run ui:build && bun scripts/history-ui-check.ts`, que usa o WebKit headless com a CSP das views.

- `bun run build` e `bun dev` compilam o helper antes (`scripts/build-helper.ts`) e o põem dentro do app, em `bin/kiwi-helper`. O `scripts/info-plist.ts` põe o `NSMicrophoneUsageDescription` no Info.plist.
- `KIWI_DATA_DIR=<pasta>`: dicionário, snippets e histórico fora dos reais.
- `KIWI_HELPER=<caminho>`: outro build do helper. `KIWI_LLM_MODE=auto|always` liga o LLM (o padrão é `off`, [ADR 0002](../docs/adr/0002-limpeza.md)).

### Testar sem microfone (agentes)

Agente não usa o mic, não cola e não mexe no clipboard (AGENTS.md). Com `KIWI_DEBUG=1`, todo `insert.text` sai com `dryRun`, e um áudio sintético faz o caminho de um ditado:

```sh
say -v "Flo (Português (Brasil))" -o /tmp/frase.aiff "hum oi ana segue o relatório do orbit"
KIWI_DEBUG=1 KIWI_DATA_DIR=/tmp/kiwi-teste bun dev
bun run agent call actions.invoke '{"name":"debug-transcribe","params":{"path":"/tmp/frase.aiff"}}'
```

A ação devolve o texto final, o tom e o tempo do lado do app; o ditado entra no histórico de teste.

## Layout

- `src/bun/`: processo principal (barra de menu, janelas, ações de agente, o sidecar e o fluxo do ditado).
- `src/shared/ipc.ts`: contrato com o sidecar Swift ([ADR 0001](../docs/adr/0001-ipc.md)).
- `ui/<janela>/`: uma entrada HTML por janela (`settings`, `history`), servidas em `views://ui/<janela>/index.html`.
- `ui/src/styles/tokens.css`: tokens (cores claro/escuro, raios, sombras, tipografia SF, movimento).
- `ui/src/kit/`: primitivas (`Window`, `Section`, `Row`, `Button`, `Switch`, `Segmented`, `Kbd`, `Empty`).

## Movimento

No estilo do Channels: CSS, sem biblioteca. `--fast`/`--slow` com `--ease` para fades; as springs `--glide` (janelas, seleções) e `--pop` (toques). Um controle pressionado afunda para 0.96; a seleção do segmentado desliza num pill só; a janela entra com `window-in`, e o conteúdo sobe em escada. A entrada só toca com o documento visível, porque o WebKit pausa animações em janela coberta. Reduced motion do sistema corta tudo.
