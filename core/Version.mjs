// Update checking.
//
// The platform-neutral half of the plugin's self-update check: the URLs, the
// cadence, and the parsing of a release payload.
//
// Nothing here performs a request. The caller fetches; this module only
// decides whether to ask, and what to make of the answer.
//
// -- The version format ------------------------------------------------------
//
// Exactly N.N.N, digits only, with an optional leading "v". Nothing else is a
// version: no prerelease suffix, no build metadata, no whitespace, no
// surrounding text.
//
// Leading zeros are allowed ("2.01.0" parses as 2.1.0). They are harmless
// here -- the numbers are compared, never rendered back -- and rejecting them
// would mean a version that a human would call valid is not one.
//
// A component too big for a number is not a version either. A digit run long
// enough overflows the number type: parseInt of it is Infinity (or a number
// that only looks like the one written), and either would compare as newer
// than every real release. A component that is not a safe integer is refused.
//
// The comparison is numeric, not lexicographic: "2.10.0" is newer than
// "2.9.0", which a string comparison gets backwards.

// The repository the plugin lives in.
export var REPOSITORY_URL = "https://github.com/murankar/omarchy-eso-server-status";

// The endpoint that answers with the latest release.
export var RELEASES_URL =
  "https://api.github.com/repos/murankar/omarchy-eso-server-status/releases/latest";

// How long between update checks, in seconds: once a day.
export var UPDATE_INTERVAL_SECONDS = 86400;

// The longest release body that would be *kept*, in characters.
//
// A release body is prose from a stranger's machine, so any text this module
// hands on is bounded by it. Today the module hands on none at all -- the
// update hint is built from the tag alone -- so the constant is the bound a
// future caller that does keep release notes must respect, not a reason to
// refuse a release: real release notes run well past four kilobytes, and a
// parser that rejected them would reject every real update. A body longer
// than the cap is simply never used.
export var UPDATE_MAX_BODY_CHARS = 4096;

// The strict version pattern: digits, a dot, digits, a dot, digits, with an
// optional leading "v".
var VERSION_RE = /^v?(\d+)\.(\d+)\.(\d+)$/;

// Parse a version string.
//
// Returns { major, minor, patch } or null. Never throws.
//
// Strict: exactly N.N.N, digits only, an optional leading "v", nothing else.
// A non-string is not a version. Whitespace around the value is not
// tolerated: " 2.0.0" is not a version, because a version that has to be
// trimmed is a version somebody else is formatting. And every component has
// to fit in a safe integer: the number a 400-digit run parses to is not the
// number that was written, so it is nobody's version.
export function parseVersion(value) {
  if (typeof value !== "string") return null;
  var match = VERSION_RE.exec(value);
  if (!match) return null;
  var major = parseInt(match[1], 10);
  var minor = parseInt(match[2], 10);
  var patch = parseInt(match[3], 10);
  if (
    !Number.isSafeInteger(major) ||
    !Number.isSafeInteger(minor) ||
    !Number.isSafeInteger(patch)
  ) {
    return null;
  }
  return {
    major: major,
    minor: minor,
    patch: patch,
  };
}

// Compare two versions.
//
// -1 when a is older than b, 0 when they are the same, 1 when a is newer.
//
// Returns null when either side does not parse: an unparseable version has
// no place in an ordering, and guessing one would be worse than saying so.
export function compareVersions(a, b) {
  var left = parseVersion(a);
  var right = parseVersion(b);
  if (!left || !right) return null;

  if (left.major !== right.major) return left.major < right.major ? -1 : 1;
  if (left.minor !== right.minor) return left.minor < right.minor ? -1 : 1;
  if (left.patch !== right.patch) return left.patch < right.patch ? -1 : 1;
  return 0;
}

// Whether a remote version is newer than the local one.
//
// True only when both parse and the remote is strictly greater. An equal
// version is not newer, and an unparseable one is not newer than anything.
export function isNewer(remote, local) {
  var order = compareVersions(remote, local);
  if (order === null) return false;
  return order > 0;
}

// Parse a GitHub release payload.
//
// Returns { version, tag } or null. Never throws.
//
// The payload must be an object and the tag must be a string that parses as
// a strict version. A draft or a prerelease is refused outright: a
// prerelease is by definition not the version to install, and a draft is not
// published. The flag only has to be truthy to refuse: a payload that says
// 1 or "true" means the same thing as one that says true, and only a missing
// or explicitly false flag says published-and-stable.
//
// Everything else in the payload is ignored -- the release body included.
// The body is several kilobytes of prose the plugin has no use for, and its
// length says nothing about whether the release is real: a long body is
// simply not read, never a reason to refuse the release it belongs to. What
// bounds the body in practice is the request that fetched it, not this
// parser.
export function parseLatestRelease(text) {
  var payload;
  try {
    payload = JSON.parse(String(text === undefined || text === null ? "" : text));
  } catch (e) {
    return null;
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;

  if (payload.draft) return null;
  if (payload.prerelease) return null;

  var tag = payload.tag_name;
  if (typeof tag !== "string") return null;

  var parsed = parseVersion(tag);
  if (!parsed) return null;

  return {
    version: parsed.major + "." + parsed.minor + "." + parsed.patch,
    tag: tag,
  };
}

// Whether an update check is due.
//
// lastCheckAt is the epoch second of the last check; 0 (or less) means there
// has never been one. nowSeconds is the current epoch second.
export function shouldCheckUpdate(lastCheckAt, nowSeconds) {
  var last = Number(lastCheckAt) || 0;
  if (last <= 0) return true;
  return nowSeconds - last >= UPDATE_INTERVAL_SECONDS;
}

// Whether the local version is knowable enough to compare a release against.
//
// The installed version is read from the manifest, so there is a moment --
// short, but real -- where it is not in yet and reads "unknown". A check that
// ran then would compare the newest release against a non-version, which is
// never newer than anything, and the comparison's answer ("nothing to say")
// would be stamped as if a real one had happened. The caller treats a false
// here as "not yet": no check is started and no clock is stamped, so a later
// tick asks again.
export function localVersionReady(localVersion) {
  return parseVersion(localVersion) !== null;
}

// The repository URL for the given version, as a release tag URL.
export function releaseUrl(tag) {
  return REPOSITORY_URL + "/releases/tag/" + String(tag === undefined || tag === null ? "" : tag);
}
