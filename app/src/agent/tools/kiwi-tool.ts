// A ferramenta única (ADR 0013, peça 6; T14563): uma ferramenta só, `kiwi`, no lugar das 21 de antes. Ela tem quatro
// campos: o que fazer (achar, ler, escrever, propor, lembrar), o alvo, o texto e as opções. As 21 de antes continuam
// aqui dentro, como as ações: cada chamada vira uma delas (`resolveKiwiCall`), e a Atividade, o guardrail e o status
// veem a ação de verdade (`notes_read`, `notes_write`…), como antes.
//
// - **A lista nunca muda no meio da sessão:** a definição é uma constante, a mesma com ou sem escrita. O que a sessão
//   não pode (escrever sem o escritor, propor sem quem guarda) volta como erro, e a lista fica igual (o cache).
// - **As instruções longas saem da lista:** gerar arquivo, organizar pasta e as quatro propostas têm o próprio cartão
//   (`instructionCard`), que vai no pacote só quando o pedido precisa (`cardsFor`), ou volta no erro de uma chamada sem
//   os campos.
// - **O erro que ensina:** o que fazer, o como e as opções erradas voltam com a lista do que vale; uma ação de cartão
//   sem os campos devolve o cartão.
// - **Tolerante:** o `fazer` aceita o verbo em inglês e o nome antigo da ação; o `como` e as opções aceitam sem acento;
//   uma opção posta fora de `opcoes` é lida como opção. Cada erro de chamada custa uma ida inteira.
//
// Nos textos que o Kiwi manda ao agente, uma ação se escreve `kiwi ler/sumario`: fazer "ler", com opcoes.como "sumario".

import { KIWI_TOOLS, runKiwiTool, ToolError, type KiwiToolContext, type KiwiToolName, type ToolResult } from "./tools.ts";
import { fileFormat, splitZipPath } from "./files.ts";
import { servedSchemaOf } from "./served-schema.ts";
import { readCalendarAsk } from "../../shared/calendar-pedido.ts";

/** O nome da ferramenta para o agente: no Claude Code, `mcp__kiwi__kiwi`. */
export const KIWI_TOOL = "kiwi";

export const FAZER = ["achar", "ler", "escrever", "propor", "lembrar", "falar", "web"] as const;
export type Fazer = (typeof FAZER)[number];

/** Uma ação: o `fazer` e o `como` que levam a uma das ações de dentro, e onde o alvo e o texto entram nela. */
export interface Acao {
  fazer: Fazer;
  como: string;
  tool: KiwiToolName;
  /** O campo da ação que recebe o alvo. */
  alvo?: string;
  /** O campo da ação que recebe o texto. */
  texto?: string;
  /** As opções com outro nome na ação (`secao` → `section`). As outras opções vão com o próprio nome. */
  nomes?: Record<string, string>;
  /** O `como` de quando ele não vem. */
  padrao?: true;
  /** As instruções vêm pelo cartão, não pela lista. */
  cartao?: true;
}

