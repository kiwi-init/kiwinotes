// O caminho de um arquivo avulso nas Notas (spec #1141 A, T1337): um `.md` de fora do cofre aberto pelo Finder. O
// cofre só aceita caminhos relativos, então nenhum caminho dele começa assim; a janela das Notas lê e salva estes pelas
// capacidades `opened.*`, e nunca os manda a uma `notes.*` nem ao agente.

export const LOOSE_PREFIX = "//avulso/";

export const isLoosePath = (p: string | null | undefined): p is string => typeof p === "string" && p.startsWith(LOOSE_PREFIX);
