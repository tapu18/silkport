import type { LootDice } from "@je2be/core";

// The random numbers of a Java sequence after `random reset <sequence> <seed> false false`: Xoroshiro128++ from a mixed 64-bit seed.
const mask = (1n << 64n) - 1n;
const rotate = (value: bigint, by: bigint) => ((value << by) | (value >> (64n - by))) & mask;
function mix(value: bigint): bigint {
  value = ((value ^ (value >> 30n)) * 0xBF58476D1CE4E5B9n) & mask;
  value = ((value ^ (value >> 27n)) * 0x94D049BB133111EBn) & mask;
  return value ^ (value >> 31n);
}

export function javaDice(seed: number): LootDice {
  const low = BigInt.asUintN(64, BigInt(seed)) ^ 0x6A09E667F3BCC909n;
  let a = mix(low), b = mix((low + 0x9E3779B97F4A7C15n) & mask);
  const next = () => {
    const result = (rotate((a + b) & mask, 17n) + a) & mask, x = a ^ b;
    a = rotate(a, 49n) ^ x ^ ((x << 21n) & mask);
    b = rotate(x, 28n);
    return result;
  };
  return {
    int(bound) {
      const size = BigInt(bound), reject = (1n << 32n) % size;
      for (;;) {
        const product = (next() & 0xFFFFFFFFn) * size;
        if ((product & 0xFFFFFFFFn) >= reject) return Number(product >> 32n);
      }
    },
    float: () => Number(next() >> 40n) / 2 ** 24,
  };
}
