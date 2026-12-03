// A local server for dist/ (npm run preview). Cloudflare serves the real site.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, normalize } from "node:path";
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".jpg": "image/jpeg", ".pdf": "application/pdf", ".woff2": "font/woff2" };
const root = new URL("./dist/", import.meta.url).pathname;
const port = Number(process.env.PORT ?? 8787);
createServer(async (req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^(\.\.[/\\])+/, "");
    const file = root + (path.endsWith("/") ? `${path}index.html` : path);
    try { const body = await readFile(file); res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" }); res.end(body); }
    catch { res.writeHead(404, { "content-type": TYPES[".html"] }); res.end(await readFile(`${root}404.html`).catch(() => "Not found")); }
}).listen(port, "127.0.0.1", () => console.log(`site: http://localhost:${port}/`));
