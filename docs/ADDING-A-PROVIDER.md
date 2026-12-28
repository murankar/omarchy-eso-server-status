# Adding a provider

How to add a game to the Game Server Status plugin.

The provider core is deliberately small: a provider describes its own requests
and how to read them, and everything else — the fetching, the scheduling, the
backoff, the notifications — lives in `Service.qml` and does not care which
game it is about.

## The module format

Providers are ES modules (`.mjs`) under `providers/`. They are loaded two
ways, from the same files:

- by QML, as `import "providers/Registry.mjs" as Registry` in `Service.qml`,
  `BarWidget.qml` and `Panel.qml`;
- by Node, as `import { myProvider } from "../providers/My.mjs"` in the test
  suite.

The modules use no Node APIs and no QML, so the same file runs in both places.
That is the whole reason the provider core is `.mjs` and not a QML file: the
parsers are pure functions, and a pure function can be tested without a shell.

## The provider object

A provider is a plain object with these fields:

| Field | Type | Meaning |
|---|---|---|
| `id` | string | The stable id. This is what `watchedGames` stores, so it must never change once shipped |
| `name` | string | The full game name, shown in the panel (`Elder Scrolls Online`) |
| `shortName` | string | The short form, used in notifications and the tooltip (`ESO`) |
| `siteUrl` | string | The status page, opened by a click on a problem row. Must be `https://` |
| `icon` | string | A glyph for the game row. Currently `""` for every provider |
| `apiVersion` | number | The provider API version this provider was written against. Must be `PROVIDER_API_VERSION` (2) |
| `requests` | array | The requests to make, in order. See below |
| `maxRows` | number | The largest fleet this provider accepts (256) |
| `maxBodyChars` | number | The largest body this provider accepts (65536) |
| `maintenance` | object | Optional. When the fleet is usually down. See below |
| `parse` | function | `(payloads) => result \| null`. Pure. See below |

### The API version

`apiVersion` says which version of the provider contract the provider was
written against. The registry only admits the providers whose version is the
current one, so a provider built for an older contract — or a newer one — is
skipped rather than handed to a UI that expects a different shape.

```js
import { PROVIDER_API_VERSION } from "./Normalize.mjs";

export var myProvider = {
  // ...
  apiVersion: PROVIDER_API_VERSION,
};
```

The value is the number `2`, not the string `"2"`. The registry compares it
with `===`, so a provider cannot pass itself off as the current version by
spelling it differently.

A provider that is not admitted is simply not in `providers`: it is not
polled, it has no tab, and `byId()` answers `null` for it. The raw list is
still exported as `allProviders`, so the tests can look at what was offered
and why it was not admitted.

### Requests

Each request is an object:

```js
{ id: "current", url: "https://example.invalid/status.json", headers: ["Accept: application/json"], optional: true }
```

| Field | Meaning |
|---|---|
| `id` | The key the body is stored under. `parse()` receives it as `payloads[id]` |
| `url` | The fixed `https://` URL. No redirects are followed, so it must be the final URL |
| `headers` | Optional. Each entry is one `curl -H` argument |
| `optional` | Optional. `true` means a failure of this request does not fail the provider — the body is simply absent |

Requests of one provider run **sequentially**, one at a time, on the single
shared process. A provider with two requests therefore costs two round trips,
not two connections.

### Maintenance metadata

```js
maintenance: {
  windows: [{ day: 1, startHour: 0, durationHours: 24 }],
  messageHints: true,
}
```

| Field | Meaning |
|---|---|
| `windows` | The routine. Each window is `{ day, startHour, durationHours }` |
| `messageHints` | `true` means the provider's `message` is read for a maintenance notice |

`day` is the UTC weekday, counting Sunday as `0` — so Monday is `1` and
Tuesday is `2`. `startHour` is the UTC hour the window opens, and
`durationHours` how long it runs. The window may cross midnight or the end of
the week; the arithmetic is done on elapsed time within the week, so a
24-hour window that opens Tuesday 10:00 UTC is still open on Wednesday at
09:59 UTC and closed at 10:00.

