// Os ícones da barra de menus (spec #37008, T37021): cada um da lista com o @1x e o @2x em `app/assets/`, e cada PNG
// uma imagem template de verdade: só preto, com o desenho na transparência (o macOS só lê o alfa e pinta de branco na
// barra escura). Um PNG colorido ou sem alfa ficaria errado numa das barras.
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { inflateSync } from "node:zlib";

import { translate } from "./i18n/index.ts";
import { DEFAULT_TRAY_ICON, isTrayIconId, TRAY_ICON_LABEL_KEYS, TRAY_ICONS, trayIconFile } from "./tray-icons.ts";

const ASSETS = path.resolve(import.meta.dir, "..", "..", "assets");

/** Lê um PNG RGBA de 8 bits, sem entrelaçar: a largura, a altura e os pixels (4 bytes cada). */
function readPng(file: string): { width: number; height: number; color: number; pixels: Uint8Array } {
  const b = readFileSync(file);
  expect([...b.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  let at = 8;
  let width = 0, height = 0, depth = 0, color = 0, interlace = 0;
  const idat: Buffer[] = [];
  while (at < b.length) {
    const len = b.readUInt32BE(at);
    const type = b.toString("latin1", at + 4, at + 8);
    const data = b.subarray(at + 8, at + 8 + len);
    if (type === "IHDR") [width, height, depth, color, interlace] = [data.readUInt32BE(0), data.readUInt32BE(4), data[8]!, data[9]!, data[12]!];
    else if (type === "IDAT") idat.push(data);
    at += 12 + len;
  }
  expect({ depth, interlace }).toEqual({ depth: 8, interlace: 0 });
  const raw = inflateSync(Buffer.concat(idat));
  const bpp = 4, stride = width * bpp;
  const pixels = new Uint8Array(stride * height);
  if (color !== 6) return { width, height, color, pixels };
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    for (let x = 0; x < stride; x++) {
      const v = raw[y * (stride + 1) + 1 + x]!;
      const a = x >= bpp ? pixels[y * stride + x - bpp]! : 0;
      const up = y > 0 ? pixels[(y - 1) * stride + x]! : 0;
      const c = y > 0 && x >= bpp ? pixels[(y - 1) * stride + x - bpp]! : 0;
      const paeth = () => {
        const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c);
        return pa <= pb && pa <= pc ? a : pb <= pc ? up : c;
      };
      const pred = filter === 0 ? 0 : filter === 1 ? a : filter === 2 ? up : filter === 3 ? (a + up) >> 1 : paeth();
      pixels[y * stride + x] = (v + pred) & 0xff;
    }
  }
  return { width, height, color, pixels };
}

describe("os ícones da barra de menus", () => {
  test("a lista: o padrão é o de hoje (as ondas), e todo id tem nome em pt e en", () => {
    expect(DEFAULT_TRAY_ICON).toBe("waves");
    expect(TRAY_ICONS[0]).toBe("waves");
    expect(isTrayIconId("note")).toBe(true);
    expect(isTrayIconId("gato")).toBe(false);
    for (const id of TRAY_ICONS) for (const l of ["pt", "en"] as const) expect(translate(l, TRAY_ICON_LABEL_KEYS[id])).not.toBe(TRAY_ICON_LABEL_KEYS[id]);
    // As ondas guardam o nome de antes; os novos, tray-<id>Template.
    expect(trayIconFile("waves")).toBe("trayTemplate@2x.png");
    expect(trayIconFile("note", 1)).toBe("tray-noteTemplate.png");
  });

  for (const id of TRAY_ICONS) {
    test(`${id}: @1x (18 px) e @2x (36 px), só preto com transparência, com desenho`, () => {
      for (const scale of [1, 2] as const) {
        const file = path.join(ASSETS, trayIconFile(id, scale));
        expect(existsSync(file)).toBe(true);
        const png = readPng(file);
        expect({ file: path.basename(file), width: png.width, height: png.height, color: png.color }).toEqual({ file: path.basename(file), width: 18 * scale, height: 18 * scale, color: 6 });
        let inked = 0, colored = 0, clear = 0;
        for (let i = 0; i < png.pixels.length; i += 4) {
          const [r, g, b, alpha] = [png.pixels[i]!, png.pixels[i + 1]!, png.pixels[i + 2]!, png.pixels[i + 3]!];
          if (alpha === 0) clear++;
          else if (alpha > 128) inked++;
          if (alpha > 0 && Math.max(r, g, b) > 24) colored++;
        }
        expect({ file: path.basename(file), colored }).toEqual({ file: path.basename(file), colored: 0 });
        // Um desenho de verdade: nem vazio, nem um quadrado cheio.
        expect(inked).toBeGreaterThan(png.width);
        expect(clear).toBeGreaterThan((png.width * png.height) / 3);
      }
    });
  }
});
