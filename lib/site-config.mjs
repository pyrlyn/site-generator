// Typed configuration validator and logo resolver for website/site.json (zero external deps).
import fs from "node:fs";
import path from "node:path";

/**
 * @typedef {{ light: string; dark?: string }} LogoOverrideObject
 * @typedef {string | LogoOverrideObject} LogoOverride
 * @typedef {{
 *   $schema?: string;
 *   generator?: "pyrlyn/site-generator";
 *   version?: string;
 *   logo?: LogoOverride;
 *   analytics?: unknown;
 * }} SiteConfig
 * @typedef {{
 *   lightAbs: string;
 *   lightDest: string;
 *   darkAbs: string | null;
 *   darkDest: string | null;
 * }} ResolvedLogo
 */

export const DEFAULT_LOGO_LIGHT = "assets/logo.svg";
export const DEFAULT_LOGO_DARK = "assets/logo-dark.svg";

const ALLOWED_TOP_KEYS = new Set(["$schema", "generator", "version", "logo", "analytics"]);
const ALLOWED_LOGO_KEYS = new Set(["light", "dark"]);
const VERSION_RE = /^v\d+\.\d+\.\d+$/;

function assertRelativeAssetPath(value, fieldName) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`website/site.json: "${fieldName}" must be a non-empty relative file path`);
  }
  if (/^(https?:|data:|\/)/i.test(value) || path.isAbsolute(value)) {
    throw new Error(`website/site.json: "${fieldName}" must be a repository-relative path, got "${value}"`);
  }
  const normalized = path.posix.normalize(value.replace(/\\/g, "/"));
  if (normalized === "." || normalized === ".." || normalized.startsWith("../")) {
    throw new Error(`website/site.json: "${fieldName}" must stay inside the repository, got "${value}"`);
  }
  return normalized;
}

/**
 * Validate parsed website/site.json object against the typed contract.
 * @param {unknown} raw
 * @returns {SiteConfig}
 */
export function validateSiteConfig(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("website/site.json must be a JSON object");
  }
  const obj = /** @type {Record<string, unknown>} */ (raw);
  for (const key of Object.keys(obj)) {
    if (!ALLOWED_TOP_KEYS.has(key)) {
      throw new Error(`website/site.json: unknown property "${key}"`);
    }
  }
  if (obj.$schema !== undefined && typeof obj.$schema !== "string") {
    throw new Error('website/site.json: "$schema" must be a string');
  }
  if (obj.generator !== undefined && obj.generator !== "pyrlyn/site-generator") {
    throw new Error('website/site.json: "generator" must be "pyrlyn/site-generator"');
  }
  if (obj.version !== undefined) {
    if (typeof obj.version !== "string" || !VERSION_RE.test(obj.version)) {
      throw new Error('website/site.json: "version" must be an exact semver tag such as "v1.1.0"');
    }
  }
  /** @type {LogoOverride | undefined} */
  let logo;
  if (obj.logo !== undefined) {
    if (typeof obj.logo === "string") {
      logo = assertRelativeAssetPath(obj.logo, "logo");
    } else if (obj.logo && typeof obj.logo === "object" && !Array.isArray(obj.logo)) {
      const lo = /** @type {Record<string, unknown>} */ (obj.logo);
      for (const k of Object.keys(lo)) {
        if (!ALLOWED_LOGO_KEYS.has(k)) {
          throw new Error(`website/site.json: unknown property "logo.${k}"`);
        }
      }
      const light = assertRelativeAssetPath(lo.light, "logo.light");
      const dark = lo.dark !== undefined ? assertRelativeAssetPath(lo.dark, "logo.dark") : undefined;
      logo = dark ? { light, dark } : { light };
    } else {
      throw new Error('website/site.json: "logo" must be a path string or { light, dark? } object');
    }
  }
  return {
    ...(obj.$schema !== undefined ? { $schema: obj.$schema } : {}),
    ...(obj.generator !== undefined ? { generator: "pyrlyn/site-generator" } : {}),
    ...(obj.version !== undefined ? { version: obj.version } : {}),
    ...(logo !== undefined ? { logo } : {}),
    // Not checked here: analytics.mjs validates it, warns and falls back to the defaults.
    ...(obj.analytics !== undefined ? { analytics: obj.analytics } : {}),
  };
}

/**
 * Load and validate website/site.json if it exists.
 * @param {string} websiteDir
 * @returns {SiteConfig}
 */
export function loadSiteConfig(websiteDir) {
  const cfgPath = path.join(websiteDir, "site.json");
  if (!fs.existsSync(cfgPath)) return {};
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
  } catch (err) {
    throw new Error(`website/site.json: invalid JSON (${err instanceof Error ? err.message : String(err)})`);
  }
  return validateSiteConfig(parsed);
}

function resolveInsideRepo(repoDir, relPath, fieldName) {
  const root = path.resolve(repoDir);
  const abs = path.resolve(root, relPath);
  if (abs !== root && !abs.startsWith(root + path.sep)) {
    throw new Error(`website/site.json: "${fieldName}" escapes repository root: "${relPath}"`);
  }
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
    throw new Error(`website/site.json: "${fieldName}" file not found: "${relPath}"`);
  }
  return abs;
}

function destName(prefix, absPath) {
  const ext = path.extname(absPath).toLowerCase() || ".svg";
  return `${prefix}${ext}`;
}

/**
 * Resolve project logo from explicit site.json override or standard assets/logo.svg convention.
 * Returns null silently when no logo is configured and assets/logo.svg is absent.
 * @param {string} repoDir
 * @param {SiteConfig} config
 * @returns {ResolvedLogo | null}
 */
export function resolveProjectLogo(repoDir, config) {
  if (config.logo !== undefined) {
    if (typeof config.logo === "string") {
      const lightAbs = resolveInsideRepo(repoDir, config.logo, "logo");
      return {
        lightAbs,
        lightDest: destName("logo", lightAbs),
        darkAbs: null,
        darkDest: null,
      };
    }
    const lightAbs = resolveInsideRepo(repoDir, config.logo.light, "logo.light");
    const darkAbs = config.logo.dark
      ? resolveInsideRepo(repoDir, config.logo.dark, "logo.dark")
      : null;
    return {
      lightAbs,
      lightDest: destName("logo", lightAbs),
      darkAbs,
      darkDest: darkAbs ? destName("logo-dark", darkAbs) : null,
    };
  }

  const autoLight = path.join(repoDir, DEFAULT_LOGO_LIGHT);
  if (!fs.existsSync(autoLight) || !fs.statSync(autoLight).isFile()) {
    return null;
  }
  const autoDark = path.join(repoDir, DEFAULT_LOGO_DARK);
  const hasDark = fs.existsSync(autoDark) && fs.statSync(autoDark).isFile();
  return {
    lightAbs: autoLight,
    lightDest: "logo.svg",
    darkAbs: hasDark ? autoDark : null,
    darkDest: hasDark ? "logo-dark.svg" : null,
  };
}
