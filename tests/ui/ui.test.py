#!/usr/bin/python3
"""Browser test: every Storage Console page is opened in headless Chrome with the
real nas.js and app.js against a small simulated server (canned command output and
files only; nothing on this machine is read or changed). Any script error fails the
test. The chassis illustration must be absent without a chassis file and drawn with
one. Needs: pip install playwright, and Google Chrome (preinstalled on GitHub's
Ubuntu runners)."""
import os
import datetime
import functools
import http.server
import json
import tempfile
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

PREFIX = "storage"

def shots(page, name, ready="h1"):
    """With UI_SHOTS set to a folder: screenshots at two widths, light and dark, for reviewing layout."""
    folder = os.environ.get("UI_SHOTS")
    if not folder:
        return
    for scheme in ("light", "dark"):
        page.emulate_media(color_scheme=scheme)
        page.reload()
        page.wait_for_selector(ready, timeout=10000)
        page.wait_for_timeout(600)
        for width in (1280, 1700):
            page.set_viewport_size({"width": width, "height": 900})
            tall = page.evaluate("Math.max(900, ...[...document.querySelectorAll('*')].map(e => e.scrollHeight))")
            page.set_viewport_size({"width": width, "height": min(int(tall) + 40, 6000)})
            page.wait_for_timeout(200)
            page.screenshot(path=f"{folder}/{PREFIX}-{name}-{scheme}-{width}.png", full_page=True)
    page.emulate_media(color_scheme="light")
    page.set_viewport_size({"width": 1280, "height": 900})

repo = Path(__file__).resolve().parents[2]
WWN = ["wwn-0x5000c500a1b2c301", "wwn-0x5000c500a1b2c302"]
HEALTH = {
    "version": 1, "host": "pve", "collected_at": "COLLECTED",
    "pools": [{
        "name": "tank", "state": "ONLINE", "error_count": "0",
        "space": {"size": 8e12, "allocated": 3e12, "free": 5e12, "capacity": 37},
        "scan": {"function": "scrub", "state": "finished", "end_time": "2026-12-08 03:00", "errors": "0"},
        "disks": [{"name": w, "path": f"/dev/disk/by-id/{w}", "state": "ONLINE", "read_errors": 0,
                   "write_errors": 0, "checksum_errors": 0, "smart": {"state": "PASSED"}} for w in WWN],
    }],
}
FILES = {
    "/etc/samba/smb.conf": "[global]\ninclude = registry\n",
    "/etc/default/useradd": "SHELL=/bin/sh\nHOME=/home\n",
    "/etc/cockpit-storage-console/data-mounts.conf": "/srv/data1\n/srv/data2 | zfs\n",
    "/etc/cockpit-storage-console/health-feed.conf": "/srv/host-report/health.json\n",
    "/srv/host-report/health.json": json.dumps(HEALTH),
    "/etc/exports": "/srv/data2/Media 192.0.2.0/24(ro,sync,no_subtree_check)\n",
}
CHASSIS = ("image: minisforum-n5-front\nmodel: N5 Pro\nbays:\n"
           f"  1: {{sata_port: 1, wwn: {WWN[0]}}}\n  2: {{sata_port: 2, wwn: {WWN[1]}}}\n  3: {{sata_port: 3, wwn: null}}\n")
