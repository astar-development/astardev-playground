const $ = (id) => document.getElementById(id);
const h = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};

const TTL = 5 * 60 * 1000; // data older than this refreshes when the tab opens
const DEFAULTS = {
  token: "",
  repos: [
    "astar-development/astardev-cli-tools",
    "astar-development/astar-dev-mono",
    "astar-development/astardev-mono",
    "astar-development/astardev-refactor",
  ].join("\n"),
  label: "",
  health: "",
  links: "GitHub|https://github.com/astar-development\nMDN|https://developer.mozilla.org\nStack Overflow|https://stackoverflow.com",
};

const lines = (t) => t.split("\n").map((x) => x.trim()).filter(Boolean);
// Only http(s) URLs: keeps javascript: and similar out of rendered links.
const pairs = (t) =>
  lines(t)
    .map((l) => { const [n, ...u] = l.split("|"); return { name: n.trim(), url: u.join("|").trim() }; })
    .filter((p) => /^https?:\/\//.test(p.url));

let s = DEFAULTS;
let cache = {};

// ---------- GitHub ----------
async function gh(path) {
  const r = await fetch("https://api.github.com" + path, {
    headers: {
      Authorization: `Bearer ${s.token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    },
  });
  if (!r.ok) {
    const { message = "" } = await r.json().catch(() => ({}));
    throw new Error(`${r.status} ${path.split("?")[0]}: ${message}`);
  }
  return r.json();
}
const repos = () => lines(s.repos);
const repoQ = () => repos().map((r) => `repo:${r}`).join(" ");
const search = async (q) =>
  (await gh(`/search/issues?q=${encodeURIComponent(q)}&per_page=10`)).items.map((i) => ({
    title: i.title,
    url: i.html_url,
    n: i.number,
    repo: i.repository_url.split("/").slice(-2).join("/"),
  }));

async function ci(repo, n) {
  const pr = await gh(`/repos/${repo}/pulls/${n}`);
  // Actions runs, not check-runs: fine-grained PATs have no "Checks" permission.
  const { workflow_runs: runs } = await gh(`/repos/${repo}/actions/runs?head_sha=${pr.head.sha}&per_page=100`);
  if (runs.some((r) => ["failure", "timed_out", "cancelled", "action_required"].includes(r.conclusion))) return "fail";
  if (runs.some((r) => r.status !== "completed")) return "run";
  return runs.length ? "pass" : "none";
}

const KB_REPO = "astar-development/astardev-kb";
// Most recent Friday 20:00 (kb-sync-sessions.timer) at or before now.
function lastSyncDue(now = new Date()) {
  const d = new Date(now);
  d.setHours(20, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 2) % 7));
  if (d > now) d.setDate(d.getDate() - 7);
  return d;
}

const loaders = {
  review: () => search(`is:pr is:open review-requested:@me ${repoQ()}`),
  mine: async () => {
    const prs = await search(`is:pr is:open author:@me ${repoQ()}`);
    return Promise.all(prs.map(async (p) => ({ ...p, ci: await ci(p.repo, p.n).catch(() => "none") })));
  },
  issues: () => search(`is:issue is:open ${s.label ? `label:"${s.label}" ` : ""}${repoQ()}`),
  actions: () =>
    Promise.all(
      repos().map(async (repo) => {
        const { workflow_runs: [run] } = await gh(`/repos/${repo}/actions/runs?per_page=1`);
        if (!run) return { repo, state: "none", branch: "no runs", url: `https://github.com/${repo}/actions` };
        const state = run.status !== "completed" ? "run" : run.conclusion === "success" ? "pass" : "fail";
        return { repo, state, branch: run.head_branch, url: run.html_url };
      })
    ),
  kb: async () => {
    // shortcut: a run that finds no new sessions makes no commit and shows red; add a heartbeat file if that bites.
    const commits = await gh(`/repos/${KB_REPO}/commits?per_page=100`);
    const c = commits.find((x) => x.commit.message.startsWith("docs(kb): sync sessions"));
    if (!c) return { state: "none", url: `https://github.com/${KB_REPO}/commits` };
    const at = c.commit.committer.date;
    return { state: new Date(at) >= lastSyncDue() ? "pass" : "fail", at, url: c.html_url };
  },
  notifs: async () => ({ count: (await gh("/notifications?per_page=50")).length }),
  health: () =>
    Promise.all(
      repos().map(async (repo) => {
        const r = await gh(`/repos/${repo}`);
        // Needs Dependabot alerts permission; null shows as "?".
        const alerts = await gh(`/repos/${repo}/dependabot/alerts?state=open&per_page=100`).then((a) => a.length, () => null);
        return { repo, url: r.html_url, pushed: r.pushed_at, issues: r.open_issues_count, alerts };
      })
    ),
};

// ---------- rendering ----------
const dot = (c) => h("span", { className: `dot ${c}` });
const link = (textContent, href) => h("a", { textContent, href, target: "_blank", rel: "noopener noreferrer" });
const row = (...kids) => h("li", {}, ...kids);
const small = (textContent) => h("small", { textContent });
const name = (repo) => repo.split("/")[1];
function ago(iso) {
  const d = Math.floor((Date.now() - new Date(iso)) / 86400000);
  return d < 1 ? "today" : `${d}d ago`;
}

const issueRow = (i) => row(h("span", {}, link(i.title, i.url)), small(`${name(i.repo)}#${i.n}`));
const render = {
  review: (d) => d.map(issueRow),
  issues: (d) => d.map(issueRow),
  mine: (d) => d.map((i) => row(h("span", {}, dot(i.ci), " ", link(i.title, i.url)), small(`${name(i.repo)}#${i.n}`))),
  actions: (d) => d.map((r) => row(h("span", {}, dot(r.state), " ", link(name(r.repo), r.url)), small(r.branch))),
  kb: (d) => [row(h("span", {}, dot(d.state), " ", link("Last session sync", d.url)), small(d.at ? ago(d.at) : "none found"))],
  notifs: (d) => [row("Unread", small(d.count >= 50 ? "50+" : String(d.count)))],
  health: (d) =>
    d.map((r) => row(h("span", {}, link(name(r.repo), r.url)), small(`pushed ${ago(r.pushed)} · ${r.issues} open · alerts ${r.alerts ?? "?"}`))),
};

function paint(key) {
  const items = render[key](cache[key].data);
  $(key).replaceChildren(...(items.length ? items : [row("None")]));
}

async function refresh(force) {
  if (!s.token) $("review").replaceChildren(row("Set a GitHub token in ⚙ settings"));
  await Promise.all([
    checkLocal(),
    ...Object.keys(loaders).map(async (key) => {
      if (cache[key]) paint(key);
      if (!s.token || (!force && cache[key] && Date.now() - cache[key].t < TTL)) return;
      try {
        cache[key] = { t: Date.now(), data: await loaders[key]() };
        paint(key);
      } catch (e) {
        $(key).replaceChildren(h("li", { className: "err", textContent: e.message }));
      }
    }),
  ]);
  chrome.storage.local.set({ cache });
  const ts = Object.values(cache).map((c) => c.t);
  $("updated").textContent = ts.length ? `Updated ${new Date(Math.min(...ts)).toLocaleTimeString()}` : "";
}

async function checkLocal() {
  const list = pairs(s.health);
  const rows = await Promise.all(
    list.map(async (p) => {
      const ok = await fetch(p.url, { signal: AbortSignal.timeout(3000) }).then((r) => r.ok, () => false);
      return row(h("span", {}, dot(ok ? "pass" : "fail"), " ", p.name), small(p.url));
    })
  );
  $("local").replaceChildren(...(rows.length ? rows : [row("Add name|url lines in ⚙ settings")]));
}

// ---------- clock, search, links ----------
function tick() {
  const now = new Date();
  $("clock").textContent = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  $("date").textContent = now.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}
tick();
setInterval(tick, 1000);

$("search-form").onsubmit = (e) => {
  e.preventDefault();
  const q = $("search").value.trim();
  if (q) location.href = "https://search.brave.com/search?q=" + encodeURIComponent(q);
};

// ---------- settings ----------
const fields = { token: "set-token", repos: "set-repos", label: "set-label", health: "set-health", links: "set-links" };
$("gear").onclick = () => { $("settings").hidden = !$("settings").hidden; };
$("refresh").onclick = () => refresh(true);
$("save").onclick = async () => {
  const settings = Object.fromEntries(Object.entries(fields).map(([k, id]) => [k, $(id).value.trim()]));
  await chrome.storage.local.set({ settings, cache: {} });
  location.reload();
};

// ---------- todos + notes ----------
let todos = [];
let todoSaveQueue = Promise.resolve();
$("todo-input").disabled = true;

function renderTodos() {
  $("todos").replaceChildren(...todos.map((t, i) => {
    const span = h("span", { textContent: t.text, style: "cursor:pointer", onclick: () => { t.done = !t.done; saveTodos(); } });
    const del = h("button", { textContent: "×", title: "Remove todo", "aria-label": `Remove ${t.text}`, onclick: () => { todos.splice(i, 1); saveTodos(); } });
    return h("li", { className: t.done ? "done" : "" }, span, del);
  }));
}
function saveTodos() {
  const snapshot = todos.map(({ text, done }) => ({ text, done }));
  todoSaveQueue = todoSaveQueue
    .then(() => chrome.storage.local.set({ todos: snapshot }))
    .then(
      () => { $("todo-status").textContent = ""; },
      (error) => { $("todo-status").textContent = `Unable to save ToDos: ${error.message}`; }
    );
  renderTodos();
}

$("todo-form").onsubmit = (e) => {
  e.preventDefault();
  if ($("todo-input").disabled) return;
  const text = $("todo-input").value.trim();
  if (!text) return;
  todos.push({ text, done: false });
  $("todo-input").value = "";
  saveTodos();
};
$("notes").oninput = (e) => chrome.storage.local.set({ notes: e.target.value });

// ---------- init ----------
(async () => {
  const d = await chrome.storage.local.get({ settings: {}, cache: {}, todos: [], notes: "" });
  s = { ...DEFAULTS, ...d.settings };
  cache = d.cache;
  todos = Array.isArray(d.todos) ? d.todos : [];
  for (const [k, id] of Object.entries(fields)) $(id).value = s[k];
  $("notes").value = d.notes;
  $("links").replaceChildren(...pairs(s.links).map((p) => row(link(p.name, p.url))));
  renderTodos();
  $("todo-input").disabled = false;
  refresh(false);
})();
