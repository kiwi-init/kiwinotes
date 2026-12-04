// "Abrir .md no Kiwi Notes" (spec #1141, parte B, T1338): o estado do app padrão de `.md` e `.markdown`, como a tela e
// o engine o veem. Quem manda é o macOS, não um ajuste guardado: a pessoa pode trocar pelo Finder, e a linha de
// Ajustes › Geral mostra o que vale agora.

export const MD_DEFAULT_STATES = ["on", "off", "unavailable"] as const;

/**
 * `on`: o Kiwi abre `.md` no duplo clique. `off`: outro app abre. `unavailable`: este app não declara o Markdown (o build
 * de dev e os das worktrees, D4) ou não é um `.app` (a CLI, os testes).
 */
export type MdDefaultState = (typeof MD_DEFAULT_STATES)[number];

export interface MdDefaultView {
  state: MdDefaultState;
  /** O nome do app que abre `.md` hoje, quando não é o Kiwi (a dica diz "Hoje abre no …"), ou null. */
  current: string | null;
}

export const isMdDefaultState = (v: unknown): v is MdDefaultState => (MD_DEFAULT_STATES as readonly unknown[]).includes(v);
