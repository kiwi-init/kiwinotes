# Vidro líquido: a proposta em vídeo (spec #1942, fase 1, T1964 e T2030)

A página única da fase 1. Cada cena tem o **hoje (v2026.12.3)** ao lado da **proposta**, sobre três fundos: um documento claro, um editor escuro e uma "foto" colorida. Cada uma também foi gravada com o "Reduzir movimento". Os vídeos estão em WebP animado (abre no navegador e no GitHub) e em MP4.

Tudo foi gravado fora da tela, num lab local: janelas longe de todos os monitores, sem mic, sem diálogo e sem nada na tela de ninguém. **O "hoje" é o código de verdade:**
- o `Overlay.swift`, o `MeetingPanel.swift` e o `LearnPanel.swift` do helper, ligados sem cópia;
- o balão de hoje é o `CatOverlay` com a página do gato de verdade (`app/dist/catoverlay`) e o vidro do #33 ligado.
  - Ele foi compilado dos fontes, neste Mac (SDK 27.2). Por isso abre com o vidro já da primeira vez, o que o helper publicado nem sempre faz (o bug do T1965).

**A proposta** usa as mesmas molas em todas as cenas: o `Estilo` do lab, que a ilha do #1957 também segue.

## Nativo e emulado, cena por cena

O que o macOS desenha sozinho e o que o lab imita:

| Cena | Nativo (do macOS 26/27) | Emulado (o `vidroLiquido` do lab) |
|---|---|---|
| Pílula | o vidro, a fusão do X, das ondas e do ✓ numa forma só (`GlassEffectContainer`), a gota que vira pílula e a pílula que vira o ✓ verde (`glassEffectID`) | o toque no ✓: o vidro cresce, a luz segue o dedo, ele estica no arrasto e volta com balanço |
| Balão | o vidro, a gota que sai do gato e vira o balão, o rabo fundido no balão, o "Parar" que vira o "Ver mais" e o balão que volta ao gato | o toque no X e no "Ver mais" |
| Reunião, cartão e menu (T2030) | o vidro, a fusão e as trocas de forma | o toque nos botões e a seleção do menu que estica entre os itens |
| Reduzir movimento | o vidro e as trocas, num esmaecer de 0,2 s | o toque só acende, sem crescer |

**Por que o toque é emulado:** fora da tela, o `.interactive()` nativo não reage a um clique sintético. Ele só reage ao mouse de verdade. O `vidroLiquido` aplica o `.interactive()` nativo e soma a ele o crescer e o esticar. No app, com o mouse de verdade, os dois vão juntos, e o toque pode ficar um pouco diferente do vídeo.

**Como ver o nativo** (para o harry, no Mac dele): no Terminal, na pasta do Kiwi Notes, rode `cd lab/vidro-liquido && .build/debug/Liquido nativo`. Abre uma janela com os mesmos botões duas vezes:
- em cima, só o `.interactive()` do macOS;
- embaixo, o `vidroLiquido` da proposta.

Clique, segure e arraste um pouco antes de soltar. Feche a janela para sair. É a única coisa do lab que abre na tela, e só quem roda vê.

![A janela do "como ver o nativo"](nativo.webp)

## Pílula do ditado

**Hoje:** a pílula aparece e some num esmaecer. O texto ao vivo entra num cartão por cima, e o ✓ só troca de cor.

**Proposta:**
1. A pílula nasce de uma gota.
2. O X, as ondas e o ✓ são três vidros que se fundem numa forma só, com uma "cintura" entre eles.
3. O texto ao vivo sai de dentro dela como outra gota, que se solta. As palavras entram na hora, e só o vidro cresce com a mola.
4. O toque no ✓ cresce, acende onde o dedo está e estica no arrasto.
5. Ao soltar, a pílula se recolhe num ✓ verde, vira a gota e some.

![Pílula, hoje e proposta, foto](pilula-foto.webp)

<details><summary>Fundo claro, fundo escuro e os MP4</summary>

![Pílula, hoje e proposta, claro](pilula-claro.webp)
![Pílula, hoje e proposta, escuro](pilula-escuro.webp)

MP4: [`pilula-foto.mp4`](pilula-foto.mp4), [`pilula-claro.mp4`](pilula-claro.mp4), [`pilula-escuro.mp4`](pilula-escuro.mp4)
</details>

## Balão do Kiwi

**Hoje:** o balão aparece num esmaecer, com o contorno na cor do Kiwi. O X, o "Parar" e o "Ver mais" são links da página.

**Proposta:**
1. O balão nasce do gato como uma gota que escorre até a forma. O rabo é outra gota, fundida no canto do balão.
2. **Não há contorno colorido.** A variação discreta põe um tom da cor do Kiwi no vidro, bem de leve, no terceiro vídeo de cada fundo.
3. O X e o "Parar" são lentes de vidro com o toque líquido. Quando a resposta chega, o "Parar" vira o "Ver mais" (a mesma peça).
4. O "Ver mais" cresce o balão para cima com a mola, e o texto que não cabe some num esmaecer, como hoje.
5. O X recolhe o balão de volta na boca do gato, como uma gota, e ele some.

