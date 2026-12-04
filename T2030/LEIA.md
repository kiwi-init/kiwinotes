# T2030 (spec #1942, fase 1): a reunião, o cartão do dicionário e um menu, com o vidro líquido

Vídeos lado a lado, gravados fora da tela no `lab/vidro-liquido` (o mesmo `Estilo` do T1964). Na esquerda, **"Hoje
(v2026.12.3)"**: as views de verdade do helper. Na direita, **"Proposta"**. Cada cena tem os três fundos (claro, escuro,
foto), em WebP animado e MP4, e mais uma vez com o "Reduzir movimento" (`-reduzir`).

## O que é nativo e o que é emulado

| Peça | Na proposta |
|---|---|
| O vidro (cartão, pílula, botões, menu) | **Nativo**: `glassEffect` do macOS 26/27 |
| A fusão das peças e a troca de forma (cartão → pílula, pílula → ponto, botão → menu) | **Nativo**: `GlassEffectContainer` e `glassEffectID` |
| O toque nos botões (o vidro cresce, a luz segue o dedo, estica no arrasto, volta com balanço) | **Emulado**: o `vidroLiquido` do `Estilo` (T1964). Fora da tela, o `.interactive()` nativo não reage a um clique sintético |
| A seleção do menu, que corre e estica entre os itens | **Emulada**: duas molas, uma em cada borda |
| As molas | As do `Estilo`: surgir, crescer, apertar e soltar, fechar |

No app, com o mouse de verdade, o `.interactive()` nativo também vai reagir, e o toque pode ficar diferente do vídeo.

**Como ver o nativo:** o passo para o harry testar no Mac dele está na página única do T1964 (lead #2039). Vale para
estas cenas também: o toque nativo é o mesmo `.interactive()`, e a proposta soma a ele o crescer e o esticar.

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
  5. A pausa troca o ícone do microfone, e o vidro fica vermelho.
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
  1. O botão do gato na barra **escorre para baixo e vira o menu** (o mesmo vidro), e os itens entram em cascata (18 ms um
     do outro).
  2. A seleção é uma gota que corre entre os itens: a borda da frente vai rápido e a de trás vem com balanço, então ela
     estica no caminho e volta ao tamanho ao parar.
  3. Escolher um item recolhe o menu de volta no botão.
- **O que muda no app:** o menu deixaria de ser o do sistema e viraria uma janela nossa. É uma decisão para o harry: o
  do sistema já vem com o vidro do macOS, mas sem animação nossa.

### `*-reduzir`: o mesmo, com o "Reduzir movimento"
Não há molas, gotas nem esticar: cada forma troca por um esmaecer de 0,2 s. O "hoje" do vídeo não simula o "Reduzir
movimento" (o SwiftUI não deixa injetar essa preferência), então só a proposta muda.

## A CPU

**Parada, a proposta não custa mais que hoje:** de 0,01 a 0,04 % de um núcleo em todas as cenas, fundos e com ou sem o
"Reduzir movimento". Hoje fica entre 0,02 e 0,04 %. Cada lado foi medido sozinho à vista, por 4 s, no próprio processo.
Os números estão em `cpu.tsv`.

**Enquanto anima**, a medida da página do T1964 (mediana de 3, build de debug) dá à proposta +3,3 pontos de um núcleo
na reunião e +3,7 no cartão, só durante a animação.

## Como gravar de novo

No `lab/vidro-liquido`, com `kiwi lock bench --ttl 10m`: `.build/debug/Liquido reuniao|cartao|menu [claro,escuro,foto] [--reduzir]`.
O `.build/debug/KiwiHelper_KiwiHelperCore.bundle` é um link para o `VidroLiquido_KiwiHelperCore.bundle`; sem ele, os
textos do helper saem como chaves.
