// Poll scheduling, backoff and staleness.
//
// The platform-neutral half of the plugin's polling layer: pure functions
// over plain state, with the clock passed in as an explicit number of
// seconds.
//
// Nothing here knows about QML, Quickshell, the network or the clock. Every
// function that needs to know "now" takes it as an argument, so the same code
// answers for the Quickshell frontend and for a future KDE Plasma one.
//
// The formulas mirror Service.qml exactly. When a formula changes in the QML
// layer, it changes here too, in the same commit.
//
// -- The units --------------------------------------------------------------
//
// Every time in this module is in seconds since the epoch, the same unit
// Service.qml uses for lastPollAt, lastGoodAt and requestStartedAt.

// The watchdog timeout, in seconds.
//
// --max-time gives curl 10s to give up on its own. A request that is still
// outstanding 5s after that is not going to report: something failed to line
// up, and the honest reading is a failed request.
export var POLL_TIMEOUT_SECONDS = 15;

// The tick cadence of the poll loop, in milliseconds.
//
// Short cadence so a state change shows up promptly; the real request
// interval is enforced by the due check, which re-arms on each tick.
export var POLL_TICK_MS = 2000;

// How far past its interval a reading may age before it is called overdue.
//
// A reading is overdue when more than one and a half intervals have passed
// since it landed.
export var OVERDUE_FACTOR = 1.5;

// The backoff cap, in seconds.
//
// Transport failures back off exponentially, but a request flood is worse
// than a slow recovery: the backoff stops growing at ten minutes.
export var BACKOFF_CAP_SECONDS = 600;

// The exponent cap.
//
// The backoff doubles at most ten times, so the arithmetic stays finite even
// if the failure counter is corrupt.
export var BACKOFF_MAX_EXPONENT = 10;

// The base of the backoff, in seconds: one minute.
export var BACKOFF_BASE_SECONDS = 60;

// Whether a request that started at `startedAt` has outlived the watchdog.
//
// Mirrors the first branch of Service.qml's maybePoll(): a request that has
// been in flight longer than the timeout is failed by hand.
export function isTimedOut(startedAt, nowSeconds, timeoutSeconds) {
  var timeout = timeoutSeconds === undefined ? POLL_TIMEOUT_SECONDS : timeoutSeconds;
  if (!startedAt || startedAt <= 0) return false;
  return nowSeconds - startedAt > timeout;
}

// The poll timeout, in seconds.
export function pollTimeoutSeconds() {
  return POLL_TIMEOUT_SECONDS;
}

// The backoff interval for a provider with `failures` consecutive failures.
//
// Exponential from one minute, doubling per failure, capped at ten minutes.
// Mirrors Service.qml's intervalFor().
//
// The healthy interval is not part of the formula: Service.qml's backoff is
// absolute, not a multiple of the healthy cadence. It is accepted so a caller
// can pass it, and it is ignored.
export function backoffSeconds(failures, healthyInterval) {
  var count = Number(failures) || 0;
  if (count <= 0) return healthyInterval === undefined ? 0 : healthyInterval;
  var backoff = BACKOFF_BASE_SECONDS * Math.pow(2, Math.min(count - 1, BACKOFF_MAX_EXPONENT));
  return Math.min(backoff, BACKOFF_CAP_SECONDS);
}

// Whether a provider is due for a poll.
//
// Mirrors the due check in Service.qml's maybePoll(): a provider that has
// never been polled is due at once, and otherwise is due once its interval
// has elapsed.
//
// The interval is passed in rather than derived, because the interval
// depends on the provider's own state and on the settings; see
// Settings.intervalFor().
export function isDue(state, nowSeconds, intervalSeconds, paused) {
  if (paused) return false;
  if (!state) return true;
  var lastPoll = state.lastPollAt;
  if (lastPoll === 0 || lastPoll === undefined || lastPoll === null) return true;
  return nowSeconds - lastPoll >= intervalSeconds;
}

// Whether a reading has aged out.
//
// Mirrors Service.qml's recomputeOverdue(): a provider that has never landed
// a reading is never overdue, and one that has is overdue once more than one
// and a half intervals have passed since the reading landed.
//
// The interval is passed in rather than derived; see isDue().
export function isOverdue(lastGoodAt, nowSeconds, intervalSeconds) {
  if (!lastGoodAt || lastGoodAt <= 0) return false;
  return nowSeconds - lastGoodAt > intervalSeconds * OVERDUE_FACTOR;
}

// Whether a provider is overdue right now.
//
// The composition of isOverdue() with the provider's own state, for a caller
// that holds the state and the interval.
export function providerIsOverdue(state, nowSeconds, intervalSeconds) {
  if (!state) return false;
  return isOverdue(state.lastGoodAt, nowSeconds, intervalSeconds);
}

// The state a provider starts in: no reading, no failure, never overdue.
export function blankState(id) {
  return {
    id: String(id),
    result: null,
    failed: false,
    overdue: false,
    hasReading: false,
    failures: 0,
    lastGoodAt: 0,
    lastPollAt: 0,
    beforeStatus: "",
    everReported: false,
  };
}

// The state a provider takes on when a poll fails.
//
// The last reading and its timestamp are kept: the bar shows the last known
// status rather than nothing, and the failure flag is what tells the UI that
// it is no longer fresh. Mirrors Service.qml's failProvider().
export function failedState(state) {
  var current = state || blankState("");
  var next = {};
  for (var k in current) next[k] = current[k];
  next.failures = (Number(current.failures) || 0) + 1;
  next.failed = true;
  next.overdue = false;
  return next;
}

// The state a provider takes on when a poll succeeds.
//
// Mirrors Service.qml's finalizeProvider(): the failure counter is reset, the
// provider is no longer failed or overdue, a reading has landed, and the
// clock is stamped.
export function succeededState(state, result, nowSeconds) {
  var current = state || blankState("");
  var next = {};
  for (var k in current) next[k] = current[k];
  next.result = result;
  next.failures = 0;
  next.failed = false;
  next.overdue = false;
  next.hasReading = true;
  next.lastGoodAt = nowSeconds;
  return next;
}

// Whether an outage should be announced.
//
// Mirrors Service.qml's finalizeProvider(): a recovery needs a previous
// non-green verdict *and* a green one now; without the second half, every
// successful poll during an ongoing outage would announce a recovery that has
// not happened, once per poll.
export function isOutageAnnouncement(beforeStatus, newStatus) {
  return beforeStatus === "green" && newStatus !== "green";
}

// Whether a recovery should be announced.
//
// Mirrors Service.qml's finalizeProvider().
export function isRecoveryAnnouncement(beforeStatus, newStatus) {
  return beforeStatus !== "" && beforeStatus !== "green" && newStatus === "green";
}
