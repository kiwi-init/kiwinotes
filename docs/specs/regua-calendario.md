# A régua do Calendário

Esta régua diz o que a aba Calendário tem de fazer para chegar ao nível do Teams, do Calendário do Mac e do Google Agenda, ou passar deles. É a régua do spec #34706 do Kiwi (T34732), pedido pelo harry em #34705 e #34706. A referência é o **comportamento** dessas três apps, não a aparência: o Kiwi segue o desenho dele.

## Como ler

Cada linha diz o que as referências fazem e o que o Kiwi faz. A última coluna diz como está a linha:

- **cumpre:** vale no Kiwi, e a linha diz o teste ou o roteiro que prova. A task que fechou cada linha está no fim, em "As tasks que fecharam a régua"; a linha que não está lá já valia na `main` de onde saiu o branch (7b6354e6);
- **n/a:** não se aplica, e a linha diz o porquê.

No começo, as linhas que não valiam diziam "falta", com a parte do spec #34706 ou a task que as fecharia. Hoje nenhuma linha diz "falta": todas cumprem, ou são n/a.

Fontes das referências:
- [Google Agenda, atalhos de teclado](https://support.google.com/calendar/answer/37034);
- [Calendário do Mac, atalhos](https://support.apple.com/guide/calendar/keyboard-shortcuts-ical002/mac);
- [Teams, atalhos](https://support.microsoft.com/en-us/office/keyboard-shortcuts-for-microsoft-teams-2e8e2a70-e8d8-4a19-949b-4c36dd5292d2);
- o uso das três apps.

## 1. Teclado e atalhos

| # | Comportamento | Nas referências | No Kiwi hoje | Estado |
|---|---|---|---|---|
| 1.1 | Ir para hoje pela tecla | Google `t`, Mac ⌘T, Teams ⌘T | a tecla T, fora de campo de texto, e o botão "Hoje" (`keys.test.ts`, `calendar-keys-check`) | cumpre (T34762) |
| 1.2 | Período anterior e próximo pela tecla | Google `k`/`j`, Mac ⌘← e ⌘→, Teams ⌥⌘← e ⌥⌘→ | J e K, ou → e ← fora da escolha da vista e do item com o foco, e os botões ‹ e › (`keys.test.ts`, `calendar-keys-check`) | cumpre (T34762) |
| 1.3 | Trocar a vista pela tecla | Google `d` `w` `m` `a` (ou 1 a 5), Mac ⌘1 a ⌘4, Teams ⌃⌘1 a ⌃⌘5 | D, W, M, A e Y (o Ano, T34785), sem ⌘ e só fora de campo de texto (lead #34756); cada botão diz a tecla no `aria-keyshortcuts` (`keys.test.ts`, `calendar-keys-check`) | cumpre (T34762) |
| 1.4 | Novo item pela tecla | Google `c`, Mac ⌘N, Teams ⌘N | a tecla C abre o "+ Novo", com o foco no título (`calendar-keys-check`) | cumpre (T34762) |
| 1.5 | Ir para uma data | Google `g`, Mac ⇧⌘T | a tecla G abre o "ir para uma data": o Enter vai ao dia, o Esc fecha (`calendar-keys-check`) | cumpre (T34762) |
| 1.6 | Apagar o item escolhido com Delete, com Desfazer | Google Delete e `z`, Mac Delete e ⌘Z | Delete ou ⌫ apaga o item com o foco, o do painel largo ou o do cartão (numa repetição, só aquela vez), e nunca dentro de um campo. O Desfazer recebe o foco (Enter desfaz), e o ⌘Z também desfaz | cumpre (T34745): `calendar-ui-check` 3c, em pt e en; `calendar.delete e calendar.restore` em `src/bun/calendar.test.ts`; `quem edita e a tecla Delete` em `ui/calendar/edit.test.tsx` |
| 1.7 | Andar entre os itens pelo teclado | Mac: Tab e as setas | Tab anda entre os itens, e Enter ou espaço abre o painel largo. As setas andam do item com o foco ao mais perto daquele lado: ↑ e ↓ na coluna do dia, ← e → ao dia do lado | cumpre (T34765): `calendar-move-check`, em pt e en; `as setas vão ao item mais perto daquele lado` em `ui/calendar/model.test.ts` |
| 1.8 | Mover o item pelo teclado | Mac: ⌃⌥↑ e ⌃⌥↓ andam 15 min, e ⌃⌥← e ⌃⌥→ andam um dia | ⌥ + seta (ou ⌃⌥ + seta) move o item com o foco: 15 min na vertical, um dia na horizontal, uma semana na vertical do Mês. O foco fica no item. Numa vez da repetição, pergunta "só esta vez" ou "a série" | cumpre (T34765): `calendar-move-check`, em pt e en; `o ⌥ + seta` em `ui/calendar/model.test.ts` |
| 1.9 | Esc fecha e Enter confirma | nas três | Esc fecha o painel largo, o "+ Novo" e o seletor de projetos. Enter cria no "+ Novo" | cumpre |
| 1.10 | A lista dos atalhos | Google e Teams: `?` | a tecla ? abre a lista dos atalhos, em pt e en, com o foco nela; o Esc e o clique fora fecham e devolvem o foco (`keys.test.ts`, `calendar-keys-check`) | cumpre (T34762) |
| 1.11 | Buscar itens | Google `/`, Mac ⌘F | a tecla / e a lupa abrem a busca: pelo título, pelo projeto e pelo texto, pelo começo de cada palavra e sem acento nem maiúscula (T35736), em todas as notas e em qualquer data (o `calendar.search`); ↑ ↓ e Enter, ou o clique, vão ao dia e abrem o item. O ⌘K segue como o pedido ao Kiwi (`calendar.test.ts`, `search.test.tsx`, `calendar-search-check`) | cumpre (T34778) |
| 1.12 | Desfazer a última mudança (mover, esticar, editar) | Google `z`, Mac ⌘Z | ⌘Z desfaz a última mudança feita na aba (criar, mover, esticar, editar, apagar, duplicar), até as 50 últimas, com o aviso "Desfeito: …"; ⇧⌘Z (ou ⌘Y) refaz. Nunca dentro de um campo, onde é do texto. Se a nota mudou naquele trecho, diz e não mexe | cumpre (T34767; o criar, T36278): `calendar-undo-check`, em pt e en; `desfazer, refazer e duplicar` em `src/bun/calendar.test.ts` e em `ui/calendar/edit.test.tsx` |

## 2. Arrastar e redimensionar

| # | Comportamento | Nas referências | No Kiwi hoje | Estado |
|---|---|---|---|---|
| 2.1 | Arrastar move o item em passos de 15 min, também para outro dia, com a prévia junto | nas três | `moveItem` em passos de 15 min, entre colunas, com a prévia | cumpre |
| 2.2 | Esticar o fim pela borda de baixo | nas três | o puxador `kn-cal-resize`, de 15 em 15 min | cumpre |
| 2.3 | Esticar o começo pela borda de cima | Google e Mac | o puxador `kn-cal-resize-top`, de 15 em 15 min, e o fim fica (`model.test.ts`, "esticar a borda de cima"; `calendar-ui-check` 5c, pt e en) | cumpre |
| 2.4 | Clicar num horário vazio cria ali | nas três (Google: o rascunho rápido) | o clique abre o rascunho de meia hora a partir do quarto de hora, com o formulário ao lado; Enter cria, Esc desiste; no Mês, o vazio do dia abre o + Novo nele (`model.test.ts`, "o clique no vazio"; `calendar-ui.test.tsx`; `calendar-ui-check` 5a e 5d, pt e en) | cumpre |
| 2.5 | Arrastar no vazio marca o início e o fim | Google e Mac | o arrastar marca o começo e o fim de 15 em 15 min, para baixo ou para cima, com o rascunho junto (`model.test.ts`, "o arrastar no vazio"; `calendar-ui-check` 5b, pt e en) | cumpre |
| 2.6 | Arrastar no Mês troca o dia | nas três | o arrastar no Mês troca o dia | cumpre |
| 2.7 | Arrastar entre a faixa do dia todo e as horas | Google e Mac | o item com hora que vai à faixa fica de dia todo; o de dia todo que vai às horas começa no quarto de hora sob o ponteiro e dura uma hora. Numa vez da repetição, pergunta "só esta vez" ou "a série" | cumpre (T34765): `calendar-move-check`, em pt e en; `entre o dia todo e as horas` em `ui/calendar/model.test.ts`; `arrastar uma vez da repetição entre o dia todo e as horas` em `src/bun/calendar.test.ts` |
| 2.8 | Esc no meio do arrastar desiste | Google | o Esc no meio do arrastar volta o item, e soltar depois não grava | cumpre (T34765): `calendar-move-check`, em pt e en |

## 3. A linha do agora e a rolagem

| # | Comportamento | Nas referências | No Kiwi hoje | Estado |
|---|---|---|---|---|
| 3.1 | A linha do agora, que anda sozinha | nas três | a linha vermelha anda a cada minuto, e o "hoje" muda à meia-noite | cumpre |
| 3.2 | Abrir já rolado para perto da hora atual | nas três | com hoje à vista, abre com a linha do agora a um terço da altura, como o "Hoje" (3.4); num período sem hoje, abre às 7:30, no começo do dia útil (`gestures.test.ts`, `calendar-gestures-check`) | cumpre (T34768) |
| 3.3 | Hoje destacado na cabeça e no Mês | nas três | `data-today` na cabeça do dia, na coluna e na célula do Mês | cumpre |
| 3.4 | O "Hoje" também rola até a hora atual | Google e Mac | o "Hoje" (o botão e a tecla T) e a abertura de um período com hoje rolam até a linha do agora, a um terço da altura, mesmo já na semana de hoje (`gestures.test.ts`, `calendar-gestures-check`) | cumpre (T34768) |

## 4. Trackpad e pinça

| # | Comportamento | Nas referências | No Kiwi hoje | Estado |
|---|---|---|---|---|
| 4.1 | Rolar a grade com dois dedos | nas três | a rolagem do próprio sistema | cumpre |
| 4.2 | Deslizar dois dedos para o lado troca o período | Mac | deslizar para o lado em qualquer vista troca o período uma vez por gesto, e a inércia do trackpad não troca de novo (`gestures.test.ts`, `calendar-gestures-check`) | cumpre (T34768) |
| 4.3 | A pinça (ou ⌘+ e ⌘−) muda a altura da hora | Mac: ⌘+ e ⌘− mudam o texto. A regra do trackpad do harry (#21198) pede a pinça | no Dia e na Semana, a pinça e o ⌘+, ⌘− e ⌘0 mudam a altura da hora entre 28 e 120 px, com o minuto embaixo do ponteiro parado, e ela fica guardada no aparelho (`gestures.test.ts`, `calendar-gestures-check`) | cumpre (T34768) |

## 5. Estados vazios, carregamento e erros

| # | Comportamento | Nas referências | No Kiwi hoje | Estado |
|---|---|---|---|---|
| 5.1 | Sem itens, a grade vazia, e a lista diz que não há nada | nas três | a grade vazia, e a Agenda mostra o `agendaEmpty` | cumpre |
| 5.2 | Carregando, sem piscar quando a pessoa troca de período | nas três | "Carregando" só na 1ª vez. Na troca de período, os itens velhos ficam até os novos chegarem | cumpre |
| 5.3 | Erro ao ler, com "Tentar de novo" | Google | a mensagem e o botão | cumpre |
| 5.4 | Erro ao gravar avisa e volta ao que vale | nas três | o aviso (o conflito tem texto próprio) e a releitura | cumpre |
| 5.5 | Um título que não dá para gravar diz o motivo | nas três | o motivo debaixo do campo (#493, no #506) | cumpre |

## 6. Acessibilidade

| # | Comportamento | Nas referências | No Kiwi hoje | Estado |
|---|---|---|---|---|
| 6.1 | Cada item focável, com o nome lido | nas três | `role="button"` com o tipo e o título | cumpre |
| 6.2 | A hora no nome lido do item | Google e Mac leem a hora | o nome lido traz o tipo, o título, o dia e a hora ("Pendência, Revisar o orçamento, sábado, 28 de novembro, das 10:00 às 11:30"), sem o · e o – que o leitor soletra (`clock.test.tsx`, `calendar-clock-check`) | cumpre (T34771) |
| 6.3 | O foco visível | nas três | o `:focus-visible` com a cor do tipo | cumpre |
| 6.4 | As vistas e os botões com nome | nas três | as vistas num `radiogroup`, e cada botão de ícone com `aria-label` | cumpre |
| 6.5 | Respeitar o "reduzir movimento" | Mac | a `@media (prefers-reduced-motion)` tira as animações | cumpre |

## 7. Português e inglês

| # | Comportamento | Nas referências | No Kiwi hoje | Estado |
|---|---|---|---|---|
| 7.1 | Todos os textos nas duas línguas | nas três | `calendar.pt` e `calendar.en`, com o `calendar-ui-check` nas duas | cumpre |
| 7.2 | A hora no formato do sistema (12 h ou 24 h) | Mac e Google seguem o sistema | o `app.clock` lê o ajuste do macOS (ou a região): em 12 h, a régua da grade, os itens, o cartão, a busca e o painel do Kiwi dizem "10:00 AM"; em 24 h, como antes (`system-clock.test.ts`, `clock.test.tsx`, `calendar-clock-check`). Os campos de hora (`input time`) seguem o WebKit | cumpre (T34771) |
| 7.3 | O 1º dia da semana segue a região ou o ajuste | nas três | a Semana, o Mês (a cabeça e a grade) e os dias da repetição abrem no dia do sistema: o ajuste do macOS, ou a região (no Brasil e nos EUA, domingo). O calendário do campo de data nativo (`input date`) segue o WebKit, e a Semana da Início fica na segunda (`calendar-clock-check`) | cumpre (T34771) |

## 8. Claro e escuro

| # | Comportamento | Nas referências | No Kiwi hoje | Estado |
|---|---|---|---|---|
| 8.1 | A tela segue o tema | nas três | as cores vêm dos tokens do tema, e as cores dos tipos são fixas | cumpre |
| 8.2 | O escuro tem roteiro e print | n/a (é a nossa prova) | os 18 roteiros do Calendário rodam também no escuro, com print, e todos medem a página na vez do escuro com o `darkCheck` (`scripts/calendar-dark.ts`): o fundo é escuro, nenhuma superfície grande ficou clara e cada texto à vista tem contraste de 3:1 ou mais com o fundo atrás dele. O en no escuro: o `calendar-ui`, o `narrow`, o `multiday`, o `move`, o `undo`, o `kiwi-filter`, o `year`, o `card-period`, o `card-esc`, o `ask-bubble` e o `carga`. Os dois temas: o `keys` e o `search`, em pt e em en, e o `wide-space`, o `line-jump` e o `gestures`. O `clock`, no 12 h com domingo; o `repeat`, com o + Novo no escuro | cumpre (T34789, T36553) |

## 9. Janela estreita

| # | Comportamento | Nas referências | No Kiwi hoje | Estado |
|---|---|---|---|---|
| 9.1 | Na Semana estreita, as cabeças dos dias não se sobrepõem | nas três | conferido pelo `calendar-narrow-check` (#495) | cumpre |
| 9.2 | Com o painel largo aberto, a grade ocupa o espaço que sobra (ponto 1) | Google e Teams | a grade vai até a folga de 14 px antes do painel largo: o painel do Kiwi estica embaixo dele, em vez de guardar o lugar ao lado (T34741). Com menos de 300 px para a grade, ele vai por cima dela (9.5) | cumpre: o `calendar-wide-space-check` (4 larguras × 4 vistas, em pt e en, a folga de 14 px) |
| 9.3 | O painel largo nunca cobre o Kiwi nem o balão (ponto 8) | n/a (é do Kiwi) | as camadas do Calendário ficam dentro dele (`isolation: isolate`), e o Kiwi e o balão do hub ficam por cima (T34741) | cumpre: o `calendar-wide-space-check` (em 4 larguras, em pt e en, nenhum ponto do balão coberto pelo painel largo) |
| 9.4 | Na janela estreita, o painel lateral cede espaço para a grade | Google e Teams recolhem o painel lateral | quando a grade ficaria com menos de 560 px, o painel do Kiwi recolhe e a grade fica com o corpo todo; o botão "Painel do Kiwi", na linha da legenda, o abre por cima da grade, e o Esc ou um clique fora o fecham (`kiwiSideFits`, T34741) | cumpre: o `model.test` e o passo do 9.4 do `calendar-wide-space-check` (760, 900 e 1300 px, em pt e en) |
| 9.5 | Na janela estreita, o painel largo não esmaga a grade | Google e Teams abrem o detalhe por cima | com menos de 300 px para a grade ao lado do painel largo, ele vai por cima dela, e ela não encolhe: a 900 px, ela ficava com 114 px e as cabeças da Semana saíam das colunas (`wideCoversGrid`, T35144) | cumpre: o `model.test` e a parte "estreita" do `calendar-wide-space-check` (1300, 900 e 760 px, em pt e en, no claro e no escuro) |
| 9.6 | Na janela estreita, a barra de cima não se sobrepõe nem corta | Google e Teams quebram a barra | sem 220 px para a caixa do Kiwi na mesma linha, as vistas e o "+ Novo" descem para a 2ª linha, à direita: a 760 px, o "+ Novo" saía cortado, e a caixa ficava sem lugar para escrever (`toolFits`, T35144) | cumpre: o `model.test` e a parte "estreita" do `calendar-wide-space-check` |
| 9.7 | O cartão do hover não fica para fora quando a janela muda | nas três | ele fecha quando a janela muda de tamanho (T35144) | cumpre: a parte "estreita" do `calendar-wide-space-check` (a janela encolhe 300 px com o cartão aberto) |

## 10. Os itens na grade

| # | Comportamento | Nas referências | No Kiwi hoje | Estado |
|---|---|---|---|---|
| 10.1 | Itens no mesmo horário ficam lado a lado e dividem a coluna (ponto 9) | Teams e Google | lado a lado: cada grupo de sobreposição tem as colunas dele, e o item se estica pelas colunas livres (`layoutDay`, T34737, PR #535) | cumpre: o `model.test` e o `calendar-ui.test`, e o passo 3a do `calendar-ui-check` (o Dia e a Semana, em pt e en) |
| 10.2 | "+N" quando não cabem, no Dia e na Semana | Google e Teams | as colunas que não cabem (44 px no mínimo) viram um "+N", que abre a lista dentro da grade, com o cartão e o arrastar (`fitColumns`, T34737, PR #535) | cumpre: o `model.test` e o passo 3a do `calendar-ui-check` (a Semana e o Dia estreito a 480 px, com nove no mesmo horário) |
| 10.3 | "+N" no Mês | nas três | até 3 itens por dia, depois o "+n" | cumpre |
| 10.4 | Um item de vários dias, numa barra só | nas três | o dia todo de vários dias (`@ 2026-12-01..2026-12-03`) e o com hora de 24 h ou mais (`@ 2026-12-01 22:00..2026-12-03 02:00`) são uma barra na Semana e no Mês: um pedaço por dia, na mesma linha, com o título no 1º. O que só passa da meia-noite segue na grade. No Dia, o pedaço daquele dia; na Agenda, uma linha por dia com "dia 2 de 3". O arrastar leva o último dia junto, o "Até o dia" do editor estica, e o teto passou de 24 h a 62 dias | cumpre (T34781): `calendar-multiday-check`, em pt e en; `itens de vários dias` em `src/bun/calendar.test.ts` e em `ui/calendar/model.test.ts`; `o Até o dia` em `ui/calendar/edit.test.tsx` |
| 10.5 | Vários calendários com cor, para mostrar e esconder | nas três | o filtro por tipo e por projeto, que fica salvo (T32408) | cumpre |
| 10.6 | Atualiza sozinho quando a fonte muda | Google e Mac (e Google `r`, Mac ⌘R) | relê quando a nota muda (`onChanged`) | cumpre |
| 10.7 | A vista do Ano | Mac ⌘4, e Google | o Ano (tecla Y, depois do Mês): os 12 meses em miniatura, a semana no dia do sistema; o dia com itens tingido pela cor do 1º tipo, com um ponto por tipo, e o nome lido com quantos itens; o filtro vale nele; o clique ou o Enter num dia abre o Dia, o nome do mês abre o Mês, as setas andam pelos dias; rola pelo WebKit, como as outras (`year.test.tsx`, `calendar-year-check`) | cumpre (T34785) |
| 10.8 | A faixa do dia todo tem um teto, com o "+N" | Google | até 3 itens por dia; com mais, 2 e o "+N", que abre a faixa inteira, e o "Mostrar menos" fecha (`allDayFit`, T34737, PR #536) | cumpre: o `model.test` ("a faixa do dia todo") e o `calendar-ui.test`, e o passo 4f do `calendar-ui-check` |
| 10.9 | Criar um item de um tipo ou projeto escondido pelo filtro avisa | Google mostra o item criado mesmo assim | o aviso diz que o filtro esconde o item, e o Mostrar tira do filtro só o tipo e o projeto dele (`filter.test.ts`, "o Mostrar do item recém-criado"; `calendar-ui-check` 5e, pt e en) | cumpre |

## 11. Editar e criar

| # | Comportamento | Nas referências | No Kiwi hoje | Estado |
|---|---|---|---|---|
| 11.1 | Mudar a data, o início, o fim e o "dia todo" por campos, no cartão (ponto 3) | nas três | o "Editar" do cartão e a aba Item do painel largo têm o dia, o início, o fim e o "dia todo". Tab passa pelos campos, as setas mudam a hora, Enter grava e Esc volta o valor. O fim antes do início cai no dia seguinte. Numa vez de uma repetição, pergunta "só esta vez" ou "a série", como o Mac e o Google (lead #35115) | cumpre (T34745): `calendar-ui-check` 3c, em pt e en; `os campos de data e hora (whenPatch)` em `ui/calendar/edit.test.tsx`; `a data e a hora de uma vez da repetição` em `src/bun/calendar.test.ts` |
| 11.2 | Mudar o título, o tipo, o projeto, o aviso, a repetição e o texto, no cartão (ponto 4) | nas três | tudo isso no cartão e no painel largo. O título troca só o começo da linha, e os `[[links]]` e as outras tags ficam (#527). O tipo põe ou tira a caixa (#529). O projeto leva a linha e o texto para a nota do projeto. O texto é o das linhas recuadas embaixo do item. No aviso, além dos prontos, o "outro…" aceita qualquer antecedência até 30 dias (o modelo do 11.4) | cumpre (T34745): `calendar-ui-check` 3c, em pt e en; em `src/bun/calendar.test.ts`, `calendar.update: o projeto`, `o texto do item` e `o título e o tipo não estragam a linha (#527, #529)`; `o editor no cartão e no painel largo` em `ui/calendar/edit.test.tsx` |
| 11.3 | Apagar pelo cartão, com Desfazer | nas três | o Apagar do cartão e do painel largo; numa repetição, "só esta vez" (um `⏭`) ou "a série"; na nota com `agenda:`, só a tira do calendário. O Desfazer põe o trecho de volta no mesmo lugar | cumpre (T34745): `calendar-ui-check` 3c, em pt e en; `calendar.delete e calendar.restore` em `src/bun/calendar.test.ts`; `a fonte na memória: apagar e desfazer` em `ui/calendar/edit.test.tsx` |
| 11.4 | Aviso com qualquer antecedência | nas três | o `🔔` aceita minutos, horas e dias até 30 dias (`🔔 50m`, `🔔 2h`, `🔔 3d`), na nota, nos avisos, no cartão e na ferramenta do Kiwi (`bun/calendar.test.ts`, "a linha lê e escreve 🔔 50m…" e "criar e mudar com o aviso livre"; `calendar-ui-check`, o passo do aviso livre no cartão, pt e en) | cumpre |
| 11.5 | A repetição mensal, anual, nos dias úteis ou a que a pessoa montar | nas três | todo dia, toda semana, todo mês, todo ano, nos dias úteis e a regra montada (a cada N dias/semanas/meses/anos, nos dias escolhidos, até um dia ou N vezes), na linha (`🔁 mês`, `🔁 2w:mo,we/10x`), nos avisos, no cartão, no + Novo e na ferramenta do Kiwi (`bun/calendar.test.ts`, "as repetições novas"; `calendar-tools.test.ts`, "as repetições novas"; `format.test.ts`, "a repetição no cartão"; `repeat-field.test.tsx`; `calendar-repeat-check`, pt e en, claro e escuro) | cumpre |
| 11.6 | Duplicar um item | Google (Duplicar) e Mac (copiar e colar) | o Duplicar no editor do cartão e do painel largo, e o ⌘D no item com o foco: a linha e o texto dela logo abaixo, na mesma nota, com a caixa em aberto; uma vez de uma repetição vira um item avulso naquele dia. O foco vai à cópia, e o ⌘Z a tira | cumpre (T34767): `calendar-undo-check`, em pt e en; `duplicar` em `src/bun/calendar.test.ts` |
| 11.7 | O "+ Novo" já pede o aviso e a repetição | nas três | o aviso, no padrão do tipo até a pessoa escolher (`calendar-ui.test.tsx`, "o aviso vem no + Novo"; `calendar-ui-check` 5a, pt e en), e a repetição, com as prontas e o Personalizar… (`repeat-field.test.tsx`, "o + Novo pergunta a repetição"; `calendar-repeat-check`, T34775) | cumpre |
| 11.8 | O "+ Novo" aceita um fim depois da meia-noite (22:00–01:00) | nas três | o fim antes do começo é na madrugada seguinte, com o "(+1 dia)" ao lado do campo, e o Criar fica ligado; o fim igual ao começo, não | cumpre (T34781): `calendar-multiday-check`, em pt e en; `o fim do + Novo depois da meia-noite` em `ui/calendar/calendar-ui.test.tsx` |

## 12. O Kiwi no Calendário (onde o Kiwi tem de ser melhor)

| # | Comportamento | Nas referências | No Kiwi hoje | Estado |
|---|---|---|---|---|
| 12.1 | "Me lembra às 10h e me avisa 50 min antes" vira um lembrete às 10:00 com o aviso 50 min antes (ponto 2) | n/a (só o Kiwi tem) | um item só, às 10:00, com o aviso de 50 min; o Kiwi lê a hora, a duração, o intervalo e o aviso do pedido e manda a linha com o cartão (`calendar-pedido.test.ts`; `calendar-tools.test.ts`, "o aviso de 50 min"; `service.test.ts`, "frases variadas de hora e aviso", com o agente falso) | cumpre |
| 12.2 | O mesmo pedido repetido não duplica o item | n/a | o mesmo título na mesma hora é o mesmo item; com outro aviso, muda o aviso dele (`calendar-tools.test.ts`, "o mesmo pedido de novo não cria outro item"; `service.test.ts`, "o mesmo pedido duas vezes não duplica") | cumpre |
| 12.3 | O Kiwi apaga e muda os itens, e a pessoa desfaz pela Atividade (ponto 6) | n/a | o `calendar_delete` apaga os itens do Kiwi e os da pessoa, e o Desfazer da Atividade traz a linha de volta; a reunião gravada não se apaga (`calendar-tools.test.ts`, "apaga a linha pelo id"; `bun/calendar.test.ts`, "a linha sai e o resto da nota fica"; `service.test.ts`, "apagar tira a linha, e o Desfazer da Atividade a traz de volta") | cumpre |
| 12.4 | A barra de cima aceita texto, tem a animação dela e mostra a resposta (ponto 7) | n/a | um campo: o ⌘K foca, o Enter manda, e ela passa por ouvindo, pensando e respondendo, com a resposta debaixo dela e só ali: o balão do canto não a repete (o `origin` do `agent.ask`, T35285) (`ask-bar.test.ts`, `kiwi-panel.test.tsx`, o passo 7 do `calendar-ui-check` e o `calendar-ask-bubble-check`) | cumpre |

## 13. Animações e desempenho

| # | Comportamento | Nas referências | No Kiwi hoje | Estado |
|---|---|---|---|---|
| 13.1 | Abrir e fechar o detalhe com animação | Mac e Teams | o painel largo cresce do item e volta para ele (550 e 600 ms), e o item pisca | cumpre |
| 13.2 | A troca de período com transição | Mac (desliza) | a vista nova entra deslizando do lado para onde foi, em 200 ms, pelas setas, pelas teclas e pelo deslizar; com o "Reduzir movimento", sem animação (`calendar-gestures-check`) | cumpre (T34768) |
| 13.3 | Com 500 itens, a tela abre, rola e arrasta sem travar | nas três | com 500 itens inventados (`test/helpers/calendar-500.ts`): no `bun test` do CI, o `ui/calendar/carga.test.tsx` põe teto em ms na 1ª leitura do main, na Semana, no Mês e na Agenda desenhados e no arrastar, e na razão entre desenhar 500 e 125 itens, que pega a conta que cresce com o quadrado; na tela de verdade, o `calendar-carga-check` mede abrir, as quatro vistas, o pior quadro da rolagem e o arrastar, em pt (claro) e en (escuro) | cumpre (T34789) |

## Os bugs da varredura (T34758)

A varredura da snug-puma achou estes bugs, e o lead os repartiu no #34802. Cada um se corrigiu na parte do dono, com `Refs #n`, e quem fecha a issue é o PR único, o #525.

| Issue | O bug | Gravidade | Corrigido em |
|---|---|---|---|
| #527 | Trocar o título de um item apaga o resto da linha da nota (`[[links]]`, outras tags) | P1 | T34745 |
| #528 | Dar hora a um item de dia todo responde ok, e nada muda | P2 | T34753 |
| #529 | Trocar o tipo de reunião ou foco para pendência dá `E_CONFLICT` | P2 | T34745 |
| #530 | O Adiar numa vez de uma repetição move a série inteira | P2 | T34737, num PR à parte |
| #531 | No "+ Novo", a hora vazia aparece como 12:30, e o item sai de dia todo | P2 | T34748 |
| #532 | As Ligações listam uma repetição uma vez por dia | P3 | T34737, num PR à parte |
| #533 | No Mês e na Agenda, o item que passa da meia-noite mostra o começo no dia seguinte | P3 | T34781 e T34758 |
| #534 | O Sim de uma sugestão do Kiwi que falha ao gravar some por 7 dias | P3 | T34753 |

A varredura final (T34758), com todas as partes no branch, achou e corrigiu mais 12, cada um com o teste que falha sem a correção:
1. o rascunho do criar no vazio fica lado a lado com o item do mesmo horário (#35348);
2. o ⌘+, o ⌘− e o ⌘0 de um arquivo das Notas só valem com ele à vista;
3. no Mês, o item que passa da meia-noite fica no dia em que começa (#533);
4. no Mês, o item sem fim não vai ao dia seguinte;
5. o cartão do item fecha quando o período ou a vista mudam;
6. o Kiwi não chama de atrasado o item de vários dias ainda em andamento;
7. nem oferece aviso para ele, como se fosse um prazo;
8. a atrasada diz o dia e a hora do fim, não os do começo;
9. a atrasada de dia todo não promete "amanhã, 9h";
10. o achado da busca que o filtro esconde ganha o aviso e o Mostrar;
11. o Desfazer não põe o trecho depois do fim da nota;
12. o Desfazer de duas notas (a troca de projeto) não fica pela metade.

Dois achados dela viraram tasks: o ⌘Z também desfaz o criar (T36278, linha 1.12) e as sugestões do Kiwi respeitam o filtro (T36281).

## n/a

- **O fuso horário de cada item:** o Kiwi é local, num fuso só, o do Mac.
- **Convidados, salas, respostas e entrar na reunião (o Teams):** o Kiwi não tem contas nem rede, pelo ADR 0011.
- **Imprimir (Mac ⌘P):** o Calendário vem das notas, e a nota já se imprime nas Notas.

## As tasks que fecharam a régua

As partes do spec #34706:
- **A, a tela:** T34741 (9.2 a 9.4) e T34737 (10.1, 10.2 e 10.8);
- **B, editar à mão:** T34745 (1.6 e 11.1 a 11.3) e T34748 (2.3 a 2.5, 10.9 e o aviso da 11.7);
- **C, o Kiwi:** T34753 (11.4 e 12.1 a 12.3), T34755 e T35285 (12.4: a barra, e a resposta dela que fica só na barra).

As que a régua achou, e o lead abriu (#34756):
- **T34762:** os atalhos de teclado e a lista do `?` (1.1 a 1.5 e 1.10);
- **T34765:** as setas, o arrastar entre o dia todo e as horas, e o Esc (1.7, 1.8, 2.7 e 2.8);
- **T34767:** desfazer e refazer, e duplicar (1.12 e 11.6); o criar entrou com o T36278;
- **T34768:** abrir e o "Hoje" rolam até o agora, deslizar, a pinça e a transição (3.2, 3.4, 4.2, 4.3 e 13.2);
- **T34771:** o VoiceOver, 12 h ou 24 h e o 1º dia da semana do sistema (6.2, 7.2 e 7.3);
- **T34775:** as repetições novas (11.5 e a repetição da 11.7);
- **T34778:** buscar itens (1.11), e o T35736, a busca pelo começo de cada palavra;
- **T34781:** os itens de vários dias (10.4 e 11.8);
- **T34785:** a vista do Ano (10.7);
- **T34789:** os roteiros no escuro e o teste de 500 itens (8.2 e 13.3).
- **T36553:** o escuro medido nos cinco roteiros que ficavam sem medir (o `year`, o `card-period`, o `carga`, o `card-esc` e o `ask-bubble`, 8.2), e o passo 3a do `calendar-ui` sem a corrida.

Os ajustes da janela estreita (9.5 a 9.7: o painel largo, a barra de cima e o cartão do hover) vieram no T35144.

A 10.5 (o filtro por tipo e por projeto, T32408) já valia na `main` de onde saiu o branch.

As linhas que a snug-puma achou (#34801) entraram nessas tasks (lead, #34834): a 9.4 no T34741, a 10.8 no T34737, a 10.9 e o aviso da 11.7 no T34748, a repetição da 11.7 no T34775 e a 11.8 no T34781.
