// My work history → the work-history repo: "position", "education", "skill" and "certification" records, from my
// LinkedIn data export.
//   node work.js --dry-run
//   FANGORN_TOKEN=fgn_g_… node work.js
//
// LinkedIn's User Agreement §8.2 forbids scraping or automated access, own profile included, so nothing here touches
// LinkedIn. Instead: LinkedIn → Settings & Privacy → Data privacy → Download your data → pick Positions, Education,
// Skills (and Certifications if you want them) → unzip into ingest/linkedin-export/ (gitignored). It's your own content
// (§3.1). Profile.csv is never read: it has your address, birth date and zip. Connections are never read: they're other
// people's. The repo isn't named after LinkedIn (§8.2 limits using its name). My corrections go in work/edits.json.
import { readFile } from "node:fs/promises";
import { parseCsv } from "./lib/csv.js";
import { publishChanged, flags } from "./lib/publish.js";

const DIR = new URL("./linkedin-export/", import.meta.url);
export const slug = (s) => String(s).toLowerCase().normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/[\s_]+/g, "-").replace(/-+/g, "-").slice(0, 60) || "x";

async function rows(file, { required = true } = {}) {
    let text;
    try { text = await readFile(new URL(file, DIR), "utf8"); }
    catch (e) { if (e.code === "ENOENT" && !required) return []; if (e.code === "ENOENT") throw new Error(`no ingest/linkedin-export/${file}: unzip your LinkedIn data export there`); throw e; }
    return parseCsv(text);
}

const need = (row, file, ...keys) => {
    for (const k of keys) if (!(k in row)) throw new Error(`${file}: no "${k}" column (columns: ${Object.keys(row).join(", ")})`);
};
const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null && String(v).trim() !== "").map(([k, v]) => [k, typeof v === "string" ? v.trim() : v]));

export function records({ positions, education, skills, certifications }) {
    const out = [], ids = new Set();
    const add = (id, type, payload) => { let i = id, n = 2; while (ids.has(i)) i = `${id}-${n++}`; ids.add(i); out.push({ id: i, type, payload: clean(payload) }); };
    if (positions[0]) need(positions[0], "Positions.csv", "Company Name", "Title", "Started On");
    for (const p of positions) add(`position-${slug(p["Company Name"])}-${slug(p["Started On"])}`, "position",
        { company: p["Company Name"], title: p.Title, description: p.Description, location: p.Location, started: p["Started On"], finished: p["Finished On"] });
    if (education[0]) need(education[0], "Education.csv", "School Name");
    for (const e of education) add(`education-${slug(e["School Name"])}-${slug(e["Start Date"] ?? "")}`, "education",
        { school: e["School Name"], degree: e["Degree Name"], started: e["Start Date"], finished: e["End Date"], notes: e.Notes, activities: e.Activities });
    if (skills[0]) need(skills[0], "Skills.csv", "Name");
    for (const s of skills) add(`skill-${slug(s.Name)}`, "skill", { name: s.Name, category: s.Category, rank: s.Rank });
    for (const c of certifications) add(`certification-${slug(c.Name)}`, "certification",
        { name: c.Name, authority: c.Authority, url: c.Url, started: c["Started On"], finished: c["Finished On"] });
    return out;
}

/** My edits on top of the export (work/edits.json), so the CSVs stay exactly as LinkedIn made them and a fresh export
 *  keeps them: fixEducation corrects rows matching every field in `match` with `set`, addEducation adds rows LinkedIn doesn't have,
 *  hideSkills leaves skills off (matched case-insensitively), skillCategories groups the rest. */
const norm = (name) => String(name ?? "").trim().toLowerCase(); // LinkedIn's names can carry stray spaces ("Ink! ")

export function applyEdits({ education, skills, ...rest }, edits = {}) {
    const hidden = new Set((edits.hideSkills ?? []).map(norm));
    return {
        ...rest,
        education: [
            ...education.map((e) => {
                const fix = (edits.fixEducation ?? []).find((f) => Object.entries(f.match ?? {}).every(([k, v]) => String(e[k] ?? "").trim() === v));
                return fix ? { ...e, ...fix.set } : e;
            }),
            ...(edits.addEducation ?? []),
        ],
        skills: skills.filter((s) => !hidden.has(norm(s.Name))).map((s) => ({ ...s, ...placeOf(edits, s.Name) })),
    };
}

/** A skill's category and its place in the list (categories in edits.json's order, skills in each list's order). */
function placeOf(edits, name) {
    let rank = 0;
    for (const [category, names] of Object.entries(edits.skillCategories ?? {}))
        for (const n of names) { if (norm(n) === norm(name)) return { Category: category, Rank: rank }; rank++; }
    return {};
}

async function main() {
    const edits = await readFile(new URL("./work/edits.json", import.meta.url), "utf8").then(JSON.parse, (e) => { if (e.code === "ENOENT") return {}; throw e; });
    const input = {
        positions: await rows("Positions.csv"),
        education: await rows("Education.csv", { required: false }),
        skills: await rows("Skills.csv", { required: false }),
        certifications: await rows("Certifications.csv", { required: false }),
    };
    const unknown = (edits.hideSkills ?? []).filter((h) => !input.skills.some((s) => norm(s.Name) === norm(h)));
    if (unknown.length) console.warn(`work: hideSkills names skills the export doesn't have: ${unknown.join(", ")}`);
    const named = Object.values(edits.skillCategories ?? {}).flat().map(norm);
    const shown = input.skills.filter((s) => !(edits.hideSkills ?? []).some((h) => norm(h) === norm(s.Name)));
    const loose = shown.filter((s) => !named.includes(norm(s.Name))).map((s) => s.Name);
    if (edits.skillCategories && loose.length) console.warn(`work: skills in no category (listed under "Other"): ${loose.join(", ")}`);
    const stray = named.filter((n) => !shown.some((s) => norm(s.Name) === n));
    if (stray.length) console.warn(`work: skillCategories names skills that aren't shown: ${stray.join(", ")}`);
    const recs = records(applyEdits(input, edits));
    const counts = recs.reduce((m, r) => ({ ...m, [r.type]: (m[r.type] ?? 0) + 1 }), {});
    console.log(`work: ${JSON.stringify(counts)}`);
    await publishChanged({ repo: "work-history", records: recs, ...flags() });
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e.message); process.exit(1); });
