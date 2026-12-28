#!/usr/bin/env node
// Checks a generated site: required pages, local links, and copied assets.
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(process.argv[2] || "website/dist");
const errors = [];
const warnings = [];

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

if (!fs.existsSync(path.join(root, "index.html"))) errors.push("missing index.html");
if (!fs.existsSync(path.join(root, "docs", "index.html"))) errors.push("missing docs/index.html");

const files = fs.existsSync(root) ? walk(root) : [];
const htmlFiles = files.filter((f) => f.endsWith(".html"));
const attr = /(?:href|src)="([^"]+)"/g;

for (const file of htmlFiles) {
  const html = fs.readFileSync(file, "utf8");
  const dir = path.dirname(file);
  for (const match of html.matchAll(attr)) {
    const raw = match[1];
    if (!raw || raw.startsWith("#") || /^(https?:|mailto:|data:)/.test(raw)) continue;
    const clean = decodeURIComponent(raw.split("#")[0].split("?")[0]);
    if (!clean) continue;
    const target = path.resolve(dir, clean);
    if (!target.startsWith(root)) {
      warnings.push(path.relative(root, file) + " links outside the site: " + raw);
      continue;
    }
    if (!fs.existsSync(target)) warnings.push(path.relative(root, file) + " missing " + raw);
  }
}

if (errors.length) {
  console.error(errors.slice(0, 40).join("\n"));
  console.error(errors.length + " problem(s)");
  process.exit(1);
}
if (warnings.length) console.log(warnings.length + " link warning(s)");
console.log("Checked " + htmlFiles.length + " HTML files in " + root);
