// O Kiwi na ilha (spec #1957, T2441): o atalho Kiwi da ilha e o pedido escrito no campo dela. Um helper falso e um
// agente falso; nada abre na tela.
import { describe, expect, test } from "bun:test";

import type { Command, Event } from "../shared/ipc.ts";
import { voiceErrorLine } from "./cat-overlay.ts";
import { attachIslandKiwi } from "./island-kiwi.ts";

function rig(opts: { on?: boolean; reply?: { ok: boolean; error?: string }; ask?: (text: string) => Promise<{ id: string }> } = {}) {
  const sent: Command[] = [];
  const listeners = new Map<string, (e: Event) => void>();
  const asked: string[] = [];
  const calls: string[] = [];
  let homes = 0;
  const overlay = {
    on: opts.on ?? true,
    fromIsland: (next = true) => void calls.push(`fromIsland:${next}`),
    voice: (v: { phase: "asked"; id: string; text?: string }) => void calls.push(`asked:${v.id}:${v.text}`),
  };
  const off = attachIslandKiwi({
    helper: {
      send: async (c) => (sent.push(c), opts.reply ?? { ok: true }),
      on: (type, fn) => (listeners.set(type, fn as (e: Event) => void), () => listeners.delete(type)),
    },
    agent: {
      ask: (text) => {
        asked.push(text);
        return opts.ask ? opts.ask(text) : Promise.resolve({ id: "r1" });
      },
    },
    overlay: () => overlay,
    openHome: () => void homes++,
  });
  const emit = async (e: Event) => {
    listeners.get(e.type)?.(e);
    await new Promise((r) => setTimeout(r, 0));
  };
  return { sent, asked, calls, homes: () => homes, emit, off, listeners };
}

describe("o atalho Kiwi da ilha", () => {
  test("com o agente e o Kiwi por cima dos apps ligados, abre o campo na ilha, sem a Início", async () => {
    const r = rig();
    await r.emit({ type: "island.shortcut", shortcut: "kiwi" });
    expect(r.sent).toEqual([{ type: "island.kiwi", open: true }]);
    expect(r.homes()).toBe(0);
  });

  test("com o agente desligado (ou o Kiwi só no hub), a Início, como antes", async () => {
    const r = rig({ on: false });
    await r.emit({ type: "island.shortcut", shortcut: "kiwi" });
    expect(r.sent).toEqual([]);
    expect(r.homes()).toBe(1);
  });

  test("a ilha que saiu no meio do caminho (island_off) também leva à Início", async () => {
    const r = rig({ reply: { ok: false, error: "island_off" } });
    await r.emit({ type: "island.shortcut", shortcut: "kiwi" });
    expect(r.homes()).toBe(1);
  });

  test("os outros atalhos não são do app: o helper já os fez", async () => {
    const r = rig();
    for (const shortcut of ["dictate", "meeting", "macAudio"] as const) await r.emit({ type: "island.shortcut", shortcut });
    expect(r.sent).toEqual([]);
    expect(r.homes()).toBe(0);
  });
});

describe("o pedido escrito na ilha", () => {
  test("vai ao agente, marcado como da ilha antes do pedido, e o gato o acompanha como o da fala", async () => {
    const r = rig();
    await r.emit({ type: "island.ask", text: "  Quanto tempo o bolo fica no forno?  " });
    expect(r.asked).toEqual(["Quanto tempo o bolo fica no forno?"]);
    expect(r.calls).toEqual(["fromIsland:true", "asked:r1:Quanto tempo o bolo fica no forno?"]);
    expect(r.sent).toEqual([]);
  });

  test("vazio, não vai a lugar nenhum", async () => {
    const r = rig();
    await r.emit({ type: "island.ask", text: "   " });
    expect(r.asked).toEqual([]);
    expect(r.calls).toEqual([]);
  });

  test("o agente ocupado: a ilha diz por quê, e a marca da ilha sai", async () => {
    const r = rig({ ask: () => Promise.reject(new Error("O Kiwi ainda está respondendo o pedido anterior.")) });
    await r.emit({ type: "island.ask", text: "Oi" });
    expect(r.calls).toEqual(["fromIsland:true", "fromIsland:false"]);
    expect(r.sent).toEqual([{ type: "island.kiwi", error: voiceErrorLine("O Kiwi ainda está respondendo o pedido anterior.") }]);
  });

  test("o agente desligado com o campo aberto: a ilha diz, sem pedir ao agente", async () => {
    const r = rig({ on: false });
    await r.emit({ type: "island.ask", text: "Oi" });
    expect(r.asked).toEqual([]);
    expect(r.sent).toEqual([{ type: "island.kiwi", error: voiceErrorLine("") }]);
  });

  test("solto, não ouve mais o helper", () => {
    const r = rig();
    r.off();
    expect(r.listeners.size).toBe(0);
  });
});