export const ACOES: readonly Acao[] = [
  { fazer: "achar", como: "nome", tool: "find", alvo: "nome", padrao: true },
  { fazer: "achar", como: "texto", tool: "notes_search", texto: "query", nomes: { limite: "limit" } },
  { fazer: "achar", como: "pasta", tool: "notes_list", alvo: "folder" },
  { fazer: "achar", como: "reunioes", tool: "meetings_list" },
  { fazer: "achar", como: "projetos", tool: "projects_list" },
  // O Calendário (spec #32129, T32156): os itens num período, com o id que o remarcar usa.
  { fazer: "achar", como: "agenda", tool: "calendar_list", nomes: { de: "from", ate: "to" } },
  { fazer: "ler", como: "nota", tool: "notes_read", alvo: "path", nomes: { secao: "section" }, padrao: true },
  { fazer: "ler", como: "sumario", tool: "notes_outline", alvo: "path" },
  { fazer: "ler", como: "reuniao", tool: "meetings_get", alvo: "path" },
  { fazer: "ler", como: "arquivo", tool: "files_read", alvo: "caminho" },
  // A planilha célula a célula, para mudar (T21114).
  { fazer: "ler", como: "celulas", tool: "sheets_read", alvo: "caminho" },
  // O docx parágrafo a parágrafo, para mudar (T21231).
  { fazer: "ler", como: "paragrafos", tool: "docx_read", alvo: "caminho" },
  { fazer: "ler", como: "projeto", tool: "project_status", alvo: "projeto" },
  { fazer: "escrever", como: "acrescentar", tool: "notes_append", alvo: "path", texto: "text", nomes: { secao: "section", versao: "version" }, padrao: true },
  { fazer: "escrever", como: "trocar", tool: "notes_write", alvo: "path", texto: "text", nomes: { secao: "section", versao: "version" } },
  // Escrever só a diferença (ADR 0013 peça 7, T14650).
  { fazer: "escrever", como: "trecho", tool: "notes_edit", alvo: "path", texto: "text", nomes: { de: "old", secao: "section", versao: "version" } },
  { fazer: "escrever", como: "mover", tool: "notes_section_move", alvo: "path", nomes: { secao: "section", antes: "before", depois: "after", versao: "version" } },
  { fazer: "escrever", como: "renomear", tool: "notes_section_rename", alvo: "path", texto: "title", nomes: { secao: "section", versao: "version" } },
  { fazer: "escrever", como: "juntar", tool: "notes_section_merge", alvo: "path", nomes: { secao: "section", com: "with", versao: "version" } },
  { fazer: "escrever", como: "criar", tool: "notes_create", alvo: "title", texto: "text", nomes: { pasta: "folder", titulo: "title" } },
  { fazer: "escrever", como: "diario", tool: "project_diary_add", alvo: "projeto", texto: "texto" },
  { fazer: "escrever", como: "organizar", tool: "notes_organize_folder", alvo: "folder", cartao: true },
  { fazer: "escrever", como: "arquivo", tool: "files_create", alvo: "nome", cartao: true },
  { fazer: "escrever", como: "planilha", tool: "sheets_edit", alvo: "caminho", cartao: true },
  { fazer: "escrever", como: "documento", tool: "docx_edit", alvo: "caminho", cartao: true },
  { fazer: "escrever", como: "agendar", tool: "calendar_create", alvo: "title", nomes: { titulo: "title", tipo: "kind", inicio: "start", fim: "end", projeto: "project", aviso: "notify", repetir: "repeat" }, cartao: true },
  // Apagar um item da agenda (spec #34706, T34753), da pessoa ou do Kiwi, pelo id do achar/agenda.
  { fazer: "escrever", como: "desmarcar", tool: "calendar_delete", alvo: "id", cartao: true },
  // Apagar uma nota (spec #104, L8, T558): ela vai para a lixeira do Kiwi, e o [Desfazer] da Atividade a traz de volta.
  { fazer: "escrever", como: "apagar", tool: "notes_trash", alvo: "path", nomes: { versao: "version" }, cartao: true },
  // O que está na lixeira do Kiwi (T558): só num pedido sobre ela; o resto do Kiwi não vê as notas apagadas.
  { fazer: "achar", como: "lixeira", tool: "notes_trash_list", cartao: true },
  { fazer: "escrever", como: "remarcar", tool: "calendar_update", alvo: "id", nomes: { titulo: "title", tipo: "kind", inicio: "start", fim: "end", diaTodo: "allDay", feito: "done", aviso: "notify", repetir: "repeat" }, cartao: true },
  { fazer: "propor", como: "reuniao", tool: "meeting_propose", alvo: "reuniao", cartao: true },
  { fazer: "propor", como: "resumo", tool: "project_summary_propose", alvo: "projeto", cartao: true },
  { fazer: "propor", como: "referencias", tool: "notes_add_references", alvo: "nota", cartao: true },
  { fazer: "propor", como: "rotina", tool: "routine_propose", alvo: "nome", texto: "pedido", cartao: true },
  { fazer: "lembrar", como: "anotar", tool: "memory_remember", texto: "fato", padrao: true },
  { fazer: "lembrar", como: "esquecer", tool: "memory_forget", texto: "fato" },
  // A fala do gato (T26709): só num pedido por voz, com "O gato fala" ligado.
  { fazer: "falar", como: "frase", tool: "cat_speak", texto: "texto", padrao: true },
  // A web desligada (spec #104, T235): o agente sem a busca pede ao Kiwi, que oferece à pessoa ligar.
  { fazer: "web", como: "buscar", tool: "web_request", texto: "busca", padrao: true },
];

/** Uma ação escrita como nos textos do Kiwi: `kiwi ler/sumario`. */
export const acaoLabel = (a: Pick<Acao, "fazer" | "como">) => `${KIWI_TOOL} ${a.fazer}/${a.como}`;

const acaoDe = (tool: string) => ACOES.find((a) => a.tool === tool);

