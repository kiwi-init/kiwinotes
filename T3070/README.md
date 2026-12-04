# A ilha em repouso: nada à vista (T3070, spec #1957, harry #3068)

> **Os vídeos `-glass` desta pasta estão errados: saíram de um cinza opaco.** Desde o T2441, a captura da sondagem pegava cada janela sozinha, e assim o vidro não via o fundo (lead #3651, corrigido em `d751c5c5`). O app não tinha o defeito. Os vídeos com o vidro certo estão em [`../S1957/`](../S1957/README.md).

Em repouso, a ilha não mostra nada: sem ponto e sem asa, e o notch fica como o do sistema. O hover no próprio notch espia e abre a ilha, com os mesmos tempos de antes. Sem notch, a área do hover é uma faixa invisível no alto, no centro, do tamanho da pílula. O ponto só aparece com algo acontecendo (a gravação, em vermelho ou laranja, o ditado ou o Kiwi respondendo) e some quando acaba.

Isso também resolve a asa que podia cobrir o ícone da barra ao lado da câmera (#2614): a asa não existe mais.

Os vídeos saem do `kiwi-helper --island-probe` (helper release), com tudo fora da tela e o ponteiro simulado. O notch é desenhado no fundo, e a data, a bateria e os tempos são inventados. Cada vídeo também tem um `.mp4` ao lado.

**Sala limpa:** quem construiu não abriu o código do Atoll.

## O repouso e o hover

Primeiro nada aparece; o ponteiro chega no notch, a ilha espia e abre; ele sai, e a ilha some de novo.

| | Preta | Vidro |
|---|---|---|
| Com notch | ![](abrir-notch-foto-black.webp) | ![](abrir-notch-foto-glass.webp) |
| Sem notch | ![](abrir-no-notch-foto-black.webp) | ![](abrir-no-notch-foto-glass.webp) |

## O ponto vem com a gravação e vai embora com ela

| | Preta | Vidro |
|---|---|---|
| Com notch | ![](gravacao-notch-foto-black.webp) | ![](gravacao-notch-foto-glass.webp) |
| Sem notch | ![](gravacao-no-notch-foto-black.webp) | ![](gravacao-no-notch-foto-glass.webp) |

## O que a sondagem confere (`island-check`)

Com e sem notch:
- **Em repouso, nenhum pixel da ilha fora do notch.** Sem notch, nenhum pixel.
- **Ao lado do notch, onde ficava a asa,** o clique passa para a barra.
- **O hover no notch** (sem notch, encostado no alto) espia e abre a ilha. Depois de fechar, nada aparece de novo.
- **O ponto aparece e some** com a gravação, a gravação pausada, o ditado e o Kiwi.

Com o ponto de volta em repouso (a mutação), 15 dessas conferências falham.

**A CPU em repouso**, com o helper release: 0,02 % com notch e 0,01 % sem notch (o teto é 0,3 %).
