/**
 * Just enough of a zip reader for lab bundles: walks the central directory and inflates
 * stored or deflated entries with the browser's DecompressionStream. No zip64, no
 * encryption. Skips folders, macOS resource forks (`__MACOSX/`, `._x`) and `.DS_Store`.
 */
export type ZipEntry = { path: string; bytes: Uint8Array };

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
/** Entries above this are skipped: nothing in a lab bundle we'd read is that big. */
const MAX_ENTRY = 4 * 1024 * 1024;

const junk = (path: string) =>
	path.endsWith("/") ||
	path.startsWith("__MACOSX/") ||
	/(^|\/)(\._[^/]*|\.DS_Store)$/.test(path);

async function inflate(data: Uint8Array) {
	const stream = new Blob([data as BlobPart])
		.stream()
		.pipeThrough(new DecompressionStream("deflate-raw"));
	return new Uint8Array(await new Response(stream).arrayBuffer());
}

export const isZip = (bytes: Uint8Array) =>
	bytes.length > 4 &&
	new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true) === LOCAL;

export async function unzip(bytes: Uint8Array): Promise<ZipEntry[]> {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	let end = -1;
	for (
		let i = bytes.length - 22;
		i >= Math.max(0, bytes.length - 65557);
		i--
	) {
		if (view.getUint32(i, true) === EOCD) {
			end = i;
			break;
		}
	}
	if (end < 0) throw new Error("not a zip file");

	const count = view.getUint16(end + 10, true);
	let at = view.getUint32(end + 16, true);
	const decoder = new TextDecoder();
	const entries: ZipEntry[] = [];

	for (let n = 0; n < count; n++) {
		if (view.getUint32(at, true) !== CENTRAL) break;
		const method = view.getUint16(at + 10, true);
		const size = view.getUint32(at + 20, true);
		const fullSize = view.getUint32(at + 24, true);
		const nameLength = view.getUint16(at + 28, true);
		const extra = view.getUint16(at + 30, true);
		const comment = view.getUint16(at + 32, true);
		const local = view.getUint32(at + 42, true);
		const path = decoder.decode(
			bytes.subarray(at + 46, at + 46 + nameLength),
		);
		at += 46 + nameLength + extra + comment;

		if (junk(path) || fullSize > MAX_ENTRY) continue;
		if (view.getUint32(local, true) !== LOCAL) continue;
		const start =
			local +
			30 +
			view.getUint16(local + 26, true) +
			view.getUint16(local + 28, true);
		const data = bytes.subarray(start, start + size);

		if (method === 0) entries.push({ path, bytes: data });
		else if (method === 8)
			entries.push({ path, bytes: await inflate(data) });
	}

	return entries;
}
