import { expect, it } from "vitest";
import { compactText } from "./nbt-format.ts";

const floatOf = (bits: number) => new Float32Array(Uint32Array.of(bits).buffer)[0]!;
const doubleOf = (bits: bigint) => new Float64Array(BigUint64Array.of(bits).buffer)[0]!;

// Expected text from Float.toString and Double.toString of the pinned JRE 25 (#553).
it.each([
  [0x00000001, "1.4E-45"], [0x00000002, "2.8E-45"], [0x00000007, "9.8E-45"], [0x0000000a, "1.4E-44"], [0x00000047, "9.9E-44"],
  [0x00800000, "1.1754944E-38"], [0x3dcccccd, "0.1"], [0x4b18967f, "9999999.0"], [0x4b189680, "1.0E7"], [0x4b800000, "1.6777216E7"],
  // Halfway between two decimals: the even digit.
  [0x48000008, "131072.12"], [0x48000018, "131072.38"], [0x39800000, "2.4414062E-4"],
  // Powers of two: the closest short decimal reads back as another float.
  [0x0f800000, "1.2621775E-29"], [0x6d800000, "4.9517602E27"],
  [0x7f7fffff, "3.4028235E38"], [0x7f800000, "Infinity"], [0xff800000, "-Infinity"], [0x7fc00000, "NaN"],
])("writes float bits %i as Java does: %s", (bits, text) => {
  expect(compactText({type: "float", value: floatOf(bits)}, false)).toBe(`${text}f`);
});

it.each([
  [0x1n, "4.9E-324"], [0x2n, "9.9E-324"], [0x10000000000000n, "2.2250738585072014E-308"], [0x7fefffffffffffffn, "1.7976931348623157E308"],
  [0x3f50624dd2f1a9fcn, "0.001"], [0x416312d000000000n, "1.0E7"], [0x44b52d02c7e14af6n, "1.0E23"], [0x7ff0000000000000n, "Infinity"], [0x7ff8000000000000n, "NaN"],
])("writes double bits %i as Java does: %s", (bits, text) => {
  expect(compactText({type: "double", value: doubleOf(bits)}, false)).toBe(`${text}d`);
});
