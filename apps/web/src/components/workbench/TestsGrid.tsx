"use client";

import { twMerge } from "tailwind-merge";
import TestDetail from "./TestDetail";
import s from "./Tests.module.scss";
import {
	pick,
	STATUS_LABEL,
	StatusIcon,
	statusOf,
	summaryOf,
	type ViewProps,
} from "./TestStatus";

/** Arrow keys move the pick through a list of tests; returns whether it handled the key. */
export function moveWith(e: React.KeyboardEvent, props: ViewProps) {
	const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[
		e.key
	];
	if (!step) return;
	// ← and → are the machine's step keys; keep them for the tiles while focus is here.
	e.preventDefault();
	e.stopPropagation();
	const { tests } = props;
	const at = tests.indexOf(pick(props)!);
	const next = tests[Math.min(tests.length - 1, Math.max(0, at + step))];
	if (!next) return;
	props.onSelect(next.name);
	document.getElementById(`test-${next.name}`)?.focus();
}

/**
 * Grid view: every test as a tile you can take in at a glance, with the picked one opened
 * underneath. Arrow keys move between tiles.
 */
export default function (props: ViewProps) {
	const { tests, results, pending, stale, loaded, loadErrors } = props;
	const current = pick(props);
	if (!current) return null;
	const result = results?.get(current.name);

	return (
		<div className={s.gridView}>
			<div
				className={s.tiles}
				role="listbox"
				aria-label="Tests"
				onKeyDown={(e) => moveWith(e, props)}
			>
				{tests.map((t) => {
					const r = results?.get(t.name);
					const status = statusOf(r, pending.has(t.name));
					const on = t.name === current.name;
					return (
						<button
							key={t.name}
							id={`test-${t.name}`}
							type="button"
							role="option"
							aria-selected={on}
							tabIndex={on ? 0 : -1}
							className={twMerge(
								s.tile,
								s[status],
								stale && s.tileStale,
							)}
							onClick={() => props.onSelect(t.name)}
							title={`${t.name}: ${STATUS_LABEL[status]}. ${summaryOf(r, status)}`}
						>
							<StatusIcon
								status={status}
								stale={stale}
								size={14}
							/>
							{t.name.replace(/^test\./, "")}
						</button>
					);
				})}
			</div>
			<TestDetail
				header
				test={current}
				result={result}
				status={statusOf(result, pending.has(current.name))}
				stale={stale}
				loaded={loaded === current.name}
				loadErrors={loadErrors[current.name] ?? []}
				{...props.actions(current.name)}
			/>
		</div>
	);
}
