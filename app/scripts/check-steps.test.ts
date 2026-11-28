// O filtro de passos dos roteiros de tela (T35326): o ONLY com as dependências, o LANG_ONLY e o tempo de cada passo.
import { describe, expect, test } from "bun:test";
import { expandOnly, langsOf, type StepSpec, Steps } from "./check-steps";

const SPECS: StepSpec[] = [
  { id: "1", what: "a aba" },
  { id: "3a", what: "lado a lado" },
  { id: "4a", what: "arrastar" },
  { id: "4c", what: "esticar 24 h", needs: ["4a"] },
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

  test("o passo que precisa de outra língua fica de fora, dito na saída", () => {
    const s = new Steps(SPECS, ["pt", "en"], { ONLY: "4c", LANG_ONLY: "en" });
    expect(s.run("4c", "en") && s.after("4c", "en", "pt")).toBe(false);
    expect(s.report()).toContain("en 4c: pulado, precisa do 4c do pt na mesma execução");
  });

  test("o tempo de cada passo: da largada até o próximo passo ou o fim", () => {
    let t = 0;
    const s = new Steps(SPECS, ["pt", "en"], {}, () => t);
    s.run("1", "pt", { always: true });
    t = 1500;
    s.run("3a", "pt");
    t = 4000;
    s.run("4e", "pt");
    t = 4200;
    s.end();
    // Um passo de fora não conta tempo nem fecha a volta de ninguém.
    t = 9000;
    expect(new Steps(SPECS, ["pt"], { ONLY: "3a" }, () => t).run("4e", "pt")).toBe(false);
    expect(s.report()).toEqual([
      "tempo  pt    1      1.5 s",
      "tempo  pt    3a     2.5 s",
      "tempo  pt    4e     0.2 s",
      "tempo  total        4.2 s",
    ]);
  });
});
