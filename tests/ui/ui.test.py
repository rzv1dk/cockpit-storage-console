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
        if (a1 === "version") return JSON.stringify({version: window.stubHelperVersion || 16});
        if (a1 === "role") return JSON.stringify({role: window.stubDC ? "active directory domain controller" : "standalone server"});
        if (a1 === "directory-setup") {
            const action = JSON.parse(input).action;
            if (action === "status") return JSON.stringify(window.stubDC ? {installed: true, role: "active directory domain controller", hostname: "nas"}
                : {installed: false, role: "standalone server", hostname: "nas"});
            if (action === "health") return JSON.stringify(window.stubDC ? {configured: true, role: "active directory domain controller", realm: "LAB.EXAMPLE.TEST", running: true, partitions: 0, peers: 0, failures: 0, pending: 0}
                : {configured: false});
            if (action === "checks") return JSON.stringify({checks: [
                {id: "service", label: "Domain controller service", state: "ok", detail: "samba-ad-dc is running"},
                {id: "sysvol", label: "SYSVOL permissions", state: "warn", detail: "Wrong permissions on policy files"},
                {id: "certificate", label: "LDAPS certificate", state: "warn", detail: "Expires 4 Jan 2027 (14 days)"}]});
            throw new Error(`Unexpected directory setup action: ${action}`);
        }
        if (["directory-dns", "directory-gpo", "directory-dc"].includes(a1) && window.stubDC) {
            const request = JSON.parse(input);
            (window.directoryCalls = window.directoryCalls || []).push({command: a1, ...request});
            const answers = {
                "directory-dns": {zones: {zones: [{name: "lab.example.test", reverse: false}, {name: "_msdcs.lab.example.test", reverse: false}], realm: "lab.example.test"},
                    records: {names: [{name: "@", children: 0, records: [{type: "A", data: "192.0.2.13", ttl: 900}]},
                                      {name: "nas", children: 0, records: [{type: "A", data: "192.0.2.20", ttl: 900}]}]}},
                "directory-gpo": {list: {policies: [
                    {guid: "{31B2F340-016D-11D2-945F-00C04FB984F9}", name: "Default Domain Policy", builtin: true, links: [{container: "DC=lab,DC=example,DC=test", label: "Whole domain"}], drives: []},
                    {guid: "{11111111-2222-3333-4444-555555555555}", name: "Office drives", builtin: false, links: [{container: "OU=Staff,DC=lab,DC=example,DC=test", label: "Staff"}],
                     drives: [{letter: "S:", path: "\\\\nas\\Shared", label: "Shared"}]}]}},
                "directory-dc": {"sync-status": {self: "NAS", roles: {pdc: "DC2", schema: "NAS"}, missingAliases: ["DC2"], sysvol: {missing: [], extra: []},
                        controllers: [{name: "NAS", dns: "nas.lab.example.test", site: "Default-First-Site-Name", self: true},
                                      {name: "DC2", dns: "dc2.lab.example.test", site: "Default-First-Site-Name", self: false}],
                        peers: [{name: "DC2", dns: "dc2.lab.example.test", address: "", resolves: false, offset: null}],
                        partitions: 1, failures: 1, pending: 0,
                        neighbors: [{peer: "DC2", partition: "DC=lab,DC=example,DC=test", lastSuccess: "", failures: 3, message: "WERR_FILE_NOT_FOUND",
                                     hint: "This controller can't find the other one in DNS."}], outbound: []},
                    backups: {backups: [{name: "samba-backup-lab.example.test-2026-12-20.tar.bz2", size: 1708465, at: 1797800000}], settings: {}},
                    "renew-cert": {ok: true, before: 1798934400, expires: 1858338737, kept: "/var/lib/samba/private/tls.storage-console-x"}},
            };
            return JSON.stringify(answers[a1][request.action] || {ok: true});
        }
        if (a1 === "directory" && window.stubDC) {
            const request = JSON.parse(input);
            (window.directoryCalls = window.directoryCalls || []).push(request);
            if (request.action === "password-policy") return JSON.stringify({complexity: "on", historyLength: 24, minLength: 7, minAge: 1, maxAge: 42, lockoutDuration: 30, lockoutThreshold: 0, lockoutReset: 30});
            if (request.action === "list") return JSON.stringify(window.stubDirectory);
            if (request.action === "profile") return JSON.stringify({givenName: "Ada", sn: "Lab", displayName: "Ada Lab", mail: "", description: ""});
            return JSON.stringify({ok: true});
        }
        if (a1 === "quota-status") return JSON.stringify({mode: "host", folder: "/srv/host-quota", host: "pve", error: "",
            folders: Object.fromEntries(JSON.parse(input).paths.map((p, i) => [p, i ? {reason: "This folder isn't its own ZFS dataset, so it can't have a quota."}
                : {dataset: "tank/shares/one", quota: 2 * 1024 ** 4, used: 1024 ** 3, available: 1024 ** 4}]))});
        if (a1 === "quota-set") { (window.quotasSet = window.quotasSet || []).push(JSON.parse(input)); return JSON.stringify({}); }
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
        if (a1 === "write-setting") { (window.settingsWritten = window.settingsWritten || []).push([a2, input]); return JSON.stringify({saved: a2}); }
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
    if (cmd === "findmnt" && argv.includes("-rn")) return "/srv/data1 zfs tank/data1 4000000000000 2500000000000\n/srv/data2 zfs tank/data2 2000000000000 500000000000\n/srv/backup\\x20disk ext4 /dev/sdc1 1000000000000 900000000000\n/proc proc proc 0 0\n";
    if (cmd === "findmnt") return "zfs\n";
    if (cmd === "realpath") return argv.at(-1) + "\n";
    if (cmd === "ls" && a2 === "/sys/class/net") return "lo\neth0\n";
    if (cmd === "ip" && a1 === "-j") return JSON.stringify([{ ifname: "lo" },
        { ifname: "eth0", addr_info: [{ family: "inet", local: "192.0.2.13", prefixlen: 24 }] }]);
    // On a domain controller, testparm as the signed-in account fails (as it does on some real ones): the page must
    // ask the root helper instead.
    if (cmd === "testparm") return window.stubDC ? { fail: "Can't load /etc/samba/smb.conf - run testparm to debug it", status: 1 } : "";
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
        if name == "settings" and not chassis:
            row = page.locator("tr", has_text="/srv/data2")
            row.locator("text=Mounted (zfs)").wait_for(timeout=10000)
            assert row.locator("text=tank/data2").count() == 1, row.inner_text()
            page.click("button:has-text('Add data mount')")
            page.wait_for_selector(".modal select", timeout=5000)
            options = page.locator(".modal select").first.inner_text()
            assert "/srv/backup disk — ext4" in options and "/proc" not in options and "/srv/data1" not in options, options
            page.click(".modal button:text-is('Add')")
            page.wait_for_selector(".modal", state="detached", timeout=5000)
            written = page.evaluate("window.settingsWritten")[-1]
            assert written[0] == "data-mounts" and "/srv/backup disk | ext4" in written[1] and "/srv/data2 | zfs" in written[1], written
        if name == "shares":
            page.wait_for_selector("text=Media", timeout=10000)
            # The folder's ZFS quota shows in the list and is changed from its Edit dialog.
            page.wait_for_selector(".tags >> text=Quota 2.0 TB", timeout=10000)
            shots(page, "shares", ".tags >> text=Quota 2.0 TB")
            page.click("tr:has-text('Media') >> button:has-text('Edit')")
            quota = page.locator(".modal label.lbl:text-is('Quota') + .ctl input")
            assert quota.input_value() == "2T"
            if os.environ.get("UI_SHOTS"):
                page.screenshot(path=os.environ["UI_SHOTS"] + "/storage-quota-dialog.png")
            quota.fill("3 TiB")
            page.click(".modal-foot >> button:has-text('Save')")
            page.wait_for_selector(".modal", state="detached", timeout=10000)
            assert page.evaluate("window.quotasSet") == [{"path": "/srv/data2/Media", "bytes": 3 * 1024 ** 4}]
        bad = page.locator(".banner.bad").all_inner_texts()
        assert not bad, f"{name}: error banner {bad}"
        EXECUTED.extend(page.evaluate("window.execCommands"))