SERVER = r"""
window.ranCommands = [];
window.kitTestConfirm = q => { (window.confirmed = window.confirmed || []).push(q.title); return true; };
window.execCommands = [];
/* Commands with administrative access go through the helper's exec; answer them as the program itself would. */
window.stubSpawn = (argv, input, options) => {
    if (argv[0] === "/usr/local/sbin/cockpit-storage-console-runner" && argv[1] === "exec") {
        const request = JSON.parse(input);
        window.execCommands.push(request.argv);
        return window.baseStub(request.argv, request.input || "", options);
    }
    return window.baseStub(argv, input, options);
};
window.baseStub = (argv, input) => {
    const [cmd, a1, a2] = argv;
    window.ranCommands.push(argv);
    if (cmd === "curl") return argv[argv.length - 1].includes("api.github.com") ? JSON.stringify({tag_name: "v0.1.0"}) : "9.9.9\n";
    if (cmd === "test" && a2 === "/usr/local/sbin/cockpit-plugins-update") return "";
    if (cmd === "/usr/local/sbin/cockpit-storage-console-runner") {
        if (a1 === "version") return JSON.stringify({version: 8});
        if (a1 === "directory-setup") {
            const action = JSON.parse(input).action;
            if (action === "status") return JSON.stringify(window.stubDC ? {installed: true, role: "active directory domain controller", hostname: "nas"}
                : {installed: false, role: "standalone server", hostname: "nas"});
            if (action === "health") return JSON.stringify(window.stubDC ? {configured: true, role: "active directory domain controller", realm: "LAB.EXAMPLE.TEST", running: true, partitions: 0, peers: 0, failures: 0, pending: 0}
                : {configured: false});
            throw new Error(`Unexpected directory setup action: ${action}`);
        }
        if (a1 === "directory" && window.stubDC) {
            const request = JSON.parse(input);
            (window.directoryCalls = window.directoryCalls || []).push(request);
            if (request.action === "list") return JSON.stringify(window.stubDirectory);
            if (request.action === "profile") return JSON.stringify({givenName: "Ada", sn: "Lab", displayName: "Ada Lab", mail: "", description: ""});
            return JSON.stringify({ok: true});
        }
        if (a1 === "write-file") return JSON.stringify({saved: "file"});
        if (a1 === "make-home") return JSON.stringify({made: a2});
        if (a1 === "migrate") return JSON.stringify({done: []});
        if (a1 === "record") { (window.records = window.records || []).push(JSON.parse(input).action); return JSON.stringify({id: "20261215T100000Z-0a1b2c3d"}); }
        if (a1 === "logs") return JSON.stringify({timezone: "Etc/UTC", hours: 168, entries: [
            {at: Math.floor(Date.now() / 1000) - 600, title: "created user alice", user: "tester", status: "ok", ref: "20261215T100000Z-0a1b2c3d"},
            {at: Math.floor(Date.now() / 1000) - 900, title: "deleted shared folder Old", user: "tester", status: "failed", error: "no such share", ref: "20261215T095500Z-0a1b2c3e"}]});
        if (a1 === "log") return JSON.stringify({text: "created user alice\nBy: tester\n"});
        if (a1 === "about") return JSON.stringify({version: 3, notify: true});
        if (a1 === "path-exists") return JSON.stringify({exists: false});
        if (a1 === "has-command") return JSON.stringify({found: true});
        if (a1 === "write-setting") return JSON.stringify({saved: a2});
    }
    if (cmd === "/usr/local/sbin/cockpit-plugins-update") return "== storage-console\n  installing 9.9.9\n";
    if (cmd === "getent" && a1 === "passwd" && (argv.length === 2 || a2 === "-s")) return [
        "root:x:0:0:root:/root:/bin/bash",
        "alice:x:1001:1001:Alice Example:/srv/data1/alice:/usr/sbin/nologin",
        "bob:x:1002:1002:Bob Example:/home/bob:/bin/bash"].join("\n") + "\n";
    if (cmd === "getent" && a1 === "group" && (argv.length === 2 || a2 === "-s")) return [
        "root:x:0:", "sudo:x:27:bob", "alice:x:1001:", "bob:x:1002:", "family:x:2000:alice,bob"].join("\n") + "\n";
    if (cmd === "getent") return { fail: "not found", status: 2 };
    if (cmd === "net" && a1 === "conf" && a2 === "list")
        return "[global]\n[Media]\n\tpath = /srv/data2/Media\n\tread only = no\n\tvalid users = @family\n";
    if (cmd === "pdbedit") return "alice:1001:Alice Example\n";
    if (cmd === "systemctl" && a1 === "show") return "LoadState=loaded\nActiveState=active\nUnitFileState=enabled\n";
    if (cmd === "systemd-detect-virt") return "lxc\n";
    if (cmd === "findmnt") return "zfs\n";
    if (cmd === "realpath") return argv.at(-1) + "\n";
    if (cmd === "ls" && a2 === "/sys/class/net") return "lo\neth0\n";
    if (cmd === "ip" && a1 === "-j") return JSON.stringify([{ ifname: "lo" },
        { ifname: "eth0", addr_info: [{ family: "inet", local: "192.0.2.13", prefixlen: 24 }] }]);
    if (cmd === "testparm") return window.stubDC && argv.includes("--parameter-name=server role") ? "active directory domain controller\n" : "";
    if (cmd === "python3" && argv.includes("-c")) return JSON.stringify(window.stubChassis || null);
    if (cmd === "test" && a1 === "-x") return { fail: "missing", status: 1 };
    if (cmd === "command" || cmd === "sh") return "";
    if (cmd === "curl") return '{"tag_name":"v0.2.23","published_at":"2026-12-01T00:00:00Z"}';
    return "";
};
"""
PAGES = {"logs": "Logs", "overview": "Overview", "users": "Users", "groups": "User Groups", "shares": "Shared Folders",
         "smb": "Win/Mac (SMB)", "nfs": "NFS", "services": "Service Status", "health": "Storage Health",
         "settings": "Settings"}


