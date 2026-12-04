// O helper dos testes marcado com o SDK do release (spec #2980, T2987).
//
// O `LC_BUILD_VERSION` do binário diz com qual SDK ele foi linkado, e o macOS decide por ele o comportamento "linked on
// or after" do AppKit e do WebKit. O helper do `release.yml` sai `sdk 26.5`; o que o `swift build` gera neste Mac sai
// `sdk 14.0` (o Xcode 27.2 carimba a versão mínima). Com o SDK ≥ 26.2, o WebKit chama o `didFinish` com a página ainda
// carregando: o balão perdia o vidro na 1ª abertura só no app publicado (T1965), e os roteiros daqui passavam verdes.
//
// Então quem sobe o helper de verdade (o headless e os roteiros que o chamam direto) usa uma cópia remarcada com o SDK de
// `native/release-sdk.txt` (`vtool -set-build-version`, assinada ad hoc). A cópia fica ao lado do helper
// (`kiwi-helper-sdk26.5`): o `@rpath` dele (o framework do transcribe) e os bundles do SwiftPM são procurados ali. Ela se
// refaz quando o conteúdo do helper muda (o sha256 em `<cópia>.src`). Nada de tela nem de LaunchServices: só arquivos no `.build`.
//
// `KIWI_HELPER_SDK=local` desliga (o comportamento antigo, o SDK que o build deu). O `swift test` não passa por aqui:
// ele roda dentro do `xctest` do Xcode, e é o SDK dele que conta.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

export const RELEASE_SDK_FILE = path.resolve(import.meta.dirname, "..", "..", "..", "native", "release-sdk.txt");

/** O SDK do release, de `native/release-sdk.txt` (`26.5`). */
export function releaseSdk(file = RELEASE_SDK_FILE): string {
  const sdk = readFileSync(file, "utf8").trim();
  if (!/^\d+\.\d+(\.\d+)?$/.test(sdk)) throw new Error(`${file}: "${sdk}" não é uma versão de SDK (26.5)`);
  return sdk;
}

function run(cmd: string, args: string[]): string {
  const r = spawnSync(cmd, args, { encoding: "utf8" });
  if (r.error || r.status !== 0) throw new Error(`${cmd} ${args.join(" ")}: ${r.error?.message ?? (r.stderr || r.stdout).trim()}`);
  return r.stdout;
}

/** A versão mínima e o SDK do `LC_BUILD_VERSION` do binário (o `otool -l`). */
export function buildVersion(file: string): { minos?: string; sdk?: string } {
  const out = run("otool", ["-l", file]);
  const at = out.indexOf("LC_BUILD_VERSION");
  const block = at >= 0 ? out.slice(at, at + 400) : "";
  return { minos: /minos (\S+)/.exec(block)?.[1], sdk: /sdk (\S+)/.exec(block)?.[1] };
}

const sha256 = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");

/**
 * A cópia de `helper` com o `sdk`, ao lado dele; refeita quando falta, tem outro SDK ou veio de outro helper. "Outro
 * helper" é pelo conteúdo (o sha256 ao lado, em `<cópia>.src`), não pela data: um build que deixa uma data antiga
 * faria o roteiro rodar a cópia do helper anterior sem ninguém ver.
 */
export function markWithSdk(helper: string, sdk: string): string {
  const copy = `${helper}-sdk${sdk}`;
  const stamp = `${copy}.src`;
  const source = sha256(helper);
  if (existsSync(copy) && existsSync(stamp) && readFileSync(stamp, "utf8").trim() === source && buildVersion(copy).sdk === sdk) return copy;
  const { minos } = buildVersion(helper);
  if (!minos) throw new Error(`sem o LC_BUILD_VERSION em ${helper}`);
  // Dois roteiros ao mesmo tempo: cada um escreve a sua e troca pelo rename, que é atômico.
  const tmp = `${copy}.tmp-${process.pid}`;
  try {
    copyFileSync(helper, tmp);
    run("vtool", ["-set-build-version", "macos", minos, sdk, "-replace", "-output", tmp, tmp]);
    run("codesign", ["-f", "-s", "-", tmp]);
    renameSync(tmp, copy);
    writeFileSync(`${stamp}.tmp-${process.pid}`, `${source}\n`);
    renameSync(`${stamp}.tmp-${process.pid}`, stamp);
  } finally {
    rmSync(tmp, { force: true });
  }
  const got = buildVersion(copy).sdk;
  if (got !== sdk) throw new Error(`a cópia ${copy} saiu com o sdk ${got}, não ${sdk}`);
  return copy;
}

export type PickedHelper = { path: string; sdk?: string; marked: boolean; note: string };

/**
 * O helper que os testes sobem: a cópia com o SDK do release, ou o próprio `helper` quando ele já tem esse SDK, quando
 * `KIWI_HELPER_SDK=local`, quando está dentro de um `.app` (escrever ali quebraria a assinatura dele) ou fora do macOS.
 */
export function releaseSdkHelper(helper: string, env: Record<string, string | undefined> = process.env, sdkFile = RELEASE_SDK_FILE): PickedHelper {
  const mode = env.KIWI_HELPER_SDK || "release";
  if (mode !== "release" && mode !== "local") throw new Error(`KIWI_HELPER_SDK=${mode}: use release (o padrão) ou local`);
  if (process.platform !== "darwin") return { path: helper, marked: false, note: "fora do macOS: como está" };
  const current = buildVersion(helper).sdk;
  // Um helper falso dos testes (um script, um binário de exemplo sem o comando de carga): não há SDK a trocar.
  if (!current) return { path: helper, marked: false, note: "sem LC_BUILD_VERSION (não é o helper compilado): como está" };
  if (mode === "local") return { path: helper, sdk: current, marked: false, note: `sdk ${current}, o do build (KIWI_HELPER_SDK=local)` };
  const sdk = releaseSdk(sdkFile);
  if (current === sdk) return { path: helper, sdk, marked: false, note: `sdk ${sdk}, o do release` };
  if (/\.app\//.test(path.resolve(helper))) {
    return { path: helper, sdk: current, marked: false, note: `sdk ${current}, dentro de um .app: como está (o release é ${sdk})` };
  }
  return { path: markWithSdk(helper, sdk), sdk, marked: true, note: `sdk ${sdk}, o do release (cópia de ${path.basename(helper)} sdk ${current}; KIWI_HELPER_SDK=local desliga)` };
}

/** Para os roteiros: o caminho do helper que sobe, e uma linha dizendo qual (se não existe, devolve como veio). */
export function helperForScripts(helper: string): string {
  if (!existsSync(helper)) return helper;
  const picked = releaseSdkHelper(helper);
  console.log(`helper: ${picked.path} (${picked.note})`);
  return picked.path;
}
