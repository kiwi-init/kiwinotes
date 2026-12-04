// O helper com o SDK do release (spec #2980, T2987). A lógica está em `src/headless/release-sdk.ts`; o headless e os
// roteiros que sobem o helper já a usam sozinhos. Este é o passo à mão e a guarda do `release.yml`.
//
//   bun scripts/helper-release-sdk.ts                 remarca o helper do build (o mais novo, release ou debug) e diz onde
//   bun scripts/helper-release-sdk.ts <helper>        remarca esse
//   bun scripts/helper-release-sdk.ts --check <bin>   sai 1 se o SDK de <bin> não é o de native/release-sdk.txt
//
// Sem tela e sem LaunchServices: só a cópia ao lado do helper, no `.build`.
import path from "node:path";
import { defaultHelper } from "../src/headless/server.ts";
import { buildVersion, RELEASE_SDK_FILE, releaseSdk, releaseSdkHelper } from "../src/headless/release-sdk.ts";

const args = process.argv.slice(2);
const app = path.resolve(import.meta.dirname, "..");

if (args[0] === "--check") {
  const bin = args[1];
  if (!bin) {
    console.error("uso: bun scripts/helper-release-sdk.ts --check <binário>");
    process.exit(2);
  }
  const want = releaseSdk();
  const got = buildVersion(bin).sdk;
  if (got !== want) {
    console.error(`${bin}: sdk ${got}, mas ${path.relative(path.resolve(app, ".."), RELEASE_SDK_FILE)} diz ${want}.`);
    console.error("O Xcode do runner mudou? Atualize o native/release-sdk.txt num PR: os roteiros locais passam a rodar com o SDK novo.");
    process.exit(1);
  }
  console.log(`${bin}: sdk ${got}, o do native/release-sdk.txt`);
} else {
  const helper = args[0] ? path.resolve(args[0]) : defaultHelper(app);
  if (!helper) {
    console.error("sem o helper: rode `swift build --product kiwi-helper` em native/");
    process.exit(2);
  }
  const picked = releaseSdkHelper(helper);
  console.log(`${picked.path} (${picked.note})`);
}
