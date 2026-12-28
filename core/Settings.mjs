// Settings reading and the watch list.
//
// The platform-neutral half of the plugin's settings layer: everything here
// is a pure function over a plain settings object, so the same code answers
// for the Quickshell frontend and for a future KDE Plasma one.
//
// Nothing here knows about QML, Quickshell or the shell's settings store. The
// settings object is handed in; the module only reads it.
//
// The formulas mirror Service.qml and Panel.qml exactly. When a formula
// changes in the QML layer, it changes here too, in the same commit.
//
// -- Duck typing, not Array.isArray() ----------------------------------------
//
// The watched-games list is built in the shell's JS realm and crosses a realm
// boundary on its way in. A cross-realm array answers isArray() === false
// while still being a perfectly good array with a length and an index -- so
// isArray() would silently watch nothing at all, with no error anywhere.
// Everything here therefore reads `.length` and indexes, never isArray().
//
// The one exception is a string: a string has a numeric length, so the
// duck-typed read would treat "eso" as the three characters "e", "s" and "o",
// match no provider id, and watch nothing at all. That is the exact silent
// failure the fallback exists to prevent, so a string is explicitly malformed.

// The games watched when the setting is missing, malformed, or absent.
//
// "eso" because an install that predates the setting keeps watching the game
// it always watched, and because a malformed setting must not silently
// disable the plugin.
export var DEFAULT_WATCHED_GAMES = ["eso"];

// Read one setting.
//
// The fallback stands in for a missing value only: undefined and null are
// missing, and everything else -- including 0, "" and false -- is a value the
// user chose.
export function setting(settings, name, fallback) {
  var value = settings ? settings[name] : undefined;
  return value === undefined || value === null ? fallback : value;
}

// Read one setting as a boolean.
//
// The fallback stands in for a missing value; a present value is coerced with
// truthiness, so 0, "" and false all read as false.
export function boolSetting(settings, name, fallback) {
  var value = settings ? settings[name] : undefined;
  return value === undefined || value === null ? fallback : !!value;
}

// Read one setting as an integer.
//
// A missing value is the fallback. A present value is rounded; a value that
// is not a finite number is the fallback rather than a silent zero.
export function intSetting(settings, name, fallback) {
  var raw = settings ? settings[name] : undefined;
  if (raw === undefined || raw === null) return fallback;
  var n = Number(raw);
  return isFinite(n) ? Math.round(n) : fallback;
}

// The watched provider ids, in registry order.
//
// The rules, mirroring Service.qml's watchedGames() and Panel.qml's
// watchedIds:
//   - no setting at all (undefined/null) -> ["eso"].
//   - a string -> ["eso"]: explicitly malformed, see the note above.
//   - anything else without a numeric length -> ["eso"]: a malformed setting
//     must not silently disable the plugin.
//   - a list -> the known ids from it, deduped, in registry order. An unknown
//     id is dropped rather than watched: the registry is the only thing that
//     knows what can be polled.
//   - an explicitly empty list -> nothing is watched. That is a real choice
//     ("watch no games"), not a missing setting.
//
// The second argument is the provider registry: an array of provider objects
// (with an .id) or an array of plain id strings. Its order decides the order
// of the result.
export function normalizeWatchedGames(raw, providersOrIds) {
  if (raw === undefined || raw === null) return DEFAULT_WATCHED_GAMES.slice();
  if (typeof raw === "string") return DEFAULT_WATCHED_GAMES.slice();
  if (typeof raw.length !== "number") return DEFAULT_WATCHED_GAMES.slice();

  var wanted = Object.create(null);
  for (var i = 0; i < raw.length; i++) wanted[String(raw[i])] = true;

  var out = [];
  var list = providersOrIds || [];
  for (var p = 0; p < list.length; p++) {
    var entry = list[p];
    if (entry === undefined || entry === null) continue;
    var id = String(typeof entry === "object" ? entry.id : entry);
    if (wanted[id] === true) out.push(id);
  }
  return out;
}

// The watch list as a single string, so a settings write can be compared
// against the previous list without comparing arrays.
export function watchedKey(ids) {
  var list = ids || [];
  var parts = [];
  for (var i = 0; i < list.length; i++) parts.push(String(list[i]));
  return parts.join(",");
}

// The watch list as a lookup, so the hot paths do not scan the list per
// provider per tick.
export function watchedSet(ids) {
  var set = Object.create(null);
  var list = ids || [];
  for (var i = 0; i < list.length; i++) set[String(list[i])] = true;
  return set;
}

// The poll interval for a healthy fleet, in seconds.
//
// At least two minutes, and the default of five when the stored value is
// unusable.
export function healthySeconds(settings) {
  return Math.max(120, Number(setting(settings, "healthyInterval", 300)) || 300);
}

// The poll interval during an incident, in seconds.
//
// At least thirty seconds, and the default of one minute when the stored
// value is unusable.
export function alertSeconds(settings) {
  return Math.max(30, Number(setting(settings, "alertInterval", 60)) || 60);
}

// The poll interval for one provider, in seconds.
//
// Three cases, in order:
//   * it has failed -> exponential backoff, capped at ten minutes.
//   * its last reading was red or orange -> the incident cadence, because
//     that is the only window where the user is waiting on recovery.
//   * otherwise -> the healthy cadence.
//
// The provider state is the Service.qml shape: { failures, result }.
export function intervalFor(settings, providerState) {
  var state = providerState;
  if (!state) return healthySeconds(settings);
  var failures = Number(state.failures) || 0;
  if (failures > 0) {
    var backoff = 60 * Math.pow(2, Math.min(failures - 1, 10));
    return Math.min(backoff, 600);
  }
  var result = state.result;
  if (result && (result.status === "red" || result.status === "orange")) {
    return alertSeconds(settings);
  }
  return healthySeconds(settings);
}