def run(page, base, chassis):
    files = dict(FILES)
    if chassis:
        files["/etc/cockpit-storage-console/chassis.yaml"] = CHASSIS
    stamp = datetime.datetime.now(datetime.timezone.utc).isoformat()
    files["/srv/host-report/health.json"] = files["/srv/host-report/health.json"].replace("COLLECTED", stamp)
    parsed = {"image": "minisforum-n5-front", "model": "N5 Pro",
              "bays": {"1": {"sata_port": 1, "wwn": WWN[0]}, "2": {"sata_port": 2, "wwn": WWN[1]},
                       "3": {"sata_port": 3, "wwn": None}}}
    setup = (f"window.stubFiles = {json.dumps(files)};\nwindow.stubChassis = {json.dumps(parsed)};\n" + SERVER)
    page.add_init_script(setup)
    for n, (name, heading) in enumerate(PAGES.items()):
        page.goto(f"{base}?load={chassis}{n}#/{name}")
        page.wait_for_selector(f"h1:has-text('{heading}')", timeout=10000)
        page.wait_for_function("!document.querySelector('.loading')", timeout=10000)
        shots(page, f"{name}-{int(bool(chassis))}")
        if name == "health":
            page.wait_for_selector("text=tank", timeout=10000)
            drawn = page.locator(".n5-chassis").count()
            assert drawn == (1 if chassis else 0), f"chassis panel count {drawn} with chassis={chassis}"
        if name == "overview" and not chassis:
            # The version check reads STORAGE_CONSOLE_VERSION from the main branch, and Update now runs Updates' installer.
            page.wait_for_selector(".pu >> text=Update available: v9.9.9 (main branch)", timeout=10000)
            page.evaluate("delete window.kitTestConfirm")  # the real dialog, once
            page.click(".pu button:text-is('Update now')")
            page.click(".ck-dialog button.ck-ok")
            page.wait_for_selector(".pu >> text=Finished: reload Cockpit to load the new version", timeout=10000)
            assert ["/usr/local/sbin/cockpit-plugins-update", "--user", "tester", "--only", "storage-console"] in page.evaluate("window.ranCommands")
            page.evaluate("sessionStorage.clear()")
        if name == "logs" and not chassis:
            page.wait_for_selector(".log-table >> text=created user alice", timeout=10000)
            assert page.locator(".log-table >> text=no such share").count() == 1
            page.locator(".log-table button:has-text('Details')").first.click()
            page.wait_for_selector("pre.change-log:has-text('By: tester')", timeout=5000)
            page.keyboard.press("Escape")
        if name == "users":
            page.wait_for_selector("text=alice", timeout=10000)
        if name == "shares":
            page.wait_for_selector("text=Media", timeout=10000)
        bad = page.locator(".banner.bad").all_inner_texts()
        assert not bad, f"{name}: error banner {bad}"
        EXECUTED.extend(page.evaluate("window.execCommands"))


