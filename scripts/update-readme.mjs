// Rewrites the generated blocks of readme.md from live sources:
// the portfolio (llms.txt, page views) and the GitHub API (stars, releases).
// Runs daily from .github/workflows/update-readme.yml. No dependencies.
//
// Each block sits between <!-- name:start --> and <!-- name:end -->.
// A source that fails leaves its block as it was, so one bad day never
// blanks the profile.

import { readFile, writeFile } from "node:fs/promises";

const USER = "educlopez";
const SITE = "https://educalvolopez.com";
const README = new URL("../readme.md", import.meta.url);

/** Curated order and wording; stars and activity come from the API. */
const PROJECTS = [
  { repo: "smoothui", name: "SmoothUI", url: "https://smoothui.dev", what: "Animated React components with Tailwind and Motion, installable through the shadcn registry" },
  { repo: "ui-craft", name: "UI Craft", url: "https://ui-craft.smoothui.dev", what: "A design engineering system for AI coding agents, installed as an agent skill" },
  { repo: "thegridcn-ui", name: "The Gridcn", url: "https://thegridcn.com", what: "A Tron: Ares inspired theme system for shadcn/ui" },
  { repo: "design-bites", name: "Design Bites", url: "https://sparkbites.dev", what: "Curated DESIGN.md files that decode inspiring websites for AI agents" },
  { repo: "codevator", name: "Codevator", url: "https://codevator.dev", what: "Background music while Claude Code works, silence when it needs you" },
  { repo: "diorama", name: "Diorama", url: "https://dioramas.dev", what: "Agent skills that build animated isometric illustrations as self-contained HTML" },
  { repo: "glim", name: "Glim", url: "https://github.com/educlopez/glim", what: "A Mac app to run AI agents on a content repo, with reviewed publishing" },
  { repo: "mallard", name: "Mallard", url: "https://mallard.educalvolopez.com", what: "Skills, commands and subagents for PrestaShop development, synced with one CLI" },
  { repo: "wingtics", name: "Wingtics", url: "https://wingtics.com", what: "Analytics connectors and dashboard widgets for Plausible, GA4, Vercel, Umami and PostHog" },
  { repo: "Polaris", name: "Polaris", url: "https://polaris.educalvolopez.com", what: "A portfolio template built with Astro" },
];

const number = new Intl.NumberFormat("en-US");
const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Madrid" });

const github = async (path) => {
  const response = await fetch(`https://api.github.com${path}`, {
    headers: {
      Accept: "application/vnd.github+json",
      ...(process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}),
      "User-Agent": "profile-readme",
    },
  });
  if (!response.ok) {
    throw new Error(`${path}: ${response.status}`);
  }
  return response.json();
};

const ago = (iso) => {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  if (days < 1) return "today";
  if (days === 1) return "yesterday";
  if (days < 30) return `${days} days ago`;
  const months = Math.floor(days / 30);
  return months === 1 ? "a month ago" : `${months} months ago`;
};

async function writing() {
  const text = await (await fetch(`${SITE}/llms.txt`)).text();
  const section = text.split("## Writing")[1]?.split("\n## ")[0] ?? "";
  const posts = [...section.matchAll(/^- \[(.+?)\]\((.+?)\)/gm)]
    .slice(0, 4)
    .map(([, title, url]) => `- [${title}](${url.replace(/\.md$/, "")})`);
  if (posts.length === 0) throw new Error("no posts in llms.txt");
  return posts.join("\n");
}

async function projects() {
  const rows = [];
  for (const project of PROJECTS) {
    // biome-ignore lint/performance/noAwaitInLoops: ten calls, kept in order
    const repo = await github(`/repos/${USER}/${project.repo}`);
    rows.push(
      `| [**${project.name}**](${project.url}) | ${project.what} | ${number.format(repo.stargazers_count)} | ${ago(repo.pushed_at)} |`
    );
  }
  return ["| Project | What it is | Stars | Last push |", "| --- | --- | ---: | --- |", ...rows].join("\n");
}

async function releases() {
  const repos = await github(`/users/${USER}/repos?per_page=100&sort=pushed&type=owner`);
  const recent = repos.filter((r) => !r.fork && !r.private).slice(0, 25);
  const found = [];
  for (const repo of recent) {
    // biome-ignore lint/performance/noAwaitInLoops: small, sequential, gentle on the API
    const list = await github(`/repos/${USER}/${repo.name}/releases?per_page=5`);
    // One line per repo: its newest published release.
    const release = list.find((r) => !r.draft && !r.prerelease);
    if (release) {
      found.push({ repo: repo.name, tag: release.tag_name, url: release.html_url, at: release.published_at });
    }
  }
  found.sort((a, b) => new Date(b.at) - new Date(a.at));
  if (found.length === 0) throw new Error("no releases");
  return found
    .slice(0, 5)
    .map((r) => `- **${r.repo}** [${r.tag}](${r.url}), ${ago(r.at)}`)
    .join("\n");
}

async function stats() {
  const [user, repos, views] = await Promise.all([
    github(`/users/${USER}`),
    github(`/users/${USER}/repos?per_page=100&type=owner`),
    fetch(`${SITE}/api/views?slug=site`).then((r) => r.json()),
  ]);
  const stars = repos.filter((r) => !r.fork).reduce((sum, r) => sum + r.stargazers_count, 0);
  return [
    `**${number.format(stars)}** stars across my repos`,
    `**${number.format(user.followers)}** followers`,
    `**${number.format(views.views)}** visits to [educalvolopez.com](${SITE})`,
  ].join(" · ");
}

const BLOCKS = { projects, releases, stats, writing };

let readme = await readFile(README, "utf8");
for (const [name, build] of Object.entries(BLOCKS)) {
  const pattern = new RegExp(`(<!-- ${name}:start -->)[\\s\\S]*?(<!-- ${name}:end -->)`);
  if (!pattern.test(readme)) {
    console.warn(`skip ${name}: markers missing`);
    continue;
  }
  try {
    // biome-ignore lint/performance/noAwaitInLoops: blocks fill one by one
    const body = await build();
    readme = readme.replace(pattern, `$1\n${body}\n$2`);
    console.log(`ok ${name}`);
  } catch (error) {
    console.warn(`keep ${name}: ${error.message}`);
  }
}
readme = readme.replace(
  /(<!-- updated:start -->)[\s\S]*?(<!-- updated:end -->)/,
  `$1Updated ${day.format(new Date())} by a GitHub Action.$2`
);
await writeFile(README, readme);
