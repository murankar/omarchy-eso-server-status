/**
 * Fixture contract tests for the Game Server Status 2.0 providers.
 *
 * Scope (Chunk 0): this file only pins the *shape* of the live API payloads we
 * captured as fixtures, so that Chunk 1 (real provider parsers) has a stable
 * baseline to code against and so that an upstream API change is noticed early.
 *
 * NOTE: no provider/ module is imported yet. Provider parse tests (i.e. feeding
 * these fixtures through the real parsers and asserting the normalized output)
 * are added in Chunk 1, next to this file.
 *
 * Run with:
 *   node --test tests/providers.test.js
 */

import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Resolve fixtures relative to this test file, never to process.cwd(), so the
// suite passes no matter where it is invoked from.
const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = path.join(TESTS_DIR, "fixtures");

const FIXTURES = {
  eso: "eso-refresh.json",
  ffxivCurrent: "ffxiv-current-status.json",
  ffxivGate: "ffxiv-gate-status.json",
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
// 1. All five fixtures exist and parse as JSON
// ---------------------------------------------------------------------------

test("all five fixture files exist", () => {
  for (const [key, name] of Object.entries(FIXTURES)) {
    const p = fixturePath(name);
    assert.ok(
      existsSync(p),
      `missing fixture for "${key}": ${p} (expected ${name})`,
    );
  }
});

test("all five fixtures parse as JSON", async () => {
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
// Chunk 1 placeholder — provider parse tests land here.
//
//   import { parseEsoStatus, ... } from "../providers/index.js";
//
// ...asserting that each parser turns the fixtures above into the normalized
// shape the QML layer consumes.
// ---------------------------------------------------------------------------
