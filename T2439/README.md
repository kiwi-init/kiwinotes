# A ilha no app: janela, Ajustes, atalhos e gravação (T2439, spec #1957, fase 2, parte A)

Esta é a ilha **do app**: o `Island` e a `IslandView` do helper. Não é o lab. Os vídeos saem do `kiwi-helper --island-probe` (o `scripts/island-check.ts --video`), com tudo fora da tela:
- o painel de verdade fica longe de todos os monitores;
- a tela é inventada, mas o notch vem do `NSScreen` deste Mac;
- o ponteiro é simulado pelos passos da cena;
- não há mic nem diálogo, e nada aparece na tela do harry.

Fora da tela não há câmera, então **o notch é desenhado** no fundo. A barra de menus, a data, a bateria (82%) e os tempos são inventados. Cada vídeo também tem um `.mp4` ao lado, sem as manchas do WebP.

**Sala limpa:** quem construiu não abriu o código do Atoll. As bases foram a descrição do T1968 e o lab limpo do T1969.

## O hover e a abertura

> **Mudou no T3070** (harry #3068): em repouso nada aparece, sem o ponto e sem a asa; o hover é no próprio notch. Veja `../T3070/`.

O ponto verde fica numa asa pequena à direita do notch. Com o ponteiro em cima, a ilha **espia** na hora (cresce 8 pt, com quique). Se o ponteiro ficar parado 0,3 s, ela **abre**: a data e a bateria ao lado da câmera, e os quatro atalhos embaixo. Os atalhos saem do desfoque durante a abertura. A ilha fecha 0,1 s depois de o ponteiro sair: primeiro o conteúdo, depois a forma.

| | Preta | Vidro |
|---|---|---|
| Com notch | ![](abrir-notch-foto-black.webp) | ![](abrir-notch-foto-glass.webp) |
| Sem notch | ![](abrir-no-notch-foto-black.webp) | ![](abrir-no-notch-foto-glass.webp) |

**O clique** abre na hora, sem os 0,3 s:

![](clique-notch-foto-black.webp)

<details><summary>Os fundos claro e escuro, e o clique sem notch e no vidro</summary>

![](abrir-notch-claro-black.webp)
![](abrir-notch-claro-glass.webp)
![](abrir-notch-escuro-black.webp)
![](abrir-notch-escuro-glass.webp)
![](clique-notch-foto-glass.webp)
![](clique-no-notch-foto-black.webp)
![](clique-no-notch-foto-glass.webp)
</details>

## Os atalhos

Os atalhos fazem as ações de hoje, e o mic só abre no clique da pessoa:

| Atalho | O que faz |
|---|---|
| **Ditar** | O mesmo que o `record.start` do app: começa a ouvir, e um toque no atalho (ou o ✓) termina. |
| **Reunião** | O mesmo que o atalho da reunião. |
| **Áudio do Mac** | Grava só o áudio do Mac. O `meeting.start {mine: false}` é novo: o mic da pessoa nem abre, e a gravação começa com "meu mic" pausado. |
| **Kiwi** | Abre a Início do hub, onde se digita para o Kiwi. A parte C (T2441) traz o campo para dentro da ilha. |

Com uma gravação em curso, os atalhos de gravar ficam apagados.

## A gravação

A gravação aparece na ilha, quem quer que a tenha começado (a ilha, o atalho, o pop-up ou o app):
- **Nas asas:** o ponto vermelho e o tempo.
- **No hover:** **Pausar meu mic** e **Parar**, no lugar dos atalhos. Com o mic pausado, o ponto fica laranja, e o tempo segue, porque o áudio do Mac continua gravando.
- **Ao parar:** "Salva" na asa por 1,2 s, e a ilha volta ao ponto.

Com a ilha à vista, o painel da reunião não mostra a pílula da gravação, só as perguntas ("Gravar esta reunião?").

| | Preta | Vidro |
|---|---|---|
| Com notch | ![](gravacao-notch-foto-black.webp) | ![](gravacao-notch-foto-glass.webp) |
| Sem notch | ![](gravacao-no-notch-foto-black.webp) | ![](gravacao-no-notch-foto-glass.webp) |

No **Áudio do Mac** não há mic para pausar, então o hover só tem o Parar:

![](audio-do-mac-notch-foto-black.webp)

<details><summary>Os fundos claro e escuro, e o Áudio do Mac sem notch e no vidro</summary>

![](gravacao-notch-claro-black.webp)
![](gravacao-notch-claro-glass.webp)
![](gravacao-notch-escuro-black.webp)
![](gravacao-notch-escuro-glass.webp)
![](audio-do-mac-notch-foto-glass.webp)
![](audio-do-mac-no-notch-foto-black.webp)
![](audio-do-mac-no-notch-foto-glass.webp)
</details>

## Reduzir movimento e reduzir transparência

- **Reduzir movimento:** nenhuma mola e nenhum crescer. Cada forma aparece por cima da anterior, num esmaecer de 0,15 s.
- **Reduzir transparência** (ou um macOS antes do 26): o vidro vira a preta, na hora, com a ilha aberta. O `--checks` confere isso com a regra injetada, sem mexer no ajuste do Mac.

![](abrir-notch-foto-black-reduce.webp)
![](gravacao-notch-foto-black-reduce.webp)

## Os Ajustes

A aba fica em **Aparência › Ilha**: a ilha vem **ligada de fábrica**, e a aparência pode ser preta ou vidro. As escolhas do ditado (parte B) e do Kiwi (parte C) entram nesta seção.

![](ajustes-ilha-light.webp)
![](ajustes-ilha-dark.webp)

## A CPU parada

O processo inteiro do helper (release), com o `kiwi lock bench`:

| Cena | CPU | Teto no `island-check` |
|---|---|---|
| Repouso, com notch | 0,02 a 0,06 % | 0,3 % |
| Repouso, sem notch | 0,01 a 0,04 % | 0,3 % |
| Aberta, parada | 0,01 a 0,02 % | 0,5 % |
| Gravando | 0,38 a 0,45 % | 2 % |

Parada, nada roda:
- o ponteiro chega pelos avisos do sistema, só quando ele se mexe;
- a bateria vem pelo aviso do IOKit, e a data pela virada do dia;
- o relógio do hover só existe enquanto há um prazo;
- o tempo da gravação anda no próprio `Text(_:style: .timer)`.

## O que falta provar

- **O hover de verdade na tela do harry:** aqui o ponteiro é simulado. O clique que passa pelas áreas transparentes, os vários monitores e a tela cheia (onde a ilha não aparece, porque só usamos APIs públicas) ficam para o teste do harry no app empacotado.
