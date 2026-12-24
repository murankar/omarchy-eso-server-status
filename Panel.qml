import QtQuick
import QtQuick.Controls
import Quickshell
import Quickshell.Io
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Theme.js" as Theme
import "providers/Registry.mjs" as Registry

// The popout panel for the Game Server Status plugin.
//
// This panel is pure view: it performs no I/O and never contacts the network.
// All state arrives by injection from the bar widget, which reads it from the
// single shared service. That keeps the request count independent of how many
// panels are open.
//
// Three tabs:
//
//   Servers  a problems-only monitor: the games being watched, and under each
//            of them only the servers that are currently reporting something.
//   Games    the selector: which games are watched at all.
//   Settings the poll controls.
//
// The colours are resolved from the active theme by measured hue for the same
// reason the bar glyph is: several stock themes ship a mismapped `green`.
Panel {
  id: root

  // Injected by the bar widget.
  property var anchorItem: null
  property var hostWidget: null
  property var service: null

  readonly property var barIdentity: hostWidget || root

  // barForeground is the BAR's own text colour: it is chosen for contrast
  // against the wallpaper, so on a light wallpaper it is dark. The popup draws
  // on a dark panel background, so dark-on-dark text would be invisible. The
  // panel therefore uses the popup/theme foreground instead.
  readonly property color contentForeground: bar ? bar.foreground : Commons.Color.foreground

  // This plugin's own directory, taken from where this file lives rather than
  // from an injected path: the bar injects no manifest object, and `qs.module`
  // is not a value here, so both leave the version line reading "undefined".
  // Qt.resolvedUrl is relative to this file, so it resolves to the plugin
  // directory wherever the plugin is installed.
  readonly property string pluginDir: decodeURIComponent(
    String(Qt.resolvedUrl(".")).replace(/^file:\/\//, "").replace(/\/$/, ""))
  readonly property string manifestPath: pluginDir + "/manifest.json"

  // The plugin's own version, read from its manifest. This lives on the root
  // rather than on a tab column because the version line reads root.version:
  // a property declared inside a column is not on the root, and reading it
  // there yields undefined.
  FileView {
    id: manifestFile
    path: root.manifestPath
    watchChanges: false
    printErrors: false
  }
  readonly property string version: manifestFile.text()
    ? (() => { try { var m = JSON.parse(manifestFile.text()); return (m && m.version) || "unknown"; } catch(_) { return "unknown"; } })()
    : "unknown"

  // So `omarchy shell summon|hide|toggle murankar.eso-server-status` reaches this
  // panel. Ui/Panel.qml gates its IpcHandler on this being non-empty, and every
  // stock bar-widget panel sets it, so without it the plugin is the only one on
  // the bar that cannot be summoned from a hotkey or script.
  ipcTarget: "murankar.eso-server-status"

  // -------------------------------------------------------------------------
  // Providers
  // -------------------------------------------------------------------------

  // The registry's providers, in registry order. The service owns the same
  // list; the registry is the fallback for the moment before the service has
  // been injected (or when it is absent entirely, e.g. in a preview).
  readonly property var providers: (service && service.providers)
    ? service.providers
    : Registry.providers

  // The per-provider state map, read straight off the service.
  //
  // Read as `service.providerStates[id]` and never through a helper: a
  // function call is not a binding dependency, so a binding that went
  // through such a helper would never re-evaluate when the map changes.
  readonly property var providerStates: (service && service.providerStates)
    ? service.providerStates
    : ({})
  readonly property var states: root.providerStates

  // The watched game ids, as provider ids.
  //
  // Duck-typed, never Array.isArray(). The list crosses a JS realm boundary
  // on its way in from the shell, and isArray answers false for a real array.
  // A string is explicitly malformed rather than duck-typed: it has a numeric
  // length, so the duck-typed read would treat "eso" as the three characters
  // "e", "s" and "o" and watch nothing at all.
  readonly property var watchedIds: {
    var raw = (service && service.settings && service.settings.watchedGames !== undefined)
      ? service.settings.watchedGames
      : (root.settings ? root.settings.watchedGames : undefined)
    if (raw === undefined || raw === null) return ["eso"]
    if (typeof raw === "string") return ["eso"]
    if (typeof raw.length !== "number") return ["eso"]

    var wanted = Object.create(null)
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

  readonly property var watchedSet: {
    var set = Object.create(null)
    var list = root.watchedIds
    for (var i = 0; i < list.length; i++) set[list[i]] = true
    return set
  }

  function isWatched(id) {
    return root.watchedSet[String(id === undefined || id === null ? "" : id)] === true
  }

  // The watched ids as they are stored, read from the service's copy when
  // there is one. The service copy is authoritative for the same reason
  // setSetting seeds from it: this panel's own copy can be a write behind,
  // and toggling off a stale list would put a game back on that another
  // panel had just switched off.
  function storedWatchedIds() {
    var raw = (service && service.settings) ? service.settings.watchedGames : undefined
    if (raw === undefined || raw === null) raw = root.settings ? root.settings.watchedGames : undefined
    if (raw === undefined || raw === null) return ["eso"]
    if (typeof raw === "string") return ["eso"]
    if (typeof raw.length !== "number") return ["eso"]
    var ids = []
    for (var i = 0; i < raw.length; i++) ids.push(String(raw[i]))
    return ids
  }

  // Turn a game on or off.
  //
  // Copy before editing. The stored array is the same object the service
  // holds and, in a binding, the one QML compares references on -- splicing
  // it in place would rewrite the stored value and never notify anything.
  function toggleWatched(id) {
    var key = String(id)
    var list = root.storedWatchedIds()
    var index = -1
    for (var i = 0; i < list.length; i++) {
      if (list[i] === key) { index = i; break }
    }
    if (index === -1) list.push(key)
    else list.splice(index, 1)

    // Registry order, so the stored list reads in the order the panel shows.
    var wanted = Object.create(null)
    for (var w = 0; w < list.length; w++) wanted[list[w]] = true
    var ordered = []
    for (var p = 0; p < root.providers.length; p++) {
      if (wanted[root.providers[p].id] === true) ordered.push(root.providers[p].id)
    }
    root.setSetting("watchedGames", ordered)
  }

  readonly property int onlineCount: service ? service.onlineCount : -1
  readonly property int totalCount: service ? service.totalCount : 0
  readonly property bool stale: service ? service.stale : false
  readonly property bool hasReading: service ? service.hasReading : false
  // The service owns the real switch, so the toggle reflects what actually
  // gates the polls rather than just what is in the settings object.
  readonly property bool paused: service ? service.paused : root.boolSetting("paused", false)

  // -------------------------------------------------------------------------
  // Tabs
  // -------------------------------------------------------------------------

  // All three tabs, always defined. Whether the Games tab is *shown* is a
  // separate question, answered by visibleTabs below.
  readonly property var allTabs: [
    { key: "servers", label: "Servers" },
    { key: "games", label: "Games" },
    { key: "settings", label: "Settings" },
  ]

  // The tabs actually drawn.
  //
  // The Games tab is the selector, and a selector for one choice is noise: a
  // user who watches exactly one game has nothing to choose. When they ask
  // for that -- and exactly one game is watched -- the tab is dropped.
  //
  // Exactly one, and not "at most one": with nothing watched the Games tab
  // is the only way to turn a game on, and the empty state points at it
  // ("Enable a game in the Games tab."). Hiding it there would point the
  // user at a tab that is not there.
  readonly property var visibleTabs: {
    var out = []
    var hideSingle = root.boolSetting("hideGamesTabWhenSingle", false)
    var single = root.watchedIds.length === 1
    for (var i = 0; i < root.allTabs.length; i++) {
      var tab = root.allTabs[i]
      if (tab.key === "games" && hideSingle && single) continue
      out.push(tab)
    }
    return out
  }

  // The selected tab, by key rather than by index: the Games tab can come
  // and go, and an index would silently mean a different tab after that.
  property string activeTab: "servers"

  // A tab that is no longer shown cannot stay selected.
  onVisibleTabsChanged: {
    if (!root.tabVisible(root.activeTab)) root.activeTab = "servers"
  }

  function tabVisible(key) {
    var list = root.visibleTabs
    for (var i = 0; i < list.length; i++) {
      if (list[i].key === key) return true
    }
    return false
  }

  // -------------------------------------------------------------------------
  // Settings helpers
  // -------------------------------------------------------------------------

  function intSetting(name, fallback) {
    var raw = root.settings ? root.settings[name] : undefined
    if (raw === undefined || raw === null) return fallback
    var n = Number(raw)
    return isFinite(n) ? Math.round(n) : fallback
  }

  function boolSetting(name, fallback) {
    var raw = root.settings ? root.settings[name] : undefined
    return (raw === undefined || raw === null) ? fallback : !!raw
  }

  // Push into the service as well as persisting, so a new interval takes effect
  // on the next poll instead of waiting for the shell.json write to come back
  // through the bar. The service re-reads its intervals on every poll, so no
  // restart is needed.
  //
  // The write is seeded from the service's settings rather than this panel's
  // own copy. More than one panel instance can be alive at once -- the bar
  // keeps a hidden one loaded next to the one in the popout -- and only the
  // service is updated by every write. Seeding from a stale instance would hand
  // a later edit back an older entry and quietly drop an earlier one.
  // Overrides the base implementation, which passes the panel itself to the bar.
  // Ui/Panel.qml:32-35 calls bar.switchPanelFrom(root, ...), and the bar resolves
  // its slot by slot.activeItem === owner -- where the owner is the bar widget,
  // not this panel. Passing barIdentity is what makes the panel-switch keys find
  // their slot. Every stock nested panel does this the same way
  // (clock/Panel.qml:113-117, weather/Panel.qml:59-63); without it the keys
  // silently do nothing.
  function switchPanel(direction) {
    if (root.bar && typeof root.bar.switchPanelFrom === "function")
      return root.bar.switchPanelFrom(root.barIdentity, direction)
    return false
  }

  function setSetting(key, value) {
    var base = root.service && root.service.settings ? root.service.settings : root.settings
    // Nothing to do when the value already is the value we would write. This is
    // not only about the coalescing below: setSetting is also reached from
    // handlers that can fire without a user having changed anything, and a
    // redundant write is a redundant read/clone/write of shell.json plus a
    // settings reassignment on both the panel and the service.
    if (base && Object.prototype.hasOwnProperty.call(base, key)
      && String(base[key]) === String(value)) return
    var entry = { id: root.moduleName }
    if (base) for (var k in base) if (k !== "id") entry[k] = base[k]
    entry[key] = value
    root.settings = entry
    if (root.service) root.service.settings = entry
    if (root.bar && root.bar.shell && typeof root.bar.shell.updateEntryInline === "function")
      root.bar.shell.updateEntryInline(root.moduleName, entry)
  }

  // A NumberField commits per keystroke: Ui/NumberField.qml wires
  // onValueModified straight to its modified() signal, and a SpinBox clamps as
  // its text is parsed. Typing 3600 into a field with from:120 therefore
  // commits 120, 120, 360, 3600 -- and the first two are not the number the
  // user was ever going to choose, they are what the field fell back to while
  // the text was still too short to be in range. Each of those is a full
  // shell.json round trip, and the transient 120 briefly becomes the live poll
  // interval.
  //
  // So a numeric commit is held, not written: one pending value per key, the
  // newest replacing the one before it.
  property var pendingInterval: ({})

  function queueInterval(key, value) {
    var next = {}
    for (var k in root.pendingInterval) next[k] = root.pendingInterval[k]
    next[key] = value
    root.pendingInterval = next
    intervalCommit.restart()
  }

  // Deliberately skipped while a field still has focus. A mid-edit value is not
  // a choice, and the moment the user looks away from the field the real value
  // is written instead -- so "commit on editing finished" falls out of this
  // without having to reach into the SpinBox's internals.
  function flushInterval() {
    if (root.intervalFieldFocused) return
    var pending = root.pendingInterval
    if (!Object.prototype.hasOwnProperty.call(pending, "healthyInterval")
      && !Object.prototype.hasOwnProperty.call(pending, "alertInterval")) return
    root.pendingInterval = ({})
    for (var key in pending) root.setSetting(key, pending[key])
  }

  // Through the NumberField's own `field` alias, so this stays a property of
  // what the stock control exposes rather than of its implementation.
  readonly property bool intervalFieldFocused:
    (!!healthyField.field && healthyField.field.activeFocus)
    || (!!alertField.field && alertField.field.activeFocus)

  // Backstop for a value typed and then abandoned by closing the panel while
  // the field kept focus: closing drops activeFocus, which reaches flushInterval
  // through the handlers below, and this catches anything that slips past.
  onOpenedChanged: if (!root.opened) flushInterval()

  // A settings object arriving from outside -- the bar widget re-injecting on
  // service or bar arrival -- would otherwise re-evaluate the field's `value`
  // binding and snap a half-typed number back to the stored one, discarding the
  // edit. The pending value is written first, so the injection is the later of
  // the two. No recursion: the write empties pendingInterval, and the second
  // pass finds nothing to flush.
  onSettingsChanged: flushInterval()

  // The quiet-period flush. Short enough that stepper clicks -- which change the
  // value without the field taking focus, so nothing else will flush them --
  // land almost immediately, and long enough to swallow a burst of typing.
  Timer {
    id: intervalCommit
    interval: 500
    onTriggered: root.flushInterval()
  }

  // -------------------------------------------------------------------------
  // Problem rows (Servers tab)
  // -------------------------------------------------------------------------

  // The rows the Servers tab shows: one heading per watched game that has
  // problems, then a heading per group, then the problem rows themselves.
  //
  // Built as one flat list rather than nested repeaters so one delegate draws
  // both, and so a group heading cannot end up separated from its rows.
  readonly property var problemRows: {
    var out = []
    var watched = root.watchedSet
    var states = root.states

    for (var p = 0; p < root.providers.length; p++) {
      var provider = root.providers[p]
      if (!provider) continue
      if (watched[provider.id] !== true) continue

      var state = states[provider.id]
      if (!state || !state.result) continue
      var problems = state.result.problems
      if (!problems || typeof problems.length !== "number" || problems.length === 0) continue

      // The game heading. Every problem of this game sits under it.
      out.push({
        kind: "game",
        label: String(provider.name || provider.id),
        providerId: provider.id,
        siteUrl: String(provider.siteUrl || ""),
      })

      // The group headings, in first-seen order; the rows keep the provider's
      // own order within a group.
      var groupOrder = []
      var groups = Object.create(null)
      for (var i = 0; i < problems.length; i++) {
        var problem = problems[i]
        if (!problem) continue
        var group = String(problem.group === undefined || problem.group === null ? "" : problem.group)
        if (!(group in groups)) {
          groups[group] = []
          groupOrder.push(group)
        }
        groups[group].push(problem)
      }

      for (var g = 0; g < groupOrder.length; g++) {
        var groupName = groupOrder[g]
        var rows = groups[groupName]

        // A group whose name is the game's own name would print the same
        // heading twice in a row (WoW's group is "World of Warcraft"). The
        // game's heading already says it, so the group heading is dropped.
        // An empty group gets no heading either: there is nothing to group
        // under, and an empty band above the row would just be noise.
        var duplicate = groupName !== ""
          && (groupName === String(provider.name || "")
            || groupName === String(provider.shortName || "")
            || groupName === String(provider.id || ""))

        if (groupName !== "" && !duplicate) {
          out.push({
            kind: "group",
            label: groupName,
            providerId: provider.id,
            siteUrl: String(provider.siteUrl || ""),
          })
        }

        for (var r = 0; r < rows.length; r++) {
          var entry = rows[r]
          out.push({
            kind: "problem",
            label: String(entry.label === undefined ? "" : entry.label),
            state: String(entry.state === undefined ? "unknown" : entry.state),
            // The hint, when the service attached one. It says why the row
            // is down -- a routine window, or the lack of one -- and it is
            // what the row's own wording is built from.
            hint: String(entry.hint || ""),
            providerId: provider.id,
            siteUrl: String(provider.siteUrl || ""),
          })
        }
      }
    }
    return out
  }

  // -------------------------------------------------------------------------
  // Game rows (Games tab)
  // -------------------------------------------------------------------------

  readonly property var gameRows: {
    var out = []
    for (var i = 0; i < root.providers.length; i++) {
      var provider = root.providers[i]
      if (!provider) continue
      var state = root.states[provider.id]
      out.push({
        id: String(provider.id),
        name: String(provider.name || provider.id),
        shortName: String(provider.shortName || provider.id),
        icon: String(provider.icon || ""),
        siteUrl: String(provider.siteUrl || ""),
        watched: root.watchedSet[provider.id] === true,
        state: state ? state : null,
      })
    }
    return out
  }

  // -------------------------------------------------------------------------
  // Colours
  // -------------------------------------------------------------------------

  FileView {
    id: paletteFile
    path: Commons.Color.home + "/.local/state/omarchy/current/theme/colors.toml"
    watchChanges: true
    printErrors: false
  }

  readonly property var palette: Theme.parsePalette(paletteFile.text())

  readonly property color greenColor: Theme.pick(palette,
    ["green", "bright_green", "color2", "color10", "color42"], "green", "#26a269")
  readonly property color orangeColor: Theme.pick(palette,
    ["orange", "bright_orange", "accent", "yellow", "bright_yellow", "color3", "color11", "color214"], "orange", "#e69138")
  readonly property color redColor: Theme.pick(palette,
    ["red", "bright_red", "color1", "color9", "color88"], "red", "#dc3545")

  readonly property color dimmed: Qt.rgba(contentForeground.r, contentForeground.g, contentForeground.b, 0.45)

  // The colour for a problem row.
  //
  // A server with reported problems reads amber, not red: it is still up.
  //
  // Paused and stale are checked first and are the only cases that claim
  // nothing at all. A coloured dot beside the word "paused" would be a state
  // claim the panel has withdrawn, so the whole row goes neutral. Nothing on
  // screen can then be misread as live.
  function colorForState(state) {
    if (root.paused) return contentForeground
    if (root.stale) return root.dimmed
    if (state === "offline") return root.redColor
    if (state === "issues") return root.orangeColor
    if (state === "maintenance") return root.orangeColor
    return root.dimmed
  }

  // The right-hand text for a problem row. The wording is the service's own:
  // offline, ongoing issues, maintenance, unknown -- and, where the service
  // attached a hint, the more precise "likely scheduled maintenance" or
  // "potentially unscheduled outage".
  //
  // Paused and stale are checked before the state itself, exactly as the
  // colour is. A row that says "offline" while the panel says the polling is
  // paused or the status is unavailable would claim a live reading the panel
  // has withdrawn -- so the row says "paused" or "unknown" instead, and the
  // two always agree.
  //
  // The hint is a guess about *why* a row is down, so it is worded as one.
  // An outage that happens to land outside the game's maintenance window is
  // not thereby proven unscheduled, and the "potentially" says so.
  function textForState(state, hint) {
    if (root.paused) return "paused"
    if (root.stale) return "unknown"
    if (hint === "scheduled") return "likely scheduled maintenance"
    if (hint === "unscheduled") return "potentially unscheduled outage"
    if (state === "offline") return "offline"
    if (state === "issues") return "ongoing issues"
    if (state === "maintenance") return "maintenance"
    return "unknown"
  }

  // The colour for a game's overall state.
  //
  // Neutral whenever the panel cannot make a live claim: not watched, no
  // reading yet, stale, failed or paused. A green dot next to "not monitored"
  // would be a claim about something that is not being looked at.
  function colorForGame(game) {
    if (!game) return root.dimmed
    if (!game.watched) return root.dimmed
    if (root.paused) return contentForeground
    var state = game.state
    if (!state || !state.result) return root.dimmed
    if (state.failed || state.overdue) return root.dimmed
    var status = state.result.status
    if (status === "green") return root.greenColor
    if (status === "red") return root.redColor
    if (status === "orange") return root.orangeColor
    return root.dimmed
  }

  // The one-line state of a game.
  function gameStateText(game) {
    if (!game) return ""
    if (!game.watched) return "Not monitored"
    if (root.paused) return "Polling paused"

    var state = game.state
    if (!state || !state.result) {
      if (state && state.failed) return "Could not reach status feed"
      return "Waiting for first update"
    }
    if (state.failed || state.overdue) return "Status unavailable"

    var result = state.result
    var total = Number(result.totalCount) || 0
    var online = Number(result.onlineCount) || 0
    var serverWord = total === 1 ? "server" : "servers"

    if (result.status === "green") return "All " + total + " " + serverWord + " online"

    // A fleet that is wholly down inside its maintenance window is being
    // worked on, not broken. That is worth its own line: the count would
    // otherwise say "0 of 85 servers online" and read like an outage.
    //
    // The condition is deliberately narrow -- every problem of the game must
    // be a maintenance (or carry a scheduled hint). One stray offline row
    // among the rest means something is wrong with that one, and the count
    // says so.
    if (root.allMaintenance(result)) return "Likely scheduled maintenance"

    if (result.status === "red") return "All " + total + " " + serverWord + " offline"
    return online + " of " + total + " " + serverWord + " online"
  }

  // Are all of a game's problems the game's own maintenance window?
  //
  // A problem that says "maintenance" or carries a scheduled hint counts;
  // anything else does not. A game with no problems at all does not count
  // either -- there is nothing being worked on.
  function allMaintenance(result) {
    if (!result || typeof result !== "object") return false
    var problems = result.problems
    if (!problems || typeof problems.length !== "number" || problems.length === 0) return false

    for (var i = 0; i < problems.length; i++) {
      var problem = problems[i]
      if (!problem || typeof problem !== "object") return false
      var state = String(problem.state === undefined ? "" : problem.state)
      var hint = String(problem.hint === undefined ? "" : problem.hint)
      if (state === "maintenance") continue
      if (hint === "scheduled") continue
      return false
    }
    return true
  }

  // The panel never claims a freshness it does not have. A failed poll and a
  // paused poll both mean the counts below are last-known rather than current,
  // so both are said out loud instead of being shown as a live reading.
  function subtitle() {
    if (root.watchedIds.length === 0) return "No games monitored"
    if (root.paused) {
      if (root.onlineCount < 0) return "Polling paused"
      return "Polling paused - " + root.onlineCount + " of " + root.totalCount + " servers online"
    }
    if (root.onlineCount < 0) {
      if (root.stale) return "Status unavailable"
      return "Waiting for first update"
    }
    if (root.stale) return "Status unavailable - last known: "
      + root.onlineCount + " of " + root.totalCount + " servers online"
    return root.onlineCount + " of " + root.totalCount + " servers online"
  }

  // What the Servers tab says when there is no problem to show.
  //
  // Every branch refuses to claim more than it knows. A failed poll is never
  // reported as "all online", and a paused panel says so rather than showing
  // the last known reading as if it were current.
  //
  // "All monitored servers online" is only said when EVERY watched game has
  // landed a reading. One green game next to another that has not reported
  // yet is not "all online" -- the second game is simply unknown, and the
  // panel does not know what it would have said.
  function emptyServersText() {
    if (root.watchedIds.length === 0) return "No games monitored"
    if (root.paused) return "Polling paused"

    // A watched game with no reading yet. The panel cannot say anything
    // about it, so it cannot say everything is fine.
    var states = root.states
    for (var i = 0; i < root.watchedIds.length; i++) {
      var state = states[root.watchedIds[i]]
      if (!state || !state.hasReading || !state.result) {
        // A stale panel with no reading has no last known reading to report
        // either, so it says so rather than inventing one.
        if (root.stale) return "Status unavailable"
        return "Waiting for first update"
      }
    }

    // Every watched game has a reading and none of them has a problem, so
    // the last known reading was all online. When the panel is stale, that
    // reading is last known rather than current, and says so.
    if (root.stale) return "Status unavailable - last known reading was all online"
    return "All monitored servers online"
  }

  // The hint under the "no games monitored" message.
  function emptyServersHint() {
    if (root.watchedIds.length === 0) return "Enable a game in the Games tab."
    return ""
  }

  KeyboardPanel {
    id: panel
    anchorItem: root.anchorItem
    owner: root.barIdentity
    bar: root.bar
    open: root.opened
    centerOnBar: false
    focusTarget: keyCatcher
    contentWidth: panel.fittedContentWidth(Style.space(300))
    contentHeight: panel.fittedContentHeight(body.implicitHeight)

    PanelKeyCatcher {
      id: keyCatcher
      anchors.fill: parent
      onCloseRequested: root.close()
    }

    Column {
      id: body
      // Track the card's inset content area rather than the raw card width.
      // contentHolder is already inset by the popup padding and the border, so
      // using panel.contentWidth here overflows to the right and lets the
      // border cut through the text.
      width: parent.width
      spacing: Style.space(10)

      // Header
      Column {
        width: parent.width
        spacing: Style.space(2)

        Text {
          text: "Game Server Status"
          textFormat: Text.PlainText
          color: contentForeground
          font.family: Style.fontFamily
          font.pixelSize: Style.font.title
          font.weight: Font.DemiBold
        }

        Text {
          text: root.subtitle()
          textFormat: Text.PlainText
          // Accent when the count is a real reading, dimmed when it is not:
          // a stale or paused fleet has no count worth drawing attention to,
          // and tinting "status unavailable" would dress a failure up as a
          // result.
          color: (root.stale || root.paused || root.onlineCount < 0)
            ? Qt.rgba(contentForeground.r, contentForeground.g, contentForeground.b, 0.65)
            : Commons.Color.accent
          font.family: Style.fontFamily
          font.pixelSize: Style.font.caption
        }
      }

      PanelSeparator {
        width: parent.width
        foreground: contentForeground
      }

      // Tab pills, built the same way as the network panel's DNS provider row
      // so the two panels read as the same kind of control: equal-width cells,
      // outlined, with the current one filled.
      Row {
        id: tabRow
        width: parent.width
        spacing: Style.space(6)

        readonly property int count: root.visibleTabs.length
        readonly property real cellWidth: count > 0
          ? (width - spacing * (count - 1)) / count
          : width

        Repeater {
          model: root.visibleTabs

          delegate: Button {
            required property var modelData
            required property int index

            text: modelData.label
            width: tabRow.cellWidth
            active: root.activeTab === modelData.key
            bordered: true
            foreground: contentForeground
            fontFamily: Style.fontFamily
            fontSize: Style.font.bodySmall
            horizontalPadding: Style.spacing.controlPaddingX
            verticalPadding: Style.spacing.controlPaddingY + Style.space(2)
            onClicked: root.activeTab = modelData.key
          }
        }
      }

      PanelSeparator {
        width: parent.width
        foreground: contentForeground
      }

      // The scrollable body of the active tab.
      //
      // A fleet can report far more problems than fit on a screen -- FFXIV has
      // 85 worlds -- so the content area is capped and scrolls, while the
      // header, the tab row and the version footer stay put. The cap is the
      // same one the stock panels use, so the card never grows past the
      // screen.
      Flickable {
        id: tabScroll
        width: parent.width
        height: Math.min(contentHeight, Style.space(560))
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        interactive: contentHeight > height

        // A Flickable takes its content height from the content item's
        // *height*, not from its implicitHeight, and a Column has no height
        // of its own. So the height is bound to the implicit height here;
        // without it the content would measure as zero tall and the tab
        // would render empty.
        contentHeight: tabContent.implicitHeight

        ScrollBar.vertical: ScrollBar { policy: ScrollBar.AsNeeded }

        Column {
          id: tabContent
          width: tabScroll.width
          height: tabContent.implicitHeight
          spacing: Style.space(10)

          // ---- Servers tab ----
          Column {
            id: serversTab
            width: parent.width
            spacing: Style.space(4)
            visible: root.activeTab === "servers"

            // A problems-only monitor: the games being watched, and under each
            // of them only the servers that are currently reporting something.
            //
            // The trailing text is the row's own state, so the row owns the
            // click and opens the provider's site. No switch: 2.0 watches
            // whole games rather than individual servers.
            Repeater {
              model: root.problemRows

              delegate: Rectangle {
                id: problemRow
                required property var modelData
                required property int index

                readonly property bool isHeading: modelData.kind !== "problem"

                width: serversTab.width
                // A heading is a label for the rows under it, so it is shorter
                // than a row and the column's own spacing gives it the air.
                height: problemRow.isHeading ? Style.space(16) : Style.space(30)
                radius: Style.cornerRadius
                color: !problemRow.isHeading && rowHover.hovered
                  ? Style.hoverFillFor(contentForeground, Commons.Color.accent)
                  : "transparent"

                // Only a problem row is clickable: a heading has nothing
                // behind it to open, and swallowing the click would silently
                // do nothing.
                HoverHandler {
                  id: rowHover
                  enabled: !problemRow.isHeading
                }

                TapHandler {
                  enabled: !problemRow.isHeading
                  onTapped: {
                    // The site url comes from the plugin's own registry, not
                    // from the network, so it is a fixed https url.
                    if (modelData.siteUrl) {
                      Quickshell.execDetached(["omarchy-launch-browser", modelData.siteUrl])
                    }
                    root.close()
                  }
                }

                // The heading: the game name (or the group name), plus a
                // hairline to separate it from the group above. Sits flush
                // left so it lines up with the row names rather than with the
                // dots.
                Text {
                  anchors.left: parent.left
                  anchors.leftMargin: Style.space(2)
                  anchors.right: parent.right
                  anchors.bottom: parent.bottom
                  anchors.bottomMargin: Style.space(1)
                  visible: problemRow.isHeading
                  // Plain text, never rich: a heading is a name taken
                  // straight from the payload, and Qt's default (AutoText)
                  // would let the endpoint hand us markup. A <img src="...">
                  // in a name is not inert -- Qt's rich-text loader fetches
                  // it, which is an outbound request to a host of the
                  // endpoint's choosing, once per poll. This is the line that
                  // actually holds.
                  textFormat: Text.PlainText
                  text: modelData.label
                  elide: Text.ElideRight
                  // The theme's accent, not the status colour: a heading is
                  // structure, not a verdict, and a green heading next to a
                  // green "online" row would read as a server that is up.
                  color: Commons.Color.accent
                  font.family: Style.fontFamily
                  font.pixelSize: Style.font.caption
                  font.weight: Font.DemiBold
                  font.capitalization: Font.AllUppercase
                  font.letterSpacing: 0.6
                }

                Rectangle {
                  visible: !problemRow.isHeading
                  width: Style.space(8)
                  height: Style.space(8)
                  radius: width / 2
                  anchors.left: parent.left
                  anchors.leftMargin: Style.space(2)
                  anchors.verticalCenter: parent.verticalCenter
                  color: root.colorForState(modelData.state)
                }

                // Right-aligned state text. The label is bounded by the status
                // rather than the row edge, so the two cannot overlap when
                // the label is the longer of the pair ("ongoing issues").
                Text {
                  visible: !problemRow.isHeading
                  anchors.left: parent.left
                  anchors.leftMargin: Style.space(14)
                  anchors.right: stateText.left
                  anchors.rightMargin: Style.space(10)
                  anchors.verticalCenter: parent.verticalCenter
                  // The display name from the payload. Plain text for the
                  // same reason as the heading above: this is the label a
                  // hostile endpoint controls most directly.
                  textFormat: Text.PlainText
                  text: modelData.label
                  elide: Text.ElideRight
                  color: contentForeground
                  font.family: Style.fontFamily
                  font.pixelSize: Style.font.body
                }

                Text {
                  id: stateText
                  visible: !problemRow.isHeading
                  anchors.right: parent.right
                  anchors.rightMargin: Style.space(2)
                  anchors.verticalCenter: parent.verticalCenter
                  textFormat: Text.PlainText
                  // Qualified through the delegate's own id, so the binding
                  // knows where the data comes from and re-evaluates when the
                  // row's hint changes.
                  text: root.textForState(problemRow.modelData.state, problemRow.modelData.hint)
                  color: root.colorForState(modelData.state)
                  font.family: Style.fontFamily
                  font.pixelSize: Style.font.caption
                }
              }
            }

            // Nothing to report. The message says which of the several
            // reasons applies, so an empty panel is never mistaken for a
            // quiet one.
            Column {
              width: parent.width
              spacing: Style.space(4)
              visible: root.problemRows.length === 0

              Text {
                width: parent.width
                textFormat: Text.PlainText
                text: root.emptyServersText()
                color: contentForeground
                font.family: Style.fontFamily
                font.pixelSize: Style.font.body
                wrapMode: Text.WordWrap
              }

              Text {
                width: parent.width
                visible: root.emptyServersHint() !== ""
                textFormat: Text.PlainText
                text: root.emptyServersHint()
                color: root.dimmed
                font.family: Style.fontFamily
                font.pixelSize: Style.font.caption
                wrapMode: Text.WordWrap
              }
            }
          }

          // ---- Games tab ----
          Column {
            id: gamesTab
            width: parent.width
            spacing: Style.space(4)
            visible: root.activeTab === "games"

            // One row per game in the registry. The whole row toggles the
            // game on or off, and the trailing switch only reports the
            // value: one input, one place that flips a game.
            Repeater {
              model: root.gameRows

              delegate: Rectangle {
                id: gameRow
                required property var modelData
                required property int index

                width: gamesTab.width
                // Two lines of text, so the row is taller than a problem
                // row.
                height: Style.space(44)
                radius: Style.cornerRadius
                color: gameHover.hovered
                  ? Style.hoverFillFor(contentForeground, Commons.Color.accent)
                  : "transparent"

                HoverHandler {
                  id: gameHover
                }

                TapHandler {
                  onTapped: root.toggleWatched(gameRow.modelData.id)
                }

                Rectangle {
                  id: gameDot
                  width: Style.space(8)
                  height: Style.space(8)
                  radius: width / 2
                  anchors.left: parent.left
                  anchors.leftMargin: Style.space(2)
                  anchors.verticalCenter: parent.verticalCenter
                  color: root.colorForGame(gameRow.modelData)
                }

                Column {
                  anchors.left: gameDot.right
                  anchors.leftMargin: Style.space(10)
                  anchors.right: gameSwitch.left
                  anchors.rightMargin: Style.space(10)
                  anchors.verticalCenter: parent.verticalCenter
                  spacing: Style.space(2)

                  Text {
                    width: parent.width
                    textFormat: Text.PlainText
                    text: gameRow.modelData.name
                    elide: Text.ElideRight
                    color: gameRow.modelData.watched ? contentForeground : root.dimmed
                    font.family: Style.fontFamily
                    font.pixelSize: Style.font.body
                    font.weight: Font.DemiBold
                  }

                  Text {
                    width: parent.width
                    textFormat: Text.PlainText
                    text: root.gameStateText(gameRow.modelData)
                    elide: Text.ElideRight
                    color: gameRow.modelData.watched
                      ? root.colorForGame(gameRow.modelData)
                      : root.dimmed
                    font.family: Style.fontFamily
                    font.pixelSize: Style.font.caption
                  }
                }

                ToggleSwitch {
                  id: gameSwitch
                  anchors.right: parent.right
                  anchors.rightMargin: Style.space(2)
                  anchors.verticalCenter: parent.verticalCenter
                  checked: gameRow.modelData.watched
                  // The row handles the click; the switch only reports the
                  // value.
                  interactive: false
                  foreground: contentForeground
                }
              }
            }
          }

          // ---- Settings tab ----
          Column {
            id: settingsTab
            width: parent.width
            spacing: Style.space(4)
            visible: root.activeTab === "settings"

            // Pause sits above the intervals on purpose: while it is on, the two
            // intervals below describe a poll that is not happening. Resuming forces
            // a refresh in Service.qml, so this is not a mute-then-wait switch.
            Item {
              width: parent.width
              height: Style.spacing.controlHeight

              ToggleSwitch {
                id: pauseSwitch
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                checked: root.paused
                foreground: contentForeground
                onToggled: root.setSetting("paused", !root.paused)
              }

              Text {
                anchors.left: parent.left
                anchors.right: pauseSwitch.left
                anchors.rightMargin: Style.space(12)
                anchors.verticalCenter: parent.verticalCenter
                text: "Pause polling"
                elide: Text.ElideRight
                color: contentForeground
                font.family: Style.fontFamily
                font.pixelSize: Style.font.body
              }
            }

            // Each row is an Item, not a Row: a Row positions its children itself
            // and rejects anchors, which is what puts the control on the trailing
            // edge. Labels are bounded by the control and elide, so a longer
            // label or a larger theme font can never overlap the control.
            //
            // Numeric ranges mirror the clamps in Service.qml, so a value cannot be
            // set that the service would silently override.
            Item {
              width: parent.width
              height: Style.spacing.controlHeight

              NumberField {
                id: healthyField
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                label: ""
                from: 120
                to: 3600
                stepSize: 30
                value: root.intSetting("healthyInterval", 300)
                foreground: contentForeground
                fontFamily: Style.fontFamily
                fontSize: Style.font.bodySmall
                onModified: function(v) { root.queueInterval("healthyInterval", v) }
                // Looking away from the field is the commit point. Wired to the
                // inner SpinBox through NumberField's own `field` alias rather than
                // to focus on the row, so a click elsewhere in the panel does not
                // read as finishing an edit and a Tab away from the field does.
                Connections {
                  target: healthyField.field
                  function onActiveFocusChanged() {
                    if (!healthyField.field.activeFocus) root.flushInterval()
                  }
                }
              }

              Text {
                anchors.left: parent.left
                anchors.right: healthyField.left
                anchors.rightMargin: Style.space(12)
                anchors.verticalCenter: parent.verticalCenter
                text: "Healthy poll (s)"
                elide: Text.ElideRight
                color: contentForeground
                font.family: Style.fontFamily
                font.pixelSize: Style.font.body
              }
            }

            Item {
              width: parent.width
              height: Style.spacing.controlHeight

              NumberField {
                id: alertField
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                label: ""
                from: 30
                to: 1800
                stepSize: 30
                value: root.intSetting("alertInterval", 60)
                foreground: contentForeground
                fontFamily: Style.fontFamily
                fontSize: Style.font.bodySmall
                onModified: function(v) { root.queueInterval("alertInterval", v) }
                Connections {
                  target: alertField.field
                  function onActiveFocusChanged() {
                    if (!alertField.field.activeFocus) root.flushInterval()
                  }
                }
              }

              Text {
                anchors.left: parent.left
                anchors.right: alertField.left
                anchors.rightMargin: Style.space(12)
                anchors.verticalCenter: parent.verticalCenter
                text: "Incident poll (s)"
                elide: Text.ElideRight
                color: contentForeground
                font.family: Style.fontFamily
                font.pixelSize: Style.font.body
              }
            }

            Item {
              width: parent.width
              height: Style.spacing.controlHeight

              ToggleSwitch {
                id: recoverySwitch
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                checked: root.boolSetting("notifyRecovery", true)
                foreground: contentForeground
                onToggled: root.setSetting("notifyRecovery", !root.boolSetting("notifyRecovery", true))
              }

              Text {
                anchors.left: parent.left
                anchors.right: recoverySwitch.left
                anchors.rightMargin: Style.space(12)
                anchors.verticalCenter: parent.verticalCenter
                text: "Notify on recovery"
                elide: Text.ElideRight
                color: contentForeground
                font.family: Style.fontFamily
                font.pixelSize: Style.font.body
              }
            }

            Item {
              width: parent.width
              height: Style.spacing.controlHeight

              ToggleSwitch {
                id: outageSwitch
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                checked: root.boolSetting("notifyOutage", true)
                foreground: contentForeground
                onToggled: root.setSetting("notifyOutage", !root.boolSetting("notifyOutage", true))
              }

              Text {
                anchors.left: parent.left
                anchors.right: outageSwitch.left
                anchors.rightMargin: Style.space(12)
                anchors.verticalCenter: parent.verticalCenter
                text: "Notify when a server goes down"
                elide: Text.ElideRight
                color: contentForeground
                font.family: Style.fontFamily
                font.pixelSize: Style.font.body
              }
            }

            Item {
              width: parent.width
              height: Style.spacing.controlHeight

              ToggleSwitch {
                id: colorizeSwitch
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                checked: root.boolSetting("colorizeIcon", true)
                foreground: contentForeground
                onToggled: root.setSetting("colorizeIcon", !root.boolSetting("colorizeIcon", true))
              }

              Text {
                anchors.left: parent.left
                anchors.right: colorizeSwitch.left
                anchors.rightMargin: Style.space(12)
                anchors.verticalCenter: parent.verticalCenter
                text: "Colour bar icon by status"
                elide: Text.ElideRight
                color: contentForeground
                font.family: Style.fontFamily
                font.pixelSize: Style.font.body
              }
            }

            Item {
              width: parent.width
              height: Style.spacing.controlHeight

              ToggleSwitch {
                id: hideGamesSwitch
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                checked: root.boolSetting("hideGamesTabWhenSingle", false)
                foreground: contentForeground
                onToggled: root.setSetting("hideGamesTabWhenSingle", !root.boolSetting("hideGamesTabWhenSingle", false))
              }

              Text {
                anchors.left: parent.left
                anchors.right: hideGamesSwitch.left
                anchors.rightMargin: Style.space(12)
                anchors.verticalCenter: parent.verticalCenter
                text: "Hide Games tab with one game"
                elide: Text.ElideRight
                color: contentForeground
                font.family: Style.fontFamily
                font.pixelSize: Style.font.body
              }
            }

            Item {
              width: parent.width
              height: Style.spacing.controlHeight

              ToggleSwitch {
                id: detailSwitch
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                checked: root.boolSetting("detail", false)
                foreground: contentForeground
                onToggled: root.setSetting("detail", !root.boolSetting("detail", false))
              }

              Text {
                anchors.left: parent.left
                anchors.right: detailSwitch.left
                anchors.rightMargin: Style.space(12)
                anchors.verticalCenter: parent.verticalCenter
                text: "Count in tooltip"
                elide: Text.ElideRight
                color: contentForeground
                font.family: Style.fontFamily
                font.pixelSize: Style.font.body
              }
            }
          }
        }
      }

      // The version footer, below the scrollable tab content and outside it,
      // so it stays visible on every tab.
      Text {
        width: parent.width
        padding: Style.space(10)
        text: "Version: " + root.version
        textFormat: Text.PlainText
        color: contentForeground
        font.family: Style.fontFamily
        font.pixelSize: Style.font.caption
        opacity: 0.5
      }
    }
  }
}
