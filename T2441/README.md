# O Kiwi na ilha, nas duas formas (T2441, spec #1957, fase 2, parte C)

> **Os vídeos `-glass` desta pasta estão errados: saíram de um cinza opaco.** Desde o T2441, a captura da sondagem pegava cada janela sozinha, e assim o vidro não via o fundo (lead #3651, corrigido em `d751c5c5`). O app não tinha o defeito. Os vídeos com o vidro certo estão em [`../S1957/`](../S1957/README.md).

Esta é a ilha **do app**: o `Island` do helper e o gato de verdade, que é a página do `dist/catoverlay` feita pelo Vite. Os vídeos saem do `kiwi-helper --island-probe --cat-page` (o `scripts/island-check.ts --video … --video-only kiwi`), com tudo fora da tela:
- o ponteiro é simulado;
- o agente é de mentira, e o pedido, o andamento e a resposta são inventados;
- não há mic nem diálogo.

Como no T2439, o notch é desenhado no fundo, e cada vídeo tem um `.mp4` ao lado.

**Sala limpa:** quem construiu não abriu o código do Atoll. As bases foram a descrição do T1968 e o lab limpo do T1969.

## Como funciona

O atalho **Kiwi** da ilha, com o agente ligado, abre um campo de texto na própria ilha. Só nesse momento a ilha pega o teclado; o Esc ou um clique fora fecham o campo.

O pedido vai ao agente como os outros, e o gato de hoje o acompanha. Com a ilha ligada e à vista, o helper leva o gato para ela, numa das duas formas que a pessoa escolhe em **Ajustes › Aparência › Ilha › Onde o Kiwi responde**.

Com a ilha desligada, ou na tela cheia (onde a ilha não aparece), fica a janela do gato de hoje, sem mudança.

## Na ilha (a de fábrica)

O pedido, o "Pensando…", o andamento ("Lendo 3 notas…") e a resposta crescem para baixo dentro da ilha. A resposta tem um teto de altura, e o que passa dele rola.

Embaixo da resposta ficam as notas que ela cita e o **Ligar a pesquisa na web**, como no balão do gato. O clique numa nota a abre, e o do botão liga a pesquisa, pelos mesmos caminhos do balão. Na saída, a resposta some junto com a ilha, sem voltar ao "Pensando…".

Nas asas ficam o ponto do Kiwi e o andamento: os pontinhos enquanto ele trabalha, o ✓ quando termina e o ! no erro. Com o ponteiro em cima, a conversa fica na tela e o gato não sai. Quando o ponteiro sai, a ilha volta ao ponto.

| | Preta | Vidro |
|---|---|---|
| Com notch | ![](kiwi-cresce-notch-foto-black.webp) | ![](kiwi-cresce-notch-foto-glass.webp) |
| Sem notch | ![](kiwi-cresce-no-notch-foto-black.webp) | ![](kiwi-cresce-no-notch-foto-glass.webp) |

## Saindo dela

Depois de enviar, a ilha fica nas asas, e o Kiwi pequeno desce de trás dela. O balão é o de hoje e, como em todo lugar (spec #32534), só aparece com o ponteiro em cima do Kiwi:
- enquanto ele trabalha, mostra o andamento, com o **Parar**;
- quando termina, mostra a resposta, com o **Ver mais**.

No fim, o Kiwi sobe de volta para dentro da ilha.

| | Preta | Vidro |
|---|---|---|
| Com notch | ![](kiwi-gato-notch-foto-black.webp) | ![](kiwi-gato-notch-foto-glass.webp) |
| Sem notch | ![](kiwi-gato-no-notch-foto-black.webp) | ![](kiwi-gato-no-notch-foto-glass.webp) |

<details><summary>O fundo claro</summary>

![](kiwi-cresce-notch-claro-black.webp)
![](kiwi-gato-notch-claro-black.webp)
</details>

## Reduzir movimento

Não há mola nem crescer, e o Kiwi não desliza: ele aparece no lugar.

![](kiwi-cresce-notch-foto-black-reduce.webp)
![](kiwi-gato-notch-foto-black-reduce.webp)

## Os Ajustes

![](ajustes-ilha-light.webp)
![](ajustes-ilha-dark.webp)

## A CPU parada

Medida com o helper release e o `kiwi lock bench`. Com o Kiwi parado na resposta, dentro da ilha, a CPU fica em **0,03 %** (o teto no `island-check` é 0,5 %). As outras cenas seguem como no T2439.

## O que falta provar

- **O teclado de verdade no campo.** A sondagem confere o estado: o campo aberto aceita o teclado e liga o monitor do clique fora, e cada saída (enviar, Esc, clique em outro app, o fim do pedido, a ilha desligada) desliga os dois. Fora da tela, só o `makeKey()` não acontece, para não tirar o teclado do app da frente.
- **A tela cheia:** lá a ilha não aparece, e o gato volta para a janela dele.
- **O vídeo final, no app empacotado:** sai quando as partes A, B e C estiverem juntas.
