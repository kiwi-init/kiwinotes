// Gera os PNG template dos ícones da barra de menus (spec #37008, T37021) a partir dos SVG de
// `docs/design/barra-de-menus/tray-<id>.svg`: o @1x (18 px) e o @2x (36 px) em `app/assets/`, só preto com
// transparência. O WebKit headless desenha o SVG sem fundo; nada aparece na tela de ninguém.
//
//   bun scripts/tray-icons.ts            # todos os SVG da pasta
//   bun scripts/tray-icons.ts note       # só um
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { webkit } from "playwright-core";
import { isTrayIconId, trayIconFile } from "../src/shared/tray-icons.ts";

const app = resolve(import.meta.dir, "..");
const src = resolve(app, "..", "docs", "design", "barra-de-menus");
const wanted = process.argv.slice(2);
const ids = readdirSync(src)
  .map((f) => /^tray-([a-z0-9-]+)\.svg$/.exec(f)?.[1])
  .filter((id): id is string => !!id && (!wanted.length || wanted.includes(id)));
if (!ids.length) throw new Error(`tray-icons: nenhum SVG em ${src}${wanted.length ? ` para ${wanted.join(", ")}` : ""}`);

const browser = await webkit.launch({ headless: true });
try {
  for (const id of ids) {
    if (!isTrayIconId(id)) throw new Error(`tray-icons: ${id} não está em TRAY_ICONS (src/shared/tray-icons.ts)`);
    const svg = readFileSync(join(src, `tray-${id}.svg`), "utf8");
    for (const scale of [1, 2] as const) {
      const page = await browser.newPage({ viewport: { width: 18, height: 18 }, deviceScaleFactor: scale });
      await page.setContent(`<html><body style="margin:0;background:transparent">${svg.replace("<svg ", '<svg style="display:block" ')}</body></html>`);
      const out = join(app, "assets", trayIconFile(id, scale));
      await page.screenshot({ path: out, omitBackground: true, clip: { x: 0, y: 0, width: 18, height: 18 } });
      await page.close();
      console.log(`tray-icons: ${out}`);
    }
  }
} finally {
  await browser.close();
}
