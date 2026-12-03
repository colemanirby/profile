// My Magic decks → the mtg-decks repo: one "deck" record per deck, one "card" record per card in them, and a "notice"
// record (the MTGJSON license and Wizards' Fan Content notice).
//   node mtg.js --dry-run
//   FANGORN_TOKEN=fgn_g_… node mtg.js
//
// mtg/decks.json lists the decks: [{ id, title, list: "<file>.txt", commander: ["Card Name"], notes? }]. Each list is a
// deck export (Moxfield, Archidekt, MTGO, Arena): lines like "1 Gisa and Geralf (EMN) 183"; the set and number are
// optional. Lines under a "Sideboard"/"Maybeboard" heading are left out.
//
// Card details come from MTGJSON (MIT, https://mtgjson.com): rules text from AtomicCards, and from the printing's set
// file its artist and Scryfall id, which gives its images on Scryfall's CDN: the whole card, front and back, and the
// art crop (linked, never copied; shown whole and unaltered per Scryfall's image guidelines, art crops with the artist). We copy only the cards in the decks, not MTGJSON or Scryfall wholesale. Card text and
// images are Wizards of the Coast's: unofficial Fan Content, free to access.
import { readFile, writeFile, mkdir, stat } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import { publishChanged, flags } from "./lib/publish.js";

const UA = { "user-agent": "personal-site-ingest/0.1" };
const MTGJSON = "https://mtgjson.com/api/v5";
const CACHE = new URL("./state/mtgjson/", import.meta.url);
const DAY = 86_400_000;

export const NOTICE = {
    mtgjson: "Card data from MTGJSON (https://mtgjson.com). Copyright © 2018 – Present, Zach Halpern. Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the \"Software\"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions: The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software. THE SOFTWARE IS PROVIDED \"AS IS\", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.",
    wizards: "This is unofficial Fan Content permitted under the Fan Content Policy. Not approved/endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC.",
    images: "Card images are linked from Scryfall (https://scryfall.com); Scryfall is not affiliated with or endorsing this.",
};

