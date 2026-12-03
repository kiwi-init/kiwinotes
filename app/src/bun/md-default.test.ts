// "Abrir .md no Kiwi Notes" (spec #1141 B, T1338) contra o macOS falso: nenhum teste carrega a dylib nem muda o app
// padrão do Mac.

import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { FAKE_EDITOR, FAKE_KIWI, FAKE_TEXTEDIT, fakeMdSystem, MD_DEFAULT_FILE, mdDefault, mdViewOf, NO_MD_SYSTEM, parseFakeMdSystem, SYSTEM_TEXT_EDITOR } from "./md-default.ts";
import { tempDir } from "../../test/tmp.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
function tmp(): string {
  const d = tempDir("kn-md-default-");
  dirs.push(d);
  return d;
}
const saved = (dir: string) => JSON.parse(readFileSync(path.join(dir, MD_DEFAULT_FILE), "utf8")) as { previous: string | null };

describe("o app padrão de Markdown", () => {
  test("ligar guarda o app de antes e faz do Kiwi o padrão; desligar devolve o de antes", () => {
    const dir = tmp();
    const sets: string[] = [];
    const sys = fakeMdSystem({ onSet: (id) => sets.push(id) });
    const md = mdDefault(sys, dir);
    expect(md.view()).toEqual({ state: "off", current: FAKE_EDITOR.name });
    expect(md.set(true)).toEqual({ state: "on", current: null });
    expect(saved(dir)).toEqual({ previous: FAKE_EDITOR.id });
    expect(md.set(false)).toEqual({ state: "off", current: FAKE_EDITOR.name });
    expect(sets).toEqual([FAKE_KIWI.id, FAKE_EDITOR.id]);
    expect(saved(dir)).toEqual({ previous: null });
  });

  test("o app de antes sumiu do Mac: desligar devolve o TextEdit", () => {
    const dir = tmp();
    const sys = fakeMdSystem();
    const md = mdDefault(sys, dir);
    md.set(true);
    sys.uninstall(FAKE_EDITOR.id);
    expect(md.set(false)).toEqual({ state: "off", current: FAKE_TEXTEDIT.name });
    expect(sys.current()?.id).toBe(SYSTEM_TEXT_EDITOR);
  });

  test("sem app de antes (nenhum abria .md), ou com o arquivo estragado: desligar devolve o TextEdit", () => {
    const dir = tmp();
    const sys = fakeMdSystem({ current: null });
    const md = mdDefault(sys, dir);
    expect(md.view()).toEqual({ state: "off", current: null });
    md.set(true);
    expect(saved(dir)).toEqual({ previous: null });
    expect(md.set(false).current).toBe(FAKE_TEXTEDIT.name);

    md.set(true);
    writeFileSync(path.join(dir, MD_DEFAULT_FILE), "não é json");
    expect(md.set(false).current).toBe(FAKE_TEXTEDIT.name);
    md.set(true);
    writeFileSync(path.join(dir, MD_DEFAULT_FILE), JSON.stringify({ previous: "../../fora" }));
    expect(md.set(false).current).toBe(FAKE_TEXTEDIT.name);
  });

  test("a troca pelo Finder: o estado acompanha, e desligar depois dela não mexe em nada", () => {
    const dir = tmp();
    const sets: string[] = [];
    const sys = fakeMdSystem({ onSet: (id) => sets.push(id) });
    const md = mdDefault(sys, dir);
    md.set(true);
    sys.finder({ id: "com.exemplo.outro", name: "Outro Exemplo" });
    expect(md.view()).toEqual({ state: "off", current: "Outro Exemplo" });
    expect(md.set(false)).toEqual({ state: "off", current: "Outro Exemplo" });
    expect(sets).toEqual([FAKE_KIWI.id]);
    // E o contrário: a pessoa escolheu o Kiwi pelo Finder; o botão mostra ligado, e desligar devolve o TextEdit (o
    // Kiwi não sabe quem era antes).
    sys.finder(FAKE_KIWI);
    rmSync(path.join(dir, MD_DEFAULT_FILE));
    expect(md.view()).toEqual({ state: "on", current: null });
    expect(md.set(false).current).toBe(FAKE_TEXTEDIT.name);
  });

  test("ligar duas vezes não troca o app de antes pelo próprio Kiwi", () => {
    const dir = tmp();
    const sets: string[] = [];
    const md = mdDefault(fakeMdSystem({ onSet: (id) => sets.push(id) }), dir);
    md.set(true);
    expect(md.set(true)).toEqual({ state: "on", current: null });
    expect(saved(dir)).toEqual({ previous: FAKE_EDITOR.id });
    expect(sets).toEqual([FAKE_KIWI.id]);
  });

  test("uma troca pela metade (o Kiwi abre o .md, outro abre o .markdown): ligar não guarda o próprio Kiwi como o de antes", () => {
    const dir = tmp();
    const sets: string[] = [];
    const half = {
      status: () => ({ available: true, isDefault: false, selfId: FAKE_KIWI.id, currentId: FAKE_KIWI.id, currentName: FAKE_KIWI.name }),
      setDefault: (id: string) => (sets.push(id), true),
      exists: () => true,
    };
    mdDefault(half, dir).set(true);
    expect(saved(dir)).toEqual({ previous: null });
    expect(sets).toEqual([FAKE_KIWI.id]);
  });

  test("o build de dev (D4) e fora do app: unavailable, e nada muda", () => {
    const dir = tmp();
    const sets: string[] = [];
    const md = mdDefault(fakeMdSystem({ available: false, onSet: (id) => sets.push(id) }), dir);
    expect(md.view()).toEqual({ state: "unavailable", current: FAKE_EDITOR.name });
    expect(md.set(true).state).toBe("unavailable");
    expect(md.set(false).state).toBe("unavailable");
    expect(sets).toEqual([]);
    expect(existsSync(path.join(dir, MD_DEFAULT_FILE))).toBe(false);
    expect(mdDefault(NO_MD_SYSTEM, dir).set(true)).toEqual({ state: "unavailable", current: null });
  });

  test("o macOS recusou: lança, e o estado segue o do macOS", () => {
    const dir = tmp();
    const md = mdDefault(fakeMdSystem({ fail: true }), dir);
    expect(() => md.set(true)).toThrow(/refused/);
    expect(md.view()).toEqual({ state: "off", current: FAKE_EDITOR.name });
    const on = mdDefault(fakeMdSystem({ current: FAKE_KIWI, fail: true }), tmp());
    expect(() => on.set(false)).toThrow(/refused/);
    expect(on.view().state).toBe("on");
  });

  test("mdViewOf: o nome de quem abre só quando não é o Kiwi", () => {
    const base = { selfId: FAKE_KIWI.id, currentId: FAKE_EDITOR.id, currentName: FAKE_EDITOR.name };
    expect(mdViewOf({ ...base, available: true, isDefault: false })).toEqual({ state: "off", current: FAKE_EDITOR.name });
    expect(mdViewOf({ ...base, available: true, isDefault: true })).toEqual({ state: "on", current: null });
    expect(mdViewOf({ ...base, available: false, isDefault: true })).toEqual({ state: "unavailable", current: FAKE_EDITOR.name });
  });

  test("o KIWI_FAKE_MD_DEFAULT do headless: os quatro estados, e o resto lança", () => {
    const dir = tmp();
    expect(mdDefault(parseFakeMdSystem("off"), dir).view().state).toBe("off");
    expect(mdDefault(parseFakeMdSystem("on"), dir).view().state).toBe("on");
    expect(mdDefault(parseFakeMdSystem("unavailable"), dir).view().state).toBe("unavailable");
    expect(() => mdDefault(parseFakeMdSystem("fail"), dir).set(true)).toThrow();
    expect(() => parseFakeMdSystem("ligado")).toThrow(/KIWI_FAKE_MD_DEFAULT/);
  });
});
