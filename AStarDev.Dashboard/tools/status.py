"""Write data/status.js: the state of every user systemd timer and crontab job, for the new-tab page.

A crontab job reports its result through ~/.local/state/scheduled-jobs/<script name>.status:
line 1 start time, line 2 end time (both seconds since 1970), line 3 exit code, then error lines.
"""
import datetime as dt
import getpass
import json
import re
import shlex
import subprocess
from pathlib import Path

HOME = Path.home()
DATA = Path(__file__).resolve().parent.parent / "data"
UNITS = HOME / ".config/systemd/user"
RESULTS = HOME / ".local/state/scheduled-jobs"
KB = Path("/mnt/tbdrive/AI-KnowledgeBase")
OWN = "dashboard-data"  # the timer that runs this script; the page shows its age instead
STARTED, FAILED = "39f53479d3a045ac8e11786248231fbf", "be02cf6855d2428ba40df7e9d022f03d"  # systemd message ids
GRACE = 10 * 60  # seconds a job may be late before it counts as missed


def run(*cmd):
    return subprocess.run(cmd, capture_output=True, text=True, timeout=60).stdout.strip()


def journal(*args):
    return [json.loads(line) for line in run("journalctl", "--no-pager", "-o", "json", *args).splitlines()]


def seconds(entry):
    return int(entry["__REALTIME_TIMESTAMP"]) // 1_000_000


def tail(path, n=5):
    try:
        return [line[:300] for line in Path(path).read_text(errors="replace").splitlines() if line.strip()][-n:]
    except OSError:
        return []


def show(unit, *props):
    text = run("systemctl", "--user", "show", unit, "--timestamp=unix", *(f"--property={p}" for p in props))
    return dict(line.split("=", 1) for line in text.splitlines() if "=" in line)


def stamp(value):
    return int(value[1:]) if value.startswith("@") else None


def next_due(calendar, after):
    out = run("systemd-analyze", "calendar", f"--base-time=@{after}", calendar)
    found = re.search(r"\(in UTC\): \w+ (\S+ \S+) UTC|Next elapse: \w+ (\S+ \S+) (?:UTC|GMT)", out)
    return found and int(dt.datetime.fromisoformat((found[1] or found[2]) + "+00:00").timestamp())


def timer_job(path, now):
    timer = show(path.name, "Unit", "ActiveState", "NextElapseUSecRealtime", "LastTriggerUSec", "TimersCalendar")
    service = timer.get("Unit") or path.stem + ".service"
    info = show(service, "Description", "ActiveState")
    runs = journal("--user", "-n", "1", f"USER_UNIT={service}", f"MESSAGE_ID={STARTED}", f"MESSAGE_ID={FAILED}")
    last = seconds(runs[-1]) if runs else None
    triggered, log = stamp(timer.get("LastTriggerUSec", "")), []
    calendar = re.search(r"OnCalendar=(.*?) ;", timer.get("TimersCalendar", ""))
    due = next_due(calendar[1], triggered) if calendar and triggered else None
    if info.get("ActiveState") in ("activating", "active", "reloading"):
        state = "running"
    elif timer.get("ActiveState") != "active":
        state = "off"
    elif due and due + GRACE < now:
        state = "missed"
    elif not runs:
        state = "waiting"
    elif runs[-1]["MESSAGE_ID"] == FAILED or runs[-1].get("JOB_RESULT") == "failed":
        state = "failed"
        unit = UNITS / service
        for name in re.findall(r">>\s*(\S+\.log)", unit.read_text() if unit.exists() else ""):
            log += tail(name.replace("%h", str(HOME)))
        log = log or [str(e.get("MESSAGE", ""))[:300] for e in journal("--user", "-n", "6", "-u", service)]
    else:
        state = "ok"
    return {"name": info.get("Description") or service, "when": calendar[1] if calendar else "", "state": state,
            "last": last, "next": stamp(timer.get("NextElapseUSecRealtime", "")), "log": log[-8:]}


def field(text, low, high):
    """Expand one crontab field to a set of numbers. Raises ValueError for names such as MON."""
    values = set()
    for part in text.split(","):
        span, _, step = part.partition("/")
        if span == "*":
            start, end = low, high
        else:
            start, _, end = span.partition("-")
            start, end = int(start), int(end) if end else (high if step else int(start))
        values |= set(range(start, end + 1, int(step or 1)))
    return values


