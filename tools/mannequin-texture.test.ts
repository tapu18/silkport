import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { expect, it } from "vitest";
import { mannequinScanlines, mannequinTexture, mannequinTextureFile } from "./mannequin-texture.ts";

/** The chunks of a PNG. Compressed bytes depend on the zlib build, so IDAT is compared after inflating. */
function chunks(png: Buffer): [type: string, data: string][] {
  const result: [string, string][] = [];
  for (let at = 8; at < png.length;) {
    const length = png.readUInt32BE(at), type = png.toString("latin1", at + 4, at + 8), data = png.subarray(at + 8, at + 8 + length);
    result.push([type, (type === "IDAT" ? inflateSync(data) : data).toString("hex")]);
    at += length + 12;
  }
  return result;
}

it("draws every pixel of the bundled mannequin texture from rectangles (#2131)", () => {
  const bundled = chunks(readFileSync(mannequinTextureFile));
  expect(bundled.map(([type]) => type)).toEqual(["IHDR", "IDAT", "IEND"]);
  expect(bundled[1]![1]).toBe(mannequinScanlines().toString("hex"));
  expect(chunks(mannequinTexture())).toEqual(bundled);
});
