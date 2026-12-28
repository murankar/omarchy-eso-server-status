/**
 * Tests for the Game Server Status platform-neutral core.
 *
 * The core modules hold the logic that used to live inside the QML files:
 * the settings reads, the watch list, the poll scheduling, the verdicts and
 * the wording, the version check, and the theme-aware colour picking.
 *
 * Every formula here mirrors a formula in Service.qml, Panel.qml or
 * BarWidget.qml, and every string is pinned exactly. If a QML formula moves
 * and the core does not follow, one of these tests fails.
 *
 * The suite has no dependencies beyond node:test and node:assert, and every
 * import is resolved relative to this file, so it passes no matter where it is
 * invoked from.
 *
 * Run with:
 *   node --test tests/core.test.js
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_WATCHED_GAMES,
  setting,
  boolSetting,
  intSetting,
  normalizeWatchedGames,
  watchedKey,
  watchedSet,
  healthySeconds,
  alertSeconds,
  intervalFor,
} from "../core/Settings.mjs";
import {
  POLL_TIMEOUT_SECONDS,
  POLL_TICK_MS,
  OVERDUE_FACTOR,
  BACKOFF_CAP_SECONDS,
  BACKOFF_MAX_EXPONENT,
  BACKOFF_BASE_SECONDS,
  isTimedOut,
  pollTimeoutSeconds,
  backoffSeconds,
  isDue,
  isOverdue,
  providerIsOverdue,
  blankState,
  failedState,
  succeededState,
  isOutageAnnouncement,
  isRecoveryAnnouncement,
} from "../core/Polling.mjs";
import {
  problemStateText,
  outageBodyFor,
  recoveryBodyFor,
  aggregateStatus,
  allMaintenance,
  rowStateText,
  gameStateText,
  subtitle,
  emptyServersView,
  problemSummary,
  barStatusSuffix,
  tooltipText,
} from "../core/Verdict.mjs";
import {
  REPOSITORY_URL,
  RELEASES_URL,
  UPDATE_INTERVAL_SECONDS,
  UPDATE_MAX_BODY_CHARS,
  parseVersion,
  compareVersions,
  isNewer,
  parseLatestRelease,
  shouldCheckUpdate,
  localVersionReady,
  releaseUrl,
} from "../core/Version.mjs";
import { parsePalette, pick } from "../core/Theme.mjs";

// The registry order the plugin uses, as plain id strings.
const PROVIDER_IDS = ["eso", "ffxiv", "wow"];
// The same registry as provider objects.
const PROVIDERS = [
  { id: "eso", shortName: "ESO", name: "Elder Scrolls Online" },
  { id: "ffxiv", shortName: "FFXIV", name: "Final Fantasy XIV" },
  { id: "wow", shortName: "WoW", name: "World of Warcraft" },
];

// ===========================================================================
// 1. Settings
// ===========================================================================

test("setting falls back only for a missing value", () => {
  assert.equal(setting({ paused: false }, "paused", true), false);
  assert.equal(setting({ count: 0 }, "count", 5), 0);
  assert.equal(setting({ name: "" }, "name", "fallback"), "");
  assert.equal(setting({}, "missing", "fallback"), "fallback");
  assert.equal(setting({ x: null }, "x", "fallback"), "fallback");
  assert.equal(setting({ x: undefined }, "x", "fallback"), "fallback");
});

test("setting copes with no settings object at all", () => {
  assert.equal(setting(null, "x", "fallback"), "fallback");
  assert.equal(setting(undefined, "x", "fallback"), "fallback");
});

test("boolSetting coerces with truthiness and falls back only when missing", () => {
  assert.equal(boolSetting({ paused: true }, "paused", false), true);
  assert.equal(boolSetting({ paused: false }, "paused", true), false);
  assert.equal(boolSetting({ paused: 0 }, "paused", true), false);
  assert.equal(boolSetting({ paused: "" }, "paused", true), false);
  assert.equal(boolSetting({ paused: "no" }, "paused", false), true);
  assert.equal(boolSetting({}, "paused", true), true);
  assert.equal(boolSetting({ paused: null }, "paused", true), true);
});

test("intSetting rounds a finite number and falls back otherwise", () => {
  assert.equal(intSetting({ n: 300 }, "n", 0), 300);
  assert.equal(intSetting({ n: 300.4 }, "n", 0), 300);
  assert.equal(intSetting({ n: 300.5 }, "n", 0), 301);
  assert.equal(intSetting({ n: "300" }, "n", 0), 300);
  assert.equal(intSetting({}, "n", 7), 7);
  assert.equal(intSetting({ n: null }, "n", 7), 7);
  assert.equal(intSetting({ n: "abc" }, "n", 7), 7, "a non-number is the fallback");
  assert.equal(intSetting({ n: Infinity }, "n", 7), 7, "infinity is not finite");
  assert.equal(intSetting({ n: NaN }, "n", 7), 7);
});

// -- 1b. The watch list ----------------------------------------------------

test("the default watch list is eso", () => {
  assert.deepEqual(DEFAULT_WATCHED_GAMES, ["eso"]);
});

test("a missing watch list falls back to eso", () => {
  assert.deepEqual(normalizeWatchedGames(undefined, PROVIDERS), ["eso"]);
  assert.deepEqual(normalizeWatchedGames(null, PROVIDERS), ["eso"]);
});

test("a string watch list is malformed and falls back to eso", () => {
  // The duck-typed read would treat "eso" as three characters and match no
  // provider id, so a string is explicitly malformed.
  assert.deepEqual(normalizeWatchedGames("eso", PROVIDERS), ["eso"]);
  assert.deepEqual(normalizeWatchedGames("", PROVIDERS), ["eso"]);
});

test("a value without a numeric length is malformed and falls back to eso", () => {
  assert.deepEqual(normalizeWatchedGames(42, PROVIDERS), ["eso"]);
  assert.deepEqual(normalizeWatchedGames({ foo: "bar" }, PROVIDERS), ["eso"]);
  assert.deepEqual(normalizeWatchedGames(true, PROVIDERS), ["eso"]);
});

test("an explicitly empty watch list watches nothing", () => {
  assert.deepEqual(normalizeWatchedGames([], PROVIDERS), []);
});

test("the watch list comes back in registry order, not setting order", () => {
  assert.deepEqual(normalizeWatchedGames(["wow", "eso"], PROVIDERS), ["eso", "wow"]);
  assert.deepEqual(normalizeWatchedGames(["wow", "eso"], PROVIDER_IDS), ["eso", "wow"]);
});

test("an unknown id is dropped", () => {
  assert.deepEqual(normalizeWatchedGames(["eso", "mists"], PROVIDERS), ["eso"]);
  assert.deepEqual(normalizeWatchedGames(["mists"], PROVIDERS), []);
});

test("duplicate ids are collapsed", () => {
  assert.deepEqual(normalizeWatchedGames(["eso", "eso", "eso"], PROVIDERS), ["eso"]);
});

test("the watch list accepts provider objects or plain id strings", () => {
  assert.deepEqual(normalizeWatchedGames(["ffxiv"], PROVIDERS), ["ffxiv"]);
  assert.deepEqual(normalizeWatchedGames(["ffxiv"], PROVIDER_IDS), ["ffxiv"]);
});

test("the watch list reads a cross-realm array by length, not by isArray", () => {
  // A list-like object with a length and indexed entries is accepted: this is
  // what a cross-realm array looks like from the other side.
  const crossRealm = { length: 2, 0: "eso", 1: "wow" };
  assert.deepEqual(normalizeWatchedGames(crossRealm, PROVIDERS), ["eso", "wow"]);
});

test("the watch list survives a missing registry", () => {
  assert.deepEqual(normalizeWatchedGames(["eso"], undefined), []);
  assert.deepEqual(normalizeWatchedGames(["eso"], []), []);
  assert.deepEqual(normalizeWatchedGames(undefined, undefined), ["eso"]);
});

test("watchedKey joins the ids with a comma", () => {
  assert.equal(watchedKey(["eso", "wow"]), "eso,wow");
  assert.equal(watchedKey(["eso"]), "eso");
  assert.equal(watchedKey([]), "");
  assert.equal(watchedKey(), "");
});

test("watchedSet turns the list into a lookup", () => {
  const set = watchedSet(["eso", "wow"]);
  assert.equal(set.eso, true);
  assert.equal(set.wow, true);
  assert.equal(set.ffxiv, undefined);
});

// -- 1c. The intervals ------------------------------------------------------

test("the healthy interval is at least two minutes", () => {
  assert.equal(healthySeconds({}), 300);
  assert.equal(healthySeconds({ healthyInterval: 600 }), 600);
  assert.equal(healthySeconds({ healthyInterval: 60 }), 120, "clamped up to the floor");
  assert.equal(healthySeconds({ healthyInterval: 0 }), 300, "0 is unusable");
  assert.equal(healthySeconds({ healthyInterval: "abc" }), 300);
  assert.equal(healthySeconds({ healthyInterval: null }), 300);
});

test("the alert interval is at least thirty seconds", () => {
  assert.equal(alertSeconds({}), 60);
  assert.equal(alertSeconds({ alertInterval: 120 }), 120);
  assert.equal(alertSeconds({ alertInterval: 10 }), 30, "clamped up to the floor");
  assert.equal(alertSeconds({ alertInterval: 0 }), 60);
  assert.equal(alertSeconds({ alertInterval: "abc" }), 60);
});

test("the interval of a healthy provider is the healthy cadence", () => {
  assert.equal(intervalFor({}, null), 300);
  assert.equal(intervalFor({}, { failures: 0, result: { status: "green" } }), 300);
});

test("the interval of a failing provider is the exponential backoff", () => {
  assert.equal(intervalFor({}, { failures: 1 }), 60);
  assert.equal(intervalFor({}, { failures: 2 }), 120);
  assert.equal(intervalFor({}, { failures: 3 }), 240);
  assert.equal(intervalFor({}, { failures: 4 }), 480);
  assert.equal(intervalFor({}, { failures: 5 }), 600, "capped at ten minutes");
  assert.equal(intervalFor({}, { failures: 11 }), 600);
  assert.equal(intervalFor({}, { failures: 40 }), 600);
});

test("the interval of a red or orange provider is the incident cadence", () => {
  assert.equal(intervalFor({}, { failures: 0, result: { status: "red" } }), 60);
  assert.equal(intervalFor({}, { failures: 0, result: { status: "orange" } }), 60);
});

test("the backoff wins over the incident cadence", () => {
  assert.equal(
    intervalFor({}, { failures: 2, result: { status: "red" } }),
    120,
    "a failing provider is backed off, not polled at the incident cadence"
  );
});

test("the interval of an unknown provider is the healthy cadence", () => {
  assert.equal(intervalFor({}, { failures: 0, result: null }), 300);
  assert.equal(intervalFor({}, { failures: 0, result: { status: "blue" } }), 300);
});

// ===========================================================================
// 2. Polling
// ===========================================================================

test("the poll timeout is fifteen seconds", () => {
  assert.equal(pollTimeoutSeconds(), 15);
  assert.equal(POLL_TIMEOUT_SECONDS, 15);
});

test("the poll loop ticks every two seconds", () => {
  assert.equal(POLL_TICK_MS, 2000);
});

test("a request is timed out only past the watchdog", () => {
  assert.equal(isTimedOut(100, 114.9, 15), false);
  assert.equal(isTimedOut(100, 115, 15), false, "the comparison is strictly greater");
  assert.equal(isTimedOut(100, 115.1, 15), true);
  assert.equal(isTimedOut(100, 200, 15), true);
});

test("a request that never started is never timed out", () => {
  assert.equal(isTimedOut(0, 1000, 15), false);
  assert.equal(isTimedOut(-1, 1000, 15), false);
  assert.equal(isTimedOut(undefined, 1000, 15), false);
});

test("the backoff doubles from a minute and stops at ten minutes", () => {
  assert.equal(backoffSeconds(1), 60);
  assert.equal(backoffSeconds(2), 120);
  assert.equal(backoffSeconds(3), 240);
  assert.equal(backoffSeconds(4), 480);
  assert.equal(backoffSeconds(5), 600);
  assert.equal(backoffSeconds(100), 600);
});

test("the backoff of a healthy provider is zero", () => {
  assert.equal(backoffSeconds(0), 0);
  assert.equal(backoffSeconds(-1), 0);
});

test("the backoff constants are what the service uses", () => {
  assert.equal(BACKOFF_BASE_SECONDS, 60);
  assert.equal(BACKOFF_CAP_SECONDS, 600);
  assert.equal(BACKOFF_MAX_EXPONENT, 10);
});

test("a provider that has never been polled is due at once", () => {
  assert.equal(isDue({ lastPollAt: 0 }, 1000, 300, false), true);
  assert.equal(isDue(null, 1000, 300, false), true);
});

test("a provider is due once its interval has elapsed", () => {
  assert.equal(isDue({ lastPollAt: 1000 }, 1299, 300, false), false);
  assert.equal(isDue({ lastPollAt: 1000 }, 1300, 300, false), true, "the comparison is inclusive");
  assert.equal(isDue({ lastPollAt: 1000 }, 1400, 300, false), true);
});

test("a paused provider is never due", () => {
  assert.equal(isDue({ lastPollAt: 0 }, 1000, 300, true), false);
});

test("a reading is overdue past one and a half intervals", () => {
  assert.equal(OVERDUE_FACTOR, 1.5);
  assert.equal(isOverdue(1000, 1000 + 449, 300), false);
  assert.equal(isOverdue(1000, 1000 + 450, 300), false, "the comparison is strictly greater");
  assert.equal(isOverdue(1000, 1000 + 451, 300), true);
});

test("a provider that never landed a reading is never overdue", () => {
  assert.equal(isOverdue(0, 100000, 300), false);
  assert.equal(isOverdue(-1, 100000, 300), false);
  assert.equal(isOverdue(undefined, 100000, 300), false);
});

test("providerIsOverdue reads the state directly", () => {
  assert.equal(providerIsOverdue({ lastGoodAt: 1000 }, 2000, 300), true);
  assert.equal(providerIsOverdue({ lastGoodAt: 1000 }, 1400, 300), false);
  assert.equal(providerIsOverdue(null, 1400, 300), false);
});

test("a blank state has no reading and no failure", () => {
  const state = blankState("eso");
  assert.equal(state.id, "eso");
  assert.equal(state.result, null);
  assert.equal(state.failed, false);
  assert.equal(state.overdue, false);
  assert.equal(state.hasReading, false);
  assert.equal(state.failures, 0);
  assert.equal(state.lastGoodAt, 0);
  assert.equal(state.lastPollAt, 0);
  assert.equal(state.beforeStatus, "");
  assert.equal(state.everReported, false);
});

test("a failed poll counts the failure and keeps the last reading", () => {
  const previous = { ...blankState("eso"), result: { status: "red" }, lastGoodAt: 500 };
  const next = failedState(previous);
  assert.equal(next.failures, 1);
  assert.equal(next.failed, true);
  assert.equal(next.overdue, false);
  assert.equal(next.result, previous.result, "the last reading is kept");
  assert.equal(next.lastGoodAt, 500, "and its timestamp");
});

test("a failed poll does not mutate the state it was given", () => {
  const previous = blankState("eso");
  failedState(previous);
  assert.equal(previous.failures, 0);
  assert.equal(previous.failed, false);
});

test("a successful poll resets the failures and stamps the clock", () => {
  const previous = { ...blankState("eso"), failures: 3, failed: true, overdue: true };
  const result = { status: "green" };
  const next = succeededState(previous, result, 1234.5);
  assert.equal(next.result, result);
  assert.equal(next.failures, 0);
  assert.equal(next.failed, false);
  assert.equal(next.overdue, false);
  assert.equal(next.hasReading, true);
  assert.equal(next.lastGoodAt, 1234.5);
});

test("an outage is announced only from a green reading", () => {
  assert.equal(isOutageAnnouncement("green", "red"), true);
  assert.equal(isOutageAnnouncement("green", "orange"), true);
  assert.equal(isOutageAnnouncement("green", "green"), false);
  assert.equal(isOutageAnnouncement("", "red"), false);
  assert.equal(isOutageAnnouncement("red", "red"), false);
});

test("a recovery is announced only from a non-green reading to a green one", () => {
  assert.equal(isRecoveryAnnouncement("red", "green"), true);
  assert.equal(isRecoveryAnnouncement("orange", "green"), true);
  assert.equal(isRecoveryAnnouncement("green", "green"), false);
  assert.equal(isRecoveryAnnouncement("", "green"), false, "there was no previous verdict");
  assert.equal(isRecoveryAnnouncement("red", "red"), false);
});

// ===========================================================================
// 3. Verdicts and wording
// ===========================================================================

test("the problem state text prefers the hint over the state", () => {
  assert.equal(problemStateText("offline", "scheduled"), "likely scheduled maintenance");
  assert.equal(problemStateText("issues", "scheduled"), "likely scheduled maintenance");
  assert.equal(problemStateText("offline", "unscheduled"), "potentially unscheduled outage");
});

test("the problem state text falls back to the state", () => {
  assert.equal(problemStateText("offline", ""), "offline");
  assert.equal(problemStateText("issues", ""), "ongoing issues");
  assert.equal(problemStateText("maintenance", ""), "maintenance");
  assert.equal(problemStateText("unknown", ""), "unknown");
  assert.equal(problemStateText(undefined, undefined), "unknown");
  assert.equal(problemStateText("offline", "something else"), "offline");
});

test("the outage body names a single problem and counts several", () => {
  assert.equal(
    outageBodyFor({
      onlineCount: 0,
      totalCount: 7,
      problems: [{ label: "PC-NA", state: "offline", hint: "scheduled" }],
    }),
    "0 of 7 servers online - PC-NA likely scheduled maintenance"
  );
  assert.equal(
    outageBodyFor({
      onlineCount: 1,
      totalCount: 7,
      problems: [
        { label: "PC-NA", state: "offline" },
        { label: "PC-EU", state: "issues" },
      ],
    }),
    "1 of 7 servers online - 2 problems"
  );
  assert.equal(
    outageBodyFor({ onlineCount: 7, totalCount: 7, problems: [] }),
    "7 of 7 servers online"
  );
  assert.equal(
    outageBodyFor({ onlineCount: 3, totalCount: 7 }),
    "3 of 7 servers online",
    "a result without problems is still a body"
  );
});

test("the recovery body is the 1.4.x wording", () => {
  assert.equal(recoveryBodyFor({ totalCount: 7 }), "All 7 servers are back online.");
  assert.equal(recoveryBodyFor({ totalCount: 0 }), "All 0 servers are back online.");
});

test("the aggregate verdict is green, red, orange or empty", () => {
  assert.equal(aggregateStatus([]), "");
  assert.equal(aggregateStatus(), "");
  assert.equal(aggregateStatus(["green"]), "green");
  assert.equal(aggregateStatus(["green", "green"]), "green");
  assert.equal(aggregateStatus(["red"]), "red");
  assert.equal(aggregateStatus(["red", "red"]), "red");
  assert.equal(aggregateStatus(["green", "red"]), "orange");
  assert.equal(aggregateStatus(["red", "green"]), "orange");
  assert.equal(aggregateStatus(["green", "orange"]), "orange");
  assert.equal(aggregateStatus(["orange", "orange"]), "orange");
});

test("allMaintenance needs every problem to be a maintenance", () => {
  assert.equal(
    allMaintenance({ problems: [{ state: "maintenance" }] }),
    true
  );
  assert.equal(
    allMaintenance({ problems: [{ state: "offline", hint: "scheduled" }] }),
    true,
    "a scheduled hint counts"
  );
  assert.equal(
    allMaintenance({ problems: [{ state: "maintenance" }, { state: "offline", hint: "scheduled" }] }),
    true
  );
  assert.equal(
    allMaintenance({ problems: [{ state: "maintenance" }, { state: "offline" }] }),
    false,
    "one stray offline row means something is wrong with that one"
  );
  assert.equal(allMaintenance({ problems: [] }), false, "nothing being worked on");
  assert.equal(allMaintenance({}), false);
  assert.equal(allMaintenance(null), false);
  assert.equal(allMaintenance("nope"), false);
  assert.equal(allMaintenance({ problems: [null] }), false);
});

test("the row state text is paused, then stale, then the state", () => {
  assert.equal(rowStateText("offline", "", { paused: true }), "paused");
  assert.equal(rowStateText("offline", "", { paused: true, stale: true }), "paused", "paused wins");
  assert.equal(rowStateText("offline", "", { stale: true }), "unknown");
  assert.equal(rowStateText("offline", "", {}), "offline");
  assert.equal(rowStateText("issues", "", {}), "ongoing issues");
  assert.equal(rowStateText("maintenance", "", {}), "maintenance");
  assert.equal(rowStateText("offline", "scheduled", {}), "likely scheduled maintenance");
  assert.equal(rowStateText("offline", "unscheduled", {}), "potentially unscheduled outage");
  assert.equal(rowStateText("nonsense", "", {}), "unknown");
  assert.equal(rowStateText("offline", "", undefined), "offline");
});

// -- 3b. The game state ----------------------------------------------------

test("a game that is not watched says so", () => {
  assert.equal(gameStateText({ watched: false, state: null }, false), "Not monitored");
  assert.equal(gameStateText(null, false), "");
});

test("a paused game says the polling is paused", () => {
  assert.equal(gameStateText({ watched: true, state: null }, true), "Polling paused");
  assert.equal(
    gameStateText({ watched: true, state: { result: { status: "green" } } }, true),
    "Polling paused",
    "paused wins over the reading"
  );
});

test("a game with no reading says it is waiting", () => {
  assert.equal(gameStateText({ watched: true, state: null }, false), "Waiting for first update");
  assert.equal(gameStateText({ watched: true, state: {} }, false), "Waiting for first update");
});

test("a game whose poll failed says the feed could not be reached", () => {
  assert.equal(
    gameStateText({ watched: true, state: { failed: true, result: null } }, false),
    "Could not reach status feed"
  );
});

test("a stale game says the status is unavailable", () => {
  assert.equal(
    gameStateText({ watched: true, state: { result: { status: "green" }, failed: true } }, false),
    "Status unavailable"
  );
  assert.equal(
    gameStateText({ watched: true, state: { result: { status: "green" }, overdue: true } }, false),
    "Status unavailable"
  );
});

test("a green game says every server is online", () => {
  assert.equal(
    gameStateText(
      { watched: true, state: { result: { status: "green", totalCount: 7, onlineCount: 7 } } },
      false
    ),
    "All 7 servers online"
  );
});

test("one server is a server and several are servers", () => {
  assert.equal(
    gameStateText(
      { watched: true, state: { result: { status: "green", totalCount: 1, onlineCount: 1 } } },
      false
    ),
    "All 1 server online"
  );
});

test("a red game says every server is offline", () => {
  assert.equal(
    gameStateText(
      { watched: true, state: { result: { status: "red", totalCount: 85, onlineCount: 0 } } },
      false
    ),
    "All 85 servers offline"
  );
  assert.equal(
    gameStateText(
      { watched: true, state: { result: { status: "red", totalCount: 1, onlineCount: 0 } } },
      false
    ),
    "All 1 server offline"
  );
});

test("a wholly maintained fleet says so rather than reading like an outage", () => {
  assert.equal(
    gameStateText(
      {
        watched: true,
        state: {
          result: {
            status: "red",
            totalCount: 85,
            onlineCount: 0,
            problems: [{ state: "maintenance" }],
          },
        },
      },
      false
    ),
    "Likely scheduled maintenance"
  );
});

test("a partly maintained fleet falls through to the count", () => {
  // The red branch comes before the count, exactly as in the panel, so the
  // count is only reached by an orange fleet.
  assert.equal(
    gameStateText(
      {
        watched: true,
        state: {
          result: {
            status: "orange",
            totalCount: 85,
            onlineCount: 3,
            problems: [{ state: "maintenance" }, { state: "offline" }],
          },
        },
      },
      false
    ),
    "3 of 85 servers online"
  );
});

test("an orange game says how many are online", () => {
  assert.equal(
    gameStateText(
      { watched: true, state: { result: { status: "orange", totalCount: 7, onlineCount: 5 } } },
      false
    ),
    "5 of 7 servers online"
  );
});

// -- 3c. The subtitle ------------------------------------------------------

test("the subtitle says nothing is monitored when nothing is watched", () => {
  assert.equal(
    subtitle({ watchedCount: 0, paused: false, onlineCount: -1, totalCount: 0, stale: false }),
    "No games monitored"
  );
  assert.equal(
    subtitle({ watchedCount: 0, paused: true, onlineCount: 7, totalCount: 7, stale: false }),
    "No games monitored",
    "no games outranks paused"
  );
});

test("the subtitle says the polling is paused", () => {
  assert.equal(
    subtitle({ watchedCount: 1, paused: true, onlineCount: -1, totalCount: 0, stale: false }),
    "Polling paused"
  );
  assert.equal(
    subtitle({ watchedCount: 1, paused: true, onlineCount: 3, totalCount: 7, stale: false }),
    "Polling paused - 3 of 7 servers online"
  );
});

test("the subtitle waits for the first update when there is no reading", () => {
  assert.equal(
    subtitle({ watchedCount: 1, paused: false, onlineCount: -1, totalCount: 0, stale: false }),
    "Waiting for first update"
  );
  assert.equal(
    subtitle({ watchedCount: 1, paused: false, onlineCount: -1, totalCount: 0, stale: true }),
    "Status unavailable"
  );
});

test("the subtitle says the last known count when it is stale", () => {
  assert.equal(
    subtitle({ watchedCount: 1, paused: false, onlineCount: 3, totalCount: 7, stale: true }),
    "Status unavailable - last known: 3 of 7 servers online"
  );
});

test("the subtitle is the count when the reading is fresh", () => {
  assert.equal(
    subtitle({ watchedCount: 1, paused: false, onlineCount: 3, totalCount: 7, stale: false }),
    "3 of 7 servers online"
  );
});

// -- 3d. The empty servers view --------------------------------------------

test("the empty view points at the Games tab when nothing is watched", () => {
  const view = emptyServersView({ watchedIds: [], states: {}, stale: false, paused: false });
  assert.equal(view.text, "No games monitored");
  assert.equal(view.hint, "Enable a game in the Games tab.");
});

test("the empty view says the polling is paused", () => {
  const view = emptyServersView({ watchedIds: ["eso"], states: {}, stale: false, paused: true });
  assert.equal(view.text, "Polling paused");
  assert.equal(view.hint, "");
});

test("the empty view waits for the first update when a game has no reading", () => {
  const view = emptyServersView({
    watchedIds: ["eso"],
    states: { eso: { hasReading: false, result: null } },
    stale: false,
    paused: false,
  });
  assert.equal(view.text, "Waiting for first update");
});

test("the empty view says unavailable when a stale game has no reading", () => {
  const view = emptyServersView({
    watchedIds: ["eso"],
    states: { eso: { hasReading: false, result: null } },
    stale: true,
    paused: false,
  });
  assert.equal(view.text, "Status unavailable");
});

test("the empty view says all online only when every watched game has a reading", () => {
  const view = emptyServersView({
    watchedIds: ["eso", "wow"],
    states: {
      eso: { hasReading: true, result: { status: "green" } },
      wow: { hasReading: true, result: { status: "green" } },
    },
    stale: false,
    paused: false,
  });
  assert.equal(view.text, "All monitored servers online");
});

test("one green game next to one without a reading is not all online", () => {
  const view = emptyServersView({
    watchedIds: ["eso", "wow"],
    states: {
      eso: { hasReading: true, result: { status: "green" } },
      wow: { hasReading: false, result: null },
    },
    stale: false,
    paused: false,
  });
  assert.equal(view.text, "Waiting for first update");
});

test("a stale all-online reading says so", () => {
  const view = emptyServersView({
    watchedIds: ["eso"],
    states: { eso: { hasReading: true, result: { status: "green" } } },
    stale: true,
    paused: false,
  });
  assert.equal(view.text, "Status unavailable - last known reading was all online");
});

// -- 3e. The problem summary ------------------------------------------------

test("the problem summary names a single problem", () => {
  const summary = problemSummary(
    [{ id: "eso", shortName: "ESO" }],
    { eso: true },
    { eso: { result: { problems: [{ label: "PC-NA", state: "offline", hint: "scheduled" }] } } }
  );
  assert.equal(summary, "ESO: PC-NA likely scheduled maintenance");
});

test("the problem summary counts several problems", () => {
  const summary = problemSummary(
    [{ id: "eso", shortName: "ESO" }],
    { eso: true },
    {
      eso: {
        result: {
          problems: [
            { label: "PC-NA", state: "offline" },
            { label: "PC-EU", state: "issues" },
          ],
        },
      },
    }
  );
  assert.equal(summary, "ESO: 2 problems");
});

test("the problem summary joins its entries with a middle dot", () => {
  const summary = problemSummary(
    [
      { id: "eso", shortName: "ESO" },
      { id: "wow", shortName: "WoW" },
    ],
    { eso: true, wow: true },
    {
      eso: { result: { problems: [{ label: "PC-NA", state: "offline" }] } },
      wow: { result: { problems: [{ label: "Ravencrest", state: "issues" }] } },
    }
  );
  assert.equal(summary, "ESO: PC-NA offline · WoW: Ravencrest ongoing issues");
});

test("the problem summary skips unwatched, unread and clean providers", () => {
  const providers = [
    { id: "eso", shortName: "ESO" },
    { id: "wow", shortName: "WoW" },
    { id: "ffxiv", shortName: "FFXIV" },
  ];
  const states = {
    eso: { result: { problems: [{ label: "PC-NA", state: "offline" }] } },
    wow: { result: { problems: [] } },
    ffxiv: { result: { problems: [{ label: "A", state: "offline" }] } },
  };
  assert.equal(problemSummary(providers, { eso: true, wow: true }, states), "ESO: PC-NA offline");
  assert.equal(problemSummary(providers, { eso: true }, states), "ESO: PC-NA offline");
});

test("the problem summary copes with bad data", () => {
  assert.equal(problemSummary([], {}, {}), "");
  assert.equal(problemSummary(undefined, undefined, undefined), "");
  assert.equal(
    problemSummary([null], { eso: true }, {}),
    "",
    "a null provider is skipped"
  );
  assert.equal(
    problemSummary([{ id: "eso", shortName: "ESO" }], { eso: true }, { eso: {} }),
    "",
    "a provider with no result contributes nothing"
  );
  assert.equal(
    problemSummary([{ id: "eso", shortName: "ESO" }], { eso: true }, { eso: { result: {} } }),
    "",
    "a result with no problems contributes nothing"
  );
  assert.equal(
    problemSummary([{ id: "eso", shortName: "ESO" }], { eso: true }, { eso: { result: { problems: [null] } } }),
    "",
    "a null problem is skipped"
  );
});

test("the problem summary falls back to the provider id for a short name", () => {
  const summary = problemSummary(
    [{ id: "eso" }],
    { eso: true },
    { eso: { result: { problems: [{ label: "PC-NA", state: "offline" }] } } }
  );
  assert.equal(summary, "eso: PC-NA offline");
});

// -- 3f. The bar suffix ----------------------------------------------------

test("the bar suffix follows its priority chain", () => {
  const all = {
    paused: true,
    noGamesWatched: true,
    nothingMonitored: true,
    stale: true,
    problemSummary: "ESO: PC-NA offline",
    detail: true,
    onlineCount: 3,
    totalCount: 7,
  };
  assert.equal(barStatusSuffix(all), "polling paused", "paused outranks everything");
  assert.equal(barStatusSuffix({ ...all, paused: false }), "no games monitored");
  assert.equal(barStatusSuffix({ ...all, paused: false, noGamesWatched: false }), "no servers monitored");
  assert.equal(barStatusSuffix({ ...all, paused: false, noGamesWatched: false, nothingMonitored: false }), "status unavailable");
  assert.equal(
    barStatusSuffix({
      ...all,
      paused: false,
      noGamesWatched: false,
      nothingMonitored: false,
      stale: false,
    }),
    "ESO: PC-NA offline",
    "problems outrank the count"
  );
  assert.equal(
    barStatusSuffix({
      paused: false,
      noGamesWatched: false,
      nothingMonitored: false,
      stale: false,
      problemSummary: "",
      detail: true,
      onlineCount: 3,
      totalCount: 7,
    }),
    "3/7 online"
  );
  assert.equal(
    barStatusSuffix({
      paused: false,
      noGamesWatched: false,
      nothingMonitored: false,
      stale: false,
      problemSummary: "",
      detail: false,
      onlineCount: 3,
      totalCount: 7,
    }),
    ""
  );
});

test("the bar suffix needs a count for the detail branch", () => {
  assert.equal(
    barStatusSuffix({ detail: true, onlineCount: -1, totalCount: 0 }),
    "",
    "there is no count to be more specific about"
  );
});

test("the tooltip text carries the suffix", () => {
  assert.equal(tooltipText("polling paused"), "Game Server Status - polling paused");
  assert.equal(tooltipText(""), "Game Server Status");
  assert.equal(tooltipText(), "Game Server Status");
});

// ===========================================================================
// 4. Version
// ===========================================================================

test("the update URLs are the plugin's own", () => {
  assert.equal(REPOSITORY_URL, "https://github.com/murankar/omarchy-eso-server-status");
  assert.equal(
    RELEASES_URL,
    "https://api.github.com/repos/murankar/omarchy-eso-server-status/releases/latest"
  );
});

test("the update constants are a day and a body cap", () => {
  assert.equal(UPDATE_INTERVAL_SECONDS, 86400);
  // The cap bounds any release text the module keeps; the module keeps none
  // today, and a body past it is simply not used, never a refusal.
  assert.equal(UPDATE_MAX_BODY_CHARS, 4096);
});

test("a strict version parses", () => {
  assert.deepEqual(parseVersion("2.0.0"), { major: 2, minor: 0, patch: 0 });
  assert.deepEqual(parseVersion("v2.1.0"), { major: 2, minor: 1, patch: 0 });
  assert.deepEqual(parseVersion("10.20.30"), { major: 10, minor: 20, patch: 30 });
});

test("leading zeros parse and are read as numbers", () => {
  assert.deepEqual(parseVersion("2.01.0"), { major: 2, minor: 1, patch: 0 });
});

test("anything that is not exactly N.N.N does not parse", () => {
  assert.equal(parseVersion("2.0"), null);
  assert.equal(parseVersion("2.0.0.1"), null);
  assert.equal(parseVersion("2.0.0-beta"), null);
  assert.equal(parseVersion("2.0.0 "), null, "trailing whitespace is not tolerated");
  assert.equal(parseVersion(" 2.0.0"), null, "leading whitespace is not tolerated");
  assert.equal(parseVersion("2.0.0\n"), null);
  assert.equal(parseVersion("v"), null);
  assert.equal(parseVersion("vv2.0.0"), null);
  assert.equal(parseVersion("2.0.x"), null);
  assert.equal(parseVersion("2.0.0x"), null);
  assert.equal(parseVersion(""), null);
  assert.equal(parseVersion("2..0"), null);
  assert.equal(parseVersion("a.b.c"), null);
});

test("a non-string is not a version", () => {
  assert.equal(parseVersion(2), null);
  assert.equal(parseVersion(null), null);
  assert.equal(parseVersion(undefined), null);
  assert.equal(parseVersion({ major: 2 }), null);
  assert.equal(parseVersion(["2.0.0"]), null);
});

test("a component too big for a number is not a version", () => {
  // parseInt of a 400-digit run is Infinity, and a version built from it
  // would compare as newer than every real release -- so the parser refuses
  // it rather than hand on a number that is not the one written.
  const hugeMajor = "1".repeat(400) + ".0.0";
  const hugePatch = "2.0." + "9".repeat(400);
  assert.equal(parseVersion(hugeMajor), null);
  assert.equal(parseVersion("v" + hugeMajor), null);
  assert.equal(parseVersion(hugePatch), null);

  // A tag like that is not a release, and it is never newer than anything.
  assert.equal(parseLatestRelease(JSON.stringify({ tag_name: hugeMajor })), null);
  assert.equal(isNewer(hugeMajor, "2.1.0"), false);
  assert.equal(localVersionReady(hugeMajor), false, "not a knowable local version either");
});

test("versions compare numerically, not lexicographically", () => {
  assert.equal(compareVersions("2.0.0", "2.0.0"), 0);
  assert.equal(compareVersions("v2.0.0", "2.0.0"), 0, "the leading v is not a difference");
  assert.equal(compareVersions("2.1.0", "2.0.0"), 1);
  assert.equal(compareVersions("2.0.0", "2.1.0"), -1);
  assert.equal(compareVersions("2.0.1", "2.0.0"), 1);
  assert.equal(compareVersions("2.0.0", "2.0.1"), -1);
  assert.equal(compareVersions("3.0.0", "2.9.9"), 1);
  assert.equal(compareVersions("2.10.0", "2.9.0"), 1, "2.10 is newer than 2.9");
  assert.equal(compareVersions("2.9.0", "2.10.0"), -1);
});

test("an unparseable version has no place in an ordering", () => {
  assert.equal(compareVersions("2.0", "2.0.0"), null);
  assert.equal(compareVersions("2.0.0", "nope"), null);
  assert.equal(compareVersions(null, "2.0.0"), null);
});

test("only a strictly greater remote version is newer", () => {
  assert.equal(isNewer("v2.1.1", "2.1.0"), true);
  assert.equal(isNewer("2.1.1", "2.1.0"), true);
  assert.equal(isNewer("2.1.0", "2.1.0"), false, "equal is not newer");
  assert.equal(isNewer("v2.1.0", "2.1.0"), false);
  assert.equal(isNewer("2.0.0", "2.1.0"), false, "a release older than the local one");
  assert.equal(isNewer("2.1.0-beta", "2.1.0"), false, "unparseable is not newer");
  assert.equal(isNewer("nonsense", "2.1.0"), false);
});

test("a release payload parses", () => {
  const parsed = parseLatestRelease(
    JSON.stringify({ tag_name: "v2.1.0", name: "2.1.0", body: "notes" })
  );
  assert.deepEqual(parsed, { version: "2.1.0", tag: "v2.1.0" });
});

test("a release payload without a v keeps its tag as it is", () => {
  const parsed = parseLatestRelease(JSON.stringify({ tag_name: "2.1.0" }));
  assert.deepEqual(parsed, { version: "2.1.0", tag: "2.1.0" });
});

test("a markup-shaped tag does not parse", () => {
  assert.equal(parseLatestRelease(JSON.stringify({ tag_name: "<b>2.1.0</b>" })), null);
  assert.equal(parseLatestRelease(JSON.stringify({ tag_name: "v2.1.0<script>" })), null);
  assert.equal(parseLatestRelease(JSON.stringify({ tag_name: "2.1.0 \"quoted\"" })), null);
});

test("a missing or non-string tag does not parse", () => {
  assert.equal(parseLatestRelease(JSON.stringify({ name: "2.1.0" })), null);
  assert.equal(parseLatestRelease(JSON.stringify({ tag_name: 210 })), null);
  assert.equal(parseLatestRelease(JSON.stringify({ tag_name: null })), null);
  assert.equal(parseLatestRelease(JSON.stringify({ tag_name: "" })), null);
});

test("malformed JSON does not parse and does not throw", () => {
  assert.equal(parseLatestRelease("{"), null);
  assert.equal(parseLatestRelease("not json at all"), null);
  assert.equal(parseLatestRelease(""), null);
  assert.equal(parseLatestRelease(undefined), null);
  assert.equal(parseLatestRelease(null), null);
  assert.equal(parseLatestRelease("[1,2,3]"), null, "an array is not an object");
  assert.equal(parseLatestRelease("null"), null);
  assert.equal(parseLatestRelease("42"), null);
});

test("a draft or a prerelease is refused", () => {
  assert.equal(parseLatestRelease(JSON.stringify({ tag_name: "v2.1.0", draft: true })), null);
  assert.equal(parseLatestRelease(JSON.stringify({ tag_name: "v2.1.0", prerelease: true })), null);
  assert.ok(
    parseLatestRelease(JSON.stringify({ tag_name: "v2.1.0", draft: false, prerelease: false })),
    "an explicit false is not a draft"
  );
});

test("a truthy draft or prerelease is refused, not only a strict true", () => {
  // A payload that says "true" or 1 means the same thing as one that says
  // true; only a missing or explicitly false flag says published-and-stable.
  assert.equal(parseLatestRelease(JSON.stringify({ tag_name: "v2.1.0", draft: "true" })), null);
  assert.equal(parseLatestRelease(JSON.stringify({ tag_name: "v2.1.0", draft: 1 })), null);
  assert.equal(parseLatestRelease(JSON.stringify({ tag_name: "v2.1.0", prerelease: "true" })), null);
  assert.equal(parseLatestRelease(JSON.stringify({ tag_name: "v2.1.0", prerelease: 1 })), null);
  assert.ok(
    parseLatestRelease(JSON.stringify({ tag_name: "v2.1.0", draft: 0, prerelease: 0 })),
    "a falsy value is not a flag being raised"
  );
});

test("a long release body still parses, because its length is not evidence of anything", () => {
  // Real release notes run well past the cap. The body is not something the
  // plugin keeps, so a long one is ignored rather than allowed to refuse the
  // release it belongs to.
  const big = "x".repeat(UPDATE_MAX_BODY_CHARS * 10);
  const parsed = parseLatestRelease(JSON.stringify({ tag_name: "v2.1.0", body: big }));
  assert.deepEqual(parsed, { version: "2.1.0", tag: "v2.1.0" });

  const atTheCap = "x".repeat(UPDATE_MAX_BODY_CHARS);
  assert.ok(parseLatestRelease(JSON.stringify({ tag_name: "v2.1.0", body: atTheCap })));

  // A body that is not a string is ignored for the same reason: the payload
  // is refused on its tag, or not at all.
  assert.ok(parseLatestRelease(JSON.stringify({ tag_name: "v2.1.0", body: 42 })));
});

test("a release payload ignores everything it does not understand", () => {
  const parsed = parseLatestRelease(
    JSON.stringify({ tag_name: "v2.1.0", assets: [{ name: "a.zip" }], extra: { nested: true } })
  );
  assert.deepEqual(parsed, { version: "2.1.0", tag: "v2.1.0" });
});

test("an update check is due a day after the last one", () => {
  assert.equal(shouldCheckUpdate(0, 1000), true, "there has never been a check");
  assert.equal(shouldCheckUpdate(-1, 1000), true);
  assert.equal(shouldCheckUpdate(1000, 1000 + 86399), false);
  assert.equal(shouldCheckUpdate(1000, 1000 + 86400), true, "the comparison is inclusive");
  assert.equal(shouldCheckUpdate(1000, 1000 + 86401), true);
});

test("the release url points at the tag", () => {
  assert.equal(
    releaseUrl("v2.1.0"),
    "https://github.com/murankar/omarchy-eso-server-status/releases/tag/v2.1.0"
  );
  // A tag without a leading "v" is a real tag, and the link is built from
  // it as it is -- the panel shows the tag the repository published and
  // opens the page that tag really has.
  assert.equal(
    releaseUrl("2.1.0"),
    "https://github.com/murankar/omarchy-eso-server-status/releases/tag/2.1.0"
  );
  assert.equal(
    releaseUrl(),
    "https://github.com/murankar/omarchy-eso-server-status/releases/tag/"
  );
});

// -- 4b. Local-version readiness --------------------------------------------
//
// The service must not compare a release against a version it has not read
// yet: "unknown" is never newer than anything, and a check against it would
// suppress the hint for a whole day. The readiness rule lives here so the
// service and any future frontend share it.

test("a strict version is a knowable local version", () => {
  assert.equal(localVersionReady("2.0.0"), true);
  assert.equal(localVersionReady("v2.0.0"), true);
});

test("an unreadable local version is not ready", () => {
  assert.equal(localVersionReady("unknown"), false);
  assert.equal(localVersionReady(""), false);
  assert.equal(localVersionReady("2.0"), false, "not a strict version");
  assert.equal(localVersionReady("2.0.0-beta"), false);
  assert.equal(localVersionReady(null), false);
  assert.equal(localVersionReady(undefined), false);
  assert.equal(localVersionReady(2), false);
});

// ===========================================================================
// 5. Theme
// ===========================================================================
//
// The palette reader and the band picker behind the panel's and the bar's
// status colours. Theme colour *names* are not reliably semantic across
// themes, so the picker trusts the measured hue, not the key: a candidate
// called `green` that is actually blue is skipped, and the first candidate
// whose hue really lands in the band wins.

test("parsePalette reads the named colours of a colors.toml", () => {
  const palette = parsePalette([
    'background = "#1e1e2e"',
    'green = "#26a269"',
    "bright_green = '#33d17a'",
    'color2 = "#a6da95"',
    'accent = "#89b4fa"',
    "red = \"#xyz123\"",
    "orange = 42",
    "",
    "# a comment line",
    "junk",
  ].join("\n"));
  assert.equal(palette.background, "#1e1e2e");
  assert.equal(palette.green, "#26a269");
  assert.equal(palette.bright_green, "#33d17a");
  assert.equal(palette.color2, "#a6da95");
  assert.equal(palette.accent, "#89b4fa");
  // A value that is not a 6-digit hex colour is not a palette entry.
  assert.equal(palette.red, undefined, "#xyz123 is not a colour");
  assert.equal(palette.orange, undefined, "a number is not a colour");
});

test("parsePalette copes with no input at all", () => {
  assert.deepEqual(parsePalette(""), {});
  assert.deepEqual(parsePalette(null), {});
  assert.deepEqual(parsePalette(undefined), {});
});

test("pick takes the first candidate whose hue lands in the band", () => {
  const palette = parsePalette('green = "#26a269"\nred = "#dc3545"\norange = "#e69138"\n');
  assert.equal(
    pick(palette, ["green", "bright_green", "color2"], "green", "#00ff00"),
    "#26a269"
  );
  assert.equal(
    pick(palette, ["orange", "yellow", "color3"], "orange", "#ff8800"),
    "#e69138"
  );
  assert.equal(
    pick(palette, ["red", "bright_red", "color1"], "red", "#ff0000"),
    "#dc3545"
  );
});

test("pick takes the first in-band candidate, not the prettiest key name", () => {
  const palette = parsePalette('color2 = "#26a269"\ngreen = "#33d17a"\n');
  assert.equal(pick(palette, ["color2", "green"], "green", "#00ff00"), "#26a269");
  // The candidate order decides, not the names.
  assert.equal(pick(palette, ["green", "color2"], "green", "#00ff00"), "#33d17a");
});

test("pick skips a candidate whose hue is in the wrong band", () => {
  // Several stock themes ship a blue under `green` (lumon, lupine): the
  // picker must not take it, however many candidates hold the same blue.
  const mismapped = parsePalette('green = "#89b4fa"\ncolor2 = "#89b4fa"\n');
  assert.equal(
    pick(mismapped, ["green", "bright_green", "color2", "color10"], "green", "#26a269"),
    "#26a269",
    "a blue green is not a green"
  );
});

test("pick skips a grey candidate, where hue says nothing", () => {
  const greyed = parsePalette('green = "#808080"\n');
  assert.equal(pick(greyed, ["green"], "green", "#26a269"), "#26a269");
});

test("pick falls back when the palette has nothing usable", () => {
  assert.equal(pick({}, ["green"], "green", "#26a269"), "#26a269");
  assert.equal(
    pick(parsePalette("green = \"#89b4fa\""), ["green"], "green", "#26a269"),
    "#26a269",
    "the one candidate there was, was wrong"
  );
});

test("pick falls back for a band it does not know", () => {
  const palette = parsePalette('green = "#26a269"\n');
  assert.equal(pick(palette, ["green"], "teal", "#112233"), "#112233");
});

test("pick copes with palette values parsePalette would not have admitted", () => {
  // Defensively: pick() does not assume it was handed a parsePalette result.
  const handBuilt = { green: "not-a-colour", short: "#abc" };
  assert.equal(pick(handBuilt, ["green", "short"], "green", "#26a269"), "#26a269");
});
