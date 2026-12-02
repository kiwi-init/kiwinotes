// A voz do Kiwi pelo Google Cloud TTS nos Ajustes (T37002, spec #36976): Ajustes › Agente › Voz, no hub de verdade, com
// o AppEngine headless, o agente de mentira (`KIWI_FAKE_AGENT`), a voz de mentira (`KIWI_FAKE_SPEECH`) e o Google de
// mentira (`KIWI_FAKE_GOOGLE_TTS`), num WebKit headless: nada na tela de ninguém, nada vai à rede, nenhuma chave de
// verdade. Três cenas, cada uma num headless próprio:
// 1. pt, sem chave: as três opções, a chave, "guarde a chave", o Testar desligado e o aviso da política do Google. A chave
//    de exemplo colada vai ao Keychain falso e não fica na tela nem nos arquivos; as vozes Chirp 3 HD aparecem, a escolha
//    vai às settings, o Testar fala, e apagar a chave volta ao começo.
// 2. pt, com chave e tudo falhando: o motivo nas vozes, no Testar e na linha da queda para a voz local.
// 3. en, com chave: a mesma tela em inglês, sem nenhuma frase do catálogo em português.
//
//   bun scripts/google-tts-settings-check.ts [pasta dos prints]
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Browser, type Page, webkit } from "playwright-core";
import { connect, request } from "./cli";
import { openWindow, type UiContext } from "./ui-page";
import { fakeRegistry } from "../src/agent/fake/registry";
import { enAgent } from "../src/shared/i18n/agent.en.ts";
import { ptAgent } from "../src/shared/i18n/agent.pt.ts";

const app = resolve(import.meta.dir, "..");
const outArg = process.argv[2];
const out = resolve(outArg ?? mkdtempSync(join(tmpdir(), "kiwi-T37002-")));
mkdirSync(out, { recursive: true });
/** A chave de exemplo que a cena 1 cola: inventada, no formato que o Keychain aceita. */
const EXAMPLE_KEY = "exemplo-chave-google-0000";
const registry = fakeRegistry([
  { name: "@agentclientprotocol/claude-agent-acp", version: "0.106.0", files: { "dist/index.js": "" } },
  { name: "zod", version: "4.6.7", files: { "index.js": "" } },
]);
const pt = (k: keyof typeof ptAgent) => ptAgent[k] as string;
const en = (k: keyof typeof enAgent) => enAgent[k] as string;
const fill = (s: string, params: Record<string, string>) => s.replace(/\{(\w+)\}/g, (_, k: string) => params[k] ?? `{${k}}`);

interface Scene {
  data: string;
  ctx: UiContext;
  invoke: (cap: string, args?: unknown) => Promise<any>;
  stop: () => Promise<void>;
}

/** Um headless só da cena, com o estado do Google de mentira e a língua; o agente pronto, o Kiwi falando e o Google escolhido. */
async function scene(fake: object, language: "pt" | "en"): Promise<Scene> {
  const data = mkdtempSync(join(tmpdir(), "kiwi-google-tts-"));
  writeFileSync(join(data, "settings.json"), JSON.stringify({ version: 1, firstRun: "done", language }));
  const packages = join(data, "packages.json");
  writeFileSync(packages, JSON.stringify(registry.pinned));
  const env = {
    ...process.env,
    KIWI_FAKE_AGENT: "1",
    KIWI_FAKE_SPEECH: "1",
    KIWI_FAKE_GOOGLE_TTS: JSON.stringify(fake),
    KIWI_ADAPTER_REGISTRY: registry.url,
    KIWI_ADAPTER_PACKAGES: packages,
    KIWI_SYSTEM_LANG: language === "en" ? "en-US" : "pt-BR",
    KIWI_LANGUAGE_CHOICE: "1",
  };
  const cli = async (args: string[]) => {
    const p = Bun.spawn([process.execPath, join(app, "scripts/cli.ts"), ...args, "--data", data], { cwd: app, stdout: "pipe", stderr: "pipe", env });
    const text = await new Response(p.stdout).text();
    assert.equal(await p.exited, 0, text + (await new Response(p.stderr).text()));
  };
  await cli(["start", "--no-helper"]);
  const ctx: UiContext = {
    data,
    send: async (msg) => {
      const r = await request(data, msg);
      assert.ok(r, `o headless em ${data} parou`);
      return r;
    },
    subscribe: async (topics, onMsg) => {
      const c = await connect(data, (line) => {
        if (!("id" in line)) onMsg(line);
      });
      assert.ok(c);
      c.write({ id: 0, cmd: "subscribe", topics, follow: true, backlog: false });
      return () => c.close();
    },
  };
  const invoke = async (cap: string, args: unknown = {}) => {
    const r = await ctx.send({ cmd: "invoke", cap, args });
    assert.equal(r.ok, true, JSON.stringify(r));
    return r.value as any;
  };
  const stop = async () => {
    await cli(["stop"]).catch(() => {});
    rmSync(data, { recursive: true, force: true });
  };
  try {
    await invoke("agent.enable", { consent: true });
    await invoke("agent.configure", { onboarding: { state: "done" } });
    await invoke("agent.download");
    for (let n = 0; (await invoke("agent.status")).adapter.phase !== "ready"; n++) {
      assert.ok(n < 200, "o adaptador de mentira não ficou pronto");
      await Bun.sleep(100);
    }
    await invoke("agent.configure", { catSpeaks: true });
    await invoke("settings.set", { catVoiceProvider: "google" });
  } catch (e) {
    await stop();
    throw e;
  }
  return { data, ctx, invoke, stop };
}

