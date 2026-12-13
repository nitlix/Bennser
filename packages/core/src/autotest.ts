/**
 * Test files in the format of the COMP15111 autorunner (`riscvauto`): `input/test.N.txt`
 * sets registers, memory and the start point before a run; `ref/test.N.txt` lists what
 * must hold afterwards. One field per line:
 *
 *     REG  WORD S   x6/t1  ---> 0xff
 *     MEM  BYTE U   var    ---> [1, 2, 3]
 *     BFR  BYTE U   Input0 ---> "az!b"
 *     CONF      U   entry_point ---> program_entry
 *
 * Only the fields a ref lists are checked; S/U only changes how values print.
 */
import type { Kmd } from "./kmd";
import { Machine, type StopReason } from "./Machine";
import { ABI_NAMES } from "./registers";
import { Size } from "./RV32";

export type FieldKind = "REG" | "MEM" | "BFR" | "CONF";
export type FieldSize = "BYTE" | "HALF" | "WORD";

export type FieldValue =
	| { type: "number"; value: number }
	| { type: "array"; items: number[] }
	| { type: "string"; text: string }
	| { type: "bool"; value: boolean }
	/** A bare word: a label (CONF entry_point / target_fnct). */
	| { type: "name"; name: string };

export type TestField = {
	kind: FieldKind;
	size: FieldSize;
	signed: boolean;
	name: string;
	value: FieldValue;
	/** The value as written, for showing expectations back. */
	raw: string;
	/** 1-based line in the file. */
	line: number;
};

export type TestFileError = { line: number; message: string };
export type TestFile = { fields: TestField[]; errors: TestFileError[] };

const TEST_NAME = /(?:^|\/)(test\.[^/]*?)\.txt$/i;
/** `console.N.txt`: console input for test.N, fed to ecall 1 (ReadChar). */
const CONSOLE_NAME = /(?:^|\/)console\.([^/]*?)\.txt$/i;

const LINE =
	/^\s*(REG|MEM|BFR|CONF)\s+(?:(BYTE|HALF|WORD)\s+)?([SU])\s+(\S+)\s*--->\s*(.*?)\s*$/i;
const NUMBER = /^[+-]?(?:0x[0-9a-f]+|0b[01]+|\d+)$/i;

export const SIZE_BYTES: Record<FieldSize, number> = {
	BYTE: 1,
	HALF: 2,
	WORD: 4,
};

/** `0x1f`, `-0x1`, `0b101`, `-12` → number (null if not one). */
export function parseNumber(text: string): number | null {
	const t = text.trim();
	if (!NUMBER.test(t)) return null;
	const negative = t.startsWith("-");
	const body = t.replace(/^[+-]/, "");
	const n = /^0b/i.test(body) ? parseInt(body.slice(2), 2) : Number(body);
	return negative ? -n : n;
}

const ESCAPES: Record<string, string> = {
	n: "\n",
	t: "\t",
	r: "\r",
	"0": "\0",
	"\\": "\\",
	'"': '"',
	"'": "'",
};

export function parseValue(raw: string): FieldValue | string {
	const text = raw.trim();
	if (/^(true|false)$/i.test(text))
		return { type: "bool", value: text.toLowerCase() === "true" };

	if (text.startsWith('"')) {
		if (!text.endsWith('"') || text.length < 2) return "unclosed string";
		const body = text
			.slice(1, -1)
			.replace(/\\x([0-9a-f]{2})|\\(.)/gi, (_, hex, c) =>
				hex
					? String.fromCharCode(parseInt(hex, 16))
					: (ESCAPES[c] ?? c),
			);
		return { type: "string", text: body };
	}

	if (text.startsWith("[")) {
		if (!text.endsWith("]")) return "unclosed array";
		const parts = text.slice(1, -1).split(",");
		const items: number[] = [];
		for (const part of parts) {
			if (!part.trim() && parts.length === 1) break; // []
			const n = parseNumber(part);
			if (n === null) return `"${part.trim()}" isn't a number`;
			items.push(n);
		}
		return { type: "array", items };
	}

	const n = parseNumber(text);
	if (n !== null) return { type: "number", value: n };
	if (/^[A-Za-z_.$][\w.$]*$/.test(text)) return { type: "name", name: text };
	return `can't read the value "${text}"`;
}

