# 再実行の後に残る、同じ名前の queued のジョブ（#2248）

2027-01-02 に、main の全件 CI の run [53174246074](https://github.com/tapu18/silkport/actions/runs/53174246074)（失敗ジョブを1回再実行し、試行 2 で完了・失敗）のジョブを、読み方を変えて比べた。

```sh
gh run view 53174246074 --json jobs   # gh 2.92.0
gh api 'repos/tapu18/silkport/actions/runs/53174246074/jobs?per_page=100'
gh api 'repos/tapu18/silkport/actions/runs/53174246074/attempts/2/jobs?per_page=100'
```

| 読み方 | 全体 | `servers / mixed-33` |
| --- | --- | --- |
| `gh run view --json jobs` | — | `queued`（結論なし）の 1 件だけ |
| `runs/<id>/jobs` | 45 件 | `queued`（結論なし）の 1 件だけ（`164698362742`） |
| `runs/<id>/attempts/2/jobs` | 56 件 | `queued` の 11 件と、`failure` の 1 件（`164698362668`） |

- **実行が完了していても、同じ名前の `queued` のジョブが残ることがある。** `runs/<id>/jobs` は同じ名前を 1 件にまとめ、実際に動いて落ちたジョブではなく `queued` の方を返した。
- `attempts/2/jobs` には、再実行しなかった（試行 1 で成功した）ジョブも入る。試行 1 の一覧も 45 件で、差の 11 件は `servers / mixed-33` の重複の分。
- 落ちたジョブのログは読め、Vitest の `FAIL` 行がある。

管理プログラムは、落ちたジョブを `attempts/<試行>/jobs` の全ページから選ぶ（`tools/agent-runner/github.ts` の `attemptJobs`。テストは `tools/agent-runner/full-ci.test.ts` の「jobs left queued by a rerun」）。
