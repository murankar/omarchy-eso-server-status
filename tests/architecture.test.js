/**
 * The architecture guard.
 *
 * The core layer and the provider layer are platform-neutral: pure ES
 * modules with no Quickshell, no QML, no Omarchy and no Node dependencies.
 * That is what lets a future KDE Plasma frontend reuse them verbatim.
 *
 * This suite is what keeps that true. It scans every .mjs file under core/
 * and providers/ and asserts that:
 *
 *   * it mentions no shell API: Quickshell, qs., Qt., QtQuick, import Qt,
 *     shell.json;
 *   * it uses no Node API: node:, require(, process.;
 *   * every import it does have points at a relative path ending in .mjs.
 *
 * Comments are stripped before the scan, so a module may talk about these
 * things in prose. The stripper is a small scanner rather than a regular
 * expression, because a regular expression that removes // comments breaks on
 * a URL inside a string -- and this codebase is full of them.
 *
 * Every path is resolved relative to this file, never to process.cwd(), so
 * the suite passes no matter where it is invoked from.
 *
 * Run with:
 *   node --test tests/architecture.test.js
 */

import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { providers as registry, byId } from "../providers/Registry.mjs";

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.join(TESTS_DIR, "..");
const CORE_DIR = path.join(ROOT_DIR, "core");
const PROVIDERS_DIR = path.join(ROOT_DIR, "providers");

// The shell APIs the platform-neutral layer must not reach for.
//
// "Qt." and "QtQuick" are listed separately because QML spells them
// differently, and "import Qt" because that is how the dependency announces
// itself in an import line.
//
// The Node and web globals carry their call parenthesis where a bare name
// would false-positive on prose: comments are stripped before the scan, but
// a *string* is code, and the "(", like in "require(" above, is what tells a
// reach for an API from a word that merely occurs to one.
const FORBIDDEN = [
  "Quickshell",
  "qs.",
  "Qt.",
  "QtQuick",
  "import Qt",
  "shell.json",
  "node:",
  "require(",
  "process.",
  "Buffer",
  "globalThis",
  "setTimeout(",
  "fetch(",
];

// The forbidden tokens that need a word boundary rather than a plain
// substring. A bare `process` is as much a Node reach as `process.exit`, but
// "processes" or "preprocess" in a string is prose, and the boundary is what
// keeps the two apart.
const FORBIDDEN_WORDS = [
  /\bprocess\b/,
];

// Every .mjs file under a directory, recursively, sorted.
async function mjsFilesIn(dir) {
  const out = [];
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (e) {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const nested = await mjsFilesIn(full);
      for (const f of nested) out.push(f);
    } else if (entry.isFile() && entry.name.endsWith(".mjs")) {
      out.push(full);
    }
  }
  out.sort();
  return out;
}

