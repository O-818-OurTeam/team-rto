/**
 * Team RTO – backend.
 * A Google Apps Script bound to a private Google Sheet. All permission checks run here,
 * so the public web page never sees phone numbers or PINs of other members.
 * Setup: see README.md.
 */

const TZ = "Africa/Cairo";
const SESSION_DAYS = 30;     // a phone stays signed in this long
const MAX_FAILS = 5;         // wrong PINs before a lockout
const LOCK_MINUTES = 15;
// The team's offices. VHUB-2 is the usual one; the others are used with a "work from another office" entry.
// VHUB-1 starts on VHUB-2's pin (same area); the lead can set its exact spot in Team -> Office rules.
const DEFAULT_OFFICES = [
  { id: "vhub2", name: "VHUB-2", lat: 30.082683, lng: 31.022748 },
  { id: "vhub1", name: "VHUB-1", lat: 30.082683, lng: 31.022748 },
  { id: "dallah", name: "Dallah", lat: 29.96197, lng: 31.247199 },
  { id: "zayyan", name: "Zayyan", lat: 31.211449, lng: 29.938866 }
];
const DEFAULTS_VERSION = "3"; // bump when the defaults below change, so existing sheets pick them up once
const DEFAULT_SETTINGS = { start: "10:30", end: "17:00", grace: "30", workdays: "1,3", quizDays: "1,3", // office + tech question on Mon & Wed
  geoOn: "1", geoRadius: "500", geoHome: "vhub2", offices: JSON.stringify(DEFAULT_OFFICES) };
const EX_TYPES = ["leave", "sick", "remote", "trip", "perm", "holiday", "office", "extra"];
const EX_SELF = ["leave", "perm", "sick", "remote", "office", "extra"]; // what members may add for themselves
// "extra" = a planned office day outside the usual office days (a visit, or just because). It's a bonus: never counted as absent.
const EXCUSED = ["leave", "sick", "remote", "trip", "holiday"]; // a missed office day with one of these isn't "absent"
const GEO_RADIUS = 500;      // default office circle, metres
const GEO_MAX_SLACK = 150;   // at most this much GPS inaccuracy is forgiven
const MOODS = ["coffee", "rocket", "zombie", "traffic"];
const AVATARS = ["🦊", "🐼", "🦁", "🐯", "🐸", "🐵", "🐧", "🦉", "🐙", "🦄", "🐝", "🐢", "🐳", "🦖", "🐱", "🐶", "🤖", "👾", "🧙", "🥷", "🦸", "🧑‍💻", "🍉", "🌵"];
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
// New columns are only ever added at the END of a table, so existing sheets keep working.
const TABLES = {
  Members: ["id", "name", "phone", "role", "pinHash", "salt", "fails", "lockUntil", "active", "birthday", "avatar", "autoKey"], // autoKey: secret for the hands-free check-in link
  Attendance: ["date", "memberId", "in", "out", "updatedBy", "updatedAt", "mood"],
  Exceptions: ["id", "memberId", "type", "from", "to", "note", "addedBy", "site"], // site: office id for "office" entries
  Sessions: ["tokenHash", "memberId", "expires"],
  Settings: ["key", "value"],
  Fives: ["date", "from", "to", "seen", "kind"], // kind: "" = high-five, "bday" = birthday wishes
  Questions: ["topic", "question", "a", "b", "c", "d", "answer", "explain", "discuss", "intro", "link"],
  Answers: ["date", "memberId", "choice", "correct"],
  Gifts: ["month", "memberId", "givenBy", "givenAt"],
  Rsvp: ["date", "memberId", "kind"], // who joins breakfast / coffee on the roof
  Guesses: ["date", "memberId", "guess"], // crowd guess: how many people come in on that office day
  Votes: ["date", "memberId", "place"] // breakfast poll: one vote per person per breakfast day
};
const RSVP_KINDS = ["breakfast", "coffee"];
// Breakfast poll: one shared list of places for the whole team (anyone can edit it), kept in Settings.
const DEFAULT_PLACES = ["Soury", "Yashmak", "Beano's", "Qedra", "Tabali", "Taei El Domiaty", "Shabrawy", "Primo's Pizza"];
// Quiz options are shown in a shuffled order (fixed per day) from this date on; earlier answers keep their letters.
const SHUFFLE_FROM = "2026-12-24";
const PLACES_MAX = 16, PLACE_NAME_MAX = 30;

/* ---------------- entry points ---------------- */

// GET with ?k=… is the hands-free link that a phone automation (iPhone Shortcuts, Android MacroDroid)
// opens on arriving at / leaving the office. It answers with one short line the phone can show.
function doGet(e) {
  const p = (e && e.parameter) || {};
  if (p.ics) return ContentService.createTextOutput(ics_(p.l === "ar" ? "ar" : "en", String(p.u || "")))
    .setMimeType(ContentService.MimeType.ICAL).downloadAsFile("team-rto-office-days.ics");
  if (!p.k) return ContentService.createTextOutput("Team RTO API is running.");
  const lang = p.l === "ar" ? "ar" : "en";
  let msg;
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    upgrade_();
    msg = autoText_(lang, autoPunch_(String(p.k), String(p.t || ""), p));
  } catch (err) {
    const m = String((err && err.message) || err);
    msg = m[0] === "@" ? autoText_(lang, m.slice(1).split("|")) : autoText_(lang, ["failed", m]);
  } finally {
    try { flushCache_(); } catch (x) { /* cache is only an optimisation */ }
    try { lock.releaseLock(); } catch (x) { /* not held */ }
  }
  return ContentService.createTextOutput(msg);
}

