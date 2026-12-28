# Patch Notes

Release notes for `murankar.eso-server-status`. Newest version first.

Versions follow the plugin's `manifest.json`. Each section covers what changed
for users of that version; the commit history has the implementation detail.

---

## v2.1.0 — 2026-12-28

A correctness release for the FFXIV readings, a per-data-centre summary, an
optional update check, and a split of the plugin's logic into a
platform-neutral core. The plugin id, the repository URL and the install path
are unchanged, so `omarchy plugin update` works exactly as before.

### FFXIV status codes are now read correctly

- **The Lodestone's own status codes are honoured.** Code `1` is Online, `2`
  is Partial Maintenance and `3` is Maintenance. Both maintenance codes read
  as maintenance — a world being worked on is not an outage.
- **Any other code reads as unknown.** It is never silently online, and it is
  never blindly offline either: an unreadable code is not evidence of an
  outage, so it shows up as a problem the reader can see.
- **A closed login gate is a `Login service` row of its own**, reading
  unknown. The gate publishes no reason for being closed, so it does not get
  dressed up as one.
- **The old Tuesday maintenance-window guess for FFXIV is gone.** The feed
  says outright when a world is under maintenance, so a clock-based window
  had nothing left to retag — and 2.0's guess could mislabel a real outage
  as scheduled. What the feed says is now what is shown.
- New fixtures and tests cover the maintenance codes, the unknown codes, the
  closed gate and the all-online case.

### Per-data-centre summaries for FFXIV

- The **Games** tab lists each FFXIV data centre under the game with its
  own `online/total` — `Aether 8/8`, `Primal 7/8`. The lines are quiet by
  default and amber where a data centre is not whole, so the one with a
  world down is easy to pick out.
- The **Servers** tab headings carry the same count (`AETHER 7/8`), so the
  two views cannot disagree.
- **The counts are a live claim**, so they are hidden while polling is
  paused, while the reading is stale or failed, or while the provider is
  unavailable. A dimmed count would still be a count.
- **The counts survive maintenance labelling.** Retagging a reading as
  maintenance no longer drops the per-data-centre summary.

### Version footer and the update check

- The footer now carries an **Open repository** link beside the version, and
  an optional **update hint**.
- The update check is **on by default** and can be switched off with the new
  `checkForUpdates` setting. While it is off, no request is made and the hint
  is hidden.
- It asks GitHub for the latest release **once every 24 hours per shell
  session**. The clock is kept in memory, so restarting the shell checks
  again, and a failed check waits another day rather than retrying on every
  tick.
- The request goes through the **same single `Process`** as every provider
  poll, one at a time, with the same bounds, and it waits for the first poll
  to have happened so it never delays a status reading.
- **It is silent on failure.** A timeout, a rate-limit page or a body that
  is not JSON produces no error and no notification, and the last known hint
  stays — a vanished hint would read as "no update", which a failed check is
  not in a position to say.
- **It never affects the status.** The hint has its own colour, it never
  touches the bar glyph and it never changes the panel's subtitle.

### A platform-neutral core

- The plugin's logic now lives in **`core/`**: `Settings`, `Polling`,
  `Verdict`, `Version`, and `Theme` (moved from `Theme.js`). These are plain
  ES modules with no QML, no Quickshell and no Node dependencies, so the same
  code answers for this frontend and for a future one.
- The QML files call into that layer instead of carrying their own copies of
  the formulas, so the panel, the bar tooltip and the notifications cannot
  drift apart.
- **Providers now declare an API version** (`apiVersion: 2`). A provider
  built against a different contract is skipped rather than handed to a UI
  that expects a different shape.
- An **architecture guard test** keeps `core/` and `providers/` free of
  shell and Node APIs, so the split cannot rot.
- Providers may publish a **per-group summary** (`groups`), which is what the
  FFXIV data-centre counts are built from.

### Fixes

- Maintenance retagging no longer drops the per-FFXIV summary.
- The **watchdog's late-signal handling** is hardened: a signal from a
  process that was already killed is dropped instead of being read as the
  next request's answer, and a process that never reports its exit no longer
  wedges the queue.
- The test suite is now **267 tests** across the providers, the core and the
  architecture guard, plus the new Theme tests.

---

## v2.0.0 — 2026-12-25

A multi-game rewrite. The plugin id, the repository URL and the install path
are unchanged, so `omarchy plugin update` works exactly as it did before; the
display name and the capabilities changed.

