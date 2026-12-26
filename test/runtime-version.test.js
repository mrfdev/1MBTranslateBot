const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { assertNodeVersion } = require("../src/runtime-version");

test("accepts the pinned Node runtime and rejects version drift", () => {
  assert.doesNotThrow(() => assertNodeVersion());
  assert.doesNotThrow(() => assertNodeVersion("26.15.1"));
  for (const version of ["22.23.3", "24.21.0", "26.12.1", "26.15.0", "26.15.2", "27.0.0"]) {
    assert.throws(() => assertNodeVersion(version), /requires Node.js 26\.15\.1/u);
  }
});

test("development and install version pins match the required runtime", () => {
  const root = path.resolve(__dirname, "..");
  const expected = require("../package.json").engines.node;
  for (const file of [".node-version", ".nvmrc"]) {
    assert.equal(fs.readFileSync(path.join(root, file), "utf8").trim(), expected);
  }
  assert.equal(require("../package-lock.json").packages[""].engines.node, expected);
});
