# A ilha no notch: a proposta em vídeo (spec #1957, fase 1, T1969)

A ilha do Kiwi, construída em **sala limpa**. A única base foi a descrição de comportamento do T1968 (`evidence/T1968/descricao.md`, só texto e números) e as molas do #1942 (o `Estilo` do T1964). Quem construiu nunca abriu o código do Atoll nem o lab de quem leu. O gato é o do app: os quadros saem do `createKiwiCat` pela página de teste que o app já tem.

**Cada vídeo tem um `.mp4` com o mesmo nome ao lado** (na [pasta](https://github.com/kiwi-init/kiwinotes/tree/evidence/T1969)). O WebP com perdas deixa um resto fraco dos quadros anteriores nos fundos claros, e o MP4 sai limpo.

Tudo roda fora da tela. As janelas ficam longe de todos os monitores, sem mic, sem diálogo e sem nada na tela do harry. O vídeo sai da composição das janelas do próprio lab, a 30 quadros por segundo. Como não há câmera fora da tela, **o notch é desenhado** no fundo (o tamanho vem do `NSScreen` deste Mac, 189 × 32 pt). A barra de menus, a data (`qui., 4 de dez.`), a bateria (82%) e os textos são inventados.

## Para decidir

| # | O quê | As opções |
|---|---|---|
| 1 | O visual | **preta** (some no notch) ou **vidro** abaixo da câmera (a parte de cima continua preta, junto da câmera) |
| 2 | O ditado | **A** asas, **B** a gota que sai da ilha, **C** o centro alargado |
| 3 | O Kiwi | **A** a resposta cresce dentro da ilha, **B** o gato sai de dentro |
| 4 | Abrir | no hover (0,3 s parado), como no vídeo, ou **só no clique** (o T1968 recomenda o clique como padrão, porque a ilha fica em cima da barra de menus) |
| 5 | A ilha e a pílula/janela de hoje | substitui ou é uma opção nos Ajustes |

## 1. Repouso, hover, aberta e fechar

- **Repouso:** com notch, só um ponto verde numa asa pequena à direita da câmera. Sem notch, uma pílula de 44 × 22 pt, 6 pt abaixo da borda.
- **Hover:** o pulso para fora (+8 pt, mola "surgir", 0,55 s com quique 0,32) e a sombra. Com o ponteiro parado 0,3 s (ou um clique), a ilha abre (mola "crescer", 0,45 s com quique 0,22).
- **Aberta:** 600 pt de largura e 150 pt abaixo da câmera. Ao lado da câmera ficam a data e a bateria; embaixo, os quatro atalhos de vidro. Os atalhos aparecem do desfoque **durante** a abertura.
- **O toque:** o botão encolhe um pouco e volta com quique (as molas "apertar" e "soltar").
- **Fechar:** 0,1 s depois de o ponteiro sair. O conteúdo some primeiro, e a forma volta ao repouso (mola "fechar", 0,42 s, quase sem quique).

Com notch, preta, fundo de foto:

![Abrir, com notch, preta](abrir-com-notch-foto-preta.webp)

Com notch, vidro:

![Abrir, com notch, vidro](abrir-com-notch-foto-vidro.webp)

<details><summary>Os outros fundos e o Mac sem notch</summary>

![](abrir-com-notch-claro-preta.webp)
![](abrir-com-notch-escuro-preta.webp)
![](abrir-com-notch-claro-vidro.webp)
![](abrir-com-notch-escuro-vidro.webp)
![](abrir-sem-notch-foto-preta.webp)
![](abrir-sem-notch-claro-preta.webp)
![](abrir-sem-notch-foto-vidro.webp)
![](abrir-sem-notch-claro-vidro.webp)
</details>

**Reduzir movimento:** nenhuma mola e nenhum crescer. Cada forma aparece por cima da anterior, num esmaecer.

![Abrir, reduzir movimento](abrir-com-notch-foto-preta-reduzir.webp)

## 2. O ditado (escolha A, B ou C)

Cada vídeo mostra a sequência inteira: ouvindo, o texto ao vivo, processando e pronto. Depois a ilha volta ao ponto. O nível do mic é de mentira (nada de mic).

**A, as asas:** o mic à esquerda da câmera e as ondas à direita. O texto ao vivo desce abaixo da câmera, nas duas últimas linhas.

![Ditado A](ditado-asas-com-notch-foto-preta.webp)

**B, a gota:** a ilha fica só com o ponto, que respira, e uma pílula de vidro escorre de dentro dela com as ondas e o texto. No vidro, a pílula se funde com a ilha enquanto está perto.

![Ditado B](ditado-gota-com-notch-foto-preta.webp)
![Ditado B, vidro](ditado-gota-com-notch-foto-vidro.webp)

**C, o centro:** a ilha se alarga para os lados, com as ondas à esquerda da câmera e as últimas palavras à direita.

![Ditado C](ditado-centro-com-notch-foto-preta.webp)

<details><summary>Vidro, o Mac sem notch e o reduzir movimento</summary>

![](ditado-asas-com-notch-foto-vidro.webp)
![](ditado-centro-com-notch-foto-vidro.webp)
![](ditado-asas-sem-notch-claro-vidro.webp)
![](ditado-gota-sem-notch-claro-vidro.webp)
![](ditado-centro-sem-notch-claro-vidro.webp)
![](ditado-asas-com-notch-escuro-preta.webp)
![](ditado-gota-com-notch-escuro-preta.webp)
![](ditado-centro-com-notch-escuro-preta.webp)
![](ditado-asas-com-notch-foto-preta-reduzir.webp)
![](ditado-gota-com-notch-foto-preta-reduzir.webp)
![](ditado-centro-com-notch-foto-preta-reduzir.webp)
</details>

## 3. A gravação

O ponto vermelho e o tempo ficam nas asas. No hover, a ilha mostra **Pausar** e **Parar** em vez dos atalhos, para não esconder o parar. Pausada, o ponto fica laranja e o tempo para. Ao parar, aparece "Salva" na asa, e a ilha volta ao ponto.

![Gravação](gravacao-com-notch-foto-preta.webp)

<details><summary>Escuro, vidro, sem notch e reduzir movimento</summary>

![](gravacao-com-notch-escuro-preta.webp)
![](gravacao-com-notch-foto-vidro.webp)
![](gravacao-sem-notch-claro-vidro.webp)
![](gravacao-com-notch-foto-preta-reduzir.webp)
</details>

## 4. O Kiwi (escolha A ou B)

O atalho **Kiwi** abre o campo na própria ilha. A ilha só pegaria o teclado nessa hora (T1968, seção 5).

**A, a resposta cresce:** o pensando e o "Lendo 3 notas da pasta Cozinha" aparecem embaixo do campo, e a resposta cresce para baixo.

![Kiwi A](kiwi-cresce-com-notch-foto-preta.webp)

**B, o gato sai de dentro:** depois de enviar, a ilha volta às asas (o ponto e os pontinhos do andamento), e o gato desce de trás dela com o balão de vidro ao lado: pensando, fazendo, a resposta. Ao fechar, ele volta para dentro.

![Kiwi B](kiwi-gato-com-notch-foto-preta.webp)

<details><summary>Vidro, escuro, sem notch e reduzir movimento</summary>

![](kiwi-cresce-com-notch-foto-vidro.webp)
![](kiwi-gato-com-notch-foto-vidro.webp)
![](kiwi-cresce-sem-notch-claro-vidro.webp)
![](kiwi-gato-sem-notch-claro-vidro.webp)
![](kiwi-cresce-com-notch-escuro-vidro.webp)
![](kiwi-gato-com-notch-escuro-vidro.webp)
![](kiwi-gato-com-notch-foto-preta-reduzir.webp)
![](kiwi-cresce-com-notch-foto-preta-reduzir.webp)
</details>

## 5. A CPU

É o processo inteiro do lab (o SwiftUI e a composição da janela), em 10 s, depois de 1,5 s para assentar, com o `kiwi lock bench` e sem gravar:

| Cena | CPU |
|---|---|
| Ponto, com notch | 0,02 % |
| Ponto, sem notch | 0,01 % |
| Aberta, parada | 0,01 % |
| Gravando (o tempo muda a cada segundo) | 0,31 % |
| Ditado ouvindo (as ondas, a 30 quadros por segundo) | 7,8 % |

As ondas são o único custo de verdade. Na fase 2, elas podem ir a 20 quadros por segundo, ou seguir o nível do mic só quando ele muda.

- **Parada, nada se mexe.** No repouso e na ilha aberta sem atividade não há nenhum relógio nem animação. A data mudaria uma vez por minuto, e a bateria pelo aviso do sistema (na fase 2).
- Só as atividades animam: as ondas do ditado (a 30 quadros por segundo) e o tempo da gravação (uma vez por segundo).

## O que ficou bom e o que não ficou

**Bom:**
- O pulso do hover com quique, e a abertura com um leve quique (o "líquido e elástico" do pedido).
- A forma preta some no notch de verdade, e o ponto verde mostra que a ilha existe.
- A gravação nas asas, com o hover trocando os atalhos por Pausar e Parar.
- O gato saindo de dentro da ilha (B) usa os estados de verdade do app (pensando, respondendo, feliz).

**Não ficou, ou falta provar:**
- **O vidro abaixo da câmera** depende do fundo. Sobre um documento claro, ele sai cinza, menos bonito que a preta. Sobre a foto, fica vivo.
- **A gota do ditado (B)** no vidro se funde com a ilha. Na preta, ela só desliza de trás, sem fundir.
- **O hover de verdade**, o clique que passa pelas áreas transparentes, a tela cheia e os vários monitores ficam para a fase 2 (T1968, seção 5). Aqui o ponteiro é simulado pelos passos da cena.
- **O Parar no vidro:** a tinta vermelha do botão fica lavada (sai cinza). Na fase 2, ele ganha um vermelho sólido.
- **A forma do Mac sem notch** foi a pílula pequena que o T1968 recomenda. A forma colada no topo, como o notch, não foi feita.
