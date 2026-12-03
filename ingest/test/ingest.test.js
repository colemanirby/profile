import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { publishChanged } from "../lib/publish.js";
import { parseCsv } from "../lib/csv.js";
import { parseList, cardRecord, imagesOf } from "../mtg.js";
import { profileRecord, repoRecord } from "../github.js";
import { records as work, applyEdits } from "../work.js";
import { toRecord as game } from "../steam.js";

const quiet = () => {};
const fakeFetch = (calls, status = 200) => async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body), auth: init.headers.authorization });
    return new Response(JSON.stringify(status === 200 ? { ok: true } : { error: "nope" }), { status });
};

test("publishes only new or changed records, 500 to a commit, to the app's own /publish", async () => {
    const stateDir = await mkdtemp(join(tmpdir(), "ingest-"));
    const recs = Array.from({ length: 1200 }, (_, i) => ({ id: `r-${i}`, type: "card", payload: { n: i } }));
    const calls = [];
    const out = await publishChanged({ repo: "t", records: recs, token: "fgn_g_x", fetch: fakeFetch(calls), stateDir, log: quiet });
    assert.equal(out.published, 1200);
    assert.deepEqual(calls.map((c) => c.body.commits[0].records.length), [500, 500, 200]);
    assert.equal(calls[0].url, "https://sepolia.fangorn.network/apps/coleman-sepolia/publish");
    assert.equal(calls[0].auth, "Bearer fgn_g_x");
    recs[7].payload = { n: "changed" };
    const again = [];
    const out2 = await publishChanged({ repo: "t", records: recs, token: "fgn_g_x", fetch: fakeFetch(again), stateDir, log: quiet });
    assert.equal(out2.changed, 1);
    assert.deepEqual(again[0].body.commits[0].records.map((r) => r.id), ["r-7"]);
});

test("a failed commit isn't remembered, so the next run sends it again", async () => {
    const stateDir = await mkdtemp(join(tmpdir(), "ingest-"));
    const recs = [{ id: "a", type: "x", payload: {} }];
    await assert.rejects(publishChanged({ repo: "t", records: recs, token: "t", fetch: fakeFetch([], 402), stateDir, log: quiet }), /402/);
    assert.equal((await publishChanged({ repo: "t", records: recs, dryRun: true, stateDir, log: quiet })).changed, 1);
});

test("refuses bad or duplicate ids", async () => {
    const stateDir = await mkdtemp(join(tmpdir(), "ingest-"));
    await assert.rejects(publishChanged({ repo: "t", records: [{ id: "Bad Id", type: "x", payload: {} }], dryRun: true, stateDir, log: quiet }), /bad record id/);
    await assert.rejects(publishChanged({ repo: "t", records: [{ id: "a", type: "x", payload: {} }, { id: "a", type: "x", payload: {} }], dryRun: true, stateDir, log: quiet }), /duplicate/);
});

test("csv: quotes, escaped quotes, newlines in fields, CRLF, BOM", () => {
    const rows = parseCsv('﻿Company Name,Title,Description\r\n"Acme, Inc.",Engineer,"Built ""things""\nand more"\r\nBeta,Lead,\r\n');
    assert.deepEqual(rows, [
        { "Company Name": "Acme, Inc.", Title: "Engineer", Description: 'Built "things"\nand more' },
        { "Company Name": "Beta", Title: "Lead", Description: "" },
    ]);
});

