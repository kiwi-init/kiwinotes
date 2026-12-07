// Os cartões de atualização do hub (spec #5000, T5005), como os do Channels (`SideCards`): o que esperam da pessoa, num
// canto fixo. Aqui só a conta, fora do componente: assim os testes não carregam o CSS.
//
// - a aparência nova: a UI que o canal baixou e conferiu (`ui.status`/`ui.updateReady`), com o [Trocar] (o `ui.reload`);
// - a versão nova do app (`updates.status`): baixando com o %, pronta com o [Reiniciar] (o `updates.apply`), ou o erro de
//   uma versão nova, que leva ao Sobre.
// Com as atualizações desligadas, nenhum cartão: no build sem atualizador (`off`) e com o "Buscar atualizações" desligado
// em Ajustes, que vale também para uma versão já baixada (o app a segue `ready` para o menu e o Sobre, T25110).

import type { UpdatesView } from "../../src/shared/ui-contract.ts";
import { downloadProgress } from "./aboutText.ts";

export type UpdateCard =
  | { kind: "look"; version: string }
  | { kind: "downloading"; version: string; /** 0 a 100, ou null quando o Updater não diz os bytes. */ pct: number | null }
  | { kind: "ready"; version: string; /** O app já está fechando para trocar (`applying`). */ applying: boolean }
  | { kind: "error"; version: string };

/**
 * Os cartões na ordem da pilha: a aparência primeiro, depois o app. `view` null é antes da 1ª resposta (nada do app);
 * `look`, a UI nova que espera (ou null). `lastReady` é a versão do último `ready` visto: o `applying` não diz a versão,
 * e o cartão segue com ela enquanto o app fecha. `checkUpdates`: o "Buscar atualizações" de Ajustes (false, nenhum).
 */
export function updateCards(view: UpdatesView | null, look: string | null, lastReady: string | null = null, checkUpdates = true): UpdateCard[] {
  if (!checkUpdates || view?.state === "off") return [];
  const cards: UpdateCard[] = [];
  if (look) cards.push({ kind: "look", version: look });
  const app = view ? appCard(view, lastReady) : null;
  if (app) cards.push(app);
  return cards;
}

function appCard(v: UpdatesView, lastReady: string | null): UpdateCard | null {
  const failed = v.lastCheck?.result === "error" && v.lastCheck.version ? v.lastCheck.version : null;
  switch (v.state) {
    case "downloading": {
      const p = downloadProgress(v);
      return { kind: "downloading", version: v.version, pct: p ? Math.floor((p.done / p.total) * 100) : null };
    }
    case "ready":
      // Pronta, mas a troca já voltou uma vez: o erro, e o Sobre diz o porquê (e tem o "Atualizar e reiniciar").
      return failed ? { kind: "error", version: failed } : { kind: "ready", version: v.version, applying: false };
    case "applying":
      return lastReady ? { kind: "ready", version: lastReady, applying: true } : null;
    default:
      // Parado ou procurando: só o erro de uma versão nova fica (o da checagem, sem internet, é só do Sobre).
      return failed ? { kind: "error", version: failed } : null;
  }
}

/** A chave de um cartão na lista: muda quando o estado muda, para o cartão novo entrar com a animação. */
export const cardKey = (c: UpdateCard): string => `${c.kind} ${c.version}`;
