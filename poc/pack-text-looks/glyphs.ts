// The pictures of the glyph pages (#2070). A page is a square of 16×16 cells, so one page has one cell size.
import { deflateSync } from "node:zlib";
import { png } from "../../packages/converter/src/png-fixture.ts";

/** The page (the upper byte of the character) by the pixels of its cells. E0 and E1 are the game's own. */
export const pages = {16: 0xe2, 32: 0xe3, 64: 0xe4, 128: 0xe5} as const;
export type CellSize = keyof typeof pages;

type Color = readonly [number, number, number, number];
const white: Color = [255, 255, 255, 255], red: Color = [255, 64, 64, 255], green: Color = [64, 255, 64, 255], blue: Color = [64, 64, 255, 255], yellow: Color = [255, 255, 0, 255];
const within = (value: number, from: number, to: number) => value >= from && value < to;
type Picture = (x: number, y: number) => Color | undefined;
/**
 * The cell of each picture (row × 16 + column), and its color at a point in sixteenths of the cell. Every size shows the same picture.
 * The cells are off the diagonal and the edges, so that a page read in another order or size shows nothing or a part.
 */
export const pictures = {
  /** Touches all four edges. Red is at the upper left and blue at the lower right. */
  frame: [0x12, (x, y) => !within(x, 1, 15) || !within(y, 1, 15) ? white : within(x, 2, 7) && within(y, 2, 7) ? red : within(x, 9, 14) && within(y, 9, 14) ? blue : undefined],
  white: [0x13, () => white],
  quarters: [0x14, (x, y) => y < 8 ? (x < 8 ? red : green) : x < 8 ? blue : white],
  leftHalf: [0x15, x => x < 8 ? white : undefined],
  top: [0x16, (_x, y) => y < 4 ? white : undefined],
  middle: [0x17, (_x, y) => within(y, 6, 10) ? white : undefined],
  bottom: [0x18, (_x, y) => y >= 12 ? white : undefined],
  /** A part of a line, with a transparent margin on every side */
  bar: [0x23, (x, y) => within(x, 2, 14) && within(y, 6, 10) ? white : undefined],
  yellowBar: [0x24, (x, y) => within(x, 2, 14) && within(y, 6, 10) ? yellow : undefined],
  clear: [0x35, () => undefined],
  /** All but transparent, in case a cell without any visible pixel has no width */
  faint: [0x36, () => [255, 255, 255, 1]],
} as const satisfies Record<string, readonly [number, Picture]>;

export const glyph = (name: keyof typeof pictures, size: CellSize = 16): string => String.fromCodePoint(pages[size] * 256 + pictures[name][0]);

function page(size: CellSize): Buffer {
  const side = size * 16, row = side * 4 + 1, pixels = Buffer.alloc(row * side);
  for (const [cell, color] of Object.values(pictures) as [number, Picture][]) {
    const left = (cell & 15) * size, top = (cell >> 4) * size;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) pixels.set(color(x * 16 / size, y * 16 / size) ?? [], (top + y) * row + 1 + (left + x) * 4);
  }
  return png(side, side, 0, deflateSync(pixels));
}
export const glyphFiles = (): Record<string, Buffer> => Object.fromEntries(Object.entries(pages).map(([size, high]) => [`font/glyph_${high.toString(16).toUpperCase()}.png`, page(Number(size) as CellSize)]));
