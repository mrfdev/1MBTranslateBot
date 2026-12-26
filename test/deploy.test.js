const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const old = "a".repeat(40);
const active = "b".repeat(40);
const next = "c".repeat(40);

function deployment(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "translationbot-deploy-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const deploy = path.join(root, ".deploy");
  const releases = path.join(deploy, "releases");
  fs.cpSync(path.join(__dirname, "../operations"), path.join(root, "operations"), { recursive: true });
  fs.mkdirSync(path.join(root, "logs"));
  fs.writeFileSync(path.join(root, ".env"), "shared");
  for (const name of [old, active, next]) {
    const dir = path.join(releases, name);
    fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
    fs.writeFileSync(path.join(dir, "scripts/service-runner.js"), "");
    fs.writeFileSync(path.join(dir, "package.json"), "{}");
    fs.symlinkSync(path.join(root, ".env"), path.join(dir, ".env"));
    fs.symlinkSync(path.join(root, "logs"), path.join(dir, "logs"));
  }
  fs.symlinkSync(path.join("releases", active), path.join(deploy, "current"));
  fs.symlinkSync(path.join("releases", old), path.join(deploy, "previous"));

  // Use pre-staged releases and simulate only Git and macOS launchd.
  const git = path.join(root, "git");
  fs.writeFileSync(git, `#!/bin/sh
case "$1" in
  status) exit 0 ;;
  rev-parse) echo "$TEST_COMMIT" ;;
  *) exit 1 ;;
esac
`, { mode: 0o700 });
  const launchctl = path.join(root, "launchctl");
  fs.writeFileSync(launchctl, `#!/bin/sh
set -eu
cd "$TRANSLATIONBOT_PROJECT_ROOT"
case "$1" in
  print) test -f running || exit 1; printf 'state = running\\npid = 123\\n' ;;
  bootout) rm running ;;
  bootstrap)
    touch running
    if [ "$(readlink .deploy/current)" = "releases/$FAIL_RELEASE" ]; then exit 0; fi
    cat >> logs/translationbot-service.log <<'END'
[translate-bot] Discord login: ready
[translate-bot] Ollama mode: active
[translate-bot] Ollama service: available
[translate-bot] Configured Ollama model: available
END
    ;;
  *) exit 1 ;;
esac
`, { mode: 0o700 });

  function run(commit = next, { rollback = false, fail = "" } = {}) {
    const args = rollback ? ["--rollback"] : [];
    return spawnSync(process.execPath, [path.join(__dirname, "../scripts/deploy.js"), ...args], {
      cwd: root,
      encoding: "utf8",
      timeout: 15_000,
      env: {
        PATH: "/usr/bin:/bin",
        TEST_COMMIT: commit,
        FAIL_RELEASE: fail,
        TRANSLATIONBOT_HEALTH_TIMEOUT_MS: "1000",
        TRANSLATIONBOT_HEALTH_INTERVAL_MS: "50",
        TRANSLATIONBOT_PROJECT_ROOT: root,
        TRANSLATIONBOT_LAUNCH_AGENTS_DIR: path.join(root, "agents"),
        TRANSLATIONBOT_LAUNCHCTL: launchctl,
        TRANSLATIONBOT_GIT: git
      }
    });
  }
  return { root, deploy, releases, run };
}

test("a healthy deploy removes all older releases and keeps the one it replaced", (t) => {
  const { root, deploy, releases, run } = deployment(t);
  fs.cpSync(path.join(releases, old), path.join(releases, "f".repeat(40)), {
    recursive: true,
    verbatimSymlinks: true
  });
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(fs.readdirSync(releases).sort(), [active, next]);
  assert.equal(fs.readlinkSync(path.join(deploy, "current")), path.join("releases", next));
  assert.equal(fs.readlinkSync(path.join(deploy, "previous")), path.join("releases", active));
  assert.equal(fs.readFileSync(path.join(root, ".env"), "utf8"), "shared");
  assert.ok(fs.existsSync(path.join(root, "logs/translationbot-service.log")));
  assert.ok(!fs.existsSync(path.join(deploy, "deploy.lock")));
});

