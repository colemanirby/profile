// What I've written → the papers repo, one "paper" record each with its PDF, from papers/papers.json.
//   node papers.js --dry-run     # also prints each PDF's metadata (author, creator, dates) for review
//   FANGORN_TOKEN=fgn_g_… node papers.js
//
// Publish only what you hold the rights to: check the thesis agreement (university repository, ProQuest, a journal
// version) and any embargo, and that figures borrowed from others are cleared. The abstract goes in the payload, so
// search finds the paper by meaning; the PDF itself is stored as the record's file (≤ 5 MiB, recompressed if over).
import { readFile } from "node:fs/promises";
import { publishChanged, flags } from "./lib/publish.js";
import { preparePdf } from "./lib/files.js";

export async function records() {
    const list = JSON.parse(await readFile(new URL("./papers/papers.json", import.meta.url), "utf8"));
    const todo = list.filter((p) => JSON.stringify(p).includes("TODO")).map((p) => p.id);
    if (todo.length) throw new Error(`fill in or delete the TODOs first: ${todo.join(", ")}`);
    const out = [];
    for (const { id, file, ...p } of list) {
        const payload = Object.fromEntries(Object.entries(p).filter(([, v]) => v != null && v !== "" && !(Array.isArray(v) && !v.length)));
        out.push({ id, type: "paper", payload, ...(file && { file: await preparePdf(file) }) });
    }
    return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
    records().then((rs) => publishChanged({ repo: "papers", records: rs, ...flags() })).catch((e) => { console.error(e.message); process.exit(1); });
}
