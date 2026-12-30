// Tests for the release status: stable-release detection, the offline fallback to
// docs/Status.md, the "In development" banner and the install section. Run with: node --test
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  decideReleaseStatus,
  detectGitHubRepository,
  pickStableRelease,
  readStatusFrontmatter,
  releaseStatusDisabled,
} from "../release-status.mjs";

const GENERATOR_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const IN_DEV_NOTE = [
  "---",
  "title: Status",
  "release_status: in-development",
  "tags:",
  "  - status",
  "---",
  "",
  "> [!WARNING]",
  "> **In development.** This project has no stable release yet.",
  "",
].join("\n");

const STABLE_NOTE = [
  "---",
  "title: Status",
  "release_status: stable",
  "release_tag: v1.2.3",
  "---",
  "",
  "## Installation",
  "",
  "Latest stable release: [v1.2.3](https://github.com/pyrlyn/demo/releases/tag/v1.2.3).",
  "",
  "```sh",
  "brew install pyrlyn/tap/demo",
  "```",
  "",
  "```sh",
  "mise use -g github:pyrlyn/demo@1.2.3",
  "```",
  "",
  "[GitHub Releases](https://github.com/pyrlyn/demo/releases).",
  "",
  "See [[Usage]] for details.",
  "",
].join("\n");

test("pickStableRelease ignores drafts and prereleases and keeps 0.x releases", () => {
  assert.deepEqual(pickStableRelease([]), { stable: false });
  assert.deepEqual(pickStableRelease([{ tag_name: "v0.0.4", prerelease: true, draft: false }]), { stable: false });
  assert.deepEqual(pickStableRelease([{ tag_name: "v1.0.0", prerelease: false, draft: true }]), { stable: false });
  const picked = pickStableRelease([
    { tag_name: "v0.3.0-rc.1", prerelease: true, draft: false, published_at: "2026-12-10T00:00:00Z" },
    { tag_name: "v0.2.0", prerelease: false, draft: false, published_at: "2026-12-01T00:00:00Z" },
    { tag_name: "v0.1.0", prerelease: false, draft: false, published_at: "2026-11-01T00:00:00Z" },
  ]);
  assert.equal(picked.stable, true);
  assert.equal(picked.tag, "v0.2.0");
});

test("detectGitHubRepository prefers GITHUB_REPOSITORY and falls back to the origin remote", () => {
  assert.equal(detectGitHubRepository({ GITHUB_REPOSITORY: "pyrlyn/ketch" }, null), "pyrlyn/ketch");
  assert.equal(detectGitHubRepository({}, '[remote "origin"]\n\turl = git@github.com:pyrlyn/rtok.git\n'), "pyrlyn/rtok");
  assert.equal(detectGitHubRepository({}, '[remote "origin"]\n\turl = https://github.com/pyrlyn/zjit\n'), "pyrlyn/zjit");
  assert.equal(detectGitHubRepository({}, ""), null);
});

test("releaseStatusDisabled reads PYRLYN_SITE_RELEASE_STATUS", () => {
  for (const v of ["off", "0", "false", "OFF", "no", "disabled"]) assert.equal(releaseStatusDisabled({ PYRLYN_SITE_RELEASE_STATUS: v }), true, v);
  for (const v of [undefined, "", "on", "auto"]) assert.equal(releaseStatusDisabled({ PYRLYN_SITE_RELEASE_STATUS: v }), false, String(v));
});

test("decideReleaseStatus trusts the API and falls back to docs/Status.md offline", () => {
  const dev = readStatusFrontmatter(IN_DEV_NOTE);
  const stable = readStatusFrontmatter(STABLE_NOTE);
  assert.equal(dev.data.release_status, "in-development");
  assert.equal(stable.data.release_tag, "v1.2.3");
  // API wins over the committed note.
  assert.equal(decideReleaseStatus(dev, { ok: true, releases: [{ tag_name: "v1.0.0", prerelease: false }] }).state, "stable");
  assert.equal(decideReleaseStatus(stable, { ok: true, releases: [{ tag_name: "v1.0.0-rc.1", prerelease: true }] }).state, "in-development");
  // Offline: the note decides.
  assert.equal(decideReleaseStatus(dev, { ok: false, reason: "offline" }).state, "in-development");
  assert.equal(decideReleaseStatus(stable, null).state, "stable");
  // Offline without a note: unknown, nothing is rendered.
  assert.equal(decideReleaseStatus(null, { ok: false, reason: "offline" }).state, "unknown");
});

