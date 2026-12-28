// Maintenance awareness: is a fleet down because the game is being worked on,
// or because something broke?
//
// Everything here is pure: no I/O, no globals, no QML, no Node APIs. The clock
// is passed in as a number of seconds, so every decision here is reproducible
// from a fixed timestamp.
//
// The model is deliberately modest. A hint is a *guess*: the game keeps to a
// routine, and a fleet that is down while the routine is happening is probably
// being worked on. That is worth saying out loud, because "the game is down"
// and "the game is down for maintenance" are different things to a reader.
//
// But a guess must never become an excuse. Two rules keep it honest:
//
//   * outside the window a down fleet is still an outage -- red, and called
//     an outage. A routine is not a blanket excuse for every red a fleet ever
//     shows.
//   * the hint never changes the severity on its own. Only a fleet that is
//     plainly offline can be red, and a fleet inside its maintenance window
//     reads amber, because a planned window is not an incident.
//
// The window arithmetic is generic: a window may start on any UTC day and may
// run past midnight or past the end of the week, so the comparison is done on
// the seconds since the start of the week rather than on "is today the day".

import { MAX_ROWS, finalize } from "./Normalize.mjs";

var SECONDS_PER_HOUR = 3600;
var SECONDS_PER_DAY = 86400;
var SECONDS_PER_WEEK = 604800;

// The hint values, mirroring Normalize.HINTS. Kept local so this module does
// not have to grow an import just to say the same thing twice.
var HINT_SCHEDULED = "scheduled";
var HINT_UNSCHEDULED = "unscheduled";

// The maintenance metadata of a provider, or null when it has none.
//
// A provider without metadata is a provider we know nothing about the routine
// of, and the only honest answer for it is "no idea" -- which the caller
// treats as "leave the reading alone".
function metadataFor(provider) {
  if (!provider || typeof provider !== "object") return null;
  var meta = provider.maintenance;
  if (!meta || typeof meta !== "object") return null;
  return meta;
}

// The maintenance windows of a provider, as a list of usable descriptors.
//
// A window that does not describe itself properly is dropped rather than
// guessed at: a half-understood window would silently widen or narrow the
// period a fleet is excused for.
function windowsFor(provider) {
  var meta = metadataFor(provider);
  if (!meta) return [];
  var raw = meta.windows;
  if (!raw || typeof raw.length !== "number") return [];

  var out = [];
  for (var i = 0; i < raw.length; i++) {
    var window = raw[i];
    if (!window || typeof window !== "object") continue;

    var day = Number(window.day);
    if (!isFinite(day) || Math.floor(day) !== day || day < 0 || day > 6) continue;

    var startHour = Number(window.startHour);
    if (!isFinite(startHour) || Math.floor(startHour) !== startHour || startHour < 0 || startHour > 23) continue;

    var durationHours = Number(window.durationHours);
    if (!isFinite(durationHours) || durationHours <= 0) continue;

    out.push({ day: day, startHour: startHour, durationHours: durationHours });
  }
  return out;
}

// The seconds since the start of the UTC week (Sunday 00:00) for a moment.
//
// The week starts on Sunday, so day 1 is Monday and day 2 is Tuesday -- which
// is how the windows are written.
function secondsIntoWeek(nowSeconds) {
  var now = Number(nowSeconds);
  if (!isFinite(now)) return null;
  var date = new Date(now * 1000);
  if (isNaN(date.getTime())) return null;

  var day = date.getUTCDay();
  var secondsOfDay = date.getUTCHours() * SECONDS_PER_HOUR
    + date.getUTCMinutes() * 60
    + date.getUTCSeconds();

  return day * SECONDS_PER_DAY + secondsOfDay;
}

