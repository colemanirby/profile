// Builds colemanirby.com into dist/ from my Fangorn repos.
//   node build.js            from Fangorn (what's published)
//   node build.js --preview  from the ingest dry runs (ingest/state/preview/), before anything's published
//
// Every record comes from a repo I publish: profile, papers, mtg-decks, github-profile, work-history, guitars. Files
// (photos, the thesis PDF) are copied into dist/files/ so the page doesn't depend on an IPFS gateway at view time.
// The music player's starting tracks come from audius-tracks (0x951f…5bdf), through my app's search.
// Card images stay on Scryfall's CDN: linked, never copied (PLAN.md, "Scryfall terms").
import { mkdir, readFile, writeFile, copyFile, rm, cp } from "node:fs/promises";
import { extname } from "node:path";
import { fileURLToPath } from "node:url";
import { groundState, chainSvg, describe } from "./src/chain.js";

export const ADDRESS = "0x1dc7e3ddd50ab9806045cd63a09efe33c1a9def7";
export const APP = "https://sepolia.fangorn.network/apps/coleman-sepolia";
const INDEX_MCP = "https://fangorn.network/mcp"; // Fangorn's global index
const GATEWAY = "https://ipfs-test.fangorn.network";
const DATA_PAGE = (repo) => `https://sepolia.fangorn.network/#/data/baseSepolia/${ADDRESS}/${repo}`;
const REPOS = ["profile", "papers", "mtg-decks", "github-profile", "work-history", "guitars"];
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const DIST = here("./dist/");
const MIME_EXT = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "application/pdf": ".pdf" };

// ---- loading ---------------------------------------------------------------------------------------------------

async function fromPreview() {
    const rows = [];
    for (const repo of REPOS) {
        let list;
        try { list = JSON.parse(await readFile(here(`../ingest/state/preview/${repo}.json`), "utf8")); }
        catch (e) { if (e.code === "ENOENT") continue; throw e; }
        for (const r of list) {
            if (r.file) {
                const name = `${repo}-${r.id}${MIME_EXT[r.file.mime] ?? extname(r.file.path)}`;
                await copyFile(r.file.path, `${DIST}files/${name}`);
                r.payload = { ...r.payload, src: `files/${name}` };
            }
            rows.push(r);
        }
    }
    return rows;
}

// My repos, read live from Fangorn (chain and IPFS) through the global index's `read` tool, one repo at a time. Not the
// app's /view.json: since the app also follows audius-tracks (100,000 records), that view is every track too, and too big
// to serialize. `read` gives a repo's first 100 records with its total, so a repo that outgrows one page fails loudly.
async function readRepo(repo) {
    const res = await fetch(INDEX_MCP, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "read", arguments: { publisher: ADDRESS, repo } } }),
    });
    if (!res.ok) throw new Error(`${INDEX_MCP} read ${repo}: HTTP ${res.status}`);
    const out = await res.json(), text = out.result?.content?.[0]?.text;
    if (out.error || out.result?.isError) {
        if (/no record|never|not found|no repo|unknown/i.test(text ?? out.error?.message ?? "")) return [];
        throw new Error(`${INDEX_MCP} read ${repo}: ${text ?? out.error?.message}`);
    }
    const { total, records } = JSON.parse(text);
    if (total > records.length) throw new Error(`${repo} has ${total} records, more than one read returns (${records.length}): read it with the SDK's readRepo instead`);
    return records.filter((r) => r.id !== "@card").map((r) => ({ repo, ...r }));
}

async function fromFangorn() {
    const rows = (await Promise.all(REPOS.map(readRepo))).flat();
    for (const r of rows) {
        const src = r.payload?.src;
        if (!src || /^https?:/.test(src)) continue;
        const file = await fetch(`${GATEWAY}/ipfs/${src}`);
        if (!file.ok) throw new Error(`${r.repo}/${r.id}: file ${src}: HTTP ${file.status}`);
        const name = `${r.repo}-${r.id}${MIME_EXT[file.headers.get("content-type")?.split(";")[0]] ?? ""}`;
        await writeFile(`${DIST}files/${name}`, Buffer.from(await file.arrayBuffer()));
        r.payload = { ...r.payload, src: `files/${name}` };
    }
    return rows;
}