DIRECTORY = {
    "domain": "LAB", "realm": "LAB.EXAMPLE.TEST", "base": "DC=lab,DC=example,DC=test",
    "settings": {"unixIds": True, "idStart": 10000, "homeBase": "/srv/data1/homes", "homeShare": "homes", "homeDrive": "H:", "autoHome": False,
                 "backupFolder": "/srv/data1/ad-backups", "backupKeep": 14, "backupSchedule": "daily", "backupTime": "02:30", "backupWeekday": 0, "alerts": False},
    "ous": [{"dn": "OU=Domain Controllers,DC=lab,DC=example,DC=test", "name": "Domain Controllers", "label": "Domain Controllers", "description": "",
             "ou": "DC=lab,DC=example,DC=test", "ouLabel": ""},
            {"dn": "OU=Staff,DC=lab,DC=example,DC=test", "name": "Staff", "label": "Staff", "description": "People", "ou": "DC=lab,DC=example,DC=test", "ouLabel": ""}],
    "computers": [{"name": "NAS", "account": "NAS$", "dns": "nas.lab.example.test", "os": "Samba", "enabled": True, "controller": True, "lastLogon": 1797800000,
                   "builtin": True, "ou": "OU=Domain Controllers,DC=lab,DC=example,DC=test", "ouLabel": "Domain Controllers"},
                  {"name": "FRONTDESK", "account": "FRONTDESK$", "dns": "frontdesk.lab.example.test", "os": "Windows 11 Pro", "enabled": True, "controller": False,
                   "lastLogon": 1797800000, "builtin": False, "ou": "OU=Staff,DC=lab,DC=example,DC=test", "ouLabel": "Staff"}],
    "users": [
        {"name": "Administrator", "fullname": "", "builtin": True, "enabled": True, "locked": False, "primaryGroup": "Domain Users",
         "groups": ["Domain Admins", "Domain Users"], "ou": "CN=Users,DC=lab,DC=example,DC=test", "ouLabel": "Users", "uid": "", "gid": "",
         "lastLogon": 1797800000, "passwordSet": 1797000000, "passwordExpires": None, "expires": None},
        {"name": "ada", "fullname": "Ada Lab", "builtin": False, "enabled": True, "locked": True, "primaryGroup": "Domain Users",
         "groups": ["Domain Users", "Media Team"], "ou": "OU=Staff,DC=lab,DC=example,DC=test", "ouLabel": "Staff", "uid": "10001", "gid": "10000",
         "shell": "/bin/bash", "unixHome": "/srv/data1/homes/ada", "lastLogon": None, "passwordSet": 1797000000, "passwordExpires": 1800000000, "expires": None,
         "homeDirectory": "", "homeDrive": ""},
    ],
    "groups": [
        {"name": "Domain Admins", "builtin": True, "description": "", "members": ["Administrator"], "primaryOf": [], "scope": "Global", "security": True, "ou": "CN=Users,DC=lab,DC=example,DC=test", "ouLabel": "Users", "memberGroups": []},
        {"name": "Domain Users", "builtin": True, "description": "", "members": ["Administrator", "ada"], "primaryOf": ["Administrator", "ada"], "scope": "Global", "security": True, "ou": "CN=Users,DC=lab,DC=example,DC=test", "ouLabel": "Users", "memberGroups": []},
        {"name": "Media Team", "builtin": False, "description": "Media library", "members": ["ada"], "primaryOf": [], "scope": "Universal", "security": True, "ou": "OU=Staff,DC=lab,DC=example,DC=test", "ouLabel": "Staff", "memberGroups": []},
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
    page.click(".modal .tabs button:text-is('Account')")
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
    # The Active Directory section: every page opens, and an action on each is recorded.
    assert page.locator(".sidebar .sec:text-is('Active Directory')").count() == 1
    page.goto(f"{base}?load=dc5#/domain")
    page.wait_for_selector("text=Fix SYSVOL permissions", timeout=10000)
    page.wait_for_selector("text=Doesn't resolve", timeout=10000)
    page.wait_for_selector("text=replication DNS alias of DC2 is missing", timeout=10000)
    page.wait_for_selector("text=Copy SYSVOL from DC2", timeout=10000)
    page.click("button:text-is('Re-register DNS records')")
    page.wait_for_timeout(300)
    page.locator("tr", has_text="dc2.lab.example.test").locator("button:text-is('Replicate now')").click()
    page.wait_for_timeout(300)
    # Move the PDC emulator role from DC2 to this server; the administrator's password goes to the helper only.
    page.click("button:text-is('Move roles…')")
    pdc = page.locator(".modal tr", has_text="PDC emulator")
    assert pdc.locator("td").nth(1).inner_text() == "DC2"
    pdc.locator("select").select_option("NAS")
    page.fill(".modal input[type=password]", "Admin-Secret-1")
    page.click(".modal button:text-is('Move')")
    page.wait_for_selector(".modal", state="detached", timeout=5000)
    page.wait_for_selector("text=samba-backup-lab.example.test-2026-12-20.tar.bz2", timeout=10000)
    shots(page, "domain")
    page.click("button:text-is('Renew certificate…')")
    page.wait_for_selector(".modal >> text=Expires 4 Jan 2027 (14 days)", timeout=5000)
    page.click(".modal button:text-is('Renew')")
    page.wait_for_selector(".modal", state="detached", timeout=5000)
    page.wait_for_selector(".ck-toast >> text=New certificate, valid until", timeout=5000)
    page.click("button:text-is('Back up now')")
    page.wait_for_timeout(300)
    collect()
    page.goto(f"{base}?load=dc6#/ous")
    page.wait_for_selector("td >> text=Staff", timeout=10000)
    shots(page, "ous")
    page.click("button:has-text('Create organisational unit')")
    page.fill(".modal input[type=text]", "Sales")
    page.click(".modal button:text-is('Create')")
    page.wait_for_selector(".modal", state="detached", timeout=5000)
    collect()
    page.goto(f"{base}?load=dc7#/computers")
    page.wait_for_selector("text=FRONTDESK", timeout=10000)
    shots(page, "computers")
    assert page.locator("tr", has_text="FRONTDESK").locator("button").all_inner_texts() == ["Edit", "Reset", "Delete"]
    assert page.locator("tr", has_text="nas.lab.example.test").locator("button").count() == 0
    page.goto(f"{base}?load=dc8#/dns")
    page.wait_for_selector("td >> text=192.0.2.20", timeout=10000)
    shots(page, "dns")
    page.click("button:has-text('Add record')")
    page.locator(".modal input[type=text]").first.fill("printer")
    page.locator(".modal input[type=text]").nth(1).fill("192.0.2.40")
    page.click(".modal button:text-is('Add')")
    page.wait_for_selector(".modal", state="detached", timeout=5000)
    collect()
    page.goto(f"{base}?load=dc9#/policies")
    page.wait_for_selector("text=Office drives", timeout=10000)
    page.wait_for_selector("text=Lock out after", timeout=10000)
    shots(page, "policies")
    page.locator("tr", has_text="Office drives").locator("button:text-is('Edit')").click()
    page.click(".modal .tabs button:text-is('Drive maps')")
    page.locator(".modal input[placeholder]").first.fill("\\\\nas\\Media")
    page.click(".modal button:text-is('Add drive')")
    page.wait_for_timeout(300)
    page.keyboard.press("Escape")
    collect()
    page.goto(f"{base}?load=dc10#/users")
    page.wait_for_selector("text=Locked out", timeout=10000)
    page.locator("tr", has_text="LAB\\ada").locator("button:text-is('Edit')").click()
    page.click(".modal .tabs button:text-is('Account')")
    page.click(".modal button:text-is('Unlock')")
    page.wait_for_timeout(300)
    page.keyboard.press("Escape")
    collect()
    update = next(c for c in calls if c["action"] == "update-user")
    assert update["name"] == "ada" and update["enabled"] is False and update["groups"] == ["Media Team"], update
    assert {"action": "delete-user", "name": "ada"} in calls, calls
    members = next(c for c in calls if c["action"] == "set-members")
    assert members["name"] == "Media Team" and sorted(members["members"]) == ["Administrator", "ada"], members
    for command, action in (("directory-dc", "backup"), ("directory-dns", "add-record"), ("directory-gpo", "add-drive"),
                            ("directory-dc", "dns-register"), ("directory-dc", "replicate"), ("directory-dc", "fsmo-move"),
                            ("directory-dc", "renew-cert")):
        assert any(c.get("command") == command and c["action"] == action for c in calls), (command, action, calls)
    assert any(c["action"] == "create-ou" and c["name"] == "Sales" for c in calls), calls
    assert any(c["action"] == "unlock" and c["name"] == "ada" for c in calls), calls
    move = next(c for c in calls if c["action"] == "fsmo-move")
    assert move["target"] == "NAS" and move["roles"] == ["pdc"] and move["adminPassword"] == "Admin-Secret-1", move
    assert not any("Admin-Secret-1" in r for r in records), "the password reached a change record"
    for title in ("changed domain user ada", "deleted domain user ada", "changed the members of domain group Media Team",
                  "backed up the Active Directory domain", "created organisational unit Sales", "added DNS record printer A in lab.example.test",
                  "added a drive map to group policy Office drives", "unlocked domain user ada",
                  "re-registered this controller's DNS records", "replicated now from DC2", "moved pdc to NAS",
                  "renewed the domain controller's LDAPS certificate"):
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
        # After an update, a page still open from before meets a newer helper: it keeps working and asks for a reload.
        stale = browser.new_page(viewport={"width": 1280, "height": 900})
        stale.on("pageerror", lambda e: errors.append(f"{e}"))
        stale.add_init_script(f"window.stubFiles = {json.dumps(dict(FILES))};\nwindow.stubDC = true;\nwindow.stubHelperVersion = 99;\n"
                              f"window.stubDirectory = {json.dumps(DIRECTORY)};\n" + SERVER)
        stale.goto(f"{base}?load=stale#/users")
        stale.wait_for_selector("text=LAB\\ada", timeout=10000)
        stale.wait_for_selector(".ck-toast >> text=Storage Console was updated", timeout=10000)
        assert stale.locator(".banner.bad").count() == 0, stale.locator(".banner.bad").all_inner_texts()
        stale.close()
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
