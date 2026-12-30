import assert from "node:assert/strict";
import { test } from "node:test";
import { renderCodeBlock, highlightCode } from "../lib/code-block.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const text = html => html.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<")
  .replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const generator = fileURLToPath(new URL("../build.mjs", import.meta.url));

test("real syntax tokens for shell, PowerShell, Zig, Swift, Kotlin, Dart and common languages", () => {
  for (const [lang, source] of Object.entries({
    sh: 'brew install foo && echo "$HOME"', bash: "echo hello", powershell: "$env:PATH; Write-Host 'hi'",
    ps1: "Write-Host 'hi'", cmd: "@echo off", zig: "const x: i32 = 42;",
    swift: 'let x: String = "hello"', kotlin: "val x = 42", dart: "final x = 42;",
    json: '{"x": 42}', python: "def f(): return 42", csharp: 'int x = 42;',
  })) {
    const html = highlightCode(source, lang);
    assert.match(html, /class="code__token" style="--token-light:#[0-9a-f]{6};--token-dark:#[0-9a-f]{6}"/i, lang);
    assert.equal(text(html), source, lang);
  }
});

test("all whitespace and escaping preserved; plaintext and unknown tags never execute", () => {
  const source = '  # <script>alert("no")</script> &amp;\n\tbrew install foo  \n\n';
  assert.equal(text(highlightCode(source, "sh")), source);
  for (const lang of ["", "log", "text", "unknown-language", "__proto__", "constructor"]) {
    const result = highlightCode(source, lang);
    assert.doesNotMatch(result, /<span|<script/);
    assert.equal(text(result), source);
  }
  const result = renderCodeBlock(source, "sh");
  assert.match(result, /code__toolbar" data-pagefind-ignore/);
  assert.match(result, /type="button" data-copy-code aria-label="Copy code"/);
  assert.match(result, /role="status" data-copy-status/);
  assert.equal(text(result.match(/<code[^>]*>([\s\S]*?)<\/code>/)[1]), source);
  assert.doesNotMatch(renderCodeBlock(source, '" onfocus="alert(1)'), /onfocus="alert/);
});

test("shared renderer covers docs fenced code, status installation and source checkout", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pyrlyn-code-test-"));
  try {
    fs.mkdirSync(path.join(root, "docs"));
    fs.mkdirSync(path.join(root, "website"));
    fs.writeFileSync(path.join(root, "README.md"), "# Example\n\nExample description.\n");
    fs.writeFileSync(path.join(root, "docs", "Home.md"),
      '# Existing anchor\n\n````sh\n  echo "<literal>"\n```\n\n````\n\n~~~powershell\nWrite-Host "hi"\n~~~\n');
    fs.writeFileSync(path.join(root, "docs", "Status.md"), '---\nrelease_status: stable\nrelease_tag: v1.0.0\n---\n\n# Installation\n\n```sh\nbrew install foo\n```\n');
    const built = spawnSync(process.execPath, [generator], { env: { ...process.env, PYRLYN_SITE_ROOT: root, GITHUB_REPOSITORY: "pyrlyn/example", PYRLYN_SITE_RELEASE_STATUS: "off" }, encoding: "utf8" });
    assert.equal(built.status, 0, built.stderr);
    const read = f => fs.readFileSync(path.join(root, "website/dist", f), "utf8");
    const home = read("index.html"), docs = read("docs/home.html"), status = read("docs/status.html");
    assert.match(home, /code class="language-sh"/);
    assert.match(home, /data-copy-code/);
    assert.doesNotMatch(home, /data-copy="/);
    assert.match(docs, /id="existing-anchor"/);
    assert.equal([...docs.matchAll(/<code[^>]*>([\s\S]*?)<\/code>/g)].map(m => text(m[1])).join("|"), '  echo "<literal>"\n```\n|Write-Host "hi"');
    assert.match(status, /class="code__token"/);
    assert.doesNotMatch(home + docs + status, /shiki\.mjs/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
