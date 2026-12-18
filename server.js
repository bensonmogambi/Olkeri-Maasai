// Olkeri Maasai Crafts: shop + admin server. No packages to install; needs Node 18+.
// Run:  node server.js     Shop: http://localhost:3000     Admin: http://localhost:3000/admin
"use strict";
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const ROOT = __dirname;
const DATA = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, "data");
const UPLOADS = path.join(DATA, "uploads");
const PRODUCTS = path.join(DATA, "products.json");
const ADMIN = path.join(DATA, "admin.json");
const PORT = Number(process.env.PORT) || 3000;
// Only this computer can connect unless HOST is set (for example HOST=0.0.0.0 on a web host).
const HOST = process.env.HOST || "127.0.0.1";
const SESSION_MS = 12 * 60 * 60 * 1000;
const MAX_IMAGE = 8 * 1024 * 1024;

fs.mkdirSync(UPLOADS, { recursive: true });

const CATEGORIES = ["bracelet", "beads", "wear", "shuka", "sandal", "fimbo", "home"];
const TYPES = { ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".gif": "image/gif" };

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// ---------- storage ----------
function writeJson(file, value) {
  const tmp = file + ".tmp"; // write then rename, so a crash cannot leave half a file
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file);
}
const readJson = (file, fallback) => fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : fallback;

const loadProducts = () => readJson(PRODUCTS, []);
const visible = list => list.filter(p => p.available !== false);
// A public copy of the visible products, so index.html also works when opened without this server.
const CATALOG = path.join(DATA, "catalog.js");
const writeCatalog = list => fs.writeFileSync(CATALOG, "window.CATALOG=" + JSON.stringify(visible(list)) + ";\n");
const saveProducts = list => { writeJson(PRODUCTS, list); writeCatalog(list); };

// ---------- password and sessions ----------
const hash = (password, salt) => crypto.scryptSync(password, salt, 64);
const sessions = new Map(); // token -> expiry time
let failures = [];

function setPassword(password) {
  if (typeof password !== "string" || password.length < 8 || password.length > 200)
    throw new HttpError(400, "Use a password of at least 8 characters.");
  const salt = crypto.randomBytes(16).toString("hex");
  writeJson(ADMIN, { salt, hash: hash(password, salt).toString("hex") });
}
function checkPassword(password) {
  const a = readJson(ADMIN, null);
  if (!a || typeof password !== "string" || password.length > 200) return false;
  return crypto.timingSafeEqual(hash(password, a.salt), Buffer.from(a.hash, "hex"));
}
function tokenOf(req) {
  const m = /(?:^|;\s*)sid=([a-f0-9]{64})/.exec(req.headers.cookie || "");
  return m && m[1];
}
function isAdmin(req) {
  const t = tokenOf(req), exp = t && sessions.get(t);
  if (!exp) return false;
  if (exp < Date.now()) { sessions.delete(t); return false; }
  return true;
}
function startSession(req, res) {
  for (const [t, exp] of sessions) if (exp < Date.now()) sessions.delete(t);
  const token = crypto.randomBytes(32).toString("hex");
  sessions.set(token, Date.now() + SESSION_MS);
  const secure = req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
  res.setHeader("Set-Cookie", `sid=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}${secure}`);
}
// The first password may only be chosen from this computer, never over the internet.
const isLocal = req => !req.headers["x-forwarded-for"] && !req.headers.forwarded &&
  /^(::1|127\.|::ffff:127\.)/.test(req.socket.remoteAddress || "") &&
  /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host || "");

// ---------- requests ----------
async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new HttpError(413, "That file is too large (maximum 8 MB).");
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}
async function readJsonBody(req) {
  if (!/^application\/json\b/.test(req.headers["content-type"] || "")) throw new HttpError(415, "Expected JSON.");
  let v;
  try { v = JSON.parse((await readBody(req, 100_000)).toString("utf8")); } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(400, "Invalid JSON.");
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new HttpError(400, "Invalid request.");
  return v;
}
function json(res, status, value) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(value));
}

