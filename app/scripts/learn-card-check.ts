// Spec #71 (T305): o cartão "Adicionar ao dicionário?" pelo caminho de verdade, sem colar em app nenhum. O headless sobe
// com o helper (KIWI_DEBUG=1), e o `pasteEdit` põe a vigia da correção num campo falso: as teclas da pessoa são uma
// linha do tempo. Confere, pelos logs `paste: edit` e `[learn]`:
//   1. a pausa no meio da correção (o caso do teste da 2026.12.1): o meio da palavra sai e é recusado, e a palavra
//      inteira chega depois e vira o cartão;
//   2. o cartão sai menos de 0,5 s depois da última tecla;
//   3. a segunda correção da mesma palavra vira outro cartão;
//   4. o custo: parada, a vigia lê o campo no ritmo de antes (a cada 0,7 s), e o CPU do helper nesses 20 s.
// Nada na tela (o headless não tem o cartão), nada de mic, nada colado. Sobe e derruba o próprio headless num tmp.
//   bun scripts/learn-card-check.ts            (pede o `swift build` em native/ antes)

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { connect, request } from "./cli";

const app = resolve(import.meta.dir, "..");
const data = mkdtempSync(join(tmpdir(), "kiwi-learn-card-"));
const env = { ...process.env, KIWI_FAKE_AGENT: "1" };

async function cli(args: string[]) {
  const p = Bun.spawn([process.execPath, join(app, "scripts/cli.ts"), ...args, "--data", data], { cwd: app, stdout: "pipe", stderr: "pipe", env });
  const out = await new Response(p.stdout).text();
  if ((await p.exited) !== 0) throw new Error(`cli ${args.join(" ")}: ${out}`);
  return out;
}

const logs: { at: number; log: string }[] = [];
const t0 = performance.now();
const now = () => (performance.now() - t0) / 1000;

const field = { prefix: "Lista: ", pasted: "o Cilo", suffix: "\nfim" };
const value = (stretch: string) => `${field.prefix}${stretch}${field.suffix}`;

async function pasteEdit(timeline: { at: number; value: string }[]): Promise<number> {
  const sent = now();
  const r = await request(data, { cmd: "pasteEdit", ...field, timeline, app: "com.exemplo.notas" }, 10_000);
  assert.equal(r?.ok, true, JSON.stringify(r));
  return sent;
}

/** Espera uma linha de log que case com `re`, depois de `from` (s), por até `ms`. */
async function waitLog(re: RegExp, from: number, ms = 25_000): Promise<{ at: number; log: string }> {
  for (const end = Date.now() + ms; Date.now() < end; ) {
    const hit = logs.find((l) => l.at >= from && re.test(l.log));
    if (hit) return hit;
    await Bun.sleep(20);
  }
  throw new Error(`sem log ${re} depois de ${from.toFixed(2)} s; os últimos: ${logs.slice(-6).map((l) => l.log).join(" | ")}`);
}

