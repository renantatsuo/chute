import { deflateSync } from "node:zlib";

/** Samsung TV launcher icon size. */
export const ICON_WIDTH = 512;
export const ICON_HEIGHT = 423;

const BG = [0x0b, 0x0d, 0x0c] as const;
const FG = [0x53, 0xfc, 0x18] as const;
const SAMPLES = 4; // supersampling per axis, for anti-aliased edges

/** Coverage test for a "play" triangle centered in the icon. */
const inPlayTriangle = (x: number, y: number): boolean => {
  const cx = ICON_WIDTH / 2 + 18;
  const cy = ICON_HEIGHT / 2;
  const h = 150; // half height
  const left = cx - h;
  const right = cx + h * 0.9;
  if (x < left || x > right) return false;
  const halfAt = h * (1 - (x - left) / (right - left));
  return Math.abs(y - cy) <= halfAt;
};

const chunk = (type: string, data: Uint8Array): Uint8Array => {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, Bun.hash.crc32(out.subarray(4, 8 + data.length)));
  return out;
};

/** Renders the app icon as a PNG (RGB, 8-bit). */
export const renderIcon = (): Uint8Array => {
  const stride = ICON_WIDTH * 3 + 1;
  const pixels = new Uint8Array(stride * ICON_HEIGHT);
  for (let y = 0; y < ICON_HEIGHT; y++) {
    for (let x = 0; x < ICON_WIDTH; x++) {
      let hits = 0;
      for (let sy = 0; sy < SAMPLES; sy++)
        for (let sx = 0; sx < SAMPLES; sx++)
          if (inPlayTriangle(x + (sx + 0.5) / SAMPLES, y + (sy + 0.5) / SAMPLES)) hits++;
      const t = hits / SAMPLES ** 2;
      const at = y * stride + 1 + x * 3;
      for (let c = 0; c < 3; c++) pixels[at + c] = Math.round(BG[c]! + (FG[c]! - BG[c]!) * t);
    }
  }

  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, ICON_WIDTH);
  view.setUint32(4, ICON_HEIGHT);
  header.set([8, 2, 0, 0, 0], 8); // 8-bit depth, truecolor RGB

  const signature = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const parts = [signature, chunk("IHDR", header), chunk("IDAT", deflateSync(pixels)), chunk("IEND", new Uint8Array())];
  return Buffer.concat(parts);
};