ESO is the provider that publishes one: its weekly maintenance covers the
whole of Monday UTC. FFXIV publishes none — its feed says "maintenance" in
its own status codes, and it has no code that means a world is plainly
offline, so a window would have nothing to retag and is not published at all.

`messageHints` is only `true` where the message field really is about
maintenance — ESO's site posts its notice there. The FFXIV feed publishes no
message, so it does not ask for one.

The whole `maintenance` object is optional. A provider without it is left
exactly as it was parsed: there is no routine to know about, so nothing is
said.

## The normalized result

`parse()` returns the result the QML layer consumes, or `null` for a body
that cannot be believed. It is built by `Normalize.finalize()`, which does the
sanitizing and the counting:

```js
import { finalize } from "./Normalize.mjs";

finalize({
  onlineCount: 84,
  totalCount: 85,
  problems: [
    { key: "Gilgamesh", label: "Gilgamesh", group: "Aether", state: "offline" },
  ],
  groups: [
    { key: "Aether", label: "Aether", online: 7, total: 8 },
  ],
  message: "",
  maxRows: MAX_ROWS,
});
```

The result is:

| Field | Meaning |
|---|---|
| `ok` | Always `true` on a result. `null` is how a failed parse says so |
| `status` | The verdict: `green`, `orange` or `red` |
| `onlineCount` | How many servers are online |
| `totalCount` | How many servers there are |
| `problems` | The rows that are not online: `[{ key, label, group, state, hint? }]` |
| `groups` | The optional per-group summary: `[{ key, label, online, total }]`. Always a list, empty when there is nothing to report |
| `message` | A short, plain-text status message, if the source publishes one |

### The groups

A group is a heading with a count under it: "Aether — 7 of 8 up". It is
optional, and only a provider that knows a natural grouping reports one.
FFXIV is the one that does: its worlds are grouped by data centre, and the
data centre map is static (see below).

The shape of a group is small on purpose:

| Field | Meaning |
|---|---|
| `key` | The plain-text key of the group. Used as an identifier, never rewritten |
| `label` | The plain-text heading shown to the reader |
| `online` | How many of the group's servers are online |
| `total` | How many servers the group has |

The counts are whole numbers, and `online` is never more than `total`.
`finalize()` drops a group that breaks any of that — a negative count, a
count that is not a whole number, a count that is not a number at all, or
more online than in total — rather than repairing it. A group whose numbers
do not add up is a claim that cannot be trusted, and the honest thing to do
with it is leave it out. The list is capped at `MAX_GROUPS` (64) for the same
reason the row list is capped.

The groups are a summary of the same servers the problems come from: the
counts across all the groups must add up to `onlineCount` and `totalCount`.
A row that is not one of the provider's own servers — FFXIV's login gate, for
instance — is not counted in any group.

### The states

| State | Meaning |
|---|---|
| `online` | Up |
| `offline` | Plainly down |
| `issues` | Up, but impaired |
| `maintenance` | Being worked on |
| `unknown` | Could not be read |

A row that is `online` is not a problem and is dropped from `problems`. A row
that is `unknown` **is** a problem: an unreadable row is worth showing, and it
must never be hidden behind a softer label.

### A numeric status code

Some feeds publish a number per server rather than a name for its state. The
mapping from that number to a state has to be *verified* against the source,
not guessed: a code that means "maintenance" read as an outage turns the panel
red during a routine window, and a code that means nothing read as "online"
hides a real problem.

The rule that follows from that: a code that is not known is `unknown`. Never
`online`, and never a plain `offline` either — an unreadable code is not
evidence of an outage.

FFXIV is the case in point. The Lodestone's own world status page renders
each world with the class `world-ic__<code>` and lists in its legend what
each class means, so the codes are read straight off the source:

| Code | Lodestone says | Read as |
|---|---|---|
| `1` | Online | `online` |
| `2` | Partial Maintenance | `maintenance` |
| `3` | Maintenance | `maintenance` |
| anything else | — | `unknown` |

Two of the three codes are maintenance. "Partial Maintenance" means some of a
world's services are down, which is a world being worked on and not an
outage, so it reads the same as a full maintenance.

