# O ditado na ilha, nas três formas (T2440, spec #1957, fase 2, parte B)

O ditado dentro da ilha do T2439, nas três formas que o harry deixou à escolha (#2413). A escolha fica em **Ajustes › A ilha › Ditado**, e a de fábrica são as asas.

Os vídeos saem do `kiwi-helper --island-probe`, pelo `scripts/island-dictation-check.ts --video`, com tudo fora da tela:
- é o `Overlay` de verdade, que manda o ditado para a ilha de verdade, igual ao helper;
- os níveis e a frase são inventados, e não há mic;
- o ponteiro é simulado;
- as janelas ficam em -30000, inclusive a pílula de hoje, caso uma cena erre a ilha. Nesse caso a sondagem falha.

O notch é desenhado no fundo, como no T2439. Cada vídeo também tem um `.mp4` ao lado.

**Sala limpa:** quem construiu não abriu o código do Atoll. As bases foram a descrição do T1968, os vídeos do T1969 e a API da parte A.

## A cena (6,9 s)

| tempo | o que acontece |
|---|---|
| 0,4 s | o ditado começa: a ilha cresce na forma escolhida, com as ondas |
| 1,0 a 2,4 s | o texto ao vivo chega, palavra por palavra |
| 2,9 s | o ponteiro entra: no hover, o **✕ Cancelar** e o **✓ Terminar**, nunca os atalhos |
| 3,9 s | o ✓ é apertado |
| 4,1 s | processando: os três pontos, e o último texto esmaecido |
| 4,5 s | o ponteiro sai |
| 5,3 s | pronto: o ✓ verde, e a ilha volta ao ponto |

## As três formas

**A, as asas** (a de fábrica): o mic à esquerda da câmera, as ondas à direita, e o texto ao vivo embaixo, em duas linhas.

| | Preta | Vidro |
|---|---|---|
| Com notch | ![](ditado-asas-notch-foto-black.webp) | ![](ditado-asas-notch-foto-glass.webp) |
| Sem notch | ![](ditado-asas-no-notch-foto-black.webp) | ![](ditado-asas-no-notch-foto-glass.webp) |

**B, a gota:** a ilha fica só com o ponto, que respira enquanto ouve. Logo abaixo sai uma pílula com as ondas e o texto. Ela desce junto quando a ilha abre no hover, e pega o clique.

| | Preta | Vidro |
|---|---|---|
| Com notch | ![](ditado-gota-notch-foto-black.webp) | ![](ditado-gota-notch-foto-glass.webp) |
| Sem notch | ![](ditado-gota-no-notch-foto-black.webp) | ![](ditado-gota-no-notch-foto-glass.webp) |

**C, o centro alargado:** o meio alarga ao lado da câmera, com o mic e as ondas de um lado e as últimas palavras do outro. Sem notch, as palavras tomam o lugar das ondas quando chegam. O aviso e o erro descem para baixo da câmera.

| | Preta | Vidro |
|---|---|---|
| Com notch | ![](ditado-centro-notch-foto-black.webp) | ![](ditado-centro-notch-foto-glass.webp) |
| Sem notch | ![](ditado-centro-no-notch-foto-black.webp) | ![](ditado-centro-no-notch-foto-glass.webp) |

<details><summary>No fundo claro, preta e vidro</summary>

![](ditado-asas-notch-claro-black.webp)
![](ditado-asas-notch-claro-glass.webp)
![](ditado-gota-notch-claro-black.webp)
![](ditado-gota-notch-claro-glass.webp)
![](ditado-centro-notch-claro-black.webp)
![](ditado-centro-notch-claro-glass.webp)

</details>

## Reduzir movimento

Sem molas: a ilha troca de forma num esmaecer, e a gota aparece já no lugar, sem descer de trás da ilha. As ondas seguem o nível sem mola, e o ponto da gota não respira.

![](ditado-asas-notch-foto-black-reduce.webp)
![](ditado-gota-notch-foto-black-reduce.webp)
![](ditado-centro-notch-foto-black-reduce.webp)

A conferência mede isso nos quadros de verdade, e não só a flag:
- **`drop-slides-control`:** com as molas, a borda de cima da gota, quadro a quadro, vai de 38 a 47 pt e volta ao lugar. Isso prova que a medida vê o movimento.
- **`reduce-motion-drop-in-place`:** com o reduzir, a borda fica em 44 pt (48 sem notch) em todos os quadros.
- **Com mutação:** tirar os ramos do `reduceMotion` da gota faz a conferência cair, com e sem notch (`[38, 38, 38, 41, 44 …]`).

O "Reduzir transparência" vem da ilha do T2439: o vidro vira preto, e a gota segue a aparência da ilha.

## A CPU, ouvindo

O processo inteiro, com o helper release. São 3 rodadas, e vale a mediana. A pílula de hoje foi medida do mesmo jeito, com os mesmos níveis e fora da tela, nas mesmas rodadas.

| | ouvindo | parada, depois |
|---|---|---|
| pílula de hoje | 28,1 % | |
| A, as asas | 17,1 % (0,61×) | 0,01 % |
| B, a gota | 23,2 % (0,83×) | 0,01 % |
| C, o centro | 17,4 % (0,62×) | 0,00 % |

- **Os tetos do roteiro:** ouvindo, no máximo 1,2× a pílula de hoje; parada, 0,3 %.
- **Por que relativo:** a máquina é dividida, e o absoluto muda muito entre rodadas (a pílula de hoje deu de 11 % a 30 %).
- **A gota custa mais** porque são duas camadas vivas: a pílula com as ondas e o ponto que respira. A sombra dela fica numa camada parada, porque o `.shadow` redesenhava a cada quadro das ondas.
- **Nada fica rodando depois:** nenhum relógio depois do ditado (a conferência `idle-no-timer`).

## O que mais o roteiro confere

`bun scripts/island-dictation-check.ts`, com 40 conferências, com e sem notch:
- **os Ajustes pelo IPC:** a de fábrica são as asas, as três formas ficam guardadas e uma que não existe é recusada sem mudar a que estava;
- **com a ilha ligada, a pílula de hoje não abre:** o ditado vai inteiro para a ilha;
- **a forma:** é a que o ditado pede, e o texto ao vivo não estreita a ilha no hover;
- **os controles:** o ✕ e o ✓ no hover, e o ✓ fecha o painel;
- **as fases:** o processando sem os atalhos, o erro em cada forma e a volta ao ponto;
- **a gota:** fica fora da forma, mas dentro da janela, e pega o clique;
- **trocar a forma no meio:** a ilha é redesenhada;
- **na tela cheia** (revisão, #2786): a ilha não tem o `fullScreenAuxiliary` e fica fora da mesa da tela cheia. Aí o ditado vai à pílula de hoje, que aparece por cima dela, e de volta nesta mesa vai à ilha. A regra é a mesma da rota do Kiwi (T2441), e a mesa é injetada no probe.

Os 27 testes do `IslandDictationTests` (`swift test`) cobrem o modelo puro de cada forma e de cada fase, com e sem notch, e conferem que nenhuma forma cobre a câmera.

## Para o teste do harry

- **o hover de verdade**, com o trackpad;
- **o ditado real**, com o mic dele e o Fn;
- **as três formas no notch físico**, onde aqui o notch é só desenhado;
- **com a ilha desligada**, a pílula de hoje, sem mudar nada;
- **num app em tela cheia**, o ditado na pílula de hoje;
- **com um monitor externo:** a ilha fica na tela do notch, e a pílula de hoje ia para a tela do mouse. Vale ver se o ditado na ilha está bem para quem trabalha no monitor externo (nota da revisão, #2786).
