# A ilha no app empacotado (spec #1957)

A ilha inteira no `4073e037` (`kn/S1957-ilha` com o T3098), **pelo app empacotado**, com 40 cenas, todas com `ok: true`:
- o `bun run build` de uma worktree dentro de uma pasta `.noindex`;
- o `kiwi-helper` de dentro do `Kiwi Notes.app` que o build tirou do `.tar.zst`, e a página do gato também de dentro do `.app`.

**O app não abriu.** Nada passou pelo `open` nem pelo LaunchServices, nem ícone na barra nem janela na tela de ninguém. Só o helper de dentro do `.app` rodou, com `--island-probe`, fora da tela. Sem mic: a voz e as palavras são inventadas.

**Sala limpa:** quem construiu não abriu o código do Atoll.

Cada cena tem 4 vídeos, com e sem notch, preta e vidro (`<cena>-{notch,no-notch}-foto-{black,glass}`, em `.webp` e `.mp4`):

| Cena | O que mostra |
|---|---|
| `abrir` | o repouso sem nada à vista, o hover que espia e o clique que abre a ilha |
| `gravacao` | a reunião gravando nas asas, o hover e a saída do ponteiro |
| `ditado-{asas,gota,centro}` | o ditado nas três formas, com o texto ao vivo ligado |
| `ditado-{asas,gota,centro}-sem-texto` | o mesmo com o texto ao vivo desligado, o padrão de agora (T3098): só as ondas |
| `kiwi-cresce` | o Kiwi na forma A: a conversa cresce dentro da ilha |
| `kiwi-gato` | o Kiwi na forma B: as asas, e o gato desce de trás da ilha com o balão |

## A CPU do helper empacotado (`--island-cpu`), em % de um núcleo

| Cena | CPU |
|---|---|
| repouso, com notch | 0,01 % |
| repouso, sem notch | 0,01 % |
| aberta, parada | 0,01 % |
| gravando | 0,20 % |
| Kiwi, resposta parada | 0,01 % |

Ouvindo, com o texto ao vivo ligado: o `island-dictation-check` com `KIWI_HELPER` no helper do `.app` (3 rodadas, a mediana; teto 1,2× a pílula de hoje):

| Forma | Ouvindo | × a pílula | Parada depois |
|---|---|---|---|
| asas | 11,79 % | 0,68× | 0,02 % |
| gota | 13,30 % | 0,77× | 0,02 % |
| centro | 11,39 % | 0,66× | 0,02 % |

O build é local, com o SDK da máquina (14.0); o release sai com o 26.5 (spec #2980). A tabela de cima é uma rodada só do `--island-cpu`.
