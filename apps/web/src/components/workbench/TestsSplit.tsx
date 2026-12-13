"use client";

import TestDetail from "./TestDetail";
import { moveWith } from "./TestsGrid";
import s from "./Tests.module.scss";
import {
	pick,
	StatusIcon,
	statusOf,
	summaryOf,
	type ViewProps,
} from "./TestStatus";

/**
 * Split view: the tests down the side, the picked one's checks beside them. Stacks when
 * the panel is narrow. Arrow keys move through the list.
 */
export default function (props: ViewProps) {
	const { tests, results, pending, stale, loaded, loadErrors } = props;
	const current = pick(props);
	if (!current) return null;
	const result = results?.get(current.name);

	return (
		<div className={s.splitView}>
			<div className={s.split}>
				<div
					className={s.side}
					role="listbox"
					aria-label="Tests"
					onKeyDown={(e) => moveWith(e, props)}
					data-lenis-prevent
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
								className={s.sideItem}
								onClick={() => props.onSelect(t.name)}
							>
								<StatusIcon status={status} stale={stale} />
								<span className="flex flex-col min-w-0">
									<span className={s.name}>{t.name}</span>
									<span className={s.sideSummary}>
										{summaryOf(r, status)}
									</span>
								</span>
							</button>
						);
					})}
				</div>
				<div className={s.main} data-lenis-prevent>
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
			</div>
		</div>
	);
}