/** Starts a fake GitHub API. handler(req) returns { status, body }. */
function fakeApi(handler) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const out = handler(req);
      res.writeHead(out.status, { "content-type": "application/json" });
      res.end(JSON.stringify(out.body));
    });
    server.listen(0, "127.0.0.1", () => resolve({ server, url: "http://127.0.0.1:" + server.address().port }));
  });
}

function makeProject(statusNote) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pyrlyn-release-status-"));
  fs.mkdirSync(path.join(root, "docs"), { recursive: true });
  fs.mkdirSync(path.join(root, "website"), { recursive: true });
  fs.writeFileSync(path.join(root, "README.md"), "# demo\n\nA demo project.\n");
  fs.writeFileSync(path.join(root, "docs", "Home.md"), "# demo documentation\n\nHome note.\n");
  fs.writeFileSync(path.join(root, "docs", "Usage.md"), "# Usage\n\nUsage note.\n");
  fs.writeFileSync(path.join(root, "docs", "site.md"), "---\nrepo: https://github.com/pyrlyn/demo\n---\n");
  if (statusNote) fs.writeFileSync(path.join(root, "docs", "Status.md"), statusNote);
  return root;
}

function runBuild(root, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(GENERATOR_DIR, "build.mjs")], {
      env: { ...process.env, GITHUB_TOKEN: "", GH_TOKEN: "", GITHUB_REPOSITORY: "", PYRLYN_SITE_RELEASE_STATUS: "", ...env, PYRLYN_SITE_ROOT: root },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => { stdout += d; });
    child.stderr.on("data", (d) => { stderr += d; });
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

// Preserve markup and order assertions while inspecting literal command text.
const readDist = (root, rel) => fs.readFileSync(path.join(root, "website", "dist", rel), "utf8")
  .replace(/<span class="code__token"[^>]*>([\s\S]*?)<\/span>/g, "$1");
const BANNER = 'data-release-status="in-development"';
const INSTALL = 'class="section release-install"';

test("build shows the banner and source-first CTA when GitHub has no published release", async () => {
  const seen = [];
  const api = await fakeApi((req) => {
    seen.push({ url: req.url, auth: req.headers.authorization || "" });
    return { status: 200, body: [{ tag_name: "v0.0.4", prerelease: true, draft: true }] };
  });
  try {
    // The committed note says stable, but the API says there is no stable release: the API wins.
    const root = makeProject(STABLE_NOTE);
    const run = await runBuild(root, { GITHUB_REPOSITORY: "pyrlyn/demo", GITHUB_TOKEN: "test-token", PYRLYN_SITE_GITHUB_API_URL: api.url });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /Release status: in-development \(source: github\)/);
    assert.equal(seen.length, 1);
    assert.equal(seen[0].url, "/repos/pyrlyn/demo/releases?per_page=100");
    assert.equal(seen[0].auth, "Bearer test-token");
    for (const page of ["index.html", "docs/index.html", "docs/usage.html", "docs/status.html"]) {
      const html = readDist(root, page);
      assert.ok(html.includes(BANNER), page);
      assert.ok(html.includes("<strong>In development.</strong>"), page);
      assert.ok(!html.includes(INSTALL), page);
      assert.ok(html.indexOf(BANNER) < html.indexOf('<div class="hdr-wrap">'), page + ": banner above the header");
    }
    const home = readDist(root, "index.html");
    assert.match(home, /class="btn btn--primary" href="https:\/\/github\.com\/pyrlyn\/demo"[^>]*>.*View source on GitHub/);
    assert.ok(!home.includes("brew install pyrlyn/tap/demo"));
    assert.ok(!home.includes("/releases/tag/"));
    assert.ok(home.indexOf("git clone") > home.indexOf("Start exploring the vault"));
  } finally {
    api.server.close();
  }
});

