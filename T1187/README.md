# T1187: o balão do overlay com o vidro nativo de verdade (spec #33)

Página do `kn/S33-liquid-glass` @ f0e1b435 no `CatOverlay` do helper (o código de verdade, `showOffscreen`, fora de todas
as telas), com uma janela de fundo atrás; cada quadro é a composição das duas janelas do próprio processo (~26 fps).
Roteiro: abrir, Ver mais, Ver menos, trocar de balão, fechar. A foto de fundo é um papel de parede do próprio macOS.

- `balao-vidro-claro-escuro-foto.webm`: os três fundos lado a lado.
- `balao-vidro-claro.webp`, `balao-vidro-escuro.webp`, `balao-vidro-foto.webp`: um por fundo, animados.
- `quadros-foto.webp`: oito quadros na foto (antes, aberto, Ver mais, aberto, Ver menos, trocado, fechando).
