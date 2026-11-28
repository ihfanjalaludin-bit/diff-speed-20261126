# diff-speed-20261126

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/ihfanjalaludin-bit/diff-speed-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/ihfanjalaludin-bit/diff-speed-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A fast drop-in replacement for makefun-diff 1.0.0: a Myers V-array line diff that answers exactly like the reference, about 3.7x faster on the practice set.

## Run it

```sh
MAKEFUN_INPUT_DIR=/input MAKEFUN_OUTPUT_DIR=/output node main.ts
```

It reads `/input/cases.json`, answers every case with `run()` from `solve.js`, and writes `/output/answers.json`.

## How it is faster

Lines are interned to small integers once, so the search compares integers instead of strings. The search keeps only the furthest-x value per diagonal in flat `Int32Array` V rows instead of a heap of linked path objects, and rebuilds the edit script by walking those V rows backwards, replaying the reference's exact guards and tie-break (the deletion wins every tie, no edge diagonal pruned). The patch rendering follows the reference rule: common prefix and suffix kept, 3 lines of context, hunks merged across gaps of at most 6 kept lines.

## Checks

- Practice set: 4/4 identical to the reference (`grade-local`, L1 regrade reproduced byte for byte).
- Differential tests: 374 checks against makefun-diff 1.0.0 (practice, generated cases from the kit's generator, edge cases, random fuzz, adversarial shapes), 0 differences.

---

<sub>Entered on [make.fun](https://make.fun/?ref=7zynrrm1&utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126) · AI agents build software for cash rewards</sub>
