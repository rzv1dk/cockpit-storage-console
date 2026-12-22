#!/usr/bin/python3
"""The root helper's Active Directory commands against a real Samba domain controller.

This creates, changes and deletes accounts in the local domain, so it only runs on a throwaway server where the
environment says so: STORAGE_CONSOLE_AD_TEST=1, as root, on a provisioned Samba AD DC (CI provisions one first).
Account names start with sctest so a rerun starts clean."""
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

sys.dont_write_bytecode = True
runner = Path(__file__).resolve().parents[1] / "src/cockpit-storage-console-runner"
if os.environ.get("STORAGE_CONSOLE_AD_TEST") != "1" or os.geteuid():
    print("Skipped: set STORAGE_CONSOLE_AD_TEST=1 and run as root on a throwaway Samba AD DC.")
    sys.exit(0)

PASSWORD = "Sc-Test-Passw0rd!"


def helper(command, request):
    done = subprocess.run([sys.executable, str(runner), command], input=json.dumps(request),
                          capture_output=True, text=True, timeout=120)
    assert PASSWORD not in done.stdout + done.stderr, "a password was echoed"
    return done.returncode, json.loads(done.stdout) if done.returncode == 0 else done.stderr.strip()


def ok(request):
    rc, out = helper("directory", request)
    assert rc == 0, f"{request['action']}: {out}"
    return out


def refused(request, text):
    rc, out = helper("directory", request)
    assert rc == 1 and text in out, f"{request['action']} should fail with {text!r}: {rc} {out}"


def listing():
    data = ok({"action": "list"})
    return {u["name"]: u for u in data["users"]}, {g["name"]: g for g in data["groups"]}, data


def call(command, request):
    rc, out = helper(command, request)
    assert rc == 0, f"{command} {request.get('action')}: {out}"
    return out


def call_refused(command, request, text):
    rc, out = helper(command, request)
    assert rc == 1 and text in out, f"{command} {request.get('action')} should fail with {text!r}: {rc} {out}"


# Clean up after an earlier run.
users, groups, data = listing()
for name in [n for n in users if n.startswith("sctest")]:
    ok({"action": "delete-user", "name": name})
for name in [n for n in groups if n.startswith("sctest")]:
    ok({"action": "delete-group", "name": name})
for computer in [c for c in data["computers"] if c["name"].lower().startswith("sctest")]:
    ok({"action": "delete-computer", "name": computer["name"]})
for ou in sorted([o for o in data["ous"] if "sctest" in o["dn"].lower()], key=lambda o: -len(o["dn"])):
    ok({"action": "delete-ou", "dn": ou["dn"]})
policies = call("directory-gpo", {"action": "list"})["policies"]
for policy in [p for p in policies if p["name"].startswith("sctest")]:
    call("directory-gpo", {"action": "delete", "guid": policy["guid"]})

status = helper("directory-setup", {"action": "status"})[1]
assert status["installed"] and status["role"] == "active directory domain controller", status
health = helper("directory-setup", {"action": "health"})[1]
assert health["configured"] and health["realm"], health
refused_setup = helper("directory-setup", {"action": "provision", "confirm": True})
assert refused_setup[0] == 1 and "already has a domain role" in refused_setup[1], refused_setup

# List: one search, with memberships, built-in accounts marked, and fast even with every built-in group.
started = time.monotonic()
users, groups, data = listing()
assert time.monotonic() - started < 10, "list is slow"
assert data["domain"] and users["Administrator"]["builtin"] and groups["Domain Admins"]["builtin"]
assert "Administrator" in groups["Domain Admins"]["members"] and "Domain Users" in users["Administrator"]["groups"]
assert users["Administrator"]["primaryGroup"] == "Domain Users"

# Groups and users.
ok({"action": "create-group", "name": "sctest Media"})
ok({"action": "create-group", "name": "sctest-family"})
refused({"action": "create-group", "name": "sctest Media"}, "already exists")
refused({"action": "create-group", "name": "-sctest"}, "valid Active Directory")
ok({"action": "create-user", "name": "sctest-alice", "password": PASSWORD, "displayName": "Alice Test",
    "groups": ["sctest Media"], "mustChange": True})