/** A deck export → [{ qty, name, set?, number? }], main deck and commander only. */
export function parseList(text) {
    const out = [];
    let skip = false;
    for (const raw of text.split(/\r?\n/)) {
        // Moxfield's *CMDR*/*F* markers; Archidekt's "[Category]" and "^Label,#color^" tags.
        let line = raw.replace(/\s+\*[A-Z]+\*\s*$/, "").replace(/\s+\^[^^]*\^\s*$/, "").trim();
        const category = line.match(/\s+\[([^\]]*)\]$/)?.[1];
        if (category != null) {
            line = line.slice(0, -category.length - 2).trim();
            if (/maybeboard|sideboard|considering|\{noDeck\}/i.test(category)) continue; // Archidekt: not in the deck
        }
        if (!line) continue;
        const heading = line.replace(/^\/\/\s*/, "").replace(/:$/, "").toLowerCase();
        if (/^(sideboard|maybeboard|considering|tokens?)$/.test(heading)) { skip = true; continue; }
        if (/^(commander|deck|main|mainboard|companion)$/.test(heading)) { skip = false; continue; }
        if (/^(\/\/|#)/.test(line)) continue; // a comment
        const m = line.match(/^(\d+)x?\s+(.+?)(?:\s+\(([A-Za-z0-9]{2,6})\)(?:\s+([\w★-]+))?)?$/);
        if (!m) throw new Error(`can't read deck line "${line}"`);
        if (!skip) out.push({ qty: Number(m[1]), name: m[2].trim(), ...(m[3] && { set: m[3].toUpperCase() }), ...(m[4] && { number: m[4] }) });
    }
    return out;
}

async function cached(file, url, maxAge) {
    const path = new URL(file, CACHE);
    const fresh = await stat(path).then((s) => Date.now() - s.mtimeMs < maxAge, () => false);
    if (!fresh) {
        const res = await fetch(url, { headers: UA });
        if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
        await mkdir(CACHE, { recursive: true });
        await writeFile(path, Buffer.from(await res.arrayBuffer()));
    }
    return JSON.parse(gunzipSync(await readFile(path))).data;
}

/** AtomicCards by name, including each face's own name for double-faced cards. */
function byName(atomic) {
    const index = new Map();
    for (const [name, faces] of Object.entries(atomic)) {
        index.set(name.toLowerCase(), faces);
        for (const f of faces) if (f.faceName && !index.has(f.faceName.toLowerCase())) index.set(f.faceName.toLowerCase(), faces);
    }
    return index;
}

/** A printing's images on Scryfall's CDN: the whole card (grid 488×680, display 672×936) and the art crop, and the
 *  back face's for double-faced cards. Linked, never copied: Scryfall's terms rule out republishing its images, and
 *  the art is Wizards'. Shown uncropped and unaltered; an art crop is shown with its artist's name. */
export function imagesOf(scryfallId, hasBack = false) {
    if (!scryfallId) return undefined;
    const side = (face) => Object.fromEntries([["card", "grid"], ["large", "display"], ["art", "art"]].map(([k, format]) =>
        [k, `https://cards.scryfall.io/${format}/${face}/${scryfallId[0]}/${scryfallId[1]}/${scryfallId}.webp`]));
    return { ...side("front"), ...(hasBack && { back: side("back") }) };
}

/** One card's record: rules text from AtomicCards, the printing (set, number, artist, image) from its set file. */
export function cardRecord(faces, printing) {
    const c = faces[0];
    const oracle = c.identifiers?.scryfallOracleId;
    if (!oracle) throw new Error(`${c.name}: no Scryfall oracle id in MTGJSON`);
    const face = (f) => ({ name: f.faceName ?? f.name, ...(f.manaCost && { mana_cost: f.manaCost }), type: f.type, ...(f.text && { text: f.text }),
        ...(f.power != null && { power: f.power, toughness: f.toughness }), ...(f.loyalty != null && { loyalty: f.loyalty }) });
    return {
        id: `card-${oracle}`,
        type: "card",
        payload: {
            name: c.name,
            ...(faces.length > 1 ? { faces: faces.map(face) } : face(c)),
            mana_value: c.manaValue,
            colors: c.colors ?? [],
            color_identity: c.colorIdentity ?? [],
            ...(c.keywords?.length && { keywords: c.keywords }),
            ...(printing && { set: printing.set, number: printing.number, ...(printing.artist && { artist: printing.artist }), ...(printing.images && { images: printing.images }) }),
            source: "MTGJSON",
        },
    };
}

async function main() {
    const opts = flags();
    const decks = JSON.parse(await readFile(new URL("./mtg/decks.json", import.meta.url), "utf8"));
    const atomic = byName(await cached("AtomicCards.json.gz", `${MTGJSON}/AtomicCards.json.gz`, 7 * DAY));
    const sets = new Map();
    const setOf = async (code) => sets.get(code) ?? sets.set(code, await cached(`${code}.json.gz`, `${MTGJSON}/${code}.json.gz`, 30 * DAY)).get(code);

    const cards = new Map(), records = [];
    for (const d of decks) {
        const list = parseList(await readFile(new URL(`./mtg/${d.list}`, import.meta.url), "utf8"));
        const entries = [];
        for (const e of list) {
            const faces = atomic.get(e.name.toLowerCase());
            if (!faces) throw new Error(`${d.id}: "${e.name}" isn't in MTGJSON's AtomicCards (spelling? a token?)`);
            const name = faces[0].name, oracle = faces[0].identifiers?.scryfallOracleId;
            if (!cards.has(oracle)) {
                const code = e.set ?? faces[0].firstPrinting;
                const set = code ? await setOf(code).catch(() => null) : null;
                const p = set?.cards.find((c) => c.identifiers?.scryfallOracleId === oracle && (!e.number || c.number === e.number))
                    ?? set?.cards.find((c) => c.identifiers?.scryfallOracleId === oracle);
                // A transform/modal double-faced card is one Scryfall card with a back image: its faces share a scryfallId.
                // (A meld card's other half is a card of its own.)
                const sid = p?.identifiers?.scryfallId;
                const sides = sid ? set.cards.filter((c) => c.identifiers?.scryfallId === sid) : [];
                const artist = [...new Set(sides.map((c) => c.artist).filter(Boolean))].join(" & ") || p?.artist;
                cards.set(oracle, cardRecord(faces, p && { set: set.code, number: p.number, artist, images: imagesOf(sid, sides.some((c) => c.side === "b")) }));
            }
            entries.push({ qty: e.qty, name, card: `card-${oracle}`, ...(d.commander?.includes(name) && { commander: true }) });
        }
        const count = entries.reduce((n, e) => n + e.qty, 0);
        records.push({ id: d.id, type: "deck", payload: { title: d.title, format: d.format ?? "commander", commander: d.commander ?? [], ...(d.notes && { notes: d.notes }), count, cards: entries } });
        console.log(`mtg: ${d.id}: ${count} cards, ${entries.length} unique`);
    }
    records.push(...cards.values(), { id: "notice", type: "notice", payload: NOTICE });
    await publishChanged({ repo: "mtg-decks", records, ...opts });
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e.message); process.exit(1); });
