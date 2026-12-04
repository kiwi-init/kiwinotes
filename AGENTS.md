# Kiwi Notes: regras para agentes e pessoas

O trabalho é coordenado no canal **kiwinotes** do Kiwi Channels. Toda mudança nasce de uma task (`T<n>`) filed sob um spec aprovado.

## Privacidade (inegociável)
- **Todo exemplo é fictício, por inteiro** (#17952). Nome, nota, pasta, projeto, empresa, cliente, e-mail, ID, caminho, texto, número: tudo o que aparece em código, teste, fixture, commit, corpo de PR, issue, print ou doc é inventado na hora (`Ana`, `Projeto X`, `exemplo`). Nada vem do Mac, das notas, das instruções globais nem do trabalho de quem usa a máquina: nem um pedaço, nem trocando o nome. Na dúvida, invente outro. As regras abaixo (#14082, #14435 e a guarda antes do push) detalham esta.
- **Tudo é local, menos o agente que a pessoa escolher** ([ADR 0011](docs/adr/0011-agente-e-privacidade.md)). Sem telemetria, sem analytics, sem STT na nuvem, e nenhum outro modelo de IA, nem local, no lugar do agente. O agente vem desligado. Ligado, ele recebe o texto do pedido, os trechos que lê pelas ferramentas do Kiwi e a transcrição de uma reunião gravada, quando ela termina; o áudio nunca vai. O login é do próprio agente: o Kiwi nunca pede, lê nem guarda senha ou token. A voz do Kiwi pode sair por um provedor na nuvem (hoje, o ElevenLabs e o Google Cloud TTS), só se a pessoa ligar: vai só o texto falado, pelo filtro de segredos, e a chave da API dela fica no Keychain, nunca em arquivo ou log (emenda do ADR 0011, specs #31616 e #36976).
- O que o app baixa, decidido pelo harry: a atualização do app pelo GitHub Releases (ADR 0008, #1966), a UI nova das janelas pelo release `ui-channel`, que desliga junto com as atualizações (ADR 0006, spec #25011), os modelos de voz e o adaptador ACP do agente, só com o clique da pessoa, numa versão fixa e conferida, e sem a cópia do Claude Code que vem junto dele (#8368, #8403). São só downloads, e nada da pessoa vai junto.
- **Os testes usam um agente falso.** Nenhum agente do time liga o agente de verdade nem usa a assinatura do harry. O agente de verdade, só o harry testa, e quem pede é o lead.
- Nunca commite áudio, transcrições reais, modelos baixados ou credenciais.
- **Nada do contexto privado do Mac no repo** (#14082). As instruções globais, as notas, os caminhos e os nomes do trabalho de quem usa a máquina não entram em código, teste, pasta falsa, print nem doc. Dado de exemplo é inventado (`exemplo`, `Ana`, `Projeto X`). O CI barra os termos conhecidos com o `app/scripts/privacy-check.ts`, por uma lista em hash. Para um termo novo, rode `bun scripts/privacy-check.ts --hash "…"` e ponha a linha no `privacy-terms.txt`.
- **Agente não usa o microfone real.** Nada que ligue o mic: `record.start`, o atalho, ou uma ação do app (agent control) que grave, mesmo que o Terminal já tenha a permissão. Para ver o overlay, use `overlay.state`, que não liga o mic. Diagnóstico com áudio sintético (`say`) ou com os arquivos que o harry gravar para isso. Teste com o mic real é só do harry, e quem pede é o lead (#320).
- **Agente não mexe na sessão do harry.** Nos testes, nada de AppleScript (`osascript`), abrir ou controlar outro app, colar nem escrever no clipboard real: a colagem cai no app que estiver na frente, que pode ser uma conversa dele. O `insert.text` dos agentes vai sempre com `dryRun: true` (o app em `KIWI_DEBUG=1` faz isso sozinho). Colagem de verdade é teste do harry, pedido pelo lead (#489).
- **As notas do harry não vão ao repo, nunca** (#14435, #14438). Elas apontam para a pasta de trabalho dele, com dados confidenciais. Um agente pode abrir uma nota neste Mac para entender um erro ou testar. O conteúdo dela não vai a commit, teste, fixture, print, corpo de PR nem issue. O log do app, só com o ok dele, e só horários, números e eventos: nunca nome de nota ou de pasta. Testes, prints e exemplos usam conteúdo inventado, de outro assunto.
- **A guarda antes do push** (spec #14415). O `bun install` liga o hook `pre-push` (`core.hooksPath` = `.githooks`), e o CI repete a guarda em cada PR. Ela roda nos commits que vão subir, linha por linha e nas mensagens: a lista em hash, os IDs de nuvem (service account do GCP, `projects/<id>`, `gs://`, ARN e chave da AWS), as chaves e os tokens que o guardrail reconhece pelo formato, os nomes de máquina `<nome>.local` e, por OCR local (o Vision do macOS), o texto dos prints novos. Se algo barra, o push não sai, e a saída diz o arquivo, a linha e o motivo, nunca o valor.
  - **Valores de exemplo** passam: `prj-exemplo…`, `sa-exemplo@prj-exemplo….iam.gserviceaccount.com`, `gs://exemplo-…`, a conta AWS `123456789012`, `exemplo.local`.
  - **Falso positivo:** uma exceção por arquivo e por linha em `app/scripts/privacy-exceptions.txt`, com o motivo, revisada no PR. Nunca por termo. `bun scripts/push-guard.ts --line <arquivo> <n>` dá a linha certa.
  - **Nunca** `git push --no-verify`.
  - **Worktree antiga:** um branch de antes da guarda não tem a pasta `.githooks`, e o git não roda hook nenhum. Rebaseie na `main` antes do push.
- **Agente não dispara diálogo do macOS.** Nada que possa abrir um pedido do sistema na tela do harry: permissões (`permissions.request`, `AXIsProcessTrustedWithOptions`, mic), Automação ou Ajustes. Fluxo de permissão se testa só com o helper falso, e a chave `defaults` de `com.kiwinotes.helper` não se mexe. Rodar o app ou o helper de verdade só quando todas as permissões já estão dadas, e mesmo assim sem mic e com `dryRun` (#536).

## Branches e PRs
- **1 spec = 1 issue = 1 PR** (#4331, #36944, harry #57). Cada ponto (uma correção, uma feature, um botão) é um spec. Um pedido com vários pontos vira vários specs. Um spec com 10 tasks continua sendo **um PR só**, não 10.
- Aprovado o spec, o lead abre a issue no repo (`gh issue create`), com o link do spec do Kiwi (#N), e cria o **branch de integração** do spec, `kn/S<N>-<slug>` (o número da mensagem do spec), a partir da `origin/main`.
- **As tasks não abrem PR.** Cada uma trabalha no próprio branch, a partir do de integração, testa tudo localmente e faz o push. A rodada de revisão é no sha (`kiwi task review T<n> --at <sha>`); o revisor roda os testes no mesmo sha, também localmente. Aprovada a task, o lead junta o branch dela no de integração.
- **O PR do spec só abre quando todas as tasks estiverem feitas, revisadas e juntas** no branch de integração. Ele resolve só aquela issue e leva `Closes #<issue>` no corpo, para o merge fechá-la.
- O PR leva **um print ou um vídeo** do resultado, o que for mais fácil, no corpo do PR e no canal da task, para o harry ver se está certo (#4370). Ele sai do WebKit headless ou da CLI (`bun run cli screenshot`, `bun run cli ui … --script`), nunca abrindo o app na tela dele. Num PR só de docs, um print do trecho mudado. O revisor confere que ele existe e bate com o que o PR diz.
- **Os prints ficam fora da `main`, no branch órfão `evidence`** (spec #13895): uma pasta por task, `T<n>/`, em WebP. Uma vez por máquina: `git worktree add ../kiwinotes-wt/evidence evidence`. Para cada print: copie para `../kiwinotes-wt/evidence/T<n>/`, `git -C ../kiwinotes-wt/evidence pull --rebase`, depois `add`, `commit` e `push`. No corpo do PR, o link é `https://github.com/kiwi-init/kiwinotes/blob/evidence/T<n>/arquivo.webp?raw=true`. Nada de print em `docs/` na `main`.
- `main` só muda por PR e está sempre buildável. Nunca faça force-push nela.
- Trabalhe em `kn/T<n>-<slug>`, por exemplo `kn/T3-stt-benchmark`. Uma task por branch.
- O corpo do PR diz o spec, as tasks, o que mudou e como foi verificado (os comandos e o que se observou).
- Quem revisa é outra pessoa ou agente (`kiwi task review T3`). O lead faz o merge com squash.
- **O CI usa uma máquina macOS por PR** (spec #21331; o GitHub dá 5 ao mesmo tempo). O `typecheck` roda no Linux; o `bun test`, no Mac só quando o PR mexe em algo além de `*.md` fora de `app/` e `native/`; o `swift test`, só quando o PR mexe em `native/` ou no `ci.yml`. O check pulado sai verde, no Linux, com o passo `pulado: <motivo>`. Na `main`, roda tudo.
- **Não gargalar os runners macOS** (harry #57: um spec levou ~20 h, ~5 h delas esperando o GitHub). O CI só roda em `pull_request` e em push na `main`; o push de um branch de task não gasta máquina nenhuma. Então:
  - a suíte e os roteiros das tasks rodam aqui, com o `kiwi lock bench`, e não no CI;
  - o PR do spec abre uma vez, já pronto, e não como rascunho;
  - cada push no PR é um run novo no macOS: junte as correções e empurre poucas vezes;
  - um PR do spec por vez em revisão no CI, para não disputar as 5 máquinas com o release.
- **Merge só pelo portão:** `cd app && bun scripts/merge-gate.ts <PR> --merge -- --delete-branch`. Ele aceita o pulado com motivo e barra o check vermelho, o que falta, o que ainda roda e o pulado sem motivo, e faz o squash preso ao sha conferido. Só julga os checks do nosso CI (as Actions deste repo); o de um app de fora, como o "Proof" do Blacksmith, sai como "ignorado (app de fora)" e não barra nem libera (T24794).
- **Check vermelho por instabilidade:** `gh run rerun <run> --failed`, só os jobs que falharam, nunca o run inteiro (cada job de novo pega outra máquina macOS).

## Releases
- **Só com o ok do harry**, e quem solta é o releaser (harry #24906), falando antes com o lead.
- **Tag só pelo `release-tag.ts`.** Ele só tagueia um sha com o CI verde. Um tag à mão num sha com o CI rodando cai vermelho se outro merge cancelar esse run, e já terá gastado os ~30 min do build.
- **A versão é `vANO.MÊS.N`**, no formato do Channels (spec #13879). O N conta os releases do mês: `v2026.11.1`, `v2026.11.2`, `v2026.12.1`. Não há mais rc.
- **Congelamento** (spec #29579): do "pode soltar" do harry até o tag, só entram na `main` os PRs que o release precisa. O lead avisa no #general quando congela e quando solta; os outros PRs esperam, aprovados. Depois do tag, os merges voltam um por vez: o próximo só quando o CI da `main` do anterior ficar verde.
- **O tag vai num sha verde da `main`.** O CI da `main` cancela a suíte do commit anterior quando entra outro merge, então um commit cancelado não tem resultado. O último verde: `cd app && bun scripts/main-green.ts`; um sha certo: `bun scripts/main-green.ts <sha>`.
- **Antes do tag, o ensaio do atualizador** (spec #35624, T36714). A 2026.11.16 recusou a 2026.11.17 porque o atualizador só tinha sido testado com uma pasta montada à mão (#521). Os dois passos, no sha que vai ser tagueado:
  - `cd app && bun scripts/update-rehearsal.ts --from latest --to derive`, com o `kiwi lock bench`. Ele instala a última versão publicada num HOME temporário e a atualiza, sem tela, pelo helper nativo de verdade do Electrobun, pelo `AppUpdates` e pelo `verifyPrepared`. Ele também confere que nada mudou no Application Support de verdade nem em `/Applications`.
  - O `update-rehearsal.yml` ("Run workflow"; quem dispara é o lead): o mesmo ensaio num runner macOS, com o build e a assinatura Developer ID do release, o requisito real e o `--apply-update`. Não publica nada, e o artifact fica 1 dia.
  - Os dois saem com "ensaio: tudo certo". Se não, não há tag. Trocou o Electrobun? Rode o local com `--record test/fixtures/electrobun-prepared.json`: o `updates.test.ts` barra a fixture de outra versão.
- **O passo a passo** (spec #29579, sem o PR da versão), com o lease `kiwi lock release-tag --ttl 1h`:
  1. `cd app && bun scripts/release-tag.ts --dry-run`: o último sha verde da `main` e o próximo tag. Com um sha que o lead indicou: `bun scripts/release-tag.ts <sha> --dry-run`.
  2. `bun scripts/release-tag.ts` (ou `… <sha>`): cria e envia o tag, acompanha o `release.yml` e, no fim, imprime a tabela com o tempo de cada etapa. Ela vai no thread do release.
  3. O `release.yml` confere que o tag é `vANO.MÊS.N` num commit da `main` (`on-main`), espera o CI daquele sha verde (`ci-green`, até 45 min), carimba a versão do tag no `app/package.json` do build, assina, notariza e publica o "Kiwi Notes ANO.MÊS.N". As notas listam os PRs desde o release anterior, com um rodapé de onde baixar e como conferir. O release também sobrescreve o feed antigo das rc (`updates-rc`).
  4. Confira o release: as notas, o `.dmg`, o `.tar.zst` e o `-update.json`, e que ele virou o "latest".
- A `main` não muda no release: o `app/package.json` dela fica na versão do último PR que a mudou, e o CHANGELOG aponta para as notas de cada release.

## Ordem do trabalho
- O trabalho segue a ordem dos rooms do Kiwi Channels: **1. #meetings** (reuniões, fase 2) → **2. #overall-levelup** (nivelar a qualidade do app em todos os aspectos e funções) → **3. #mega-idea** (o agente e o Kiwi-cat).
- A mega-ideia só começa quando o overall level up estiver 100% limpo.
- Dentro de cada room, os specs andam por fase, 1 ou 2 por vez.
- Uma correção urgente (algo quebrado na `main` ou num build do harry) pode passar na frente, se o lead disser.

## Pastas de trabalho (worktrees)
- Vários agentes dividem esta máquina. A pasta principal (`kiwinotes/`) fica **sempre em `main`**: ninguém troca de branch nela.
- Cada task tem o próprio worktree: `git worktree add ../kiwinotes-wt/T<n> -b kn/T<n>-<slug> origin/main`. Trabalhe, faça os commits e o push dali.
- **Limpeza ao fechar o spec** (harry #57). Depois do merge do PR do spec, cada agente apaga o que criou para ele: `git worktree remove ../kiwinotes-wt/T<n>`, `git branch -D kn/T<n>-<slug>` e `git push origin --delete kn/T<n>-<slug>`. O lead apaga o branch de integração (o portão já apaga o do PR com `--delete-branch`) e confere que não ficou nada: `git worktree list`, `git branch --list 'kn/*'` e `git ls-remote --heads origin` (só a `main` e o `evidence`).

## Labs (experimentos)
- **Todo lab é só local** (harry #31554). Quando uma pessoa pede um lab para testar algo, ele nasce numa pasta `lab/` só no Mac e não sobe ao repo. Não tem PR, issue, CI nem `bun test` do time.
- O lab mora em `lab/<nome>/`, no checkout principal (`kiwinotes/lab/`), que nunca troca de branch. Ele pode importar `../../app/src/…` e lê a `main`. O `.gitignore` tem `/lab/`.
- As saídas (áudio, medidas) ficam em `lab/<nome>/saidas/`.
- Quem decide levar o lab ao app é a pessoa que o pediu. Aí se abrem o spec, a issue e o PR, como sempre.
- Um lab nunca entra num worktree de task nem num commit.

## Código do VoiceInk (GPL-3.0)
- O Kiwi porta o motor local do VoiceInk (ADR 0004). Todo arquivo portado, em Swift ou TS, leva no topo: `// Portado de VoiceInk/<caminho> @ <commit> (GPL-3.0). Mudanças: …`.
- Só a parte local: nada de provedores de nuvem, Sparkle, RemoteConfig ou anúncios.

## Layout
- `app/`: o app Electrobun Livewire (main em Bun) com a UI em React + TS + Vite (`app/ui/`).
- `native/`: o helper Swift (sidecar), um Swift Package com áudio, atalho, overlay, inserção e notificações.
- `docs/specs/`: os specs aprovados e as notas de cada parte do app. `docs/adr/`: as decisões de arquitetura (uma por arquivo, curta). `docs/design/`: a marca, os mockups e a arte do Kiwi Cat que o app usa (o ícone e o gato leem daqui). `docs/research/`: as pesquisas. O que saiu do repo, e o commit em que estava, fica em `docs/arquivo.md`.
- `licenses/`: as licenças do código portado de outros projetos (veja o `NOTICE`).

## Testes
- Lógica TS: `bun test`. Lógica Swift: `swift test` em `native/`.
- **Teste pela CLI headless** (`bun run cli`, `app/README.md`): o app inteiro (as capacidades do AppEngine, o helper, o ditado com dryRun) sem nada na tela de ninguém e com os dados num tmp. É o padrão para testar comportamento.
- **O helper dos testes tem o SDK do release** (spec #2980). O `swift build` daqui carimba `sdk 14.0`, e o release `sdk 26.5`; o WebKit e o AppKit mudam de comportamento por ele (T1965). O headless e os roteiros que sobem o helper usam uma cópia remarcada com o `native/release-sdk.txt` (`kiwi-helper-sdk26.5`, ao lado do helper). `KIWI_HELPER_SDK=local` roda com o SDK do build; `bun scripts/helper-release-sdk.ts` remarca à mão. O `swift test` não muda: ele roda no `xctest` do Xcode. Mudou o Xcode do runner? O release para na guarda, e um PR de uma linha atualiza o arquivo.
- **Tipo de arquivo novo nas Notas passa pela régua** (spec #21156): a linha dele toda preenchida em `docs/specs/regua-dos-arquivos.md` (cada "falta" com o spec ou a issue que fecha, cada "n/a" com o motivo) e a fixture difícil em `app/test/regua/arquivos.ts`. Um tipo em `VIEWER_TYPES` sem linha quebra o `bun test test/regua`. Fechou uma "falta"? A troca para "cumpre" vai no mesmo PR; o teste pede.
- **Mudou a limpeza, o tom ou a inserção do ditado?** Rode `bun run test:dictation` em `app/`, a bateria de regressão de `app/test/dictation/`. São casos de texto e casos falados (`say` → STT, sem mic), e ela sai com exit 1 se algum caso falhar. O modo falado usa o STT: pegue `kiwi lock bench` antes. Um caso novo que mostra um problema de verdade entra com `known` e a task do bug.
- Comportamento do app: rode com `ELECTROBUN_AGENT_CONTROL=1` e dirija pelo MCP do Livewire, **só com horário combinado** com a pessoa do Mac (veja abaixo).
- A máquina é compartilhada (M1 Pro, 16 GB): não rode benchmarks pesados em paralelo com outro agente. Pegue `kiwi lock bench` antes.
- **Build novo no Mac de uma pessoa:** nunca deixe dois Kiwi Notes rodando. O agente só fecha o build que **ele mesmo** abriu, pelo caminho da worktree dele (`pkill -f "<sua worktree>/app/build/.*/Kiwi Notes.app/Contents/MacOS"`), e confere com `pgrep -fl "Kiwi Notes|kiwi-helper"`. O app da pessoa quem fecha é ela: todo roteiro de teste começa por "feche o app antigo (menu › Sair do Kiwi Notes)". Desde o T992, um build novo fecha o antigo sozinho; o risco que sobra é um build anterior ao T992.
- **Matar processos, só os seus** (T36297, #36345): os roteiros e o headless se fecham pelo caminho da sua worktree (`pkill -f "kiwinotes-wt/T<n>/app/scripts/"`) ou pelos PIDs que você guardou. Nunca por um nome de roteiro solto (`grep calendar- | xargs kill`): ele pega os roteiros de outra worktree, e o Playwright, no SIGTERM, fecha o navegador do outro agente no meio de um passo ("Target page, context or browser has been closed", sem asserção).
- **Rodar o app aparece na tela**, mesmo isolado (`KIWI_DATA_DIR` num tmp, `KIWI_DEBUG=1`) e pelo MCP: põe um 2º ícone na barra e abre janelas (#1267). Só com horário combinado. Sem combinar, teste por `bun test`/`swift test` e pelo helper falso.
