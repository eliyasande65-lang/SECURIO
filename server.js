const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = Number(process.env.PORT || 3000);
const PUBLIC = path.join(__dirname, "public");
const DATA_DIR = path.join(__dirname, "data");
const DB_FILE = path.join(DATA_DIR, "sekurio.json");
fs.mkdirSync(DATA_DIR, { recursive: true });

function initialData() {
  return { users: [], resources: [], purchases: [] };
}

function readDb() {
  try {
    return JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
  } catch {
    const db = initialData();
    fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
    return db;
  }
}

function writeDb(db) {
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  return { salt, hash: crypto.scryptSync(password, salt, 64).toString("hex") };
}

function verifyPassword(password, stored) {
  if (!stored || !stored.salt || !stored.hash) return false;
  const actual = crypto.scryptSync(password, stored.salt, 64);
  const expected = Buffer.from(stored.hash, "hex");
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

function json(res, status, body) {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store"
  });
  res.end(JSON.stringify(body));
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", chunk => {
      raw += chunk;
      if (raw.length > 5 * 1024 * 1024) {
        reject(new Error("Request too large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      try { resolve(raw ? JSON.parse(raw) : {}); }
      catch { reject(new Error("Invalid JSON")); }
    });
  });
}

function sessionId(req) {
  const match = (req.headers.cookie || "").match(/(?:^|;\s*)sekurio_session=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

function setSession(res, id) {
  res.setHeader("Set-Cookie", `sekurio_session=${encodeURIComponent(id)}; HttpOnly; Path=/; SameSite=Lax`);
}

function clearSession(res) {
  res.setHeader("Set-Cookie", "sekurio_session=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax");
}

function currentUser(req) {
  const db = readDb();
  const id = sessionId(req);
  return { db, user: id ? db.users.find(user => user.id === id) : null };
}

function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    name: user.name,
    username: user.username,
    bio: user.bio,
    freeUploads: user.freeUploads,
    mpesaPhone: user.mpesaPhone,
    createdAt: user.createdAt
  };
}

function requireUser(req, res) {
  const auth = currentUser(req);
  if (!auth.user) {
    json(res, 401, { error: "Please sign in." });
    return null;
  }
  return auth;
}

