#!/usr/bin/python3
"""ZFS quotas end to end with a stand-in zfs: the root helper (direct, and through the host service) and the host
service's handling of a hostile shared folder."""
import importlib.machinery
import importlib.util
import json
import os
import subprocess
import tempfile
import threading
import time
from pathlib import Path

repo = Path(__file__).resolve().parents[1]
runner = repo / "src/cockpit-storage-console-runner"
loader = importlib.machinery.SourceFileLoader("quota_host", str(repo / "host/storage-console-quota"))
host = importlib.util.module_from_spec(importlib.util.spec_from_loader("quota_host", loader))
loader.exec_module(host)

FAKE_ZFS = r'''#!/usr/bin/python3
import json, os, sys
state_path = os.path.join(os.environ.get("TEST_ROOT") or os.path.dirname(sys.argv[0]) + "/../..", "zfs.json")
state = json.load(open(state_path))
args = sys.argv[1:]
if args[0] == "list":
    fields = args[args.index("-o") + 1].split(",")
    names = [args[-1]] if not args[-1].startswith("name,") and args[-1] != ",".join(fields) else list(state)
    for name in names:
        if name not in state: sys.exit("dataset does not exist")
        print("\t".join(name if f == "name" else str(state[name][{"refquota": "quota", "referenced": "used"}.get(f, f)]) for f in fields))
elif args[0] == "set":
    value, name = args[1].split("=")[1], args[2]
    size = 0 if value == "none" else int(value)
    if size and size < state[name]["used"]: sys.exit("size is less than current used or reserved space")
    state[name]["quota"] = size
    json.dump(state, open(state_path, "w"))
'''

