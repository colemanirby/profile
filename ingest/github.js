// My GitHub profile and public repos → the github-profile repo: one "profile" record and one "repo" record per public,
// non-fork repo I own, and one per public repo I've committed to in each organization in GITHUB_ORGS (comma-separated).
//   GITHUB_USER=… node github.js --dry-run
//   GITHUB_USER=… FANGORN_TOKEN=fgn_g_… node github.js
//
// Through GitHub's REST API (its Terms §H allow it; not for spam or selling anyone's personal info). Unauthenticated
// that's 60 requests an hour; GITHUB_TOKEN (a fine-grained token with no permissions) raises it to 5,000. Only my own
// fields: no email, no collaborators or commit authors (other people's personal information).
import { publishChanged, flags } from "./lib/publish.js";

const headers = () => ({
    accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "personal-site-ingest/0.1",
    ...(process.env.GITHUB_TOKEN && { authorization: `Bearer ${process.env.GITHUB_TOKEN}` }),
});

async function get(url) {
    const res = await fetch(url, { headers: headers() });
    if (res.status === 403 || res.status === 429) throw new Error(`GitHub rate limit (resets ${new Date(Number(res.headers.get("x-ratelimit-reset")) * 1000).toISOString()}): set GITHUB_TOKEN or wait`);
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    return { body: await res.json(), next: res.headers.get("link")?.match(/<([^>]+)>;\s*rel="next"/)?.[1] };
}

export const profileRecord = (u) => ({
    id: "profile",
    type: "profile",
    payload: Object.fromEntries(Object.entries({
        login: u.login, name: u.name, bio: u.bio, company: u.company, blog: u.blog, location: u.location,
        url: u.html_url, avatar: u.avatar_url, public_repos: u.public_repos, followers: u.followers, since: u.created_at,
    }).filter(([, v]) => v != null && v !== "")),
});

/** A repo → its record. An organization's repo (`org`) gets the org in its id and payload, and my commit count there. */
export const repoRecord = (r, { org, myCommits } = {}) => ({
    id: org ? `repo-${org.toLowerCase()}-${r.name.toLowerCase()}` : `repo-${r.name.toLowerCase()}`,
    type: "repo",
    payload: Object.fromEntries(Object.entries({
        name: r.name, ...(org && { owner: org, my_commits: myCommits }), description: r.description, url: r.html_url, homepage: r.homepage, language: r.language,
        topics: r.topics?.length ? r.topics : null, stars: r.stargazers_count, license: r.license?.spdx_id,
        archived: r.archived || null, created: r.created_at, pushed: r.pushed_at,
    }).filter(([, v]) => v != null && v !== "")),
});

async function main() {
    const user = process.env.GITHUB_USER;
    if (!user) throw new Error("set GITHUB_USER");
    const { body: profile } = await get(`https://api.github.com/users/${encodeURIComponent(user)}`);
    const repos = [];
    for (let url = `https://api.github.com/users/${encodeURIComponent(user)}/repos?type=owner&per_page=100&sort=pushed`; url;) {
        const page = await get(url);
        repos.push(...page.body);
        url = page.next;
    }
    const mine = repos.filter((r) => !r.fork && !r.private);
    console.log(`github: ${user}, ${mine.length} public repos (${repos.length - mine.length} forks left out)`);
    const orgRecords = [];
    for (const org of (process.env.GITHUB_ORGS ?? "").split(",").map((o) => o.trim()).filter(Boolean)) orgRecords.push(...await orgRepos(org, user));
    await publishChanged({ repo: "github-profile", records: [profileRecord(profile), ...mine.map((r) => repoRecord(r)), ...orgRecords], ...flags() });
}

/** An organization's public repos that I've committed to, each with my commit count. Only my own count is kept from
 *  the contributor list: other contributors are other people's information. One request per repo, so a big org wants
 *  GITHUB_TOKEN (60 requests an hour without one). */
async function orgRepos(org, user) {
    const repos = [];
    for (let url = `https://api.github.com/orgs/${encodeURIComponent(org)}/repos?type=public&per_page=100&sort=pushed`; url;) {
        const page = await get(url);
        repos.push(...page.body);
        url = page.next;
    }
    const out = [];
    for (const r of repos.filter((r) => !r.fork && !r.private && !r.archived)) {
        const res = await fetch(`https://api.github.com/repos/${encodeURIComponent(org)}/${encodeURIComponent(r.name)}/contributors?per_page=100`, { headers: headers() });
        if (res.status === 204) continue; // empty repo
        if (res.status === 403 || res.status === 429) throw new Error(`GitHub rate limit while reading ${org}'s repos: set GITHUB_TOKEN or wait`);
        if (!res.ok) throw new Error(`${org}/${r.name} contributors: HTTP ${res.status}`);
        const me = (await res.json()).find((c) => c.login?.toLowerCase() === user.toLowerCase());
        if (me?.contributions) out.push(repoRecord(r, { org, myCommits: me.contributions }));
    }
    console.log(`github: ${org}, ${out.length} of ${repos.length} public repos with my commits`);
    return out;
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e.message); process.exit(1); });
