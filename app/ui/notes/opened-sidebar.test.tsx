// A seção "Abertos pelo Finder" da barra das Notas (spec #1141 A, T1337): a nota do cofre, o avulso de fora dele e o
// aviso do que não abriu, cada um com o × que tira da lista.

import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { Sidebar, type SidebarProps } from "./Sidebar.tsx";
import type { SectionId } from "./sidebarState.ts";
import { buildTree } from "./tree.ts";
import type { OpenedItem } from "./types.ts";

const LOOSE = "//avulso/0123456789abcdef/Leia-me.md";
const opened: OpenedItem[] = [
  { id: "a", kind: "loose", name: "Leia-me", path: LOOSE, where: "~/Documentos/Projeto X" },
  { id: "b", kind: "note", name: "Plano", path: "Trabalho/Plano.md" },
  { id: "c", kind: "problem", name: "sumiu.md", reason: "missing" },
];

const base: SidebarProps = {
  tree: buildTree({ folders: [], notes: [] }),
  open: new Set(),
  current: null,
  selectedFolder: "",
  query: "",
  onQuery: () => {},
  pinned: [],
  recent: [],
  renaming: null,
  onRename: () => {},
  onToggle: () => {},
  onOpen: () => {},
  onSelectFolder: () => {},
  onMenu: () => {},
  onSection: () => {},
  opened,
  onCloseOpened: () => {},
};
const html = (p: Partial<SidebarProps>) => renderToStaticMarkup(<Sidebar {...base} {...p} />);
const count = (s: string, part: string) => s.split(part).length - 1;

describe("Abertos pelo Finder (spec #1141 A)", () => {
  test("a seção vem antes das outras, com uma linha por arquivo, na ordem em que chegaram", () => {
    const out = html({});
    expect(out).toContain('data-section="opened" aria-expanded="true">');
    expect(out).toContain("Abertos pelo Finder");
    expect(out.indexOf('data-section="opened"')).toBeLessThan(out.indexOf('data-section="notes"'));
    expect(count(out, "kn-side-opened")).toBe(3);
    expect(out.indexOf(">Leia-me<")).toBeLessThan(out.indexOf(">Plano<"));
    expect(out.indexOf(">Plano<")).toBeLessThan(out.indexOf(">sumiu.md<"));
  });

  test("o avulso diz que é de fora e onde mora; o aviso diz o motivo; cada um tem o ×", () => {
    const out = html({ current: LOOSE });
    expect(out).toContain('data-kind="loose"');
    expect(out).toContain('title="~/Documentos/Projeto X/Leia-me"');
    expect(out).toContain('aria-current="page"');
    expect(out).toContain(">fora das notas<");
    expect(out).toContain('role="status" title="Não deu para abrir “sumiu.md”: não existe"');
    expect(out).toContain(">não existe<");
    expect(out).toContain('aria-label="Fechar “Leia-me”"');
    expect(out).toContain('aria-label="Fechar “Plano”"');
    expect(out).toContain('aria-label="Fechar “sumiu.md”"');
  });

  test("o do cofre que não é nota diz \"não é nota\", e não \"fora das notas\"", () => {
    const out = html({ opened: [{ id: "d", kind: "loose", name: "Ideias", path: "//avulso/fedcba9876543210/Ideias.md", where: "~/Notas", inVault: true }] });
    expect(out).toContain(">não é nota<");
    expect(out).not.toContain(">fora das notas<");
  });

  test("recolhida mostra só o título; na busca e sem nada aberto, a seção some", () => {
    const shut = html({ collapsed: new Set<SectionId>(["opened"]) });
    expect(shut).toContain('data-section="opened" aria-expanded="false"');
    expect(shut).not.toContain("kn-side-opened");
    expect(html({ query: "plano" })).not.toContain('data-section="opened"');
    expect(html({ opened: [] })).not.toContain('data-section="opened"');
    expect(html({ opened: undefined })).not.toContain('data-section="opened"');
  });

  test("sem quem feche (um engine antigo), sem o ×", () => {
    expect(html({ onCloseOpened: undefined })).not.toContain("kn-side-x");
  });
});