test("build adds the install section from docs/Status.md when a stable release exists", async () => {
  const api = await fakeApi(() => ({ status: 200, body: [
    { tag_name: "v1.3.0-rc.1", prerelease: true, draft: false, published_at: "2026-12-20T00:00:00Z" },
    { tag_name: "v1.2.3", prerelease: false, draft: false, published_at: "2026-12-01T00:00:00Z" },
  ] }));
  try {
    const root = makeProject(STABLE_NOTE);
    const run = await runBuild(root, { GITHUB_REPOSITORY: "pyrlyn/demo", PYRLYN_SITE_GITHUB_API_URL: api.url });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /Release status: stable \(source: github, tag: v1\.2\.3\)/);
    const home = readDist(root, "index.html");
    assert.ok(!home.includes(BANNER));
    assert.ok(home.includes(INSTALL));
    assert.ok(home.includes("brew install pyrlyn/tap/demo"));
    assert.ok(home.indexOf('class="hero"') < home.indexOf(INSTALL));
    assert.ok(home.indexOf(INSTALL) < home.indexOf('class="vault-card"'));
    assert.ok(home.indexOf("brew install") < home.indexOf("mise use -g"));
    assert.ok(home.indexOf("mise use -g") < home.indexOf("GitHub Releases"));
    assert.ok(home.indexOf("git clone") > home.indexOf("Start exploring the vault"));
    assert.ok(home.indexOf("git clone") > home.indexOf("Development / source checkout"));
    assert.ok(home.includes('href="docs/usage.html"'), "wikilink in Status.md resolves from the home page");
    assert.ok(!readDist(root, "docs/usage.html").includes(INSTALL));
  } finally {
    api.server.close();
  }
});

test("build falls back to the confirmed stable release when install instructions are absent or stale", async () => {
  const api = await fakeApi(() => ({ status: 200, body: [
    { tag_name: "v1.3.0", prerelease: false, draft: false, published_at: "2026-12-20T00:00:00Z" },
  ] }));
  try {
    for (const note of [null, IN_DEV_NOTE, STABLE_NOTE, STABLE_NOTE.replace("release_tag: v1.2.3\n", "")]) {
      const root = makeProject(note);
      const run = await runBuild(root, { GITHUB_REPOSITORY: "pyrlyn/demo", PYRLYN_SITE_GITHUB_API_URL: api.url });
      assert.equal(run.status, 0, run.stderr);
      const home = readDist(root, "index.html");
      assert.ok(!home.includes(BANNER));
      assert.ok(home.includes(INSTALL));
      assert.ok(home.includes('href="https://github.com/pyrlyn/demo/releases/tag/v1.3.0"'));
      assert.ok(home.includes("Get the release on GitHub"));
      assert.ok(!home.includes("brew install pyrlyn/tap/demo"));
      assert.ok(home.indexOf(INSTALL) < home.indexOf('class="vault-card"'));
    }
  } finally {
    api.server.close();
  }
});

const PREVIEW_NOTE = STABLE_NOTE.replace("release_status: stable", "release_status: prerelease")
  .replaceAll("v1.2.3", "v0.0.4").replaceAll("@1.2.3", "@0.0.4")
  .replace("Latest stable release", "Preview release");

test("published previews preserve the in-development banner and display only matching preview instructions", async () => {
  const api = await fakeApi(() => ({ status: 200, body: [
    { tag_name: "v0.0.5", prerelease: true, draft: true, published_at: "2026-12-22T00:00:00Z" },
    { tag_name: "v0.0.4", prerelease: true, draft: false, published_at: "2026-12-20T00:00:00Z" },
  ] }));
  try {
    for (const note of [PREVIEW_NOTE, PREVIEW_NOTE.replace("release_tag: v0.0.4\n", ""), STABLE_NOTE, IN_DEV_NOTE, null]) {
      const root = makeProject(note);
      const run = await runBuild(root, { GITHUB_REPOSITORY: "pyrlyn/demo", PYRLYN_SITE_GITHUB_API_URL: api.url });
      assert.equal(run.status, 0, run.stderr);
      const home = readDist(root, "index.html");
      assert.ok(home.includes(BANNER));
      assert.ok(home.includes(INSTALL));
      assert.ok(home.includes('data-release-status="prerelease"'));
      assert.ok(home.includes("Preview release."));
      assert.ok(home.includes('href="https://github.com/pyrlyn/demo/releases/tag/v0.0.4"'));
      assert.ok(!home.includes("/releases/tag/v0.0.5"));
      assert.equal(home.includes("brew install pyrlyn/tap/demo"), note === PREVIEW_NOTE);
      assert.ok(home.indexOf(INSTALL) < home.indexOf('class="vault-card"'));
      assert.ok(!readDist(root, "docs/usage.html").includes(INSTALL));
    }
  } finally {
    api.server.close();
  }
});