The login gate is a separate service with its own document, and it publishes
only one bit of information: status `1` means the gate is open, any other
value means it is closed. Nothing says *why* it is closed, so a closed gate
reads as `unknown` rather than as an outage.

### A static map

Some feeds publish only names — FFXIV reports world names and nothing else.
To group them under a heading, the provider keeps a static map of its own:
the 85 Lodestone worlds and the data centre each one belongs to. The map is
the only way to know the grouping, since the endpoint does not say.

The map is also what the group counts are built from. A data centre appears
in the summary when the payload holds at least one of its worlds — including
when every one of them is up, because a heading that only shows up when
something is wrong is a heading the reader cannot trust to be there.

### The hints

A `hint` is a guess about *why* a row is down, never a fact:

| Hint | Meaning |
|---|---|
| `scheduled` | This looks like the game's usual maintenance window |
| `unscheduled` | It does not |

Only these two values are carried; anything else is dropped. The UI words both
as "likely" and "potentially" for that reason.

Hints are attached by `Maintenance.applyMaintenance()`, not by `parse()`: the
clock belongs to the layer that has one, and the parsers stay pure. A `hint`
field is only present on a problem when there is one — a problem without a hint
has no `hint` key at all.

### The red rule

The verdict is computed, not chosen:

- `green` — no problems and `onlineCount === totalCount`.
- `red` — `onlineCount === 0`, **every** problem is plainly `offline`, and
  there are at least as many problems as servers.
- `orange` — anything in between.

An issue or a maintenance window is not an outage, so it never turns the bar
red. That is why a fleet that is wholly down inside its maintenance window is
amber rather than red: a planned window is not an incident.

### The bounds

`finalize()` refuses a result it cannot believe — a missing, negative or
fractional count, a count above the row cap, a row list over the cap — and
returns `null` for it. `null` means "no reading", which the UI renders
differently from a reading of zero servers.

The bounds it applies:

- `MAX_ROWS` (256) is the largest fleet and the largest problem list.
- `MAX_BODY_CHARS` (65536) is the largest body, checked **before** `JSON.parse`.
- `MAX_GROUPS` (64) is the largest group list.
- Displayed names are reduced to a name-shaped alphabet (`A-Za-z0-9`, space,
  underscore, period, hyphen), so markup cannot reach a label.
- Messages are stripped of control characters, collapsed to single spaces and
  capped at 200 characters.

## Step by step

### 1. Create the module

`providers/My.mjs`:

```js
import { MAX_ROWS, MAX_BODY_CHARS, PROVIDER_API_VERSION, plain, safeMessage, finalize } from "./Normalize.mjs";

export function parseMy(payloads) {
  var raw = payloads || {};
  var body = raw.status;
  if (typeof body !== "string" || body.length > MAX_BODY_CHARS) return null;

  var payload;
  try {
    payload = JSON.parse(body);
  } catch (e) {
    return null;
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;

  var servers = payload.servers;
  if (!servers || typeof servers !== "object" || Array.isArray(servers)) return null;

  var names = Object.keys(servers);
  if (names.length === 0 || names.length > MAX_ROWS) return null;

  var onlineCount = 0;
  var problems = [];
  for (var i = 0; i < names.length; i++) {
    var name = names[i];
    if (servers[name] === true) {
      onlineCount++;
      continue;
    }
    problems.push({
      key: plain(name),
      label: plain(name),
      group: "",
      state: "offline",
    });
  }

  return finalize({
    onlineCount: onlineCount,
    totalCount: names.length,
    problems: problems,
    message: safeMessage(payload.message),
    maxRows: MAX_ROWS,
  });
}

export var myProvider = {
  id: "my",
  name: "My Game",
  shortName: "MY",
  siteUrl: "https://example.invalid/",
  icon: "",
  apiVersion: PROVIDER_API_VERSION,
  requests: [{ id: "status", url: "https://example.invalid/status.json" }],
  maxRows: MAX_ROWS,
  maxBodyChars: MAX_BODY_CHARS,
  parse: parseMy,
};

export default myProvider;
```

