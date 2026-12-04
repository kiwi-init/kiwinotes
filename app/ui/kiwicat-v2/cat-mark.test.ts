// Spec #70 D2 (T997): a marca de balão não visto só acende com o Kiwi sem emote no alto da cabeça. A regra sai do que o
// gato desenha: o `CatMotion` resolve o emote do estado, o `hasEmote` diz se há desenho, e o gato publica isso no
// `data-emote-shown`, que o CSS do Hub e do overlay leem.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

import { catLook, type CatState } from "../hub/cat-state";
import { CAT_CONFIG } from "./cat-config";
import { CatMotion, seededRandom } from "./cat-motion";
import { emoteSvg, hasEmote } from "./cat-emotes";

/** O emote que o gato desenha num estado de hoje, pelo caminho de verdade: `catLook` → `CatMotion.step`. */
function drawn(state: CatState | "dormindo", limit = false) {
  const look = catLook(state, limit);
  const m = new CatMotion(look.estado, seededRandom(7));
  return m.step(0.016, { state: look.estado, emote: look.emote, audio: 0 }).emote;
}

describe("a marca só sem emote na cabeça (spec #70 D2, T997)", () => {
  test("só o repouso fica sem emote: pensando, fazendo algo, ouvindo, terminou, dormindo, acordou e o erro têm", () => {
    const states: (CatState | "dormindo")[] = ["repouso", "acordou", "ouvindo", "thinking", "agindo", "pronto", "erro", "dormindo"];
    const shown = Object.fromEntries(states.map((s) => [s, hasEmote(drawn(s))]));
    expect(shown).toEqual({
      repouso: false,
      acordou: true,
      ouvindo: true,
      thinking: true,
      agindo: true,
      pronto: true,
      erro: true,
      dormindo: true,
    });
    // O erro de limite de uso troca a nuvem pelo rabisco, e também é emote.
    expect(hasEmote(drawn("erro", true))).toBe(true);
  });

  test("hasEmote é o mesmo que o desenho: há SVG ⇔ há emote; com os emotes desligados, nenhum", () => {
    for (const e of ["repouso", "ouvindo", "pensando", "respondendo", "dormindo", "alerta", "confuso", "cansado", "feliz", "limite"] as const) {
      expect(hasEmote(e)).toBe(emoteSvg(e, false) !== "");
      expect(hasEmote(e, false)).toBe(false);
    }
    expect(CAT_CONFIG.showComicEmotes).toBe(true);
  });

  test("o CSS do Hub e do overlay só acende a marca sem o data-emote-shown", () => {
    const ui = path.join(import.meta.dir, "..");
    const hub = readFileSync(path.join(ui, "hub", "hub.css"), "utf8");
    const overlay = readFileSync(path.join(ui, "catoverlay", "index.html"), "utf8");
    const lit = (css: string, mark: string) => css.split("\n").filter((l) => l.includes(mark) && l.includes("opacity: 1"));
    expect(lit(hub, ".kn-kiwicat-mark")).toEqual([
      '.kn-hub[data-bubble-unseen="true"]:not(:has(> .kn-kiwicat[data-emote-shown="true"])) > .kn-kiwicat-mark { opacity: 1; transform: none; }',
    ]);
    expect(lit(overlay, "#cat-mark").map((l) => l.trim())).toEqual([
      'body[data-unseen="true"]:not([data-cat-hover="true"]) #cat:not(:has(#root[data-emote-shown="true"])) #cat-mark { opacity: 1; transform: none; }',
    ]);
  });
});