/** O nome da ação nos textos do Kiwi, pelo nome antigo (`notes_read` → `kiwi ler/nota`). */
export function labelOf(tool: string): string {
  const a = acaoDe(tool);
  return a ? acaoLabel(a) : tool;
}

const NOMES_ANTIGOS = "notes_[a-z_]+|calendar_(?:list|create|update|delete)|meetings_(?:list|get)|projects_list|project_(?:status|diary_add|summary_propose)|files_(?:read|create)|sheets_(?:read|edit)|meeting_propose|routine_propose|memory_(?:remember|forget)|find";
const NOME_SOLTO = new RegExp(`\\b(${NOMES_ANTIGOS})\\b`, "g");
const NOME_ENTRE_CRASES = new RegExp(`\`(${NOMES_ANTIGOS})\``, "g");

/**
 * Troca os nomes antigos das ações, num texto fixo do próprio Kiwi (a descrição de uma ferramenta, uma instrução), pelo
 * jeito de chamar hoje. Só num texto sem nada de fora: um caminho ou um título com `find` mudaria junto.
 */
export function vocab(text: string): string {
  return text.replace(NOME_SOLTO, (m) => {
    const a = acaoDe(m);
    return a ? acaoLabel(a) : m;
  });
}

/**
 * O mesmo, num erro ou num aviso, que trazem o caminho, a seção ou o nome que vieram da pessoa ou do agente (T16159):
 * só troca o nome entre crases, como o Kiwi escreve as ações nas mensagens (`notes_read`). O resto chega intacto, e
 * o agente relê o caminho certo.
 */
export function vocabMensagem(text: string): string {
  return text.replace(NOME_ENTRE_CRASES, (m, nome: string) => {
    const a = acaoDe(nome);
    return a ? `\`${acaoLabel(a)}\`` : m;
  });
}

const fold = (t: string) => t.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase().trim();

/** Os sinônimos do `fazer`: o verbo em inglês e as formas comuns. */
const FAZER_SINONIMOS: Record<string, Fazer> = {
  achar: "achar", procurar: "achar", buscar: "achar", listar: "achar", find: "achar", search: "achar", list: "achar",
  ler: "ler", read: "ler", ver: "ler",
  escrever: "escrever", write: "escrever", editar: "escrever", criar: "escrever", create: "escrever",
  mover: "escrever", move: "escrever", renomear: "escrever", rename: "escrever", juntar: "escrever", merge: "escrever",
  propor: "propor", propose: "propor",
  lembrar: "lembrar", remember: "lembrar", esquecer: "lembrar", forget: "lembrar", memoria: "lembrar",
  falar: "falar", speak: "falar", say: "falar", dizer: "falar",
  web: "web", internet: "web",
  agendar: "escrever", schedule: "escrever", remarcar: "escrever", reschedule: "escrever", desmarcar: "escrever", unschedule: "escrever",
  apagar: "escrever", excluir: "escrever", delete: "escrever", lixeira: "achar", trash: "achar",
};

/**
 * Os sinônimos que já dizem o como (revisão do T14563, #14585): "criar" é escrever/criar, nunca o acrescentar padrão,
 * que escreveria numa nota que já existe com esse nome; "listar" é achar/pasta.
 */
const COMO_DO_SINONIMO: Record<string, string> = {
  criar: "criar", create: "criar", esquecer: "esquecer", forget: "esquecer", listar: "pasta", list: "pasta",
  mover: "mover", move: "mover", renomear: "renomear", rename: "renomear", juntar: "juntar", merge: "juntar",
  agendar: "agendar", schedule: "agendar", remarcar: "remarcar", reschedule: "remarcar", desmarcar: "desmarcar", unschedule: "desmarcar",
  apagar: "apagar", excluir: "apagar", delete: "apagar", lixeira: "lixeira", trash: "lixeira",
};

/** Os campos da ferramenta: o resto é lido como opção. */
const CAMPOS = ["fazer", "alvo", "texto", "opcoes"] as const;

/** As opções que valem numa ação, com o nome que a ação usa. */
function opcoesDe(a: Acao): Map<string, string> {
  const def = KIWI_TOOLS.find((t) => t.name === a.tool)!;
  const props = Object.keys((def.inputSchema.properties ?? {}) as Record<string, unknown>);
  const out = new Map<string, string>();
  for (const [k, v] of Object.entries(a.nomes ?? {})) out.set(k, v);
  for (const p of props) if (p !== a.alvo && p !== a.texto && !out.has(p)) out.set(p, p);
  // O nome de dentro também vale (`section`, além de `secao`).
  for (const v of Object.values(a.nomes ?? {})) if (v !== a.alvo && v !== a.texto) out.set(v, v);
  return out;
}

