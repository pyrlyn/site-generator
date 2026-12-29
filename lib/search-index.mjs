import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

// Keep the CLI version identical for direct builds, old consumer shims, and CI.
export const PAGEFIND_VERSION = "1.6.0";

function run(command, args, cwd) {
  if (!path.isAbsolute(command)) throw new Error("Pagefind failed: executable path must be absolute");
  const result = spawnSync(command, args, { cwd, encoding: "utf8", timeout: 120_000 });
  if (result.error || result.status !== 0) {
    throw new Error(`Pagefind failed: ${result.error?.message || result.stderr || result.stdout || result.status}`);
  }
  return result.stdout;
}

// Locate the native binary in the versioned npm package itself, not PATH
// or its platform-dependent shell/Node wrapper. Also supports mise's symlinks.
function packageBinary(installRoot) {
  const manifest = path.join(installRoot, "node_modules", "pagefind", "package.json");
  if (!fs.existsSync(manifest)) return null;
  const pkg = JSON.parse(fs.readFileSync(manifest, "utf8"));
  if (pkg.name !== "pagefind" || pkg.version !== PAGEFIND_VERSION) {
    throw new Error("Pagefind failed: unexpected package version in " + installRoot);
  }
  const platform = process.platform === "win32" ? "windows" : process.platform;
  const suffix = process.platform === "win32" ? ".exe" : "";
  const packageDir = path.dirname(fs.realpathSync(manifest));
  const binaryDir = path.join(path.dirname(packageDir), "@pagefind", platform + "-" + process.arch, "bin");
  for (const name of ["pagefind_extended", "pagefind"]) {
    const binary = path.join(binaryDir, name + suffix);
    if (fs.existsSync(binary)) return fs.realpathSync(binary);
  }
  throw new Error("Pagefind failed: native binary not installed for " + platform + "-" + process.arch);
}

function npmCli() {
  // npm ships with Node in these layouts (including Windows, Homebrew, mise
  // and Debian). Run its JS entry with the already trusted Node executable.
  const nodeDir = path.dirname(fs.realpathSync(process.execPath));
  const paths = [
    path.join(nodeDir, "../lib/node_modules/npm/bin/npm-cli.js"),
    path.join(nodeDir, "node_modules/npm/bin/npm-cli.js"),
    path.join(nodeDir, "../share/nodejs/npm/bin/npm-cli.js"),
  ];
  const cli = paths.find((file) => fs.existsSync(file));
  if (!cli) throw new Error("Pagefind failed: npm CLI not found alongside Node; install with mise or configure PYRLYN_PAGEFIND_BIN");
  return fs.realpathSync(cli);
}

function pagefindBinary(work) {
  const configured = process.env.PYRLYN_PAGEFIND_BIN;
  if (configured) {
    if (!path.isAbsolute(configured)) throw new Error("Pagefind failed: PYRLYN_PAGEFIND_BIN must be an absolute native executable path");
    return configured;
  }
  const data = process.env.MISE_DATA_DIR || path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share"), "mise");
  if (path.isAbsolute(data)) {
    const installed = packageBinary(path.join(data, "installs", "npm-pagefind", PAGEFIND_VERSION));
    if (installed) return installed;
  }
  // Isolate the pinned dependency install from the consumer and indexed site;
  // no lifecycle scripts, npm shell wrappers, PATH dispatch, or lockfile edits.
  const tools = path.join(work, "tools");
  fs.mkdirSync(tools, { recursive: true });
  run(process.execPath, [npmCli(), "install", "--prefix", tools, "--no-save", "--package-lock=false", "--ignore-scripts", "--no-audit", "--no-fund", "--prefer-offline", "pagefind@" + PAGEFIND_VERSION], tools);
  const binary = packageBinary(tools);
  if (!binary) throw new Error("Pagefind failed: pinned npm package was not installed");
  return binary;
}

export function indexDocumentation(dist, routes, homeSlug) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "pyrlyn-pagefind-"));
  const source = path.join(work, "site");
  fs.mkdirSync(source);
  try {
    // Stage only actual documentation routes. docs/index.html is normally an
    // alias of the home note: indexing both would duplicate search results.
    for (const route of new Set(routes)) {
      if (route === "docs/index.html" && homeSlug !== "index") continue;
      const target = path.join(source, route);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(path.join(dist, route), target);
    }
    const binary = pagefindBinary(work);
    const version = run(binary, ["--version"], source).trim();
    if (!version.endsWith(" " + PAGEFIND_VERSION)) throw new Error(`Expected Pagefind ${PAGEFIND_VERSION}, got ${version}`);
    const stdout = run(binary, ["--site", source, "--output-path", path.join(dist, "pagefind"), "--keep-index-url"], source);
    if (!fs.existsSync(path.join(dist, "pagefind", "pagefind.js"))) throw new Error("Pagefind did not emit the search bundle");
    console.log(stdout);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}
