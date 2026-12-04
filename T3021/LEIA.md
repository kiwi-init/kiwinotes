# T3021 (spec #1942, fase 2, parte B): a reunião e o cartão do dicionário inteiriços, no app

**Nova:** o desenho de hoje (um vidro só, com os botões dentro, nas mesmas medidas, cantos e cores) com as animações
aprovadas do T2030. Decisões do harry #2995, #3004 e #3012; desenho conferido pelo lead no #3079.

## O desenho

- `reuniao-desenho.webp` e `cartao-desenho.webp`: em cada linha, **hoje** (v2026.12.3), a **proposta recusada** (as
  gotas do T2030) e a **Nova**. São prints do lab, os que o lead conferiu antes de construir.

## Os vídeos: o app de verdade

São o `MeetingView` (na janela dele, com o espaço da faixa) e o `LearnView` do helper, filmados quadro a quadro fora
da tela (`kiwi-helper --glass-probe <pasta> --film reuniao|cartao [--reduce-motion]`, 30 quadros por segundo), em três
fundos: claro (tema claro), escuro (tema escuro) e foto (um papel de parede do macOS). Os arquivos estão em MP4 e WebP.

| Vídeo | O que mostra |
|---|---|
| `reuniao-{claro,escuro,foto}` | 1. o convite sai de uma gota;<br>2. o toque no "Gravar" (o botão cresce e acende);<br>3. o convite escorre para a pílula;<br>4. a faixa do hover cresce para a esquerda, dentro da mesma peça;<br>5. o "−" recolhe tudo no ponto, e o hover nele abre o expandir, dentro da peça, num círculo de 26 pt (o toque de hoje);<br>6. expandir devolve a pílula;<br>7. o mic pausado fica vermelho dentro da pílula, e retomar volta ao normal;<br>8. o ✓ fecha tudo num ✓ verde, que some |
| `cartao-{claro,escuro,foto}` | 1. a oferta sai de uma gota;<br>2. o toque no "Adicionar" fecha o cartão num ✓ verde;<br>3. o pedido do Serviço sai de outra gota, com as letras entrando no campo;<br>4. "Adicionar" de novo |
| `*-reduzir-*` | O mesmo com o "Reduzir movimento": sem mola nem quique, cada forma vai à nova em 0,2 s, direto, e o toque só acende, sem crescer. |

## O que é nativo e o que é emulado

Tudo é o app de verdade. O vidro é o `glassEffect` do macOS 26/27, uma peça só. A troca de forma é a moldura dessa
peça, que a mola do SwiftUI anima: é o mesmo código na tela e no vídeo. O toque nos vídeos é um clique de verdade,
mandado à janela (`sendEvent`), e o `ButtonStyle` do app reage a ele.

Desde a rodada 1, a lógica também é a dos painéis: o `MeetingPanel` e o `LearnPanel` de verdade, sem a janela deles
(`windowless`). O ✓, o minimizar, o expandir, o mic e o relógio passam por eles; o filme só mostra a view numa janela
própria, fora da tela.

## Reduzir transparência e antes do macOS 26

Com o "Reduzir transparência" ligado, ou antes do macOS 26, a reunião e o cartão ficam **exatamente como hoje**: o
fundo sólido, a borda, a sombra, os botões sem efeito, e o pop e o esmaecer de hoje. O caminho é o mesmo de antes
(`KiwiGlass.on` falso), e o `--glass-probe --shots` continua conferindo isso.

## A CPU

Medida com o `glass-cpu-check` (o helper release, mediana de 3 rodadas de cada lado, 4 s por cena), em % de um
núcleo, com o vidro e sem ele (`KIWI_GLASS=off`, o de hoje):

Na rodada 1 (com o esmaecer do conteúdo e a cópia escondida dele), medido de novo:

