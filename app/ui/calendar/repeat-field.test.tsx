// O campo da repetição do "+ Novo" (spec #34706, T34775): a regra montada vira a forma curta do contrato, o que
// falta segura o Criar, e o "Personalizar…" mostra o que a regra diz. Sem relógio.

import { afterEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { setAppLocale } from "../src/i18n.ts";
import { createOf, NewItem } from "./NewItem.tsx";
import { followDay, modeOf, RepeatField, repeatOfForm, resync, ruleFor, stateOf } from "./RepeatField.tsx";

afterEach(() => setAppLocale({ setting: "auto", locale: "pt", system: "pt" }));

describe("o campo da repetição", () => {
  test("a regra montada: forma curta, a pronta quando é uma, os limites, e o 'até' sem dia segura", () => {
    const w = { every: 1, unit: "w" as const, days: [] as number[], until: null, count: null };
    expect(repeatOfForm(w, "never", "", 10)).toBe("weekly");
    expect(repeatOfForm({ ...w, days: [1, 2, 3, 4, 5] }, "never", "", 10)).toBe("weekdays");
    expect(repeatOfForm({ ...w, every: 2, days: [3, 1] }, "count", "", 10)).toBe("2w:mo,we/10x");
    expect(repeatOfForm({ ...w, unit: "m", days: [1] }, "until", "2027-06-30", 10)).toBe("1m/2027-06-30"); // dia da semana só na semana
    expect(repeatOfForm({ ...w, every: 0 }, "count", "", 5000)).toBe("1w/999x");
    expect(repeatOfForm({ ...w, every: 250, unit: "d" }, "never", "", 1)).toBe("99d");
    expect(repeatOfForm(w, "until", "", 10)).toBeNull();
  });

  test("o modo e a regra de uma repetição que já existe", () => {
    expect([null, "monthly", "2w:mo,we"].map((r) => modeOf(r as never))).toEqual(["", "monthly", "custom"]);
    expect(ruleFor("2w:mo,we/10x")).toEqual({ every: 2, unit: "w", days: [1, 3], until: null, count: 10 });
    expect(ruleFor(null)).toEqual({ every: 1, unit: "w", days: [], until: null, count: null });
  });

  test("o Personalizar… aberto: a cada N, os dias marcados, o fim e o que a regra diz, em pt e en", () => {
    const pt = renderToStaticMarkup(<RepeatField value="2w:mo,we/10x" day="2026-12-07" onChange={() => {}} />);
    expect(pt).toContain('value="custom" selected=""');
    expect(pt).toContain('max="99" name="every" value="2"');
    expect(pt.match(/aria-pressed="true"/g)).toHaveLength(2);
    expect(pt).toContain('data-weekday="1" aria-pressed="true"');
    expect(pt).toContain('name="ends" checked="" value="count"');
    expect(pt).toContain("a cada 2 semanas, seg e qua, 10 vezes");
    setAppLocale({ setting: "en", locale: "en", system: "en" });
    const en = renderToStaticMarkup(<RepeatField value="2w:mo,we/10x" day="2026-12-07" onChange={() => {}} />);
    expect(en).toContain("every 2 weeks, Mon and Wed, 10 times");
  });

  test("o + Novo pergunta a repetição, com as prontas e o Personalizar…", () => {
    const html = renderToStaticMarkup(<NewItem day="2026-12-07" projects={["Projeto X"]} onCancel={() => {}} onCreate={() => {}} />);
    expect(html).toContain('name="repeat"');
    for (const v of ["", "daily", "weekly", "monthly", "yearly", "weekdays", "custom"]) expect(html).toContain(`<option value="${v}"`);
  });

  test("o Criar manda a repetição; a Nota e o 'não repete' vão sem ela", () => {
    const f = { kind: "task" as const, title: " Aula de violão ", project: "", date: "2026-12-07", time: "18:00", end: "", notify: "none" as const, repeat: "2w:mo,we/10x" as const };
    expect(createOf(f)).toEqual({ kind: "task", title: "Aula de violão", project: null, start: "2026-12-07T18:00", end: null, allDay: false, notify: "none", repeat: "2w:mo,we/10x" });
    expect(createOf({ ...f, kind: "note" })).not.toHaveProperty("repeat");
    expect(createOf({ ...f, repeat: null })).not.toHaveProperty("repeat");
  });
});

describe("o campo da repetição: o dia do começo e o valor que muda por fora (revisão #35473)", () => {
  // 2026-12-01 é uma terça.
  test("na semana, o Personalizar… abre com o dia do começo marcado; só ele marcado é a 'toda semana'", () => {
    expect(stateOf("weekly", "2026-12-01").rule.days).toEqual([2]);
    expect(stateOf(null, "2026-12-01")).toMatchObject({ mode: "", rule: { unit: "w", days: [2] }, ends: "never" });
    expect(stateOf("2w:mo,we/10x", "2026-12-01")).toMatchObject({ mode: "custom", rule: { every: 2, days: [1, 3] }, ends: "count", count: 10 });
    expect(stateOf("monthly", "2026-12-01").rule).toMatchObject({ unit: "m", days: [] });
    const w = { every: 1, unit: "w" as const, days: [2], until: null, count: null };
    expect(repeatOfForm(w, "never", "", 10, "2026-12-01")).toBe("weekly");
    expect(repeatOfForm({ ...w, every: 2 }, "count", "", 5, "2026-12-01")).toBe("2w/5x");
    expect(repeatOfForm({ ...w, days: [2, 3] }, "never", "", 10, "2026-12-01")).toBe("1w:tu,we");
    // Outro dia que não o do começo fica escrito.
    expect(repeatOfForm({ ...w, days: [3] }, "never", "", 10, "2026-12-01")).toBe("1w:we");
    const html = renderToStaticMarkup(<RepeatField value="2w:mo,we" day="2026-12-07" onChange={() => {}} />);
    expect(html).toContain('data-weekday="1" aria-pressed="true"');
  });

  test("o valor que o campo mandou não o refaz; o que veio de fora (a série andou um dia) refaz", () => {
    const memo = { seen: "1w:mo,we" as const, sent: [] };
    // De fora: o ⌥ + → andou a série, e o main girou seg/qua para ter/qui.
    const fora = resync(memo, "1w:tu,th", "2026-12-08");
    expect(fora.state).toMatchObject({ mode: "custom", rule: { days: [2, 4] } });
    expect(fora.memo).toEqual({ seen: "1w:tu,th", sent: [] });
    // O campo mandou "3m" e logo "3d": a volta do "3m" não o refaz, e a do "3d" limpa a fila.
    const meio = resync({ seen: "monthly", sent: ["3m", "3d"] }, "3m", "2026-12-01");
    expect(meio).toEqual({ memo: { seen: "3m", sent: ["3d"] }, state: null });
    expect(resync(meio.memo, "3d", "2026-12-01")).toEqual({ memo: { seen: "3d", sent: [] }, state: null });
    // O "Personalizar…" com algo faltando (undefined, o + Novo) não refaz nada.
    expect(resync(memo, undefined, "2026-12-01").state).toBeNull();
  });
});

describe("o dia marcado segue o Dia novo (T35521, #35519)", () => {
  // 2026-12-05 é um sábado; 2026-12-07, uma segunda.
  const w = { every: 1, unit: "w" as const, days: [6], until: null, count: null };
  test("só o dia do começo marcado: passa para o dia da semana do começo novo, e a regra gravada é a mesma", () => {
    const moved = followDay(w, "2026-12-05", "2026-12-07");
    expect(moved?.days).toEqual([1]);
    expect(repeatOfForm(moved!, "never", "", 10, "2026-12-07")).toBe("weekly");
    // Sem o ajuste, a tela mostraria o sábado e gravaria "toda semana", que no item de segunda são as segundas.
    expect(repeatOfForm(w, "never", "", 10, "2026-12-05")).toBe("weekly");
  });
  test("os dias que a pessoa escolheu ficam, e fora da semana nada muda", () => {
    expect(followDay({ ...w, days: [6, 3] }, "2026-12-05", "2026-12-07")).toBeNull();
    expect(followDay({ ...w, days: [3] }, "2026-12-05", "2026-12-07")).toBeNull();
    expect(followDay({ ...w, unit: "m", days: [] }, "2026-12-05", "2026-12-07")).toBeNull();
    expect(followDay(w, "2026-12-05", "2026-12-05")).toBeNull();
    // Outro sábado: o mesmo dia da semana, nada a trocar.
    expect(followDay(w, "2026-12-05", "2026-12-12")).toBeNull();
  });
});
