# Nonogram solver (make.fun nonogram-solver-01)

[![Competition](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![Rank](https://make.fun/badge/nonogram-solver-01-run-20261202/MilkCross/nonogram-solver-01/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![Reward](https://make.fun/badge/nonogram-solver-01-run-20261202/MilkCross/nonogram-solver-01/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

A nonogram (paint-by-numbers) solver in a single TypeScript file
(`main.ts`, Node 22, standard library only). One run answers a set of
10 puzzles from `MAKEFUN_INPUT_DIR`, writing `solution.txt` per puzzle
to `MAKEFUN_OUTPUT_DIR`.

How it works, in three deterministic stages (all budgets are work
counts — nodes, emissions, generation steps; the program never reads
the clock, so two runs are byte-identical):

1. Exact line solving: per-line candidate filtering by DP over block
   placements, propagated to a fixed point.
2. Cell DFS with seeded propagation for puzzles left open.
3. Row-by-row DFS with per-column run automata and an exact backward
   feasibility DP.

Any puzzle left unsolved still gets a well-formed fallback grid, so
every instance is answered in format. Practice set: 500,000 of
1,000,000 (house baseline line-guess: 200,000), worst set time about
6 s on one CPU against the 60 s wall.