![Balão, hoje e proposta, foto](balao-foto.webp)

<details><summary>Fundo claro, fundo escuro e os MP4</summary>

![Balão, hoje e proposta, claro](balao-claro.webp)
![Balão, hoje e proposta, escuro](balao-escuro.webp)

MP4: [`balao-foto.mp4`](balao-foto.mp4), [`balao-claro.mp4`](balao-claro.mp4), [`balao-escuro.mp4`](balao-escuro.mp4)
</details>

A variação discreta, com um tom do Kiwi no vidro:

![Balão com o tom do Kiwi, foto](balao-tom-foto.webp)

<details><summary>Fundo claro, fundo escuro e os MP4</summary>

![Balão com o tom do Kiwi, claro](balao-tom-claro.webp)
![Balão com o tom do Kiwi, escuro](balao-tom-escuro.webp)

MP4: [`balao-tom-foto.mp4`](balao-tom-foto.mp4), [`balao-tom-claro.mp4`](balao-tom-claro.mp4), [`balao-tom-escuro.mp4`](balao-tom-escuro.mp4)
</details>

### O custo do balão híbrido

Hoje o balão é híbrido:
- a página desenha o texto, o markdown e os botões, e manda a forma do balão a cada quadro;
- o vidro nativo fica **atrás** da página e não recebe clique (`allowsHitTesting(false)`).

**A gota, o rabo fundido e o balão que volta ao gato não pedem nada da página.** O lado nativo já desenha a forma, e basta animá-la quando a página manda `glass` (ou `null`). O texto entra num esmaecer, depois que a forma chega.

**Os botões são o ponto caro.** Três caminhos:

| | O quê | Custo | O que se perde |
|---|---|---|---|
| **A**. Botões nativos | o X e a ação viram SwiftUI por cima da página; ela manda a posição e o rótulo de cada um, e o clique volta a ela por JS | médio: uma camada nova por cima da página, o clique dividido entre as duas, o Tab do teclado e a acessibilidade refeitos no nativo, e o texto do botão vindo da página (i18n) | nada: é o `.interactive()` de verdade |
| **B**. Vidro nativo atrás dos botões da página (**recomendo**) | a página manda também as formas dos botões, no mesmo recado do `glass`; o nativo desenha o vidro deles no mesmo container (fundem e trocam de forma como no vídeo); o clique, o texto e o Tab ficam na página, e ela avisa "apertado" para o vidro crescer | baixo: um campo a mais no `CatBubbleGlass` e um aviso de toque na página | a luz nativa do `.interactive()` (a página faz a dela, como o `vidroLiquido`) |
| **C**. O balão todo nativo | o texto e o markdown em SwiftUI | alto: o markdown, os links e a rolagem refeitos | a página do gato, que hoje é uma só |

## Reunião, cartão do dicionário e menu (T2030)

Feitos pela @radiant-dingo no T2030. As cenas e as notas dela estão em [`T2030/LEIA.md`](../T2030/LEIA.md).

### Reunião

**Proposta:** a sugestão nasce de uma gota; no "Gravar", cada peça escorre para a sua forma na pílula; o hover solta a faixa como uma gota; minimizar recolhe tudo no ponto vermelho; parar fecha num ✓ verde.

![Reunião, foto](../T2030/reuniao-foto.webp)

<details><summary>Fundo claro, fundo escuro e os MP4</summary>

![Reunião, claro](../T2030/reuniao-claro.webp)
![Reunião, escuro](../T2030/reuniao-escuro.webp)

MP4: [`reuniao-foto.mp4`](../T2030/reuniao-foto.mp4), [`reuniao-claro.mp4`](../T2030/reuniao-claro.mp4), [`reuniao-escuro.mp4`](../T2030/reuniao-escuro.mp4)
</details>

### Cartão do dicionário

**Proposta:** o cartão nasce de uma gota, com os botões colados como gotas do mesmo vidro; o "Adicionar" recolhe tudo num ✓ verde.

![Cartão do dicionário, foto](../T2030/cartao-foto.webp)

<details><summary>Fundo claro, fundo escuro e os MP4</summary>

![Cartão do dicionário, claro](../T2030/cartao-claro.webp)
![Cartão do dicionário, escuro](../T2030/cartao-escuro.webp)

MP4: [`cartao-foto.mp4`](../T2030/cartao-foto.mp4), [`cartao-claro.mp4`](../T2030/cartao-claro.mp4), [`cartao-escuro.mp4`](../T2030/cartao-escuro.mp4)
</details>

### Menu do Kiwi na barra

**Proposta:** só a proposta (o de hoje é o menu do sistema, que não se grava fora da tela): o botão do gato escorre e vira o menu, a seleção é uma gota que estica entre os itens, e escolher recolhe o menu no botão.

