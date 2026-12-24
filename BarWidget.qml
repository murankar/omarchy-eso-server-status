import QtQuick
import Quickshell
import Quickshell.Io
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Theme.js" as Theme
import "providers/Registry.mjs" as Registry

BarWidget {
  id: root
  moduleName: "murankar.eso-server-status"

  readonly property string icon: "󰒋"

  // All networking lives in the service, so the cost is one request per
  // interval for the whole shell rather than one per bar surface.
  readonly property var service: {
    var api = root.bar ? root.bar.shell : null
    return api ? api.serviceFor("murankar.eso-server-status") : null
  }

  readonly property string status: service ? service.status : ""
  readonly property int onlineCount: service ? service.onlineCount : -1
  readonly property int totalCount: service ? service.totalCount : 0
  readonly property bool stale: service ? service.stale : false
  readonly property bool paused: service ? service.paused : false
  // A poll has landed at least once, whatever it said. Tracked separately from
  // a non-empty status because a fleet of games with nothing to report is a
  // real reading with nothing in it, and hiding the widget would take the
  // panel's own switch rows with it -- the one thing a user who turned every
  // game off needs to undo it.
  readonly property bool hasReading: service ? service.hasReading : false

  // -------------------------------------------------------------------------
  // Providers
  // -------------------------------------------------------------------------

  // The registry's providers, in registry order.
  //
  // The service owns this list; the registry is the fallback for the moment
  // before the service has been injected (or when it is absent entirely, e.g.
  // in a preview). Same shape as the panel's, so both read the same order.
  readonly property var providers: (service && service.providers)
    ? service.providers
    : Registry.providers

  // The per-provider state map, read straight off the service.
  //
  // Read as `providerStates[id]` and never through a helper: a function call
  // is not a binding dependency, so a binding that went through such a helper
  // would never re-evaluate when the map changes. The tooltip below depends
  // on this being a real read.
  readonly property var providerStates: (service && service.providerStates)
    ? service.providerStates
    : ({})

  // -------------------------------------------------------------------------
  // Watched games
  // -------------------------------------------------------------------------

  // The games the user watches, as provider ids.
  //
  // Duck-typed, never Array.isArray(). The list crosses a JS realm boundary
  // on its way in from the shell, and isArray answers false for a real array.
  // A string is explicitly malformed rather than duck-typed: it has a numeric
  // length, so the duck-typed read would treat "eso" as the three characters
  // "e", "s" and "o" and watch nothing at all.
  //
  // The rules mirror the service's own:
  //   - no setting at all (undefined/null) -> ["eso"], so an install that
  //     predates the setting keeps watching the game it always watched.
  //   - a list -> the known ids from it, in registry order.
  //   - an explicitly empty list -> nothing is watched. That is a real
  //     choice ("watch no games"), not a missing setting.
  //   - anything else (a number, a string, an object without a length) ->
  //     ["eso"], because a malformed setting must not silently disable the
  //     plugin.
  //
  // The service's own copy is the authoritative one: the panel writes its
  // settings straight into the service, so a game the user just switched off
  // in the panel is off here immediately, without waiting for the shell to
  // write shell.json and hand the widget a new settings object.
  //
  // The widget's own copy is the fallback, for the moment before the service
  // has been injected -- or before it has been handed any settings at all.
  readonly property var watchedIds: {
    var wanted = Object.create(null)
    var out = []
    var raw = (service && service.settings && service.settings.watchedGames !== undefined)
      ? service.settings.watchedGames
      : (root.settings ? root.settings.watchedGames : undefined)
    if (raw === undefined || raw === null) return ["eso"]
    if (typeof raw === "string") return ["eso"]
    if (typeof raw.length !== "number") return ["eso"]

    for (var i = 0; i < raw.length; i++) wanted[String(raw[i])] = true

    // Registry order, not setting order: the order the user wrote is not a
    // meaningful order, and the registry order is the one the panel shows.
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

  // True when the user has turned every game off.
  //
  // This is a state the widget must stay visible in: with nothing watched
  // there is no reading at all, and hiding the glyph would take away the only
  // clickable way back to the Games tab -- the one place a game can be
  // switched on again.
  readonly property bool noGamesWatched: root.watchedIds.length === 0

  // Nothing is being monitored: either no game is watched, or a reading
  // landed but there was no server in it. Both are honest reasons for the
  // glyph to make no claim.
  readonly property bool nothingMonitored: root.noGamesWatched
    || (root.hasReading && root.totalCount === 0)

  // -------------------------------------------------------------------------
  // Tooltip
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

  // The problem summary for the games being watched.
  //
  // One entry per watched game that has problems, in registry order, joined
  // with a middle dot so the tooltip stays one line. A game with a single
  // problem names it; a game with several only counts them, because naming
  // five worlds in a tooltip is not a summary.
  //
  // The labels come from the endpoint's own payload, so they are plain text
  // and are never rendered as markup.
  readonly property string problemSummary: {
    var entries = []
    var watched = root.watchedSet
    var states = root.providerStates
    var provider
    var state
    var problems
    var problem
    var shortName
    var label
    var problemState
    var hint
    var p

    for (p = 0; p < root.providers.length; p++) {
      provider = root.providers[p]
      if (!provider) continue
      if (watched[provider.id] !== true) continue

      state = states[provider.id]
      if (!state || !state.result) continue
      problems = state.result.problems
      if (!problems || typeof problems.length !== "number" || problems.length === 0) continue

      shortName = String(provider.shortName || provider.id)
      if (problems.length === 1) {
        problem = problems[0]
        if (!problem) continue
        label = String(problem.label === undefined ? "" : problem.label)
        problemState = String(problem.state === undefined ? "unknown" : problem.state)
        hint = String(problem.hint || "")
        entries.push(shortName + ": " + label + " " + root.problemStateText(problemState, hint))
      } else {
        entries.push(shortName + ": " + problems.length + " problems")
      }
    }
    return entries.join(" · ")
  }

  // The tooltip suffix.
  //
  // Priority order, highest first:
  //   1. paused          -> "polling paused"
  //   2. no games watched -> "no games monitored"
  //   3. nothing monitored -> "no servers monitored"
  //   4. stale           -> "status unavailable"
  //   5. problems        -> the summary of what is wrong
  //   6. detail          -> "N/M online"
  //   7. nothing         -> the bare title
  //
  // Paused outranks the count: "polling paused" is the honest reading even
  // with detail on, because the count is last-known rather than current.
  // Nothing-monitored outranks detail for the same reason: there is no count
  // to be more specific about. Stale does too: a count from a reading that
  // has aged out is not a current count.
  //
  // Problems outrank the count, because a count says how many are down while
  // the summary says which ones and why.
  readonly property string statusSuffix: root.paused
    ? "polling paused"
    : (root.noGamesWatched
      ? "no games monitored"
      : (root.nothingMonitored
        ? "no servers monitored"
        : (root.stale
          ? "status unavailable"
          : (root.problemSummary.length > 0
            ? root.problemSummary
            : (setting("detail", false) && root.onlineCount >= 0
              ? root.onlineCount + "/" + root.totalCount + " online"
              : "")))))

  readonly property string tooltipText: root.statusSuffix.length > 0
    ? "Game Server Status - " + root.statusSuffix
    : "Game Server Status"

  // -------------------------------------------------------------------------
  // Colours
  // -------------------------------------------------------------------------

  readonly property var palette: Theme.parsePalette(paletteFile.text())

  readonly property color greenColor: Theme.pick(palette,
    ["green", "bright_green", "color2", "color10", "color42"], "green", "#26a269")
  readonly property color orangeColor: Theme.pick(palette,
    ["orange", "bright_orange", "accent", "yellow", "bright_yellow", "color3", "color11", "color214"], "orange", "#e69138")
  readonly property color redColor: Theme.pick(palette,
    ["red", "bright_red", "color1", "color9", "color88"], "red", "#dc3545")

  // Whether the glyph is coloured by the current status at all.
  //
  // A user who turns this off gets the plain foreground in every state: the
  // glyph is then an icon of the plugin rather than a status light, and no
  // reading -- stale, paused, or a fleet that is simply down -- can dress it
  // up as a claim.
  readonly property bool colorizeIcon: !!setting("colorizeIcon", true)

  // Both a stale and a paused reading fall back to the plain foreground: a
  // dead endpoint and a user-requested pause must not keep holding the last
  // known red/green, or the glyph would claim a live status it does not have.
  // Paused and stale look the same on purpose -- the glyph should stop being a
  // status light rather than grow a new state, and the tooltip and the panel
  // header say which of the two it is. A fleet with nothing in it looks the
  // same for the same reason: there is no longer anything for the colour to
  // mean.
  readonly property color statusColor: {
    if (!root.colorizeIcon) return bar ? bar.barForeground : Commons.Color.foreground
    if (stale || paused || nothingMonitored) return bar ? bar.barForeground : Commons.Color.foreground
    if (status === "green") return greenColor
    if (status === "red") return redColor
    if (status === "orange") return orangeColor
    return bar ? bar.barForeground : Commons.Color.foreground
  }

  // Hidden until a poll has actually landed, so the bar never shows an
  // empty slot during startup. Everything after that is a state worth
  // showing -- including the case where the user has turned every game off,
  // where the glyph is the only way back to the Games tab.
  visible: root.hasReading || root.noGamesWatched
  // In sidebar mode use the bar's available size so the widget doesn't overflow;
  // in horizontal bars the slot already constrains height, so fall through to
  // the button's implicit dimensions (matching the pre-fix behaviour).
  width: root.vertical ? Math.min(root.barSize || Style.bar.statusSlot, Style.bar.statusSlot) : undefined
  height: root.vertical ? undefined : Math.min(root.barSize || Style.bar.statusSlot, Style.bar.statusSlot)
  implicitWidth: button.implicitWidth
  implicitHeight: button.implicitHeight

  function pushSettings() {
    if (root.service) root.service.settings = root.settings
  }

  // One handler per signal, so the service-arrival path is centralised here:
  // settings get pushed into the service, and the panel is re-injected so it
  // picks up the same object.
  function onServiceArrived() {
    pushSettings()
    injectPanel()
  }

  onSettingsChanged: pushSettings()
  onServiceChanged: onServiceArrived()
  Component.onCompleted: onServiceArrived()

  // The panel is a view onto the service, so hand it the live object rather
  // than letting it reach for one. That keeps the service the single owner of
  // state and of the network.
  function injectPanel() {
    var target = panelLoader.item
    if (!target) return
    if ("bar" in target) target.bar = root.bar
    if ("settings" in target) target.settings = root.settings
    if ("service" in target) target.service = root.service
    if ("anchorItem" in target) target.anchorItem = button
    if ("hostWidget" in target) target.hostWidget = root
    // The panel writes settings back under this id.
    if ("moduleName" in target) target.moduleName = root.moduleName
  }

  function togglePanel() {
    if (panelLoader.item && panelLoader.item.toggle) panelLoader.item.toggle()
  }

  // Shape contract for shell.summon/hide/toggle routing: the bar identifies a
  // panel by the bar-widget root, so it needs open/close/opened here.
  readonly property bool opened: panelLoader.item ? panelLoader.item.opened === true : false

  function open() {
    if (panelLoader.item && panelLoader.item.open) panelLoader.item.open()
  }

  function close() {
    if (panelLoader.item && panelLoader.item.close) panelLoader.item.close()
  }

  readonly property bool popoutSwitchClosing: panelLoader.item
    ? panelLoader.item.popoutSwitchClosing === true : false

  function closeForPopoutSwitch() {
    if (panelLoader.item && panelLoader.item.closeForPopoutSwitch) panelLoader.item.closeForPopoutSwitch()
  }

  onBarChanged: injectPanel()

  FileView {
    id: paletteFile
    path: Commons.Color.home + "/.local/state/omarchy/current/theme/colors.toml"
    watchChanges: true
    printErrors: false
  }

  Loader {
    id: panelLoader
    active: true
    source: Qt.resolvedUrl("Panel.qml")
    visible: false
    onLoaded: {
      root.injectPanel()
      Qt.callLater(root.injectPanel)
    }
    onStatusChanged: {
      if (status === Loader.Ready) {
        root.injectPanel()
        Qt.callLater(root.injectPanel)
      }
    }
  }

  // -------------------------------------------------------------------------
  // Right click: the status page of the game that needs it
  // -------------------------------------------------------------------------

  // The provider whose site the right click opens.
  //
  // The first watched game that currently has problems wins: that is the one
  // the user is most likely to want to look at, and it is the one the click
  // is about. Failing that, the first watched game. Failing that -- nothing
  // is watched at all -- the ESO page, which is where this plugin started and
  // the page a 1.4.x user still expects.
  //
  // Returns null when there is no URL to open, so the click does nothing
  // rather than opening something arbitrary.
  function statusPageProvider() {
    var watched = root.watchedSet
    var states = root.providerStates
    var firstWatched = null
    var esoProvider = null
    var provider
    var state
    var problems
    var p

    for (p = 0; p < root.providers.length; p++) {
      provider = root.providers[p]
      if (!provider) continue
      if (provider.id === "eso") esoProvider = provider

      if (watched[provider.id] !== true) continue
      if (!firstWatched) firstWatched = provider

      state = states[provider.id]
      if (!state || !state.result) continue
      problems = state.result.problems
      if (!problems || typeof problems.length !== "number" || problems.length === 0) continue

      if (String(provider.siteUrl || "") === "") continue
      return provider
    }

    if (firstWatched && String(firstWatched.siteUrl || "") !== "") return firstWatched
    if (esoProvider && String(esoProvider.siteUrl || "") !== "") return esoProvider
    return null
  }

  // In sidebar mode the icon is centred within the available slot; in horizontal
  // bars the default fill behaviour matches the original layout.
  BarIconButton {
    id: button
    visible: !root.vertical || true
    anchors.horizontalCenter: root.horizontalCenter
    anchors.verticalCenter: root.verticalCenter
    bar: root.bar
    text: root.icon
    slotSize: Style.bar.statusSlot
    activeColor: root.statusColor
    useActiveColor: true
    active: true
    tooltipText: root.tooltipText
    // Left opens the per-server panel, right opens the status page of the game
    // that needs it, middle forces a re-poll. The panel carries its own link
    // so nothing is lost.
    onPressed: function(b) {
      var provider
      var url
      if (b === Qt.MiddleButton) {
        if (root.service) root.service.lastPollAt = 0
      } else if (b === Qt.RightButton) {
        provider = root.statusPageProvider()
        if (!provider) return
        url = String(provider.siteUrl || "")
        if (url === "") return
        Quickshell.execDetached(["omarchy-launch-browser", url])
      } else {
        root.togglePanel()
      }
    }
  }
}