def cron_due(expression, now, forward=False):
    """The nearest time the job was (or will be) due, or None if that is over 32 days away."""
    expression = {"@hourly": "0 * * * *", "@daily": "0 0 * * *", "@midnight": "0 0 * * *", "@weekly": "0 0 * * 0",
                  "@monthly": "0 0 1 * *"}.get(expression, expression)
    parts = expression.split()
    minutes, hours, days, months = (field(p, a, b) for p, a, b in zip(parts, (0, 0, 1, 1), (59, 23, 31, 12)))
    weekdays = {d % 7 for d in field(parts[4], 0, 7)}
    here = dt.datetime.fromtimestamp(now)
    for offset in range(33):
        day = here.date() + dt.timedelta(days=offset if forward else -offset)
        by_date, by_week = day.day in days, day.isoweekday() % 7 in weekdays
        # cron rule: with both a date and a weekday given, either one is enough
        good = (by_date or by_week) if parts[2] != "*" and parts[4] != "*" else (by_date and by_week)
        if day.month not in months or not good:
            continue
        times = [dt.datetime(day.year, day.month, day.day, h, m) for h in hours for m in minutes]
        times = [t for t in times if (t > here if forward else t <= here)]
        if times:
            return int((min(times) if forward else max(times)).timestamp())
    return None


def cron_job(line, now, entries):
    """One crontab line, or None for comments and settings. `entries` are cron's journal lines."""
    line = line.strip()
    found = re.match(r"(@\w+|(?:[\d*,/A-Za-z-]+\s+){4}[\d*,/A-Za-z-]+)\s+(.+)", line)
    if not found or line.startswith("#"):
        return None
    when, command = " ".join(found[1].split()), found[2]
    begun = [seconds(e) for e in entries if e.get("MESSAGE") == f"({getpass.getuser()}) CMD ({command})"]
    ended = [seconds(e) for e in entries if e.get("MESSAGE") == f"({getpass.getuser()}) CMDEND ({command})"]
    try:
        due, following = cron_due(when, now), cron_due(when, now, forward=True)
    except (ValueError, IndexError):
        due = following = None  # @reboot, or names such as MON: show the last run without a "missed" check
    name = Path(shlex.split(command)[0]).name
    result = tail(RESULTS / f"{Path(name).stem}.status", 50)
    log, start = [], max(begun, default=None)
    if len(result) >= 3 and int(result[1]) >= (start or 0):
        last, state, log = int(result[1]), "ok" if result[2] == "0" else "failed", result[3:]
    elif start and max(ended, default=0) < start:
        last, state = start, "running"
    else:
        last, state = start, "unknown" if start else "waiting"
    if state != "running" and due and now > due + GRACE and (last or 0) < due:
        state = "missed"
    return {"name": name, "when": when, "state": state, "last": last, "next": following, "log": log[-8:]}


def kb_state():
    if not (KB / ".git").exists():
        return {"mounted": False, "changed": 0, "unpushed": 0}
    git = ("git", "-C", str(KB))
    return {"mounted": True, "changed": len(run(*git, "status", "--porcelain", "--", ".", ":!wiki/.obsidian").splitlines()),
            "unpushed": len(run(*git, "log", "@{u}..", "--oneline").splitlines())}


def write(name, variable, value):
    """Write a script the page can load. The folder ignores itself, so its private content never reaches git."""
    DATA.mkdir(exist_ok=True)
    (DATA / ".gitignore").write_text("*\n")
    part = DATA / (name + ".part")
    part.write_text(f"window.{variable} = {json.dumps(value, ensure_ascii=False)};\n")
    part.replace(DATA / name)


if __name__ == "__main__":
    now = int(dt.datetime.now().timestamp())
    jobs = [timer_job(p, now) for p in sorted(UNITS.glob("*.timer")) if p.stem != OWN]
    entries = journal("-t", "CROND", "--since", "-35days", "--grep", r"CMD(END)? \(")
    jobs += [job for line in run("crontab", "-l").splitlines() if (job := cron_job(line, now, entries))]
    write("status.js", "STATUS", {"at": now, "jobs": jobs, "kb": kb_state()})
