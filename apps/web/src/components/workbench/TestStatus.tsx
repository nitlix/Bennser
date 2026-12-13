import type { TestCase, TestField, TestResult } from "@bennser/core";
import {
	LuCircleCheck,
	LuCircleDashed,
	LuCircleMinus,
	LuCircleX,
	LuLoaderCircle,
} from "react-icons/lu";
import { twMerge } from "tailwind-merge";

/** idle: not run against this source yet. none: ran, but there's no ref to check. */
export type Status = "pass" | "fail" | "none" | "idle" | "running";

export function statusOf(
	result: TestResult | undefined,
	running: boolean,
): Status {
	if (running) return "running";
	if (!result) return "idle";
	if (result.ok === null) return "none";
	return result.ok ? "pass" : "fail";
}

export const STATUS_LABEL: Record<Status, string> = {
	pass: "Passed",
	fail: "Failed",
	none: "No checks",
	idle: "Not run",
	running: "Running…",
};

const ICONS = {
	pass: LuCircleCheck,
	fail: LuCircleX,
	none: LuCircleMinus,
	idle: LuCircleDashed,
	running: LuLoaderCircle,
} as const;

const TONES: Record<Status, string> = {
	pass: "text-emerald-500",
	fail: "text-rose-500",
	none: "text-neutral-400",
	idle: "text-neutral-300 dark:text-neutral-700",
	running: "text-sky-500 animate-spin",
};

export function StatusIcon({
	status,
	stale,
	size = 16,
	className,
}: {
	status: Status;
	stale?: boolean;
	size?: number;
	className?: string;
}) {
	const Icon = ICONS[status];
	return (
		<Icon
			size={size}
			aria-label={STATUS_LABEL[status]}
			className={twMerge(
				"shrink-0",
				TONES[status],
				stale && status !== "running" && "opacity-40",
				className,
			)}
		/>
	);
}

/** `REG word`, `MEM byte`, `CONF`: the field's kind, shown beside its name. */
export const fieldKind = (f: TestField) =>
	f.kind === "CONF"
		? "conf"
		: `${f.kind.toLowerCase()} ${f.size.toLowerCase()}`;

const STOPS: Record<string, string> = {
	stopped: "exited",
	"step-limit": "hit the step limit",
	"div-by-zero": "divided by zero",
	"waiting-input": "waited for input",
	stalled: "stalled",
	ebreak: "hit ebreak",
	breakpoint: "hit a breakpoint",
};

/** How the run ended: "returned after 65 steps". */
export function outcomeText(result: TestResult | undefined) {
	const o = result?.outcome;
	if (!o) return null;
	const how = o.returned ? "returned" : (STOPS[o.reason] ?? o.reason);
	return `${how} after ${o.steps.toLocaleString()} steps`;
}

/** One line for a test row: why it failed, or what it checked. */
export function summaryOf(result: TestResult | undefined, status: Status) {
	if (status === "running") return "Running…";
	if (!result) return "Not run yet";
	if (result.errors.length) return result.errors[0]!;
	const bad = result.fields.filter((f) => !f.ok);
	const first = bad[0];
	if (first) {
		const more = bad.length > 1 ? ` (+${bad.length - 1} more)` : "";
		const got = first.error ?? `got ${first.got}`;
		return `${first.field.name}: expected ${first.field.raw}, ${got}${more}`;
	}
	const checks =
		result.ok === null
			? "No ref file"
			: `${result.fields.length} check${result.fields.length === 1 ? "" : "s"}`;
	return `${checks} · ${outcomeText(result)}`;
}

/** What each Tests view (List, Grid, Split) gets from the panel. */
export type ViewProps = {
	tests: TestCase[];
	results: ReadonlyMap<string, TestResult> | undefined;
	pending: ReadonlySet<string>;
	stale: boolean;
	/** The test whose inputs are in the machine. */
	loaded: string | null;
	loadErrors: Readonly<Record<string, string[]>>;
	/** Picked from the summary bar, or in the view itself. */
	selected: string | null;
	onSelect: (name: string) => void;
	actions: (name: string) => {
		onRun: () => void;
		onLoad: () => void;
		onRemove: () => void;
	};
};

/** The selected test, else the first failure, else the first test. */
export function pick({ tests, results, selected }: ViewProps) {
	return (
		tests.find((t) => t.name === selected) ??
		tests.find((t) => results?.get(t.name)?.ok === false) ??
		tests[0]
	);
}
