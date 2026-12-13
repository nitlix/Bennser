import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { assemble } from "@bennser/asm";
import {
	abiCandidates,
	collectTests,
	isTestPath,
	fieldFromAssignment,
	formatNumber,
	markFor,
	parseTestFile,
	registerIndex,
	runTest,
	scoreTests,
	type TestResult,
	testCredit,
} from "@bennser/core";

const DIR = join(import.meta.dir, "autotest");

function suite(name: string) {
	const files = ["input", "ref"].flatMap((sub) =>
		readdirSync(join(DIR, name, sub)).map((f) => ({
			path: `${sub}/${f}`,
			text: readFileSync(join(DIR, name, sub, f), "utf8"),
		})),
	);
	return collectTests(files).get("") ?? [];
}

async function kmdOf(name: string) {
	const result = await assemble(
		readFileSync(join(DIR, name, `${name}.s`), "utf8"),
	);
	if (!result.ok) throw new Error(result.log);
	return result.kmd;
}

describe("test file parser", () => {
	test("reads the riscvauto line grammar", () => {
		const { fields, errors } = parseTestFile(
			[
				"REG   WORD S     x3/gp  ---> -0x1",
				"MEM  BYTE U             var   ---> 4294901760",
				"BFR   BYTE S           Input0 ---> [1, 2, -1]",
				'BFR   BYTE U    \tInput1 ---> "az!b"',
				"CONF       U      target_fnct ---> clear",
				"CONF      S      source_exits  ---> true",
				"",
				"; comment",
			].join("\n"),
		);
		expect(errors).toEqual([]);
		expect(fields.map((f) => [f.kind, f.size, f.signed, f.name])).toEqual([
			["REG", "WORD", true, "x3/gp"],
			["MEM", "BYTE", false, "var"],
			["BFR", "BYTE", true, "Input0"],
			["BFR", "BYTE", false, "Input1"],
			["CONF", "WORD", false, "target_fnct"],
			["CONF", "WORD", true, "source_exits"],
		]);
		expect(fields.map((f) => f.value)).toEqual([
			{ type: "number", value: -1 },
			{ type: "number", value: 4294901760 },
			{ type: "array", items: [1, 2, -1] },
			{ type: "string", text: "az!b" },
			{ type: "name", name: "clear" },
			{ type: "bool", value: true },
		]);
	});

	test("reports bad lines", () => {
		const { errors } = parseTestFile("REG WORD S a0 ---> [1, x]\nnonsense");
		expect(errors.map((e) => e.line)).toEqual([1, 2]);
	});

	test("register names and formatting", () => {
		expect(registerIndex("x10/a0")).toBe(10);
		expect(registerIndex("fp")).toBe(8);
		expect(registerIndex("pc")).toBe("pc");
		expect(registerIndex("var")).toBeNull();
		expect(formatNumber(0xffffffff, "WORD", true, true)).toBe("-0x1");
		expect(formatNumber(0xff, "BYTE", true, false)).toBe("-1");
		expect(formatNumber(-1, "HALF", false, true)).toBe("0xffff");
	});

	test("CLI assignments", () => {
		const f = fieldFromAssignment("MEM", "buf:byte=[1,2]");
		expect(typeof f !== "string" && [f.size, f.value]).toEqual([
			"BYTE",
			{ type: "array", items: [1, 2] },
		]);
		expect(typeof fieldFromAssignment("REG", "a0")).toBe("string");
	});
});

describe("collectTests", () => {
	test("pairs input and ref by folder, one suite per part", () => {
		const t = "REG WORD S a0 ---> 1";
		const suites = collectTests([
			{ path: "lab/part1/input/test.0.txt", text: t },
			{ path: "lab/part1/ref/test.0.txt", text: t },
			{ path: "lab/part1/input/test.10.txt", text: t },
			{ path: "lab/part1/input/test.2.txt", text: t },
			{ path: "lab/part2/ref/test.0.txt", text: t },
			{ path: "lab/part2/README.txt", text: "not a test" },
		]);
		expect([...suites.keys()]).toEqual(["lab/part1", "lab/part2"]);
		const part1 = suites.get("lab/part1")!;
		expect(part1.map((c) => c.name)).toEqual([
			"test.0",
			"test.2",
			"test.10",
		]);
		expect(part1[0]!.ref).toBe(t);
	});

	test("loose files: a ref is the one with source_exits", () => {
		const suites = collectTests([
			{ path: "test.1.txt", text: "REG WORD S a0 ---> 1" },
		]);
		expect(suites.get("")![0]!.input).toBeDefined();
	});
});

