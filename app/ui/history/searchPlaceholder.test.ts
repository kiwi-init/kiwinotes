// O placeholder da busca do Ditado (#520, T36873): o inteiro só quando cabe; a medida na página está no
// hub-tabs-ui-check (a 400 px, o curto e inteiro; a 1000 px, o inteiro).
import { describe, expect, test } from "bun:test";
import { en } from "../../src/shared/i18n/en.ts";
import { pt } from "../../src/shared/i18n/pt.ts";
import { pickPlaceholder } from "./searchPlaceholder.ts";

describe("pickPlaceholder", () => {
  test("o inteiro quando cabe, também na conta exata", () => {
    expect(pickPlaceholder("Buscar nos ditados", "Buscar", 120, 196)).toBe("Buscar nos ditados");
    expect(pickPlaceholder("Buscar nos ditados", "Buscar", 120, 120)).toBe("Buscar nos ditados");
  });

  test("o curto quando o inteiro sairia cortado", () => {
    expect(pickPlaceholder("Buscar nos ditados", "Buscar", 120.5, 120)).toBe("Buscar");
    expect(pickPlaceholder("Search dictations", "Search", 110, 82)).toBe("Search");
  });

  test("a caixa escondida (0 px) fica com o curto até ser medida de novo", () => {
    expect(pickPlaceholder("Buscar nos ditados", "Buscar", 120, 0)).toBe("Buscar");
  });

  test("o curto é o começo do inteiro, nos dois idiomas", () => {
    for (const c of [pt, en]) {
      const full = c["history.search"] as string;
      const short = c["history.searchShort"] as string;
      expect(short.length).toBeLessThan(full.length);
      expect(full.startsWith(short)).toBe(true);
    }
  });
});
