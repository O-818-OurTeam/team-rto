// Local test server: runs the real apps-script/Code.gs against an in-memory "Google Sheet"
// and serves index.html, so the whole app can be tried without any Google setup.
//
//   node dev/server.js            -> http://localhost:8080
//   node dev/server.js 3000       -> other port
//
// Data is saved to dev/data.json (git-ignored). Delete that file to start fresh.
// Members come from apps-script/Seed.gs, questions from Questions.gs (fall back to the *.example.gs files).
const fs = require("fs"), vm = require("vm"), http = require("http"), path = require("path"), crypto = require("crypto"), os = require("os");
const ROOT = path.join(__dirname, ".."), PORT = +process.argv[2] || 8080, DATA = path.join(__dirname, "data.json");

/* ---------- fake SpreadsheetApp ---------- */
class Range {
  constructor(sh, r, c, nr, nc) { Object.assign(this, { sh, r, c, nr, nc }); }
  setNumberFormat() { return this; }
  setFontWeight() { return this; }
  setValues(v) {
    for (let i = 0; i < this.nr; i++) {
      const row = this.sh.rows[this.r - 1 + i] || (this.sh.rows[this.r - 1 + i] = []);
      for (let j = 0; j < this.nc; j++) row[this.c - 1 + j] = String(v[i][j]);
    }
    return this;
  }
  getDisplayValues() {
    const out = [];
    for (let i = 0; i < this.nr; i++) {
      const row = this.sh.rows[this.r - 1 + i] || [];
      out.push(Array.from({ length: this.nc }, (_, j) => row[this.c - 1 + j] == null ? "" : row[this.c - 1 + j]));
    }
    return out;
  }
}
class Sheet {
  constructor(name, rows) { this.name = name; this.rows = rows || []; this.maxRows = Math.max(1000, this.rows.length); }
  getRange(r, c, nr = 1, nc = 1) { if (r < 1 || r + nr - 1 > this.maxRows) throw new Error("Range is outside the sheet"); return new Range(this, r, c, nr, nc); }
  getLastRow() { let n = this.rows.length; while (n > 0 && !(this.rows[n - 1] || []).some(x => x !== "" && x != null)) n--; return n; }
  getMaxRows() { return this.maxRows; }
  insertRowsAfter(_, n) { this.maxRows += n; }
  setFrozenRows() {}
  deleteRow(r) { this.rows.splice(r - 1, 1); }
}
const saved = fs.existsSync(DATA) ? JSON.parse(fs.readFileSync(DATA, "utf8")) : null;
const sheets = {};
if (saved) for (const [k, rows] of Object.entries(saved.sheets)) sheets[k] = new Sheet(k, rows);
const props = (saved && saved.props) || {};
const book = {
  getSheetByName: n => sheets[n] || null,
  insertSheet: n => (sheets[n] = new Sheet(n)),
  deleteSheet: s => delete sheets[s.name],
  getSheets: () => Object.values(sheets)
};
const persist = () => fs.writeFileSync(DATA, JSON.stringify({ sheets: Object.fromEntries(Object.entries(sheets).map(([k, v]) => [k, v.rows])), props }));