describe("runTest", () => {
	test("registers and memory in, registers and memory checked", async () => {
		const kmd = await kmdOf("regs");
		const [t0, t1, t2] = suite("regs").map((t) => runTest(kmd, t));
		expect(t0!.ok).toBe(true);
		expect(t0!.fields).toHaveLength(5);
		expect(t1!.ok).toBe(true);
		// test.2's ref is deliberately wrong.
		expect(t2!.ok).toBe(false);
		expect(t2!.fields[0]).toMatchObject({ ok: false, got: "0x0" });
	});

	test("target_fnct is called directly and returns", async () => {
		const kmd = await kmdOf("func");
		const results = suite("func").map((t) => runTest(kmd, t));
		for (const r of results) {
			expect(r.errors).toEqual([]);
			expect(r.outcome?.returned).toBe(true);
			expect(r.ok).toBe(true);
		}
	});

	test("missing harness labels are reported, not crashed on", async () => {
		const kmd = await kmdOf("regs");
		const r = runTest(kmd, {
			name: "test.x",
			input: "CONF U entry_point ---> program_entry\nBFR BYTE U Input0 ---> 1",
		});
		expect(r.ok).toBe(false);
		expect(r.errors.join("\n")).toContain("program_entry");
		expect(r.errors.join("\n")).toContain("Input0");
	});
});

describe("regressions", () => {
	const asm = async (source: string) => {
		const result = await assemble(source);
		if (!result.ok) throw new Error(result.log);
		return result.kmd;
	};

	test("a test file with a bad line is kept and fails, not dropped", async () => {
		const suites = collectTests([
			{
				path: "ref/test.1.txt",
				text: "REG WORD S a0 ---> 9\nREG WORD S a1 --> 3",
			},
			{ path: "notes.txt", text: "hello --> world" },
		]);
		const [t] = suites.get("")!;
		expect(t!.ref).toBeDefined();
		expect(suites.size).toBe(1);
		const r = runTest(await asm("\tli a7, 5\n\tecall\n"), t!);
		expect(r.ok).toBe(false);
		expect(r.errors[0]).toContain("ref/test.1.txt:2");
	});

	test("with a harness, the function returning counts as source_exits false", async () => {
		const kmd = await asm(
			"start\tcall inc\n\tli a7, 5\n\tecall\n\tORG 0x1000\ninc\taddi a0, a0, 1\n\tret\n",
		);
		const r = runTest(kmd, {
			name: "t",
			input: "CONF U entry_point ---> start\nCONF U target_fnct ---> inc",
			ref: "CONF U source_exits ---> false\nREG WORD S a0 ---> 1",
		});
		expect(r.errors).toEqual([]);
		expect(r.ok).toBe(true);
	});

	test("an emulated call exiting through a helper below it counts as exiting", async () => {
		const kmd = await asm(
			"low\tli a7, 5\n\tecall\n\tORG 0x1000\ncallslow\tj low\n",
		);
		const r = runTest(kmd, {
			name: "t",
			input: "CONF U target_fnct ---> callslow",
			ref: "CONF U source_exits ---> true",
		});
		expect(r.ok).toBe(true);
	});

	test("strings with a word size round-trip", async () => {
		const kmd = await asm("\tli a7, 5\n\tecall\nbuf\tdefs 16\n");
		const r = runTest(kmd, {
			name: "t",
			input: 'BFR WORD U buf ---> "ab"',
			ref: 'BFR WORD U buf ---> "ab"',
		});
		expect(r.ok).toBe(true);
	});

	test("defh rows with several values load (two-space KMD chunks)", async () => {
		const kmd = await asm("h\tdefh 0x1234, 0x5678\n");
		const r = runTest(kmd, {
			name: "t",
			ref: "MEM HALF U h ---> 0x1234\nMEM WORD U h ---> 0x56781234",
		});
		expect(r.fields.map((f) => f.got)).toEqual(["0x1234", "0x56781234"]);
	});
});

describe("score and mark estimate", () => {
	/** A result whose ref checks have the given outcomes; "c" marks a CONF check. */
	function result(checks: string, errors: string[] = []): TestResult {
		const LINES: Record<string, string> = {
			c: "CONF U source_exits ---> true",
			a: "BFR WORD U Output2 ---> 0",
			r: "REG WORD S x10/a0 ---> 1",
		};
		const fields = [...checks].map((ch) => {
			return {
				field: parseTestFile(LINES[ch.toLowerCase()]!).fields[0]!,
				ok: ch === ch.toUpperCase(),
				got: "",
			};
		});
		return {
			name: "test.0",
			ok: errors.length ? false : fields.every((f) => f.ok),
			outcome: {
				reason: "stopped",
				steps: 1,
				returned: false,
				exited: true,
			},
			fields,
			errors,
			output: "",
		};
	}

	test("partial credit per value; a wrong CONF or an error scores 0", () => {
		expect(testCredit(result("RRRRC"))).toBe(1);
		expect(testCredit(result("RRrrC"))).toBe(0.5);
		expect(testCredit(result("RRRRc"))).toBe(0);
		expect(testCredit(result("C"))).toBe(1);
		expect(testCredit(result("R", ["bad input"]))).toBe(0);
		expect(testCredit({ ...result(""), ok: null })).toBeNull();
	});

	test("the handout's curve, interpolated between points", () => {
		expect(markFor(1)).toBe(1);
		expect(markFor(0.9)).toBe(0.95);
		expect(markFor(0.2)).toBe(0);
		expect(markFor(0)).toBe(0);
		expect(markFor(0.55)).toBeCloseTo(0.4);
		expect(markFor(0.65)).toBeCloseTo(0.6);
	});

	test("a suite: unchecked tests are left out", async () => {
		const score = scoreTests([
			result("RRRR"),
			result("RRrr"),
			{ ...result("r"), ok: null },
		]);
		expect(score).toMatchObject({ counted: 2, credit: 1.5, score: 0.75 });
		expect(score!.mark).toBeCloseTo(0.8);
		expect(scoreTests([])).toBeNull();

		const kmd = await kmdOf("regs");
		const real = scoreTests(suite("regs").map((t) => runTest(kmd, t)));
		expect(real!.counted).toBe(3);
		expect(real!.score).toBeLessThan(1);
	});
});

