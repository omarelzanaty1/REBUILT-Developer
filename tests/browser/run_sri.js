// Subresource Integrity (SRI) for supabase-js, decided by the REAL browser.
// index.html pins the library to one exact version (…/supabase-js@X.Y.Z/dist/umd/supabase.js) with
// integrity="sha384-…" crossorigin="anonymous". Every other browser runner serves index.html WITHOUT those two attributes
// (the library there is a test double: tests/browser/_site.js). This runner is the one place the attribute is left in,
// so the browser itself — not a regular expression — says what it does with the library.
//
//   A. index.html exactly as committed + bytes that do NOT match the pinned hash
//        → the browser refuses the script (window.supabase never appears, Chrome reports the integrity failure),
//          the app shows its blocking «server unavailable» screen, no device-only sign-in is offered.
//   B. the same page, the SAME bytes, but with the hash of those bytes in the attribute → the library runs
//        (so A failed because of the HASH, not because of CORS or the URL).
//   C. the attribute removed (what the other runners do) → the library runs (control).
//   D. what the page asked for: exactly one request for the library, at the exact pinned URL.
//
// What this does NOT prove: that the real file on jsDelivr still has the pinned hash. That is `scripts/pin-supabase-js.sh --check`
// (it needs the internet; the temporary probe workflow ran it on GitHub's runner). Nothing real is reached here.
const { launch, ROOT, OUT, TESTS } = require('./_env');
const { stripSri, TAG } = require('./_site');
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const FAKE = fs.readFileSync(TESTS + '/fake-supabase.js', 'utf8');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const results = [];
const log = (name, ok, detail) => { results.push({ name, ok }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : '')); };

const DEV_URL = 'https://abcdefghijklmnopqrst.supabase.co';
const DEV_KEY = 'sb_publishable_BROWSERTESTBROWSERTEST';
const DEV_BASE = 'https://omarelzanaty1.github.io/REBUILT-Developer';
const sha384 = (buf) => 'sha384-' + crypto.createHash('sha384').update(buf).digest('base64');

/** supabaseClient.js as served here: the development profile FILLED with test values (the repository's own profile is empty) — same idea as run_strict.js. */
function filledClient(src) {
  const patched = src.replace(/(development:\s*\{\s*url:\s*)"[^"]*"/, '$1' + JSON.stringify(DEV_URL)).replace(/(anonKey:\s*)"[^"]*",(\s*\/\/[^\n]*\n\s*\},\s*\};)/, '$1' + JSON.stringify(DEV_KEY) + ',$2');
  const m = patched.match(/development:\s*\{\s*url:\s*"([^"]*)"[\s\S]*?anonKey:\s*"([^"]*)"/);
  if (!m || m[1] !== DEV_URL || m[2] !== DEV_KEY) throw new Error('HARNESS: could not set the development profile');
  return patched;
}

// the tag exactly as committed
const COMMITTED_HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const COMMITTED_TAG = (COMMITTED_HTML.match(TAG) || [''])[0];
const COMMITTED_SRC = (COMMITTED_TAG.match(/src="([^"]*)"/) || [])[1];
const COMMITTED_INTEGRITY = (COMMITTED_TAG.match(/integrity="([^"]*)"/) || [])[1];

