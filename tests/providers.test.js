/**
 * Tests for the Game Server Status 2.0 providers.
 *
 * Two layers:
 *
 *   1. Fixture contract tests (Chunk 0): pin the *shape* of the live API
 *      payloads captured as fixtures, so an upstream API change is noticed
 *      early.
 *   2. Provider parse tests (Chunk 1): feed those fixtures -- and mutated
 *      copies of them -- through the real parsers, and assert the normalized
 *      output the QML layer consumes.
 *
 * Every import below is resolved relative to this file, never to
 * process.cwd(), so the suite passes no matter where it is invoked from.
 *
 * Run with:
 *   node --test tests/providers.test.js
 */

import test, { before } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  MAX_ROWS,
  MAX_BODY_CHARS,
  MAX_GROUPS,
  PROVIDER_API_VERSION,
  plain,
  safeMessage,
  computeState,
  finalize,
} from "../providers/Normalize.mjs";
import { esoProvider, parseEso, parseEsoRows } from "../providers/Eso.mjs";
import { ffxivProvider, parseFfxiv, WORLD_DC, DC_ORDER } from "../providers/Ffxiv.mjs";
import { statuspageProvider, parseStatuspage } from "../providers/Statuspage.mjs";
import { wowProvider } from "../providers/Wow.mjs";
import {
  providers as registry,
  allProviders,
  byId,
  isCompatible,
} from "../providers/Registry.mjs";
import {
  applyMaintenance,
  inMaintenanceWindow,
  messageSuggestsMaintenance,
} from "../providers/Maintenance.mjs";

// Resolve fixtures relative to this test file, never to process.cwd(), so the
// suite passes no matter where it is invoked from.
const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = path.join(TESTS_DIR, "fixtures");
const PROVIDERS_DIR = path.join(TESTS_DIR, "..", "providers");

const FIXTURES = {
  eso: "eso-refresh.json",
  ffxivCurrent: "ffxiv-current-status.json",
  ffxivGate: "ffxiv-gate-status.json",
  // The status codes that are not "online": a world under maintenance, a
  // world at a code the mapping does not know, and a closed gate.
  ffxivCurrentMaintenance: "ffxiv-current-maintenance.json",
  ffxivCurrentUnknown: "ffxiv-current-unknown.json",
  ffxivGateClosed: "ffxiv-gate-closed.json",
  wowStatus: "wow-status.json",
  wowComponents: "wow-components.json",
};

function fixturePath(name) {
  return path.join(FIXTURES_DIR, name);
}

async function loadFixture(name) {
  const raw = await readFile(fixturePath(name), "utf8");
  return JSON.parse(raw);
}

// ---------------------------------------------------------------------------
// 1. Every fixture exists and parses as JSON
// ---------------------------------------------------------------------------

test("every fixture file exists", () => {
  for (const [key, name] of Object.entries(FIXTURES)) {
    const p = fixturePath(name);
    assert.ok(
      existsSync(p),
      `missing fixture for "${key}": ${p} (expected ${name})`,
    );
  }
});

test("every fixture parses as JSON", async () => {
  for (const [key, name] of Object.entries(FIXTURES)) {
    const raw = await readFile(fixturePath(name), "utf8");
    let parsed;
    assert.doesNotThrow(
      () => {
        parsed = JSON.parse(raw);
      },
      `fixture "${name}" (${key}) is not valid JSON`,
    );
    assert.ok(
      parsed && typeof parsed === "object",
      `fixture "${name}" (${key}) did not parse into an object`,
    );
  }
});

// ---------------------------------------------------------------------------
// 2. ESO — GET https://esoserverstatus.net/api/refresh
//    {"servers":{"PC-EU":true,"PC-NA":true,...},"message":""}
// ---------------------------------------------------------------------------

test("ESO refresh fixture has a servers object with the expected keys", async () => {
  const eso = await loadFixture(FIXTURES.eso);

  assert.ok(eso, "ESO fixture did not parse");
  assert.equal(typeof eso, "object");
  assert.ok(
    eso.servers && typeof eso.servers === "object" && !Array.isArray(eso.servers),
    "ESO fixture is missing a `servers` object",
  );

  for (const key of ["PC-NA", "PC-EU"]) {
    assert.ok(
      Object.prototype.hasOwnProperty.call(eso.servers, key),
      `ESO fixture is missing servers key "${key}" (got: ${Object.keys(eso.servers).join(", ")})`,
    );
  }
});

test("ESO refresh fixture server values are boolean-ish status flags", async () => {
  const eso = await loadFixture(FIXTURES.eso);
  const entries = Object.entries(eso.servers);

  assert.ok(entries.length > 0, "ESO fixture has no server entries");

  for (const [key, value] of entries) {
    const ok =
      typeof value === "boolean" ||
      value === 2 ||
      value === 1 ||
      value === 0;
    assert.ok(
      ok,
      `ESO server "${key}" has unexpected value ${JSON.stringify(value)} ` +
        `(expected a boolean, 0/1, or 2)`,
    );
  }
});

// ---------------------------------------------------------------------------
// 3. FFXIV — GET https://frontier.ffxiv.com/worldStatus/current_status.json
//    {"Atomos":1,"Bahamut":1,...}
// ---------------------------------------------------------------------------

test("FFXIV current status fixture is an object of numeric world entries", async () => {
  const current = await loadFixture(FIXTURES.ffxivCurrent);

  assert.ok(current, "FFXIV current fixture did not parse");
  assert.equal(typeof current, "object");
  assert.ok(!Array.isArray(current), "FFXIV current fixture should be a plain object");

  const entries = Object.entries(current);
  assert.ok(
    entries.length >= 50,
    `FFXIV current fixture should contain many world entries, got ${entries.length}`,
  );

  for (const [world, value] of entries) {
    assert.equal(
      typeof value,
      "number",
      `FFXIV world "${world}" should map to a number, got ${JSON.stringify(value)}`,
    );
  }
});

test("FFXIV current status fixture includes Gilgamesh", async () => {
  const current = await loadFixture(FIXTURES.ffxivCurrent);
  assert.ok(
    Object.prototype.hasOwnProperty.call(current, "Gilgamesh"),
    `FFXIV current fixture is missing "Gilgamesh" (got: ${Object.keys(current).join(", ")})`,
  );
  assert.equal(typeof current.Gilgamesh, "number");
});

// ---------------------------------------------------------------------------
// 4. FFXIV — GET https://frontier.ffxiv.com/worldStatus/gate_status.json
//    {"status":1}
// ---------------------------------------------------------------------------

test("FFXIV gate status fixture has a numeric status", async () => {
  const gate = await loadFixture(FIXTURES.ffxivGate);

  assert.ok(gate, "FFXIV gate fixture did not parse");
  assert.equal(typeof gate, "object");
  assert.ok(
    Object.prototype.hasOwnProperty.call(gate, "status"),
    `FFXIV gate fixture is missing "status" (got keys: ${Object.keys(gate).join(", ")})`,
  );
  assert.equal(
    typeof gate.status,
    "number",
    `FFXIV gate "status" should be numeric, got ${JSON.stringify(gate.status)}`,
  );
});

// ---------------------------------------------------------------------------
// 5. WoW — GET https://worldofwarcraft.statuspage.io/api/v2/status.json
//    {"status":{"indicator":"none","description":"All Systems Operational"}, ...}
// ---------------------------------------------------------------------------

test("WoW status fixture has status.indicator", async () => {
  const wow = await loadFixture(FIXTURES.wowStatus);

  assert.ok(wow, "WoW status fixture did not parse");
  assert.ok(wow.status, "WoW status fixture is missing the `status` object");
  assert.equal(
    typeof wow.status.indicator,
    "string",
    `WoW status.indicator should be a string, got ${JSON.stringify(wow.status.indicator)}`,
  );
  assert.ok(
    wow.status.indicator.length > 0,
    "WoW status.indicator should not be empty",
  );
});

// ---------------------------------------------------------------------------
// 6. WoW — GET https://worldofwarcraft.statuspage.io/api/v2/components.json
//    {"components":[{"id":"...","name":"Realm Status",...}], ...}
// ---------------------------------------------------------------------------

test("WoW components fixture has a components array", async () => {
  const wow = await loadFixture(FIXTURES.wowComponents);

  assert.ok(wow, "WoW components fixture did not parse");
  assert.ok(Array.isArray(wow.components), "WoW components fixture is missing the `components` array");
  assert.ok(wow.components.length > 0, "WoW components array is empty");
});

test("WoW components fixture contains a component named \"Realm Status\"", async () => {
  const wow = await loadFixture(FIXTURES.wowComponents);
  const names = wow.components.map((c) => c && c.name);
  assert.ok(
    names.includes("Realm Status"),
    `WoW components fixture is missing a "Realm Status" component (got: ${names.join(", ")})`,
  );
});

// ---------------------------------------------------------------------------
// Chunk 1 — provider parse tests.
//
// The parsers are pure functions over raw response text, so every test here
// is a payload in and a normalized result out. Mutations are applied to a
// *copy* of the fixture data so the fixture files stay untouched.
// ---------------------------------------------------------------------------

// A deep-ish copy of a JSON fixture, so a mutation never writes through to
// the shared fixture object.
function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function esoPayload(mutate) {
  const data = clone(FIXTURE_DATA.eso);
  if (mutate) mutate(data);
  return JSON.stringify(data);
}

function ffxivPayload(mutate) {
  const data = clone(FIXTURE_DATA.ffxivCurrent);
  if (mutate) mutate(data);
  return JSON.stringify(data);
}

// The payload of one of the FFXIV status fixtures, as the raw text the
// provider would receive.
function ffxivFixturePayload(key) {
  return JSON.stringify(FIXTURE_DATA[key]);
}

function wowPayloads(mutateComponents, mutateStatus) {
  const components = clone(FIXTURE_DATA.wowComponents);
  const status = clone(FIXTURE_DATA.wowStatus);
  if (mutateComponents) mutateComponents(components);
  if (mutateStatus) mutateStatus(status);
  return { status: JSON.stringify(status), components: JSON.stringify(components) };
}

// The fixture data, loaded once, so the mutation helpers above can copy it.
const FIXTURE_DATA = {
  eso: null,
  ffxivCurrent: null,
  ffxivGate: null,
  ffxivCurrentMaintenance: null,
  ffxivCurrentUnknown: null,
  ffxivGateClosed: null,
  wowStatus: null,
  wowComponents: null,
};

