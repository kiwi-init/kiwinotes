// T35893: os roteiros do Calendário fixam o "hoje" do main com o KIWI_TODAY, e a busca ordena por ele (os de hoje em
// diante primeiro). Sem o KIWI_TODAY, o relógio. Pelo headless, --no-helper e dados num tmp: nada na tela.

import { afterAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import path from "node:path";

import { tempDir } from "../../test/tmp.ts";

const appDir = path.resolve(import.meta.dirname, "..", "..");
// Cada chamada é um `bun` novo; na máquina compartilhada, com carga, um spawn leva até ~4 s (T15965).
const PER_CALL_MS = 10_000;

/** Um headless por pasta, com o `KIWI_TODAY` dado. */
function headless(today: string) {
  const data = tempDir("kn-today-");
  const cli = async (args: string[]): Promise<{ code: number; json: { value?: Record<string, unknown> } | null }> => {
    const p = Bun.spawn([process.execPath, path.join(appDir, "scripts", "cli.ts"), ...args, "--data", data], {
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, KIWI_HEADLESS_DATA: "", KIWI_TODAY: today },
    });
    const out = await new Response(p.stdout).text();
    const code = await p.exited;
    try {
      return { code, json: JSON.parse(out) };
    } catch {
      return { code, json: null };
    }
  };
  afterAll(async () => {
    await cli(["stop"]);
    rmSync(data, { recursive: true, force: true });
  }, PER_CALL_MS * 2);
  return cli;
}

const before = headless("2026-11-30");
const between = headless("2026-12-02");

for (const [cli, today, first] of [
  [before, "2026-11-30", "2026-12-01"],
  [between, "2026-12-02", "2026-12-03"],
] as const) {
  test(
    `com o KIWI_TODAY=${today}, a busca põe primeiro a vez de ${first}`,
    async () => {
      expect((await cli(["start", "--no-helper"])).code).toBe(0);
      const content = "# Oficina\n\n- [ ] Trocar a lâmpada @ 2026-12-01 10:00\n- [ ] Trocar o filtro @ 2026-12-03 10:00\n";
      expect((await cli(["invoke", "notes.create", JSON.stringify({ folder: "Oficina", title: "Pendências", content })])).code).toBe(0);
      const found = await cli(["invoke", "calendar.search", JSON.stringify({ query: "trocar" })]);
      const items = (found.json?.value as { items: { start: string }[] }).items;
      expect(items.map((i) => i.start.slice(0, 10))).toEqual([first, first === "2026-12-01" ? "2026-12-03" : "2026-12-01"]);
    },
    PER_CALL_MS * 4,
  );
}
