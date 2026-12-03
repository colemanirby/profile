import { test } from "node:test";
import assert from "node:assert/strict";
import { generate, groundState, unmatchedUps, unmatchedDowns, sectorOf, bonds, count, formatCount, describe } from "../src/chain.js";

// Every chain of N spins with the first up and the last down, sorted into sectors by (s, m): end height 2s, lowest -m.
function bruteForce(N) {
    const sectors = new Map();
    for (let mask = 0; mask < 1 << N; mask++) {
        if (!(mask & 1) || (mask >> (N - 1)) & 1) continue;
        let h = 0, min = 0;
        for (let i = 0; i < N; i++) min = Math.min(min, (h += (mask >> i) & 1 ? 1 : -1));
        if (h < 0) continue;
        const key = `${h / 2},${-min}`;
        sectors.set(key, (sectors.get(key) ?? 0) + 1);
    }
    return sectors;
}

test("the thesis's closed forms count every sector exactly (N up to 16)", () => {
    for (let N = 4; N <= 16; N += 2)
        for (const [key, n] of bruteForce(N)) {
            const [s, m] = key.split(",").map(Number);
            assert.equal(count(N, s, m), BigInt(n), `N=${N} s=${s} m=${m}`);
        }
    assert.equal(count(8), 14n); // Catalan(4)
});

test("my generators land in the sector asked for, edges pinned, bonds labeled (N 8 to 64)", () => {
    for (let N = 8; N <= 64; N += 2)
        for (let k = 1; k <= 3; k++)
            for (const [steps, want] of [[groundState(N), { s: 0, m: 0 }], [unmatchedUps(N, k), { s: k, m: 0 }], [unmatchedDowns(N, k), { s: 0, m: k }]]) {
                if (count(N, want.s, want.m) === 0n) continue; // an empty sector, e.g. 3 mismatches in 8 spins
                assert.deepEqual([steps.length, steps[0], steps.at(-1)], [N, 1, -1]);
                assert.deepEqual(sectorOf(steps), want, `N=${N} ${JSON.stringify(want)}`);
                const kinds = bonds(steps);
                assert.equal(kinds.filter((x) => x === "cant").length, 2 * want.s);
                assert.equal(kinds.filter((x) => x === "mismatch").length, 2 * want.m);
            }
});

test("the Generate buttons never ask for an empty sector, even on a short chain", () => {
    for (const N of [16, 64]) for (const kind of ["ground", "ups", "downs"]) for (let t = 0; t < 200; t++) {
        const { steps, sector } = generate(kind, N);
        assert.ok(count(N, sector.s, sector.m) > 0n);
        assert.deepEqual(sectorOf(steps), sector);
    }
});

test("counts read well in captions", () => {
    assert.equal(formatCount(637n), "637");
    assert.equal(formatCount(count(64)), "5.5\u00a0×\u00a010¹⁶");
    assert.match(describe({ s: 0, m: 0 }, 64), /one of 5\.5\u00a0×\u00a010¹⁶ configurations/);
});