// Loaded before any Chunk 1 test runs, so a parse test can start from a known
// payload without each test re-reading the file.
before(async () => {
  FIXTURE_DATA.eso = await loadFixture(FIXTURES.eso);
  FIXTURE_DATA.ffxivCurrent = await loadFixture(FIXTURES.ffxivCurrent);
  FIXTURE_DATA.ffxivGate = await loadFixture(FIXTURES.ffxivGate);
  FIXTURE_DATA.ffxivCurrentMaintenance = await loadFixture(FIXTURES.ffxivCurrentMaintenance);
  FIXTURE_DATA.ffxivCurrentUnknown = await loadFixture(FIXTURES.ffxivCurrentUnknown);
  FIXTURE_DATA.ffxivGateClosed = await loadFixture(FIXTURES.ffxivGateClosed);
  FIXTURE_DATA.wowStatus = await loadFixture(FIXTURES.wowStatus);
  FIXTURE_DATA.wowComponents = await loadFixture(FIXTURES.wowComponents);
});

// ---------------------------------------------------------------------------
// 7. Normalize helpers
// ---------------------------------------------------------------------------

test("Normalize exposes the row and body caps", () => {
  assert.equal(MAX_ROWS, 256);
  assert.equal(MAX_BODY_CHARS, 65536);
});

test("plain strips markup and control characters", () => {
  assert.equal(plain("<script>alert(1)</script>"), "scriptalert1script");
  assert.equal(plain("PC<b>NA"), "PCbNA");
  assert.equal(plain("a\u0000b\u001fc"), "abc");
  assert.equal(plain("with\ttab"), "withtab");
});

test("plain keeps dots, hyphens, underscores and spaces", () => {
  assert.equal(plain("PC-NA"), "PC-NA");
  assert.equal(plain("World of Warcraft"), "World of Warcraft");
  assert.equal(plain("a.b_c-d e"), "a.b_c-d e");
});

test("plain falls back to Unknown for empty and stripped input", () => {
  assert.equal(plain(""), "Unknown");
  assert.equal(plain(null), "Unknown");
  assert.equal(plain(undefined), "Unknown");
  assert.equal(plain("<></>"), "Unknown");
  assert.equal(plain("***"), "Unknown");
});

test("safeMessage removes control characters and collapses whitespace", () => {
  assert.equal(safeMessage("hello\n\tworld"), "hello world");
  assert.equal(safeMessage("  padded  "), "padded");
  assert.equal(safeMessage("a\u0000b"), "a b");
  assert.equal(safeMessage(null), "");
});

test("safeMessage caps the length at 200 characters", () => {
  const long = "x".repeat(500);
  assert.equal(safeMessage(long).length, 200);
  assert.equal(safeMessage(long), "x".repeat(200));
});

test("computeState maps to the allowed state set", () => {
  assert.equal(computeState("online"), "online");
  assert.equal(computeState("offline"), "offline");
  assert.equal(computeState("issues"), "issues");
  assert.equal(computeState("maintenance"), "maintenance");
  assert.equal(computeState("unknown"), "unknown");
  assert.equal(computeState("nonsense"), "unknown");
  assert.equal(computeState(undefined), "unknown");
  assert.equal(computeState("ONLINE"), "online");
});

test("finalize rejects invalid counts", () => {
  assert.equal(finalize({ onlineCount: 0, totalCount: 0 }), null);
  assert.equal(finalize({ onlineCount: 1, totalCount: -1 }), null);
  assert.equal(finalize({ onlineCount: -1, totalCount: 5 }), null);
  assert.equal(finalize({ onlineCount: "3", totalCount: "5" }), null);
  assert.equal(finalize({ onlineCount: 1.5, totalCount: 5 }), null);
  assert.equal(finalize({ onlineCount: 1, totalCount: 5, maxRows: 4 }), null);
  assert.equal(finalize({}), null);
});

test("finalize clamps onlineCount to totalCount and drops online problems", () => {
  const result = finalize({
    onlineCount: 9,
    totalCount: 5,
    problems: [
      { key: "a", label: "A", group: "G", state: "online" },
      { key: "b", label: "B", group: "G", state: "offline" },
    ],
  });
  assert.ok(result);
  assert.equal(result.onlineCount, 5);
  assert.equal(result.problems.length, 1);
  assert.equal(result.problems[0].key, "b");
});

test("finalize returns green, orange and red by the documented rule", () => {
  const green = finalize({ onlineCount: 3, totalCount: 3, problems: [] });
  assert.equal(green.status, "green");

  const orange = finalize({
    onlineCount: 2,
    totalCount: 3,
    problems: [{ key: "a", label: "A", group: "G", state: "offline" }],
  });
  assert.equal(orange.status, "orange");

  const red = finalize({
    onlineCount: 0,
    totalCount: 2,
    problems: [
      { key: "a", label: "A", group: "G", state: "offline" },
      { key: "b", label: "B", group: "G", state: "offline" },
    ],
  });
  assert.equal(red.status, "red");
});

test("finalize treats issues and maintenance as orange, not red", () => {
  const issues = finalize({
    onlineCount: 0,
    totalCount: 1,
    problems: [{ key: "a", label: "A", group: "G", state: "issues" }],
  });
  assert.equal(issues.status, "orange");

  const maintenance = finalize({
    onlineCount: 0,
    totalCount: 1,
    problems: [{ key: "a", label: "A", group: "G", state: "maintenance" }],
  });
  assert.equal(maintenance.status, "orange");

  const unknown = finalize({
    onlineCount: 0,
    totalCount: 1,
    problems: [{ key: "a", label: "A", group: "G", state: "unknown" }],
  });
  assert.equal(unknown.status, "orange");
});

test("finalize dedupes problems and sanitizes their fields", () => {
  const result = finalize({
    onlineCount: 1,
    totalCount: 2,
    problems: [
      { key: "a<b>", label: "<i>Label</i>", group: "<g>", state: "offline" },
      { key: "ab", label: "Other", group: "G", state: "offline" },
    ],
  });
  assert.ok(result);
  // "a<b>" sanitizes to "ab", which collides with the second entry.
  assert.equal(result.problems.length, 1);
  assert.equal(result.problems[0].label, "iLabeli");
  assert.equal(result.problems[0].group, "g");
});

test("finalize limits the problem list to maxRows", () => {
  const problems = [];
  for (let i = 0; i < 300; i++) {
    problems.push({ key: `k${i}`, label: `L${i}`, group: "G", state: "offline" });
  }
  // The fleet itself has to fit inside maxRows, so the reading is refused
  // before the problem list is even looked at.
  assert.equal(
    finalize({ onlineCount: 0, totalCount: 300, problems, maxRows: 256 }),
    null,
  );

  const result = finalize({
    onlineCount: 0,
    totalCount: 256,
    problems: problems.slice(0, 300),
    maxRows: 256,
  });
  assert.ok(result);
  assert.equal(result.problems.length, 256);
});

test("finalize keeps an empty group empty", () => {
  const result = finalize({
    onlineCount: 0,
    totalCount: 1,
    problems: [{ key: "a", label: "A", group: "", state: "offline" }],
  });
  assert.ok(result);
  assert.equal(result.problems[0].group, "");
});

test("finalize bounds the message", () => {
  const result = finalize({
    onlineCount: 1,
    totalCount: 1,
    problems: [],
    message: "y".repeat(400),
  });
  assert.ok(result);
  assert.equal(result.message.length, 200);
});

// ---------------------------------------------------------------------------
// 8. ESO provider
// ---------------------------------------------------------------------------

test("ESO fixture parses green with 7/7 and no problems", () => {
  const result = parseEso({ refresh: esoPayload() });
  assert.ok(result, "ESO fixture should parse");
  assert.equal(result.ok, true);
  assert.equal(result.status, "green");
  assert.equal(result.onlineCount, 7);
  assert.equal(result.totalCount, 7);
  assert.deepEqual(result.problems, []);
  assert.equal(typeof result.message, "string");
});

test("ESO provider object has the documented shape", () => {
  assert.equal(esoProvider.id, "eso");
  assert.equal(esoProvider.name, "Elder Scrolls Online");
  assert.equal(esoProvider.shortName, "ESO");
  assert.equal(esoProvider.siteUrl, "https://esoserverstatus.net/");
  assert.equal(esoProvider.apiVersion, PROVIDER_API_VERSION);
  assert.equal(esoProvider.maxRows, 256);
  assert.equal(esoProvider.maxBodyChars, 65536);
  assert.equal(typeof esoProvider.parse, "function");
  assert.equal(esoProvider.requests.length, 1);
  assert.equal(esoProvider.requests[0].id, "refresh");
  assert.equal(esoProvider.requests[0].url, "https://esoserverstatus.net/api/refresh");
});

test("ESO one server offline gives one problem and orange", () => {
  const result = parseEso({
    refresh: esoPayload((d) => {
      d.servers["PC-NA"] = false;
    }),
  });
  assert.ok(result);
  assert.equal(result.status, "orange");
  assert.equal(result.onlineCount, 6);
  assert.equal(result.totalCount, 7);
  assert.equal(result.problems.length, 1);

  const problem = result.problems[0];
  assert.equal(problem.key, "PC-NA");
  assert.equal(problem.label, "PC");
  assert.equal(problem.group, "NA");
  assert.equal(problem.state, "offline");
});

test("ESO a server with status 2 is issues, not offline", () => {
  const result = parseEso({
    refresh: esoPayload((d) => {
      d.servers["PC-NA"] = 2;
    }),
  });
  assert.ok(result);
  assert.equal(result.status, "orange");
  assert.equal(result.onlineCount, 6);
  assert.equal(result.totalCount, 7);
  assert.equal(result.problems.length, 1);
  assert.equal(result.problems[0].state, "issues");
  assert.equal(result.problems[0].label, "PC");
  assert.equal(result.problems[0].group, "NA");
});

test("ESO all servers at status 2 is orange, not red", () => {
  const result = parseEso({
    refresh: esoPayload((d) => {
      for (const key of Object.keys(d.servers)) d.servers[key] = 2;
    }),
  });
  assert.ok(result);
  assert.equal(result.status, "orange");
  assert.equal(result.onlineCount, 0);
  assert.equal(result.totalCount, 7);
  assert.equal(result.problems.length, 7);
  for (const problem of result.problems) assert.equal(problem.state, "issues");
});

test("ESO all servers offline is red with 7 problems", () => {
  const result = parseEso({
    refresh: esoPayload((d) => {
      for (const key of Object.keys(d.servers)) d.servers[key] = false;
    }),
  });
  assert.ok(result);
  assert.equal(result.status, "red");
  assert.equal(result.onlineCount, 0);
  assert.equal(result.totalCount, 7);
  assert.equal(result.problems.length, 7);
  for (const problem of result.problems) assert.equal(problem.state, "offline");
});

test("ESO keeps the test server's own name and gives it its own group", () => {
  const result = parseEso({
    refresh: esoPayload((d) => {
      d.servers["PC-PTS"] = false;
    }),
  });
  assert.ok(result);
  const problem = result.problems.find((p) => p.key === "PC-PTS");
  assert.ok(problem, "PC-PTS should be reported as a problem");
  assert.equal(problem.label, "PC-PTS");
  assert.equal(problem.group, "Public Test Server");
});