// Strip comments from source text, keeping the code.
//
// A scanner rather than a regular expression: a regular expression that
// removes // comments also removes the rest of a line that contains "://",
// which every URL in this codebase does. Strings and template literals are
// kept verbatim, so a token inside a string is still found -- which is the
// point of the guard: a module that names Quickshell inside a string is
// reaching for it just as much as one that calls it.
//
// Block comments are removed, including the /* ... *\/ form.
function stripComments(source) {
  let out = "";
  let i = 0;
  const n = source.length;

  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];

    // A line comment runs to the end of the line.
    if (ch === "/" && next === "/") {
      while (i < n && source[i] !== "\n") i++;
      continue;
    }

    // A block comment runs to its terminator.
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < n && !(source[i] === "*" && source[i + 1] === "/")) i++;
      i += 2;
      // Keep the newlines, so the line numbers of what follows still line up.
      out += "\n";
      continue;
    }

    // A string literal: copied through, with its escapes honoured so a
    // string containing a quote does not end the literal early.
    if (ch === '"' || ch === "'") {
      const quote = ch;
      out += ch;
      i++;
      while (i < n) {
        if (source[i] === "\\") {
          out += source[i] + (source[i + 1] === undefined ? "" : source[i + 1]);
          i += 2;
          continue;
        }
        out += source[i];
        if (source[i] === quote) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    // A template literal: copied through, with ${...} holes copied through
    // as well.
    if (ch === "`") {
      out += ch;
      i++;
      while (i < n) {
        if (source[i] === "\\") {
          out += source[i] + (source[i + 1] === undefined ? "" : source[i + 1]);
          i += 2;
          continue;
        }
        if (source[i] === "`") {
          out += source[i];
          i++;
          break;
        }
        out += source[i];
        i++;
      }
      continue;
    }

    // A regex literal: skipped, so the "//" inside it is not a comment.
    // A regex can only appear where an expression can, which is after one
    // of these characters, or after the keywords `return` and `case` --
    // which is why the keyword check looks at the word that ends the
    // already-emitted code, never at its last character: a character can
    // never be "return". (The old check compared the single last character
    // against "return" and "case", which could never be true, so a regex
    // after either keyword was read as division and a "//" inside one
    // opened a comment.)
    if (ch === "/") {
      const before = out.replace(/\s+$/, "");
      const last = before[before.length - 1];
      const word = /([A-Za-z]+)$/.exec(before);
      const afterKeyword = word !== null
        && (word[1] === "return" || word[1] === "case");
      if (last === "(" || last === "," || last === "=" || last === ":" || last === "[" ||
          last === "!" || last === "&" || last === "|" || last === "?" || last === "{" ||
          last === ";" || afterKeyword) {
        // A regex literal, possibly with flags.
        out += ch;
        i++;
        let inClass = false;
        while (i < n) {
          if (source[i] === "\\") {
            out += source[i] + (source[i + 1] === undefined ? "" : source[i + 1]);
            i += 2;
            continue;
          }
          if (source[i] === "[") inClass = true;
          else if (source[i] === "]") inClass = false;
          out += source[i];
          if (source[i] === "/" && !inClass) {
            i++;
            while (i < n && /[a-z]/.test(source[i])) {
              out += source[i];
              i++;
            }
            break;
          }
          i++;
        }
        continue;
      }
    }

    out += ch;
    i++;
  }

  return out;
}

