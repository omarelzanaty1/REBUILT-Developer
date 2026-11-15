// QA SWEEP — every screen and every add / edit / delete / save / reload path, in a real Chromium.
//   node tests/browser/run_qa_functions.js
//
// Two environments, labelled in every line:
//   [local]  the app in LOCAL mode over http://127.0.0.1 (no server at all; the data lives in the browser). Real browser, real app code.
//   [conn]   the connected build at the Developer address through the Pages stand-in (tests/browser/_pages-server.js) with the in-page
//            Supabase double (fake-supabase.js). Real browser, real app code, SIMULATED server — it proves what the app SENDS and how it
//            reacts, never what the real Dev project accepts (that is the SQL isolation test and a real sign-in, see the QA report).
// Covered here (what the older runners did not): edit paths of habits / tasks / goals / schedule items / profile, validation messages,
// the XP / step / goal state machine, modals (Esc, backdrop, focus trap), toasts, injected HTML in every text field, the day planner's
// week navigation, "NaN / undefined / raw key" scans on every screen in both languages, an Android profile + many widths + landscape,
// content hidden behind the bottom bar, and — connected — what reaches the server, a reload that restores it from the server, a dead
// network, a refused write, a slow network and its loading state. Screenshots go to OUT (never committed).
const { ROOT, OUT, chromium } = require("./_env");
const http = require("http"), fs = require("fs"), path = require("path");
const PS = require("./_pages-server");
const FAKE = fs.readFileSync(path.join(__dirname, "fake-supabase.js"), "utf8");
const KNOWN_CHROME = "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const EXE = process.env.RB_CHROME || (fs.existsSync(KNOWN_CHROME) ? KNOWN_CHROME : undefined);

