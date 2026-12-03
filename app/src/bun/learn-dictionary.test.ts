// L26: a correção depois de colar vira pergunta no cartão, no arquivo de verdade (o DictionaryStore numa pasta temporária).

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";

import { DictionaryStore, type DictionaryTerm } from "../store/dictionary.ts";
import { CorrectionOffers, declinedFile, learnFromService, type SendAsk, type SendOffer } from "./learn-dictionary.ts";
import { tempDir } from "../../test/tmp.ts";

let dir = "";
beforeEach(() => {
  dir = tempDir("kn-learn-");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const cilo = { pasted: "mandei para o Cilo ontem.", edited: "mandei para o SILO ontem.", app: "com.tinyspeck.slackmacgap" };

function setup(shown = true) {
  const store = new DictionaryStore(dir);
  const sent: { from: string; to: string }[] = [];
  const learned: DictionaryTerm[][] = [];
  const send: SendOffer = async (c) => {
    sent.push({ from: c.from, to: c.to });
    return { ok: shown };
  };
  const offers = new CorrectionOffers(store, send, async (terms) => void learned.push(terms));
  return { store, sent, learned, offers };
}

describe("CorrectionOffers", () => {
  test("a 1ª correção já vira pergunta, e Adicionar grava e avisa o STT", async () => {
    const { store, sent, learned, offers } = setup();
    expect(await offers.edited(cilo)).toBe(true);
    expect(sent).toEqual([{ from: "Cilo", to: "SILO" }]);
    expect(await store.load()).toEqual([]);
    expect(await offers.answered({ from: "Cilo", to: "SILO", answer: "add" })).toBe("learned");
    expect(await store.load()).toEqual([{ term: "SILO", aliases: ["Cilo"] }]);
    expect(learned).toEqual([[{ term: "SILO", aliases: ["Cilo"] }]]);
    // Com o termo no dicionário, a mesma correção não pergunta de novo.
    expect(await offers.edited(cilo)).toBe(false);
    expect(sent.length).toBe(1);
  });

  test("Agora não: nada grava, e a mesma troca nunca mais é oferecida, nem com outra maiúscula", async () => {
    const { store, sent, offers } = setup();
    await offers.edited(cilo);
    expect(await offers.answered({ from: "Cilo", to: "SILO", answer: "notNow" })).toBe("declined");
    expect(await store.load()).toEqual([]);
    expect(await offers.edited({ pasted: "o cilo caiu", edited: "o SILO caiu" })).toBe(false);
    expect(sent.length).toBe(1);
    expect(JSON.parse(readFileSync(declinedFile(store), "utf8")).version).toBe(2);
  });

  test("sem resposta (expired), nada grava e a troca pode ser oferecida de novo", async () => {
    const { store, sent, offers } = setup();
    await offers.edited(cilo);
    expect(await offers.answered({ from: "Cilo", to: "SILO", answer: "expired" })).toBe("expired");
    expect(await store.load()).toEqual([]);
    expect(await offers.edited(cilo)).toBe(true);
    expect(sent.length).toBe(2);
  });

  test("só vale a resposta da troca que está no cartão", async () => {
    const { store, offers } = setup();
    await offers.edited(cilo);
    expect(await offers.answered({ from: "cube control", to: "kubectl", answer: "add" })).toBeNull();
    expect(await offers.answered({ from: "Cilo", to: "SILO", answer: "add" })).toBe("learned");
    expect(await offers.answered({ from: "Cilo", to: "SILO", answer: "add" })).toBeNull();
    expect(await store.load()).toEqual([{ term: "SILO", aliases: ["Cilo"] }]);
  });

  test("reescrever não pergunta, e num terminal nada pergunta", async () => {
    const { sent, offers } = setup();
    expect(await offers.edited({ pasted: "a reunião é amanhã", edited: "a reunião é hoje" })).toBe(false);
    expect(await offers.edited({ pasted: "rode o cube control", edited: "rode o kubectl", app: "com.apple.Terminal" })).toBe(false);
    expect(sent).toEqual([]);
  });

  test("um helper que não mostra o cartão (antigo, ou sem tela) não deixa oferta de pé", async () => {
    const { store, offers } = setup(false);
    expect(await offers.edited(cilo)).toBe(false);
    expect(await offers.answered({ from: "Cilo", to: "SILO", answer: "add" })).toBeNull();
    expect(await store.load()).toEqual([]);
  });

  test("o arquivo das candidatas da L23 (versão 1) não vira recusa", async () => {
    const { store, offers } = setup();
    writeFileSync(declinedFile(store), JSON.stringify({ version: 1, candidates: { "cilo→SILO": { count: 1, at: "2026-11-06T00:00:00.000Z" } } }));
    expect(await offers.edited(cilo)).toBe(true);
  });

  // Issue #1: por que não perguntou, para o log, sem o texto.
  test("lastRefusal diz o motivo da última correção que não virou cartão", async () => {
    const { offers } = setup();
    expect(await offers.edited({ ...cilo, app: "com.apple.Terminal" })).toBe(false);
    expect(offers.lastRefusal).toBe("literal");
    expect(await offers.edited({ pasted: "mas eu fui", edited: "mais eu fui" })).toBe(false);
    expect(offers.lastRefusal).toBe("common");
    expect(await offers.edited(cilo)).toBe(true);
    expect(offers.lastRefusal).toBeNull();
    expect(await offers.answered({ from: "Cilo", to: "SILO", answer: "add" })).toBe("learned");
    expect(await offers.edited(cilo)).toBe(false);
    expect(offers.lastRefusal).toBe("in_dictionary");
  });

  test("lastRefusal: recusada antes, ou o cartão não apareceu", async () => {
    const a = setup();
    await a.offers.edited(cilo);
    await a.offers.answered({ from: "Cilo", to: "SILO", answer: "notNow" });
    expect(await a.offers.edited(cilo)).toBe(false);
    expect(a.offers.lastRefusal).toBe("declined");
    // A mesma pasta: outra troca, que ninguém recusou.
    const b = setup(false);
    expect(await b.offers.edited({ pasted: "o cluster de cubernetes caiu", edited: "o cluster de Kubernetes caiu" })).toBe(false);
    expect(b.offers.lastRefusal).toBe("card");
  });

  // Issue #1: o trecho que o helper manda depois da correção num campo como o das Notas do macOS (o mesmo texto do
  // NotesLikeFieldTests.swift, com o espaço que o Kiwi pôs na frente), e o cartão sobe.
  const notes = { pasted: " o relatório foi para o clio.", edited: " o relatório foi para o Klio.", app: "com.apple.Notes" };

  test("issue #1: a correção nas Notas do macOS vira cartão", async () => {
    const { sent, offers } = setup();
    expect(await offers.edited(notes)).toBe(true);
    expect(sent).toEqual([{ from: "clio", to: "Klio" }]);
    expect(offers.lastRefusal).toBeNull();
  });

  test("issue #1: com o termo já no dicionário, sem esse alias, o cartão sobe e Adicionar põe o alias", async () => {
    const { store, sent, offers } = setup();
    await store.save([{ term: "Klio", aliases: ["cleo"] }]);
    expect(await offers.edited(notes)).toBe(true);
    expect(sent).toEqual([{ from: "clio", to: "Klio" }]);
    expect(await offers.answered({ from: "clio", to: "Klio", answer: "add" })).toBe("learned");
    expect(await store.load()).toEqual([{ term: "Klio", aliases: ["cleo", "clio"] }]);
  });
  test("spec #71: a palavra pela metade, de uma pausa no meio da correção, é recusada; a inteira, que vem depois, vira o cartão", async () => {
    const { sent, offers } = setup();
    // O caso do teste da 2026.12.1: o helper relata cada versão que assenta, e a 1ª pode ser o meio da palavra.
    expect(await offers.edited({ ...notes, edited: " o relatório foi para o Kl." })).toBe(false);
    expect(offers.lastRefusal).toBe("different");
    expect(await offers.edited({ ...notes, edited: " o relatório foi para o ." })).toBe(false);
    expect(offers.lastRefusal).toBe("words");
    expect(await offers.edited(notes)).toBe(true);
    expect(sent).toEqual([{ from: "clio", to: "Klio" }]);
  });

  test("spec #71: uma segunda correção da mesma palavra troca o cartão, e só a resposta dela vale", async () => {
    const { store, sent, offers } = setup();
    expect(await offers.edited(notes)).toBe(true);
    expect(await offers.edited({ ...notes, edited: " o relatório foi para o KLIO." })).toBe(true);
    expect(sent).toEqual([{ from: "clio", to: "Klio" }, { from: "clio", to: "KLIO" }]);
    expect(await offers.answered({ from: "clio", to: "Klio", answer: "add" })).toBeNull();
    expect(await offers.answered({ from: "clio", to: "KLIO", answer: "add" })).toBe("learned");
    expect(await store.load()).toEqual([{ term: "KLIO", aliases: ["clio"] }]);
  });
});

describe("learnFromService (spec #71 B, T601)", () => {
  function service(reply: Awaited<ReturnType<SendAsk>> | Error) {
    const store = new DictionaryStore(dir);
    const asked: string[] = [];
    const learned: DictionaryTerm[][] = [];
    const send: SendAsk = async (c) => {
      asked.push(c.word);
      if (reply instanceof Error) throw reply;
      return reply;
    };
    return { store, asked, learned, run: (word: string) => learnFromService(word, send, store, async (t) => void learned.push(t)) };
  }

  test("Adicionar grava a seleção como alias da certa e devolve a certa", async () => {
    const s = service({ ok: true, data: { answer: "add", to: "SILO" } });
    expect(await s.run("Cilo")).toBe("SILO");
    expect(s.asked).toEqual(["Cilo"]);
    expect(await s.store.load()).toEqual([{ term: "SILO", aliases: ["Cilo"] }]);
    expect(s.learned).toEqual([[{ term: "SILO", aliases: ["Cilo"] }]]);
  });

  test("a mesma grafia entra só como termo, e a seleção volta igual", async () => {
    const s = service({ ok: true, data: { answer: "add", to: "Kubo" } });
    expect(await s.run("Kubo")).toBe("Kubo");
    expect(await s.store.load()).toEqual([{ term: "Kubo", aliases: [] }]);
  });

  test("já no dicionário: devolve a certa sem gravar de novo", async () => {
    const s = service({ ok: true, data: { answer: "add", to: "SILO" } });
    await s.store.save([{ term: "SILO", aliases: ["Cilo"] }]);
    expect(await s.run("Cilo")).toBe("SILO");
    expect(s.learned).toEqual([]);
  });

  for (const [name, reply] of [
    ["Agora não", { ok: true, data: { answer: "notNow" } }],
    ["o tempo acabou", { ok: true, data: { answer: "expired" } }],
    ["o helper recusou", { ok: false }],
    ["o helper não respondeu", undefined],
    ["o helper caiu", new Error("sidecar_closed")],
  ] as const) {
    test(`${name}: nada grava, e a seleção volta intacta`, async () => {
      const s = service(reply as Awaited<ReturnType<SendAsk>> | Error);
      expect(await s.run("Cilo")).toBeNull();
      expect(await s.store.load()).toEqual([]);
      expect(s.learned).toEqual([]);
    });
  }
});
