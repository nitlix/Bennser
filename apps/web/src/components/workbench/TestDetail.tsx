"use client";

import {
	parseTestFile,
	type TestCase,
	type TestField,
	type TestResult,
} from "@bennser/core";
import { LuPlay, LuStepForward, LuTrash2 } from "react-icons/lu";
import { twMerge } from "tailwind-merge";
import ButtonSecondary from "@/components/(buttons)/ButtonSecondary";
import s from "./Tests.module.scss";
import {
	fieldKind,
	outcomeText,
	STATUS_LABEL,
	type Status,
	StatusIcon,
} from "./TestStatus";

export type TestActions = {
	onRun: () => void;
	onLoad: () => void;
	onRemove: () => void;
};

type Props = TestActions & {
	test: TestCase;
	result: TestResult | undefined;
	status: Status;
	stale: boolean;
	/** This test's inputs are what's in the machine now. */
	loaded: boolean;
	loadErrors: string[];
	/** Show the name, status and actions on top (Grid and Split views). */
	header?: boolean;
};

/** Run and Debug as labelled buttons, then remove (red on hover). */
export function TestButtons({
	name,
	onRun,
	onLoad,
	onRemove,
	busy,
}: TestActions & { name: string; busy?: boolean }) {
	return (
		<>
			<ButtonSecondary
				size="small"
				onClick={(e) => (e.stopPropagation(), onRun())}
				disabled={busy}
				title="Run this test against the current source"
				aria-label={`Run ${name}`}
			>
				<LuPlay size={14} />
				Run
			</ButtonSecondary>
			<ButtonSecondary
				size="small"
				onClick={(e) => (e.stopPropagation(), onLoad())}
				title="Load this test's inputs into the machine and pause at the start, ready to step through"
				aria-label={`Load ${name} and step`}
			>
				<LuStepForward size={14} />
				Debug
			</ButtonSecondary>
			<ButtonSecondary
				size="small"
				icon
				onClick={(e) => (e.stopPropagation(), onRemove())}
				className={s.danger}
				title="Remove this test"
				aria-label={`Remove ${name}`}
			>
				<LuTrash2 size={14} />
			</ButtonSecondary>
		</>
	);
}

/** A field's name in mono, with its kind (`reg word`, `conf`) as a small tag. */
function FieldCell({ field }: { field: TestField }) {
	return (
		<td className={s.fieldCell}>
			<span className={s.value}>{field.name}</span>
			<span className={s.kind}>{fieldKind(field)}</span>
		</td>
	);
}

/**
 * One test, opened: each check with expected and actual side by side (wrong ones marked),
 * the inputs it starts from, and the program's console output.
 */
export default function ({
	test,
	result,
	status,
	stale,
	loaded,
	loadErrors,
	header,
	onRun,
	onLoad,
	onRemove,
}: Props) {
	const input = parseTestFile(test.input ?? "");
	const ref = parseTestFile(test.ref ?? "");
	const checked = new Map(result?.fields.map((f) => [f.field.line, f]));
	const errors = [...loadErrors, ...(result?.errors ?? [])];
	const outcome = outcomeText(result);
	const passed = result?.fields.filter((f) => f.ok).length ?? 0;

	return (
		<div className={twMerge(s.detail, header && s.detailFull)}>
			{header && (
				<div className={s.detailHead}>
					<StatusIcon status={status} stale={stale} size={20} />
					<div className="flex flex-col min-w-0">
						<span className="font-[600] text-black dark:text-white">
							{test.name}
						</span>
						<span className="text-[.8rem] text-neutral-500 truncate">
							{STATUS_LABEL[status]}
							{outcome && status !== "running" && ` · ${outcome}`}
							{stale && result && " · before your last edit"}
						</span>
					</div>
					<div className="flex flex-row items-center gap-[.3rem] ml-auto">
						<TestButtons
							name={test.name}
							onRun={onRun}
							onLoad={onLoad}
							onRemove={onRemove}
						/>
					</div>
				</div>
			)}

			{loaded && (
				<p className={s.note}>
					Loaded into the machine. Step with → or run with ⌘↵.
				</p>
			)}
			{errors.map((e) => (
				<p key={e} className={s.error}>
					{e}
				</p>
			))}

			<section className={s.section}>
				<div className={s.sectionHead}>
					<h3>Checks</h3>
					{result && ref.fields.length > 0 && (
						<span className="tabular-nums">
							{passed} of {ref.fields.length} match
						</span>
					)}
				</div>
				{ref.fields.length ? (
					<div className={s.tableWrap}>
						<table className={s.table}>
							<thead>
								<tr>
									<th aria-label="Status" />
									<th>Field</th>
									<th>Expected</th>
									<th>Got</th>
								</tr>
							</thead>
							<tbody>
								{ref.fields.map((f) => {
									const r = checked.get(f.line);
									const state =
										r === undefined
											? "idle"
											: r.ok
												? "pass"
												: "fail";
									return (
										<tr
											key={f.line}
											className={
												state === "fail"
													? s.wrong
													: undefined
											}
										>
											<td>
												<StatusIcon
													status={state}
													stale={stale}
													size={14}
												/>
											</td>
											<FieldCell field={f} />
											<td className={s.value}>{f.raw}</td>
											<td
												className={twMerge(
													s.value,
													state === "fail" && s.bad,
													!r && s.dim,
												)}
											>
												{r ? (r.error ?? r.got) : "–"}
											</td>
										</tr>
									);
								})}
							</tbody>
						</table>
					</div>
				) : (
					<p className={s.muted}>No ref file: nothing is checked.</p>
				)}
			</section>

			<section className={s.section}>
				<div className={s.sectionHead}>
					<h3>Inputs</h3>
				</div>
				{input.fields.length ? (
					<div className={s.tableWrap}>
						<table className={s.table}>
							<thead>
								<tr>
									<th>Field</th>
									<th>Value</th>
								</tr>
							</thead>
							<tbody>
								{input.fields.map((f) => (
									<tr key={f.line}>
										<FieldCell field={f} />
										<td className={s.value}>{f.raw}</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				) : (
					<p className={s.muted}>
						{test.input === undefined
							? "No input file: runs from address 0."
							: "Empty."}
					</p>
				)}
			</section>

			{test.console !== undefined && (
				<section className={s.section}>
					<h3>Console input</h3>
					{test.console ? (
						<pre className={s.output}>{test.console}</pre>
					) : (
						<p className={s.muted}>Empty.</p>
					)}
				</section>
			)}

			{!!result?.output && (
				<section className={s.section}>
					<h3>Output</h3>
					<pre className={s.output}>{result.output}</pre>
				</section>
			)}
		</div>
	);
}
