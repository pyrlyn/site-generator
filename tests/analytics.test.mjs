// Tests for the analytics snippet: IDs, website/site.json overrides, the hostname guard,
// and the rendered output of a sample site build. Run with: node --test
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  ANALYTICS_DEFAULTS,
  analyticsHeadTag,
  analyticsScript,
  resolveAnalyticsConfig,
} from "../analytics.mjs";

const GENERATOR_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const GA_ID = "G-61CRNDXXYK";
const POSTHOG_KEY = "phc_oirHFL4DjcX7uyo2fmEaiXB3KA25Qyv8HoAbVEv32xkH";
const POSTHOG_HOST = "https://eu.i.posthog.com";

function extractSnippet(html) {
  const m = html.match(/<script data-pyrlyn-analytics>([\s\S]*?)<\/script>/);
  return m ? m[1] : null;
}

/** Runs the inline snippet in a fake browser for the given hostname and returns what it loaded. */
function runSnippet(snippet, hostname) {
  const loaded = [];
  const posthogInits = [];
  const listeners = {};
  const makeElement = () => ({
    set src(value) { loaded.push(value); },
    get src() { return ""; },
  });
  const document = {
    readyState: "complete",
    createElement: makeElement,
    getElementsByTagName: () => [{ parentNode: { insertBefore() {} } }],
    head: { appendChild(el) { if (el.src) loaded.push(el.src); } },
  };
  const window = {
    requestIdleCallback: (fn) => fn(),
    addEventListener: (name, fn) => { listeners[name] = fn; },
  };
  // The context object is the window, as in a browser, so `window.gtag = ...` defines the global gtag.
  Object.assign(window, {
    document,
    location: { hostname },
    setTimeout: (fn) => fn(),
    addEventListener: (name, fn) => { listeners[name] = fn; },
  });
  window.window = window;
  const context = vm.createContext(window);
  vm.runInContext(snippet, context, { timeout: 1000 });
  if (window.posthog && window.posthog._i) {
    for (const [key, options] of window.posthog._i) posthogInits.push({ key, options });
  }
  return { loaded, posthogInits, dataLayer: window.dataLayer };
}

test("defaults are the pyrlyn.dev landing IDs and analytics is on", () => {
  const cfg = resolveAnalyticsConfig({});
  assert.equal(cfg.enabled, true);
  assert.equal(cfg.gaMeasurementId, GA_ID);
  assert.equal(cfg.posthogKey, POSTHOG_KEY);
  assert.equal(cfg.posthogHost, POSTHOG_HOST);
  assert.equal(cfg.gtmContainerId, "");
  assert.equal(cfg.allowedDomain, "pyrlyn.dev");
  assert.deepEqual({ ...ANALYTICS_DEFAULTS }, { ...cfg });
});

test("snippet contains the landing IDs and the hostname guard", () => {
  const tag = analyticsHeadTag(resolveAnalyticsConfig({}));
  assert.match(tag, /^<script data-pyrlyn-analytics>/);
  const snippet = extractSnippet(tag);
  assert.ok(snippet.includes(`const gaId="${GA_ID}"`));
  assert.ok(snippet.includes(`const phKey="${POSTHOG_KEY}"`));
  assert.ok(snippet.includes(`const phHost="${POSTHOG_HOST}"`));
  assert.ok(snippet.includes("cross_subdomain_cookie:true"));
  assert.ok(snippet.includes('d="pyrlyn.dev"'));
  assert.ok(snippet.includes('h!==d&&h.slice(-(d.length+1))!=="."+d'));
  assert.ok(!snippet.includes("</script"));
});

test("snippet loads GA4 and PostHog on pyrlyn.dev and its subdomains", () => {
  const snippet = analyticsScript(resolveAnalyticsConfig({}));
  for (const host of ["pyrlyn.dev", "ketch.pyrlyn.dev", "ZBMK.pyrlyn.dev", "a.b.pyrlyn.dev"]) {
    const r = runSnippet(snippet, host);
    assert.ok(r.loaded.includes(`https://www.googletagmanager.com/gtag/js?id=${GA_ID}`), host);
    assert.ok(r.loaded.some((src) => src.startsWith("https://eu-assets.i.posthog.com/static/array.js")), host);
    assert.equal(r.posthogInits.length, 1, host);
    assert.equal(r.posthogInits[0].key, POSTHOG_KEY);
    assert.equal(r.posthogInits[0].options.api_host, POSTHOG_HOST);
    assert.equal(r.posthogInits[0].options.cross_subdomain_cookie, true);
    assert.ok(r.dataLayer.some((entry) => entry[0] === "config" && entry[1] === GA_ID), host);
  }
});

test("snippet loads nothing on previews, localhost, github.io or look-alike domains", () => {
  const snippet = analyticsScript(resolveAnalyticsConfig({}));
  for (const host of [
    "pyrlyn-ketch.pages.dev",
    "abc123.pyrlyn-ketch.pages.dev",
    "localhost",
    "127.0.0.1",
    "pyrlyn.github.io",
    "notpyrlyn.dev",
    "pyrlyn.dev.example.com",
    "",
  ]) {
    const r = runSnippet(snippet, host);
    assert.deepEqual(r.loaded, [], host);
    assert.deepEqual(r.posthogInits, [], host);
    assert.equal(r.dataLayer, undefined, host);
  }
});

