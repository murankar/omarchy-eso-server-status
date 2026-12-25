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
- Outbound HTTPS to three fixed sources:
  - ESO: `https://esoserverstatus.net/api/refresh` (sent with the
    `X-Requested-With` and `Accept` headers the endpoint expects)
  - FFXIV: `https://frontier.ffxiv.com/worldStatus/current_status.json`, plus
    the optional `https://frontier.ffxiv.com/worldStatus/gate_status.json`
  - WoW: `https://worldofwarcraft.statuspage.io/api/v2/status.json` and
    `https://worldofwarcraft.statuspage.io/api/v2/components.json`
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
claiming a live status everywhere at once. Four surfaces change together, so
the state is unambiguous wherever you happen to be looking:

| Surface | While paused | While live |
|---|---|---|
| Bar glyph | Plain foreground, same as the other bar glyphs | Green / amber / red by fleet status |
| Bar tooltip | `polling paused` | Problem summary, or the count with `detail` on |
| Panel header | `Polling paused - N of M servers online` | `N of M servers online` |
| Every problem row | `paused`, dot in the neutral colour | That server's state and colour |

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
| FFXIV | The weekly maintenance runs on Tuesdays from 10:00 UTC (about 02:00 PST). The window is given its longest observed length, 24 hours, because the world status feed carries no message of its own |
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

## Providers

| Game | What is tracked | Notes |
|---|---|---|
| **Elder Scrolls Online** | The 7 server keys `PC-EU`, `PC-NA`, `PC-PTS`, `XBOX-EU`, `XBOX-NA`, `PS4-EU`, `PS4-NA` | A value of `true` is online, `2` is "ongoing issues" (amber, still up), anything else is offline. Rows are grouped by region, and the public test server gets a group of its own |
| **Final Fantasy XIV** | The 85 Lodestone worlds, plus the optional Login service gate | The world → data-centre map is static and groups the worlds under Aether, Crystal, Dynamis, Primal, Chaos, Light, Materia, Elemental, Gaia, Mana and Meteor. Only status code `1` is verified as online; every other code is currently treated as offline |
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

**Exponential backoff** on transport failure (60, 120, 240, 480, 600s), so an
offline network cannot turn the plugin into a request flood.

**A stale reading never lies.** If a poll fails, the last known status is kept
but the glyph drops to the neutral foreground colour, so a dead endpoint cannot
read as "all clear".

**Pausing** stops every request. Resuming forces an immediate refresh.

## Privacy and network behaviour

This is a network client, so it is worth being precise about what it sends.

**Three sources, nothing else.** The only addresses the plugin ever contacts
are:

```
https://esoserverstatus.net/api/refresh
https://frontier.ffxiv.com/worldStatus/current_status.json
https://frontier.ffxiv.com/worldStatus/gate_status.json
https://worldofwarcraft.statuspage.io/api/v2/status.json
https://worldofwarcraft.statuspage.io/api/v2/components.json
```

The FFXIV login gate is an optional request: if it does not answer, the plugin
reads on without it.

There is no analytics, no telemetry, no crash reporting, no update check, and
no home-server-style beacon. The plugin never contacts a developer, a package
registry, or any third party other than the sites it displays.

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
Opening the panel itself is not a network request.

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
similarly mismapped. `Theme.js` therefore parses the active theme's palette and
selects the first candidate whose **actual hue** falls in the required band,
falling back to a fixed, hue-correct constant when a theme offers nothing
usable. Tested across all 21 stock Omarchy themes; every one produces a correct
green, orange, and red.

## Architecture

```
Service.qml     one per shell process; owns the Process, the Timer, and all state
BarWidget.qml   per bar surface; reads published state, renders, handles input
Panel.qml       per bar surface; the popout, a view onto the same service
Theme.js        hue-aware colour selection from the active theme's palette
providers/      the pure-JS provider core
  Registry.mjs    the provider list, in the order the panel shows it
  Normalize.mjs   shared normalization: caps, sanitizing, the verdict
  Maintenance.mjs the maintenance-window model and the scheduled hints
  Eso.mjs         the ESO provider
  Ffxiv.mjs       the FFXIV provider
  Statuspage.mjs  a provider factory for Statuspage-style pages
  Wow.mjs         the World of Warcraft provider
manifest.json   plugin metadata and the settings schema
tests/          the provider test suite and its fixtures
```

The split matters: the widget can be instantiated many times (one per monitor)
while the service cannot, which is what keeps the request count independent of
monitor count.

`Panel.qml` is nested inside the bar widget rather than declared as its own
entry point. It is handed the live service object, so it is a view and never a
second source of truth: opening the panel adds no polling, and it cannot drift
from what the bar glyph reports.

`service` is declared `keepLoaded: true` so that editing and hot-reloading the
bar widget cannot orphan the live service object. The trade-off is that changes
to the service itself need `omarchy restart shell` rather than the usual
automatic reload.

The `.mjs` provider modules are plain ES modules with no imports beyond each
other, so the same files run under Node (for the tests) and under QML (for the
plugin). Adding a game is described in
[Adding a provider](docs/ADDING-A-PROVIDER.md).

## Development

Changes are recorded in [Patch Notes](Patch-Notes.md), newest version first.

```bash
node --test tests/providers.test.js        # 111 provider tests
omarchy plugin validate .
omarchy restart shell                       # required after editing Service.qml
```

The test suite is pure Node — no QML, no shell, no network — and reads the
captured payloads under `tests/fixtures/`:

```bash
node --test tests/providers.test.js
```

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
