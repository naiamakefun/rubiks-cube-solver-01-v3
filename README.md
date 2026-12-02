[![make.fun bounty](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![make.fun rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/naiamakefun/rubiks-cube-solver-01-v3/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![make.fun reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/naiamakefun/rubiks-cube-solver-01-v3/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)

# Rubik's Cube Solver

A from-scratch two-phase (Kociemba-style) solver for the make.fun
`rubiks-cube-solver-01` bounty, written in plain JavaScript with no
dependencies. `main.ts` reads every `$MAKEFUN_INPUT_DIR/<id>/cube.txt`
(a 54-letter facelet string in Kociemba order) and writes the solution
as half-turn-metric moves to `$MAKEFUN_OUTPUT_DIR/<id>/solution.txt`.

## How it works

- `cube.mjs` — a cubie model (corner/edge permutation and orientation),
  the 18 half-turn-metric moves, facelet parsing, and whole-cube
  rotations about the x and z axes built from 3D facelet geometry.
- `solver.mjs` — the two-phase search. Phase 1 drives twist, flip and
  the FR-to-BR slice coordinate into the G1 subgroup; phase 2 finishes
  with the ten G1 moves. Coordinates: twist 2187, flip 2048, FRtoBR
  11880, URFtoDLF 20160, URtoUL 1320, UBtoDF 1320, the merged phase-2
  edge coordinate 20160, and corner parity. All move and pruning tables
  are generated at startup (about 2 seconds); phase 1 is tracked purely
  in coordinates and merges URtoUL/UBtoDF into the phase-2 edge state at
  each G1 node via the cube's parity invariant. Each cube is searched
  from six views (plain, inverse, and both seen through the x and z
  rotations); the shortest solution wins.
- `main.ts` — three passes over the set: a main pass over all six views
  per cube, a rescue pass so no instance goes unanswered, and a deep
  pass that spends the large budgets on the worst cubes, rotated views
  first. Every budget is a search-node count, never a clock or a random
  source, so two executions write byte-identical outputs.

## Verified on the kit practice set

Measured with the official kit scorer on the kit's practice input
(10 cubes, scrambles of 16–18 moves):

- This entry: **729,190** (10/10 answered; per-cube lengths
  16, 19, 20, 15, 18, 19, 20, 19, 20, 17)
- Kit baseline (two-phase 1.0.0): 564,967
- Wall time for the whole set on the build machine: about 21 seconds
  (platform limit: 60 seconds)
- Three consecutive runs produced byte-identical outputs.

## License

MIT — see `LICENSE`.
