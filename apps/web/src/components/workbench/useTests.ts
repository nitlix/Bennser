"use client";

import {
	runTest,
	sortTests,
	type TestCase,
	type TestResult,
} from "@bennser/core";
import { useCallback, useEffect, useState } from "react";

/**
 * Autorunner tests (input/test.N.txt + ref/test.N.txt) attached to a program, saved per
 * file name under `bennser:tests:<name>`. Results live in memory, tagged with the source
 * they ran against so the panel can show them as out of date after an edit.
 */
const PREFIX = "bennser:tests:";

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
				(t.ref === undefined || typeof t.ref === "string"),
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

	const reload = useCallback(() => setTests(readTests(fileName)), [fileName]);

	// Another program opened (or renamed): show its tests, drop the old results.
	useEffect(() => {
		reload();
		setRun(null);
	}, [reload]);

	const clear = useCallback(() => {
		writeTests(fileName, []);
		setTests([]);
		setRun(null);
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
	}, []);

	/** Run some (default: all) tests against assembled KMD; each gets a fresh machine. */
	const runAll = useCallback(
		(kmd: string, source: string, only?: string[]) => {
			const results = new Map(
				run?.source === source ? run.results : undefined,
			);
			for (const t of tests) {
				if (only && !only.includes(t.name)) continue;
				results.set(t.name, runTest(kmd, t));
			}
			setRun({ source, results });
		},
		[tests, run],
	);

	return { tests, run, reload, clear, remove, move, runAll };
}

export type TestsApi = ReturnType<typeof useTests>;
