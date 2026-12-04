# A ilha no notch: como as referências se comportam (sala limpa, T1968, spec #1957)

Esta é a descrição de **comportamento** que quem constrói a ilha do Kiwi usa no lugar das referências. Não tem código, nem
nomes de tipos, funções ou arquivos de fora, nem arte. Ela conta o que se vê, os números (tamanhos, tempos, molas) e o que
a janela faz, em termos do macOS.

- **Atoll:** li o código de um clone (GitHub `Ebullioscopic/Atoll`, commit `28ec394c`, 4 de dezembro de 2026), sem rodar o app.
  Os números abaixo são os valores padrão dele.
- **Alcove:** é fechado. Li o site, as perguntas frequentes e as matérias públicas (ifun.de, Product Hunt, AlternativeTo). O
  site não tem vídeo, e as matérias quase não descrevem a animação. O pouco que achei está na seção 6.
- Onde eu **recomendo** algo para o Kiwi, está escrito "**Kiwi:**". O resto é o que as referências fazem.

---

## 1. O que existe na tela

Uma única forma preta (ou de vidro), centrada no alto da tela, que muda de tamanho. Ela tem três estados:

| Estado | O que é | Quando |
|---|---|---|
| **Repouso** | Do tamanho do notch, ou uma pílula pequena num Mac sem notch | Sempre que nada acontece |
| **Espiar** (hover) | O repouso um pouco maior, imediatamente | O ponteiro entra na forma |
| **Aberta** | Um painel largo que desce do notch, com o conteúdo | O ponteiro fica ali um instante, ou um clique, ou um gesto |

Ainda há a **atividade ao vivo** (seção 4). O repouso ganha "asas" dos dois lados do notch enquanto algo acontece (uma
música, uma gravação), sem abrir.

---

## 2. Os tamanhos

### 2.1 Mac com notch

- **O repouso é o próprio notch.** A largura é a da tela menos as duas áreas livres da barra de menus, à esquerda e à
  direita da câmera (o macOS informa as duas), **mais 4 pt**. A altura é a margem segura de cima da tela, a altura real do
  notch (32 pt num MacBook Pro de 14" e de 16"). Pintada de preto, a forma some no notch. Ninguém vê o repouso, só as asas
  quando há atividade.
- **A forma encosta na borda de cima e "derrama" 4 pt acima dela** (a janela passa da borda da tela), para não sobrar uma
  linha clara entre a forma e o alto da tela.
- **A silhueta tem dois cantos de cima côncavos**, como "ombros" que se abrem para a borda da tela, e dois cantos de baixo
  convexos:
  - repouso: ombro de **6 pt**, canto de baixo de **14 pt**;
  - aberta: ombro de **19 pt**, canto de baixo de **24 pt**;
  - os dois raios animam junto com o tamanho.
- **Espiar:** o repouso cresce **8 pt na largura e 8 pt na altura**, de uma vez.
- **Aberta:** **640 × 200 pt** (o padrão; a pessoa pode alargar). A altura conta desde a borda de cima da tela, então os 32 pt de
  cima ficam atrás da câmera, e o conteúdo começa abaixo deles. A largura nunca passa da tela menos 60 pt.
- **A sombra:** só quando não está em repouso, uma sombra escura e macia para baixo. Em repouso, nenhuma, para sumir no
  notch.

### 2.2 Mac sem notch (ou monitor externo)

O padrão do Atoll põe uma forma igual à do notch, colada no topo. A opção que imita o iPhone é uma pílula solta:

- **Repouso:** uma pílula preta com a altura da barra de menus (24 a 32 pt, conforme a tela) e cerca de **150 pt** de largura;
  os cantos são de cápsula (raio de **16 pt**).
- **Ela desce 6 pt da borda de cima** (ajustável), para flutuar como a ilha do iPhone, e não tem ombros.
- **Aberta:** o mesmo tamanho do Mac com notch, com cantos de **24 pt** dos quatro lados.
- **Uma opção esconde a pílula até o hover:** sem nada na tela, o ponteiro no alto do centro faz a ilha aparecer.

**Kiwi:** no Mac sem notch, a pílula solta, 6 pt abaixo da borda. É ela que o harry chama de "ponto". Proponho uma pílula
menor que a do Atoll, perto de 44 × 22 pt, com um ponto verde do Kiwi dentro, para ser "um ponto" de verdade. No Mac com notch,
o ponto fica numa asa pequena à direita do notch (seção 4). Sem asa, a pessoa não sabe que a ilha existe.

