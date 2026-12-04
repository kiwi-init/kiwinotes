# O texto ao vivo, opcional na ilha e desligado de fábrica (T3098, spec #1957, harry #3093)

Agora, o "Mostrar o texto enquanto eu falo" (Ajustes) vem **desligado** de fábrica, na pílula de hoje e na ilha.
- **Desligado,** as três formas da ilha só mostram as ondas, e a ilha não cresce para o texto: o centro fica do tamanho das asas.
- **Ligado,** tudo funciona como antes.
- **Quem desligou** a opção continua com ela desligada. Um `settings.json` da versão anterior volta a desligado, porque o padrão de antes estava gravado nele.

Nos vídeos, as palavras chegam mesmo assim, como se um defeito as mandasse, e a ilha não as mostra. Os vídeos saem do `kiwi-helper --island-probe` (helper release), com tudo fora da tela. Não há mic: a voz e as palavras são inventadas.

**Sala limpa:** quem construiu não abriu o código do Atoll.

| | Com notch | Sem notch |
|---|---|---|
| Asas | ![](ditado-asas-sem-texto-notch-foto-black.webp) | ![](ditado-asas-sem-texto-no-notch-foto-black.webp) |
| Gota | ![](ditado-gota-sem-texto-notch-foto-black.webp) | ![](ditado-gota-sem-texto-no-notch-foto-black.webp) |
| Centro | ![](ditado-centro-sem-texto-notch-foto-black.webp) | ![](ditado-centro-sem-texto-no-notch-foto-black.webp) |

Com a opção ligada, os vídeos são os do T2440 (`../T2440/`).