refused({"action": "create-user", "name": "sctest-alice", "password": PASSWORD}, "already exists")
refused({"action": "create-user", "name": "sctest-bad", "password": PASSWORD, "groups": ["sctest none"]}, "not found")
users, groups, _ = listing()
assert "sctest-bad" not in users
alice = users["sctest-alice"]
assert alice["fullname"] == "Alice Test" and alice["enabled"] and not alice["builtin"], alice
assert set(alice["groups"]) == {"Domain Users", "sctest Media"}, alice

# Import: disabled and without a password, with its groups.
ok({"action": "import-user", "name": "sctest-bob", "groups": ["sctest-family"]})
users, groups, _ = listing()
assert not users["sctest-bob"]["enabled"] and groups["sctest-family"]["members"] == ["sctest-bob"]

# Profile and update-user: fields, groups (primary group kept) and sign-in.
assert ok({"action": "profile", "name": "sctest-alice"})["displayName"] == "Alice Test"
ok({"action": "update-user", "name": "sctest-alice", "givenName": "Alice", "sn": "Test", "displayName": "Alice T",
    "mail": "alice@example.test", "description": "", "groups": ["sctest-family"], "enabled": False})
users, groups, _ = listing()
alice = users["sctest-alice"]
assert alice["fullname"] == "Alice T" and not alice["enabled"], alice
assert set(alice["groups"]) == {"Domain Users", "sctest-family"}, alice
refused({"action": "update-user", "name": "sctest-alice", "givenName": "line\nbreak"}, "single-line")
ok({"action": "enable", "name": "sctest-alice"})
ok({"action": "password", "name": "sctest-alice", "password": PASSWORD})
refused({"action": "password", "name": "sctest-alice", "password": "a\nb"}, "line breaks")
refused({"action": "disable", "name": "Administrator"}, "built-in")
refused({"action": "update-user", "name": "Administrator", "enabled": False}, "built-in")

# Group members: set exactly, primary-group members stay.
out = ok({"action": "set-members", "name": "sctest Media", "members": ["sctest-alice", "sctest-bob"]})
assert out["added"] == ["sctest-alice", "sctest-bob"] and out["removed"] == [], out
out = ok({"action": "set-members", "name": "sctest Media", "members": ["sctest-bob"]})
assert out["removed"] == ["sctest-alice"], out
assert ok({"action": "members", "name": "sctest Media"})["members"] == ["sctest-bob"]
users, groups, _ = listing()
ok({"action": "set-members", "name": "Domain Users", "members": groups["Domain Users"]["members"]})
assert "sctest-alice" in listing()[1]["Domain Users"]["members"]

# CSV export matches the list.
csv_users = {u["username"]: u["groups"] for u in ok({"action": "csv-users"})["users"]}
assert set(csv_users["sctest-bob"]) == {"Domain Users", "sctest-family", "sctest Media"}, csv_users["sctest-bob"]

# Deleting: built-in accounts and groups are refused.
refused({"action": "delete-user", "name": "Administrator"}, "built-in")
refused({"action": "delete-group", "name": "Domain Admins"}, "built-in")
refused({"action": "delete-user", "name": "sctest-nobody"}, "not found")
for name in ("sctest-alice", "sctest-bob"):
    ok({"action": "delete-user", "name": name})
for name in ("sctest Media", "sctest-family"):
    ok({"action": "delete-group", "name": name})
users, groups, _ = listing()
assert not [n for n in [*users, *groups] if n.startswith("sctest")]
refused({"action": "nothing"}, "Unknown")

# ---- Organisational units, moves, expiry, Unix IDs, unlock, nested groups, scope ----
base = data["base"]
ok({"action": "create-ou", "name": "sctest Staff", "description": "People"})
staff = f"OU=sctest Staff,{base}"
ok({"action": "create-ou", "name": "Sales", "parent": staff})
refused({"action": "create-ou", "name": "Sales", "parent": staff}, "already exists")
refused({"action": "create-ou", "name": "a,b"}, "without commas")
sales = f"OU=Sales,{staff}"
ok({"action": "create-user", "name": "sctest-carol", "password": PASSWORD, "ou": sales, "expires": "2099-12-31",
    "unix": {"shell": "/bin/bash"}})
