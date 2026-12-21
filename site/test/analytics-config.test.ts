// The analytics block in site.yml, the build env that turns it on, and
// the tags and footer note each combination emits.
import { describe, expect, it } from "vitest";
import { analyticsEnv, ContentError, loadSite, type AnalyticsEnv } from "../src/content/load.ts";
import type { Analytics, SiteData } from "../src/content/types.ts";
import { AHREFS_SCRIPT, analyticsTags, CLOUDFLARE_BEACON_SCRIPT, renderHead } from "../src/generate/head.ts";
import { renderMarkdown } from "../src/generate/markdown.ts";
import { contentCopy, realSite, SITE_ROOT } from "./helpers.ts";

// the no-zone-ids placeholder: the only 32-hex token a tracked file may hold
const TOKEN = "0123456789abcdef0123456789abcdef";
const ON: AnalyticsEnv = { on: true };
const ON_CF: AnalyticsEnv = { on: true, cloudflareBeaconToken: TOKEN };

/** A content copy with the analytics block's values replaced. */
function withValues(values: { ahrefsKey?: string }) {
  const c = contentCopy();
  if (values.ahrefsKey !== undefined) c.edit("content/site.yml", /ahrefsKey: .*/, `ahrefsKey: "${values.ahrefsKey}"`);
  return c;
}

const load = (root: string, analytics?: AnalyticsEnv) => loadSite({ root, version: "v9.9.9", analytics });

describe("analyticsEnv", () => {
  it("turns analytics on only for SITE_ANALYTICS=on", () => {
    expect(analyticsEnv({})).toEqual({ on: false });
    expect(analyticsEnv({ SITE_ANALYTICS: "true" })).toEqual({ on: false });
    expect(analyticsEnv({ SITE_ANALYTICS: "on" })).toEqual({ on: true });
    expect(analyticsEnv({ SITE_ANALYTICS: " on\n" })).toEqual({ on: true });
  });

  it("reads the Cloudflare token from CLOUDFLARE_WEB_ANALYTICS_TOKEN, empty meaning unset", () => {
    expect(analyticsEnv({ SITE_ANALYTICS: "on", CLOUDFLARE_WEB_ANALYTICS_TOKEN: ` ${TOKEN}\n` })).toEqual(ON_CF);
    // an unset repository variable arrives as an empty string
    expect(analyticsEnv({ SITE_ANALYTICS: "on", CLOUDFLARE_WEB_ANALYTICS_TOKEN: "" })).toEqual(ON);
  });
});

describe("the analytics block", () => {
  it("is off by default, whatever site.yml holds", () => {
    expect(realSite().content.analytics).toBeUndefined();
    expect(loadSite({ root: SITE_ROOT, analytics: { on: false } }).content.analytics).toBeUndefined();
  });

  it("with SITE_ANALYTICS=on, carries the real Ahrefs key and the footer note", () => {
    const a = loadSite({ root: SITE_ROOT, analytics: ON }).content.analytics;
    expect(a?.ahrefsKey).toBe("aDWE4nl0R5UehB//S89OJA");
    expect(a?.cloudflareBeaconToken).toBeUndefined();
    expect(a?.privacyNote).toMatch(/without cookies/);
    expect(a?.privacyNote).toContain("https://github.com/andrewconnell/zonekeeper/blob/main/docs/site.md#analytics");
  });

  it("adds the Cloudflare beacon from the env token", () => {
    expect(loadSite({ root: SITE_ROOT, analytics: ON_CF }).content.analytics).toMatchObject({ ahrefsKey: "aDWE4nl0R5UehB//S89OJA", cloudflareBeaconToken: TOKEN });
    const noKey = load(withValues({ ahrefsKey: "" }).root, ON_CF).content.analytics;
    expect(noKey).toMatchObject({ cloudflareBeaconToken: TOKEN });
    expect(noKey?.ahrefsKey).toBeUndefined();
  });

  it("ignores the token, malformed or not, with analytics off", () => {
    expect(loadSite({ root: SITE_ROOT, analytics: { on: false, cloudflareBeaconToken: "nope" } }).content.analytics).toBeUndefined();
  });

  it("turns on nothing when every value is empty", () => {
    const c = withValues({ ahrefsKey: "" });
    expect(load(c.root, ON).content.analytics).toBeUndefined();
  });

  it("accepts a null Ahrefs key as unset", () => {
    const c = contentCopy();
    c.edit("content/site.yml", /ahrefsKey: .*/, "ahrefsKey:");
    expect(load(c.root, ON).content.analytics).toBeUndefined();
    expect(load(c.root, ON_CF).content.analytics?.ahrefsKey).toBeUndefined();
  });

  it("is optional, and a site without it never has analytics", () => {
    const c = contentCopy();
    c.edit("content/site.yml", /\nanalytics:\n(?: {2}.*\n|\n)*/, "\n");
    expect(load(c.root, ON).content.analytics).toBeUndefined();
  });

  const bad: [string, (c: ReturnType<typeof contentCopy>) => void, AnalyticsEnv | undefined, RegExp][] = [
    ["an unknown key", (c) => c.edit("content/site.yml", "  privacyNote:", "  gaId: G-1\n  privacyNote:"), undefined, /analytics has unknown key: gaId/],
    ["an Ahrefs key with a quote", (c) => c.edit("content/site.yml", /ahrefsKey: .*/, `ahrefsKey: 'abc"defgh'`), undefined, /analytics.ahrefsKey must be an Ahrefs data key/],
    ["a cloudflareBeaconToken key, now an env var", (c) => c.edit("content/site.yml", "  privacyNote:", '  cloudflareBeaconToken: ""\n  privacyNote:'), undefined, /analytics has unknown key: cloudflareBeaconToken/],
    ["an uppercase token", () => {}, { on: true, cloudflareBeaconToken: TOKEN.toUpperCase() }, /CLOUDFLARE_WEB_ANALYTICS_TOKEN must be a Cloudflare Web Analytics token: 32 lowercase hex characters/],
    ["a short token", () => {}, { on: true, cloudflareBeaconToken: "0123456789abcdef" }, /CLOUDFLARE_WEB_ANALYTICS_TOKEN must be/],
    ["a token with markup", () => {}, { on: true, cloudflareBeaconToken: `0123456789abcdef0123456789abcd'>` }, /CLOUDFLARE_WEB_ANALYTICS_TOKEN must be/],
    ["a token with no analytics block", (c) => c.edit("content/site.yml", /\nanalytics:\n(?: {2}.*\n|\n)*/, "\n"), ON_CF, /analytics is missing, but CLOUDFLARE_WEB_ANALYTICS_TOKEN is set/],
    ["a missing privacy note", (c) => c.edit("content/site.yml", /\n {2}privacyNote: >-\n(?: {4}.*\n)*/, "\n"), undefined, /analytics.privacyNote must be a non-empty string/],
  ];
  for (const [name, breakIt, env, message] of bad) {
    it(`fails the build on ${name}`, () => {
      const c = contentCopy();
      breakIt(c);
      expect(() => load(c.root, env)).toThrow(ContentError);
      expect(() => load(c.root, env)).toThrow(message);
    });
  }
});