### Rebrand

- The display name is now **Game Server Status**, in the manifest, in the bar
  widget and in the panel header.
- The plugin id stays `murankar.eso-server-status`, the repository stays
  `github.com/murankar/omarchy-eso-server-status`, and the install path stays
  `~/.config/omarchy/plugins/murankar.eso-server-status/`. Existing installs
  are updated in place and keep their listing.

### Multi-game provider architecture

- The plugin now monitors **Elder Scrolls Online**, **Final Fantasy XIV** and
  **World of Warcraft**, each with its own provider module under `providers/`.
- A provider describes its own requests, its own limits and how to read them;
  `Service.qml` only knows how to fetch, how to schedule and how to summarise.
- All polling shares **one** Quickshell `Process`, and requests run **one at a
  time** across all providers — including the several requests a single provider
  makes, which run sequentially. The request count therefore does not depend on
  how many games are watched or how many panels are open.
- The provider core is plain ES modules (`.mjs`) with no dependencies, so the
  same files run under Node for the tests and under QML for the plugin.

### The panel

- **Games** tab: every supported game with a state dot, a one-line state and a
  switch. The whole row is the switch. Only ESO is watched by default.
- **Servers** tab: a problems-only monitor. It lists the watched games and, under
  each, only the servers currently reporting something — offline, in issue, in
  maintenance, or unknown. A healthy fleet shows `All monitored servers online`.
- Empty states now say which of several reasons applies: `All monitored
  servers online`, `No games monitored` (with the hint `Enable a game in the
  Games tab.`), `Waiting for first update`, `Status unavailable`, `Polling
  paused`.
- Clicking a problem row opens that provider's status page in the browser.
- The tab content is capped in height and scrolls, while the header, the tab
  row and the version footer stay put. A fleet of 85 worlds no longer grows the
  card past the screen.
- The version footer is persistent — it reads the plugin's own manifest and
  shows on every tab.

### Settings

- New: `notifyOutage` (desktop notification when a monitored server goes
  down), `colorizeIcon` (colour the bar glyph by status; off means a plain
  glyph in every state), `hideGamesTabWhenSingle` (hide the **Games** tab while
  exactly one game is watched).
- `watchedGames` is controlled from the **Games** tab. When the setting is
  absent, ESO only is watched; an explicitly empty list means no game is
  watched at all.
- **Per-server muting is gone.** The 1.x `mutedServers` setting is ignored, and
  there is no per-server switch any more: 2.0 watches whole games.
- The counts in the tooltip, the panel header and the notifications are totals
  across every watched game, not per game.

### New games

- **Final Fantasy XIV**: the 85 Lodestone worlds, grouped under their data
  centres by a static world → data-centre map (Aether, Crystal, Dynamis,
  Primal, Chaos, Light, Materia, Elemental, Gaia, Mana, Meteor), plus the
  optional Login service gate as its own row.
- **World of Warcraft**: the Statuspage's `Realm Status` component, at service
  level. A realm-level status would need Blizzard OAuth credentials, which are
  not included, so realm-level detail is out of scope.
- A shared Statuspage provider factory covers WoW and any other Statuspage-style
  game added later.

### Maintenance awareness

- Each provider may publish its game's routine. ESO publishes a Monday (UTC)
  all-day window and its site's own message is read for a maintenance notice;
  FFXIV publishes a Tuesday 10:00 UTC window of up to 24 hours. WoW needs none:
  the Statuspage's `under_maintenance` state is authoritative.
- Inside the window, or with a maintenance message, a down server reads amber
  `maintenance` and is worded **likely scheduled maintenance**.
- Outside the window, a down server stays red `offline` and is worded
  **potentially unscheduled outage**.
- The wording is hedged on purpose: a routine is evidence, not proof. A hint
  never turns a real outage green, and a fleet that is wholly down inside its
  window is amber rather than red — a planned window is not an incident.
- The **Games** tab says `Likely scheduled maintenance` when every problem of a
  game is maintenance or scheduled.

### Bar widget

- The `colorizeIcon` switch turns the colouring off, leaving a plain glyph in
  every state.
- The "no games watched" state stays visible and neutral, because the glyph is
  the only way back to the **Games** tab.
- The tooltip summarises the problems across the watched games, joined with
  ` · ` — `ESO: PC-NA likely scheduled maintenance`, `FFXIV: 5 problems` — and
  still reports `polling paused`, `no games monitored`, `no servers monitored`
  and `status unavailable` in that priority order.