// Every import specifier in a module, as { line, specifier }.
//
// The specifier is the string between the quotes, whatever the syntax of the
// import is: `import x from "./y.mjs"`, `import { a } from "./y.mjs"`,
// `import "./y.mjs"`, a re-export (`export { a } from "./y.mjs"`,
// `export * from "./y.mjs"`) or a dynamic import (`import("./y.mjs")`). All
// of them are ways for a module to reach another file, so all of them are
// the guard's business -- a re-export or a dynamic import smuggles a
// dependency in just as surely as a static import does.
function importSpecifiers(source) {
  const out = [];
  const push = (match) => {
    out.push({ line: source.slice(0, match.index).split("\n").length, specifier: match[1] });
  };

  const re = /^\s*import\s+[^;]*?\sfrom\s*["']([^"']+)["']/gm;
  let match;
  while ((match = re.exec(source)) !== null) push(match);

  // A bare side-effect import: `import "./y.mjs"`.
  const bare = /^\s*import\s*["']([^"']+)["']/gm;
  while ((match = bare.exec(source)) !== null) push(match);

  // A re-export: `export { a } from "./y.mjs"` or `export * from "./y.mjs"`.
  const reexport = /^\s*export\s+[^;]*?\sfrom\s*["']([^"']+)["']/gm;
  while ((match = reexport.exec(source)) !== null) push(match);

  // A dynamic import: `import("./y.mjs")`, with or without await.
  const dynamic = /import\s*\(\s*["']([^"']+)["']/g;
  while ((match = dynamic.exec(source)) !== null) push(match);

  return out;
}

// The files under guard.
async function guardedFiles() {
  const core = await mjsFilesIn(CORE_DIR);
  const providers = await mjsFilesIn(PROVIDERS_DIR);
  return [...core, ...providers];
}

// -- 1. The forbidden tokens ------------------------------------------------

test("no core or provider module reaches for a shell API or a global", async () => {
  const files = await guardedFiles();
  assert.ok(files.length > 0, "there are modules to guard");

  for (const file of files) {
    const raw = await readFile(file, "utf8");
    const code = stripComments(raw);
    const rel = path.relative(ROOT_DIR, file);

    for (const token of FORBIDDEN) {
      assert.ok(
        !code.includes(token),
        `${rel} mentions ${token}, which the platform-neutral layer must not use`
      );
    }
    for (const pattern of FORBIDDEN_WORDS) {
      assert.ok(
        !pattern.test(code),
        `${rel} matches ${pattern}, which the platform-neutral layer must not use`
      );
    }
  }
});

test("every import in the guarded modules is relative and ends in .mjs", async () => {
  const files = await guardedFiles();

  for (const file of files) {
    const raw = await readFile(file, "utf8");
    const code = stripComments(raw);
    const rel = path.relative(ROOT_DIR, file);

    for (const { line, specifier } of importSpecifiers(code)) {
      assert.ok(
        specifier.startsWith("./") || specifier.startsWith("../"),
        `${rel}:${line} imports ${specifier}, which is not a relative path`
      );
      assert.ok(
        specifier.endsWith(".mjs"),
        `${rel}:${line} imports ${specifier}, which does not end in .mjs`
      );
    }
  }
});

test("the theme module imports nothing at all", async () => {
  const raw = await readFile(path.join(CORE_DIR, "Theme.mjs"), "utf8");
  const code = stripComments(raw);
  assert.deepEqual(
    importSpecifiers(code),
    [],
    "core/Theme.mjs must not import anything"
  );
});

test("the core layer exists and holds the expected modules", async () => {
  const files = await mjsFilesIn(CORE_DIR);
  const names = files.map((f) => path.basename(f)).sort();
  assert.deepEqual(names, ["Polling.mjs", "Settings.mjs", "Theme.mjs", "Verdict.mjs", "Version.mjs"]);
});

// -- 2. The comment stripper itself ----------------------------------------

test("the comment stripper leaves a URL alone", () => {
  const code = stripComments('var u = "https://example.com/x"; // a comment about it\n');
  assert.ok(code.includes("https://example.com/x"), "the URL survives");
  assert.ok(!code.includes("a comment about it"), "the comment is gone");
});

test("the comment stripper removes block comments", () => {
  const code = stripComments("var a = 1;\n/* a block\n   comment */\nvar b = 2;\n");
  assert.ok(!code.includes("a block"));
  assert.ok(code.includes("var b = 2;"));
});

test("the comment stripper keeps a token inside a string", () => {
  const code = stripComments('var s = "Quickshell.execDetached";\n');
  assert.ok(code.includes("Quickshell"), "a string is code, and the guard must see it");
});

test("the comment stripper does not treat a regex as a comment", () => {
  const code = stripComments('var re = /\\/\\/ not a comment/;\n');
  assert.ok(code.includes("not a comment"), "the regex survives");
});

test("the comment stripper knows a regex can follow return or case", () => {
  // The "//" inside the character class is part of the regex, not a comment,
  // and the rest of the line must survive it. This is the case the old,
  // unreachable keyword check silently skipped.
  const code = stripComments(
    "function f(s) {\n" +
    "  return /[//]/.test(s);\n" +
    "  switch (s) {\n" +
    '    case "a":\n' +
    "  }\n" +
    "  return 1 / 2;\n" +
    "}\n"
  );
  assert.ok(code.includes(".test(s)"), "the code after the regex survives");
  assert.ok(code.includes("return 1 / 2"), "a division after a number is still code");
  assert.ok(code.includes('case "a"'), "the switch survives");
});

test("import specifiers catch a re-export and a dynamic import", () => {
  const source = [
    'import { a } from "./one.mjs";',
    'import "./two.mjs";',
    'export { a } from "./three.mjs";',
    'export * from "./four.mjs";',
    'var late = import("./five.mjs");',
    'var later = Import("./not-a-import.mjs");',
  ].join("\n");
  assert.deepEqual(
    importSpecifiers(source).map((entry) => entry.specifier),
    ["./one.mjs", "./two.mjs", "./three.mjs", "./four.mjs", "./five.mjs"]
  );
});

test("import specifiers report the line a dynamic import sits on", () => {
  const source = 'import { a } from "./one.mjs";\n\nvar late = import("./two.mjs");\n';
  const entries = importSpecifiers(source);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].line, 1);
  assert.equal(entries[1].line, 3);
});

// -- 3. The registry still loads under node --------------------------------

test("the provider registry loads under node", () => {
  assert.equal(registry.length, 3);
  assert.deepEqual(
    registry.map((p) => p.id),
    ["eso", "ffxiv", "wow"]
  );
});

test("the registry looks a provider up by id", () => {
  assert.ok(byId("eso"));
  assert.equal(byId("eso").id, "eso");
  assert.equal(byId("nope"), null);
  assert.equal(byId(null), null);
  assert.equal(byId(undefined), null);
});
