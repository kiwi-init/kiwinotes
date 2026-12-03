// A ferramenta única (ADR 0013 peça 6, T14563): a `kiwi` e as ações de dentro. Sem agente, sem servidor: só a tradução,
// o erro que ensina, os cartões e a lista constante. O caminho inteiro pelo servidor está em tools.test e write.test.

import { describe, expect, test } from "bun:test";

import { ACOES, acaoLabel, cardsBlock, cardsFor, CARDS_END, instructionCard, KIWI_TOOL_DEF, kiwiCallFor, labelOf, resolveKiwiCall, runKiwiCall, vocab, vocabMensagem } from "./kiwi-tool.ts";
import { KIWI_TOOLS, kiwiTools, type KiwiToolContext } from "./tools.ts";
import { ToolError } from "./tools.ts";

const errOf = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(ToolError);
    return `${(e as ToolError).code}: ${(e as Error).message}`;
  }
  throw new Error("não deu erro");
};

describe("a ferramenta única (T14563)", () => {
  test("cada ação de antes tem um fazer/como, e só um", () => {
    expect(ACOES.map((a) => a.tool).sort()).toEqual(KIWI_TOOLS.map((t) => t.name).sort());
    expect(new Set(ACOES.map(acaoLabel)).size).toBe(ACOES.length);
    for (const f of new Set(ACOES.map((a) => a.fazer))) expect(ACOES.filter((a) => a.fazer === f && a.padrao).length).toBeLessThanOrEqual(1);
  });

  test("a volta: kiwiCallFor e resolveKiwiCall dão a mesma ação com os mesmos argumentos, em todas", () => {
    for (const def of KIWI_TOOLS) {
      const props = Object.keys((def.inputSchema.properties ?? {}) as Record<string, unknown>);
      const args = Object.fromEntries(props.map((k) => [k, `v-${k}`]));
      const call = resolveKiwiCall(kiwiCallFor(def.name, args));
      expect({ tool: call.tool, args: call.args }).toEqual({ tool: def.name, args });
    }
  });

  test("a ação padrão que o alvo levaria a outra leva o como: ler um .canvas é o notes_read, não o files_read (T22217)", () => {
    const quadro = kiwiCallFor("notes_read", { path: "Loja/Feira.canvas" });
    expect(quadro).toEqual({ fazer: "ler", alvo: "Loja/Feira.canvas", opcoes: { como: "nota" } });
    expect(resolveKiwiCall(quadro)).toMatchObject({ tool: "notes_read", args: { path: "Loja/Feira.canvas" } });
    // A nota .md já cai no notes_read: sem o como.
    const nota = kiwiCallFor("notes_read", { path: "Loja/Plano.md" });
    expect(nota).toEqual({ fazer: "ler", alvo: "Loja/Plano.md" });
    expect(resolveKiwiCall(nota)).toMatchObject({ tool: "notes_read", args: { path: "Loja/Plano.md" } });
  });

  test("criar: o alvo é Pasta/Título; um título com barra fica título, nunca vira pasta", () => {
    expect(kiwiCallFor("notes_create", { folder: "Projetos", title: "Ideias", text: "x" })).toEqual({ fazer: "escrever", alvo: "Projetos/Ideias", texto: "x", opcoes: { como: "criar" } });
    expect(resolveKiwiCall({ fazer: "escrever", alvo: "Projetos/Ideias.md", opcoes: { como: "criar" } }).args).toEqual({ folder: "Projetos", title: "Ideias" });
    const fora = resolveKiwiCall(kiwiCallFor("notes_create", { title: "../../fora", text: "x" }));
    expect(fora.args).toEqual({ title: "../../fora", text: "x" });
  });

  test("tolerante: verbo em inglês, nome antigo, sem acento, opção posta fora de opcoes, e o arquivo pela extensão", () => {
    expect(resolveKiwiCall({ fazer: "read", alvo: "A.md" }).tool).toBe("notes_read");
    expect(resolveKiwiCall({ fazer: "notes_outline", alvo: "A.md" }).tool).toBe("notes_outline");
    expect(resolveKiwiCall({ fazer: "ler", alvo: "A.md", opcoes: { como: "Sumário" } }).tool).toBe("notes_outline");
    expect(resolveKiwiCall({ fazer: "ler", alvo: "A.md", secao: "Prazo" }).args).toEqual({ path: "A.md", section: "Prazo" });
    expect(resolveKiwiCall({ fazer: "ler", alvo: "A.md", opcoes: { seção: "Prazo" } }).args).toEqual({ path: "A.md", section: "Prazo" });
    expect(resolveKiwiCall({ fazer: "ler", alvo: "Planilhas/Custos.xlsx" }).tool).toBe("files_read");
    expect(resolveKiwiCall({ fazer: "esquecer", texto: "um fato" }).tool).toBe("memory_forget");
    // O sinônimo que diz o como (revisão #14585): criar nunca cai no acrescentar, listar é a pasta.
    expect(resolveKiwiCall({ fazer: "criar", alvo: "Projetos/Ideia", texto: "oi" })).toMatchObject({ tool: "notes_create", args: { folder: "Projetos", title: "Ideia", text: "oi" } });
    expect(resolveKiwiCall({ fazer: "create", alvo: "Ideia.md", texto: "oi" })).toMatchObject({ tool: "notes_create", args: { title: "Ideia", text: "oi" } });
    expect(resolveKiwiCall({ fazer: "forget", texto: "um fato" }).tool).toBe("memory_forget");
    expect(resolveKiwiCall({ fazer: "listar", alvo: "Projetos" })).toMatchObject({ tool: "notes_list", args: { folder: "Projetos" } });
    // O como dito vale mais que o do sinônimo.
    expect(resolveKiwiCall({ fazer: "criar", alvo: "A.md", texto: "x", opcoes: { como: "acrescentar" } }).tool).toBe("notes_append");
    expect(resolveKiwiCall({ fazer: "achar", alvo: "gatos", opcoes: { como: "texto" } }).args).toEqual({ query: "gatos" });
  });

  test("o erro ensina: diz o que vale", () => {
    expect(errOf(() => resolveKiwiCall({ alvo: "A.md" }))).toBe("E_BAD_ARGS: falta o fazer: um de achar, ler, escrever, propor, lembrar, falar, web");
    expect(errOf(() => resolveKiwiCall({ fazer: "destruir", alvo: "A.md" }))).toContain("use achar, ler, escrever, propor, lembrar");
    expect(errOf(() => resolveKiwiCall({ fazer: "escrever", opcoes: { como: "destruir" } }))).toContain("acrescentar (padrão), trocar, trecho, mover, renomear, juntar, criar");
    expect(errOf(() => resolveKiwiCall({ fazer: "achar", texto: "x", opcoes: { como: "texto", extra: 1 } }))).toBe("E_BAD_ARGS: kiwi achar/texto não tem a opção extra; as opções dela: limite");
    expect(errOf(() => resolveKiwiCall({ fazer: "achar", alvo: "x", opcoes: { como: "reunioes" } }))).toContain("kiwi achar/reunioes não tem alvo");
    expect(errOf(() => resolveKiwiCall("ler"))).toContain("{fazer, alvo, texto, opcoes}");
  });

  test("a lista é uma constante: a mesma definição em qualquer sessão, e bem menor que as 21", () => {
    expect(KIWI_TOOL_DEF.inputSchema.required).toEqual(["fazer"]);
    const antes = JSON.stringify(kiwiTools(true, true, true)).length;
    expect(JSON.stringify(KIWI_TOOL_DEF).length * 4).toBeLessThan(antes);
  });

  test("sem permissão, a ação volta E_NOT_ALLOWED pela ação de dentro, antes de tocar o cofre", async () => {
    const ctx = {} as KiwiToolContext;
    const none = { writes: false, proposes: false, memory: false };
    await expect(runKiwiCall(ctx, { fazer: "escrever", alvo: "A.md", texto: "x" }, none)).rejects.toMatchObject({ code: "E_NOT_ALLOWED", tool: "notes_append" });
    await expect(runKiwiCall(ctx, { fazer: "propor", alvo: "R", opcoes: { como: "reuniao" } }, none)).rejects.toMatchObject({ code: "E_NOT_ALLOWED", tool: "meeting_propose" });
    await expect(runKiwiCall(ctx, { fazer: "lembrar", texto: "x" }, none)).rejects.toMatchObject({ code: "E_NOT_ALLOWED", tool: "memory_remember" });
    // O docx (T21231): mudar é escrita, ler não precisa de permissão.
    await expect(runKiwiCall(ctx, { fazer: "escrever", alvo: "a.docx", opcoes: { como: "documento", versao: "v", mudancas: [] } }, none)).rejects.toMatchObject({
      code: "E_NOT_ALLOWED",
      tool: "docx_edit",
    });
    // A linha de tabela (T23627) é o mesmo docx_edit, com a mesma permissão.
    await expect(
      runKiwiCall(ctx, { fazer: "escrever", alvo: "a.docx", opcoes: { como: "documento", versao: "v", mudancas: [{ tipo: "inserir_linha", depois_de: 1, celulas: ["x"] }] } }, none),
    ).rejects.toMatchObject({ code: "E_NOT_ALLOWED", tool: "docx_edit" });
    expect(resolveKiwiCall({ fazer: "ler", alvo: "a.docx", opcoes: { como: "paragrafos" } })).toMatchObject({ tool: "docx_read" });
    await expect(runKiwiCall(ctx, { fazer: "voar" }, none)).rejects.toMatchObject({ code: "E_BAD_ARGS" });
  });

  test("a planilha passa pela mesma permissão da nota: sem escrita, o escrever planilha volta E_NOT_ALLOWED (T22504, spec #21033)", async () => {
    const ctx = {} as KiwiToolContext;
    const none = { writes: false, proposes: false, memory: false };
    const planilha = { fazer: "escrever", alvo: "Loja/estoque.xlsx", opcoes: { como: "planilha", versao: "v1", mudancas: [{ celulas: { B2: 3 } }] } };
    const nota = { fazer: "escrever", alvo: "Loja/estoque.md", texto: "x" };
    await expect(runKiwiCall(ctx, planilha, none)).rejects.toMatchObject({ code: "E_NOT_ALLOWED", tool: "sheets_edit" });
    await expect(runKiwiCall(ctx, nota, none)).rejects.toMatchObject({ code: "E_NOT_ALLOWED", tool: "notes_append" });
    // As mensagens são as mesmas: o "só lê" da sessão vale para as duas.
    const [p, n] = await Promise.all([runKiwiCall(ctx, planilha, none).catch((e) => e), runKiwiCall(ctx, nota, none).catch((e) => e)]);
    expect(p.message).toContain("o Kiwi só lê");
    expect(n.message).toContain("o Kiwi só lê");
    // E a definição da sheets_edit só aparece na lista quando a sessão escreve, como a das notas.
    expect(kiwiTools(false).map((t) => t.name)).not.toContain("sheets_edit");
    expect(kiwiTools(true).map((t) => t.name)).toContain("sheets_edit");
    expect(kiwiTools(false).map((t) => t.name)).toContain("sheets_read");
  });

  test("o cartão: as instruções longas da ação, com os campos com o nome de fora", () => {
    const meeting = ACOES.find((a) => a.tool === "meeting_propose")!;
    const card = instructionCard(meeting);
    expect(card.startsWith('[Instruções do Kiwi: kiwi propor/reuniao, isto é, {fazer: "propor", opcoes: {como: "reuniao", …}} (alvo: reuniao).')).toBe(true);
    expect(card).not.toMatch(/\b(meeting_propose|notes_read|meetings_get)\b/);
    expect(cardsBlock([])).toBe("");
    expect(cardsBlock([meeting]).endsWith(`\n${CARDS_END}`)).toBe(true);
  });

  test("os cartões pelo pedido: só os que ele precisa", () => {
    const of = (t: string) => cardsFor(t).map((a) => a.tool);
    expect(of("Qual é o prazo do Kiwi?")).toEqual([]);
    expect(of("Mude o prazo do Kiwi para abril")).toEqual([]);
    expect(of("Gere uma planilha com os custos do Projeto X")).toEqual(["files_create"]);
    expect(of("Organize a pasta Clientes")).toEqual(["notes_organize_folder"]);
    expect(of("Faça o resumo executivo do Projeto X")).toEqual(["project_summary_propose"]);
    expect(of("Coloque as referências na nota Plano")).toEqual(["notes_add_references"]);
    expect(of("Todo dia às 9h, me mande as tarefas abertas")).toEqual(["routine_propose"]);
    expect(of('[Pedido automático do Kiwi] A reunião gravada "Ana" terminou. Leia a transcrição, compare com os projetos e prepare a proposta.')).toEqual(["meeting_propose"]);
  });

  test("o apagar (T558, revisão #837): só a nota inteira traz o cartão; um pedaço dela, não; o que já foi apagado traz a lista", () => {
    const of = (t: string) => cardsFor(t).map((a) => a.tool);
    // Um pedaço da nota é do escrever/trecho: o cartão que some com a nota não vem.
    for (const t of [
      "apaga a última linha da nota Compras",
      "remove o parágrafo sobre o orçamento da nota Plano",
      "apaga o trecho repetido no Diário",
      "remova o link quebrado da nota Plano",
      "exclua a seção Antigo da nota Plano",
      "remove the second bullet from my Ideas note",
      "delete the last line of the Draft note",
      // Um pedaço mandado para a lixeira (revisão #1011).
      "joga essa linha na lixeira",
      "manda o parágrafo do orçamento pra lixeira",
      "move the second paragraph to the trash",
      "put that line in the trash",
    ])
      expect(of(t)).not.toContain("notes_trash");
    // A nota inteira.
    for (const t of ["apaga a nota Rascunho", "exclua a nota Ideias antigas", "joga fora o Rascunho", "delete the Draft note", "jogue na lixeira a nota Plano"])
      expect(of(t)).toContain("notes_trash");
    // As notas da revisão #945: o verbo longe da lixeira, e o nome da nota com uma palavra de pedaço.
    for (const t of [
      "joga a nota Rascunho na lixeira",
      "manda o Rascunho pra lixeira",
      "move the Draft note to the trash",
      "put the Draft note in the trash",
      "apaga a nota Links úteis",
      "apaga a nota Tarefas antigas",
      "exclua o arquivo Linhas de ônibus",
      "delete my Links note",
      "joga a nota Linhas de ônibus na lixeira",
      "move my Links note to the trash",
    ])
      expect(of(t)).toContain("notes_trash");
    // A pergunta sobre o que foi apagado: a lista, nunca o apagar.
    for (const t of ["qual nota você apagou ontem?", "que notas você excluiu essa semana?", "o que tem na lixeira?", "what did you delete?", "show me the trash"]) {
      expect(of(t)).toContain("notes_trash_list");
      expect(of(t)).not.toContain("notes_trash");
    }
    // A agenda, a planilha e o docx têm o cartão deles.
    expect(of("apague o evento de amanhã às 10h")).not.toContain("notes_trash");
    expect(of("apague a coluna B da planilha Custos")).not.toContain("notes_trash");
    // O cartão diz que um trecho é pelo escrever/trecho.
    expect(instructionCard(ACOES.find((a) => a.tool === "notes_trash")!)).toContain("kiwi escrever/trecho");
  });

  test("o vocabulário: os textos do Kiwi trocam o nome antigo pelo jeito de chamar de hoje", () => {
    expect(labelOf("notes_outline")).toBe("kiwi ler/sumario");
    expect(labelOf("notes_read")).toBe("kiwi ler/nota");
    expect(vocab("procure com find e leia com notes_read")).toBe("procure com kiwi achar/nome e leia com kiwi ler/nota");
  });

  test("num erro ou num aviso, o caminho chega intacto: só o nome entre crases muda (T16159)", async () => {
    expect(vocabMensagem("How to find things.md mudou desde que você leu: leia de novo com `notes_read`")).toBe(
      "How to find things.md mudou desde que você leu: leia de novo com `kiwi ler/nota`",
    );
    expect(vocabMensagem("Arquivo/notes_read.md não existe; procure com `find`")).toBe("Arquivo/notes_read.md não existe; procure com `kiwi achar/nome`");
    expect(vocabMensagem("use [[Saída/find.xlsx]]")).toBe("use [[Saída/find.xlsx]]");
    // Um nome entre crases que não é ação fica como está.
    expect(vocabMensagem("o Kiwi não tem a ferramenta `voar`")).toBe("o Kiwi não tem a ferramenta `voar`");
    // De ponta a ponta: o erro da ação de dentro, pela kiwi, com um caminho que tem find e um nome de ação.
    const e = await runKiwiCall({} as KiwiToolContext, { fazer: "ler", alvo: "Notas/How to find notes_read.md", opcoes: { como: "arquivo" } }, { writes: false, proposes: false, memory: false }).catch((x) => x);
    expect(e).toBeInstanceOf(ToolError);
    expect((e as ToolError).message).toBe("Notas/How to find notes_read.md é uma nota: leia com `kiwi ler/nota`");
  });

  describe("o kiwi falar (T26709)", () => {
    const sink = () => {
      const falas: string[][] = [];
      const textos: string[] = [];
      return { falas, textos, speech: { falar: (f: string[], t: string) => void (falas.push(f), textos.push(t)) } };
    };
    const tudo = { writes: true, proposes: true, memory: true };

    test("o verbo e os sinônimos levam ao cat_speak, com o texto", () => {
      expect(resolveKiwiCall({ fazer: "falar", texto: "Oi." })).toMatchObject({ tool: "cat_speak", args: { texto: "Oi." } });
      expect(resolveKiwiCall({ fazer: "dizer", texto: "Oi." }).tool).toBe("cat_speak");
      expect(resolveKiwiCall({ fazer: "speak", texto: "Oi." }).tool).toBe("cat_speak");
      expect(resolveKiwiCall(kiwiCallFor("cat_speak", { texto: "Oi." }))).toMatchObject({ tool: "cat_speak", args: { texto: "Oi." } });
    });

    test("fora de um pedido (sem quem receba a fala), volta E_NOT_ALLOWED e nada é falado", async () => {
      const s = sink();
      const e = await runKiwiCall({ speech: s.speech } as unknown as KiwiToolContext, { fazer: "falar", texto: "Oi." }, tudo).catch((x) => x);
      expect(e).toMatchObject({ code: "E_NOT_ALLOWED", tool: "cat_speak" });
      expect((e as Error).message).toContain("só vale dentro de um pedido");
      expect(s.falas).toEqual([]);
    });

    test("no pedido por voz, as frases vão por extenso, sem Markdown, para quem toca", async () => {
      const s = sink();
      const r = await runKiwiCall({ speech: s.speech } as unknown as KiwiToolContext, { fazer: "falar", texto: "Anotei na **nota** [Ideias](Ideias.md). A reunião é às 14h30." }, { ...tudo, speech: true });
      expect(s.falas).toEqual([["Anotei na nota Ideias.", "A reunião é às catorze e trinta."]]);
      // O texto como o agente escreveu vai junto: é o resumo do balão (spec #27881), que o balão limpa do Markdown.
      expect(s.textos).toEqual(["Anotei na **nota** [Ideias](Ideias.md). A reunião é às 14h30."]);
      expect(r).toMatchObject({ tool: "cat_speak", value: { falado: "Anotei na nota Ideias. A reunião é às catorze e trinta." } });
      expect(r.target).toBeUndefined();
    });

    test("mais de 2 frases, nada para ler ou um segredo: erro, e nada é falado", async () => {
      const s = sink();
      const call = (texto: string) => runKiwiCall({ speech: s.speech } as unknown as KiwiToolContext, { fazer: "falar", texto }, { ...tudo, speech: true }).catch((x) => x);
      expect(await call("Um. Dois. Três.")).toMatchObject({ code: "E_BAD_ARGS" });
      expect(await call("`codigo()` https://exemplo.com")).toMatchObject({ code: "E_BAD_ARGS" });
      expect(await call("A senha é ‹segredo 1›.")).toMatchObject({ code: "E_SECRET" });
      expect(await call("x".repeat(301))).toMatchObject({ code: "E_BAD_ARGS" });
      expect(s.falas).toEqual([]);
    });

    test("a definição da ferramenta é a mesma com e sem a fala (o cache)", () => {
      expect(KIWI_TOOL_DEF.inputSchema.properties.fazer.enum).toContain("falar");
      expect(kiwiTools(true, true, true).some((t) => t.name === "cat_speak")).toBe(false);
      expect(kiwiTools(true, true, true, true).some((t) => t.name === "cat_speak")).toBe(true);
    });
  });
});
