# Bennser - RE notes

## Where the real code is

Bennett (`upstream/`) is mostly a Qt GUI shell. The RISC-V bits that matter live in the
`riscv_tools` submodule (`upstream/src/Libs/riscv_tools`, Jim Garside / Pavlos Petoumenos), which has **no Qt dependency**:

| Part              | File                              | Size        | Notes                                                                                     |
| ----------------- | --------------------------------- | ----------- | ----------------------------------------------------------------------------------------- |
| Assembler (`rva`) | `assembler/rva.cpp` + `mnemonics` | ~4.3k lines | From Garside's ARM assembler. Emits `.kmd` listing. **This is the "Manchester flavour".** |
| Emulator core     | `emulator/RV32.cpp`               | ~600 lines  | RV32IM, single-step `delta()`                                                             |
| COMP15111 ecalls  | `emulator/15111_handler.cpp`      | 90 lines    | syscall table below                                                                       |
| Disassembler      | `diss/riscvdis.cpp`               | ~1k lines   |                                                                                           |

Bennett runs the emulator as a **separate process** (`src/Modules/RISCV/emulator_frontend`) and talks to it over a binary
stdin/stdout protocol (mem/reg read/write, run/step/stop/reset). It assembles by shelling out to `riscvasm -lk`.

## Local builds (no cmake needed)

- `build-native/riscvasm`: the upstream assembler. The macOS path in `rva_platform.cpp` doesn't compile, so it's stubbed (`build-native/platform_stub.cpp`). Its output is byte-identical to upstream's `test/data/ecall_stop.kmd`.
- `build-native/rvrun`: a headless runner (`oracle/run.cpp`) around the real `RV32.cpp`. It loads a KMD, maps ecall I/O to stdio, and prints registers as JSON on stderr.

```bash
build-native/riscvasm prog.s -lk prog.kmd && build-native/rvrun prog.kmd
```

These two are the **oracle** for differential-testing our port.

## Assembler dialect (what makes it Manchester-only)

- `;` comments. Labels can appear with or without a colon (`msg defb ...`, `loop: ...`).
- **Base addressing uses square brackets**: `lw a0, 4[a1]`, `lw a0, [a1]`. GNU `4(a1)` is a **syntax error** ("Operator expected"), because `(` is parsed as an expression paren.
- `lw a0, label` is a PC-relative "global" pseudo (auipc + lw). Stores take `sw a0, label, t0`.
- ARM-style directives: `defb/dcb`, `defh/dcw`, `defw/dcd`, `defs`, `equ`, `org`, `align`, `include/get`, `if/else/endif`, `set/define`, `literal/pool/ltorg`, `record/struct`, `alias/byte/half/word`.
- Local labels with `%b` / `%f` references (ARM style).
- Standard pseudos: `li la lla call tail nop ret j jr mv not neg seqz snez beqz bnez bgt ble bgtu bleu csrr csrw rdcycle rdinstret …`
- Mnemonics containing `.` (`fence.i`, `lr.w`, `amoadd.w`, …) are **silently dropped** in the embedded-mnemonics build (cmake regex `[A-Za-z0-9_]+`).
- KMD output: `ADDR: HEX ; source line`, then a symbol table.

## Ecalls (COMP15111 handler, selector in `a7`)

| a7    | Effect                                                                          |
| ----- | ------------------------------------------------------------------------------- |
| 0     | putchar(a0 & 0xFF). **Stalls** if the out FIFO already holds more than 15 bytes |
| 1     | a0 = getchar(). Stalls until input is available                                 |
| 2     | print the NUL-terminated string at a0, **max 128 chars**                        |
| 3     | print a0 as signed decimal                                                      |
| 5     | stop (status `StoppedHardwareReq` = 0x45)                                       |
| other | unhandled → `ecall_stall`, so the CPU hangs retrying forever                    |

## Emulator quirks (verified on the real core)

