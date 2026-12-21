// Zonekeeper-specific: the site's claims checked against the repository
// it ships from, so the site cannot drift from the README, the CLI or the
// Action. A project that copies site/ replaces this file with its own.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { realSite, SITE_ROOT } from "./helpers.ts";

const repo = (rel: string) => readFileSync(join(SITE_ROOT, "..", rel), "utf8");
const readme = repo("README.md");
const { content, llms, meta } = realSite();
const quickStartCode = content.quickStart?.steps.map((s) => s.code?.value ?? "").join("\n") ?? "";

/** Every fenced code line in a Markdown document, trimmed. */
function codeLines(md: string): string[] {
  return [...md.matchAll(/```\w*\n([\s\S]*?)```/g)].flatMap((m) => (m[1] ?? "").split("\n").map((l) => l.trim()).filter(Boolean));
}

describe("the site agrees with the repository", () => {
  it("uses the apply environment the CLI and workflow use", () => {
    const env = /APPLY_ENVIRONMENT = '([^']+)'/.exec(repo("src/engine/workflow.ts"))?.[1];
    expect(env).toBe("zonekeeper-apply");
    expect(quickStartCode).toContain(`environments/${env}`);
    expect(llms).toContain(`--env ${env}`);
  });

  it("names the secrets the default credential reads", () => {
    for (const name of ["ZONEKEEPER_DEFAULT_READ", "ZONEKEEPER_DEFAULT_EDIT"]) {
      expect(readme).toContain(name);
      expect(quickStartCode).toContain(name);
      expect(llms).toContain(name);
    }
  });

  it("runs only commands the README's quick start runs", () => {
    const readmeLines = new Set(codeLines(readme));
    for (const line of quickStartCode.split("\n").filter((l) => l.trim())) expect(readmeLines, line).toContain(line.trim());
    expect(readmeLines).toContain(content.hero.installCommand);
  });

  it("runs the CLI only with commands it has", () => {
    const commands = new Set([...readme.matchAll(/^\| `zonekeeper (\w+)/gm)].map((m) => m[1]));
    const used = [...(llms + quickStartCode).matchAll(/npx @andrewconnell\/zonekeeper (\w+)/g)].map((m) => m[1]);
    expect(used.length).toBeGreaterThan(0);
    for (const command of used) expect(commands).toContain(command);
  });

  it("names the plan check the generated workflow creates", () => {
    const workflow = repo("examples/.github/workflows/zonekeeper.yml");
    expect(workflow).toMatch(/^name: zonekeeper$/m);
    expect(workflow).toMatch(/^ {4}name: Plan$/m);
    expect(llms).toContain("**zonekeeper / Plan**");
  });

  it("states the Node.js floor from package.json engines", () => {
    const engines = (JSON.parse(repo("package.json")) as { engines: { node: string } }).engines.node;
    expect(engines).toBe(">=22.18.0 <23 || >=24.2.0");
    expect(content.quickStart?.intro).toContain("Node.js 22.18 or later");
    expect(llms).toContain("(a===22&&b>=18)||(a===24&&b>=2)||a>24");
  });

  it("links the Marketplace listing by the action's name", () => {
    const name = /^name: (.+)$/m.exec(repo("action.yml"))?.[1];
    const slug = name?.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    expect(meta.software.marketplaceUrl).toBe(`https://github.com/marketplace/actions/${slug}`);
  });

  it("links only files that exist in the repository", () => {
    const base = `${content.product.repoUrl}/blob/main/`;
    const all = JSON.stringify(content) + llms;
    const files = [...all.matchAll(new RegExp(`${base.replace(/[./]/g, "\\$&")}([\\w./-]+?)(?=[)#"\\s])`, "g"))].map((m) => m[1] as string);
    expect(files.length).toBeGreaterThan(3);
    for (const file of new Set(files)) expect(() => repo(file), file).not.toThrow();
  });

  it("links README anchors that exist", () => {
    const anchors = [...(JSON.stringify(content) + llms).matchAll(/zonekeeper#([\w-]+)/g)].map((m) => m[1]);
    const headings = new Set([...readme.matchAll(/^#+ (.+)$/gm)].map((m) => (m[1] as string).toLowerCase().replace(/[^\w\s-]/g, "").replace(/\s+/g, "-")));
    headings.add("readme");
    for (const anchor of anchors) expect(headings, anchor).toContain(anchor);
  });

  it("shows the license the package declares", () => {
    expect(content.footer.license).toBe((JSON.parse(repo("package.json")) as { license: string }).license);
  });
});

describe("llms.txt", () => {
  it("follows the llmstxt.org shape: a title, a summary, then links", () => {
    const lines = llms.split("\n");
    expect(lines[0]).toMatch(/^# Zonekeeper: /);
    expect(lines[2]).toMatch(/^> /);
  });

  it("uses only absolute https links", () => {
    for (const [, href] of llms.matchAll(/\]\(([^)]+)\)/g)) expect(href).toMatch(/^https:\/\//);
  });

  it("points back at the site and its markdown copy", () => {
    expect(llms).toContain(`(${meta.url})`);
    expect(llms).toContain(`(${meta.url}index.md)`);
  });

  it("keeps the agent away from token values and approvals", () => {
    expect(llms).toContain("Never ask the human to paste a token into the chat.");
    expect(llms).toMatch(/Do not do any of these without separate, explicit approval: merge a pull request/);
    expect(llms).not.toMatch(/gh secret set \S+ --body/);
  });

  it("is what the agent prompt points at", () => {
    expect(content.agent?.prompt).toContain(`${meta.url}llms.txt`);
  });
});
