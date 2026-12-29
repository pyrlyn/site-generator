import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { PAGEFIND_VERSION } from "../lib/search-index.mjs";

const generator = fileURLToPath(new URL("../build.mjs", import.meta.url));

function withProject(notes, check, extraEnv = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pyrlyn-search-"));
  try {
    fs.mkdirSync(path.join(root, "website"));
    fs.mkdirSync(path.join(root, "docs"));
    fs.writeFileSync(path.join(root, "README.md"), "# Sample\n\nDescription.\n");
    for (const [rel, md] of Object.entries(notes)) {
      const file = path.join(root, "docs", rel);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, md);
    }
    const build = spawnSync(process.execPath, [generator], {
      env: { ...process.env, PYRLYN_SITE_ROOT: root, PYRLYN_SITE_RELEASE_STATUS: "off", ...extraEnv },
      encoding: "utf8",
    });
    const dist = path.join(root, "website", "dist");
    check(build, dist);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test("Pagefind indexes actual documentation routes, excluding the duplicated home and navigation", () => {
  withProject({
    "Home.md": "# Home\n\nquizzacious content\n",
    "nested/Usage.md": "# Usage\n\nonomatopoeia content\n",
  }, (build, dist) => {
    assert.equal(build.status, 0, build.stderr);
    assert.match(build.stdout, /Indexed 2 pages/);
    assert.ok(fs.existsSync(path.join(dist, "pagefind", "pagefind.js")));
    const metadata = JSON.parse(fs.readFileSync(path.join(dist, "pagefind", "pagefind-entry.json"), "utf8"));
    assert.equal(metadata.version, PAGEFIND_VERSION);
    const home = fs.readFileSync(path.join(dist, "docs", "home.html"), "utf8");
    const nested = fs.readFileSync(path.join(dist, "docs", "nested", "usage.html"), "utf8");
    assert.match(home, /data-pagefind-body/);
    assert.match(home, /data-pagefind-ignore/);
    assert.match(nested, /href="\.\.\/\.\.\/assets\/pyrlyn.css"/);
    assert.match(nested, /type="button" data-search-open/);
    assert.match(nested, /<dialog class="doc-search"/);
    assert.match(nested, /role="status" aria-live="polite"/);
    assert.doesNotMatch(nested, /data-nav-filter/);
    assert.equal(fs.readFileSync(path.join(dist, "docs", "index.html"), "utf8"), home);
  });
});

test("no notes means no search index or unusable search controls", () => {
  withProject({}, (build, dist) => {
    assert.equal(build.status, 0, build.stderr);
    assert.ok(!fs.existsSync(path.join(dist, "pagefind")));
    assert.doesNotMatch(fs.readFileSync(path.join(dist, "index.html"), "utf8"), /data-search-open/);
  });
});

test("an unavailable explicitly configured Pagefind CLI fails the build", () => {
  withProject({ "Home.md": "# Home\n\nContent\n" }, (build) => {
    assert.notEqual(build.status, 0);
    assert.match(build.stderr, /Pagefind failed/);
  }, { PYRLYN_PAGEFIND_BIN: path.join(os.tmpdir(), "pyrlyn-no-such-pagefind-command") });
});

test("a relative configured Pagefind executable never resolves through PATH", () => {
  withProject({ "Home.md": "# Home\n\nContent\n" }, (build) => {
    assert.notEqual(build.status, 0);
    assert.match(build.stderr, /PYRLYN_PAGEFIND_BIN must be an absolute/);
  }, { PYRLYN_PAGEFIND_BIN: "pagefind" });
});

test("the pinned npm fallback ignores PATH-shadowed Pagefind and npm executables", () => {
  const shadow = fs.mkdtempSync(path.join(os.tmpdir(), "pyrlyn-search-path-"));
  try {
    for (const name of ["pagefind", "npm"]) {
      fs.writeFileSync(path.join(shadow, name), "#!/bin/sh\nexit 77\n", { mode: 0o755 });
      fs.writeFileSync(path.join(shadow, name + ".cmd"), "@exit /b 77\r\n");
    }
    withProject({ "Home.md": "# Home\n\nContent\n" }, (build, dist) => {
      assert.equal(build.status, 0, build.stderr);
      const metadata = JSON.parse(fs.readFileSync(path.join(dist, "pagefind", "pagefind-entry.json"), "utf8"));
      assert.equal(metadata.version, PAGEFIND_VERSION);
    }, {
      PATH: shadow + path.delimiter + process.env.PATH,
      MISE_DATA_DIR: path.join(shadow, "no-mise-install"),
      PYRLYN_PAGEFIND_BIN: "",
    });
  } finally {
    fs.rmSync(shadow, { recursive: true, force: true });
  }
});

test("the deployed Pagefind WASM runtime searches body text and honors a site subpath", { concurrency: false }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pyrlyn-search-runtime-"));
  try {
    fs.mkdirSync(path.join(root, "website"));
    fs.mkdirSync(path.join(root, "docs"));
    fs.writeFileSync(path.join(root, "README.md"), "# Demo\n");
    fs.writeFileSync(path.join(root, "docs", "Home.md"), "# Home\n\nGeneral introduction.\n");
    fs.writeFileSync(path.join(root, "docs", "Usage.md"), "# Usage\n\nPerceptual quizzacious threshold.\n");
    const built = spawnSync(process.execPath, [generator], {
      env: { ...process.env, PYRLYN_SITE_ROOT: root, PYRLYN_SITE_RELEASE_STATUS: "off" }, encoding: "utf8"
    });
    assert.equal(built.status, 0, built.stderr);
    // Use the real emitted browser search module and WASM in an isolated
    // Node subprocess, supplying only the filesystem-backed HTTP responses.
    const script = `
      import fs from "node:fs/promises";
      import path from "node:path";
      import assert from "node:assert/strict";
      import { pathToFileURL } from "node:url";
      const root = process.argv[1];
      globalThis.location = new URL("https://example.test/project/docs/home.html");
      globalThis.fetch = async (request) => {
        const url = new URL(typeof request === "string" ? request : request.url || String(request), location);
        assert.equal(url.origin, location.origin);
        assert.ok(url.pathname.startsWith("/project/pagefind/"));
        try {
          return new Response(await fs.readFile(path.join(root, url.pathname.slice("/project/".length))),
            { headers: { "Content-Type": url.pathname.includes("wasm") ? "application/wasm" : "application/octet-stream" } });
        } catch { return new Response("", { status: 404 }); }
      };
      const pf = await import(pathToFileURL(path.join(root, "pagefind", "pagefind.js")));
      await pf.options({baseUrl: "/project/", basePath: "/project/pagefind/", noWorker: true});
      await pf.init();
      const search = await pf.search("quizzacious");
      assert.equal(search.results.length, 1);
      const data = await search.results[0].data();
      assert.equal(data.url, "/project/docs/usage.html");
      assert.match(data.plain_excerpt, /quizzacious/);
      assert.equal((await pf.search("xyzzvqqwzzq")).results.length, 0);
    `;
    const proof = spawnSync(process.execPath, ["--input-type=module", "-e", script, path.join(root, "website", "dist")], { encoding: "utf8" });
    assert.equal(proof.status, 0, proof.stderr);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