| Cena | Sem vidro | Com vidro | Diferença | Teto |
|---|---|---|---|---|
| reunião gravando, parada | 0,6 | 0,7 | +0,1 | +2 |
| reunião trocando de forma a cada 0,6 s, sem parar | 3,3 | 21,4 | +18,1 | +35 (novo) |
| cartão parado | 0,0 | 0,0 | +0,0 | +2 |
| cartão trocando de forma a cada 0,6 s, sem parar | 3,9 | 17,8 | +13,9 | +35 (novo) |

Na rodada 0, foram +0,3, +29,0, +0,0 e +24,5. A honest-swan mediu +0,1, +20,6, +0,0 e +15,5. A cena "trocando" varia
de uma medida para a outra com a carga da máquina; o teto de +35 tem folga para isso.

- **Parados, os dois ficam dentro do teto**, como a pílula parada (+1,6 na mesma medida).
- **Trocando de forma sem parar**, a moldura do vidro e o recorte do conteúdo mudam a cada quadro da mola. É o mesmo
  caso do "Ver mais" do balão, que está aprovado em +15. São tetos novos, para o harry ver no PR. Na reunião de
  verdade, isso dura uns 0,5 s por troca: o convite que vira pílula, o minimizar e o expandir, o ✓.
- **O que a medida não pega:** fora da tela, a composição do vidro não passa pelo WindowServer como passaria na tela.
  O número é do app, não do sistema.

## O que o filme confere (rodada 1)

Além de gravar, cada `--film` sai com 1 se algo falha:

- **O movimento, quadro a quadro.** Um `GeometryEffect` que não move nada (`LiquidTrace`) entrega cada quadro da
  moldura e do toque, e o `MotionTrace` mede quanto a moldura passou da forma nova:
  - com o "Reduzir movimento", nada pode passar de 0,5 pt nem crescer;
  - sem ele, a mola tem de passar de 1 pt e o toque tem de crescer, senão a conferência não estaria vendo nada.

  Nos três fundos de cada filme:

  | Filme | Passou da forma | O toque |
  |---|---|---|
  | `cartao` | 10,9 a 11,0 pt | 1,091 a 1,093× |
  | `cartao-reduzir` | 0 | 1 |
  | `reuniao` | 11,5 a 11,6 pt | 1,092 a 1,093× |
  | `reuniao-reduzir` | 0 | 1 |

  **Prova por mutação:** com o `LiquidMotion.reduced` voltando `false`, o `--film cartao --reduce-motion` saiu com 1
  (passou 11 pt, toque 1,09×).
- **O ✓ verde, pelos painéis de verdade.**
  - O cartão seguinte da fila, mostrado logo depois do "Adicionar", e a pílula que fica depois do ✓ (um parar que
    falhou) não saem verdes.
  - O último cartão e a pílula que sai, sim.
  - O `done` zera a cada conteúdo mostrado, e o verde só pinta no que sai.

  **Prova por mutação:** sem o zerar do `done` nos dois painéis, o `--film cartao` saiu com 1. As duas conferências
  "sem verde" falharam (`cartao-seguinte-sem-verde` e `reuniao-pilula-fica-sem-verde`, ambas com `verde true`), e as
  duas "verde" continuaram passando.
