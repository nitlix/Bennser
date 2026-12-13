"use client";

import { useEffect, useState } from "react";
import {
	LuCheck,
	LuColumns2,
	LuFolderOpen,
	LuLayoutGrid,
	LuLayoutList,
	LuListChecks,
	LuPlay,
	LuRotateCw,
	LuTrash2,
	LuUpload,
} from "react-icons/lu";
import { twMerge } from "tailwind-merge";
import ButtonSecondary from "@/components/(buttons)/ButtonSecondary";
import PanelBase from "@/components/PanelBase";
import Menu, { MenuItem } from "./Menu";
import s from "./Tests.module.scss";
import TestsGrid from "./TestsGrid";
import TestsList from "./TestsList";
import TestsSplit from "./TestsSplit";
import {
	STATUS_LABEL,
	type Status,
	statusOf,
	type ViewProps,
} from "./TestStatus";
import type { MachineApi } from "./useMachine";
import { useStored } from "./useStored";
import type { TestsApi } from "./useTests";

type Props = {
	tests: TestsApi;
	api: MachineApi;
	/** Open the file picker: files, or a whole folder. */
	onImport: (folder: boolean) => void;
};

const VIEWS = [
	{ id: "split", name: "Split", icon: LuColumns2, View: TestsSplit },
	{ id: "grid", name: "Grid", icon: LuLayoutGrid, View: TestsGrid },
	{ id: "list", name: "List", icon: LuLayoutList, View: TestsList },
] as const;
type ViewId = (typeof VIEWS)[number]["id"];

/** "7 passed · 1 failed · 2 not run", leaving out the zeros. */
function tally(statuses: Status[]) {
	const count = (st: Status) => statuses.filter((x) => x === st).length;
	const parts = [
		[count("pass"), "passed"],
		[count("fail"), "failed"],
		[count("none"), "without checks"],
		[count("running"), "running"],
		[count("idle"), "not run"],
	] as const;
	return parts
		.filter(([n]) => n)
		.map(([n, word]) => `${n} ${word}`)
		.join(" · ");
}

/**
 * Autorunner tests for the open program. A bar across the top shows every test's state
 * (click a segment to open it); three views of the same tests: List, Grid and Split.
 * Debug loads a test's inputs into the machine, paused at the start, to step through.
 */
export default function ({ tests, api, onImport }: Props) {
	const { run, pending } = tests;
	const [view, setView] = useStored<ViewId>(
		"bennser:testsView",
		"split",
		(v) => VIEWS.some((x) => x.id === v),
	);
	const [selected, setSelected] = useState<string | null>(null);
	const [loaded, setLoaded] = useState<string | null>(null);
	const [loadErrors, setLoadErrors] = useState<Record<string, string[]>>({});
	const stale = !!run && run.source !== api.source;
	// An edit reassembles: whatever test was loaded isn't in the machine any more.
	useEffect(() => setLoaded(null), [api.source]);
	const statuses = tests.tests.map((t) =>
		statusOf(run?.results.get(t.name), pending.has(t.name)),
	);
	const running = pending.size > 0;
	const ran = statuses.some((st) => st !== "idle");
	const current = VIEWS.find((v) => v.id === view)!;

	async function runTests(only?: string[]) {
		const kmd = await api.kmdNow();
		if (kmd) tests.runAll(kmd, api.source, only);
	}

	const props: ViewProps = {
		tests: tests.tests,
		results: run?.results,
		pending,
		stale,
		loaded,
		loadErrors,
		selected,
		onSelect: setSelected,
		actions: (name) => ({
			onRun: () => runTests([name]),
			onLoad: async () => {
				const test = tests.tests.find((t) => t.name === name);
				const errors = await api.loadTest(test?.input);
				setLoadErrors({ ...loadErrors, [name]: errors || [] });
				if (errors) setLoaded(name);
			},
			onRemove: () => {
				tests.remove(name);
				if (loaded === name) setLoaded(null);
			},
		}),
	};

	const actions = tests.tests.length > 0 && (
		<div className="flex flex-row items-center gap-[.3rem]">
			<Menu
				icon
				size="small"
				align="right"
				label={<current.icon size={16} />}
				title={`View: ${current.name}`}
			>
				{(close) =>
					VIEWS.map((v) => (
						<MenuItem
							key={v.id}
							role="menuitemradio"
							aria-checked={v.id === view}
							onClick={() => {
								setView(v.id);
								close();
							}}
						>
							<LuCheck
								size={16}
								className={twMerge(
									"shrink-0 text-amber-500",
									v.id !== view && "invisible",
								)}
							/>
							<v.icon size={16} className="shrink-0" />
							{v.name}
						</MenuItem>
					))
				}
			</Menu>
			<Menu
				icon
				size="small"
				align="right"
				label={<LuUpload size={16} />}
				title="Import more tests"
			>
				{(close) => (
					<>
						<MenuItem onClick={() => (close(), onImport(false))}>
							<LuUpload size={16} className="shrink-0" />
							Import files…
						</MenuItem>
						<MenuItem onClick={() => (close(), onImport(true))}>
							<LuFolderOpen size={16} className="shrink-0" />
							Import folder…
						</MenuItem>
					</>
				)}
			</Menu>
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
				disabled={api.busy || running}
			>
				<LuPlay size={14} />
				Run all
			</ButtonSecondary>
		</div>
	);

	return (
		<PanelBase title="Tests" actions={actions}>
			{tests.tests.length > 0 && (
				<div className={s.summary}>
					<div className={s.bar} aria-hidden>
						{tests.tests.map((t, i) => (
							<button
								key={t.name}
								type="button"
								tabIndex={-1}
								className={twMerge(
									s.segment,
									s[statuses[i]!],
									stale && s.segmentStale,
								)}
								onClick={() => setSelected(t.name)}
								title={`${t.name}: ${STATUS_LABEL[statuses[i]!]}`}
							/>
						))}
					</div>
					<div className={s.summaryLine}>
						<span className="tabular-nums">
							{ran
								? tally(statuses)
								: `${tests.tests.length} tests, not run yet`}
						</span>
						{stale && !running && (
							<button
								type="button"
								className={s.rerun}
								onClick={() => runTests()}
								disabled={api.busy}
							>
								<LuRotateCw size={12} />
								Source changed: re-run
							</button>
						)}
					</div>
				</div>
			)}
			<div
				className="flex flex-col flex-1 min-h-0 overflow-auto"
				data-lenis-prevent
			>
				{tests.tests.length ? (
					<current.View {...props} />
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
						<div className="flex flex-row flex-wrap justify-center gap-[.4rem]">
							<ButtonSecondary onClick={() => onImport(true)}>
								<LuFolderOpen size={16} />
								Import folder
							</ButtonSecondary>
							<ButtonSecondary onClick={() => onImport(false)}>
								<LuUpload size={16} />
								Files or zip
							</ButtonSecondary>
						</div>
						<p className="text-[.8rem] leading-relaxed text-neutral-400 dark:text-neutral-500 text-balance">
							Or drop a lab part's folder (its .s with input/ and
							ref/) or the lab zip anywhere on the page. Each
							part's tests attach to its own program.
						</p>
					</div>
				)}
			</div>
		</PanelBase>
	);
}