---

## 3. Os tempos e as molas

Tradução para quem vai usar molas por "duração e quique": uma mola de "resposta R e amortecimento A" (A ≤ 1) é a mesma que
"duração R, quique 1 − A".

| O quê | Mola ou tempo (Atoll) | Em duração e quique | Leitura |
|---|---|---|---|
| **Espiar** (o crescer de 8 pt, e o voltar) | a mola "elástica" padrão do sistema, 1,2× mais rápida | ~**0,42 s, quique 0,3** | O único movimento que pula: é ele que dá a sensação de "gelatina" |
| **Abrir** | resposta **0,42 s**, amortecimento **1,0** | **0,42 s, quique 0** | Rápido e firme, sem passar do tamanho |
| **Fechar** | resposta **0,45 s**, amortecimento **1,0** | **0,45 s, quique 0** | Um pouco mais lento que o abrir |
| **Conteúdo entrando e saindo** | troca com desfoque, mola rápida superamortecida | ~**0,15 s**, sem quique | Os botões não "pulam": aparecem do desfoque |
| **Arrastar com dois dedos** (o gesto) | mola "suave" do sistema | ~0,5 s, sem quique | A forma segue o dedo, até 20 pt |
| **"Reduzir movimento" ligado** | todas viram um esmaecer de **0,15 s** | — | Nenhuma mola, nenhum crescer |
| **Velocidade** | um ajuste de 1× a 2× acelera todas | — | — |

**Os atrasos do hover:**

- **Entrar:** o espiar acontece **na hora**. A abertura espera o ponteiro ficar **0,3 s** (ajustável) e só abre se ele ainda
  estiver ali.
- **Sair:** a ilha espera **0,1 s** antes de fechar. Se o ponteiro voltar nesse tempo, nada acontece.
- **Um cuidado:** quando a ilha cresce, a área de hover muda debaixo do ponteiro, e o macOS avisa que o ponteiro "saiu" sem
  ele ter se mexido. A referência confere a posição real do ponteiro antes de fechar. Sem esse cuidado, a ilha abre e fecha
  sozinha.
- **Um toque físico** (o trackpad com retorno de força) ao espiar, se a pessoa deixar ligado.
- **Abrir pelo atalho de teclado:** a ilha fecha sozinha depois de alguns segundos, se o ponteiro não estiver nela.

**A ordem do que anima, ao abrir:**

1. O ponteiro entra: a forma cresce 8 pt com quique (o espiar).
2. Depois de 0,3 s, a forma vai ao tamanho aberto, sem quique. Os ombros e os cantos crescem junto, e a sombra aparece.
3. O conteúdo de dentro aparece **durante** a abertura, saindo do desfoque. Ele não espera a forma terminar.

**Ao fechar:** o conteúdo some primeiro (desfoque rápido), e a forma volta ao repouso em 0,45 s. A sombra some junto.

**Kiwi:** o harry pediu "líquida e elástica". A referência só quica no espiar, e abre e fecha firme. Proponho usar as molas do
#1942 (o `Estilo` do lab `vidro-liquido` do @kind-wren), que já têm nome:

- espiar = **surgir** (0,55 s, quique 0,32);
- abrir = **crescer** (0,45 s, quique 0,22): um pouco de quique na abertura, que a referência não tem;
- fechar = **fechar** (0,42 s, quique 0,08);
- o toque num atalho = **apertar** (0,22 s) e **soltar** (0,5 s, quique 0,45).

Os números da referência acima servem para conferir que a ilha não ficou lenta: abrir entre 0,4 e 0,5 s, e o conteúdo
aparecendo antes do fim.

---

## 4. As atividades ao vivo (a ilha fechada, com algo acontecendo)

- **As asas.** Com uma música tocando, o repouso cresce para os lados: uma asa à esquerda e uma à direita do notch, cada uma
  com a largura da altura do notch **menos 12 pt** (20 pt num notch de 32). A altura continua a do notch.
  - À esquerda, a capa do disco: um quadrado de cantos arredondados, com 6 pt de margem em cima e embaixo.
  - À direita, as barras de áudio, que se mexem.
  - O centro (o notch) fica vazio, porque é a câmera. O centro nunca fica com menos de 96 pt.
- **No hover, as asas crescem** com o resto (+8 pt), e o conteúdo delas ganha os 12 pt de folga.
- **A gravação de tela** aparece também como asas: um ponto vermelho e o tempo. Enquanto ela está à vista, **o hover não abre
  a ilha**, para não esconder o "parar".