function doPost(e) {
  let out;
  const lock = LockService.getScriptLock();
  try {
    const req = JSON.parse((e && e.postData && e.postData.contents) || "{}");
    const fn = ACTIONS[req.action];
    if (!fn) throw err_("unknownAction");
    lock.waitLock(20000);
    upgrade_();
    out = Object.assign({ ok: true }, fn(req));
  } catch (err) {
    out = { ok: false, error: String((err && err.message) || err) };
  } finally {
    try { flushCache_(); } catch (x) { /* cache is only an optimisation */ }
    try { lock.releaseLock(); } catch (x) { /* not held */ }
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

/* ---------------- automatic one-time upgrade after a new version is deployed ----------------
 * Moves settings that are still at an OLD default to the new default (anything the lead changed is kept),
 * and writes the header row of every tab so new columns are labelled. Runs once per DEFAULTS_VERSION. */
const OLD_DEFAULTS = { grace: ["15"], quizDays: ["3"] };
function upgrade_() {
  const rows = readAll_("Settings"), ver = rows.filter(function (r) { return r.key === "defaultsVersion"; })[0];
  if (ver && ver.value === DEFAULTS_VERSION) return;
  rows.forEach(function (r) {
    if (OLD_DEFAULTS[r.key] && OLD_DEFAULTS[r.key].indexOf(r.value) >= 0) { r.value = DEFAULT_SETTINGS[r.key]; save_("Settings", r); }
  });
  Object.keys(TABLES).forEach(function (name) {
    try { sheet_(name).getRange(1, 1, 1, TABLES[name].length).setValues([TABLES[name]]).setFontWeight("bold"); } catch (e) { /* tab missing: setup() creates it */ }
  });
  setSetting_("defaultsVersion", DEFAULTS_VERSION);
}

/* ---------------- one-time setup: run from the editor ---------------- */

function setup() {
  clearCache_();
  const book = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(TABLES).forEach(function (name) {
    let s = book.getSheetByName(name);
    if (!s) s = book.insertSheet(name);
    const cols = TABLES[name];
    s.getRange(1, 1, s.getMaxRows(), cols.length).setNumberFormat("@"); // keep everything as plain text
    s.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight("bold");
    s.setFrozenRows(1);
  });
  const blank = book.getSheetByName("Sheet1");
  if (blank && blank.getLastRow() === 0) book.deleteSheet(blank);

  const have = {};
  readAll_("Settings").forEach(function (r) { have[r.key] = true; });
  Object.keys(DEFAULT_SETTINGS).forEach(function (k) {
    if (!have[k]) append_("Settings", { key: k, value: DEFAULT_SETTINGS[k] });
  });
  if (!have.since) append_("Settings", { key: "since", value: today_() }); // no absences before launch day

  const seed = typeof SEED !== "undefined" ? SEED : [];
  const members = readAll_("Members");
  let added = 0;
  seed.forEach(function (s) {
    const phone = normPhone_(s[1]);
    if (!phone || members.some(function (m) { return normPhone_(m.phone) === phone && m.active === "yes"; })) return;
    const m = { id: newId_(), name: String(s[0]).trim(), phone: phone, role: s[2] === "lead" ? "lead" : "member",
      pinHash: "", salt: "", fails: "0", lockUntil: "", active: "yes" };
    append_("Members", m);
    members.push(m);
    added++;
  });
  // Wednesday questions: seeded once from Questions.gs. After that, edit them in the "Questions" tab.
  let qAdded = 0;
  if (typeof QUESTIONS !== "undefined") {
    const existing = readAll_("Questions");
    if (!existing.length) {
      QUESTIONS.forEach(function (q) {
        append_("Questions", { topic: q[0], question: q[1], a: q[2], b: q[3], c: q[4], d: q[5], answer: q[6], explain: q[7], discuss: q[8], intro: q[9] || "", link: q[10] || "" });
        qAdded++;
      });
    } else {
      // older sheet without the intro/link columns: fill them in for matching questions
      existing.forEach(function (row) {
        const q = QUESTIONS.filter(function (x) { return x[1] === row.question; })[0];
        if (q && !row.intro && !row.link && (q[9] || q[10])) { row.intro = q[9] || ""; row.link = q[10] || ""; save_("Questions", row); }
      });
    }
  }
  pepper_();
  setSetting_("defaultsVersion", DEFAULTS_VERSION); // a fresh sheet already has the current defaults
  clearCache_();
  Logger.log("Setup done. Members added: " + added + ". Members in sheet: " + members.length + ". Questions added: " + qAdded + ".");
}

/* ---------------- API ---------------- */

const ACTIONS = {
  lookup: function (req) {
    const m = memberByPhone_(req.phone);
    return { name: m.name.split(" ")[0], hasPin: !!m.pinHash };
  },

  setPin: function (req) {
    const m = memberByPhone_(req.phone);
    if (m.pinHash) throw err_("pinExists");
    const pin = checkPin_(req.pin);
    m.salt = Utilities.getUuid();
    m.pinHash = hashPin_(pin, m.salt);
    m.fails = "0";
    m.lockUntil = "";
    save_("Members", m);
    return startSession_(m, req.day);
  },

  login: function (req) {
    const m = memberByPhone_(req.phone);
    if (!m.pinHash) throw err_("noPinYet");
    const now = Date.now(), until = Number(m.lockUntil) || 0;
    if (until > now) throw err_("lockedFor", Math.ceil((until - now) / 60000));
    if (hashPin_(String(req.pin || ""), m.salt) !== m.pinHash) {
      const fails = (Number(m.fails) || 0) + 1;
      let e;
      if (fails >= MAX_FAILS) {
        m.fails = "0";
        m.lockUntil = String(now + LOCK_MINUTES * 60000);
        e = err_("lockedNow", LOCK_MINUTES);
      } else {
        m.fails = String(fails);
        m.lockUntil = "";
        e = err_("wrongPin", MAX_FAILS - fails);
      }
      save_("Members", m);
      throw e;
    }
    if (m.fails !== "0" || m.lockUntil) { m.fails = "0"; m.lockUntil = ""; save_("Members", m); }
    return startSession_(m, req.day);
  },

  // The personal hands-free link. reset: true makes a new one (the old link stops working).
  autoLink: function (req) {
    const me = auth_(req);
    if (!/^k[a-f0-9]{31}$/.test(me.autoKey || "") || req.reset) {
      me.autoKey = "k" + Utilities.getUuid().replace(/-/g, "").toLowerCase().slice(0, 31);
      save_("Members", me);
    }
    return { key: me.autoKey };
  },

  logout: function (req) {
    const h = sha_(String(req.token || ""));
    deleteWhere_("Sessions", function (s) { return s.tokenHash === h; });
    return {};
  },

  state: function (req) {
    return state_(auth_(req), req.day);
  },

  punch: function (req) {
    const me = auth_(req), date = today_(), time = now_();
    const cur = findAtt_(me.id, date);
    if (req.kind === "in") {
      if (cur && cur.in) throw err_("alreadyIn", cur.in);
      checkAtOffice_(req.geo, me.id, date);
      upsertAtt_(me.id, date, { in: time }, me);
    } else if (req.kind === "out") {
      if (!cur || !cur.in) throw err_("checkInFirst");
      upsertAtt_(me.id, date, { out: time }, me); // checking out again just moves the check-out: first in, last out
    } else if (req.kind === "back") {
      // Back from a meeting outside: the first check-in stays, the check-out is cleared until you leave again
      if (!cur || !cur.in) throw err_("checkInFirst");
      if (cur.out) upsertAtt_(me.id, date, { out: "" }, me);
    } else {
      throw err_("unknownAction");
    }
    return Object.assign(state_(me, req.day), { time: time });
  },

  // Members may change only their own days. The lead may change anyone's.
  saveDay: function (req) {
    const me = auth_(req);
    const id = req.memberId || me.id;
    if (id !== me.id && me.role !== "lead") throw err_("ownTimesOnly");
    activeMember_(id);
    const date = String(req.date || "");
    if (!isDate_(date)) throw err_("badDate");
    if (date > today_()) throw err_("futureDate");
    const tin = checkTime_(req.in), tout = checkTime_(req.out);
    if (tout && !tin) throw err_("needCheckIn");
    if (tin && tout && tout < tin) throw err_("outBeforeIn");
    if (date === today_()) {
      const limit = toMin_(now_()) + 2; // small allowance for phone clocks
      if ((tin && toMin_(tin) > limit) || (tout && toMin_(tout) > limit)) throw err_("futureTime");
      const cur = findAtt_(id, date);
      if (id === me.id && tin && tin !== (cur ? cur.in : "")) checkAtOffice_(req.geo, me.id, date);
    }
    upsertAtt_(id, date, { in: tin, out: tout }, me);
    return state_(me, req.day);
  },

  /* ----- fun stuff ----- */

  setMood: function (req) {
    const me = auth_(req), mood = String(req.mood || "");
    if (mood && MOODS.indexOf(mood) < 0) throw err_("unknownMood");
    const cur = findAtt_(me.id, today_());
    if (!cur || !cur.in) throw err_("moodNeedsCheckIn");
    cur.mood = mood;
    save_("Attendance", cur);
    return state_(me, req.day);
  },

  // Day + month only; the year is never asked for or stored.
  setBirthday: function (req) {
    const me = auth_(req);
    me.birthday = normBirthday_(req.birthday);
    save_("Members", me);
    return state_(me, req.day);
  },

  setAvatar: function (req) {
    const me = auth_(req), av = String(req.avatar || "");
    if (av && AVATARS.indexOf(av) < 0) throw err_("badAvatar");
    me.avatar = av;
    save_("Members", me);
    return state_(me, req.day);
  },

  highFive: function (req) {
    const me = auth_(req), to = String(req.to || ""), today = today_();
    if (to === me.id) throw err_("selfFive");
    activeMember_(to);
    if (readAll_("Fives").some(function (f) { return f.date === today && f.from === me.id && f.to === to && f.kind !== "bday"; })) throw err_("fiveDone");
    append_("Fives", { date: today, from: me.id, to: to, seen: "", kind: "" });
    return state_(me, req.day);
  },

  // "Happy birthday!" from a teammate, only on the person's birthday, once per person.
  wishBday: function (req) {
    const me = auth_(req), to = String(req.to || ""), today = today_();
    if (to === me.id) throw err_("selfWish");
    const m = activeMember_(to);
    if (m.birthday !== today.slice(5)) throw err_("notBday");
    if (!readAll_("Fives").some(function (f) { return f.date === today && f.from === me.id && f.to === to && f.kind === "bday"; }))
      append_("Fives", { date: today, from: me.id, to: to, seen: "", kind: "bday" });
    return state_(me, req.day);
  },

  answerQuiz: function (req) {
    const me = auth_(req), today = today_(), s = settings_(), qs = questions_();
    if (!qs.length) throw err_("noQuestions");
    if (s.quizDays.indexOf(weekday_(today)) < 0) throw err_("notQuizDay");
    const choice = String(req.choice || "").toLowerCase();
    if (!/^[abcd]$/.test(choice)) throw err_("pickAnswer");
    if (readAll_("Answers").some(function (a) { return a.date === today && a.memberId === me.id; })) throw err_("answered");
    const correct = choice === quizView_(questionFor_(today, qs, s.quizDays), today).answer;
    append_("Answers", { date: today, memberId: me.id, choice: choice, correct: correct ? "yes" : "no" });
    return Object.assign(state_(me, req.day), { correct: correct });
  },

  // Month summary: "RTO Wrapped" for everyone, plus the coffee-champion list for the lead.
  monthReport: function (req) {
    const me = auth_(req), month = String(req.month || "");
    if (!/^\d{4}-\d{2}$/.test(month)) throw err_("badMonth");
    return { report: report_(month, me) };
  },

  rsvp: function (req) {
    const me = auth_(req), kind = String(req.kind || "");
    if (RSVP_KINDS.indexOf(kind) < 0) throw err_("unknownPlan");
    const date = socialDate_();
    const mine = function (r) { return r.date === date && r.memberId === me.id && r.kind === kind; };
    if (req.join) { if (!readAll_("Rsvp").some(mine)) append_("Rsvp", { date: date, memberId: me.id, kind: kind }); }
    else deleteWhere_("Rsvp", mine);
    return state_(me, req.day);
  },

  // Crowd guess for the next office day. You can change it until that day starts.
  guess: function (req) {
    const me = auth_(req), today = today_();
    const target = nextOfficeDay_(today, settings_(), readAll_("Exceptions"));
    if (!target) throw err_("noOfficeDays");
    if (req.date && String(req.date) !== target) throw err_("guessMoved"); // the page was showing an older day
    const max = readAll_("Members").filter(function (m) { return m.active === "yes"; }).length;
    const n = Number(req.n);
    if (req.n === "" || req.n == null || !isFinite(n) || n < 0 || n > max || Math.floor(n) !== n) throw err_("badGuess", max);
    const cur = readAll_("Guesses").filter(function (g) { return g.date === target && g.memberId === me.id; })[0];
    if (cur) { cur.guess = String(n); save_("Guesses", cur); }
    else append_("Guesses", { date: target, memberId: me.id, guess: String(n) });
    return state_(me, req.day);
  },

  // Add or remove a place in the breakfast poll.
  place: function (req) {
    const me = auth_(req);
    const name = String(req.name || "").trim().replace(/\s+/g, " ");
    if (!name) throw err_("placeName");
    let list = places_();
    if (req.remove) {
      list = list.filter(function (p) { return p !== name; });
    } else {
      if (name.length > PLACE_NAME_MAX) throw err_("placeLong", PLACE_NAME_MAX);
      if (list.some(function (p) { return p.toLowerCase() === name.toLowerCase(); })) throw err_("placeDup");
      if (list.length >= PLACES_MAX) throw err_("placeFull", PLACES_MAX);
      list.push(name);
    }
    setSetting_("breakfastPlaces", JSON.stringify(list));
    return state_(me, req.day);
  },

  // Breakfast poll: one vote per person for the next breakfast day. Voting for the same place again takes the vote back.
  vote: function (req) {
    const me = auth_(req), date = socialDate_(), place = String(req.place || "");
    if (places_().indexOf(place) < 0) throw err_("pollGone");
    const cur = readAll_("Votes").filter(function (v) { return v.date === date && v.memberId === me.id; })[0];
    if (cur && cur.place === place) deleteWhere_("Votes", function (v) { return v.date === date && v.memberId === me.id; });
    else if (cur) { cur.place = place; save_("Votes", cur); }
    else append_("Votes", { date: date, memberId: me.id, place: place });
    return state_(me, req.day);
  },

  /* ----- lead only ----- */

  giftCoffee: function (req) {
    const me = lead_(req), month = String(req.month || "");
    if (!/^\d{4}-\d{2}$/.test(month)) throw err_("badMonth");
    const m = activeMember_(req.memberId);
    const has = function (g) { return g.month === month && g.memberId === m.id; };
    if (req.given) {
      if (!readAll_("Gifts").some(has)) append_("Gifts", { month: month, memberId: m.id, givenBy: me.name, givenAt: Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd HH:mm") });
    } else {
      deleteWhere_("Gifts", has);
    }
    return { report: report_(month, me) };
  },

  saveMember: function (req) {
    const me = lead_(req);
    const name = String(req.name || "").trim().replace(/\s+/g, " ");
    const phone = normPhone_(req.phone);
    const role = req.role === "lead" ? "lead" : "member";
    const birthday = normBirthday_(req.birthday);
    if (!name) throw err_("needName");
    if (phone.length < 11 || phone.length > 15) throw err_("badPhone");
    const clash = readAll_("Members").some(function (m) {
      return m.active === "yes" && normPhone_(m.phone) === phone && m.id !== req.id;
    });
    if (clash) throw err_("phoneTaken");
    if (req.id) {
      const m = activeMember_(req.id);
      if (m.id === me.id && role !== "lead") throw err_("keepLead");
      m.name = name;
      m.phone = phone;
      m.role = role;
      m.birthday = birthday;
      save_("Members", m);
    } else {
      append_("Members", { id: newId_(), name: name, phone: phone, role: role,
        pinHash: "", salt: "", fails: "0", lockUntil: "", active: "yes", birthday: birthday, avatar: "" });
    }
    return state_(me, req.day);
  },

  removeMember: function (req) {
    const me = lead_(req);
    if (req.id === me.id) throw err_("removeSelf");
    const m = activeMember_(req.id);
    m.active = "no"; // history is kept
    save_("Members", m);
    deleteWhere_("Sessions", function (s) { return s.memberId === m.id; });
    return state_(me, req.day);
  },

  resetPin: function (req) {
    const me = lead_(req);
    if (req.id === me.id) throw err_("resetSelf");
    const m = activeMember_(req.id);
    m.pinHash = "";
    m.salt = "";
    m.fails = "0";
    m.lockUntil = "";
    save_("Members", m);
    deleteWhere_("Sessions", function (s) { return s.memberId === m.id; });
    return state_(me, req.day);
  },

  saveSettings: function (req) {
    const me = lead_(req);
    const start = checkTime_(req.start), end = checkTime_(req.end);
    if (!start || !end) throw err_("needTimes");
    const grace = Math.round(Number(req.grace));
    if (!(grace >= 0 && grace <= 180)) throw err_("badGrace");
    const days = (Array.isArray(req.workdays) ? req.workdays : []).map(Number)
      .filter(function (d, i, a) { return d >= 0 && d <= 6 && a.indexOf(d) === i; }).sort();
    if (!days.length) throw err_("needOfficeDay");
    const since = String(req.since || "");
    if (since && !isDate_(since)) throw err_("badSince");
    setSetting_("since", since);
    if (Array.isArray(req.quizDays)) { // an empty list switches the tech questions off
      const qd = req.quizDays.map(Number).filter(function (d, i, a) { return d >= 0 && d <= 6 && a.indexOf(d) === i; }).sort();
      setSetting_("quizDays", qd.join(","));
    }
    if (req.geo && typeof req.geo === "object") {
      const rad = Math.round(Number(req.geo.radius));
      if (!(rad >= 50 && rad <= 5000)) throw err_("badRadius");
      const list = (Array.isArray(req.geo.offices) ? req.geo.offices : []).slice(0, 10).map(function (o) {
        const name = String(o.name || "").trim().slice(0, 30), lat = Number(o.lat), lng = Number(o.lng);
        if (!name) throw err_("officeName");
        if (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) throw err_("officePlace", name);
        const id = /^[a-z0-9]{1,20}$/.test(String(o.id || "")) ? String(o.id) : newId_();
        return { id: id, name: name, lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6 };
      });
      if (list.some(function (o, i) { return list.map(function (x) { return x.id; }).indexOf(o.id) !== i; })) throw err_("officeName");
      const home = String(req.geo.home || "");
      if (!list.some(function (o) { return o.id === home; })) throw err_("pickHome");
      setSetting_("geoOn", req.geo.on ? "1" : "0");
      setSetting_("geoRadius", String(rad));
      setSetting_("geoHome", home);
      setSetting_("offices", JSON.stringify(list));
    }
    setSetting_("start", start);
    setSetting_("end", end);
    setSetting_("grace", String(grace));
    setSetting_("workdays", days.join(","));
    return state_(me, req.day);
  },

  /* ----- leave / permissions: the lead for anyone, members for themselves ----- */

  addException: function (req) {
    const me = auth_(req), isLead = me.role === "lead";
    let memberId;
    if (isLead) {
      memberId = req.memberId === "all" ? "all" : activeMember_(req.memberId || me.id).id;
      if (EX_TYPES.indexOf(req.type) < 0) throw err_("pickType");
    } else {
      memberId = me.id;
      if (EX_SELF.indexOf(req.type) < 0) throw err_("pickType");
    }
    const from = String(req.from || ""), to = String(req.to || req.from || "");
    if (!isDate_(from) || !isDate_(to)) throw err_("badDates");
    if (to < from) throw err_("endBeforeStart");
    let site = "";
    if (req.type === "extra" && memberId === "all") throw err_("extraForOne");
    if (req.type === "office") {
      site = String(req.site || "");
      if (!settings_().geo.offices.some(function (o) { return o.id === site; })) throw err_("pickOffice");
    }
    append_("Exceptions", { id: newId_(), memberId: memberId, type: req.type, from: from, to: to,
      note: String(req.note || "").trim().slice(0, 200), addedBy: me.id, site: site });
    return state_(me, req.day);
  },

  deleteException: function (req) {
    const me = auth_(req);
    const x = readAll_("Exceptions").filter(function (r) { return r.id === req.id; })[0];
    if (!x) throw err_("alreadyDeleted");
    if (me.role !== "lead" && x.memberId !== me.id) throw err_("deleteOwnOnly");
    deleteRow_("Exceptions", x._row);
    return state_(me, req.day);
  }
};

/* ---------------- what each person may see ---------------- */

function state_(me, day) {
  const isLead = me.role === "lead";
  const today = today_();
  const d = isDate_(day) && day <= today ? day : today;
  const nowMs = Date.now();
  const members = readAll_("Members").filter(function (m) { return m.active === "yes"; });
  const attRaw = readAll_("Attendance");
  let att = attRaw.map(function (a) {
    return { date: a.date, memberId: a.memberId, in: a.in, out: a.out, mood: a.mood };
  });
  const exRaw = readAll_("Exceptions");
  let ex = exRaw.map(function (x) {
    return { id: x.id, memberId: x.memberId, type: x.type, from: x.from, to: x.to || x.from, note: x.note, addedBy: x.addedBy, site: x.site };
  });
  if (!isLead) {
    // Members see: their own full history + everyone's times for the viewed day.
    att = att.filter(function (a) { return a.memberId === me.id || a.date === d; });
    ex = ex.filter(function (x) {
      return x.memberId === me.id || x.memberId === "all" || (x.from <= d && d <= x.to);
    }).map(function (x) {
      return x.memberId === me.id || x.memberId === "all" ? x : { id: x.id, memberId: x.memberId, type: x.type, from: x.from, to: x.to, note: "", site: x.site };
    });
  }
  const qs = questions_();
  // High-fives: new ones are delivered once, then marked as seen.
  const fives = readAll_("Fives");
  const fresh = fives.filter(function (f) { return f.to === me.id && !f.seen; }); // high-fives and birthday wishes
  fresh.forEach(function (f) { f.seen = "yes"; save_("Fives", f); });
  const answers = readAll_("Answers").filter(function (a) { return isLead || a.memberId === me.id; })
    .map(function (a) { return { date: a.date, memberId: a.memberId, correct: a.correct === "yes" }; });
  const gifts = readAll_("Gifts").filter(function (g) { return isLead || g.memberId === me.id; })
    .map(function (g) { return { month: g.month, memberId: g.memberId }; });
  return {
    me: { id: me.id, name: me.name, role: me.role, avatar: me.avatar },
    today: today,
    now: now_(),
    day: d,
    settings: settings_(),
    members: members.map(function (m) {
      const base = { id: m.id, name: m.name, role: m.role, avatar: m.avatar, birthday: m.birthday };
      if (!isLead) return base;
      return Object.assign(base, { phone: "+" + normPhone_(m.phone), hasPin: !!m.pinHash,
        locked: (Number(m.lockUntil) || 0) > nowMs });
    }),
    att: att,
    exceptions: ex,
    fivesNew: fresh.filter(function (f) { return f.kind !== "bday"; }).map(function (f) { return f.from; }),
    fivesGiven: fives.filter(function (f) { return f.from === me.id && f.date === today && f.kind !== "bday"; }).map(function (f) { return f.to; }),
    wishesNew: fresh.filter(function (f) { return f.kind === "bday"; }).map(function (f) { return f.from; }),
    wishesIn: fives.filter(function (f) { return f.to === me.id && f.date === today && f.kind === "bday"; }).map(function (f) { return f.from; }),
    wishesGiven: fives.filter(function (f) { return f.from === me.id && f.date === today && f.kind === "bday"; }).map(function (f) { return f.to; }),
    quiz: quizInfo_(me, today, qs),
    quizOn: qs.length > 0 && settings_().quizDays.length > 0,
    social: social_(),
    guess: guessInfo_(me, members, attRaw, exRaw, today),
    poll: poll_(members),
    breakfasts: readAll_("Rsvp").filter(function (r) { return r.memberId === me.id && r.kind === "breakfast" && r.date <= today; }).length,
    answers: answers,
    gifts: gifts,
    fullHouses: fullHouses_(members, attRaw, exRaw)
  };
}

/* ---------------- breakfast & coffee on the roof ---------------- */

// Sign-ups are for today if it's an office day, otherwise for the next office day.
function socialDate_() {
  const s = settings_(), today = today_();
  if (!s.workdays.length || s.workdays.indexOf(weekday_(today)) >= 0) return today;
  const d = new Date(Date.parse(today + "T12:00:00Z"));
  do { d.setUTCDate(d.getUTCDate() + 1); } while (s.workdays.indexOf(d.getUTCDay()) < 0);
  return d.toISOString().slice(0, 10);
}

function social_() {
  const date = socialDate_(), rows = readAll_("Rsvp").filter(function (r) { return r.date === date; });
  const who = function (k) { return rows.filter(function (r) { return r.kind === k; }).map(function (r) { return r.memberId; }); };
  return { date: date, breakfast: who("breakfast"), coffee: who("coffee") };
}

/* ---------------- crowd guess ---------------- */

function holidayAll_(exAll, d) {
  return exAll.some(function (x) { return x.memberId === "all" && x.type === "holiday" && x.from <= d && d <= (x.to || x.from); });
}

// The next office day after today (public holidays skipped), or "" if no office days are set.
function nextOfficeDay_(today, s, exAll) {
  if (!s.workdays.length) return "";
  const d = new Date(Date.parse(today + "T12:00:00Z"));
  for (let i = 0; i < 60; i++) {
    d.setUTCDate(d.getUTCDate() + 1);
    const ds = d.toISOString().slice(0, 10);
    if (s.workdays.indexOf(d.getUTCDay()) >= 0 && !holidayAll_(exAll, ds)) return ds;
  }
  return "";
}

// How many current members checked in on a day
function headcount_(att, members, date) {
  const ids = {}, seen = {};
  members.forEach(function (m) { ids[m.id] = true; });
  att.forEach(function (a) { if (a.date === date && a.in && ids[a.memberId]) seen[a.memberId] = true; });
  return Object.keys(seen).length;
}

// Finished guess days (dates before the given day), oldest first: the real headcount and who was closest (ties all win).
function guessResults_(guesses, att, members, before) {
  const ids = {}, byDate = {};
  members.forEach(function (m) { ids[m.id] = true; });
  guesses.forEach(function (g) {
    if (g.date < before && ids[g.memberId] && g.guess !== "") (byDate[g.date] = byDate[g.date] || []).push(g);
  });
  return Object.keys(byDate).sort().map(function (date) {
    const actual = headcount_(att, members, date), list = byDate[date];
    const best = Math.min.apply(null, list.map(function (g) { return Math.abs(Number(g.guess) - actual); }));
    return { date: date, actual: actual, count: list.length,
      winners: list.filter(function (g) { return Math.abs(Number(g.guess) - actual) === best; })
        .map(function (g) { return { id: g.memberId, guess: Number(g.guess) }; }) };
  });
}

function guessInfo_(me, members, att, exAll, today) {
  const target = nextOfficeDay_(today, settings_(), exAll);
  const all = readAll_("Guesses");
  const mineOn = function (d) {
    const g = all.filter(function (x) { return x.date === d && x.memberId === me.id; })[0];
    return g ? Number(g.guess) : null;
  };
  const results = guessResults_(all, att, members, today);
  const last = results.length ? results[results.length - 1] : null;
  const todays = all.filter(function (g) { return g.date === today; });
  return {
    target: target,
    max: members.length,
    mine: target ? mineOn(target) : null,
    count: target ? all.filter(function (g) { return g.date === target; }).length : 0,
    live: todays.length ? { mine: mineOn(today), count: todays.length, sofar: headcount_(att, members, today) } : null,
    last: last ? { date: last.date, actual: last.actual, count: last.count, winners: last.winners, mine: mineOn(last.date) } : null,
    wins: results.filter(function (r) { return r.winners.some(function (w) { return w.id === me.id; }); }).length
  };
}

/* ---------------- breakfast poll ---------------- */

function setting_(key) {
  const r = readAll_("Settings").filter(function (x) { return x.key === key; })[0];
  return r ? r.value : null;
}

function places_() {
  const v = setting_("breakfastPlaces");
  if (v == null || v === "") return DEFAULT_PLACES.slice();
  try {
    const list = JSON.parse(v);
    if (Array.isArray(list)) return list.map(function (p) { return String(p); }).filter(function (p) { return p; });
  } catch (e) { /* edited by hand: fall back */ }
  return DEFAULT_PLACES.slice();
}

// The poll for the next breakfast day (same day as the breakfast sign-ups): who voted for which place.
// Votes for a place that was removed from the list, or by people no longer on the team, don't count.
function poll_(members) {
  const date = socialDate_(), ids = {};
  members.forEach(function (m) { ids[m.id] = true; });
  const votes = readAll_("Votes").filter(function (v) { return v.date === date && ids[v.memberId]; });
  return { date: date, places: places_().map(function (p) {
    return { name: p, ids: votes.filter(function (v) { return v.place === p; }).map(function (v) { return v.memberId; }) };
  }) };
}

/* ---------------- quiz, full houses, monthly report ---------------- */

function questions_() {
  return readAll_("Questions").filter(function (q) {
    q.answer = String(q.answer).toLowerCase();
    return q.question && q.a && q.b && /^[abcd]$/.test(q.answer);
  });
}

// One question per question day, in the order of the Questions tab (rows can be reordered or added any time).
function questionFor_(date, qs, quizDays) {
  const days = (quizDays && quizDays.length ? quizDays : [weekday_(date)]).slice().sort();
  const diff = Math.round((Date.parse(date + "T12:00:00Z") - Date.parse("2024-01-07T12:00:00Z")) / 86400000); // a Sunday
  const idx = Math.floor(diff / 7) * days.length + Math.max(0, days.indexOf(weekday_(date)));
  return qs[((idx % qs.length) + qs.length) % qs.length];
}

// The options in the order shown on a day, and the letter of the right one. From SHUFFLE_FROM the order is
// shuffled with a seed made from the date and the question, so it's the same for everyone all day.
function quizView_(q, date) {
  if (date < SHUFFLE_FROM) return { options: [q.a, q.b, q.c, q.d], answer: q.answer };
  const opts = ["a", "b", "c", "d"].filter(function (k) { return q[k]; });
  let h = 2166136261;
  const seed = date + "|" + q.question;
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  for (let i = opts.length - 1; i > 0; i--) {
    h = (Math.imul(h, 1103515245) + 12345) >>> 0;
    const j = (h >>> 16) % (i + 1), tmp = opts[i];
    opts[i] = opts[j]; opts[j] = tmp;
  }
  const at = opts.indexOf(q.answer);
  return { options: opts.map(function (k) { return q[k]; }), answer: at >= 0 ? "abcd".charAt(at) : "" };
}

function quizInfo_(me, today, qs) {
  if (!qs.length) return null;
  const s = settings_();
  if (!s.quizDays.length) return null;
  if (s.quizDays.indexOf(weekday_(today)) < 0) {
    const d = new Date(Date.parse(today + "T12:00:00Z"));
    do { d.setUTCDate(d.getUTCDate() + 1); } while (s.quizDays.indexOf(d.getUTCDay()) < 0);
    return { open: false, next: d.toISOString().slice(0, 10) };
  }
  const q = questionFor_(today, qs, s.quizDays), view = quizView_(q, today);
  const todays = readAll_("Answers").filter(function (a) { return a.date === today; });
  const mine = todays.filter(function (a) { return a.memberId === me.id; })[0];
  const out = { open: true, date: today, topic: q.topic, question: q.question, options: view.options, intro: q.intro,
    answered: todays.length, right: todays.filter(function (a) { return a.correct === "yes"; }).length };
  // The answer is only revealed after you answer (the lead sees it right away to run the discussion).
  if (mine || me.role === "lead") Object.assign(out, { my: mine ? mine.choice : "", answer: view.answer, explain: q.explain, discuss: q.discuss,
    links: String(q.link || "").split(/\s+/).filter(function (u) { return /^https?:\/\//.test(u); }) });
  return out;
}

function excusedOn_(exAll, id, date) {
  return exAll.some(function (x) {
    return (x.memberId === id || x.memberId === "all") && x.from <= date && date <= (x.to || x.from) && EXCUSED.indexOf(x.type) >= 0;
  });
}

// Days when every current member either came in or was on leave / remote / holiday.
function fullHouses_(members, att, exAll) {
  const by = {};
  att.forEach(function (a) { if (a.in) (by[a.date] = by[a.date] || {})[a.memberId] = true; });
  return Object.keys(by).filter(function (d) {
    return members.every(function (m) { return by[d][m.id] || excusedOn_(exAll, m.id, d); });
  }).length;
}

function report_(month, me) {
  const s = settings_(), today = today_(), isLead = me.role === "lead";
  const members = readAll_("Members").filter(function (m) { return m.active === "yes"; });
  const inMonth = function (r) { return r.date.slice(0, 7) === month; };
  const att = readAll_("Attendance").filter(function (a) { return inMonth(a) && a.in; });
  const exAll = readAll_("Exceptions");
  const answers = readAll_("Answers").filter(inMonth);
  const fives = readAll_("Fives").filter(function (f) { return inMonth(f) && f.kind !== "bday"; });
  const gifts = readAll_("Gifts").filter(function (g) { return g.month === month; });
  const hasQuiz = questions_().length > 0;
  const y = Number(month.slice(0, 4)), mo = Number(month.slice(5, 7)), n = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const dates = [];
  for (let i = 1; i <= n; i++) { const ds = month + "-" + pad2_(i); if (ds <= today) dates.push(ds); }
  const isHoliday = function (d) { return exAll.some(function (x) { return x.memberId === "all" && x.type === "holiday" && x.from <= d && d <= (x.to || x.from); }); };
  const tracked = function (d) { return !s.since || d >= s.since; };
  const officeDates = dates.filter(function (d) { return s.workdays.indexOf(weekday_(d)) >= 0 && !isHoliday(d) && tracked(d); });
  const quizDates = hasQuiz ? dates.filter(function (d) { return s.quizDays.indexOf(weekday_(d)) >= 0 && !isHoliday(d) && tracked(d); }) : [];
  const attBy = {}, ansBy = {}, byDay = {};
  att.forEach(function (a) { attBy[a.memberId + "|" + a.date] = a; (byDay[a.date] = byDay[a.date] || []).push(a); });
  answers.forEach(function (a) { ansBy[a.memberId + "|" + a.date] = a; });

  const per = members.map(function (m) {
    let came = 0, missed = 0, noOut = 0, qRight = 0, qNeed = 0;
    officeDates.forEach(function (d) {
      const a = attBy[m.id + "|" + d];
      if (a) { came++; if (!a.out && d !== today) noOut++; }
      else if (d !== today && !excusedOn_(exAll, m.id, d)) missed++;
    });
    quizDates.forEach(function (d) {
      const a = ansBy[m.id + "|" + d];
      if (a) { qNeed++; if (a.correct === "yes") qRight++; }
      else if (d !== today && !excusedOn_(exAll, m.id, d)) qNeed++;
    });
    return { id: m.id, name: m.name, came: came, missed: missed, noOut: noOut, quizRight: qRight, quizNeeded: qNeed,
      champion: m.role !== "lead" && came > 0 && missed === 0 && noOut === 0 && qRight === qNeed,
      given: gifts.some(function (g) { return g.memberId === m.id; }) };
  });

  const mode = function (arr) {
    const c = {}; let best = "", bc = 0;
    arr.forEach(function (v) { c[v] = (c[v] || 0) + 1; if (c[v] > bc) { bc = c[v]; best = v; } });
    return { v: best, n: bc };
  };
  const round5 = function (t) { const r = Math.floor(toMin_(t) / 5) * 5; return pad2_(Math.floor(r / 60)) + ":" + pad2_(r % 60); };
  const moods = att.filter(function (a) { return a.mood; }).map(function (a) { return a.mood; });
  const mine = att.filter(function (a) { return a.memberId === me.id; });
  const myMoods = mine.filter(function (a) { return a.mood; }).map(function (a) { return a.mood; });
  const mp = per.filter(function (p) { return p.id === me.id; })[0] || {};
  const days = Object.keys(byDay);
  // Crowd guess wins this month
  const gRes = guessResults_(readAll_("Guesses"), readAll_("Attendance"), members, today)
    .filter(function (r) { return r.date.slice(0, 7) === month; });
  const wins = {};
  gRes.forEach(function (r) { r.winners.forEach(function (w) { wins[w.id] = (wins[w.id] || 0) + 1; }); });
  const topWins = Math.max.apply(null, [0].concat(Object.keys(wins).map(function (k) { return wins[k]; })));
  return {
    month: month,
    done: month < today.slice(0, 7),
    team: {
      visits: att.length,
      officeDays: officeDates.length,
      fullHouseDays: days.filter(function (d) { return members.every(function (m) { return attBy[m.id + "|" + d] || excusedOn_(exAll, m.id, d); }); }).length,
      goHomeDays: days.filter(function (d) { return d < today && byDay[d].every(function (a) { return a.out && a.out <= "18:00"; }); }).length,
      popularArrival: att.length ? mode(att.map(function (a) { return round5(a.in); })).v : "",
      topMood: mode(moods).v, moodCount: mode(moods).n,
      fives: fives.length,
      quizAsked: quizDates.length,
      quizAnswers: answers.length,
      quizRight: answers.filter(function (a) { return a.correct === "yes"; }).length,
      champions: per.filter(function (p) { return p.champion; }).length,
      coffeeGiven: gifts.length > 0,
      birthdays: members.filter(function (m) { return m.birthday && m.birthday.slice(0, 2) === month.slice(5, 7); }).map(function (m) { return m.name.split(" ")[0]; }),
      guessDays: gRes.length,
      oracleWins: topWins,
      oracles: topWins ? members.filter(function (m) { return wins[m.id] === topWins; }).map(function (m) { return m.name.split(" ")[0]; }) : []
    },
    me: {
      visits: mine.length,
      favArrival: mine.length ? mode(mine.map(function (a) { return round5(a.in); })).v : "",
      topMood: mode(myMoods).v, moodCount: mode(myMoods).n,
      fivesGiven: fives.filter(function (f) { return f.from === me.id; }).length,
      fivesReceived: fives.filter(function (f) { return f.to === me.id; }).length,
      quizRight: mp.quizRight || 0, quizNeeded: mp.quizNeeded || 0,
      missed: mp.missed || 0, noOut: mp.noOut || 0, champion: !!mp.champion, given: !!mp.given,
      guessWins: wins[me.id] || 0
    },
    coffee: isLead ? per.filter(function (p) { return p.id !== me.id; }) : undefined
  };
}

/* ---------------- auth helpers ---------------- */

function auth_(req) {
  const t = String(req.token || "");
  if (!t) throw new Error("AUTH");
  const h = sha_(t);
  const s = readAll_("Sessions").filter(function (x) { return x.tokenHash === h; })[0];
  if (!s || Number(s.expires) < Date.now()) throw new Error("AUTH");
  const m = readAll_("Members").filter(function (x) { return x.id === s.memberId && x.active === "yes"; })[0];
  if (!m) throw new Error("AUTH");
  return m;
}

function lead_(req) {
  const me = auth_(req);
  if (me.role !== "lead") throw err_("leadOnly");
  return me;
}

function startSession_(m, day) {
  const token = Utilities.getUuid().replace(/-/g, "") + Utilities.getUuid().replace(/-/g, "");
  const now = Date.now();
  deleteWhere_("Sessions", function (s) { return Number(s.expires) < now; });
  append_("Sessions", { tokenHash: sha_(token), memberId: m.id, expires: String(now + SESSION_DAYS * 86400000) });
  return Object.assign({ token: token }, state_(m, day));
}

function memberByPhone_(p) {
  const phone = normPhone_(p);
  const m = phone && readAll_("Members").filter(function (x) {
    return x.active === "yes" && normPhone_(x.phone) === phone;
  })[0];
  if (!m) throw err_("notOnTeam");
  return m;
}

function activeMember_(id) {
  const m = readAll_("Members").filter(function (x) { return x.id === id && x.active === "yes"; })[0];
  if (!m) throw err_("memberNotFound");
  return m;
}

function sha_(s) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8)
    .map(function (b) { return (b < 0 ? b + 256 : b).toString(16).padStart(2, "0"); }).join("");
}

// A secret kept in Script Properties (not in the Sheet), so the PIN hashes alone can't be cracked.
function pepper_() {
  const p = PropertiesService.getScriptProperties();
  let v = p.getProperty("PEPPER");
  if (!v) { v = Utilities.getUuid() + Utilities.getUuid(); p.setProperty("PEPPER", v); }
  return v;
}

function hashPin_(pin, salt) {
  return sha_(salt + ":" + pin + ":" + pepper_());
}

/* ---------------- attendance ---------------- */

function findAtt_(id, date) {
  return readAll_("Attendance").filter(function (a) { return a.memberId === id && a.date === date; })[0] || null;
}

function upsertAtt_(id, date, patch, by) {
  const cur = findAtt_(id, date);
  const row = Object.assign(cur || { date: date, memberId: id, in: "", out: "" }, patch);
  row.updatedBy = by.name;
  row.updatedAt = Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd HH:mm");
  if (!row.in && !row.out) {
    if (cur) deleteRow_("Attendance", cur._row);
    return;
  }
  if (cur) save_("Attendance", row); else append_("Attendance", row);
}

/* ---------------- hands-free check-in (phone automations) ----------------
 * t=in  on arriving: checks in (location checked like the app). Coming back after a check-out clears it.
 * t=out on leaving:  checks out, or moves the check-out to now if you'd already left once. */
function autoPunch_(key, kind, p) {
  if (!/^k[a-f0-9]{31}$/.test(key)) throw err_("badLink");
  const me = readAll_("Members").filter(function (m) { return m.active === "yes" && m.autoKey === key; })[0];
  if (!me) throw err_("badLink");
  const date = today_(), time = now_(), cur = findAtt_(me.id, date);
  if (kind === "in") {
    if (cur && cur.in && !cur.out) return ["already", cur.in];
    checkAtOffice_({ lat: num_(p.lat), lng: num_(p.lng), acc: num_(p.acc) }, me.id, date);
    if (cur && cur.in) { upsertAtt_(me.id, date, { out: "" }, me); return ["back", cur.in]; }
    upsertAtt_(me.id, date, { in: time }, me);
    return ["in", time];
  }
  if (kind === "out") {
    if (!cur || !cur.in) throw err_("checkInFirst");
    upsertAtt_(me.id, date, { out: time }, me);
    return ["out", time];
  }
  throw err_("badKind");
}

// Phones in Arabic may send ٣٠٫٠٨ or 30,08: read those as 30.08.
function num_(v) {
  const s = String(v == null ? "" : v).trim().replace(/[٠-٩]/g, function (d) { return String(d.charCodeAt(0) - 0x660); })
    .replace(/[٫,]/g, ".");
  return s === "" ? NaN : Number(s);
}

const AUTO_TEXT = {
  en: {
    in: "✅ Checked in at {0}. Have a great day!", back: "👋 Welcome back! You're checked in again (since {0}).",
    already: "👍 Already checked in since {0}.", out: "👋 Checked out at {0}. See you next time!",
    checkInFirst: "You haven't checked in today, so there was nothing to check out.",
    needLocation: "Not checked in: the location is missing. LAT and LNG in the link must be replaced with your location.",
    notAtOffice: "Not checked in: you're about {0} m from {1}.",
    otherOffice: "Not checked in: you're at {0}, but your office today is {1}. Add \"Work from another office\" in the app.",
    badLink: "This link doesn't work any more. Get your new one in the app: My history → Hands-free check-in.",
    badKind: "The link must end in t=in or t=out.", failed: "Something went wrong, try again. ({0})"
  },
  ar: {
    in: "✅ اتسجل حضورك الساعة {0}. يوم سعيد!", back: "👋 أهلا بيك تاني! اتسجلت حاضر تاني (من {0}).",
    already: "👍 إنت مسجل حضور من {0}.", out: "👋 اتسجل انصرافك الساعة {0}. نشوفك المرة الجاية!",
    checkInFirst: "مسجلتش حضور النهارده، فمفيش انصراف يتسجل.",
    needLocation: "ماتسجلش: الموقع مش موجود. لازم LAT و LNG اللي في اللينك يتبدلوا بموقعك.",
    notAtOffice: "ماتسجلش: إنت على بعد حوالي {0} متر من {1}.",
    otherOffice: "ماتسجلش: إنت في {0}، بس مكتبك النهارده {1}. ضيف \"شغل من مكتب تاني\" من الأبلكيشن.",
    badLink: "اللينك ده مبقاش شغال. خد الجديد من الأبلكيشن: سجلي ← تسجيل من غير ما تفتح الأبلكيشن.",
    badKind: "اللينك لازم يخلص بـ t=in أو t=out.", failed: "حصلت مشكلة، جرب تاني. ({0})"
  }
};
function autoText_(lang, parts) {
  const T = AUTO_TEXT[lang], tpl = T[parts[0]] || T.failed.replace("{0}", parts[0]);
  return tpl.replace(/\{(\d)\}/g, function (_, i) { return parts[Number(i) + 1] || ""; });
}

/* ---------------- office-day reminder for the phone's calendar (.ics) ----------------
 * One repeating event on the office days at the start time, with an alert at that time.
 * The same UID each time, so adding it again updates the event instead of duplicating it. */
function ics_(lang, url) {
  const s = settings_(), BY = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
  const days = s.workdays.filter(function (d) { return d >= 0 && d <= 6; });
  const T = lang === "ar"
    ? { sum: "🏢 يوم مكتب: سجل حضورك في Team RTO", desc: "افتح Team RTO وسجل حضورك أول ما توصل المكتب." }
    : { sum: "🏢 Office day: check in on Team RTO", desc: "Open Team RTO and check in when you get to the office." };
  const esc = function (x) { return String(x).replace(/\\/g, "\\\\").replace(/([,;])/g, "\\$1").replace(/\n/g, "\\n"); };
  const link = /^https?:\/\/[\w.:-]+(\/[\w.\/-]*)?$/.test(url) && url.length < 200 ? url : "";
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Team RTO//Office days//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH"];
  if (days.length) {
    let d = today_();
    for (let i = 0; i < 7 && days.indexOf(weekday_(d)) < 0; i++) d = new Date(Date.parse(d + "T12:00:00Z") + 86400000).toISOString().slice(0, 10);
    const a = toMin_(s.start), hms = function (m) { return pad2_(Math.floor(m / 60)) + pad2_(m % 60) + "00"; }, day = d.replace(/-/g, "");
    lines.push("BEGIN:VEVENT", "UID:office-days@team-rto",
      "DTSTAMP:" + new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z",
      "DTSTART:" + day + "T" + hms(a), "DTEND:" + day + "T" + hms(a + 15),
      "RRULE:FREQ=WEEKLY;BYDAY=" + days.map(function (x) { return BY[x]; }).join(","),
      "SUMMARY:" + esc(T.sum), "DESCRIPTION:" + esc(T.desc + (link ? "\n" + link : "")));
    if (link) lines.push("URL:" + link);
    lines.push("BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:" + esc(T.sum), "TRIGGER:PT0M", "END:VALARM", "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold_).join("\r\n") + "\r\n";
}

// Calendar files want lines of at most 75 bytes; longer ones continue on the next line after a space.
function fold_(line) {
  let out = "", n = 0;
  Array.from(line).forEach(function (ch) {
    const c = ch.codePointAt(0), b = c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
    if (n + b > 73) { out += "\r\n "; n = 1; }
    out += ch; n += b;
  });
  return out;
}

/* ---------------- settings ---------------- */

function settings_() {
  const v = Object.assign({}, DEFAULT_SETTINGS);
  readAll_("Settings").forEach(function (r) { if (r.value !== "" || r.key === "quizDays") v[r.key] = r.value; }); // empty quizDays = questions off
  return {
    start: v.start,
    end: v.end,
    grace: Number(v.grace) || 0,
    since: isDate_(v.since) ? v.since : "",
    quizDays: String(v.quizDays).split(",").filter(function (x) { return x.trim() !== ""; }).map(Number).filter(function (d) { return d >= 0 && d <= 6; }),
    workdays: String(v.workdays).split(",").filter(function (x) { return x.trim() !== ""; }).map(Number),
    geo: geoSettings_(v)
  };
}

function geoSettings_(v) {
  let offices;
  try { offices = JSON.parse(v.offices); } catch (e) { offices = DEFAULT_OFFICES; }
  if (!Array.isArray(offices)) offices = DEFAULT_OFFICES;
  const home = offices.some(function (o) { return o.id === v.geoHome; }) ? v.geoHome : (offices[0] ? offices[0].id : "");
  return { on: v.geoOn === "1" && !!home, radius: Number(v.geoRadius) || GEO_RADIUS, home: home, offices: offices };
}

/* ---------------- office location rule ----------------
 * When the lead switches it on, checking in needs the phone's location inside the office circle.
 * The phone reports the location, so this keeps honest people honest; it can't stop a faked GPS.
 * Nothing about the location is stored, only the check-in time as before. */
function checkAtOffice_(geo, memberId, date) {
  const g = settings_().geo;
  if (!g.on) return;
  const lat = geo ? Number(geo.lat) : NaN, lng = geo ? Number(geo.lng) : NaN;
  if (!isFinite(lat) || !isFinite(lng)) throw err_("needLocation");
  const acc = Math.min(Math.max(Number(geo.acc) || 0, 0), GEO_MAX_SLACK); // indoor GPS drifts; allow some of it
  const inside = function (o) { return distanceM_(lat, lng, o.lat, o.lng) - acc <= g.radius; };
  const office = officeFor_(g, memberId, date);
  if (inside(office)) return;
  const other = g.offices.filter(function (o) { return o.id !== office.id && inside(o); })[0];
  if (other) throw err_("otherOffice", other.name, office.name);
  throw err_("notAtOffice", String(Math.round(distanceM_(lat, lng, office.lat, office.lng))), office.name);
}

// Where this person is expected today: a "work from another office" entry, otherwise the main office.
function officeFor_(g, memberId, date) {
  const x = readAll_("Exceptions").filter(function (e) {
    return e.type === "office" && e.memberId === memberId && e.from <= date && date <= (e.to || e.from);
  }).pop();
  const byId = function (id) { return g.offices.filter(function (o) { return o.id === id; })[0]; };
  return (x && byId(x.site)) || byId(g.home);
}

function distanceM_(lat1, lng1, lat2, lng2) {
  const R = 6371000, r = Math.PI / 180;
  const a = Math.pow(Math.sin((lat2 - lat1) * r / 2), 2) +
    Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.pow(Math.sin((lng2 - lng1) * r / 2), 2);
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

function setSetting_(key, value) {
  const r = readAll_("Settings").filter(function (x) { return x.key === key; })[0];
  if (r) { r.value = value; save_("Settings", r); } else append_("Settings", { key: key, value: value });
}

/* ---------------- data layer: the Sheet + a fast cache ----------------
 * Reading one Sheet tab costs ~0.1–0.3 s in Apps Script, and a single screen needs ~10 tabs.
 * So all tabs are kept as ONE snapshot in CacheService (a few ms) and in memory for the request.
 * Every write goes to the Sheet first and then updates the snapshot, so the Sheet stays the source of truth.
 * Editing the Sheet by hand clears the cache (onEdit below); it also expires after CACHE_SECONDS.
 * All requests run under the script lock, so the snapshot can't go stale between two requests. */
const CACHE_SECONDS = 1800;
const CACHE_CHUNK = 24000; // characters per cache entry (entries are limited to 100 KB)
let DB_ = null, DIRTY_ = false;
const SHEETS_ = {};

function sheet_(name) {
  if (!SHEETS_[name]) {
    const book = SpreadsheetApp.getActiveSpreadsheet();
    let s = book.getSheetByName(name);
    if (!s && TABLES[name]) { // a tab added by a newer version: create it, so redeploying is all it takes
      s = book.insertSheet(name);
      s.getRange(1, 1, s.getMaxRows(), TABLES[name].length).setNumberFormat("@");
      s.getRange(1, 1, 1, TABLES[name].length).setValues([TABLES[name]]).setFontWeight("bold");
      s.setFrozenRows(1);
    }
    if (!s) throw err_("sheetMissing", name);
    SHEETS_[name] = s;
  }
  return SHEETS_[name];
}

function readSheet_(name) {
  const s = sheet_(name), cols = TABLES[name], n = s.getLastRow();
  if (n < 2) return [];
  return s.getRange(2, 1, n - 1, cols.length).getDisplayValues().map(function (r, i) {
    const o = { _row: i + 2 };
    cols.forEach(function (c, j) { o[c] = String(r[j]).trim(); });
    return o;
  });
}

function db_() {
  if (DB_) return DB_;
  try {
    const c = CacheService.getScriptCache(), count = Number(c.get("db_n"));
    if (count > 0) {
      const keys = [];
      for (let i = 0; i < count; i++) keys.push("db_" + i);
      const parts = c.getAll(keys);
      if (keys.every(function (k) { return parts[k] != null; })) {
        DB_ = JSON.parse(keys.map(function (k) { return parts[k]; }).join(""));
        if (Object.keys(TABLES).every(function (t) { return Array.isArray(DB_[t]); })) return DB_;
      }
    }
  } catch (e) { /* fall back to the Sheet */ }
  DB_ = {};
  Object.keys(TABLES).forEach(function (name) { DB_[name] = readSheet_(name); });
  DIRTY_ = true;
  return DB_;
}

function flushCache_() {
  if (!DB_ || !DIRTY_) return;
  const json = JSON.stringify(DB_), entries = {};
  let i = 0;
  for (let p = 0; p < json.length; p += CACHE_CHUNK) entries["db_" + (i++)] = json.slice(p, p + CACHE_CHUNK);
  entries.db_n = String(i);
  try { CacheService.getScriptCache().putAll(entries, CACHE_SECONDS); }
  catch (e) { clearCache_(); }
  DIRTY_ = false;
}

function clearCache_() {
  try { CacheService.getScriptCache().remove("db_n"); } catch (e) {}
  DB_ = null;
  DIRTY_ = false;
}

// Runs automatically when someone edits the Sheet by hand, so the app sees the change right away.
function onEdit() { clearCache_(); }
// Run this from the editor after deleting/inserting rows by hand (those don't trigger onEdit).
function refreshCache() { clearCache_(); Logger.log("Cache cleared. The next request reads the Sheet again."); }

function readAll_(name) {
  return (db_()[name] || []).map(function (r) { return Object.assign({}, r); });
}

function writeRow_(name, rowNum, obj, isNew) {
  const s = sheet_(name), cols = TABLES[name];
  const vals = cols.map(function (c) { return obj[c] == null ? "" : String(obj[c]); });
  if (rowNum > s.getMaxRows()) s.insertRowsAfter(s.getMaxRows(), 200);
  const range = s.getRange(rowNum, 1, 1, cols.length);
  if (isNew) range.setNumberFormat("@"); // keep phone numbers, times and dates as plain text
  range.setValues([vals]);
  const rows = db_()[name], row = { _row: rowNum };
  cols.forEach(function (c, j) { row[c] = vals[j].trim(); });
  const at = rows.map(function (r) { return r._row; }).indexOf(rowNum);
  if (at >= 0) rows[at] = row; else rows.push(row);
  DIRTY_ = true;
}

function save_(name, obj) { writeRow_(name, obj._row, obj, false); }

function append_(name, obj) {
  const last = db_()[name].reduce(function (m, r) { return Math.max(m, r._row); }, 1);
  writeRow_(name, last + 1, obj, true);
}

function deleteRow_(name, rowNum) {
  sheet_(name).deleteRow(rowNum);
  DB_[name] = db_()[name].filter(function (r) { return r._row !== rowNum; })
    .map(function (r) { if (r._row > rowNum) r._row--; return r; });
  DIRTY_ = true;
}

function deleteWhere_(name, pred) {
  const rows = readAll_(name).filter(pred).sort(function (a, b) { return b._row - a._row; });
  rows.forEach(function (r) { deleteRow_(name, r._row); });
}

/* ---------------- small utils ---------------- */

// Errors travel as short codes ("@code|param|…"); the web page shows them in the user's language.
function err_(code) {
  return new Error("@" + [code].concat(Array.prototype.slice.call(arguments, 1)).join("|"));
}

function today_() { return Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd"); }
function now_() { return Utilities.formatDate(new Date(), TZ, "HH:mm"); }
function isDate_(d) { return /^\d{4}-\d{2}-\d{2}$/.test(String(d || "")); }
function toMin_(t) { return Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)); }
function pad2_(n) { return String(n).padStart(2, "0"); }
function weekday_(ds) { return new Date(Date.parse(ds + "T12:00:00Z")).getUTCDay(); }

// "1995-03-25" or "03-25" -> "03-25" (the year is never stored)
function normBirthday_(v) {
  v = String(v || "").trim();
  if (!v) return "";
  const m = /^(?:\d{4}-)?(\d{2})-(\d{2})$/.exec(v);
  if (!m || +m[1] < 1 || +m[1] > 12 || +m[2] < 1 || +m[2] > new Date(Date.UTC(2024, +m[1], 0)).getUTCDate()) throw err_("badBirthday"); // 2024: leap year, so 29 Feb is fine
  return m[1] + "-" + m[2];
}
function newId_() { return "m" + Utilities.getUuid().replace(/-/g, "").slice(0, 10); }

function checkTime_(t) {
  t = String(t || "").trim();
  if (!t) return "";
  if (!/^([01]\d|2[0-3]):[0-5]\d(:\d\d)?$/.test(t)) throw err_("badTime");
  return t.slice(0, 5);
}

function checkPin_(p) {
  p = String(p || "");
  if (!/^\d{4}$/.test(p)) throw err_("pinFormat");
  return p;
}

// "+20 10 1234 5678", "01012345678", "00201012345678" -> "201012345678"
function normPhone_(p) {
  let d = String(p || "").replace(/\D/g, "");
  if (d.indexOf("00") === 0) d = d.slice(2);
  if (d.length === 11 && d.charAt(0) === "0") d = "20" + d.slice(1);
  if (d.length === 10 && d.charAt(0) === "1") d = "20" + d;
  return d;
}