- **O "Gravar" sem corte.** O conteúdo novo (a pílula) entra num esmaecer no tempo da mola, e o convite sai do mesmo
  jeito. O lugar e a medida vêm só do novo, escondido por baixo.
  - **Por que antes cortava:** o `surfaced` escolhia um ramo para o cartão e outro para a pílula. No "Gravar", a peça
    inteira era refeita, e a transição não tinha de onde sair. Agora, no vidro, a peça mantém a identidade, e o
    conteúdo desenhado segue uma cópia do estado, trocada com `withAnimation`.
  - **A diferença entre quadros**, na média do RGB de 0 a 255 (o `scratchpad` do T3021 tem o script). Na rodada 1, o
    "Gravar" dava 8,9 num quadro só. Agora:

    | Take | No "Gravar" | No ✓ verde | O maior do filme |
    |---|---|---|---|
    | `reuniao-claro` | ≤ 3,1, em ~7 quadros | ≤ 3,1 | 3,1 |
    | `reuniao-escuro` | ≤ 4,5, em ~7 quadros | ≤ 3,0 | 4,7 (o convite surgindo) |
    | `reuniao-foto` | ≤ 5,0, em ~8 quadros | ≤ 3,7 | 5,4 (o convite surgindo) |
    | `reuniao-reduzir-*` | ≤ 4,1 / 5,2 / 7,5, em 5–6 quadros (o esmaecer de 0,2 s) | ≤ 3,5 | ≤ 9,0 (o convite surgindo em 0,2 s) |

  - **O ✓ verde do fim também esmaecia num quadro só** (8,0): agora o verde e o ✓ entram em 0,2 s.
  - **Cuidado ao medir:** a diferença do `tblend`/`blend` do ffmpeg em PNG com alfa deu saltos de 7,1 em quadros que
    só mudam 316 pixels em 1 de 255. Meça sobre o RGB cru.

## Nada na tela de ninguém

Antes de mostrar cada janela e antes de cada quadro, o filme confere que ela está fora de todas as telas. Se uma
escapa, ela não aparece, e a sonda sai com 1.

- **Prova por mutação:** com a origem da janela trocada para `(200, 200)`, que fica na tela, a sonda saiu com 1, deu
  `"escapou":"(200.0, 200.0, 612.0, 92.0)"` e gravou 0 quadros. A janela não chegou a aparecer.
- **Teste:** o `LiquidPlanTests.testAProbeWindowOnAnyScreenIsCaught` cobre a mesma conferência.

## Como gravar de novo

```sh
cd native && swift build
kiwi lock bench --ttl 10m --wait 60m --task T3021 && \
  .build/debug/kiwi-helper --glass-probe /tmp/filme --film reuniao [--reduce-motion]; kiwi unlock bench
ffmpeg -framerate 30 -i /tmp/filme/reuniao-claro/%04d.png -c:v libx264 -pix_fmt yuv420p reuniao-claro.mp4
```

## Como foi conferido (no sha do branch)

- **Rodada 1:** `swift test` inteiro: 548, 0 falhas (com os 4 novos em `MotionTraceTests`). O `glass-cpu-check` está
  na seção da CPU. Também `tsc` 0 e `i18n-check` 0.
- `swift build --build-tests` e o `swift test` inteiro: 0 falhas (os 8 novos em `LiquidPlanTests`: as molas, o
  Reduzir movimento sempre no esmaecer, o vidro igual ao que pega o clique em cada estado, o canto, a gota e o ✓ verde,
  a espera da janela, e a janela da sonda numa tela).
- `--glass-probe --shots`: a pílula, o dicionário, o Serviço e a reunião, nos dois temas, ok. Com vidro, a
  transparência fica em 0,42 (claro) e 0,62 (escuro). Com o "Reduzir transparência" ligado ao vivo e como no macOS 25,
  fica em 0, o sólido de hoje, e volta ao vidro quando desliga.
- `glass-cpu-check` (acima), `learn-card-check` (o cartão pelo caminho de verdade, no headless), `i18n-check` e `tsc`:
  tudo certo. `bun test scripts`: 282 passaram, 0 falharam.
- Dos 50 roteiros do balão e da pílula (`grep -l "Bubble\|bubble\|pill" app/scripts/*-check.ts`), três sobem o
  helper: o `bubble-glass-check`, o `kiwicat-overlay-check` e o `cat-glass-first-open-check`. O último usa o
  `--glass-probe`, que este PR mudou. Rodei os três no sha final: o `bubble-glass-check` (rc 0, `problems: []`), o `kiwicat-overlay-check` (rc 0) e o
  `cat-glass-first-open-check`, que deu 10 de 10 aberturas. Os outros são da página e não usam nada que o PR mudou.
- O `perf-check` mede o Bun e o WebKit das Notas, não o helper: a CPU destas peças é a do `glass-cpu-check`.