- **A espiada:** quando a música troca, a ilha fechada mostra o título por **3 s** e volta. Há dois jeitos:
  - descendo um pouco abaixo do notch;
  - em linha: o centro se alarga até **380 pt**, e o título cabe ao lado da câmera.
- **Os avisos do sistema** (volume, brilho, a bateria baixa, os fones conectados) aparecem nas mesmas asas. O aviso do
  sistema não aparece.
- **Os gestos:** dois dedos para baixo sobre a ilha a abrem, e para cima a fecham. É preciso arrastar uns 200 pt (ajustável),
  e a forma acompanha o dedo enquanto isso. Um deslize para o lado sobre as asas passa a música.
- **Um clique na asa age sem abrir** (por exemplo, pausar a música).

**Kiwi:** é o lugar do ditado e da gravação.

- **No ditado:** a asa da esquerda mostra o Kiwi ou o microfone, e a da direita mostra as ondas do nível. O texto ao vivo usa
  a espiada: a ilha desce abaixo do notch com o texto, ou alarga o centro.
- **Na gravação de reunião ou do áudio do Mac:** o ponto vermelho e o tempo nas asas, e o hover mostra o "parar" em vez de
  abrir os atalhos.

---

## 5. A janela, em termos do macOS

- **Um painel sem borda, que não ativa o app.** Clicar nele não tira o foco do app da frente, e o app não aparece na troca
  de apps (⌘Tab) nem no ciclo de janelas.
- **Ele não vira a janela de teclado**, a não ser quando o conteúdo precisa de digitação (um campo de texto). No Kiwi, é
  quando a pessoa clica para falar com o Kiwi ali.
  - **Um cuidado registrado no Atoll:** se a ilha pegar o teclado numa tela cheia, o macOS mostra a barra de título e a
    barra de menus do app, e elas ficam à vista depois que a ilha fecha. Só pegue o teclado quando houver campo de texto,
    e devolva ao fechar.
- **O nível fica um pouco acima do da barra de menus** (três degraus acima), para a ilha ficar por cima da barra e do
  notch.
- **Em todos os Spaces, parado.** A ilha está em todas as mesas, não se mexe no Mission Control e **aparece por cima de
  apps em tela cheia** (o comportamento "auxiliar de tela cheia").
  - **Uma advertência:** para ficar por cima de tudo na tela cheia, o Atoll e o Alcove usam APIs privadas do macOS (o
    próprio Alcove admite isso nas perguntas frequentes).
  - **Kiwi:** só as APIs públicas. Na tela cheia, onde a barra de menus some, é melhor **esconder a ilha** e mostrá-la
    só no hover do alto. A ilha por cima da tela cheia foi a reclamação de um leitor (cobria a barra de ferramentas de
    um app num segundo monitor).
- **Transparente, sem a sombra do sistema.** A sombra é desenhada pela própria forma, só quando ela cresce.
- **Animações da janela desligadas.** Quem anima é o conteúdo, e a janela não faz o "aparecer" do sistema.
- **A janela não acompanha o conteúdo sozinha.** O Atoll a dimensiona e centra à mão, sempre centrada no meio da tela e
  presa à borda de cima. Se ela seguir o tamanho do conteúdo, um conteúdo maior por um instante faz o macOS crescer a
  janela a partir do canto de baixo à esquerda, e a ilha sai do centro (ou sobe para baixo da câmera) até o próximo ajuste.
  **Kiwi:** uma janela de tamanho fixo (o da ilha aberta, mais a sombra), centrada. Só a forma dentro dela anima, e o
  clique nas áreas transparentes passa para o que estiver atrás. Confira esse clique em `bun test` ou no roteiro, porque a
  barra de menus fica debaixo da janela.
- **Os prints:** uma opção esconde a ilha das gravações e dos prints de tela.
- **Vários monitores:**
  - **O padrão é uma ilha só**, na tela escolhida. Se ela for desconectada, a ilha vai para a tela principal, depois para a
    tela do próprio Mac e, por fim, para a primeira que houver. Isso se refaz quando os monitores mudam.
  - **Uma opção põe uma ilha em cada tela**: com notch onde há notch, e a pílula nas outras.
  - O tamanho do notch se lê de novo a cada mudança de monitor, porque cada tela tem o seu.
- **O hover sem foco:** a área de hover é a própria forma (não o retângulo da janela) e funciona sem o app estar na frente.
  O clique que chega com o app atrás vale de primeira (não precisa de um clique para "acordar" a janela).