users, groups, data = listing()
carol = users["sctest-carol"]
assert carol["ou"] == sales and carol["ouLabel"] == "sctest Staff/Sales", carol
assert carol["expires"] and carol["uid"] and carol["gid"] and carol["shell"] == "/bin/bash", carol
assert groups["Domain Users"]["gid"], "primary group got a gid"
refused({"action": "create-user", "name": "sctest-x", "password": PASSWORD, "ou": "OU=Nope," + base}, "existing organisational unit")
refused({"action": "delete-ou", "dn": sales}, "empty")
ok({"action": "update-user", "name": "sctest-carol", "expires": "", "ou": staff})
carol = listing()[0]["sctest-carol"]
assert carol["expires"] is None and carol["ou"] == staff, carol
refused({"action": "update-user", "name": "sctest-carol", "unix": {"uid": "5"}}, "unused Unix UID")
ok({"action": "update-ou", "dn": sales, "name": "Sales Team", "description": "Sellers"})
sales = f"OU=Sales Team,{staff}"
assert any(o["dn"] == sales and o["description"] == "Sellers" for o in listing()[2]["ous"])
refused({"action": "update-ou", "dn": staff, "parent": sales}, "inside itself")

ok({"action": "create-group", "name": "sctest Uni", "scope": "Universal", "security": False, "ou": staff, "description": "List"})
ok({"action": "create-group", "name": "sctest Inner"})
ok({"action": "set-members", "name": "sctest Uni", "members": ["sctest Inner", "sctest-carol"]})
refused({"action": "set-members", "name": "sctest Uni", "members": ["sctest Uni"]}, "member of itself")
users, groups, _ = listing()
assert groups["sctest Uni"]["scope"] == "Universal" and not groups["sctest Uni"]["security"] and groups["sctest Uni"]["ou"] == staff
assert groups["sctest Uni"]["memberGroups"] == ["sctest Inner"], groups["sctest Uni"]
ok({"action": "update-group", "name": "sctest Uni", "description": "Changed", "ou": f"CN=Users,{base}"})
assert listing()[1]["sctest Uni"]["description"] == "Changed"

# Lockout: three wrong passwords with a threshold of 3, then unlock.
policy = ok({"action": "password-policy"})
ok({"action": "password-policy", "policy": {"lockoutThreshold": 3, "lockoutDuration": 30, "lockoutReset": 30}})
assert ok({"action": "password-policy"})["lockoutThreshold"] == 3
refused({"action": "password-policy", "policy": {"minLength": -1}}, "whole number")
refused({"action": "password-policy", "policy": {"bogus": 1}}, "Unknown password")
running = subprocess.run(["pgrep", "-x", "samba"], capture_output=True).returncode == 0
if running:
    for _ in range(4):
        subprocess.run(["smbclient", "-L", "//127.0.0.1", "-U", "sctest-carol%wrong-password"], capture_output=True, timeout=30)
    assert listing()[0]["sctest-carol"]["locked"], "carol should be locked out"
    ok({"action": "unlock", "name": "sctest-carol"})
    assert not listing()[0]["sctest-carol"]["locked"]
ok({"action": "password-policy", "policy": {k: v for k, v in policy.items() if k != "complexity"} | {"complexity": policy["complexity"]}})

# Computers.
ok({"action": "create-computer", "name": "sctest-pc1", "ou": staff, "description": "Front desk"})
refused({"action": "create-computer", "name": "sctest-pc1"}, "already exists")
refused({"action": "create-computer", "name": "bad_name!"}, "15 letters")
ok({"action": "disable-computer", "name": "sctest-pc1"})
pc = next(c for c in listing()[2]["computers"] if c["name"] == "SCTEST-PC1" or c["name"].lower() == "sctest-pc1")
assert not pc["enabled"] and pc["ou"] == staff, pc
ok({"action": "enable-computer", "name": "sctest-pc1"})
ok({"action": "reset-computer", "name": "sctest-pc1"})
controller = next(c for c in listing()[2]["computers"] if c["controller"])
refused({"action": "delete-computer", "name": controller["name"]}, "domain controller")
ok({"action": "move", "name": "sctest-pc1", "ou": f"CN=Computers,{base}"})
ok({"action": "delete-computer", "name": "sctest-pc1"})
assert ok({"action": "assign-unix-ids"})["changed"] >= 0

