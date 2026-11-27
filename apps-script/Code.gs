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
const DEFAULT_SETTINGS = { start: "10:30", end: "17:00", grace: "15", workdays: "1,3", quizDays: "3" }; // office Mon + Wed, tech question on Wed
const EX_TYPES = ["leave", "sick", "remote", "trip", "perm", "holiday"];
const EX_SELF = ["leave", "perm", "sick", "remote"]; // what members may add for themselves
const EXCUSED = ["leave", "sick", "remote", "trip", "holiday"]; // a missed office day with one of these isn't "absent"
const MOODS = ["coffee", "rocket", "zombie", "traffic"];
const AVATARS = ["🦊", "🐼", "🦁", "🐯", "🐸", "🐵", "🐧", "🦉", "🐙", "🦄", "🐝", "🐢", "🐳", "🦖", "🐱", "🐶", "🤖", "👾", "🧙", "🥷", "🦸", "🧑‍💻", "🍉", "🌵"];
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
// New columns are only ever added at the END of a table, so existing sheets keep working.
const TABLES = {
  Members: ["id", "name", "phone", "role", "pinHash", "salt", "fails", "lockUntil", "active", "birthday", "avatar"],
  Attendance: ["date", "memberId", "in", "out", "updatedBy", "updatedAt", "mood"],
  Exceptions: ["id", "memberId", "type", "from", "to", "note", "addedBy"],
  Sessions: ["tokenHash", "memberId", "expires"],
  Settings: ["key", "value"],
  Fives: ["date", "from", "to", "seen"],
  Questions: ["topic", "question", "a", "b", "c", "d", "answer", "explain", "discuss", "intro", "link"],
  Answers: ["date", "memberId", "choice", "correct"],
  Gifts: ["month", "memberId", "givenBy", "givenAt"],
  Rsvp: ["date", "memberId", "kind"] // who joins breakfast / coffee on the roof
};
const RSVP_KINDS = ["breakfast", "coffee"];

/* ---------------- entry points ---------------- */

function doGet() {
  return ContentService.createTextOutput("Team RTO API is running.");
}

function doPost(e) {
  let out;
  const lock = LockService.getScriptLock();
  try {
    const req = JSON.parse((e && e.postData && e.postData.contents) || "{}");
    const fn = ACTIONS[req.action];
    if (!fn) throw err_("unknownAction");
    lock.waitLock(20000);
    out = Object.assign({ ok: true }, fn(req));
  } catch (err) {
    out = { ok: false, error: String((err && err.message) || err) };
  } finally {
    try { flushCache_(); } catch (x) { /* cache is only an optimisation */ }
    try { lock.releaseLock(); } catch (x) { /* not held */ }
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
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
      upsertAtt_(me.id, date, { in: time }, me);
    } else if (req.kind === "out") {
      if (!cur || !cur.in) throw err_("checkInFirst");
      upsertAtt_(me.id, date, { out: time }, me);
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
    if (readAll_("Fives").some(function (f) { return f.date === today && f.from === me.id && f.to === to; })) throw err_("fiveDone");
    append_("Fives", { date: today, from: me.id, to: to, seen: "" });
    return state_(me, req.day);
  },

  answerQuiz: function (req) {
    const me = auth_(req), today = today_(), s = settings_(), qs = questions_();
    if (!qs.length) throw err_("noQuestions");
    if (s.quizDays.indexOf(weekday_(today)) < 0) throw err_("notQuizDay");
    const choice = String(req.choice || "").toLowerCase();
    if (!/^[abcd]$/.test(choice)) throw err_("pickAnswer");
    if (readAll_("Answers").some(function (a) { return a.date === today && a.memberId === me.id; })) throw err_("answered");
    const correct = choice === questionFor_(today, qs, s.quizDays).answer;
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
    append_("Exceptions", { id: newId_(), memberId: memberId, type: req.type, from: from, to: to,
      note: String(req.note || "").trim().slice(0, 200), addedBy: me.id });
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
    return { id: x.id, memberId: x.memberId, type: x.type, from: x.from, to: x.to || x.from, note: x.note, addedBy: x.addedBy };
  });
  if (!isLead) {
    // Members see: their own full history + everyone's times for the viewed day.
    att = att.filter(function (a) { return a.memberId === me.id || a.date === d; });
    ex = ex.filter(function (x) {
      return x.memberId === me.id || x.memberId === "all" || (x.from <= d && d <= x.to);
    }).map(function (x) {
      return x.memberId === me.id || x.memberId === "all" ? x : { id: x.id, memberId: x.memberId, type: x.type, from: x.from, to: x.to, note: "" };
    });
  }
  const qs = questions_();
  // High-fives: new ones are delivered once, then marked as seen.
  const fives = readAll_("Fives");
  const fresh = fives.filter(function (f) { return f.to === me.id && !f.seen; });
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
    fivesNew: fresh.map(function (f) { return f.from; }),
    fivesGiven: fives.filter(function (f) { return f.from === me.id && f.date === today; }).map(function (f) { return f.to; }),
    quiz: quizInfo_(me, today, qs),
    quizOn: qs.length > 0 && settings_().quizDays.length > 0,
    social: social_(),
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

