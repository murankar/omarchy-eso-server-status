// Provider for the Final Fantasy XIV world status.
//
// The Lodestone publishes one number per world. The number is a status code:
// 1 is the only value verified against the live endpoint today, and every
// other numeric code is treated as "not online" for now. The frontier API
// also publishes codes for maintenance windows and for worlds under review;
// those are not distinguished yet, so a maintenance window reads as an
// outage of that world. Handled in a later chunk once the codes are
// confirmed against a live maintenance.
//
// The world -> data centre map is static. It is the only way to group 85
// worlds under a heading, because the endpoint reports only world names.

import { MAX_ROWS, MAX_BODY_CHARS, plain, finalize } from "./Normalize.mjs";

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

// The gate status is a second, separate service: it is the login queue, not a
// world. It is reported as its own row under the "Login" group.
var GATE_KEY = "gate";
var GATE_LABEL = "Login service";
var GATE_GROUP = "Login";

// A world is online only on status 1. Every other numeric code is treated as
// not online; see the note at the top of this file.
function stateOf(value) {
  return value === 1 ? "online" : "offline";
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

  for (var i = 0; i < names.length; i++) {
    var world = names[i];
    var value = payload[world];
    // A non-numeric entry means the payload is not what we think it is, so
    // the whole reading is refused rather than half-believed.
    if (typeof value !== "number" || !isFinite(value)) return null;

    var state = stateOf(value);
    if (state === "online") {
      onlineCount++;
      continue;
    }
    problems.push({
      key: plain(world),
      label: plain(world),
      group: WORLD_DC[world] || "Other",
      state: state,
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
        problems.push({
          key: GATE_KEY,
          label: GATE_LABEL,
          group: GATE_GROUP,
          state: "offline",
        });
      }
    }
  }

  return finalize({
    onlineCount: onlineCount,
    totalCount: names.length,
    problems: problems,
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
  // When the worlds are usually down.
  //
  // FFXIV runs its weekly maintenance on Tuesday mornings, around 02:00 PST,
  // which is 10:00 UTC. The window is given its longest observed length (24
  // hours) because a maintenance that runs longer than expected is still a
  // maintenance -- and because the world status feed carries no message of
  // its own to corroborate it.
  //
  // So this window is the only evidence there is, and it is a hint: outside
  // it the worlds are simply offline, which is what an unscheduled outage
  // looks like.
  maintenance: {
    windows: [{ day: 2, startHour: 10, durationHours: 24 }],
  },
  maxRows: MAX_ROWS,
  maxBodyChars: MAX_BODY_CHARS,
  parse: parseFfxiv,
};

export default ffxivProvider;