DIRECTORY = {
    "domain": "LAB",
    "users": [
        {"name": "Administrator", "fullname": "", "builtin": True, "enabled": True, "primaryGroup": "Domain Users",
         "groups": ["Domain Admins", "Domain Users"]},
        {"name": "ada", "fullname": "Ada Lab", "builtin": False, "enabled": True, "primaryGroup": "Domain Users",
         "groups": ["Domain Users", "Media Team"]},
    ],
    "groups": [
        {"name": "Domain Admins", "builtin": True, "description": "", "members": ["Administrator"], "primaryOf": []},
        {"name": "Domain Users", "builtin": True, "description": "", "members": ["Administrator", "ada"], "primaryOf": ["Administrator", "ada"]},
        {"name": "Media Team", "builtin": False, "description": "Media library", "members": ["ada"], "primaryOf": []},
    ],
}


def run_domain(page, base):
    """A domain controller: domain accounts sit beside local ones and behave like them."""
    calls, records = [], []

    def collect():
        page.wait_for_timeout(300)  # change records are written after the change
        calls.extend(page.evaluate("window.directoryCalls || []"))
        records.extend(page.evaluate("window.records || []"))
    files = dict(FILES)
    page.add_init_script(f"window.stubFiles = {json.dumps(files)};\nwindow.stubDC = true;\n"
                         f"window.stubDirectory = {json.dumps(DIRECTORY)};\n" + SERVER)
    page.goto(f"{base}?load=dc#/users")
    page.wait_for_selector("text=LAB\\ada", timeout=10000)
    shots(page, "users-domain")
    row = page.locator("tr", has_text="LAB\\ada")
    assert row.locator("text=Media Team").count() == 1 and row.locator("text=Ada Lab").count() == 1
    assert row.locator("button").all_inner_texts() == ["Edit", "Password", "Delete"], row.locator("button").all_inner_texts()
    admin = page.locator("tr", has_text="LAB\\Administrator")
    assert admin.locator("button").all_inner_texts() == ["Edit", "Password"] and admin.locator("input[type=checkbox]").is_disabled()
    # Users count in the sidebar includes domain accounts (2 local + 2 domain).
    assert page.locator(".sidebar a.active .count").inner_text() == "4", page.locator(".sidebar a.active .count").inner_text()
    row.locator("button:text-is('Edit')").click()
    page.wait_for_selector(".modal >> text=Allow sign-in to the domain", timeout=5000)
    page.locator(".modal label.check", has_text="Allow sign-in").locator("input").uncheck()
    page.click(".modal button:text-is('Save')")
    page.wait_for_selector(".modal", state="detached", timeout=5000)
    row.locator("button:text-is('Delete')").click()
    page.click(".modal button:text-is('Delete')")
    page.wait_for_selector(".modal", state="detached", timeout=5000)
    collect()
    page.goto(f"{base}?load=dc2#/groups")
    page.wait_for_selector("text=LAB\\Media Team", timeout=10000)
    shots(page, "groups-domain")
    team = page.locator("tr", has_text="LAB\\Media Team")
    assert team.locator("button").all_inner_texts() == ["Members", "Delete"]
    assert page.locator("tr", has_text="LAB\\Domain Admins").locator("button").all_inner_texts() == ["Members"]
    team.locator("button:text-is('Members')").click()
    page.locator(".modal label.check", has_text="Administrator").locator("input").check()
    page.click(".modal button:text-is('Save')")
    page.wait_for_selector(".modal", state="detached", timeout=5000)
    collect()
    page.goto(f"{base}?load=dc3#/settings")
    page.wait_for_selector(".panel-title:has-text('Active Directory') >> text=Domain controller", timeout=10000)
    shots(page, "settings-domain")
    page.goto(f"{base}?load=dc4#/overview")
    page.wait_for_selector("text=Domain controller · no replication peers reported", timeout=10000)
    update = next(c for c in calls if c["action"] == "update-user")
    assert update["name"] == "ada" and update["enabled"] is False and update["groups"] == ["Media Team"], update
    assert {"action": "delete-user", "name": "ada"} in calls, calls
    members = next(c for c in calls if c["action"] == "set-members")
    assert members["name"] == "Media Team" and sorted(members["members"]) == ["Administrator", "ada"], members
    for title in ("changed domain user ada", "deleted domain user ada", "changed the members of domain group Media Team"):
        assert title in records, (title, records)
    assert not page.locator(".banner.bad").all_inner_texts()


