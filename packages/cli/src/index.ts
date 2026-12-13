#!/usr/bin/env node
import { readdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { assemble } from "@bennser/asm";
import {
	ABI_NAMES,
	checkField,
	outcomeOf,
	collectTests,
	fieldFromAssignment,
	hex32,
	Machine,
	parseTestFile,
	runTest,
	scoreTests,
	abiCandidates,
	testCredit,
	runWithInputs,
	showField,
	type StepTrace,
	type StopReason,
	type TestField,
	type TestFile,
	type TestResult,
} from "@bennser/core";
import { version } from "../package.json";

const HELP = `bennser — Manchester (Bennett) RISC-V assembler & emulator, anywhere

Usage:
  bennser run <file.s|file.kmd> [options]   assemble (if needed) and run
  bennser test <file.s> [options]           run autorunner tests (input/ + ref/)
  bennser asm <file.s> [-o out.kmd]         assemble to KMD

Run options:
  -i, --input <text>     ecall input (default: stdin)
  -r, --regs             print registers when the program stops
  -t, --trace            print every instruction with register/memory changes
  -m, --max-steps <n>    step limit (default 50,000,000)
  -s, --set <reg=v,…>    set registers first: --set a0=5,t1=0xff
      --mem <lbl=v>      write memory first: --mem var=16 --mem buf:byte=[1,2,3]
                         (label, register pointer or address; sizes byte/half/word;
                         values: 12, -0x1, [1,2], "text")
  -e, --entry <label>    start at a label instead of address 0
  -c, --call <label>     call a function: ra = a return trap, sp = a stack if unset;
                         stops when it returns (like riscvauto's target_fnct)
      --load <file>      apply an autorunner input file (input/test.N.txt)
      --show <a0,var,…>  print registers / memory at the end (name[:size])
      --expect <file>    check an autorunner ref file at the end (exit 3 on mismatch)

Test options (riscvauto layout: input/test.N.txt + ref/test.N.txt beside the .s,
input/console.N.txt for console input):
  -n, --test-no <1,5>    only these tests
      --abi <name>       the ABI check buffer (e.g. Output2): halves a test's score when
                         wrong instead of counting as a value
  -i, --input <text>     console input for tests without a console.N.txt
      --tests <dir>      folder holding input/ and ref/ (default: the .s's folder)
      --json <file>      write results as JSON
  -m, --max-steps <n>    step limit per test (default 10,000,000)

Both:
  -D, --def <NAME=v>     define an assembler constant (adds NAME equ v)
      --harness <file.s> assemble this first, standing in for the lab's .obj harness
  -h, --help
  -v, --version

Exit codes: 0 ok · 1 assembly / usage error · 2 abnormal stop · 3 test or check failed`;

const color = process.stderr.isTTY && !process.env.NO_COLOR;
const paint = (code: number) => (s: string) =>
	color ? `\x1b[${code}m${s}\x1b[0m` : s;
const c = {
	dim: paint(2),
	bold: paint(1),
	red: paint(31),
	green: paint(32),
	yellow: paint(33),
	cyan: paint(36),
};

const REASONS: Record<StopReason, string> = {
	stopped: "stopped (ecall 5)",
	"div-by-zero": "halted: division by zero",
	breakpoint: "halted: breakpoint",
	ebreak: "halted: ebreak",
	"waiting-input": "halted: waiting for input but stdin is exhausted",
	stalled: "halted: unknown ecall (a7) — real Bennett would hang here",
	"step-limit": "halted: step limit reached (infinite loop?)",
};

function parseFlags() {
	try {
		return parseArgs({
			allowPositionals: true,
			options: {
				input: { type: "string", short: "i" },
				regs: { type: "boolean", short: "r" },
				trace: { type: "boolean", short: "t" },
				"max-steps": { type: "string", short: "m" },
				output: { type: "string", short: "o" },
				set: { type: "string", short: "s", multiple: true },
				mem: { type: "string", multiple: true },
				entry: { type: "string", short: "e" },
				call: { type: "string", short: "c" },
				load: { type: "string" },
				show: { type: "string", multiple: true },
				expect: { type: "string" },
				def: { type: "string", short: "D", multiple: true },
				harness: { type: "string", multiple: true },
				"test-no": { type: "string", short: "n" },
				abi: { type: "string" },
				tests: { type: "string" },
				json: { type: "string" },
				help: { type: "boolean", short: "h" },
				version: { type: "boolean", short: "v" },
			},
		});
	} catch (e) {
		// Unknown or malformed flags: one line, not a stack trace.
		console.error(
			`error ${(e as Error).message}\nRun bennser --help for the options.`,
		);
		process.exit(1);
	}
}

const { values: flags, positionals } = parseFlags();

/** --max-steps as a positive whole number (or the default). */
function maxStepsFlag(fallback: number) {
	const raw = flags["max-steps"];
	if (raw === undefined) return fallback;
	const n = Number(raw.replace(/[_,]/g, ""));
	if (!Number.isInteger(n) || n <= 0)
		fail(`--max-steps needs a positive whole number, got "${raw}"`);
	return n;
}

if (flags.version) {
	console.log(version);
	process.exit(0);
}

const [command, ...files] = positionals;

if (flags.help || !command || !files.length) {
	console.log(HELP);
	process.exit(flags.help ? 0 : 1);
}

function fail(message: string): never {
	console.error(`${c.red("error")} ${message}`);
	process.exit(1);
}

// riscvauto takes `[obj…] file.s [obj…]`; its .obj harnesses are encrypted, so say so.
const objs = files.filter((f) => extname(f).toLowerCase() === ".obj");
const sources = files.filter((f) => extname(f).toLowerCase() !== ".obj");
if (objs.length) {
	console.error(
		c.yellow(
			`note: ignoring ${objs.join(", ")}: riscvauto's .obj harnesses are encrypted, so Bennser can't load them.\n` +
				"      Tests that need one (entry_point, Input/Output buffers) can use --harness stub.s instead.",
		),
	);
}
if (sources.length !== 1) fail("give exactly one .s (or .kmd) file");
const file = sources[0]!;

/** Collect every file next to the source so `include` directives resolve. */
async function siblingFiles(path: string) {
	const dir = dirname(path);
	const found: Record<string, string> = {};

	for (const entry of await readdir(dir, { withFileTypes: true })) {
		if (!entry.isFile() || !/\.(s|asm|inc|h)$/i.test(entry.name)) continue;
		if (entry.name === basename(path)) continue;
		found[entry.name] = await readFile(join(dir, entry.name), "utf8");
	}
	return found;
}

/** Read a text file, or exit 1 with a one-line error instead of a stack trace. */
async function readText(path: string) {
	try {
		return await readFile(path, "utf8");
	} catch (e) {
		const code = (e as NodeJS.ErrnoException).code;
		fail(
			`can't read ${path}${code === "ENOENT" ? ": no such file" : code ? ` (${code})` : ""}`,
		);
	}
}

/** `-D N=10` → `N equ 10`. */
function defineLines() {
	return (flags.def ?? []).map((d) => {
		const m = /^\s*([A-Za-z_.$][\w.$]*)\s*=\s*(.+)$/.exec(d);
		if (!m) fail(`--def expects NAME=value, got "${d}"`);
		return `${m[1]}\tequ\t${m[2]}`;
	});
}

/**
 * Assemble the program, with any `-D` constants and `--harness` files placed before it.
 * Error lines are mapped back to the file they came from.
 */
async function toKmd(path: string) {
	if (extname(path).toLowerCase() === ".kmd") return readText(path);

	const parts = [
		{ name: "--def", text: defineLines().join("\n") },
		...(await Promise.all(
			(flags.harness ?? []).map(async (h) => ({
				name: h,
				text: await readText(h),
			})),
		)),
		{ name: path, text: await readText(path) },
	].filter((p) => p.text.length);

	const segments: { name: string; start: number; lines: number }[] = [];
	let line = 1;
	for (const p of parts) {
		const lines = p.text.replace(/\n$/, "").split("\n").length;
		segments.push({ name: p.name, start: line, lines });
		line += lines;
	}
	const source = parts.map((p) => p.text.replace(/\n$/, "")).join("\n");

	const result = await assemble(source, {
		filename: basename(path),
		files: await siblingFiles(path),
	});

	if (result.ok) return result.kmd;

	for (const e of result.errors) {
		const seg =
			segments.find(
				(s) => e.line >= s.start && e.line < s.start + s.lines,
			) ?? segments.at(-1)!;
		const where = `${seg.name === "--def" ? "--def" : relative(process.cwd(), seg.name)}:${e.line - seg.start + 1}:${e.column + 1}`;
		console.error(`${c.red("error")} ${where} ${e.message}`);
		console.error(`  ${e.source}\n  ${" ".repeat(e.column)}${c.red("^")}`);
	}
	if (!result.errors.length) console.error(result.log);
	if (
		result.log.includes("Operator expected") &&
		/\d\s*\(\s*\w+\s*\)/.test(result.log)
	) {
		console.error(
			c.yellow(
				"hint: Bennett uses square brackets for addressing, e.g. lw a0, 4[a1]",
			),
		);
	}
	process.exit(1);
}

function printTrace(m: Machine, t: StepTrace) {
	const src = m.kmd?.sourceAt.get(t.pc)?.source.trim() ?? "";
	const changes = [
		...t.regWrites.map((w) => `${ABI_NAMES[w.reg]}=${hex32(w.value)}`),
		...t.mem
			.filter((a) => a.kind === "write")
			.map((a) => `[${hex32(a.address)}]=${hex32(a.value)}`),
		...(t.branchTaken !== undefined
			? [t.branchTaken ? "taken" : "not taken"]
			: []),
	];
	process.stderr.write(
		`${c.dim(hex32(t.pc))} ${c.dim(hex32(t.ir))}  ${src.padEnd(36)} ${c.cyan(changes.join(" "))}\n`,
	);
}

function printRegs(m: Machine) {
	const rows: string[] = [];
	for (let i = 0; i < 32; i += 4) {
		rows.push(
			[0, 1, 2, 3]
				.map(
					(j) =>
						`${`x${i + j}/${ABI_NAMES[i + j]}`.padStart(8)} ${hex32(m.reg(i + j))}`,
				)
				.join("  "),
		);
	}
	process.stderr.write(
		`${rows.join("\n")}\n${"pc".padStart(8)} ${hex32(m.cpu.pc)}\n`,
	);
}

/**
 * Split `a0=5,buf=[1,2],s="a,b"` on the commas that start a new assignment: outside
 * quotes and brackets, and followed by `name=` or `name:size=`.
 */
function splitAssignments(list: string[] | undefined) {
	const out: string[] = [];
	for (const text of list ?? []) {
		let start = 0;
		let depth = 0;
		let quoted = false;
		for (let i = 0; i < text.length; i++) {
			const ch = text[i];
			if (quoted) {
				if (ch === "\\") i++;
				else if (ch === '"') quoted = false;
			} else if (ch === '"') quoted = true;
			else if (ch === "[") depth++;
			else if (ch === "]") depth--;
			else if (
				ch === "," &&
				depth === 0 &&
				/^\s*[\w./$]+(?::\w+)?\s*=/.test(text.slice(i + 1))
			) {
				out.push(text.slice(start, i));
				start = i + 1;
			}
		}
		out.push(text.slice(start));
	}
	return out;
}

/** --load, --entry, --set and --mem as one input file (applied in that order). */
async function runInputs(): Promise<TestFile | null> {
	const file: TestFile = flags.load
		? parseTestFile(await readText(flags.load))
		: { fields: [], errors: [] };
	for (const e of file.errors) fail(`${flags.load}:${e.line}: ${e.message}`);

	const conf = (name: string, label: string): TestField => ({
		kind: "CONF",
		size: "WORD",
		signed: false,
		name,
		value: { type: "name", name: label },
		raw: label,
		line: 0,
	});
	const extra: TestField[] = [];
	if (flags.entry) extra.push(conf("entry_point", flags.entry));
	if (flags.call) extra.push(conf("target_fnct", flags.call));
	for (const [kind, list] of [
		["REG", flags.set],
		["MEM", flags.mem],
	] as const) {
		for (const text of splitAssignments(list)) {
			const field = fieldFromAssignment(kind, text);
			if (typeof field === "string")
				fail(`--${kind === "REG" ? "set" : "mem"}: ${field}`);
			extra.push(field);
		}
	}
	// A flag's entry_point / target_fnct replaces the file's.
	const replaced = new Set([
		...(flags.entry ? ["entry_point"] : []),
		...(flags.call ? ["target_fnct"] : []),
	]);
	const fields = file.fields.filter(
		(f) => !(f.kind === "CONF" && replaced.has(f.name)),
	);
	const all = [...fields, ...extra];
	return all.length ? { fields: all, errors: [] } : null;
}

async function run(path: string) {
	const kmd = await toKmd(path);
	const inputs = await runInputs();
	const machine = new Machine({
		onOutput: (bytes) => process.stdout.write(Uint8Array.from(bytes)),
		onStep: flags.trace ? (t) => printTrace(machine, t) : undefined,
	});

	const maxSteps = maxStepsFlag(50_000_000);
	// Load + apply inputs with a zero-step run, then keep going below (stdin may refill).
	const { applied } = runWithInputs(machine, kmd, inputs, { maxSteps: 0 });
	if (applied.errors.length) fail(applied.errors.join("\n      "));

	const stdin =
		flags.input === undefined
			? process.stdin[Symbol.asyncIterator]()
			: null;
	if (flags.input !== undefined)
		machine.input(flags.input.replace(/\\n/g, "\n"));

	let total = 0;
	let reason: StopReason;

	while (true) {
		const result = machine.run(maxSteps - total);
		total += result.steps;
		reason = result.reason;

		if (reason !== "waiting-input" || !stdin) break;
		const chunk = await stdin.next();
		if (chunk.done) break;
		machine.input(chunk.value as Uint8Array);
	}

	stdin?.return?.();

	const outcome = outcomeOf(machine, applied, reason, total);
	const { returned } = outcome;
	const abnormal = reason !== "stopped" && !returned;
	if (abnormal || flags.regs || returned) {
		const what = returned ? "returned" : REASONS[reason];
		process.stderr.write(
			`\n${(abnormal ? c.yellow : c.dim)(`${what} after ${total} steps`)}\n`,
		);
	}
	if (flags.regs) printRegs(machine);

	for (const spec of (flags.show ?? []).flatMap((s) => s.split(",")))
		if (spec.trim())
			process.stderr.write(`${showField(machine, spec.trim())}\n`);

	if (flags.expect) {
		const ref = parseTestFile(await readText(flags.expect));
		for (const e of ref.errors)
			fail(`${flags.expect}:${e.line}: ${e.message}`);
		const results = ref.fields.map((f) => checkField(machine, f, outcome));
		printFields(results);
		if (results.some((r) => !r.ok)) process.exit(3);
		process.stderr.write(c.green(`all ${results.length} checks passed\n`));
	}

	// Checks pass or not, an abnormal stop (step limit, stall, …) is still exit 2.
	process.exit(abnormal ? 2 : 0);
}

function printFields(fields: TestResult["fields"], onlyFailures = false) {
	for (const r of fields) {
		if (onlyFailures && r.ok) continue;
		const name = `${r.field.kind} ${r.field.name}`.padEnd(22);
		if (r.error) {
			process.stderr.write(`      ${c.red("✗")} ${name} ${r.error}\n`);
			continue;
		}
		const mark = r.ok ? c.green("✓") : c.red("✗");
		const detail = r.ok
			? c.dim(r.got)
			: `expected ${c.green(r.field.raw)}  got ${c.red(r.got)}`;
		process.stderr.write(`      ${mark} ${name} ${detail}\n`);
	}
}

async function readTests(dir: string) {
	const found: { path: string; text: string }[] = [];
	for (const sub of ["input", "ref"]) {
		const entries = await readdir(join(dir, sub)).catch(() => []);
		for (const name of entries) {
			if (!name.toLowerCase().endsWith(".txt")) continue;
			found.push({
				path: `${sub}/${name}`,
				text: await readFile(join(dir, sub, name), "utf8"),
			});
		}
	}
	return collectTests(found).get("") ?? [];
}

async function test(path: string) {
	// Assemble first: a missing or broken program is the first thing to report.
	const kmd = await toKmd(path);
	const dir = resolve(flags.tests ?? dirname(path));
	let tests = await readTests(dir);
	if (!tests.length)
		fail(
			`no tests in ${relative(process.cwd(), dir) || "."}: expected input/test.N.txt and ref/test.N.txt`,
		);

	if (flags["test-no"]) {
		const wanted = new Set(
			flags["test-no"].split(",").map((n) => `test.${n.trim()}`),
		);
		tests = tests.filter((t) => wanted.has(t.name));
		if (!tests.length) fail(`no tests match --test-no ${flags["test-no"]}`);
	}

	const maxSteps = maxStepsFlag(10_000_000);
	const stdin = flags.input?.replace(/\\n/g, "\n");
	const results = tests.map((t) => runTest(kmd, t, { maxSteps, stdin }));

	process.stderr.write(
		`${c.bold(basename(path))} ${c.dim(`· ${tests.length} test${tests.length === 1 ? "" : "s"}`)}\n`,
	);
	for (const r of results) {
		const label =
			r.ok === null
				? c.yellow("RAN ")
				: r.ok
					? c.green("PASS")
					: c.red("FAIL");
		const how = r.outcome
			? c.dim(
					`${r.outcome.returned ? "returned" : REASONS[r.outcome.reason]} · ${r.outcome.steps} steps`,
				)
			: "";
		process.stderr.write(`  ${label} ${r.name.padEnd(10)} ${how}\n`);
		for (const e of r.errors) process.stderr.write(`      ${c.red(e)}\n`);
		if (r.ok === false) printFields(r.fields, true);
		if (r.ok === null) printFields(r.fields);
		if (r.ok === false && r.output) {
			const text = JSON.stringify(r.output.slice(0, 200));
			process.stderr.write(c.dim(`      console: ${text}\n`));
		}
	}

	const passed = results.filter((r) => r.ok).length;
	const unchecked = results.filter((r) => r.ok === null).length;
	const checked = results.length - unchecked;
	const failed = results.filter((r) => r.ok === false).length;
	process.stderr.write(
		`\n${failed ? c.red(`${failed} failed`) : checked ? c.green("all passed") : c.yellow("nothing checked")} ${c.dim(`· ${passed}/${checked} passed${unchecked ? ` · ${unchecked} with no ref` : ""}`)}\n`,
	);
	const abi = flags.abi;
	if (
		abi &&
		!abiCandidates(tests).some((n) => n.toLowerCase() === abi.toLowerCase())
	)
		process.stderr.write(
			c.yellow(
				`warning: no ref has a BFR/MEM check named ${abi}, so --abi changes nothing\n`,
			),
		);
	const score = scoreTests(results, { abi });
	const pct = (x: number) => `${Math.round(x * 100)}%`;
	if (score)
		process.stderr.write(
			`score ${c.bold(pct(score.score))} ${c.dim(`(partial credit per REG/MEM/BFR value${abi ? `, ${abi} wrong halves` : ""})`)} → est. mark ${c.bold(pct(score.mark))}\n`,
		);

	if (flags.json) {
		const json = {
			file: path,
			passed,
			failed,
			score: score?.score ?? null,
			mark: score?.mark ?? null,
			tests: results.map((r) => ({
				name: r.name,
				ok: r.ok,
				credit: testCredit(r, { abi }),
				reason: r.outcome?.returned ? "returned" : r.outcome?.reason,
				steps: r.outcome?.steps,
				errors: r.errors,
				output: r.output,
				fields: r.fields.map((f) => ({
					kind: f.field.kind,
					name: f.field.name,
					expected: f.field.raw,
					got: f.got,
					ok: f.ok,
					error: f.error,
				})),
			})),
		};
		await writeFile(flags.json, `${JSON.stringify(json, null, "\t")}\n`);
	}

	process.exit(failed ? 3 : 0);
}

async function asm(path: string) {
	const kmd = await toKmd(path);
	const out = flags.output ?? `${path.replace(/\.[^.]+$/, "")}.kmd`;
	await writeFile(out, kmd);
	console.log(`wrote ${out}`);
}

switch (command) {
	case "run":
		await run(file);
		break;
	case "test":
		await test(file);
		break;
	case "asm":
		await asm(file);
		break;
	default:
		console.log(HELP);
		process.exit(1);
}