- Right click opens the status page of the first watched game that has
  problems, falling back to the first watched game and then to the ESO page.
- The glyph is U+F048B (󰒋).

### Robustness

- Retained and extended: one shared process, a body cap before parsing
  (`--max-filesize 1048576` and a 65536-character pre-parse guard), a 256-row
  cap per provider, plain-text rendering of every remote string, the `curl -q`
  flag that ignores `~/.curlrc`, the 15-second watchdog that fails a request
  that never reports, stale readings that age out, and exponential backoff on
  transport failure.
- A provider's `parse()` is a pure function that returns `null` for anything it
  cannot believe; a `null` result is a failed poll, never a partial reading.
  The same is true of a parser that throws.
- No rich-text fetches: every remote string is rendered as plain text, so a
  hostile endpoint cannot make Qt fetch a resource of its choosing.

### Notes and known limits

- FFXIV status codes other than `1` are currently treated as offline. The
  endpoint publishes codes for maintenance windows and for worlds under review
  that are not yet distinguished, so a planned maintenance still reads as an
  outage until those codes are confirmed against a live maintenance.
- WoW is monitored at service level only; realm-level status would require
  Blizzard API credentials, which are not included.
- There is no update check yet, and no telemetry of any kind.
- The old `mutedServers` setting is ignored. Switch games on and off in the
  **Games** tab instead.

---

## v1.4.4 — 2026-12-21

- Fix the panel's server list collapsing to an empty card: a text label anchored inside the Servers Column stopped Qt from laying the Column out at all.
- Fix panel text being invisible on a dark popup over a light wallpaper: the panel now uses the popup/theme foreground instead of the bar's wallpaper-contrast text colour.
- Fix the version line reading "undefined": the manifest path is resolved from the plugin's own directory and the version property now lives on the panel root.

---

## v1.4.3 — 2026-12-12

- Fix Qt 6.12 compatibility: replace bare `Color.` references with `Commons.Color.*` aliases to resolve shadowing issue in Omarchy 4.5+.
- Add vertical bar (sidebar) layout support in the bar icon widget, adapting geometry and centering for sidebar mode.

---

## 1.4.2 — 2026-11-21

A small correctness fix. No new settings and no schema changes.

### Correctness

**Recovery notifications no longer fire during an ongoing outage.** The
recovery check already compared the current result against the pre-poll
snapshot, but it did not require the new verdict to be fully green. A successful
poll during an outage could therefore announce "All N servers are back online"
before the fleet had actually recovered. The notification now requires the new
status to be `green`.

---

## 1.4.1 — 2026-10-02

A repository-layout release. No plugin code changed and no setting moved,
changed default, or left the schema, so an existing install needs no action.

The working notes that lived at the repository root are now in `specs/`, and
they are tracked instead of ignored.

### Repository layout

**`specs/` is new.** The production notes, project notes, and TODO that
`.gitignore` previously excluded are now committed under it, together with the
marketplace submission record. This changes what the published repository
contains, not what the plugin does.

`specs/` holds eight files: `MARKETPLACE-SUBMISSION.md`, `TODO.md`,
`ProductionNotes-AddPanel.md`, `ProjectNotes-BaseApp.md`,
`ProjectNotes-CodeReview.md`, `ProjectNotes-Fixes.md`,
`ProjectNotes-Optimizations.md`, and `ProjectNotes-UICorrections.md`.

Three of these were named in `.gitignore` but had never existed in the tracked
tree. They existed only in the locally installed plugin checkout, so they are
being published for the first time here. Anyone depending on this repository
should treat the notes as working documents rather than specification — they
were written for one machine and one installation.

The only functional file touched is `manifest.json`, and only its `version`
field. `Service.qml`, `Panel.qml`, `BarWidget.qml`, `Servers.js`, and
`Theme.js` are unchanged from 1.4.0, so the security and resource bounds
described below still apply exactly as written.

Anyone tracking this repository as a dependency should note that 1.4.1 is a
larger clone than 1.4.0 by roughly 2,200 lines of notes.

## 1.4.0 — 2026-10-01

A security and correctness release. No new features and no new settings; every
existing setting keeps its key, default, and behaviour.

The headline is that a compromised or hostile endpoint could previously cause
the plugin to contact a host of its choosing, and the recovery notification was
saying the opposite of what happened. Both are fixed, along with the resource
and I/O problems found alongside them.

