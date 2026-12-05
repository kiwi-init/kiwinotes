// O balão do gato no vidro já na 1ª abertura, com o helper como o do release (T1965, spec #1942).
//
// O app publicado abria o balão sem o vidro: o helper do release é linkado no SDK 26 (o `LC_BUILD_VERSION` diz
// `sdk 26.x`), e com ele o WebKit chama o `didFinish` com o documento ainda `interactive`, antes de o módulo da página
// criar o `window.kiwiOverlay`. O vidro que o helper mandava ali se perdia. O helper que o SwiftPM compila aqui sai com
// `sdk 14.0` e tem o comportamento antigo: com ele, o defeito nunca aparece, e um teste passava com ou sem a correção.
//
// Por isso o roteiro sobe a cópia do helper release com o SDK do release (`releaseSdkHelper`, spec #2980: o SDK de
// `native/release-sdk.txt`, com `vtool -set-build-version` e assinada ad hoc). O comportamento novo vem a partir do SDK
// 26.2: com 26.0 e 26.1, o defeito some também (medido no T1965). Sem esse SDK (`KIWI_HELPER_SDK=local`), o roteiro não
// prova nada e para. Depois, o roteiro abre o balão do zero várias vezes pelo
// `kiwi-helper --glass-probe --opens` (o `CatOverlay` e a página de verdade, fora de todas as telas, sem forçar o vidro,
// sem mic e nada na tela de ninguém). Enquanto a página carrega, a sonda troca a língua e a cor (a URL leva as de antes),
// como quando a pessoa muda nos Ajustes. Cada abertura tem de sair com a página e o vidro nativo no vidro, e com a
// língua e a cor novas: as três iam no `didFinish` e se perdiam. Sem a correção, as aberturas caem todas.
//
// Máquina compartilhada: pegue `kiwi lock bench --ttl 10m` antes (AGENTS.md). ~30 s com 10 aberturas.
//
//   (cd ../native && swift build -c release --product kiwi-helper)
//   bun scripts/cat-glass-first-open-check.ts [--opens 10]
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { releaseSdk, releaseSdkHelper } from "../src/headless/release-sdk.ts";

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

// A cópia com o SDK do release, ao lado do helper (o `@rpath` dele e os bundles do SwiftPM são procurados ali); ela se
// refaz quando o helper muda.
const picked = releaseSdkHelper(helper);
console.log(`helper: ${picked.path} (${picked.note})`);
if (picked.sdk !== releaseSdk()) {
  console.error(`o helper sobe com o sdk ${picked.sdk ?? "?"}, não o do release (${releaseSdk()}): com ele o defeito não aparece, e o roteiro não provaria nada`);
  process.exit(2);
}
const marked = picked.path;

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
}
console.log(failed ? "FALHOU: a 1ª abertura perdeu o vidro, a língua ou a cor" : "ok");
process.exit(failed ? 1 : 0);
