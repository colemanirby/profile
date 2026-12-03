// My public profile → the profile repo. Edit profile/*.json, then:
//   node profile.js --dry-run
//   FANGORN_TOKEN=fgn_g_… node profile.js
//
// Not the `me` repo: since Dec 2026 Fangorn keeps `me` as a person's private storage (the personal app seals it).
//
// Everything here is public and permanent: older versions stay on IPFS after an edit. No email, address or phone.
//   profile/profile.json    one record, id "profile", type "profile"
//   profile/interests.json  type "interest", one per interest; "repo" and "type" name the Fangorn repo that holds its data
//   profile/links.json      type "link"
//   profile/photo.json      optional: { "file": "files/<your photo>", "alt": "…" } → one "photo" record with the image (its
//                      metadata, GPS location included, stripped first: lib/files.js)
import { readFile } from "node:fs/promises";
import { publishChanged, flags } from "./lib/publish.js";
import { prepareImage } from "./lib/files.js";

const read = async (f) => JSON.parse(await readFile(new URL(`./profile/${f}`, import.meta.url), "utf8"));
const strip = ({ id, ...payload }) => payload;

export async function records() {
    const out = [
        { id: "profile", type: "profile", payload: await read("profile.json") },
        ...(await read("interests.json")).map((i) => ({ id: `interest-${i.id}`, type: "interest", payload: strip(i) })),
        ...(await read("links.json")).map((l) => ({ id: `link-${l.id}`, type: "link", payload: strip(l) })),
    ];
    const photo = await read("photo.json").catch((e) => { if (e.code === "ENOENT") return null; throw e; });
    if (photo) out.push({ id: "photo", type: "photo", payload: { alt: photo.alt }, file: await prepareImage(photo.file) });
    const todo = out.filter((r) => JSON.stringify(r.payload).includes("TODO")).map((r) => r.id);
    if (todo.length) throw new Error(`fill in or delete the TODOs first: ${todo.join(", ")}`);
    return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
    records().then((rs) => publishChanged({ repo: "profile", records: rs, ...flags() })).catch((e) => { console.error(e.message); process.exit(1); });
}
