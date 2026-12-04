// O app leve (spec #13384, T13408): mede o que o harry sentiu pesado na rc19, num cofre do tamanho do dele (517 notas,
// 6.625 pastas e 150.775 outros arquivos, pelo log), com o AppEngine headless, o agente falso e um WebKit headless:
// nada na tela de ninguém, sem mic e sem colar de verdade.
//
// 0. o índice do cofre: quanto leva e se o Bun responde nesse meio;
// 1. a CPU parada: o Bun com o hub fechado, e o Bun e o WebKit com ele aberto nas Notas (meta: perto de 0 %), depois
//    das passadas em segundo plano que vêm depois de indexar (o índice de texto, o OCR), que têm a meta delas;
// 2. digitar numa nota no ritmo de uma pessoa: o eco de cada tecla (do envio ao quadro com a letra) e o quadro mais
//    longo, com os saves de 500 ms e o que cada save refaz na tela;
// 3. um ditado numa nota: o texto chega de uma vez no editor, como a colagem do helper (o STT e a colagem são do
//    helper, fora daqui), e o save depois.
// As metas estão em `GOALS`.
//
//   bun scripts/perf-check.ts [--notes N] [--folders N] [--files N] [--keys N] [--idle S] [--settlemax S] [--opens N] [--no-limits]
//
// `--no-limits` só mede (os números de antes). Sai com exit 1 se alguma meta não bateu. Pesado (escreve 150 mil
// arquivos num tmp): pegue `kiwi lock bench` antes.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { loadavg, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { webkit, type Page } from "playwright-core";
import { connect, request } from "./cli";
import { ensureBuild, openWindow, type UiContext } from "./ui-page";

const arg = (name: string, def: number) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? Number(process.argv[i + 1]) : def;
};
const NOTES = arg("notes", 517);
const FOLDERS = arg("folders", 6625);
const FILES = arg("files", 150775);
const KEYS = arg("keys", 120);
const IDLE_S = arg("idle", 10);
/** Uma pasta com muitos arquivos (spec #13664): o tempo de abrir ela na árvore. */
const BIG_FOLDER = arg("bigfolder", 5000);
/** Quanto esperar, depois de abrir as Notas, antes de medir o parado (s). */
const SETTLE_S = arg("settle", 3);
/** Quantas vezes abrir as Notas e a pasta grande; as metas julgam a mediana (#548). */
const NOTES_OPENS = arg("opens", 3);
/** O prazo das passadas em segundo plano depois de indexar (s); passado, o check falha (issue #542). */
const SETTLE_MAX_S = arg("settlemax", 300);
/**
 * A janela mínima para julgar a CPU da passada (ms): o `ps -o time=` anda em passos de 10 ms, e numa passada de poucos
 * ms (já acabada, ou um cofre pequeno) um tique só vira 20–100 %. Abaixo disto, a linha sai sem a meta.
 */
const BACKGROUND_MIN_MS = 5000;
const LIMITS = !process.argv.includes("--no-limits");
/**
 * As metas do spec #13384. CPU parado em % de um núcleo; o resto em ms: o eco da tecla (a mediana num quadro de 60 Hz,
 * o p95 em dois), o quadro mais longo digitando (com os saves), o ditado colado aparecendo e o quadro mais longo dele.
 * Antes (rc19, este cofre): eco p95 4.744 ms, quadro 8.416 ms, ditado 1.351 ms.
 */
export const GOALS = {
  idleCpu: 2, keyEcho: 16, keyEchoP95: 33, keyFrame: 150, dictationEcho: 50, dictationFrame: 100,
  // Spec #13664 (T13694): abrir as Notas até a árvore na tela (antes: 9.561 ms, a lista inteira dos 150 mil arquivos), e
  // abrir uma pasta com 5 mil arquivos até eles aparecerem. Eram 1.500 e 200 ms com o roteiro junto. No relógio da página
  // e pela mediana de 3 janelas a frio (#548, T36960), 6 rodadas no cofre de 150k deram 270–560 ms (a de costume, ~310)
  // e 46–51 ms (de uma só, 46–56). Com folga para a máquina dividida (lead #37292, #37460). Com a de antes, um
  // `notes.list` 1 s mais lento passava; com estas, ele e um `notes.files` 100 ms mais lento dão ✗.
  notesOpen: 1000, bigFolder: 120,
  // Issue #542: a 1ª passada do índice de texto (e do OCR e da busca pelo sentido) depois de indexar, em % de um núcleo.
  // O índice trabalha no máximo `DUTY` (25 %) do tempo (spec #24228); a folga é o resto do Bun nesse meio.
  backgroundCpu: 30,
} as const;