test("website/site.json can disable analytics or single trackers", () => {
  assert.equal(analyticsHeadTag(resolveAnalyticsConfig({ analytics: false })), "");
  assert.equal(analyticsHeadTag(resolveAnalyticsConfig({ analytics: { enabled: false } })), "");
  const noGa = analyticsScript(resolveAnalyticsConfig({ analytics: { gaMeasurementId: "off" } }));
  assert.ok(noGa.includes('const gaId=""'));
  assert.ok(noGa.includes(POSTHOG_KEY));
  const noPh = analyticsScript(resolveAnalyticsConfig({ analytics: { posthogKey: "off" } }));
  assert.ok(noPh.includes('const phKey=""'));
  assert.ok(noPh.includes(GA_ID));
  assert.equal(analyticsHeadTag(resolveAnalyticsConfig({ analytics: { gaMeasurementId: "off", posthogKey: "off" } })), "");
});

test("website/site.json can override IDs and add a GTM container", () => {
  const cfg = resolveAnalyticsConfig({
    analytics: { gaMeasurementId: "G-TEST123", posthogKey: "phc_test", gtmContainerId: "GTM-TEST123" },
  });
  const snippet = analyticsScript(cfg);
  assert.ok(snippet.includes('const gaId="G-TEST123"'));
  assert.ok(snippet.includes('const phKey="phc_test"'));
  const on = runSnippet(snippet, "ketch.pyrlyn.dev");
  assert.ok(on.loaded.includes("https://www.googletagmanager.com/gtm.js?id=GTM-TEST123"));
  const off = runSnippet(snippet, "x.pages.dev");
  assert.deepEqual(off.loaded, []);
});

test("invalid overrides warn and fall back to the defaults", () => {
  const warnings = [];
  const cfg = resolveAnalyticsConfig(
    { analytics: { gaMeasurementId: "UA-1", posthogHost: "http://insecure", allowedDomain: "bad domain" } },
    warnings,
  );
  assert.equal(cfg.gaMeasurementId, GA_ID);
  assert.equal(cfg.posthogHost, POSTHOG_HOST);
  assert.equal(cfg.allowedDomain, "pyrlyn.dev");
  assert.equal(warnings.length, 3);
});

function makeSampleRepo(siteJson) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pyrlyn-site-generator-"));
  fs.mkdirSync(path.join(root, "docs"), { recursive: true });
  fs.mkdirSync(path.join(root, "website"), { recursive: true });
  fs.writeFileSync(path.join(root, "README.md"), "# sample\n\nA sample project for the generator tests.\n");
  fs.writeFileSync(path.join(root, "docs", "Home.md"), "# Home\n\nWelcome to the sample docs.\n");
  fs.writeFileSync(path.join(root, "docs", "Guide.md"), "# Guide\n\nSee [[Home]].\n");
  fs.writeFileSync(path.join(root, "website", "site.json"), JSON.stringify(siteJson, null, 2));
  return root;
}

function buildSample(siteJson) {
  const root = makeSampleRepo(siteJson);
  const run = spawnSync(process.execPath, [path.join(GENERATOR_DIR, "build.mjs")], {
    env: { ...process.env, PYRLYN_SITE_ROOT: root },
    encoding: "utf8",
  });
  assert.equal(run.status, 0, run.stderr);
  const dist = path.join(root, "website", "dist");
  const pages = ["index.html", "docs/index.html", "docs/guide.html"].map((rel) => path.join(dist, rel));
  for (const page of pages) assert.ok(fs.existsSync(page), `missing ${page}`);
  return { root, dist, pages: pages.map((p) => fs.readFileSync(p, "utf8")) };
}

test("sample site build renders the snippet on every page", () => {
  const { root, pages } = buildSample({ generator: "pyrlyn/site-generator", version: "v1.1.0" });
  try {
    for (const html of pages) {
      const snippet = extractSnippet(html);
      assert.ok(snippet, "snippet missing");
      assert.ok(html.indexOf("data-pyrlyn-analytics") < html.indexOf("</head>"));
      assert.ok(snippet.includes(GA_ID));
      assert.ok(snippet.includes(POSTHOG_KEY));
      assert.ok(snippet.includes(POSTHOG_HOST));
      assert.ok(runSnippet(snippet, "sample.pyrlyn.dev").loaded.length > 0);
      assert.deepEqual(runSnippet(snippet, "sample.pages.dev").loaded, []);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("sample site build honours analytics: false in website/site.json", () => {
  const { root, pages } = buildSample({ generator: "pyrlyn/site-generator", version: "v1.1.0", analytics: false });
  try {
    for (const html of pages) {
      assert.ok(!html.includes("data-pyrlyn-analytics"));
      assert.ok(!html.includes(POSTHOG_KEY));
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