/* ---------- other Apps Script services ---------- */
function formatDate(d, tz, f) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(d).map(x => [x.type, x.value]));
  return f.replace("yyyy", p.year).replace("MM", p.month).replace("dd", p.day).replace("HH", p.hour).replace("mm", p.minute);
}
const CACHE_STORE = new Map(); // stands in for Apps Script's CacheService
const ctx = vm.createContext({
  SpreadsheetApp: { getActiveSpreadsheet: () => book },
  Utilities: {
    formatDate,
    getUuid: () => crypto.randomUUID(),
    computeDigest: (_a, s) => [...crypto.createHash("sha256").update(s, "utf8").digest()].map(b => (b > 127 ? b - 256 : b)),
    DigestAlgorithm: { SHA_256: "SHA_256" }, Charset: { UTF_8: "UTF_8" }
  },
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = v; } }) },
  CacheService: { getScriptCache: () => ({
    get: k => (CACHE_STORE.has(k) ? CACHE_STORE.get(k) : null),
    getAll: ks => Object.fromEntries(ks.filter(k => CACHE_STORE.has(k)).map(k => [k, CACHE_STORE.get(k)])),
    put: (k, v) => CACHE_STORE.set(k, String(v)),
    putAll: o => { for (const [k, v] of Object.entries(o)) { if (String(v).length > 100000) throw new Error("Argument too large"); CACHE_STORE.set(k, String(v)); } },
    remove: k => CACHE_STORE.delete(k),
    removeAll: ks => ks.forEach(k => CACHE_STORE.delete(k))
  }) },
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  ContentService: { createTextOutput: s => ({ s, setMimeType(m) { this.m = m; return this; }, downloadAsFile(f) { this.f = f; return this; } }), MimeType: { JSON: "json", ICAL: "ical" } },
  Logger: { log: m => console.log("[setup]", m) }
});
const pickFile = (real, example) => fs.existsSync(path.join(ROOT, "apps-script", real)) ? real : example;
const seedFile = pickFile("Seed.gs", "Seed.example.gs"), questionFile = pickFile("Questions.gs", "Questions.example.gs");
for (const f of ["Code.gs", seedFile, questionFile]) vm.runInContext(fs.readFileSync(path.join(ROOT, "apps-script", f), "utf8"), ctx, { filename: f });
if (!saved) sheets.Sheet1 = new Sheet("Sheet1");
vm.runInContext("setup()", ctx); // safe to re-run: adds new tabs/columns, never duplicates members
persist();
const doPost = vm.runInContext("doPost", ctx);
const doGet = vm.runInContext("doGet", ctx);

/* ---------- http ---------- */
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml" };
http.createServer((req, res) => {
  if (req.method === "POST" && req.url === "/api") {
    let body = "";
    req.on("data", c => (body += c));
    req.on("end", () => {
      const out = doPost({ postData: { contents: body } }).s;
      persist();
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(out);
    });
    return;
  }
  if (req.method === "GET" && req.url.startsWith("/api?")) { // hands-free links and the calendar file
    const out = doGet({ parameter: Object.fromEntries(new URL(req.url, "http://x").searchParams) });
    persist();
    const h = { "Content-Type": out.m === "ical" ? "text/calendar; charset=utf-8" : "text/plain; charset=utf-8" };
    if (out.f) h["Content-Disposition"] = "attachment; filename=" + out.f;
    res.writeHead(200, h);
    res.end(out.s);
    return;
  }
  let f = decodeURIComponent(req.url.split("?")[0]);
  if (f === "/") f = "/index.html";
  const p = path.join(ROOT, f);
  if (!p.startsWith(ROOT) || p.includes(path.sep + "apps-script" + path.sep) || p.includes(path.sep + "dev" + path.sep) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) {
    res.writeHead(404); res.end("Not found"); return;
  }
  let content = fs.readFileSync(p);
  if (f === "/index.html") content = content.toString().replace(/const API_URL = ".*?";/, 'const API_URL = "/api";'); // point the page at this server
  res.writeHead(200, { "Content-Type": TYPES[path.extname(p)] || "application/octet-stream", "Cache-Control": "no-store" });
  res.end(content);
}).listen(PORT, "0.0.0.0", () => {
  console.log(`Team RTO test server (members from ${seedFile}, data in dev/data.json)`);
  console.log(`  On this PC:     http://localhost:${PORT}`);
  for (const list of Object.values(os.networkInterfaces()))
    for (const a of list || []) if (a.family === "IPv4" && !a.internal) console.log(`  Phone, same Wi-Fi: http://${a.address}:${PORT}`);
  console.log("Stop with Ctrl+C. Delete dev/data.json to start fresh.");
});
