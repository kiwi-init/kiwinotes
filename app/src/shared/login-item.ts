// "Abrir ao iniciar a sessão" (issue #3, T36876): o estado do item de início do macOS, como a tela e o engine o veem.
// Quem manda é o macOS (`SMAppService.mainApp`), não um ajuste guardado: a pessoa pode tirar o item em Ajustes do
// Sistema, e a linha de Ajustes › Geral mostra o que vale agora.

export const LOGIN_ITEM_STATES = ["on", "off", "needsApproval", "unavailable"] as const;

/**
 * `on`: o app abre quando a pessoa entra no Mac. `off`: não abre. `needsApproval`: ligado no Kiwi, mas tirado em Ajustes
 * do Sistema › Geral › Itens de Início (só a pessoa liga de volta lá). `unavailable`: este processo não registra (fora
 * do app de verdade: a CLI, os testes, um app que o macOS não acha).
 */
export type LoginItemState = (typeof LOGIN_ITEM_STATES)[number];

export interface LoginItemView {
  state: LoginItemState;
}

export const isLoginItemState = (v: unknown): v is LoginItemState => (LOGIN_ITEM_STATES as readonly unknown[]).includes(v);
