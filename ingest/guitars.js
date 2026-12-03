// The guitars I play → the guitars repo, one "guitar" record each, from guitars/guitars.json (hand-written). A guitar
// with "photo": "files/<image>" (and "photo_alt") gets the image as its record's file, metadata stripped first. Only
// your own photos: a manufacturer's or shop's picture is theirs.
//   node guitars.js --dry-run
//   FANGORN_TOKEN=fgn_g_… node guitars.js
import { readFile } from "node:fs/promises";
import { publishChanged, flags } from "./lib/publish.js";
import { prepareImage } from "./lib/files.js";

export async function records() {
    const list = JSON.parse(await readFile(new URL("./guitars/guitars.json", import.meta.url), "utf8"));
    const out = [];
    for (const { id, photo, ...g } of list) {
        out.push({ id: `guitar-${id}`, type: "guitar", payload: Object.fromEntries(Object.entries(g).filter(([, v]) => v != null && v !== "")),
            ...(photo && !photo.includes("TODO") && { file: await prepareImage(photo) }) });
    }
    const todo = out.filter((r) => JSON.stringify(r).includes("TODO")).map((r) => r.id);
    if (todo.length) throw new Error(`fill in or delete the TODOs first: ${todo.join(", ")}`);
    return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
    records().then((rs) => publishChanged({ repo: "guitars", records: rs, ...flags() })).catch((e) => { console.error(e.message); process.exit(1); });
}
