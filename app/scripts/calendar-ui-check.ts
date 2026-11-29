// T32157 (spec #32129, parte 4): a aba Calendário no hub de verdade, com o headless e notas inventadas. Nunca abre
// janela, nem liga o mic; o agente, só o falso.
// - A aba Calendário vem depois de Ditado e abre na Semana, com o painel do Kiwi à direita.
// - Dia · Semana · Mês · Agenda trocam a vista, e os itens das notas e da reunião aparecem nelas.
// - O hover num item mostra o cartão com um só ⤢, no canto de cima à direita.
// - O ⤢ abre o painel largo (Item · Nota · Ligações), e o item fica marcado; o ⤡ fecha e volta ao item.
// - O aviso livre: o "🔔 50m" da linha sai no cartão como "50 min antes" (T34753).
// - O link da nota no cartão abre a aba Notas naquela nota, com a linha do item marcada.
// - A Semana da Início tem o "Abrir o calendário".
// - Os itens do mesmo horário ficam lado a lado (ponto 9, spec #34706): metade da coluna cada no par, o grupo de cinco
//   inteiro no Dia e com um "+N" na Semana estreita; o "+N" abre os outros, com o cartão e o arrastar; no Dia estreito, a lista abre dentro da grade.
// - O Sim da "atrasada" numa pendência repetida leva só a vez para amanhã, e a sugestão não volta na vez anterior (#485).
// - O Adiar numa vez de repetição leva só aquela vez (#530), e as Ligações mostram a repetição uma vez só (#532).
// - A faixa do dia todo tem teto: com cinco, dois à vista e o "+3", que abre a faixa; o "Mostrar menos" fecha (10.8).
// - A barra "Peça ao Kiwi" (T34755): escreve-se nela, o Enter manda ao agente falso, e ela passa por ouvindo, pensando e
//   respondendo, com a resposta debaixo dela; o × fecha. Com um vídeo curto da animação.
// Os prints de cada vista, em pt e en, e um vídeo da ida e da volta do painel largo.
// Da raiz do app: `bun scripts/calendar-ui-check.ts [pasta]`. Pegue `kiwi lock bench`.
// Só alguns passos (T35326): `ONLY=3a,4e bun scripts/calendar-ui-check.ts [pasta]`, com o mesmo preparo; `LANG_ONLY=pt`
// roda uma língua só. Os passos e o que cada um precisa estão no `STEPS`; a saída termina com o tempo de cada passo.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { webkit, type Page } from "playwright-core";
import { fakeRegistry } from "../src/agent/fake/registry";
import { Steps, type StepSpec } from "./check-steps";
import { connect, request } from "./cli";
import { at, day, now, pageClock, todayEnv, todayQuery } from "./calendar-today";
import { ifDark } from "./calendar-dark";
import { openWindow, type UiContext } from "./ui-page";

const app = resolve(import.meta.dir, "..");
const out = resolve(process.argv[2] ?? join(tmpdir(), "kiwi-T32157-calendar"));
mkdirSync(out, { recursive: true });
const data = mkdtempSync(join(tmpdir(), "kiwi-calendar-"));
// Só o agente falso (KIWI_FAKE_AGENT), com o adaptador num registro falso: ele fica desligado até o passo 7 (a barra do Kiwi).
// O THINK_MS segura o "pensando" o bastante para o print e o vídeo.
const registry = fakeRegistry([
  { name: "@agentclientprotocol/claude-agent-acp", version: "0.106.0", files: { "dist/index.js": "" } },
  { name: "zod", version: "4.6.7", files: { "index.js": "" } },
]);
const packages = join(data, "packages.json");
writeFileSync(packages, JSON.stringify(registry.pinned));
const env = { ...process.env, ...todayEnv, KIWI_FAKE_AGENT: "1", KIWI_FAKE_AGENT_THINK_MS: "1500", KIWI_ADAPTER_REGISTRY: registry.url, KIWI_ADAPTER_PACKAGES: packages };

async function cli(args: string[]) {
  const p = Bun.spawn([process.execPath, join(app, "scripts/cli.ts"), ...args, "--data", data], { cwd: app, stdout: "pipe", stderr: "pipe", env });
  const text = await new Response(p.stdout).text();
  const err = await new Response(p.stderr).text();
  assert.equal(await p.exited, 0, text + err);
  return text;
}
const ctx: UiContext = {
  data,
  send: async (msg) => { const r = await request(data, msg); assert.ok(r); return r; },
  subscribe: async (topics, onMsg) => {
    const c = await connect(data, (line) => { if (!("id" in line)) onMsg(line); });
    assert.ok(c);
    c.write({ id: 0, cmd: "subscribe", topics, follow: true, backlog: false });
    return () => c.close();
  },
};
async function invoke(cap: string, args: unknown = {}) {
  const r = await ctx.send({ cmd: "invoke", cap, args });
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.value as any;
}


const VIEWS = ["day", "week", "month", "agenda"] as const;
const CROWD = ["Ensaio do coral", "Aula de violão", "Consulta do Rex", "Ligar para a Carla", "Pagar a luz"];
const PAIR = ["Jantar com a Bia", "Ver o jogo"];
const tab = (p: Page, s: string) => p.locator(`[role="tab"][data-section="${s}"]`);
const pane = '.kn-hub-pane[data-section="calendar"]';
const item = (title: string) => `${pane} .kn-cal-item:has-text("${title}")`;

/** O painel largo parado num estado: o `data-state` sai de `opening`/`closing` no fim da animação, sem `sleep`. */
const wide = (p: Page, state: "open" | "gone") =>
  state === "open"
    ? p.waitForSelector(`${pane} .kn-cal-wide[data-state="open"]`)
    : p.waitForSelector(`${pane} .kn-cal-wide`, { state: "detached" });

/** A grade abre rolada perto do agora: rola até o item, no meio, antes do print ou do arrastar. */
const show = (p: Page, title: string) =>
  p.locator(item(title)).first().evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));

/**
 * A caixa de `sel` quando ela para: a mesma em dois quadros seguidos. Logo depois de uma gravação, a grade ainda se
 * redesenha quando a nota volta do main (o `calendar.changed`); a caixa lida no meio disso pode não ser onde o bloco
 * fica (T36553, a mesma corrida do 5b).
 */
async function settledBox(p: Page, sel: string, what: string) {
  let last: Awaited<ReturnType<ReturnType<Page["locator"]>["boundingBox"]>> = null;
  for (let n = 0; n < 40; n++) {
    const b = await p.locator(sel).first().boundingBox();
    if (b && last && b.x === last.x && b.y === last.y && b.width === last.width && b.height === last.height) return b;
    last = b;
    await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  }
  return assert.fail(`${what}: a caixa de ${sel} não parou: ${JSON.stringify(last)}`);
}

/** O que está sob o ponteiro em (x, y): a classe e o texto do item, para a mensagem de um arrastar que não pegou. */
const under = (p: Page, x: number, y: number) =>
  p.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return `${e?.className || e?.tagName} | ${e?.closest(".kn-cal-item")?.textContent ?? "fora de um item"}`; }, [x, y] as const);

/** O "Revisar o orçamento" que o 4c esticou até a manhã seguinte: o bloco e o cartão mostram o fim no dia seguinte (T34131). */
async function plusOneDay(p: Page, text: string) {
  await show(p, "Revisar o orçamento");
  const tile = p.locator(item("Revisar o orçamento")).first();
  assert.ok((await tile.textContent())?.includes(text), `o bloco: ${await tile.textContent()}`);
  await tile.hover();
  await p.waitForFunction(([s, t]) => [...document.querySelectorAll(s)].some((e) => e.textContent?.includes(t)), [`${pane} .kn-cal-when`, text] as const, { timeout: 5_000 })
    .catch(async () => assert.fail(`o cartão: ${await p.locator(`${pane} .kn-cal-when`).allTextContents()}`));
}

async function view(p: Page, v: (typeof VIEWS)[number]) {
  await p.locator(`${pane} .kn-cal-views [data-view="${v}"]`).click();
  await p.waitForSelector(`${pane} .kn-cal[data-view="${v}"]`);
}

/** O hover num item: o cartão aparece com um só ⤢, no canto de cima à direita do cartão. */
async function hoverCard(p: Page, title: string) {
  // No canto de cima: o item curto lado a lado é estreito (#32311).
  await p.locator(item(title)).first().hover({ position: { x: 8, y: 8 } });
  await p.waitForSelector(`${pane} .kn-cal-card`);
  assert.equal(await p.locator(`${pane} .kn-cal-card .kn-cal-expand`).count(), 1, "o cartão tem um só ⤢");
  const [card, xp] = await Promise.all([
    p.locator(`${pane} .kn-cal-card`).boundingBox(),
    p.locator(`${pane} .kn-cal-card .kn-cal-expand`).boundingBox(),
  ]);
  assert.ok(card && xp);
  assert.ok(xp.y - card.y < card.height / 3, `o ⤢ fica em cima: ${xp.y - card.y} de ${card.height}`);
  assert.ok(card.x + card.width - (xp.x + xp.width) < card.width / 4, "o ⤢ fica à direita");
}

/** Os passos, na ordem em que rodam. O 1 abre a aba, e roda sempre: é o preparo dos outros. */
const STEPS: StepSpec[] = [
  { id: "1", what: "a aba depois de Ditado, na Semana" },
  { id: "2", what: "as quatro vistas e as cabeças de data (#494)" },
  { id: "3", what: "o hover, o ⤢ e o ⤡, e o aviso livre (T34753)" },
  { id: "3a", what: "lado a lado, o +N e o Dia estreito (ponto 9)" },
  { id: "3b", what: "o filtro por projeto e por tipo (T32408)" },
  { id: "3d", what: "o rodapé do + Novo, também com o nome que já existe (#492, #517)" },
  { id: "3c", what: "editar à mão, apagar e o Desfazer, e a repetição (T34745)" },
  { id: "5", what: "criar no vazio e a borda de cima (T34748)" },
  { id: "4a", what: "arrastar e esticar", langs: ["pt"] },
  { id: "4c", what: "esticar até a manhã seguinte (pt) e o (+1 day) dele (en)", needs: ["4a"] },
  { id: "4d", what: "o Sim da atrasada numa repetição (#485)", langs: ["pt"] },
  { id: "4e", what: "as Ligações e o Adiar numa vez (#530, #532)", langs: ["pt"] },
  { id: "4f", what: "a faixa do dia todo com teto (10.8)", langs: ["pt"] },
  { id: "4b", what: "o + Novo: o título com tag ou data, criar, e o Mês seguinte (#491, #493)" },
  { id: "4g", what: "o link da nota no cartão", langs: ["pt"] },
  { id: "4h", what: "a Semana da Início abre o calendário", langs: ["pt"] },
  { id: "7", what: "a barra Peça ao Kiwi, com o agente falso, e o vídeo dela (T34755)" },
  { id: "6", what: "o vídeo do painel largo" },
];
/** Os passos da 1ª rodada (uma janela por língua): sem nenhum deles no ONLY, ela não abre. */
const LOOP1 = STEPS.map((s) => s.id).filter((id) => id !== "7" && id !== "6");
const steps = new Steps(STEPS, ["pt", "en"]);

