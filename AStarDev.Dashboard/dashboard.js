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
  links: "GitHub|https://github.com/astar-development\nAStarDev|https://astar-development.co.uk\nFab-4-kids|https://fab-4-kids.co.uk",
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
async function gh(path, opts = {}) {
  const r = await fetch("https://api.github.com" + path, {
    ...opts,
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
const search = async (q, n = 10) =>
  (await gh(`/search/issues?q=${encodeURIComponent(q)}&per_page=${n}`)).items.map((i) => ({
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

const loaders = {
  pending: async () => {
    const prs = await search(`is:pr is:open ${repoQ()}`, 50);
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
  issues: (d) => d.map(issueRow),
  pending: (d) => d.map((i) => row(h("span", {}, dot(i.ci), " ", link(i.title, i.url)), small(`${name(i.repo)}#${i.n}`))),
  actions: (d) => d.map((r) => row(h("span", {}, dot(r.state), " ", link(name(r.repo), r.url)), small(r.branch))),
  notifs: (d) => [row("Unread", small(d.count >= 50 ? "50+" : String(d.count)))],
  health: (d) =>
    d.map((r) => row(h("span", {}, link(name(r.repo), r.url)), small(`pushed ${ago(r.pushed)} · ${r.issues} open · alerts ${r.alerts ?? "?"}`))),
};

function paint(key) {
  const items = render[key](cache[key].data);
  $(key).replaceChildren(...(items.length ? items : [row("None")]));
}

async function refresh(force) {
  if (!s.token) $("pending").replaceChildren(row("Set a GitHub token in ⚙ settings"));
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

// ---------- new issue ----------
$("issue-form").onsubmit = async (e) => {
  e.preventDefault();
  const title = $("issue-title").value.trim();
  if (!s.token) return void ($("issue-status").textContent = "Set a GitHub token in ⚙ settings");
  if (!title) return;
  const btn = $("issue-submit");
  btn.disabled = true;
  $("issue-status").textContent = "Creating…";
  try {
    const i = await gh(`/repos/${$("issue-repo").value}/issues`, {
      method: "POST",
      body: JSON.stringify({ title, body: $("issue-body").value.trim() }),
    });
    $("issue-status").replaceChildren("Created ", link(`#${i.number}`, i.html_url));
    $("issue-title").value = $("issue-body").value = "";
    delete cache.issues;
    refresh(false);
  } catch (err) {
    $("issue-status").textContent = `Unable to create issue: ${err.message}`;
  } finally {
    btn.disabled = false;
  }
};

// ---------- todos + notes ----------
let todos = [];
let todoSaveQueue = Promise.resolve();
$("todo-input").disabled = true;

function todoRow(t, i) {
  const toggle = h("input", {
    className: "todo-toggle",
    type: "checkbox",
    checked: t.done,
    onchange: (e) => {
      t.done = e.target.checked;
      t.completedAt = t.done ? Math.max(Date.now(), ...todos.map((item) => (item.completedAt || 0) + 1)) : null;
      saveTodos();
    },
  });
  const label = h("label", { className: "todo-item" }, toggle, h("span", { className: "todo-text", textContent: t.text }));
  const del = h("button", { type: "button", textContent: "×", title: "Remove todo", "aria-label": `Remove ${t.text}`, onclick: () => { todos.splice(i, 1); saveTodos(); } });
  return h("li", { className: t.done ? "done" : "" }, label, del);
}

function renderTodos() {
  const items = todos.map((todo, index) => ({ todo, index }));
  $("todos").replaceChildren(...items.filter(({ todo }) => !todo.done).map(({ todo, index }) => todoRow(todo, index)));
  const recent = items
    .filter(({ todo }) => todo.done)
    .sort((a, b) => (b.todo.completedAt || 0) - (a.todo.completedAt || 0))
    .slice(0, 5)
    .map(({ todo, index }) => todoRow(todo, index));
  $("completed-todos").replaceChildren(...(recent.length ? recent : [row("No completed tasks")]));
}
function saveTodos() {
  const snapshot = todos.map(({ text, done, completedAt }) => ({ text, done, completedAt }));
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
  todos.push({ text, done: false, completedAt: null });
  $("todo-input").value = "";
  saveTodos();
};
$("notes").oninput = (e) => chrome.storage.local.set({ notes: e.target.value });

// ---------- init ----------
(async () => {
  const d = await chrome.storage.local.get({ settings: {}, cache: {}, todos: [], notes: "" });
  s = { ...DEFAULTS, ...d.settings };
  // Drop cache entries for removed cards (e.g. old review/mine) so they don't skew "Updated".
  cache = Object.fromEntries(Object.entries(d.cache).filter(([k]) => k in loaders));
  todos = Array.isArray(d.todos) ? d.todos : [];
  for (const [k, id] of Object.entries(fields)) $(id).value = s[k];
  $("notes").value = d.notes;
  $("issue-repo").replaceChildren(...repos().map((r) => h("option", { value: r, textContent: r })));
  $("links").replaceChildren(...pairs(s.links).map((p) => row(link(p.name, p.url))));
  renderTodos();
  $("todo-input").disabled = false;
  refresh(false);
})();