A Statuspage-style game needs no new parser at all — the factory in
`Statuspage.mjs` builds one:

```js
import { statuspageProvider } from "./Statuspage.mjs";

export var myProvider = statuspageProvider({
  id: "my",
  name: "My Game",
  shortName: "MY",
  siteUrl: "https://mygame.statuspage.io/",
  baseUrl: "https://mygame.statuspage.io",
  componentNames: ["Realm Status"],
  group: "My Game",
});
```

### 2. Add it to the registry

`providers/Registry.mjs`:

```js
import { myProvider } from "./My.mjs";

export var allProviders = [esoProvider, ffxivProvider, wowProvider, myProvider];
```

The registry order is the order the panel shows, and the order the providers
are polled in. Add the import and the entry.

The list of providers the panel may use is derived from that list: a provider
is admitted when it carries the current `apiVersion` and has a usable id and
parser. A provider that is not admitted is skipped, not crashed on — so a
provider that is half-written cannot take the panel down.

### 3. Add a fixture

Capture a real response and save it under `tests/fixtures/`, named after what
it is (`my-status.json`). A fixture pins the shape of the live API, so an
upstream change is noticed early rather than in production.

### 4. Add tests

In `tests/providers.test.js`: assert the fixture's shape, assert the provider
object's fields, and feed the fixture — and mutated copies of it — through
`parse()` to assert the normalized output.

```js
test("My fixture parses green with 3/3 and no problems", () => {
  const result = parseMy({ status: myPayload() });
  assert.ok(result);
  assert.equal(result.status, "green");
  assert.equal(result.onlineCount, 3);
  assert.equal(result.totalCount, 3);
  assert.deepEqual(result.problems, []);
});

test("My returns null for a malformed payload", () => {
  assert.equal(parseMy({}), null);
  assert.equal(parseMy({ status: "not json" }), null);
});
```

### 5. Run the checks

```bash
node --test tests/providers.test.js
omarchy plugin validate .
```

Then sync the plugin into the shell and try it:

```bash
omarchy restart shell
```

## Rules

These are the rules the existing providers hold to. They are not stylistic.

- **No I/O, no network, no clock inside `parse()`.** It is a pure function
  from payload text to a result. The clock belongs to `Service.qml`, which
  passes it to `Maintenance.applyMaintenance()`. A parse that reads the clock
  cannot be tested from a fixed timestamp.
- **Plain labels only.** Remote text is reduced to a name-shaped alphabet and
  rendered with `Text.PlainText`. Never let markup reach a label, and never
  let a label become markup.
- **Fixed `https://` URLs.** The URL is a constant in the provider, `curl` is
  invoked without `-L`, so a request cannot be redirected, and certificate
  verification is never turned off.
- **Respect the payload caps.** Check `maxBodyChars` before `JSON.parse`, and
  refuse a fleet larger than `maxRows`. A hostile endpoint must not be able to
  make the shell hold a large body or build a large UI.
- **Unknown is never green.** A row that could not be read is `unknown`, which
  is a problem, not a healthy row. A reading that cannot be believed returns
  `null` — never a partial reading presented as a whole one.
- **Never soften a real outage.** A hint says "likely", never "is". Only a
  plainly offline fleet can be red, and only a planned window turns it amber.

## Reference

- `providers/Normalize.mjs` — `finalize()`, `finalizeGroups()`, `plain()`,
  `safeMessage()`, `computeState()`, `worseState()`, `MAX_ROWS`,
  `MAX_BODY_CHARS`, `MAX_GROUPS`, `PROVIDER_API_VERSION`
- `providers/Maintenance.mjs` — `applyMaintenance()`,
  `inMaintenanceWindow()`, `messageSuggestsMaintenance()`
- `providers/Statuspage.mjs` — `statuspageProvider()`, `parseStatuspage()`
- `providers/Ffxiv.mjs` — `parseFfxiv()`, `WORLD_DC`, `DC_ORDER`
- `providers/Registry.mjs` — the provider list (`allProviders`, an array,
  not a call), `isCompatible()` and `byId()`
- `Service.qml` — the fetcher, the scheduler and the notifier
