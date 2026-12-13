"use client";

import {
	parseTestFile,
	type TestCase,
	type TestField,
	type TestResult,
} from "@bennser/core";
import { useState } from "react";
import {
	LuChevronRight,
	LuListChecks,
	LuPlay,
	LuStepForward,
	LuTrash2,
	LuUpload,
} from "react-icons/lu";
import { twMerge } from "tailwind-merge";
import ButtonSecondary from "@/components/(buttons)/ButtonSecondary";
import PanelBase from "@/components/PanelBase";
import PillBase from "@/components/PillBase";
import s from "./Tests.module.scss";
import type { MachineApi } from "./useMachine";
import type { TestsApi } from "./useTests";

type Props = {
	tests: TestsApi;
	api: MachineApi;
	/** Open the file picker (Import files…). */
	onImport: () => void;
};

const fieldName = (f: TestField) =>
	`${f.kind} ${f.kind === "CONF" ? "" : `${f.size.toLowerCase()} `}${f.name}`;

function describe(result: TestResult | undefined) {
	if (!result) return "not run";
	if (result.errors.length) return result.errors[0]!;
	const o = result.outcome!;
	const how = o.returned
		? "returned"
		: o.reason === "stopped"
			? "exited"
			: o.reason;
	const bad = result.fields.filter((f) => !f.ok).length;
	const checks =
		result.ok === null
			? "no ref"
			: bad
				? `${bad} of ${result.fields.length} wrong`
				: `${result.fields.length} checks`;
	return `${checks} · ${how} · ${o.steps} steps`;
}

function Test({
	test,
	result,
	stale,
	onRun,
	onLoad,
	onRemove,
}: {
	test: TestCase;
	result: TestResult | undefined;
	stale: boolean;
	onRun: () => void;
	onLoad: () => Promise<string[] | false>;
	onRemove: () => void;
}) {
	const [open, setOpen] = useState(false);
	const [loadErrors, setLoadErrors] = useState<string[]>([]);
	const input = parseTestFile(test.input ?? "");
	const ref = parseTestFile(test.ref ?? "");
	const checked = new Map(result?.fields.map((f) => [f.field.line, f]));

	async function load(e: React.MouseEvent) {
		e.stopPropagation();
		const errors = await onLoad();
		setLoadErrors(errors || []);
		if (errors && errors.length) setOpen(true);
	}

	return (
		<div className={s.test}>
			<div
				className={s.row}
				role="button"
				tabIndex={0}
				aria-expanded={open}
				onClick={() => setOpen(!open)}
				onKeyDown={(e) =>
					(e.key === "Enter" || e.key === " ") &&
					(e.preventDefault(), setOpen(!open))
				}
			>
				<LuChevronRight
					size={14}
					className={twMerge(
						"shrink-0 text-neutral-400 transition-transform",
						open && "rotate-90",
					)}
				/>
				<span
					className={twMerge(
						s.dot,
						result?.ok === true && s.pass,
						result?.ok === false && s.fail,
						stale && s.stale,
					)}
				/>
				<span className="shrink-0 font-mono font-[600]">
					{test.name}
				</span>
				<span className={s.detail}>{describe(result)}</span>
				<ButtonSecondary
					size="small"
					icon
					onClick={(e) => (e.stopPropagation(), onRun())}
					title="Run this test"
					aria-label={`Run ${test.name}`}
				>
					<LuPlay size={14} />
				</ButtonSecondary>
				<ButtonSecondary
					size="small"
					icon
					onClick={load}
					title="Load into the machine: inputs applied, paused at the start, ready to step"
					aria-label={`Load ${test.name} into the machine`}
				>
					<LuStepForward size={14} />
				</ButtonSecondary>
			</div>
			{open && (
				<div className={s.body}>
					{[...loadErrors, ...(result?.errors ?? [])].map((e) => (
						<p key={e} className={s.error}>
							{e}
						</p>
					))}
					<div className={s.section}>
						<h3>Inputs</h3>
						{input.fields.length ? (
							<div className={s.fields}>
								{input.fields.map((f) => (
									<FieldRow
										key={f.line}
										name={fieldName(f)}
										a={f.raw}
									/>
								))}
							</div>
						) : (
							<p className="text-[.8rem] text-neutral-500">
								{test.input === undefined
									? "No input file: runs from address 0."
									: "Empty."}
							</p>
						)}
					</div>
					<div className={s.section}>
						<h3>Checks {result && "· expected / got"}</h3>
						{ref.fields.length ? (
							<div className={s.fields}>
								{ref.fields.map((f) => {
									const r = checked.get(f.line);
									return (
										<FieldRow
											key={f.line}
											name={fieldName(f)}
											a={f.raw}
											b={r?.error ?? r?.got}
											ok={r?.ok}
										/>
									);
								})}
							</div>
						) : (
							<p className="text-[.8rem] text-neutral-500">
								No ref file: nothing is checked.
							</p>
						)}
					</div>
					<button
						type="button"
						onClick={onRemove}
						className="self-start flex flex-row items-center gap-[.35rem] text-[.8rem] text-neutral-500 hover:text-rose-500"
					>
						<LuTrash2 size={14} />
						Remove test
					</button>
				</div>
			)}
		</div>
	);
}

