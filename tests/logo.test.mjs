import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { validateSiteConfig, resolveProjectLogo } from "../lib/site-config.mjs";

const GEN_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LIGHT_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="#0C0E11"/></svg>';
const DARK_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="#F4F2ED"/></svg>';

function makeFixtureRepo(name, { siteJson, files = {} } = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "pyrlyn-site-gen-"));
  const repo = path.join(base, name);
  fs.mkdirSync(path.join(repo, "docs"), { recursive: true });
  fs.mkdirSync(path.join(repo, "website"), { recursive: true });
  fs.writeFileSync(path.join(repo, "README.md"), "# " + name + "\n\nTest project description.\n");
  fs.writeFileSync(path.join(repo, "docs", "overview.md"), "# Overview\n\nHello from " + name + ".\n");
  if (siteJson !== undefined) {
    fs.writeFileSync(path.join(repo, "website", "site.json"), JSON.stringify(siteJson, null, 2));
  }
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(repo, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }
  return { base, repo };
}

function runBuild(repo) {
  return spawnSync(process.execPath, [path.join(GEN_DIR, "build.mjs")], {
    // The release status asks the GitHub API; these tests cover the logo and stay offline.
    env: { ...process.env, PYRLYN_SITE_ROOT: repo, PYRLYN_SITE_RELEASE_STATUS: "off" },
    encoding: "utf8",
  });
}

test("auto-detects assets/logo.svg and assets/logo-dark.svg with zero config", () => {
  const { base, repo } = makeFixtureRepo("demo-dual", {
    siteJson: { generator: "pyrlyn/site-generator", version: "v1.1.0" },
    files: { "assets/logo.svg": LIGHT_SVG, "assets/logo-dark.svg": DARK_SVG },
  });
  try {
    const res = runBuild(repo);
    assert.equal(res.status, 0, res.stderr);
    assert.ok(fs.existsSync(path.join(repo, "website/dist/assets/logo.svg")));
    assert.ok(fs.existsSync(path.join(repo, "website/dist/assets/logo-dark.svg")));
    const html = fs.readFileSync(path.join(repo, "website/dist/index.html"), "utf8");
    const heroLogoIdx = html.indexOf('<span class="hero__logo">');
    const h1Idx = html.indexOf('<h1 class="hero__title hero__title--logo">');
    assert.ok(h1Idx > 0 && heroLogoIdx > h1Idx && heroLogoIdx < html.indexOf("</h1>", h1Idx), "hero logo must render inside h1");
    const h1 = html.slice(h1Idx, html.indexOf("</h1>", h1Idx));
    assert.ok(h1.endsWith('</span><span class="hero__name">demo-dual<span class="hero__dot">.</span></span>'));
    assert.ok(html.includes('class="proj-logo__img proj-logo__img--light" src="assets/logo.svg"'));
    assert.ok(html.includes('class="proj-logo__img proj-logo__img--dark" src="assets/logo-dark.svg"'));
    assert.ok(html.includes('<span class="brand__proj-logo" aria-hidden="true">'));
    const docHtml = fs.readFileSync(path.join(repo, "website/dist/docs/index.html"), "utf8");
    assert.ok(docHtml.includes('src="../assets/logo.svg"'));
    assert.ok(docHtml.includes('src="../assets/logo-dark.svg"'));
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test("auto-detects single assets/logo.svg without dark variant", () => {
  const { base, repo } = makeFixtureRepo("demo-single", {
    siteJson: { generator: "pyrlyn/site-generator", version: "v1.1.0" },
    files: { "assets/logo.svg": LIGHT_SVG },
  });
  try {
    const res = runBuild(repo);
    assert.equal(res.status, 0, res.stderr);
    assert.ok(fs.existsSync(path.join(repo, "website/dist/assets/logo.svg")));
    assert.ok(!fs.existsSync(path.join(repo, "website/dist/assets/logo-dark.svg")));
    const html = fs.readFileSync(path.join(repo, "website/dist/index.html"), "utf8");
    assert.ok(html.includes('<span class="hero__logo"><img class="proj-logo__img" src="assets/logo.svg"'));
    assert.ok(!html.includes("proj-logo__img--dark"));
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test("renders nothing when no logo exists — no placeholder, no warning, no error", () => {
  const { base, repo } = makeFixtureRepo("demo-nologo", {
    siteJson: { generator: "pyrlyn/site-generator", version: "v1.1.0" },
  });
  try {
    const res = runBuild(repo);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stderr.trim(), "");
    assert.ok(!fs.existsSync(path.join(repo, "website/dist/assets/logo.svg")));
    const html = fs.readFileSync(path.join(repo, "website/dist/index.html"), "utf8");
    assert.ok(!html.includes("hero__logo"));
    assert.ok(!html.includes("brand__proj-logo"));
    assert.ok(!html.includes("proj-logo__img"));
    assert.ok(!html.includes("hero__title--logo"));
    assert.ok(!html.includes("hero__name"));
    assert.ok(html.includes('<h1 class="hero__title">demo-nologo<span class="hero__dot">.</span></h1>'));
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test("supports explicit logo override in site.json (string and { light, dark })", () => {
  const { base, repo } = makeFixtureRepo("demo-override", {
    siteJson: {
      generator: "pyrlyn/site-generator",
      version: "v1.1.0",
      logo: { light: "brand/mark.svg", dark: "brand/mark-dark.svg" },
    },
    files: { "brand/mark.svg": LIGHT_SVG, "brand/mark-dark.svg": DARK_SVG },
  });
  try {
    const res = runBuild(repo);
    assert.equal(res.status, 0, res.stderr);
    assert.ok(fs.existsSync(path.join(repo, "website/dist/assets/logo.svg")));
    assert.ok(fs.existsSync(path.join(repo, "website/dist/assets/logo-dark.svg")));
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test("validates site.json logo contract and rejects invalid values", () => {
  assert.throws(() => validateSiteConfig({ version: "v1.1.0", logo: 123 }), /must be a path string/);
  assert.throws(() => validateSiteConfig({ version: "v1.1.0", logo: "../outside.svg" }), /stay inside the repository/);
  assert.throws(() => validateSiteConfig({ version: "v1.1.0", logo: { dark: "a.svg" } }), /logo\.light/);
  assert.throws(() => validateSiteConfig({ version: "v1.1.0", logo: { light: "a.svg", extra: "b.svg" } }), /unknown property/);
  const { base, repo } = makeFixtureRepo("demo-missing", {});
  try {
    assert.throws(
      () => resolveProjectLogo(repo, { version: "v1.1.0", logo: "brand/does-not-exist.svg" }),
      /file not found/
    );
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test("accepts the analytics settings next to a logo", () => {
  const analytics = { gaMeasurementId: "off", allowedDomain: "pyrlyn.dev" };
  assert.deepEqual(validateSiteConfig({ version: "v1.1.0", logo: "a.svg", analytics }).analytics, analytics);
  assert.equal(validateSiteConfig({ version: "v1.1.0", analytics: false }).analytics, false);
});

test("site.schema.json is valid JSON and lists every accepted property", () => {
  const schema = JSON.parse(fs.readFileSync(path.join(GEN_DIR, "site.schema.json"), "utf8"));
  assert.ok(new RegExp(schema.properties.version.pattern).test("v1.1.0"));
  assert.deepEqual(Object.keys(schema.properties).sort(), ["$schema", "analytics", "generator", "logo", "version"]);
});
