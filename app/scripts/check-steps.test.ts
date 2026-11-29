// O filtro de passos dos roteiros de tela (T35326): o ONLY com as dependências, o LANG_ONLY e o tempo de cada passo.
import { describe, expect, test } from "bun:test";
import { expandOnly, langsOf, type StepSpec, Steps } from "./check-steps";

const SPECS: StepSpec[] = [
  { id: "1", what: "a aba" },
  { id: "3a", what: "lado a lado" },
  { id: "4a", what: "arrastar", langs: ["pt"] },
  { id: "4c", what: "esticar até a manhã seguinte", needs: ["4a"] },
  { id: "4e", what: "as Ligações" },
];

describe("o filtro de passos (T35326)", () => {
  test("sem ONLY, todos; com ONLY, os pedidos e o que eles precisam", () => {
    expect(expandOnly(SPECS, undefined)).toBeNull();
    expect(expandOnly(SPECS, " ")).toBeNull();
    expect([...expandOnly(SPECS, "3a,4e")!]).toEqual(["3a", "4e"]);
    expect([...expandOnly(SPECS, "4c")!].sort()).toEqual(["4a", "4c"]);
    expect([...expandOnly(SPECS, " 4e , 3a ")!].sort()).toEqual(["3a", "4e"]);
  });

  test("um passo que não existe é erro, com a lista dos que existem", () => {
    expect(() => expandOnly(SPECS, "3a,9z")).toThrow(/passo desconhecido 9z\. Os passos: 1, 3a, 4a, 4c, 4e/);
  });

  test("LANG_ONLY escolhe uma língua; uma que não existe é erro", () => {
    expect(langsOf(["pt", "en"], undefined)).toEqual(["pt", "en"]);
    expect(langsOf(["pt", "en"], "en")).toEqual(["en"]);
    expect(() => langsOf(["pt", "en"], "es")).toThrow(/LANG_ONLY/);
  });

  test("run: só os passos do ONLY; o preparo (always) roda sempre", () => {
    const s = new Steps(SPECS, ["pt", "en"], { ONLY: "4c", LANG_ONLY: "pt" });
    expect(s.langs).toEqual(["pt"]);
    expect(s.run("1", "pt", { always: true })).toBe(true);
    expect(s.run("3a", "pt")).toBe(false);
    expect(s.run("4a", "pt")).toBe(true);
    expect(s.run("4c", "pt")).toBe(true);
    expect(s.run("4e", "pt")).toBe(false);
    expect(s.ran("4c", "pt")).toBe(true);
    expect(s.ran("3a", "pt")).toBe(false);
    // Um passo sem cadastro é erro do roteiro, não um "pula".
    expect(() => s.run("8", "pt")).toThrow(/sem cadastro/);
  });

  test("o passo que precisa de outra língua fica de fora, dito na saída e sem linha de tempo", () => {
    const s = new Steps(SPECS, ["pt", "en"], { ONLY: "4e", LANG_ONLY: "en" });
    expect(s.run("4e", "en", { after: "pt" })).toBe(false);
    const out = s.report();
    expect(out).toContain("en 4e: pulado, precisa do 4e do pt na mesma execução");
    expect(out.filter((l) => /^tempo +en +4e/.test(l))).toEqual([]);
    // Com o do pt antes, na mesma execução, ele roda.
    const both = new Steps(SPECS, ["pt", "en"], { ONLY: "4e" });
    expect(both.run("4e", "pt")).toBe(true);
    expect(both.run("4e", "en", { after: "pt" })).toBe(true);
  });

  test("um passo de uma língua só, pedido com o LANG_ONLY da outra, é erro com o motivo", () => {
    // O 4c puxa o 4a, que só existe em pt.
    expect(() => new Steps(SPECS, ["pt", "en"], { ONLY: "4a", LANG_ONLY: "en" })).toThrow(/o 4a só roda em pt/);
    expect(() => new Steps(SPECS, ["pt", "en"], { ONLY: "4c", LANG_ONLY: "en" })).toThrow(/o 4a só roda em pt/);
    expect(() => new Steps(SPECS, ["pt", "en"], { ONLY: "4a", LANG_ONLY: "pt" })).not.toThrow();
    expect(() => new Steps(SPECS, ["pt", "en"], { ONLY: "4a" })).not.toThrow();
  });

  test("o tempo de cada passo: da largada até o próximo passo ou o fim, e o preparo à parte", () => {
    let t = 300;
    const s = new Steps(SPECS, ["pt", "en"], {}, () => t);
    s.phase("cli start");
    t = 2300;
    s.phase("janela", "pt");
    t = 2800;
    s.run("1", "pt", { always: true });
    t = 4300;
    s.run("3a", "pt");
    t = 6800;
    s.run("4e", "pt");
    t = 7000;
    s.phase("parar");
    t = 7400;
    // Um passo de fora não conta tempo nem fecha a volta de ninguém.
    expect(new Steps(SPECS, ["pt"], { ONLY: "3a" }, () => t).run("4e", "pt")).toBe(false);
    // "passos" soma só os passos; "tudo" é do começo do processo até agora, com o preparo.
    expect(s.report()).toEqual([
      "tempo  —     início      0.3 s",
      "tempo  —     cli start   2.0 s",
      "tempo  pt    janela      0.5 s",
      "tempo  pt    1           1.5 s",
      "tempo  pt    3a          2.5 s",
      "tempo  pt    4e          0.2 s",
      "tempo  —     parar       0.4 s",
      "tempo  passos            4.2 s",
      "tempo  tudo              7.4 s",
    ]);
  });
});