(async () => {
  const browser = await launch();

  /** html: 'committed' (as in the repository) | 'matching' (integrity = hash of the bytes served) | 'stripped' (no integrity/crossorigin). */
  async function open(o) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'ar-EG', timezoneId: 'Africa/Cairo' });
    const errors = [], consoleErrors = [], libRequests = [], realHits = [];
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
    page.on('dialog', (d) => { errors.push('native dialog: ' + d.type()); d.dismiss(); });
    const origin = new URL(DEV_BASE).origin, prefix = new URL(DEV_BASE).pathname;
    await page.route('**/*', (route) => {
      const u = new URL(route.request().url());
      if (/\.supabase\.co$/.test(u.hostname)) { realHits.push(u.href); return route.abort(); }   // nothing real may be reached
      if (u.origin === origin && u.pathname.startsWith(prefix)) {
        let p = decodeURIComponent(u.pathname.slice(prefix.length)); if (p === '' || p === '/') p = '/index.html';
        const f = path.join(ROOT, p);
        if (!f.startsWith(ROOT) || !fs.existsSync(f)) return route.fulfill({ status: 404, body: 'nf' });
        let body = fs.readFileSync(f);
        if (p === '/index.html') {
          let html = body.toString('utf8');
          if (o.html === 'stripped') html = stripSri(html);
          if (o.html === 'matching') html = html.replace(TAG, (tag) => tag.replace(/integrity="[^"]*"/, 'integrity="' + sha384(Buffer.from(FAKE, 'utf8')) + '"'));
          body = Buffer.from(html, 'utf8');
        }
        if (p === '/js/supabaseClient.js' && o.filled) body = Buffer.from(filledClient(body.toString('utf8')), 'utf8');
        return route.fulfill({ status: 200, contentType: MIME[path.extname(f)] || 'application/octet-stream', body });
      }
      if (/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js/.test(u.href)) {
        libRequests.push(u.href);
        // like the real CDN: it answers cross-origin requests, so that a refusal below can only be the integrity check
        return route.fulfill({ status: 200, contentType: 'application/javascript', headers: { 'access-control-allow-origin': '*' }, body: Buffer.from(FAKE, 'utf8') });
      }
      return route.abort();   // fonts and everything else
    });
    return { ctx, page, errors, consoleErrors, libRequests, realHits };
  }
  const settle = (page, ms = 500) => page.waitForTimeout(ms);
  const libState = (page) => page.evaluate(() => ({
    loaded: typeof window.supabase === 'object' && window.supabase !== null && typeof window.supabase.createClient === 'function',
    tag: (() => { const s = document.querySelector('script[src*="supabase-js"]'); return s ? { src: s.getAttribute('src'), integrity: s.getAttribute('integrity'), crossorigin: s.getAttribute('crossorigin') } : null; })(),
  }));

  // the repository itself, read as text: the tag we are about to test really is the pinned one
  log('the committed tag is pinned (exact version, sha384 hash, crossorigin=anonymous)', /supabase-js@\d+\.\d+\.\d+\/dist\/umd\/supabase\.js$/.test(COMMITTED_SRC || '') && /^sha384-[A-Za-z0-9+/]{64}$/.test(COMMITTED_INTEGRITY || '') && /crossorigin="anonymous"/.test(COMMITTED_TAG), COMMITTED_SRC);

  /* ---------- A. as committed, bytes that do not match the pinned hash ---------- */
  {
    const T = (n) => 'A. as committed, wrong bytes: ' + n;
    const { ctx, page, errors, consoleErrors, libRequests, realHits } = await open({ html: 'committed', filled: true });
    await page.goto(DEV_BASE + '/', { waitUntil: 'load' });
    await page.waitForSelector('#backend-error, .landing', { timeout: 10000 }).catch(() => {}); await settle(page, 300);
    const st = await libState(page);
    const es = await page.evaluate(() => { const el = document.querySelector('#backend-error'); return el ? { kind: el.getAttribute('data-kind'), visible: !!(el.offsetWidth || el.offsetHeight) } : null; });
    const ui = await page.evaluate(() => ({ form: !!document.querySelector('#auth-form'), landing: !!document.querySelector('.landing'), app: (() => { const a = document.getElementById('app'); return !!a && !a.hidden; })() }));
    await page.screenshot({ path: path.join(OUT, 'sri_blocked.png') });
    log(T('the page carries the committed attributes (as the browser received them)'), !!st.tag && st.tag.integrity === COMMITTED_INTEGRITY && st.tag.crossorigin === 'anonymous' && st.tag.src === COMMITTED_SRC, JSON.stringify(st.tag));
    log(T('the browser refused to run the library (window.supabase never appears)'), st.loaded === false);
    log(T('Chrome reports an integrity failure for it'), consoleErrors.some((m) => /integrity/i.test(m)), consoleErrors.filter((m) => /integrity/i.test(m)).map((m) => m.slice(0, 90)).join(' | '));
    log(T('the app shows its blocking «server unavailable» screen'), !!es && es.visible && es.kind === 'unavailable', JSON.stringify(es));
    log(T('no device-only sign-in, no landing page, app hidden'), !ui.form && !ui.landing && !ui.app, JSON.stringify(ui));
    log(T('no request to a real *.supabase.co host, no native dialog, no uncaught error'), realHits.length === 0 && errors.length === 0, realHits.concat(errors).join(' | '));
    // D. what the page asked for
    log('D. exactly one request for the library, at exactly the pinned URL', libRequests.length === 1 && libRequests[0] === COMMITTED_SRC, JSON.stringify(libRequests));
    await ctx.close();
  }

  /* ---------- B. same bytes, but their hash is in the attribute ---------- */
  {
    const T = (n) => 'B. the hash matches the bytes: ' + n;
    const { ctx, page, errors, consoleErrors } = await open({ html: 'matching', filled: false });
    await page.goto(DEV_BASE + '/', { waitUntil: 'load' }); await settle(page, 300);
    const st = await libState(page);
    log(T('the integrity attribute is still there'), !!st.tag && /^sha384-/.test(st.tag.integrity || '') && st.tag.crossorigin === 'anonymous', JSON.stringify(st.tag));
    log(T('the library runs (so A was refused because of the HASH)'), st.loaded === true);
    log(T('no integrity error, no uncaught error'), !consoleErrors.some((m) => /integrity/i.test(m)) && errors.length === 0, consoleErrors.filter((m) => /integrity/i.test(m)).concat(errors).join(' | '));
    await ctx.close();
  }

  /* ---------- C. attribute removed (what the other runners do) ---------- */
  {
    const T = (n) => 'C. attributes removed (control): ' + n;
    const { ctx, page, errors } = await open({ html: 'stripped', filled: false });
    await page.goto(DEV_BASE + '/', { waitUntil: 'load' }); await settle(page, 300);
    const st = await libState(page);
    log(T('the tag has neither integrity nor crossorigin'), !!st.tag && st.tag.integrity === null && st.tag.crossorigin === null, JSON.stringify(st.tag));
    log(T('the library runs'), st.loaded === true);
    log(T('no uncaught error'), errors.length === 0, errors.join(' | '));
    await ctx.close();
  }

  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  if (failed.length) console.log('FAILED:\n' + failed.map((f) => ' - ' + f.name).join('\n'));
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error('HARNESS ERROR', e); process.exit(2); });