test("ESO maps PS4 to PlayStation and keeps XBOX and PC as they are", () => {
  const result = parseEso({
    refresh: esoPayload((d) => {
      d.servers["PS4-NA"] = false;
      d.servers["XBOX-EU"] = false;
    }),
  });
  assert.ok(result);
  const ps4 = result.problems.find((p) => p.key === "PS4-NA");
  const xbox = result.problems.find((p) => p.key === "XBOX-EU");
  assert.equal(ps4.label, "PlayStation");
  assert.equal(ps4.group, "NA");
  assert.equal(xbox.label, "XBOX");
  assert.equal(xbox.group, "EU");
});

test("ESO sanitizes a markup-shaped key so it cannot reach the label", () => {
  const result = parseEso({
    refresh: esoPayload((d) => {
      d.servers["<img src=x onerror=alert(1)>-NA"] = false;
    }),
  });
  assert.ok(result);
  const problem = result.problems.find((p) => p.key.includes("onerror"));
  assert.ok(problem, "the hostile key should still be reported");
  assert.ok(!problem.key.includes("<"), `key contains "<": ${problem.key}`);
  assert.ok(!problem.key.includes(">"), `key contains ">": ${problem.key}`);
  assert.ok(!problem.label.includes("<"), `label contains "<": ${problem.label}`);
  assert.ok(!problem.label.includes(">"), `label contains ">": ${problem.label}`);
});

test("ESO carries the payload message through safeMessage", () => {
  const result = parseEso({
    refresh: esoPayload((d) => {
      d.message = "Scheduled maintenance\nhappening";
    }),
  });
  assert.ok(result);
  assert.equal(result.message, "Scheduled maintenance happening");
});

test("ESO returns null for malformed payloads", () => {
  assert.equal(parseEso({}), null, "missing refresh payload");
  assert.equal(parseEso({ refresh: "not json" }), null, "invalid JSON");
  assert.equal(parseEso({ refresh: "null" }), null, "JSON null");
  assert.equal(parseEso({ refresh: "[]" }), null, "JSON array");
  assert.equal(parseEso({ refresh: JSON.stringify({ message: "no servers" }) }), null, "missing servers");
  assert.equal(
    parseEso({ refresh: JSON.stringify({ servers: [] }) }),
    null,
    "servers is an array",
  );
  assert.equal(
    parseEso({ refresh: JSON.stringify({ servers: {} }) }),
    null,
    "servers is empty",
  );
  assert.equal(parseEso({ refresh: undefined }), null, "undefined payload");
  assert.equal(parseEso({ refresh: 42 }), null, "non-string payload");
});

test("ESO returns null for an oversized body", () => {
  const oversized = "x".repeat(MAX_BODY_CHARS + 1);
  assert.equal(parseEso({ refresh: oversized }), null);
});

test("ESO returns null for more than 256 servers", () => {
  const servers = {};
  for (let i = 0; i < 257; i++) servers[`PC-${i}`] = true;
  assert.equal(parseEso({ refresh: JSON.stringify({ servers }) }), null);
});

test("ESO accepts exactly 256 servers", () => {
  const servers = {};
  for (let i = 0; i < 256; i++) servers[`PC-${i}`] = true;
  const result = parseEso({ refresh: JSON.stringify({ servers }) });
  assert.ok(result);
  assert.equal(result.totalCount, 256);
  assert.equal(result.status, "green");
});

// ---------------------------------------------------------------------------
// 8b. ESO legacy rows (parseEsoRows)
// ---------------------------------------------------------------------------

test("parseEsoRows returns one row per server, all online for the fixture", () => {
  const rows = parseEsoRows(esoPayload());
  assert.ok(rows, "parseEsoRows should return rows for the fixture");
  assert.equal(rows.length, 7, `expected 7 rows, got ${rows.length}`);
  for (const row of rows) {
    assert.equal(typeof row.name, "string");
    assert.equal(row.state, "online");
  }
});

test("parseEsoRows keeps the raw payload key as the name", () => {
  const rows = parseEsoRows(
    esoPayload((d) => {
      d.servers["PS4-NA"] = false;
      d.servers["PC-NA"] = 2;
    }),
  );
  assert.ok(rows);
  const byName = new Map(rows.map((r) => [r.name, r.state]));
  // The raw key, never the display label: `mutedServers` is a list of exactly
  // these keys, so rewriting one would change what an existing setting means.
  assert.equal(byName.get("PS4-NA"), "offline");
  assert.equal(byName.get("PC-NA"), "issues");
  assert.ok(byName.has("PC-EU"), "the raw key should be present verbatim");
});

test("parseEsoRows returns rows in payload order", () => {
  const raw = JSON.stringify({
    servers: { "ZZZ-NA": true, "AAA-NA": false },
  });
  const rows = parseEsoRows(raw);
  assert.ok(rows);
  assert.deepEqual(
    rows.map((r) => r.name),
    ["ZZZ-NA", "AAA-NA"],
    "rows should follow the order the keys appear in the document",
  );
  assert.deepEqual(
    rows.map((r) => r.state),
    ["online", "offline"],
  );
});

test("parseEsoRows returns null for malformed payloads", () => {
  assert.equal(parseEsoRows(undefined), null, "undefined payload");
  assert.equal(parseEsoRows(null), null, "null payload");
  assert.equal(parseEsoRows(42), null, "non-string payload");
  assert.equal(parseEsoRows("not json"), null, "invalid JSON");
  assert.equal(parseEsoRows("[]"), null, "JSON array");
  assert.equal(parseEsoRows(JSON.stringify({ message: "no servers" })), null, "missing servers");
  assert.equal(parseEsoRows(JSON.stringify({ servers: [] })), null, "servers is an array");
  assert.equal(parseEsoRows(JSON.stringify({ servers: {} })), null, "servers is empty");
});

test("parseEsoRows returns null for an oversized body", () => {
  assert.equal(parseEsoRows("x".repeat(MAX_BODY_CHARS + 1)), null);
});

test("parseEsoRows returns null for more than 256 servers", () => {
  const servers = {};
  for (let i = 0; i < 257; i++) servers[`PC-${i}`] = true;
  assert.equal(parseEsoRows(JSON.stringify({ servers })), null);
});

// ---------------------------------------------------------------------------
// 9. FFXIV provider
// ---------------------------------------------------------------------------

test("FFXIV fixture parses green with 85/85 and no problems", () => {
  const result = parseFfxiv({
    current: ffxivPayload(),
    gate: JSON.stringify(FIXTURE_DATA.ffxivGate),
  });
  assert.ok(result, "FFXIV fixture should parse");
  assert.equal(result.ok, true);
  assert.equal(result.status, "green");
  assert.equal(result.onlineCount, 85);
  assert.equal(result.totalCount, 85);
  assert.deepEqual(result.problems, []);
});

test("FFXIV provider object has the documented shape", () => {
  assert.equal(ffxivProvider.id, "ffxiv");
  assert.equal(ffxivProvider.name, "Final Fantasy XIV");
  assert.equal(ffxivProvider.shortName, "FFXIV");
  assert.equal(ffxivProvider.siteUrl, "https://na.finalfantasyxiv.com/lodestone/worldstatus/");
  assert.equal(ffxivProvider.apiVersion, PROVIDER_API_VERSION);
  assert.equal(ffxivProvider.maxRows, 256);
  assert.equal(ffxivProvider.maxBodyChars, 65536);
  assert.equal(typeof ffxivProvider.parse, "function");
  assert.equal(ffxivProvider.requests.length, 2);
  assert.equal(ffxivProvider.requests[0].id, "current");
  assert.equal(ffxivProvider.requests[0].url, "https://frontier.ffxiv.com/worldStatus/current_status.json");
  assert.equal(ffxivProvider.requests[0].optional, undefined);
  assert.equal(ffxivProvider.requests[1].id, "gate");
  assert.equal(ffxivProvider.requests[1].url, "https://frontier.ffxiv.com/worldStatus/gate_status.json");
  assert.equal(ffxivProvider.requests[1].optional, true);
});

test("FFXIV the world map covers every world in the fixture", () => {
  const worlds = Object.keys(FIXTURE_DATA.ffxivCurrent);
  for (const world of worlds) {
    assert.ok(
      Object.prototype.hasOwnProperty.call(WORLD_DC, world),
      `WORLD_DC is missing "${world}"`,
    );
  }
  assert.equal(Object.keys(WORLD_DC).length, 85);
});

test("FFXIV the maintenance fixture gives one maintenance problem", () => {
  const result = parseFfxiv({
    current: ffxivFixturePayload("ffxivCurrentMaintenance"),
    gate: JSON.stringify(FIXTURE_DATA.ffxivGate),
  });
  assert.ok(result, "the maintenance fixture should parse");
  assert.equal(result.status, "orange");
  assert.equal(result.onlineCount, 84);
  assert.equal(result.totalCount, 85);
  assert.equal(result.problems.length, 1);

  const problem = result.problems[0];
  assert.equal(problem.key, "Gilgamesh");
  assert.equal(problem.label, "Gilgamesh");
  assert.equal(problem.group, "Aether");
  assert.equal(problem.state, "maintenance");
});

test("FFXIV the unknown fixture gives one maintenance and one unknown problem", () => {
  const result = parseFfxiv({
    current: ffxivFixturePayload("ffxivCurrentUnknown"),
    gate: JSON.stringify(FIXTURE_DATA.ffxivGate),
  });
  assert.ok(result, "the unknown fixture should parse");
  assert.equal(result.status, "orange");
  assert.equal(result.onlineCount, 83);
  assert.equal(result.totalCount, 85);
  assert.equal(result.problems.length, 2);

  const byKey = new Map(result.problems.map((p) => [p.key, p]));
  assert.equal(byKey.get("Gilgamesh").state, "maintenance");
  assert.equal(byKey.get("Gilgamesh").group, "Aether");
  assert.equal(byKey.get("Zalera").state, "unknown");
  assert.equal(byKey.get("Zalera").group, "Crystal");
});

test("FFXIV the closed gate fixture adds a Login service problem", () => {
  const result = parseFfxiv({
    current: ffxivFixturePayload("ffxivCurrent"),
    gate: JSON.stringify(FIXTURE_DATA.ffxivGateClosed),
  });
  assert.ok(result);
  assert.equal(result.status, "orange");
  assert.equal(result.problems.length, 1);

  const problem = result.problems[0];
  assert.equal(problem.key, "gate");
  assert.equal(problem.label, "Login service");
  assert.equal(problem.group, "Login");
  assert.equal(problem.state, "unknown");
});

