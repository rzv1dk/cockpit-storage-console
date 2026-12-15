#!/usr/bin/python3
"""cockpit-storage-console-runner in a temporary root: moving /etc/storage-console over, settings files, change
records (never a password), and the checks the page used to make with a shell."""
import json
import os
import subprocess
import tempfile
from pathlib import Path

runner = Path(__file__).resolve().parents[1] / "src/cockpit-storage-console-runner"
with tempfile.TemporaryDirectory() as folder:
    root = Path(folder)
    env = {**os.environ, "COCKPIT_STORAGE_CONSOLE_TEST_ROOT": str(root), "COCKPIT_STORAGE_CONSOLE_USER": "tester"}

    def helper(*args, stdin=None):
        done = subprocess.run(["python3", str(runner), *args], input=stdin, capture_output=True, text=True, env=env, timeout=30)
        return done.returncode, json.loads(done.stdout) if done.returncode == 0 else done.stderr

    old = root / "etc/storage-console"
    old.mkdir(parents=True)
    (old / "data-mounts.conf").write_text("/srv/data1\n")
    (old / "health-feed.conf").write_text("/srv/report/health.json\n")
    rc, out = helper("migrate")
    assert rc == 0 and out["done"], out
    assert not old.exists() and (root / "etc/cockpit-storage-console/data-mounts.conf").read_text() == "/srv/data1\n"
    assert helper("migrate") == (0, {"done": []})

    assert helper("read-setting", "health-feed")[1] == {"exists": True, "text": "/srv/report/health.json\n"}
    assert helper("write-setting", "data-mounts", stdin="# mounts\n/srv/data2 | zfs\n")[0] == 0
    assert (root / "etc/cockpit-storage-console/data-mounts.conf").read_text().endswith("/srv/data2 | zfs\n")
    assert helper("write-setting", "../../shadow", stdin="x")[0] == 1
    assert helper("read-setting", "passwd")[0] == 1

    rc, rec = helper("record", stdin=json.dumps({"action": "created user alice", "details": '{"name": "alice", "smb": true}'}))
    assert rc == 0
    helper("record", stdin=json.dumps({"action": "deleted shared folder Media", "status": "failed", "error": "net conf: no such share"}))
    rc, logs = helper("logs", "24")
    titles = [(e["title"], e["status"], e["user"]) for e in logs["entries"]]
    assert ("created user alice", "ok", "tester") in titles and ("deleted shared folder Media", "failed", "tester") in titles, titles
    text = helper("log", rec["id"])[1]["text"]
    assert "By: tester" in text and '"name": "alice"' in text
    assert helper("log", "../../etc/shadow")[0] == 1
    record = json.loads((root / f"var/log/cockpit-storage-console/{rec['id']}.json").read_text())
    assert record["action"] == "Storage Console: created user alice", record  # how Updates > Logs shows it

    assert helper("path-exists", str(root / "etc"))[1] == {"exists": True}
    assert helper("path-exists", str(root / "nope"))[1] == {"exists": False}
    assert helper("path-exists", "relative/path")[0] == 1
    assert helper("has-command", "sh")[1] == {"found": True}
    assert helper("has-command", "no-such-command-here")[1] == {"found": False}
    assert helper("has-command", "sh; rm -rf /")[0] == 1
    assert 'os.path.realpath(sys.argv[0]) == RUNNER else os.environ.get("COCKPIT_STORAGE_CONSOLE_TEST_ROOT"' in runner.read_text()
print("Storage Console helper: move from /etc/storage-console, settings files, change records, path and command checks tests passed.")
