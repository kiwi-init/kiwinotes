# Vidro líquido: a proposta em vídeo (spec #1942, fase 1, T1964 e T2030)

A página única da fase 1. Cada cena tem o **hoje (v2026.12.3)** ao lado da **proposta**, sobre três fundos: um documento claro, um editor escuro e uma "foto" colorida. Cada uma também foi gravada com o "Reduzir movimento". Os vídeos estão em WebP animado (abre no navegador e no GitHub) e em MP4.

Tudo foi gravado fora da tela, num lab local: janelas longe de todos os monitores, sem mic, sem diálogo e sem nada na tela de ninguém. **O "hoje" é o código de verdade:**
- o `Overlay.swift`, o `MeetingPanel.swift` e o `LearnPanel.swift` do helper, ligados sem cópia;
- o balão de hoje é o `CatOverlay` com a página do gato de verdade (`app/dist/catoverlay`) e o vidro do #33 ligado.
  - Ele foi compilado dos fontes, neste Mac, pelo SwiftPM (`minos 26.0`, `sdk 26.0`). O balão abre com o vidro já da primeira vez por duas razões: o SDK 26.0 fica abaixo do 26.2, a partir do qual o `didFinish` chega antes do módulo da página (#2259), e o lab manda o `set({glass})` só depois do `kiwiCatReady`. O helper publicado (`sdk 26.5`) perdia esse `set`: é o bug do T1965.

**A proposta** usa as mesmas molas em todas as cenas: o `Estilo` do lab, que a ilha do #1957 também segue.

## Nativo e emulado, cena por cena

O que o macOS desenha sozinho e o que o lab imita:

| Cena | Nativo (do macOS 26/27) | Emulado (o `vidroLiquido` do lab) |
|---|---|---|
| Pílula | o vidro, a fusão do X, das ondas e do ✓ numa forma só (`GlassEffectContainer`), a gota que vira pílula e a pílula que vira o ✓ verde (`glassEffectID`) | o toque no ✓: o vidro cresce, a luz segue o dedo, ele estica no arrasto e volta com balanço |
| Balão | o vidro, o rabo fundido no balão (`GlassEffectContainer`), a gota que sai da boca do gato e cresce até o balão, e o balão que volta para lá (uma forma só, cuja moldura e raio a mola anima; o vidro segue a moldura), e o "Parar" que vira o "Ver mais" | o toque no X e no "Ver mais" |
| Reunião, cartão e menu (T2030) | o vidro, a fusão das peças e a troca de forma (cartão → pílula, pílula → ponto, botão → menu): cada peça é uma vista só, e a mola anima a moldura dela, como no balão; o `glassEffectID` só na janela do nativo | o toque nos botões e a seleção do menu, que estica entre os itens |
| Reduzir movimento | o vidro e as trocas, num esmaecer de 0,2 s | o toque só acende, sem crescer |

**Por que o toque é emulado:** fora da tela, o `.interactive()` nativo não reage a um clique sintético. Ele só reage ao mouse de verdade. O `vidroLiquido` aplica o `.interactive()` nativo e soma a ele o crescer e o esticar. No app, com o mouse de verdade, os dois vão juntos, e o toque pode ficar um pouco diferente do vídeo.

**Como ver o nativo** (para o harry, no Mac dele): no Terminal, na pasta do Kiwi Notes, rode `cd lab/vidro-liquido && .build/debug/Liquido nativo`. Abre uma janela com um seletor de cenas, para clicar com o mouse de verdade:
- **Botões:** os mesmos botões duas vezes, em cima só o `.interactive()` do macOS, embaixo o `vidroLiquido` da proposta. Clique, segure e arraste um pouco antes de soltar.
- **Pílula e Balão:** as cenas deste vídeo, com as trocas de forma de verdade. "Ditar" faz a gota virar a pílula, e o ✓ a recolhe. "Abrir" tira o balão do gato, "Ver mais" o cresce, e o X o devolve.
- **Reunião, Cartão e Menu:** as cenas do T2030, passo a passo, pelos botões embaixo. Cada uma tem um seletor, "Como no vídeo" × "glassEffectID", para comparar a troca de forma do vídeo com a do `glassEffectID`.

Feche a janela para sair. É a única coisa do lab que abre na tela, e só quem roda vê.

![As seis cenas da janela do "como ver o nativo"](nativo.webp)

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
1. O balão nasce do gato: uma gota sai da boca dele e escorre até a forma. O rabo é outra gota, fundida no canto do balão. (O gato é desenhado pela página e não é vidro, então a gota sai de perto da boca, mas não se funde nele.)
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

**A gota, o rabo fundido e o balão que volta ao gato não pedem nada da página.** O lado nativo já desenha a forma. Quando a página manda `glass` (ou `null`), basta ele animar a moldura dela a partir da boca do gato (ou de volta a ela). O texto entra num esmaecer, depois que a forma chega.

**Os botões são o ponto caro.** Três caminhos:

| | O quê | Custo | O que se perde |
|---|---|---|---|
| **A**. Botões nativos | o X e a ação viram SwiftUI por cima da página; ela manda a posição e o rótulo de cada um, e o clique volta a ela por JS | médio: uma camada nova por cima da página, o clique dividido entre as duas, o Tab do teclado e a acessibilidade refeitos no nativo, e o texto do botão vindo da página (i18n) | nada: é o `.interactive()` de verdade |
| **B**. Vidro nativo atrás dos botões da página (**recomendo**) | a página manda também as formas dos botões, no mesmo recado do `glass`; o nativo desenha o vidro deles no mesmo container (fundem e trocam de forma como no vídeo); o clique, o texto e o Tab ficam na página, e ela avisa "apertado" para o vidro crescer | baixo: um campo a mais no `CatBubbleGlass` e um aviso de toque na página | a luz nativa do `.interactive()` (a página faz a dela, como o `vidroLiquido`) |
| **C**. O balão todo nativo | o texto e o markdown em SwiftUI | alto: o markdown, os links e a rolagem refeitos | a página do gato, que hoje é uma só |

## Reunião, cartão do dicionário e menu (T2030)

Feitos pela @radiant-dingo no T2030. As cenas e as notas dela estão em [`T2030/LEIA.md`](../T2030/LEIA.md).

### Reunião

**Hoje:** a sugestão troca para a pílula num esmaecer, e o parar some num esmaecer.

**Proposta:**
1. A sugestão nasce de uma gota.
2. No "Gravar", cada peça escorre para a sua forma na pílula: o cartão vira o corpo, o "Agora não" vira o microfone e o "Gravar" vira o ✓.
3. O hover solta a faixa (o puxador e o minimizar) como uma gota que se separa da pílula.
4. Minimizar recolhe tudo no ponto vermelho.
5. A pausa deixa o microfone cortado, e o vidro do botão fica vermelho.
6. Parar fecha num ✓ verde.

![Reunião, foto](../T2030/reuniao-foto.webp)

<details><summary>Fundo claro, fundo escuro e os MP4</summary>

![Reunião, claro](../T2030/reuniao-claro.webp)
![Reunião, escuro](../T2030/reuniao-escuro.webp)

MP4: [`reuniao-foto.mp4`](../T2030/reuniao-foto.mp4), [`reuniao-claro.mp4`](../T2030/reuniao-claro.mp4), [`reuniao-escuro.mp4`](../T2030/reuniao-escuro.mp4)
</details>

### Cartão do dicionário

**Hoje:** o cartão aparece e some num esmaecer, e os botões não reagem ao toque.

**Proposta:**
1. O cartão nasce de uma gota, com os botões colados como gotas do mesmo vidro.
2. O "Adicionar" recolhe tudo num ✓ verde.
3. No pedido do Serviço, o campo fica numa cápsula funda dentro do cartão, sem vidro sobre vidro.

![Cartão do dicionário, foto](../T2030/cartao-foto.webp)

<details><summary>Fundo claro, fundo escuro e os MP4</summary>

![Cartão do dicionário, claro](../T2030/cartao-claro.webp)
![Cartão do dicionário, escuro](../T2030/cartao-escuro.webp)

MP4: [`cartao-foto.mp4`](../T2030/cartao-foto.mp4), [`cartao-claro.mp4`](../T2030/cartao-claro.mp4), [`cartao-escuro.mp4`](../T2030/cartao-escuro.mp4)
</details>

### Menu do Kiwi na barra

**Só a proposta:** o de hoje é o menu do sistema, que não se grava fora da tela.
1. O botão do gato na barra escorre para baixo e vira o menu (o mesmo vidro, que cresce do botão).
2. A seleção é uma gota que corre e estica entre os itens.
3. Escolher um item recolhe o menu no botão.

**Para o harry decidir:** o menu deixaria de ser o do sistema e viraria uma janela nossa. O do sistema já vem com o vidro do macOS, mas sem animação nossa.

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

Medida **durante a cena inteira**, com o lab em **build release** (`swift build -c release`), cada lado sozinho: o outro lado sai da tela, e nada é gravado. Fundo de foto, rodadas alternadas (hoje, proposta, proposta, hoje…), mediana de 5 de cada lado, em % de um núcleo do M1 Pro.

| Cena | O processo: hoje | proposta | diferença | WindowServer: hoje | proposta | diferença |
|---|---|---|---|---|---|---|
| Pílula | 25,3 % | 25,1 % | −0,2 | 36,6 % | 37,5 % | +0,9 |
| Balão | 21,1 % | 23,1 % | +2,0 | 32,0 % | 35,5 % | +3,4 |
| Reunião (T2030, rodada 2) | 27,8 % | 27,2 % | −0,6 | 41,2 % | 40,6 % | −0,6 |
| Cartão (T2030, rodada 2) | 23,0 % | 22,0 % | −1,0 | 33,8 % | 33,3 % | −0,5 |

- **A diferença cabe no ruído.** De uma rodada para outra do mesmo lado, o processo varia uns ±5 pontos, e o WindowServer uns ±3. Só o balão sai um pouco acima, +2 no processo e +3 no WindowServer, enquanto anima. É a forma que a mola redesenha a cada quadro.
- **A base de ~20 % é do lab**, não do vidro: o relógio da linha do tempo e o mic de mentira, que mexe as ondas 30 vezes por segundo. No balão, a medida soma o `WebContent` da página do gato.
- **"O processo" é só o do lab.** O vidro é composto pelo **WindowServer**. A coluna dele vem do `ps` (centésimos de segundo) e leva o ruído da tela inteira do Mac. Uma janela fora da tela pode nem ser composta como seria na tela, então **o custo na tela de verdade ainda falta medir**. É um passo da fase 2, com o app.
- **Na rodada 1, a tabela era de um build de debug**, que dava de +2 a +7 pontos para a proposta. Em release, isso some.
- **O menu não tem um "hoje".** A proposta dele mede 6,2 % no processo e 29,5 % no WindowServer, em release, mediana de 10.
- **Parado, o vidro não custa nada a mais.** Nas cenas paradas do T2030 ([`cpu.tsv`](../T2030/cpu.tsv)), a proposta fica entre 0,01 e 0,04 % de um núcleo, e hoje entre 0,02 e 0,04 %.
- **A ressalva do `glass-cpu-check` do T1298:** aquele helper era linkado com o SDK 14, ou seja, com o comportamento antigo do AppKit (#2118). A medida dele ainda não vale para o app linkado com o SDK 26.5 do release.

## O que deu certo e o que não deu

**Deu certo**
- **As trocas de forma da pílula são do próprio macOS**, só com o `glassEffectID`: a gota que vira pílula, a pílula que vira o ✓, e o "Parar" que vira o "Ver mais" no balão. Não precisou de máscara nem de desenho próprio.
- **O balão que nasce do gato e volta a ele** é uma forma só de vidro, e a mola anima a moldura e o raio dela. O vidro segue a moldura quadro a quadro.
- **A fusão também é do macOS** (`GlassEffectContainer`): o X, as ondas e o ✓ numa forma só, e o rabo colado no balão.
- **O texto troca na hora, e só o vidro anda com a mola.** Assim as letras não escorregam nem se misturam.
- **O "Reduzir movimento"** troca tudo por um esmaecer de 0,2 s, sem código à parte em cada cena.

**Não deu, ou deu com remendo**
- **O `.interactive()` nativo não aparece no vídeo**, porque fora da tela ele ignora o clique sintético. O toque do vídeo é o `vidroLiquido` emulado. Para ver o nativo, use o passo de cima.
- **O `scaleEffect` não cresce o vidro** dentro de um `GlassEffectContainer`. O toque cresce pelo `padding`, numa moldura fixa.
- **Fusão demais faz "furos":** com 28 pt, o texto ao vivo grudava na pílula com buracos. Ficou em 14 pt.
- **Os botões do balão de hoje são da página**, e o vidro nativo fica atrás dela, sem clique. Veja "O custo do balão híbrido".
- **O "hoje" não simula o "Reduzir movimento"**, porque o SwiftUI não deixa forçar essa preferência numa janela.
- **Na rodada 1, o balão não nascia do gato: ele esmaecia no lugar.** Eram duas vistas, a gota e o balão, com o mesmo `glassEffectID`, posicionadas com `.position`, e o macOS só esmaecia de uma para a outra. Passou a ser uma vista só, com a moldura animada. Na pílula, o `glassEffectID` funciona porque as vistas trocam dentro do mesmo layout (um `VStack`).
- **O "hoje" do balão não mostra o bug da 1ª abertura do T1965.** O lab é linkado com o SDK 26.0 e manda o vidro depois do `kiwiCatReady`. O app perde o `set` do `didFinish` quando o helper é linkado com o SDK 26.2 ou mais novo (#2259).

## Quadros trocados na gravação

Às vezes o print de uma janela sai de outro tamanho ou sem o fundo. O `juntar` troca esse quadro pelo anterior daquele lado e conta quantos trocou. **Nos 11 vídeos do T1964, foram 0 quadros trocados.** Nos 18 do T2030 também foram 0 ([LEIA do T2030](../T2030/LEIA.md)).

## Como gravar de novo

No `lab/vidro-liquido` (local, fora do repo), com `kiwi lock bench --ttl 10m`:

```
.build/debug/Liquido pilula|balao|balao-tom|reuniao|cartao|menu [claro,escuro,foto] [--reduzir]
.build/release/Liquido <cena> --cpu       # a CPU, no build release (swift build -c release)
```
