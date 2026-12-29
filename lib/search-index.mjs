import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

// Keep the CLI version identical for direct builds, old consumer shims, and CI.
export const PAGEFIND_VERSION = "1.6.0";

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, encoding: "utf8", timeout: 120_000 });
  if (result.error || result.status !== 0) {
    throw new Error(`Pagefind failed: ${result.error?.message || result.stderr || result.stdout || result.status}`);
  }
  return result.stdout;
}

export function indexDocumentation(dist, routes, homeSlug) {
  const source = fs.mkdtempSync(path.join(os.tmpdir(), "pyrlyn-pagefind-"));
  try {
    // Stage only actual documentation routes. docs/index.html is normally an
    // alias of the home note: indexing both would duplicate search results.
    for (const route of new Set(routes)) {
      if (route === "docs/index.html" && homeSlug !== "index") continue;
      const target = path.join(source, route);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(path.join(dist, route), target);
    }
    // An exact local executable enables offline builds; otherwise npm supplies
    // the pinned official package for existing Node-only shims and CI.
    const binary = process.env.PYRLYN_PAGEFIND_BIN;
    const installed = binary || spawnSync("pagefind", ["--version"], { encoding: "utf8" }).status === 0;
    const command = installed ? binary || "pagefind" : process.platform === "win32" ? "npm.cmd" : "npm";
    const prefix = installed ? [] : ["exec", "--yes", "--package=pagefind@" + PAGEFIND_VERSION, "--", "pagefind"];
    const version = run(command, [...prefix, "--version"], source).trim();
    if (!version.endsWith(" " + PAGEFIND_VERSION)) throw new Error(`Expected Pagefind ${PAGEFIND_VERSION}, got ${version}`);
    const stdout = run(command, [...prefix, "--site", source, "--output-path", path.join(dist, "pagefind"), "--keep-index-url"], source);
    if (!fs.existsSync(path.join(dist, "pagefind", "pagefind.js"))) throw new Error("Pagefind did not emit the search bundle");
    console.log(stdout);
  } finally {
    fs.rmSync(source, { recursive: true, force: true });
  }
}