test("mtg: reads Moxfield/Arena exports, skips comments and the sideboard", () => {
    const list = parseList("// my deck\nCommander\n1 Gisa and Geralf (EMN) 183 *CMDR*\n\nDeck\n1x Delver of Secrets // Insectile Aberration\n10 Island (SOI) 265\n\nSideboard\n1 Counterspell\n");
    assert.deepEqual(list, [
        { qty: 1, name: "Gisa and Geralf", set: "EMN", number: "183" },
        { qty: 1, name: "Delver of Secrets // Insectile Aberration" },
        { qty: 10, name: "Island", set: "SOI", number: "265" },
    ]);
    assert.throws(() => parseList("Gisa and Geralf"), /can't read deck line/);
    assert.deepEqual(parseList("1x Gisa and Geralf (emn) 183 [Commander{top}]\n1x Arcane Signet (scd) 257 [Artifact] ^Ramp,#37d67a^\n1x Opt (xln) 65 [Maybeboard{noDeck}{noPrice}]"),
        [{ qty: 1, name: "Gisa and Geralf", set: "EMN", number: "183" }, { qty: 1, name: "Arcane Signet", set: "SCD", number: "257" }]);
});

test("mtg: a card record from MTGJSON, faces kept, volatile fields left out", () => {
    const r = cardRecord([{ name: "Gisa and Geralf", manaCost: "{2}{U}{B}", manaValue: 4, type: "Legendary Creature — Human Wizard", text: "When …", power: "4", toughness: "4",
        colors: ["B", "U"], colorIdentity: ["B", "U"], keywords: ["Mill"], edhrecRank: 4043, identifiers: { scryfallOracleId: "20e9" } }],
        { set: "EMN", number: "183", artist: "Karla Ortiz", images: imagesOf("2e2c85d8") });
    assert.equal(r.id, "card-20e9");
    assert.equal(r.payload.mana_cost, "{2}{U}{B}");
    assert.equal(r.payload.artist, "Karla Ortiz");
    assert.deepEqual(r.payload.images, { card: "https://cards.scryfall.io/grid/front/2/e/2e2c85d8.webp", large: "https://cards.scryfall.io/display/front/2/e/2e2c85d8.webp", art: "https://cards.scryfall.io/art/front/2/e/2e2c85d8.webp" });
    assert.equal(imagesOf("b686", true).back.card, "https://cards.scryfall.io/grid/back/b/6/b686.webp");
    assert.equal(imagesOf(undefined), undefined);
    assert.equal(r.payload.edhrecRank, undefined);
    const dfc = cardRecord([{ name: "A // B", faceName: "A", type: "Creature", manaValue: 1, identifiers: { scryfallOracleId: "x" } }, { name: "A // B", faceName: "B", type: "Creature", text: "Flying", identifiers: { scryfallOracleId: "x" } }]);
    assert.deepEqual(dfc.payload.faces.map((f) => f.name), ["A", "B"]);
});

test("github: own fields only, empty ones dropped", () => {
    const p = profileRecord({ login: "octo", name: "Octo", bio: null, email: "secret@example.com", html_url: "https://github.com/octo", public_repos: 3 });
    assert.equal(p.payload.email, undefined);
    assert.equal(p.payload.bio, undefined);
    const r = repoRecord({ name: "My-Repo", description: "", html_url: "u", language: "JavaScript", topics: [], stargazers_count: 2, archived: false, license: { spdx_id: "MIT" } });
    assert.equal(r.id, "repo-my-repo");
    assert.deepEqual(Object.keys(r.payload).sort(), ["language", "license", "name", "stars", "url"]);
});

test("work: positions, education, skills; duplicate ids get a suffix; a missing column is named", () => {
    const recs = work({
        positions: [{ "Company Name": "Acme", Title: "Eng", "Started On": "Jan 2020", "Finished On": "" }, { "Company Name": "Acme", Title: "Eng II", "Started On": "Jan 2020" }],
        education: [{ "School Name": "State U", "Degree Name": "BS", "Start Date": "2010" }],
        skills: [{ Name: "Node.js" }], certifications: [],
    });
    assert.deepEqual(recs.map((r) => r.id), ["position-acme-jan-2020", "position-acme-jan-2020-2", "education-state-u-2010", "skill-nodejs"]);
    assert.equal(recs[0].payload.finished, undefined);
    assert.throws(() => work({ positions: [{ Company: "x" }], education: [], skills: [], certifications: [] }), /no "Company Name" column/);
});

test("steam: one record per game", () => {
    const r = game({ appid: 620, name: "Portal 2", playtime_forever: 1234, rtime_last_played: 1700000000 });
    assert.equal(r.id, "app-620");
    assert.equal(r.payload.last_played, "2023-11-14T22:13:20.000Z");
});

import { prepareImage } from "../lib/files.js";
import { execFileSync } from "node:child_process";
import { rm, writeFile as write, mkdir as mk } from "node:fs/promises";

test("a record with a file goes in a call of its own, as { record, file: { base64, mime } }", async () => {
    const stateDir = await mkdtemp(join(tmpdir(), "ingest-"));
    const path = join(stateDir, "pic.jpg");
    await write(path, Buffer.from([1, 2, 3]));
    const calls = [];
    const recs = [{ id: "a", type: "x", payload: { n: 1 } }, { id: "photo", type: "photo", payload: { alt: "me" }, file: { path, mime: "image/jpeg", sha256: "s1", bytes: 3 } }];
    await publishChanged({ repo: "me", records: recs, token: "t", fetch: fakeFetch(calls), stateDir, log: quiet });
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1].body, { repo: "me", record: { id: "photo", type: "photo", payload: { alt: "me" } }, file: { base64: "AQID", mime: "image/jpeg" } });
    // A new file (its hash) republishes the record even when the payload is the same.
    recs[1].file.sha256 = "s2";
    const again = [];
    await publishChanged({ repo: "me", records: recs, token: "t", fetch: fakeFetch(again), stateDir, log: quiet });
    assert.deepEqual(again.map((c) => c.body.record.id), ["photo"]);
});

