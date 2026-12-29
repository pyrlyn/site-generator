// Analytics for Pyrlyn project sites: the same GA4 property and PostHog project as the
// pyrlyn.dev landing (pyrlyn/landing, src/lib/config.ts and src/lib/analytics.ts).
// The snippet is rendered into every page at build time, but it loads nothing unless the
// page is served from pyrlyn.dev or one of its subdomains, so Cloudflare Pages previews
// (*.pages.dev), localhost and *.github.io never send analytics.

/** Public IDs of the pyrlyn.dev landing. Used when website/site.json does not override them. */
export const ANALYTICS_DEFAULTS = Object.freeze({
  enabled: true,
  gaMeasurementId: "G-61CRNDXXYK",
  posthogKey: "phc_oirHFL4DjcX7uyo2fmEaiXB3KA25Qyv8HoAbVEv32xkH",
  posthogHost: "https://eu.i.posthog.com",
  // The landing has no Google Tag Manager container today; set a GTM-XXXXXXX ID to add one.
  gtmContainerId: "",
  // Same domain rule as the runtime guard below.
  allowedDomain: "pyrlyn.dev",
});

const GA_ID = /^G-[A-Z0-9]+$/;
const POSTHOG_KEY = /^phc_[A-Za-z0-9]+$/;
const GTM_ID = /^GTM-[A-Z0-9]+$/;
const DOMAIN_LABEL = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const MAX_HOSTNAME_LENGTH = 253;

