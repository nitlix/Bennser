"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import ButtonSecondary from "@/components/(buttons)/ButtonSecondary";
import PanelBase from "@/components/PanelBase";
import Console from "./Console";
import Csrs from "./Csrs";
import Datapath from "./Datapath";
import Dock from "./Dock";
import FontSizeSlider, { FONT_SIZES } from "./FontSizeSlider";
import { EXAMPLES } from "./examples";
import FileMenu from "./FileMenu";
import Listing from "./Listing";
import MemoryView from "./MemoryView";
import Registers from "./Registers";
import SourceEditor from "./SourceEditor";
import Tests from "./Tests";
import Toolbar from "./Toolbar";
import { LuUpload } from "react-icons/lu";
import { twMerge } from "tailwind-merge";
import { collectTests, isTestPath } from "@bennser/core";
import { isZip, unzip } from "./unzip";
import { type PickedFile, useFileDrop } from "./useFileDrop";
import { DEFAULT_NAME, MAX_IMPORT, normaliseName, useFiles } from "./useFiles";
import { type PanelId, useLayout } from "./useLayout";
import { useMachine } from "./useMachine";
import { useStored } from "./useStored";
import { mergeTests, useTests } from "./useTests";

const SOURCE_KEY = "bennser:source";
const BREAKPOINTS_KEY = "bennser:breakpoints";

/** Zips bigger than this aren't lab bundles. */
const MAX_ZIP = 32 * 1024 * 1024;
const PROGRAM = /\.(s|asm)$/i;
const dirOf = (path: string) => path.split("/").slice(0, -1).join("/");
const baseOf = (path: string) => path.split("/").at(-1) ?? path;
const byPath = (a: { path: string }, b: { path: string }) =>
	a.path.localeCompare(b.path, undefined, { numeric: true });

/** Inside a folder or zip: only .s/.asm are programs, and junk is skipped quietly. */
type TextFile = { path: string; text: string; bundled: boolean };

/** macOS and editor leftovers: `.DS_Store`, `._x` forks, `__MACOSX/`, any dotfile. */
const JUNK = /(^|\/)(__MACOSX\/|\.[^/]*$)/;

/**
 * Read picked or dropped files as text, unpacking zips. A file inside a dropped folder or
 * a zip is part of a bundle (a lab part: `part5/part5.s`, `input/`, `ref/`, maybe a
 * Bennett `.kmd` or `.obj` beside it): there only .s/.asm count as programs, and binaries
 * and dotfiles are skipped quietly. Loose files are taken as they are, binaries listed.
 */
async function readImports(list: PickedFile[]) {
	const texts: TextFile[] = [];
	const skipped: string[] = [];
	const decoder = new TextDecoder();

	for (const { file, path } of list) {
		const bundled = path.includes("/");
		if (bundled && JUNK.test(path)) continue;
		if (file.size > MAX_ZIP) {
			skipped.push(path);
			continue;
		}
		// Folders and unreadable files reject.
		const buffer = await file.arrayBuffer().catch(() => null);
		if (!buffer) {
			if (!bundled) skipped.push(path);
			continue;
		}
		const bytes = new Uint8Array(buffer);
		if (isZip(bytes)) {
			const entries = await unzip(bytes).catch(() => null);
			if (!entries) skipped.push(path);
			for (const e of entries ?? []) {
				const text = decoder.decode(e.bytes);
				if (e.bytes.length <= MAX_IMPORT && !text.includes("\u0000"))
					texts.push({
						path: `${path}/${e.path}`,
						text,
						bundled: true,
					});
			}
			continue;
		}
		const text = decoder.decode(bytes);
		if (file.size <= MAX_IMPORT && !text.includes("\u0000"))
			texts.push({ path, text, bundled });
		else if (!bundled || PROGRAM.test(path)) skipped.push(path);
	}

	const isTest = (f: TextFile) => isTestPath(f.path, f.text);
	const tests = texts.filter(isTest);
	// Inside a folder or zip only .s/.asm count as programs (not .kmd, READMEs…).
	const programs = texts
		.filter((f) => !isTest(f) && (!f.bundled || PROGRAM.test(f.path)))
		.sort(byPath);
	return { programs, tests, skipped };
}