const panel = ".kn-prefs-topic[data-topic=agent] .kn-prefs-tabpanel[data-tab=voice]";
const row = (label: string) => `${panel} .kn-row:has(.kn-row-label:text-is("${label}"))`;
const hintOf = (p: Page, label: string) => p.locator(`${row(label)} .kn-row-hint`).innerText();
/** Espera o texto de um seletor do Playwright (o `:text-is` não vale no `document.querySelector`). */
async function waitText(p: Page, sel: string, want: string, ms = 10_000) {
  let got = "";
  for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(100)) {
    got = (await p.locator(sel).first().textContent().catch(() => null)) ?? "";
    if (got === want) return;
  }
  assert.fail(`${sel}: esperava "${want}", veio "${got}"`);
}
/** Espera o seletor das vozes com `n` opções. */
async function waitOptions(p: Page, sel: string, n: number, ms = 15_000) {
  for (const end = Date.now() + ms; (await p.locator(`${sel} option`).count()) !== n; await Bun.sleep(100)) {
    assert.ok(Date.now() < end, `${sel}: esperava ${n} vozes, há ${await p.locator(`${sel} option`).count()}`);
  }
}
async function open(browser: Browser, s: Scene, theme: "light" | "dark") {
  const w = await openWindow(browser, s.ctx, {
    window: "hub", scale: 2, theme, width: 900, height: 1500, motion: false, browser: "webkit",
    query: { section: "settings", topic: "agent", tab: "voice" },
  });
  await w.page.waitForSelector(`${panel} .kn-row`, { timeout: 15000 });
  return w;
}
/** Todos os arquivos da pasta de dados, para procurar a chave: nada do que o app escreve pode ter ela. */
function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    const st = statSync(p, { throwIfNoEntry: false });
    if (!st) return [];
    // Só arquivos comuns: o `control.sock` do headless não se abre.
    return st.isDirectory() ? filesUnder(p) : st.isFile() && st.size < 20_000_000 ? [p] : [];
  });
}
const shot = async (p: Page, name: string) => {
  await Bun.sleep(300);
  await p.locator(panel).screenshot({ path: join(out, `${name}.png`) });
};