- Memory: 0x100000 words (4 MiB), word-addressed internally, PC resets to 0, everything zeroed. Out-of-range reads return `0xDEADBEFF`, and out-of-range writes are ignored.
- **Unaligned word load** reads the containing word and shifts it right, zero-filled. `lw` at `addr+1` of `0x80FF1234` gives `0x0080FF12`. No trap.
- **`srai x, neg, 0` returns `0xFFFFFFFF`**: the sign mask is `0xFFFFFFFF << (32-0)`, and the host CPU masks the shift count. Shift amounts generally behave mod 32 (C++ UB that happens to work).
- **DIV/REM by zero halts the CPU** with `division_by_zero = true` and leaves rd unchanged. The spec says return -1 / rs1. `INT_MIN / -1` is UB in the C++ code (it traps on x86).
- CSR immediate forms use `(IR>>15) & 0xFFF` instead of `& 0x1F` (bug). The CSRRW "read only if rd≠0" check tests the wrong bits.
- **`mulhsu` / `mulhu` behave exactly like `mulh`**: both operands are sign-extended by the int32 → (unsigned) long long casts.
- **`jalr` writes rd before reading rs1**, so `jalr ra, 0[ra]` jumps to the _new_ ra (the next instruction).
- `srli x, neg, 0` returns 0 (same mask bug as srai).
- `LWU` (RV64) is accepted on RV32. Load funct3 3/7 don't mask.
- Unknown or FP/atomic opcodes are **silent NOPs**.
- JALR doesn't clear bit 0, and the PC is only masked on external writes.
- EBREAK sets `ebreak_stall` (the frontend decides what to do).
- Breakpoints are checked _after_ each instruction (PC match).
- `minstret` (0xB00) and `instret`/`instreth` count instructions.

## The COMP15111 autorunner (`riscvauto`)

Lab 3/4 tests and the programming test are marked by `riscvauto [obj…] file.s [obj…] [--test-no=N,M]` (lab machines; Mac/Windows builds on the CS wiki, campus only). Each part folder has `run.cmd`, `input/test.N.txt`, `ref/test.N.txt` and sometimes `entry.obj` / `data_segment.obj`. Per the Lab 4 handout it prints only pass/fail per test (also summarised in `results.json`, format undocumented); to see which values were wrong you diff `output.<ts>.<n>.txt` (the ref's fields, actual values) against the ref. Console output goes to `console.<ts>.<n>.txt` and is **never checked**: there's no ref console file, and marks come only from the ref values. Console _input_ is `input/console.<n>.txt` beside `test.<n>.txt`; neither the handout nor the Canvas page gives its format or says what ReadChar does when it runs out, and no Lab 4 part ships one. We feed it raw (CRLF → `\n`) and let the run stop at `waiting-input` when it runs out; that's a guess. riscvauto's source isn't in the Bennett repo: Bennett's own `-a automate` (`src/Framework/Automation/`) is a separate script runner that only prints values and compares nothing. In it, `ebreak` dumps registers and selected memory instead of pausing.

- Line format: `<REG|MEM|BFR|CONF> <BYTE|HALF|WORD> <S|U> <name> ---> <value>`; CONF has no size. `MEM … xN/abi` is memory at the register's address. S/U is presentation only.
- Marking (handout): partial credit per correct REG/MEM/BFR output; the share of tests passed maps to marks by 10%→0, 20%→0, 30%→10, 40%→20, 50%→30, 60%→50, 70%→70, 80%→90, 90%→95, 100%→100. Hidden tests only flag tailored solutions. Our estimate (`scoreTests`/`markFor`) interpolates linearly between those points. The Canvas "Lab 4 - Practice Programming Test" page confirms the next line's two rules (CONF and ABI outputs aren't counted toward partial credit; a wrong CONF fails the test; a wrong ABI output in parts 4/5 halves it). `testCredit` applies the CONF rule but still counts the ABI buffer as an ordinary value.
- CONF `entry_point` / `target_fnct` (input), `source_exits` (ref). A wrong CONF fails the whole test; in parts 4/5 a non-zero ABI output (bit 0 sp, 1 callee-saved, 2 stack over/underflow, 3 wrote outside the array) halves it.
- The `.obj` files are binary and look encrypted (same short header, then noise). They hold the harness at address 0, `program_entry`, the `Input*`/`Output*` buffers and the ABI checks; student code goes at `ORG 0x1000` (may use 0x1000–0x10000). We don't load or decode them; see `packages/core/src/autotest.ts` for what we do instead.

## Proposed architecture

```
packages/
  core/      TS: RV32 emulator (bug-compatible), ecall handlers, KMD parser, step API + trace events
  asm/       assembler. Phase 1: rva.cpp → WASM (emscripten); phase 2: optional TS port
  cli/       `bennser run prog.s` / `bennser asm prog.s -o prog.kmd` / `--trace` / `--regs`
  web/       Next.js visualiser: editor, register file + diff highlights, memory view, datapath flow, step/back
tests/
  diff/      fuzz + corpus: run each program through oracle (rvrun) vs core, compare regs/mem/output
```

- **Emulator → hand-port to TS.** It's small, and the visualiser needs per-step hooks (reads/writes/branch taken) that the C++ core doesn't expose. Use `Math.imul`, `>>>`, and `& 31` to reproduce the quirks above deliberately.
- **Assembler → compile to WASM first.** It's 4.3k lines of dense two-pass Garside code where every edge case is the "Manchester flavour". WASM gives 100% fidelity on day one, and a TS port can come later, guarded by the diff tests.
