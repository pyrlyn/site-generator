import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const generator = fileURLToPath(new URL("../build.mjs", import.meta.url));

function withProject(repo, notes, check) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pyrlyn-doc-label-"));
  try {
    const docs = path.join(root, "docs");
    fs.mkdirSync(docs, { recursive: true });
    fs.mkdirSync(path.join(root, "website"));
    fs.writeFileSync(path.join(root, "README.md"), `# ${repo}\n\nA sample project.\n`);
    fs.writeFileSync(path.join(docs, "site.md"), `---\nrepo: https://github.com/pyrlyn/${repo}\n---\n`);
    for (const [rel, title] of Object.entries(notes)) {
      const dest = path.join(docs, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, `---\ntitle: ${title}\n---\n\n# ${title}\n\nSample note.\n`);
    }
    const build = spawnSync(process.execPath, [generator], {
      env: { ...process.env, GITHUB_REPOSITORY: `pyrlyn/${repo}`, PYRLYN_SITE_ROOT: root, PYRLYN_SITE_RELEASE_STATUS: "off" },
      encoding: "utf8",
    });
    assert.equal(build.status, 0, build.stderr);
    const read = (rel) => fs.readFileSync(path.join(root, "website", "dist", rel), "utf8");
    check(read);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test("main Home note has a consistent Documentation label without renaming the note", () => {
  withProject("pixel-diff", { "Home.md": "pixel-diff documentation", "Usage.md": "Usage", "examples/Home.md": "Example home" }, (read) => {
    const home = read("index.html");
    assert.match(home, /href="docs\/home\.html">\s*<span class="vault-list__name">Documentation<\/span>\s*<span class="vault-list__path">Home\.md<\/span>/);
    assert.match(home, /href="docs\/usage\.html">\s*<span class="vault-list__name">Usage<\/span>/);
    assert.match(home, /href="docs\/examples\/home\.html">\s*<span class="vault-list__name">Example home<\/span>/);
    assert.match(read("docs/home.html"), /<h1[^>]*>pixel-diff documentation<\/h1>/);
    assert.equal(read("docs/index.html"), read("docs/home.html"));
  });
});

test("another project's primary README uses Documentation on both homepage card surfaces", () => {
  withProject("another-kit", { "README.md": "Another Kit manual" }, (read) => {
    const home = read("index.html");
    assert.match(home, /href="docs\/readme\.html">\s*<span class="vault-list__name">Documentation<\/span>\s*<span class="vault-list__path">README\.md<\/span>/);
    assert.match(home, /class="card" href="docs\/readme\.html">\s*<span class="card__kicker">docs\/README\.md<\/span>\s*<h3 class="card__title">Documentation<\/h3>/);
    assert.match(read("docs/readme.html"), /<h1[^>]*>Another Kit manual<\/h1>/i);
    assert.equal(read("docs/index.html"), read("docs/readme.html"));
  });
});

test("a vault without an explicit Home or README retains its authored note names", () => {
  withProject("another-kit", { "Usage.md": "Usage" }, (read) => {
    const home = read("index.html");
    assert.match(home, /<span class="vault-list__name">Usage<\/span>/);
    assert.match(home, /<h3 class="card__title">Usage<\/h3>/);
    assert.match(read("docs/usage.html"), /<h1[^>]*>Usage<\/h1>/);
  });
});