test("FFXIV the all-online fixture is unchanged by the new mapping", () => {
  const result = parseFfxiv({
    current: ffxivFixturePayload("ffxivCurrent"),
    gate: JSON.stringify(FIXTURE_DATA.ffxivGate),
  });
  assert.ok(result);
  assert.equal(result.status, "green");
  assert.equal(result.onlineCount, 85);
  assert.equal(result.totalCount, 85);
  assert.deepEqual(result.problems, []);
});

test("FFXIV a world under maintenance gives one problem and orange", () => {
  // Code 3 is Maintenance in the Lodestone's own legend.
  const result = parseFfxiv({
    current: ffxivPayload((d) => {
      d.Gilgamesh = 3;
    }),
    gate: JSON.stringify(FIXTURE_DATA.ffxivGate),
  });
  assert.ok(result);
  assert.equal(result.status, "orange");
  assert.equal(result.onlineCount, 84);
  assert.equal(result.totalCount, 85);
  assert.equal(result.problems.length, 1);

  const problem = result.problems[0];
  assert.equal(problem.key, "Gilgamesh");
  assert.equal(problem.label, "Gilgamesh");
  assert.equal(problem.group, "Aether");
  assert.equal(problem.state, "maintenance");
});

test("FFXIV a world in partial maintenance is also maintenance", () => {
  // Code 2 is Partial Maintenance in the Lodestone's own legend. The world
  // is being worked on, which is a maintenance and not an outage.
  const result = parseFfxiv({
    current: ffxivPayload((d) => {
      d.Gilgamesh = 2;
    }),
    gate: JSON.stringify(FIXTURE_DATA.ffxivGate),
  });
  assert.ok(result);
  assert.equal(result.status, "orange");
  assert.equal(result.onlineCount, 84);
  assert.equal(result.problems.length, 1);
  assert.equal(result.problems[0].key, "Gilgamesh");
  assert.equal(result.problems[0].state, "maintenance");
});

test("FFXIV an unknown status code is unknown, and is a problem", () => {
  // A code the mapping does not know is never a healthy world, and never a
  // plain outage: it is an unreadable reading, which is worth showing.
  const result = parseFfxiv({
    current: ffxivPayload((d) => {
      d.Gilgamesh = 9;
    }),
    gate: JSON.stringify(FIXTURE_DATA.ffxivGate),
  });
  assert.ok(result);
  assert.equal(result.status, "orange");
  assert.equal(result.onlineCount, 84);
  assert.equal(result.totalCount, 85);
  assert.equal(result.problems.length, 1);

  const problem = result.problems[0];
  assert.equal(problem.key, "Gilgamesh");
  assert.equal(problem.group, "Aether");
  assert.equal(problem.state, "unknown");
});

test("FFXIV every unknown status code is unknown, never online", () => {
  for (const code of [0, 4, 7, 99, -1]) {
    const result = parseFfxiv({
      current: ffxivPayload((d) => {
        d.Gilgamesh = code;
      }),
      gate: JSON.stringify(FIXTURE_DATA.ffxivGate),
    });
    assert.ok(result, `code ${code} should still parse`);
    assert.equal(result.onlineCount, 84, `code ${code} must not count as online`);
    assert.equal(result.problems[0].state, "unknown", `code ${code} should be unknown`);
  }
});

test("FFXIV all worlds at an unknown code is orange with 85 problems", () => {
  const result = parseFfxiv({
    current: ffxivPayload((d) => {
      for (const key of Object.keys(d)) d[key] = 0;
    }),
    gate: JSON.stringify(FIXTURE_DATA.ffxivGate),
  });
  assert.ok(result);
  // An unreadable fleet is not a plain outage: "unknown" is not "offline",
  // so the bar is amber rather than red.
  assert.equal(result.status, "orange");
  assert.equal(result.onlineCount, 0);
  assert.equal(result.totalCount, 85);
  assert.equal(result.problems.length, 85);
  for (const problem of result.problems) {
    assert.equal(problem.state, "unknown");
    assert.ok(problem.group, `problem ${problem.key} has an empty group`);
    assert.notEqual(problem.group, "Other", `problem ${problem.key} fell through to "Other"`);
  }
});

test("FFXIV all worlds under maintenance is orange with 85 problems", () => {
  const result = parseFfxiv({
    current: ffxivPayload((d) => {
      for (const key of Object.keys(d)) d[key] = 3;
    }),
    gate: JSON.stringify(FIXTURE_DATA.ffxivGate),
  });
  assert.ok(result);
  assert.equal(result.status, "orange");
  assert.equal(result.onlineCount, 0);
  assert.equal(result.totalCount, 85);
  assert.equal(result.problems.length, 85);
  for (const problem of result.problems) {
    assert.equal(problem.state, "maintenance");
  }
});

test("FFXIV a closed gate adds a Login service problem", () => {
  const result = parseFfxiv({
    current: ffxivPayload(),
    gate: JSON.stringify(FIXTURE_DATA.ffxivGateClosed),
  });
  assert.ok(result);
  assert.equal(result.status, "orange");
  assert.equal(result.onlineCount, 85);
  assert.equal(result.totalCount, 85);
  assert.equal(result.problems.length, 1);

  const problem = result.problems[0];
  assert.equal(problem.key, "gate");
  assert.equal(problem.label, "Login service");
  assert.equal(problem.group, "Login");
  // The gate is closed, but nothing in the feed says why, so the row is
  // "unknown" rather than a plain outage.
  assert.equal(problem.state, "unknown");
});

test("FFXIV a closed gate is not counted in any data centre", () => {
  const result = parseFfxiv({
    current: ffxivPayload(),
    gate: JSON.stringify(FIXTURE_DATA.ffxivGateClosed),
  });
  assert.ok(result);
  const total = result.groups.reduce((sum, group) => sum + group.total, 0);
  const online = result.groups.reduce((sum, group) => sum + group.online, 0);
  assert.equal(total, result.totalCount);
  assert.equal(online, result.onlineCount);
  assert.equal(result.groups.length, DC_ORDER.length);
});

test("FFXIV a healthy gate adds no problem", () => {
  const result = parseFfxiv({
    current: ffxivPayload(),
    gate: JSON.stringify({ status: 1 }),
  });
  assert.ok(result);
  assert.equal(result.status, "green");
  assert.deepEqual(result.problems, []);
});

test("FFXIV ignores a malformed gate instead of failing the provider", () => {
  for (const gate of ["not json", "{}", "[]", "null", ""]) {
    const result = parseFfxiv({ current: ffxivPayload(), gate });
    assert.ok(result, `gate ${JSON.stringify(gate)} should not fail the provider`);
    assert.equal(result.status, "green");
    assert.deepEqual(result.problems, []);
  }
});

test("FFXIV works with no gate payload at all", () => {
  const result = parseFfxiv({ current: ffxivPayload() });
  assert.ok(result);
  assert.equal(result.status, "green");
  assert.deepEqual(result.problems, []);
});

test("FFXIV returns null for malformed current payloads", () => {
  assert.equal(parseFfxiv({}), null, "missing current payload");
  assert.equal(parseFfxiv({ current: "not json" }), null, "invalid JSON");
  assert.equal(parseFfxiv({ current: "[]" }), null, "JSON array");
  assert.equal(parseFfxiv({ current: "{}" }), null, "empty object");
  assert.equal(parseFfxiv({ current: JSON.stringify({ Gilgamesh: "1" }) }), null, "non-numeric value");
  assert.equal(parseFfxiv({ current: 42 }), null, "non-string payload");
});

test("FFXIV returns null for an oversized current payload", () => {
  const oversized = "x".repeat(MAX_BODY_CHARS + 1);
  assert.equal(parseFfxiv({ current: oversized }), null);
});

test("FFXIV returns null for more than 256 worlds", () => {
  const worlds = {};
  for (let i = 0; i < 257; i++) worlds[`World${i}`] = 1;
  assert.equal(parseFfxiv({ current: JSON.stringify(worlds) }), null);
});

// ---------------------------------------------------------------------------
// 9b. The per-data-centre summary
//
// A group is a heading with a count under it. FFXIV is the one provider that
// reports them, because the Lodestone's worlds are grouped by data centre and
// nothing else in the panel knows that grouping.
// ---------------------------------------------------------------------------

test("FFXIV reports a group per data centre, in the fixed order", () => {
  const result = parseFfxiv({
    current: ffxivPayload(),
    gate: JSON.stringify(FIXTURE_DATA.ffxivGate),
  });
  assert.ok(result);
  assert.ok(Array.isArray(result.groups));
  assert.deepEqual(
    result.groups.map((g) => g.key),
    DC_ORDER,
  );
  assert.deepEqual(
    result.groups.map((g) => g.label),
    DC_ORDER,
  );
});

test("FFXIV the all-online fixture gives every data centre its own count", () => {
  const result = parseFfxiv({
    current: ffxivPayload(),
    gate: JSON.stringify(FIXTURE_DATA.ffxivGate),
  });
  assert.ok(result);
  const byKey = new Map(result.groups.map((g) => [g.key, g]));

  // The counts come from the static map: eight worlds per data centre,
  // except Materia, which has five.
  assert.equal(byKey.get("Aether").total, 8);
  assert.equal(byKey.get("Aether").online, 8);
  assert.equal(byKey.get("Crystal").total, 8);
  assert.equal(byKey.get("Crystal").online, 8);
  assert.equal(byKey.get("Dynamis").total, 8);
  assert.equal(byKey.get("Dynamis").online, 8);
  assert.equal(byKey.get("Primal").total, 8);
  assert.equal(byKey.get("Primal").online, 8);
  assert.equal(byKey.get("Chaos").total, 8);
  assert.equal(byKey.get("Chaos").online, 8);
  assert.equal(byKey.get("Light").total, 8);
  assert.equal(byKey.get("Light").online, 8);
  assert.equal(byKey.get("Materia").total, 5);
  assert.equal(byKey.get("Materia").online, 5);
  assert.equal(byKey.get("Elemental").total, 8);
  assert.equal(byKey.get("Elemental").online, 8);
  assert.equal(byKey.get("Gaia").total, 8);
  assert.equal(byKey.get("Gaia").online, 8);
  assert.equal(byKey.get("Mana").total, 8);
  assert.equal(byKey.get("Mana").online, 8);
  assert.equal(byKey.get("Meteor").total, 8);
  assert.equal(byKey.get("Meteor").online, 8);
});

test("FFXIV the group counts add up to the world counts", () => {
  const result = parseFfxiv({
    current: ffxivPayload(),
    gate: JSON.stringify(FIXTURE_DATA.ffxivGate),
  });
  assert.ok(result);
  const online = result.groups.reduce((sum, g) => sum + g.online, 0);
  const total = result.groups.reduce((sum, g) => sum + g.total, 0);
  assert.equal(online, result.onlineCount);
  assert.equal(total, result.totalCount);
  assert.equal(total, 85);
});

