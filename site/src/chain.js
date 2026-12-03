// The hero's Fredkin spin chain, shared by build.js (the first drawing, in the HTML) and app.js (the Generate buttons).
//
// A chain of N = 2n spins is a walk: an up spin steps up, a down spin steps down. The edge spins are pinned, the first
// up and the last down. Its sector is (s, m), conserved by the Hamiltonian:
//   - ground state, s = m = 0: every up spin pairs with a down spin to its right (Dyck words), so the walk never
//     drops below the horizon and ends on it.
//   - s up-canted bonds: 2s unmatched up spins, so the walk ends at height 2s.
//   - m mismatch bonds: m unmatched down spins, so the walk dips below the horizon, its lowest point -m.
// s + m + w = n, with w ≥ 1 Dyck words (the pinned last spin can't be canted). (Irby 2025, sections 2.3 and 2.4.)

// ---- my generators, ported from my thesis code ----------------------------------------------------------------
// github.com/colemanirby/Fredkin (src/spin_chain.rs) and github.com/colemanirby/FredkinBondTracking
// (Simulations/Mismatches/spin_chain_mismatches.py). Chains are arrays of +1 (up) and -1 (down), N = 2n spins.

/** Fills [left, right) with Dyck words, one spin at a time: the next spin is up with probability
 *  (h+2)(L-i-h) / [2(h+1)(L-i)] (Eq. 10 of arXiv:1805.00532), L the interval's length, h the height so far. */
function dyckWords(chain, left, right, random) {
    const length = right - left;
    if (length === 0) return;
    chain[left] = 1;
    chain[right - 1] = -1;
    if (length === 2) return;
    let index = 1, height = 1;
    for (let i = left + 1; i < right; i++) {
        const up = ((height + 2) * (length - index - height)) / (2 * (height + 1) * (length - index));
        if (random() <= up) { chain[i] = 1; height++; } else { chain[i] = -1; height--; }
        index++;
    }
}

/** Selection sampling of 2s excited sites, alternating even and odd, so every gap between them holds whole Dyck
 *  words. Sites are numbered from offset, within N sites. */
function chooseSites(N, s, offset, random) {
    const sites = [];
    let even = 0, odd = 0, i = 0;
    while ((even !== s || odd !== s) && i < N) {
        if (i % 2 === 0) {
            if (random() <= (2 * (s - even)) / (N - 2 - i)) { sites.push(i + offset); i++; even++; } else i += 2;
        } else if (random() <= (2 * (s - odd)) / (N - 1 - i)) { sites.push(i + offset); i++; odd++; } else i += 2;
    }
    return sites;
}

/** The pinned edges, the excited sites set, Dyck words everywhere else: left of the first site, between sites, after
 *  the last. */
function around(N, sites, spinAt, random) {
    const chain = new Array(N).fill(0);
    chain[0] = 1;
    chain[N - 1] = -1;
    sites.forEach((site, k) => (chain[site] = spinAt(k)));
    if (sites[0] === 2) chain[1] = -1;
    else if (sites[0] > 0) dyckWords(chain, 0, sites[0], random);
    for (let k = 1; k < sites.length; k++) dyckWords(chain, sites[k - 1] + 1, sites[k], random);
    dyckWords(chain, sites.at(-1) + 1, N, random);
    return chain;
}

/** A ground state: Dyck words across the whole chain. */
export const groundState = (N, random = Math.random) => {
    const chain = new Array(N).fill(0);
    dyckWords(chain, 0, N, random);
    return chain;
};

/** s up-canted bonds: 2s unmatched up spins (spin_chain.rs, new_excited). */
export const unmatchedUps = (N, s, random = Math.random) => around(N, chooseSites(N, s, 0, random), () => 1, random);

/** m mismatch bonds: 2m sites from site 2 on, the first m unmatched down spins, the next m unmatched up spins
 *  (spin_chain_mismatches.py, create_chain with sector 0). */
export const unmatchedDowns = (N, m, random = Math.random) => around(N, chooseSites(N - 2, m, 2, random), (k) => (k < m ? -1 : 1), random);

/** What the Generate buttons draw: a ground state, or 1 to 3 bonds of unmatched up or down spins (fewer when the
 *  chain is too short for them: m mismatches need m ≤ n - 2, s canted bonds s ≤ n - 1). → { steps, sector } */
export function generate(kind, N, random = Math.random) {
    const n = N / 2, upTo = (max) => 1 + Math.floor(random() * Math.max(1, Math.min(3, max)));
    if (kind === "ups") { const s = upTo(n - 1); return { steps: unmatchedUps(N, s, random), sector: { s, m: 0 } }; }
    if (kind === "downs") { const m = upTo(n - 2); return { steps: unmatchedDowns(N, m, random), sector: { s: 0, m } }; }
    return { steps: groundState(N, random), sector: { s: 0, m: 0 } };
}

/** A chain's sector: s from where it ends (2s), m from how far below the horizon it goes. */
export function sectorOf(steps) {
    let h = 0, min = 0;
    for (const x of steps) min = Math.min(min, (h += x));
    return { s: h / 2, m: -min || 0 };
}

/** Which bond each spin belongs to: "dyck", "mismatch" or "cant". Unmatched downs all come before unmatched ups;
 *  the m downs pair with the first m unmatched ups (mismatch bonds), the 2s ups left over pair up as canted bonds. */
