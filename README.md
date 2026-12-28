# Game Server Status

An [Omarchy](https://omarchy.org/) status-bar widget that watches
[Elder Scrolls Online](https://esoserverstatus.net/),
[Final Fantasy XIV](https://na.finalfantasyxiv.com/lodestone/worldstatus/) and
[World of Warcraft](https://worldofwarcraft.statuspage.io/), and colours a
single glyph according to the health of the game servers you are watching.

The plugin id, the repository and the install path are unchanged
(`murankar.eso-server-status`): only the display name and the capabilities
changed.

| State | Colour | Meaning |
|---|---|---|
| Green | every watched game is green | nothing to do |
| Red | every watched game is red | all of them are plainly offline |
| Orange | anything else | a partial outage, an issue, or a maintenance window |
| (neutral) | stale, paused, nothing watched, or `colorizeIcon` off | the plugin makes no claim |

Upgrading? See [Patch Notes](Patch-Notes.md) for what changed in each version.

## Latest changes

**v2.1.0** — verified FFXIV statuses, per-data-centre counts, an update check

- **FFXIV status codes are now read the way the Lodestone defines them.**
  Code `1` is Online, `2` is Partial Maintenance, `3` is Maintenance, and any
  other code reads as unknown — never silently online, never blindly offline.
- **Per-data-centre counts.** The **Games** tab lists each FFXIV data centre
  with its `online/total`, and the **Servers** tab headings carry the same
  count (`AETHER 7/8`). Both are hidden while the reading is paused, stale or
  unavailable.
- **The version footer** now carries an **Open repository** link and an
  optional daily update check (`checkForUpdates`, on by default) that asks
  GitHub once a day and says so quietly. It never affects the status colour
  or the bar glyph.
- **The plugin logic was split into a platform-neutral `core/` layer**, so the
  same settings, polling, verdict and version code can be reused by another
  frontend. The provider contract now carries an API version, and providers
  that do not speak it are skipped rather than handed to the UI.
- The FFXIV Tuesday maintenance-window guess is gone: the feed's own codes now
  say when a world is being worked on.

For full details, see [Patch Notes](Patch-Notes.md).

**v2.0.0** — multi-game rewrite

- Rebranded to **Game Server Status**. The plugin id, the repository URL and
  the install path are unchanged, so `omarchy plugin update` works exactly as
  before.
- The plugin now monitors three games: **Elder Scrolls Online**,
  **Final Fantasy XIV** and **World of Warcraft**, each with its own provider
  and its own endpoints. A new **Games** tab chooses which of them are watched;
  ESO is watched by default.
- The **Servers** tab is now a problems-only monitor: it lists only the servers
  that are currently reporting something, grouped by game and by provider
  group. A healthy fleet shows `All monitored servers online`.
- **Maintenance awareness.** A fleet that is down inside its game's routine
  maintenance window reads amber and says `likely scheduled maintenance`; the
  same fleet outside the window reads red and says `potentially unscheduled
  outage`. The hints are guesses, never facts.
- New settings: `notifyOutage`, `colorizeIcon` and `hideGamesTabWhenSingle`.
  Per-server muting is gone — 2.0 watches whole games, so the 1.x
  `mutedServers` setting is ignored.
- The bar widget gained a multi-game tooltip, a smart right-click (the status
  page of the game that needs it), and a neutral "no games watched" state that
  stays visible.

For full details, see [Patch Notes](Patch-Notes.md).

## Screenshots

![The panel on its Games tab, opened by left-clicking the bar entry](preview.png)

The panel has three tabs. **Games** (above) lists every supported game with
its state dot and a switch that turns it on or off. **Servers** is a
problems-only monitor of the games you are watching. **Settings** holds the
poll intervals, the notification switches and the appearance options:

![The Settings tab](docs/preview-settings.png)

Full-screen captures of the panel open on the live bar, for context:

- [Games tab, full screen](docs/panel-games-fullscreen.png)
- [Servers tab, full screen](docs/panel-servers-fullscreen.png)
- [Settings tab, full screen](docs/panel-settings-fullscreen.png)

## Requirements

- Omarchy (tested on Omarchy 4.6.x, on the desktop and in a VM) with the
  Quickshell-based `omarchy-shell` bar
- `curl` on `PATH` — the plugin shells out to it for each poll
- `omarchy-launch-browser` and `omarchy-notification-send` (both ship with
  Omarchy)
- Outbound HTTPS to four fixed sources:
  - ESO: `https://esoserverstatus.net/api/refresh` (sent with the
    `X-Requested-With` and `Accept` headers the endpoint expects)
  - FFXIV: `https://frontier.ffxiv.com/worldStatus/current_status.json`, plus
    the optional `https://frontier.ffxiv.com/worldStatus/gate_status.json`
  - WoW: `https://worldofwarcraft.statuspage.io/api/v2/status.json` and
    `https://worldofwarcraft.statuspage.io/api/v2/components.json`
  - GitHub: `https://api.github.com/repos/murankar/omarchy-eso-server-status/releases/latest`
    — the once-a-day version check, and only while the `checkForUpdates`
    setting is on
- A Nerd Font covering U+F048B (󰒋) for the glyph to render

There is no build step and no API key. The plugin reads public JSON
endpoints; the `.mjs` provider modules under `providers/` are loaded directly
by the QML layer, so there is nothing to compile.

## Install

### Recommended: managed install, updates with `omarchy plugin update`

```bash
omarchy plugin add https://github.com/murankar/omarchy-eso-server-status.git --enable
```

`omarchy plugin add` clones the repo into `~/.config/omarchy/plugins/murankar.eso-server-status/`,
validates the manifest, and enables the widget. It will ask which bar section to
use, defaulting to the right-hand section. The command will warn you first that
shell plugins run as unsandboxed code inside the long-lived `omarchy-shell`
process — this is expected, and it is a fair moment to read the source.

Verify with `omarchy plugin list | grep eso`.

From then on, updates are a first-class operation:

```bash
omarchy plugin update                           # all git-managed plugins
omarchy plugin update murankar.eso-server-status # just this one
```

`omarchy plugin update` discovers managed plugins by looking for a `.git`
directory in each plugin folder, fetches `origin`, shows you the diff, asks for
confirmation, and fast-forwards. It re-validates the manifest afterwards and
rolls back if the update does not validate, so a bad release cannot leave you
with a broken shell.

Two things worth knowing:

- Updates are **fast-forward only**. If you edit files inside your installed
  copy and commit them, the update will refuse rather than clobber your work
  (it will tell you to reset or reinstall). For local changes, use the
  development install below instead.
- After an update, run `omarchy restart shell`. The plugin's service is
  declared `keepLoaded`, so bar-widget changes hot-reload on their own but
  service changes need a restart to take effect.

Uninstalling:

```bash
omarchy plugin remove murankar.eso-server-status
```

### Development install

For working on the plugin, or if you prefer to manage it yourself:

```bash
git clone https://github.com/murankar/omarchy-eso-server-status.git \
  ~/.config/omarchy/plugins/murankar.eso-server-status
omarchy-shell shell rescanPlugins
omarchy plugin enable murankar.eso-server-status
```

This works identically — `omarchy plugin update` will still manage the
checkout, since it is a git repository — but it fails if you push local
commits, because updates require a fast-forward.

Do not use both methods on the same machine. `omarchy plugin add` refuses to
proceed when a plugin id is already present; if you previously hand-installed
the plugin, remove `~/.config/omarchy/plugins/murankar.eso-server-status` before running
it.

## Usage

| Action | Result |
|---|---|
| **Hover** | Tooltip reads `Game Server Status`, followed by the current situation: `polling paused`, `no games monitored`, `no servers monitored`, `status unavailable`, or a problem summary such as `ESO: PC-NA likely scheduled maintenance` or `FFXIV: 5 problems`. Several games are joined with ` · `. With the `detail` setting on, a healthy fleet reads `7/7 online`. |
| **Left click** | Toggles the panel |
| **Right click** | Opens the status page of the first watched game that has problems; failing that, the first watched game; failing that, the ESO status page |
| **Middle click** | Forces an immediate re-poll instead of waiting out the current interval |

The widget is hidden until the first reading lands, so it never appears in the
bar as a meaningless empty slot during startup. The one exception is the
"no games watched" state: the glyph stays visible and neutral, because it is
the only way back to the **Games** tab, where a game can be switched on again.

### The panel

Left click opens a popout under the bar entry. It is a pure view: it never
performs a request of its own, so opening it does not change the request
budget below.

#### Servers tab — problems only

The **Servers** tab shows the games you are watching and, under each of them,
only the servers that are currently reporting something. A healthy game
contributes no rows at all, so a quiet panel is a short panel.

Rows are grouped by watched game first, then by the provider's own group (the
region for ESO, the data centre for FFXIV, the page for WoW). Clicking a
problem row opens that provider's status page in your browser.

A group heading can also carry the provider's own count for that group
(`AETHER 7/8`), the same two numbers the per-data-centre summary on the
**Games** tab shows. A count in a heading is a claim that it is current, so
it is withheld whenever that is not true: while polling is paused, while the
reading has failed or aged out, the heading names its rows and says nothing
about how many of them are up.

The empty states say exactly why the panel is empty:

| Situation | What it says |
|---|---|
| Everything is up | `All monitored servers online` |
| Nothing is watched | `No games monitored`, with the hint `Enable a game in the Games tab.` |
| No reading yet | `Waiting for first update` |
| The last poll failed or aged out | `Status unavailable` |
| Polling is paused | `Polling paused` |

There are no per-server switches in 2.0. Watching is per game: the **Games**
tab decides which games are in scope.

#### Games tab — what is watched

The **Games** tab lists every game the plugin knows about — Elder Scrolls
Online, Final Fantasy XIV and World of Warcraft — with a state dot, a
one-line state and a switch. The whole row is the switch: tapping it turns the
game on or off, and the change is written to the `watchedGames` setting.

Only ESO is watched out of the box. The state line says what the game is doing
(`All 7 servers online`, `84 of 85 servers online`, `Not monitored`,
`Waiting for first update`, `Status unavailable`), and when every problem of a
game is maintenance it says `Likely scheduled maintenance`.

**Per-data-centre summary.** A provider that publishes per-group counts shows
them under its row. FFXIV groups its 85 worlds by data centre, so a watched
FFXIV row is followed by one compact line per data centre — the name on the
left, `online/total` on the right:

```
Final Fantasy XIV
84 of 85 servers online
  Aether      8/8
  Crystal     8/8
  Dynamis     8/8
  Primal      7/8
  …
```

The lines are quiet by default and amber where a data centre is not whole, so
the one with a world down is easy to pick out. They are **not** part of the
game's row: tapping one does not switch the game on or off, only the row
itself does. Providers that publish no groups (ESO, WoW) are unchanged.

The summary is a live claim about counts, so it is hidden whenever its game's
reading is paused, stale, failed or otherwise not current — a hidden line
claims nothing, while a dimmed count would still be a count.

With the `hideGamesTabWhenSingle` setting on, the **Games** tab is hidden while
exactly one game is watched — there is nothing to choose then. With no games
watched the tab stays: it is the only way to switch one on.

#### Settings tab

All settings are editable from the panel's **Settings** tab and are stored in
your `~/.config/omarchy/shell.json`.

| Tab label | Key | Default | Effect |
|---|---|---|---|
| `Pause polling` | `paused` | `false` | Stop polling entirely and hold the last known status. Resuming forces an immediate refresh |
| `Healthy poll (s)` | `healthyInterval` | `300` | Seconds between polls while everything is online (clamped to at least 120) |
| `Incident poll (s)` | `alertInterval` | `60` | Seconds between polls while an incident is open (clamped to at least 30) |
| `Notify on recovery` | `notifyRecovery` | `true` | Send a desktop notification when a game comes back online |
| `Notify when a server goes down` | `notifyOutage` | `true` | Send a desktop notification when a monitored server goes down |
| `Colour bar icon by status` | `colorizeIcon` | `true` | Colour the bar glyph by the current status; off means a plain glyph in every state |
| `Hide Games tab with one game` | `hideGamesTabWhenSingle` | `false` | Hide the **Games** tab while exactly one game is watched |
| `Count in tooltip` | `detail` | `false` | Append ` - N/M online` to the tooltip |
| `Check for updates` | `checkForUpdates` | `true` | Ask GitHub once a day whether a newer release exists, and say so in the footer. While off, no request is made and the hint is hidden |

`watchedGames` is not a row on this tab: it is controlled from the **Games**
tab. When the setting is absent, the plugin watches ESO only; an explicitly
empty list (`[]`) means no game is watched at all.

A new interval takes effect on the next poll; nothing needs restarting. The
numeric fields are bounded to the same minimums the service clamps to, so a
value cannot be entered that the service would silently override.

> **Muting is gone in 2.0.** The 1.x `mutedServers` setting is ignored. There
> is no per-server mute: the plugin watches whole games, and the **Games** tab
> is the switch.

**Pausing** spends no requests at all, which is the point if you are on a
metered link or simply do not want the icon to change under you. Resuming
forces an immediate refresh rather than waiting out the interval that was left
over, so the panel never presents pre-pause data as current.

Because the counts really are last-known while paused, the plugin stops
claiming a live status everywhere at once. Five surfaces change together, so
the state is unambiguous wherever you happen to be looking:

| Surface | While paused | While live |
|---|---|---|
| Bar glyph | Plain foreground, same as the other bar glyphs | Green / amber / red by fleet status |
| Bar tooltip | `polling paused` | Problem summary, or the count with `detail` on |
| Panel header | `Polling paused - N of M servers online` | `N of M servers online` |
| Every problem row | `paused`, dot in the neutral colour | That server's state and colour |
| Group counts (heading & per-data-centre lines) | Hidden — a dimmed count would still be a count | The provider's own `online/total` |

The per-row change is the important one: a coloured dot next to the word
`paused` would be a state claim the plugin has withdrawn, so while paused each
row's dot and status take the same neutral colour as the server name. Nothing
on screen can be misread as a live reading. Turning polling back on restores
the glyph and every row to the appropriate colour on the next refresh.

## Maintenance awareness

A game that is down is not always broken. Each provider publishes the routine
its game usually keeps, and the plugin uses that as *evidence* — never as
proof.

| Game | What the plugin knows |
|---|---|
| ESO | The weekly maintenance runs on Mondays (UTC) and the window covers the whole day. The site's own message is also read: a message that mentions maintenance (`/maint/i`) is a second, often clearer, piece of evidence |
| FFXIV | The Lodestone's own status codes say maintenance outright (codes 2 and 3), and there is no code that means a world is plainly offline — so the clock is not consulted at all: what the feed says is what is shown |
| WoW | The Statuspage's `under_maintenance` state is authoritative — the page says so itself — so no window is needed |

What that means in the UI:

- Inside the window (or with a maintenance message), a down server becomes
  amber `maintenance` and is worded **likely scheduled maintenance**.
- Outside the window, a down server stays red `offline` and is worded
  **potentially unscheduled outage**.
- The wording is hedged on purpose. A routine is evidence, not proof, and an
  outage that happens to fall outside the window is not thereby proven
  unscheduled.
- A hint never turns a real outage green. Only a fleet that is plainly
  offline can be red, and only a planned window turns it amber.
- The **Games** tab says `Likely scheduled maintenance` when every problem of
  a game is maintenance or scheduled.

## Version footer and the update check

The panel's footer sits below the scrollable tab content, so it is visible on
every tab. It carries three things, on two lines:

```
Version: 2.1.0   Open repository
Update available: v2.2.0
```

- **The installed version**, read from the plugin's own `manifest.json`.
- **A link to the repository**, which opens
  <https://github.com/murankar/omarchy-eso-server-status> in your browser.
- **An update hint**, shown only when a newer release is known *and* the
  update check is on. It names the release by the repository's own tag —
  `v2.1.0`, `2.1.0`; tags are not required to carry a leading `v` — and
  clicking it opens that release's page.

### What the update check does

The plugin asks GitHub **once a day** whether a newer release exists, at a
fixed URL:

```
https://api.github.com/repos/murankar/omarchy-eso-server-status/releases/latest
```

- It is **at most once every 24 hours per shell session**, and the clock is
  stamped whether the check succeeded or not, so a failed check waits another
  day rather than retrying on every tick. The timestamp of the last check is
  kept in memory, not on disk, so restarting the shell checks again — but a
  long-lived session still asks at most once a day.
- It runs **after** the service has polled a provider at least once (or five
  seconds after startup, whichever comes first), so it never delays the first
  status poll.
- It goes through the **same single `curl` process** as every other request,
  one at a time, with the same `--max-time 10` and `--max-filesize` bounds. It
  is never sent while a provider poll is in flight.
- It is **silent on failure**. A timeout, a non-zero exit, a body that is not
  JSON, a rate-limit page — none of them produce a notification, an error, or
  anything on screen, and the last known update hint, if there is one, stays:
  a vanished hint would read as "no update", which a failed check is not in a
  position to say. Only a release that actually parsed can clear it — one
  that compared as "not newer".
- It **never affects the status**. The update hint is a different colour from
  the status text, it never touches the bar glyph, and it never changes the
  panel's subtitle. A plugin that cannot be updated still monitors correctly,
  and a plugin that is up to date says nothing.
- It can be turned off entirely with the `checkForUpdates` setting, which is
  on by default. While it is off, no request is made **and** the hint is
  hidden, even for an update an earlier check knew about.

The GitHub API requires a `User-Agent`, so that one request carries
`-A "omarchy-game-server-status"`. The provider requests do not.

## Providers

| Game | What is tracked | Notes |
|---|---|---|
| **Elder Scrolls Online** | The 7 server keys `PC-EU`, `PC-NA`, `PC-PTS`, `XBOX-EU`, `XBOX-NA`, `PS4-EU`, `PS4-NA` | A value of `true` is online, `2` is "ongoing issues" (amber, still up), anything else is offline. Rows are grouped by region, and the public test server gets a group of its own |
| **Final Fantasy XIV** | The 85 Lodestone worlds, plus the optional Login service gate | The world → data-centre map is static and groups the worlds under Aether, Crystal, Dynamis, Primal, Chaos, Light, Materia, Elemental, Gaia, Mana and Meteor. The status codes are the Lodestone's own: `1` is Online, `2` is Partial Maintenance and `3` is Maintenance, so both maintenance codes read as maintenance; any other code is unknown rather than online or offline |
| **World of Warcraft** | The Statuspage's `Realm Status` component, service level only | A realm-level status would need Blizzard OAuth credentials, which are not included, so realm-level detail is out of scope |

## Request budget

The plugin is deliberately frugal, because it polls small third-party
endpoints and outages are rare and long.

**One poller per shell process.** All networking lives in the plugin's
`service` kind, which the shell instantiates exactly once. The bar widget
itself never issues a request, so a three-monitor setup still makes one
request per interval rather than three. A single Quickshell `Process` is
reused for every request, and requests run **one at a time** across all
providers — a provider with two requests (FFXIV, WoW) runs them sequentially,
never in parallel.

**Asymmetric cadence.** A healthy provider polls rarely; the frequent cadence
is spent only while an incident is actually open, which is the only window
where freshness matters to a user.

| Situation | Interval | Requests/day |
|---|---|---|
| A provider is healthy | 300s (`healthyInterval`) | 288 |
| A provider is in an incident | 60s (`alertInterval`) | 1440 |
| A provider's transport is failing | 60 → 600s backoff | 144 |
| The version check | 24h (`checkForUpdates`) | 1 |

**Exponential backoff** on transport failure (60, 120, 240, 480, 600s), so an
offline network cannot turn the plugin into a request flood.

**A stale reading never lies.** If a poll fails, the last known status is kept
but the glyph drops to the neutral foreground colour, so a dead endpoint cannot
read as "all clear".

**Pausing** stops every request. Resuming forces an immediate refresh.

**The version check is one request a day**, not one per poll. It shares the
same single `Process` as every other request, so it never overlaps a poll —
and it waits for the first poll to have happened, so it never delays one
either. See [Version footer and the update check](#version-footer-and-the-update-check).

## Privacy and network behaviour

This is a network client, so it is worth being precise about what it sends.

**Four sources, nothing else.** The only addresses the plugin ever contacts
are these four sources — six URLs in all, because two of them (FFXIV and WoW)
each need two requests; only FFXIV's second request, the login gate, is
optional:

```
https://esoserverstatus.net/api/refresh
https://frontier.ffxiv.com/worldStatus/current_status.json
https://frontier.ffxiv.com/worldStatus/gate_status.json
https://worldofwarcraft.statuspage.io/api/v2/status.json
https://worldofwarcraft.statuspage.io/api/v2/components.json
https://api.github.com/repos/murankar/omarchy-eso-server-status/releases/latest
```

The FFXIV login gate is an optional request: if it does not answer, the plugin
reads on without it. The GitHub address is the once-a-day version check, and it
is not contacted at all when the `checkForUpdates` setting is off.

There is no analytics, no telemetry, and no crash reporting. The plugin never
contacts a developer or a package registry other than GitHub, and only to ask
whether a newer release of itself exists — see
[Version footer and the update check](#version-footer-and-the-update-check).

**No data is collected, stored, or transmitted.** The plugin reads public
status documents and renders a colour. It writes no files of its own, keeps no
database, sends no identifiers, and has no configuration that could be used to
report anything back. Nothing it learns is transmitted onward.

**What the sites can see.** Like any HTTP client, the request necessarily
reveals your IP address and the `curl` user agent to the site, plus the two
headers the ESO endpoint requires. The plugin sets no cookies and stores none —
`curl` is invoked without a cookie jar, so any session cookie in the response
is ignored and not persisted. There is no way to use this widget without the
sites seeing that your machine contacted them, which is the same exposure as
visiting the status pages yourself.

**When it contacts the sites.** Only while the plugin is installed and enabled,
at the cadence in the table above — 300s while healthy, 60s during an incident,
and backing off to 600s on transport failure. Uninstalling the plugin ends all
outbound traffic:

```bash
omarchy plugin remove murankar.eso-server-status
```

**Right click** is a separate, user-initiated request: it opens the game's
status page in your browser exactly as clicking the links in this README would.
Opening the panel itself is not a network request. The footer's **Open
repository** link and the update hint are the same: they open a page in your
browser, and the plugin itself makes no request when they are clicked.

**HTTPS only, and no redirects.** Every URL is a hardcoded `https://`
constant and `curl` is invoked without `-L`, so a request cannot be redirected
to a plaintext or third-party host. Certificate verification stays enabled —
`-k` is never used — and no credentials are ever sent, since the invocation
includes neither `--user` nor `--netrc`.

**Bounded responses.** `curl --max-filesize 1048576` caps what the collector
can be made to buffer, the body is refused before it is parsed if it is longer
than 65536 characters, and a payload claiming more than 256 rows is rejected
outright. Every request is bounded by `--max-time 10`, with a 15-second
watchdog in the service so a request that never reports is failed by hand.

**Plain text only.** Names, groups and messages from a payload are rendered
with `Text.PlainText` and reduced to a name-shaped alphabet, so a compromised
endpoint cannot smuggle markup into the UI and cannot make Qt fetch a resource
of its choosing. Notifications carry a plain-text summary such as
`0 of 7 servers online - PC-NA likely scheduled maintenance`.

## Theming

Colours come from your active Omarchy theme and update live on a theme switch.

Theme colour *names* are not reliably semantic across themes — `lumon` ships a
blue under `green`, `lupine` a purple, `white` a grey, and several others are
similarly mismapped. `core/Theme.mjs` therefore parses the active theme's
palette and selects the first candidate whose **actual hue** falls in the
required band, falling back to a fixed, hue-correct constant when a theme
offers nothing usable. Tested across all 21 stock Omarchy themes; every one
produces a correct green, orange, and red.

## Architecture

```
Service.qml     one per shell process; owns the Process, the Timer, and all state
BarWidget.qml   per bar surface; reads published state, renders, handles input
Panel.qml       per bar surface; the popout, a view onto the same service
core/           the platform-neutral layer, shared by every QML file
  Settings.mjs    setting reads, the watch list, the intervals
  Polling.mjs     due/backoff/overdue rules and the per-provider state shapes
  Verdict.mjs     statuses, wording, the tooltip and the empty views
  Version.mjs     the update check: URLs, cadence, release parsing
  Theme.mjs       hue-aware colour selection from the active theme's palette
providers/      the pure-JS provider core
  Registry.mjs    the provider list, in the order the panel shows it
  Normalize.mjs   shared normalization: caps, sanitizing, the verdict
  Maintenance.mjs the maintenance-window model and the scheduled hints
  Eso.mjs         the ESO provider
  Ffxiv.mjs       the FFXIV provider
  Statuspage.mjs  a provider factory for Statuspage-style pages
  Wow.mjs         the World of Warcraft provider
manifest.json   plugin metadata and the settings schema
tests/          the test suites and the captured payload fixtures
  providers.test.js     provider, normalization and maintenance-model tests
  core.test.js          tests for the core layer (settings, polling, verdicts,
                        version, theme)
  architecture.test.js  the guard that keeps core/ and providers/ shell-free
  fixtures/             captured live API payloads
```

The split matters: the widget can be instantiated many times (one per monitor)
while the service cannot, which is what keeps the request count independent of
monitor count. The `core/` layer is the platform-neutral half of the QML
files' logic, extracted so a future KDE Plasma frontend can reuse it verbatim.

`Panel.qml` is nested inside the bar widget rather than declared as its own
entry point. It is handed the live service object, so it is a view and never a
second source of truth: opening the panel adds no polling, and it cannot drift
from what the bar glyph reports.

`service` is declared `keepLoaded: true` so that editing and hot-reloading the
bar widget cannot orphan the live service object. The trade-off is that changes
to the service itself need `omarchy restart shell` rather than the usual
automatic reload.

The `.mjs` modules under `core/` and `providers/` are plain ES modules with no
imports beyond each other, so the same files run under Node (for the tests)
and under QML (for the plugin). Adding a game is described in
[Adding a provider](docs/ADDING-A-PROVIDER.md).

## Development

Changes are recorded in [Patch Notes](Patch-Notes.md), newest version first.

```bash
node --test tests/providers.test.js tests/core.test.js tests/architecture.test.js
omarchy plugin validate .
omarchy restart shell                       # required after editing Service.qml
```

The test suite is pure Node — no QML, no shell, no network — and reads the
captured payloads under `tests/fixtures/`: `providers.test.js` covers the
providers, the normalization helpers and the maintenance model;
`core.test.js` covers the settings, polling, verdict, version and theme
formulas the QML files call; `architecture.test.js` guards the
platform-neutral layer. Run all three with the command above.

`omarchy plugin validate .` checks the manifest against the schema. If
`qmllint` is available, it is worth a run over the QML files:

```bash
qmllint -I /usr/share/omarchy/shell ./*.qml
```

To look at the panel without a full desktop, the same harness as the test
suite is what the plugin's own state is built from; `omarchy agent look plugin`
and the headless Quickshell harness can render the bar widget offscreen.

Bar-widget edits hot-reload on save. Watch the log with:

```bash
journalctl --user -f | grep eso
```

A widget failing to load is logged as `Plugin widget murankar.eso-server-status failed`
with the QML error; a widget that loads but silently shows nothing is usually a
missing `implicitWidth`/`implicitHeight` on the root item.

To confirm the request behaviour, the network calls are visible as `curl`
processes while a poll is in flight.

## Credits

Data from:

- [esoserverstatus.net](https://esoserverstatus.net/), which is not affiliated
  with ZeniMax Online Studios or Bethesda Softworks
- [frontier.ffxiv.com](https://frontier.ffxiv.com/) and the
  [Lodestone](https://na.finalfantasyxiv.com/lodestone/worldstatus/), published
  by Square Enix
- [worldofwarcraft.statuspage.io](https://worldofwarcraft.statuspage.io/),
  published by Blizzard Entertainment

Elder Scrolls Online, Final Fantasy XIV and World of Warcraft are trademarks
of their respective owners. This plugin is a third-party status reader and is
not affiliated with, endorsed by, or sponsored by ZeniMax Online Studios,
Bethesda Softworks, Square Enix, or Blizzard Entertainment.

## License

MIT — see [LICENSE](LICENSE). In short: use it however you like, including
commercially, but keep the copyright notice in any copy or substantial portion
of the plugin.

Built by Matthias Urankar.