test("FFXIV a data centre keeps its fully online worlds in the count", () => {
  // Aether has eight worlds and only Gilgamesh is down: the other seven are
  // still counted, and the heading is still there.
  const result = parseFfxiv({
    current: ffxivPayload((d) => {
      d.Gilgamesh = 3;
    }),
    gate: JSON.stringify(FIXTURE_DATA.ffxivGate),
  });
  assert.ok(result);
  const aether = result.groups.find((g) => g.key === "Aether");
  assert.ok(aether, "Aether should still be listed");
  assert.equal(aether.total, 8);
  assert.equal(aether.online, 7);

  // The other data centres are untouched.
  const crystal = result.groups.find((g) => g.key === "Crystal");
  assert.equal(crystal.online, 8);
  assert.equal(crystal.total, 8);
});

test("FFXIV the maintenance fixture shows one maintenance world in its data centre", () => {
  const result = parseFfxiv({
    current: ffxivFixturePayload("ffxivCurrentMaintenance"),
    gate: JSON.stringify(FIXTURE_DATA.ffxivGate),
  });
  assert.ok(result);
  const aether = result.groups.find((g) => g.key === "Aether");
  assert.ok(aether);
  assert.equal(aether.total, 8);
  assert.equal(aether.online, 7);
  assert.equal(result.onlineCount, 84);
});

test("FFXIV an unknown code leaves its data centre's count down, but not out", () => {
  const result = parseFfxiv({
    current: ffxivFixturePayload("ffxivCurrentUnknown"),
    gate: JSON.stringify(FIXTURE_DATA.ffxivGate),
  });
  assert.ok(result);
  const aether = result.groups.find((g) => g.key === "Aether");
  const crystal = result.groups.find((g) => g.key === "Crystal");
  assert.equal(aether.total, 8);
  assert.equal(aether.online, 7);
  assert.equal(crystal.total, 8);
  assert.equal(crystal.online, 7);
});

test("FFXIV a world outside the map is grouped under Other", () => {
  const result = parseFfxiv({
    current: JSON.stringify({ Newworld: 1, Gilgamesh: 1 }),
    gate: JSON.stringify(FIXTURE_DATA.ffxivGate),
  });
  assert.ok(result);
  const other = result.groups.find((g) => g.key === "Other");
  assert.ok(other, "a world outside the map should be grouped under Other");
  assert.equal(other.total, 1);
  assert.equal(other.online, 1);
  // "Other" is not one of the known data centres, so it comes last.
  assert.equal(result.groups[result.groups.length - 1].key, "Other");
});

test("FFXIV a data centre with no worlds is not listed at all", () => {
  const result = parseFfxiv({
    current: JSON.stringify({ Gilgamesh: 1, Cactuar: 1 }),
    gate: JSON.stringify(FIXTURE_DATA.ffxivGate),
  });
  assert.ok(result);
  assert.deepEqual(
    result.groups.map((g) => g.key),
    ["Aether"],
  );
});

test("the other providers report no groups", () => {
  const eso = parseEso({ refresh: esoPayload() });
  assert.ok(eso);
  assert.deepEqual(eso.groups, []);

  const wow = wowProvider.parse(wowPayloads());
  assert.ok(wow);
  assert.deepEqual(wow.groups, []);
});

// -- 9c. finalize() and the groups ------------------------------------------

test("finalize always reports a groups list", () => {
  const result = finalize({ onlineCount: 1, totalCount: 1, problems: [] });
  assert.ok(result);
  assert.deepEqual(result.groups, []);
});

test("finalize keeps a well formed group", () => {
  const result = finalize({
    onlineCount: 1,
    totalCount: 2,
    problems: [],
    groups: [{ key: "Aether", label: "Aether", online: 1, total: 2 }],
  });
  assert.ok(result);
  assert.equal(result.groups.length, 1);
  assert.deepEqual(result.groups[0], {
    key: "Aether",
    label: "Aether",
    online: 1,
    total: 2,
  });
});

test("finalize drops a malformed group", () => {
  const bad = [
    { key: "a", label: "A", online: -1, total: 2 },
    { key: "a", label: "A", online: 3, total: 2 },
    { key: "a", label: "A", online: 1.5, total: 2 },
    { key: "a", label: "A", online: "1", total: 2 },
    { key: "a", label: "A", online: 1, total: "2" },
    { key: "a", label: "A", online: 1, total: 2.5 },
    { key: "a", label: "A", online: 1, total: -2 },
    { key: "a", label: "A", online: null, total: 2 },
    { key: "a", label: "A", total: 2 },
    { key: "a", label: "A", online: 1 },
    { key: "a", label: "A", online: NaN, total: 2 },
    { key: "a", label: "A", online: Infinity, total: 2 },
    null,
    "not a group",
    42,
  ];
  for (const group of bad) {
    const result = finalize({
      onlineCount: 1,
      totalCount: 2,
      problems: [],
      groups: [group],
    });
    assert.ok(result, "a malformed group must not fail the reading");
    assert.deepEqual(
      result.groups,
      [],
      `group ${JSON.stringify(group)} should have been dropped`,
    );
  }
});

test("finalize sanitizes the group key and label", () => {
  const result = finalize({
    onlineCount: 1,
    totalCount: 2,
    problems: [],
    groups: [{ key: "<b>Aether</b>", label: "<i>Aether</i>", online: 1, total: 2 }],
  });
  assert.ok(result);
  assert.equal(result.groups[0].key, "bAetherb");
  assert.equal(result.groups[0].label, "iAetheri");
});

test("finalize caps the group list", () => {
  assert.equal(MAX_GROUPS, 64);
  const groups = [];
  for (let i = 0; i < 200; i++) {
    groups.push({ key: `g${i}`, label: `G${i}`, online: 1, total: 1 });
  }
  const result = finalize({ onlineCount: 1, totalCount: 1, problems: [], groups });
  assert.ok(result);
  assert.equal(result.groups.length, MAX_GROUPS);
});

test("finalize ignores a groups value that is not a list", () => {
  for (const groups of [null, undefined, "groups", 42, { length: 3 }]) {
    const result = finalize({ onlineCount: 1, totalCount: 1, problems: [], groups });
    assert.ok(result);
    assert.deepEqual(result.groups, []);
  }
});

// ---------------------------------------------------------------------------
// 10. WoW provider
// ---------------------------------------------------------------------------

test("WoW fixture parses green with 1/1 and no problems", () => {
  const result = wowProvider.parse(wowPayloads());
  assert.ok(result, "WoW fixture should parse");
  assert.equal(result.ok, true);
  assert.equal(result.status, "green");
  assert.equal(result.onlineCount, 1);
  assert.equal(result.totalCount, 1);
  assert.deepEqual(result.problems, []);
});

test("WoW provider object has the documented shape", () => {
  assert.equal(wowProvider.id, "wow");
  assert.equal(wowProvider.name, "World of Warcraft");
  assert.equal(wowProvider.shortName, "WoW");
  assert.equal(wowProvider.siteUrl, "https://worldofwarcraft.statuspage.io/");
  assert.equal(wowProvider.apiVersion, PROVIDER_API_VERSION);
  assert.equal(wowProvider.maxRows, 256);
  assert.equal(wowProvider.maxBodyChars, 65536);
  assert.equal(typeof wowProvider.parse, "function");
  assert.equal(wowProvider.requests.length, 2);
  assert.equal(wowProvider.requests[0].id, "status");
  assert.equal(wowProvider.requests[0].url, "https://worldofwarcraft.statuspage.io/api/v2/status.json");
  assert.equal(wowProvider.requests[1].id, "components");
  assert.equal(wowProvider.requests[1].url, "https://worldofwarcraft.statuspage.io/api/v2/components.json");
});

test("WoW degraded performance is issues and orange", () => {
  const result = wowProvider.parse(
    wowPayloads((c) => {
      c.components[0].status = "degraded_performance";
    }),
  );
  assert.ok(result);
  assert.equal(result.status, "orange");
  assert.equal(result.onlineCount, 0);
  assert.equal(result.totalCount, 1);
  assert.equal(result.problems.length, 1);
  assert.equal(result.problems[0].state, "issues");
  assert.equal(result.problems[0].label, "Realm Status");
});

test("WoW under maintenance is maintenance and orange", () => {
  const result = wowProvider.parse(
    wowPayloads((c) => {
      c.components[0].status = "under_maintenance";
    }),
  );
  assert.ok(result);
  assert.equal(result.status, "orange");
  assert.equal(result.problems.length, 1);
  assert.equal(result.problems[0].state, "maintenance");
  assert.equal(result.problems[0].label, "Realm Status");
});

test("WoW partial outage is offline and red", () => {
  const result = wowProvider.parse(
    wowPayloads((c) => {
      c.components[0].status = "partial_outage";
    }),
  );
  assert.ok(result);
  assert.equal(result.status, "red");
  assert.equal(result.onlineCount, 0);
  assert.equal(result.totalCount, 1);
  assert.equal(result.problems.length, 1);
  assert.equal(result.problems[0].state, "offline");
  assert.equal(result.problems[0].label, "Realm Status");
});

test("WoW without a Realm Status component falls back to the overall indicator", () => {
  const result = wowProvider.parse(
    wowPayloads(
      (c) => {
        c.components[0].name = "Something Else";
      },
      (s) => {
        s.status.indicator = "critical";
      },
    ),
  );
  assert.ok(result);
  assert.equal(result.status, "red");
  assert.equal(result.onlineCount, 0);
  assert.equal(result.totalCount, 1);
  assert.equal(result.problems.length, 1);
  assert.equal(result.problems[0].key, "status");
  assert.equal(result.problems[0].label, "Realm Status");
  assert.equal(result.problems[0].state, "offline");
});

test("WoW without a Realm Status component and a healthy indicator is green", () => {
  const result = wowProvider.parse(
    wowPayloads((c) => {
      c.components = [];
    }),
  );
  assert.ok(result);
  assert.equal(result.status, "green");
  assert.equal(result.totalCount, 1);
  assert.deepEqual(result.problems, []);
});

test("WoW a single tracked component takes the worse of its own and the overall state", () => {
  // The component says operational but the page says critical: the page's
  // wider truth wins.
  const result = wowProvider.parse(
    wowPayloads(
      null,
      (s) => {
        s.status.indicator = "critical";
      },
    ),
  );
  assert.ok(result);
  assert.equal(result.status, "red");
  assert.equal(result.problems[0].state, "offline");
});

