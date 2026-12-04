# T2030 (spec #1942, fase 1): a reunião, o cartão do dicionário e um menu, com o vidro líquido

Vídeos lado a lado, gravados fora da tela no `lab/vidro-liquido` (o mesmo `Estilo` do T1964). Na esquerda, **"Hoje
(v2026.12.3)"**: as views de verdade do helper. Na direita, **"Proposta"**. Cada cena tem os três fundos (claro, escuro,
foto), em WebP animado e MP4, e mais uma vez com o "Reduzir movimento" (`-reduzir`).

## O que é nativo e o que é emulado

| Peça | reunião | cartão | menu |
|---|---|---|---|
| O vidro (cartão, pílula, botões, menu) | **Nativo** | **Nativo** | **Nativo** |
| A fusão das peças que se encostam | **Nativa** | **Nativa** | (uma peça só) |
| A troca de forma (cartão → pílula, pílula → ponto, botão → menu) | **Nativa, sem `glassEffectID`** | **Nativa, sem `glassEffectID`** | **Nativa, sem `glassEffectID`** |
| O toque nos botões (o vidro cresce, a luz acende e volta com balanço) | **Emulado** | **Emulado** | — |
| A seleção, que corre e estica entre os itens | — | — | **Emulada** |

- **Nativo:** o `glassEffect` do macOS 26/27, num `GlassEffectContainer`, com as molas do `Estilo`.
- **A troca de forma:** cada peça de vidro é uma vista só, e a mola do SwiftUI anima a moldura e o canto dela, o mesmo
  padrão do balão do T1964 (`Morfo.swift`). É o código que o app usaria. O `glassEffectID`, que troca uma vista por
  outra, **não aparece na captura fora da tela** nas minhas cenas (fica parado e pula para o fim, #2209). Por isso, ele
  só está na janela `Liquido nativo`, para comparar.
- **O toque é emulado:** fora da tela, o `.interactive()` nativo não reage a um clique sintético, então o vídeo mostra
  o toque do `Estilo` (o vidro cresce, a luz acende, solta com balanço). No app, com o mouse de verdade, o `.interactive()`
  também reage, e o toque pode ficar diferente do vídeo.
- **A seleção do menu é emulada:** são duas molas, uma em cada borda.

**Como ver o nativo:** a janela `Liquido nativo` da página do T1964 (lead #2039) tem as abas **Reunião**, **Cartão** e
**Menu**, com botões para cada passo e um seletor em cada aba: **"Como no vídeo"** (a mesma troca de forma do vídeo) e
**"glassEffectID"** (a troca nativa entre vistas, que fora da tela não aparece). Ali, o toque é o `.interactive()` de
verdade, com o mouse.

## As cenas

### `reuniao-*`: o painel da reunião
- **Hoje:** a sugestão troca para a pílula num esmaecer; a faixa do hover e o minimizar só aparecem e somem; o parar some
  num esmaecer.
- **Proposta:**
  1. A sugestão nasce de uma gota.
  2. No "Gravar", **cada peça escorre para a sua forma na pílula**: o cartão vira o corpo (o ponto e o tempo), o "Agora
     não" vira o microfone e o "Gravar" vira o ✓.
  3. O hover solta a faixa (o puxador e o minimizar) como uma gota que se separa da pílula.
  4. Minimizar recolhe tudo no ponto vermelho. O hover nele solta o expandir, e expandir devolve a pílula.
  5. A pausa troca o ícone pelo microfone cortado, vermelho, e o vidro do botão fica vermelho. Retomar volta ao normal.
  6. Parar fecha tudo num ✓ verde que some.

### `cartao-*`: o cartão do dicionário (a oferta do ditado e o pedido do Serviço)
- **Hoje:** o cartão aparece e some num esmaecer, e os botões não reagem ao toque.
- **Proposta:**
  1. O cartão nasce de uma gota, com os dois botões colados nele como gotas do mesmo vidro.
  2. O "Adicionar" recolhe tudo num ✓ verde.
  3. No pedido do Serviço, o campo fica numa cápsula funda dentro do cartão (sem vidro sobre vidro), com as letras
     entrando.

### `menu-*`: o menu do Kiwi na barra
- **Hoje:** é o menu do sistema. Ele abre sem animação e não dá para gravá-lo fora da tela sem abri-lo na tela de alguém.
  Por isso a cena só tem a proposta.
- **Proposta:**
  1. O botão do gato na barra **escorre para baixo e vira o menu**: é o mesmo vidro, que cresce do botão para baixo e para
     a esquerda, e os itens aparecem dentro dele.
  2. A seleção é uma gota que corre entre os itens: a borda da frente vai rápido e a de trás vem com balanço, então ela
     estica no caminho e volta ao tamanho ao parar.
  3. Escolher um item recolhe o menu de volta no botão.
- **O que muda no app:** o menu deixaria de ser o do sistema e viraria uma janela nossa. É uma decisão para o harry: o
  do sistema já vem com o vidro do macOS, mas sem animação nossa.

### `*-reduzir`: o mesmo, com o "Reduzir movimento"
Não há molas, quique nem esticar: cada forma vai à nova em 0,2 s, direto, e o conteúdo troca num esmaecer. O "hoje" do vídeo não simula o "Reduzir
movimento" (o SwiftUI não deixa injetar essa preferência), então só a proposta muda.

## A CPU

**Durante a cena**, medida como no T1964 (`Liquido <cena> --cpu`): a cena inteira roda várias vezes, alternando hoje e
a proposta, e vale a mediana de 5 de cada lado (build de debug, em % de um núcleo).

| Cena | Hoje: processo | Proposta: processo | Hoje: WindowServer | Proposta: WindowServer |
|---|---|---|---|---|
| reunião | 28,4 | 28,0 (−0,4) | 40,5 | 40,5 (+0,1) |
| cartão | 9,4 | 9,6 (+0,2) | 23,0 | 22,4 (−0,6) |
| menu | — | 16,1 (mediana de 10) | — | 36,2 |

- **O que a medida não pega bem.** O número do processo não inclui o vidro, porque quem compõe o vidro é o WindowServer.
  Por isso, a medida soma o WindowServer na mesma janela de tempo. Mas o WindowServer compõe a tela inteira do Mac, com
  as janelas dos outros apps, então o número dele é ruidoso. A diferença entre os lados é a parte que conta: em todas as
  cenas, ela ficou dentro do ruído (menos de 1 ponto).
- **O absoluto muda de uma medida para outra; a diferença, não.** O cartão foi medido duas vezes, porque o regravei com uma
  correção (os rótulos dos botões ficavam na tela depois de o cartão sumir). Na primeira, com a máquina mais ocupada, deu
  23,1 → 23,7 % no processo e 34,8 → 34,7 % no WindowServer. Na tabela está a segunda, com o código final. Compare os dois
  lados de uma mesma linha, não as linhas entre si.
- **O menu não tem um "hoje"** para comparar, porque hoje ele é o menu do sistema.
- **Parada**, a proposta fica entre 0,01 e 0,05 % de um núcleo, igual a hoje. O `cpu.tsv` tem a medida de cada lado,
  fundo e "Reduzir movimento", por 4 s.

## Quadros trocados

O `juntar` põe um quadro no lugar de outro quando a captura vem com outro tamanho ou sem o fundo. **Em todos os 18
vídeos, nenhum quadro foi trocado (0).**

## Como gravar de novo

No `lab/vidro-liquido`, com `kiwi lock bench --ttl 10m`: `.build/debug/Liquido reuniao|cartao|menu [claro,escuro,foto] [--reduzir]`, e a CPU com `--cpu`.
O `.build/debug/KiwiHelper_KiwiHelperCore.bundle` é um link para o `VidroLiquido_KiwiHelperCore.bundle`; sem ele, os
textos do helper saem como chaves.
