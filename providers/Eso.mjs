// Provider for the ESO server status site.
//
// The site keys its payload device-first -- PC-EU, PS4-NA, XBOX-EU -- which
// reads as a device with a region stuck on the end rather than as a region
// hosting a device. The panel groups by region instead: a heading names the
// region once, and the rows under it name only the device.
//
// The payload key is never rewritten. The label is carried beside the key and
// never in place of it, so changing what a row *shows* never changes what an
// existing setting *means*.

import { MAX_ROWS, MAX_BODY_CHARS, PROVIDER_API_VERSION, plain, safeMessage, finalize } from "./Normalize.mjs";

// Regions with a fixed position in the list. Anything else sorts after the
// test server rather than being dropped: a console the site adds later should
// still appear, just below the fleet we know about.
var REGIONS = ["NA", "EU"];
var TEST_REGION = "PTS";

// Names as the panel shows them. A device missing from this table keeps its
// own name, so an unknown console gets a row rather than a blank one.
var DEVICES = { "PS4": "PlayStation" };

// Split on the *last* hyphen, so a device name containing one does not throw
// the region off. Returns null for a name with no usable region part at all.
function split(name) {
  var text = String(name === undefined || name === null ? "" : name);
  var cut = text.lastIndexOf("-");
  if (cut <= 0 || cut === text.length - 1) return null;
  return { device: text.slice(0, cut), region: text.slice(cut + 1) };
}

function deviceLabel(device) {
  return DEVICES[String(device).toUpperCase()] || device;
}

// The display name: the device alone, because the region is already the
// heading it sits under. Repeating it on every row in the group would say the
// same thing seven times. The test server is returned untouched, by name, and
// keeps its own prefix -- it is not in a region group.
function label(name) {
  var parts = split(name);
  if (!parts || parts.region === TEST_REGION) return plain(name);
  return plain(deviceLabel(parts.device));
}

// The region a server groups under, or "" when the name carries none.
function region(name) {
  var parts = split(name);
  return parts ? plain(parts.region) : "";
}

// The heading shown above a group. The public test server is not a region, so
// it gets a group of its own.
function groupLabel(regionText) {
  if (regionText === TEST_REGION) return "Public Test Server";
  return plain(regionText);
}

// NA, then EU, then the test server, then whatever the site adds later.
function groupRank(regionText) {
  var i = REGIONS.indexOf(regionText);
  if (i !== -1) return i;
  return regionText === TEST_REGION ? REGIONS.length : REGIONS.length + 1;
}

// Sort key for a row: region first, then display name, so the order is the
// same whether you read it off the group or off the rows.
function compare(a, b) {
  var ra = region(a.name);
  var rb = region(b.name);
  var byGroup = groupRank(ra) - groupRank(rb);
  if (byGroup !== 0) return byGroup;
  var la = String(label(a.name));
  var lb = String(label(b.name));
  if (la < lb) return -1;
  if (la > lb) return 1;
  return 0;
}

// A server counts as online only on a literal boolean true. The site also
// uses 2 for "ongoing issues", which is deliberately not online so a partial
// outage reads orange rather than green.
function stateOf(value) {
  if (value === true) return "online";
  if (value === 2) return "issues";
  return "offline";
}

// The raw payload -> { names, servers, message } step, shared by the
// normalized reading and the legacy row list.
//
// Returns null for anything that cannot be believed: a body that is not
// JSON, a body that is not an object, a missing or non-object `servers`
// map, an empty fleet, or a fleet larger than the row cap.
function readRefresh(raw) {
  if (typeof raw !== "string") return null;
  if (raw.length > MAX_BODY_CHARS) return null;

  var payload;
  try {
    payload = JSON.parse(raw);
  } catch (e) {
    return null;
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;

  var servers = payload.servers;
  // typeof [] is "object", so an array here yields two rows named 0 and 1 --
  // hence the explicit array check.
  if (!servers || typeof servers !== "object" || Array.isArray(servers)) return null;

  var names = Object.keys(servers);
  if (names.length === 0) return null;
  if (names.length > MAX_ROWS) return null;

  return { names: names, servers: servers, message: payload.message };
}

// The legacy per-server rows, as the 1.4.x panel expects them:
// [{ name, state }] with name being the *raw payload key*.
//
// The key is never rewritten. `mutedServers` is a list of exactly these keys,
// so a label is carried beside the key and never in place of it: changing
// what a row *shows* must not change what an existing setting *means*.
//
// The rows are returned in payload order (the order the keys appear in the
// document), not in panel order. The panel sorts a copy of this list itself
// (see the compare() above), so the service has no opinion about the order
// and cannot get it wrong.
//
// Returns null for the same reasons readRefresh() does, so a caller can
// treat "no rows" and "no reading" the same way.
export function parseEsoRows(raw) {
  var read = readRefresh(raw);
  if (!read) return null;

  var rows = [];
  for (var i = 0; i < read.names.length; i++) {
    var name = read.names[i];
    rows.push({ name: name, state: stateOf(read.servers[name]) });
  }
  return rows;
}

// Parse the refresh payload.
//
// Returns null for anything that cannot be believed: a body that is not
// JSON, a body that is not an object, a missing or non-object `servers`
// map, an empty fleet, or a fleet larger than the row cap.
export function parseEso(payloads) {
  var input = payloads || {};
  var read = readRefresh(input.refresh);
  if (!read) return null;

  var names = read.names;
  var servers = read.servers;

  var onlineCount = 0;
  var problems = [];
  var rows = [];

  for (var i = 0; i < names.length; i++) {
    var name = names[i];
    var value = servers[name];
    var state = stateOf(value);
    var row = { name: name, state: state };
    rows.push(row);
    if (state === "online") {
      onlineCount++;
    } else {
      problems.push({
        key: plain(name),
        label: label(name),
        group: groupLabel(region(name)),
        state: state,
      });
    }
  }

  rows.sort(compare);

  return finalize({
    onlineCount: onlineCount,
    totalCount: names.length,
    problems: problems,
    message: safeMessage(read.message),
    maxRows: MAX_ROWS,
  });
}

export var esoProvider = {
  id: "eso",
  name: "Elder Scrolls Online",
  shortName: "ESO",
  siteUrl: "https://esoserverstatus.net/",
  icon: "",
  // The provider API version this provider was written against.
  apiVersion: PROVIDER_API_VERSION,
  requests: [
    {
      id: "refresh",
      url: "https://esoserverstatus.net/api/refresh",
      headers: ["X-Requested-With: XMLHttpRequest", "Accept: application/json"],
    },
  ],
  // When the fleet is usually down.
  //
  // ESO runs its weekly maintenance on Mondays (day 1, UTC) and the window
  // runs the whole day. A rare mid-week outage is *not* covered by this, so
  // it keeps saying "offline" -- the window is a hint, not a blanket excuse
  // for every red the fleet ever shows.
  //
  // The message field carries the same idea: the site posts a maintenance
  // notice there, so a message that mentions maintenance is a second, and
  // often clearer, piece of evidence.
  maintenance: {
    windows: [{ day: 1, startHour: 0, durationHours: 24 }],
    messageHints: true,
  },
  maxRows: MAX_ROWS,
  maxBodyChars: MAX_BODY_CHARS,
  parse: parseEso,
};

export default esoProvider;