test("redeploying the same commit preserves the existing rollback release", (t) => {
  const { deploy, releases, run } = deployment(t);
  fs.unlinkSync(path.join(deploy, "current"));
  fs.symlinkSync(path.join(releases, active), path.join(deploy, "current"));
  const result = run(active);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.readlinkSync(path.join(deploy, "previous")), path.join("releases", old));
  assert.deepEqual(fs.readdirSync(releases).sort(), [old, active]);
});

test("cleanup skips staging files, symlinks, and directories without managed release links", (t) => {
  const { root, releases, run } = deployment(t);
  const outside = path.join(root, "unrelated");
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, "keep"), "untouched");
  const symlink = "d".repeat(40);
  const unknown = "e".repeat(40);
  const staging = `${old}.staging-123`;
  fs.symlinkSync(outside, path.join(releases, symlink));
  fs.mkdirSync(path.join(releases, staging));
  fs.mkdirSync(path.join(releases, unknown));
  fs.writeFileSync(path.join(releases, unknown, ".env"), "private");
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(fs.readdirSync(releases).sort(), [staging, active, next, symlink, unknown]);
  assert.equal(fs.readFileSync(path.join(releases, unknown, ".env"), "utf8"), "private");
  assert.equal(fs.readFileSync(path.join(outside, "keep"), "utf8"), "untouched");
});

test("a failed health check restores the active release without pruning", (t) => {
  const { deploy, releases, run } = deployment(t);
  const result = run(next, { fail: next });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Restored the previous release and verified it healthy/u);
  assert.deepEqual(fs.readdirSync(releases).sort(), [old, active, next]);
  assert.equal(fs.readlinkSync(path.join(deploy, "current")), path.join("releases", active));
  assert.equal(fs.readlinkSync(path.join(deploy, "previous")), path.join("releases", old));
});

test("manual rollback swaps the linked releases without pruning", (t) => {
  const { deploy, releases, run } = deployment(t);
  const result = run(next, { rollback: true });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(fs.readdirSync(releases).sort(), [old, active, next]);
  assert.equal(fs.readlinkSync(path.join(deploy, "current")), path.join("releases", old));
  assert.equal(fs.readlinkSync(path.join(deploy, "previous")), path.join("releases", active));
});

test("the first deploy skips cleanup until a rollback release is available", (t) => {
  const { deploy, releases, run } = deployment(t);
  fs.unlinkSync(path.join(deploy, "current"));
  fs.unlinkSync(path.join(deploy, "previous"));
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(fs.readdirSync(releases).sort(), [old, active, next]);
  assert.equal(fs.readlinkSync(path.join(deploy, "current")), path.join("releases", next));
  assert.ok(!fs.existsSync(path.join(deploy, "previous")));
});

test("an unsafe rollback link prevents cleanup without failing a healthy redeploy", (t) => {
  const { root, deploy, releases, run } = deployment(t);
  fs.unlinkSync(path.join(deploy, "previous"));
  fs.symlinkSync(root, path.join(deploy, "previous"));
  const result = run(active);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /cleanup incomplete/u);
  assert.deepEqual(fs.readdirSync(releases).sort(), [old, active, next]);
  assert.equal(fs.readlinkSync(path.join(deploy, "current")), path.join("releases", active));
  assert.equal(fs.readlinkSync(path.join(deploy, "previous")), root);
});

test("cleanup never deletes a directory traversed by an indirect rollback link", (t) => {
  const { deploy, releases, run } = deployment(t);
  const previous = path.join(deploy, "previous");
  fs.unlinkSync(previous);
  fs.symlinkSync(`releases/${next}/../${old}`, previous);
  const result = run(active);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(fs.readdirSync(releases).sort(), [old, active, next]);
  assert.equal(fs.realpathSync(previous), fs.realpathSync(path.join(releases, old)));
});

test("a checkout with a Git marker is never a disposable release", (t) => {
  const { releases, run } = deployment(t);
  const marker = path.join(releases, old, ".git");
  fs.writeFileSync(marker, "gitdir: elsewhere");
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.readFileSync(marker, "utf8"), "gitdir: elsewhere");
});

test("a broken Git symlink still protects an unexpected checkout", (t) => {
  const { releases, run } = deployment(t);
  const marker = path.join(releases, old, ".git");
  fs.symlinkSync("missing", marker);
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.readlinkSync(marker), "missing");
});
