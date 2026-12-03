# Liquid glass: a proposta visual (spec #33, fase 1, T140)

Este é o vidro de verdade do macOS (`glassEffect`, `GlassEffectContainer`), renderizado neste Mac (macOS 27.2). Cada superfície fica num painel transparente, igual ao do app (`nonactivatingPanel`, nível `.statusBar`, sem sombra), por cima de outra janela com o fundo. O vidro desfoca a janela de baixo como faz na tela.

Tudo roda fora da tela: as janelas ficam longe de todos os monitores, sem mic e sem diálogo. O print sai pelo `CGWindowListCreateImageFromArray`, das janelas do próprio lab. O `ImageRenderer` não foi usado.

- **Os fundos** são inventados: um documento claro, um editor escuro e uma "foto" colorida. A foto aparece nos dois temas do Mac.
- **"Hoje" (D3 a)** é o código de verdade do helper: `Overlay.swift`, `MeetingPanel.swift` e `LearnPanel.swift`, ligados ao lab sem cópia.
- **O balão** é o caminho híbrido (D2). A página desenha o conteúdo com o CSS de verdade do app (`bubble.css`, `bubble-md.css`, `kit.css`, `proposal.css`). O vidro fica atrás dela e segue a forma que ela manda por `kiwiCat.postMessage`.

## Para decidir

| # | O quê | A proposta |
|---|---|---|
| 1 | Pílula do ditado | vidro `regular`, que segue o tema do Mac |
| 2 | Overlay da reunião | vidro; o cartão vira a pílula da gravação numa peça só |
| 3 | Cartão do dicionário | vidro, com raio 18 |
| 4 | Balão do Kiwi | vidro com um contorno fino na cor do Kiwi |
| 5 | D3, antes do macOS 26 | **recomendo o (a), o de hoje**: o (b) sai cinza e quase opaco (veja abaixo) |

Os ajustes que mudam o visual são estes:
- a pílula seguir o tema ou continuar escura (tint escuro);
- o balão com contorno, sem contorno ou escuro (o "sempre escuro" de hoje).

## 1. Pílula do ditado

Estados: ouvindo, com o texto ao vivo, processando, pronto, pronto com aviso e erro.

![Pílula, vidro](pilula-vidro.webp)

<details><summary>Hoje (D3 a) e desfoque (D3 b)</summary>

![Pílula, hoje](pilula-hoje.webp)
![Pílula, desfoque](pilula-desfoque.webp)
</details>

![Pílula, D3](pilula-d3.webp)

A pílula aparece, o texto ao vivo sai de dentro dela, e depois ela processa, termina e some (fundo de foto, tema escuro; depois o documento claro):

![Transição da pílula, escuro](transicao-pilula-escuro.webp)
![Transição da pílula, claro](transicao-pilula-claro.webp)

## 2. Overlay da reunião

Estados: a sugestão de gravar, gravando, gravando com o meu mic pausado, e a pergunta "a reunião acabou?".

![Reunião, vidro](reuniao-vidro.webp)

<details><summary>Hoje (D3 a) e desfoque (D3 b)</summary>

![Reunião, hoje](reuniao-hoje.webp)
![Reunião, desfoque](reuniao-desfoque.webp)
</details>

![Reunião, D3](reuniao-d3.webp)

A sugestão vira a pílula da gravação, a pílula pausa o mic e depois vira a pergunta. É o mesmo vidro do começo ao fim (`glassEffectID`):

![Transição da reunião](transicao-reuniao.webp)

## 3. Cartão "Adicionar ao dicionário?"

![Dicionário, vidro](dicionario-vidro.webp)

<details><summary>Hoje (D3 a) e desfoque (D3 b)</summary>

![Dicionário, hoje](dicionario-hoje.webp)
![Dicionário, desfoque](dicionario-desfoque.webp)
</details>

![Dicionário, D3](dicionario-d3.webp)

## 4. Balão do Kiwi (o caminho híbrido, D2)

Os estados aparecem em duas folhas:
- **Folha 1:** o pequeno, o grande com o "Ver mais", o aberto com markdown, o mouse em cima (o × e o Ver mais), "fazendo algo" com o Parar, e a pergunta antes de sair.
- **Folha 2:** os balões do hub (proposta, memória com o Desfazer, rotina), o aviso e o erro.

![Balão, vidro 1](balao-vidro-1.webp)
![Balão, vidro 2](balao-vidro-2.webp)

<details><summary>Hoje (D3 a) e desfoque (D3 b)</summary>

