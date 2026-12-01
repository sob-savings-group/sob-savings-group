/* A tab that was opened before an update offers "Update now". OFFLINE: the built site is served from disk and the "newer index" is faked. */
require("./_nav");
const http = require("http"), fs = require("fs"), path = require("path"), cp = require("child_process");
let chromium; try { ({ chromium } = require("playwright")); } catch (e) { ({ chromium } = require(process.env.PW_PATH || "/home/claude/.npm-global/lib/node_modules/@playwright/mcp/node_modules/playwright")); }
const root = path.join(__dirname, "..");
cp.execSync("node build/make-site.js", { cwd: root, stdio: "ignore" }); const site = path.join(root, "dist/site");
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".webmanifest": "application/json" }; let newer = false;
const srv = http.createServer((q, r) => { const u = decodeURIComponent(q.url.split("?")[0]), f = path.join(site, u === "/" ? "index.html" : u); if (!f.startsWith(site) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end("no"); }
  let body = fs.readFileSync(f); if (newer && u.endsWith("index.html") && /cb=/.test(q.url)) body = Buffer.from(String(body).replace(/app\.bundle\.js\?v=[\w-]+/, "app.bundle.js?v=NEWER-VERSION")); r.writeHead(200, { "Content-Type": mime[path.extname(f)] || "text/plain" }); r.end(body); });
let fails = 0; const ok = (c, m) => { console.log((c ? "  ok  " : "FAIL  ") + m); if (!c) { fails++; process.exitCode = 1; } };
(async () => { await new Promise((r) => srv.listen(0, r)); const base = "http://localhost:" + srv.address().port;
  const b = await chromium.launch({ executablePath: process.env.CHROME || "/opt/pw-browsers/chromium", args: ["--no-sandbox"] }); const pg = await (await b.newContext({ viewport: { width: 400, height: 800 } })).newPage(); const errs = []; pg.on("pageerror", (e) => errs.push(e.message));
  await pg.goto(base + "/index.html"); await pg.waitForTimeout(800);
  await pg.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))); await pg.waitForTimeout(600); ok((await pg.locator("#update-bar").count()) === 0, "no banner while the page is the newest version");
  newer = true; await pg.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))); await pg.waitForSelector("#update-bar", { timeout: 5000 }); ok(/newer version/i.test(await pg.locator("#update-bar").innerText()), "an old tab is offered the update");
  ok(await pg.locator("#update-now").count() === 1, "with an Update now button"); ok(errs.length === 0, "no page errors " + errs.join("|")); await b.close(); srv.close(); console.log(fails ? fails + " FAILED" : "update banner e2e passed"); })();
