// Provider for the Final Fantasy XIV world status.
//
// The Lodestone publishes one number per world. The number is a status code,
// and the meaning of the codes is fixed by the Lodestone's own legend: the
// world status page renders each world with the class `world-ic__<code>` and
// lists, in its own legend, what each of those classes means.
//
// Verified against the Lodestone on 2026-12-28, on all three regional sites
// (na, eu and jp -- the Japanese legend reads 稼働中, 一部メンテナンス中 and
// メンテナンス中 for the same three classes):
//
//   1 -> Online              (world-ic__1)
//   2 -> Partial Maintenance (world-ic__2)
//   3 -> Maintenance        (world-ic__3)
//
// The live check that same day: the feed reported code 1 for all 85 worlds,
// and the Lodestone rendered all 85 of them with `world-ic__1` and the
// tooltip "Online" -- the same 85 worlds, one for one. So the number in the
// feed is the number in the class name.
//
// Two of the three codes are maintenance. "Partial Maintenance" means some
// of a world's services are down, which is still a world being worked on and
// not an outage, so both maintenance codes read as "maintenance". A code
// that is none of 1, 2 or 3 is not a code this mapping knows, and an
// unknown code is never a healthy world and never a plain outage: it reads
// as "unknown", which the panel shows as a problem.
//
// The world -> data centre map is static. It is the only way to group 85
// worlds under a heading, because the endpoint reports only world names.

import { MAX_ROWS, MAX_BODY_CHARS, PROVIDER_API_VERSION, plain, finalize } from "./Normalize.mjs";

// The 85 Lodestone worlds and their data centres.
export var WORLD_DC = {
  // Aether
  Adamantoise: "Aether",
  Cactuar: "Aether",
  Faerie: "Aether",
  Gilgamesh: "Aether",
  Jenova: "Aether",
  Midgardsormr: "Aether",
  Sargatanas: "Aether",
  Siren: "Aether",
  // Crystal
  Balmung: "Crystal",
  Brynhildr: "Crystal",
  Coeurl: "Crystal",
  Diabolos: "Crystal",
  Goblin: "Crystal",
  Malboro: "Crystal",
  Mateus: "Crystal",
  Zalera: "Crystal",
  // Dynamis
  Cuchulainn: "Dynamis",
  Golem: "Dynamis",
  Halicarnassus: "Dynamis",
  Kraken: "Dynamis",
  Maduin: "Dynamis",
  Marilith: "Dynamis",
  Rafflesia: "Dynamis",
  Seraph: "Dynamis",
  // Primal
  Behemoth: "Primal",
  Excalibur: "Primal",
  Exodus: "Primal",
  Famfrit: "Primal",
  Hyperion: "Primal",
  Lamia: "Primal",
  Leviathan: "Primal",
  Ultros: "Primal",
  // Chaos
  Cerberus: "Chaos",
  Louisoix: "Chaos",
  Moogle: "Chaos",
  Omega: "Chaos",
  Phantom: "Chaos",
  Ragnarok: "Chaos",
  Sagittarius: "Chaos",
  Spriggan: "Chaos",
  // Light
  Alpha: "Light",
  Lich: "Light",
  Odin: "Light",
  Phoenix: "Light",
  Raiden: "Light",
  Shiva: "Light",
  Twintania: "Light",
  Zodiark: "Light",
  // Materia
  Bismarck: "Materia",
  Ravana: "Materia",
  Sephirot: "Materia",
  Sophia: "Materia",
  Zurvan: "Materia",
  // Elemental
  Aegis: "Elemental",
  Atomos: "Elemental",
  Carbuncle: "Elemental",
  Garuda: "Elemental",
  Gungnir: "Elemental",
  Kujata: "Elemental",
  Tonberry: "Elemental",
  Typhon: "Elemental",
  // Gaia
  Alexander: "Gaia",
  Bahamut: "Gaia",
  Durandal: "Gaia",
  Fenrir: "Gaia",
  Ifrit: "Gaia",
  Ridill: "Gaia",
  Tiamat: "Gaia",
  Ultima: "Gaia",
  // Mana
  Anima: "Mana",
  Asura: "Mana",
  Chocobo: "Mana",
  Hades: "Mana",
  Ixion: "Mana",
  Masamune: "Mana",
  Pandaemonium: "Mana",
  Titan: "Mana",
  // Meteor
  Belias: "Meteor",
  Mandragora: "Meteor",
  Ramuh: "Meteor",
  Shinryu: "Meteor",
  Unicorn: "Meteor",
  Valefor: "Meteor",
  Yojimbo: "Meteor",
  Zeromus: "Meteor",
};