const app = resolve(import.meta.dir, "..");
const data = mkdtempSync(join(tmpdir(), "kiwi-perf-"));

/** O cofre do harry em números: pastas até uns 5 níveis, as notas e os arquivos espalhados nelas. */
function bigVault(root: string) {
  const top = Math.max(1, Math.min(60, FOLDERS));
  const dirs: string[] = [];
  for (let i = 0; i < top; i++) dirs.push(`Área ${String(i).padStart(2, "0")}`);
  for (let i = 0; dirs.length < FOLDERS; i++) dirs.push(`${dirs[Math.floor(i / 8)]}/pasta ${i}`);
  for (const d of dirs) mkdirSync(join(root, d), { recursive: true });
  for (let i = 0; i < NOTES; i++) {
    const d = dirs[(i * 7) % dirs.length]!;
    writeFileSync(join(root, d, `Nota ${i}.md`), `# Nota ${i}\n\nUma linha da nota ${i}, com [[Nota ${(i + 1) % NOTES}]] e #tag${i % 9}.\n`);
  }
  const ext = ["pdf", "png", "ts", "json", "txt", "jpg", "docx"];
  for (let i = 0; i < FILES; i++) writeFileSync(join(root, dirs[(i * 13) % dirs.length]!, `arquivo ${i}.${ext[i % ext.length]}`), "x");
  writeFileSync(join(root, "Caixa de entrada.md"), "# Caixa de entrada\n\n");
  if (BIG_FOLDER > 0) mkdirSync(join(root, "Muitos arquivos"), { recursive: true });
  for (let i = 0; i < BIG_FOLDER; i++) writeFileSync(join(root, "Muitos arquivos", `anexo ${String(i).padStart(4, "0")}.pdf`), "x");
}

async function cli(args: string[]) {
  const p = Bun.spawn([process.execPath, join(app, "scripts/cli.ts"), ...args, "--data", data], {
    cwd: app,
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, KIWI_FAKE_AGENT: "1" },
  });
  const text = await new Response(p.stdout).text();
  assert.equal(await p.exited, 0, text + (await new Response(p.stderr).text()));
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

