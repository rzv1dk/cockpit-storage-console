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
    assert helper("users-csv", stdin='username,groups\r\nalice,"Domain Users;SMB Test Users"\r\nbob,\r\n') == (
        0, {"users": [{"username": "alice", "groups": ["Domain Users", "SMB Test Users"]},
                      {"username": "bob", "groups": []}]})
    assert helper("users-csv", stdin='username,groups\r\nalice,"missing quote\r\n')[0] == 1
    # exec: only the programs Storage Console uses; their output, errors and exit status come straight back.
    def run(argv, stdin=None, **extra):
        return subprocess.run(["python3", str(runner), "exec"], input=json.dumps({"argv": argv, "input": stdin, **extra}),
                              capture_output=True, text=True, env=env, timeout=30)
    done = run(["getent", "passwd", "root"])
    assert done.returncode == 0 and done.stdout.startswith("root:"), done
    done = run(["test", "-d", "/no/such/folder"])
    assert done.returncode == 1 and done.stdout == "" and done.stderr == ""
    done = run(["cat"], stdin="passed through stdin\n")
    assert done.stdout == "passed through stdin\n"
    for argv, why in [(["sh", "-c", "id"], "isn't one of the programs"), (["python3", "-c", "1"], "isn't one of the programs"),
                      (["/bin/sh"], "isn't one of the programs"), (["rm", "-rf", "/srv"], "only used for Storage Console's own"),
                      (["rm", "-f", "--", "/run/storage-console-binding.x/../../etc"], "only used for Storage Console's own"),
                      (["mktemp", "-d"], "only used for checking"), (["find", "/", "-delete"], "only used to list"),
                      (["find", "/", "-exec", "id", ";"], "only used to list"), (["timeout", "5", "sh"], "only used to measure"),
                      (["cp", "/etc/shadow", "/tmp/x"], "only used to keep backups"),
                      (["cp", "-a", "--", "/etc/samba/smb.conf", "/var/backups/storage-console/../../../etc/x"], "only used to keep backups")]:
        done = run(argv)
        assert done.returncode == 1 and why in done.stderr, (argv, done.stderr)
    done = run(["sh"], environ=["LD_PRELOAD=/x"])
    assert done.returncode == 1
    assert run(["mktemp", "/run/storage-console-binding.XXXXXXXX"]).returncode in (0, 1)  # allowed (may fail without /run access)
    # write-file: only the configuration files it manages, replaced only if unchanged since they were read.
    conf = root / "etc/samba/smb.conf"
    conf.parent.mkdir(parents=True)
    conf.write_text("[global]\n")
    conf.chmod(0o640)
    assert helper("write-file", stdin=json.dumps({"path": "/etc/samba/smb.conf", "text": "[global]\nnew\n", "expect": "[global]\n"}))[0] == 0
    assert conf.read_text() == "[global]\nnew\n" and conf.stat().st_mode & 0o777 == 0o640
    rc, err = helper("write-file", stdin=json.dumps({"path": "/etc/samba/smb.conf", "text": "x", "expect": "[global]\n"}))
    assert rc == 1 and "changed while preparing" in err and conf.read_text() == "[global]\nnew\n"
    for path in ("/etc/shadow", "/etc/samba/../shadow", "relative/smb.conf", "/etc/sambax/smb.conf"):
        assert helper("write-file", stdin=json.dumps({"path": path, "text": "x"}))[0] == 1, path
    assert helper("write-file", stdin=json.dumps({"path": "/etc/exports.d/storage-console.exports", "text": "/srv 192.0.2.0/24(rw)\n"}))[0] == 0
    assert helper("write-file", stdin=json.dumps({"path": "/etc/exports.d/storage-console.exports", "text": None}))[0] == 0
    assert not (root / "etc/exports.d/storage-console.exports").exists()
    (root / "etc/ganesha").mkdir(parents=True)
    (root / "etc/ganesha/ganesha.conf").symlink_to("/etc/hostname")
    assert helper("write-file", stdin=json.dumps({"path": "/etc/ganesha/ganesha.conf", "text": "x"}))[0] == 1
    # make-home: an empty private folder directly inside a real one.
    (root / "srv/data1").mkdir(parents=True)
    assert helper("make-home", "/srv/data1/alice", "root", "/srv/data1")[0] == 0
    assert (root / "srv/data1/alice").is_dir() and (root / "srv/data1/alice").stat().st_mode & 0o777 == 0o700
    assert helper("make-home", "/srv/data1/alice", "root", "/srv/data1")[0] == 1, "an existing folder isn't taken over"
    assert helper("make-home", "/srv/data1/x/bob", "root", "/srv/data1")[0] == 1
    # share-folder: made like mkdir -p and given to a group (2770), never through a link another user could change.
    import grp
    group = grp.getgrgid(os.getegid()).gr_name
    assert helper("share-folder", "/srv/shares/team/docs", group) == (0, {"folder": "/srv/shares/team/docs"})
    docs = root / "srv/shares/team/docs"
    assert docs.is_dir() and docs.stat().st_mode & 0o7777 == 0o2770 and (root / "srv/shares/team").stat().st_mode & 0o777 == 0o755
    assert helper("share-folder", "/srv/shares/plain")[0] == 0 and (root / "srv/shares/plain").stat().st_mode & 0o7000 == 0
    victim = root / "etc/victim"
    victim.mkdir(mode=0o755)
    userdir = root / "srv/shares/user"
    userdir.mkdir()
    userdir.chmod(0o777)  # a folder another user can write to
    (userdir / "docs").symlink_to(victim)
    (userdir / "up").symlink_to(root / "etc")
    for path in ("/srv/shares/user/docs", "/srv/shares/user/up/victim", "/srv/shares/user/up/new"):
        rc, err = helper("share-folder", path, group)
        assert rc == 1 and "link that another user could change" in err, (path, err)
    assert victim.stat().st_mode & 0o7777 == 0o755 and not (root / "etc/new").exists()
    for args in (("/srv/shares/../etc/victim", group), ("relative", group), ("/srv/shares/x", "-g"), ("/srv/shares/x", "root:root")):
        assert helper("share-folder", *args)[0] == 1, args
    assert victim.stat().st_mode & 0o7777 == 0o755 and not (root / "srv/shares/x").exists()
    if os.geteuid() == 0:  # a link root made, in a folder only root can change, is followed
        trusted = root / "srv/trusted"
        trusted.mkdir(mode=0o755)
        (trusted / "data").symlink_to("../shares/team")
        assert helper("share-folder", "/srv/trusted/data/more", group)[0] == 0 and (root / "srv/shares/team/more").stat().st_mode & 0o7777 == 0o2770
    (root / "srv/data2").mkdir()
    (root / "srv/data2").chmod(0o777)
    (root / "srv/data2/link").symlink_to(root / "srv/data1")
    assert helper("make-home", "/srv/data2/link/carol", "root", "/srv/data2/link")[0] == 1, "make-home doesn't follow a link either"
    assert 'os.path.realpath(sys.argv[0]) == RUNNER else os.environ.get("COCKPIT_STORAGE_CONSOLE_TEST_ROOT"' in runner.read_text()
# The server's network name comes from Samba, or from the hostname when Samba doesn't answer: never an empty name.
import importlib.machinery  # noqa: E402
import sys  # noqa: E402
sys.dont_write_bytecode = True
module = importlib.machinery.SourceFileLoader("storage_runner", str(Path(__file__).resolve().parents[1] / "src/cockpit-storage-console-runner")).load_module()
module.testparm = lambda name, section=None: "NAS1"
assert module.server_name() == "NAS1"
module.testparm = lambda name, section=None: ""
module.socket.gethostname = lambda: "files.lab.example.test"
assert module.server_name() == "FILES"
print("Storage Console helper: move from /etc/storage-console, settings files, change records, path and command checks, allowed programs, managed files and home folders tests passed.")
