// A lixeira do Kiwi (spec #104, L8, T558): o agente falso apaga uma nota, o app reinicia, e o [Desfazer] da Atividade a
// traz de volta; com o nome ocupado, ela volta como "Plano 2". O AppEngine headless de verdade, num WebKit headless,
// com notas inventadas. Nunca abre janela nativa nem chama o macOS. Prints na pasta do argumento.
//
//   bun scripts/kiwi-trash-check.ts [pasta]
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { webkit, type Page } from "playwright-core";
import { connect, request } from "./cli";
import { openWindow, type UiContext } from "./ui-page";
import { fakeRegistry } from "../src/agent/fake/registry";

const app = resolve(import.meta.dir, "..");
const out = resolve(process.argv[2] ?? join(tmpdir(), "kiwi-T558-lixeira"));
mkdirSync(out, { recursive: true });
const data = mkdtempSync(join(tmpdir(), "kiwi-lixeira-"));
const vault = join(data, "vault");
const registry = fakeRegistry([
  { name: "@agentclientprotocol/claude-agent-acp", version: "0.106.0", files: { "dist/index.js": "" } },
  { name: "zod", version: "4.6.7", files: { "index.js": "" } },
]);
const packages = join(data, "packages.json");
writeFileSync(packages, JSON.stringify(registry.pinned));
async function cli(args: string[]) {
  const p = Bun.spawn([process.execPath, join(app, "scripts/cli.ts"), ...args, "--data", data], {
    cwd: app, stdout: "pipe", stderr: "pipe", env: { ...process.env, KIWI_FAKE_AGENT: "1", KIWI_ADAPTER_REGISTRY: registry.url, KIWI_ADAPTER_PACKAGES: packages },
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
async function idle() {
  for (let n = 0; (await invoke("agent.status")).busy; n++) { assert.ok(n < 300); await Bun.sleep(100); }
}
const versionOf = (s: string) => new Bun.CryptoHasher("sha256").update(s).digest("hex").slice(0, 16);
async function ready() {
  await invoke("agent.enable", { consent: true });
  await invoke("agent.configure", { onboarding: { state: "done" } });
  await invoke("agent.download");
  for (let n = 0; (await invoke("agent.status")).adapter.phase !== "ready"; n++) { assert.ok(n < 200); await Bun.sleep(100); }
}
/** O agente falso apaga `p` (com a versão do texto `content`) num pedido; devolve o id do pedido. */
async function agentTrash(p: string, content: string, ask: string): Promise<string> {
  const said: string[] = [];
  const off = await ctx.subscribe(["events"], (l: any) => {
    const t = JSON.stringify(l);
    if (t.includes("erro da ferramenta")) said.push(t.slice(0, 600));
  });
  await invoke("agent.ask", { text: `${ask}\n/tool notes_trash ${JSON.stringify({ path: p, version: versionOf(content) })}` });
  await idle();
  off();
  const r = (await invoke("agent.activity")).requests.find((x: any) => x.request.startsWith(ask));
  assert.ok(r, `o pedido "${ask}" na Atividade`);
  assert.equal(r.changes[0]?.kind, "trashed", `${JSON.stringify(r.changes)} ${said.join("\n")}`);
  return r.id;
}
async function shot(p: Page, sel: string, file: string) {
  await p.locator(sel).scrollIntoViewIfNeeded();
  await Bun.sleep(300);
  await p.locator(sel).screenshot({ path: join(out, file) });
}

const RASCUNHO = "# Rascunho\n\nUma ideia velha do Projeto X.\n\n- [ ] Revisar a proposta da Ana\n";
const PLANO = "# Plano\n\nO plano do Projeto Y.\n";
const browser = await webkit.launch({ headless: true });
const report: { checks: string[]; problems: string[] } = { checks: [], problems: [] };
try {
  await cli(["start", "--no-helper"]);
  await invoke("notes.create", { folder: "Projetos", title: "Rascunho", content: RASCUNHO });
  await invoke("notes.create", { title: "Plano", content: PLANO });
  await ready();

  // 1. O agente apaga: a nota sai do cofre vivo e fica na lixeira do Kiwi, com o texto inteiro.
  const r1 = await agentTrash("Projetos/Rascunho.md", RASCUNHO, "Apague o rascunho velho");
  assert.equal(existsSync(join(vault, "Projetos/Rascunho.md")), false);
  assert.equal(readFileSync(join(vault, ".kiwi-lixeira/Projetos/Rascunho.md"), "utf8"), RASCUNHO);
  assert.deepEqual((await invoke("notes.search", { query: "ideia velha" })).map((h: any) => h.path), []);
  assert.deepEqual((await invoke("notes.kiwiTrashList")).items.map((i: any) => i.path), ["Projetos/Rascunho.md"]);
  report.checks.push("the fake agent deletes a note: it leaves the vault and search, and sits in .kiwi-lixeira with its text");

  // 2. O app reinicia: a nota segue na lixeira, e a Atividade mostra "Apagou…".
  await cli(["stop"]);
  await cli(["start", "--no-helper"]);
  assert.equal(readFileSync(join(vault, ".kiwi-lixeira/Projetos/Rascunho.md"), "utf8"), RASCUNHO);
  const s = await openWindow(browser, ctx, { window: "hub", scale: 2, theme: "light", width: 900, height: 1200, motion: false, browser: "webkit", query: { section: "settings", topic: "activity" } });
  const p = s.page;
  const req = (id: string) => `.kn-activity-req[data-request='${id}']`;
  await p.waitForSelector(req(r1), { timeout: 15000 });
  assert.equal((await p.locator(`${req(r1)} .kn-activity-what`).first().textContent())?.trim(), "Apagou Projetos/Rascunho");
  await p.locator(`${req(r1)} .kn-activity-change button:has-text('Ver')`).first().click();
  await p.waitForSelector(`${req(r1)} .kn-activity-view .kn-diff-del`, { timeout: 15000 });
  assert.ok(((await p.locator(`${req(r1)} .kn-activity-view`).textContent()) ?? "").includes("A nota que o agente apagou"));
  await shot(p, req(r1), "1-apagou-ver.png");
  report.checks.push("after a restart, the Activity says \"Apagou Projetos/Rascunho\" and [Ver] shows its text");

  // 3. [Desfazer]: a nota volta ao mesmo caminho, e a busca a acha de novo.
  await p.locator(`${req(r1)} .kn-activity-change button:has-text('Desfazer')`).first().click();
  await p.waitForFunction((sel) => document.querySelector(sel)?.textContent?.includes("voltou da lixeira do Kiwi"), `${req(r1)} .kn-activity-outcome`, { timeout: 15000 });
  assert.equal(readFileSync(join(vault, "Projetos/Rascunho.md"), "utf8"), RASCUNHO);
  assert.deepEqual((await invoke("notes.search", { query: "ideia velha" })).map((h: any) => h.path), ["Projetos/Rascunho.md"]);
  await shot(p, req(r1), "2-desfeito.png");
  report.checks.push("[Desfazer] brings it back to Projetos/Rascunho.md, and search finds it again");

  // 4. O nome ocupado: a pessoa cria outro "Plano" no lugar; o apagado volta como "Plano 2".
  const r2 = await agentTrash("Plano.md", PLANO, "Apague o plano");
  await invoke("notes.create", { title: "Plano", content: "# Plano novo\n" });
  await p.reload();
  await p.waitForSelector(req(r2), { timeout: 15000 });
  await p.locator(`${req(r2)} .kn-activity-change button:has-text('Desfazer')`).first().click();
  await p.waitForFunction((sel) => document.querySelector(sel)?.textContent?.includes("como Plano 2"), `${req(r2)} .kn-activity-outcome`, { timeout: 15000 });
  assert.equal(readFileSync(join(vault, "Plano.md"), "utf8"), "# Plano novo\n");
  assert.equal(readFileSync(join(vault, "Plano 2.md"), "utf8"), PLANO);
  assert.equal(existsSync(join(vault, ".kiwi-lixeira/Plano.md")), false);
  await shot(p, req(r2), "3-nome-ocupado.png");
  report.checks.push("with the name taken, the deleted note comes back as Plano 2 and the new Plano stays");

  report.problems.push(...s.report.problems);
  await s.close();
  assert.deepEqual(report.problems, []);
  console.log(JSON.stringify({ ok: true, out, ...report }, null, 2));
} finally {
  await browser.close().catch(() => {});
  await cli(["stop"]).catch(() => {});
  registry.stop();
  rmSync(data, { recursive: true, force: true });
}
