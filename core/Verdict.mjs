// Verdicts and wording.
//
// The platform-neutral half of the plugin's presentation layer: every string
// the user reads, and the arithmetic that decides which of them applies.
//
// Nothing here knows about QML, Quickshell or colours. The wording is
// returned as plain text; the QML layer decides how to draw it.
//
// The formulas and strings mirror Service.qml, Panel.qml and BarWidget.qml
// exactly. When a string changes in the QML layer, it changes here too, in
// the same commit.

// The separator between the entries of a problem summary: a middle dot, so
// the tooltip stays one line.
var SUMMARY_SEPARATOR = " · ";

// The wording for one problem row.
//
// The hint comes first, because it is the more specific word: a row that is
// down during the game's maintenance window is "likely scheduled
// maintenance", and one that is down outside it is a "potentially
// unscheduled outage". Both are hedges on purpose -- the routine is evidence,
// not proof, and the wording says so.
//
// A row with no hint falls back to its state, which is what the service said
// about it.
export function problemStateText(state, hint) {
  if (hint === "scheduled") return "likely scheduled maintenance";
  if (hint === "unscheduled") return "potentially unscheduled outage";
  if (state === "offline") return "offline";
  if (state === "issues") return "ongoing issues";
  if (state === "maintenance") return "maintenance";
  return "unknown";
}

// The body of an outage notification.
//
// Kept apart from the notification itself so the wording can be read without
// sending anything: it is the one part of the service that talks to the user
// in prose.
export function outageBodyFor(result) {
  var body = result.onlineCount + " of " + result.totalCount + " servers online";
  var problems = result.problems || [];
  if (problems.length === 1) {
    body += " - " + problems[0].label + " " + problemStateText(problems[0].state, problems[0].hint);
  } else if (problems.length > 1) {
    body += " - " + problems.length + " problems";
  }
  return body;
}

// The body of a recovery notification. The wording is the 1.4.x one, so the
// message a user already knows is unchanged.
export function recoveryBodyFor(result) {
  return "All " + result.totalCount + " servers are back online.";
}

// The aggregate verdict for a set of provider statuses.
//
// "" | "green" | "red" | "orange".
//
// "" means there is no reading yet -- or that nothing is watched. The bar
// treats an empty status as "no claim", which is the honest reading.
//
// All green -> green, all red -> red, any mix -> orange. Mirrors
// Service.qml's recomputeAggregate().
export function aggregateStatus(statuses) {
  var list = statuses || [];
  if (list.length === 0) return "";
  var allGreen = true;
  var allRed = true;
  for (var i = 0; i < list.length; i++) {
    if (list[i] !== "green") allGreen = false;
    if (list[i] !== "red") allRed = false;
  }
  if (allGreen) return "green";
  if (allRed) return "red";
  return "orange";
}

// Whether all of a game's problems are the game's own maintenance window.
//
// A problem that says "maintenance" or carries a scheduled hint counts;
// anything else does not. A game with no problems at all does not count
// either -- there is nothing being worked on.
//
// Mirrors Panel.qml's allMaintenance().
export function allMaintenance(result) {
  if (!result || typeof result !== "object") return false;
  var problems = result.problems;
  if (!problems || typeof problems.length !== "number" || problems.length === 0) return false;

  for (var i = 0; i < problems.length; i++) {
    var problem = problems[i];
    if (!problem || typeof problem !== "object") return false;
    var state = String(problem.state === undefined ? "" : problem.state);
    var hint = String(problem.hint === undefined ? "" : problem.hint);
    if (state === "maintenance") continue;
    if (hint === "scheduled") continue;
    return false;
  }
  return true;
}

