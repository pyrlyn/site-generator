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
    fs.mkdirSync(path.join(root, ".git"));
    fs.writeFileSync(path.join(root, ".git/config"), `[remote "origin"]\n  url = https://github.com/pyrlyn/${repo}.git\n`);
    fs.writeFileSync(path.join(root, "README.md"), `# ${repo}\n\nA sample project.\n`);
    fs.writeFileSync(path.join(docs, "site.md"), `---\nrepo: https://github.com/pyrlyn/${repo}\n---\n`);
    for (const [rel, title] of Object.entries(notes)) {
      const dest = path.join(docs, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      const { name, body } = typeof title === "string" ? { name: title, body: `# ${title}\n\nSample note.\n` } : title;
      fs.writeFileSync(dest, `---\ntitle: ${name}\n---\n\n${body}`);
    }
    const build = spawnSync(process.execPath, [generator], {
      env: { ...process.env, GITHUB_REPOSITORY: `pyrlyn/${repo}`, PYRLYN_SITE_ROOT: root, PYRLYN_SITE_RELEASE_STATUS: "off" },
      encoding: "utf8",
    });
    assert.equal(build.status, 0, build.stderr);
    const read = (rel) => fs.readFileSync(path.join(root, "website", "dist", rel), "utf8");
    check(read, root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test("main Home note has a consistent Documentation label without changing its source or anchor", () => {
  withProject("pixel-diff", {
    "Home.md": { name: "pixel-diff documentation", body: "# pixel-diff documentation\n\nSample note. [[Usage]]\n\n## Start here\n\n\`\`\`md\n# A code heading\n\`\`\`\n\n# Another H1\n" },
    "README.md": "Independent README",
    "Usage.md": { name: "Usage", body: "# Usage\n\n[[Home#pixel-diff documentation|Original anchor]]\n" },
    "examples/Home.md": "Example home",
  }, (read, root) => {
    const home = read("index.html");
    assert.match(home, /href="docs\/home\.html">\s*<span class="vault-list__name">Documentation<\/span>\s*<span class="vault-list__path">Home\.md<\/span>/);
    assert.match(home, /href="docs\/usage\.html">\s*<span class="vault-list__name">Usage<\/span>/);
    assert.match(home, /href="docs\/examples\/home\.html">\s*<span class="vault-list__name">Example home<\/span>/);
    const docs = read("docs/home.html");
    assert.match(docs, /<h1 id="pixel-diff-documentation">Documentation<\/h1>/);
    assert.match(docs, /<title>Documentation — pixel-diff · Pyrlyn<\/title>/i);
    assert.match(docs, /href="home\.html" aria-current="page" data-nav-item="[^"]*Documentation[^"]*Home\.md[^"]*">Documentation<\/a>/);
    assert.match(docs, /class="docs-kicker" data-pagefind-ignore>pixel-diff docs <span>\/<\/span> Home\.md<\/div>/);
    assert.match(docs, /<p>Sample note\. <a href="usage\.html">Usage<\/a><\/p>/);
    assert.match(docs, /<h2 id="start-here">Start here<\/h2>/);
    assert.match(docs.replace(/<[^>]*>/g, ""), /# A code heading/);
    assert.match(docs, /<h1 id="another-h1">Another H1<\/h1>/);
    const usage = read("docs/usage.html");
    assert.match(usage, /href="home\.html#pixel-diff-documentation">Original anchor<\/a>/);
    assert.match(usage, /href="home\.html" data-nav-item="[^"]*Documentation[^"]*Home\.md[^"]*">Documentation<\/a>/);
    assert.match(usage, /<title>Usage — pixel-diff · Pyrlyn<\/title>/i);
    assert.match(read("docs/readme.html"), /<h1[^>]*>Independent README<\/h1>/);
    assert.match(read("docs/examples/home.html"), /<h1[^>]*>Example home<\/h1>/);
    assert.match(read("docs/readme.html"), /class="pager-link__title">Documentation<\/span>/);
    assert.match(usage, /<h4>Backlinks \(1\)<\/h4><ul><li><a href="home\.html">Documentation<\/a>/);
    const index = JSON.parse(read("search-index.json"));
    assert.equal(index.find((n) => n.slug === "home").title, "Documentation");
    assert.equal(index.find((n) => n.slug === "readme").title, "Independent README");
    assert.match(fs.readFileSync(path.join(root, "docs/Home.md"), "utf8"), /# pixel-diff documentation/);
    assert.equal(read("docs/index.html"), read("docs/home.html"));
  });
});

test("another project's primary README uses Documentation on both homepage card surfaces", () => {
  withProject("another-kit", { "README.md": "Another Kit manual" }, (read) => {
    const home = read("index.html");
    assert.match(home, /href="docs\/readme\.html">\s*<span class="vault-list__name">Documentation<\/span>\s*<span class="vault-list__path">README\.md<\/span>/);
    assert.match(home, /class="card" href="docs\/readme\.html">\s*<span class="card__kicker">docs\/README\.md<\/span>\s*<h3 class="card__title">Documentation<\/h3>/);
    assert.match(read("docs/readme.html"), /<h1 id="another-kit-manual">Documentation<\/h1>/);
    assert.match(read("docs/readme.html"), /<title>Documentation — another-kit · Pyrlyn<\/title>/i);
    assert.equal(read("docs/index.html"), read("docs/readme.html"));
  });
});

test("a vault without an explicit Home or README retains its authored note names", () => {
  withProject("another-kit", { "Usage.md": "Usage" }, (read) => {
    const home = read("index.html");
    assert.match(home, /<span class="vault-list__name">Usage<\/span>/);
    assert.match(home, /<h3 class="card__title">Usage<\/h3>/);
    assert.match(read("docs/usage.html"), /<h1[^>]*>Usage<\/h1>/);
    assert.match(read("docs/usage.html"), /data-nav-item="Usage Usage\.md">Usage<\/a>/);
    assert.equal(JSON.parse(read("search-index.json"))[0].title, "Usage");
  });
});