test("Statuspage returns null for malformed payloads", () => {
  assert.equal(parseStatuspage({}, wowProvider.options || {}), null, "no payloads");
  const good = wowPayloads();
  assert.equal(parseStatuspage({ status: "not json", components: good.components }, {}), null);
  assert.equal(parseStatuspage({ status: good.status, components: "not json" }, {}), null);
  assert.equal(parseStatuspage({ status: "[]", components: good.components }, {}), null);
  assert.equal(
    parseStatuspage({ status: JSON.stringify({}), components: good.components }, {}),
    null,
    "status has no indicator",
  );
  assert.equal(
    parseStatuspage({ status: good.status, components: JSON.stringify({}) }, {}),
    null,
    "components has no components array",
  );
});

test("Statuspage returns null for an oversized payload", () => {
  const good = wowPayloads();
  assert.equal(
    parseStatuspage({ status: "x".repeat(MAX_BODY_CHARS + 1), components: good.components }, {}),
    null,
  );
});

test("Statuspage with no componentNames tracks every component", () => {
  const provider = statuspageProvider({
    id: "test",
    name: "Test Page",
    shortName: "Test",
    siteUrl: "https://example.invalid/",
    baseUrl: "https://example.invalid",
    componentNames: [],
  });
  const payloads = wowPayloads((c) => {
    c.components = [
      { id: "a", name: "Alpha", status: "operational" },
      { id: "b", name: "Beta", status: "partial_outage" },
    ];
  });
  const result = provider.parse(payloads);
  assert.ok(result);
  assert.equal(result.totalCount, 2);
  assert.equal(result.onlineCount, 1);
  assert.equal(result.status, "orange");
  assert.equal(result.problems.length, 1);
  assert.equal(result.problems[0].key, "b");
  assert.equal(result.problems[0].label, "Beta");
});

test("Statuspage with several tracked components ignores the overall indicator", () => {
  const provider = statuspageProvider({
    id: "test",
    name: "Test Page",
    shortName: "Test",
    siteUrl: "https://example.invalid/",
    baseUrl: "https://example.invalid",
    componentNames: ["Alpha", "Beta"],
  });
  const payloads = wowPayloads(
    (c) => {
      c.components = [
        { id: "a", name: "Alpha", status: "operational" },
        { id: "b", name: "Beta", status: "operational" },
      ];
    },
    (s) => {
      s.status.indicator = "critical";
    },
  );
  const result = provider.parse(payloads);
  assert.ok(result);
  assert.equal(result.totalCount, 2);
  assert.equal(result.onlineCount, 2);
  assert.equal(result.status, "green");
  assert.deepEqual(result.problems, []);
});

// ---------------------------------------------------------------------------
// 11. Registry
// ---------------------------------------------------------------------------

test("Registry lists the providers in order", () => {
  assert.ok(Array.isArray(registry));
  assert.equal(registry.length, 3);
  assert.deepEqual(
    registry.map((p) => p.id),
    ["eso", "ffxiv", "wow"],
  );
});

test("every registry provider carries the current API version", () => {
  assert.equal(PROVIDER_API_VERSION, 2);
  for (const provider of registry) {
    assert.equal(
      provider.apiVersion,
      PROVIDER_API_VERSION,
      `${provider.id} should carry apiVersion ${PROVIDER_API_VERSION}`,
    );
  }
});

test("every provider of the raw list carries the current API version", () => {
  assert.ok(Array.isArray(allProviders));
  assert.equal(allProviders.length, 3);
  for (const provider of allProviders) {
    assert.equal(
      provider.apiVersion,
      PROVIDER_API_VERSION,
      `${provider.id} should carry apiVersion ${PROVIDER_API_VERSION}`,
    );
    assert.equal(
      isCompatible(provider),
      true,
      `${provider.id} should be compatible`,
    );
  }
});

test("a provider with an unknown API version is rejected", () => {
  for (const apiVersion of [undefined, null, 0, 1, 3, "2", "two", {}]) {
    const provider = { id: "x", apiVersion, parse: () => null };
    assert.equal(
      isCompatible(provider),
      false,
      `apiVersion ${JSON.stringify(apiVersion)} should be rejected`,
    );
  }
});

test("a provider with no API version at all is rejected", () => {
  const provider = { id: "x", parse: () => null };
  assert.equal(isCompatible(provider), false);
});

test("a malformed provider is rejected", () => {
  assert.equal(isCompatible(null), false);
  assert.equal(isCompatible(undefined), false);
  assert.equal(isCompatible("not a provider"), false);
  assert.equal(isCompatible(42), false);
  assert.equal(isCompatible([]), false);
  assert.equal(isCompatible({}), false);
  // A missing id.
  assert.equal(isCompatible({ apiVersion: PROVIDER_API_VERSION, parse: () => null }), false);
  // An id that is not a string.
  assert.equal(
    isCompatible({ id: 7, apiVersion: PROVIDER_API_VERSION, parse: () => null }),
    false,
  );
  // An empty id.
  assert.equal(
    isCompatible({ id: "", apiVersion: PROVIDER_API_VERSION, parse: () => null }),
    false,
  );
  // A parse that is not a function.
  assert.equal(
    isCompatible({ id: "x", apiVersion: PROVIDER_API_VERSION, parse: "nope" }),
    false,
  );
  assert.equal(
    isCompatible({ id: "x", apiVersion: PROVIDER_API_VERSION }),
    false,
  );
});

test("a provider of the current API version and the right shape is accepted", () => {
  const provider = { id: "x", apiVersion: PROVIDER_API_VERSION, parse: () => null };
  assert.equal(isCompatible(provider), true);
});

test("Registry providers have unique ids and the required fields", () => {
  const ids = new Set();
  for (const provider of registry) {
    assert.equal(typeof provider.id, "string");
    assert.ok(provider.id.length > 0, "provider id must not be empty");
    assert.equal(typeof provider.name, "string");
    assert.ok(provider.name.length > 0, "provider name must not be empty");
    assert.equal(typeof provider.shortName, "string");
    assert.ok(provider.shortName.length > 0, "provider shortName must not be empty");
    assert.equal(typeof provider.siteUrl, "string");
    assert.ok(provider.siteUrl.startsWith("https://"), `siteUrl must be https: ${provider.siteUrl}`);
    assert.equal(typeof provider.icon, "string");
    assert.equal(typeof provider.parse, "function");
    assert.equal(typeof provider.maxRows, "number");
    assert.ok(provider.maxRows > 0 && provider.maxRows <= 256, "maxRows must be 1..256");
    assert.equal(typeof provider.maxBodyChars, "number");
    assert.ok(provider.maxBodyChars > 0 && provider.maxBodyChars <= 65536, "maxBodyChars must be 1..65536");
    assert.ok(Array.isArray(provider.requests) && provider.requests.length > 0, "provider needs requests");

    for (const request of provider.requests) {
      assert.equal(typeof request.id, "string");
      assert.ok(request.id.length > 0, "request id must not be empty");
      assert.equal(typeof request.url, "string");
      assert.ok(request.url.startsWith("https://"), `request url must be https: ${request.url}`);
      if (request.headers !== undefined) {
        assert.ok(Array.isArray(request.headers), "request headers must be an array");
        for (const header of request.headers) assert.equal(typeof header, "string");
      }
    }

    assert.equal(ids.has(provider.id), false, `duplicate provider id "${provider.id}"`);
    ids.add(provider.id);
  }
});

test("byId finds each provider and returns null for an unknown id", () => {
  assert.equal(byId("eso"), registry[0]);
  assert.equal(byId("ffxiv"), registry[1]);
  assert.equal(byId("wow"), registry[2]);
  assert.equal(byId("nope"), null);
  assert.equal(byId(""), null);
  assert.equal(byId(undefined), null);
});

test("every registry provider parses its own fixtures without throwing", () => {
  const payloads = {
    eso: { refresh: esoPayload() },
    ffxiv: { current: ffxivPayload(), gate: JSON.stringify(FIXTURE_DATA.ffxivGate) },
    wow: wowPayloads(),
  };
  for (const provider of registry) {
    const result = provider.parse(payloads[provider.id]);
    assert.ok(result, `${provider.id} should parse its fixture`);
    assert.equal(result.ok, true);
    assert.equal(typeof result.status, "string");
    assert.ok(["green", "orange", "red"].includes(result.status));
    assert.equal(typeof result.onlineCount, "number");
    assert.equal(typeof result.totalCount, "number");
    assert.ok(Array.isArray(result.problems));
  }
});

// ---------------------------------------------------------------------------
// 12. Path independence
// ---------------------------------------------------------------------------

test("the provider modules are on disk where the import paths say they are", () => {
  for (const name of [
    "Normalize.mjs",
    "Eso.mjs",
    "Ffxiv.mjs",
    "Statuspage.mjs",
    "Wow.mjs",
    "Registry.mjs",
    "Maintenance.mjs",
  ]) {
    assert.ok(
      existsSync(path.join(PROVIDERS_DIR, name)),
      `missing provider module: ${name}`,
    );
  }
});

// ---------------------------------------------------------------------------
// 13. Maintenance awareness (Chunk 4)
//
// The model under test: a fleet that is down while its game is being worked on
// is probably in a maintenance window, and a fleet that is down outside it is
// probably an outage. Both are hints, neither is a fact, and the hint must
// never soften a real outage into a shrug.
//
// Every timestamp below is a fixed UTC instant, so the whole suite is
// reproducible: nothing here reads the wall clock.
// ---------------------------------------------------------------------------

// A UTC instant as a number of seconds since the epoch.
function at(iso) {
  return Date.parse(iso) / 1000;
}

// The ESO maintenance window: Monday (day 1, UTC), the whole day.
const ESO_MONDAY_12 = at("2026-12-21T12:00:00Z");
const ESO_TUESDAY_12 = at("2026-12-22T12:00:00Z");

// Timestamps inside and outside the weekday the old FFXIV window used to
// occupy. FFXIV no longer publishes one (its feed says "maintenance" in its
// own codes), so these are simply fixed moments the tests can agree on.
const FFXIV_TUE_1000 = at("2026-12-22T10:00:00Z");
const FFXIV_TUE_0959 = at("2026-12-22T09:59:00Z");
const FFXIV_WED_0959 = at("2026-12-23T09:59:00Z");
const FFXIV_WED_1000 = at("2026-12-23T10:00:00Z");

// 2026-12-21 is a Monday and 2026-12-22 a Tuesday; the tests below rely on
// it, so it is checked rather than assumed.
test("the fixed maintenance timestamps land on the weekdays they claim", () => {
  assert.equal(new Date(ESO_MONDAY_12 * 1000).getUTCDay(), 1, "should be a Monday");
  assert.equal(new Date(ESO_TUESDAY_12 * 1000).getUTCDay(), 2, "should be a Tuesday");
  assert.equal(new Date(FFXIV_TUE_1000 * 1000).getUTCDay(), 2, "should be a Tuesday");
  assert.equal(new Date(FFXIV_WED_1000 * 1000).getUTCDay(), 3, "should be a Wednesday");
});

