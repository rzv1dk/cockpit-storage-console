#!/usr/bin/python3
"""The root helper's Active Directory commands against a real Samba domain controller.

This creates, changes and deletes accounts in the local domain, so it only runs on a throwaway server where the
environment says so: STORAGE_CONSOLE_AD_TEST=1, as root, on a provisioned Samba AD DC (CI provisions one first).
Account names start with sctest so a rerun starts clean."""
import json
import os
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


# Clean up after an earlier run.
users, groups, _ = listing()
for name in [n for n in users if n.startswith("sctest")]:
    ok({"action": "delete-user", "name": name})
for name in [n for n in groups if n.startswith("sctest")]:
    ok({"action": "delete-group", "name": name})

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
print("Active Directory against a real Samba DC: list and CSV export in one search, create, import (disabled), profile, "
      "groups and sign-in, passwords never echoed, exact group members, built-in accounts protected, delete.")