// The right-hand text for a problem row.
//
// The wording is the service's own: offline, ongoing issues, maintenance,
// unknown -- and, where the service attached a hint, the more precise "likely
// scheduled maintenance" or "potentially unscheduled outage".
//
// Paused and stale are checked before the state itself, exactly as the colour
// is. A row that says "offline" while the panel says the polling is paused or
// the status is unavailable would claim a live reading the panel has
// withdrawn -- so the row says "paused" or "unknown" instead, and the two
// always agree.
//
// Mirrors Panel.qml's textForState().
export function rowStateText(state, hint, options) {
  var opts = options || {};
  if (opts.paused) return "paused";
  if (opts.stale) return "unknown";
  if (hint === "scheduled") return "likely scheduled maintenance";
  if (hint === "unscheduled") return "potentially unscheduled outage";
  if (state === "offline") return "offline";
  if (state === "issues") return "ongoing issues";
  if (state === "maintenance") return "maintenance";
  return "unknown";
}

// The one-line state of a game.
//
// The game is { watched, state } where state is the provider state:
// { result, failed, overdue } or null. The paused flag is passed in
// separately, because the QML layer reads it from the service rather than
// from the game.
//
// Mirrors Panel.qml's gameStateText().
export function gameStateText(game, paused) {
  if (!game) return "";
  if (!game.watched) return "Not monitored";
  if (paused) return "Polling paused";

  var state = game.state;
  if (!state || !state.result) {
    if (state && state.failed) return "Could not reach status feed";
    return "Waiting for first update";
  }
  if (state.failed || state.overdue) return "Status unavailable";

  var result = state.result;
  var total = Number(result.totalCount) || 0;
  var online = Number(result.onlineCount) || 0;
  var serverWord = total === 1 ? "server" : "servers";

  if (result.status === "green") return "All " + total + " " + serverWord + " online";

  // A fleet that is wholly down inside its maintenance window is being
  // worked on, not broken. That is worth its own line: the count would
  // otherwise say "0 of 85 servers online" and read like an outage.
  //
  // The condition is deliberately narrow -- every problem of the game must be
  // a maintenance (or carry a scheduled hint). One stray offline row among
  // the rest means something is wrong with that one, and the count says so.
  if (allMaintenance(result)) return "Likely scheduled maintenance";

  if (result.status === "red") return "All " + total + " " + serverWord + " offline";
  return online + " of " + total + " " + serverWord + " online";
}

// The panel's subtitle line.
//
// The panel never claims a freshness it does not have. A failed poll and a
// paused poll both mean the counts below are last-known rather than current,
// so both are said out loud instead of being shown as a live reading.
//
// Mirrors Panel.qml's subtitle().
export function subtitle(options) {
  var opts = options || {};
  var watchedCount = Number(opts.watchedCount) || 0;
  var onlineCount = opts.onlineCount === undefined ? -1 : Number(opts.onlineCount);
  var totalCount = opts.totalCount === undefined ? 0 : Number(opts.totalCount);

  if (watchedCount === 0) return "No games monitored";
  if (opts.paused) {
    if (onlineCount < 0) return "Polling paused";
    return "Polling paused - " + onlineCount + " of " + totalCount + " servers online";
  }
  if (onlineCount < 0) {
    if (opts.stale) return "Status unavailable";
    return "Waiting for first update";
  }
  if (opts.stale) {
    return "Status unavailable - last known: " + onlineCount + " of " + totalCount + " servers online";
  }
  return onlineCount + " of " + totalCount + " servers online";
}

// What the Servers tab says when there is no problem to show, and the hint
// under it.
//
// Every branch refuses to claim more than it knows. A failed poll is never
// reported as "all online", and a paused panel says so rather than showing
// the last known reading as if it were current.
//
// "All monitored servers online" is only said when EVERY watched game has
// landed a reading. One green game next to another that has not reported yet
// is not "all online" -- the second game is simply unknown, and the panel
// does not know what it would have said.
//
// The states are the provider state map, keyed by provider id.
//
// Mirrors Panel.qml's emptyServersText() and emptyServersHint().
export function emptyServersView(options) {
  var opts = options || {};
  var watchedIds = opts.watchedIds || [];
  var states = opts.states || {};

  if (watchedIds.length === 0) {
    return { text: "No games monitored", hint: "Enable a game in the Games tab." };
  }
  if (opts.paused) return { text: "Polling paused", hint: "" };

  // A watched game with no reading yet. The panel cannot say anything about
  // it, so it cannot say everything is fine.
  for (var i = 0; i < watchedIds.length; i++) {
    var state = states[watchedIds[i]];
    if (!state || !state.hasReading || !state.result) {
      // A stale panel with no reading has no last known reading to report
      // either, so it says so rather than inventing one.
      if (opts.stale) return { text: "Status unavailable", hint: "" };
      return { text: "Waiting for first update", hint: "" };
    }
  }

  // Every watched game has a reading and none of them has a problem, so the
  // last known reading was all online. When the panel is stale, that reading
  // is last known rather than current, and says so.
  if (opts.stale) return { text: "Status unavailable - last known reading was all online", hint: "" };
  return { text: "All monitored servers online", hint: "" };
}

