// colemanirby.com: the spin chain generators, the card viewer, live search over the coleman app, copy buttons.
// The page works without this file; it only adds the interactive parts. A module: chain.js is shared with build.js.
import { generate, chainSvg, describe } from "./chain.js";

const { app, address, cards, music = [], trackType, icons = {} } = window.SITE;
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// ---- the Fredkin chain: the Generate buttons run my thesis generators -------------------------------------------

const fig = $(".chain-fig");
if (fig) {
    const size = () => 2 * Math.max(8, Math.min(32, Math.round(fig.clientWidth / 36))); // spins, to fit the width
    const buttons = [...fig.querySelectorAll("[data-kind]")];
    const draw = (kind) => {
        const { steps, sector } = generate(kind, size());
        $(".chain", fig).outerHTML = chainSvg(steps);
        $(".chain-caption", fig).innerHTML = describe(sector, steps.length);
        $(".chain-path", fig).classList.add("drawn");
        buttons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.kind === kind)));
    };
    draw("ground"); // a ground state, sized to fit
    $(".chain-controls", fig).hidden = false;
    buttons.forEach((b) => b.addEventListener("click", () => draw(b.dataset.kind)));
}

// ---- light and dark: the system's setting until the visitor picks, then theirs (remembered in this browser) --------

const toggle = $(".theme-toggle");
if (toggle) {
    const system = matchMedia("(prefers-color-scheme: dark)");
    const current = () => document.documentElement.dataset.theme ?? (system.matches ? "dark" : "light");
    const label = () => {
        const dark = current() === "dark";
        toggle.innerHTML = `${dark ? icons.sun : icons.moon}<span>${dark ? "Light mode" : "Dark mode"}</span>`;
    };
    toggle.addEventListener("click", () => {
        const next = current() === "dark" ? "light" : "dark";
        document.documentElement.dataset.theme = next;
        try { localStorage.setItem("theme", next); } catch { /* private mode: just this visit */ }
        label();
    });
    system.addEventListener("change", label);
    toggle.hidden = false;
    label();
}

// ---- the card viewer -------------------------------------------------------------------------------------------

const dialog = $(".card-dialog");
const mana = (cost) => !cost ? "" : `<span class="mana">${[...cost.matchAll(/\{([^}]+)\}/g)].map(([, s]) => `<i class="m m-${/^[WUBRGC]$/.test(s) ? s.toLowerCase() : "n"}">${esc(s.replace("/", ""))}</i>`).join("")}</span>`;
const rules = (t) => esc(t).split("\n").map((l) => `<p>${l.replace(/(\{[^}]+\})+/g, (m) => mana(m))}</p>`).join("");
const faceHtml = (f) => `<p class="cd-type">${esc(f.type)}${mana(f.mana_cost)}</p>${f.text ? `<div class="cd-rules">${rules(f.text)}</div>` : ""}${f.power != null ? `<p class="cd-pt">${esc(f.power)}/${esc(f.toughness)}</p>` : ""}${f.loyalty != null ? `<p class="cd-pt">Loyalty ${esc(f.loyalty)}</p>` : ""}`;

function openCard(id) {
    const c = cards[id];
    if (!c) return;
    let back = false;
    const img = $(".cd-img", dialog), flip = $(".cd-flip", dialog);
    const show = () => {
        const im = back ? c.images?.back : c.images;
        img.src = im?.large ?? im?.card ?? "";
        img.alt = back ? `The back of ${c.name}` : c.name;
        const faces = c.faces ?? [c];
        $("#cd-name", dialog).textContent = c.name;
        $(".cd-body", dialog).innerHTML = (c.faces ? faces.map((f) => `<h3>${esc(f.name)}</h3>${faceHtml(f)}`).join("") : faceHtml(c)) +
            `<p class="cd-credit">Illustrated by ${esc(c.artist ?? "an unknown artist")}${c.set ? `. ${esc(c.set)} #${esc(c.number)}` : ""}. © Wizards of the Coast.</p>`;
        flip.textContent = back ? "Turn to the front" : "Turn over";
    };
    flip.hidden = !c.images?.back;
    flip.onclick = () => { back = !back; show(); };
    show();
    dialog.showModal();
}

document.addEventListener("click", (e) => {
    const card = e.target.closest("[data-card]");
    if (card) openCard(card.dataset.card);
});
$(".cd-close", dialog)?.addEventListener("click", () => dialog.close());
dialog?.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); }); // the backdrop

// ---- search, live over the coleman app -------------------------------------------------------------------------

const KIND = { card: "Magic card", deck: "Magic deck", repo: "Code", profile: "About", interest: "Interest", link: "Link", photo: "Photo",
    paper: "Thesis", guitar: "Guitar", position: "Work", education: "Education", skill: "Skill", certification: "Certification" };