// The data centres, in the order they first appear in WORLD_DC.
//
// The order is fixed so the summary reads the same way every time: the
// Lodestone's own order, which is the order the worlds are listed in above.
// A data centre is only listed when the payload actually contains a world
// from it, so a fleet that has lost a whole data centre does not show an
// empty heading for it.
export var DC_ORDER = [
  "Aether",
  "Crystal",
  "Dynamis",
  "Primal",
  "Chaos",
  "Light",
  "Materia",
  "Elemental",
  "Gaia",
  "Mana",
  "Meteor",
];

// The group for a world that is in no data centre of the map.
//
// The map covers the 85 worlds the Lodestone publishes. A world outside it is
// a world the map has not caught up with, so it is grouped under "Other"
// rather than dropped: an ungrouped world would still be counted, but it
// would be counted nowhere on screen.
var OTHER_GROUP = "Other";

// The gate status is a second, separate service: it is the login queue, not a
// world. It is reported as its own row under the "Login" group.
var GATE_KEY = "gate";
var GATE_LABEL = "Login service";
var GATE_GROUP = "Login";

// The world status codes, as the Lodestone defines them.
//
// Only code 1 is a healthy world. Codes 2 and 3 are both maintenance --
// "partial maintenance" means some of the world's services are down, which
// is a world being worked on rather than an outage -- so they read the
// same. Any other code is not one this mapping knows, and it is never a
// healthy world: an unreadable code reads as "unknown", which the panel
// shows as a problem rather than hiding behind a softer label.
var WORLD_STATES = {
  1: "online",
  2: "maintenance",
  3: "maintenance",
};

function stateOf(value) {
  if (Object.prototype.hasOwnProperty.call(WORLD_STATES, value)) {
    return WORLD_STATES[value];
  }
  return "unknown";
}

// The gate status.
//
// Status 1 means the gate is open and the login queue is normal. Any other
// value means the gate is closed: the launcher refuses to log in through a
// closed gate. No separate "maintenance" code is published for the gate, so
// a closed gate reads as "unknown" -- the gate is not up, but nothing in the
// feed says why, and an unreadable row must not be presented as an outage.
function gateState(value) {
  return value === 1 ? "online" : "unknown";
}