// -- 13a. Normalize carries a valid hint and drops an invalid one ----------

test("finalize keeps a valid hint on a problem", () => {
  const result = finalize({
    onlineCount: 0,
    totalCount: 1,
    problems: [{ key: "a", label: "A", group: "G", state: "offline", hint: "scheduled" }],
  });
  assert.ok(result);
  assert.equal(result.problems[0].hint, "scheduled");
});

test("finalize keeps the unscheduled hint too", () => {
  const result = finalize({
    onlineCount: 0,
    totalCount: 1,
    problems: [{ key: "a", label: "A", group: "G", state: "offline", hint: "unscheduled" }],
  });
  assert.ok(result);
  assert.equal(result.problems[0].hint, "unscheduled");
});

test("finalize drops an invalid hint rather than carrying it", () => {
  for (const hint of ["nonsense", "", true, 42, null, "SCHEDULED!", "<b>"]) {
    const result = finalize({
      onlineCount: 0,
      totalCount: 1,
      problems: [{ key: "a", label: "A", group: "G", state: "offline", hint }],
    });
    assert.ok(result);
    assert.equal(
      Object.prototype.hasOwnProperty.call(result.problems[0], "hint"),
      false,
      `hint ${JSON.stringify(hint)} should have been dropped`,
    );
  }
});

test("a problem without a hint does not grow a hint field", () => {
  const result = finalize({
    onlineCount: 0,
    totalCount: 1,
    problems: [{ key: "a", label: "A", group: "G", state: "offline" }],
  });
  assert.ok(result);
  assert.deepEqual(
    Object.keys(result.problems[0]).sort(),
    ["group", "key", "label", "state"],
    "the problem shape must not change when there is no hint",
  );
});

test("finalize accepts a hint on a non-offline state and keeps it", () => {
  const result = finalize({
    onlineCount: 0,
    totalCount: 1,
    problems: [{ key: "a", label: "A", group: "G", state: "maintenance", hint: "scheduled" }],
  });
  assert.ok(result);
  assert.equal(result.problems[0].state, "maintenance");
  assert.equal(result.problems[0].hint, "scheduled");
});

// -- 13b. The maintenance windows ------------------------------------------

test("ESO's window covers Monday and nothing else", () => {
  assert.equal(inMaintenanceWindow(esoProvider, ESO_MONDAY_12), true);
  assert.equal(inMaintenanceWindow(esoProvider, ESO_TUESDAY_12), false);
});

test("ESO's window covers the whole of Monday, hour by hour", () => {
  for (let hour = 0; hour < 24; hour++) {
    const stamp = at(`2026-12-21T${String(hour).padStart(2, "0")}:00:00Z`);
    assert.equal(
      inMaintenanceWindow(esoProvider, stamp),
      true,
      `Monday ${String(hour).padStart(2, "0")}:00 UTC should be inside the window`,
    );
  }
  assert.equal(inMaintenanceWindow(esoProvider, at("2026-12-22T00:00:00Z")), false);
});

test("FFXIV publishes no windows, so the clock never puts it in one", () => {
  // FFXIV used to carry a Tuesday 10:00 UTC window here. It was removed:
  // the feed's own codes say maintenance outright, and there is no code
  // that means a world is offline, so the window had nothing left to retag.
  // The timestamps are kept as witnesses: with no metadata, Tuesday 10:00
  // UTC is the same as any other moment.
  assert.equal(inMaintenanceWindow(ffxivProvider, FFXIV_TUE_1000), false);
  assert.equal(inMaintenanceWindow(ffxivProvider, FFXIV_TUE_0959), false);
  assert.equal(inMaintenanceWindow(ffxivProvider, FFXIV_WED_0959), false);
  assert.equal(inMaintenanceWindow(ffxivProvider, FFXIV_WED_1000), false);
});

test("a provider with no maintenance metadata is never inside a window", () => {
  assert.equal(wowProvider.maintenance, undefined);
  assert.equal(inMaintenanceWindow(wowProvider, ESO_MONDAY_12), false);
  assert.equal(inMaintenanceWindow(wowProvider, FFXIV_TUE_1000), false);
});

test("inMaintenanceWindow is false for a missing provider or a bad timestamp", () => {
  assert.equal(inMaintenanceWindow(null, ESO_MONDAY_12), false);
  assert.equal(inMaintenanceWindow(undefined, ESO_MONDAY_12), false);
  assert.equal(inMaintenanceWindow({}, ESO_MONDAY_12), false);
  assert.equal(inMaintenanceWindow(esoProvider, NaN), false);
  assert.equal(inMaintenanceWindow(esoProvider, "nonsense"), false);
});

// -- 13c. The message heuristic --------------------------------------------

test("only a provider that asked for it reads the message", () => {
  const result = { message: "Scheduled maintenance in progress" };
  assert.equal(messageSuggestsMaintenance(esoProvider, result), true);
  assert.equal(messageSuggestsMaintenance(ffxivProvider, result), false);
  assert.equal(messageSuggestsMaintenance(wowProvider, result), false);
});

test("the message heuristic is case insensitive and catches both words", () => {
  for (const message of [
    "Scheduled maintenance in progress",
    "scheduled MAINTENANCE",
    "We are currently maintaining the servers",
    "maintenance",
  ]) {
    assert.equal(
      messageSuggestsMaintenance(esoProvider, { message }),
      true,
      `message ${JSON.stringify(message)} should read as maintenance`,
    );
  }
});

test("a message that does not mention maintenance does not", () => {
  for (const message of [
    "Investigating login issues",
    "All systems operational",
    "",
  ]) {
    assert.equal(
      messageSuggestsMaintenance(esoProvider, { message }),
      false,
      `message ${JSON.stringify(message)} should not read as maintenance`,
    );
  }
});

test("the message heuristic needs a string message", () => {
  assert.equal(messageSuggestsMaintenance(esoProvider, null), false);
  assert.equal(messageSuggestsMaintenance(esoProvider, {}), false);
  assert.equal(messageSuggestsMaintenance(esoProvider, { message: 42 }), false);
});

// -- 13d. applyMaintenance --------------------------------------------------

test("ESO all-offline inside the window is maintenance, scheduled, orange", () => {
  const parsed = parseEso({
    refresh: esoPayload((d) => {
      for (const key of Object.keys(d.servers)) d.servers[key] = false;
    }),
  });
  assert.ok(parsed);
  assert.equal(parsed.status, "red", "the raw parse is a plain outage");

  const result = applyMaintenance(parsed, esoProvider, ESO_MONDAY_12);
  assert.ok(result);
  assert.equal(result.status, "orange", "a maintenance window is not an incident");
  assert.equal(result.onlineCount, 0);
  assert.equal(result.totalCount, 7);
  assert.equal(result.problems.length, 7);
  for (const problem of result.problems) {
    assert.equal(problem.state, "maintenance");
    assert.equal(problem.hint, "scheduled");
  }
});

test("ESO all-offline outside the window is offline, unscheduled, red", () => {
  const parsed = parseEso({
    refresh: esoPayload((d) => {
      for (const key of Object.keys(d.servers)) d.servers[key] = false;
    }),
  });
  const result = applyMaintenance(parsed, esoProvider, ESO_TUESDAY_12);
  assert.ok(result);
  assert.equal(result.status, "red", "an outage outside the window stays an outage");
  assert.equal(result.problems.length, 7);
  for (const problem of result.problems) {
    assert.equal(problem.state, "offline");
    assert.equal(problem.hint, "unscheduled");
  }
});

test("ESO one server offline inside the window is orange, scheduled", () => {
  const parsed = parseEso({
    refresh: esoPayload((d) => {
      d.servers["PC-NA"] = false;
    }),
  });
  const result = applyMaintenance(parsed, esoProvider, ESO_MONDAY_12);
  assert.ok(result);
  assert.equal(result.status, "orange");
  assert.equal(result.onlineCount, 6);
  const problem = result.problems.find((p) => p.key === "PC-NA");
  assert.ok(problem);
  assert.equal(problem.state, "maintenance");
  assert.equal(problem.hint, "scheduled");
});

test("ESO one server offline outside the window is orange, unscheduled", () => {
  const parsed = parseEso({
    refresh:esoPayload((d) => {
      d.servers["PC-NA"] = false;
    }),
  });
  const result = applyMaintenance(parsed, esoProvider, ESO_TUESDAY_12);
  assert.ok(result);
  assert.equal(result.status, "orange");
  const problem = result.problems.find((p) => p.key === "PC-NA");
  assert.ok(problem);
  assert.equal(problem.state, "offline");
  assert.equal(problem.hint, "unscheduled");
});

test("applyMaintenance leaves the input result untouched", () => {
  const parsed = parseEso({
    refresh: esoPayload((d) => {
      d.servers["PC-NA"] = false;
    }),
  });
  const before = JSON.stringify(parsed);
  applyMaintenance(parsed, esoProvider, ESO_MONDAY_12);
  assert.equal(JSON.stringify(parsed), before, "the input must not be mutated");
});

test("ESO's own maintenance message tags a Tuesday outage as scheduled", () => {
  const parsed = parseEso({
    refresh: esoPayload((d) => {
      d.message = "Scheduled maintenance in progress";
      for (const key of Object.keys(d.servers)) d.servers[key] = false;
    }),
  });
  assert.ok(parsed);
  assert.equal(parsed.status, "red");

  const result = applyMaintenance(parsed, esoProvider, ESO_TUESDAY_12);
  assert.ok(result);
  assert.equal(result.status, "orange", "the site's own message is evidence");
  assert.equal(result.message, "Scheduled maintenance in progress");
  for (const problem of result.problems) {
    assert.equal(problem.state, "maintenance");
    assert.equal(problem.hint, "scheduled");
  }
});

test("ESO's message about login issues does not excuse a Tuesday outage", () => {
  const parsed = parseEso({
    refresh: esoPayload((d) => {
      d.message = "Investigating login issues";
      for (const key of Object.keys(d.servers)) d.servers[key] = false;
    }),
  });
  const result = applyMaintenance(parsed, esoProvider, ESO_TUESDAY_12);
  assert.ok(result);
  assert.equal(result.status, "red");
  for (const problem of result.problems) {
    assert.equal(problem.state, "offline");
    assert.equal(problem.hint, "unscheduled");
  }
});