/** The real site with the given analytics, for the tag matrix. */
function siteWith(analytics: Analytics | undefined): SiteData {
  const site = realSite();
  return { ...site, content: { ...site.content, ...(analytics ? { analytics } : {}) } };
}

const scripts = (html: string) => html.match(/<script\b[^>]*>/g)?.filter((t) => !t.includes("application/ld+json")) ?? [];

describe("analytics tags", () => {
  it("are absent from a build with analytics off", () => {
    const site = realSite();
    expect(site.content.analytics).toBeUndefined();
    expect(analyticsTags(site)).toEqual([]);
    expect(scripts(renderHead(site))).toEqual([]);
  });

  it("emit exactly the Ahrefs tag for an Ahrefs key", () => {
    const tags = analyticsTags(siteWith({ ahrefsKey: "aDWE4nl0R5UehB//S89OJA", privacyNote: "n" }));
    expect(tags).toEqual([`<script src="${AHREFS_SCRIPT}" data-key="aDWE4nl0R5UehB//S89OJA" async></script>`]);
  });

  it("emit exactly the Cloudflare beacon for a token", () => {
    const tags = analyticsTags(siteWith({ cloudflareBeaconToken: TOKEN, privacyNote: "n" }));
    expect(tags).toEqual([`<script defer src="${CLOUDFLARE_BEACON_SCRIPT}" data-cf-beacon='{&quot;token&quot;:&quot;${TOKEN}&quot;}'></script>`]);
  });

  it("emit both script tags, in the head, when both are set", () => {
    const head = renderHead(siteWith({ ahrefsKey: "abcdefgh", cloudflareBeaconToken: TOKEN, privacyNote: "n" }));
    expect(scripts(head)).toHaveLength(2);
    expect(head.indexOf(AHREFS_SCRIPT)).toBeLessThan(head.indexOf(CLOUDFLARE_BEACON_SCRIPT));
  });

  it("escape values, even ones the loader would refuse", () => {
    const [ahrefs, cf] = analyticsTags(siteWith({ ahrefsKey: `a"><x`, cloudflareBeaconToken: `t'&<`, privacyNote: "n" }));
    expect(ahrefs).toContain(`data-key="a&quot;&gt;&lt;x"`);
    expect(cf).toContain(`data-cf-beacon='{&quot;token&quot;:&quot;t&#39;&amp;&lt;&quot;}'`);
  });

  it("put the real config and an env token through the same path", () => {
    expect(scripts(renderHead(loadSite({ root: SITE_ROOT, analytics: ON })))).toEqual([`<script src="${AHREFS_SCRIPT}" data-key="aDWE4nl0R5UehB//S89OJA" async>`]);
    expect(scripts(renderHead(loadSite({ root: SITE_ROOT, analytics: ON_CF })))).toEqual([
      `<script src="${AHREFS_SCRIPT}" data-key="aDWE4nl0R5UehB//S89OJA" async>`,
      `<script defer src="${CLOUDFLARE_BEACON_SCRIPT}" data-cf-beacon='{&quot;token&quot;:&quot;${TOKEN}&quot;}'>`,
    ]);
  });
});

describe("the privacy note in index.md", () => {
  it("is absent with analytics off and present with them on", () => {
    expect(renderMarkdown(realSite())).not.toMatch(/without cookies/);
    const md = renderMarkdown(loadSite({ root: SITE_ROOT, version: "v9.9.9", analytics: ON }));
    expect(md.trimEnd().split("\n\n").at(-1)).toMatch(/^This page counts visits without cookies: .*\(https:\/\/github\.com\/.*#analytics\)\.$/);
  });
});
