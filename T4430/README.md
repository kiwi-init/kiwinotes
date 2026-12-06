# T4430: o [Ver mais] do balão do Hub com a mola do vidro (spec #4418, parte 5)

Gravado no `ef50bd8b` do `kn/S4418-ajustes` (com o T4429: sem o ×). WebKit headless, a janela do Hub com o vidro de CSS ligado e o agente falso: `bun scripts/bubble-more-spring-check.ts <pasta>`.

- `hub-ver-mais-mola.mp4`: abrir e fechar o [Ver mais] duas vezes. O grande nasce do tamanho do pequeno e cresce pela mola do overlay (400 ms), com o texto esmaecendo para dentro. No Esc, encolhe até o pequeno, o texto some no fim, e o pequeno volta no mesmo quadro.
- `quadros-10fps.webp`: o canto do balão a 10 quadros por segundo, no mesmo vídeo.
- `1-fechado.webp` e `2-aberto.webp`: o pequeno e o grande, com o rabo em seta e o vidro sem a cor do Kiwi no contorno (como o overlay da v2026.12.4).