### Security

**Server names are rendered as plain text.** A server name from the API
reached `Text` items that never set `textFormat`, so Qt 6 treated them as rich
text. A name of `<img src="http://attacker.example/">` was not inert: Qt's
rich-text loader fetched it, once per poll, from a long-running process with no
user interaction. Reproduced against a local server that logged every request —
the rich-text item fetched the injected image, the plain-text item made no
request at all.

Both items that render remote data now set `Text.PlainText`. Displayed names
are also reduced to a name-shaped alphabet (`A-Za-z0-9`, space, underscore,
period, hyphen), so a name that strips down to nothing reads as `Unknown`
rather than passing through. The stored payload key is untouched, so existing
`mutedServers` entries keep matching the key they were saved against.

This also makes the README's "one endpoint, nothing else" claim true of the
plugin rather than approximately true.

**A response body is bounded before it is parsed.** `curl --max-time` limits how
long a poll runs, not how much the collector can be made to hold. A hostile
endpoint can deliver far more than memory in well under ten seconds, and since
it sends no `Content-Length`, checking the size afterwards is already too late.
`--max-filesize` now caps collection at 1 MiB, and the body is refused before
`JSON.parse` if it is longer than 64 KiB.

The in-process guard exists because `--max-filesize` has no effect at all
before curl 8.4.0 on a response whose size is not known up front — which is
exactly what this endpoint sends. The parse is bounded either way.

Measured against a local server streaming 64 MiB with no `Content-Length`:
without the flag the full 64 MiB is collected and the process exits 0; with it,
exactly 1048576 bytes are collected and curl exits 63, which the plugin treats
as a transport failure and backs off from.

**An implausible fleet size is rejected.** The byte limit does not bound the
number of elements — 20 000 keys fit in about 200 KB — and the panel builds UI
per server. A payload claiming more than 256 servers is now refused, keeping the
last good reading intact. The real fleet is 7.

### Correctness

**The recovery notification now fires in the right direction.** It previously
appeared during an outage and stayed silent when servers actually came back.
Every incident, in both directions, the one user-facing notification was
inverted.

The cause was ordering rather than logic: the poll handler evaluates
`settle(apply(text))`, so the new status was already assigned before the check
ran, and the check compared the new verdict against itself. The verdict is now
snapshotted before the request goes out and the check reads that. A first
reading, which has no previous verdict, still stays silent.

**A poll that never reports can no longer wedge the widget.** The "poll in
progress" flag was cleared only by the process finishing or exiting, and neither
is guaranteed. When neither happened, polling stopped for the rest of the
session while the glyph went on showing its last known colour — a stale green
that nothing was checking.

A poll outstanding past 15 seconds is now failed by hand and retried, and
staleness is judged from two sources: a poll that reported a failure, and a
reading that has aged past its interval. A reading ages out on the clock even if
no poll ever completes, so a dead endpoint reads as stale rather than as healthy.
Pausing still suppresses the age check, keeping "paused" and "stale" distinct.

### Performance

**Editing a poll interval no longer rewrites `shell.json` on every keystroke.**
The numeric fields committed as they were typed, and a spin box clamps while
parsing, so typing `3600` into a field with a minimum of 120 committed 120, 120,
360, 3600 — four full writes, the first two of which were never numbers you
chose. The transient 120 briefly became the live poll interval, and then read
back as a deliberate setting.

Commits are now held and written once: when you look away from the field, after a
short pause, or when the panel closes. A value still being typed is never
committed. Writes that would not change anything are skipped entirely.

**Mute lookups are no longer quadratic.** Every row checked whether it was muted
by rebuilding a copy of the stored list, twice per row, so one poll allocated a
number of arrays proportional to rows × muted servers on the UI thread. Both the
panel and the service now build a lookup once per settings change, and the
service's per-poll scan over the same list is gone as well.

Mute state still updates the instant a switch is clicked rather than a poll
later.

### Panel and shell integration

These are the gaps a reviewer comparing against a stock Omarchy panel will
notice, since every first-party bar widget closes them.

- **The panel-switch keys now work.** Left, right, and the wrap-around keys did
  nothing, because the panel was passing itself to the bar where the bar
  expected its own widget. Overridden the way `clock` and `weather` do.
- **The panel can be summoned by hotkey or script.** With an `ipcTarget` set,
  `omarchy shell summon`, `hide`, and `toggle` reach it by plugin id.
