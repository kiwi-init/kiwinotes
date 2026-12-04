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

## Reduzir transparência e antes do macOS 26

Com o "Reduzir transparência" ligado, ou antes do macOS 26, a reunião e o cartão ficam **exatamente como hoje**: o
fundo sólido, a borda, a sombra, os botões sem efeito, e o pop e o esmaecer de hoje. O caminho é o mesmo de antes
(`KiwiGlass.on` falso), e o `--glass-probe --shots` continua conferindo isso.

## A CPU

Medida com o `glass-cpu-check` (o helper release, mediana de 3 rodadas de cada lado, 4 s por cena), em % de um
núcleo, com o vidro e sem ele (`KIWI_GLASS=off`, o de hoje):

| Cena | Sem vidro | Com vidro | Diferença | Teto |
|---|---|---|---|---|
| reunião gravando, parada | 0,3 | 0,6 | +0,3 | +2 |
| reunião trocando de forma a cada 0,6 s, sem parar | 1,1 | 30,1 | +29,0 | +35 (novo) |
| cartão parado | 0,0 | 0,0 | +0,0 | +2 |
| cartão trocando de forma a cada 0,6 s, sem parar | 2,5 | 27,0 | +24,5 | +35 (novo) |

- **Parados, os dois ficam dentro do teto**, como a pílula parada (+1,6 na mesma medida).
- **Trocando de forma sem parar**, a moldura do vidro e o recorte do conteúdo mudam a cada quadro da mola. É o mesmo
  caso do "Ver mais" do balão, que está aprovado em +15. São tetos novos, para o harry ver no PR. Na reunião de
  verdade, isso dura uns 0,5 s por troca: o convite que vira pílula, o minimizar e o expandir, o ✓.
- **O que a medida não pega:** fora da tela, a composição do vidro não passa pelo WindowServer como passaria na tela.
  O número é do app, não do sistema.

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

- `swift build --build-tests` e o `swift test` inteiro: 0 falhas (os 8 novos em `LiquidPlanTests`: as molas, o
  Reduzir movimento sempre no esmaecer, o vidro igual ao que pega o clique em cada estado, o canto, a gota e o ✓ verde,
  a espera da janela, e a janela da sonda numa tela).
- `--glass-probe --shots`: a pílula, o dicionário, o Serviço e a reunião, nos dois temas, ok. Com vidro, a
  transparência fica em 0,42 (claro) e 0,62 (escuro). Com o "Reduzir transparência" ligado ao vivo e como no macOS 25,
  fica em 0, o sólido de hoje, e volta ao vidro quando desliga.
- `glass-cpu-check` (acima), `learn-card-check` (o cartão pelo caminho de verdade, no headless), `i18n-check` e `tsc`:
  tudo certo. `bun test scripts`: 282 passaram, 0 falharam.
- Os 50 roteiros do balão e da pílula (`grep -l "Bubble\|bubble\|pill" app/scripts/*-check.ts`) não sobem o helper
  nem a reunião ou o cartão: são da página. O PR não toca neles nem no que eles usam.
- O `perf-check` mede o Bun e o WebKit das Notas, não o helper: a CPU destas peças é a do `glass-cpu-check`.
