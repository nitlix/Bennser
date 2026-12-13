# bennser

Run University of Manchester (Bennett) RISC-V assembly from the command line, on any machine with Node or Bun. No VPN, no Qt, no Bennett install.

- The **assembler** is the upstream Bennett assembler compiled to WebAssembly, so it accepts and rejects exactly what Bennett does.
- The **emulator** is a TypeScript port that is bug-compatible with Bennett's RV32IM core and COMP15111 ecalls.

There's also an in-browser visualiser: [Bennser Web](https://bennser.com).

## Usage

One-line install (installs Bun first if needed; re-run to update):

```bash
curl -fsSL https://bennser.com/install | bash        # macOS / Linux
powershell -c "irm bennser.com/install.ps1|iex"     # Windows
```

Or straight from npm:

```bash
npx bennser run prog.s            # or: bunx bennser run prog.s
npm i -g bennser && bennser run prog.s
```

```
bennser run <file.s|file.kmd> [options]   assemble (if needed) and run
bennser test <file.s> [options]           run autorunner tests (input/ + ref/)
bennser asm <file.s> [-o out.kmd]         assemble to KMD

Run:
  -i, --input <text>     ecall input (default: stdin)
  -r, --regs             print registers when the program stops
  -t, --trace            print every instruction with register/memory changes
  -m, --max-steps <n>    step limit (default 50,000,000)
  -s, --set <reg=v,…>    set registers first: --set a0=5,t1=0xff
      --mem <lbl=v>      write memory first: --mem var=16 --mem buf:byte=[1,2,3]
  -e, --entry <label>    start at a label instead of address 0
  -c, --call <label>     call a function and stop when it returns
      --load <file>      apply an autorunner input file
      --show <a0,var,…>  print registers / memory at the end (name[:size])
      --expect <file>    check an autorunner ref file at the end

Test:
  -n, --test-no <1,5>    only these tests
      --tests <dir>      folder holding input/ and ref/ (default: beside the .s)
      --json <file>      write results as JSON

Both:
  -D, --def <NAME=v>     define an assembler constant (NAME equ v)
      --harness <file.s> assemble this first (stands in for a lab .obj)
  -v, --version
```

### Autorunner tests

`bennser test part1.s` runs the tests the COMP15111 autorunner (`riscvauto`) uses: `input/test.N.txt` sets registers, memory and the start point, `ref/test.N.txt` lists what must hold afterwards, one field per line:

```
REG  WORD S   x6/t1        ---> 0xff
MEM  BYTE U   var          ---> [1, 2, 3]
CONF      U   target_fnct  ---> clear
CONF      U   source_exits ---> true
```

Only the fields in the ref are checked; `S`/`U` only change how values print. `MEM` names a label, or a register holding a pointer (`x10/a0`). The lab's `.obj` harnesses are encrypted, so Bennser can't load them: `target_fnct` is called directly (ra = a return trap, sp = a stack if unset), and `--harness stub.s` can provide `entry_point` or `Input*`/`Output*` labels yourself. The ABI checks those harnesses do aren't reproduced. After the run it prints a **score** and an **estimated mark** like the Programming Test's: each test counts by its share of correct REG/MEM/BFR values (a wrong `source_exits` scores 0), and the share of tests passed goes through the handout's curve (≤20% → 0, 50% → 30%, 80% → 90%, 90% → 95%, interpolated between). `--json` includes `score`, `mark` and each test's `credit`. `--abi Output2` names the part's ABI check buffer (Output2 in Lab 4 part 4, Output1 in part 5): it's then left out of the partial credit and halves a test's score when wrong, as the Programming Test marks it. A test's `input/console.N.txt`, if there is one, is its console input (what ecall 1 reads); otherwise `-i` gives every test the same text. Console output is printed for failed tests but never checked, as in riscvauto. It's an estimate: the hidden tests and the manual constraint checks aren't modelled.

Program output (ecalls 0, 2, 3) goes to **stdout**. Traces, registers, errors and the stop reason go to **stderr**, so you can pipe or diff the program output cleanly:

```bash
echo "hello" | bennser run echo.s
bennser run prog.s -i 'abc\n' > out.txt
bennser run prog.s --trace --regs 2> trace.txt
```

### Exit codes

| Code | Meaning                                                                                       |
| ---- | --------------------------------------------------------------------------------------------- |
| 0    | Stopped via `ecall` 5                                                                         |
| 1    | Assembly error (printed as `file:line:col message`)                                           |
| 2    | Abnormal stop: division by zero, `ebreak`, unknown ecall, out of input, or the step limit hit |
| 3    | A test failed, or an `--expect` check didn't match                                            |

## The dialect, briefly

- `;` comments, labels with or without a colon.
- Base addressing uses **square brackets**: `lw a0, 4[a1]`. The GNU form `4(a1)` is a syntax error.
- ARM-style directives: `defb`, `defw`, `defs`, `equ`, `org`, `align`, `include`, …
- `include` resolves files in the same directory as the source.

Ecalls (selector in `a7`): 0 putchar, 1 getchar, 2 print string at `a0`, 3 print `a0` as signed decimal, 5 stop.

```asm
        la   a0, msg
        li   a7, 2
        ecall
        li   a7, 5
        ecall
msg     defb "Hello from Bennser!", 10, 0
```

Bennett's quirks are reproduced on purpose (for example `mulhu` behaves like `mulh`, DIV by zero halts). See [NOTES.md](https://github.com/nitlix/Bennser/blob/master/NOTES.md) for the full list.

## For agents

`bennser` is non-interactive and deterministic: pass input with `-i` or stdin, read the program's output from stdout and check the exit code. `--trace` gives one line per instruction with every register and memory write, which is useful for debugging a student's program step by step.

## License

Apache-2.0 for Bennser's own code. The bundled assembler is compiled from the University of Manchester's riscv_tools and stays under its authors' copyright; see NOTICE.
