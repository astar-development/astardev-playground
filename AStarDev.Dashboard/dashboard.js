"use strict";
// Jobs, quick links, new issue and settings. The map is in map.js, which uses $, el, count and jobRows from here.
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};
const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

const DEFAULTS = {
  token: "",
  repos: [
    "astar-development/astardev-mono",
    "astar-development/astardev-cli-tools",
    "astar-development/astar-dev-mono",
    "astar-development/astardev-refactor",
  ].join("\n"),
  links: "GitHub|https://github.com/astar-development\nAStarDev|https://astar-development.co.uk\nFab-4-kids|https://fab-4-kids.co.uk\nOneDrive|https://onedrive.live.com/\nClaude | https://claude.ai",
};
let settings = DEFAULTS;

const lines = (t) => t.split("\n").map((x) => x.trim()).filter(Boolean);
// Only http(s) URLs: keeps javascript: and similar out of rendered links.
const pairs = (t) =>
  lines(t)
    .map((l) => { const [n, ...u] = l.split("|"); return { name: n.trim(), url: u.join("|").trim() }; })
    .filter((p) => /^https?:\/\//.test(p.url));

// ---------- scheduled jobs (data/status.js, written by tools/status.py) ----------
const STALE = 15 * 60; // seconds; the file is written every 5 minutes
const STATES = {
  ok: "✓ OK", running: "… Running", waiting: "Not run yet", unknown: "Ran, result not recorded",
  failed: "✗ Failed", missed: "✗ Missed", off: "✗ Timer is off",
};
const BAD = ["failed", "missed", "off"];
const time = (s) => new Date(s * 1000).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function problems() {
  const st = window.STATUS;
  if (!st) return ["No job status yet. Check that the dashboard-data timer is running."];
  const age = Math.round(Date.now() / 1000 - st.at);
  return [
    ...(age > STALE ? [`Status is out of date: last updated ${time(st.at)}. Check the dashboard-data timer.`] : []),
    ...(st.kb.mounted ? [] : ["The knowledge base drive is not mounted."]),
    // A running job has work in progress, so do not report it as stuck.
    ...((st.kb.changed || st.kb.unpushed) && !st.jobs.some((j) => j.state === "running")
      ? [`Knowledge base: ${count(st.kb.changed, "uncommitted file")}, ${count(st.kb.unpushed, "unpushed commit")}. Is the GPG key locked?`] : []),
  ];
}

function jobRows() {
  const jobs = window.STATUS?.jobs ?? [];
  return [
    el("h3", { textContent: "Scheduled jobs", style: "margin-top:0" }),
    ...problems().map((p) => el("p", { className: "bad", textContent: p })),
    ...jobs.map((j) => el("div", { className: "job" },
      el("b", { textContent: j.name }),
      el("span", { className: BAD.includes(j.state) ? "bad" : "", textContent: STATES[j.state] ?? j.state }),
      el("div", { className: "soft", textContent: `Last: ${j.last ? time(j.last) : "never"}` }),
      el("div", { className: "soft", textContent: `Next: ${j.next ? time(j.next) : j.when || "not scheduled"}` }),
      ...(j.log.length ? [el("pre", { textContent: j.log.join("\n") })] : []))),
    ...(window.STATUS ? [el("p", { className: "soft", textContent: `Updated ${time(window.STATUS.at)}` })] : []),
  ];
}

function paintJobs() {
  const bad = (window.STATUS?.jobs ?? []).filter((j) => BAD.includes(j.state)).length + problems().length;
  $("jobs").textContent = bad ? `✗ Jobs: ${count(bad, "problem")}` : "✓ Jobs OK";
  $("jobs").className = bad ? "bad" : "";
}

function reloadStatus() {
  const s = el("script", { src: `data/status.js?${Date.now()}` });
  s.onload = s.onerror = () => { s.remove(); paintJobs(); window.refreshOverview?.(); };
  document.body.append(s);
}
$("jobs").onclick = () => { window.showOverview?.(); $("side").scrollTop = 0; };
paintJobs();
setInterval(reloadStatus, 60_000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) reloadStatus(); });

// ---------- dialogs ----------
document.querySelectorAll("dialog .close").forEach((b) => { b.onclick = () => b.closest("dialog").close(); });
$("newissue").onclick = () => { $("issue-status").textContent = ""; $("issue-dialog").showModal(); $("issue-title").focus(); };
const fields = { token: "set-token", repos: "set-repos", links: "set-links" };
$("gear").onclick = () => {
  for (const [key, id] of Object.entries(fields)) $(id).value = settings[key];
  $("settings-dialog").showModal();
};
$("settings-form").onsubmit = async (e) => {
  e.preventDefault();
  const changed = Object.fromEntries(Object.entries(fields).map(([key, id]) => [key, $(id).value.trim()]));
  await chrome.storage.local.set({ settings: { ...settings, ...changed } });
  location.reload();
};

// ---------- new issue ----------
$("issue-form").onsubmit = async (e) => {
  e.preventDefault();
  const status = $("issue-status"), title = $("issue-title").value.trim();
  if (!settings.token) return void (status.textContent = "Add a GitHub token in Settings first.");
  if (!title) return;
  $("issue-submit").disabled = true;
  status.textContent = "Creating…";
  try {
    const r = await fetch(`https://api.github.com/repos/${$("issue-repo").value}/issues`, {
      method: "POST",
      headers: { Authorization: `Bearer ${settings.token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
      body: JSON.stringify({ title, body: $("issue-body").value.trim(), labels: ["Review Required"] }),
    });
    const answer = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`${r.status} ${answer.message ?? ""}`);
    status.replaceChildren("Created ", el("a", { textContent: `#${answer.number}`, href: answer.html_url, target: "_blank", rel: "noopener noreferrer" }));
    $("issue-title").value = $("issue-body").value = "";
  } catch (err) {
    status.textContent = `Unable to create issue: ${err.message}`;
  } finally {
    $("issue-submit").disabled = false;
  }
};

// ---------- start ----------
(async () => {
  const saved = await chrome.storage.local.get({ settings: {} });
  settings = { ...DEFAULTS, ...saved.settings };
  $("links").replaceChildren(...pairs(settings.links).map((p) => el("a", { textContent: p.name, href: p.url })));
  $("issue-repo").replaceChildren(...lines(settings.repos).map((r) => el("option", { value: r, textContent: r })));
})();