function sendFile(res, filePath) {
  fs.stat(filePath, (error, stats) => {
    if (error || !stats.isFile()) {
      fs.readFile(path.join(PUBLIC, "index.html"), (readError, content) => {
        if (readError) { res.writeHead(404); res.end("Not found"); return; }
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(content);
      });
      return;
    }
    const types = {
      ".html": "text/html; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".js": "application/javascript; charset=utf-8",
      ".svg": "image/svg+xml",
      ".json": "application/json"
    };
    res.writeHead(200, { "Content-Type": types[path.extname(filePath)] || "application/octet-stream" });
    fs.createReadStream(filePath).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const route = url.pathname;

  try {
    if (route === "/api/register" && req.method === "POST") {
      const body = await parseBody(req);
      const name = String(body.name || "").trim();
      const username = String(body.username || "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      if (!name || !username || !email || password.length < 8) {
        json(res, 400, { error: "Enter a name, username, email, and password of at least 8 characters." });
        return;
      }
      const db = readDb();
      if (db.users.some(user => user.username === username || user.email === email)) {
        json(res, 409, { error: "That username or email is already registered." });
        return;
      }
      const user = {
        id: crypto.randomUUID(), name, username, email, bio: "", mpesaPhone: "",
        freeUploads: 0, password: hashPassword(password), createdAt: new Date().toISOString()
      };
      db.users.push(user);
      writeDb(db);
      setSession(res, user.id);
      json(res, 201, { user: publicUser(user) });
      return;
    }

    if (route === "/api/login" && req.method === "POST") {
      const body = await parseBody(req);
      const login = String(body.login || "").trim().toLowerCase();
      const db = readDb();
      const user = db.users.find(entry => entry.email === login || entry.username === login);
      if (!user || !verifyPassword(String(body.password || ""), user.password)) {
        json(res, 401, { error: "Invalid login credentials." });
        return;
      }
      setSession(res, user.id);
      json(res, 200, { user: publicUser(user) });
      return;
    }

    if (route === "/api/logout" && req.method === "POST") {
      clearSession(res);
      json(res, 200, { ok: true });
      return;
    }

    if (route === "/api/me") {
      const { user } = currentUser(req);
      json(res, 200, { user: publicUser(user) });
      return;
    }

    if (route === "/api/resources" && req.method === "GET") {
      const db = readDb();
      const search = String(url.searchParams.get("q") || "").toLowerCase();
      const category = String(url.searchParams.get("category") || "all");
      let resources = db.resources.filter(resource => resource.status === "active");
      if (category !== "all") resources = resources.filter(resource => resource.category === category);
      if (search) {
        resources = resources.filter(resource =>
          `${resource.title} ${resource.description} ${resource.tags.join(" ")}`.toLowerCase().includes(search)
        );
      }
      resources.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      json(res, 200, {
        resources: resources.map(resource => {
          const { content, ...publicResource } = resource;
          return {
            ...publicResource,
            uploader: publicUser(db.users.find(user => user.id === resource.userId))
          };
        })
      });
      return;
    }

    if (route === "/api/resources" && req.method === "POST") {
      const auth = requireUser(req, res);
      if (!auth) return;
      const body = await parseBody(req);
      const title = String(body.title || "").trim();
      const description = String(body.description || "").trim();
      const content = String(body.content || "").trim();
      const category = String(body.category || "General").trim();
      const tags = String(body.tags || "").split(",").map(tag => tag.trim()).filter(Boolean).slice(0, 8);
      const price = Number(body.price || 0);
      if (!title || !description || !content) {
        json(res, 400, { error: "Title, description, and resource content are required." });
        return;
      }
      if (auth.user.freeUploads < 5 && price > 0) {
        json(res, 403, { error: `Upload ${5 - auth.user.freeUploads} more free resource(s) before listing paid content.` });
        return;
      }
      if (!auth.user.mpesaPhone && price > 0) {
        json(res, 400, { error: "Add your M-Pesa phone number to your profile before selling." });
        return;
      }
      const isFree = price === 0;
      if (price < 0) { json(res, 400, { error: "Price cannot be negative." }); return; }
      const resource = {
        id: crypto.randomUUID(), userId: auth.user.id, title, description, content,
        category, tags, price: isFree ? 0 : price, status: "active",
        downloads: 0, createdAt: new Date().toISOString()
      };
      auth.db.resources.push(resource);
      if (isFree) auth.user.freeUploads += 1;
      writeDb(auth.db);
      json(res, 201, { resource });
      return;
    }

    if (/^\/api\/resources\/[^/]+$/.test(route) && req.method === "GET") {
      const id = route.split("/").pop();
      const db = readDb();
      const resource = db.resources.find(entry => entry.id === id && entry.status === "active");
      if (!resource) { json(res, 404, { error: "Resource not found." }); return; }
      const { content, ...publicResource } = resource;
      json(res, 200, {
        resource: { ...publicResource, uploader: publicUser(db.users.find(user => user.id === resource.userId)) }
      });
      return;
    }

    if (route === "/api/profile" && req.method === "PUT") {
      const auth = requireUser(req, res);
      if (!auth) return;
      const body = await parseBody(req);
      auth.user.name = String(body.name || auth.user.name).trim().slice(0, 80);
      auth.user.bio = String(body.bio || "").trim().slice(0, 300);
      auth.user.mpesaPhone = String(body.mpesaPhone || "").trim().replace(/\D/g, "").slice(0, 15);
      writeDb(auth.db);
      json(res, 200, { user: publicUser(auth.user) });
      return;
    }

    if (route === "/api/purchase" && req.method === "POST") {
      const auth = requireUser(req, res);
      if (!auth) return;
      const body = await parseBody(req);
      const resource = auth.db.resources.find(entry => entry.id === body.resourceId && entry.status === "active");
      if (!resource) { json(res, 404, { error: "Resource not found." }); return; }
      if (resource.price === 0) {
        resource.downloads += 1;
        writeDb(auth.db);
        json(res, 200, { content: resource.content, free: true });
        return;
      }
      const uploader = auth.db.users.find(user => user.id === resource.userId);
      const purchase = {
        id: crypto.randomUUID(), resourceId: resource.id, buyerId: auth.user.id,
        sellerId: resource.userId, amount: resource.price,
        mpesaPhone: uploader ? uploader.mpesaPhone : "", status: "pending",
        createdAt: new Date().toISOString()
      };
      auth.db.purchases.push(purchase);
      resource.downloads += 1;
      writeDb(auth.db);
      json(res, 201, { purchase, instruction: `Send KES ${resource.price} via M-Pesa to ${purchase.mpesaPhone}.` });
      return;
    }

    if (route === "/api/dashboard") {
      const auth = requireUser(req, res);
      if (!auth) return;
      const resources = auth.db.resources.filter(resource => resource.userId === auth.user.id);
      const purchases = auth.db.purchases.filter(purchase =>
        purchase.buyerId === auth.user.id || purchase.sellerId === auth.user.id
      );
      json(res, 200, { resources, purchases });
      return;
    }

    let requested = path.normalize(route === "/" ? "/index.html" : route).replace(/^[/\\]+/, "");
    if (requested.startsWith("..")) { json(res, 403, { error: "Forbidden" }); return; }
    sendFile(res, path.join(PUBLIC, requested));
  } catch (error) {
    json(res, 400, { error: error.message || "Bad request" });
  }
});

server.listen(PORT, () => console.log(`SEKURIO running at http://localhost:${PORT}`));