steps.phase("webkit");
const browser = await webkit.launch({ headless: true });
const checks: string[] = [];
try {
  steps.phase("cli start");
  await cli(["start", "--no-helper"]);
  steps.phase("notas");
  // Notas inventadas: pendências com data e hora, uma sem data, e uma reunião de hoje com a ata.
  await invoke("notes.create", { folder: "Projeto X", title: "Pendências", content: `# Pendências\n\n- [ ] Revisar o orçamento @ ${day(0)} 10:00\n- [ ] Mandar a proposta à Ana @ ${day(1)} 15:00\n- [ ] Escolher o fornecedor\n` });
  // Uma pendência repetida que começou há 3 dias, à meia-noite: sempre tem uma vez atrasada, a qualquer hora (#485).
  await invoke("notes.create", { folder: "Casa", title: "Rotina", content: `# Rotina\n\n- [ ] Regar as plantas @ ${day(-3)} 00:00 🔁 dia\n` });
  // Uma repetição que começa amanhã (nunca atrasada) e uma reunião na mesma nota, para o Adiar e as Ligações (#530, #532).
  // Cinco coisas de dia todo no mesmo dia, para o teto da faixa (10.8).
  await invoke("notes.create", { folder: "Casa", title: "Feriado", content: `# Feriado\n\n${["Feira", "Doar roupas", "Aniversário da Bia", "Trocar o filtro", "Devolver o livro"].map((t) => `- ${t} @ ${day(3)} #lembrete`).join("\n")}\n` });
  await invoke("notes.create", { folder: "Casa", title: "Hábitos", content: `# Hábitos\n\n- [ ] Tomar água @ ${day(1)} 08:00 🔁 dia\n- Café com a Ana @ ${day(1)} 10:00-10:30 #reuniao\n` });
  await invoke("notes.create", { folder: "Casa", title: "Mudança", content: `# Mudança\n\n- [ ] Comprar fita e caixas @ ${day(2)} 09:00\n- [ ] Pagar a conta @ ${day(1)} 11:00 #lembrete 🔔 50m\n- [ ] Levar a geladeira\n` });
  // Amanhã, cinco coisas às 18h e um par às 20h, para o lado a lado (ponto 9): amanhã, para nada delas virar "atrasada".
  await invoke("notes.create", { folder: "Casa", title: "Agenda cheia", content: `# Agenda cheia\n\n${CROWD.map((t, i) => `- [ ] ${t} @ ${day(1)} 18:${i % 2 ? "15" : "00"}-19:00`).join("\n")}\n${PAIR.map((t) => `- [ ] ${t} @ ${day(1)} 20:00-21:00`).join("\n")}\n` });
  await invoke("notes.create", { folder: "Reuniões", title: "Revisão do Projeto X", content: `---\ntype: meeting\ndate: "${day(0)}"\nstart: "${at(0, 14)}"\nduration: 1800\nparticipants: [Ana, Bruno]\n---\n\nPauta: o orçamento e a data da entrega.\n` });
  // Para editar e apagar à mão (T34745): dois itens por língua, numa nota só deles.
  // A data de uma vez da repetição pergunta "só esta vez" ou "a série" (T34745, lead #35115): uma série por língua, de
  // depois de amanhã em diante, para nenhuma virar "atrasada" nem mexer no amanhã do lado a lado (3a).
  await invoke("notes.create", { folder: "Oficina", title: "Rotina", content: `# Rotina\n\n- [ ] Molhar a horta @ ${day(2)} 07:00 🔁 dia\n- [ ] Alimentar o peixe @ ${day(2)} 06:00 🔁 dia\n` });
  await invoke("notes.create", { folder: "Oficina", title: "Edição", content: `# Edição\n\n- [ ] Pintar a cerca @ ${day(0)} 08:00\n- [ ] Trocar a lâmpada @ ${day(0)} 12:00\n- [ ] Lavar o carro @ ${day(0)} 18:00\n- [ ] Podar a roseira @ ${day(0)} 20:00\n` });
  await invoke("settings.set", { kiwicat: { overlay: false, show: true } });

  // Sem nenhum passo da 1ª rodada no ONLY, ela nem abre a janela.
  for (const lang of LOOP1.some((id) => steps.wants(id)) ? (steps.langs as ("pt" | "en")[]) : []) {
    await invoke("settings.set", { language: lang });
    const shots = join(out, lang);
    mkdirSync(shots, { recursive: true });
    steps.phase("janela", lang);
    // O pt no claro e o en no escuro (T34789, régua 8.2), como os outros roteiros do Calendário.
    const theme = lang === "en" ? "dark" : "light";
    const w = await openWindow(browser, ctx, { window: "hub", scale: 2, theme, width: 1300, height: 800, motion: false, browser: "webkit", ...pageClock, query: { section: "home", ...todayQuery } });
    const p = w.page;
    try {
      // 1. A aba vem depois de Ditado e abre na Semana, com o painel do Kiwi.
      steps.run("1", lang, { always: true });
      const order = await p.locator('[role="tab"][data-section]').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.section));
      assert.equal(order[order.indexOf("dictation") + 1], "calendar", `a ordem das abas: ${order}`);
      await tab(p, "calendar").click();
      await p.waitForSelector(`${pane}:not([hidden]) .kn-cal[data-view="week"]`);
      // O painel do Kiwi é do T32156: aqui só o lugar dele, que fica vazio (e sem tamanho) até a parte 3 entrar.
      await p.waitForSelector(`${pane} .kn-cal-side`, { state: "attached" });
      for (const t of ["Revisar o orçamento", "Revisão do Projeto X"]) await p.waitForSelector(item(t));
      // O fundo da aba ativa (a pílula) fica embaixo do Calendário, não de outra aba (lead #32229).
      // Espera o fim do deslize (o print do #32229 saiu no meio dele), até 2 s.
      await p.waitForFunction(() => {
        const a = document.querySelector(".kn-tabs-pill")?.getBoundingClientRect();
        const b = document.querySelector('[role="tab"][data-section="calendar"]')?.getBoundingClientRect();
        return !!a && !!b && Math.abs(a.x + a.width / 2 - (b.x + b.width / 2)) <= 2;
      }, undefined, { timeout: 2000 });
      checks.push(`${lang}: a aba Calendário depois de Ditado, com a pílula nela, na Semana, com os itens e o painel do Kiwi`);

      // 2. Cada vista, com o print.
      if (steps.run("2", lang)) {
        for (const v of VIEWS) {
          await view(p, v);
          if (v !== "month") await p.waitForSelector(item("Revisar o orçamento"));
          if (v === "day" || v === "week") await show(p, "Revisar o orçamento");
          await p.screenshot({ path: join(shots, `${v}.png`) });
          { const dark = await ifDark(p, theme, pane, `${lang}/${v}`); if (dark) checks.push(dark); }
          // As cabeças de data saem como o `format.ts` as escreve, só com a 1ª maiúscula: nenhum CSS muda o texto. Em pt,
          // o `capitalize` punha "Sexta-Feira, 27 De Novembro" na Agenda (#494).
          const heads = await p.locator(`${pane} .kn-cal-dayhead, ${pane} .kn-cal-month-head span, ${pane} .kn-cal-agenda-day h3`).evaluateAll((els) =>
            // Sem os espaços: o número do dia é um item do flex, e o innerText põe uma quebra entre ele e o nome.
            els.map((e) => ({ shown: (e as HTMLElement).innerText.replace(/\s+/g, ""), text: (e.textContent ?? "").replace(/\s+/g, "") })),
          );
          assert.ok(heads.length > 0, `${lang}/${v}: nenhuma cabeça de data`);
          for (const h of heads) assert.equal(h.shown, h.text, `${lang}/${v}: a cabeça de data saiu diferente do texto (#494)`);
        }
        await view(p, "week");
        checks.push(`${lang}: Dia · Semana · Mês · Agenda, com um print de cada, e as cabeças de data como o format.ts as escreve (#494)`);
      }

      // 3. O hover, o ⤢ e o ⤡.
      if (steps.run("3", lang)) {
        await hoverCard(p, "Revisão do Projeto X");
        await p.screenshot({ path: join(shots, "hover.png") });
        { const dark = await ifDark(p, theme, pane, `${lang}: o cartão do hover`); if (dark) checks.push(dark); }
        await p.locator(`${pane} .kn-cal-card .kn-cal-expand`).click();
        await wide(p, "open");
        assert.equal(await p.locator(`${pane} .kn-cal-item[data-open]`).count(), 1, "o item aberto fica marcado");
        for (const t of ["item", "note", "links"]) assert.equal(await p.locator(`${pane} .kn-cal-wide [role="tab"][data-tab="${t}"]`).count(), 1, `a aba ${t}`);
        await p.screenshot({ path: join(shots, "largo.png") });
        { const dark = await ifDark(p, theme, pane, `${lang}: o painel largo`); if (dark) checks.push(dark); }
        await p.locator(`${pane} .kn-cal-collapse`).click();
        await wide(p, "gone");

        // 3. (fim) O aviso livre (T34753): o "🔔 50m" da linha sai no cartão como "50 min antes".
        await show(p, "Pagar a conta");
        await p.locator(item("Pagar a conta")).first().hover({ position: { x: 8, y: 8 } });
        const free = lang === "pt" ? "50 min antes" : "50 min before";
        await p.waitForFunction(([s, t]) => [...document.querySelectorAll(s)].some((e) => e.textContent?.includes(t)), [`${pane} .kn-cal-card .kn-cal-kw`, free] as const, { timeout: 5_000 })
          .catch(async () => assert.fail(`o aviso no cartão: ${await p.locator(`${pane} .kn-cal-card .kn-cal-kw`).allTextContents()}`));
        await p.screenshot({ path: join(shots, "aviso-livre.png") });
        await p.mouse.move(2, 2);
        await p.waitForSelector(`${pane} .kn-cal-card`, { state: "detached" }).catch(() => {});
        checks.push(`${lang}: o "🔔 50m" da linha sai no cartão como "${free}" (T34753)`);
        assert.equal(await p.locator(`${pane} .kn-cal-item[data-open]`).count(), 0, "nenhum item marcado depois do ⤡");
        checks.push(`${lang}: o hover com um só ⤢ no canto, o painel largo com Item · Nota · Ligações, e o ⤡ de volta`);
      }

      // 3a. Lado a lado (ponto 9, spec #34706): amanhã, pelo Dia e pela Semana dele.
      if (steps.run("3a", lang)) {
        const col = `${pane} .kn-cal-col[data-day="${day(1)}"]`;
        const boxes = (titles: string[]) => Promise.all(titles.map(async (t) => {
          const l = p.locator(`${col} .kn-cal-block:has-text("${t}")`);
          return (await l.count()) ? l.boundingBox() : null;
        }));
        /** Nenhuma caixa à vista cobre outra: as do mesmo horário ficam uma ao lado da outra. */
        const apart = (list: ({ x: number; y: number; width: number; height: number } | null)[], what: string) => {
          const b = list.filter((x) => x !== null);
          for (const [i, a] of b.entries()) for (const c of b.slice(i + 1)) {
            const cross = a.x < c.x + c.width - 0.5 && c.x < a.x + a.width - 0.5 && a.y < c.y + c.height - 0.5 && c.y < a.y + a.height - 0.5;
            assert.ok(!cross, `${what}: duas caixas uma sobre a outra (${JSON.stringify([a, c])})`);
          }
        };
        await view(p, "day");
        await p.locator(`${pane} .kn-cal-tool > .kn-cal-ic`, { hasText: "›" }).click();
        await p.waitForSelector(`${col} .kn-cal-block:has-text("${CROWD[0]}")`);
        await show(p, CROWD[0]!);
        const dayBoxes = await boxes(CROWD);
        assert.ok(dayBoxes.every(Boolean), `${lang}/dia: as cinco à vista`);
        assert.equal(await p.locator(`${col} .kn-cal-more`).count(), 0, `${lang}/dia: sem +N no dia largo`);
        apart(dayBoxes, `${lang}/dia`);
        const dayW = (await p.locator(col).boundingBox())!.width;
        for (const b of dayBoxes) assert.ok(b!.width < dayW / 5 + 1 && b!.width > dayW / 5 - 10, `${lang}/dia: um quinto da coluna cada (${b!.width} de ${dayW})`);
        await p.screenshot({ path: join(shots, "lado-a-lado-dia.png") });

        await view(p, "week");
        await p.waitForSelector(`${col} .kn-cal-block:has-text("${PAIR[0]}")`);
        await show(p, CROWD[0]!);
        const colW = (await p.locator(col).boundingBox())!.width;
        // O par: lado a lado, metade da coluna cada, na mesma altura.
        const pair = await boxes(PAIR);
        assert.ok(pair[0] && pair[1], `${lang}/semana: o par à vista`);
        apart(pair, `${lang}/semana, o par`);
        assert.ok(Math.abs(pair[0].y - pair[1].y) < 1 && pair[0].width < colW / 2 && pair[0].width > colW / 2 - 10, `${lang}/semana: o par com metade da coluna (${pair[0].width} de ${colW})`);
        // Os cinco não cabem na coluna da Semana: os de antes ficam lado a lado, e o +N tem o resto.
        const crowd = await boxes(CROWD);
        const shown = crowd.filter(Boolean).length;
        apart(crowd, `${lang}/semana`);
        const more = p.locator(`${col} .kn-cal-more-btn`);
        assert.equal(await more.count(), 1, `${lang}/semana: um +N`);
        assert.equal((await more.textContent())?.trim(), `+${5 - shown}`, `${lang}/semana: o +N conta os escondidos (${shown} à vista)`);
        assert.equal(await more.getAttribute("aria-label"), lang === "pt" ? `Mais ${5 - shown} neste horário` : `${5 - shown} more at this time`);
        apart([...crowd, await more.boundingBox()], `${lang}/semana, com o +N`);
        await p.screenshot({ path: join(shots, "lado-a-lado-semana.png") });
        { const dark = await ifDark(p, theme, pane, `${lang}: lado a lado na Semana`); if (dark) checks.push(dark); }
        await more.click();
        const listed = await p.locator(`${col} .kn-cal-more-list .kn-cal-item b`).allTextContents();
        assert.deepEqual([...listed, ...CROWD.filter((_, i) => crowd[i])].sort(), [...CROWD].sort(), `${lang}/semana: a lista do +N tem os outros`);
        const hidden = listed[0]!;
        await p.screenshot({ path: join(shots, "lado-a-lado-mais.png") });
        { const dark = await ifDark(p, theme, pane, `${lang}: o +N aberto`); if (dark) checks.push(dark); }
        // O cartão de um item da lista.
        await p.locator(`${col} .kn-cal-more-list .kn-cal-item:has-text("${hidden}")`).hover();
        await p.waitForFunction(([s, t]) => document.querySelector(s)?.textContent?.includes(t), [`${pane} .kn-cal-card`, hidden] as const, { timeout: 5_000 });
        if (lang === "pt") {
          // Arrastar um item da lista 1 h para baixo muda a nota; e de volta.
          const note = async () => (await invoke("notes.get", { path: "Casa/Agenda cheia.md" })).content as string;
          const until = async (re: RegExp, what: string) => {
            for (let n = 0; !re.test(await note()); n++) { assert.ok(n < 50, `${what}: ${await note()}`); await Bun.sleep(100); }
          };
          const from = new RegExp(`${hidden} @ ${day(1)} (18:\\d\\d)-19:00`).exec(await note())![1]!;
          // Cada arrastar espera a caixa parar e confere que o aperto pegou o item: um que não pega falha dizendo o que
          // estava sob o ponteiro, não com a nota parada 5 s depois (T36553).
          const drag = async (sel: string, dy: number, what: string) => {
            const b = await settledBox(p, sel, what);
            const [x, y] = [b.x + b.width / 2, b.y + 8];
            await p.mouse.move(x, y);
            await p.mouse.down();
            await p.mouse.move(x, y + dy, { steps: 8 });
            const dragging = await p.locator(`${pane} .kn-cal-item[data-dragging]`).count();
            const hit = dragging ? "" : await under(p, x, y);
            await p.mouse.up();
            assert.ok(dragging, `${lang}: ${what}: o arrastar não pegou o item (sob o ponteiro: ${hit})`);
          };
          await drag(`${col} .kn-cal-more-list .kn-cal-item:has-text("${hidden}")`, 48, "arrastar da lista do +N");
          await until(new RegExp(`${hidden} @ ${day(1)} 19:${from.slice(3)}-20:00`), "arrastar da lista do +N");
          // De volta: o bloco já na hora nova, sem o cartão do hover por cima (o ponteiro parou em cima dele).
          await p.mouse.move(2, 2);
          await p.waitForSelector(`${pane} .kn-cal-card`, { state: "detached" }).catch(() => {});
          const block = `${col} .kn-cal-block:has-text("${hidden}")`;
          await p.locator(block).filter({ hasText: /19:\d\d/ }).first().waitFor({ timeout: 5_000 });
          await drag(block, -48, "arrastar de volta");
          await until(new RegExp(`${hidden} @ ${day(1)} ${from}-19:00`), "arrastar de volta");
          checks.push(`${lang}: arrastar "${hidden}" da lista do +N muda a hora na nota, e de volta`);
        }
        await p.keyboard.press("Escape");
        // O Dia estreito: o +N fica na coluna da direita da grade, e a lista abre para dentro dela, à vista (revisão do T34737).
        // Desde o 9.4 (T34741), o painel do Kiwi recolhe na janela estreita, e o Dia a 480 px cabe 8 lado a lado (o corpo
        // tem 440 px): o passo usa um dia só dele, depois de amanhã, com nove no mesmo horário, e apaga a nota no fim.
        const CHEIO = ["Ligar para o Bruno", "Pagar a luz", "Buscar a encomenda", "Lavar o carro", "Responder a Ana", "Separar as notas", "Regar a horta", "Trocar a lâmpada", "Arrumar a estante"];
        await invoke("notes.create", { folder: "Casa", title: "Dia cheio", content: `# Dia cheio\n\n${CHEIO.map((t) => `- [ ] ${t} @ ${day(2)} 18:00-19:00`).join("\n")}\n` });
        const colCheio = `${pane} .kn-cal-col[data-day="${day(2)}"]`;
        await view(p, "day");
        await p.locator(`${pane} .kn-cal-tool > .kn-cal-ic`, { hasText: "›" }).click();
        await p.waitForSelector(colCheio);
        await p.setViewportSize({ width: 480, height: 800 });
        await p.waitForSelector(`${pane} .kn-cal[data-compact]`);
        const dayMore = p.locator(`${colCheio} .kn-cal-more-btn`);
        await dayMore.waitFor();
        const dayN = (await dayMore.textContent())?.trim();
        // O "+N" no pé da parte à vista: a lista tem de subir para caber na grade (T34741).
        await dayMore.evaluate((el) => el.scrollIntoView({ block: "end" }));
        await dayMore.click();
        const list = p.locator(`${colCheio} .kn-cal-more-list`);
        await list.waitFor();
        const lb = (await list.boundingBox())!;
        const gb = (await p.locator(`${pane} .kn-cal-scroll`).boundingBox())!;
        assert.ok(lb.x >= gb.x - 0.5 && lb.x + lb.width <= gb.x + gb.width + 0.5, `${lang}/dia estreito: a lista dentro da grade (${lb.x}–${lb.x + lb.width} em ${gb.x}–${gb.x + gb.width})`);
        assert.ok(lb.y >= gb.y - 0.5 && lb.y + lb.height <= gb.y + gb.height + 0.5, `${lang}/dia estreito: a lista inteira à vista na altura (${lb.y}–${lb.y + lb.height} em ${gb.y}–${gb.y + gb.height})`);
        assert.ok(await p.evaluate(([x, y, s]) => !!document.elementFromPoint(x, y)?.closest(s), [lb.x + lb.width / 2, lb.y + Math.min(lb.height / 2, 20), ".kn-cal-more-list"] as const), `${lang}/dia estreito: a lista à vista, não cortada`);
        await p.screenshot({ path: join(shots, "lado-a-lado-dia-estreito.png") });
        await p.keyboard.press("Escape");
        await p.setViewportSize({ width: 1300, height: 800 });
        await invoke("notes.delete", { path: "Casa/Dia cheio.md" });
        await p.waitForSelector(`${colCheio} .kn-cal-more-btn`, { state: "detached" });
        await p.locator(`${pane} .kn-cal-tool > .kn-cal-btn`).first().click();
        await p.waitForSelector(item("Revisar o orçamento"));
        checks.push(`${lang}: o Dia estreito (480 px, o painel do Kiwi recolhido) com nove no mesmo horário tem o ${dayN}, e a lista dele abre dentro da grade, à vista`);
        checks.push(`${lang}: lado a lado: as cinco das 18h com um quinto do Dia cada; na Semana, ${shown} à vista e o +${5 - shown} com o resto e o cartão; o par das 20h com metade da coluna`);
      }

      // 3b. O filtro (T32408): esconder um projeto e um tipo, na grade e no painel do Kiwi, e ele fica ao recarregar.
      if (steps.run("3b", lang)) {
        const gone = (sel: string) => p.waitForSelector(sel, { state: "detached" });
        const undated = (t: string) => `${pane} .kn-cal-kiwi-undated li:has-text("${t}")`;
        await p.waitForSelector(undated("Escolher o fornecedor"));
        await p.locator(`${pane} .kn-cal-projects-bt`).click();
        await p.locator(`${pane} .kn-cal-projects [data-project="Projeto X"] input`).uncheck();
        await gone(item("Revisar o orçamento"));
        await gone(undated("Escolher o fornecedor"));
        await p.waitForSelector(item("Revisão do Projeto X"));
        await p.waitForSelector(undated("Levar a geladeira"));
        assert.equal(await p.locator(`${pane} .kn-cal-projects[data-filtered]`).count(), 1, "o botão mostra que há filtro");
        await p.screenshot({ path: join(shots, "filtro-projeto.png") });
        { const dark = await ifDark(p, theme, pane, `${lang}: o filtro por projeto`); if (dark) checks.push(dark); }
        await p.locator(`${pane} .kn-cal-projects [data-project-all] input`).check();
        await p.waitForSelector(item("Revisar o orçamento"));
        await p.keyboard.press("Escape");
        await gone(`${pane} .kn-cal-projects-pop`);
        const meeting = p.locator(`${pane} .kn-cal-legend [data-kind="meeting"]`);
        await meeting.click();
        assert.equal(await meeting.getAttribute("aria-pressed"), "false");
        await gone(item("Revisão do Projeto X"));
        await p.waitForSelector(item("Revisar o orçamento"));
        await p.screenshot({ path: join(shots, "filtro-tipo.png") });
        await p.reload();
        await tab(p, "calendar").click();
        await p.waitForSelector(item("Revisar o orçamento"));
        assert.equal(await p.locator(`${pane} .kn-cal-legend [data-kind="meeting"]`).getAttribute("aria-pressed"), "false", "o filtro fica ao recarregar");
        assert.equal(await p.locator(item("Revisão do Projeto X")).count(), 0, "a reunião segue escondida ao recarregar");
        await p.locator(`${pane} .kn-cal-legend [data-kind="meeting"]`).click();
        await p.waitForSelector(item("Revisão do Projeto X"));
        checks.push(`${lang}: o filtro esconde o Projeto X (na grade e no sem data) e as reuniões, e fica ao recarregar`);
      }

      // 3d. O rodapé do + Novo diz o arquivo de verdade: a pendência vai ao Calendário.md, e a Nota vira uma nota nova com o título (#492).
      if (steps.run("3d", lang)) {
        const where = () => p.locator(`${pane} .kn-cal-newform .kn-cal-where`).innerText();
        await p.locator(`${pane} .kn-cal-new`).click();
        assert.equal(await where(), lang === "pt" ? "Vai para Calendário.md." : "Goes to Calendário.md.");
        await p.locator(`${pane} .kn-cal-newform [data-kind="note"]`).click();
        await p.fill(`${pane} .kn-cal-newform input[name="title"]`, "Plano: Q1");
        await p.selectOption(`${pane} .kn-cal-newform select[name="project"]`, "Projeto X");
        const note = lang === "pt" ? "Vira a nota Projeto X/Plano Q1.md." : "Becomes the note Projeto X/Plano Q1.md.";
        assert.equal(await where(), note, `${lang}: o rodapé da Nota (#492)`);
        // O nome que já existe (#517, T36556): a Projeto X/Pendências.md existe, e o create daria "Pendências 2.md".
        await p.fill(`${pane} .kn-cal-newform input[name="title"]`, "Pendências");
        const taken = lang === "pt" ? "Vira a nota Projeto X/Pendências 2.md." : "Becomes the note Projeto X/Pendências 2.md.";
        await p
          .waitForFunction(([sel, want]) => document.querySelector<HTMLElement>(sel)?.innerText === want, [`${pane} .kn-cal-newform .kn-cal-where`, taken] as const, { timeout: 3_000 })
          .catch(async () => assert.fail(`${lang}: o rodapé com o nome que já existe (#517): ${await where()}`));
        await p.screenshot({ path: join(shots, "novo-nota-nome-livre.png") });
        // De volta a um nome livre, o rodapé volta ao do título na hora, sem o " 2" de antes: a resposta era de outro
        // título (lida logo depois da tecla, antes da resposta nova chegar), e segue assim quando ela chega.
        await p.fill(`${pane} .kn-cal-newform input[name="title"]`, "Plano: Q1");
        assert.equal(await where(), note, `${lang}: o rodapé não fica com o nome livre de outro título`);
        await p.waitForTimeout(400);
        assert.equal(await where(), note, `${lang}: o rodapé de volta ao nome livre, com a resposta nova`);
        await p.screenshot({ path: join(shots, "novo-nota.png") });
        { const dark = await ifDark(p, theme, pane, `${lang}: o + Novo`); if (dark) checks.push(dark); }
        await p.locator(`${pane} .kn-cal-newform button.kn-cal-btn[type="button"]`).click();
        await p.waitForSelector(`${pane} .kn-cal-newform`, { state: "detached" });
        checks.push(`${lang}: o + Novo diz "${note}" com o tipo Nota, "${taken}" quando o nome já existe (#517), e Calendário.md na pendência (#492)`);
      }

      // 3c. Editar à mão no cartão e no painel largo, e apagar com o Desfazer (T34745). No Dia de hoje, onde nada vai
      // para o "+N": no en, o item que o pt esticou até a manhã seguinte (4c) divide a tarde com os dois daqui, e a Semana esconderia um.
      if (steps.run("3c", lang)) {
        await view(p, "day");
        await p.locator(`${pane} .kn-cal-tool > .kn-cal-btn`).first().click();
        await p.waitForSelector(`${pane} .kn-cal-col[data-day="${day(0)}"]`);
        const [E, D] = lang === "pt" ? ["Pintar a cerca", "Trocar a lâmpada"] : ["Lavar o carro", "Podar a roseira"];
        const ed = `${pane} .kn-cal-card .kn-cal-editor`;
        const note = async (path = "Oficina/Edição.md") => ((await invoke("notes.get", { path }).catch(() => ({ content: "" }))).content as string);
        const until = async (ok: (t: string) => boolean | Promise<boolean>, what: string, path?: string) => {
          for (let n = 0; !(await ok(await note(path))); n++) { assert.ok(n < 50, `${lang}: ${what}:\n${await note(path)}`); await Bun.sleep(100); }
        };
        const lineOf = async (title: string, path?: string) => (await note(path)).split("\n").find((l) => l.includes(title)) ?? "";
        const focused = () => p.evaluate(() => { const e = document.activeElement as HTMLInputElement | null; return e ? `${e.className}|${e.name ?? ""}` : ""; });

        // O Editar do cartão abre os campos, com o foco no título.
        await show(p, E);
        await hoverCard(p, E);
        await p.locator(`${pane} .kn-cal-card .kn-cal-edit`).click();
        await p.waitForSelector(`${pane} .kn-cal-card[data-editing]`);
        assert.match(await focused(), /\|title$/, `${lang}: o foco vai ao título`);
        // O título pelo teclado: End, digitar, Enter. O cartão segue aberto e editando (o id muda com o título).
        const E2 = `${E} ${lang === "pt" ? "de novo" : "again"}`;
        await p.keyboard.press("End");
        await p.keyboard.type(lang === "pt" ? " de novo" : " again");
        await p.keyboard.press("Enter");
        await until((t) => t.includes(`${E2} @ ${day(0)} ${lang === "pt" ? "08:00" : "18:00"}`), "o título");
        assert.equal(await p.locator(`${pane} .kn-cal-card[data-editing]`).count(), 1, `${lang}: o cartão segue editando depois do título`);
        // O Esc num campo mudado volta o valor, e o cartão segue editando.
        await p.keyboard.type("xyz");
        await p.keyboard.press("Escape");
        assert.equal(await p.inputValue(`${ed} input[name="title"]`), E2, `${lang}: o Esc volta o título`);
        assert.equal(await p.locator(`${pane} .kn-cal-card[data-editing]`).count(), 1, `${lang}: o Esc no campo não fecha o cartão`);
        // O tipo (a cor).
        await p.locator(`${ed} [data-kind="focus"]`).click();
        await until(async () => /#(foco|focus)\b/.test(await lineOf(E2)), "o tipo");
        assert.equal(await p.locator(`${ed} [data-kind="focus"]`).getAttribute("aria-checked"), "true");
        // O início e o fim: digitar, a seta no fim, e o Enter grava.
        const from = lang === "pt" ? ["09:30", "10:15", "11:15"] : ["19:30", "20:45", "21:45"];
        await p.fill(`${ed} input[name="from"]`, from[0]!);
        await p.fill(`${ed} input[name="to"]`, from[1]!);
        await p.locator(`${ed} input[name="to"]`).focus();
        await p.keyboard.press("ArrowUp");
        assert.equal(await p.inputValue(`${ed} input[name="to"]`), from[2], `${lang}: a seta para cima sobe a hora do fim`);
        await p.keyboard.press("Enter");
        await until(async () => (await lineOf(E2)).includes(`@ ${day(0)} ${from[0]}-${from[2]}`), "o início e o fim");
        // A repetição e o aviso.
        await p.selectOption(`${ed} select[name="repeat"]`, "weekly");
        await until(async () => /🔁 (semana|weekly)/.test(await lineOf(E2)), "a repetição");
        await p.locator(`${ed} [data-notify="30m"]`).click();
        await until(async () => /🔔 30m/.test(await lineOf(E2)), "o aviso");
        // O "outro…": um valor que não serve diz o motivo e não grava; um que serve grava e vira o chip marcado.
        await p.locator(`${ed} [data-notify="other"]`).click();
        await p.waitForSelector(`${ed} input[name="notifyOther"]`);
        await p.keyboard.type("abc");
        await p.waitForSelector(`${ed} .kn-cal-notify-other [role="alert"]`);
        await p.keyboard.press("Enter");
        assert.match(await lineOf(E2), /🔔 30m/, `${lang}: o "outro…" que não serve não grava`);
        await p.fill(`${ed} input[name="notifyOther"]`, lang === "pt" ? "45 min" : "2 hours");
        await p.keyboard.press("Enter");
        const free = lang === "pt" ? "45m" : "2h";
        await until(async () => new RegExp(`🔔 ${free}`).test(await lineOf(E2)), "o aviso livre");
        await p.waitForSelector(`${ed} [data-notify="${free}"][aria-checked="true"]`);
        assert.equal((await p.locator(`${ed} [data-notify="${free}"]`).textContent())?.trim(), lang === "pt" ? "45 min antes" : "2 h before");
        // O texto embaixo da linha: ⌘Enter grava.
        await p.waitForSelector(`${ed} textarea[name="text"]:not([disabled])`);
        await p.locator(`${ed} textarea[name="text"]`).fill(lang === "pt" ? "Comprar a tinta\nLixar antes" : "Buy the soap\nRinse first");
        await p.keyboard.press("Meta+Enter");
        const body = lang === "pt" ? "  Comprar a tinta\n  Lixar antes" : "  Buy the soap\n  Rinse first";
        await until((t) => t.includes(body), "o texto");
        await p.screenshot({ path: join(shots, "editar-cartao.png") });
        { const dark = await ifDark(p, theme, pane, `${lang}: editar no cartão`); if (dark) checks.push(dark); }
        // O projeto leva a linha e o texto para a nota do projeto.
        await p.selectOption(`${ed} select[name="project"]`, "Casa");
        await until((t) => !t.includes(E2), "o projeto tira da nota");
        await until((t) => t.includes(E2) && t.includes(body), "o projeto põe na nota do Casa, com o texto", "Casa/Pendências.md");
        checks.push(`${lang}: no cartão, o título (Enter e Esc), o tipo, o início e o fim (com a seta), a repetição, o aviso, o texto e o projeto vão à nota: ${(await lineOf(E2, "Casa/Pendências.md")).trim()}`);
        await p.keyboard.press("Escape");
        await p.mouse.move(2, 2);

        // No painel largo: o mesmo editor, na aba Item; o dia todo grava no clique.
        await show(p, D);
        await hoverCard(p, D);
        await p.locator(`${pane} .kn-cal-card .kn-cal-expand`).click();
        await wide(p, "open");
        const wed = `${pane} .kn-cal-wide .kn-cal-editor`;
        await p.locator(`${wed} input[name="allDay"]`).check();
        await until(async () => new RegExp(`@ ${day(0)}(?!\\S)`).test(await lineOf(D)) && !/\d\d:\d\d/.test(await lineOf(D)), "o dia todo");
        await p.locator(`${wed} input[name="allDay"]`).uncheck();
        await until(async () => (await lineOf(D)).includes(`@ ${day(0)} 09:00`), "sem o dia todo, 09:00");
        await p.screenshot({ path: join(shots, "editar-painel.png") });
        { const dark = await ifDark(p, theme, pane, `${lang}: editar no painel largo`); if (dark) checks.push(dark); }
        // O Apagar do painel, no fim da aba Item, dá para clicar: a aba rola, e o aviso do Kiwi embaixo não o cobre.
        const hit = await p.evaluate((sel) => {
          const b = document.querySelector<HTMLElement>(sel)!;
          b.scrollIntoView({ block: "nearest" });
          const r = b.getBoundingClientRect();
          const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return at === b || b.contains(at) ? "ok" : `${at?.tagName}.${at?.className}`;
        }, `${wed} [data-delete]`);
        assert.equal(hit, "ok", `${lang}: o Apagar do painel largo está coberto por ${hit}`);

        // A tecla Delete no painel apaga; o Desfazer tem o foco, e o Enter nele põe de volta.
        await p.locator(`${pane} .kn-cal-wide [role="tab"][data-tab="item"]`).focus();
        await p.keyboard.press("Delete");
        await wide(p, "gone");
        await until((t) => !t.includes(D), "a tecla Delete");
        await p.waitForSelector(`${pane} .kn-cal-notice[data-undo]`);
        assert.match(await focused(), /kn-cal-undo/, `${lang}: o foco vai ao Desfazer`);
        await p.screenshot({ path: join(shots, "apagado-desfazer.png") });
        { const dark = await ifDark(p, theme, pane, `${lang}: o Apagado com o Desfazer`); if (dark) checks.push(dark); }
        await p.keyboard.press("Enter");
        await until(async () => (await lineOf(D)).includes(`@ ${day(0)} 09:00`), "o Desfazer");
        await p.waitForSelector(item(D));
        // O botão Apagar do cartão, e o ⌘Z fora dos campos desfaz.
        await show(p, D);
        await hoverCard(p, D);
        await p.locator(`${pane} .kn-cal-card .kn-cal-edit`).click();
        await p.locator(`${ed} [data-delete="item"]`).click();
        await until((t) => !t.includes(D), "o Apagar do cartão");
        await p.waitForSelector(item(D), { state: "detached" });
        await p.keyboard.press("Meta+z");
        await until((t) => t.includes(D), "o ⌘Z");
        await p.waitForSelector(item(D));
        // A tecla Delete no item com o foco, e o ⌘Z de novo.
        await p.locator(item(D)).first().focus();
        await p.keyboard.press("Delete");
        await until((t) => !t.includes(D), "a tecla Delete no item");
        await p.keyboard.press("Meta+z");
        await until((t) => t.includes(D), "o ⌘Z depois do Delete no item");
        await p.waitForSelector(item(D));
        // O "Voltou" diz o item, e o ✕ fecha: os passos de depois começam sem aviso na tela.
        assert.ok((await p.locator(`${pane} .kn-cal-notice`).textContent())?.includes(D), `${lang}: o aviso diz o item que voltou`);
        await p.locator(`${pane} .kn-cal-notice .kn-cal-ic`).click();
        await p.waitForSelector(`${pane} .kn-cal-notice`, { state: "detached" });
        checks.push(`${lang}: no painel largo, o dia todo liga e desliga; a tecla Delete (no painel e no item) e o Apagar do cartão apagam, e o Desfazer (Enter no foco) e o ⌘Z põem de volta`);

        // A data ou a hora de uma vez da repetição perguntam: só esta vez ou a série (lead #35115). No Dia da 3ª vez (depois de amanhã é a 1ª).
        {
          const R = lang === "pt" ? "Molhar a horta" : "Alimentar o peixe";
          const rot = "Oficina/Rotina.md";
          const h0 = lang === "pt" ? "07:00" : "06:00";
          const [h1, h2] = lang === "pt" ? ["09:30", "10:15"] : ["08:30", "09:15"];
          const series = async () => (await note(rot)).split("\n").find((l) => l.includes(R) && l.includes("🔁")) ?? "";
          const next = () => p.locator(`${pane} .kn-cal-tool > .kn-cal-ic`, { hasText: "›" }).click();
          const editOn = async (d: number) => {
            await p.keyboard.press("Escape");
            await p.mouse.move(2, 2);
            await p.locator(`${pane} .kn-cal-tool > .kn-cal-btn`).first().click();
            for (let i = 0; i < d; i++) await next();
            await p.waitForSelector(`${pane} .kn-cal-col[data-day="${day(d)}"]`);
            await show(p, R);
            await hoverCard(p, R);
            await p.locator(`${pane} .kn-cal-card .kn-cal-edit`).click();
            await p.waitForSelector(`${pane} .kn-cal-card[data-editing]`);
          };
          const ask = `${ed} .kn-cal-ed-ask`;
          await editOn(4);
          // O Esc na pergunta volta a hora, e a nota não muda.
          const before = await series();
          assert.ok(before.includes(`@ ${day(2)} ${h0}`), `${lang}: a série de depois de amanhã: ${before}`);
          await p.fill(`${ed} input[name="from"]`, h1);
          await p.locator(`${ed} input[name="from"]`).press("Enter");
          await p.waitForSelector(ask);
          assert.equal(await p.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.scope), "once", `${lang}: o foco vai ao "só esta vez"`);
          await p.keyboard.press("Escape");
          await p.waitForSelector(ask, { state: "detached" });
          assert.equal(await p.inputValue(`${ed} input[name="from"]`), h0, `${lang}: o Esc na pergunta volta a hora`);
          assert.equal(await p.locator(`${pane} .kn-cal-card[data-editing]`).count(), 1, `${lang}: o Esc na pergunta não fecha o cartão`);
          assert.equal(await series(), before, `${lang}: o Esc não grava`);
          // Só esta vez: a 3ª vez ganha o ⏭ na série e uma linha só dela; a 1ª e a 2ª ficam.
          await p.fill(`${ed} input[name="from"]`, h1);
          await p.locator(`${ed} input[name="from"]`).press("Enter");
          await p.locator(`${ask} [data-scope="once"]`).click();
          await until((t) => t.includes(`${R} @ ${day(4)} ${h1}`) && t.includes(`⏭ ${day(4)}`), "só esta vez", rot);
          assert.ok((await series()).includes(`@ ${day(2)} ${h0}`), `${lang}: a série fica na hora de antes: ${await series()}`);
          await p.screenshot({ path: join(shots, "repeticao-so-esta-vez.png") });
          // A série: na 4ª vez, todas andam para a hora nova, e o ⏭ da 3ª fica.
          await editOn(5);
          await p.fill(`${ed} input[name="from"]`, h2);
          await p.locator(`${ed} input[name="from"]`).press("Enter");
          await p.locator(`${ask} [data-scope="series"]`).click();
          await until(async () => (await series()).includes(`@ ${day(2)} ${h2}`) && (await series()).includes(`⏭ ${day(4)}`), "a série", rot);
          checks.push(`${lang}: a hora de uma vez da repetição pergunta; o Esc volta, "só esta vez" muda a 3ª (⏭ e uma linha só dela) e "a série" leva todas: ${(await series()).trim()}`);
          // O foco sai do cartão (o botão da pergunta sumiu) e o mouse sai: o cartão some sozinho.
          await p.mouse.move(2, 2);
          await p.waitForSelector(`${pane} .kn-cal-card`, { state: "detached", timeout: 5_000 });
          await p.locator(`${pane} .kn-cal-tool > .kn-cal-btn`).first().click();
        }
        await view(p, "week");
      }

      // 5. Criar no vazio e esticar a borda de cima (spec #34706, ponto 5, T34748), no Dia de hoje: o clique às 9:35 abre o
      // rascunho das 9:30 às 10:00 com o formulário ao lado, e o Enter cria; arrastar das 7:05 às 8:20 marca 7:00–8:30, e o
      // Esc desiste sem gravar; o vazio de um dia do Mês abre o + Novo nele; a borda de cima puxa o começo 1 h para cima.
      if (steps.run("5", lang)) {
        const title = lang === "pt" ? "Almoço com o Rui" : "Lunch with Rui";
        const cal = async () => ((await invoke("notes.get", { path: "Calendário.md" }).catch(() => ({ content: "" }))).content as string);
        const calHas = async (re: RegExp, what: string) => {
          for (let n = 0; !re.test(await cal()); n++) { assert.ok(n < 50, `${lang}: ${what}: ${await cal()}`); await Bun.sleep(100); }
        };
        const form = `${pane} .kn-cal-newform`;
        // O que o passo 5 cria sai no fim dele, para a rodada da outra língua clicar no mesmo vazio.
        const calAtStart = await cal();
        const before = (await p.locator(`${pane} .kn-cal`).getAttribute("data-view")) as (typeof VIEWS)[number];
        await view(p, "day");
        await p.locator(`${pane} .kn-cal-scroll`).evaluate((el) => { el.scrollTop = 6 * 48; });
        const col = p.locator(`${pane} .kn-cal-col[data-day="${day(0)}"]`);
        const yAt = async (h: number) => { const b = await col.boundingBox(); assert.ok(b); return { x: b.x + b.width / 2, y: b.y + h * 48 }; };

        // 5a. O clique.
        const c = await yAt(9 + 35 / 60);
        await p.mouse.click(c.x, c.y);
        await p.waitForSelector(form);
        assert.deepEqual(
          [await p.inputValue(`${form} input[name="day"]`), await p.inputValue(`${form} input[name="time"]`), await p.inputValue(`${form} input[name="end"]`)],
          [day(0), "09:30", "10:00"],
          `${lang}: o clique às 9:35 abre 9:30–10:00`,
        );
        const draft = p.locator(`${pane} .kn-cal-draft`);
        assert.equal((await draft.innerText()).replace(/\s+/g, " ").trim(), `${lang === "pt" ? "(sem título)" : "(no title)"} 09:30–10:00`);
        // O innerText lê também o texto cortado: a hora tem de caber dentro da caixa do rascunho de meia hora (#35166).
        {
          const [box, hour] = [await draft.boundingBox(), await draft.locator("span").boundingBox()];
          assert.ok(box && hour && hour.y >= box.y - 0.5 && hour.y + hour.height <= box.y + box.height + 0.5 && hour.x + hour.width <= box.x + box.width + 0.5, `${lang}: a hora do rascunho fica à vista: ${JSON.stringify({ box, hour })}`);
        }
        const [db, fb] = [await draft.boundingBox(), await p.locator(form).boundingBox()];
        // No Dia, o rascunho tem a largura toda: o formulário fica à direita, sem cobrir o começo dele (o título e a hora).
        assert.ok(db && fb && (fb.x >= db.x + 160 || fb.x + fb.width <= db.x), `${lang}: o formulário abre ao lado do rascunho, sem cobrir o começo dele: ${JSON.stringify({ db, fb })}`);
        assert.ok(Math.abs(fb.y - db.y) < 2 || fb.y + fb.height <= 800, `${lang}: o formulário fica na altura do rascunho ou dentro da janela`);
        assert.equal(await p.evaluate(() => (document.activeElement as HTMLInputElement | null)?.name), "title", "o foco já está no título");
        assert.equal(await p.isChecked(`${form} input[name="allDay"]`), false, `${lang}: com a hora do vazio, o Dia todo vem desmarcado (#531)`);
        // O aviso no + Novo (régua 11.7): a Pendência vem sem aviso; com "30 min antes", o item sai com a marca do Kiwi.
        assert.equal(await p.inputValue(`${form} select[name="notify"]`), "none", `${lang}: a Pendência vem sem aviso`);
        // O aviso segue o padrão do tipo até a pessoa escolher: a Reunião avisa 10 min antes, e a Pendência volta a não avisar.
        await p.click(`${form} .kn-cal-kinds [data-kind="meeting"]`);
        assert.equal(await p.inputValue(`${form} select[name="notify"]`), "10m", `${lang}: a Reunião vem com o aviso de 10 min`);
        await p.click(`${form} .kn-cal-kinds [data-kind="task"]`);
        assert.equal(await p.inputValue(`${form} select[name="notify"]`), "none", `${lang}: de volta à Pendência, sem aviso`);
        await p.selectOption(`${form} select[name="notify"]`, "30m");
        await p.locator(`${form} input[name="title"]`).focus();
        await p.keyboard.type(title);
        await p.screenshot({ path: join(shots, "criar-clicando.png") });
        await p.keyboard.press("Enter");
        await p.waitForSelector(form, { state: "detached" });
        await calHas(new RegExp(`${title} @ ${day(0)} 09:30-10:00`), "o Enter cria 9:30–10:00");
        await p.waitForSelector(item(title));
        assert.equal(await draft.count(), 0, "o rascunho sai junto com o formulário");
        assert.equal(await p.locator(`${item(title)} .kn-cal-kiwi-mark`).count(), 1, `${lang}: o aviso escolhido no + Novo vai para o item (régua 11.7)`);
        checks.push(`${lang}: o clique às 9:35 no vazio abre o rascunho 09:30–10:00 com o formulário ao lado, e o Enter cria "${title}" no Calendário.md, com o aviso de 30 min escolhido no + Novo`);

        // 5b. O arrastar, e o Esc.
        const a0 = await yAt(7 + 5 / 60);
        await p.mouse.move(a0.x, a0.y);
        await p.mouse.down();
        await p.mouse.move(a0.x, a0.y + (75 / 60) * 48, { steps: 8 });
        // O rascunho se redesenha no quadro seguinte ao último move: ler na hora pegava às vezes o 08:15 do passo anterior
        // (T36297). Espera o texto, até 3 s.
        const span = () => draft.innerText().then((t) => t.replace(/\s+/g, " ").trim().slice(-11));
        await p
          .waitForFunction((sel) => (document.querySelector<HTMLElement>(sel)?.innerText ?? "").replace(/\s+/g, " ").trim().endsWith("07:00–08:30"), `${pane} .kn-cal-draft`, { timeout: 3_000 })
          .catch(async () => assert.fail(`${lang}: o rascunho acompanha o arrastar: ${await span()}`));
        await p.mouse.up();
        await p.waitForSelector(form);
        assert.deepEqual([await p.inputValue(`${form} input[name="time"]`), await p.inputValue(`${form} input[name="end"]`)], ["07:00", "08:30"], `${lang}: arrastar das 7:05 às 8:20 marca 7:00–8:30`);
        await p.screenshot({ path: join(shots, "criar-arrastando.png") });
        const was = await cal();
        await p.keyboard.press("Escape");
        await p.waitForSelector(form, { state: "detached" });
        assert.equal(await draft.count(), 0, "o Esc tira o rascunho");
        await Bun.sleep(300);
        assert.equal(await cal(), was, "o Esc não grava nada");
        checks.push(`${lang}: arrastar das 7:05 às 8:20 no vazio marca 07:00–08:30, e o Esc desiste sem gravar`);

        // 5c. A meia hora é curta e só tem a borda de baixo (#35166): ela leva o fim às 10:30, e o item de 1 h ganha a de
        // cima, que puxa o começo 1 h para cima; o fim fica.
        assert.equal(await p.locator(`${item(title)} .kn-cal-resize-top`).count(), 0, `${lang}: a meia hora não tem a borda de cima`);
        await p.locator(item(title)).first().hover();
        const bb = await settledBox(p, `${item(title)} .kn-cal-resize:not(.kn-cal-resize-top)`, `${lang}: a borda de baixo`);
        await p.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2);
        await p.mouse.down();
        await p.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2 + 24, { steps: 6 });
        await p.mouse.up();
        await calHas(new RegExp(`${title} @ ${day(0)} 09:30-10:30`), "a borda de baixo leva o fim para 10:30");
        await p.locator(item(title)).first().hover();
        const tb = await settledBox(p, `${item(title)} .kn-cal-resize-top`, `${lang}: a borda de cima`);
        await p.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2);
        await p.mouse.down();
        await p.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2 - 48, { steps: 8 });
        await p.mouse.up();
        await calHas(new RegExp(`${title} @ ${day(0)} 08:30-10:30`), "a borda de cima puxa o começo para 8:30");
        await p.screenshot({ path: join(shots, "esticar-comeco.png") });
        checks.push(`${lang}: a meia hora de "${title}" só tem a borda de baixo, que leva o fim às 10:30; com 1 h, a borda de cima puxa o começo para 08:30 e deixa o fim às 10:30`);

        // 5c'. O item curto (meia hora, 21 px) se arrasta por perto do título: sem a borda de cima, apertar a 3 px do topo
        // move o item, não estica o começo (#35166). Um item só deste passo, no Calendário.md, que o fim do passo 5 desfaz.
        {
          const short = lang === "pt" ? "Ligar para o Rui" : "Call Rui";
          await invoke("calendar.create", { kind: "task", title: short, project: null, start: `${day(0)}T12:00`, end: null, allDay: false, notify: "none", repeat: null });
          await calHas(new RegExp(`${short} @ ${day(0)} 12:00`), "o item de meia hora do passo");
          // Sem o cartão do hover de antes por cima, e o item da coluna de hoje (não o da lista do painel).
          await p.mouse.move(2, 2);
          await p.waitForSelector(`${pane} .kn-cal-card`, { state: "detached" }).catch(() => {});
          const box = p.locator(`${pane} .kn-cal-col[data-day="${day(0)}"] .kn-cal-item:has-text("${short}")`).first();
          await box.waitFor();
          await box.scrollIntoViewIfNeeded();
          const sb = await box.boundingBox();
          assert.ok(sb && sb.height < 34, `${lang}: "${short}" é curto: ${JSON.stringify(sb)}`);
          assert.equal(await box.locator(".kn-cal-resize-top").count(), 0, `${lang}: o item curto não tem a borda de cima`);
          const hit = await p.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return `${e?.className} | ${e?.closest(".kn-cal-item")?.textContent ?? "fora de um item"}`; }, [sb.x + sb.width / 2, sb.y + 3] as const);
          assert.ok(hit.includes(short) && !hit.includes("kn-cal-resize"), `${lang}: a 3 px do topo cai no corpo de "${short}": ${hit}`);
          await p.mouse.move(sb.x + sb.width / 2, sb.y + 3);
          await p.mouse.down();
          await p.mouse.move(sb.x + sb.width / 2, sb.y + 3 + 48, { steps: 8 });
          await p.mouse.up();
          await calHas(new RegExp(`${short} @ ${day(0)} 13:00`), `apertar a 3 px do topo move "${short}" para 13:00`);
          checks.push(`${lang}: apertar a 3 px do topo de "${short}" (meia hora) e arrastar 1 h move o item para 13:00`);
        }

        // 5d. O vazio de um dia do Mês: o + Novo abre naquele dia, sem hora, com o dia marcado.
        await view(p, "month");
        const cell = p.locator(`${pane} .kn-cal-cell[data-day="${day(3)}"]`);
        // O Mês rola: o locator traz o dia para a vista antes do clique, no canto de baixo, longe dos itens.
        await cell.scrollIntoViewIfNeeded();
        const cb = await cell.boundingBox();
        assert.ok(cb);
        await cell.click({ position: { x: cb.width - 6, y: cb.height - 6 } });
        await p.waitForSelector(form);
        assert.deepEqual([await p.inputValue(`${form} input[name="day"]`), await p.inputValue(`${form} input[name="time"]`)], [day(3), ""], `${lang}: o vazio do Mês abre o + Novo no dia`);
        assert.equal(await cell.getAttribute("data-drafting"), "", "o dia fica marcado");
        // #531: sem hora, o Dia todo vem marcado à vista, e a hora vazia não mostra o "12:30" do WebKit.
        assert.equal(await p.isChecked(`${form} input[name="allDay"]`), true, `${lang}: sem hora, o Dia todo vem marcado (#531)`);
        // O WebKit não calcula o estilo do ::-webkit-datetime-edit pelo getComputedStyle: confere a marca no campo e a regra
        // que a usa, na folha de estilos de verdade.
        assert.equal(await p.getAttribute(`${form} input[name="time"]`, "data-empty"), "", `${lang}: a hora vazia ganha a marca (#531)`);
        // O que apaga os números é o text-fill do próprio input: o ::-webkit-datetime-edit só apagava os dois-pontos (T34748).
        for (const f of ["time", "end"]) {
          const fill = await p.locator(`${form} input[name="${f}"]`).evaluate((el) => getComputedStyle(el).webkitTextFillColor);
          assert.equal(fill, "rgba(0, 0, 0, 0)", `${lang}: o ${f} vazio fica em branco, não "12:30" (#531): ${fill}`);
        }
        assert.ok(Number(await p.locator(`${form} input[name="end"]`).evaluate((el) => getComputedStyle(el).opacity)) < 0.6, `${lang}: o Até desligado parece desligado (#531)`);
        await p.screenshot({ path: join(shots, "criar-no-mes.png") });
        // Desmarcar o Dia todo põe a próxima hora cheia; marcar de novo apaga a hora.
        await p.locator(`${form} input[name="allDay"]`).uncheck();
        assert.match(await p.inputValue(`${form} input[name="time"]`), /^\d\d:00$/, `${lang}: desmarcar o Dia todo põe uma hora (#531)`);
        await p.locator(`${form} input[name="allDay"]`).check();
        assert.equal(await p.inputValue(`${form} input[name="time"]`), "", `${lang}: marcar o Dia todo apaga a hora (#531)`);
        // O Esc logo depois do clique na caixa ainda fecha (o WebKit não dá o foco à caixa clicada).
        await p.keyboard.press("Escape");
        await p.waitForSelector(form, { state: "detached" });
        await view(p, before);
        checks.push(`${lang}: o clique no vazio do dia ${day(3)} no Mês abre o + Novo nele, com o Dia todo marcado e a hora em branco (#531), e o Esc fecha`);

        // 5e. Criar com o tipo escondido pelo filtro (régua 10.9): o aviso diz, e o Mostrar tira o filtro do tipo.
        // No Dia de hoje, onde nada vai para o "+N": no en, a tarde de hoje já tem os itens do 3c e o esticado do 4c.
        await view(p, "day");
        await p.waitForSelector(`${pane} .kn-cal-col[data-day="${day(0)}"]`);
        const hidden = lang === "pt" ? "Ideia escondida" : "Hidden idea";
        const legendTask = p.locator(`${pane} .kn-cal-legend button[data-kind="task"]`);
        await legendTask.click();
        assert.equal(await legendTask.getAttribute("aria-pressed"), "false", "a Pendência escondida");
        await p.locator(`${pane} .kn-cal-new`).click();
        await p.fill(`${form} input[name="title"]`, hidden);
        await p.fill(`${form} input[name="day"]`, day(0));
        await p.fill(`${form} input[name="time"]`, "18:00");
        await p.locator(`${form} input[name="title"]`).press("Enter");
        await p.waitForSelector(form, { state: "detached" });
        const warn = p.locator(`${pane} .kn-cal-notice[data-hidden-new]`);
        await warn.waitFor();
        const said = lang === "pt" ? `“${hidden}” foi criado, mas o filtro esconde esse item.` : `“${hidden}” was created, but the filter hides it.`;
        assert.ok((await warn.innerText()).includes(said), `${lang}: o aviso do item escondido: ${await warn.innerText()}`);
        assert.equal(await p.locator(item(hidden)).count(), 0, "escondido pelo filtro");
        await p.screenshot({ path: join(shots, "criado-escondido.png") });
        await warn.locator("button.kn-cal-btn").click();
        await p.waitForSelector(item(hidden));
        assert.equal(await legendTask.getAttribute("aria-pressed"), "true", "o Mostrar tira o filtro da Pendência");
        assert.equal(await warn.count(), 0, "o aviso sai");
        checks.push(`${lang}: criar "${hidden}" com a Pendência escondida avisa "${said}", e o Mostrar põe o item e o tipo à vista (régua 10.9)`);
        await view(p, before);
        const calNow = await invoke("notes.get", { path: "Calendário.md" });
        if (calAtStart) await invoke("notes.save", { path: "Calendário.md", content: calAtStart, baseVersion: calNow.version });
        else await invoke("notes.delete", { path: "Calendário.md" });
        await p.waitForSelector(item(title), { state: "detached" });
      }

      if (lang === "en") {
        // O item que o pt esticou até a manhã seguinte (4c), em inglês: o bloco e o cartão com o (+1 day) (T34131).
        if (steps.run("4c", lang, { after: "pt" })) {
          const end = ((await invoke("notes.get", { path: "Projeto X/Pendências.md" })).content as string).match(/@ \S+ 11:00-(\d\d:\d\d)/)?.[1];
          assert.ok(end, "o fim que o 4c do pt gravou");
          await plusOneDay(p, `11:00–${end} (+1 day)`);
          await p.screenshot({ path: join(shots, "mais-um-dia.png") });
          checks.push(`${lang}: o item que passa da meia-noite mostra 11:00–${end} (+1 day) no bloco e no cartão`);
        }

        // O motivo do título com a tag do tipo (#493), em inglês; o Cancelar fecha sem criar.
        if (steps.run("4b", lang)) {
          await p.locator(`${pane} .kn-cal-new`).click();
          await p.fill(`${pane} .kn-cal-newform input[name="title"]`, "Plan the #focus block");
          const why = p.locator(`${pane} .kn-cal-newform .kn-cal-title-problem`);
          await why.waitFor();
          assert.equal((await why.textContent())?.trim(), "The title can’t have “#focus”: in the note, it sets the item’s kind, alert, repetition or date.");
          assert.ok(await p.locator(`${pane} .kn-cal-newform button[type="submit"]`).isDisabled(), "Create is off");
          await p.locator(`${pane} .kn-cal-newform`).screenshot({ path: join(shots, "titulo-com-tag.png") });
          await p.locator(`${pane} .kn-cal-newform button[type="button"].kn-cal-btn`).click();
          assert.equal(await p.locator(`${pane} .kn-cal-newform`).count(), 0, "o Cancelar fecha o + Novo");
          checks.push(`${lang}: o + Novo com "Plan the #focus block" mostra o motivo em inglês e desliga o Create`);
        }
      }

      if (lang === "pt") {
        // 4a. Arrastar uma hora para baixo muda a hora na linha da nota; esticar a borda põe o fim.
        const line = async () => ((await invoke("notes.get", { path: "Projeto X/Pendências.md" })).content as string).split("\n")[2];
        const until = async (re: RegExp, what: string) => {
          for (let n = 0; !re.test(await line()); n++) { assert.ok(n < 50, `${what}: ${await line()}`); await Bun.sleep(100); }
        };
        const drag = async (sel: string, dy: number) => {
          await show(p, "Revisar o orçamento");
          const b = await settledBox(p, sel, `${lang}: o 4a`);
          const [x, y] = [b.x + b.width / 2, sel.includes("resize") ? b.y + b.height / 2 : b.y + 8];
          await p.mouse.move(x, y);
          await p.mouse.down();
          await p.mouse.move(x, y + dy, { steps: 8 });
          await p.mouse.up();
        };
        if (steps.run("4a", lang)) {
          await drag(item("Revisar o orçamento"), 48);
          await until(new RegExp(`@ ${day(0)} 11:00`), "arrastar 1 h");
          await p.locator(item("Revisar o orçamento")).first().hover();
          await drag(`${item("Revisar o orçamento")} .kn-cal-resize:not(.kn-cal-resize-top)`, 48);
          await until(new RegExp(`@ ${day(0)} 11:00-\\d\\d:\\d\\d`), "esticar a borda");
          checks.push(`${lang}: arrastar muda a hora na nota (${(await line()).trim()}), e esticar põe o fim`);
        }

        // 4c. Esticar até a manhã seguinte (#480): a nota fica com o fim no dia seguinte, antes da hora do começo, e a tela
        // não mostra o "Não consegui gravar". 20 h passam da janela: o resto do gesto vai à window, onde a tela escuta o
        // pointermove e o pointerup depois do pointerdown na borda. Com 24 h ou mais, o item vira uma barra fora da grade
        // (T34781): isso é do calendar-multiday-check.
        if (steps.run("4c", lang)) {
          await show(p, "Revisar o orçamento");
          await p.locator(item("Revisar o orçamento")).first().hover();
          const rb = await settledBox(p, `${item("Revisar o orçamento")} .kn-cal-resize:not(.kn-cal-resize-top)`, `${lang}: o 4c`);
          const [rx, ry] = [rb.x + rb.width / 2, rb.y + rb.height / 2];
          await p.mouse.move(rx, ry);
          await p.mouse.down();
          await p.mouse.move(rx, ry + 40, { steps: 4 });
          await p.evaluate(([x, y]) => {
            dispatchEvent(new PointerEvent("pointermove", { clientX: x, clientY: y, bubbles: true }));
            dispatchEvent(new PointerEvent("pointerup", { clientX: x, clientY: y, bubbles: true }));
          }, [rx, ry + 20 * 48] as const);
          await p.mouse.up();
          await until(new RegExp(`@ ${day(0)} 11:00-0\\d:\\d\\d`), "esticar 20 h vai à manhã seguinte");
          const end = (await line()).match(/11:00-(\d\d:\d\d)/)![1];
          await Bun.sleep(300);
          // O texto do aviso só para a mensagem, sem esperar: o `textContent()` de um aviso que não existe esperava os 30 s do
          // Playwright a cada execução, mesmo com o passo certo (T35326, lead #35388).
          const notices = await p.locator(`${pane} .kn-cal-notice`).allTextContents();
          assert.deepEqual(notices, [], `sem o aviso de erro: ${notices.join(" · ")}`);
          // O bloco e o cartão dizem que o fim é no dia seguinte (T34131): sem isso, 11:00–11:00 parecia duração zero.
          await plusOneDay(p, `11:00–${end} (+1 dia)`);
          await p.screenshot({ path: join(shots, "esticar-manha-seguinte.png") });
          checks.push(`${lang}: esticar até a manhã seguinte (${(await line()).trim()}), sem aviso de erro, e o bloco e o cartão dizem 11:00–${end} (+1 dia)`);
        }

        // 4d. O Sim da "atrasada" numa pendência repetida (#485). O painel usa o relógio de verdade, e outra pendência pode ser
        // a atrasada mais nova: o "Agora não" nas outras até a sugestão ser a da Rotina.
        if (steps.run("4d", lang)) {
          const sug = `${pane} .kn-cal-kiwi-sug`;
          const sugItem = () => p.locator(sug).getAttribute("data-item", { timeout: 5_000 }).catch(() => null);
          const rotina = async () => (await invoke("notes.get", { path: "Casa/Rotina.md" })).content as string;
          for (let n = 0; ; n++) {
            await p.waitForSelector(`${sug}[data-rule="overdue"]`);
            const was = await sugItem();
            if (was?.includes("Rotina.md")) break;
            assert.ok(n < 8, `a sugestão da pendência repetida não apareceu: ${was}`);
            await p.locator(`${sug} [data-action="dismiss"]`).click();
            await p.waitForFunction(([s, w]) => document.querySelector(s)?.getAttribute("data-item") !== w, [sug, was] as const);
          }
          const asked = (await sugItem())!;
          const vez = asked.split("~")[1]!;
          await p.locator(`${sug} [data-action="accept"]`).click();
          // A nota: a série ganha o ⏭ da vez, e a linha avulsa leva a vez para amanhã, 9h. A hora da série não muda.
          for (let n = 0; !(await rotina()).includes(`- [ ] Regar as plantas @ ${day(1)} 09:00\n`); n++) { assert.ok(n < 50, await rotina()); await Bun.sleep(100); }
          assert.ok((await rotina()).includes(`- [ ] Regar as plantas @ ${day(-3)} 00:00 🔁 dia ⏭ ${vez}\n`), await rotina());
          // A vez anterior segue aberta e atrasada (a pendência segura a série, #483): sem a resposta guardada, ela voltaria.
          const antes = (await invoke("calendar.items", { from: day(-3), to: vez })).items as { title: string; start: string; done?: boolean }[];
          assert.ok(antes.some((i) => i.title === "Regar as plantas" && !i.done), "a vez anterior está aberta");
          // A sugestão sai da vez respondida, e por 1 s nenhuma vez da Rotina volta (o painel relê depois do Sim).
          await p.waitForFunction(([s, w]) => document.querySelector(s)?.getAttribute("data-item") !== w, [sug, asked] as const);
          // Só a atrasada conta: o "prazo sem aviso" da vez de amanhã da mesma série é outra regra e pode vir (T34748; antes, os
          // itens que o passo 5 deixava às 18:00 de hoje chegavam primeiro nessa regra e a escondiam).
          for (let n = 0; n < 10; n++) {
            const now = await p.locator(sug).getAttribute("data-item", { timeout: 100 }).catch(() => null);
            const rule = now ? await p.locator(sug).getAttribute("data-rule", { timeout: 100 }).catch(() => null) : null;
            assert.ok(!(rule === "overdue" && now?.includes("Rotina.md")), `a atrasada voltou na vez anterior: ${now}`);
            await Bun.sleep(100);
          }
          await p.screenshot({ path: join(shots, "sim-repeticao.png") });
          checks.push(`${lang}: o Sim da atrasada na pendência repetida põe o ⏭ ${vez} e a linha de amanhã, 9h, e a sugestão não volta na vez anterior (#485)`);
        }

        // 4e. Na Agenda (14 dias, a série inteira à vista): as Ligações do Café mostram o "Tomar água" uma vez só (#532), e o
        // Adiar numa vez leva só ela para o dia seguinte; a série continua começando amanhã (#530).
        if (steps.run("4e", lang)) {
          await view(p, "agenda");
          const habitos = async () => (await invoke("notes.get", { path: "Casa/Hábitos.md" })).content as string;
          const water = `${pane} .kn-cal-item[data-path="Casa/Hábitos.md"][data-id$="~${day(2)}"]`;
          await p.waitForSelector(water);
          // A Agenda lê os 14 dias depois da troca: até lá, a lista ainda é a da Semana, que já tem a vez de depois de
          // amanhã. Espera a série inteira, e não só o 1º item (T35893).
          const series = `${pane} .kn-cal-item:has-text("Tomar água")`;
          const count = ([s, t]: readonly [string, string]) => [...document.querySelectorAll(s)].filter((e) => e.textContent?.includes(t)).length >= 10;
          await p.waitForFunction(count, [`${pane} .kn-cal-item`, "Tomar água"] as const, { timeout: 5_000 })
            .catch(async () => assert.fail(`a série na Agenda: ${await p.locator(series).count()} vezes`));
          await hoverCard(p, "Café com a Ana");
          await p.locator(`${pane} .kn-cal-card .kn-cal-expand`).click();
          await wide(p, "open");
          await p.locator(`${pane} .kn-cal-wide [role="tab"][data-tab="links"]`).click();
          await p.waitForSelector(`${pane} .kn-cal-links`);
          const links = await p.locator(`${pane} .kn-cal-links .kn-cal-link-row`).allTextContents();
          assert.equal(links.filter((l) => l.includes("Tomar água")).length, 1, `as Ligações: ${links}`);
          await p.screenshot({ path: join(shots, "ligacoes-repeticao.png") });
          await p.locator(`${pane} .kn-cal-collapse`).click();
          await wide(p, "gone");
          await p.locator(water).hover({ position: { x: 8, y: 8 } });
          await p.waitForSelector(`${pane} .kn-cal-card`);
          await p.locator(`${pane} .kn-cal-card .kn-cal-btn`, { hasText: "Adiar" }).click();
          for (let n = 0; !(await habitos()).includes(`- [ ] Tomar água @ ${day(3)} 08:00\n`); n++) { assert.ok(n < 50, await habitos()); await Bun.sleep(100); }
          assert.ok((await habitos()).includes(`- [ ] Tomar água @ ${day(1)} 08:00 🔁 dia ⏭ ${day(2)}\n`), await habitos());
          await p.waitForSelector(water, { state: "detached" });
          await view(p, "week");
          checks.push(`${lang}: as Ligações do Café mostram o "Tomar água" uma vez (#532), e o Adiar na vez de ${day(2)} põe o ⏭ e a linha avulsa de ${day(3)}, com a série em ${day(1)} (#530)`);
        }

        // 4f. A faixa do dia todo com teto (10.8): no Dia de daqui a 3 dias, dois à vista e o "+3"; o "+3" abre os cinco, e o
        // "Mostrar menos" fecha.
        if (steps.run("4f", lang)) {
          await view(p, "day");
          const strip = `${pane} .kn-cal-allday-cell[data-day="${day(3)}"]`;
          for (let n = 0; !(await p.locator(strip).count()); n++) {
            assert.ok(n < 4, "o Dia de daqui a 3 dias");
            await p.locator(`${pane} .kn-cal-tool > .kn-cal-ic`, { hasText: "›" }).click();
            await Bun.sleep(150);
          }
          const chips = p.locator(`${strip} .kn-cal-chip`);
          await p.waitForFunction((sel) => document.querySelectorAll(sel).length === 2, `${strip} .kn-cal-chip`);
          const stripMore = p.locator(`${strip} .kn-cal-allday-more`);
          assert.equal((await stripMore.textContent())?.trim(), "+3", "o +N da faixa");
          assert.equal(await stripMore.getAttribute("aria-label"), lang === "pt" ? "Mais 3 no dia todo" : "3 more all day");
          await p.screenshot({ path: join(shots, "dia-todo-teto.png") });
          await stripMore.click();
          await p.waitForFunction((sel) => document.querySelectorAll(sel).length === 5, `${strip} .kn-cal-chip`);
          const less = p.locator(`${strip} .kn-cal-allday-less`);
          assert.equal((await less.textContent())?.trim(), lang === "pt" ? "Mostrar menos" : "Show less");
          await p.screenshot({ path: join(shots, "dia-todo-aberto.png") });
          await less.click();
          await p.waitForFunction((sel) => document.querySelectorAll(sel).length === 2, `${strip} .kn-cal-chip`);
          assert.equal(await chips.count(), 2);
          await p.locator(`${pane} .kn-cal-tool > .kn-cal-btn`).first().click();
          await view(p, "week");
          checks.push(`${lang}: a faixa do dia todo com cinco mostra dois e o +3, abre os cinco e fecha pelo Mostrar menos (10.8)`);
        }

        // 4b. O + Novo, sem projeto, cria a linha no Calendário.md e o item na tela.
        if (steps.run("4b", lang)) {
          await p.locator(`${pane} .kn-cal-new`).click();
          // 4b'. Um título com a tag do tipo (#493): o motivo aparece embaixo do campo, com o pedaço, e o Criar desliga.
          await p.fill(`${pane} .kn-cal-newform input[name="title"]`, "Revisar #foco do mês");
          const why = p.locator(`${pane} .kn-cal-newform .kn-cal-title-problem`);
          await why.waitFor();
          assert.equal((await why.textContent())?.trim(), "O título não pode ter “#foco”: na nota, isso vira o tipo, o aviso, a repetição ou a data do item.");
          assert.ok(await p.locator(`${pane} .kn-cal-newform button[type="submit"]`).isDisabled(), "o Criar fica desligado");
          await p.locator(`${pane} .kn-cal-newform`).screenshot({ path: join(shots, "titulo-com-tag.png") });
          checks.push(`${lang}: o + Novo com "Revisar #foco do mês" mostra o motivo com o pedaço e desliga o Criar`);
          // Uma data com hora no título: o aviso cita a data inteira, não só "@ 2" (lead #34500).
          await p.fill(`${pane} .kn-cal-newform input[name="title"]`, `Aula @ ${day(1)} 10:00-11:30 sala 3`);
          await p.waitForFunction((s) => document.querySelector(s)?.textContent?.includes("10:00-11:30"), `${pane} .kn-cal-newform .kn-cal-title-problem`);
          assert.equal((await why.textContent())?.trim(), `O título não pode ter “@ ${day(1)} 10:00-11:30”: na nota, isso vira o tipo, o aviso, a repetição ou a data do item.`);
          await p.locator(`${pane} .kn-cal-newform`).screenshot({ path: join(shots, "titulo-com-data.png") });
          checks.push(`${lang}: o + Novo com uma data e hora no título cita "@ ${day(1)} 10:00-11:30" inteira`);
          await p.fill(`${pane} .kn-cal-newform input[name="title"]`, "Ligar para o Bruno");
          assert.equal(await why.count(), 0, "o motivo some com o título comum");
          await p.fill(`${pane} .kn-cal-newform input[name="day"]`, day(0));
          await p.fill(`${pane} .kn-cal-newform input[name="time"]`, "16:00");
          await p.locator(`${pane} .kn-cal-newform button[type="submit"]`).click();
          await p.waitForSelector(item("Ligar para o Bruno"));
          assert.match((await invoke("notes.get", { path: "Calendário.md" })).content, new RegExp(`Ligar para o Bruno @ ${day(0)} 16:00`));
          checks.push(`${lang}: o + Novo cria "Ligar para o Bruno" no Calendário.md e na tela`);

          // 4b'. No Mês seguinte, o + Novo sugere o dia 1 dele, não a segunda da grade, que cai no mês de hoje (#491).
          const before = (await p.locator(`${pane} .kn-cal`).getAttribute("data-view")) as (typeof VIEWS)[number];
          await view(p, "month");
          await p.locator(`${pane} .kn-cal-tool > .kn-cal-ic`, { hasText: "›" }).click();
          const n = now();
          const first = `${new Date(n.getFullYear(), n.getMonth() + 1, 1).getFullYear()}-${String(((n.getMonth() + 1) % 12) + 1).padStart(2, "0")}-01`;
          await p.locator(`${pane} .kn-cal-new`).click();
          assert.equal(await p.inputValue(`${pane} .kn-cal-newform input[name="day"]`), first, `${lang}: o + Novo no Mês seguinte sugere o dia 1 (#491)`);
          await p.screenshot({ path: join(shots, "novo-mes-seguinte.png") });
          await p.locator(`${pane} .kn-cal-newform button.kn-cal-btn[type="button"]`).click();
          await p.waitForSelector(`${pane} .kn-cal-newform`, { state: "detached" });
          await p.locator(`${pane} .kn-cal-tool > .kn-cal-btn:not(.kn-cal-new)`).click();
          await view(p, before);
          checks.push(`${lang}: no Mês seguinte, o + Novo sugere ${first}, o dia 1 do mês à vista (#491)`);
        }

        // 4g. O link da nota abre as Notas naquela nota, na linha do item.
        if (steps.run("4g", lang)) {
          await hoverCard(p, "Revisar o orçamento");
          await p.locator(`${pane} .kn-cal-card [data-note-link]`).first().click();
          await p.waitForSelector('.kn-hub-pane[data-section="notes"]:not([hidden])');
          // A pendência é a 3ª linha da nota; a marca some depois da piscada, então espera logo depois do clique.
          const flashed = await p.waitForSelector('.kn-hub-pane[data-section="notes"] [data-flash-line="3"]');
          assert.match(await flashed.innerText(), /Revisar o orçamento/, "a linha marcada é a da pendência");
          checks.push(`${lang}: o link do cartão abre "Projeto X/Pendências" nas Notas, com a linha 3 marcada`);
        }

        // 4h. A Semana da Início tem o "Abrir o calendário".
        if (steps.run("4h", lang)) {
          await tab(p, "home").click();
          await p.locator(".kn-home-v-chevron").click();
          await p.locator('.kn-home-v-menu [data-view="semana"]').click();
          await p.locator(".kn-home-week-open").click();
          await p.waitForSelector(`${pane}:not([hidden]) .kn-cal`);
          checks.push(`${lang}: a Semana da Início abre o calendário`);
        }
      }
      steps.end();
      assert.deepEqual(w.report.problems, [], "problemas na página");
    } finally {
      await w.close();
    }
  }
  await invoke("settings.set", { language: "pt" });

  // 7. A barra "Peça ao Kiwi" (ponto 7 do spec #34706, T34755), com o agente falso ligado: ela é um campo, o ⌘K põe o foco,
  // o Enter manda, e a resposta aparece debaixo dela, passando por ouvindo, pensando e respondendo.
  if (steps.wants("7")) {
    steps.phase("agente falso");
    await invoke("agent.enable", { consent: true });
    await invoke("agent.configure", { onboarding: { state: "done" } });
    await invoke("agent.download");
    for (let n = 0; (await invoke("agent.status")).adapter.phase !== "ready"; n++) { assert.ok(n < 300, "o adaptador falso não ficou pronto"); await Bun.sleep(100); }
    const ASK = `${pane} .kn-cal-ask`;
    const phase = (p: Page, ph: string, timeout = 8000) => p.waitForSelector(`${ASK}[data-phase="${ph}"]`, { timeout });
    const answer = `${ASK} .kn-cal-ask-text`;
    for (const lang of steps.langs as ("pt" | "en")[]) {
        await invoke("settings.set", { language: lang });
      const shots = join(out, lang);
      steps.phase("janela", lang);
      const theme = lang === "en" ? "dark" : "light";
      const w = await openWindow(browser, ctx, { window: "hub", scale: 2, theme, width: 1300, height: 800, motion: false, browser: "webkit", ...pageClock, query: { section: "calendar", ...todayQuery } });
      steps.run("7", lang);
      const p = w.page;
      try {
        await p.waitForSelector(`${pane}:not([hidden]) .kn-cal[data-view="week"]`);
        const input = p.locator(`${ASK} .kn-cal-ask-input`);
        await input.waitFor();
        assert.match((await input.getAttribute("placeholder")) ?? "", lang === "pt" ? /^Peça ao Kiwi/ : /^Ask Kiwi/);
        await phase(p, "idle");
        // O ⌘K põe o foco na barra (não abre o campo do gato do canto): ouvindo.
        await p.keyboard.press("Meta+k");
        await phase(p, "listening");
        assert.equal(await input.evaluate((el) => el === document.activeElement), true, "o ⌘K põe o foco na barra");
        // Um texto que o agente falso só repete ("Você disse: …"), nas duas línguas: um "me lembra …" vai pelo caminho de
        // marcar do T34753 (cria um item e responde "Marquei …"), e uma pergunta com "?" vai pela busca nas notas.
        const pedido = lang === "pt" ? "boa tarde, Kiwi" : "good afternoon, Kiwi";
        await input.type(pedido);
        await p.screenshot({ path: join(shots, "barra-ouvindo.png") });
        // O Enter manda: pensando, com os pontos e o "Pensando…" debaixo.
        await input.press("Enter");
        await phase(p, "thinking");
        await p.waitForSelector(`${ASK} .kn-cal-ask-dots`);
        assert.equal(await p.locator(answer).innerText(), lang === "pt" ? "Pensando…" : "Thinking…");
        assert.equal(await input.inputValue(), "", "o campo esvazia ao mandar");
        await p.screenshot({ path: join(shots, "barra-pensando.png") });
        // A resposta do agente falso, ali na barra.
        await phase(p, "done");
        const said = await p.locator(answer).innerText();
        assert.ok(said.includes(`Você disse: "${pedido}"`), `${lang}: a resposta da barra: ${said}`);
        assert.equal(await p.locator(`${ASK} .kn-cal-ask-asked`).innerText(), pedido);
        await p.screenshot({ path: join(shots, "barra-resposta.png") });
        { const dark = await ifDark(p, theme, pane, `${lang}: a resposta da barra do Kiwi`); if (dark) checks.push(dark); }
        checks.push(`${lang}: a barra do Kiwi: o ⌘K foca (ouvindo), o Enter manda (pensando) e a resposta "Você disse: …" fica debaixo dela`);
        // Respondendo: o /lento escreve em 20 pedaços; a barra mostra o texto chegando, com o Parar.
        await input.fill("/lento");
        await input.press("Enter");
        await phase(p, "answering");
        await p.waitForFunction((sel) => /pedaço [3-9]/.test(document.querySelector(sel)?.textContent ?? ""), answer);
        assert.equal(await p.locator(`${ASK} .kn-cal-ask-act`).innerText(), lang === "pt" ? "Parar" : "Stop");
        await p.screenshot({ path: join(shots, "barra-respondendo.png") });
        await phase(p, "done");
        assert.match(await p.locator(answer).innerText(), /pedaço 20/);
        checks.push(`${lang}: a barra mostra o texto chegando (respondendo, com o Parar) e a resposta inteira no fim`);
        // O Esc com o pedido andando cancela, como o Parar: a barra fica com o que já chegou, e o pedido seguinte anda
        // (sem E_AGENT_BUSY). Revisão do T34755.
        await input.fill("/lento");
        await input.press("Enter");
        await phase(p, "answering");
        await input.press("Escape");
        await phase(p, "done");
        const cut = await p.locator(answer).innerText();
        assert.ok(!/pedaço 20/.test(cut), `${lang}: o Esc não cancelou o pedido: ${cut}`);
        const depois = lang === "pt" ? "boa noite, Kiwi" : "good night, Kiwi";
        await input.fill(depois);
        await input.press("Enter");
        await phase(p, "done");
        const said2 = await p.locator(answer).innerText();
        assert.ok(said2.includes(`Você disse: "${depois}"`), `${lang}: o pedido depois do Esc: ${said2}`);
        checks.push(`${lang}: o Esc com o pedido andando cancela, como o Parar, e o pedido seguinte responde`);
        // O × fecha a resposta, e a barra volta ao convite.
        await p.locator(`${ASK} .kn-cal-ask-act`).click();
        await p.waitForSelector(`${ASK} .kn-cal-ask-answer`, { state: "detached" });
        await phase(p, "idle");
        checks.push(`${lang}: o × fecha a resposta e a barra volta ao convite`);
        assert.deepEqual(w.report.problems, [], "problemas na página");
      } finally {
        await w.close();
      }
    }
    await invoke("settings.set", { language: "pt" });
    steps.run("7", "vídeo");
    {
      const video = join(out, "video-barra");
      const w = await openWindow(browser, ctx, { window: "hub", scale: 1, theme: "light", width: 1300, height: 800, motion: true, browser: "webkit", ...pageClock, query: { section: "calendar", ...todayQuery }, video });
      try {
        const p = w.page;
        const input = p.locator(`${ASK} .kn-cal-ask-input`);
        await input.waitFor();
        await p.waitForTimeout(600);
        // Com movimento, o Kiwi da barra tem a animação de cada fase: ouvindo e respondendo.
        const face = p.locator(`${ASK} .kn-cal-ask-face`);
        const moving = () => face.evaluate((el) => getComputedStyle(el).animationName);
        await p.keyboard.press("Meta+k");
        await phase(p, "listening");
        assert.equal(await moving(), "kn-ask-listen", "ouvindo: o Kiwi da barra sem a animação");
        await input.type("o que tenho amanhã", { delay: 60 });
        await p.waitForTimeout(500);
        await input.press("Enter");
        await phase(p, "done");
        await p.waitForTimeout(1000);
        await input.type("/lento", { delay: 60 });
        await input.press("Enter");
        await phase(p, "answering");
        assert.equal(await moving(), "kn-ask-talk", "respondendo: o Kiwi da barra sem a animação");
        await phase(p, "done");
        assert.equal(await moving(), "none", "no fim, o Kiwi da barra para");
        await p.waitForTimeout(1200);
      } finally {
        await w.close();
      }
      const [webm] = readdirSync(video).filter((f) => f.endsWith(".webm"));
      assert.ok(webm, "sem o vídeo da barra");
      renameSync(join(video, webm), join(out, "barra.webm"));
      checks.push("o vídeo da barra: ouvindo, pensando, respondendo e a resposta, com a animação do Kiwi em cada fase (kn-ask-listen, kn-ask-talk) e parada no fim");
    }
  }

  // 6. O vídeo da animação: com movimento, a ida e a volta do painel largo.
  if (steps.run("6", "vídeo")) {
    const video = join(out, "video");
    const w = await openWindow(browser, ctx, { window: "hub", scale: 1, theme: "light", width: 1300, height: 800, motion: true, browser: "webkit", ...pageClock, query: { section: "calendar", ...todayQuery }, video });
    try {
      const p = w.page;
      await p.waitForSelector(`${pane}:not([hidden]) .kn-cal[data-view="week"]`);
      await p.waitForTimeout(600);
      await hoverCard(p, "Revisão do Projeto X");
      await p.waitForTimeout(600);
      await p.locator(`${pane} .kn-cal-card .kn-cal-expand`).click();
      await wide(p, "open");
      await p.waitForTimeout(1200);
      await p.locator(`${pane} .kn-cal-collapse`).click();
      await wide(p, "gone");
      await p.waitForTimeout(1200);
    } finally {
      await w.close();
    }
    const [webm] = readdirSync(video).filter((f) => f.endsWith(".webm"));
    assert.ok(webm, "sem o vídeo");
    renameSync(join(video, webm), join(out, "animacao.webm"));
    checks.push("o vídeo da ida e da volta do painel largo");
  }

  for (const c of checks) console.log(`ok  ${c}`);
  console.log(`prints em ${out}`);
} finally {
  steps.phase("parar");
  await browser.close();
  await cli(["stop"]).catch(() => {});
  // O tempo sai mesmo quando um passo falha.
  for (const l of steps.report()) console.log(l);
}
// O headless já parou, mas o agente falso do passo 7 deixa uma conexão aberta que prende o processo (T34755).
process.exit(0);