const listaComos = (fazer: Fazer) =>
  ACOES.filter((a) => a.fazer === fazer)
    .map((a) => `${a.como}${a.padrao ? " (padrão)" : ""}`)
    .join(", ");

export interface KiwiCall {
  acao: Acao;
  tool: KiwiToolName;
  args: Record<string, unknown>;
}

/**
 * Uma chamada da `kiwi` vira uma das ações de dentro: qual, e com que argumentos. Um erro aqui é um erro de chamada,
 * e ensina: diz o que vale.
 */
export function resolveKiwiCall(raw: unknown): KiwiCall {
  if (raw === undefined || raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new ToolError("E_BAD_ARGS", "os argumentos devem ser um objeto: {fazer, alvo, texto, opcoes}");
  const a = raw as Record<string, unknown>;
  // As opções: as de `opcoes` e as postas fora dela.
  if (a.opcoes !== undefined && a.opcoes !== null && (typeof a.opcoes !== "object" || Array.isArray(a.opcoes))) throw new ToolError("E_BAD_ARGS", "opcoes deve ser um objeto");
  const opcoes: Record<string, unknown> = { ...((a.opcoes as Record<string, unknown> | undefined) ?? {}) };
  for (const [k, v] of Object.entries(a)) if (!(CAMPOS as readonly string[]).includes(k) && !(k in opcoes)) opcoes[k] = v;

  // O que fazer: o verbo, um sinônimo ou o nome antigo da ação.
  if (typeof a.fazer !== "string" || !a.fazer.trim()) throw new ToolError("E_BAD_ARGS", `falta o fazer: um de ${FAZER.join(", ")}`);
  const antigo = acaoDe(a.fazer.trim());
  const fazer = antigo?.fazer ?? FAZER_SINONIMOS[fold(a.fazer)];
  if (!fazer) throw new ToolError("E_BAD_ARGS", `fazer "${a.fazer}" não existe: use ${FAZER.join(", ")}`);

  // Como: o pedido em opcoes.como, o do nome antigo, o "esquecer" do lembrar, ou o padrão.
  let como = typeof opcoes.como === "string" ? fold(opcoes.como) : undefined;
  delete opcoes.como;
  if (!como && antigo) como = antigo.como;
  if (!como && !antigo) como = COMO_DO_SINONIMO[fold(a.fazer)];
  // Um escrever com o trecho de antes (opcoes.de) é a troca de um trecho, nunca o acrescentar padrão (T14650).
  if (!como && fazer === "escrever" && (opcoes.de !== undefined || opcoes.old !== undefined)) como = "trecho";
  // O txt e o md do cofre são notas; o de dentro de um zip é arquivo (T17600).
  if (!como && fazer === "ler" && typeof a.alvo === "string") {
    const f = fileFormat(a.alvo);
    if (f && (!["txt", "md"].includes(f) || splitZipPath(a.alvo))) como = "arquivo";
  }
  const acao = como ? ACOES.find((x) => x.fazer === fazer && fold(x.como) === como) : ACOES.find((x) => x.fazer === fazer && x.padrao);
  if (!acao) throw new ToolError("E_BAD_ARGS", `em fazer "${fazer}", opcoes.como é um de: ${listaComos(fazer)}`);

  const args: Record<string, unknown> = {};
  const alvo = a.alvo;
  const texto = a.texto;
  if (alvo !== undefined && alvo !== null && alvo !== "") {
    if (typeof alvo !== "string") throw new ToolError("E_BAD_ARGS", "alvo deve ser texto");
    if (acao.alvo) args[acao.alvo] = alvo;
    // A busca no texto aceita o que procurar no alvo.
    else if (acao.texto && (texto === undefined || texto === null)) args[acao.texto] = alvo;
    else throw new ToolError("E_BAD_ARGS", `${acaoLabel(acao)} não tem alvo`);
  }
  if (texto !== undefined && texto !== null) {
    if (!acao.texto) throw new ToolError("E_BAD_ARGS", `${acaoLabel(acao)} não tem texto`);
    args[acao.texto] = texto;
  }
  const validas = opcoesDe(acao);
  for (const [k, v] of Object.entries(opcoes)) {
    const nome = validas.get(k) ?? validas.get(fold(k));
    if (!nome) {
      const lista = [...new Set(Object.keys(acao.nomes ?? {}).concat([...validas.keys()].filter((x) => !Object.values(acao.nomes ?? {}).includes(x))))];
      throw new ToolError("E_BAD_ARGS", `${acaoLabel(acao)} não tem a opção ${k}${lista.length ? `; as opções dela: ${lista.join(", ")}` : "; ela não tem opções"}`);
    }
    args[nome] = v;
  }
  // Criar: o alvo pode ser o caminho da nota nova (`Projetos/Ideias`): a pasta e o título.
  // Só o alvo: um título mandado em opcoes.titulo fica como veio (o notes_create já cuida das barras nele).
  if (acao.tool === "notes_create" && typeof alvo === "string" && args.title === alvo && args.folder === undefined) {
    const i = alvo.lastIndexOf("/");
    if (i >= 0) args.folder = alvo.slice(0, i);
    args.title = alvo.slice(i + 1).replace(/\.md$/i, "");
  }
  return { acao, tool: acao.tool, args };
}

/**
 * O contrário: a chamada da `kiwi` que leva a uma ação de dentro com estes argumentos. O agente falso e a bateria
 * falam assim; o teste confere a volta (`resolveKiwiCall(kiwiCallFor(t, a))` dá `t` e `a`).
 */
export function kiwiCallFor(tool: string, args: Record<string, unknown> = {}): Record<string, unknown> {
  const acao = acaoDe(tool);
  if (!acao) throw new Error(`o Kiwi não tem a ação ${tool}`);
  const opcoes: Record<string, unknown> = acao.padrao ? {} : { como: acao.como };
  const inverso = Object.fromEntries(Object.entries(acao.nomes ?? {}).map(([k, v]) => [v, k]));
  const out: Record<string, unknown> = { fazer: acao.fazer };
  // Criar: o alvo é o caminho da nota nova; um título com barra vai como título, e não vira pasta.
  if (acao.tool === "notes_create" && typeof args.title === "string") {
    const { folder, title, ...rest } = args;
    if (title.includes("/")) Object.assign(opcoes, { titulo: title }, folder !== undefined ? { pasta: folder } : {});
    else out.alvo = typeof folder === "string" && folder ? `${folder}/${title}` : title;
    args = rest;
  }
  for (const [k, v] of Object.entries(args)) {
    if (k === acao.alvo) out.alvo = v;
    else if (k === acao.texto) out.texto = v;
    else opcoes[inverso[k] ?? k] = v;
  }
  if (Object.keys(opcoes).length) out.opcoes = opcoes;
  // A ação padrão que o alvo levaria a outra (o ler de um .canvas vai ao files_read, T22217): o como explícito.
  if (acao.padrao) {
    let outra = false;
    try {
      outra = resolveKiwiCall(out).tool !== acao.tool;
    } catch {}
    if (outra) out.opcoes = { ...opcoes, como: acao.como };
  }
  return out;
}

/**
 * O cartão de instrução de uma ação (ADR 0013 peças 2 e 6): a descrição longa e os campos, que saíram da lista fixa.
 * Vai no pacote quando o pedido precisa, e volta no erro de uma chamada sem os campos.
 */
export function instructionCard(acao: Acao): string {
  const def = KIWI_TOOLS.find((t) => t.name === acao.tool)!;
  const props = { ...((def.inputSchema.properties ?? {}) as Record<string, unknown>) };
  if (acao.alvo) delete props[acao.alvo];
  if (acao.texto) delete props[acao.texto];
  const inverso = Object.fromEntries(Object.entries(acao.nomes ?? {}).map(([k, v]) => [v, k]));
  const campos = Object.fromEntries(Object.entries(props).map(([k, v]) => [inverso[k] ?? k, servedSchemaOf(v)]));
  const onde = [acao.alvo ? `alvo: ${acao.alvo}` : "", acao.texto ? `texto: ${acao.texto}` : ""].filter(Boolean).join("; ");
  return [
    `[Instruções do Kiwi: ${acaoLabel(acao)}, isto é, {fazer: "${acao.fazer}", opcoes: {como: "${acao.como}", …}}${onde ? ` (${onde})` : ""}.`,
    vocab(def.description),
    `opcoes: ${JSON.stringify(campos)}]`,
  ].join("\n");
}

/** As ações que têm cartão. */
export const CARD_ACOES = ACOES.filter((a) => a.cartao);

/**
 * Os cartões que um pedido precisa, pelas palavras dele (sem modelo). É barato errar para mais (um cartão a mais pesa
 * umas centenas de tokens, uma vez); errar para menos custa uma ida, quando a chamada volta com o cartão.
 */
export function cardsFor(request: string): Acao[] {
  const t = fold(request);
  const has = (re: RegExp) => re.test(t);
  const out: string[] = [];
  const criar = has(/\b(ger[ae]\w*|cri[ae]\w*|mont[ae]\w*|fa(z|ca|zer)|export\w*|salv[ae]\w*)\b/);
  if (criar && has(/\b(planilha|xlsx|csv|docx|word|excel|pdf|documento|arquivo)\b/)) out.push("files_create");
  // Mudar uma planilha que já existe (T21114): o verbo de mudar e a planilha, ou uma célula pelo nome (B3).
  if (has(/\b(mud\w*|atualiz\w*|preench\w*|coloq\w*|poe|ponha|corrij\w*|corrig\w*|edit\w*|insir\w*|inser\w*|apag\w*|som[ae]\w*|adicion\w*|acrescent\w*|troc\w*|renome\w*)\b/) && has(/\b(planilha|xlsx|csv|tsv|celulas?|colunas?|aba)\b|\b[a-z]{1,2}[0-9]{1,5}\b/))
    out.push("sheets_edit");
  // Mudar um docx que já existe (T21231): o verbo de mudar e o documento.
  if (has(/\b(mud\w*|atualiz\w*|coloq\w*|poe|ponha|corrij\w*|corrig\w*|edit\w*|insir\w*|inser\w*|apag\w*|adicion\w*|acrescent\w*|troc\w*|reescrev\w*|revis\w*)\b/) && has(/\b(docx|word|documento|paragrafos?)\b/))
    out.push("docx_edit");
  if (has(/\borganiz\w*\b.*\b(pasta|todas as notas)\b/)) out.push("notes_organize_folder");
  if (has(/\breunia?o\b|\breunioes\b/) && has(/\b(propo\w*|proposta|ata|registr\w*|projeto)\b/)) out.push("meeting_propose");
  if (has(/\bresumo executivo\b|\b(status|ponto|situacao) d[oe]s? projeto\b|\bcomo (esta|anda|vai) o projeto\b/)) out.push("project_summary_propose");
  if (has(/\breferencias?\b|\blinks?\b|\bdocumentacao\b/)) out.push("notes_add_references");
  // O Calendário (T32156): marcar, lembrar numa hora, mudar a hora ou dar como feito um item da agenda.
  // O pedido de lembrete ("me lembra", "lembre-me") com um dia ou uma hora que o pedido de agenda lê (T36513): "me lembra
  // quinta às 15h", "me lembra dia 5", "me lembra depois de amanhã". A mesma leitura do `calendarHint`, e não outra lista
  // de palavras depois do verbo. Só o pedido: "você lembra o que eu escrevi na quinta?" e "me lembra o que eu escrevi"
  // são perguntas sobre o passado, e o dia delas não é um começo. Só o imperativo e o infinitivo: "me lembrei", "me
  // lembrava" e "me lembro" são a pessoa se recordando. Em inglês, o "remind me" já entra pela regra de cima.
  const lembraQuando = () => {
    const ask = readCalendarAsk(request, new Date());
    return ask.start !== null || ask.notify !== null;
  };
  if (has(/\b(agend\w*|calendario|agenda|lembr(a|e|ar|em)(-me)? (de|que|amanha|hoje|as|na|no)|me avis\w*|remarc\w*|desmarc\w*|marc[ae]\w* (uma|a|o|um|reuniao)|compromissos?|lembretes?|schedul\w*|reschedul\w*|remind me|reminders?|calendar)\b/) || (has(/\b(me lembr(a|e|ar)|lembr[ae]-me)\b(?! (o que|qual|quais|quem|como|onde|quanto|quantos|quantas)\b)/) && lembraQuando()))
    out.push("calendar_create", "calendar_update");
  // Apagar da agenda (T34753): o desmarcar, o cancelar, ou o apagar e o tirar de um item da agenda.
  if (has(/\b(desmarc\w*|cancel\w*)\b/) || (has(/\b(apag\w*|tir[ae]\w*|remov\w*|exclu\w*|delet\w*)\b/) && has(/\b(agenda|calendario|lembretes?|reuniao|reunioes|compromissos?|eventos?|calendar|reminders?|meetings?|events?|appointments?)\b/))) out.push("calendar_delete");
  // Apagar uma nota (T558, revisão #837): só quando o que se apaga é a nota inteira. Um pedaço dela (linha, trecho,
  // link, seção…) é do escrever/trecho, e o cartão de apagar não vem. A agenda, a planilha e o docx têm o cartão deles.
  // Uma pergunta sobre o que já foi apagado ("qual nota você apagou?") traz a lista, nunca o apagar.
  const apagou = has(
    /\b(apagou|apaguei|apagaram|apagamos|apagad[ao]s?|excluiu|excluiram|excluimos|excluid[ao]s?|deletou|deletad[ao]s?|deleted|removeu|removid[ao]s?|jogou fora|did you (delete|remove|trash)|you (deleted|removed|trashed))\b/,
  );
  const pedaco = has(
    /\b(linhas?|trechos?|paragrafos?|itens?|item|frases?|palavras?|links?|secao|secoes|bullets?|topicos?|tarefas?|parte|lines?|paragraphs?|sections?|sentences?|words?|items?|tasks?)\b/,
  );
  // Mandar para a lixeira, com a nota no meio (revisão #945): "joga a nota X na lixeira", "move the Draft note to the trash".
  const paraLixeira =
    has(/\b(jog|mand|mov|ponh|poe|coloc|bot)\w* .{0,40}?\b(na|pra|para a|para) lixeira\b/) || has(/\b(move|send|put|throw)\b.{0,40}?\b(to|in|into) (the )?trash\b/);
  // A nota dita logo depois do verbo (revisão #945): "apaga a nota Links úteis" é a nota inteira, mesmo com uma palavra de
  // pedaço no nome. "Apaga a linha da nota" não é: o verbo vai para a linha.
  // O verbo de mandar também ("joga a nota …", "move the … note"). Um pedaço mandado para a lixeira ("joga essa linha na
  // lixeira") continua sem o cartão (revisão #1011).
  const notaInteira =
    has(/\b(apag|exclu|delet|remov|jog|mand|mov|ponh|poe|coloc|bot)\w* (a |o |as |os |essa |esse |esta |este )?(nota|notas|arquivo)\b/) ||
    has(/\b(delete|remove|trash|move|send|put|throw) (the |my |this |that )?((?!from\b|of\b|in\b|to\b)\w+ ){0,3}notes?\b/);
  const apagar = has(/\b(apag\w*|exclu\w*|delet\w*|remov\w*|jog\w* fora)\b/);
  if (
    !apagou &&
    (paraLixeira || apagar) &&
    (notaInteira || !pedaco) &&
    !out.includes("calendar_delete") &&
    !out.includes("sheets_edit") &&
    !out.includes("docx_edit")
  )
    out.push("notes_trash");
  if (apagou || has(/\b(lixeira|trash)\b/)) out.push("notes_trash_list");
  if (has(/\brotina\b|\btodo dia\b|\btodos os dias\b|\btoda (semana|segunda|terca|quarta|quinta|sexta|manha|tarde|noite)\b|\bdiariamente\b|\bsemanalmente\b|\bdias uteis\b/)) out.push("routine_propose");
  return CARD_ACOES.filter((a) => out.includes(a.tool));
}

/** O bloco dos cartões no pedido, ou "" sem nenhum. `extra`: uma linha no fim (o pedido de agenda lido, T34753). */
export const CARDS_END = "[/Instruções do Kiwi]";
export function cardsBlock(acoes: readonly Acao[], extra = ""): string {
  return acoes.length ? `${acoes.map(instructionCard).join("\n\n")}${extra ? `\n${extra}` : ""}\n${CARDS_END}` : "";
}

/** O que a sessão pode: as mesmas regras de `kiwiTools`, pela ação de dentro. */
export interface KiwiAllowed {
  writes: boolean;
  proposes: boolean;
  memory: boolean;
  /** A fala do gato (T26709, spec #27881): só dentro de um pedido em andamento. */
  speech?: boolean;
  /** O pedido da web (spec #104, T235): só dentro de um pedido em andamento. */
  web?: boolean;
}

/** A definição da ferramenta única, como vai na lista: a mesma em toda sessão. */
export const KIWI_TOOL_DEF = {
  name: KIWI_TOOL,
  title: "Kiwi Notes",
  description: [
    "As notas, pastas, projetos, reuniões e arquivos da pessoa no Kiwi Notes. Uma ação por chamada:",
    'fazer "achar" (opcoes.como: nome, o padrão, acha pelo nome falado e devolve o cartão; texto, busca no texto; pasta; reunioes; projetos).',
    'fazer "ler" (nota, o padrão, com opcoes.secao; sumario; reuniao; arquivo, com opcoes.parte; celulas, de uma planilha; projeto). A leitura devolve a versao.',
    'fazer "escrever" (acrescentar, o padrão; trecho, troca opcoes.de pelo texto; trocar; mover; renomear; juntar; criar, alvo Pasta/Título; diario). Só a diferença, com a versao do cartão. O antes fica nas Versões.',
    'fazer "web": se o pedido precisa da internet e você não tem a busca na web.',
    'fazer "propor" e as ações organizar, arquivo, planilha (xlsx, csv), agendar, remarcar, desmarcar (o calendário; achar/agenda dá o id), apagar (para a lixeira do Kiwi) e achar/lixeira trazem as instruções no pedido, quando ele precisa. fazer "lembrar": um fato sobre a pessoa (opcoes.como esquecer, para tirar).',
    "O alvo aceita o caminho ou o nome como a pessoa fala. Nos textos do Kiwi, kiwi ler/sumario quer dizer fazer ler, opcoes.como sumario.",
  ].join(" "),
  inputSchema: {
    type: "object",
    properties: {
      fazer: { type: "string", enum: [...FAZER] },
      alvo: { type: "string", description: "A nota, pasta, projeto, reunião ou arquivo." },
      texto: { type: "string", description: "O texto a escrever, o que procurar ou o fato." },
      opcoes: { type: "object", description: "como, secao, versao, offset, parte e os campos das instruções." },
    },
    required: ["fazer"],
  },
} as const;

export interface KiwiCallResult extends ToolResult {
  /** A ação de dentro: é ela que a Atividade e o status mostram. */
  tool: KiwiToolName;
}

/**
 * Roda uma chamada da `kiwi`: resolve a ação, confere se a sessão pode, e roda a ação de dentro. Os erros e os avisos
 * do Kiwi falam o jeito de chamar de hoje; uma ação de cartão com erro nos campos devolve o cartão.
 */
export async function runKiwiCall(ctx: KiwiToolContext, raw: unknown, allowed: KiwiAllowed): Promise<KiwiCallResult> {
  let call: KiwiCall;
  try {
    call = resolveKiwiCall(raw);
  } catch (e) {
    throw e instanceof ToolError ? new ToolError(e.code, vocabMensagem(e.message)) : e;
  }
  const { acao } = call;
  const def = KIWI_TOOLS.find((t) => t.name === acao.tool)!;
  if ((def.speech && !allowed.speech) || (def.web && !allowed.web)) {
    throw Object.assign(new ToolError("E_NOT_ALLOWED", `${acaoLabel(acao)} só vale dentro de um pedido: responda só no texto`), { tool: acao.tool });
  }
  if ((def.writes && !allowed.writes) || (def.proposes && !allowed.proposes) || (def.memory && !allowed.memory)) {
    throw Object.assign(new ToolError("E_NOT_ALLOWED", `${acaoLabel(acao)} não está ligado nesta sessão: ${def.writes ? "o Kiwi só lê" : def.proposes ? "sem propostas" : "sem a memória"}`), { tool: acao.tool });
  }
  try {
    const r = await runKiwiTool(ctx, acao.tool, call.args);
    if (typeof r.value.aviso === "string") r.value = { ...r.value, aviso: vocabMensagem(r.value.aviso) };
    return { ...r, tool: acao.tool };
  } catch (e) {
    const err = e instanceof ToolError ? e : new ToolError("E_FAILED", String((e as Error)?.message ?? e));
    // Os modos do escrever (trecho, mover, renomear, juntar) não cabem na lista sem pesar em toda ida (T14650): o
    // erro de forma de qualquer escrita volta com o cartão dela, com os campos pelos nomes da kiwi.
    const card = (acao.cartao || acao.fazer === "escrever") && err.code === "E_BAD_ARGS" ? `\n\n${instructionCard(acao)}` : "";
    throw Object.assign(new ToolError(err.code, `${vocabMensagem(err.message)}${card}`), { tool: acao.tool });
  }
}

/** A ação de um erro da `runKiwiCall`, quando ela chegou a ser resolvida. */
export const toolOfError = (e: unknown): KiwiToolName | undefined => (e as { tool?: KiwiToolName })?.tool;
