# Rubik's Cube Solver

[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

This Node.js entry solves ten URFDLB facelet cubes using two-phase IDA*. It builds
five projected distance tables at startup, including a twist–flip table that
tightens phase-one pruning. Three rotated axes and their inverse states share the
tables. Fixed work budgets govern the first solution, rescue, and improvement
passes. Each improvement starts a fresh search under the best known length.
Every saved sequence is reduced and replayed against the original cube.

Run with Node 22.18 or later.

```sh
MAKEFUN_INPUT_DIR=/path/to/input MAKEFUN_OUTPUT_DIR=/path/to/output node main.ts
```

The default directories are `/input` and `/output`. Each `i001` through `i010`
contains `cube.txt` on input and `solution.txt` on output. An unanswered cube
gets a blank line. Set `MAKEFUN_DIAGNOSTICS=1` for work counts on stderr.