// Parse the world status payload.
//
// Returns null for anything that cannot be believed: a body that is not
// JSON, a body that is not an object, an empty fleet, a non-numeric entry,
// or a fleet larger than the row cap.
export function parseFfxiv(payloads) {
  var input = payloads || {};
  var raw = input.current;

  if (typeof raw !== "string") return null;
  if (raw.length > MAX_BODY_CHARS) return null;

  var payload;
  try {
    payload = JSON.parse(raw);
  } catch (e) {
    return null;
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;

  var names = Object.keys(payload);
  if (names.length === 0) return null;
  if (names.length > MAX_ROWS) return null;

  var onlineCount = 0;
  var problems = [];

  // The per-data-centre tally, kept while the worlds are read.
  //
  // Every data centre that has at least one world in the payload gets an
  // entry, including the ones where every world is up: a heading that only
  // appears when something is wrong is a heading the reader cannot trust to
  // be there. The counts are the world's own: a world that is up counts as
  // up, a world that is in maintenance does not.
  var tally = {};
  var tallyOrder = [];

  for (var i = 0; i < names.length; i++) {
    var world = names[i];
    var value = payload[world];
    // A non-numeric entry means the payload is not what we think it is, so
    // the whole reading is refused rather than half-believed.
    if (typeof value !== "number" || !isFinite(value)) return null;

    var state = stateOf(value);

    var dc = WORLD_DC[world] || OTHER_GROUP;
    if (!Object.prototype.hasOwnProperty.call(tally, dc)) {
      tally[dc] = { online: 0, total: 0 };
      tallyOrder.push(dc);
    }
    tally[dc].total++;
    if (state === "online") tally[dc].online++;

    if (state === "online") {
      onlineCount++;
      continue;
    }
    problems.push({
      key: plain(world),
      label: plain(world),
      group: dc,
      state: state,
    });
  }

  // The groups, in the fixed data centre order. A data centre that is not
  // in the order (the "Other" bucket) comes last.
  var groups = [];
  for (var g = 0; g < DC_ORDER.length; g++) {
    var name = DC_ORDER[g];
    if (!Object.prototype.hasOwnProperty.call(tally, name)) continue;
    groups.push({
      key: plain(name),
      label: plain(name),
      online: tally[name].online,
      total: tally[name].total,
    });
  }
  for (var o = 0; o < tallyOrder.length; o++) {
    var other = tallyOrder[o];
    if (DC_ORDER.indexOf(other) !== -1) continue;
    groups.push({
      key: plain(other),
      label: plain(other),
      online: tally[other].online,
      total: tally[other].total,
    });
  }

  // The gate is optional and, when it is unusable, is simply ignored: a
  // missing login-service reading must not cost us the world reading.
  var gateRaw = input.gate;
  if (typeof gateRaw === "string" && gateRaw.length > 0 && gateRaw.length <= MAX_BODY_CHARS) {
    var gate = null;
    try {
      gate = JSON.parse(gateRaw);
    } catch (e) {
      gate = null;
    }
    if (gate && typeof gate === "object" && !Array.isArray(gate)) {
      var status = gate.status;
      if (typeof status === "number" && isFinite(status) && status !== 1) {
        // The gate is not counted in any data centre: it is the login queue,
        // not a world, and it is not part of any world's total.
        problems.push({
          key: GATE_KEY,
          label: GATE_LABEL,
          group: GATE_GROUP,
          state: gateState(status),
        });
      }
    }
  }

  return finalize({
    onlineCount: onlineCount,
    totalCount: names.length,
    problems: problems,
    groups: groups,
    message: "",
    maxRows: MAX_ROWS,
  });
}

export var ffxivProvider = {
  id: "ffxiv",
  name: "Final Fantasy XIV",
  shortName: "FFXIV",
  siteUrl: "https://na.finalfantasyxiv.com/lodestone/worldstatus/",
  icon: "",
  // The provider API version this provider was written against.
  apiVersion: PROVIDER_API_VERSION,
  requests: [
    {
      id: "current",
      url: "https://frontier.ffxiv.com/worldStatus/current_status.json",
    },
    {
      id: "gate",
      url: "https://frontier.ffxiv.com/worldStatus/gate_status.json",
      optional: true,
    },
  ],
  // No maintenance metadata, on purpose. The feed itself says when a world
  // is being worked on: codes 2 and 3 are maintenance, and there is no code
  // that means a world is plainly offline. A clock-based window has nothing
  // left to retag -- every reading is already the Lodestone's own word for
  // it -- so publishing one would be a routine the model could never act
  // on, and a reader of this file would rightly expect it to.
  maxRows: MAX_ROWS,
  maxBodyChars: MAX_BODY_CHARS,
  parse: parseFfxiv,
};

export default ffxivProvider;