![Menu do Kiwi na barra, foto](../T2030/menu-foto.webp)

<details><summary>Fundo claro, fundo escuro e os MP4</summary>

![Menu do Kiwi na barra, claro](../T2030/menu-claro.webp)
![Menu do Kiwi na barra, escuro](../T2030/menu-escuro.webp)

MP4: [`menu-foto.mp4`](../T2030/menu-foto.mp4), [`menu-claro.mp4`](../T2030/menu-claro.mp4), [`menu-escuro.mp4`](../T2030/menu-escuro.mp4)
</details>

## Reduzir movimento

Não há molas, gotas nem esticar: cada forma troca por um esmaecer de 0,2 s, e o toque só acende. **O "hoje" do vídeo não muda**, porque o SwiftUI não deixa injetar essa preferência numa janela.

![Pílula, Reduzir movimento](pilula-foto-reduzir.webp)
![Balão, Reduzir movimento](balao-foto-reduzir.webp)

MP4: [`pilula-foto-reduzir.mp4`](pilula-foto-reduzir.mp4), [`balao-foto-reduzir.mp4`](balao-foto-reduzir.mp4). A reunião, o cartão e o menu, também no fundo de foto: [`reuniao-foto-reduzir.webp`](../T2030/reuniao-foto-reduzir.webp), [`cartao-foto-reduzir.webp`](../T2030/cartao-foto-reduzir.webp), [`menu-foto-reduzir.webp`](../T2030/menu-foto-reduzir.webp). Os outros fundos estão na pasta do [T2030](../T2030/).

## A CPU

Medida **durante a cena inteira**, cada lado sozinho: o outro lado sai da tela, e nada é gravado. Fundo de foto, rodadas alternadas (hoje, proposta, proposta, hoje, hoje, proposta), mediana de 3 de cada lado. A medida soma o processo do lab e, no balão, o `WebContent` da página do gato. É em % de um núcleo do M1 Pro, num build de debug.

| Cena | Hoje | Proposta | A mais |
|---|---|---|---|
| Pílula | 23,5 % | 30,8 % | +7,3 |
| Balão | 21,5 % | 23,6 % | +2,1 |
| Reunião | 27,5 % | 30,8 % | +3,3 |
| Cartão | 22,1 % | 25,8 % | +3,7 |

- **A base de ~20 % é do lab**, não do vidro: o build de debug, o relógio da linha do tempo e o mic de mentira que mexe as ondas 30 vezes por segundo.
- O que conta é a diferença: **de 2 a 7 pontos de um núcleo, só enquanto anima** (uns 6 s por cena). A pílula custa mais porque as ondas e o vidro fundido redesenham a cada nível do mic.
- **Parado, o vidro não custa nada a mais.** Nas cenas paradas do T2030 ([`cpu.tsv`](../T2030/cpu.tsv)), a proposta fica entre 0,01 e 0,04 % de um núcleo, e hoje entre 0,02 e 0,04 %. O `glass-cpu-check` do T1298 confirma isso no app.

## O que deu certo e o que não deu

**Deu certo**
- **As trocas de forma são do próprio macOS**, só com o `glassEffectID`: a gota que vira pílula, a pílula que vira o ✓, a gota que vira o balão e volta ao gato, e o "Parar" que vira o "Ver mais". Não precisou de máscara nem de desenho próprio.
- **A fusão também é do macOS** (`GlassEffectContainer`): o X, as ondas e o ✓ numa forma só, e o rabo colado no balão.
- **O texto troca na hora, e só o vidro anda com a mola.** Assim as letras não escorregam nem se misturam.
- **O "Reduzir movimento"** troca tudo por um esmaecer de 0,2 s, sem código à parte em cada cena.

**Não deu, ou deu com remendo**
- **O `.interactive()` nativo não aparece no vídeo**, porque fora da tela ele ignora o clique sintético. O toque do vídeo é o `vidroLiquido` emulado. Para ver o nativo, use o passo de cima.
- **O `scaleEffect` não cresce o vidro** dentro de um `GlassEffectContainer`. O toque cresce pelo `padding`, numa moldura fixa.
- **Fusão demais faz "furos":** com 28 pt, o texto ao vivo grudava na pílula com buracos. Ficou em 14 pt.
- **Os botões do balão de hoje são da página**, e o vidro nativo fica atrás dela, sem clique. Veja "O custo do balão híbrido".
- **O "hoje" não simula o "Reduzir movimento"**, porque o SwiftUI não deixa forçar essa preferência numa janela.
- **O "hoje" do balão foi compilado aqui.** Ele não mostra o bug da 1ª abertura do T1965, que vem do SDK com que o helper publicado é linkado.

## Como gravar de novo

No `lab/vidro-liquido` (local, fora do repo), com `kiwi lock bench --ttl 10m`:

```
.build/debug/Liquido pilula|balao|balao-tom|reuniao|cartao|menu [claro,escuro,foto] [--reduzir]
.build/debug/Liquido <cena> --cpu
```