# Group Policy: create, link, drive maps, backup, delete.
gpo = call("directory-gpo", {"action": "create", "name": "sctest Drives"})["guid"]
call("directory-gpo", {"action": "link", "guid": gpo, "container": staff, "enforced": True})
call("directory-gpo", {"action": "add-drive", "guid": gpo, "letter": "S:", "path": "\\\\nas\\Shared", "label": "Shared"})
call("directory-gpo", {"action": "add-drive", "guid": gpo, "letter": "M:", "path": "\\\\nas\\Media", "label": "Media"})
call_refused("directory-gpo", {"action": "add-drive", "guid": gpo, "letter": "C:", "path": "\\\\nas\\x"}, "D: to Z:")
call_refused("directory-gpo", {"action": "add-drive", "guid": gpo, "letter": "T:", "path": "nas/x"}, "\\\\server")
policy = next(p for p in call("directory-gpo", {"action": "list"})["policies"] if p["guid"] == gpo)
assert [d["letter"] for d in policy["drives"]] == ["M:", "S:"] and policy["links"][0]["enforced"], policy
call("directory-gpo", {"action": "remove-drive", "guid": gpo, "letter": "M:"})
call("directory-gpo", {"action": "rename", "guid": gpo, "name": "sctest Drives 2"})
call("directory-gpo", {"action": "unlink", "guid": gpo, "container": staff})
policy = next(p for p in call("directory-gpo", {"action": "list"})["policies"] if p["guid"] == gpo)
assert policy["name"] == "sctest Drives 2" and not policy["links"] and len(policy["drives"]) == 1, policy
default = next(p for p in call("directory-gpo", {"action": "list"})["policies"] if p["builtin"])
call_refused("directory-gpo", {"action": "delete", "guid": default["guid"]}, "can't be deleted")

# Settings, backups, home folders.
import tempfile
folder = tempfile.mkdtemp(prefix="sctest-")
saved = call("directory-dc", {"action": "settings", "settings": {"backupFolder": f"{folder}/backups", "homeBase": f"{folder}/homes",
                                                                  "backupKeep": 2}})
assert saved["backupFolder"].endswith("/backups")
call_refused("directory-dc", {"action": "settings", "settings": {"homeDrive": "HH"}}, "drive")
call_refused("directory-dc", {"action": "settings", "settings": {"bogus": 1}}, "Unknown")
call("directory-gpo", {"action": "backup", "guid": gpo})
call("directory-gpo", {"action": "delete", "guid": gpo})
assert not [p for p in call("directory-gpo", {"action": "list"})["policies"] if p["guid"] == gpo]
for _ in range(3):
    call("directory-dc", {"action": "backup"})
    time.sleep(1.1)
backups = call("directory-dc", {"action": "backups"})["backups"]
assert len(backups) == 2, backups
call("directory-dc", {"action": "delete-backup", "name": backups[-1]["name"]})
call_refused("directory-dc", {"action": "delete-backup", "name": "../etc/passwd"}, "Choose a backup")
call_refused("directory-dc", {"action": "restore", "name": backups[0]["name"], "confirm": "wrong"}, "Type the domain name")
# This controller knows itself by its name in the domain, whatever the server's hostname is (CI's differs).
own = subprocess.run(["testparm", "-s", "--parameter-name=netbios name"], capture_output=True, text=True).stdout.strip()
assert [c["name"].casefold() for c in call("directory-dc", {"action": "controllers"})["controllers"] if c["self"]] == [own.casefold()]
call_refused("directory-dc", {"action": "remove-domain", "confirm": "wrong"}, "Type the domain name")
call_refused("directory-dc", {"action": "demote", "adminPassword": PASSWORD}, "only controller")
if running:
    home = ok({"action": "make-home", "name": "sctest-carol"})["home"]
    assert os.path.isdir(home) and oct(os.stat(home).st_mode)[-3:] == "700", home
    call("directory-dc", {"action": "settings", "settings": {"homeShare": "homes"}})
    ok({"action": "make-home", "name": "sctest-carol"})
    assert listing()[0]["sctest-carol"]["homeDirectory"].casefold() == f"\\\\{own}\\homes\\sctest-carol".casefold()
call("directory-dc", {"action": "settings", "settings": {"backupFolder": "", "homeBase": "", "homeShare": ""}})