- **No more QML errors on open.** The panel read `bar.barForeground` in 23
  places before the bar widget had been injected, so every construction logged
  18 `TypeError`s. It now uses the null-safe inherited colour, which is what
  stock panels use. The errors were harmless but visible in the log, and a
  reviewer checking `journalctl` would have seen them.
- **`~/.curlrc` can no longer alter the request.** A user's curl config carrying
  `-k`, `--proxy`, or `--netrc` would silently change what the plugin does —
  including turning off the certificate verification this README claims is left
  enabled. `curl -q` now disables the config file, which is what makes "one
  endpoint, nothing else" a property of the plugin rather than of the user's
  home directory.
- **An array is no longer accepted as the server map.** `typeof []` is
  `"object"`, so `{"servers":[true,false]}` passed the type check and rendered
  two rows named `0` and `1`. It is now refused like any other malformed
  payload.

### Documentation

- **Patch Notes** added: this file, linked from the README under Install and in
  Development.
- The bar widget description no longer hardcodes "all 7 servers", which goes
  stale on the next fleet change.
- The Settings tab description said four polling settings; there are five.

### Internal

- Working notes used for the review are excluded from version control.
- Each fix is a separate commit, so any one of them can be reverted on its own.

### Upgrade note

The plugin keeps a live service across a config reload, so `Service.qml` changes
need a shell restart to take effect:

```bash
omarchy restart shell
```

No settings migration is required: all five keys keep their names, defaults, and
meaning.

---

## 1.3.0 — 2026-09-30

A documentation and metadata release. No behaviour changed from 1.2.0.

- Refreshed the marketplace screenshots to match the current grouped, mutable
  panel.
- Re-validated the plugin against the marketplace's recorded baseline, which had
  gone stale against an earlier commit.

---

## 1.2.0 — 2026-09-29

Per-server muting and a reorganised panel.

### Added

- **Per-server muting.** Each row has its own switch. Muted servers stay listed
  so you can see them, but they are excluded from the counts and from the
  verdict — a fleet you are not watching does not paint your glyph.
- **Grouped server names.** Servers are listed under region headings — NA, then
  EU, then the public test server — each group alphabetical. A name carrying no
  region gets no heading, so there is no empty band above it.
- **Accent-coloured group headings**, so the structure is readable without
  competing with the per-server status colours.
- **Panel screenshots** and a marketplace preview image.
- **MIT license**, with the public author field corrected.

### Changed

- Screenshots and preview refreshed to the new grouped, mutable panel.
- The plugin id is now `murankar.eso-server-status` across the manifest and the
  bar widget, and the README documents the managed install so
  `omarchy plugin update` works.
- The README documents privacy and network behaviour precisely: one endpoint, no
  telemetry, no update check, certificate verification left enabled.

---

## 1.1.0 — 2026-09-29

First release.

### Added

- **Bar glyph** coloured by fleet health: green when all servers are online,
  amber for a partial outage or a server flagged "ongoing issues", red when all
  are offline, neutral when the last reading is stale.
- **Per-server status panel** on left click, showing each server's own state.
- **Servers / Settings tabs** in the panel.
- **Pause switch** that forces an immediate refresh on resume, so the panel never
  presents pre-pause data as current.
- **Paused state shown everywhere at once** — glyph, tooltip, panel header, and
  every row — so nothing on screen can be misread as a live reading.
- **Outage-aware polling.** One poller per shell regardless of monitor count.
  A healthy fleet polls every 300 s; an open incident polls every 60 s; nothing
  monitored polls rarely; transport failures back off exponentially from 60 s to
  600 s.

---

## Verification

The 1.4.0 fixes were verified rather than argued, using harnesses that drive the
plugin's real code paths:

- 51 assertions against the poll and parsing logic, all passing, including ten
  added for the mute-lookup change and coverage of inherited-property names.
- A live beacon test confirming the rich-text fetch reproduced before the fix and
  is absent after it.
- A 64 MiB streamed-body test confirming the size cap collects exactly 1 MiB and
  fails the poll.
- Panel construction checks confirming the mute and settings changes introduced
  no new errors, and that opening the panel now logs none of its own.
- Each array-payload assertion was checked against the unfixed code and fails
  there, so it is testing the fix rather than passing either way.

Known remaining gaps are tracked in the project's working notes. None of them
affect the fixes above; the one open design question is whether a server the
site stops listing should keep its muted entry, which currently means it returns
pre-muted if it ever comes back.