// The problem summary for the games being watched.
//
// One entry per watched game that has problems, in registry order, joined
// with a middle dot so the tooltip stays one line. A game with a single
// problem names it; a game with several only counts them, because naming five
// worlds in a tooltip is not a summary.
//
// The labels come from the endpoint's own payload, so they are plain text and
// are never rendered as markup.
//
// Mirrors BarWidget.qml's problemSummary.
//
// The watched set is a lookup ({ id: true }); the states are the provider
// state map.
export function problemSummary(providers, watchedSet, states) {
  var entries = [];
  var list = providers || [];
  var watched = watchedSet || {};
  var map = states || {};

  for (var p = 0; p < list.length; p++) {
    var provider = list[p];
    if (!provider) continue;
    var id = provider.id;
    if (watched[id] !== true) continue;

    var state = map[id];
    if (!state || !state.result) continue;
    var problems = state.result.problems;
    if (!problems || typeof problems.length !== "number" || problems.length === 0) continue;

    var shortName = String(provider.shortName || provider.id);
    if (problems.length === 1) {
      var problem = problems[0];
      if (!problem) continue;
      var label = String(problem.label === undefined ? "" : problem.label);
      var problemState = String(problem.state === undefined ? "unknown" : problem.state);
      var hint = String(problem.hint || "");
      entries.push(shortName + ": " + label + " " + problemStateText(problemState, hint));
    } else {
      entries.push(shortName + ": " + problems.length + " problems");
    }
  }
  return entries.join(SUMMARY_SEPARATOR);
}

// The bar tooltip's suffix.
//
// Priority order, highest first:
//   1. paused           -> "polling paused"
//   2. no games watched -> "no games monitored"
//   3. nothing monitored -> "no servers monitored"
//   4. stale            -> "status unavailable"
//   5. problems         -> the summary of what is wrong
//   6. detail           -> "N/M online"
//   7. nothing          -> the bare title
//
// Paused outranks the count: "polling paused" is the honest reading even
// with detail on, because the count is last-known rather than current.
// Nothing-monitored outranks detail for the same reason: there is no count to
// be more specific about. Stale does too: a count from a reading that has
// aged out is not a current count.
//
// Problems outrank the count, because a count says how many are down while
// the summary says which ones and why.
//
// Mirrors BarWidget.qml's statusSuffix.
//
// The options are: paused, noGamesWatched, nothingMonitored, stale,
// detail, onlineCount, totalCount and problemSummary.
export function barStatusSuffix(options) {
  var opts = options || {};
  if (opts.paused) return "polling paused";
  if (opts.noGamesWatched) return "no games monitored";
  if (opts.nothingMonitored) return "no servers monitored";
  if (opts.stale) return "status unavailable";
  var summary = opts.problemSummary || "";
  if (summary.length > 0) return summary;
  var onlineCount = opts.onlineCount === undefined ? -1 : Number(opts.onlineCount);
  if (opts.detail && onlineCount >= 0) return onlineCount + "/" + opts.totalCount + " online";
  return "";
}

// The bar tooltip's text.
export function tooltipText(suffix) {
  var text = suffix || "";
  return text.length > 0 ? "Game Server Status - " + text : "Game Server Status";
}