![Balão, hoje 1](balao-hoje-1.webp)
![Balão, hoje 2](balao-hoje-2.webp)
![Balão, desfoque 1](balao-desfoque-1.webp)
![Balão, desfoque 2](balao-desfoque-2.webp)
</details>

![Balão, D3](balao-d3.webp)

As transições do balão, nesta ordem: abrir, crescer no "Ver mais" e voltar, trocar de balão (a resposta vira a proposta) e fechar.

![Abrir](transicao-balao-abrir.webp)
![Ver mais](transicao-balao-ver-mais.webp)
![Trocar](transicao-balao-trocar.webp)
![Fechar](transicao-balao-fechar.webp)

## O que dá para ajustar

Cada linha muda uma coisa só: a variante (`regular` × `clear`), o tint, a cor das barras, a fusão (o `spacing` do container e o `glassEffectUnion`) e o raio do cartão. No balão: o contorno, o tint escuro, o `clear` e o tint na cor do Kiwi.

![Ajustes: pílula, fusão e cartão](ajustes-superficies.webp)
![Ajustes: balão](ajustes-balao.webp)

## O que ficou bom

- **O vidro de verdade funciona no jeito do app.** Um painel transparente por cima de outra janela desfoca o que está atrás, e o print sai sem nenhuma permissão.
- **Pílula:** o texto e o ✓ ficam legíveis nos 4 fundos. O texto ao vivo nasce de dentro da pílula e volta para ela, e a mudança de largura usa a mola de hoje (`glide`).
- **Reunião:** o cartão da sugestão vira a pílula da gravação e depois vira a pergunta, numa peça só de vidro. Hoje são duas formas que trocam.
- **Dicionário:** legível nos 4 fundos, com os mesmos botões de hoje.
- **Balão (D2):**
  - o vidro com o rabo segue a forma que a página manda;
  - **a forma chega ao lado nativo em 1,2 ms** (mediana de 12 medidas; o pior caso foi 2,3 ms), bem abaixo de um quadro (16,7 ms);
  - o conteúdo todo (markdown, os botões do kit, o Parar, a pergunta, a proposta, a memória e a rotina) fica igual: só as cores seguem o tema.

## O que não ficou bom

- **O "Ver mais" no balão.** O texto muda de uma vez, e o vidro vem atrás pela mola (~0,4 s). No "Ver menos", o texto curto aparece por um instante dentro do vidro ainda grande (vídeo "Ver mais"). Na fase 2, o conteúdo precisa animar junto com o vidro, ou o tamanho vem do lado nativo.
- **Tema claro sobre fundo claro.** O vidro fica quase branco, e o texto de trás aparece borrado através dele. Dá para ler, mas fica menos limpo. O `clear` é pior: no texto denso, a pílula e o cartão quase somem.
- **As barras da pílula na cor do sistema** (`.primary`) ficam apagadas no vidro, porque o sistema as deixa "vibrantes". A proposta usa uma cor fixa (branca ou preta).
- **O tint escuro não chega ao preto da pílula de hoje.** Sobre um fundo claro, ela fica cinza-escuro.
- **O erro:** o tint vermelho quase não aparece no vidro. Quem marca o erro é o contorno vermelho.
- **A fusão parada** quase não muda entre `spacing` 0, 14 e 40: ela aparece na animação. O `glassEffectUnion` junta tudo numa caixa só, larga demais para a pílula.
- **D3 (b):** o desfoque (`NSVisualEffectView`, `.popover`) sai cinza e quase opaco. Não lembra o vidro e perde para o de hoje. Por isso recomendo o (a).

## O que falta (não deu para mostrar aqui)

- **O `interactive`** (o brilho e o "afundar" ao tocar): ele só responde ao clique de verdade. Um clique entregue à janela fora da tela não acendeu nada (vídeo `transicao-pilula-toque`, sem mudança). Fica para ver na tela, num horário combinado com o harry.
- **O hover do próprio vidro:** pelo mesmo motivo, o print do "mouse em cima" é o do CSS (o × e o Ver mais).
- **O gato:** no lab ele é a imagem parada do Kiwi v2, não o desenho em WebGL. Os balões do hub (proposta, memória, rotina) usam a marcação copiada dos componentes, com o CSS de verdade.
- **Para a fase 2:**
  - o "Reduzir transparência";
  - a CPU (`perf-check`);
  - um macOS 14 ou 15 de verdade (o D3 foi forçado neste Mac; o (b) usa só o que existe nos dois).