const browser = await webkit.launch({ headless: true });
const checks: string[] = [];
try {
  // 1. pt, sem chave.
  {
    const s = await scene({ hasKey: false, voices: "ok", test: "ok" }, "pt");
    try {
      const w = await open(browser, s, "light");
      const p = w.page;
      try {
        await p.waitForSelector(row(pt("agent.voice.el.key")), { timeout: 15000 });
        const options = await p.locator(`${row(pt("agent.voice.provider"))} [role=radio], ${row(pt("agent.voice.provider"))} button`).allInnerTexts();
        assert.ok(options.some((o) => o.includes("Google Cloud")) && options.some((o) => o.includes("ElevenLabs")) && options.some((o) => o.includes("Local")), JSON.stringify(options));
        assert.equal(await hintOf(p, pt("agent.voice.speaks")), pt("agent.voice.hint.google"));
        assert.match(await hintOf(p, pt("agent.voice.el.key")), /Keychain do Mac, e só lá/);
        assert.equal(await hintOf(p, pt("agent.voice.gg.voice")), pt("agent.voice.gg.voice.needsKey"));
        assert.equal(await p.locator(`${row(pt("agent.voice.el.test.label"))} button`).isDisabled(), true, "o Testar sem chave");
        assert.equal(await hintOf(p, pt("agent.voice.el.privacy")), pt("agent.voice.gg.privacy.hint"));
        assert.match(await hintOf(p, pt("agent.voice.label")), new RegExp(pt("agent.voice.gg.localBackup")));
        await shot(p, "1-sem-chave-pt");
        checks.push("pt, sem chave: Local | ElevenLabs | Google Cloud, a chave, 'guarde a chave', o Testar desligado, a política do Google e a voz local de reserva");

        // Uma chave com cara errada não sai do campo.
        await p.locator(`${row(pt("agent.voice.el.key"))} input`).fill("curta");
        await p.locator(`${row(pt("agent.voice.el.key"))} button[type=submit]`).click();
        assert.equal(await hintOf(p, pt("agent.voice.el.key")), pt("agent.voice.gg.key.invalid"));
        assert.equal((await s.invoke("googleTts.status")).hasKey, false);

        // A chave de exemplo: vai ao Keychain falso, o campo some, e as vozes Chirp 3 HD aparecem (sem a Neural2).
        await p.locator(`${row(pt("agent.voice.el.key"))} input`).fill(EXAMPLE_KEY);
        await p.locator(`${row(pt("agent.voice.el.key"))} button[type=submit]`).click();
        await p.locator(`${row(pt("agent.voice.el.key"))} input`).waitFor({ state: "detached" });
        assert.equal(await hintOf(p, pt("agent.voice.el.key")), pt("agent.voice.gg.key.saved"));
        assert.equal((await s.invoke("googleTts.status")).hasKey, true);
        const voiceSel = `${row(pt("agent.voice.gg.voice"))} select`;
        await waitOptions(p, voiceSel, 3);
        assert.deepEqual(await p.locator(`${voiceSel} option`).allInnerTexts(), ["Aoede · feminina", "Charon · masculina", "Kore · feminina"]);
        assert.equal(await hintOf(p, pt("agent.voice.gg.voice")), fill(pt("agent.voice.gg.voice.hint"), { lang: pt("agent.voice.gg.lang.ptBR") }));
        await p.locator(voiceSel).selectOption("Charon");
        for (let n = 0; (await s.invoke("settings.get")).googleTtsVoice !== "Charon"; n++) {
          assert.ok(n < 50, "a voz escolhida não foi às settings");
          await Bun.sleep(100);
        }
        await p.waitForSelector(`${row(pt("agent.voice.gg.voice"))} button:text-is("${fill(pt("agent.voice.gg.voice.reset"), { name: "Aoede" })}")`);
        await p.locator(`${row(pt("agent.voice.el.test.label"))} button`).click();
        await waitText(p, `${row(pt("agent.voice.el.test.label"))} .kn-row-hint`, pt("agent.voice.el.test.ok"));
        await shot(p, "2-com-chave-pt");
        checks.push("pt: a chave colada vai ao Keychain (falso) e o campo some; as 3 vozes Chirp 3 HD (sem a Neural2), a escolha vai às settings, o Testar fala");

        // A chave não fica na tela nem em nada que o app escreveu.
        assert.ok(!(await p.content()).includes(EXAMPLE_KEY), "a chave na página");
        const leaks = filesUnder(s.data).filter((f) => readFileSync(f).includes(EXAMPLE_KEY));
        assert.deepEqual(leaks, [], "a chave num arquivo do app");
        checks.push("a chave de exemplo não aparece na página nem em nenhum arquivo da pasta de dados (settings, log)");

        // Apagar a chave volta ao começo.
        await p.locator(`${row(pt("agent.voice.el.key"))} button`).click();
        await p.waitForSelector(`${row(pt("agent.voice.el.key"))} input`);
        assert.equal(await hintOf(p, pt("agent.voice.gg.voice")), pt("agent.voice.gg.voice.needsKey"));
        assert.equal((await s.invoke("googleTts.status")).hasKey, false);
        checks.push("apagar a chave volta ao campo, e a lista das vozes pede a chave de novo");
        assert.deepEqual(w.report.problems, []);
      } finally {
        await w.close();
      }
    } finally {
      await s.stop();
    }
  }

  // 2. pt, com chave e tudo falhando.
  {
    const s = await scene({ hasKey: true, voices: "api_not_enabled", test: "quota_exceeded", fallback: { reason: "network", at: "2026-11-26T10:00:00Z" } }, "pt");
    try {
      const w = await open(browser, s, "dark");
      const p = w.page;
      try {
        await p.waitForSelector(row(pt("agent.voice.el.fallback")), { timeout: 15000 });
        await waitText(p, `${row(pt("agent.voice.gg.voice"))} .kn-row-hint`, fill(pt("agent.voice.gg.voice.failed"), { reason: pt("agent.voice.gg.reason.api_not_enabled") }));
        assert.deepEqual(await p.locator(`${row(pt("agent.voice.gg.voice"))} select option`).allInnerTexts(), ["Aoede"]);
        assert.match(await hintOf(p, pt("agent.voice.el.fallback")), /o Kiwi falou com a voz local\. Sem conexão com o Google Cloud\.$/);
        await p.locator(`${row(pt("agent.voice.el.test.label"))} button`).click();
        await waitText(p, `${row(pt("agent.voice.el.test.label"))} .kn-row-hint`, fill(pt("agent.voice.el.test.failed"), { reason: pt("agent.voice.gg.reason.quota_exceeded") }));
        await shot(p, "3-falhas-pt-escuro");
        checks.push("pt, com chave e falhando: o motivo nas vozes (API não ativada), no Testar (cota) e na queda para a voz local (sem conexão)");
        assert.deepEqual(w.report.problems, []);
      } finally {
        await w.close();
      }
    } finally {
      await s.stop();
    }
  }

  // 3. en, com chave.
  {
    const s = await scene({ hasKey: true, voices: "ok", test: "ok" }, "en");
    try {
      assert.equal((await s.invoke("app.locale")).locale, "en");
      const w = await open(browser, s, "light");
      const p = w.page;
      try {
        const voiceSel = `${row(en("agent.voice.gg.voice"))} select`;
        await waitOptions(p, voiceSel, 3);
        assert.deepEqual(await p.locator(`${voiceSel} option`).allInnerTexts(), ["Aoede · female", "Charon · male", "Kore · female"]);
        assert.equal(await hintOf(p, en("agent.voice.gg.voice")), fill(en("agent.voice.gg.voice.hint"), { lang: en("agent.voice.gg.lang.enUS") }));
        assert.equal(await hintOf(p, en("agent.voice.el.privacy")), en("agent.voice.gg.privacy.hint"));
        assert.equal(await hintOf(p, en("agent.voice.speaks")), en("agent.voice.hint.google"));
        // Nenhuma frase das linhas do Google em português.
        const text = (await p.locator(panel).textContent()) ?? "";
        for (const [k, v] of Object.entries(ptAgent)) {
          if (!k.startsWith("agent.voice.gg.") || typeof v !== "string") continue;
          const piece = v.split(/\{\w+\}/).map((x) => x.trim()).sort((a, b) => b.length - a.length)[0] ?? "";
          if (piece.length >= 12) assert.ok(!text.includes(piece), `português na tela em inglês: "${piece}"`);
        }
        await shot(p, "4-com-chave-en");
        checks.push("en, com chave: as vozes em US English com o gênero, a política do Google e nenhuma frase em português");
        assert.deepEqual(w.report.problems, []);
      } finally {
        await w.close();
      }
    } finally {
      await s.stop();
    }
  }
  console.log(JSON.stringify({ ok: true, checks }, null, 2));
} finally {
  await browser.close();
  registry.stop?.();
  if (!outArg) rmSync(out, { recursive: true, force: true });
}
console.log(outArg ? `prints em ${out}` : "prints apagados (para guardar, a pasta como argumento)");
