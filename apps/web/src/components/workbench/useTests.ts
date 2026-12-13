"use client";

import {
	runTest,
	sortTests,
	type TestCase,
	type TestResult,
} from "@bennser/core";
import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Autorunner tests (input/test.N.txt + ref/test.N.txt) attached to a program, saved per
 * file name under `bennser:tests:<name>`. Results live in memory, tagged with the source
 * they ran against so the panel can show them as out of date after an edit.
 */
const PREFIX = "bennser:tests:";
/** The ref field each program's ABI check is in (Output2 in Lab 4 part 4), if any. */
const ABI_PREFIX = "bennser:testsAbi:";

export function readAbi(name: string) {
	try {
		return localStorage.getItem(ABI_PREFIX + name);
	} catch {
		return null;
	}
}

function writeAbi(name: string, abi: string | null) {
	try {
		if (abi) localStorage.setItem(ABI_PREFIX + name, abi);
		else localStorage.removeItem(ABI_PREFIX + name);
	} catch {}
}

export function readTests(name: string): TestCase[] {
	try {
		const raw: unknown = JSON.parse(
			localStorage.getItem(PREFIX + name) ?? "[]",
		);
		if (!Array.isArray(raw)) return [];
		return raw.filter(
			(t): t is TestCase =>
				typeof t?.name === "string" &&
				(t.input === undefined || typeof t.input === "string") &&
				(t.ref === undefined || typeof t.ref === "string") &&
				(t.console === undefined || typeof t.console === "string"),
		);
	} catch {
		return [];
	}
}

/** Save tests for a program. Returns false when storage is full. */
export function writeTests(name: string, tests: TestCase[]) {
	try {
		if (tests.length)
			localStorage.setItem(PREFIX + name, JSON.stringify(tests));
		else localStorage.removeItem(PREFIX + name);
		return true;
	} catch {
		return false;
	}
}

/** Add tests to a program's set; a test with the same name is replaced. */
export function mergeTests(name: string, incoming: TestCase[]) {
	const byName = new Map(readTests(name).map((t) => [t.name, t]));
	for (const t of incoming)
		byName.set(t.name, { ...byName.get(t.name), ...t });
	return writeTests(name, sortTests([...byName.values()]));
}

export type TestRun = { source: string; results: Map<string, TestResult> };

export function useTests(fileName: string) {
	const [tests, setTests] = useState<TestCase[]>([]);
	const [run, setRun] = useState<TestRun | null>(null);
	const [abi, setAbiState] = useState<string | null>(null);
	/** Tests queued or running in the current pass. */
	const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
	/** Bumped when a pass must stop (another program opened, tests cleared). */
	const generation = useRef(0);

	const reload = useCallback(() => {
		setTests(readTests(fileName));
		setAbiState(readAbi(fileName));
	}, [fileName]);

	const setAbi = useCallback(
		(next: string | null) => {
			writeAbi(fileName, next);
			setAbiState(next);
		},
		[fileName],
	);

	// Another program opened (or renamed): show its tests, drop the old results.
	useEffect(() => {
		reload();
		setRun(null);
		setPending(new Set());
		generation.current++;
	}, [reload]);

	const clear = useCallback(() => {
		writeTests(fileName, []);
		writeAbi(fileName, null);
		setTests([]);
		setAbiState(null);
		setRun(null);
		setPending(new Set());
		generation.current++;
	}, [fileName]);

	const remove = useCallback(
		(test: string) => {
			const next = tests.filter((t) => t.name !== test);
			writeTests(fileName, next);
			setTests(next);
		},
		[fileName, tests],
	);

	/** Move a program's tests along with a rename. */
	const move = useCallback((from: string, to: string) => {
		if (from === to) return;
		const moving = readTests(from);
		if (!moving.length) return;
		mergeTests(to, moving);
		writeTests(from, []);
		const abi = readAbi(from);
		if (abi) writeAbi(to, abi);
		writeAbi(from, null);
	}, []);

	/**
	 * Run some (default: all) tests against assembled KMD; each gets a fresh machine. One
	 * test per task, so the panel shows each result as it lands instead of freezing.
	 */
	const runAll = useCallback(
		async (kmd: string, source: string, only?: string[]) => {
			const id = ++generation.current;
			const queue = tests.filter((t) => !only || only.includes(t.name));
			const keep = (prev: TestRun | null) =>
				new Map(prev?.source === source ? prev.results : undefined);
			setRun((prev) => ({ source, results: keep(prev) }));
			setPending(new Set(queue.map((t) => t.name)));
			for (const t of queue) {
				await new Promise((done) => setTimeout(done, 0));
				if (generation.current !== id) return;
				const result = runTest(kmd, t);
				setRun((prev) => {
					const results = keep(prev);
					results.set(t.name, result);
					return { source, results };
				});
				setPending((prev) => {
					const next = new Set(prev);
					next.delete(t.name);
					return next;
				});
			}
		},
		[tests],
	);

	return {
		tests,
		run,
		pending,
		abi,
		setAbi,
		reload,
		clear,
		remove,
		move,
		runAll,
	};
}

export type TestsApi = ReturnType<typeof useTests>;