test("FFXIV's message is never read, because it publishes none", () => {
  const parsed = parseFfxiv({
    current: ffxivPayload((d) => {
      for (const key of Object.keys(d)) d[key] = 0;
    }),
  });
  assert.ok(parsed);
  // FFXIV has no maintenance metadata at all, so nothing about the reading
  // is corroborated or second-guessed: the model hands it back as it came.
  const result = applyMaintenance(parsed, ffxivProvider, FFXIV_WED_1000);
  assert.ok(result);
  assert.equal(result.status, "orange", "FFXIV has no message to corroborate anything");
  for (const problem of result.problems) {
    // The feed says the status is not one this mapping knows, and that is
    // what is shown: a clock cannot turn an unreadable reading into an
    // outage, and it cannot turn it into a scheduled window either.
    assert.equal(problem.state, "unknown");
    assert.equal(
      Object.prototype.hasOwnProperty.call(problem, "hint"),
      false,
      "an unknown reading gets no hint",
    );
  }
});

// -- 13e. FFXIV -------------------------------------------------------------
//
// The Lodestone publishes no "the world is down" code: its three codes are
// Online, Partial Maintenance and Maintenance. So a FFXIV world is never
// plainly offline, and with no maintenance metadata the model leaves the
// reading exactly as it was parsed: what the feed says is what is shown, at
// every hour of every day. These tests pin that, at the timestamps the old
// Tuesday window used to occupy.

test("FFXIV all worlds under maintenance keeps the state the feed gave it", () => {
  const parsed = parseFfxiv({
    current: ffxivPayload((d) => {
      for (const key of Object.keys(d)) d[key] = 3;
    }),
  });
  assert.ok(parsed);
  assert.equal(parsed.status, "orange");

  const result = applyMaintenance(parsed, ffxivProvider, FFXIV_TUE_1000);
  assert.ok(result);
  assert.equal(result.status, "orange");
  assert.equal(result.onlineCount, 0);
  assert.equal(result.totalCount, 85);
  assert.equal(result.problems.length, 85);
  for (const problem of result.problems) {
    assert.equal(problem.state, "maintenance");
    assert.equal(
      Object.prototype.hasOwnProperty.call(problem, "hint"),
      false,
      "the feed already said maintenance, so no hint is needed",
    );
  }
});

test("FFXIV all worlds at an unknown code is not turned into an outage", () => {
  const parsed = parseFfxiv({
    current: ffxivPayload((d) => {
      for (const key of Object.keys(d)) d[key] = 0;
    }),
  });
  assert.ok(parsed);
  assert.equal(parsed.status, "orange");

  const result = applyMaintenance(parsed, ffxivProvider, FFXIV_WED_1000);
  assert.ok(result);
  assert.equal(result.status, "orange");
  for (const problem of result.problems) {
    assert.equal(problem.state, "unknown");
    assert.equal(
      Object.prototype.hasOwnProperty.call(problem, "hint"),
      false,
      "an unknown reading is never excused, and never blamed on the clock",
    );
  }
});

test("FFXIV an unknown reading is never given a hint, at any hour", () => {
  const parsed = parseFfxiv({
    current: ffxivPayload((d) => {
      d.Gilgamesh = 0;
    }),
  });
  assert.ok(parsed);

  // The old Tuesday window is gone, but the hour it used to open is still
  // worth checking: whatever the clock says, an unknown reading stays an
  // unknown reading.
  const inside = applyMaintenance(parsed, ffxivProvider, FFXIV_TUE_1000);
  assert.ok(inside);
  assert.equal(inside.problems[0].state, "unknown");
  assert.equal(
    Object.prototype.hasOwnProperty.call(inside.problems[0], "hint"),
    false,
    "nothing may excuse or blame a row the feed could not read",
  );
});

test("FFXIV a closed gate is not retagged by the maintenance model", () => {
  const parsed = parseFfxiv({
    current: ffxivPayload(),
    gate: JSON.stringify(FIXTURE_DATA.ffxivGateClosed),
  });
  assert.ok(parsed);
  assert.equal(parsed.problems.length, 1);
  assert.equal(parsed.problems[0].state, "unknown");

  const inside = applyMaintenance(parsed, ffxivProvider, FFXIV_TUE_1000);
  assert.ok(inside);
  assert.equal(inside.problems[0].key, "gate");
  assert.equal(inside.problems[0].state, "unknown");
  assert.equal(
    Object.prototype.hasOwnProperty.call(inside.problems[0], "hint"),
    false,
    "a closed gate publishes no reason, so the clock cannot supply one",
  );

  const outside = applyMaintenance(parsed, ffxivProvider, FFXIV_WED_1000);
  assert.ok(outside);
  assert.equal(outside.problems[0].state, "unknown");
});

test("FFXIV one world under maintenance stays maintenance, whatever the clock", () => {
  const parsed = parseFfxiv({
    current: ffxivPayload((d) => {
      d.Gilgamesh = 3;
    }),
  });
  const result = applyMaintenance(parsed, ffxivProvider, FFXIV_TUE_1000);
  assert.ok(result);
  assert.equal(result.status, "orange");
  assert.equal(result.onlineCount, 84);
  const problem = result.problems.find((p) => p.key === "Gilgamesh");
  assert.ok(problem);
  assert.equal(problem.state, "maintenance");
});

// The regression test for the group summary: applyMaintenance re-finalizes
// the reading it is handed, and the re-finalization must keep everything the
// model has no opinion about -- the per-group counts above all. A provider
// that both groups its rows and publishes a routine is the case that matters,
// and FFXIV's fixture is a real reading that carries groups, so a stand-in
// provider with a window supplies the routine the FFXIV provider no longer
// publishes (its feed says "maintenance" outright, so it does not need one).
test("applyMaintenance keeps the group summary and the counts of the reading it retags", () => {
  const parsed = parseFfxiv({
    current: ffxivFixturePayload("ffxivCurrentMaintenance"),
    gate: JSON.stringify(FIXTURE_DATA.ffxivGate),
  });
  assert.ok(parsed);
  assert.equal(parsed.problems.length, 1);
  assert.equal(parsed.groups.length, 11);

  const windowed = {
    id: "windowed",
    maintenance: { windows: [{ day: 2, startHour: 10, durationHours: 24 }] },
    maxRows: MAX_ROWS,
  };

  const result = applyMaintenance(parsed, windowed, FFXIV_TUE_1000);
  assert.ok(result);
  // The counts survive the round trip.
  assert.equal(result.onlineCount, parsed.onlineCount);
  assert.equal(result.totalCount, parsed.totalCount);
  assert.equal(result.problems.length, parsed.problems.length);
  // And so does every group, with its own two numbers untouched.
  assert.deepEqual(result.groups, parsed.groups);
  const aether = result.groups.find((g) => g.key === "Aether");
  assert.ok(aether, "Aether should still be listed");
  assert.equal(aether.online, 7);
  assert.equal(aether.total, 8);
});

// -- 13f. Providers that are left alone -------------------------------------

test("WoW's under_maintenance and offline rows get no hint", () => {
  const maintenance = wowProvider.parse(
    wowPayloads((c) => {
      c.components[0].status = "under_maintenance";
    }),
  );
  assert.ok(maintenance);
  const result = applyMaintenance(maintenance, wowProvider, ESO_MONDAY_12);
  assert.ok(result);
  assert.equal(result.status, "orange");
  assert.equal(result.problems[0].state, "maintenance");
  assert.equal(
    Object.prototype.hasOwnProperty.call(result.problems[0], "hint"),
    false,
    "WoW has no maintenance metadata, so no hint may be added",
  );

  const outage = wowProvider.parse(
    wowPayloads((c) => {
      c.components[0].status = "partial_outage";
    }),
  );
  const outageResult = applyMaintenance(outage, wowProvider, ESO_MONDAY_12);
  assert.ok(outageResult);
  assert.equal(outageResult.status, "red");
  assert.equal(outageResult.problems[0].state, "offline");
  assert.equal(
    Object.prototype.hasOwnProperty.call(outageResult.problems[0], "hint"),
    false,
    "WoW has no maintenance metadata, so no hint may be added",
  );
});

test("a green reading is returned unchanged", () => {
  const parsed = parseEso({ refresh: esoPayload() });
  assert.ok(parsed);
  const result = applyMaintenance(parsed, esoProvider, ESO_MONDAY_12);
  assert.ok(result);
  assert.equal(result.status, "green");
  assert.deepEqual(result.problems, []);
});

test("a reading with no problems is returned unchanged", () => {
  const parsed = parseFfxiv({ current: ffxivPayload() });
  assert.ok(parsed);
  const result = applyMaintenance(parsed, ffxivProvider, FFXIV_TUE_1000);
  assert.deepEqual(result.problems, []);
});

test("applyMaintenance returns a bad result or a missing provider unchanged", () => {
  const parsed = parseEso({ refresh: esoPayload() });
  assert.equal(applyMaintenance(null, esoProvider, ESO_MONDAY_12), null);
  assert.equal(applyMaintenance(undefined, esoProvider, ESO_MONDAY_12), undefined);
  assert.equal(applyMaintenance(parsed, null, ESO_MONDAY_12), parsed);
  assert.equal(applyMaintenance(parsed, undefined, ESO_MONDAY_12), parsed);
  assert.equal(applyMaintenance(parsed, {}, ESO_MONDAY_12), parsed);
});

// -- 13g. The provider metadata --------------------------------------------

test("ESO publishes a Monday maintenance window", () => {
  assert.ok(esoProvider.maintenance);
  assert.equal(esoProvider.maintenance.messageHints, true);
  assert.equal(esoProvider.maintenance.windows.length, 1);
  const window = esoProvider.maintenance.windows[0];
  assert.equal(window.day, 1, "Monday is day 1, counting Sunday as 0");
  assert.equal(window.startHour, 0);
  assert.equal(window.durationHours, 24);
});

test("FFXIV publishes no maintenance metadata, because its feed says so itself", () => {
  // The Lodestone's codes are the evidence: 2 and 3 are maintenance, and
  // there is no "offline" code for a window to excuse or blame. A routine
  // the model could never act on is not published at all.
  assert.equal(ffxivProvider.maintenance, undefined);
});

test("WoW publishes no maintenance metadata", () => {
  assert.equal(wowProvider.maintenance, undefined);
});

// -- 13h. The parsers stay pure ---------------------------------------------

test("the ESO parse is not affected by the clock", () => {
  const payload = esoPayload((d) => {
    for (const key of Object.keys(d.servers)) d.servers[key] = false;
  });
  const first = parseEso({ refresh: payload });
  const second = parseEso({ refresh: payload });
  assert.deepEqual(first, second);
  assert.equal(first.status, "red", "the parser alone never says maintenance");
});

test("the FFXIV parse is not affected by the clock", () => {
  const payload = ffxivPayload((d) => {
    for (const key of Object.keys(d)) d[key] = 0;
  });
  const first = parseFfxiv({ current: payload });
  const second = parseFfxiv({ current: payload });
  assert.deepEqual(first, second);
  assert.equal(first.status, "orange");
});

