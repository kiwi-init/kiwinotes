// postBuild e postWrap (electrobun.config.ts): põe no Info.plist do .app as frases que o macOS mostra ao pedir
// permissão, e depois assina o .app inteiro ad hoc.
//
// - As frases: o Electrobun não tem campo para elas, e sem o NSMicrophoneUsageDescription o macOS nega o mic ao helper,
//   que roda como filho do app (#133).
// - A assinatura (T658): com `codesign: false`, o launcher sai só com a assinatura do linker (`Identifier=launcher`,
//   `Info.plist=not bound`, bundle sem selo). O TCC atribui o helper ao launcher, mas a Acessibilidade ligada nos
//   Ajustes para o "Kiwi Notes.app" não valia para ele. Assinado aqui, o launcher fica com
//   `Identifier=app.kiwinotes.desktop`, o Info.plist bound e os recursos selados. O custo: a assinatura ad hoc é o
//   cdhash, que muda a cada build, então a cada build novo a permissão precisa ser dada de novo. Isso só some com uma
//   Developer ID (decisão do harry, fora do T658).
// - A ordem importa: o `plutil` muda o Info.plist, então a assinatura vem depois dele. Com `codesign: true`, o Hutch
//   assina depois disto (postWrap roda "before final packaging/signing"); confira com `codesign --verify --deep --strict`.
// - No postWrap, o app de dentro do `KiwiNotes.app.tar.zst` é reassinado antes do wrapper (T762): o Electrobun mexe
//   no `version.json` dele depois do postBuild. Ver `signing.ts`. O postPackage (`verify-signature.ts`) confere tudo.
// - Só no wrapper, o `LSEnvironment` com `ELECTROBUN_INSTALLER_UI_AUTOCLOSE=1` (T951). No 1º `open` de um build novo,
//   o wrapper (o extractor do Electrobun) desempacota, relança o app com `open -n` e fica com a janela "Installation
//   complete" aberta, esperando o "Close". Essa janela tem o mesmo bundle id e o mesmo caminho do app novo. Sair dela
//   pelo Dock ou com ⌘Q manda o Quit para todas as instâncias do Kiwi Notes, e o app recém-aberto sai junto (no log de
//   14:45:22 e de 12:07:38: o app sobe, recebe "Quit AppleEvent" 9 a 12 s depois, e o wrapper sai 5 s depois disso).
//   Com a variável, o extractor fecha a janela sozinho logo depois de relançar. Vai pelo Info.plist porque o
//   LaunchServices não passa o ambiente do shell para o app.

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

import { applyAppPlist, applyDocTypes, applyServiceApp } from "./app-plist.ts";
import { resealBundles, signAdHoc } from "./signing.ts";

/** No Info.plist do wrapper: o ambiente que o LaunchServices passa ao extractor (T951). */
const WRAPPER_ENVIRONMENT = { ELECTROBUN_INSTALLER_UI_AUTOCLOSE: "1" };

/** Os Info.plist de todos os .app dentro de `dir` (o app e, no release, o wrapper). */
function infoPlists(dir: string, depth = 4): string[] {
  if (depth < 0 || !existsSync(dir) || !statSync(dir).isDirectory()) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (name.endsWith(".app")) {
      const plist = path.join(p, "Contents", "Info.plist");
      if (existsSync(plist)) out.push(plist);
    } else if (!name.startsWith(".")) {
      out.push(...infoPlists(p, depth - 1));
    }
  }
  return out;
}

// O Hutch carrega o hook como módulo (sem `import.meta.main`), então o corpo roda no topo.
{
  const roots = [process.env.ELECTROBUN_WRAPPER_BUNDLE_PATH, process.env.ELECTROBUN_BUILD_DIR].filter(Boolean) as string[];
  const plists = new Set<string>();
  for (const root of roots) {
    if (root.endsWith(".app") && existsSync(path.join(root, "Contents", "Info.plist"))) plists.add(path.join(root, "Contents", "Info.plist"));
    for (const p of infoPlists(root)) plists.add(p);
  }
  if (!plists.size) throw new Error(`info-plist: no .app under ${roots.join(", ") || "(no build dir)"}`);
  // postWrap: o app de dentro do tar primeiro, porque o wrapper leva uma cópia do tar e o selo do wrapper cobre ela.
  const wrapper = process.env.ELECTROBUN_WRAPPER_BUNDLE_PATH;
  const buildDir = process.env.ELECTROBUN_BUILD_DIR;
  if (wrapper && buildDir) {
    const resources = path.join(wrapper, "Contents", "Resources");
    const bundles = [buildDir, resources].flatMap((dir) =>
      existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith(".tar.zst")).map((n) => path.join(dir, n)) : []);
    if (!bundles.length) throw new Error(`info-plist: no .tar.zst in ${buildDir} or ${resources}`);
    for (const file of resealBundles(bundles)) console.log(`info-plist: re-signed the app inside ${file}`);
  }
  const helperApps: string[] = [];
  for (const p of plists) {
    // As frases do mic em cada língua (T29006), antes da assinatura, que sela os recursos (`app-plist.ts`).
    const strings = applyAppPlist(p);
    console.log(`info-plist: usage descriptions, display name and short version in ${p}`);
    for (const f of strings) console.log(`info-plist: ${path.relative(path.dirname(path.dirname(p)), f)}`);
    // O Markdown no "Abrir com" (spec #1141 A, T1337): só o release, e só no app, nunca no wrapper.
    if (!wrapper || path.dirname(path.dirname(p)) !== path.resolve(wrapper)) {
      const docs = applyDocTypes(p);
      console.log(`info-plist: Markdown document type ${docs.kind === "release" ? "declared" : "not declared"} (KIWI_DOCTYPES=${process.env.KIWI_DOCTYPES || "off"}) in ${p}`);
    }
    // O app do Serviço "Adicionar ao dicionário do Kiwi" em Contents/Helpers/ (spec #71 B, T601); o NSServices só no release.
    const service = applyServiceApp(p);
    if (service) {
      helperApps.push(service);
      console.log(`info-plist: ${path.relative(path.dirname(path.dirname(p)), service)} (KIWI_SERVICES=${process.env.KIWI_SERVICES || "off"})`);
    }
  }
  if (wrapper) {
    const plist = path.join(wrapper, "Contents", "Info.plist");
    const r = spawnSync("plutil", ["-replace", "LSEnvironment", "-json", JSON.stringify(WRAPPER_ENVIRONMENT), plist], { stdio: "inherit" });
    if (r.status !== 0) throw new Error(`info-plist: plutil failed on ${plist}`);
    console.log(`info-plist: installer window closes on its own (LSEnvironment) in ${plist}`);
  }
  // Assina depois de mexer em todos os Info.plist: o de dentro primeiro, se um .app estiver dentro do outro.
  const apps = [...[...plists].map((p) => path.dirname(path.dirname(p))), ...helperApps].sort((a, b) => b.length - a.length);
  for (const app of apps) {
    signAdHoc(app);
    console.log(`info-plist: signed ad hoc ${app}`);
  }
}