// The music that's playing when someone lands: a few lo-fi tracks from audius-tracks, found through my app's search
// (it follows that repo). Only these go in the page, never the catalog. Their audio and artwork stream from Audius in
// the visitor's browser (Audius' API terms allow session caching only: nothing of theirs is copied here).
export const TRACK_TYPE = "fangorn-music.track.v1";
const LANDING = "lo-fi chill beats to relax and study to";
const AUDIUS_TRACKS = "0x951f9e73fa32a83246782edb659ae1669c035bdf/audius-tracks";
const FIRST_TRACK = "audius:track:1045926"; // "Lofi Chill Mix Set" by miamiSong: always what plays first
export const trackOf = (p) => ({
    // Another publisher's records: only a numeric id, an audius.co link and a plain artwork id get through.
    id: /^\d+$/.test(String(p.audius_id)) ? Number(p.audius_id) : null,
    title: String(p.title ?? ""), artist: String(p.artist ?? ""), genre: p.genre, mood: p.mood, duration: Number(p.duration) || 0,
    url: /^https:\/\/audius\.co\//.test(p.url ?? "") ? p.url : "https://audius.co/",
    art: /^[A-Za-z0-9]+$/.test(p.artwork_cid ?? "") ? p.artwork_cid : "",
});

async function landingTracks(n = 20) {
    try {
        const first = await fetch(`${APP}/records/${AUDIUS_TRACKS}/${FIRST_TRACK}`).then((r) => (r.ok ? r.json() : null), () => null);
        const pinned = first?.payload ? trackOf(first.payload) : null;
        if (!pinned?.id) console.warn(`site: ${FIRST_TRACK} isn't readable through the app: the mix starts without it`);
        const res = await fetch(`${APP}/search?q=${encodeURIComponent(LANDING)}&type=${TRACK_TYPE}&k=50`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const seen = new Set(pinned?.id ? [`${pinned.artist}|${pinned.title}`.toLowerCase()] : []), perArtist = new Map(), out = pinned?.id ? [pinned] : [];
        for (const { payload: p } of await res.json()) {
            const lofi = /lo-?fi/i.test(p.genre ?? "") || (p.tags ?? []).some((t) => /lo-?fi|chill/i.test(t));
            const key = `${p.artist}|${p.title}`.toLowerCase();
            const t = trackOf(p);
            const byArtist = perArtist.get(t.artist) ?? 0;
            if (!t.id || !lofi || seen.has(key) || byArtist >= 2) continue; // at most two by one artist: a mix
            seen.add(key);
            perArtist.set(t.artist, byArtist + 1);
            out.push(t);
        }
        return out.slice(0, n);
    } catch (e) {
        console.warn(`site: no landing music (${e.message}): the player stays hidden`);
        return [];
    }
}

// ---- helpers ---------------------------------------------------------------------------------------------------

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const paras = (text) => String(text ?? "").split(/\n{2,}/).filter(Boolean).map((p) => `<p>${esc(p)}</p>`).join("");
const year = (d) => (d ? String(d).slice(0, 4) : "");

/** "{2}{U}{B}" → mana symbols as small styled spans (text, not Scryfall's symbol images). */
const mana = (cost) => !cost ? "" : `<span class="mana" aria-label="Mana cost ${esc(cost.replace(/[{}]/g, " ").trim())}">${
    [...cost.matchAll(/\{([^}]+)\}/g)].map(([, s]) => `<i class="m m-${/^[WUBRGC]$/.test(s) ? s.toLowerCase() : "n"}">${esc(s.replace("/", ""))}</i>`).join("")}</span>`;

// The closed-form counts from section 2.4 of the thesis, as MathML (rendered natively, set in STIX Two Math).
const mi = (x) => `<mi>${x}</mi>`, mn = (x) => `<mn>${x}</mn>`, mo = (x) => `<mo>${x}</mo>`;
const row = (...xs) => `<mrow>${xs.join("")}</mrow>`;
const frac = (a, b) => `<mfrac>${a}${b}</mfrac>`;
const binom = (a, b) => row(`<mo stretchy="true">(</mo>`, `<mfrac linethickness="0">${a}${b}</mfrac>`, `<mo stretchy="true">)</mo>`);
const NN = (sup) => `<msup><mi mathvariant="normal">𝒩</mi>${row(mo("("), ...sup, mo(")"))}</msup>`;
const FORMULAS = [
    { when: "with no mismatches (m = 0)",
      math: row(NN([mn(0), mo(","), mi("s")]), mo("="), frac(row(mn(2), mo("("), mi("s"), mo("+"), mn(1), mo(")")), mi("N")),
          binom(mi("N"), row(mi("N"), mo("/"), mn(2), mo("−"), mi("s"), mo("−"), mn(1)))) },
    { when: "with m > 0 mismatches",
      math: row(NN([mi("m"), mo(","), mi("s")]), mo("="),
          frac(row(mn(2), mo("("), mi("s"), mo("+"), mi("m"), mo("+"), mn(1), mo(")"), mo("+"), mn(1)), row(mi("N"), mo("−"), mn(1))),
          binom(row(mi("N"), mo("−"), mn(1)), row(mi("N"), mo("/"), mn(2), mo("−"), mi("s"), mo("−"), mi("m"), mo("−"), mn(2)))) },
];
const formulas = () => `<figure class="formulas">
<figcaption>Part of the thesis is new closed-form counts of every configuration of an <i>N</i>-spin chain with <i>s</i> up-canted bonds and <i>m</i> mismatch bonds, found with generating functions:</figcaption>
${FORMULAS.map((f) => `<div class="formula"><p>${f.when[0].toUpperCase()}${f.when.slice(1)}:</p><math display="block">${f.math}</math></div>`).join("")}
<p class="formula-note">The drawing at the top of this page uses them: its caption counts the configurations in each sector it draws.</p>
</figure>`;

// ---- sections --------------------------------------------------------------------------------------------------

function section(id, title, intro, body) {
    return `<section class="sec" id="${id}" aria-labelledby="${id}-h">
<h2 id="${id}-h">${esc(title)}</h2>
<div class="sec-body">${intro ? `<div class="intro">${paras(intro)}</div>` : ""}${body}</div></section>`;
}

function about(profile, photo) {
    return `<section class="about" aria-label="About me">
${photo ? `<figure class="portrait"><img src="${esc(photo.src)}" alt="${esc(photo.alt)}" width="1600" height="1261" loading="eager"><figcaption>${esc(photo.alt)}</figcaption></figure>` : ""}
<div class="bio">${paras(profile.bio)}${profile.now ? `<p class="now">${esc(profile.now)}</p>` : ""}</div></section>`;
}

function work(interest, positions, education, skills, certifications) {
    const when = (r) => [r.started, r.finished || "now"].filter(Boolean).join(" to ");
    const list = positions.length ? `<ol class="timeline">${positions.map(({ payload: p }) => `<li><span class="when">${esc(when(p))}</span>
<div><h3>${esc(p.title)}<span class="at">, ${esc(p.company)}</span></h3>${p.location ? `<p class="where">${esc(p.location)}</p>` : ""}${p.description ? paras(p.description) : ""}</div></li>`).join("")}</ol>` : "";
    const edu = education.length ? `<h3 class="sub">Education</h3><ul class="plain">${education.map(({ payload: e }) => `<li>${esc([e.degree, e.school].filter(Boolean).join(", "))}${e.finished ? ` (${esc(year(e.finished))})` : ""}</li>`).join("")}</ul>` : "";
    // Skills by category (in the order work/edits.json gives them), each category a row of short names.
    const label = (name) => String(name).replace(/\s*\((Programming Language|Software)\)$/, "");
    const groups = new Map();
    for (const { payload: s } of [...skills].sort((a, b) => (a.payload.rank ?? 1e9) - (b.payload.rank ?? 1e9))) {
        const c = s.category ?? "Other";
        groups.set(c, [...(groups.get(c) ?? []), label(s.name)]);
    }
    const sk = skills.length ? `<h3 class="sub">Skills</h3><dl class="skills">${[...groups].map(([c, names]) =>
        `<div class="skill-row"><dt>${esc(c)}</dt><dd><ul>${names.map((n) => `<li>${esc(n)}</li>`).join("")}</ul></dd></div>`).join("")}</dl>` : "";
    const certs = certifications.length ? `<h3 class="sub">Certifications</h3><ul class="plain">${certifications.map(({ payload: c }) => `<li>${esc(c.name)}${c.authority ? `, ${esc(c.authority)}` : ""}</li>`).join("")}</ul>` : "";
    return section("work", interest?.title ?? "Work", interest?.blurb, list + edu + sk + certs);
}

function physics(papers) {
    return section("physics", "Physics", null, papers.map(({ id, payload: p }) => {
        const [lede, ...rest] = String(p.abstract ?? "").split(/(?<=\.)\s+(?=Our area of study)/);
        return `<article class="paper">
<p class="kind">My ${esc(p.kind === "masters-thesis" ? "master's thesis" : p.kind)}, ${esc(p.degree)}, ${esc(p.institution)}, ${esc(p.year)}${p.advisor ? `. Advised by ${esc(p.advisor)}` : ""}.</p>
<h3 class="paper-title">${esc(p.title)}</h3>
<div class="abstract">${paras(lede)}${rest.length ? `<details><summary>Read the rest of the abstract</summary>${paras(rest.join(" "))}</details>` : ""}</div>
${id === "masters-thesis" ? formulas() : ""}
${p.keywords?.length ? `<p class="keywords">Keywords: ${p.keywords.map(esc).join(", ")}</p>` : ""}
<p class="actions">${p.src ? `<a class="btn" href="${esc(p.src)}">Read the thesis (PDF)</a>` : ""}${p.url ? `<a href="${esc(p.url)}">eGrove record</a>` : ""}</p>
</article>`;
    }).join(""));
}

// The Code section: 12 repos at most. First my Fangorn work (the organization's repos, most of my commits first), then
// the Fredkin spin chain code from my thesis, then whatever else fits, most recently updated first.
const CODE_SLOTS = 12, FANGORN_SLOTS = 6;
export function pickRepos(repos) {
    const recent = (a, b) => String(b.payload.pushed).localeCompare(String(a.payload.pushed));
    const fangorn = repos.filter((r) => r.payload.owner === "fangorn-network")
        .sort((a, b) => (b.payload.my_commits ?? 0) - (a.payload.my_commits ?? 0)).slice(0, FANGORN_SLOTS);
    const fredkin = repos.filter((r) => !r.payload.owner && /^fredkin/i.test(r.payload.name)).sort(recent);
    const other = repos.filter((r) => !r.payload.owner && !/^fredkin/i.test(r.payload.name)).sort(recent)
        .slice(0, Math.max(0, CODE_SLOTS - fangorn.length - fredkin.length));
    return [["Fangorn", fangorn], ["Fredkin spin chain", fredkin], ["Other projects", other]].filter(([, list]) => list.length);
}

function code(interest, gh, repos) {
    const item = ({ id, payload: r }) => {
        const meta = [r.language, year(r.pushed), r.my_commits && `${r.my_commits} commits by me`].filter(Boolean).join(", ");
        return `<li id="${esc(id)}">
<a class="repo-name" href="${esc(r.url)}">${esc(r.name)}</a><span class="repo-meta">${esc(meta)}</span>
${r.description ? `<p>${esc(r.description)}</p>` : ""}</li>`;
    };
    return section("code", interest?.title ?? "Code", interest?.blurb, pickRepos(repos).map(([title, list]) =>
        `<h3 class="sub repo-group">${esc(title)}</h3><ul class="repos">${list.map(item).join("")}</ul>`).join("") +
        `${gh ? `<p class="more"><a href="${esc(gh.url)}">More on GitHub, as ${esc(gh.login)}</a>${repos.some((r) => r.payload.owner) ? `, and at <a href="https://github.com/fangorn-network">fangorn-network</a>` : ""}</p>` : ""}`);
}

function guitar(interest, guitars) {
    const SPEC = [["body", "Body"], ["pickups", "Pickups"], ["bridge", "Bridge"], ["controls", "Controls"], ["fretboard", "Fretboard"], ["scale", "Scale"], ["finish", "Finish"], ["year", "Year"]];
    return section("guitar", interest?.title ?? "Guitar", interest?.blurb, guitars.map(({ payload: g }) => `<article class="guitar">
${g.src ? `<img class="guitar-photo" src="${esc(g.src)}" alt="${esc(g.photo_alt ?? `${g.make} ${g.model}`)}" width="1205" height="1600" loading="lazy">` : ""}
<div><h3>${esc(g.make)} ${esc(g.model)}</h3><dl class="specs">${SPEC.filter(([k]) => g[k]).map(([k, label]) => `<dt>${label}</dt><dd>${esc(g[k])}</dd>`).join("")}</dl>
${g.notes ? paras(g.notes) : ""}</div></article>`).join(""));
}

const GROUPS = [["Creature", "Creatures"], ["Planeswalker", "Planeswalkers"], ["Instant", "Instants"], ["Sorcery", "Sorceries"], ["Artifact", "Artifacts"], ["Enchantment", "Enchantments"], ["Land", "Lands"]];
const typeLine = (c) => c.type ?? c.faces?.[0]?.type ?? "";
const groupOf = (c) => GROUPS.find(([t]) => typeLine(c).split("—")[0].includes(t))?.[1] ?? "Other";

function magic(interest, decks, cards) {
    return decks.map(({ id, payload: d }) => {
        const entries = d.cards.map((e) => ({ ...e, c: cards.get(e.card) })).filter((e) => e.c);
        const commander = entries.find((e) => e.commander);
        const groups = new Map();
        for (const e of entries.filter((e) => !e.commander)) {
            const g = groupOf(e.c);
            groups.set(g, [...(groups.get(g) ?? []), e]);
        }
        const order = [...GROUPS.map(([, g]) => g), "Other"].filter((g) => groups.has(g));
        const tile = (e) => `<li><button class="card" type="button" data-card="${esc(e.card)}" aria-label="${esc(e.c.name)}${e.qty > 1 ? `, ${e.qty} copies` : ""}">
<img src="${esc(e.c.images?.card ?? "")}" alt="" width="488" height="680" loading="lazy">${e.qty > 1 ? `<span class="qty">${e.qty}</span>` : ""}</button></li>`;
        const cmd = commander?.c;
        return `<section class="magic" id="magic" aria-labelledby="magic-h">
<div class="magic-inner">
<header class="magic-head">
<div>
${cmd?.images?.art ? `<figure class="cmd-art"><img src="${esc(cmd.images.art)}" alt="The art of ${esc(cmd.name)}" width="626" height="457"><figcaption>${esc(cmd.name)}, art by ${esc(cmd.artist)}. © Wizards of the Coast.</figcaption></figure>` : ""}
<div class="magic-copy"><h2 id="magic-h">${esc(interest?.title ?? "Magic: The Gathering")}</h2>${interest?.blurb ? paras(interest.blurb) : ""}
<p class="deck-line">The deck: <strong>${esc(d.title)}</strong>, ${esc(d.format)}, ${d.count} cards${d.notes ? `. ${esc(d.notes)}` : ""}</p></div>
</div>
${cmd ? `<figure class="cmd"><button class="card" type="button" data-card="${esc(commander.card)}" aria-label="${esc(cmd.name)}, the commander"><img src="${esc(cmd.images?.card ?? "")}" alt="" width="488" height="680"></button><figcaption>The commander</figcaption></figure>` : ""}
</header>
${order.map((g) => `<h3 class="group">${g}<span class="count">${groups.get(g).reduce((n, e) => n + e.qty, 0)}</span></h3><ul class="grid">${groups.get(g).map(tile).join("")}</ul>`).join("")}
<p class="hint">Select a card to read it.</p>
</div></section>`;
    }).join("");
}

function musicSection(music) {
    return `<section class="sec music" id="music" aria-labelledby="music-h">
<h2 id="music-h">Music</h2>
<div class="sec-body">
<p class="intro">Something lo-fi and chill is cued in the player at the bottom of the page. It comes from a catalog of
100,000 Audius tracks that my Fangorn app follows. Search it by mood, genre or moment and play anything you find.</p>
<form class="music-form" role="search" action="${APP}/search" method="get">
<label for="mq" class="visually-hidden">Search Audius tracks</label>
<input id="mq" name="q" type="search" placeholder="Try “rainy day piano” or “late night synthwave”" autocomplete="off">
<input type="hidden" name="type" value="${TRACK_TYPE}">
<button type="submit">Find music</button>
</form>
<p class="tries">Or try: <button type="button" data-mq="lo-fi chill beats">lo-fi</button> <button type="button" data-mq="peaceful acoustic guitar">acoustic guitar</button> <button type="button" data-mq="dark ambient for a necromancer">necromancer</button> <button type="button" data-mq="upbeat electronic for coding">coding</button></p>
<div class="music-results" aria-live="polite"></div>
</div></section>`;
}

/** The player bar, fixed to the bottom; app.js shows it and runs it. Audio and artwork stream from Audius. */
const icon = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${d}"/></svg>`;
export const ICONS = {
    play: icon("M8 5.5v13l11-6.5z"),
    pause: icon("M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"),
    prev: icon("M6 5h2v14H6zM9.5 12 19 5.5v13z"),
    next: icon("M16 5h2v14h-2zM14.5 12 5 5.5v13z"),
    volume: icon("M4 9.5h3.5L12 5.5v13l-4.5-4H4zM15 8.6a4.5 4.5 0 0 1 0 6.8l-1-1.1a3 3 0 0 0 0-4.6zM17.2 6.3a7.8 7.8 0 0 1 0 11.4l-1-1.1a6.3 6.3 0 0 0 0-9.2z"),
    muted: icon("M4 9.5h3.5L12 5.5v13l-4.5-4H4zM15.3 9.4l1.1-1.1 2.1 2.1 2.1-2.1 1.1 1.1-2.1 2.1 2.1 2.1-1.1 1.1-2.1-2.1-2.1 2.1-1.1-1.1 2.1-2.1z"),
    moon: icon("M14.5 3a8.5 8.5 0 1 0 6.5 13.9A7 7 0 0 1 14.5 3z"),
    sun: icon("M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM11 1h2v3h-2zM11 20h2v3h-2zM1 11h3v2H1zM20 11h3v2h-3zM4.2 5.6l1.4-1.4 2.1 2.1-1.4 1.4zM16.3 17.7l1.4-1.4 2.1 2.1-1.4 1.4zM4.2 18.4l2.1-2.1 1.4 1.4-2.1 2.1zM16.3 6.3l2.1-2.1 1.4 1.4-2.1 2.1z"),
};
const playerBar = () => `<div class="player" role="region" aria-label="Music player" hidden>
<div class="pl-now">
<img class="pl-art" alt="" width="48" height="48">
<div class="pl-meta"><a class="pl-title" href="#" target="_blank" rel="noopener"></a><span class="pl-artist"></span></div>
</div>
<div class="pl-center">
<div class="pl-controls">
<button type="button" class="pl-btn pl-prev" aria-label="Previous track">${ICONS.prev}</button>
<button type="button" class="pl-btn pl-play" aria-label="Play">${ICONS.play}</button>
<button type="button" class="pl-btn pl-next" aria-label="Next track">${ICONS.next}</button>
</div>
<div class="pl-scrub">
<span class="pl-time">0:00</span>
<input class="pl-seek" type="range" min="0" max="0" step="1" value="0" aria-label="Seek" aria-valuetext="0:00">
<span class="pl-dur">0:00</span>
</div>
</div>
<div class="pl-side">
<button type="button" class="pl-btn pl-mute" aria-label="Mute">${ICONS.volume}</button>
<input class="pl-volume" type="range" min="0" max="1" step="0.05" value="0.6" aria-label="Volume">
<a class="pl-find" href="#music">Change the music</a>
</div>
<audio preload="none"></audio>
</div>`;

// ---- about this site: how it's made, and how anyone can use the same repositories ---------------------------

const REPO_ABOUT = {
    profile: "My profile, interests, links and photo",
    papers: "My master's thesis, with the PDF",
    "mtg-decks": "My Magic deck and every card in it",
    "github-profile": "My GitHub profile and public projects",
    "work-history": "Jobs, education and skills",
    guitars: "The guitar I play",
};

function aboutSite(rows) {
    const count = (repo) => rows.filter((r) => r.repo === repo).length;
    const mine = Object.keys(REPO_ABOUT).filter((repo) => count(repo));
    const [audiusPublisher, audiusRepo] = AUDIUS_TRACKS.split("/");
    return `<section class="sec about-site" id="about-site" aria-labelledby="about-site-h">
<h2 id="about-site-h">About this site</h2>
<div class="sec-body">
<div class="intro">
<p>Everything on this page comes from data I keep on <a href="https://fangorn.network">Fangorn</a>, split into public
collections called repositories: one about me, one for my thesis, one for my Magic deck, and so on. When something
changes, like a new skill or a new guitar, I update its repository and the page is rebuilt from them. Each change is
signed by me and recorded on a public blockchain, so anyone can check that it came from me and hasn't been altered.</p>
<p>Because the repositories are public, they aren't tied to this site. Anyone can build something with them without
asking me, and I can do the same with theirs. The music player is an example: its 100,000 tracks come from a catalog of
Audius music that was published under a different account on Fangorn. My site simply follows their repository giving me access to all of their tracks.</p>
</div>
<figure class="diagram">
<a href="img/shared-repos.png" title="Open the diagram full size"><img src="img/shared-repos.png" width="1022" height="1087" loading="lazy" alt="A diagram of three websites drawing on one row of Fangorn data repositories: MTG Tournaments, MTG Cards, Coleman, Music, Guitars, Guitar Tabs and Bands. An MTG website uses MTG Tournaments, MTG Cards and Music. A music website uses Music, Guitars, Guitar Tabs and Bands. My website uses MTG Cards, Coleman, Music and Guitars. Several repositories feed more than one site."></a>
<figcaption>Three websites built from the same public repositories. A Magic site, a music site and mine each use the
ones that fit, and several are shared. The people running them don't need to know each other.</figcaption>
</figure>
<h3 class="sub">Use these repositories</h3>
<p class="about-lede">These are the repositories this page is built from. Each link opens its public page on Fangorn.</p>
<table class="repo-table">
<thead><tr><th scope="col">Repository</th><th scope="col">What's in it</th><th scope="col">Records</th></tr></thead>
<tbody>
${mine.map((repo) => `<tr><td><a href="${DATA_PAGE(repo)}">${esc(repo)}</a></td><td>${esc(REPO_ABOUT[repo])}</td><td>${count(repo)}</td></tr>`).join("\n")}
<tr><td><a href="https://sepolia.fangorn.network/#/data/baseSepolia/${audiusPublisher}/${audiusRepo}">${esc(audiusRepo)}</a></td><td>100,000 Audius tracks, published by someone else</td><td>100,000</td></tr>
</tbody>
</table>
<p>To build your own site with them, make a free account at <a href="https://fangorn.network">fangorn.network</a>,
create an app, and pick the repositories it should follow: yours, mine, or anyone else's. Your app makes them
searchable, and you can build pages on top of it, as I did here. You can also point an AI assistant at my app (see
"Ask my agent" below) and ask it questions about any of this.</p>
<p class="built-with">The page itself is a small static site. Card images come from Scryfall, music streams from
Audius, and the spin-chain drawings at the top run my thesis code right in your browser.</p>
</div>
</section>`;
}

// ---- page ------------------------------------------------------------------------------------------------------

function page(rows, music = []) {
    const of = (repo, type) => rows.filter((r) => r.repo === repo && r.type === type);
    const one = (repo, type) => of(repo, type)[0]?.payload;
    const profile = one("profile", "profile") ?? { name: "Coleman Irby" };
    const interests = new Map(of("profile", "interest").map((r) => [r.payload.repo, r.payload]));
    const links = of("profile", "link").map((r) => r.payload);
    const cards = new Map(of("mtg-decks", "card").map((r) => [r.id, r.payload]));
    const decks = of("mtg-decks", "deck");
    const ground = { s: 0, m: 0 }, chain = chainSvg(groundState(64));
    const cardData = Object.fromEntries([...cards].map(([id, c]) => [id, c]));
    const sections = [
        work(interests.get("work-history"), of("work-history", "position"), of("work-history", "education"), of("work-history", "skill"), of("work-history", "certification")),
        of("papers", "paper").length ? physics(of("papers", "paper")) : "",
        of("github-profile", "repo").length ? code(interests.get("github-profile"), one("github-profile", "profile"), of("github-profile", "repo")) : "",
        of("guitars", "guitar").length ? guitar(interests.get("guitars"), of("guitars", "guitar")) : "",
        music.length ? musicSection(music) : "",
    ].join("\n");
    const published = REPOS.filter((repo) => rows.some((r) => r.repo === repo));
    const desc = [profile.tagline, profile.location].filter(Boolean).join(", ");

    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(profile.name)}</title>
<meta name="description" content="${esc(desc)}">
<meta property="og:title" content="${esc(profile.name)}">
<meta property="og:description" content="${esc(desc)}">
<link rel="icon" href="favicon.svg" type="image/svg+xml">
<link rel="preload" href="fonts/stix-400.woff2" as="font" type="font/woff2" crossorigin>
<meta name="color-scheme" content="light dark">
<script>try { const t = localStorage.getItem("theme"); if (t === "dark" || t === "light") document.documentElement.dataset.theme = t; } catch {}</script>
<link rel="stylesheet" href="style.css">
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="hero">
<div class="hero-text">
<h1>${esc(profile.name)}</h1>
<p class="tagline">${esc(profile.tagline ?? "")}${profile.location ? `, in ${esc(profile.location)}` : ""}.</p>
</div>
<figure class="chain-fig">${chain}
<figcaption><span class="chain-caption">${describe(ground, 64)}</span></figcaption>
<div class="chain-controls" role="group" aria-label="Generate a spin chain" hidden>
<span class="gen-label">Generate</span>
<button type="button" data-kind="ground" aria-pressed="true">Ground state</button>
<button type="button" data-kind="ups" class="gen-ups" aria-pressed="false">Unmatched up spins</button>
<button type="button" data-kind="downs" class="gen-downs" aria-pressed="false">Unmatched down spins</button>
<span class="gen-note">with the algorithms from <a href="https://github.com/colemanirby/FredkinBondTracking">my thesis code</a></span>
</div>
</figure>
<nav class="toc" aria-label="Sections"><a href="#work">Work</a><a href="#physics">Physics</a><a href="#code">Code</a><a href="#guitar">Guitar</a>${music.length ? `<a href="#music">Music</a>` : ""}${decks.length ? `<a href="#magic">Magic</a>` : ""}<a href="#search">Search</a><a href="#about-site">About this site</a><button type="button" class="theme-toggle" hidden></button></nav>
</header>
<main id="main">
${about(profile, one("profile", "photo"))}
${sections}
${decks.length ? magic(interests.get("mtg-decks"), decks, cards) : ""}
<section class="sec search" id="search" aria-labelledby="search-h">
<h2 id="search-h">Search</h2>
<div class="sec-body">
<p class="intro">Everything on this page comes from data I publish on Fangorn. Search it in your own words.</p>
<form class="search-form" role="search" action="${APP}/search" method="get">
<label for="q" class="visually-hidden">Search my data</label>
<input id="q" name="q" type="search" placeholder="Try “zombies from the graveyard” or “Rust”" autocomplete="off">
<button type="submit">Search</button>
</form>
<p class="tries">Or try: <button type="button" data-q="return creatures from the graveyard">graveyard creatures</button> <button type="button" data-q="spin chain Monte Carlo">spin chains</button> <button type="button" data-q="Rust">Rust</button> <button type="button" data-q="humbucker pickups">pickups</button></p>
<div class="results" aria-live="polite"></div>
</div>
</section>
${aboutSite(rows)}
</main>
<footer class="foot">
<div class="foot-inner">
<div>
<h2>Elsewhere</h2>
<ul class="plain">${links.map((l) => `<li><a href="${esc(l.url)}">${esc(l.title)}</a></li>`).join("")}</ul>
</div>
<div>
<h2>Ask my agent</h2>
<p>Point any MCP client at my data and ask it questions:</p>
<p class="mcp"><code>${APP}/mcp</code> <button type="button" class="copy" data-copy="${APP}/mcp" hidden>Copy</button></p>
</div>
<div>
<h2>Where this comes from</h2>
<p>This page is built from repos I publish on <a href="https://fangorn.network">Fangorn</a>: ${published.map((r) => `<a href="${DATA_PAGE(r)}">${r}</a>`).join(", ")}.</p>
</div>
</div>
<div class="notices">
<p>Magic: The Gathering card text and images: unofficial Fan Content permitted under the Fan Content Policy. Not approved or endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC.</p>
<p>Card data from <a href="https://mtgjson.com">MTGJSON</a> (MIT License, © Zach Halpern). Card images are linked from <a href="https://scryfall.com">Scryfall</a>; neither is affiliated with or endorses this page.</p>
${music.length ? `<p>Music streams from <a href="https://audius.co">Audius</a> and belongs to its artists; track details come from the audius-tracks repo on Fangorn. Audius' <a href="https://audius.co/legal/api-terms">API Terms</a> and <a href="https://audius.co/legal/privacy-policy">Privacy Policy</a> apply to what you play.</p>` : ""}
</div>
</footer>
${music.length ? playerBar() : ""}
<dialog class="card-dialog" aria-labelledby="cd-name">
<div class="cd-inner">
<img class="cd-img" alt="" width="672" height="936">
<div class="cd-text">
<h2 id="cd-name"></h2>
<div class="cd-body"></div>
<p class="cd-actions"><button type="button" class="cd-flip" hidden>Turn over</button><button type="button" class="cd-close">Close</button></p>
</div></div>
</dialog>
<script>window.SITE = ${JSON.stringify({ app: APP, address: ADDRESS, cards: cardData, music, trackType: TRACK_TYPE, icons: ICONS }).replace(/</g, "\\u003c")};</script>
<script type="module" src="app.js"></script>
</body>
</html>
`;
}

async function main() {
    const preview = process.argv.includes("--preview");
    await rm(DIST, { recursive: true, force: true });
    await mkdir(`${DIST}files`, { recursive: true });
    await mkdir(`${DIST}fonts`, { recursive: true });
    const rows = preview ? await fromPreview() : await fromFangorn();
    const music = await landingTracks();
    if (!rows.some((r) => r.repo === "profile" && r.type === "profile")) throw new Error(preview ? "no profile in ingest/state/preview/: run `npm run profile -- --dry-run` in ingest/" : "no profile record on Fangorn yet: publish first, or build with --preview");
    await writeFile(`${DIST}index.html`, page(rows, music));
    await cp(here("./src/"), DIST, { recursive: true });
    const font = (w, s) => here(`./node_modules/@fontsource/stix-two-text/files/stix-two-text-latin-${w}-${s}.woff2`);
    for (const [w, s, name] of [[400, "normal", "stix-400"], [400, "italic", "stix-400i"], [600, "normal", "stix-600"]]) await copyFile(font(w, s), `${DIST}fonts/${name}.woff2`);
    await copyFile(here("./node_modules/@fontsource/stix-two-math/files/stix-two-math-latin-400-normal.woff2"), `${DIST}fonts/stix-math.woff2`);
    const counts = rows.reduce((m, r) => ({ ...m, [r.repo]: (m[r.repo] ?? 0) + 1 }), {});
    console.log(`site: built dist/ from ${preview ? "the ingest dry runs (preview)" : "Fangorn"}: ${JSON.stringify(counts)}, ${music.length} landing tracks`);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e.message); process.exit(1); });