GiB = 1024 ** 3
with tempfile.TemporaryDirectory() as temp:
    root = Path(temp)
    (root / "usr/sbin").mkdir(parents=True)
    fake = root / "usr/sbin/zfs"
    fake.write_text(FAKE_ZFS)
    fake.chmod(0o755)
    (root / "zfs.json").write_text(json.dumps({name: {"quota": 0, "used": 5 * GiB, "available": 100 * GiB}
                                               for name in ("tank/shares/media", "tank/shares/my docs", "tank/private")}))
    (root / "proc/self").mkdir(parents=True)
    (root / "proc/self/mountinfo").write_text(
        "20 1 0:50 / /srv/media rw - zfs tank/shares/media rw\n"
        "21 1 0:51 / /srv/my\\040docs rw - zfs tank/shares/my\\040docs rw\n"
        "22 1 0:52 /folder /srv/sub rw - zfs tank/shares/media rw\n"
        "23 1 8:1 / /srv/ext rw - ext4 /dev/sda1 rw\n"
        "24 1 0:53 / /srv/private rw - zfs tank/private rw\n")
    (root / "dev").mkdir()
    env = {**os.environ, "COCKPIT_STORAGE_CONSOLE_TEST_ROOT": str(root)}

    def helper(command, request):
        done = subprocess.run(["python3", str(runner), command], input=json.dumps(request), capture_output=True, text=True,
                              env=env, timeout=60)
        return done.returncode, json.loads(done.stdout) if done.returncode == 0 else done.stderr.strip()

    def quota(name):
        return json.loads((root / "zfs.json").read_text())[name]["quota"]

    paths = ["/srv/media", "/srv/my docs", "/srv/sub", "/srv/ext", "/srv/none"]
    assert helper("quota-status", {"paths": paths})[1]["mode"] == "off"
    assert "aren't set up" in helper("quota-set", {"path": "/srv/media", "bytes": 10 * GiB})[1]

    # This server has ZFS itself.
    (root / "dev/zfs").write_text("")
    status = helper("quota-status", {"paths": paths})[1]
    assert status["mode"] == "local" and status["folders"]["/srv/my docs"]["dataset"] == "tank/shares/my docs", status
    assert all("reason" in status["folders"][p] for p in ("/srv/sub", "/srv/ext", "/srv/none")), status
    assert helper("quota-set", {"path": "/srv/media", "bytes": 10 * GiB})[0] == 0 and quota("tank/shares/media") == 10 * GiB
    assert "less than current used" in helper("quota-set", {"path": "/srv/media", "bytes": GiB})[1]
    assert helper("quota-set", {"path": "/srv/media", "bytes": 0})[0] == 0 and quota("tank/shares/media") == 0
    for bad in ({"path": "/srv/sub", "bytes": GiB}, {"path": "relative", "bytes": GiB}, {"path": "/srv/media", "bytes": 5},
                {"path": "/srv/media", "bytes": "10G"}, {"path": "/srv/media", "bytes": True}):
        assert helper("quota-set", bad)[0] == 1, bad

    # Through the host service.
    (root / "dev/zfs").unlink()
    shared = root / "mnt/quota"
    shared.mkdir(parents=True)
    etc = root / "etc/cockpit-storage-console"
    etc.mkdir(parents=True)
    (etc / "quota-folder.conf").write_text("/mnt/quota\n")
    assert "hasn't reported" in helper("quota-status", {"paths": paths})[1]["error"]

    config = root / "host.conf"
    config.write_text(f"# comment\nfolder = {shared}\nallow = tank/shares/*\n")
    config.chmod(0o644)
    assert host.load_config(str(config)) == (str(shared), ["tank/shares/*"])
    for line in ("allow = *", "allow = /tank", "nonsense", "allow = tank@snap"):
        config.write_text(f"folder = {shared}\n{line}\n")
        try:
            host.load_config(str(config))
            raise AssertionError(line)
        except ValueError:
            pass
    rules = ["tank/shares/*"]
    host.ZFS = str(fake)
    os.environ["TEST_ROOT"] = str(root)
    folder = os.open(shared, os.O_RDONLY | os.O_DIRECTORY)
    host.publish(folder, rules)
    status = helper("quota-status", {"paths": paths + ["/srv/private"]})[1]
    assert status["mode"] == "host" and not status["error"], status
    assert status["folders"]["/srv/media"] == {"dataset": "tank/shares/media", "quota": 0, "used": 5 * GiB, "available": 100 * GiB}
    assert "doesn't allow" in status["folders"]["/srv/private"]["reason"]

    stop = threading.Event()

    def serve():
        while not stop.is_set():
            host.step(folder, rules, False)
            time.sleep(0.05)

    service = threading.Thread(target=serve)
    service.start()
    try:
        assert helper("quota-set", {"path": "/srv/media", "bytes": 20 * GiB})[0] == 0 and quota("tank/shares/media") == 20 * GiB
        assert helper("quota-status", {"paths": ["/srv/media"]})[1]["folders"]["/srv/media"]["quota"] == 20 * GiB
        assert "less than current used" in helper("quota-set", {"path": "/srv/media", "bytes": GiB})[1]
        assert "host allows" in helper("quota-set", {"path": "/srv/private", "bytes": 20 * GiB})[1]
        assert quota("tank/private") == 0
    finally:
        stop.set()
        service.join()

    # A hostile container: nothing is followed, run or changed outside the allowed datasets.
    request = shared / "request.json"
    ident = "a" * 32
    for body in ('{"id": "%s", "dataset": "tank/private", "quota": 0}', '{"id": "%s", "dataset": "-r tank", "quota": 0}',
                 '{"id": "%s", "dataset": "tank/shares/../private", "quota": 0}',
                 '{"id": "%s", "dataset": "tank/shares/media@x", "quota": 0}',
                 '{"id": "%s", "dataset": "tank/shares/media", "quota": "none mountpoint=/"}',
                 '{"id": "%s", "dataset": "tank/shares/media", "quota": -1}'):
        request.write_text(body % ident)
        reply = host.step(folder, rules, False)
        assert reply and not reply["ok"] and not request.exists(), (body, reply)
    assert quota("tank/shares/media") == 20 * GiB and quota("tank/private") == 0
    for body in ("not json", "[" * 4000, "x" * 10000, "[]", '{"id": "../../etc", "dataset": "tank/shares/media", "quota": 0}'):
        request.write_text(body)
        assert host.step(folder, rules, False) is None and not request.exists(), body[:40]
    outside = root / "outside"
    outside.write_text('{"id": "%s", "dataset": "tank/shares/media", "quota": 0}' % ident)
    request.symlink_to(outside)
    assert host.step(folder, rules, False) is None and not request.is_symlink() and outside.exists()
    os.mkfifo(request)
    assert host.step(folder, rules, False) is None and not request.exists()
    request.mkdir()
    assert host.step(folder, rules, False) is None and not request.exists()
    for name in ("quotas.json", "result.json"):
        (shared / name).unlink()
        (shared / name).symlink_to(outside)
    before = outside.read_text()
    request.write_text(before)
    assert host.step(folder, rules, False)["ok"] and quota("tank/shares/media") == 0
    assert outside.read_text() == before and not (shared / "result.json").is_symlink() and not (shared / "quotas.json").is_symlink()
    os.close(folder)

    (shared / "quotas.json").write_text(json.dumps({"version": 1, "updated": 0, "datasets": {}}))
    assert "stopped reporting" in helper("quota-set", {"path": "/srv/media", "bytes": GiB * 10})[1]

print("ZFS quotas: direct, through the host service, allow list, stale service and hostile shared folder tests passed.")