/** O tempo de CPU de um processo (usuário + sistema), em segundos, pelo `ps`. */
async function cpuSeconds(pid: number): Promise<number> {
  const p = Bun.spawn(["ps", "-o", "time=", "-p", String(pid)], { stdout: "pipe" });
  const out = (await new Response(p.stdout).text()).trim();
  const m = /^(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$/.exec(out);
  assert.ok(m, `ps: ${out}`);
  return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}
/**
 * A RAM do Bun em MB: o `phys_footprint` do `cli mem` (spec #20953), a coluna "Memória" do Monitor de Atividade. A RSS
 * do `ps` não serve: com a máquina apertada, o macOS comprime as páginas, e ela cai sem o app ter devolvido nada.
 */
async function ramMb(): Promise<number> {
  const r = (await ctx.send({ cmd: "mem" })) as { value?: { main?: { now?: number } } };
  return (r.value?.main?.now ?? NaN) / 1e6;
}
/** Os processos do WebKit headless (o da página, o da rede, o da GPU), pelo caminho do Playwright. */
async function webkitPids(): Promise<number[]> {
  const p = Bun.spawn(["ps", "-A", "-o", "pid=,command="], { stdout: "pipe" });
  return (await new Response(p.stdout).text()).split("\n").filter((l) => /ms-playwright\/webkit/.test(l)).map((l) => Number(l.trim().split(/\s+/)[0])).filter((n) => n > 0);
}
/** A CPU média de vários processos juntos em `seconds`, em % de um núcleo. */
async function cpuPercentAll(pids: number[], seconds: number): Promise<number> {
  const sum = async () => (await Promise.all(pids.map((p) => cpuSeconds(p).catch(() => 0)))).reduce((a, b) => a + b, 0);
  const a = await sum();
  const t = performance.now();
  await Bun.sleep(seconds * 1000);
  return ((await sum()) - a) / ((performance.now() - t) / 1000) * 100;
}
/** A CPU média do processo em `seconds`, em % de um núcleo. */
async function cpuPercent(pid: number, seconds: number): Promise<number> {
  const a = await cpuSeconds(pid);
  const t = performance.now();
  await Bun.sleep(seconds * 1000);
  return ((await cpuSeconds(pid)) - a) / ((performance.now() - t) / 1000) * 100;
}

/**
 * Espera as passadas em segundo plano das notas acabarem, pelo sinal do próprio headless (`background`: o índice de
 * texto, o OCR e a busca pelo sentido), nunca pela CPU cair: um "parado" ruim de verdade não vira "ainda sossegando".
 * Passado o prazo (`--settlemax`), o check falha. Devolve quanto levou, a CPU média do Bun nesse tempo e se acabaram.
 *
 * A carga da máquina sai no começo e no fim (T1723): a passada cede quando o Mac está ocupado (a pausa entre os lotes é
 * 3× o relógio do lote, `pauseAfter`), e com outro trabalho pesado ao lado ela passa do prazo sem o app ter mudado.
 */
async function background(pid: number): Promise<{ ms: number; cpu: number; done: boolean }> {
  console.log(`   a carga da máquina no começo das passadas: ${load()}`);
  const t0 = performance.now();
  const c0 = await cpuSeconds(pid);
  // O prazo é do headless; o socket espera um pouco mais (o `request` desiste em 120 s por padrão).
  const r = (await request(data, { cmd: "background", timeoutMs: SETTLE_MAX_S * 1000 }, SETTLE_MAX_S * 1000 + 10_000)) ?? { ok: false, code: "E_NOT_RUNNING" };
  const ms = performance.now() - t0;
  const cpu = ((await cpuSeconds(pid)) - c0) / (ms / 1000) * 100;
  if (!r.ok) {
    fails.push("as passadas depois de indexar não acabaram");
    console.log(`✗ as passadas depois de indexar não acabaram em ${SETTLE_MAX_S} s: ${JSON.stringify(r)}`);
  }
  console.log(`   a carga da máquina no fim das passadas: ${load()}`);
  return { ms, cpu, done: !!r.ok };
}

/** A carga média da máquina em 1, 5 e 15 min (a do `uptime`), e quantos núcleos ela tem. */
const load = () => `${loadavg().map((n) => n.toFixed(1)).join(" / ")} (1 / 5 / 15 min, ${navigator.hardwareConcurrency} núcleos)`;

/** As passadas passaram do prazo: o roteiro para ali (T1723). */
class Stopped extends Error {}

/**
 * Issue #548: o que se mede é o app, no relógio da página, sem o roteiro. O WebKit headless abrindo a página
 * (`newPage`), o `settle` e o mouse no Kiwi do `openWindow` somavam ~1 s; e o `click` do Playwright espera o item parar
 * de animar e tentar de novo (20 + 100 + 100 + 500 ms) quando o popover ainda abre, os ~950 ms da "pasta comum".
 *
 * O instante em que o editor aparece, desde o começo da navegação (um script antes da página).
 */
const EDITOR_AT = `(() => {
  const mark = () => { if (document.querySelector(".cm-content")) { window.__kiwiEditorAt = performance.now(); return true; } return false; };
  const mo = new MutationObserver(() => { if (mark()) mo.disconnect(); });
  mo.observe(document, { subtree: true, childList: true });
})();`;
/**
 * Do clique (o evento `click` de verdade, na página) até o quadro pintado com `waitSel` na tela, no relógio da página:
 * a espera do Playwright antes do clique não entra.
 */
async function clickToPaint(p: Page, clickSel: string, waitSel: string): Promise<number> {
  await p.evaluate((waitSel) => {
    const w = window as unknown as { __ctp: { click: number; painted: number } };
    w.__ctp = { click: 0, painted: 0 };
    let seen = false;
    const check = () => {
      if (seen || !w.__ctp.click || !document.querySelector(waitSel)) return;
      seen = true;
      mo.disconnect();
      requestAnimationFrame(() => (w.__ctp.painted = performance.now()));
    };
    const mo = new MutationObserver(check);
    mo.observe(document, { subtree: true, childList: true, attributes: true });
    document.addEventListener("click", () => {
      w.__ctp.click = performance.now();
      queueMicrotask(check);
    }, { capture: true, once: true });
  }, waitSel);
  await p.click(clickSel);
  await p.waitForFunction(() => (window as unknown as { __ctp: { painted: number } }).__ctp.painted > 0, undefined, { timeout: 60000 });
  return p.evaluate(() => {
    const c = (window as unknown as { __ctp: { click: number; painted: number } }).__ctp;
    return c.painted - c.click;
  });
}

/** O laço de quadros: guarda o instante de cada quadro, para achar o maior intervalo durante uma ação. */
async function frameMonitor(p: Page) {
  await p.evaluate(() => {
    const w = window as any;
    w.__frames = [] as number[];
    const tick = (t: number) => {
      w.__frames.push(t);
      if (w.__frames.length > 50000) w.__frames.splice(0, 25000);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}
/** O maior intervalo entre quadros desde `since` (o relógio da página), e quantos passaram de 50 ms. */
async function longestFrame(p: Page, since: number): Promise<{ frame: number; long: number }> {
  return p.evaluate((since) => {
    const f: number[] = (window as any).__frames.filter((t: number) => t >= since);
    let frame = 0;
    let long = 0;
    for (let i = 1; i < f.length; i++) {
      const d = f[i]! - f[i - 1]!;
      frame = Math.max(frame, d);
      if (d > 50) long++;
    }
    return { frame, long };
  }, since);
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
const pct = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))]!;
const fails: string[] = [];
function goal(name: string, value: number, limit: number, unit: string) {
  const ok = value <= limit;
  console.log(`${ok ? "✓" : "✗"} ${name}: ${value.toFixed(1)} ${unit} (meta ${limit} ${unit})`);
  if (!ok) fails.push(name);
}

// O build do hub antes de medir: com os fontes mudados, o `openWindow` refaz o Vite, e isso não é o app.
ensureBuild("hub");
const browser = await webkit.launch({ headless: true });
try {
  let t0 = performance.now();
  bigVault(join(data, "vault"));
  console.log(`cofre: ${NOTES} notas, ${FOLDERS} pastas, ${FILES} outros arquivos, escrito em ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  t0 = performance.now();
  await cli(["start", "--no-helper"]);
  // Enquanto indexa, o Bun responde? O `notes.folders` espera o scan acabar (de propósito); enquanto isso, um
  // `settings.get`, que não toca no cofre, a cada 50 ms: o mais lento é o tempo que o Bun ficou preso.
  let indexed = false;
  const folders = invoke("notes.folders").then((c) => { indexed = true; return c; });
  const lag: number[] = [];
  while (!indexed) {
    const t = performance.now();
    await invoke("settings.get");
    lag.push(performance.now() - t);
    await Bun.sleep(50);
  }
  assert.equal((await folders).folders.length, FOLDERS + (BIG_FOLDER > 0 ? 1 : 0));
  console.log(`0. indexado em ${((performance.now() - t0) / 1000).toFixed(1)} s; o Bun respondendo nesse meio: mediana ${median(lag).toFixed(0)} ms, pior ${Math.max(...lag).toFixed(0)} ms`);
  const st = (await ctx.send({ cmd: "status" })) as { pid?: number; value?: { pid?: number } };
  const pid = st.value?.pid ?? st.pid;
  assert.ok(typeof pid === "number", "o status não trouxe o pid");
  const listed = JSON.stringify(await invoke("notes.list"));
  let tl = performance.now();
  for (let i = 0; i < 5; i++) await invoke("notes.list");
  console.log(`notes.list: ${(listed.length / 1e6).toFixed(1)} MB, ${((performance.now() - tl) / 5).toFixed(0)} ms por chamada (pelo socket)`);
  // A abertura e a pasta grande (spec #13664), pelo socket: o tamanho e o tempo do que a tela pede.
  const lazyList = JSON.stringify(await invoke("notes.list", { lazy: true }));
  tl = performance.now();
  for (let i = 0; i < 5; i++) await invoke("notes.list", { lazy: true });
  console.log(`notes.list {lazy}: ${(lazyList.length / 1e6).toFixed(2)} MB, ${((performance.now() - tl) / 5).toFixed(0)} ms por chamada`);
  if (BIG_FOLDER > 0) {
    const bigList = JSON.stringify(await invoke("notes.files", { folder: "Muitos arquivos" }));
    tl = performance.now();
    for (let i = 0; i < 5; i++) await invoke("notes.files", { folder: "Muitos arquivos" });
    console.log(`notes.files da pasta grande: ${(bigList.length / 1e6).toFixed(2)} MB, ${((performance.now() - tl) / 5).toFixed(0)} ms por chamada`);
  }
  // O que roda logo depois de indexar (a 1ª passada do índice de texto, o OCR, a busca pelo sentido) passa antes de medir
  // o parado (issue #542): o índice de texto lê os 150 mil arquivos a até `DUTY` de um núcleo (spec #24228), e medir
  // no meio dele dava ~21 %. A passada tem a meta dela, a média da CPU até o sinal de fim.
  const settled = await background(pid);
  // Com as passadas ainda rodando, o "parado" e o resto medem elas, e não o app: o parado dava 6–8,5 % com a meta de 2 %
  // (#1721), um número que parecia outra falha. Com as metas, o roteiro para aqui; com `--no-limits`, segue medindo.
  if (!settled.done && LIMITS) {
    console.log("   parou aqui: o parado, as Notas, a digitação e o ditado só se medem com as passadas acabadas");
    throw new Stopped();
  }
  const judged = settled.ms >= BACKGROUND_MIN_MS;
  console.log(judged
    ? `   as passadas depois de indexar: ${(settled.ms / 1000).toFixed(0)} s, a ${settled.cpu.toFixed(1)} % de CPU em média`
    : `   as passadas depois de indexar: passaram em ${settled.ms.toFixed(0)} ms, sem meta (janela abaixo de ${BACKGROUND_MIN_MS / 1000} s)`);

  // 1. Parado, com o hub fechado. A RAM antes e depois: o lixo da 1ª passada é coletado no fim dela (T37462).
  const ramBefore = await ramMb();
  const idleClosed = await cpuPercent(pid, IDLE_S);
  console.log(`1a. o Bun parado, hub fechado: ${idleClosed.toFixed(1)} % de CPU em ${IDLE_S} s; RAM ${ramBefore.toFixed(0)} → ${(await ramMb()).toFixed(0)} MB`);

  // A meta (#548): o app, no relógio da página: da navegação ao editor, mais do clique à árvore pintada. Abre
  // `NOTES_OPENS` janelas e julga a mediana: um soluço da máquina numa abertura (o editor em 928 ms com a mediana em
  // ~470, na revisão do T36960) não reprova, e uma regressão de verdade sobe a mediana. As pastas se medem em cada
  // janela, a frio: na mesma página, a 2ª abertura da pasta grande vem do que a tela já guardou (15 ms contra ~50), e
  // a mediana esconderia um `notes.files` mais lento. A última janela segue para os passos seguintes.
  // Com `--bigfolder 0`, sem a pasta grande nem os cliques: o mesmo cofre e os mesmos passos da main (para comparar).
  const bigFolderSel = '.kn-side-item[data-kind="folder"][data-path="Muitos arquivos"]';
  const bigFileSel = '.kn-side-item[data-kind="file"][title^="Muitos arquivos/"]';
  const opens: number[] = [];
  const plainOpens: number[] = [];
  const bigOpens: number[] = [];
  let w: Awaited<ReturnType<typeof openWindow>> | undefined;
  for (let i = 0; i < NOTES_OPENS; i++) {
    await w?.close();
    const to = performance.now();
    w = await openWindow(browser, ctx, { window: "hub", scale: 1, theme: "light", width: 1100, height: 800, motion: true, browser: "webkit", query: { section: "notes" }, init: EDITOR_AT }, 60000);
    const wp = w.page;
    await wp.waitForSelector(".cm-content", { timeout: 60000 });
    const editorAt = await wp.evaluate(() => (window as unknown as { __kiwiEditorAt?: number }).__kiwiEditorAt ?? NaN);
    assert.ok(Number.isFinite(editorAt), "a página não marcou o editor");
    // A árvore (spec #13664): ela fica no popover do botão do topo; abre e espera as pastas.
    const treeMs = await clickToPaint(wp, ".kn-crumb-bt", '.kn-side-item[data-kind="folder"]');
    opens.push(editorAt + treeMs);
    let folders = "";
    if (BIG_FOLDER > 0) {
      // A referência: abrir uma pasta comum (só subpastas), do clique até o quadro com a primeira subpasta dela. É o
      // custo do clique e do quadro, sem arquivo nenhum.
      plainOpens.push(await clickToPaint(wp, '.kn-side-item[data-kind="folder"][data-path="Área 00"]', '.kn-side-item[data-kind="folder"][data-path^="Área 00/"]'));
      await wp.click('.kn-side-item[data-kind="folder"][data-path="Área 00"]');
      // Uma pasta com muitos arquivos: do clique até o primeiro arquivo dela na árvore.
      bigOpens.push(await clickToPaint(wp, bigFolderSel, bigFileSel));
      await wp.click(bigFolderSel);
      await wp.waitForSelector(bigFileSel, { state: "detached", timeout: 60000 });
      folders = `; a pasta comum ${plainOpens.at(-1)!.toFixed(0)} ms, a pasta com ${BIG_FOLDER} arquivos ${bigOpens.at(-1)!.toFixed(0)} ms`;
    }
    console.log(`   abrir o hub nas Notas (${i + 1}/${NOTES_OPENS}): o editor em ${editorAt.toFixed(0)} ms da navegação, a árvore ${treeMs.toFixed(0)} ms depois do clique: ${(editorAt + treeMs).toFixed(0)} ms (com o roteiro: ${(performance.now() - to).toFixed(0)} ms)${folders}`);
  }
  assert.ok(w);
  const p = w.page;
  const notesOpen = median(opens);
  const plainFolder = BIG_FOLDER > 0 ? median(plainOpens) : 0;
  const bigFolder = BIG_FOLDER > 0 ? median(bigOpens) : 0;
  console.log(`   as medianas de ${NOTES_OPENS}: abrir as Notas ${notesOpen.toFixed(0)} ms` +
    (BIG_FOLDER > 0 ? `, a pasta comum (referência) ${plainFolder.toFixed(0)} ms, a pasta com ${BIG_FOLDER} arquivos ${bigFolder.toFixed(0)} ms` : "") +
    `; chamadas da última: ${JSON.stringify(w.report.invokes)}`);
  await p.click(".kn-crumb-bt");
  await Bun.sleep(SETTLE_S * 1000);
  const wk = await webkitPids();
  const idleCalls = { ...w.report.invokes };
  const [idleOpen, idleWeb] = await Promise.all([cpuPercent(pid, IDLE_S), cpuPercentAll(wk, IDLE_S)]);
  console.log(`1b. parado, hub aberto nas Notas: o Bun ${idleOpen.toFixed(1)} %, o WebKit ${idleWeb.toFixed(1)} % (${wk.length} processos) de CPU em ${IDLE_S} s`);
  // O que a tela pediu enquanto estava parada (o esperado: nada).
  const idleDiff = Object.fromEntries(Object.entries(w.report.invokes).map(([k, v]) => [k, v - (idleCalls[k] ?? 0)]).filter(([, v]) => (v as number) > 0));
  console.log(`   chamadas da tela parada: ${JSON.stringify(idleDiff)}`);

  // 2. Digitar: uma tecla a cada 90 ms (uns 130 caracteres por minuto), com uma pausa de 700 ms a cada 30 (o save).
  await p.click(".cm-content");
  await p.keyboard.press("Meta+ArrowDown");
  await frameMonitor(p);
  await p.evaluate(() => {
    const w = window as any;
    w.__echo = [] as number[];
    const ed = document.querySelector(".cm-content")!;
    let len = ed.textContent?.length ?? 0;
    new MutationObserver(() => {
      const n = ed.textContent?.length ?? 0;
      if (n === len) return;
      len = n;
      requestAnimationFrame(() => w.__echo.push(performance.timeOrigin + performance.now()));
    }).observe(ed, { subtree: true, childList: true, characterData: true });
  });
  const before = { ...w.report.invokes };
  const since = await p.evaluate(() => performance.now());
  const sent: number[] = [];
  const text = "Uma frase ditada ou digitada na nota, para ver se o editor acompanha. ";
  for (let i = 0; i < KEYS; i++) {
    sent.push(performance.timeOrigin + performance.now());
    await p.keyboard.type(text[i % text.length]!);
    await Bun.sleep(i % 30 === 29 ? 700 : 90);
  }
  await Bun.sleep(1500);
  const echoes: number[] = await p.evaluate(() => (window as any).__echo);
  const echo = sent.map((s) => (echoes.find((e) => e >= s) ?? Infinity) - s).filter((x) => Number.isFinite(x));
  const typing = await longestFrame(p, since);
  const calls = Object.fromEntries(Object.entries(w.report.invokes).map(([k, v]) => [k, v - (before[k] ?? 0)]).filter(([, v]) => (v as number) > 0));
  console.log(`2. digitar ${KEYS} teclas: eco mediana ${median(echo).toFixed(1)} ms, p95 ${pct(echo, 0.95).toFixed(1)} ms, pior ${Math.max(...echo).toFixed(0)} ms; quadro mais longo ${typing.frame.toFixed(0)} ms, ${typing.long} acima de 50 ms`);
  console.log(`   chamadas da tela enquanto digitava: ${JSON.stringify(calls)}`);

  // 3. Um ditado numa nota do Kiwi: o texto chega de uma vez no editor (o que a colagem do helper faz), e o save vem
  // 500 ms depois. O STT e a colagem são do helper (`swift test`); aqui, o que o app faz com o texto.
  const since3 = await p.evaluate(() => performance.now());
  const dictCpu0 = await cpuSeconds(pid);
  const sentD = performance.timeOrigin + performance.now();
  await p.keyboard.insertText("Uma nota ditada para medir o app, com umas palavras a mais e uma vírgula, como o harry fala. ");
  await Bun.sleep(2500);
  const echoD = ((await p.evaluate(() => (window as any).__echo)) as number[]).find((e) => e >= sentD)! - sentD;
  const dict = await longestFrame(p, since3);
  console.log(`3. um ditado colado na nota: o texto na tela em ${echoD.toFixed(1)} ms; ${((await cpuSeconds(pid)) - dictCpu0).toFixed(2)} s de CPU do Bun com o save; quadro mais longo ${dict.frame.toFixed(0)} ms, ${dict.long} acima de 50 ms`);

  if (w.report.problems.length) console.log("problemas:", w.report.problems.slice(0, 5));
  await w.close();

  if (LIMITS) {
    goal(`abrir as Notas até a árvore (mediana de ${NOTES_OPENS})`, notesOpen, GOALS.notesOpen, "ms");
    if (BIG_FOLDER > 0) goal(`abrir a pasta com ${BIG_FOLDER} arquivos (mediana de ${NOTES_OPENS})`, bigFolder, GOALS.bigFolder, "ms");
    if (judged) goal("CPU das passadas depois de indexar", settled.cpu, GOALS.backgroundCpu, "%");
    goal("CPU parado, hub fechado", idleClosed, GOALS.idleCpu, "%");
    goal("CPU parado, Notas abertas", idleOpen, GOALS.idleCpu, "%");
    goal("CPU parado do WebKit, Notas abertas", idleWeb, GOALS.idleCpu, "%");
    goal("eco da tecla (mediana)", median(echo), GOALS.keyEcho, "ms");
    goal("eco da tecla (p95)", pct(echo, 0.95), GOALS.keyEchoP95, "ms");
    goal("quadro mais longo digitando", typing.frame, GOALS.keyFrame, "ms");
    goal("o ditado colado aparecendo", echoD, GOALS.dictationEcho, "ms");
    goal("quadro mais longo no ditado", dict.frame, GOALS.dictationFrame, "ms");
  }
} catch (e) {
  if (!(e instanceof Stopped)) throw e;
} finally {
  await browser.close().catch(() => {});
  await cli(["stop"]).catch(() => {});
  rmSync(data, { recursive: true, force: true });
}
if (fails.length && LIMITS) {
  console.log(`FALHOU: ${fails.join(", ")}`);
  process.exit(1);
}
console.log(LIMITS ? "ok: todas as metas" : "medido (sem conferir as metas)");