// Is the fleet inside one of its maintenance windows right now?
//
// A window is compared by elapsed time rather than by calendar day, so a
// window that crosses midnight (or the end of the week) is handled the same
// way as one that does not.
export function inMaintenanceWindow(provider, nowSeconds) {
  var windows = windowsFor(provider);
  if (windows.length === 0) return false;

  var current = secondsIntoWeek(nowSeconds);
  if (current === null) return false;

  for (var i = 0; i < windows.length; i++) {
    var window = windows[i];
    var start = window.day * SECONDS_PER_DAY + window.startHour * SECONDS_PER_HOUR;
    var duration = window.durationHours * SECONDS_PER_HOUR;

    // The elapsed time since the window started, wrapping around the week.
    var elapsed = (current - start + SECONDS_PER_WEEK) % SECONDS_PER_WEEK;
    if (elapsed < duration) return true;
  }
  return false;
}

// Does the reading's own message say the game is being worked on?
//
// Only when the provider asked for this: the message field means different
// things per game, and a hint built on a field that was never about
// maintenance would be noise.
export function messageSuggestsMaintenance(provider, result) {
  var meta = metadataFor(provider);
  if (!meta) return false;
  if (meta.messageHints !== true) return false;
  if (!result || typeof result !== "object") return false;
  if (typeof result.message !== "string") return false;
  return /maint/i.test(result.message);
}

// Apply the maintenance model to a normalized reading.
//
// Returns a new result: the input is never touched, because the caller keeps
// the reading it handed in (the one the notification was decided from).
//
// A provider without maintenance metadata is returned untouched -- there is
// nothing to say about its routine, so nothing is said. A green reading is
// returned untouched too: a fleet that is up has no problem to hint at, and a
// hint on a healthy fleet would be a claim about nothing.
//
// Otherwise every *offline* problem is tagged:
//   inside the window (or with a message that mentions maintenance) -> the
//     problem becomes "maintenance" and is hinted "scheduled";
//   outside it -> the problem stays "offline" and is hinted "unscheduled".
//
// A problem that is already "maintenance", "issues" or "unknown" keeps its
// state: the provider said so, and that is better evidence than a clock.
export function applyMaintenance(result, provider, nowSeconds) {
  if (!result || typeof result !== "object") return result;
  if (!provider || typeof provider !== "object") return result;

  var meta = metadataFor(provider);
  if (!meta) return result;

  var problems = result.problems;
  if (!problems || typeof problems.length !== "number" || problems.length === 0) return result;

  var scheduled = inMaintenanceWindow(provider, nowSeconds)
    || messageSuggestsMaintenance(provider, result);

  var transformed = [];
  for (var i = 0; i < problems.length; i++) {
    var entry = problems[i];
    if (!entry || typeof entry !== "object") {
      transformed.push(entry);
      continue;
    }

    var copy = {
      key: entry.key,
      label: entry.label,
      group: entry.group,
      state: entry.state,
    };
    if (entry.hint !== undefined && entry.hint !== null) copy.hint = entry.hint;

    if (entry.state === "offline") {
      if (scheduled) {
        copy.state = "maintenance";
        copy.hint = HINT_SCHEDULED;
      } else {
        copy.state = "offline";
        copy.hint = HINT_UNSCHEDULED;
      }
    }

    transformed.push(copy);
  }

  // The status is recomputed from the transformed problems, so a fleet that
  // is wholly down inside its window reads amber (maintenance, not an
  // incident) and the same fleet outside the window reads red.
  //
  // The counts, the message, the group summary and the row cap are carried
  // over unchanged: this step changes what a down row *means*, never how
  // many servers there are, and never which heading a row sits under. A
  // result that reported per-group counts before the model ran still reports
  // exactly the same ones after it.
  var maxRows = provider.maxRows === undefined || provider.maxRows === null
    ? MAX_ROWS
    : provider.maxRows;

  var normalized = finalize({
    onlineCount: result.onlineCount,
    totalCount: result.totalCount,
    problems: transformed,
    groups: result.groups,
    message: result.message,
    maxRows: maxRows,
  });

  if (!normalized) return result;
  return normalized;
}

export { HINT_SCHEDULED, HINT_UNSCHEDULED };
export default applyMaintenance;
