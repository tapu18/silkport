# #1750 `.mcworld` のストリーム圧縮と zlib での展開

Node v24.13.1、Linux 5.15.167.4（WSL2、x86_64）で実測した。

`writeWorldZip` が使う `fflate` 0.8.3 のストリーム圧縮（`ZipDeflate`）は、大半が 0 のファイルで、zlib が展開できない deflate を書くことがある。4,096〜18,859 バイトで 0 以外が 0〜39 個のファイル 400 個と、200 KiB + 1 バイトで 0 以外が 40 個のファイル 1 個を 1 つの ZIP に書き、`readEntryData`（Node の `inflateRawSync` と CRC32 の検査）で読み戻した。

| `fflate` | 元に戻らないファイル |
| --- | ---: |
| 0.8.3 | 401 個中 74 個 |
| 0.8.4 | 401 個中 0 個 |

- 根拠：`packages/converter/src/zip.test.ts`（0.8.3 では落ち、0.8.4 で通る）
- `unzip -t` は 0.8.3 が書いた、Node の zlib で展開できない ZIP も正しいと判定した（#1750）。出力の検査を `unzip` だけにすると見落とす
