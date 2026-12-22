import QtQuick
import QtQuick.Controls
import Quickshell
import Quickshell.Io
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Theme.js" as Theme
import "Servers.js" as Servers

// The popout listing every server with its own status colour.
//
// This panel is pure view: it performs no I/O and never contacts the network.
// All state arrives by injection from the bar widget, which reads it from the
// single shared service. That keeps the request count independent of how many
// panels are open.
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

  readonly property var servers: service && service.serverList ? service.serverList : []

  // The same rows in panel order: NA, then EU, then the public test server,
  // each group alphabetical by display name. Sorted on a copy so the service's
  // list stays in whatever order the site sent it.
  readonly property var orderedServers: {
    var rows = root.servers.slice()
    rows.sort(Servers.compare)
    return rows
  }

  // What the repeater actually walks: a heading per region, then its servers.
  // Built here rather than with nested repeaters so one delegate draws both,
  // and so a group heading cannot end up separated from its rows.
  readonly property var serverRows: {
    var out = []
    var group = null
    for (var i = 0; i < root.orderedServers.length; i++) {
      var server = root.orderedServers[i]
      var region = Servers.region(server.name)
      if (region !== group) {
        group = region
        // A name carrying no region gets no heading: there is nothing to
        // group it under, and an empty band above it would just be noise.
        if (region !== "")
          out.push({ heading: true, label: Servers.groupLabel(region) })
      }
      out.push({ heading: false, server: server, label: Servers.label(server.name) })
    }
    return out
  }
  readonly property int onlineCount: service ? service.onlineCount : -1
  readonly property int totalCount: service ? service.totalCount : 0
  readonly property bool stale: service ? service.stale : false
  readonly property bool hasReading: service ? service.hasReading : false
  // The service owns the real switch, so the toggle reflects what actually
  // gates the polls rather than just what is in the settings object.
  readonly property bool paused: service ? service.paused : root.boolSetting("paused", false)

  // True when at least one server currently listed is muted. Derived from the
  // live rows rather than from the stored list, so a name the site has since
  // dropped does not keep the panel talking about a selection it cannot show.
  readonly property bool anyMuted: {
    for (var i = 0; i < root.servers.length; i++)
      if (root.isMuted(root.servers[i].name)) return true
    return false
  }

  // Left click used to open the site, so the poll settings had nowhere to live
  // except a hand-edited shell.json. They get a tab now.
  property int tab: 0


  readonly property var tabs: ["Servers", "Settings"]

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
  // own copy. More than one panel instance can be alive at once — the bar
  // keeps a hidden one loaded next to the one in the popout — and only the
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

  // Backstop for a value typed and then abandoned by closing the panel while the
  // field kept focus: closing drops activeFocus, which reaches flushInterval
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

  // The server names the user has switched off, straight out of the settings
  // object the service also reads, so a row's switch and the glyph's verdict
  // can never disagree about who is muted.
  //
  // Duck-typed, never Array.isArray(), for the reason given in Service.qml: the
  // array crosses a JS realm boundary on its way in from the shell, and isArray
  // answers false for a real array. The two copies of this guard have to agree
  // or a switch stops matching its own row.
  function mutedList() {
    var raw = root.settings ? root.settings.mutedServers : undefined
    if (!raw || typeof raw.length !== "number") return []
    var names = []
    for (var i = 0; i < raw.length; i++) names.push(String(raw[i]))
    return names
  }

  // The list the next write is built from. The service copy is authoritative
  // for the same reason setSetting seeds from it: this instance's own settings
  // can be a write behind, and toggling off a stale list would put a server
  // back on that another panel had just switched off.
  function storedMutedList() {
    var raw = root.service && root.service.settings ? root.service.settings.mutedServers : undefined
    if (!raw && root.settings) raw = root.settings.mutedServers
    if (!raw || typeof raw.length !== "number") return []
    var names = []
    for (var i = 0; i < raw.length; i++) names.push(String(raw[i]))
    return names
  }

  // Muted names as a lookup, built once per settings change rather than rebuilt
  // on every call. isMuted() is read twice by every row delegate and once more
  // per row by anyMuted, so building the array inside it made a poll cost
  // O(rows x muted) *allocations* on the UI thread -- the same shape of problem
  // as an unbounded fleet, just smaller.
  //
  // A null prototype, so a server the endpoint chose to call "constructor" or
  // "__proto__" cannot reach Object.prototype and read as muted. The `=== true`
  // test is kept for the same reason: it is the only value that counts.
  readonly property var mutedLookup: {
    var lookup = Object.create(null)
    var names = root.mutedList()
    for (var i = 0; i < names.length; i++) lookup[names[i]] = true
    return lookup
  }

  // Read per row rather than carried on the polled server list, so a switch
  // moves the instant it is clicked instead of a poll later. The poll it waits
  // for only has to catch the counts and the verdict up.
  function isMuted(name) {
    return root.mutedLookup[name] === true
  }

  // Copy before editing. The stored array is the same object the service holds
  // and, in a binding, the one QML compares references on -- splicing it in
  // place would rewrite the stored value and never notify anything.
  //
  // The refresh is forced for the same reason resuming from a pause forces
  // one: the glyph is currently showing a verdict computed over a set the user
  // has just changed, and leaving that on screen until the interval expires
  // would mean showing a fleet the plugin has stopped watching. Mid-poll the
  // service ignores this and the next poll settles it anyway.
  function toggleMonitored(name) {
    var list = root.storedMutedList()
    var index = list.indexOf(name)
    if (index === -1) list.push(name)
    else list.splice(index, 1)
    root.setSetting("mutedServers", list)
    if (root.service) root.service.lastPollAt = 0
  }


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

  // A server with reported problems reads amber, not red: it is still up.
  //
  // Muted is checked first and is the only case that claims nothing at all.
  // Paused is checked before stale and deliberately takes the server name's
  // own colour. A coloured dot beside the word "paused" would be a state claim
  // the panel has withdrawn, so the whole row goes neutral: dot, status and
  // name all in contentForeground. Nothing on screen can then be misread as live.
  function colorForState(state, muted) {
    if (muted) return root.dimmed
    if (root.paused) return contentForeground
    if (root.stale) return root.dimmed
    if (state === "online") return root.greenColor
    if (state === "issues") return root.orangeColor
    return root.redColor
  }

  // The panel never claims a freshness it does not have. A failed poll and a
  // paused poll both mean the counts below are last-known rather than current,
  // so both are said out loud instead of being shown as a live reading.
  // Muting every server is the same kind of claim to refuse: the poll worked,
  // and the answer is that nothing is being watched.
  function subtitle() {
    if (root.onlineCount < 0)
      return root.hasReading ? "No servers monitored" : "Waiting for first update"
    var counts = root.onlineCount + " of " + root.totalCount
      + (root.anyMuted ? " monitored" : "") + " servers online"
    if (root.paused) return "Polling paused - " + counts
    if (root.stale) return "Could not reach esoserverstatus.net"
    return counts
  }

  function textForState(state, muted) {
    if (muted) return "muted"
    if (root.paused) return "paused"
    if (root.stale) return "unknown"
    if (state === "online") return "online"
    if (state === "issues") return "ongoing issues"
    return "offline"
  }

  readonly property color dimmed: Qt.rgba(contentForeground.r, contentForeground.g, contentForeground.b, 0.45)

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
          text: "ESO Server Status"
          color: contentForeground
          font.family: Style.fontFamily
          font.pixelSize: Style.font.title
          font.weight: Font.DemiBold
        }

        Text {
          text: root.subtitle()
          // Accent when the count is a real reading, dimmed when it is not:
          // a stale or paused fleet has no count worth drawing attention to,
          // and tinting "could not reach esoserverstatus.net" would dress a
          // failure up as a result.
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

        readonly property int count: root.tabs.length
        readonly property real cellWidth: (width - spacing * (count - 1)) / count

        Button {
          text: root.tabs[0]
          width: tabRow.cellWidth
          active: root.tab === 0
          bordered: true
          foreground: contentForeground
          fontFamily: Style.fontFamily
          fontSize: Style.font.bodySmall
          horizontalPadding: Style.spacing.controlPaddingX
          verticalPadding: Style.spacing.controlPaddingY + Style.space(2)
          onClicked: root.tab = 0
        }

        Button {
          text: root.tabs[1]
          width: tabRow.cellWidth
          active: root.tab === 1
          bordered: true
          foreground: contentForeground
          fontFamily: Style.fontFamily
          fontSize: Style.font.bodySmall
          horizontalPadding: Style.spacing.controlPaddingX
          verticalPadding: Style.spacing.controlPaddingY + Style.space(2)
          onClicked: root.tab = 1
        }
      }

      PanelSeparator {
        width: parent.width
        foreground: contentForeground
      }

      Column {
        id: serversTab
        width: parent.width
        spacing: Style.space(10)
        visible: root.tab === 0

        // One row per server, coloured by its own state rather than the fleet's.
        //
        // The trailing switch is the row's own control, so the row owns the
        // click and the switch is marked non-interactive: one input, one place
        // that flips a server. Hover fill matches the site link below, so the
        // clickable half of the tab looks the same in both places.
        Repeater {
          model: root.serverRows

          delegate: Rectangle {
            id: serverRow
            required property var modelData
            required property int index

            readonly property bool heading: modelData.heading === true
            readonly property bool muted: !serverRow.heading
              && root.isMuted(modelData.server.name)
            // A heading row carries no server, so its state reads as absent.
            // Every binding below uses this instead of reaching into
            // modelData.server directly: an undefined read is a QML error on
            // every heading, and errors on rows nobody is looking at still
            // fill the journal.
            readonly property string rowState: serverRow.heading
              ? "" : modelData.server.state

            // Server rows sit inside their region's heading rather than
            // beside it, so the grouping reads as nesting instead of as two
            // columns that happen to line up. Roughly four spaces at the body
            // size, and on the theme's spacing scale so a roomier theme gets a
            // roomier indent. Headings keep the flush-left edge they already
            // had: they are the thing being indented away from.
            readonly property int indent: serverRow.heading ? 0 : Style.space(14)

            width: serversTab.width
            // A heading is a label for the rows under it, so it is shorter
            // than a row and the column's own spacing gives it the air.
            height: serverRow.heading ? Style.space(16) : Style.space(30)
            radius: Style.cornerRadius
            color: !serverRow.heading && rowHover.hovered
              ? Style.hoverFillFor(contentForeground, Commons.Color.accent)
              : "transparent"

            // Only a server row is clickable: a heading has no server behind
            // it to toggle, and swallowing the click would silently do nothing.
            HoverHandler {
              id: rowHover
              enabled: !serverRow.heading
            }

            TapHandler {
              enabled: !serverRow.heading
              onTapped: root.toggleMonitored(serverRow.modelData.server.name)
            }

            // The heading: the region name, plus a hairline to separate it from the
            // group above. Sits flush left so it lines up with the server
            // names rather than with the dots.
            Text {
              anchors.left: parent.left
              anchors.leftMargin: Style.space(2)
              anchors.right: parent.right
              anchors.bottom: parent.bottom
              anchors.bottomMargin: Style.space(1)
              visible: serverRow.heading
              // Plain text, never rich: a heading is a region name taken
              // straight from the payload, and Qt's default (AutoText) would
              // let the endpoint hand us markup. A <img src="..."> in a name
              // is not inert -- Qt's rich-text loader fetches it, which is an
              // outbound request to a host of the endpoint's choosing, once per
              // poll. Servers.plain() is the second line of defence; this is
              // the one that actually holds.
              textFormat: Text.PlainText
              text: modelData.label
              elide: Text.ElideRight
              // The theme's accent, not the status colour: a heading is
              // structure, not a verdict, and a green heading next to a green
              // "online" row would read as a server that is up.
              color: Commons.Color.accent
              font.family: Style.fontFamily
              font.pixelSize: Style.font.caption
              font.weight: Font.DemiBold
              font.capitalization: Font.AllUppercase
              font.letterSpacing: 0.6
            }

            Rectangle {
              id: dot
              visible: !serverRow.heading
              width: Style.space(8)
              height: Style.space(8)
              radius: width / 2
              anchors.left: parent.left
              anchors.leftMargin: Style.space(2) + serverRow.indent
              anchors.verticalCenter: parent.verticalCenter
              color: root.colorForState(serverRow.rowState, serverRow.muted)
            }

            ToggleSwitch {
              id: monitorSwitch
              visible: !serverRow.heading
              anchors.right: parent.right
              anchors.rightMargin: serverRow.indent
              anchors.verticalCenter: parent.verticalCenter
              checked: !serverRow.muted
              // The row handles the click; the switch only reports the value.
              interactive: false
              foreground: contentForeground
            }

            // Right-aligned, sitting clear of the switch by the gap the
            // settings rows use between a label and its control. The name is
            // bounded by the status rather than the row edge, so the two cannot
            // overlap when the label is the longer of the pair ("ongoing
            // issues").
            //
            // A heading states nothing, so it renders no status at all -- and
            // not merely a hidden one. textForState falls through to "offline"
            // for a state it does not recognise, so a heading that only set
            // `visible: false` would still evaluate to "offline" beside NA and
            // EU. Nothing draws it today, but the row would be one binding
            // change away from claiming a server is down.
            Text {
              id: statusText
              visible: !serverRow.heading
              anchors.right: monitorSwitch.left
              anchors.rightMargin: Style.space(12)
              anchors.verticalCenter: parent.verticalCenter
              text: serverRow.heading
                ? "" : root.textForState(serverRow.rowState, serverRow.muted)
              color: root.colorForState(serverRow.rowState, serverRow.muted)
              font.family: Style.fontFamily
              font.pixelSize: Style.font.caption
            }

            Text {
              visible: !serverRow.heading
              anchors.left: dot.right
              anchors.leftMargin: Style.space(10)
              anchors.right: statusText.left
              anchors.rightMargin: Style.space(10)
              anchors.verticalCenter: parent.verticalCenter
              // The display name, not the payload key: the panel reads
              // region-first while the settings still store the site's name.
              // Plain text for the same reason as the heading above: this is
              // the label a hostile endpoint controls most directly, since any
              // string with no usable region reaches label() verbatim.
              textFormat: Text.PlainText
              text: modelData.label
              elide: Text.ElideRight
              color: serverRow.muted ? root.dimmed : contentForeground
              font.family: Style.fontFamily
              font.pixelSize: Style.font.body
            }
          }
        }

        PanelSeparator {
          width: parent.width
          foreground: contentForeground
        }

        // Reachable without leaving the panel, since left click no longer opens
        // the site directly.
        Rectangle {
          id: siteLink
          width: parent.width
          height: Style.space(24)
          radius: Style.cornerRadius
          color: siteHover.hovered
            ? Style.hoverFillFor(contentForeground, Commons.Color.accent)
            : "transparent"

          HoverHandler {
            id: siteHover
          }

Text {
            anchors.right: parent.right
            anchors.verticalCenter: parent.verticalCenter
            text: "Open esoserverstatus.net"
            color: contentForeground
            font.family: Style.fontFamily
            font.pixelSize: Style.font.caption
            font.underline: siteHover.hovered
          }

          TapHandler {
            onTapped: {
              Quickshell.execDetached(["omarchy-launch-browser", "https://esoserverstatus.net/"])
              root.close()
            }
          }
        }

        Text {
          width: parent.width
          padding: Style.space(10)
          text: "Version: " + root.version
          color: contentForeground
          font.family: Style.fontFamily
          font.pixelSize: Style.font.caption
          opacity: 0.5
        }
      }

      // ---- Settings tab ----
      Column {
        id: settingsTab
        width: parent.width
        spacing: Style.space(4)
        visible: root.tab === 1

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
}