const titleOf = (r) => {
    const p = r.payload ?? {};
    if (r.type === "guitar") return `${p.make} ${p.model}`;
    if (r.type === "position") return `${p.title}, ${p.company}`;
    if (r.type === "education") return p.school;
    if (r.type === "photo") return p.alt;
    return p.name ?? p.title ?? r.id;
};
const hrefOf = (r) => ({ card: null, repo: `#${r.id}`, paper: "#physics", guitar: "#guitar", deck: "#magic", position: "#work", education: "#work", skill: "#work", certification: "#work" })[r.type] ?? "#main";

const form = $(".search-form"), input = $("#q"), out = $(".results");
let seq = 0;
async function search(q) {
    const mine = ++seq;
    if (!q.trim()) { out.innerHTML = ""; return; }
    out.innerHTML = `<p class="status">Searching…</p>`;
    try {
        // The app follows audius-tracks too: ask for plenty, keep only my own records (music has its own search).
        const res = await fetch(`${app}/search?q=${encodeURIComponent(q)}&k=50`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const hits = (await res.json()).filter((r) => r.publisher?.toLowerCase() === address && r.repo !== "coleman").slice(0, 12);
        if (mine !== seq) return;
        out.innerHTML = hits.length
            ? `<ol class="hits">${hits.map((r) => `<li>${r.type === "card" && cards[r.id] ? `<button type="button" class="hit" data-card="${esc(r.id)}">` : `<a class="hit" href="${hrefOf(r)}">`}<span class="hit-kind">${esc(KIND[r.type] ?? r.type)}</span><span class="hit-title">${esc(titleOf(r))}</span>${r.type === "card" && cards[r.id] ? "</button>" : "</a>"}</li>`).join("")}</ol>`
            : `<p class="status">Nothing here matches “${esc(q)}”. Try a card name, a programming language, or a word from the thesis.</p>`;
    } catch {
        if (mine === seq) out.innerHTML = `<p class="status">Search didn't answer: Fangorn's app is unreachable right now. The rest of this page still works.</p>`;
    }
}
form?.addEventListener("submit", (e) => { e.preventDefault(); search(input.value); });
document.querySelectorAll("[data-q]").forEach((b) => b.addEventListener("click", () => { input.value = b.dataset.q; search(b.dataset.q); }));

// ---- music: the player bar and the catalog search ------------------------------------------------------------
// Audio streams from Audius' API (its stream route redirects to the node that holds the file) and artwork from a
// content node, straight into the visitor's browser: nothing is downloaded or kept (Audius' API terms: session
// caching only). app_name is how Audius attributes API calls.

const AUDIUS = "https://api.audius.co", CONTENT = "https://creatornode.audius.co", APP_NAME = "colemanirby";
const streamOf = (t) => `${AUDIUS}/v1/tracks/${t.id}/stream?app_name=${APP_NAME}`;
const artOf = (t, size = 150) => (t.art ? `${CONTENT}/content/${t.art}/${size}x${size}.jpg` : "");
const minutes = (sec) => (sec ? `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, "0")}` : "");
const shuffled = (a) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const trackOf = (p) => ({
    // Another publisher's records: only a numeric id, an audius.co link and a plain artwork id get through.
    id: /^\d+$/.test(String(p.audius_id)) ? Number(p.audius_id) : null,
    title: String(p.title ?? ""), artist: String(p.artist ?? ""), genre: p.genre, mood: p.mood, duration: Number(p.duration) || 0,
    url: /^https:\/\/audius\.co\//.test(p.url ?? "") ? p.url : "https://audius.co/",
    art: /^[A-Za-z0-9]+$/.test(p.artwork_cid ?? "") ? p.artwork_cid : "",
});

const bar = $(".player");
const player = bar && (() => {
    const audio = $("audio", bar), playBtn = $(".pl-play", bar), title = $(".pl-title", bar), artist = $(".pl-artist", bar), art = $(".pl-art", bar);
    const seek = $(".pl-seek", bar), time = $(".pl-time", bar), dur = $(".pl-dur", bar), mute = $(".pl-mute", bar), vol = $(".pl-volume", bar);
    let queue = [], at = 0, failures = 0, dragging = false;
    // Older Audius tracks (Qm… files) come from a node that ignores byte ranges, so the browser can't seek them while
    // streaming. Seeking one loads the whole file into this tab once (Audius' terms allow session caching) and plays
    // from there; it's let go when the track changes.
    let whole = null, fetching = null; // whole: { id, url }; fetching: { id, ctl, target }

    const show = (t) => {
        title.textContent = t.title;
        title.href = t.url;
        artist.textContent = t.artist;
        art.src = artOf(t);
        art.alt = `Artwork for ${t.title}`;
        if ("mediaSession" in navigator)
            navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist, album: "Audius", artwork: t.art ? [{ src: artOf(t, 480), sizes: "480x480", type: "image/jpeg" }] : [] });
        length(t.duration);
        position(0);
    };
    // The scrubber: its range is the track's length (the audio's once it knows, the record's until then).
    const length = (sec) => {
        if (!Number.isFinite(sec) || sec <= 0) return;
        seek.max = String(Math.round(sec));
        dur.textContent = minutes(sec) || "0:00";
    };
    const position = (sec) => {
        const max = Number(seek.max) || 0;
        seek.value = String(Math.min(sec, max));
        time.textContent = minutes(sec) || "0:00";
        seek.style.setProperty("--p", `${max ? (Math.min(sec, max) / max) * 100 : 0}%`);
        seek.setAttribute("aria-valuetext", `${minutes(sec) || "0:00"} of ${minutes(max) || "0:00"}`);
    };
    const release = () => {
        fetching?.ctl.abort();
        fetching = null;
        if (whole) URL.revokeObjectURL(whole.url);
        whole = null;
    };
    const load = (i) => { release(); at = (i + queue.length) % queue.length; show(queue[at]); audio.src = streamOf(queue[at]); };
    const canSeek = (sec) => {
        if (whole?.id === queue[at]?.id) return true;
        for (let i = 0; i < audio.seekable.length; i++) if (sec >= audio.seekable.start(i) && sec <= audio.seekable.end(i) && audio.seekable.end(i) > 0) return true;
        return false;
    };
    const jump = (sec) => (canSeek(sec) ? (audio.currentTime = sec) : loadWhole(sec));
    async function loadWhole(target) {
        const t = queue[at];
        if (fetching?.id === t.id) { fetching.target = target; return; }
        const ctl = new AbortController();
        fetching = { id: t.id, ctl, target };
        try {
            const res = await fetch(streamOf(t), { signal: ctl.signal });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const total = Number(res.headers.get("content-length")) || 0, reader = res.body.getReader(), chunks = [];
            let got = 0;
            for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                chunks.push(value);
                got += value.length;
                if (total) time.textContent = `${Math.floor((got / total) * 100)}%`;
            }
            if (queue[at]?.id !== t.id) return;
            const wasPlaying = !audio.paused, url = URL.createObjectURL(new Blob(chunks, { type: "audio/mpeg" }));
            whole = { id: t.id, url };
            const goTo = fetching.target;
            fetching = null;
            audio.addEventListener("loadedmetadata", () => { audio.currentTime = goTo; position(goTo); if (wasPlaying) play(); }, { once: true });
            audio.src = url;
        } catch (e) {
            if (e.name === "AbortError") return;
            fetching = null;
            artist.textContent = `${t.artist} (this track can't skip ahead right now)`;
            position(audio.currentTime);
        }
    }
    const play = () => audio.play().catch((e) => { if (e.name !== "AbortError") bar.classList.add("cued"); });
    const api = {
        /** Play `tracks` from index i (a search's results, or the landing playlist). */
        start(tracks, i = 0) { queue = tracks; failures = 0; load(i); play(); },
        next() { load(at + 1); play(); },
        /** Back to the start of this track, or to the one before if it's only just begun. */
        prev() { if (audio.currentTime > 3) audio.currentTime = 0; else { load(at - 1); play(); } },
        toggle() { audio.paused ? play() : audio.pause(); },
        current: () => queue[at],
    };
    const label = () => {
        const playing = !audio.paused;
        playBtn.innerHTML = playing ? icons.pause : icons.play;
        playBtn.setAttribute("aria-label", playing ? "Pause" : "Play");
        if (playing) bar.classList.remove("cued");
        document.querySelectorAll(".mr-play").forEach((b) => b.setAttribute("aria-pressed", String(playing && b.dataset.id === String(queue[at]?.id))));
    };
    audio.addEventListener("play", label);
    audio.addEventListener("pause", label);
    audio.addEventListener("playing", () => (failures = 0));
    audio.addEventListener("ended", () => api.next());
    audio.addEventListener("durationchange", () => length(audio.duration));
    audio.addEventListener("timeupdate", () => { if (!dragging && !fetching) position(audio.currentTime); });
    // ~1% of tracks are gated or withdrawn: skip them, but stop if the whole queue fails (Audius unreachable).
    audio.addEventListener("error", () => { if (++failures < queue.length) api.next(); else { bar.classList.add("cued"); artist.textContent = "Audius isn't answering right now."; } });

    // Dragging shows where you'd land; letting go (or a key press) jumps there.
    seek.addEventListener("input", () => { dragging = true; position(Number(seek.value)); });
    seek.addEventListener("change", () => { dragging = false; jump(Number(seek.value)); });

    playBtn.addEventListener("click", () => api.toggle());
    $(".pl-next", bar).addEventListener("click", () => api.next());
    $(".pl-prev", bar).addEventListener("click", () => api.prev());
    const volume = () => {
        const silent = audio.muted || audio.volume === 0;
        mute.innerHTML = silent ? icons.muted : icons.volume;
        mute.setAttribute("aria-label", silent ? "Unmute" : "Mute");
        vol.style.setProperty("--p", `${(audio.muted ? 0 : audio.volume) * 100}%`);
    };
    audio.volume = Number(vol.value);
    vol.addEventListener("input", () => { audio.volume = Number(vol.value); audio.muted = audio.volume === 0; });
    mute.addEventListener("click", () => { audio.muted = !audio.muted; if (!audio.muted && audio.volume === 0) vol.value = String((audio.volume = 0.6)); });
    audio.addEventListener("volumechange", volume);
    volume();
    if ("mediaSession" in navigator) {
        navigator.mediaSession.setActionHandler("play", play);
        navigator.mediaSession.setActionHandler("pause", () => audio.pause());
        navigator.mediaSession.setActionHandler("nexttrack", () => api.next());
        navigator.mediaSession.setActionHandler("previoustrack", () => api.prev());
        try { navigator.mediaSession.setActionHandler("seekto", (d) => jump(d.seekTime)); } catch { /* not every browser */ }
    }
    return api;
})();