test("an empty release API overrides an offline preview note and never advertises its installer", async () => {
  const api = await fakeApi(() => ({ status: 200, body: [] }));
  try {
    const root = makeProject(PREVIEW_NOTE);
    const run = await runBuild(root, { GITHUB_REPOSITORY: "pyrlyn/demo", PYRLYN_SITE_GITHUB_API_URL: api.url });
    assert.equal(run.status, 0, run.stderr);
    const home = readDist(root, "index.html");
    assert.ok(home.includes(BANNER));
    assert.ok(!home.includes(INSTALL));
    assert.ok(!home.includes("brew install pyrlyn/tap/demo"));
    assert.ok(!home.includes("/releases/tag/"));
  } finally {
    api.server.close();
  }
});

test("build falls back to docs/Status.md when the GitHub API fails", async () => {
  const api = await fakeApi(() => ({ status: 503, body: { message: "unavailable" } }));
  try {
    const devRoot = makeProject(IN_DEV_NOTE);
    const devRun = await runBuild(devRoot, { GITHUB_REPOSITORY: "pyrlyn/demo", PYRLYN_SITE_GITHUB_API_URL: api.url });
    assert.equal(devRun.status, 0, devRun.stderr);
    assert.match(devRun.stderr, /GitHub API unavailable/);
    assert.ok(readDist(devRoot, "index.html").includes(BANNER));

    const stableRoot = makeProject(STABLE_NOTE);
    const stableRun = await runBuild(stableRoot, { GITHUB_REPOSITORY: "pyrlyn/demo", PYRLYN_SITE_GITHUB_API_URL: api.url });
    assert.equal(stableRun.status, 0, stableRun.stderr);
    assert.match(stableRun.stdout, /Release status: stable \(source: docs\/Status\.md/);
    assert.ok(readDist(stableRoot, "index.html").includes(INSTALL));
    assert.ok(!readDist(stableRoot, "index.html").includes(BANNER));
    const legacyStableRoot = makeProject(STABLE_NOTE.replace("release_tag: v1.2.3\n", ""));
    const legacyStableRun = await runBuild(legacyStableRoot, { GITHUB_REPOSITORY: "pyrlyn/demo", PYRLYN_SITE_GITHUB_API_URL: api.url });
    assert.equal(legacyStableRun.status, 0, legacyStableRun.stderr);
    assert.ok(readDist(legacyStableRoot, "index.html").includes("brew install pyrlyn/tap/demo"), "legacy offline stable install remains visible");
    const previewRoot = makeProject(PREVIEW_NOTE);
    const previewRun = await runBuild(previewRoot, { GITHUB_REPOSITORY: "pyrlyn/demo", PYRLYN_SITE_GITHUB_API_URL: api.url });
    assert.equal(previewRun.status, 0, previewRun.stderr);
    const preview = readDist(previewRoot, "index.html");
    assert.ok(preview.includes(BANNER));
    assert.ok(preview.includes('data-release-status="prerelease"'));
    assert.ok(preview.includes("brew install pyrlyn/tap/demo"));
  } finally {
    api.server.close();
  }
});

test("build renders nothing when offline and docs/Status.md is missing, and can be disabled", async () => {
  const root = makeProject(null);
  const run = await runBuild(root, { GITHUB_REPOSITORY: "pyrlyn/demo", PYRLYN_SITE_GITHUB_API_URL: "http://127.0.0.1:9" });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /Release status: unknown/);
  assert.ok(!readDist(root, "index.html").includes(BANNER));
  assert.ok(!readDist(root, "index.html").includes(INSTALL));

  const devRoot = makeProject(IN_DEV_NOTE);
  const off = await runBuild(devRoot, { GITHUB_REPOSITORY: "pyrlyn/demo", PYRLYN_SITE_GITHUB_API_URL: "http://127.0.0.1:9", PYRLYN_SITE_RELEASE_STATUS: "off" });
  assert.equal(off.status, 0, off.stderr);
  assert.ok(!readDist(devRoot, "index.html").includes(BANNER));
  assert.ok(!off.stdout.includes("Release status:"));
  assert.ok(!readDist(devRoot, "index.html").includes(INSTALL));
});

