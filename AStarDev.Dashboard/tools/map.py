"""Write data/map.js: the AI KnowledgeBase wiki pages, their topics, links and history, for the new-tab page."""
import collections
import datetime
import re
import subprocess
from pathlib import Path
from urllib.parse import unquote

from status import KB, write

WIKI = KB / "wiki"
BULK = 50  # a commit touching more pages than this is a reformat, not news
LINK = re.compile(r"\]\(([^)#\s]+?\.md)(?:#[^)]*)?\)|\[\[([^\]|#]+)")
# first match wins; a topic that matches nothing lands in "Other"
FAMILIES = [("CloudSync", r"^CloudSync|Graph and sign-in"), ("Photo manager", r"^Photo"),
            (".NET and design", r"^\.NET|^Design|^Data|^Logging"), ("UI and web", r"^Avalonia|^Web"),
            ("Claude, Git and CI", r"^Claude|^Git"), ("Machine", r"^User"), ("Side projects", r"^Wallhaven|^Godot")]


def links(text):
    return {Path(unquote(a or b)).stem for a, b in LINK.findall(text)}


def history():
    log = subprocess.run(["git", "-C", str(KB), "log", "--reverse", "--no-renames", "--format=@%ad", "--date=short",
                          "--name-only", "--", "wiki/*.md"], capture_output=True, text=True, check=True).stdout
    seen = collections.defaultdict(list)
    for block in log.split("@")[1:]:
        day, *files = block.split()
        names = [Path(f).stem for f in files if f.count("/") == 1]
        for n in names:
            if not seen[n] or (len(names) <= BULK and seen[n][-1] != day):
                seen[n].append(day)
    return seen


def gaps():
    """Open questions from the newest weekly digest: page name -> questions."""
    found = collections.defaultdict(list)
    digests = sorted((WIKI / "review").glob("digest-*.md"))
    if digests:
        section = re.search(r"^## Gaps\n(.*?)(?=^## |\Z)", digests[-1].read_text(), re.S | re.M)
        for item in re.findall(r"^- (.*(?:\n  .*)*)", section[1] if section else "", re.M):
            text = re.sub(r"\s*\[[^\]]*\]\([^)]*\)[.,]?", "", item).replace("**", "").strip()
            for page in links(item):
                found[page].append(text)
    return found


def build():
    topic, topics, rows = None, [], {}
    for line in (WIKI / "index.md").read_text().split("\n## Sources")[0].splitlines():
        if line.startswith("## "):
            topic = line[3:]
            topics.append(topic)
        elif topic and (m := re.match(r"- \[(.*)\]\((.+)\.md\)", line)):
            rows[m[2]] = (topic, m[1])
    texts = {p.stem: p.read_text() for p in WIKI.glob("*.md") if p.stem not in ("index", "log")}
    for name in texts.keys() - rows.keys():  # e.g. pattern-*, listed only on a catalogue page: join the page that links to it
        parent = next((p for p in rows if name in links(texts.get(p, ""))), None)
        title = re.search(r"^# (.+)", texts[name], re.M)
        rows[name] = (rows[parent][0] if parent else "Not in the index", title[1] if title else name)
    topics += sorted({t for t, _ in rows.values()} - set(topics))
    seen, open_items, today = history(), gaps(), datetime.date.today().isoformat()
    pages = [{"id": n, "topic": topics.index(rows[n][0]), "text": rows[n][1], "days": seen[n] or [today],
              "gaps": open_items.get(n, [])} for n in sorted(texts)]
    at = {p["id"]: i for i, p in enumerate(pages)}
    edges = sorted([at[a], at[b]] for a, t in texts.items() for b in links(t) if b in at and a != b)
    family = [next((i for i, (_, rx) in enumerate(FAMILIES) if re.search(rx, t)), len(FAMILIES)) for t in topics]
    return {"built": today, "wiki": str(WIKI), "families": [f for f, _ in FAMILIES] + ["Other"],
            "topics": [{"name": t, "family": f} for t, f in zip(topics, family)], "pages": pages, "links": edges}


if __name__ == "__main__":
    if (WIKI / "index.md").exists():  # drive not mounted: keep the last map
        data = build()
        assert data["pages"] and data["links"], "no pages or links found"
        write("map.js", "KB", data)