function quizInfo_(me, today, qs) {
  if (!qs.length) return null;
  const s = settings_();
  if (!s.quizDays.length) return null;
  if (s.quizDays.indexOf(weekday_(today)) < 0) {
    const d = new Date(Date.parse(today + "T12:00:00Z"));
    do { d.setUTCDate(d.getUTCDate() + 1); } while (s.quizDays.indexOf(d.getUTCDay()) < 0);
    return { open: false, next: d.toISOString().slice(0, 10) };
  }
  const q = questionFor_(today, qs, s.quizDays);
  const todays = readAll_("Answers").filter(function (a) { return a.date === today; });
  const mine = todays.filter(function (a) { return a.memberId === me.id; })[0];
  const out = { open: true, date: today, topic: q.topic, question: q.question, options: [q.a, q.b, q.c, q.d], intro: q.intro,
    answered: todays.length, right: todays.filter(function (a) { return a.correct === "yes"; }).length };
  // The answer is only revealed after you answer (the lead sees it right away to run the discussion).
  if (mine || me.role === "lead") Object.assign(out, { my: mine ? mine.choice : "", answer: q.answer, explain: q.explain, discuss: q.discuss,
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
  const fives = readAll_("Fives").filter(inMonth);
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
    let came = 0, missed = 0, qRight = 0, qNeed = 0;
    officeDates.forEach(function (d) {
      if (attBy[m.id + "|" + d]) came++;
      else if (d !== today && !excusedOn_(exAll, m.id, d)) missed++;
    });
    quizDates.forEach(function (d) {
      const a = ansBy[m.id + "|" + d];
      if (a) { qNeed++; if (a.correct === "yes") qRight++; }
      else if (d !== today && !excusedOn_(exAll, m.id, d)) qNeed++;
    });
    return { id: m.id, name: m.name, came: came, missed: missed, quizRight: qRight, quizNeeded: qNeed,
      champion: m.role !== "lead" && came > 0 && missed === 0 && qRight === qNeed,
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
      birthdays: members.filter(function (m) { return m.birthday && m.birthday.slice(0, 2) === month.slice(5, 7); }).map(function (m) { return m.name.split(" ")[0]; })
    },
    me: {
      visits: mine.length,
      favArrival: mine.length ? mode(mine.map(function (a) { return round5(a.in); })).v : "",
      topMood: mode(myMoods).v, moodCount: mode(myMoods).n,
      fivesGiven: fives.filter(function (f) { return f.from === me.id; }).length,
      fivesReceived: fives.filter(function (f) { return f.to === me.id; }).length,
      quizRight: mp.quizRight || 0, quizNeeded: mp.quizNeeded || 0,
      missed: mp.missed || 0, champion: !!mp.champion, given: !!mp.given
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
    workdays: String(v.workdays).split(",").filter(function (x) { return x.trim() !== ""; }).map(Number)
  };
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
    const s = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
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
  if (!m || +m[1] < 1 || +m[1] > 12 || +m[2] < 1 || +m[2] > 31) throw err_("badBirthday");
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