const isTyping = (el: EventTarget | null) =>
	el instanceof HTMLElement &&
	(el.tagName === "TEXTAREA" ||
		el.tagName === "INPUT" ||
		el.tagName === "SELECT");

export default function () {
	const api = useMachine(EXAMPLES[0]!.source);
	const layout = useLayout();
	const files = useFiles(api.source);
	const tests = useTests(files.name);
	/** files, but a rename carries the program's tests along. */
	const filesApi = useMemo(
		() => ({
			...files,
			rename: (next: string) => {
				tests.move(files.name, next);
				files.rename(next);
			},
		}),
		[files, tests.move],
	);
	const testPicker = useRef<HTMLInputElement>(null);
	const folderPicker = useRef<HTMLInputElement>(null);
	const { machine, lastTrace } = api;
	const kmd = machine.kmd;
	const [fontSize, setFontSize] = useStored(
		"bennser:fontSize",
		0.875,
		(v) =>
			typeof v === "number" && v >= FONT_SIZES.min && v <= FONT_SIZES.max,
	);

	// Restore / persist the user's program and breakpoints.
	useEffect(() => {
		const saved = localStorage.getItem(SOURCE_KEY);
		if (!saved) return;
		let lines: number[] = [];
		try {
			lines = JSON.parse(localStorage.getItem(BREAKPOINTS_KEY) ?? "[]");
		} catch {}
		api.replaceSource(saved, lines);
	}, []);
	useEffect(() => localStorage.setItem(SOURCE_KEY, api.source), [api.source]);
	useEffect(
		() =>
			localStorage.setItem(
				BREAKPOINTS_KEY,
				JSON.stringify([...api.breakpoints]),
			),
		[api.breakpoints],
	);

	/** Bumped on each successful save so the file pill flashes "Saved". */
	const [saveCount, setSaveCount] = useState(0);
	function save() {
		const error = files.save();
		if (error) return alert(error);
		setSaveCount((n) => n + 1);
	}
	// The key handler is bound once per run state; always save the latest source.
	const saveRef = useRef(save);
	saveRef.current = save;

	/** Whether opening `name` may go ahead: nothing unsaved, or the user says drop it. */
	function mayDiscard(name: string) {
		return (
			!files.dirty ||
			confirm(
				`${files.name} has unsaved changes. Open ${name} anyway and lose them?`,
			)
		);
	}

	function show(name: string, text: string, input?: string) {
		files.opened(name, text);
		api.replaceSource(text);
		api.load(text, input);
	}

	/** Open a program (save, import, example), checking before dropping unsaved work. */
	function open(name: string, text: string, input?: string) {
		if (mayDiscard(name)) show(name, text, input);
	}

	/**
	 * Import files (Import files… or a drop): the first program opens, the rest are saved
	 * to the browser. A drop (`autosave`) saves unsaved work first instead of asking.
	 * Autorunner test files attach to the program in the same folder (a lab zip gives one
	 * set per part), or to the open program when there's none.
	 */
	async function importFiles(list: PickedFile[], autosave: boolean) {
		const { programs, tests: testFiles, skipped } = await readImports(list);
		const notes = skipped.length
			? [`Skipped (not a text file): ${skipped.join(", ")}`]
			: [];
		const [first, ...rest] = programs;
		if (!first && !testFiles.length) return alert(notes.join("\n"));

		const firstName = first
			? (normaliseName(baseOf(first.path)) ?? DEFAULT_NAME)
			: null;
		if (first && autosave && files.dirty) {
			const error = files.save();
			if (error) return alert(error);
			setSaveCount((n) => n + 1);
		} else if (first && !autosave && !mayDiscard(firstName!)) {
			return;
		}

		// Folder → the name its program ended up saved under.
		const names = new Map<string, string>();
		if (first) names.set(dirOf(first.path), firstName!);
		const full: string[] = [];
		for (const f of rest) {
			const wanted = normaliseName(baseOf(f.path)) ?? DEFAULT_NAME;
			const name = files.store(wanted, f.text, firstName ?? undefined);
			if (name === null) full.push(wanted);
			else if (!names.has(dirOf(f.path))) names.set(dirOf(f.path), name);
		}

		const suites = collectTests(testFiles);
		for (const [dir, cases] of suites) {
			const owner =
				names.get(dir) ??
				(suites.size === 1 ? (firstName ?? files.name) : null) ??
				normaliseName(baseOf(dir)) ??
				files.name;
			if (!mergeTests(owner, cases)) full.push(`tests for ${owner}`);
		}

		if (first) show(firstName!, first.text);
		// Reopening the same name doesn't change files.name, so useTests won't reload by
		// itself; a different name reloads again once the rename lands.
		tests.reload();
		if (rest.length > full.length) setSaveCount((n) => n + 1);
		if (suites.size && !layout.visible.has("tests")) layout.show("tests");
		if (full.length)
			notes.push(
				`Browser storage is full, so these weren't saved: ${full.join(", ")}`,
			);
		if (notes.length) alert(notes.join("\n"));
	}

	const dropping = useFileDrop((list) => importFiles(list, true));

	/** Import files… / Import folder… from the Tests panel; folders keep their paths. */
	function picked(e: React.ChangeEvent<HTMLInputElement>) {
		const list = [...(e.target.files ?? [])];
		e.target.value = "";
		if (list.length)
			importFiles(
				list.map((file) => ({
					file,
					path: file.webkitRelativePath || file.name,
				})),
				false,
			);
	}

	// ⌘S / Ctrl+S save and ⌘↵ run anywhere; outside text fields: → step, ← back, space run/pause.
	useEffect(() => {
		function onKey(e: KeyboardEvent) {
			if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
				e.preventDefault();
				saveRef.current();
				return;
			}
			if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
				e.preventDefault();
				api.running === "fast" ? api.pause() : api.run();
				return;
			}
			if (isTyping(e.target)) return;
			const actions: Record<string, () => void> = {
				ArrowRight: api.step,
				ArrowLeft: api.back,
				" ": api.running ? api.pause : api.run,
			};
			const action = actions[e.key];
			if (!action) return;
			e.preventDefault();
			action();
		}
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [api.running, api.step, api.back, api.run, api.pause]);

	const home = useMemo(
		() => kmd?.lines.find((l) => l.data && l.bytes.length)?.address ?? 0,
		[kmd],
	);
	const touched = new Set(
		(lastTrace?.mem ?? []).flatMap((m) =>
			Array.from({ length: [1, 2, 4][m.size]! }, (_, i) => m.address + i),
		),
	);

	const panels: Record<PanelId, () => React.ReactNode> = {
		source: () => (
			<PanelBase
				title="Source"
				badge={
					<FileMenu
						files={filesApi}
						source={api.source}
						onSave={save}
						onOpen={open}
						onImport={(list) => importFiles(list, false)}
						saveCount={saveCount}
					/>
				}
				actions={
					<>
						{api.breakpoints.size > 0 && (
							<ButtonSecondary
								size="small"
								aria-pressed={api.breakpointsEnabled}
								onClick={() =>
									api.setBreakpointsEnabled(
										!api.breakpointsEnabled,
									)
								}
								title={
									api.breakpointsEnabled
										? "Breakpoints are on: runs and multisteps stop at them. Click to turn all off."
										: "Breakpoints are off: runs ignore them. Click to turn them back on."
								}
							>
								Breakpoints
							</ButtonSecondary>
						)}
						<FontSizeSlider
							value={fontSize}
							onChange={setFontSize}
						/>
					</>
				}
			>
				<SourceEditor
					value={api.source}
					onChange={api.setSource}
					errors={api.errors}
					onSubmit={api.run}
					breakpoints={api.breakpoints}
					onToggleBreakpoint={api.toggleBreakpoint}
					breakpointsEnabled={api.breakpointsEnabled}
					pcLine={api.pcLine}
					fontSize={fontSize}
				/>
			</PanelBase>
		),
		code: () => (
			<PanelBase title="Machine code">
				{kmd && !api.stale ? (
					<Listing
						kmd={kmd}
						pc={machine.cpu.pc}
						breakpoints={api.breakpointAddresses}
						breakpointsEnabled={api.breakpointsEnabled}
						onToggleBreakpoint={api.toggleBreakpoint}
						touched={touched}
					/>
				) : (
					<p className="p-[1rem] text-[.875rem] leading-relaxed">
						Run or step the program to see what it assembles to.
					</p>
				)}
			</PanelBase>
		),
		datapath: () => <Datapath trace={lastTrace} />,
		console: () => (
			<Console
				output={machine.output}
				pendingInput={machine.cpu.fifoIn.length}
				waiting={api.reason === "waiting-input"}
				enabled={api.loaded}
				onInput={api.sendInput}
			/>
		),
		registers: () => (
			<Registers
				registers={machine.cpu.registers}
				pc={machine.cpu.pc}
				trace={lastTrace}
				onEdit={api.setReg}
				onZero={api.zeroRegs}
			/>
		),
		csrs: () => <Csrs csr={machine.cpu.csr} trace={lastTrace} />,
		tests: () => (
			<Tests
				tests={tests}
				api={api}
				onImport={(folder) =>
					(folder ? folderPicker : testPicker).current?.click()
				}
			/>
		),
		memory: () => (
			<MemoryView
				memory={machine.cpu.memory}
				kmd={kmd}
				access={lastTrace?.mem ?? []}
				home={home}
				pc={machine.cpu.pc}
				registers={machine.cpu.registers}
				onEdit={api.setMem}
				onEditWord={api.setWord}
			/>
		),
	};

	return (
		<div
			// p-0 beats the template's `._nitlix > *` page padding (--spacing).
			className={twMerge(
				"flex flex-col w-full h-dvh p-0 bg-neutral-50 dark:bg-neutral-950 overflow-auto lg:overflow-hidden",
				layout.floating && "gap-[.75rem] p-[.75rem]",
			)}
		>
			<Toolbar api={api} layout={layout} />
			<Dock layout={layout} render={(id) => panels[id]()} />
			<input
				ref={testPicker}
				type="file"
				accept=".txt,.zip,.s,.asm,text/plain,application/zip"
				multiple
				className="hidden"
				onChange={picked}
			/>
			<input
				ref={folderPicker}
				type="file"
				// Folder picker; React has no typed prop for it.
				{...{ webkitdirectory: "" }}
				className="hidden"
				onChange={picked}
			/>
			{dropping && (
				<div className="fixed inset-[.75rem] z-[90] flex flex-col items-center justify-center gap-[.5rem] rounded-[1rem] border-[1px] border-dashed border-neutral-400 dark:border-neutral-600 bg-white/85 dark:bg-black/85 pointer-events-none">
					<LuUpload size={24} className="text-neutral-500" />
					<p className="text-[1rem] font-[600]">Drop to import</p>
					<p className="text-[.875rem] text-neutral-500 text-center text-balance">
						The first program opens, the rest are saved to this
						browser. Autorunner tests (input/ref files, a lab folder
						or zip) go to the Tests panel.
						{files.dirty && ` ${files.name} is saved first.`}
					</p>
				</div>
			)}
		</div>
	);
}