test("legacy docs/site.md install command cannot masquerade as a supported release", async () => {
  const api = await fakeApi(() => ({ status: 200, body: [] }));
  try {
    const root = makeProject(IN_DEV_NOTE);
    fs.writeFileSync(path.join(root, "docs", "site.md"), "---\nrepo: https://github.com/pyrlyn/demo\ninstall: brew install imaginary-demo\n---\n");
    const run = await runBuild(root, { GITHUB_REPOSITORY: "pyrlyn/demo", PYRLYN_SITE_GITHUB_API_URL: api.url });
    assert.equal(run.status, 0, run.stderr);
    const home = readDist(root, "index.html");
    assert.ok(!home.includes("imaginary-demo"));
    assert.ok(home.includes("git clone https://github.com/pyrlyn/demo.git"));
  } finally {
    api.server.close();
  }
});

test("lowercase Markdown paths provide the actual README tagline and release note", async () => {
  const root = makeProject(STABLE_NOTE);
  try {
    for (const [from, to] of [
      ["README.md", "readme.md"], ["docs/Home.md", "docs/home.md"],
      ["docs/Status.md", "docs/status.md"], ["docs/Usage.md", "docs/usage.md"],
    ]) {
      // Two-step rename also works on case-insensitive filesystems.
      fs.renameSync(path.join(root, from), path.join(root, from + ".rename-temp"));
      fs.renameSync(path.join(root, from + ".rename-temp"), path.join(root, to));
    }
    fs.writeFileSync(path.join(root, "readme.md"), "# Demo\n\nLowercase README tagline.\n");
    const run = await runBuild(root, { GITHUB_REPOSITORY: "pyrlyn/demo", PYRLYN_SITE_GITHUB_API_URL: "http://127.0.0.1:9" });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /Release status: stable \(source: docs\/status\.md, tag: v1\.2\.3\)/);
    const home = readDist(root, "index.html");
    assert.ok(home.includes("Lowercase README tagline."));
    assert.ok(home.includes("brew install pyrlyn/tap/demo"));
    assert.ok(home.includes('href="docs/usage.html"'));
    assert.ok(home.includes(INSTALL));
    assert.ok(!home.includes(BANNER));
    assert.match(readDist(root, "docs/index.html"), /Documentation<\/h1>/);
    assert.match(readDist(root, "docs/status.html"), /docs <span>\/<\/span> status\.md/);
    const search = JSON.parse(readDist(root, "search-index.json"));
    assert.equal(search.find(n => n.slug === "status").rel, "status.md");
    assert.equal(search.find(n => n.slug === "home").rel, "home.md");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("case-equivalent Markdown notes select lowercase content without duplicate indexed URLs", async (t) => {
  const root = makeProject(IN_DEV_NOTE);
  try {
    if (fs.existsSync(path.join(root, "readme.md"))) {
      t.skip("filesystem cannot store two case-equivalent names");
      return;
    }
    fs.writeFileSync(path.join(root, "readme.md"), "# Demo\n\nPreferred lowercase README tagline.\n");
    fs.writeFileSync(path.join(root, "docs", "status.md"), STABLE_NOTE);
    fs.writeFileSync(path.join(root, "docs", "home.md"), "# Preferred Home\n\nPreferred lowercase note body.\n");
    const run = await runBuild(root, { GITHUB_REPOSITORY: "pyrlyn/demo", PYRLYN_SITE_GITHUB_API_URL: "http://127.0.0.1:9" });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stderr, /Documentation filename collision: using status\.md; ignored Status\.md/);
    assert.match(run.stderr, /Documentation filename collision: using home\.md; ignored Home\.md/);
    assert.match(run.stdout, /Indexed 3 pages/);
    assert.match(run.stdout, /source: docs\/status\.md/);
    const home = readDist(root, "index.html");
    assert.ok(home.includes("Preferred lowercase README tagline."));
    assert.ok(home.includes(INSTALL));
    assert.ok(!home.includes(BANNER));
    assert.match(readDist(root, "docs/index.html"), /Preferred lowercase note body\./);
    const search = JSON.parse(readDist(root, "search-index.json"));
    assert.equal(search.filter(n => n.slug === "status").length, 1);
    assert.equal(search.filter(n => n.slug === "home").length, 1);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
