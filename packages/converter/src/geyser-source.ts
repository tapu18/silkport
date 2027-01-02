// #14 で承認した対応表だけを取得する。版とチェックサムは同時に更新すること。
export const GEYSER_SOURCE = {
  repository: "https://github.com/GeyserMC/mappings",
  revision: "4d3f66faca828944622b037076e63267bfc89dca",
  javaVersion: "26.4.1",
  bedrockVersion: "1.26.70",
  sha256: {
    "blocks.nbt": "bf4e1df51d7f1736f7d1968f1867c3c5db68193b011871ded46ef6a20b2de78d",
    "items.json": "f3abd216ba30269595532f4aaa9aaa0c27df4bacab1146892bbfcfc1e1fb4454",
    "sounds.json": "fd5127bc30f0a7b1e1f09d3463147848442234763e9426d21961c7046635617c",
    "particles.json": "bf249511ed240cb5775516b1ba94ad5d36b3e5825205629160a2025749064adc",
    "LICENSE": "4f49de5134b13de98672e8f870aae5d36f5b415086fb1c6fdf832b78c47c7094",
    "java-blocks.json": "0d77188e52156b52e77e90d706071add8d1873a6f3af673f73535eca1629f2c4",
  },
} as const;