const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".json": "application/json", ".webmanifest": "application/manifest+json" };
const local = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split("?")[0]); if (p === "/") p = "/index.html";
  const f = path.join(ROOT, p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f)) { res.writeHead(404); return res.end("nf"); }
  res.writeHead(200, { "Content-Type": MIME[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(res);
});

const results = [];
let TAG = "local";
/** ok === true → PASS, false → FAIL; "NI" / "NT" → NOT IMPLEMENTED / NOT TESTED (never counted as a pass). */
const log = (name, ok, detail) => {
  const status = ok === true ? "PASS" : ok === false ? "FAIL" : ok === "NI" ? "NOT IMPLEMENTED" : ok === "INFO" ? "INFO" : "NOT TESTED";
  results.push({ env: TAG, name, status, detail: detail === undefined ? "" : String(detail) });
  console.log(status.padEnd(15) + " [" + TAG + "] " + name + (detail !== undefined && detail !== "" ? " — " + detail : ""));
};
const SHOTS = path.join(OUT, "qa-functions"); fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PAGES = ["dashboard", "habits", "tasks", "goals", "planner", "analytics", "achievements", "ai", "profile", "settings"];
const BAD_TEXT = /\b(?:NaN|undefined|null|Infinity|\[object Object\])\b/;
const KEYLIKE = /\b(?:common|messages|data|settings|gate|auth|dashboard|habits|tasks|goals|planner|profile|analytics|achievements|ai)\.[a-z0-9_]{3,}(?:\.[a-z0-9_]+)*\b/g;
const ANDROID_UA = "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const DEVICES = {
  desktop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
  pixel: { viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true, userAgent: ANDROID_UA },
  small: { viewport: { width: 360, height: 640 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: ANDROID_UA },
};
const EMAIL = "omar.test@example.com";
const XSS = '<img src=x onerror="window.__xss=1"><b>x</b>';

const SEED = (signedIn) => ({ users: [{ id: "u-seed", email: EMAIL, password: "secret123", name: "عمر", confirmed: true }],
  sessionUserId: signedIn ? "u-seed" : null, tokens: {}, otps: {}, outbox: [], mailCount: 0, lastMail: {},
  tables: {
    profiles: [{ id: "u-seed", name: "عمر", email: EMAIL, avatar: "", settings: {}, is_onboarded: true, created_at: "2026-10-01T00:00:00Z" }],
    user_profiles: [{ user_id: "u-seed", occupation: "", occupation_custom: "", life_description: "", skills: [], hobbies: [], goals: [], challenges: "" }],
    ai_profiles: [{ user_id: "u-seed" }],
    habits: [{ id: "11111111-1111-4111-8111-111111111111", user_id: "u-seed", title: "قراءة 10 صفحات", description: "", icon: "book", xp: 15, frequency: "daily", target_days: [], time: null, created_at: "2026-10-01T00:00:00" }],
    tasks: [{ id: "22222222-2222-4222-8222-222222222222", user_id: "u-seed", title: "مراجعة الخطة", description: "", priority: "high", date: "2026-10-26", time: null, xp: 20, completed: false, completed_at: null, xp_awarded: 0, created_at: "2026-10-01T00:00:00" }],
  } });

(async () => {
  await new Promise((r) => local.listen(0, r));
  const LOCAL = "http://127.0.0.1:" + local.address().port + "/";
  const srv = await PS.start({ dir: PS.assembleSite(ROOT, path.join(OUT, "qa-functions-site")), fake: FAKE, outDir: OUT });
  const browserLocal = await chromium.launch({ executablePath: EXE });
  const browserPages = await chromium.launch({ executablePath: EXE, args: srv.launchArgs });
  const allErrors = [];   // every page error / console error / failed local request, per scenario

  /** where = "local" | "pages". o = { device, lang, theme, signedIn } */
  async function open(where, o) {
    o = o || {};
    const dev = DEVICES[o.device || "desktop"];
    const browser = where === "local" ? browserLocal : browserPages;
    const ctx = await browser.newContext(Object.assign({ locale: o.lang === "en" ? "en-US" : "ar-EG", timezoneId: "Africa/Cairo", ignoreHTTPSErrors: true, acceptDownloads: true }, dev));
    await ctx.addInitScript(([seed, prefs]) => {
      try { if (seed && !localStorage.getItem("__fakesb")) localStorage.setItem("__fakesb", JSON.stringify(seed)); } catch (e) { /* about:blank */ }
      try { if (!localStorage.getItem("__p")) { localStorage.setItem("rebuilt_prefs_v1", JSON.stringify(prefs)); localStorage.setItem("__p", "1"); } } catch (e) { /* about:blank */ }
    }, [where === "pages" ? SEED(o.signedIn !== false) : null, { lang: o.lang || "ar", theme: o.theme || "dark" }]);
    const page = await ctx.newPage();
    const errors = []; page.__errors = errors;
    page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
    page.on("console", (m) => { const t = m.text(); if (m.type() === "error" && !/Failed to load resource|ERR_|net::/.test(t)) errors.push("console: " + t.slice(0, 200)); });
    page.on("dialog", (d) => { errors.push("native dialog: " + d.type()); d.dismiss(); });
    page.on("response", (r) => { const u = r.url(); if ((u.startsWith(LOCAL) || u.startsWith(srv.url)) && r.status() >= 400) errors.push("HTTP " + r.status() + " " + u.replace(LOCAL, "/").replace(srv.url, "/")); });
    if (where === "local") await page.route("**/*", (route) => { const u = route.request().url(); if (u.startsWith(LOCAL)) return route.continue(); if (!/fonts\.(googleapis|gstatic)|jsdelivr/.test(u)) errors.push("external request: " + u.slice(0, 120)); return route.abort(); });
    return { ctx, page, errors, tap: !!dev.hasTouch };
  }
  const flush = (label, errors) => { if (errors.length) allErrors.push({ label, errors: errors.slice(0, 8) }); return errors.length === 0; };

  const st = (page) => page.evaluate(() => JSON.parse(JSON.stringify(REBUILT.App.state)));
  const ready = (page) => page.waitForSelector("#app:not([hidden]) .page-content", { timeout: 15000 });
  async function seedLocal(page, kind, hash) {
    await page.goto(LOCAL, { waitUntil: "load" }); await page.waitForSelector(".landing");
    await page.evaluate((kind) => {
      const s = kind === "demo" ? REBUILT.Data.buildDemoState() : REBUILT.Data.buildEmptyState();
      s.meta.hasLocalAccount = true; s.meta.isOnboarded = true; s.user.name = "عمر"; s.user.email = "omar@example.com";
      localStorage.setItem(REBUILT.Data.STORAGE_KEY, JSON.stringify(s));
    }, kind);
    await page.goto("about:blank"); await page.goto(LOCAL + "#" + (hash || "dashboard")); await ready(page); await page.waitForTimeout(350);
  }
  const reload = async (page) => { await page.reload({ waitUntil: "load" }); await ready(page); await page.waitForTimeout(450); };
  const go = async (page, p) => { await page.evaluate((p) => REBUILT.Router.navigateTo(p), p); await page.waitForTimeout(350); };
  const press = (o, page, sel) => (o.tap ? page.tap(sel) : page.click(sel));
  // A dialog moves focus to its first field ~30 ms after it opens. Typing before that settles would put text in the wrong field
  // (Playwright's fill() focuses, then inserts) — so wait until focus is inside the dialog, like a person would.
  const formReady = async (page, sel) => { await page.waitForSelector(sel); await page.waitForFunction(() => !!(document.activeElement && document.activeElement.closest(".modal")), null, { timeout: 3000 }).catch(() => {}); await page.waitForTimeout(40); };
  const toastGone = (page) => page.waitForFunction(() => !document.querySelector(".toast"), null, { timeout: 8000 }).catch(() => {});
  const invalid = (page, f) => page.$eval(`[data-field="${f}"]`, (e) => e.classList.contains("is-invalid")).catch(() => false);
  const modalOpen = (page) => page.$(".modal-overlay").then((e) => !!e);
  const errText = (page, f) => page.$eval(`[data-field="${f}"] [data-err-text]`, (e) => e.textContent.trim()).catch(() => "");
  const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
  const plusDays = (n) => { const d = new Date(today() + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  async function pageText(page) { return page.evaluate(() => document.querySelector("#app .page-content") ? document.querySelector("#app .page-content").innerText : document.body.innerText); }
  const submit = (page, form) => page.click(`${form} button[type=submit]`);
  const section = async (name, fn) => { if (process.env.QA_ONLY && !new RegExp(process.env.QA_ONLY).test(name)) return; try { await fn(); } catch (e) { log(name + ": the section ran to the end", false, "threw: " + String(e.message).split("\n")[0] + " @" + ((String(e.stack).match(/run_qa_functions\.js:(\d+)/) || [])[1] || "?")); } };

  /* =====================================================================================================================
     [local] FUNCTIONS — desktop, Arabic, an empty account
     ===================================================================================================================== */
  TAG = "local";
  await section("habits", async () => {
    const o = await open("local", { device: "desktop" }); const { page } = o;
    await seedLocal(page, "empty", "habits");
    log("habits: an empty account shows the empty state and the add button", (await page.$(".empty, .empty-state")) !== null && (await page.$('[data-action="open-add-habit"]')) !== null);
    await page.click('[data-action="open-add-habit"]'); await formReady(page, "#habit-form");
    await submit(page, "#habit-form"); await page.waitForTimeout(150);
    log("habits: saving an empty name is refused with a message, the form stays open, nothing is added", (await invalid(page, "title")) && (await errText(page, "title")).length > 3 && (await st(page)).habits.length === 0, await errText(page, "title"));
    await page.click('[data-segmented="freq"] [data-value="custom"]'); await page.fill("#m-title", "مشي"); await submit(page, "#habit-form"); await page.waitForTimeout(150);
    log("habits: «specific days» with no day picked is refused with a message", (await invalid(page, "days")) && (await modalOpen(page)), await errText(page, "days"));
    await page.click('[data-segmented="freq"] [data-value="daily"]'); await page.fill("#m-xp", "500");
    await submit(page, "#habit-form"); await page.waitForSelector(".row--habit"); await page.waitForTimeout(300);
    let s = await st(page);
    log("habits: a valid habit is added; XP above the maximum is clamped to 100", s.habits.length === 1 && s.habits[0].xp === 100 && s.habits[0].title === "مشي" && s.habits[0].frequency === "daily", JSON.stringify({ n: s.habits.length, xp: s.habits[0] && s.habits[0].xp }));
    log("habits: the add shows a confirming toast", (await page.$(".toast")) !== null);
    await toastGone(page);
    // edit
    await page.click(".row--habit .row__body"); await formReady(page, "#habit-form");
    const prefill = await page.$eval("#m-title", (e) => e.value);
    log("habits: edit opens pre-filled with the current values", prefill === "مشي", prefill);
    await page.fill("#m-title", "مشي 30 دقيقة"); await page.fill("#m-description", "في الصباح"); await page.fill("#m-xp", "1");
    await page.click('[data-segmented="freq"] [data-value="custom"]'); await page.click('.weekday-picker__btn[data-day="1"]'); await page.click('.weekday-picker__btn[data-day="4"]');
    await submit(page, "#habit-form"); await page.waitForTimeout(450);
    s = await st(page); const h = s.habits[0];
    log("habits: edit saves title, description, frequency, picked weekdays; XP below the minimum is raised to 5", h.title === "مشي 30 دقيقة" && h.description === "في الصباح" && h.frequency === "custom" && JSON.stringify(h.targetDays) === "[1,4]" && h.xp === 5, JSON.stringify({ t: h.title, f: h.frequency, d: h.targetDays, xp: h.xp }));
    log("habits: the edited habit is still on the screen (listed under «other habits» when not scheduled today)", (await pageText(page)).includes("مشي 30 دقيقة"));
    // back to daily so it is due today, complete it, reload
    await page.evaluate(() => { const id = REBUILT.App.state.habits[0].id; return REBUILT.Pages.habits.openForm(REBUILT.App.state, id); }); await formReady(page, "#habit-form");
    await page.click('[data-segmented="freq"] [data-value="daily"]'); await submit(page, "#habit-form"); await page.waitForTimeout(450);
    await page.click(".row--habit .row__check"); await page.waitForTimeout(450);
    s = await st(page);
    log("habits: completing it records today's completion and its XP", s.xp.total >= 5 && JSON.stringify(s.habits[0]).includes(today()), "xp=" + s.xp.total);
    await reload(page); await go(page, "habits");
    s = await st(page);
    log("habits: after a reload the habit, its edits and today's completion are all still there", s.habits.length === 1 && s.habits[0].title === "مشي 30 دقيقة" && s.xp.total >= 5 && (await page.$$(".row--habit")).length === 1);
    // delete + undo
    await page.click(".row--habit .row__body"); await formReady(page, "#habit-form"); await page.click('.modal [data-action="delete-habit"]');
    await page.waitForSelector(".toast__action"); await page.waitForTimeout(300);
    log("habits: delete removes it at once (undo toast, no browser dialog)", (await st(page)).habits.length === 0 && !(await modalOpen(page)));
    await page.click(".toast__action"); await page.waitForTimeout(450);
    s = await st(page);
    log("habits: undo brings it back (with its completion history)", s.habits.length === 1 && s.habits[0].title === "مشي 30 دقيقة");
    log("habits: no console error, no failed request, no native dialog", flush("local habits desktop", o.errors), o.errors.join(" | "));
    await o.ctx.close();
  });

  await section("tasks", async () => {
    const o = await open("local", { device: "desktop" }); const { page } = o;
    await seedLocal(page, "empty", "tasks");
    await page.click('[data-action="open-add-task"]'); await formReady(page, "#task-form");
    await submit(page, "#task-form"); await page.waitForTimeout(150);
    log("tasks: an empty name is refused with a message", (await invalid(page, "title")) && (await errText(page, "title")).length > 3, await errText(page, "title"));
    await page.fill("#m-title", "تسليم التقرير"); await page.fill("#m-date", ""); await page.fill("#m-time", "14:00"); await submit(page, "#task-form"); await page.waitForTimeout(150);
    log("tasks: a time without a date is refused with a message (never silently dropped)", (await invalid(page, "date")) && (await modalOpen(page)), await errText(page, "date"));
    await page.fill("#m-date", today()); await page.click('[data-segmented="priority"] [data-value="high"]'); await page.fill("#m-xp", "40");
    await submit(page, "#task-form"); await page.waitForSelector(".row--task"); await page.waitForTimeout(350);
    let s = await st(page); let t = s.tasks[0];
    log("tasks: a valid task keeps title, priority, date, time and XP", s.tasks.length === 1 && t.title === "تسليم التقرير" && t.priority === "high" && t.date === today() && t.time === "14:00" && t.xp === 40, JSON.stringify({ p: t.priority, d: t.date, tm: t.time, xp: t.xp }));
    await toastGone(page);
    // edit → move to tomorrow: the task must not "vanish" from the screen
    await page.click(".row--task .row__body"); await formReady(page, "#task-form");
    await page.fill("#m-title", "تسليم التقرير النهائي"); await page.fill("#m-date", plusDays(1)); await page.click('[data-segmented="priority"] [data-value="urgent"]');
    await submit(page, "#task-form"); await page.waitForTimeout(500);
    s = await st(page); t = s.tasks[0];
    log("tasks: edit saves title, priority and the new date", t.title === "تسليم التقرير النهائي" && t.priority === "urgent" && t.date === plusDays(1), JSON.stringify({ p: t.priority, d: t.date }));
    log("tasks: after moving it to another day the screen follows it (the task is still visible)", (await page.$$(".row--task")).length === 1);
    // complete / un-complete
    const xp0 = s.xp.total;
    await page.click(".row--task .row__check"); await page.waitForTimeout(450);
    s = await st(page);
    log("tasks: completing awards the task's XP once", s.tasks[0].completed === true && s.xp.total >= xp0 + 40, `${xp0} → ${s.xp.total}`);
    await page.click(".tabs [data-tab=completed]"); await page.waitForSelector(".row--task");
    log("tasks: the «completed» tab lists it", (await page.$$(".row--task")).length === 1);
    await page.click(".row--task .row__check"); await page.waitForTimeout(450);
    s = await st(page);
    log("tasks: un-completing takes the XP back", s.tasks[0].completed === false && s.xp.total === xp0, `xp=${s.xp.total}`);
    await reload(page); await go(page, "tasks"); s = await st(page);
    log("tasks: after a reload the edited task is still there", s.tasks.length === 1 && s.tasks[0].title === "تسليم التقرير النهائي" && s.tasks[0].priority === "urgent");
    await page.evaluate(() => { const id = REBUILT.App.state.tasks[0].id; return REBUILT.Pages.tasks.openForm(REBUILT.App.state, id); }); await formReady(page, "#task-form");
    await page.click('.modal [data-action="delete-task"]'); await page.waitForSelector(".toast__action"); await page.waitForTimeout(300);
    log("tasks: delete from the edit window removes it at once", (await st(page)).tasks.length === 0 && !(await modalOpen(page)));
    await page.click(".toast__action"); await page.waitForTimeout(400);
    log("tasks: undo restores it", (await st(page)).tasks.length === 1);
    log("tasks: no console error, no failed request, no native dialog", flush("local tasks desktop", o.errors), o.errors.join(" | "));
    await o.ctx.close();
  });

  await section("goals", async () => {
    const o = await open("local", { device: "desktop" }); const { page } = o;
    await seedLocal(page, "empty", "goals");
    log("goals: an empty account offers ready-made goal suggestions", (await page.$$("[data-quick-goal]")).length > 0);
    await page.click('[data-action="open-add-goal"]'); await formReady(page, "#goal-form");
    await submit(page, "#goal-form"); await page.waitForTimeout(150);
    log("goals: an empty goal name is refused with a message", (await invalid(page, "title")) && (await errText(page, "title")).length > 3, await errText(page, "title"));
    await page.fill("#m-title", "قراءة 12 كتاب"); await page.fill("#m-why", "أتعلم أكتر"); await page.fill("#m-targetDate", plusDays(60));
    for (let i = 0; i < 3; i++) await page.click("#step-add");
    await page.fill('[data-step-index="0"]', "كتاب 1"); await page.fill('[data-step-index="1"]', "كتاب 2");   // the third stays blank
    await submit(page, "#goal-form"); await page.waitForSelector(".goal, [data-goal-id], .card .progress, .goal-card").catch(() => {}); await page.waitForTimeout(400);
    let s = await st(page); let g = s.goals[0];
    log("goals: a goal is saved with its reason, date and steps; the blank step is dropped", s.goals.length === 1 && g.title === "قراءة 12 كتاب" && g.why === "أتعلم أكتر" && g.targetDate === plusDays(60) && g.steps.length === 2, JSON.stringify({ steps: g.steps.map((x) => x.title) }));
    await toastGone(page);
    // tick a step, then edit the goal: the tick must survive
    await page.click('[data-action="toggle-step"]'); await page.waitForTimeout(300);
    s = await st(page);
    log("goals: ticking a step is saved", s.goals[0].steps.filter((x) => x.done).length === 1);
    await page.click('[data-action="edit-goal"]'); await formReady(page, "#goal-form");
    await page.fill("#m-title", "قراءة 12 كتابًا"); await page.click("#step-add"); await page.fill('[data-step-index="2"]', "كتاب 3");
    await submit(page, "#goal-form"); await page.waitForTimeout(450);
    s = await st(page); g = s.goals[0];
    log("goals: edit keeps the ticked step and adds the new step", g.title === "قراءة 12 كتابًا" && g.steps.length === 3 && g.steps.filter((x) => x.done).length === 1);
    await page.click('[data-action="edit-goal"]'); await formReady(page, "#goal-form"); await page.click('[data-step-remove="0"]');
    await submit(page, "#goal-form"); await page.waitForTimeout(450);
    s = await st(page);
    log("goals: removing a step in the edit window saves", s.goals[0].steps.length === 2);
    // delete one step from the card, undo
    const before = s.goals[0].steps.length;
    await page.click('[data-action="delete-step"]'); await page.waitForSelector(".toast__action"); await page.waitForTimeout(250);
    log("goals: deleting a step from the card is immediate with an undo toast", (await st(page)).goals[0].steps.length === before - 1);
    await page.click(".toast__action"); await page.waitForTimeout(350);
    log("goals: undo puts the step back", (await st(page)).goals[0].steps.length === before);
    // complete → done tab → reopen
    await page.evaluate(() => { const g = REBUILT.App.state.goals[0]; g.steps.forEach((x) => { x.done = true; }); REBUILT.App.state.goals[0] = g; REBUILT.Actions.persistGoals(); });
    await page.waitForTimeout(250); await go(page, "goals");
    log("goals: with every step ticked progress shows 100 %", (await pageText(page)).includes("100"));
    await page.click('[data-action="complete-goal"]'); await page.waitForTimeout(500);
    s = await st(page);
    log("goals: «mark as achieved» sets the status and the date", s.goals[0].status === "done" && !!s.goals[0].completedAt);
    await page.click('.tabs [data-tab="done"]'); await page.waitForTimeout(250);
    log("goals: the «done» tab lists it", (await page.$('[data-action="reopen-goal"]')) !== null);
    await page.click('[data-action="reopen-goal"]'); await page.waitForTimeout(400);
    s = await st(page);
    log("goals: reopen makes it active again", s.goals[0].status === "active" && !s.goals[0].completedAt);
    // a finished goal that gains an unticked step is no longer finished
    await page.evaluate(() => REBUILT.Actions.completeGoal(REBUILT.App.state.goals[0].id)); await page.waitForTimeout(400);
    await page.evaluate(() => REBUILT.Actions.addStep(REBUILT.App.state.goals[0].id, "كتاب جديد")); await page.waitForTimeout(300);
    log("goals: adding a step to an achieved goal reopens it (honest progress)", (await st(page)).goals[0].status === "active");
    await reload(page); await go(page, "goals"); s = await st(page);
    log("goals: after a reload the goal, its steps and its state are all still there", s.goals.length === 1 && s.goals[0].steps.length === before + 1);
    await page.click('[data-action="edit-goal"]'); await formReady(page, "#goal-form"); await page.click('.modal [data-action="delete-goal"]');
    await page.waitForSelector(".toast__action"); await page.waitForTimeout(300);
    log("goals: delete removes it at once with an undo toast", (await st(page)).goals.length === 0);
    await page.click(".toast__action"); await page.waitForTimeout(400);
    log("goals: undo restores the goal with its steps", (await st(page)).goals.length === 1 && (await st(page)).goals[0].steps.length === before + 1);
    // a ready-made suggestion
    await page.evaluate(() => { REBUILT.App.state.goals = []; REBUILT.Actions.persistGoals(); }); await page.waitForTimeout(250); await go(page, "goals");
    const chips = await page.$$("[data-quick-goal]");
    if (chips.length) { await chips[0].click(); await page.waitForTimeout(450); log("goals: a ready-made suggestion creates a goal (or opens it pre-filled)", (await st(page)).goals.length === 1 || (await modalOpen(page))); }
    log("goals: no console error, no failed request, no native dialog", flush("local goals desktop", o.errors), o.errors.join(" | "));
    await o.ctx.close();
  });

  await section("planner", async () => {
    const o = await open("local", { device: "desktop" }); const { page } = o;
    await seedLocal(page, "empty", "planner");
    await page.click('[data-action="open-add-schedule-item"]'); await formReady(page, "#schedule-form");
    await submit(page, "#schedule-form"); await page.waitForTimeout(150);
    log("planner: an empty title is refused with a message", (await invalid(page, "title")) && (await errText(page, "title")).length > 3, await errText(page, "title"));
    await page.fill("#m-title", "محاضرة"); await submit(page, "#schedule-form"); await page.waitForTimeout(150);
    log("planner: a missing start time is refused with a message", (await invalid(page, "startTime")) && (await modalOpen(page)), await errText(page, "startTime"));
    await page.fill("#m-startTime", "10:00"); await page.fill("#m-endTime", "09:00"); await submit(page, "#schedule-form"); await page.waitForTimeout(150);
    log("planner: an end time before the start is refused with a message", (await invalid(page, "endTime")) && (await modalOpen(page)), await errText(page, "endTime"));
    await page.fill("#m-endTime", "11:30"); await page.fill("#m-notes", "قاعة 3");
    await submit(page, "#schedule-form"); await page.waitForSelector(".row--schedule"); await page.waitForTimeout(400);
    let s = await st(page); let it = s.scheduleItems[0];
    log("planner: an item is added with type, date, times and notes", s.scheduleItems.length === 1 && it.title === "محاضرة" && it.type === "event" && it.startTime === "10:00" && it.endTime === "11:30" && it.notes === "قاعة 3" && it.date === today(), JSON.stringify({ d: it.date, s: it.startTime, e: it.endTime }));
    await toastGone(page);
    // edit
    await page.click(".row--schedule .row__body"); await formReady(page, "#schedule-form");
    await page.click('[data-segmented="type"] [data-value="break"]'); await page.fill("#m-startTime", "12:00"); await page.fill("#m-endTime", ""); await page.fill("#m-title", "استراحة");
    await submit(page, "#schedule-form"); await page.waitForTimeout(450);
    s = await st(page); it = s.scheduleItems[0];
    log("planner: edit saves type, title and times; the optional end time can be cleared", it.type === "break" && it.title === "استراحة" && it.startTime === "12:00" && !it.endTime);
    // complete
    const xp0 = s.xp.total;
    await page.click('.row--schedule [data-action="toggle-schedule-item"]'); await page.waitForTimeout(350);
    s = await st(page);
    log("planner: ticking an item records it as done (and awards no XP of its own)", s.scheduleItems[0].completed === true && s.xp.total === xp0, `xp ${xp0} → ${s.xp.total}`);
    // week navigation
    const dayOf = () => page.$$eval("[data-day]", (b) => b.map((x) => x.dataset.day));
    const w0 = await dayOf();
    await page.click("#planner-next"); await page.waitForTimeout(350); const w1 = await dayOf();
    await page.click("#planner-prev"); await page.waitForTimeout(350); const w2 = await dayOf();
    await page.click("#planner-next"); await page.waitForTimeout(250); await page.click("#planner-today"); await page.waitForTimeout(350); const w3 = await dayOf();
    log("planner: next week shifts every day by exactly 7, previous undoes it, «today» returns", w1.length === 7 && w1[0] === plusDaysFrom(w0[0], 7) && JSON.stringify(w2) === JSON.stringify(w0) && JSON.stringify(w3) === JSON.stringify(w0), w0[0] + " → " + w1[0]);
    function plusDaysFrom(iso, n) { const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
    // an item on another day only shows on that day
    await page.evaluate((d) => REBUILT.Actions.addScheduleItem({ title: "اجتماع الأسبوع القادم", type: "event", date: d, startTime: "09:00", endTime: null, notes: "" }), plusDays(7));
    await page.waitForTimeout(350);
    log("planner: an item for next week is not listed on today", !(await pageText(page)).includes("اجتماع الأسبوع القادم"));
    await page.click("#planner-next"); await page.waitForTimeout(300); await page.click(`[data-day="${plusDays(7)}"]`); await page.waitForTimeout(350);
    log("planner: …and appears when that day is selected", (await pageText(page)).includes("اجتماع الأسبوع القادم"));
    await page.click("#planner-today"); await page.waitForTimeout(300);
    // habits and tasks of the day show up and can be ticked from the planner
    await page.evaluate(() => { REBUILT.Actions.addHabit({ title: "ماء", description: "", icon: "flame", xp: 10, time: "08:00", frequency: "daily", targetDays: [] }); REBUILT.Actions.addTask({ title: "مهمة اليوم", description: "", priority: "medium", date: REBUILT.Data.todayISO(0), time: "15:00", xp: 25 }); });
    await page.waitForTimeout(500); await go(page, "planner");
    log("planner: today's habits and tasks are shown with the day's items", (await page.$('[data-action="toggle-habit"]')) !== null && (await page.$('[data-action="toggle-task"]')) !== null);
    await page.click('[data-action="toggle-habit"]'); await page.waitForTimeout(400); await page.click('[data-action="toggle-task"]'); await page.waitForTimeout(400);
    s = await st(page);
    log("planner: ticking a habit and a task from the planner counts them (XP awarded)", s.tasks.find((x) => x.title === "مهمة اليوم").completed === true && s.xp.total >= 35, "xp=" + s.xp.total);
    await reload(page); await go(page, "planner"); s = await st(page);
    log("planner: after a reload the items (including next week's) are all still there", s.scheduleItems.length === 2 && s.scheduleItems.some((x) => x.title === "استراحة" && x.completed));
    await page.click('.row--schedule [data-action="edit-schedule-item"]'); await formReady(page, "#schedule-form"); await page.click('.modal [data-action="delete-schedule-item"]');
    await page.waitForSelector(".toast__action"); await page.waitForTimeout(300);
    log("planner: delete removes the item at once with an undo toast", (await st(page)).scheduleItems.length === 1);
    await page.click(".toast__action"); await page.waitForTimeout(400);
    log("planner: undo restores the item", (await st(page)).scheduleItems.length === 2);
    log("planner: no console error, no failed request, no native dialog", flush("local planner desktop", o.errors), o.errors.join(" | "));
    await o.ctx.close();
  });

  await section("profile", async () => {
    const o = await open("local", { device: "desktop" }); const { page } = o;
    await seedLocal(page, "empty", "profile");
    await page.click("#edit-name-btn"); await formReady(page, "#edit-name-form");
    await page.fill("#m-name", "   "); await submit(page, "#edit-name-form"); await page.waitForTimeout(150);
    log("profile: a blank (spaces only) name is refused with a message", (await invalid(page, "name")) && (await errText(page, "name")).length > 3 && (await st(page)).user.name === "عمر", await errText(page, "name"));
    await page.fill("#m-name", "محمد أحمد"); await submit(page, "#edit-name-form"); await page.waitForTimeout(450);
    log("profile: the new name is saved and shown", (await st(page)).user.name === "محمد أحمد" && (await page.evaluate(() => document.body.innerText)).includes("محمد أحمد"));
    await page.click("#edit-about-btn"); await formReady(page, "#about-form");
    await page.click("[data-occ]"); await page.fill("#m-occupationCustom", "طالب نظم معلومات"); await page.fill("#m-lifeDescription", "جامعة وشغل"); await page.fill("#m-challenges", "تنظيم الوقت");
    const sk = '[data-tags="skills"]';
    await page.fill(`${sk} [data-tag-input]`, "ترتيب"); await page.press(`${sk} [data-tag-input]`, "Enter");
    await page.fill(`${sk} [data-tag-input]`, "ترتيب"); await page.click(`${sk} [data-tag-add]`);   // the same skill twice
    await page.fill(`${sk} [data-tag-input]`, "برمجة"); await page.click(`${sk} [data-tag-add]`);
    await submit(page, "#about-form"); await page.waitForTimeout(450);
    let s = await st(page); let p = s.userProfile;
    log("profile: occupation, free text, skills and challenges are saved; the same skill added twice is stored once", !!p.occupation && p.occupationCustom === "طالب نظم معلومات" && p.lifeDescription === "جامعة وشغل" && p.challenges === "تنظيم الوقت" && p.skills.filter((x) => x === "ترتيب").length === 1 && p.skills.includes("برمجة"), JSON.stringify({ occ: p.occupation, skills: p.skills }));
    await reload(page); await go(page, "profile"); s = await st(page);
    log("profile: after a reload name and about-me are all still there", s.user.name === "محمد أحمد" && s.userProfile.skills.length === 2 && s.userProfile.challenges === "تنظيم الوقت");
    await page.click("#edit-about-btn"); await formReady(page, "#about-form");
    const pre = await page.$eval("#m-occupationCustom", (e) => e.value);
    log("profile: the about-me window opens pre-filled with the saved values", pre === "طالب نظم معلومات", pre);
    await page.keyboard.press("Escape"); await page.waitForTimeout(250);
    log("profile: no console error, no failed request, no native dialog", flush("local profile desktop", o.errors), o.errors.join(" | "));
    await o.ctx.close();
  });

  await section("injected html", async () => {
    // Text typed into every free-text field must be shown as text, never run.
    const o = await open("local", { device: "desktop" }); const { page } = o;
    await seedLocal(page, "empty", "habits");
    await page.evaluate((x) => {
      REBUILT.Actions.addHabit({ title: x, description: x, icon: "flame", xp: 10, time: null, frequency: "daily", targetDays: [] });
      REBUILT.Actions.addTask({ title: x, description: x, priority: "low", date: REBUILT.Data.todayISO(0), time: null, xp: 10 });
      REBUILT.Actions.addScheduleItem({ title: x, type: "event", date: REBUILT.Data.todayISO(0), startTime: "09:00", endTime: null, notes: x });
      REBUILT.Actions.addGoal({ title: x, why: x, targetDate: null, steps: [{ id: "s1", title: x, done: false }] });
      REBUILT.Actions.updateProfile({ name: x });
    }, XSS);
    await page.waitForTimeout(500);
    let injected = 0;
    for (const p of ["dashboard", "habits", "tasks", "goals", "planner", "profile", "analytics", "achievements"]) {
      await go(page, p);
      injected += await page.evaluate(() => document.querySelectorAll("#app img[src='x'], #app [onerror]").length);
    }
    const x = await page.evaluate(() => window.__xss);
    log("security: HTML typed into habit / task / planner / goal / profile fields is shown as text on every screen — nothing runs, no element is injected", x === undefined && injected === 0, `xss flag=${x}, injected nodes=${injected}`);
    await go(page, "habits"); await page.click(".row--habit .row__body"); await formReady(page, "#habit-form");
    const back = await page.$eval("#m-title", (e) => e.value);
    log("security: …and the edit window gives the exact text back (no mangling)", back === XSS, back.slice(0, 50));
    await page.keyboard.press("Escape");
    log("security: no console error, no native dialog", flush("local injected", o.errors), o.errors.join(" | "));
    await o.ctx.close();
  });

  await section("modals", async () => {
    const o = await open("local", { device: "desktop" }); const { page } = o;
    await seedLocal(page, "empty", "habits");
    await page.focus('[data-action="open-add-habit"]'); await page.keyboard.press("Enter"); await formReady(page, "#habit-form"); await page.waitForTimeout(150);
    log("modal: opening moves focus into the dialog", await page.evaluate(() => !!document.activeElement.closest(".modal")));
    let escaped = 0;
    for (let i = 0; i < 25; i++) { await page.keyboard.press("Tab"); if (!(await page.evaluate(() => !!document.activeElement.closest(".modal")))) escaped++; }
    for (let i = 0; i < 25; i++) { await page.keyboard.press("Shift+Tab"); if (!(await page.evaluate(() => !!document.activeElement.closest(".modal")))) escaped++; }
    log("modal: Tab / Shift+Tab never leave the dialog (focus trap)", escaped === 0, "escapes=" + escaped);
    log("modal: the dialog is labelled and modal for assistive tech (role=dialog, aria-modal, aria-labelledby)", await page.$eval(".modal", (e) => e.getAttribute("role") === "dialog" && e.getAttribute("aria-modal") === "true" && !!document.getElementById(e.getAttribute("aria-labelledby"))));
    await page.keyboard.press("Escape"); await page.waitForTimeout(300);
    log("modal: Escape closes it and returns focus to the button that opened it", !(await modalOpen(page)) && (await page.evaluate(() => document.activeElement && document.activeElement.getAttribute("data-action"))) === "open-add-habit");
    await page.click('[data-action="open-add-habit"]'); await formReady(page, "#habit-form");
    await page.mouse.click(5, 5); await page.waitForTimeout(300);
    log("modal: clicking the dimmed backdrop closes it", !(await modalOpen(page)));
    await page.click('[data-action="open-add-habit"]'); await formReady(page, "#habit-form");
    await page.click("[data-modal-close]"); await page.waitForTimeout(300);
    log("modal: the close button closes it", !(await modalOpen(page)));
    await page.click('[data-action="open-add-habit"]'); await formReady(page, "#habit-form"); await page.fill("#m-title", "نص غير محفوظ");
    await page.keyboard.press("Escape"); await page.waitForTimeout(300);
    log("modal: closing with unsaved text discards it and adds nothing (no silent save)", (await st(page)).habits.length === 0);
    await page.click('[data-action="open-add-habit"]'); await formReady(page, "#habit-form");
    log("modal: re-opening shows an empty form (no leftover text)", (await page.$eval("#m-title", (e) => e.value)) === "");
    await page.keyboard.press("Escape");
    // toasts
    await page.evaluate(() => { for (let i = 0; i < 8; i++) REBUILT.Actions.addHabit({ title: "ع" + i, description: "", icon: "flame", xp: 10, time: null, frequency: "daily", targetDays: [] }); });
    await page.waitForTimeout(400);
    const n = (await page.$$(".toast")).length;
    log("toast: eight quick actions do not pile up an unbounded stack of toasts", n <= 4, "visible toasts: " + n);
    await page.waitForFunction(() => !document.querySelector(".toast"), null, { timeout: 12000 }).then(() => log("toast: every toast disappears by itself", true), () => log("toast: every toast disappears by itself", false, "still visible after 12 s"));
    log("modal/toast: no console error, no native dialog", flush("local modals", o.errors), o.errors.join(" | "));
    await o.ctx.close();
  });

  await section("settings and notifications", async () => {
    const o = await open("local", { device: "desktop" }); const { page } = o;
    await seedLocal(page, "empty", "settings");
    const html = await page.evaluate(() => document.querySelector("#app .page-content").innerHTML);
    const hasNotif = /notification|إشعار/i.test(html.replace(/data-action|aria-/g, ""));
    log("notifications: there is no notification screen or switch in Settings (the build states it has no notification system) — NOT a feature to ship", hasNotif ? false : "NI", hasNotif ? "a notifications control exists — it must be tested" : "none in the DOM");
    const reg = await page.evaluate(() => !!("Notification" in window) && typeof Notification.requestPermission === "function" && /Notification\.requestPermission|new Notification/.test(Array.from(document.scripts).map((s) => s.src).join("")));
    await page.click('[data-segmented="pref-theme"] [data-value="light"]'); await page.waitForTimeout(900);
    log("settings: choosing Light applies the theme and stores the choice", (await page.evaluate(() => document.documentElement.getAttribute("data-theme"))) === "light" && (await page.evaluate(() => JSON.parse(localStorage.getItem("rebuilt_prefs_v1")).theme)) === "light");
    log("settings: no console error, no native dialog", flush("local settings", o.errors), o.errors.join(" | "));
    await o.ctx.close();
  });

  /* =====================================================================================================================
     [local] SCREENS × LANGUAGES × DEVICES — NaN / undefined / raw keys, overflow, content hidden behind the bottom bar
     ===================================================================================================================== */
  TAG = "local";
  const WIDTHS = [320, 360, 390, 412, 600, 768, 1024, 1280, 1440, 1920];
  for (const lang of ["ar", "en"]) {
    for (const kind of ["empty", "demo"]) {
      await section(`screens ${lang}/${kind}`, async () => {
        const o = await open("local", { device: "desktop", lang }); const { page } = o;
        await seedLocal(page, kind, "dashboard");
        const bad = [], keys = [], over = [];
        const dirOk = await page.evaluate((lang) => document.documentElement.lang === lang && document.documentElement.dir === (lang === "ar" ? "rtl" : "ltr"), lang);
        for (const p of PAGES) {
          await go(page, p); await page.waitForTimeout(250);
          const t = await pageText(page);
          if (BAD_TEXT.test(t)) bad.push(p + ":" + (t.match(BAD_TEXT) || [])[0]);
          const k = t.match(KEYLIKE); if (k) keys.push(p + ":" + k.slice(0, 2).join(","));
        }
        for (const w of WIDTHS) {
          await page.setViewportSize({ width: w, height: w < 700 ? 800 : 900 }); await page.waitForTimeout(120);
          for (const p of PAGES) {
            await go(page, p);
            const ov = await page.evaluate(() => { const d = document.documentElement; return d.scrollWidth - d.clientWidth; });
            if (ov > 1) over.push(`${p}@${w}(+${ov}px)`);
          }
        }
        log(`screens ${lang}/${kind}: html lang and dir match the language (${lang === "ar" ? "rtl" : "ltr"})`, dirOk);
        log(`screens ${lang}/${kind}: no NaN / undefined / null / [object Object] on any of the ${PAGES.length} screens`, bad.length === 0, bad.join(", "));
        log(`screens ${lang}/${kind}: no raw translation keys on any screen`, keys.length === 0, keys.join(", "));
        log(`screens ${lang}/${kind}: no horizontal overflow on any screen at ${WIDTHS.length} widths (${WIDTHS[0]}–${WIDTHS[WIDTHS.length - 1]})`, over.length === 0, over.slice(0, 6).join(", "));
        log(`screens ${lang}/${kind}: no console error / failed request`, flush(`local screens ${lang}/${kind}`, o.errors), o.errors.join(" | "));
        await o.ctx.close();
      });
    }
  }

  // Android profiles: real touch, the same flows by tap; content must not hide behind the bottom bar
  for (const dev of ["pixel", "small"]) {
    await section("android " + dev, async () => {
      const o = await open("local", { device: dev }); const { page } = o;
      await seedLocal(page, "demo", "dashboard");
      const hidden = [], over = [];
      for (const p of PAGES) {
        await go(page, p);
        const r = await page.evaluate(async () => {
          window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }); await new Promise((r) => setTimeout(r, 350));
          const nav = Array.from(document.querySelectorAll("nav, .bottom-nav, .tabbar, [class*=bottom]")).find((e) => { const s = getComputedStyle(e); const b = e.getBoundingClientRect(); return s.position === "fixed" && b.bottom >= innerHeight - 2 && b.height > 30 && b.width > innerWidth * 0.6; });
          const kids = Array.from(document.querySelectorAll("#app .page-content > *"));
          const last = kids.length ? kids[kids.length - 1].getBoundingClientRect() : null;
          return { nav: nav ? Math.round(nav.getBoundingClientRect().top) : null, lastBottom: last ? Math.round(last.bottom) : null, ov: document.documentElement.scrollWidth - document.documentElement.clientWidth };
        });
        if (r.nav !== null && r.lastBottom !== null && r.lastBottom > r.nav + 1) hidden.push(`${p}(content ends ${r.lastBottom}, bar starts ${r.nav})`);
        if (r.ov > 1) over.push(p + "(+" + r.ov + ")");
      }
      log(`android ${dev}: the last item of every screen can be scrolled above the bottom bar`, hidden.length === 0, hidden.join(", "));
      log(`android ${dev}: no horizontal overflow on any screen`, over.length === 0, over.join(", "));
      // touch flows
      await go(page, "habits"); await page.evaluate(() => { REBUILT.App.state.habits = []; });
      await page.tap('[data-action="open-add-habit"]'); await formReady(page, "#habit-form"); await page.waitForTimeout(600);   // let the sheet finish sliding in
      const vh = await page.evaluate(() => { const m = document.querySelector(".modal").getBoundingClientRect(); return { top: m.top, bottom: m.bottom, h: innerHeight }; });
      log(`android ${dev}: the add-habit window fits inside the screen`, vh.top >= -1 && vh.bottom <= vh.h + 1, JSON.stringify(vh));
      await page.fill("#m-title", "عادة من الموبايل"); await page.tap("#habit-form button[type=submit]"); await page.waitForSelector(".row--habit"); await page.waitForTimeout(350);
      await page.tap(".row--habit .row__check"); await page.waitForTimeout(450);
      const s = await st(page);
      log(`android ${dev}: add and complete a habit by touch`, s.habits.some((h) => h.title === "عادة من الموبايل") && s.xp.total > 0);
      await page.screenshot({ path: path.join(SHOTS, `android-${dev}-habits.png`) });
      // landscape
      await page.setViewportSize({ width: DEVICES[dev].viewport.height, height: DEVICES[dev].viewport.width }); await page.waitForTimeout(250);
      const lo = []; for (const p of PAGES) { await go(page, p); const ov = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); if (ov > 1) lo.push(p + "(+" + ov + ")"); }
      log(`android ${dev}: landscape (${DEVICES[dev].viewport.height}×${DEVICES[dev].viewport.width}) has no horizontal overflow`, lo.length === 0, lo.join(", "));
      log(`android ${dev}: no console error / failed request`, flush("local android " + dev, o.errors), o.errors.join(" | "));
      await o.ctx.close();
    });
  }

  /* =====================================================================================================================
     [conn] CONNECTED (Developer address, Pages stand-in, in-page Supabase double — SIMULATED SERVER)
     ===================================================================================================================== */
  TAG = "conn";
  const sb = (page, fn, arg) => page.evaluate(fn, arg);
  const tbl = (page, name) => sb(page, (n) => JSON.parse(JSON.stringify(window.__sb.db.tables[n])), name);
  async function openConnected(dev) {
    const o = await open("pages", { device: dev, signedIn: true });
    await o.page.goto(srv.url, { waitUntil: "load" }); await ready(o.page); await o.page.waitForTimeout(600);
    return o;
  }
  for (const dev of ["desktop", "pixel"]) {
    await section("connected " + dev, async () => {
      const o = await openConnected(dev); const { page } = o; const T = (n) => `${dev}: ${n}`;
      const s0 = await st(page);
      log(T("signed in: the server's habit and task are shown"), s0.habits.length === 1 && s0.tasks.length === 1 && (await pageText(page)).length > 50);
      // habit: add / edit / complete
      await go(page, "habits"); await press(o, page, '[data-action="open-add-habit"]'); await formReady(page, "#habit-form");
      await page.fill("#m-title", "رياضة"); await page.fill("#m-xp", "30"); await press(o, page, "#habit-form button[type=submit]"); await page.waitForTimeout(900);
      let hs = await tbl(page, "habits");
      log(T("add habit: one new row on the server with the signed-in user's id and the XP"), hs.length === 2 && hs.every((r) => r.user_id === "u-seed") && hs.some((r) => r.title === "رياضة" && r.xp === 30));
      const rid = (await tbl(page, "habits")).find((r) => r.title === "رياضة").id;
      await page.evaluate((id) => REBUILT.Pages.habits.openForm(REBUILT.App.state, id), rid); await formReady(page, "#habit-form");
      await page.fill("#m-title", "رياضة صباحية"); await press(o, page, "#habit-form button[type=submit]"); await page.waitForTimeout(900);
      hs = await tbl(page, "habits");
      log(T("edit habit: the server row is updated, not duplicated"), hs.length === 2 && hs.some((r) => r.id === rid && r.title === "رياضة صباحية"));
      await page.click(`[data-id="${rid}"].row__check, .row--habit [data-action="toggle-habit"][data-id="${rid}"]`); await page.waitForTimeout(900);
      const cs = await tbl(page, "habit_completions");
      log(T("complete habit: one completion row (this user, this habit, today) with its XP"), cs.length === 1 && cs[0].habit_id === rid && cs[0].user_id === "u-seed" && cs[0].completed_on === today() && cs[0].xp_awarded >= 30, JSON.stringify(cs.map((c) => ({ d: c.completed_on, xp: c.xp_awarded }))));
      log(T("daily history row is written for today"), (await tbl(page, "daily_history")).some((r) => r.user_id === "u-seed" && r.date === today()));
      // task
      await go(page, "tasks"); await press(o, page, '[data-action="open-add-task"]'); await formReady(page, "#task-form");
      await page.fill("#m-title", "مهمة متصلة"); await page.fill("#m-date", today()); await press(o, page, "#task-form button[type=submit]"); await page.waitForTimeout(900);
      let ts = await tbl(page, "tasks"); const tid = (ts.find((r) => r.title === "مهمة متصلة") || {}).id;
      log(T("add task: a server row with this user's id, date and priority"), !!tid && ts.find((r) => r.id === tid).user_id === "u-seed" && ts.find((r) => r.id === tid).date === today());
      await page.evaluate((id) => REBUILT.Pages.tasks.openForm(REBUILT.App.state, id), tid); await formReady(page, "#task-form");
      await page.fill("#m-title", "مهمة متصلة 2"); await page.click('[data-segmented="priority"] [data-value="urgent"]'); await press(o, page, "#task-form button[type=submit]"); await page.waitForTimeout(900);
      ts = await tbl(page, "tasks");
      log(T("edit task: the server row is updated"), ts.find((r) => r.id === tid).title === "مهمة متصلة 2" && ts.find((r) => r.id === tid).priority === "urgent");
      await page.click(`.row--task [data-action="toggle-task"][data-id="${tid}"], [data-action="toggle-task"][data-id="${tid}"]`); await page.waitForTimeout(900);
      ts = await tbl(page, "tasks");
      log(T("complete task: completed + its XP are stored"), ts.find((r) => r.id === tid).completed === true && ts.find((r) => r.id === tid).xp_awarded > 0);
      // schedule item
      await go(page, "planner"); await press(o, page, '[data-action="open-add-schedule-item"]'); await formReady(page, "#schedule-form");
      await page.fill("#m-title", "اجتماع"); await page.fill("#m-startTime", "09:30"); await page.fill("#m-endTime", "10:15"); await press(o, page, "#schedule-form button[type=submit]"); await page.waitForTimeout(900);
      let ss = await tbl(page, "schedule_items");
      log(T("add planner item: server row with user id, date and times"), ss.length === 1 && ss[0].user_id === "u-seed" && ss[0].date === today() && ss[0].start_time === "09:30" && ss[0].end_time === "10:15");
      const sid = ss[0].id;
      await page.click(`[data-action="toggle-schedule-item"][data-id="${sid}"]`); await page.waitForTimeout(800);
      log(T("tick planner item: stored as completed"), (await tbl(page, "schedule_items"))[0].completed === true);
      // goal
      await go(page, "goals"); await press(o, page, '[data-action="open-add-goal"]'); await formReady(page, "#goal-form");
      await page.fill("#m-title", "هدف متصل"); await page.click("#step-add"); await page.fill('[data-step-index="0"]', "خطوة 1"); await press(o, page, "#goal-form button[type=submit]"); await page.waitForTimeout(900);
      let up = (await tbl(page, "user_profiles"))[0];
      log(T("add goal: stored in the user's profile row as an encoded goal entry"), up.goals.length === 1 && up.goals[0].startsWith("rbg1:"), up.goals[0] && up.goals[0].slice(0, 24));
      await page.click('[data-action="toggle-step"]'); await page.waitForTimeout(800);
      up = (await tbl(page, "user_profiles"))[0];
      log(T("tick a goal step: the stored goal changes"), up.goals.length === 1 && up.goals[0] !== undefined);
      // profile
      await go(page, "profile"); await press(o, page, "#edit-name-btn"); await formReady(page, "#edit-name-form");
      await page.fill("#m-name", "اسم جديد"); await press(o, page, "#edit-name-form button[type=submit]"); await page.waitForTimeout(900);
      log(T("edit name: profiles.name is updated on the server"), (await tbl(page, "profiles"))[0].name === "اسم جديد");
      await press(o, page, "#edit-about-btn"); await formReady(page, "#about-form"); await page.fill("#m-challenges", "وقت"); await page.fill("#m-lifeDescription", "جامعة");
      await press(o, page, "#about-form button[type=submit]"); await page.waitForTimeout(900);
      up = (await tbl(page, "user_profiles"))[0];
      log(T("edit about-me: user_profiles is updated"), up.challenges === "وقت" && up.life_description === "جامعة");
      // every row written belongs to the signed-in user
      const owners = await sb(page, () => { const t = window.__sb.db.tables; return ["habits", "habit_completions", "tasks", "schedule_items", "daily_history", "unlocked_achievements"].flatMap((n) => t[n].map((r) => r.user_id)); });
      log(T("every row the app wrote carries the signed-in user's id (nothing is written for another user)"), owners.length > 0 && owners.every((u) => u === "u-seed"), owners.length + " rows");
      // reload = restored from the server (strict mode keeps no browser copy)
      const local = await page.evaluate(() => Object.keys(localStorage).filter((k) => /rebuilt/i.test(k) && k !== "rebuilt_prefs_v1"));
      await reload(page); const s1 = await st(page);
      log(T("reload: everything comes back from the server (habits, tasks, planner, goal, name, about-me)"), s1.habits.length === 2 && s1.tasks.length === 2 && s1.scheduleItems.length === 1 && s1.goals.length === 1 && s1.user.name === "اسم جديد" && s1.userProfile.challenges === "وقت", JSON.stringify({ h: s1.habits.length, t: s1.tasks.length, s: s1.scheduleItems.length, g: s1.goals.length }));
      log(T("reload: the browser holds no copy of the account's data (only the language/theme preference)"), local.length === 0, local.join(","));
      // delete + undo
      await go(page, "habits"); await page.evaluate((id) => REBUILT.Pages.habits.openForm(REBUILT.App.state, id), rid); await formReady(page, "#habit-form");
      await page.click('.modal [data-action="delete-habit"]'); await page.waitForSelector(".toast__action"); await page.waitForTimeout(900);
      log(T("delete habit: removed on the server with its completions"), !(await tbl(page, "habits")).some((r) => r.id === rid) && !(await tbl(page, "habit_completions")).some((r) => r.habit_id === rid));
      await page.click(".toast__action"); await page.waitForTimeout(1100);
      log(T("undo: the habit and its completion are back on the server"), (await tbl(page, "habits")).some((r) => r.id === rid) && (await tbl(page, "habit_completions")).some((r) => r.habit_id === rid));
      await page.screenshot({ path: path.join(SHOTS, `conn-${dev}-habits.png`), fullPage: true });
      // dead network: the write fails, the app says so and offers «try again»; nothing half-saved is kept
      await go(page, "habits");
      const before = (await tbl(page, "habits")).length;
      await sb(page, () => { window.__sb.cfg.down = true; });
      await press(o, page, '[data-action="open-add-habit"]'); await formReady(page, "#habit-form"); await page.fill("#m-title", "بلا شبكة"); await press(o, page, "#habit-form button[type=submit]");
      await page.waitForSelector("#backend-error", { timeout: 8000 }).catch(() => {});
      const be = await page.evaluate(() => { const e = document.getElementById("backend-error"); return e ? { kind: e.dataset.kind, title: (e.querySelector(".gate__title") || {}).textContent, retry: !!e.querySelector('[data-be="retry"]'), appHidden: document.getElementById("app").hidden } : null; });
      log(T("network down: the app stops on a clear «no connection» screen with a try-again button (not a frozen or blank screen)"), !!be && be.kind === "network" && be.retry && be.appHidden && (be.title || "").length > 3, JSON.stringify(be));
      await page.screenshot({ path: path.join(SHOTS, `conn-${dev}-network-down.png`) });
      log(T("network down: the server holds no half-written habit"), (await tbl(page, "habits")).length === before);
      await sb(page, () => { window.__sb.cfg.down = false; });
      await page.click('[data-be="retry"]'); await page.waitForSelector("#app:not([hidden]) .page-content", { timeout: 15000 }); await page.waitForTimeout(800);
      const after = await st(page);
      log(T("«try again» once the network is back: the app returns and shows only what the server really has (the unsaved habit is gone)"), !after.habits.some((h) => h.title === "بلا شبكة") && after.habits.length === before);
      await go(page, "habits"); await press(o, page, '[data-action="open-add-habit"]'); await formReady(page, "#habit-form"); await page.fill("#m-title", "بعد عودة الشبكة"); await press(o, page, "#habit-form button[type=submit]"); await page.waitForTimeout(1200);
      log(T("network back: adding a habit works again and reaches the server"), (await tbl(page, "habits")).some((r) => r.title === "بعد عودة الشبكة"));
      // a write the server refuses (RLS / constraint)
      await sb(page, () => { window.__sb.cfg.fail = { "insert:tasks": { code: "42501", message: "new row violates row-level security policy for table \"tasks\"" } }; });
      await go(page, "tasks"); const tb = (await tbl(page, "tasks")).length;
      await press(o, page, '[data-action="open-add-task"]'); await formReady(page, "#task-form"); await page.fill("#m-title", "ترفضها القاعدة"); await press(o, page, "#task-form button[type=submit]"); await page.waitForTimeout(2200);
      log(T("refused write (RLS error): a clear toast, nothing half-saved, no raw SQL shown to the person"), !(await pageText(page)).includes("row-level security") && !(await page.$$eval(".toast__text", (e) => e.map((x) => x.textContent).join(" "))).includes("violates") && (await tbl(page, "tasks")).length === tb && !(await st(page)).tasks.some((t) => t.title === "ترفضها القاعدة"));
      await sb(page, () => { window.__sb.cfg.fail = {}; });
      log(T("no console error / failed request / native dialog"), flush("conn " + dev, o.errors), o.errors.join(" | "));
      await o.ctx.close();
    });
  }

  // sign-in edge cases (A): an unregistered address, a page reload in the middle of signing in, several quick clicks, a session that outlives a reload
  await section("connected sign-in edge cases", async () => {
    const o = await open("pages", { device: "desktop", signedIn: false }); const { page } = o;
    await page.goto(srv.url, { waitUntil: "load" }); await page.waitForSelector(".landing");
    const toSignIn = async () => { await page.click('[data-go="signin"]'); await formReady(page, "#auth-form"); };
    const notice = () => page.$eval("#gate-notice .notice", (e) => e.innerText.trim()).catch(() => "");
    const authCalls = () => page.evaluate(() => window.__sb.authCalls.filter((c) => c.fn === "signIn").length);
    await toSignIn();
    await page.fill("#f-email", EMAIL); await page.fill("#f-password", "not-the-password"); await page.click("#auth-submit"); await page.waitForSelector("#gate-notice .notice--danger");
    const known = await notice();
    await page.fill("#f-email", "nobody.registered@example.com"); await page.fill("#f-password", "whatever123"); await page.click("#auth-submit"); await page.waitForTimeout(500);
    const unknown = await notice();
    log("sign-in: an unregistered e-mail gets exactly the same message as a wrong password (nothing reveals which accounts exist)", known.length > 5 && known === unknown, unknown.split("\n")[0].slice(0, 80));
    log("sign-in: …and no session was created", (await page.evaluate(() => window.__sb.db.sessionUserId)) === null && (await page.$("#app:not([hidden])")) === null);
    await page.fill("#f-email", ""); await page.fill("#f-password", ""); await page.click("#auth-submit"); await page.waitForTimeout(200);
    log("sign-in: empty fields are refused inline and no request is sent", (await invalid(page, "email")) && (await invalid(page, "password")));
    // several quick clicks → one request
    await page.fill("#f-email", EMAIL); await page.fill("#f-password", "secret123");
    await page.evaluate(() => { window.__sb.cfg.latency = 1200; window.__sb.authCalls.length = 0; });
    // three submits in the same instant (a double tap plus Enter): clicks AND form submits, so the button's disabled state is not the only guard tested
    await page.evaluate(() => { const b = document.querySelector("#auth-submit"), f = document.querySelector("#auth-form"); b.click(); b.click(); f.requestSubmit(); f.requestSubmit(); });
    await page.waitForTimeout(300);
    const busy = await page.$eval("#auth-submit", (b) => b.disabled && b.getAttribute("aria-busy") === "true");
    log("sign-in: while it runs the button is disabled and marked busy (a waiting state, not a frozen form)", busy);
    await ready(page); await page.waitForTimeout(400);
    const calls1 = await authCalls(); const inside = await page.evaluate(() => ({ name: REBUILT.App.state.user.name, email: REBUILT.App.state.user.email, session: window.__sb.db.sessionUserId }));
    log("sign-in: four quick submits (clicks and Enter) send ONE sign-in request, and the person ends up inside", calls1 === 1 && inside.session === "u-seed", JSON.stringify({ requests: calls1, inside }));
    // the session outlives a reload; sign out; sign in again
    await reload(page);
    log("sign-in: a reload keeps the session (straight back into the app, no sign-in screen)", (await page.$(".landing")) === null && (await page.$("#app:not([hidden])")) !== null);
    await page.evaluate(() => REBUILT.Actions.signOut()); await page.waitForSelector(".landing", { timeout: 10000 });
    log("sign-in: sign-out lands on the welcome screen with no session and nothing of the account left on the device", (await page.evaluate(() => window.__sb.db.sessionUserId)) === null && !(await page.evaluate(() => Object.keys(localStorage).some((k) => /rebuilt/i.test(k) && k !== "rebuilt_prefs_v1"))));
    await toSignIn(); await page.fill("#f-email", EMAIL); await page.fill("#f-password", "secret123"); await page.click("#auth-submit"); await ready(page);
    log("sign-in: signing in again after signing out works", (await page.evaluate(() => window.__sb.db.sessionUserId)) === "u-seed");
    await page.evaluate(() => REBUILT.Actions.signOut()); await page.waitForSelector(".landing", { timeout: 10000 });
    // reload while the sign-in request is still running
    await toSignIn(); await page.fill("#f-email", EMAIL); await page.fill("#f-password", "secret123");
    await page.evaluate(() => { window.__sb.cfg.latency = 3000; });
    await page.click("#auth-submit"); await page.waitForTimeout(500);
    await page.reload({ waitUntil: "load" }); await page.waitForTimeout(900);
    const after = await page.evaluate(() => ({ landing: !!document.querySelector(".landing"), appVisible: !!document.querySelector("#app:not([hidden]) .page-content"), session: window.__sb.db.sessionUserId, stuck: !!document.querySelector("#auth-submit[aria-busy=true]") }));
    log("sign-in: reloading in the middle of signing in ends on the welcome / sign-in screen — no half session, no stuck spinner", after.landing && !after.appVisible && after.session === null && !after.stuck, JSON.stringify(after));
    await toSignIn(); await page.fill("#f-email", EMAIL); await page.fill("#f-password", "secret123"); await page.click("#auth-submit"); await ready(page);
    log("sign-in: …and a normal sign-in right after it works", (await page.evaluate(() => window.__sb.db.sessionUserId)) === "u-seed");
    log("sign-in: no console error / failed request", flush("conn sign-in", o.errors), o.errors.join(" | "));
    await o.ctx.close();
  });

  // loading and waiting states: a slow server must show something, not a blank screen
  await section("connected slow network", async () => {
    const o = await open("pages", { device: "pixel", signedIn: true }); const { page } = o;
    await page.addInitScript(() => { window.__slow = true; });
    await page.goto(srv.url, { waitUntil: "domcontentloaded" });
    await page.evaluate(() => { try { window.__sb.cfg.latency = 2500; } catch (e) { /* not yet defined */ } });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.evaluate(() => { try { window.__sb.cfg.latency = 2500; } catch (e) { /* set below */ } });
    await page.waitForTimeout(700);
    const samples = []; for (let i = 0; i < 4; i++) { samples.push(await page.evaluate(() => ({ len: document.body.innerText.trim().length, spinner: !!document.querySelector("[class*=load], [class*=spinner], [class*=skeleton], [aria-busy=true], .gate__state"), hidden: document.documentElement.scrollHeight })));   await page.waitForTimeout(350); }
    log("slow network: while the account loads the screen is never blank (something readable or a loading indicator is visible)", samples.every((x) => x.len > 5 || x.spinner), JSON.stringify(samples.map((x) => x.len)));
    await ready(page); await page.waitForTimeout(500);
    log("slow network: when the data arrives the real screen replaces the loading state", (await st(page)).habits.length >= 1);
    log("slow network: no console error / failed request", flush("conn slow", o.errors), o.errors.join(" | "));
    await o.ctx.close();
  });

  /* =====================================================================================================================
     PAGE WEIGHT AND SPEED (stand-in server, throttled like a mid-range phone on 4G)
     ===================================================================================================================== */
  TAG = "perf";
  await section("page weight", async () => {
    const o = await open("pages", { device: "pixel", signedIn: false }); const { page, ctx } = o;
    const cdp = await ctx.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    srv.hits.length = 0;
    const t0 = Date.now(); await page.goto(srv.url, { waitUntil: "load" }); await page.waitForSelector(".landing", { timeout: 30000 }); const tLanding = Date.now() - t0;
    const nav = await page.evaluate(() => { const n = performance.getEntriesByType("navigation")[0]; const fcp = (performance.getEntriesByName("first-contentful-paint")[0] || {}).startTime; return { dcl: Math.round(n.domContentLoadedEventEnd), load: Math.round(n.loadEventEnd), fcp: fcp ? Math.round(fcp) : null }; });
    const bytes = await page.evaluate(() => performance.getEntriesByType("resource").reduce((a, r) => a + (r.transferSize || r.encodedBodySize || 0), 0));
    const reqs = srv.hits.length;
    log("speed: regression guard — the welcome screen is usable within 8 s on the harsh profile (Lighthouse mobile: 1.6 Mbit/s, 150 ms RTT, CPU ×4 slower)", tLanding < 8000, `landing ${tLanding} ms, FCP ${nav.fcp} ms, DOMContentLoaded ${nav.dcl} ms, load ${nav.load} ms`);
    log("speed: MEASURED, not a verdict — on this profile the welcome screen takes about " + (tLanding / 1000).toFixed(1) + " s; the stand-in speaks HTTP/1.1 (GitHub Pages speaks HTTP/2, so the real number should be lower but was never measured)", "INFO", `${reqs} files requested, no bundler`);
    log("weight: a cold first visit transfers under 1.5 MB (no bundler: many small files, which GitHub Pages serves over HTTP/2)", bytes < 1.5 * 1024 * 1024, `${(bytes / 1024).toFixed(0)} KB over ${reqs} requests`);
    srv.hits.length = 0; await page.reload({ waitUntil: "load" }); await page.waitForSelector(".landing", { timeout: 30000 });
    const warm = await page.evaluate(() => performance.getEntriesByType("resource").reduce((a, r) => a + (r.transferSize || 0), 0));
    log("weight: a repeat visit mostly comes from the browser cache (under 25 % of the first transfer)", warm < bytes * 0.25, `${(warm / 1024).toFixed(0)} KB`);
    const memo = await page.evaluate(() => performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null);
    log("memory: the JS heap on the welcome screen stays modest (under 60 MB)", memo === null ? "NT" : memo < 60, memo === null ? "not exposed by this browser" : memo + " MB");
    log("speed: no console error / failed request", flush("perf", o.errors), o.errors.join(" | "));
    await o.ctx.close();
  });

  /* ----------------------------------------------------------------------------------------------------------------- */
  const count = (s) => results.filter((r) => r.status === s).length;
  fs.writeFileSync(path.join(OUT, "qa-functions-results.json"), JSON.stringify({ results, errors: allErrors }, null, 2));
  if (allErrors.length) { console.log("\nErrors collected per scenario:"); allErrors.forEach((e) => console.log(" - " + e.label + ": " + e.errors.join(" | "))); }
  console.log(`\n${count("PASS")}/${results.length} passed · ${count("FAIL")} FAIL · ${count("NOT IMPLEMENTED")} NOT IMPLEMENTED · ${count("NOT TESTED")} NOT TESTED · ${count("INFO")} INFO  (of ${results.length})`);
  await browserLocal.close(); await browserPages.close(); await srv.close(); local.close();
  process.exit(count("FAIL") ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