---

## 6. O Alcove: o que dá para saber de fora, e o que vale imitar

O site do Alcove só lista os recursos ("transições fluidas", "atividades ao vivo", "gestos de deslizar", "avisos
personalizáveis", "widgets na tela de bloqueio", "app nativo e rápido"). Ele não tem vídeo nem números. O que as matérias
públicas contam:

- **O hover ativa a área do notch, e um toque a expande** com o conteúdo (nas matérias, o da música). A ilha **não abre
  sozinha só com o ponteiro**, ao contrário do padrão do Atoll. Isso evita abrir sem querer ao ir à barra de menus. Um
  leitor reclamou que ela **cobre os menus dos apps**.
- **Um deslize de lado sobre a ilha** passa a música.
- **A tela de bloqueio** ganha widgets (o tempo, a hora).
- Ele **funciona em Macs sem notch**, mas a força dele é no notebook com trackpad.
- Ele usa **APIs privadas** do macOS e avisa que pode parar de funcionar se a Apple mudar algo.
- Uma matéria sobre um app parecido (o NotchNook) descreve o movimento que o harry provavelmente viu: no hover, a ilha
  **"pulsa levemente para fora", com uma sombra**; ao abrir, **expande e volta quicando de leve para o lugar**.

**O que vale imitar, para o Kiwi:**

1. **O pulso no hover** (o espiar com quique): é o que mais dá a sensação de líquido.
2. **Abrir com um leve quique**, que o Atoll não tem e o Alcove e o NotchNook têm.
3. **Abrir pelo clique, e não só pelo ponteiro parado.** Recomendo as duas opções nos Ajustes, com o clique como padrão,
   porque a ilha está em cima da barra de menus.
4. **O deslize** com dois dedos para abrir e fechar.

---

## 7. A ilha do Kiwi: as cenas, em comportamento

Isto vem do pedido do harry (#1957) e das referências acima. É o que cada vídeo da fase 1 deve mostrar:

1. **Repouso:**
   - com notch: o notch, com um ponto verde pequeno numa asa à direita (a única coisa visível);
   - sem notch: a pílula de 44 × 22 pt com o ponto, 6 pt abaixo da borda.
2. **Hover:**
   - na hora, o pulso para fora: +8 pt nas duas direções, com quique, e a sombra aparece;
   - depois de 0,3 s, ou no clique, a abertura.
3. **Aberta:**
   - 400 a 640 pt de largura e cerca de 150 pt de conteúdo abaixo da câmera;
   - em cima, nas laterais da câmera: a data (à esquerda) e a bateria (à direita), lidas do próprio Mac. Nos vídeos, valores
     inventados, por exemplo "qui., 4 de dez." e 82%;
   - embaixo, uma fileira de atalhos redondos (ditar, gravar reunião, gravar o áudio do Mac, falar com o Kiwi), com o nome
     curto embaixo de cada um;
   - os atalhos aparecem do desfoque durante a abertura.
4. **O toque num atalho:** o botão encolhe um pouco e volta com quique (apertar e soltar). O que ele faz é das cenas da
   parte B.
5. **Fechar:**
   - o ponteiro sai: 0,1 s de espera;
   - o conteúdo some primeiro;
   - a forma volta ao repouso em cerca de 0,45 s, com quase nenhum quique, e a sombra some.
6. **Ao vivo:** ditado e gravação nas asas (seção 4). O ponto verde vira o indicador da atividade.
7. **O vidro:**
   - **Kiwi:** no Mac com notch, a parte de cima da forma tem de ser **preta**, porque ela encosta na câmera. O vidro do
     #1942 serve para a pílula do Mac sem notch e, talvez, para a parte da ilha aberta abaixo da câmera;
   - vale mostrar as duas versões ao harry: preta, e vidro abaixo da câmera.
8. **A CPU:**
   - parada, nada se mexe: nem as barras de áudio sem som, nem um relógio com segundos. A data muda uma vez por minuto;
   - a bateria vem do aviso de mudança do sistema, e não de uma consulta a cada instante.

---

## 8. O que eu não sei (e quem pode completar)

- **Os números do Alcove:** não há vídeo público no site, então as molas dele aqui são só a leitura das matérias. Se o
  harry tiver um vídeo do Alcove que ele gostou, os tempos podem ser medidos dele, quadro a quadro.
- **A ilha por cima da tela cheia sem API privada:** precisa de um teste na fase 2. A minha recomendação é esconder.