function cleanImage(v) {
  const img = String(v ?? "");
  if (img && !(/^uploads\/[a-z0-9-]+\.(jpg|png|webp|gif)$/.test(img) && fs.existsSync(path.join(DATA, img))))
    throw new HttpError(400, "That image was not found. Please upload it again.");
  return img;
}
// Colours a customer can choose from (shukas only).
function cleanColors(v) {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > 20) throw new HttpError(400, "Add up to 20 colours.");
  const seen = new Set();
  return v.map(c => {
    const name = String(c?.name ?? "").trim(), hex = String(c?.hex ?? "").toLowerCase();
    if (!name || name.length > 40) throw new HttpError(400, "Give every colour a name (up to 40 characters).");
    if (seen.has(name.toLowerCase())) throw new HttpError(400, `The colour "${name}" is listed twice.`);
    seen.add(name.toLowerCase());
    if (!/^#[0-9a-f]{6}$/.test(hex)) throw new HttpError(400, `Pick a colour for "${name}".`);
    return { name, hex, img: cleanImage(c.img), ...(c.out === true ? { out: true } : {}) };
  });
}
// How many are left: 0 is sold out, null means the owner does not count this product.
function cleanStock(v) {
  if (v === undefined || v === null) return null;
  if (!Number.isInteger(v) || v < 0 || v > 100_000) throw new HttpError(400, "Enter the quantity in stock as a whole number, or leave it empty.");
  return v;
}
// Only these fields can be changed through the admin page.
function cleanProduct(b) {
  const name = String(b.name ?? "").trim(), desc = String(b.desc ?? "").trim(), kes = Number(b.kes);
  if (!name || name.length > 120) throw new HttpError(400, "Enter a product name (up to 120 characters).");
  if (!desc || desc.length > 2000) throw new HttpError(400, "Enter a description (up to 2,000 characters).");
  if (!Number.isInteger(kes) || kes < 1 || kes > 10_000_000) throw new HttpError(400, "Enter the price as a whole number of shillings.");
  if (!CATEGORIES.includes(b.cat)) throw new HttpError(400, "Choose a category.");
  const img = cleanImage(b.img);
  const colors = b.cat === "shuka" ? cleanColors(b.colors) : [];
  const who = b.cat === "sandal" && ["men", "women"].includes(b.who) ? b.who : ""; // "" means both
  return { name, desc, kes, cat: b.cat, who, colors, stock: cleanStock(b.stock), img, fav: b.fav === true, available: b.available !== false };
}
function imageType(b) {
  if (b.length > 12) {
    if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return ".jpg";
    if (b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return ".png";
    if (b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") return ".webp";
    if (/^GIF8[79]a$/.test(b.toString("latin1", 0, 6))) return ".gif";
  }
  throw new HttpError(400, "Please upload a JPG, PNG, WebP or GIF image.");
}
const imagesOf = p => [p.img, ...(p.colors || []).map(c => c.img)].filter(Boolean);
function removeUnusedImages(old, list) {
  const used = new Set(list.flatMap(imagesOf));
  for (const img of imagesOf(old)) if (!used.has(img)) fs.rmSync(path.join(DATA, img), { force: true });
}

async function api(req, res, route) {
  const m = req.method;
  // Block changes sent from other websites.
  if (m !== "GET" && req.headers.origin) {
    let host; try { host = new URL(req.headers.origin).host; } catch { /* "null" origin */ }
    if (host !== req.headers.host) throw new HttpError(403, "Request refused.");
  }

  if (route === "/api/products" && m === "GET") {
    const all = loadProducts();
    return json(res, 200, isAdmin(req) && req.url.includes("all=1") ? all : visible(all));
  }
  if (route === "/api/session" && m === "GET")
    return json(res, 200, { admin: isAdmin(req), needsSetup: !fs.existsSync(ADMIN), canSetup: isLocal(req) });

  if (route === "/api/setup" && m === "POST") {
    if (!isLocal(req)) throw new HttpError(403, "Create the admin password on the computer running the shop.");
    const b = await readJsonBody(req);
    if (fs.existsSync(ADMIN)) throw new HttpError(409, "An admin password already exists.");
    setPassword(b.password);
    startSession(req, res);
    return json(res, 200, { ok: true });
  }
  if (route === "/api/login" && m === "POST") {
    const b = await readJsonBody(req);
    failures = failures.filter(t => t > Date.now() - 15 * 60 * 1000);
    if (failures.length >= 10) throw new HttpError(429, "Too many wrong passwords. Try again in 15 minutes.");
    if (!checkPassword(b.password)) { failures.push(Date.now()); throw new HttpError(401, "Wrong password."); }
    failures = [];
    startSession(req, res);
    return json(res, 200, { ok: true });
  }

  if (!isAdmin(req)) throw new HttpError(401, "Please log in.");

  if (route === "/api/logout" && m === "POST") {
    sessions.delete(tokenOf(req));
    res.setHeader("Set-Cookie", "sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0");
    return json(res, 200, { ok: true });
  }
  if (route === "/api/password" && m === "POST") {
    const b = await readJsonBody(req);
    if (!checkPassword(b.current)) throw new HttpError(400, "The current password is wrong.");
    setPassword(b.password);
    sessions.clear();
    startSession(req, res);
    return json(res, 200, { ok: true });
  }
  if (route === "/api/images" && m === "POST") {
    const data = await readBody(req, MAX_IMAGE);
    const name = crypto.randomUUID() + imageType(data);
    fs.writeFileSync(path.join(UPLOADS, name), data);
    return json(res, 201, { img: "uploads/" + name });
  }
  if (route === "/api/products" && m === "POST") {
    const p = { id: "p" + crypto.randomBytes(6).toString("hex"), ...cleanProduct(await readJsonBody(req)) };
    saveProducts([p, ...loadProducts()]);
    return json(res, 201, p);
  }
  // Quick stock changes: { sell: true } takes one off the count, { stock: n or null } sets it.
  const stock = /^\/api\/products\/([a-z0-9]+)\/stock$/.exec(route);
  if (stock && m === "POST") {
    const b = await readJsonBody(req);
    const list = loadProducts(), p = list.find(x => x.id === stock[1]);
    if (!p) throw new HttpError(404, "That product no longer exists.");
    if (b.sell === true) {
      if (!p.stock) throw new HttpError(409, p.stock === 0 ? "That product is already sold out." : "Set a quantity for this product first.");
      p.stock--;
    } else if (b.stock !== undefined) p.stock = cleanStock(b.stock);
    else throw new HttpError(400, "Invalid request.");
    saveProducts(list);
    return json(res, 200, p);
  }
  const one = /^\/api\/products\/([a-z0-9]+)$/.exec(route);
  if (one && (m === "PUT" || m === "DELETE")) {
    const next = m === "PUT" ? cleanProduct(await readJsonBody(req)) : null;
    const list = loadProducts(), i = list.findIndex(p => p.id === one[1]);
    if (i < 0) throw new HttpError(404, "That product no longer exists.");
    const old = list[i];
    if (next) {
      list[i] = { ...old, ...next };
      if (next.img !== old.img) delete list[i].credit; // the credit belonged to the old photo
      for (const c of next.colors) {
        const same = c.img && (old.colors || []).find(o => o.img === c.img);
        if (same && same.credit) c.credit = same.credit;
      }
    } else list.splice(i, 1);
    saveProducts(list);
    removeUnusedImages(old, list);
    return json(res, 200, next ? list[i] : { ok: true });
  }
  throw new HttpError(404, "Not found.");
}

// Only these files are public; the password file and product data file are never served.
const PAGES = { "/": "index.html", "/index.html": "index.html", "/admin": "admin.html", "/admin.html": "admin.html" };

const server = http.createServer(async (req, res) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "same-origin");
  try {
    const route = req.url.split("?")[0];
    if (route.startsWith("/api/")) return await api(req, res, route);
    if (req.method !== "GET" && req.method !== "HEAD") throw new HttpError(405, "Not allowed.");
    let file, type, cache = "no-cache";
    const up = /^\/data\/uploads\/([a-z0-9-]+(\.(?:jpg|png|webp|gif)))$/.exec(route);
    if (Object.hasOwn(PAGES, route)) { file = path.join(ROOT, PAGES[route]); type = "text/html; charset=utf-8"; }
    else if (route === "/data/catalog.js") { file = CATALOG; type = "text/javascript; charset=utf-8"; }
    else if (up) { file = path.join(UPLOADS, up[1]); type = TYPES[up[2]]; cache = "public, max-age=31536000, immutable"; }
    if (!file || !fs.existsSync(file)) throw new HttpError(404, "Not found.");
    const body = await fs.promises.readFile(file);
    res.writeHead(200, { "Content-Type": type, "Content-Length": body.length, "Cache-Control": cache });
    res.end(req.method === "HEAD" ? undefined : body);
  } catch (e) {
    if (!e.status) console.error(e);
    if (res.headersSent) return res.destroy();
    if (e.status === 413) res.setHeader("Connection", "close");
    json(res, e.status || 500, { error: e.status ? e.message : "Something went wrong on the server." });
  }
});

// "Start shop.bat" passes --open: show the admin page once the shop is ready.
function openAdmin() {
  if (process.argv.includes("--open") && process.platform === "win32")
    require("node:child_process").exec(`start "" http://localhost:${PORT}/admin`);
}
server.on("error", e => {
  if (e.code === "EADDRINUSE") openAdmin();
  console.error(e.code === "EADDRINUSE" ? `Port ${PORT} is already in use. The shop may already be running.` : e.message);
  process.exit(1);
});
server.listen(PORT, HOST, () => {
  writeCatalog(loadProducts());
  openAdmin();
  console.log(`Shop:  http://localhost:${PORT}`);
  console.log(`Admin: http://localhost:${PORT}/admin`);
});
