To: webapi@valvesoftware.com
Subject: Steam Web API: may I republish my own library data to a permanent public dataset?

Hello,

I'm building a personal "about me" website and want to check that a planned use of the Steam Web API fits the
Steam Web API Terms of Use before I go ahead.

What I'd retrieve
- Only my own account: [your Steam profile URL / SteamID64], via IPlayerService/GetOwnedGames with include_appinfo.
- Per game: appid, name, total playtime, playtime in the last two weeks, last-played time.
- About 4 calls a day.

Where it would go
- Besides my website, I'd like to publish those records to Fangorn (fangorn.network), a network for public datasets:
  signed records stored on IPFS and anchored on the Base blockchain.
- Once published, records there are public and readable by any person, app or AI agent, not only through my website.
- Each time my playtime changes, a new version of that game's record would be published.
- If access ends or you ask, I can delete it: remove the records from the dataset, and unpin every stored version from
  the storage we control (only hashes are on chain). I can't recall copies that third parties made while it was
  public.
- Images would be links to Steam's CDN (header.jpg) and store pages, not copies.

My questions
1. Is this use permitted under the current Terms (Section 2's "to end users for their personal use via your
   Application", and Section 11's deletion of all copies of Steam Data on termination)?
2. If not, would Valve grant permission for it, or for a reduced version, e.g. only appid and name with no playtime?
3. Is there a newer version of the Terms than the July 2010 one at steamcommunity.com/dev/apiterms, or a copy of the
   "Steam Web API Network Branding Requirements" it mentions?

I won't publish any of this data to Fangorn until I hear back.

Thank you,
[your name]
