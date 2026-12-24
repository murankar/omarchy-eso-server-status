import QtQuick
import Quickshell
import Quickshell.Io
import "providers/Registry.mjs" as Registry
import "providers/Eso.mjs" as EsoModule
import "providers/Maintenance.mjs" as Maintenance

// The single network owner for the Game Server Status plugin.
//
// One instance exists per shell process regardless of how many bar surfaces
// show the widget, so a multi-monitor setup costs one request per interval
// rather than one per monitor. Bar widgets are pure observers of the state
// published here and never touch the network themselves.
//
// The service is written around the provider registry (providers/Registry.mjs)
// rather than around one endpoint. A provider describes its own requests and
// how to read them; this file only knows how to fetch, how to schedule, and
// how to summarise.
//
// Two invariants carry most of the weight:
//
//   * ONE request at a time. A single Quickshell Process is reused for every
//     request of every provider, so the plugin never opens more than one
//     connection to the network at a moment. Requests inside a provider run
//     sequentially too, which keeps the memory bound of the collector to one
//     body rather than to the sum of a provider's bodies.
//
//   * An untrusted body never reaches the UI unparsed. Each provider's parse()
//     is a pure function that refuses anything it cannot believe and returns
//     null for it. The service treats a null (or a thrown exception) as a
//     failed poll, never as a partial reading.
//
// The request budget is deliberately asymmetric. Outages are rare and long,
// so a healthy provider polls rarely and the frequent cadence is spent only
// while an incident is actually open -- which is the only window where a user
// genuinely wants freshness, because they are waiting on recovery. Transport
// failures back off exponentially so an offline network cannot turn this into
// a request flood either.
//
// Muting is no longer part of a poll's verdict: 2.0 watches whole games
// rather than individual servers, so `mutedServers` is deliberately ignored
// here. The settings object is still read for the per-game watch list and for
// the intervals.
Item {
  id: root

  // Injected by the shell's service loader.
  property var shell: null

  // The providers, in registry order. This is also the order in which they are
  // polled and the order in which the panel will show them, so it is read
  // from the registry rather than duplicated here.
  readonly property var providers: Registry.providers

  // -------------------------------------------------------------------------
  // Provider state
  // -------------------------------------------------------------------------

  // The per-provider state map, keyed by provider id.
  //
  // Every provider in the registry has an entry here at all times, whether or
  // not it is currently watched: an unwatched provider is not polled and
  // contributes nothing to the aggregates, but its entry stays present so the
  // panel can render "not watched" rather than "broken".
  //
  // The map is replaced wholesale rather than mutated in place. A QML
  // property holding an object only notifies its bindings when the reference
  // itself changes, so an in-place edit would leave the panel looking at
  // stale values forever.
  //
  // Per provider:
  //   id           the provider id
  //   result       the last normalized reading, or null
  //   failed       the last poll of this provider failed
  //   overdue      the last reading has aged out
  //   hasReading   a reading has ever landed for this provider
  //   failures     consecutive failures, for the backoff
  //   lastGoodAt   when the last reading landed (epoch seconds)
  //   lastPollAt   when the last poll started (epoch seconds)
  //   beforeStatus the verdict as it stood when the in-flight poll started
  //   everReported whether a reading has ever been announced
  property var providerStates: ({})

  // The state of one provider, or null for an id the registry does not know.
  //
  // Bindings should read `providerStates[id]` rather than this function: a
  // function call is not a binding dependency, so a binding that goes through
  // stateFor() would not re-evaluate when the map changes.
  function stateFor(id) {
    var states = root.providerStates
    if (!states) return null
    return states[String(id === undefined || id === null ? "" : id)] || null
  }

  // A fresh state object for a provider that has never been polled.
  function blankState(id) {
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
    }
  }

  // Every registry provider, initialized. Called once the component exists,
  // and again whenever the registry grows.
  function initProviderStates() {
    var next = {}
    for (var i = 0; i < root.providers.length; i++) {
      var provider = root.providers[i]
      var existing = root.providerStates ? root.providerStates[provider.id] : null
      next[provider.id] = existing || root.blankState(provider.id)
    }
    root.providerStates = next
  }

  // -------------------------------------------------------------------------
  // Legacy aggregate properties
  //
  // The 1.4.x bar widget and panel read these. They describe the watched
  // providers as a whole: what colour the glyph is, how many servers are up,
  // and whether that reading can still be trusted.
  // -------------------------------------------------------------------------

  // "green" | "orange" | "red" | "".
  //
  // "" means there is no reading yet -- or that nothing is watched. The bar
  // treats an empty status as "no claim", which is the honest reading.
  property string status: ""

  // The number of servers online across the watched providers. -1 means
  // "nothing to say about a count", which the bar renders as no count at all.
  property int onlineCount: -1

  // The number of servers across the watched providers.
  property int totalCount: 0

  // The legacy ESO per-server rows, as [{ name, state }].
  //
  // Kept because the 1.4.x panel renders one row per server from this list.
  // It is filled only from a successful ESO refresh, so it is [] whenever ESO
  // is not watched or has never been read.
  property var serverList: []

  // True when the last fetch failed. The last known status is kept so the bar
  // can still render something, but the widget shows it neutrally rather than
  // claiming a freshness we no longer have.
  //
  // Split in two so staleness can be judged from the clock as well as from the
  // last outcome. `failed` is a fact about a poll that reported back; `overdue`
  // is a fact about time, and it is the only one that can notice a poll which
  // never reported back at all.
  property bool failed: false
  property bool overdue: false

  // What the bar and the panel read. Unchanged for both of them: the point is
  // that "we do not have a current reading" is one question, and it is answered
  // by either a failed poll or a reading that has aged out.
  readonly property bool stale: root.failed || root.overdue

  // Stamped when a response parses. The clock is read against this rather than
  // against lastPollAt, which is stamped when a poll *starts* and therefore
  // says nothing about whether one ever finished.
  property double lastGoodAt: 0

  // True once a response has parsed, whatever it said. Distinct from a
  // non-empty `status`, which is also false when every server is muted: the
  // bar stays on screen and says "no servers monitored" rather than
  // disappearing and taking the panel's own switch row with it.
  property bool hasReading: false

  // User-facing poll switch. While paused the last known status is held rather
  // than refreshed, which is the point: the user asked to spend no requests.
  // Resuming forces a fetch instead of waiting out the interval that was left
  // over, so the panel never presents pre-pause data as current.
  readonly property bool paused: !!setting("paused", false)

  // Pushed in by whichever bar widget carries the user's settings.
  property var settings: ({})

  // Compatibility force. The bar widget's middle click sets this to 0 to ask
  // for an immediate refresh; the panel does the same after a settings write.
  // It is a plain property on purpose, so the old call sites keep working.
  property double lastPollAt: 0

  // -------------------------------------------------------------------------
  // Settings
  // -------------------------------------------------------------------------

  function setting(name, fallback) {
    var value = settings ? settings[name] : undefined
    return (value === undefined || value === null) ? fallback : value
  }

  // The games the user watches, as a list of provider ids.
  //
  // Duck-typed, never Array.isArray(). The list is built in the shell's JS
  // realm, and a cross-realm array answers isArray() === false while still
  // being a perfectly good array with a length and an index -- which would
  // silently watch nothing at all, with no error anywhere. Copying the ids
  // out also normalises them to strings, which is what comparing them against
  // the registry needs.
  //
  // The rules:
  //   - no setting at all (undefined/null) -> ["eso"], so an install that
  //     predates the setting keeps watching the game it always watched.
  //   - a list -> the known ids from it, deduped, in registry order. An
  //     unknown id is dropped rather than watched: the registry is the only
  //     thing that knows what can be polled.
  //   - an explicitly empty list -> nothing is watched. That is a real
  //     choice ("watch no games"), not a missing setting.
  //   - anything else (a number, a string, an object without a length) ->
  //     ["eso"], because a malformed setting must not silently disable the
  //     plugin.
  //
  // A string is explicitly malformed rather than duck-typed: it has a
  // numeric length, so the duck-typed read would treat "eso" as the three
  // characters "e", "s" and "o", match no provider id, and watch nothing at
  // all. That is the exact silent failure the fallback exists to prevent.
  function watchedGames() {
    var raw = settings ? settings.watchedGames : undefined
    if (raw === undefined || raw === null) return ["eso"]
    if (typeof raw === "string") return ["eso"]
    if (typeof raw.length !== "number") return ["eso"]

    var wanted = {}
    for (var i = 0; i < raw.length; i++) wanted[String(raw[i])] = true

    // Registry order, not setting order: the order the user wrote is not a
    // meaningful order, and the registry order is the one the panel shows.
    var out = []
    for (var p = 0; p < root.providers.length; p++) {
      var id = root.providers[p].id
      if (wanted[id] === true) out.push(id)
    }
    return out
  }

  // The watched ids as a lookup, so the hot paths do not scan the list per
  // provider per tick.
  function watchedSet() {
    var list = root.watchedGames()
    var set = Object.create(null)
    for (var i = 0; i < list.length; i++) set[list[i]] = true
    return set
  }

  function isWatched(id) {
    return root.watchedSet()[String(id)] === true
  }

  function healthySeconds() {
    return Math.max(120, Number(setting("healthyInterval", 300)) || 300)
  }

  function alertSeconds() {
    return Math.max(30, Number(setting("alertInterval", 60)) || 60)
  }

  // Whether an outage should be announced. New in 2.0: the 1.4.x service only
  // ever announced recoveries.
  function notifyOutageEnabled() {
    return !!setting("notifyOutage", true)
  }

  function notifyRecoveryEnabled() {
    return !!setting("notifyRecovery", true)
  }

  // -------------------------------------------------------------------------
  // Scheduling
  // -------------------------------------------------------------------------

  // The poll interval for a provider, in seconds.
  //
  // Three cases, in order:
  //   * it has failed -> exponential backoff, capped at ten minutes.
  //   * its last reading was red or orange -> the incident cadence, because
  //     that is the only window where the user is waiting on recovery.
  //   * otherwise -> the healthy cadence.
  function intervalFor(id) {
    var state = root.stateFor(id)
    if (!state) return root.healthySeconds()
    if (state.failures > 0) {
      var backoff = 60 * Math.pow(2, Math.min(state.failures - 1, 10))
      return Math.min(backoff, 600)
    }
    if (state.result && (state.result.status === "red" || state.result.status === "orange"))
      return root.alertSeconds()
    return root.healthySeconds()
  }

  // --max-time gives curl 10s to give up on its own. A request that is still
  // outstanding 5s after that is not going to report: something failed to line
  // up, and the honest reading is a failed request.
  readonly property double pollTimeoutSeconds: 15

  // The provider currently being polled, and the request inside it.
  property string activeProviderId: ""
  property var activeProvider: null
  property var activeRequests: []
  property int activeRequestIndex: 0
  property var activePayloads: ({})

  // Whether a request is in flight right now.
  property bool requestInFlight: false
  property double requestStartedAt: 0

  // True when the request in flight has already been given up on.
  //
  // A request that timed out is a failure whatever its signals say afterwards:
  // the answer arrived too late to be about the question being asked now.
  property bool requestTimedOut: false

  // True while the process is still running a request.
  //
  // The process is reused for every request, and a signal left over from a
  // request that was killed can arrive after the next request has started.
  // Rather than guess which request a signal belongs to, the next request
  // waits for the process to be idle: a signal that arrives while the process
  // is idle cannot belong to a request in flight, and is dropped.
  property bool processBusy: false

  // Per-request completion flags.
  //
  // curl's exit signal and its stdout completion race each other, and a
  // request must never be counted twice. So both are recorded separately and
  // the request is only settled once both have arrived.
  property bool requestSettled: false
  property bool streamDone: false
  property bool exitDone: false
  property int exitCode: 0
  property string streamText: ""

  // Which request the completion flags belong to.
  //
  // The flags below are reset when a request starts, so a signal left over
  // from an earlier request could be read as the new one's answer. The
  // `processBusy` gate is what prevents that: the next request does not
  // start until the process has reported its exit.

  // The command the process will run. Rebuilt for every request; the process
  // itself is reused.
  property var fetchCommand: []

  // The key the watched list had the last time it was looked at, so a
  // settings write that does not change the watch list does not restart the
  // polls.
  property string _watchedKey: ""

  // Set once the component is up, so the settings handler can tell an
  // initial push (nothing to react to) from a later change.
  property bool _initialized: false

  function watchedKey() {
    return root.watchedGames().join(",")
  }

  // Replace one provider's state, immutably.
  //
  // The map and the state object are both cloned, so a binding that reads the
  // map sees a new reference and a binding that reads a single provider's
  // fields sees new values.
  function updateState(id, changes) {
    var key = String(id)
    var next = {}
    var states = root.providerStates ? root.providerStates : {}
    for (var k in states) next[k] = states[k]

    var current = states[key] || root.blankState(key)
    var state = {}
    for (var f in current) state[f] = current[f]
    for (var c in changes) state[c] = changes[c]

    next[key] = state
    root.providerStates = next
    return state
  }

  // Recompute the legacy aggregates from the watched providers.
  //
  // Only watched providers contribute. An unwatched provider's state stays
  // present but must not colour the glyph or move a count.
  function recomputeAggregate() {
    var watched = root.watchedSet()
    var statuses = []
    var online = 0
    var total = 0
    var anyResult = false
    var anyFailed = false
    var anyOverdue = false
    var anyReading = false
    var bestGood = 0

    var states = root.providerStates ? root.providerStates : {}
    for (var i = 0; i < root.providers.length; i++) {
      var id = root.providers[i].id
      if (watched[id] !== true) continue
      var state = states[id]
      if (!state) continue

      if (state.result) {
        anyResult = true
        statuses.push(state.result.status)
        online += state.result.onlineCount
        total += state.result.totalCount
      }
      if (state.failed) anyFailed = true
      if (state.overdue) anyOverdue = true
      if (state.hasReading) anyReading = true
      if (state.lastGoodAt > bestGood) bestGood = state.lastGoodAt
    }

    var verdict = ""
    if (statuses.length > 0) {
      var allGreen = true
      var allRed = true
      for (var s = 0; s < statuses.length; s++) {
        if (statuses[s] !== "green") allGreen = false
        if (statuses[s] !== "red") allRed = false
      }
      if (allGreen) verdict = "green"
      else if (allRed) verdict = "red"
      else verdict = "orange"
    }

    root.status = verdict
    root.onlineCount = anyResult ? online : -1
    root.totalCount = anyResult ? total : 0
    root.failed = anyFailed
    root.overdue = anyOverdue
    root.hasReading = anyReading
    root.lastGoodAt = bestGood
  }

  // Recompute which watched providers have aged out.
  //
  // Recomputed here rather than in a binding because Date.now() is not a
  // binding dependency: nothing would ever re-evaluate it. The 2s tick calls
  // this, and the flags are plain properties, so bindings on `stale` do hear
  // about them.
  function recomputeOverdue() {
    var now = Date.now() / 1000
    var watched = root.watchedSet()
    var states = root.providerStates ? root.providerStates : {}
    var changed = false

    for (var i = 0; i < root.providers.length; i++) {
      var id = root.providers[i].id
      var state = states[id]
      if (!state) continue

      var overdue = false
      if (watched[id] === true) {
        overdue = state.lastGoodAt > 0
          && now - state.lastGoodAt > root.intervalFor(id) * 1.5
      }

      // An unwatched provider is never overdue: it is not being polled, so
      // nothing about it can be late.
      if (state.overdue !== overdue) {
        changed = true
        root.updateState(id, { overdue: overdue })
      }
    }

    if (changed) root.recomputeAggregate()
    return changed
  }

  // The poll loop. Called by the 2s tick and after every request settles.
  function maybePoll() {
    // A request that outlived --max-time plus a margin never reported back.
    // Fail it by hand and stop the process so the next tick is free to poll
    // again. A late signal from the killed process is ignored afterwards.
    //
    // This is checked before the pause, deliberately. A request that was
    // already running when the user paused would otherwise never settle:
    // the pause stops new polls, but it must not leave a request in flight
    // forever, because an in-flight request blocks every poll that comes
    // after it.
    if (root.requestInFlight
      && root.requestStartedAt > 0
      && Date.now() / 1000 - root.requestStartedAt > root.pollTimeoutSeconds) {
      root.requestTimedOut = true
      fetch.running = false
      // The process was killed on purpose, so it is idle from here on: the
      // gate must not wait for an exit that may never arrive.
      root.processBusy = false
      root.settleRequest(false)
      return
    }

    if (root.paused) {
      // Paused is its own honest state and the UI already shows it as one, so a
      // long pause must not also age the last reading into "stale". Otherwise
      // resuming would show a failure that is really just an old reading.
      if (root.clearOverdue()) root.recomputeAggregate()
      return
    }

    root.recomputeOverdue()

    // One request at a time: the next provider waits for this one to settle.
    if (root.requestInFlight) return

    var now = Date.now() / 1000
    var watched = root.watchedSet()
    var states = root.providerStates ? root.providerStates : {}

    // The first watched provider that is due, in registry order.
    for (var i = 0; i < root.providers.length; i++) {
      var provider = root.providers[i]
      if (watched[provider.id] !== true) continue

      var state = states[provider.id]
      if (!state) continue

      var lastPoll = state.lastPollAt
      var due = lastPoll === 0 || now - lastPoll >= root.intervalFor(provider.id)
      if (!due) continue

      root.beginProvider(provider, now)
      return
    }
  }

  // Start polling a provider.
  function beginProvider(provider, now) {
    var state = root.stateFor(provider.id)
    if (!state) state = root.blankState(provider.id)

    root.updateState(provider.id, {
      lastPollAt: now,
      // The verdict as it stood when this poll started. The settle path cannot
      // read the live result to answer "were we down a moment ago", because
      // the new result is assigned before the notification is decided. So the
      // snapshot is taken here, before the fetch starts.
      beforeStatus: state.result ? state.result.status : "",
    })

    // The compatibility stamp, kept in step with the provider states.
    //
    // This is what makes the external force work at all: the bar widget and
    // the panel ask for an immediate refresh by setting this to 0, and QML
    // only emits a change signal when the value actually changes. A property
    // that stayed at 0 would swallow every one of those requests. Writing the
    // poll time here means the property is always a nonzero timestamp
    // between polls, so an external 0 is always a real change.
    root.lastPollAt = now

    root.activeProviderId = provider.id
    root.activeProvider = provider
    root.activeRequests = provider.requests || []
    root.activeRequestIndex = 0
    root.activePayloads = ({})
    // The provider is claimed even before its first request starts: the
    // request may have to wait for the process to become idle, and the poll
    // loop must not start a second provider in the meantime.
    root.requestSettled = false
    root.requestInFlight = true
    // The clock starts when the provider is claimed, not when the request
    // starts: a request that has to wait for the process to become idle is
    // waiting just as long as one that is running, and the watchdog covers
    // both.
    root.requestStartedAt = now

    root.startNextRequest()
  }

  // Build the curl command for a request and run it.
  function startNextRequest() {
    if (root.activeRequestIndex >= root.activeRequests.length) {
      root.finalizeProvider()
      return
    }

    // The process is still busy with the previous request. Its signals can
    // still arrive, and they must not be read as this request's answer, so
    // the wait is short and bounded: the next tick tries again.
    if (root.processBusy) {
      Qt.callLater(root.startNextRequest)
      return
    }

    var request = root.activeRequests[root.activeRequestIndex]
    var command = ["curl", "-q", "-fsS", "--max-time", "10",
      "--max-filesize", "1048576"]

    // -q first, so a ~/.curlrc cannot quietly change what this invocation
    // means: an rc carrying -k or --insecure would turn off the certificate
    // verification the README claims is left enabled, and --proxy or --netrc
    // would redirect the request. As the first argument it also disables the
    // rc before curl reads it.
    if (request.headers) {
      for (var h = 0; h < request.headers.length; h++) {
        command.push("-H")
        command.push(String(request.headers[h]))
      }
    }
    command.push(request.url)

    root.fetchCommand = command
    root.streamDone = false
    root.exitDone = false
    root.exitCode = 0
    root.streamText = ""
    root.requestSettled = false
    root.requestTimedOut = false
    root.requestInFlight = true
    root.requestStartedAt = Date.now() / 1000
    root.processBusy = true
    fetch.running = true
  }

  // The single funnel for a request's outcome.
  //
  // curl's exit signal and its stdout completion race each other, so both are
  // recorded and the request is only settled once both have arrived. A
  // nonzero exit can therefore never be mistaken for a success, and a request
  // settles exactly once.
  //
  // A request that was already timed out settles as a failure whatever the
  // signals say: the answer arrived too late to be about the question the
  // user is asking now. That applies to the *body* only -- the request may
  // still be optional, and an optional request that did not answer is simply
  // absent.
  function settleRequest(ok) {
    if (root.requestSettled) return
    root.requestSettled = true
    root.requestInFlight = false
    root.requestStartedAt = 0

    var request = root.activeRequests[root.activeRequestIndex]
    if (!request) {
      root.finalizeProvider()
      return
    }

    if (ok && !root.requestTimedOut) {
      // The payload map is replaced rather than edited in place: the same
      // reference-comparison rule that governs providerStates governs this
      // too, and a binding that reads it must hear about the new body.
      var payloads = {}
      for (var k in root.activePayloads) payloads[k] = root.activePayloads[k]
      payloads[request.id] = root.streamText
      root.activePayloads = payloads

      root.activeRequestIndex++
      // The next request of this provider runs through the event loop rather
      // than straight away, so a provider with several requests cannot
      // re-enter the poll loop from inside a signal handler.
      Qt.callLater(root.startNextRequest)
      return
    }

    // An optional request that failed is simply absent: the provider may
    // still be able to read what it did get (the FFXIV login service is the
    // case this exists for). A required one fails the provider.
    //
    // A timeout is no different from any other failure here. The optional
    // request did not answer -- it answered too late, or not at all -- and
    // either way the provider reads on without it. Only a *required* request
    // that fails takes the provider down with it.
    if (request.optional === true) {
      root.activeRequestIndex++
      Qt.callLater(root.startNextRequest)
      return
    }

    root.failProvider()
  }

  // The provider's requests are all in. Read them.
  function finalizeProvider() {
    var provider = root.activeProvider
    if (!provider) {
      root.clearActive()
      return
    }

    var result = null
    try {
      result = provider.parse(root.activePayloads)
    } catch (e) {
      // A parser that throws is a parser that cannot be trusted with this
      // body. Treated exactly like a body it refused.
      result = null
    }

    if (!result) {
      root.failProvider()
      return
    }

    // The maintenance model runs on the parsed reading, before anything is
    // published or announced.
    //
    // It answers one question: is a down fleet being worked on, or is it
    // broken? A provider that publishes a maintenance routine answers it
    // from the clock (and, for ESO, from the site's own message); one that
    // does not is left exactly as it was parsed.
    //
    // It is applied *after* the parse so the parse itself stays pure: the
    // parsers are pure functions over a payload, and the clock belongs to
    // the layer that has one.
    //
    // A failure here is treated like a failed parse: a reading that cannot
    // be believed is not a partial reading.
    try {
      result = Maintenance.applyMaintenance(result, provider, Date.now() / 1000)
    } catch (e) {
      result = null
    }

    if (!result) {
      root.failProvider()
      return
    }

    var state = root.stateFor(provider.id) || root.blankState(provider.id)
    var previousStatus = state.beforeStatus
    var wasEverReported = state.everReported

    root.updateState(provider.id, {
      result: result,
      failures: 0,
      failed: false,
      overdue: false,
      hasReading: true,
      lastGoodAt: Date.now() / 1000,
    })

    // The notifications are decided from the snapshot taken before the poll
    // started, and before `everReported` is overwritten -- so the "was it
    // down?" question is asked about the past and not about the answer.
    //
    // A recovery needs a previous non-green verdict *and* a green one now:
    // without the second half, every successful poll during an ongoing outage
    // would announce a recovery that has not happened, once per poll.
    //
    // Only a watched provider announces. A provider the user switched off is
    // not polled at all, so a reading of it can only be a leftover -- and an
    // announcement about a game nobody is watching is noise, not information.
    var watched = root.isWatched(provider.id)
    if (watched && wasEverReported && previousStatus === "green" && result.status !== "green") {
      if (root.notifyOutageEnabled()) root.announceOutage(provider, result)
    } else if (watched && wasEverReported && previousStatus !== "" && previousStatus !== "green"
      && result.status === "green") {
      if (root.notifyRecoveryEnabled()) root.announceRecovery(provider, result)
    }

    root.updateState(provider.id, { everReported: true, beforeStatus: "" })

    // The legacy ESO rows, for the 1.4.x panel. Kept apart from the
    // normalized result on purpose: the rows carry the raw payload key,
    // which the normalized reading deliberately does not.
    if (provider.id === "eso") {
      var rows = null
      try {
        rows = EsoModule.parseEsoRows(root.activePayloads.refresh)
      } catch (e) {
        rows = null
      }
      if (rows) root.serverList = rows
    }

    root.clearActive()
    root.recomputeAggregate()
    // Continue with the next due provider without waiting for the next tick.
    Qt.callLater(root.maybePoll)
  }

  // The provider's poll failed: no reading, and the backoff starts counting.
  function failProvider() {
    var provider = root.activeProvider
    if (provider) {
      var state = root.stateFor(provider.id) || root.blankState(provider.id)
      // The last reading and its timestamp are kept: the bar shows the last
      // known status rather than nothing, and the failure flag is what tells
      // the UI that it is no longer fresh.
      root.updateState(provider.id, {
        failures: state.failures + 1,
        failed: true,
        overdue: false,
      })
    }

    root.clearActive()
    root.recomputeAggregate()
    Qt.callLater(root.maybePoll)
  }

  function clearActive() {
    root.activeProviderId = ""
    root.activeProvider = null
    root.activeRequests = []
    root.activeRequestIndex = 0
    root.activePayloads = ({})
    root.requestInFlight = false
    root.requestSettled = false
    root.requestTimedOut = false
    root.streamDone = false
    root.exitDone = false
    root.requestStartedAt = 0
  }

  // Clear the overdue flags of the watched providers. Used while paused.
  function clearOverdue() {
    var watched = root.watchedSet()
    var states = root.providerStates ? root.providerStates : {}
    var changed = false
    for (var i = 0; i < root.providers.length; i++) {
      var id = root.providers[i].id
      var state = states[id]
      if (!state || !state.overdue) continue
      if (watched[id] !== true) continue
      root.updateState(id, { overdue: false })
      changed = true
    }
    return changed
  }

  // -------------------------------------------------------------------------
  // Notifications
  // -------------------------------------------------------------------------

  // The wording for one problem row.
  //
  // The hint comes first, because it is the more specific word: a row that
  // is down during the game's maintenance window is "likely scheduled
  // maintenance", and one that is down outside it is a "potentially
  // unscheduled outage". Both are hedges on purpose -- the routine is
  // evidence, not proof, and the wording says so.
  //
  // A row with no hint falls back to its state, which is what the service
  // said about it.
  function problemStateText(state, hint) {
    if (hint === "scheduled") return "likely scheduled maintenance"
    if (hint === "unscheduled") return "potentially unscheduled outage"
    if (state === "offline") return "offline"
    if (state === "issues") return "ongoing issues"
    if (state === "maintenance") return "maintenance"
    return "unknown"
  }

  // The body of an outage notification.
  //
  // Kept apart from the notification itself so the wording can be read
  // without sending anything: it is the one part of the service that talks to
  // the user in prose.
  function outageBodyFor(result) {
    var body = result.onlineCount + " of " + result.totalCount + " servers online"
    var problems = result.problems || []
    if (problems.length === 1) {
      body += " - " + problems[0].label + " " + root.problemStateText(problems[0].state, problems[0].hint)
    } else if (problems.length > 1) {
      body += " - " + problems.length + " problems"
    }
    return body
  }

  // The body of a recovery notification. The wording is the 1.4.x one, so the
  // message a user already knows is unchanged.
  function recoveryBodyFor(result) {
    return "All " + result.totalCount + " servers are back online."
  }

  function announceOutage(provider, result) {
    root.notify(provider.shortName + " Server Status", root.outageBodyFor(result))
  }

  function announceRecovery(provider, result) {
    root.notify(provider.shortName + " Server Status", root.recoveryBodyFor(result))
  }

  function notify(title, body) {
    Quickshell.execDetached(["omarchy-notification-send", "-g", "󰒋", title, body])
  }

  // -------------------------------------------------------------------------
  // Settings and lifecycle
  // -------------------------------------------------------------------------

  onSettingsChanged: {
    if (!root._initialized) return

    var key = root.watchedKey()
    if (key === root._watchedKey) {
      // The watch list did not change. Nothing to restart: the intervals and
      // the notification switches are read on every poll.
      return
    }

    var previous = {}
    if (root._watchedKey.length > 0) {
      var parts = root._watchedKey.split(",")
      for (var i = 0; i < parts.length; i++) previous[parts[i]] = true
    }
    root._watchedKey = key

    var watched = root.watchedSet()
    var states = root.providerStates ? root.providerStates : {}

    for (var p = 0; p < root.providers.length; p++) {
      var id = root.providers[p].id
      var state = states[id]
      if (!state) continue

      if (watched[id] === true) {
        // Newly watched: the reading may be stale, so a fresh poll is forced
        // immediately. The old reading is kept until the new one lands, so
        // the bar does not blink empty.
        if (previous[id] !== true) {
          root.updateState(id, {
            lastPollAt: 0,
            failures: 0,
            failed: false,
            overdue: false,
          })
        }
      } else {
        // No longer watched: it is not polled, so it cannot be overdue.
        root.updateState(id, { overdue: false })

        // The legacy ESO rows belong to the ESO panel, which only exists
        // while ESO is watched. Leaving them behind would have the panel
        // listing servers that nothing is keeping fresh.
        if (id === "eso") root.serverList = []
      }
    }

    root.recomputeAggregate()
    Qt.callLater(root.maybePoll)
  }

  onPausedChanged: {
    // Resuming forces a fetch instead of waiting out the interval that was
    // left over, so the panel never presents pre-pause data as current.
    if (!paused) root.forceImmediatePoll()
  }

  // The compatibility force: an external caller setting lastPollAt to 0 asks
  // for an immediate refresh. The service's own writes are ignored, because
  // the service stamps this from its own clock.
  //
  // This relies on the signal actually firing, which means the property must
  // not already be 0 when the caller writes 0. The service keeps it at the
  // last poll's timestamp for exactly that reason (see beginProvider), so
  // every external 0 is a real change.
  onLastPollAtChanged: {
    if (lastPollAt !== 0) return
    root.forceImmediatePoll()
  }

  // Reset every provider so the next poll cycle starts right away.
  function forceImmediatePoll() {
    var states = root.providerStates ? root.providerStates : {}
    for (var i = 0; i < root.providers.length; i++) {
      var id = root.providers[i].id
      var state = states[id]
      if (!state) continue
      root.updateState(id, { lastPollAt: 0, overdue: false })
    }
    root.recomputeAggregate()
    Qt.callLater(root.maybePoll)
  }

  // -------------------------------------------------------------------------
  // The process
  // -------------------------------------------------------------------------

  Process {
    id: fetch
    running: false
    // --max-time bounds how long a request may run; --max-filesize bounds how
    // many bytes the collector can be made to buffer, which the timeout does
    // not. Both are needed: a hostile or compromised endpoint can deliver far
    // more than memory in well under ten seconds, and because it sends no
    // Content-Length a size check after collection would already be too late
    // -- the shell would have died holding it.
    //
    // curl aborts the transfer once the running total *reaches* the threshold,
    // which is not the same as a per-chunk ceiling and is why the total cannot
    // overshoot. It exits 63, which lands in settleRequest(false) and backs
    // off like any other transport failure.
    //
    // The floor, which this option's protection depends on: before curl 8.4.0
    // it has no effect at all on a response whose size is not known before the
    // download starts, and a body with no Content-Length is exactly what these
    // endpoints send. The per-provider maxBodyChars check in the provider's
    // parse() is the backstop for that case: the body is refused before it is
    // parsed, so the parse is bounded even where the collector's buffer was
    // not.
    command: root.fetchCommand
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: {
        root.onStreamFinished(text)
      }
    }
    onExited: function(exitCode) {
      root.onProcessExited(exitCode)
    }
  }

  // The stdout of the request finished.
  //
  // The request must still be the one in flight: a collector that reports for
  // a request that was already settled (by the watchdog, or by an earlier
  // request) is dropped rather than allowed to overwrite the state of the
  // current one.
  function onStreamFinished(text) {
    if (root.requestSettled) return
    if (!root.requestInFlight) return
    root.streamText = text
    root.streamDone = true
    root.maybeSettleRequest()
  }

  // The process exited.
  function onProcessExited(exitCode) {
    // The process is idle now: whatever else happens, the next request may
    // start.
    root.processBusy = false
    if (root.requestSettled) return
    if (!root.requestInFlight) return
    root.exitCode = exitCode
    root.exitDone = true

    // A nonzero exit is a failure on its own, and is settled straight away:
    // curl failed, so whatever body may have arrived is not a success.
    //
    // A zero exit says only that curl finished. The body may still be in the
    // collector, and with waitForEnd it arrives with the process's end -- but
    // the two signals race, so a zero exit waits for the stream rather than
    // assuming one is coming. The watchdog is what bounds that wait: a
    // process that exits zero and never hands over a body is failed by the
    // same timeout that fails a process that never exits.
    if (exitCode !== 0) {
      root.settleRequest(false)
      return
    }

    root.maybeSettleRequest()
  }

  // A request settles only once both signals have arrived: the exit code
  // alone cannot say whether a body was collected, and the stream alone
  // cannot say whether curl succeeded.
  function maybeSettleRequest() {
    if (root.requestSettled) return
    if (!root.streamDone || !root.exitDone) return
    root.settleRequest(root.exitCode === 0)
  }

  // Short cadence so a state change shows up promptly; the real request
  // interval is enforced by maybePoll(), which re-arms on each tick.
  Timer {
    id: pollTimer
    interval: 2000
    repeat: true
    running: true
    triggeredOnStart: true
    onTriggered: root.maybePoll()
  }

  Component.onCompleted: {
    root.initProviderStates()
    root._watchedKey = root.watchedKey()
    root._initialized = true
    root.recomputeAggregate()
    // The first poll starts promptly rather than waiting for the next tick.
    Qt.callLater(root.maybePoll)
  }
}