// A lowercase hostname with at least two labels, e.g. "pyrlyn.dev".
function isHostname(domain) {
  if (domain.length > MAX_HOSTNAME_LENGTH) return false;
  const labels = domain.split(".");
  return labels.length >= 2 && labels.every((label) => DOMAIN_LABEL.test(label));
}
const HTTP_URL = /^https:\/\/[^\s"'<>]+$/;
function stripTrailingSlashes(value) {
  let end = value.length;
  while (end > 0 && value[end - 1] === "/") end--;
  return value.slice(0, end);
}

const OFF = new Set(["", "off", "false", "none"]);

function pickId(value, fallback, pattern, field, warnings) {
  if (value === undefined || value === null) return fallback;
  const v = String(value).trim();
  if (OFF.has(v.toLowerCase())) return "";
  if (pattern.test(v)) return v;
  warnings.push(`website/site.json analytics.${field} is not a valid ID (${JSON.stringify(v)}); using the default`);
  return fallback;
}

/**
 * Resolves the analytics settings from the parsed website/site.json.
 * `analytics` may be `false` (disable everything) or an object with any of:
 * enabled, gaMeasurementId, posthogKey, posthogHost, gtmContainerId, allowedDomain.
 * An ID set to "off" disables that tracker only.
 */
export function resolveAnalyticsConfig(siteJson, warnings = []) {
  const raw = siteJson && typeof siteJson === "object" ? siteJson.analytics : undefined;
  const d = ANALYTICS_DEFAULTS;
  if (raw === false) return { ...d, enabled: false };
  if (raw !== undefined && (raw === null || typeof raw !== "object" || Array.isArray(raw))) {
    if (raw !== true) warnings.push("website/site.json analytics must be false or an object; using the defaults");
    return { ...d };
  }
  const a = raw ?? {};
  const host = a.posthogHost === undefined ? d.posthogHost : stripTrailingSlashes(String(a.posthogHost).trim());
  if (!HTTP_URL.test(host)) warnings.push(`website/site.json analytics.posthogHost must be an https URL; using ${d.posthogHost}`);
  const domain = a.allowedDomain === undefined ? d.allowedDomain : String(a.allowedDomain).trim().toLowerCase();
  if (!isHostname(domain)) warnings.push(`website/site.json analytics.allowedDomain is not a hostname; using ${d.allowedDomain}`);
  return {
    enabled: a.enabled === undefined ? d.enabled : a.enabled !== false && a.enabled !== "false",
    gaMeasurementId: pickId(a.gaMeasurementId, d.gaMeasurementId, GA_ID, "gaMeasurementId", warnings),
    posthogKey: pickId(a.posthogKey, d.posthogKey, POSTHOG_KEY, "posthogKey", warnings),
    posthogHost: HTTP_URL.test(host) ? host : d.posthogHost,
    gtmContainerId: pickId(a.gtmContainerId, d.gtmContainerId, GTM_ID, "gtmContainerId", warnings),
    allowedDomain: isHostname(domain) ? domain : d.allowedDomain,
  };
}

export function analyticsActive(cfg) {
  return cfg.enabled && (cfg.gaMeasurementId !== "" || cfg.posthogKey !== "" || cfg.gtmContainerId !== "");
}

// JSON that is safe inside an inline <script>: no "<" so "</script>" can never appear.
function jsLiteral(value) {
  return JSON.stringify(String(value)).replace(/</g, "\\u003c");
}

/**
 * Inline bootstrap, modelled on the landing: the gtag queue is set up at once and the
 * GA4 / PostHog (and optional GTM) libraries load after window load + idle.
 * Everything is skipped unless location.hostname is the allowed domain or a subdomain of it.
 */
export function analyticsScript(cfg) {
  if (!analyticsActive(cfg)) return "";
  const domain = jsLiteral(cfg.allowedDomain);
  return `(function(){
var h=location.hostname.toLowerCase(),d=${domain};
if(h!==d&&h.slice(-(d.length+1))!=="."+d)return;
const gaId=${jsLiteral(cfg.gaMeasurementId)};
const phKey=${jsLiteral(cfg.posthogKey)};
const phHost=${jsLiteral(cfg.posthogHost)};
const gtmId=${jsLiteral(cfg.gtmContainerId)};
window.dataLayer=window.dataLayer||[];
if(gaId){window.gtag=function(){dataLayer.push(arguments)};gtag("js",new Date());gtag("config",gaId);}
function run(){
if(gtmId){dataLayer.push({"gtm.start":new Date().getTime(),event:"gtm.js"});var t=document.createElement("script");t.async=!0;t.src="https://www.googletagmanager.com/gtm.js?id="+gtmId;document.head.appendChild(t);}
if(gaId){var g=document.createElement("script");g.async=!0;g.src="https://www.googletagmanager.com/gtag/js?id="+gaId;document.head.appendChild(g);}
if(phKey){!function(t,e){var o,n,p,r;e.__SV||(window.posthog=e,e._i=[],e.init=function(i,s,a){function g(t,e){var o=e.split(".");2==o.length&&(t=t[o[0]],e=o[1]),t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}}(p=t.createElement("script")).type="text/javascript",p.crossOrigin="anonymous",p.async=!0,p.src=s.api_host.replace(".i.posthog.com","-assets.i.posthog.com")+"/static/array.js",(r=t.getElementsByTagName("script")[0]).parentNode.insertBefore(p,r);var u=e;for(void 0!==a?u=e[a]=[]:a="posthog",u.people=u.people||[],u.toString=function(t){var e="posthog";return"posthog"!==a&&(e+"."+a),t||(e+=" (stub)"),e},u.people.toString=function(){return u.toString(1)+".people (stub)"},o="init capture register register_once unregister identify alias reset opt_in_capturing opt_out_capturing has_opted_out_capturing get_distinct_id getFeatureFlag isFeatureEnabled onFeatureFlags".split(" "),n=0;n<o.length;n++)g(u,o[n]);e._i.push([i,s,a])},e.__SV=1)}(document,window.posthog||[]);posthog.init(phKey,{api_host:phHost,person_profiles:"identified_only",cross_subdomain_cookie:true});}}
function idle(){window.requestIdleCallback?requestIdleCallback(run,{timeout:3000}):setTimeout(run,1)}
document.readyState==="complete"?idle():addEventListener("load",idle,{once:!0});
})();`;
}

/** The <script> tag for the page <head>, or "" when analytics is disabled. */
export function analyticsHeadTag(cfg) {
  const script = analyticsScript(cfg);
  return script ? `<script data-pyrlyn-analytics>${script}</script>` : "";
}
