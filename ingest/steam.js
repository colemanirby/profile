// Every game in a Steam library → the steam-games repo, one record per game (id app-<appid>), with playtime and when
// it was last played. Only games that changed since the last run are published.
//   STEAM_API_KEY=… STEAM_ID64=7656… node steam.js --dry-run
//   STEAM_API_KEY=… STEAM_ID64=7656… FANGORN_TOKEN=fgn_g_… node steam.js
//
// STEAM_API_KEY: https://steamcommunity.com/dev/apikey. STEAM_ID64: the 17-digit id in your profile URL (or resolve a
// vanity name with ISteamUser/ResolveVanityURL). The profile's "Game details" must be Public, or the list comes back empty.
import { publishChanged, flags } from "./lib/publish.js";

export function toRecord(g) {
    return {
        id: `app-${g.appid}`,
        type: "game",
        payload: {
            appid: g.appid,
            name: g.name,
            playtime_min: g.playtime_forever ?? 0,
            ...(g.playtime_2weeks && { playtime_2weeks_min: g.playtime_2weeks }),
            ...(g.rtime_last_played && { last_played: new Date(g.rtime_last_played * 1000).toISOString() }),
            header: `https://cdn.cloudflare.steamstatic.com/steam/apps/${g.appid}/header.jpg`,
            store: `https://store.steampowered.com/app/${g.appid}`,
        },
    };
}

async function main() {
    const { STEAM_API_KEY: key, STEAM_ID64: steamid } = process.env;
    if (!key || !/^\d{17}$/.test(steamid ?? "")) throw new Error("set STEAM_API_KEY and STEAM_ID64 (17 digits)");
    const url = new URL("https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/");
    url.search = new URLSearchParams({ key, steamid, include_appinfo: "1", include_played_free_games: "1", format: "json" });
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Steam: HTTP ${res.status}`);
    const games = (await res.json()).response?.games;
    if (!games?.length) throw new Error("Steam returned no games: is the profile's Game details setting Public?");
    // Held to --dry-run: publishing Steam Web API data into a permanent public repo is outside what Steam's API terms
    // license (PLAN.md, "Steam API terms"). Don't remove this until that's resolved.
    await publishChanged({ repo: "steam-games", records: games.map(toRecord), ...flags(), dryRun: true });
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e.message); process.exit(1); });