export function bonds(steps) {
    const kind = steps.map(() => "dyck"), open = [], downs = [];
    steps.forEach((x, i) => {
        if (x > 0) open.push(i);
        else if (open.length) open.pop();
        else downs.push(i);
    });
    downs.forEach((i) => (kind[i] = "mismatch"));
    open.forEach((i, k) => (kind[i] = k < downs.length ? "mismatch" : "cant"));
    return kind;
}

const binom = (n, k) => {
    if (k < 0 || k > n) return 0n;
    let r = 1n;
    for (let i = 0n; i < BigInt(k); i++) r = (r * (BigInt(n) - i)) / (i + 1n);
    return r;
};

/** How many configurations sector (s, m) of an N-spin chain has: the thesis's closed forms (Irby 2025, section 2.4),
 *    m = 0:  N^(0,s) = 2(s+1)/N · C(N, N/2 − s − 1)
 *    m > 0:  N^(m,s) = (2(s+m+1)+1)/(N−1) · C(N−1, N/2 − s − m − 2)
 *  Checked against a brute-force count of every chain for N ≤ 18. → BigInt */
export function count(N, s = 0, m = 0) {
    return m === 0
        ? (2n * BigInt(s + 1) * binom(N, N / 2 - s - 1)) / BigInt(N)
        : (BigInt(2 * (s + m + 1) + 1) * binom(N - 1, N / 2 - s - m - 2)) / BigInt(N - 1);
}

const SUP = { "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹" };
/** 1234 → "1,234"; past a million, "5.5 × 10¹⁶". */
export function formatCount(n) {
    const digits = n.toString();
    if (digits.length <= 7) return Number(n).toLocaleString("en-US");
    return `${digits[0]}.${digits[1]}\u00a0×\u00a010${[...String(digits.length - 1)].map((d) => SUP[d]).join("")}`;
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const plural = (k, one, many) => (k === 1 ? one : many);

/** The caption for a sector of an N-spin chain, its words colored like the spins they name. */
export function describe({ s, m }, N) {
    const of = N ? ` It's one of ${formatCount(count(N, s, m))} configurations in its sector.` : "";
    if (!s && !m) return `A ground state of the Fredkin spin chain, which my master's thesis studied: every up spin pairs with a down spin to its right, so the path never drops below the horizon.${of}`;
    const parts = [];
    if (s) parts.push(`<span class="k-cant">${2 * s} unmatched up spins</span> (${s} up-canted ${plural(s, "bond", "bonds")}) leave it ending ${2 * s} steps above the horizon`);
    if (m) parts.push(`<span class="k-mismatch">${m} unmatched down ${plural(m, "spin", "spins")}</span> (${m} mismatch ${plural(m, "bond", "bonds")}) take it ${m} ${plural(m, "step", "steps")} below`);
    return `An excited state of the Fredkin spin chain, which my master's thesis studied: ${parts.join(", and ")}.${of}`;
}

/** The chain as SVG: the path, the area between it and the horizon (tinted where it dips below), one arrow per spin. */
export function chainSvg(steps) {
    const W = 16, H = 9, n = steps.length, kind = bonds(steps);
    let h = 0, max = 0, min = 0;
    const heights = [0, ...steps.map((x) => ((h += x), (max = Math.max(max, h)), (min = Math.min(min, h)), h))];
    // A steady height, so redrawing doesn't move the page: room for ~2√N rows, more only for a rare tall walk.
    const rows = Math.max(max - min, Math.ceil(2 * Math.sqrt(n)));
    const y = (v) => H + (min + rows - v) * H, base = y(0), bottom = y(min);
    const line = heights.map((v, i) => `${i * W},${y(v)}`).join(" ");
    const area = `0,${base} ${line} ${n * W},${base}`;
    const up = steps.filter((x) => x > 0).length;
    const label = `A Fredkin spin chain of ${n} spins, ${up} up and ${n - up} down, drawn as a path that rises for each up spin and falls for each down spin. It ends ${h} steps above the horizon${min < 0 ? ` and dips ${-min} below it` : ""}.`;
    return `<svg class="chain" viewBox="0 0 ${n * W} ${bottom + 34}" role="img" aria-label="${esc(label)}">
<defs><path id="spin-up" d="M0 6V-6M-3.5 -2.5L0 -6L3.5 -2.5"/><path id="spin-down" d="M0 -6V6M-3.5 2.5L0 6L3.5 2.5"/>
<clipPath id="chain-above"><rect x="0" y="0" width="${n * W}" height="${base}"/></clipPath>
<clipPath id="chain-below"><rect x="0" y="${base}" width="${n * W}" height="${bottom - base + 1}"/></clipPath></defs>
<polygon class="chain-fill" points="${area}" clip-path="url(#chain-above)"/>
<polygon class="chain-fill-below" points="${area}" clip-path="url(#chain-below)"/>
<line class="chain-base" x1="0" y1="${base}" x2="${n * W}" y2="${base}"/>
<polyline class="chain-path" points="${line}" pathLength="1"/>
<g class="chain-spins">${steps.map((x, i) => `<use class="k-${kind[i]}" href="#spin-${x > 0 ? "up" : "down"}" x="${i * W + W / 2}" y="${bottom + 22}"/>`).join("")}</g></svg>`;
}
