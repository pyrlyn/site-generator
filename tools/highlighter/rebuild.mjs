// Regenerate the exact vendored build-time artifact using the local npm lockfile.
// With --check nothing is written: the run fails when a committed file differs from its source.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import { build } from "esbuild";

const root = path.dirname(fileURLToPath(import.meta.url));
const vendor = path.resolve(root, "../../lib/vendor");
const result = await build({
  absWorkingDir: root, entryPoints: ["entry.mjs"], bundle: true, platform: "node",
  format: "esm", minify: true, legalComments: "inline", metafile: true, write: false,
});
const names = new Set();
for (const input of Object.keys(result.metafile.inputs)) {
  const parts = input.split("/");
  if (parts[0] !== "node_modules") continue;
  names.add(parts.slice(0, parts[1].startsWith("@") ? 3 : 2).join("/"));
}
if (!names.size) throw new Error("No dependency license sources found");
// Explicit UTF-16 lexical ordering, identical to the default string sort.
const compareStrings = (left, right) => left < right ? -1 : left > right ? 1 : 0;
const notices = [];
for (const name of [...names].sort(compareStrings)) {
  const dir = path.join(root, name);
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
  const licenses = fs.readdirSync(dir).filter(file => /^(license|notice)/i.test(file) && fs.statSync(path.join(dir, file)).isFile()).sort(compareStrings);
  if (!licenses.length) throw new Error("Missing license: " + name);
  for (const file of licenses) notices.push("=== " + pkg.name + "@" + pkg.version + " / " + file + " ===",
    fs.readFileSync(path.join(dir, file), "utf8").trim(), "");
}
const bundle = Buffer.from(result.outputFiles[0].contents);
const licenseText = Buffer.from(notices.join("\n").trimEnd() + "\n");
const bundleFile = path.join(vendor, "shiki.mjs.gz");
const licensesFile = path.join(vendor, "shiki-licenses.txt");
if (process.argv.includes("--check")) {
  // Compare the unpacked bundle: the gzip bytes depend on the zlib version inside Node.
  const stale = [];
  if (!gunzipSync(fs.readFileSync(bundleFile)).equals(bundle)) stale.push("lib/vendor/shiki.mjs.gz");
  if (!fs.readFileSync(licensesFile).equals(licenseText)) stale.push("lib/vendor/shiki-licenses.txt");
  if (stale.length) {
    console.error("Out of date: " + stale.join(", ") + ". Run: node tools/highlighter/rebuild.mjs");
    process.exit(1);
  }
  console.log("The vendored highlighter matches its source.");
} else {
  fs.mkdirSync(vendor, { recursive: true });
  fs.writeFileSync(bundleFile, gzipSync(bundle, { level: 9 }));
  fs.writeFileSync(licensesFile, licenseText);
}
