"use client";

import { useEffect, useState } from "react";
import { LuChevronRight } from "react-icons/lu";
import { twMerge } from "tailwind-merge";
import TestDetail, { TestButtons } from "./TestDetail";
import s from "./Tests.module.scss";
import { StatusIcon, statusOf, summaryOf, type ViewProps } from "./TestStatus";

/**
 * List view: one row per test with its status and, for a failure, the first wrong value.
 * Rows open in place; several can be open at once.
 */
export default function (props: ViewProps) {
	const { tests, results, pending, stale, loaded, loadErrors, selected } =
		props;
	const [open, setOpen] = useState<ReadonlySet<string>>(new Set());

	function toggle(name: string) {
		const next = new Set(open);
		if (!next.delete(name)) next.add(name);
		setOpen(next);
	}

	// Picked from the summary bar: open it and bring it into view.
	useEffect(() => {
		if (!selected) return;
		setOpen((prev) => new Set(prev).add(selected));
		document
			.getElementById(`test-${selected}`)
			?.scrollIntoView({ block: "nearest", behavior: "smooth" });
	}, [selected]);

	// A failed load opens its row so the errors show.
	useEffect(() => {
		const failed = Object.keys(loadErrors).filter(
			(n) => loadErrors[n]!.length,
		);
		if (failed.length) setOpen((prev) => new Set([...prev, ...failed]));
	}, [loadErrors]);

	return (
		<div className={s.list}>
			{tests.map((t) => {
				const result = results?.get(t.name);
				const status = statusOf(result, pending.has(t.name));
				const isOpen = open.has(t.name);
				const actions = props.actions(t.name);
				return (
					<div key={t.name} id={`test-${t.name}`} className={s.item}>
						<div
							className={twMerge(
								s.row,
								status === "fail" && s.rowFail,
							)}
							role="button"
							tabIndex={0}
							aria-expanded={isOpen}
							onClick={() => toggle(t.name)}
							onKeyDown={(e) =>
								(e.key === "Enter" || e.key === " ") &&
								(e.preventDefault(), toggle(t.name))
							}
						>
							<LuChevronRight
								size={14}
								className={twMerge(
									s.chevron,
									isOpen && s.chevronOpen,
								)}
							/>
							<StatusIcon status={status} stale={stale} />
							<span className={s.name}>{t.name}</span>
							{loaded === t.name && (
								<span className={s.badge}>Loaded</span>
							)}
							<span
								className={twMerge(
									s.summaryText,
									status === "fail" && !stale && s.bad,
								)}
							>
								{summaryOf(result, status)}
							</span>
							<span className={s.rowActions}>
								<TestButtons
									name={t.name}
									onRun={actions.onRun}
									onLoad={actions.onLoad}
									onRemove={actions.onRemove}
								/>
							</span>
						</div>
						{isOpen && (
							<TestDetail
								test={t}
								result={result}
								status={status}
								stale={stale}
								loaded={loaded === t.name}
								loadErrors={loadErrors[t.name] ?? []}
								{...actions}
							/>
						)}
					</div>
				);
			})}
		</div>
	);
}
