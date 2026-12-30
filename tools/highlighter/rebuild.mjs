// Regenerate the exact vendored build-time artifact using the local npm lockfile.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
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
fs.mkdirSync(vendor, { recursive: true });
fs.writeFileSync(path.join(vendor, "shiki.mjs.gz"), gzipSync(result.outputFiles[0].contents, { level: 9 }));
fs.writeFileSync(path.join(vendor, "shiki-licenses.txt"), notices.join("\n").trimEnd() + "\n");
