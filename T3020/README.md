# T3020: o balão em seta e a pílula inteiriça (spec #1942, fase 2, parte A)

Os vídeos mostram o app de verdade, filmado fora da tela, nos fundos claro, escuro e foto:
- a pílula é a view do app;
- o balão é a página do gato.

O comando:

```
kiwi-helper --glass-probe <pasta> --film pilula|balao [--page app/dist/catoverlay] [--reduce-motion]
```

No PR do spec, o `--reduce-motion` do filme passa a se chamar `--film-reduce-motion` (#3914).

| Vídeo | O que mostra |
|---|---|
| `balao-claro.mp4`, `balao-escuro.mp4`, `balao-foto.mp4` | aos 0,5 s, o vidro nasce da gota na ponta do bico, e **o bico nasce junto**, com o texto entrando depois; depois, "Ver mais" e "Ver menos"; aos 4,8 s, o mouse sai e o balão volta à gota (**o bico some com a casca**); aos 5,9 s, o mouse volta; aos 7,4 s, **o clique no gato fecha** |
| `balao-reduzir-*.mp4` | o mesmo com o Reduzir movimento: o balão só esmaece, no tamanho |
| `pilula-claro.mp4`, `pilula-escuro.mp4`, `pilula-foto.mp4` | a pílula sai de uma gota; o toque no ✕ (1,4 s) e no ✓ (2,3 s); ela fecha nas reticências e no ✓ verde, um círculo de 40 pt, e volta à gota; depois vem o texto ao vivo (desligado de fábrica, #3093), como a peça de cima |
| `pilula-reduzir-*.mp4` | o mesmo com o Reduzir movimento: só esmaece, no lugar |

## Roteiro do harry
- **Clique no gato fecha.** Com o mouse sobre o gato, o clique fecha o Kiwi, com balão ou sem. Fora dele, o clique passa ao app de trás.
- O Esc com o mouse no gato ou no balão fecha, nesta ordem: o "Ver mais", depois o balão, e o gato, se ele estiver sozinho.
- O × da cabeça saiu. O balão fecha pelo ✕ de dentro, pelo Esc e pelo clique no gato.
- Não há mais o contorno colorido. Só o balão de erro tem o contorno vermelho.

## O que o filme confere
O filme não só grava: ele confere cada entrada e saída, quadro a quadro.
- Ele mede a largura da peça nos fundos claro e escuro. Com o Reduzir movimento, a peça só esmaece; sem ele, ela passa pela gota.
- No balão, ele confere que o clique no gato manda fechar.
- Ele sai com 1 se uma janela escapa para a tela.

Duas mutações provam isso:
- a gota ligada também com o Reduzir movimento: o filme dá `movimento:false`, e o `LiquidDropTests` falha;
- toda janela tratada como estando na tela: `escapou`, rc 1, 0 quadros, e nada aparece.

## CPU (`glass-cpu-check`): mediana de 5 rodadas, % de um núcleo

| cena | sem vidro | com vidro | diferença | teto |
|---|---|---|---|---|
| pilula-parada | 0.1 % | 0.1 % | +0.0 | ≤ +2 |
| pilula-ouvindo | 17.3 % | 23.1 % | +5.8 | ≤ +10 |
| pilula-texto-ao-vivo | 17.5 % | 21.2 % | +3.7 | ≤ +10 |
| pilula-processando | 9.0 % | 11.6 % | +2.6 | ≤ +6 |
| balao-parado | 9.6 % | 9.8 % | +0.2 | ≤ +1.5 |
| balao-ver-mais | 11.0 % | 26.7 % | +15.7 | ≤ +25 |
