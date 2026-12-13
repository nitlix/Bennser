"use client";

import { useEffect, useRef, useState } from "react";

const hasFiles = (e: DragEvent) =>
	e.dataTransfer?.types.includes("Files") ?? false;

/** A dropped or picked file, with its path inside any dropped folder. */
export type PickedFile = { file: File; path: string };

const MAX_FILES = 500;

/** Every file under a dropped entry (folders walked), up to MAX_FILES. */
async function walk(entry: FileSystemEntry, out: PickedFile[]) {
	if (out.length >= MAX_FILES) return;
	if (entry.isFile) {
		const file = await new Promise<File | null>((done) =>
			(entry as FileSystemFileEntry).file(done, () => done(null)),
		);
		if (file) out.push({ file, path: entry.fullPath.replace(/^\//, "") });
		return;
	}
	if (!entry.isDirectory) return;
	const reader = (entry as FileSystemDirectoryEntry).createReader();
	// readEntries hands back batches; an empty batch means done.
	while (true) {
		const batch = await new Promise<FileSystemEntry[]>((done) =>
			reader.readEntries(done, () => done([])),
		);
		if (!batch.length) return;
		for (const child of batch) await walk(child, out);
	}
}

/** The drop's files, walking into folders where the browser lets us. */
async function dropped(data: DataTransfer): Promise<PickedFile[]> {
	// Entries must be taken synchronously, before the event's data store closes.
	const entries = [...data.items]
		.map((item) => item.webkitGetAsEntry?.())
		.filter((e): e is FileSystemEntry => !!e);
	if (!entries.length)
		return [...data.files].map((file) => ({ file, path: file.name }));
	const out: PickedFile[] = [];
	for (const entry of entries) await walk(entry, out);
	return out;
}

/**
 * Files dragged in from the OS anywhere on the page. Panel drags (`Dock`) and the
 * editor's text moves aren't file drags, so they pass straight through. Returns whether
 * files are over the page, for a drop overlay. Dropped folders are walked.
 */
export function useFileDrop(onFiles: (files: PickedFile[]) => void) {
	const [over, setOver] = useState(false);
	const latest = useRef(onFiles);
	latest.current = onFiles;

	useEffect(() => {
		// dragenter on the next element fires before dragleave on the last; count depth.
		let depth = 0;
		function enter(e: DragEvent) {
			if (!hasFiles(e)) return;
			depth++;
			setOver(true);
		}
		function move(e: DragEvent) {
			if (!hasFiles(e)) return;
			// Without this the browser opens the file in place of the app.
			e.preventDefault();
			e.dataTransfer!.dropEffect = "copy";
		}
		function leave(e: DragEvent) {
			if (!hasFiles(e)) return;
			depth = Math.max(0, depth - 1);
			if (!depth) setOver(false);
		}
		function drop(e: DragEvent) {
			if (!hasFiles(e)) return;
			e.preventDefault();
			depth = 0;
			setOver(false);
			if (!e.dataTransfer) return;
			dropped(e.dataTransfer).then(
				(files) => files.length && latest.current(files),
			);
		}
		window.addEventListener("dragenter", enter);
		window.addEventListener("dragover", move);
		window.addEventListener("dragleave", leave);
		window.addEventListener("drop", drop);
		return () => {
			window.removeEventListener("dragenter", enter);
			window.removeEventListener("dragover", move);
			window.removeEventListener("dragleave", leave);
			window.removeEventListener("drop", drop);
		};
	}, []);

	return over;
}
