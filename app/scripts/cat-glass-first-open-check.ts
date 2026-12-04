// O balão do gato no vidro já na 1ª abertura, com o helper como o do release (T1965, spec #1942).
//
// O app publicado abria o balão sem o vidro: o helper do release é linkado no SDK 26 (o `LC_BUILD_VERSION` diz
// `sdk 26.x`), e com ele o WebKit chama o `didFinish` com o documento ainda `interactive`, antes de o módulo da página
// criar o `window.kiwiOverlay`. O vidro que o helper mandava ali se perdia. O helper que o SwiftPM compila aqui sai com
// `sdk 14.0` e tem o comportamento antigo: com ele, o defeito nunca aparece, e um teste passava com ou sem a correção.
//
// Por isso o roteiro remarca uma cópia do helper release com o SDK do runner (`vtool -set-build-version`, assinada ad
// hoc). O comportamento novo vem a partir do SDK 26.2: com 26.0 e 26.1, o defeito some também (medido no T1965); o
// padrão é o 26.5, o da v2026.12.3. Depois, o roteiro abre o balão do zero várias vezes pelo
// `kiwi-helper --glass-probe --opens` (o `CatOverlay` e a página de verdade, fora de todas as telas, sem forçar o vidro,
// sem mic e nada na tela de ninguém). Enquanto a página carrega, a sonda troca a língua e a cor (a URL leva as de antes),
// como quando a pessoa muda nos Ajustes. Cada abertura tem de sair com a página e o vidro nativo no vidro, e com a
// língua e a cor novas: as três iam no `didFinish` e se perdiam. Sem a correção, as aberturas caem todas.
//
// Máquina compartilhada: pegue `kiwi lock bench --ttl 10m` antes (AGENTS.md). ~30 s com 10 aberturas.
//
//   (cd ../native && swift build -c release --product kiwi-helper)
//   bun scripts/cat-glass-first-open-check.ts [--opens 10] [--sdk 26.5]
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const app = path.resolve(import.meta.dirname, "..");
const release = path.join(app, "..", "native", ".build", "release");
const helper = path.join(release, "kiwi-helper");
if (!existsSync(helper)) {
  console.error(`sem o helper release em ${helper}. Rode \`swift build -c release --product kiwi-helper\` em native/.`);
  process.exit(2);
}
const opt = (name: string, d: string) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : d;
};
const OPENS = Number(opt("--opens", "10"));
const SDK = opt("--sdk", "26.5");

function run(cmd: string, args: string[]) {
  const r = spawnSync(cmd, args, { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")}: ${r.stderr || r.stdout}`);
  return r.stdout;
}

/** A versão mínima e o SDK do `LC_BUILD_VERSION` (o `otool -l`). */
function buildVersion(file: string) {
  const out = run("otool", ["-l", file]);
  const at = out.indexOf("LC_BUILD_VERSION");
  const block = at >= 0 ? out.slice(at, at + 400) : "";
  return { minos: /minos (\S+)/.exec(block)?.[1], sdk: /sdk (\S+)/.exec(block)?.[1] };
}

// A cópia remarcada fica ao lado do helper: o `@rpath` dele (o framework do transcribe) e os bundles do SwiftPM são
// procurados ali.
const marked = path.join(release, "kiwi-helper-sdk-runner");
const before = buildVersion(helper);
if (!before.minos) throw new Error(`sem o LC_BUILD_VERSION em ${helper}`);
copyFileSync(helper, marked);
run("vtool", ["-set-build-version", "macos", before.minos, SDK, "-replace", "-output", marked, marked]);
run("codesign", ["-f", "-s", "-", marked]);
const after = buildVersion(marked);
console.log(`o helper: sdk ${before.sdk} → cópia com sdk ${after.sdk} (o do release), minos ${after.minos}`);
if (after.sdk !== SDK) throw new Error(`a cópia saiu com o sdk ${after.sdk}, não ${SDK}`);

const page = path.join(app, "dist", "catoverlay");
const build = spawnSync("bun", ["x", "vite", "build"], { cwd: app, stdio: "ignore", env: { ...process.env, KIWI_UI_WINDOW: "catoverlay" } });
if (build.status !== 0 || !existsSync(path.join(page, "index.html"))) throw new Error("o build da página catoverlay falhou");

const tmp = mkdtempSync(path.join(tmpdir(), "kiwi-glass-first-open-"));
let failed = false;
try {
  const r = spawnSync(marked, ["--glass-probe", tmp, "--page", page, "--opens", String(OPENS)], {
    encoding: "utf8", timeout: 60_000 + OPENS * 15_000, env: { ...process.env, KIWI_FAKE_AGENT: "1" },
  });
  const line = r.stdout.trim().split("\n").at(-1) ?? "{}";
  const res = JSON.parse(line) as { opens?: Array<Record<string, unknown>> | string };
  if (typeof res.opens === "string") {
    // O vidro desligado neste Mac (macOS < 26, "Reduzir transparência"): não há o que provar.
    console.log(`pulado: ${res.opens}`);
  } else {
    const opens = res.opens ?? [];
    const bad = opens.filter((o) => o.ok !== true);
    for (const o of bad) {
      console.log(`  abertura ${o.abertura} (${o.tema}): página no vidro ${o.paginaNoVidro}, vidro nativo ${o.vidroNativo}, língua ${o.lingua}, cor ${o.cor}${o.erro ? `, ${o.erro}` : ""}`);
    }
    console.log(`${opens.length - bad.length} de ${OPENS} aberturas com o balão no vidro e a língua e a cor trocadas no carregamento`);
    failed = r.status !== 0 || opens.length !== OPENS || bad.length > 0;
    if (failed && !bad.length) console.log(`exit ${r.status}: ${(r.stderr ?? "").slice(-400)}`);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
  rmSync(marked, { force: true });
}
console.log(failed ? "FALHOU: a 1ª abertura perdeu o vidro, a língua ou a cor" : "ok");
process.exit(failed ? 1 : 0);