function FieldRow({
	name,
	a,
	b,
	ok,
}: {
	name: string;
	a: string;
	b?: string;
	ok?: boolean;
}) {
	return (
		<>
			<span className={s.name}>{name}</span>
			<span>{a}</span>
			<span className={ok === undefined ? undefined : ok ? s.ok : s.bad}>
				{b ?? ""}
			</span>
		</>
	);
}

/**
 * Autorunner tests for the open program: run them all against the current source, open
 * one to compare expected and actual values, or load its inputs into the machine and step.
 */
export default function ({ tests, api, onImport }: Props) {
	const { run } = tests;
	const stale = !!run && run.source !== api.source;
	const results = [...(run?.results.values() ?? [])];
	const passed = results.filter((r) => r.ok).length;
	const failed = results.filter((r) => r.ok === false).length;

	async function runTests(only?: string[]) {
		const kmd = await api.kmdNow();
		if (kmd) tests.runAll(kmd, api.source, only);
	}

	const actions = (
		<div className="flex flex-row items-center gap-[.3rem]">
			{results.length > 0 && (
				<PillBase
					className={twMerge(
						"h-[1.75rem] px-[.6rem] text-[.8rem] tabular-nums",
						stale && "opacity-50",
					)}
					title={
						stale
							? "Results are from before your last edit"
							: undefined
					}
				>
					<span
						className={twMerge(s.dot, failed ? s.fail : s.pass)}
					/>
					{passed}/{results.length}
				</PillBase>
			)}
			{tests.tests.length > 0 && (
				<>
					<ButtonSecondary
						size="small"
						icon
						onClick={onImport}
						title="Import more tests: input/ and ref/ .txt files, a lab folder or zip (you can also drop them anywhere)"
						aria-label="Import tests"
					>
						<LuUpload size={16} />
					</ButtonSecondary>
					<ButtonSecondary
						size="small"
						icon
						onClick={() =>
							confirm("Remove every test from this program?") &&
							tests.clear()
						}
						title="Remove all tests"
						aria-label="Remove all tests"
					>
						<LuTrash2 size={16} />
					</ButtonSecondary>
					<ButtonSecondary
						size="small"
						onClick={() => runTests()}
						disabled={api.busy}
					>
						<LuPlay size={14} />
						Run all
					</ButtonSecondary>
				</>
			)}
		</div>
	);

	return (
		<PanelBase title="Tests" actions={actions}>
			<div
				className="flex flex-col flex-1 min-h-0 overflow-auto"
				data-lenis-prevent
			>
				{tests.tests.length ? (
					tests.tests.map((t) => (
						<Test
							key={t.name}
							test={t}
							result={run?.results.get(t.name)}
							stale={stale}
							onRun={() => runTests([t.name])}
							onLoad={() => api.loadTest(t.input)}
							onRemove={() => tests.remove(t.name)}
						/>
					))
				) : (
					<div className={s.empty}>
						<span className={s.emptyIcon}>
							<LuListChecks size={20} />
						</span>
						<div className="flex flex-col items-center gap-[.3rem]">
							<p className="text-[.95rem] font-[600] text-black dark:text-white">
								No tests yet
							</p>
							<p className="text-[.875rem] leading-relaxed text-neutral-500 text-balance">
								Import the autorunner's input and ref files to
								check this program against them.
							</p>
						</div>
						<ButtonSecondary onClick={onImport}>
							<LuUpload size={16} />
							Import tests
						</ButtonSecondary>
						<p className="text-[.8rem] leading-relaxed text-neutral-400 dark:text-neutral-500 text-balance">
							Or drop a lab folder or zip anywhere on the page.
							Each part's tests attach to its own program.
						</p>
					</div>
				)}
			</div>
		</PanelBase>
	);
}
