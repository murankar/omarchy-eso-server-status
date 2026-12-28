// A provider for Statuspage-style status pages.
//
// A Statuspage publishes two documents: an overall status (one indicator
// describing the page as a whole) and a list of components (each with its own
// status). Which of them to trust depends on the page: some pages describe
// one service, some describe many.
//
// The rule implemented here:
//   - with exactly one tracked component, its own state is combined with the
//     overall indicator, and the worse of the two wins. A page whose whole
//     site is down but whose one component still says "operational" is
//     reporting a contradiction, and the overall indicator is the wider truth.
//   - with several tracked components, each component speaks for itself and
//     the overall indicator is only a fallback (used when no component
//     matched at all).
//
// Severity ranking (see Normalize.SEVERITY):
//   online < issues < maintenance < unknown < offline
// The worse of two states wins.

import { MAX_ROWS, MAX_BODY_CHARS, PROVIDER_API_VERSION, plain, safeMessage, computeState, worseState, finalize } from "./Normalize.mjs";

// A component's own status string -> state.
var COMPONENT_STATES = {
  operational: "online",
  degraded_performance: "issues",
  partial_outage: "offline",
  major_outage: "offline",
  under_maintenance: "maintenance",
};

// The page's overall indicator -> state.
var INDICATOR_STATES = {
  none: "online",
  minor: "issues",
  major: "offline",
  critical: "offline",
};

function componentState(status) {
  var text = String(status === undefined || status === null ? "" : status).toLowerCase();
  if (Object.prototype.hasOwnProperty.call(COMPONENT_STATES, text)) {
    return COMPONENT_STATES[text];
  }
  return "unknown";
}

function indicatorState(indicator) {
  var text = String(indicator === undefined || indicator === null ? "" : indicator).toLowerCase();
  if (Object.prototype.hasOwnProperty.call(INDICATOR_STATES, text)) {
    return INDICATOR_STATES[text];
  }
  return "unknown";
}

// A stable, readable key for a component: its id when it has one, otherwise
// a slug of its name.
function componentKey(component, fallback) {
  var id = component && component.id !== undefined && component.id !== null ? String(component.id) : "";
  if (id !== "") return plain(id);
  var name = component && component.name !== undefined && component.name !== null ? String(component.name) : "";
  var slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return slug === "" ? fallback : plain(slug);
}

// Parse a Statuspage payload pair.
//
// Returns null for anything that cannot be believed: a body that is not
// JSON, a missing `components` array, a missing `status` object, or a body
// over the size cap.
export function parseStatuspage(payloads, options) {
  var input = payloads || {};
  var opts = options || {};

  var statusRaw = input.status;
  var componentsRaw = input.components;

  if (typeof statusRaw !== "string" || statusRaw.length > MAX_BODY_CHARS) return null;
  if (typeof componentsRaw !== "string" || componentsRaw.length > MAX_BODY_CHARS) return null;

  var statusPayload;
  var componentsPayload;
  try {
    statusPayload = JSON.parse(statusRaw);
    componentsPayload = JSON.parse(componentsRaw);
  } catch (e) {
    return null;
  }

  if (!statusPayload || typeof statusPayload !== "object" || Array.isArray(statusPayload)) return null;
  if (!componentsPayload || typeof componentsPayload !== "object" || Array.isArray(componentsPayload)) return null;

  var status = statusPayload.status;
  if (!status || typeof status !== "object" || Array.isArray(status)) return null;
  if (typeof status.indicator !== "string") return null;

  var components = componentsPayload.components;
  if (!Array.isArray(components)) return null;

  var names = opts.componentNames;
  var wanted = [];
  var wantedOriginal = [];
  if (Array.isArray(names)) {
    for (var n = 0; n < names.length; n++) {
      var original = String(names[n] === undefined || names[n] === null ? "" : names[n]).trim();
      wantedOriginal.push(original);
      wanted.push(original.toLowerCase());
    }
  }

  var overall = indicatorState(status.indicator);

  // Select the components we track. An empty list means "track everything".
  var tracked = [];
  for (var i = 0; i < components.length; i++) {
    var component = components[i];
    if (!component || typeof component !== "object") continue;
    if (wanted.length === 0) {
      tracked.push(component);
      continue;
    }
    var name = String(component.name === undefined || component.name === null ? "" : component.name).trim().toLowerCase();
    if (wanted.indexOf(name) !== -1) tracked.push(component);
  }

  var group = opts.group ? plain(opts.group) : plain(opts.name);

  var onlineCount = 0;
  var problems = [];
  var rows = [];

  if (tracked.length === 0) {
    // Nothing matched. Rather than report nothing at all, synthesize a single
    // row from the overall indicator, labelled with the first configured
    // component name so the row still says what it is about.
    var label = wantedOriginal.length > 0 && wantedOriginal[0] !== "" ? plain(wantedOriginal[0]) : "Service status";
    rows.push({
      key: "status",
      label: label,
      group: group === "Unknown" ? "Status" : group,
      state: overall,
    });
  } else {
    for (var t = 0; t < tracked.length; t++) {
      var component = tracked[t];
      var own = componentState(component.status);
      var state = own;
      // With a single tracked component the overall indicator is the wider
      // truth and the two are combined. With several, each component speaks
      // for itself.
      if (tracked.length === 1) state = worseState(own, overall);
      rows.push({
        key: componentKey(component, "status"),
        label: plain(component.name === undefined || component.name === null ? "" : component.name),
        group: group,
        state: state,
      });
    }
  }

  for (var r = 0; r < rows.length; r++) {
    var row = rows[r];
    if (row.state === "online") {
      onlineCount++;
    } else {
      problems.push({
        key: row.key,
        label: row.label,
        group: row.group,
        state: row.state,
      });
    }
  }

  return finalize({
    onlineCount: onlineCount,
    totalCount: rows.length,
    problems: problems,
    message: "",
    maxRows: MAX_ROWS,
  });
}

// Build a Statuspage provider.
//
// options: { id, name, shortName, siteUrl, baseUrl, componentNames, group }
export function statuspageProvider(options) {
  var opts = options || {};
  var base = String(opts.baseUrl === undefined || opts.baseUrl === null ? "" : opts.baseUrl).replace(/\/+$/, "");

  var provider = {
    id: String(opts.id || ""),
    name: String(opts.name || ""),
    shortName: String(opts.shortName || opts.name || ""),
    siteUrl: String(opts.siteUrl || base),
    icon: "",
    // The provider API version this provider was written against. A
    // Statuspage provider is built by this factory, so it always speaks the
    // current version -- but the field is carried explicitly, because the
    // registry reads it rather than assuming it.
    apiVersion: PROVIDER_API_VERSION,
    requests: [
      { id: "status", url: base + "/api/v2/status.json" },
      { id: "components", url: base + "/api/v2/components.json" },
    ],
    maxRows: MAX_ROWS,
    maxBodyChars: MAX_BODY_CHARS,
    parse: function (payloads) {
      return parseStatuspage(payloads, opts);
    },
  };

  return provider;
}

export default statuspageProvider;