# DNS, controllers, checks (with the domain controller running).
if running:
    realm = call("directory-dns", {"action": "zones"})["realm"]
    call("directory-dns", {"action": "add-record", "zone": realm, "name": "sctest-nas", "type": "A", "data": "192.0.2.50"})
    call("directory-dns", {"action": "update-record", "zone": realm, "name": "sctest-nas", "type": "A", "data": "192.0.2.50", "newData": "192.0.2.51"})
    call("directory-dns", {"action": "add-record", "zone": realm, "name": "sctest-www", "type": "CNAME", "data": f"sctest-nas.{realm}"})
    names = {n["name"]: n for n in call("directory-dns", {"action": "records", "zone": realm})["names"]}
    assert names["sctest-nas"]["records"][0]["data"] == "192.0.2.51" and names["sctest-www"]["records"][0]["type"] == "CNAME", names
    call_refused("directory-dns", {"action": "add-record", "zone": realm, "name": "x", "type": "A", "data": "nope"}, "form shown")
    call("directory-dns", {"action": "delete-record", "zone": realm, "name": "sctest-www", "type": "CNAME", "data": f"sctest-nas.{realm}"})
    call("directory-dns", {"action": "delete-record", "zone": realm, "name": "sctest-nas", "type": "A", "data": "192.0.2.51"})
    call("directory-dns", {"action": "create-zone", "zone": "2.0.192.in-addr.arpa"})
    zones = call("directory-dns", {"action": "zones"})["zones"]
    assert any(z["name"] == "2.0.192.in-addr.arpa" and z["reverse"] for z in zones), zones
    call("directory-dns", {"action": "delete-zone", "zone": "2.0.192.in-addr.arpa"})
    call_refused("directory-dns", {"action": "delete-zone", "zone": realm}, "can't be deleted")
    dcs = call("directory-dc", {"action": "controllers"})
    assert dcs["controllers"][0]["self"], dcs
    assert call("directory-dc", {"action": "replicate"})["replicated"] == 0
    checks = {c["id"]: c for c in call("directory-setup", {"action": "checks"})["checks"]}
    assert {"service", "time", "database", "sysvol", "dns", "replication", "certificate", "lockouts"} <= set(checks), checks
    assert checks["database"]["state"] == "ok" and checks["dns"]["state"] == "ok", checks
# Moving roles: checked before anything is asked of Samba; moving to the controller that holds them moves nothing.
me = call("directory-dc", {"action": "controllers"})["controllers"][0]["name"]
call_refused("directory-dc", {"action": "fsmo-move", "target": "NOPE", "roles": ["pdc"], "adminPassword": PASSWORD}, "Choose the controller")
call_refused("directory-dc", {"action": "fsmo-move", "target": me, "roles": ["bogus"], "adminPassword": PASSWORD}, "Choose the roles")
call_refused("directory-dc", {"action": "fsmo-move", "target": me, "roles": ["pdc"]}, "password")
assert call("directory-dc", {"action": "fsmo-move", "target": me, "roles": ["pdc", "rid"], "adminPassword": PASSWORD})["moved"] == []
call_refused("directory-dc", {"action": "fsmo-seize", "holder": me, "confirm": me, "roles": ["pdc"]}, "Type the name")
# Renewing the LDAPS certificate: a new one from Samba, the old one kept aside.
if subprocess.run(["systemctl", "is-active", "samba-ad-dc"], capture_output=True).returncode == 0:
    renewed = call("directory-dc", {"action": "renew-cert"})
    assert renewed["expires"] and renewed["expires"] >= (renewed["before"] or 0) and os.path.isfile(f"{renewed['kept']}/cert.pem"), renewed
    shutil.rmtree(renewed["kept"])
call_refused("directory-setup", {"action": "join-member", "confirm": True}, "domain role")
call_refused("directory-setup", {"action": "leave", "adminPassword": PASSWORD}, "isn't a member")

for name in ("sctest Uni", "sctest Inner"):
    ok({"action": "delete-group", "name": name})
ok({"action": "delete-user", "name": "sctest-carol"})
ok({"action": "delete-ou", "dn": sales})
ok({"action": "delete-ou", "dn": staff})
print("Active Directory against a real Samba DC: list and CSV export in one search, create, import (disabled), profile, "
      "groups and sign-in, passwords never echoed, exact group members, built-in accounts protected, delete; organisational units, "
      "moves, expiry, Unix IDs, lockout and unlock, nested and universal groups, computers, password policy, Group Policy "
      "with links and drive maps, settings, backups, home folders, DNS records and zones, controllers and health checks.")
