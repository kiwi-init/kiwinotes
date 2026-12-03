# T539: o balão do Kiwi com o vidro nativo atrás da página (spec #33, parte C)

O vidro de verdade do helper (`CatGlassBackdrop`, do branch `kn/T539-balao-vidro`) no lab da fase 1. A página é a do lab, que já manda a forma, até a parte D (T543) entrar. Tudo fora da tela.

## Com o vidro (folhas 1 e 2)
![Balão, vidro 1](balao-vidro-1.webp)
![Balão, vidro 2](balao-vidro-2.webp)

## Hoje (macOS < 26, "Reduzir transparência" ou `KIWI_GLASS=off`): sem mudança
![Balão, hoje 1](balao-hoje-1.webp)
![Balão, hoje 2](balao-hoje-2.webp)

## O "Ver mais", quadro a quadro
A página do lab troca o tamanho de uma vez (aos 200 ms). O vidro vem no mesmo quadro, sem mola nem atraso do lado nativo. A mola fica com a página (parte D).

![Ver mais, quadros de 140 a 600 ms](ver-mais-quadros.webp)