/** Parse a riscvauto input or ref file. Blank lines and `;`/`#` comments are skipped. */
export function parseTestFile(text: string): TestFile {
	const fields: TestField[] = [];
	const errors: TestFileError[] = [];

	text.split(/\r?\n/).forEach((source, i) => {
		const line = i + 1;
		if (!source.trim() || /^\s*(;|#|\/\/)/.test(source)) return;

		const m = LINE.exec(source);
		if (!m) {
			errors.push({
				line,
				message:
					"expected <REG|MEM|BFR|CONF> <size> <S|U> <name> ---> <value>",
			});
			return;
		}

		const value = parseValue(m[5]!);
		if (typeof value === "string") {
			errors.push({ line, message: value });
			return;
		}
		fields.push({
			kind: m[1]!.toUpperCase() as FieldKind,
			size: (m[2]?.toUpperCase() ?? "WORD") as FieldSize,
			signed: m[3]!.toUpperCase() === "S",
			name: m[4]!,
			value,
			raw: m[5]!,
			line,
		});
	});

	return { fields, errors };
}

/** Whether a text file looks like a riscvauto test file (every non-blank line parses). */
export function isTestFile(text: string) {
	const { fields, errors } = parseTestFile(text);
	return fields.length > 0 && errors.length === 0;
}

/**
 * Whether a file should be treated as a test file. One in an `input/` or `ref/` folder, or
 * named `test.N.txt`, counts as soon as it has a `--->` line (`console.N.txt`, console
 * input, always counts), so a typo is reported when
 * the test runs instead of the whole file vanishing (and its checks with it). Anything
 * else must parse cleanly.
 */
export function isTestPath(path: string, text: string) {
	const normal = path.replace(/\\/g, "/");
	if (!/\.txt$/i.test(normal)) return false;
	if (CONSOLE_NAME.test(normal)) return true;
	const folder = normal.split("/").at(-2)?.toLowerCase();
	const named =
		folder === "input" || folder === "ref" || TEST_NAME.test(normal);
	return named ? text.includes("--->") : isTestFile(text);
}

/** `x6/t1`, `t1`, `x6`, `fp`, `pc` → register index, "pc", or null. */
export function registerIndex(name: string): number | "pc" | null {
	for (const part of name.toLowerCase().split("/")) {
		if (part === "pc") return "pc";
		if (part === "fp") return 8;
		const x = /^x(\d{1,2})$/.exec(part);
		if (x && Number(x[1]) < 32) return Number(x[1]);
		const abi = ABI_NAMES.indexOf(part as (typeof ABI_NAMES)[number]);
		if (abi >= 0) return abi;
	}
	return null;
}

export function findSymbol(kmd: Kmd | null, name: string) {
	if (!kmd) return null;
	const exact = kmd.symbols.find((s) => s.name === name);
	if (exact) return exact.value;
	const lower = name.toLowerCase();
	return (
		kmd.symbols.find((s) => s.name.toLowerCase() === lower)?.value ?? null
	);
}

/** Where a MEM/BFR field lives: a label, a register holding a pointer, or a literal address. */
function fieldAddress(machine: Machine, field: TestField): number | string {
	const symbol = findSymbol(machine.kmd, field.name);
	if (symbol !== null) return symbol;

	const reg = registerIndex(field.name);
	if (reg === "pc") return machine.cpu.pc;
	if (reg !== null) return machine.cpu.registers[reg]! >>> 0;

	const literal = parseNumber(field.name);
	if (literal !== null) return literal >>> 0;

	return field.kind === "BFR"
		? `${field.name} isn't defined. Autorunner buffers live in the lab's .obj harness: define the label yourself (see --harness).`
		: `${field.name} isn't a label in this program`;
}

function readBytes(machine: Machine, address: number, n: number) {
	let value = 0;
	for (let i = 0; i < n; i++) {
		const byte = machine.cpu.memRead(address + i, Size.Byte) ?? 0;
		value |= byte << (8 * i);
	}
	return value >>> 0;
}

/** Bytes a MEM/BFR value takes. Strings get a NUL terminator, like defb "…", 0. */
function valueBytes(field: TestField): number[] | null {
	const n = SIZE_BYTES[field.size];
	const v = field.value;
	const units =
		v.type === "number"
			? [v.value]
			: v.type === "array"
				? v.items
				: v.type === "string"
					? [...v.text].map((c) => c.charCodeAt(0)).concat(0)
					: null;
	if (!units) return null;
	return units.flatMap((u) =>
		Array.from({ length: n }, (_, i) => (u >>> (8 * i)) & 0xff),
	);
}

/** The last word of memory: where an emulated `target_fnct` call returns to. */
export const RETURN_SENTINEL = 0x003ffffc;
/** Stack pointer for an emulated call when the input doesn't set sp. */
export const DEFAULT_STACK = 0x003fff00;

export type ApplyResult = {
	errors: string[];
	/** Address of target_fnct, if the input names one we can find. */
	target: number | null;
	/** True when we call target_fnct ourselves (ra = RETURN_SENTINEL). */
	emulatedCall: boolean;
};

/**
 * Load an input file into a freshly loaded machine: CONF first (start point), then
 * registers, then memory (so `MEM … x10/a0` sees the register value just set).
 *
 * `target_fnct` without an `entry_point` is called directly: PC = the function, ra = a
 * sentinel address, sp = a default stack if unset. That stands in for the lab's encrypted
 * .obj harness well enough for functions that take no arguments from it.
 */
export function applyInputs(machine: Machine, file: TestFile): ApplyResult {
	const errors: string[] = [];
	const conf = (name: string) =>
		file.fields.find((f) => f.kind === "CONF" && f.name === name);
	const label = (field: TestField | undefined) => {
		if (!field) return null;
		const v = field.value;
		if (v.type === "number") return v.value >>> 0;
		if (v.type !== "name") {
			errors.push(`${field.name} must be a label`);
			return null;
		}
		const at = findSymbol(machine.kmd, v.name);
		if (at === null)
			errors.push(
				`${field.name}: ${v.name} isn't defined${field.name === "entry_point" ? " (it comes from the lab's .obj harness: supply your own with --harness)" : ""}`,
			);
		return at;
	};

	const entry = label(conf("entry_point"));
	const target = label(conf("target_fnct"));
	const emulatedCall = target !== null && !conf("entry_point");

	for (const field of file.fields) {
		if (field.kind !== "CONF") continue;
		if (field.name === "entry_point" || field.name === "target_fnct")
			continue;
		errors.push(`unknown input setting CONF ${field.name}`);
	}

	if (entry !== null) machine.cpu.pcWrite(entry);
	if (emulatedCall) {
		machine.cpu.pcWrite(target!);
		machine.setReg(1, RETURN_SENTINEL);
	}

	for (const field of file.fields) {
		if (field.kind !== "REG") continue;
		const reg = registerIndex(field.name);
		const v = field.value;
		if (reg === null) {
			errors.push(`${field.name} isn't a register`);
			continue;
		}
		if (v.type !== "number") {
			errors.push(`${field.name} is a register: give it one number`);
			continue;
		}
		if (reg === "pc") machine.cpu.pcWrite(v.value);
		else machine.setReg(reg, v.value);
	}

	const setsSp = file.fields.some(
		(f) => f.kind === "REG" && registerIndex(f.name) === 2,
	);
	if (emulatedCall && !setsSp) machine.setReg(2, DEFAULT_STACK);

	for (const field of file.fields) {
		if (field.kind !== "MEM" && field.kind !== "BFR") continue;
		const address = fieldAddress(machine, field);
		if (typeof address === "string") {
			errors.push(address);
			continue;
		}
		const bytes = valueBytes(field);
		if (!bytes) {
			errors.push(`${field.name} needs a number, array or string`);
			continue;
		}
		bytes.forEach((b, i) => machine.setMem(address + i, b));
	}

	return { errors, target, emulatedCall };
}

const mask = (n: number, size: FieldSize) =>
	size === "WORD" ? n >>> 0 : (n >>> 0) & ((1 << (8 * SIZE_BYTES[size])) - 1);

const toSigned = (n: number, size: FieldSize) => {
	const bits = 8 * SIZE_BYTES[size];
	const u = mask(n, size);
	return bits === 32 ? u | 0 : u >= 2 ** (bits - 1) ? u - 2 ** bits : u;
};

/** Print a value read back the way the ref wrote its expectation (hex or decimal, S/U). */
export function formatNumber(
	n: number,
	size: FieldSize,
	signed: boolean,
	hex: boolean,
) {
	const v = signed ? toSigned(n, size) : mask(n, size);
	if (!hex) return String(v);
	return v < 0 ? `-0x${(-v).toString(16)}` : `0x${v.toString(16)}`;
}

const printable = (bytes: number[]) =>
	bytes
		.map((b) =>
			b === 0x22
				? '\\"'
				: b === 0x5c
					? "\\\\"
					: b >= 0x20 && b < 0x7f
						? String.fromCharCode(b)
						: b === 10
							? "\\n"
							: `\\x${b.toString(16).padStart(2, "0")}`,
		)
		.join("");

export type FieldResult = {
	field: TestField;
	ok: boolean;
	/** The value found, formatted like the expectation. */
	got: string;
	/** Why the field couldn't be checked at all. */
	error?: string;
};

export type RunOutcome = {
	reason: StopReason;
	steps: number;
	/** Returned from an emulated target_fnct call to the sentinel address. */
	returned: boolean;
	/** The program itself stopped with ecall 5. */
	exited: boolean;
};

/** Read one field back from the machine and compare it with the expectation. */
export function checkField(
	machine: Machine,
	field: TestField,
	outcome: RunOutcome,
): FieldResult {
	const fail = (error: string): FieldResult => ({
		field,
		ok: false,
		got: "?",
		error,
	});
	const v = field.value;
	const hex = /0x/i.test(field.raw);
	const n = SIZE_BYTES[field.size];

	if (field.kind === "CONF") {
		if (field.name !== "source_exits")
			return fail(`unknown check CONF ${field.name}`);
		if (v.type !== "bool") return fail("source_exits needs true or false");
		// Ended normally: by an ecall 5 (the code's own or a harness's) or by returning.
		const clean = outcome.reason === "stopped" || outcome.returned;
		const got = clean ? String(outcome.exited) : outcome.reason;
		return { field, ok: clean && outcome.exited === v.value, got };
	}

	if (field.kind === "REG") {
		const reg = registerIndex(field.name);
		if (reg === null) return fail(`${field.name} isn't a register`);
		if (v.type !== "number")
			return fail(`${field.name} is a register: give it one number`);
		const actual =
			reg === "pc" ? machine.cpu.pc : machine.cpu.registers[reg]!;
		return {
			field,
			ok: mask(actual, field.size) === mask(v.value, field.size),
			got: formatNumber(actual, field.size, field.signed, hex),
		};
	}

	const address = fieldAddress(machine, field);
	if (typeof address === "string") return fail(address);

	if (v.type === "number") {
		const actual = readBytes(machine, address, n);
		return {
			field,
			ok: mask(actual, field.size) === mask(v.value, field.size),
			got: formatNumber(actual, field.size, field.signed, hex),
		};
	}

	if (v.type === "array") {
		const actual = v.items.map((_, i) =>
			readBytes(machine, address + i * n, n),
		);
		const ok = actual.every(
			(a, i) => mask(a, field.size) === mask(v.items[i]!, field.size),
		);
		const got = actual
			.map((a) => formatNumber(a, field.size, field.signed, hex))
			.join(", ");
		return { field, ok, got: `[${got}]` };
	}

	if (v.type === "string") {
		// One unit of the field's size per character, as written by valueBytes.
		const want = [...v.text].map((c) => mask(c.charCodeAt(0), field.size));
		const actual = want.map((_, i) =>
			mask(readBytes(machine, address + i * n, n), field.size),
		);
		return {
			field,
			ok: actual.every((a, i) => a === want[i]),
			got: `"${printable(actual)}"`,
		};
	}

	return fail(`${field.name} needs a number, array or string`);
}

export type TestCase = {
	/** e.g. "test.5" */
	name: string;
	/** Raw text of input/test.N.txt and ref/test.N.txt, if present. */
	input?: string;
	ref?: string;
	/** Raw text of input/console.N.txt: console input for ecall 1, if present. */
	console?: string;
};

export type TestResult = {
	name: string;
	/** null when there's no ref to check against. */
	ok: boolean | null;
	outcome: RunOutcome | null;
	fields: FieldResult[];
	/** Problems loading the input or reading the files. */
	errors: string[];
	/** Console output, as text. */
	output: string;
};

export type RunTestOptions = {
	maxSteps?: number;
	/** Console input fed to ecall 1, when the test has no console file of its own. */
	stdin?: string;
};

/** Run the program's KMD once, after an optional input file; returns the stop details. */
export function runWithInputs(
	machine: Machine,
	kmdText: string,
	input: TestFile | null,
	{ maxSteps = 10_000_000, stdin }: RunTestOptions = {},
) {
	machine.loadKmd(kmdText);
	if (stdin) machine.input(stdin);
	const applied = input
		? applyInputs(machine, input)
		: { errors: [], target: null, emulatedCall: false };

	machine.cpu.breakpoints = applied.emulatedCall
		? [{ address: RETURN_SENTINEL, active: true }]
		: [];
	if (applied.errors.length) return { applied, outcome: null };

	const { reason, steps } = machine.run(maxSteps);
	return { applied, outcome: outcomeOf(machine, applied, reason, steps) };
}

/**
 * How a run ended, for `source_exits`. Without a harness every ecall 5 is the program's
 * own. With one (entry_point + target_fnct), only an ecall 5 from target_fnct up counts:
 * the harness sits below the student's code, which starts at ORG 0x1000.
 */
export function outcomeOf(
	machine: Machine,
	applied: ApplyResult,
	reason: StopReason,
	steps: number,
): RunOutcome {
	const returned =
		applied.emulatedCall &&
		reason === "breakpoint" &&
		machine.cpu.pc === RETURN_SENTINEL;
	const harness = applied.target !== null && !applied.emulatedCall;
	const ecallAt = (machine.cpu.pc - 4) >>> 0;
	const exited =
		reason === "stopped" && (!harness || ecallAt >= applied.target!);
	return { reason, steps, returned, exited };
}

/** Run one test case against an assembled program. */
export function runTest(
	kmdText: string,
	test: TestCase,
	opts: RunTestOptions = {},
): TestResult {
	const machine = new Machine();
	const errors: string[] = [];
	const input = test.input !== undefined ? parseTestFile(test.input) : null;
	const ref = test.ref !== undefined ? parseTestFile(test.ref) : null;
	for (const [file, label] of [
		[input, "input"],
		[ref, "ref"],
	] as const) {
		for (const e of file?.errors ?? [])
			errors.push(`${label}/${test.name}.txt:${e.line}: ${e.message}`);
	}

	const stdin =
		test.console !== undefined ? consoleInput(test.console) : opts.stdin;
	const { applied, outcome } = runWithInputs(machine, kmdText, input, {
		...opts,
		stdin,
	});
	errors.push(...applied.errors);
	const output = String.fromCharCode(...machine.output);

	if (!outcome || errors.length)
		return {
			name: test.name,
			ok: false,
			outcome,
			fields: [],
			errors,
			output,
		};

	const fields = (ref?.fields ?? []).map((f) =>
		checkField(machine, f, outcome),
	);
	return {
		name: test.name,
		ok: ref ? fields.every((f) => f.ok) : null,
		outcome,
		fields,
		errors,
		output,
	};
}

/**
 * A console.N.txt as the bytes ReadChar returns: the file's text as is, with Windows line
 * ends made `\n` (what Enter sends in Bennett's console). Once it runs out the program
 * waits for input, and the run stops there.
 */
export const consoleInput = (text: string) => text.replace(/\r\n?/g, "\n");

/**
 * The Programming Test's mark curve (Lab 4 handout): share of tests passed → share of
 * the part's marks, at each 10%. Between the points we interpolate linearly.
 */
export const MARK_CURVE: readonly (readonly [number, number])[] = [
	[0, 0],
	[0.2, 0],
	[0.3, 0.1],
	[0.4, 0.2],
	[0.5, 0.3],
	[0.6, 0.5],
	[0.7, 0.7],
	[0.8, 0.9],
	[0.9, 0.95],
	[1, 1],
];

export type ScoreOptions = {
	/**
	 * The buffer or label holding the harness's ABI check (Output2 in Lab 4 part 4,
	 * Output1 in part 5). It doesn't count toward partial credit; if it's wrong, the test's
	 * credit is halved.
	 */
	abi?: string | null;
};

/** Whether a field is the ABI check named in the options. */
const isAbi = (field: TestField, abi?: string | null) =>
	!!abi &&
	field.kind !== "CONF" &&
	field.kind !== "REG" &&
	field.name.toLowerCase() === abi.toLowerCase();

/**
 * How much of one test counts as passed, 0–1; null without a ref. As the Programming
 * Test marks it: partial credit per correct REG/MEM/BFR output, not counting CONF or the
 * ABI check. A wrong CONF (source_exits), or a run that couldn't be checked at all, scores
 * 0; a wrong ABI check halves the rest.
 */
export function testCredit(
	result: TestResult,
	{ abi }: ScoreOptions = {},
): number | null {
	if (result.ok === null) return null;
	if (result.errors.length || !result.outcome) return 0;
	if (result.fields.some((f) => f.field.kind === "CONF" && !f.ok)) return 0;
	const values = result.fields.filter(
		(f) => f.field.kind !== "CONF" && !isAbi(f.field, abi),
	);
	const credit = values.length
		? values.filter((f) => f.ok).length / values.length
		: 1;
	const abiWrong = result.fields.some((f) => isAbi(f.field, abi) && !f.ok);
	return abiWrong ? credit / 2 : credit;
}

/** Names a ref could use as the ABI check: its BFR and MEM fields, in order. */
export function abiCandidates(tests: readonly TestCase[]) {
	const names = new Set<string>();
	for (const t of tests)
		for (const f of parseTestFile(t.ref ?? "").fields)
			if (f.kind === "BFR" || f.kind === "MEM") names.add(f.name);
	return [...names];
}

/** The share of marks for a share of tests passed, by MARK_CURVE. */
export function markFor(score: number) {
	const s = Math.min(1, Math.max(0, score));
	const i = MARK_CURVE.findIndex(([x]) => x >= s);
	const [x1, y1] = MARK_CURVE[i]!;
	if (i === 0 || x1 === s) return y1;
	const [x0, y0] = MARK_CURVE[i - 1]!;
	return y0 + ((s - x0) / (x1 - x0)) * (y1 - y0);
}

export type Score = {
	/** Tests with a ref. */
	counted: number;
	/** Sum of their credits: partly passed tests count in part. */
	credit: number;
	/** credit / counted, 0–1. */
	score: number;
	/** The estimated share of the part's marks, 0–1. */
	mark: number;
};

/** Partial-credit score and estimated mark over a suite; null if nothing was checked. */
export function scoreTests(
	results: readonly TestResult[],
	opts: ScoreOptions = {},
): Score | null {
	const credits = results
		.map((r) => testCredit(r, opts))
		.filter((c): c is number => c !== null);
	if (!credits.length) return null;
	const credit = credits.reduce((a, b) => a + b, 0);
	const score = credit / credits.length;
	return { counted: credits.length, credit, score, mark: markFor(score) };
}

/**
 * Pair loose files into test cases. A file is a ref if it sits in a `ref/` folder (or,
 * with no folder to go by, checks `source_exits`), otherwise an input; `console.N.txt`
 * (beside the inputs) is test.N's console input. Groups by the
 * folder holding `input/` and `ref/`, so a whole lab zip becomes one suite per part.
 */
export function collectTests(files: { path: string; text: string }[]) {
	const suites = new Map<string, Map<string, TestCase>>();

	for (const { path, text } of files) {
		const normal = path.replace(/\\/g, "/");
		const consoleOf = CONSOLE_NAME.exec(normal);
		const m =
			TEST_NAME.exec(normal) ?? /(?:^|\/)([^/]+)\.txt$/i.exec(normal);
		if (!m || !isTestPath(normal, text)) continue;

		const parts = normal.split("/").slice(0, -1);
		const folder = parts.at(-1)?.toLowerCase();
		const inFolder = folder === "ref" || folder === "input";
		// Console output isn't checked, so a console file under ref/ means nothing.
		if (consoleOf && folder === "ref") continue;
		const isRef =
			!consoleOf &&
			(inFolder
				? folder === "ref"
				: /^\s*CONF\s+(?:\w+\s+)?[SU]\s+source_exits\b/im.test(text));
		const suite = (inFolder ? parts.slice(0, -1) : parts).join("/");

		const cases = suites.get(suite) ?? new Map<string, TestCase>();
		suites.set(suite, cases);
		const name = consoleOf ? `test.${consoleOf[1]}` : m[1]!;
		const test = cases.get(name) ?? { name };
		if (consoleOf) test.console = text;
		else if (isRef) test.ref = text;
		else test.input = text;
		cases.set(name, test);
	}

	return new Map(
		[...suites].map(([suite, cases]) => [
			suite,
			sortTests([...cases.values()]),
		]),
	);
}

/** test.2 before test.10. */
export function sortTests(tests: TestCase[]) {
	return tests.sort((a, b) =>
		a.name.localeCompare(b.name, undefined, { numeric: true }),
	);
}

/**
 * Turn `name[:size]=value` (CLI `--set` / `--mem`) into a field. Size defaults to WORD;
 * values use the test-file syntax (`5`, `-0x1`, `[1,2]`, `"hi"`).
 */
export function fieldFromAssignment(
	kind: "REG" | "MEM",
	text: string,
): TestField | string {
	const eq = text.indexOf("=");
	if (eq < 0) return `expected name=value, got "${text}"`;
	const [name, sizeText] = text.slice(0, eq).trim().split(":");
	const size = (sizeText?.toUpperCase() ?? "WORD") as FieldSize;
	if (!(size in SIZE_BYTES))
		return `unknown size "${sizeText}" (byte, half or word)`;
	const raw = text.slice(eq + 1).trim();
	const value = parseValue(raw);
	if (typeof value === "string") return `${name}: ${value}`;
	return {
		kind,
		size,
		signed: true,
		name: name!,
		value,
		raw,
		line: 0,
	};
}

/** Read a register or memory field for display (CLI `--show`), with no expectation. */
export function showField(machine: Machine, spec: string): string {
	const [name, sizeText] = spec.split(":");
	const size = (sizeText?.toUpperCase() ?? "WORD") as FieldSize;
	if (!(size in SIZE_BYTES)) return `${spec}: unknown size`;
	const reg = registerIndex(name!);
	const fmt = (v: number) =>
		`${formatNumber(v, size, false, true)} (${formatNumber(v, size, true, false)})`;
	if (reg !== null && findSymbol(machine.kmd, name!) === null) {
		const v = reg === "pc" ? machine.cpu.pc : machine.cpu.registers[reg]!;
		return `${name} = ${fmt(v)}`;
	}
	const field: TestField = {
		kind: "MEM",
		size,
		signed: false,
		name: name!,
		value: { type: "number", value: 0 },
		raw: "0",
		line: 0,
	};
	const address = fieldAddress(machine, field);
	if (typeof address === "string") return `${name}: ${address}`;
	return `${name} [0x${address.toString(16)}] = ${fmt(readBytes(machine, address, SIZE_BYTES[size]))}`;
}
