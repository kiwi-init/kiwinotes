// O Kiwi na ilha do notch (spec #1957, fase 2, parte C, T2441). Sala limpa.
//
// O app não ganha um gato novo: o pedido que a pessoa escreve no campo da ilha vai ao agente como os outros, e o gato do
// overlay (`cat-overlay.ts`) o acompanha com os mesmos `catOverlay.*` de hoje. Com a ilha à vista, o helper os leva para
// ela, numa das duas formas dos Ajustes (`island.kiwi`: a conversa que cresce, ou o gato que sai de trás dela).
//
// - O atalho Kiwi da ilha: com o agente e o "Mostrar o Kiwi por cima dos outros apps" ligados, abre o campo na ilha
//   (`island.kiwi {open}`); senão, a Início do hub, como antes.
// - `island.ask {text}`: o pedido do campo. Sai pelo `agent.ask` e termina com o balão, como o da fala. Se não sai (o
//   agente ocupado, desligado), a ilha diz por quê (`island.kiwi {error}`).

import type { Command, Event } from "../shared/ipc.ts";
import { voiceErrorLine } from "./cat-overlay.ts";

type Reply = { ok: boolean; error?: string };

export interface IslandKiwiOverlay {
  readonly on: boolean;
  fromIsland(next?: boolean): void;
  voice(v: { phase: "asked"; id: string; text?: string }): void;
}

export interface IslandKiwiWiring {
  helper: {
    send(command: Command): Promise<Reply>;
    on<T extends Event["type"]>(type: T, fn: (e: Extract<Event, { type: T }>) => void): () => void;
  };
  agent: { ask(text: string): Promise<{ id: string }> };
  /** O gato do overlay de agora (ele é refeito quando o helper reinicia). */
  overlay(): IslandKiwiOverlay | undefined;
  /** A Início do hub: onde se digita para o Kiwi sem a ilha. */
  openHome(): void;
  log?: (m: string) => void;
}

export function attachIslandKiwi(w: IslandKiwiWiring): () => void {
  const log = w.log ?? (() => {});
  const send = (c: Command) => w.helper.send(c).catch((e): Reply => ({ ok: false, error: String((e as Error)?.message ?? e) }));

  const shortcut = async () => {
    if (!w.overlay()?.on) return w.openHome();
    const r = await send({ type: "island.kiwi", open: true });
    // A ilha saiu (desligada, ou o helper reiniciou) entre o clique e aqui: a Início.
    if (!r.ok) {
      log(`[island-kiwi] open: ${r.error ?? "failed"}`);
      w.openHome();
    }
  };

  const ask = async (raw: unknown) => {
    const text = typeof raw === "string" ? raw.trim() : "";
    if (!text) return;
    const overlay = w.overlay();
    if (!overlay?.on) {
      // Desligaram o agente com o campo aberto: a ilha diz, e a Início fica para a próxima.
      void send({ type: "island.kiwi", error: voiceErrorLine("") });
      return;
    }
    overlay.fromIsland(true);
    try {
      const { id } = await w.agent.ask(text);
      overlay.voice({ phase: "asked", id, text });
    } catch (err) {
      overlay.fromIsland(false);
      const message = String((err as Error)?.message ?? err);
      log(`[island-kiwi] agent.ask: ${message}`);
      void send({ type: "island.kiwi", error: voiceErrorLine(message) });
    }
  };

  const offs = [
    w.helper.on("island.shortcut", (e) => {
      if (e.shortcut === "kiwi") void shortcut();
    }),
    w.helper.on("island.ask", (e) => void ask(e.text)),
  ];
  return () => {
    for (const off of offs) off();
  };
}