describe("ABI check", () => {
	const ref = (abiOk: boolean, values: string): TestResult => ({
		name: "test.0",
		ok: false,
		outcome: { reason: "stopped", steps: 1, returned: false, exited: true },
		fields: [
			...[...values].map((ch) => ({
				field: parseTestFile("BFR BYTE U Output0 ---> 1").fields[0]!,
				ok: ch === "R",
				got: "",
			})),
			{
				field: parseTestFile("BFR BYTE U Output2 ---> 0").fields[0]!,
				ok: abiOk,
				got: "",
			},
		],
		errors: [],
		output: "",
	});

	test("isn't counted, and halves the test when wrong", () => {
		expect(testCredit(ref(true, "RRrr"))).toBe(0.6);
		expect(testCredit(ref(true, "RRrr"), { abi: "output2" })).toBe(0.5);
		expect(testCredit(ref(false, "RRRR"), { abi: "Output2" })).toBe(0.5);
		expect(testCredit(ref(false, "RRrr"), { abi: "Output2" })).toBe(0.25);
		expect(testCredit(ref(false, ""), { abi: "Output2" })).toBe(0.5);
	});

	test("candidates are the refs' BFR and MEM names", () => {
		expect(
			abiCandidates([
				{
					name: "test.0",
					ref: "BFR BYTE S Output0 ---> 1\nREG WORD U x10/a0 ---> 0\nMEM WORD U var ---> 2\nBFR BYTE U Output2 ---> 0",
				},
				{ name: "test.1", ref: "BFR BYTE U Output2 ---> 0" },
			]),
		).toEqual(["Output0", "var", "Output2"]);
	});
});

describe("console input (console.N.txt)", () => {
	const PROGRAM = `
	li a7, 1
	ecall
	mv s0, a0
	ecall
	add s0, s0, a0
	li a7, 5
	ecall
`;
	const REF = "REG WORD U x8/s0 ---> 131\nCONF U source_exits ---> true";

	test("is collected beside the inputs, even empty; a ref one is ignored", () => {
		expect(isTestPath("part1/input/console.1.txt", "")).toBe(true);
		const suites = collectTests([
			{ path: "p/input/test.1.txt", text: "REG WORD U x5/t0 ---> 1" },
			{ path: "p/input/console.1.txt", text: "AB" },
			{ path: "p/input/console.2.txt", text: "" },
			{ path: "p/ref/console.1.txt", text: "ignored" },
			{ path: "p/ref/test.1.txt", text: REF },
		]);
		const tests = suites.get("p")!;
		expect(tests).toHaveLength(2);
		expect(tests[0]).toMatchObject({ name: "test.1", console: "AB" });
		expect(tests[0]!.ref).toBe(REF);
		expect(tests[1]).toMatchObject({ name: "test.2", console: "" });
	});

	test("feeds ecall 1; running out stops the run waiting for input", async () => {
		const result = await assemble(PROGRAM);
		if (!result.ok) throw new Error(result.log);
		const pass = runTest(result.kmd, {
			name: "t",
			console: "AB",
			ref: REF,
		});
		expect(pass.ok).toBe(true);

		const crlf = runTest(result.kmd, {
			name: "t",
			console: "\r\n",
			ref: "REG WORD U x8/s0 ---> 10",
		});
		expect(crlf.outcome?.reason).toBe("waiting-input");

		const short = runTest(result.kmd, {
			name: "t",
			console: "A",
			ref: REF,
		});
		expect(short.ok).toBe(false);
		expect(short.outcome?.reason).toBe("waiting-input");

		// A console file wins over the shared --input text.
		const own = runTest(
			result.kmd,
			{ name: "t", console: "AB", ref: REF },
			{ stdin: "zz" },
		);
		expect(own.ok).toBe(true);
	});
});
