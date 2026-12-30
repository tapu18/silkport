// #604. The same pens, types and angles on both editions.
export const types = ["pig", "villager", "cow", "cat", "wolf", "chicken"];
export const each = 3;
export const yaw = 30, pitch = -60;
export const delays = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 20, 40];
/** Ticks between the summon and the `tp`, so that every mob stands on the floor. */
export const settle = 20;

/** The floor is at y=89. Glass pens with 4 x 4 blocks inside keep the mobs apart. */
export const pen = (n: number) => ({x: 3 + (n % 9) * 6, z: 3 + Math.floor(n / 9) * 6});
export const penCommands = (count: number) => Array.from({length: count}, (_, n) => {
  const {x, z} = pen(n);
  return [`fill ${x - 3} 90 ${z - 3} ${x + 2} 92 ${z + 2} glass`, `fill ${x - 2} 90 ${z - 2} ${x + 1} 92 ${z + 1} air`];
}).flat();
