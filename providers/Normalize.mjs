// Shared normalization helpers for the Game Server Status 2.0 providers.
//
// Everything here is pure: no I/O, no globals, no QML. A provider's `parse()`
// runs against remote text, so the helpers exist to turn that text into
// something the UI can render without ever trusting it.
//
// The rules mirror the ones the panel already applies to the ESO fleet (see
// providers/Eso.mjs): a display name is reduced to a name-shaped alphabet, so
// junk from a compromised endpoint cannot reach a label.

export const MAX_ROWS = 256;
export const MAX_BODY_CHARS = 65536;

// Anything outside this set is dropped from a *displayed* name.
//
// A name is remote data and the panel renders it with Text.PlainText
// precisely so it cannot be markup. This is the belt to that braces: keeping
// a name to a name-shaped alphabet means junk never gets that far.
var UNSAFE = /[^A-Za-z0-9 _.-]/g;
var UNNAMED = "Unknown";

// The states a tracked row may report. "online" is the healthy one; the rest
// describe something the user would want to know about.
export var STATES = ["online", "offline", "issues", "maintenance", "unknown"];

// Severity ranking used when two sources describe the same row differently.
//
// online < issues < maintenance < unknown < offline
//
// "unknown" outranks "issues" and "maintenance" on purpose: an unreadable
// reading is not evidence that things are fine, so it must not be hidden
// behind a softer label.
export var SEVERITY = {
  online: 0,
  issues: 1,
  maintenance: 1,
  unknown: 2,
  offline: 3,
};

// The hints a problem row may carry.
//
// A hint is a guess about *why* a row is down, never a fact: "scheduled" says
// this looks like the game's usual maintenance window, "unscheduled" says it
// does not. The UI words both as "likely" / "potentially" for that reason.
//
// Only these two values are carried. Anything else is dropped rather than
// passed through, so a hint can never become a channel for remote text.
export var HINTS = ["scheduled", "unscheduled"];

// Reduce a remote string to something that can only be a name. A name that is
// entirely stripped is reported as unknown rather than passed through, so a
// payload of pure markup cannot reach a label by having nothing left to
// remove.
export function plain(value) {
  var text = String(value === undefined || value === null ? "" : value);
  var cleaned = text.replace(UNSAFE, "");
  return cleaned === "" ? UNNAMED : cleaned;
}

// A short, single-line message safe to show in a tooltip.
//
// Control characters are removed (a newline in a status message would break
// the layout), whitespace is collapsed to single spaces, and the result is
// capped so a hostile endpoint cannot stuff an entire document into a label.
export function safeMessage(value) {
  var text = String(value === undefined || value === null ? "" : value);
  var cleaned = text.replace(/[\u0000-\u001f\u007f]+/g, " ");
  cleaned = cleaned.replace(/\s+/g, " ").trim();
  return cleaned.length > 200 ? cleaned.slice(0, 200) : cleaned;
}

// Map an arbitrary state onto the allowed set.
//
// Anything unrecognized becomes "unknown" rather than being dropped, so a row
// is never silently presented as healthy.
export function computeState(value) {
  var text = String(value === undefined || value === null ? "" : value).toLowerCase();
  for (var i = 0; i < STATES.length; i++) {
    if (STATES[i] === text) return text;
  }
  return "unknown";
}

// Map an arbitrary hint onto the allowed set.
//
// An absent hint is absent: the function returns "" so the caller can leave
// the field off the row entirely rather than write an empty string into it.
// An unrecognized hint is dropped the same way an unrecognized state becomes
// "unknown" -- but here it is simply lost, because a wrong hint would be a
// claim about the world that nobody made.
export function computeHint(value) {
  if (value === undefined || value === null) return "";
  var text = String(value).toLowerCase();
  for (var i = 0; i < HINTS.length; i++) {
    if (HINTS[i] === text) return text;
  }
  return "";
}

// The worse of two states, by SEVERITY.
export function worseState(a, b) {
  var left = SEVERITY[computeState(a)];
  var right = SEVERITY[computeState(b)];
  return right > left ? computeState(b) : computeState(a);
}

// Turn raw provider input into the normalized result the QML layer consumes.
//
// Returns null when the input cannot be believed at all (a bad count, an
// over-cap row list). A null result means "no reading", which the caller
// renders differently from a reading of zero servers.
export function finalize(options) {
  var opts = options || {};
  var maxRows = opts.maxRows === undefined ? MAX_ROWS : opts.maxRows;

  var totalCount = opts.totalCount;
  if (typeof totalCount !== "number" || !isFinite(totalCount)) return null;
  if (Math.floor(totalCount) !== totalCount) return null;
  if (totalCount <= 0 || totalCount > maxRows) return null;

  var onlineCount = opts.onlineCount;
  if (typeof onlineCount !== "number" || !isFinite(onlineCount)) return null;
  if (Math.floor(onlineCount) !== onlineCount) return null;
  if (onlineCount < 0) return null;
  if (onlineCount > totalCount) onlineCount = totalCount;

  var problems = [];
  var raw = opts.problems;
  if (raw && typeof raw.length === "number") {
    var seen = Object.create(null);
    for (var i = 0; i < raw.length && problems.length < maxRows; i++) {
      var entry = raw[i];
      if (!entry || typeof entry !== "object") continue;

      // A row that is online is not a problem. Anything else keeps only the
      // states that mean "something is wrong"; "unknown" is kept because an
      // unreadable row is worth showing.
      var state = computeState(entry.state);
      if (state === "online") continue;

      var key = plain(entry.key);
      // Dedupe on the sanitized key, so a payload that repeats a row cannot
      // inflate the problem count past the row count.
      if (seen[key] === true) continue;
      seen[key] = true;

      var group = entry.group === undefined || entry.group === null ? "" : String(entry.group);
      // An empty group stays empty: the panel can render a row without a
      // heading, and inventing a group name would mislabel the row.
      var cleanedGroup = group === "" ? "" : plain(group);

      // The hint is carried through, but only when it is one of the two
      // allowed values -- and only when it is there at all. A row without a
      // hint must not grow a `hint` field with an empty value: the shape of
      // a problem is part of the contract the UI reads.
      var hint = computeHint(entry.hint);

      var problem = {
        key: key,
        label: plain(entry.label),
        group: cleanedGroup,
        state: state,
      };
      if (hint !== "") problem.hint = hint;

      problems.push(problem);
    }
  }

  var message = safeMessage(opts.message);

  // The verdict.
  //
  // green: everything is up.
  // red: everything is down, and "down" means a plain offline -- an issue or
  //      a maintenance window is not an outage, so it never turns the bar red.
  // orange: anything in between.
  var status;
  var allOffline = problems.length > 0;
  for (var p = 0; p < problems.length; p++) {
    if (problems[p].state !== "offline") {
      allOffline = false;
      break;
    }
  }
  if (problems.length === 0 && onlineCount === totalCount) {
    status = "green";
  } else if (onlineCount === 0 && allOffline && problems.length >= totalCount) {
    status = "red";
  } else {
    status = "orange";
  }

  return {
    ok: true,
    status: status,
    onlineCount: onlineCount,
    totalCount: totalCount,
    problems: problems,
    message: message,
  };
}
