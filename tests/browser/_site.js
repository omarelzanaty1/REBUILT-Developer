/* How the browser runners hand index.html to the browser.

   index.html pins supabase-js to ONE exact version with a Subresource Integrity (SRI) hash and crossorigin="anonymous".
   Every browser runner that talks to the app replaces the real library with a test double (tests/browser/fake-supabase.js),
   and the browser would — correctly — refuse that double because its bytes do not match the pinned hash. So the runners
   serve index.html with those two attributes removed from the supabase-js tag, and NOTHING else changed.

   The one place the real attribute is exercised is tests/browser/run_sri.js: there the page is served exactly as
   committed and the browser itself decides (wrong hash → the library is refused; right hash → it runs).

   No side effects on require (it does not start a browser or create folders), so any file may load it. */
"use strict";
const fs = require("fs"), path = require("path");

const TAG = /<script[^>]*supabase-js[^>]*><\/script>/;

/** index.html text with `integrity` and `crossorigin` removed from the supabase-js <script> tag only. */
function stripSri(html) {
  return html.replace(TAG, (tag) => tag.replace(/\s+(?:integrity|crossorigin)="[^"]*"/g, ""));
}

/** The bytes to serve for a site file: index.html without the SRI attributes, every other file untouched. */
function siteFile(file) {
  const buf = fs.readFileSync(file);
  return path.basename(file) === "index.html" ? Buffer.from(stripSri(buf.toString("utf8")), "utf8") : buf;
}

module.exports = { stripSri, siteFile, TAG };
