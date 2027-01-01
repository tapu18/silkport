// マネキンの画像（packages/converter/assets/mannequin/textures/entity/je2be_mannequin.png）の描き方。
// #1053 で画像を書き出した Python のスクリプトを移したもの。出所の記録として残す（#2131、docs/proposals/third-party-data.md）。
// `node tools/mannequin-texture.ts` で画像を書き直せる。
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";

export const mannequinTextureFile = fileURLToPath(new URL("../packages/converter/assets/mannequin/textures/entity/je2be_mannequin.png", import.meta.url));
const size = 64;

type Color = readonly [red: number, green: number, blue: number];
const skin: Color = [198, 146, 110], hair: Color = [61, 42, 43], mouth: Color = [139, 81, 75];
const teal: Color = [33, 114, 111], navy: Color = [32, 44, 66], boot: Color = [44, 34, 41], trim: Color = [90, 168, 154], copper: Color = [242, 166, 89];

const arm = (x: number, y: number): [number, number, number, number, Color][] => [[x, y, 16, 16, teal], [x, y + 12, 16, 1, trim], [x, y + 13, 16, 3, skin]];
const leg = (x: number, y: number): [number, number, number, number, Color][] => [[x, y, 16, 16, navy], [x, y + 13, 16, 3, boot]];

/** x, y, width, height and color, in drawing order. */
const rectangles: [number, number, number, number, Color][] = [
  // Head
  [0, 0, 32, 16, skin], [0, 0, 32, 9, hair], [0, 9, 8, 3, hair], [16, 9, 16, 3, hair],
  [9, 11, 2, 1, navy], [13, 11, 2, 1, navy], [11, 14, 2, 1, mouth],
  // Body
  [16, 16, 24, 16, teal], [24, 20, 2, 12, navy], [24, 23, 2, 2, copper], [20, 20, 2, 3, trim], [28, 20, 2, 3, trim],
  ...arm(40, 16), ...arm(32, 48), ...leg(0, 16), ...leg(16, 48),
];

/** The PNG scanlines: a filter byte of 0, then RGBA pixels. */
export function mannequinScanlines(): Buffer {
  const stride = 1 + size * 4, lines = Buffer.alloc(stride * size);
  for (const [x, y, width, height, color] of rectangles) {
    for (let row = y; row < y + height; row++) for (let column = x; column < x + width; column++) lines.set([...color, 255], row * stride + 1 + column * 4);
  }
  return lines;
}

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]), length = Buffer.alloc(4), sum = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  sum.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, sum]);
}

export function mannequinTexture(): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 6], 8); // 8-bit RGBA
  return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", header), chunk("IDAT", deflateSync(mannequinScanlines())), chunk("IEND", Buffer.alloc(0))]);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) writeFileSync(mannequinTextureFile, mannequinTexture());
