// O `.md` de fora do cofre aberto pelo Finder (spec #1141 A, T1337), do lado da janela: o caminho `//avulso/…` só lê e
// salva pelas `opened.*`, sem o `folderId`, e nada que leva o caminho da nota o manda a uma `notes.*` ou ao agente.

import { describe, expect, test } from "bun:test";

import { engineNotes } from "./api.ts";

const LOOSE = "//avulso/0123456789abcdef/Leia-me.md";

function fake(caps: string[] = ["notes.list", "opened.list", "agent.openNote", "notes.linkWarnings", "notes.versions", "notes.daily", "notes.export"]) {
  const calls: { cap: string; args: unknown }[] = [];
  const listeners = new Map<string, (p: unknown) => void>();
  const invoke = async (cap: string, args?: unknown) => {
    calls.push({ cap, args });
    if (cap === "opened.list") return { items: [{ id: "a", kind: "loose", name: "Leia-me", path: LOOSE, where: "~/Documentos" }] };
    if (cap === "opened.close") return { closed: true };
    return {};
  };
  const on = (name: string, fn: (p: unknown) => void) => {
    listeners.set(name, fn);
    return () => listeners.delete(name);
  };
  const api = engineNotes(invoke, on, (c) => caps.includes(c), "pasta-1");
  return { api, calls, listeners };
}

describe("o avulso nas Notas (spec #1141 A)", () => {
  test("ler e salvar vão às opened.*, sem o folderId", async () => {
    const { api, calls } = fake();
    await api.get(LOOSE);
    await api.save(LOOSE, "texto", "v1");
    expect(calls).toEqual([
      { cap: "opened.get", args: { path: LOOSE } },
      { cap: "opened.save", args: { path: LOOSE, content: "texto", baseVersion: "v1" } },
    ]);
    // A nota do cofre segue pelas notes.*, com a pasta.
    await api.get("Plano.md");
    expect(calls.at(-1)).toEqual({ cap: "notes.get", args: { path: "Plano.md", folderId: "pasta-1" } });
  });

  test("nada que leva o caminho chega a uma notes.*: vazio ou recusado aqui", async () => {
    const { api, calls } = fake();
    expect(await api.backlinks(LOOSE)).toEqual([]);
    expect(await api.linkWarnings!(LOOSE)).toEqual({ warnings: [] });
    expect(await api.versions!.list(LOOSE)).toEqual([]);
    expect(await api.extras!.unlinkedMentions(LOOSE)).toEqual([]);
    await expect(api.rename(LOOSE, "Outro.md")).rejects.toMatchObject({ code: "E_LOOSE" });
    await expect(api.delete(LOOSE)).rejects.toMatchObject({ code: "E_LOOSE" });
    await expect(api.export!(LOOSE, "pdf", {})).rejects.toMatchObject({ code: "E_LOOSE" });
    expect(calls.filter((c) => c.cap.startsWith("notes."))).toEqual([]);
  });

  test("o agente nunca sabe do avulso aberto: para ele, nenhuma nota", async () => {
    const { api, calls } = fake();
    api.agentOpenNote!(LOOSE);
    api.agentOpenNote!("Plano.md");
    await Bun.sleep(0);
    expect(calls.filter((c) => c.cap === "agent.openNote").map((c) => c.args)).toEqual([{ path: null }, { path: "Plano.md" }]);
  });

  test("a lista, o fechar e o evento", async () => {
    const { api, calls, listeners } = fake();
    expect((await api.opened!.list()).map((i) => i.name)).toEqual(["Leia-me"]);
    expect(await api.opened!.close("a")).toBe(true);
    expect(calls.map((c) => c.cap)).toEqual(["opened.list", "opened.close"]);
    expect(calls[1]!.args).toEqual({ id: "a" });
    const seen: unknown[] = [];
    api.opened!.onChanged((items) => seen.push(items));
    listeners.get("opened.changed")!({ items: [] });
    listeners.get("opened.changed")!(undefined);
    expect(seen).toEqual([[], []]);
    // Um engine sem as opened.* não tem a lista.
    expect(fake(["notes.list"]).api.opened).toBeUndefined();
  });
});