const results: string[] = [];
let failed = false;
async function step(name: string, fn: () => Promise<string | void>) {
  try {
    const note = await fn();
    results.push(`ok      ${name}${note ? ` (${note})` : ""}`);
  } catch (e) {
    failed = true;
    results.push(`FALHOU  ${name}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

let close = () => {};
try {
  await cli(["start"]);
  const conn = await connect(data, (line) => {
    const l = line as { log?: unknown };
    if (typeof l.log === "string" && /\[learn\]|paste: edit/.test(l.log)) logs.push({ at: now(), log: l.log });
  });
  assert.ok(conn, "sem conexão com o headless");
  conn.write({ id: 0, cmd: "subscribe", topics: ["logs"], follow: true, backlog: false });
  close = () => conn.close();
  // O helper sobe depois do headless: o `pasteEdit` antes dele de pé fica sem resposta.
  for (const end = Date.now() + 60_000; ; await Bun.sleep(200)) {
    const st = (await request(data, { cmd: "status" }, 5000)) as { value?: { helper?: string } } | null;
    if (st?.value?.helper === "ready") break;
    if (Date.now() > end) throw new Error(`o helper não ficou de pé: ${st?.value?.helper ?? "sem resposta"}`);
  }

  await step("uma pausa no meio da correção: o meio da palavra é recusado, e a palavra inteira vira o cartão", async () => {
    const lastKey = 2.6;
    const sent = await pasteEdit([
      { at: 0.8, value: value("o ") },
      { at: 1.0, value: value("o S") },
      { at: 1.2, value: value("o SI") },
      // a pessoa olha a tela por mais de um segundo
      { at: 2.4, value: value("o SIL") },
      { at: lastKey, value: value("o SILO") },
    ]);
    await waitLog(/paste: edit reported #1 /, sent);
    const refused = await waitLog(/\[learn\] not offered: /, sent);
    assert.match(refused.log, /not offered: different/, "o meio da palavra (SI) é outra palavra para o app");
    await waitLog(/paste: edit reported #2 /, sent);
    const offered = await waitLog(/\[learn\] offered a correction/, sent);
    const delay = offered.at - (sent + lastKey);
    assert.ok(delay < 0.5, `o cartão saiu ${delay.toFixed(3)} s depois da última tecla`);
    return `cartão ${Math.round(delay * 1000)} ms depois da última tecla`;
  });

  await step("o cartão sai menos de 0,5 s depois da última tecla (5 vezes)", async () => {
    const delays: number[] = [];
    for (let i = 0; i < 5; i++) {
      const lastKey = 0.9 + i * 0.03;
      const sent = await pasteEdit([
        { at: lastKey - 0.45, value: value("o S") },
        { at: lastKey - 0.3, value: value("o SI") },
        { at: lastKey - 0.15, value: value("o SIL") },
        { at: lastKey, value: value("o SILO") },
      ]);
      const offered = await waitLog(/\[learn\] offered a correction/, sent);
      delays.push(offered.at - (sent + lastKey));
    }
    const worst = Math.max(...delays);
    assert.ok(worst < 0.5, `o pior: ${worst.toFixed(3)} s`);
    return `${delays.map((d) => Math.round(d * 1000)).join(", ")} ms`;
  });

  await step("a segunda correção da mesma palavra vira outro cartão", async () => {
    const sent = await pasteEdit([
      { at: 0.5, value: value("o SILO") },
      { at: 3, value: value("o Silo") },
    ]);
    const first = await waitLog(/\[learn\] offered a correction/, sent);
    const second = await waitLog(/\[learn\] offered a correction/, first.at + 0.001);
    assert.ok(second.at - sent > 3, "o segundo cartão é o da segunda correção");
    await waitLog(/paste: edit reported #2 /, sent);
  });

  await step("parada, a vigia lê o campo a cada 0,7 s, como antes; o CPU do helper nos 20 s", async () => {
    const pid = Bun.spawnSync(["pgrep", "-f", `${resolve(app, "..", "native", ".build")}/.*/kiwi-helper`]).stdout.toString().trim().split("\n")[0];
    const cpu = () => Bun.spawnSync(["ps", "-o", "cputime=", "-p", pid ?? ""]).stdout.toString().trim();
    const before = cpu();
    const sent = await pasteEdit([]);
    const ended = await waitLog(/paste: edit watch ended \(window\)/, sent, 30_000);
    const reads = Number(/reads (\d+)/.exec(ended.log)?.[1]);
    assert.ok(reads <= 29, `leu ${reads} vezes`);
    return `${reads} leituras em 20 s; CPU do helper ${before} → ${cpu()}`;
  });
} finally {
  close();
  await cli(["stop"]).catch(() => "");
  rmSync(data, { recursive: true, force: true });
}

for (const line of results) console.log(line);
if (failed) process.exit(1);
console.log("learn-card-check: tudo certo");