test("images: resized to fit 1600px, comment and metadata stripped", async () => {
    await mk(new URL("../files/", import.meta.url), { recursive: true });
    const from = new URL("../files/_test.jpg", import.meta.url).pathname;
    execFileSync("convert", ["-size", "3000x2000", "gradient:blue-red", "-set", "comment", "taken at home", from]);
    try {
        const out = await prepareImage("files/_test.jpg");
        assert.equal(out.mime, "image/jpeg");
        assert.equal(execFileSync("identify", ["-format", "%wx%h", out.path]).toString(), "1600x1067");
        assert.doesNotMatch(execFileSync("identify", ["-verbose", out.path]).toString(), /comment:|exif:|gps/i);
        await assert.rejects(prepareImage("../secret.jpg"), /files go in ingest\/files/);
        await rm(out.path);
    } finally { await rm(from, { force: true }); }
});

test("work: edits fix matching education rows, add education and hide skills, leaving the export alone", () => {
    const input = { positions: [], certifications: [],
        education: [{ "School Name": "", "Degree Name": "Engineer’s Degree", "Start Date": "2011" }, { "School Name": "Elsewhere", "Degree Name": "Engineer’s Degree" }],
        skills: [{ Name: "Rust (Programming Language)" }, { Name: "Windows 7" }] };
    const out = applyEdits(input, { fixEducation: [{ match: { "Degree Name": "Engineer’s Degree", "Start Date": "2011" }, set: { "School Name": "University of Mississippi", "Degree Name": "B.S., Electrical Engineering" } }],
        addEducation: [{ "School Name": "University of Mississippi", "Degree Name": "M.S." }], hideSkills: ["windows 7"] });
    assert.deepEqual(out.education.map((e) => [e["School Name"], e["Degree Name"]]),
        [["University of Mississippi", "B.S., Electrical Engineering"], ["Elsewhere", "Engineer’s Degree"], ["University of Mississippi", "M.S."]]);
    assert.deepEqual(out.skills.map((s) => s.Name), ["Rust (Programming Language)"]);
    assert.equal(input.education[0]["School Name"], ""); // the input isn't changed
    assert.deepEqual(applyEdits(input), { ...input });   // no edits file: as exported
});

test("work: skills get their category and place; names match despite stray spaces", () => {
    const out = applyEdits({ positions: [], certifications: [], education: [], skills: [{ Name: "Ink! " }, { Name: "Rust (Programming Language)" }, { Name: "Git" }] },
        { skillCategories: { Languages: ["Rust (Programming Language)", "Ink!"], Practice: ["Git"] } });
    assert.deepEqual(out.skills.map((s) => [s.Name, s.Category, s.Rank]), [["Ink! ", "Languages", 1], ["Rust (Programming Language)", "Languages", 0], ["Git", "Practice", 2]]);
    const recs = work({ ...out, positions: [], certifications: [], education: [] });
    assert.deepEqual(recs.find((r) => r.id === "skill-ink").payload, { name: "Ink!", category: "Languages", rank: 1 });
});

test("github: an organization's repo carries the org and my commits, and can't collide with my own", () => {
    const r = repoRecord({ name: "Fangorn", html_url: "u", language: "TypeScript", stargazers_count: 5 }, { org: "fangorn-network", myCommits: 78 });
    assert.equal(r.id, "repo-fangorn-network-fangorn");
    assert.deepEqual([r.payload.owner, r.payload.my_commits], ["fangorn-network", 78]);
    assert.equal(repoRecord({ name: "Fangorn", html_url: "u" }).id, "repo-fangorn");
});
