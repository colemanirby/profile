// Publish a source's records into one Fangorn repo, only what changed since the last run.
//
//   await publishChanged({ repo: "steam-games", records: [{ id, type, payload }], dryRun })
//
// Publishing goes through my app's own /publish (the coleman app, which follows these repos) with a Fangorn token
// (fgn_g_…, from the account page): fangorn.network pins a publish sent there to that app, which pays the gas. Not the
// general /api/publish: that routes a `me` publish to the personal app, which is private now and would seal it. Via
// logbook: one commit per call, up to 500 records each. What was published is remembered in state/<repo>.json as
// id → hash of { type, payload }, saved after each commit lands, so a failed run picks up where it stopped and an
// unchanged record is never sent twice. Records that disappear from the source are left alone (nothing is deleted).
//
// A record may carry a file: { id, type, payload, file: { path, mime, sha256 } } (lib/files.js prepares them). Each
// goes in a call of its own, { repo, record, file: { base64, mime } }: that's how /publish takes a file. The app
// stores it and sets payload.src to its CID.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { logbook, MAX_RECORDS } from "@fangorn-network/logbook";

const STATE_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "state");
export const APP = process.env.FANGORN_APP ?? "https://sepolia.fangorn.network/apps/coleman-sepolia";
const ID = /^[a-z0-9][a-z0-9._-]{0,127}$/;

const hashOf = (r) => createHash("sha256").update(JSON.stringify([r.type, r.payload, ...(r.file ? [r.file.sha256] : [])])).digest("base64url").slice(0, 22);

async function loadState(dir, repo) {
    try { return JSON.parse(await readFile(join(dir, `${repo}.json`), "utf8")); }
    catch (e) { if (e.code === "ENOENT") return {}; throw e; }
}

async function saveState(dir, repo, state) {
    await mkdir(dir, { recursive: true });
    const file = join(dir, `${repo}.json`);
    await writeFile(`${file}.tmp`, JSON.stringify(state));
    await rename(`${file}.tmp`, file);
}

/** Every run (dry or not) writes state/preview/<repo>.json: the records as the app's /view.json would show them, a
 *  file's local path standing in for its CID. The site builds from these with --preview, before anything's published. */
async function writePreview(dir, repo, records) {
    await mkdir(join(dir, "preview"), { recursive: true });
    const rows = records.map(({ id, type, payload, file }) => ({ repo, id, type, payload, ...(file && { file: { path: file.path, mime: file.mime } }) }));
    await writeFile(join(dir, "preview", `${repo}.json`), JSON.stringify(rows, null, 1));
}

/** → { total, changed, published, bytes } */
export async function publishChanged({ repo, records, dryRun = false, maxCommits = Infinity, token = process.env.FANGORN_TOKEN, log = console.log, fetch, stateDir = STATE_DIR }) {
    const ids = new Set();
    for (const r of records) {
        if (!ID.test(r.id)) throw new Error(`${repo}: bad record id "${r.id}"`);
        if (ids.has(r.id)) throw new Error(`${repo}: duplicate record id "${r.id}"`);
        ids.add(r.id);
    }
    await writePreview(stateDir, repo, records);
    const state = await loadState(stateDir, repo);
    const changed = records.filter((r) => state[r.id] !== hashOf(r));
    const bytes = JSON.stringify(changed).length + changed.reduce((n, r) => n + (r.file?.bytes ?? 0), 0);
    log(`${repo}: ${records.length} records, ${changed.length} new or changed, ~${(bytes / 1e6).toFixed(2)} MB, ${Math.ceil(changed.filter((r) => !r.file).length / MAX_RECORDS) + changed.filter((r) => r.file).length} commits`);
    if (dryRun || !changed.length) return { total: records.length, changed: changed.length, published: 0, bytes };
    if (!token) throw new Error("FANGORN_TOKEN is unset: make one on the account page (Connect your agent → token)");

    let published = 0;
    const plain = changed.filter((r) => !r.file), files = changed.filter((r) => r.file);
    const lb = logbook({ app: APP, token, every: 0, ...(fetch && { fetch }) });
    let commits = 0;
    for (let i = 0; i < plain.length && commits < maxCommits; i += MAX_RECORDS, commits++) {
        const batch = plain.slice(i, i + MAX_RECORDS);
        for (const r of batch) lb.log(repo, r.payload, { id: r.id, type: r.type });
        const [out] = await lb.flush(); // throws on failure (402 past the plan, 429 past publishPerDay, …)
        for (const r of batch) state[r.id] = hashOf(r);
        await saveState(stateDir, repo, state);
        published += batch.length;
        log(`${repo}: commit ${commits + 1} landed, ${published}/${changed.length}${out?.txHash ? ` (tx ${out.txHash})` : ""}`);
    }
    await lb.close();
    for (const r of files) {
        if (commits++ >= maxCommits) break;
        const base64 = (await readFile(r.file.path)).toString("base64");
        const res = await (fetch ?? globalThis.fetch)(`${APP.replace(/\/$/, "")}/publish`, {
            method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
            body: JSON.stringify({ repo, record: { id: r.id, type: r.type, payload: r.payload }, file: { base64, mime: r.file.mime } }),
        });
        const out = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(`${repo}/${r.id}: ${res.status} ${out.error ?? ""}`.trim());
        state[r.id] = hashOf(r);
        await saveState(stateDir, repo, state);
        published++;
        log(`${repo}: ${r.id} with its file landed${out?.cid ? ` (${out.cid})` : ""}`);
    }
    return { total: records.length, changed: changed.length, published, bytes };
}

/** Common CLI flags: --dry-run, --max-commits N. */
export function flags(argv = process.argv.slice(2)) {
    const i = argv.indexOf("--max-commits");
    return { dryRun: argv.includes("--dry-run"), maxCommits: i >= 0 ? Number(argv[i + 1]) : Infinity };
}
