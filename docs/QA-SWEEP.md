# QA sweep — every screen, every add / edit / delete / reload

`node tests/browser/run_qa_functions.js` (also part of `tests/browser/run-all.sh`). It drives the real app in a real Chromium.
Set `QA_ONLY="<regex>"` to run only the sections whose name matches (`QA_ONLY=android`). Screenshots and
`qa-functions-results.json` go to `RB_OUT` and are never committed.

Every result line is labelled with where it ran:

| Label | What it is | What it proves |
|---|---|---|
| `[local]` | the app in local mode over `http://127.0.0.1` (no server at all) | the app's own logic, in a real browser |
| `[conn]` | the connected build at the Developer address through the Pages stand-in, with the in-page Supabase double | what the app **sends** and how it **reacts** — never what the real Dev project accepts |
| `[perf]` | the stand-in again, throttled like Lighthouse's mobile profile | rough weight and speed only (the stand-in speaks HTTP/1.1, GitHub Pages speaks HTTP/2) |

A result is `PASS`, `FAIL`, `NOT IMPLEMENTED` (a feature the build does not have — it is **not** a pass) or `INFO` (measured, no verdict).

## What it covers

* Habits, tasks, goals, planner items, profile: add, edit (pre-filled), validation messages, complete / un-complete and the XP that goes with it,
  delete with undo, reload.
* The goal state machine: ticked steps survive an edit, a finished goal that gains an unticked step is no longer finished, reopen.
* Planner week navigation (next / previous / today) and that an item shows only on its own day.
* Dialogs: focus moves in, Tab never leaves, Escape and the backdrop close, focus returns to the opener, no leftover text, `role=dialog`.
* Toasts: never more than three at once (`js/toast.js`, `trimStack`); an «undo» toast is the last to be dropped.
* HTML typed into every free-text field is shown as text on every screen (no element injected, nothing runs).
* Every screen × Arabic / English × empty / demo account: no `NaN` / `undefined` / raw translation key, `lang` and `dir` correct,
  no horizontal overflow at ten widths from 320 to 1920 px.
* Android profiles (Pixel 7, 360 × 640, touch, landscape): content can be scrolled above the bottom bar, the dialog fits the screen.
* Sign-in screen (against the in-page auth double): an unknown e-mail and a wrong password show the same message (no account
  enumeration); empty fields are refused inline; the button shows a busy state; four rapid submits send one request; reload keeps the
  session; sign-out leaves nothing on the device; signing in again works; a reload while a sign-in is in flight ends on the landing
  screen with no half session and no stuck spinner.
* Connected: every row the app writes carries the signed-in user's id; reload restores everything from the server (the browser keeps no
  copy); a dead network ends on the «no connection» screen with a try-again button and nothing half-written; a write the server refuses
  shows a clear message and no raw SQL.

## What it cannot prove

Anything that depends on the real Supabase project, the real Google sign-in or a real mailbox: the real sign-in with an e-mail
confirmation, Google OAuth, the OTP e-mail and its expiry, and row-level security on the real tables. Those are checked by hand or by
the read-only SQL review described in the QA report.

A dialog moves focus to its first field about 30 ms after it opens. Tests that type into a form wait for that first
(`formReady`) — typing earlier would put the text in the wrong field.
