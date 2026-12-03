// Getting a file ready to publish with its record. Originals live in ingest/files/ (gitignored); what's published is
// written to state/files/.
//
// Images: rotated upright, then every bit of metadata stripped (EXIF, GPS location, camera serials, comments), resized
// to fit 1600px, JPEG. Checked afterwards: a file that still has EXIF or GPS data is refused.
// PDFs: published as they are, so the document isn't altered; their metadata is printed for review. Only a PDF over
// the 5 MiB limit is recompressed (Ghostscript's /ebook: images to 150 dpi).
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { mkdir, readFile, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { basename, extname } from "node:path";

const run = promisify(execFile);
export const MAX_FILE = 5 * 1024 * 1024; // westmarch publisher.js MAX_FILE: the decoded bytes
const ROOT = new URL("../", import.meta.url);
const OUT = new URL("../state/files/", import.meta.url);

const src = (rel) => {
    if (!rel.startsWith("files/") || rel.includes("..")) throw new Error(`"${rel}": files go in ingest/files/`);
    return fileURLToPath(new URL(rel, ROOT));
};
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** → { path, mime, bytes, sha256 } of a stripped, resized JPEG. */
export async function prepareImage(rel) {
    const from = src(rel);
    await stat(from).catch(() => { throw new Error(`no ingest/${rel}`); });
    await mkdir(OUT, { recursive: true });
    const to = fileURLToPath(new URL(`${basename(rel, extname(rel))}.jpg`, OUT));
    await run("convert", [from, "-auto-orient", "-strip", "-resize", "1600x1600>", "-quality", "85", "-sampling-factor", "4:2:0", "-interlace", "JPEG", to]);
    const { stdout } = await run("identify", ["-verbose", to], { maxBuffer: 16 << 20 });
    if (/exif:|gps|comment:/i.test(stdout)) throw new Error(`${rel}: metadata survived stripping; not publishing it`);
    const bytes = await readFile(to);
    if (bytes.length > MAX_FILE) throw new Error(`${rel}: ${(bytes.length / 2 ** 20).toFixed(1)} MiB after resizing, over 5 MiB`);
    return { path: to, mime: "image/jpeg", bytes: bytes.length, sha256: sha(bytes) };
}

/** → { path, mime, bytes, sha256, info } of a PDF, recompressed only if it's over the limit. */
export async function preparePdf(rel, log = console.log) {
    let path = src(rel);
    const size = await stat(path).then((s) => s.size, () => { throw new Error(`no ingest/${rel}`); });
    const { stdout: info } = await run("pdfinfo", [path]);
    log(`${rel}: ${(size / 2 ** 20).toFixed(1)} MiB. Its metadata, published with it:\n${info.split("\n").filter((l) => /^(Title|Subject|Keywords|Author|Creator|Producer|CreationDate|ModDate|Pages):/.test(l)).map((l) => `  ${l}`).join("\n")}`);
    if (size > MAX_FILE) {
        await mkdir(OUT, { recursive: true });
        const to = fileURLToPath(new URL(basename(rel), OUT));
        await run("gs", ["-q", "-dNOPAUSE", "-dBATCH", "-dSAFER", "-sDEVICE=pdfwrite", "-dCompatibilityLevel=1.6", "-dPDFSETTINGS=/ebook", `-sOutputFile=${to}`, path]);
        const smaller = (await stat(to)).size;
        log(`${rel}: recompressed to ${(smaller / 2 ** 20).toFixed(1)} MiB: check it still reads well (${to})`);
        if (smaller > MAX_FILE) throw new Error(`${rel}: still over 5 MiB after recompressing`);
        path = to;
    }
    const bytes = await readFile(path);
    return { path, mime: "application/pdf", bytes: bytes.length, sha256: sha(bytes), info };
}