EXECUTED = []
with tempfile.TemporaryDirectory() as folder:
    web = Path(folder)
    (web / "base1").mkdir()
    (web / "base1/cockpit.js").write_text((repo / "tests/ui/cockpit-stub.js").read_text())
    (web / "storage-console").symlink_to(repo / "src")
    (web / "favicon.ico").write_bytes(b"")  # the browser asks for one; Cockpit normally supplies it

    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def end_headers(self):
            # Cockpit's policy: styles and scripts only from files, never added inline (eval is allowed only for the test's own checks).
            self.send_header("Content-Security-Policy", "default-src 'self'; script-src 'self' 'unsafe-eval'; connect-src 'self' ws: wss:; form-action 'self'; base-uri 'self'; object-src 'none'; font-src 'self' data:; img-src 'self' data:")
            super().end_headers()
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(web)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}/storage-console/index.html"
    with sync_playwright() as p:
        browser = (p.webkit.launch() if os.environ.get("UI_BROWSER") == "webkit" else p.chromium.launch(channel="chrome", args=["--no-sandbox"]))
        errors = []
        for chassis in (False, True):
            page = browser.new_page(viewport={"width": 1280, "height": 900})
            page.on("pageerror", lambda e: errors.append(f"{e}"))
            page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
            run(page, base, chassis)
            page.close()
        page = browser.new_page(viewport={"width": 1280, "height": 900})
        page.on("pageerror", lambda e: errors.append(f"{e}"))
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        run_domain(page, base)
        page.close()
        locked = browser.new_page(viewport={"width": 1280, "height": 900})
        locked.add_init_script("window.limitedAccess = true;")
        locked.goto(f"{base}?load=locked#/users")
        locked.wait_for_selector("h1:text-is('Administrative access needed')", timeout=10000)
        assert locked.locator(".sidebar").count() == 0
        locked.close()
        browser.close()
    server.shutdown()
    assert not errors, "\n".join(errors)
# Every command the pages ran with administrative access went through the helper, and its allowlist accepts it.
import importlib.machinery
import sys
sys.dont_write_bytecode = True  # no __pycache__ beside the plugin files, which are packaged as they are
helper = importlib.machinery.SourceFileLoader("storage_console_helper", str(repo / "src/cockpit-storage-console-runner")).load_module()
helper.shutil.which = lambda program, path=None: "/usr/bin/" + program
assert len(EXECUTED) > 10, EXECUTED
for argv in EXECUTED:
    helper.check_argv(argv)
print("All ten pages rendered without script errors; Logs shows change records; the Overview's version check and update work; the chassis illustration is hidden without a chassis file and drawn with one; on a domain controller, domain users and groups have the same columns, actions and change records as local ones.")