if (player && music.length) {
    bar.hidden = false;
    document.body.classList.add("has-player");
    // Lo-fi when someone lands. Browsers only allow sound after the visitor interacts with the page, so this usually
    // can't start by itself: then the track waits, cued, with the play button lit.
    player.start([music[0], ...shuffled(music.slice(1))]); // the first is always miamiSong's "Lofi Chill Mix Set"
}

const mform = $(".music-form"), minput = $("#mq"), mout = $(".music-results");
let mseq = 0, found = [];
async function findMusic(q) {
    const mine = ++mseq;
    if (!q.trim()) { mout.innerHTML = ""; return; }
    mout.innerHTML = `<p class="status">Searching the catalog…</p>`;
    try {
        const res = await fetch(`${app}/search?q=${encodeURIComponent(q)}&type=${encodeURIComponent(trackType)}&k=20`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const hits = (await res.json()).filter((r) => r.type === trackType);
        if (mine !== mseq) return;
        found = hits.map((r) => trackOf(r.payload)).filter((t) => t.id);
        mout.innerHTML = found.length
            ? `<ol class="mr">${found.map((t, i) => `<li>
<img src="${esc(artOf(t))}" alt="" width="48" height="48" loading="lazy">
<div class="mr-meta"><a class="mr-title" href="${esc(t.url)}" target="_blank" rel="noopener">${esc(t.title)}</a><span class="mr-sub">${esc(t.artist)}${t.genre ? `, ${esc(t.genre)}` : ""}${t.mood ? `, ${esc(t.mood.toLowerCase())}` : ""}${t.duration ? `, ${minutes(t.duration)}` : ""}</span></div>
<button type="button" class="mr-play" data-i="${i}" data-id="${esc(t.id)}" aria-pressed="false" aria-label="Play ${esc(t.title)} by ${esc(t.artist)}">Play</button></li>`).join("")}</ol>`
            : `<p class="status">No tracks match “${esc(q)}”. Try a mood, a genre or a moment, like “sunday morning coffee”.</p>`;
    } catch {
        if (mine === mseq) mout.innerHTML = `<p class="status">The music search didn't answer: my Fangorn app is unreachable right now. Whatever's playing keeps playing.</p>`;
    }
}
mform?.addEventListener("submit", (e) => { e.preventDefault(); findMusic(minput.value); });
document.querySelectorAll("[data-mq]").forEach((b) => b.addEventListener("click", () => { minput.value = b.dataset.mq; findMusic(b.dataset.mq); }));
mout?.addEventListener("click", (e) => {
    const b = e.target.closest(".mr-play");
    if (!b || !player) return;
    if (b.getAttribute("aria-pressed") === "true") player.toggle();
    else player.start(found, Number(b.dataset.i));
});

// ---- copy ------------------------------------------------------------------------------------------------------

document.querySelectorAll(".copy").forEach((b) => {
    b.hidden = !navigator.clipboard;
    b.addEventListener("click", async () => {
        await navigator.clipboard.writeText(b.dataset.copy);
        b.textContent = "Copied";
        setTimeout(() => (b.textContent = "Copy"), 2000);
    });
});
