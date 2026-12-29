# cockpit-storage-console
Cockpit Plugin for User and Share Management

Storage Console is a [Cockpit](https://cockpit-project.org/) page for running a small NAS: who can sign in, which folders are shared, and how.

## Shared with the other plugins

- **Version and one-click update in the title bar.** Next to the version number, the title bar shows whether it is the newest on GitHub (the latest release, or the main branch when that is newer). When it isn't, **Update to vX.Y.Z** installs it, with the progress in a dialog, then **Reload to finish update**. The check is kept for an hour. One-click updates need [Updates](https://github.com/rzv1dk/cockpit-updates), which installs the collection's installer.
- **Keep logs.** Every change is recorded, with who made it, in `/var/log/cockpit-storage-console`. On the Logs page, choose how long records are kept (7 days to a year, or forever; 90 days unless changed): older ones are deleted automatically. **Clear logs** deletes them all now and keeps one record saying who cleared them.
- **Export and import:** the user and shared folder lists, on their pages.

## Features

- **Overview**: status tiles (users, shared folders, SMB, NFS, storage health), a warning for any storage problem, recent changes and the file services, in the same layout as every plugin in the collection. At the bottom, **Storage Console version** shows the installed version and the newest on GitHub (the latest release, or the main branch if newer); when there is a newer one, **Update now** installs it with the Updates plugin's installer and offers **Reload Cockpit**. Updating needs [Updates](https://github.com/rzv1dk/cockpit-updates) installed.
- **Users**: create, edit and delete local accounts; set login and SMB passwords; specify an unused UID and home path; optionally create a private SMB home share; "file access only" accounts; sort by name, UID, GID and other columns.
- **User groups**: create groups and manage their members. The `sudo` group is shown as *administrators*, and you can't lock yourself out of it.
- **Active Directory (Samba AD)**: on a domain controller, domain users and groups are listed on the Users and User Groups pages beside local accounts (filter by **Local** or **Domain**), with the same columns, buttons and dialogs. Users: create (in an organisational unit, with groups, a home folder and a password change at next sign-in), edit names, email, description, groups and organisational unit, allow or stop sign-in, set an expiry date, unlock a locked-out account, see the last sign-in and when the password expires, Unix IDs (UID, shell, home) and the home folder, set passwords, delete, CSV import and export. Groups: global, domain local or universal; security or distribution; groups inside groups; organisational unit and description. Built-in domain accounts and groups (Administrator, Domain Admins and so on) can't be deleted or disabled here.
- **Active Directory section** (in the sidebar on a domain controller):
  - **Domain**: health checks (service, time, directory database, SYSVOL permissions with a fix, DNS records, replication, LDAPS certificate expiry, locked-out accounts), with **Renew certificate** for Samba's self-made LDAPS certificate (700 days, never renewed by Samba: the old files are kept, the controller restarts and makes a new one, and the old one is put back if it doesn't); the domain's controllers with their address, clock difference and roles, what each replicates and why a link fails, and the repairs for replication problems: **Replicate now** (pulling directly when this controller can't find its partner through DNS), **Push changes**, **Full resync** (clears conflicting objects that stop a partition), **Re-register DNS records** (also restores the controllers' replication aliases, without needing nsupdate), **Add its address** for a controller that doesn't resolve, **Recalculate replication links**, **Fix database errors**, **Copy SYSVOL** from the PDC emulator (Samba doesn't replicate SYSVOL; refused if it would lose policies), **Move roles** (choose which controller holds each of the seven roles, with the administrator's password; both controllers must be running), **Seize roles** (chosen roles of a controller that's gone, taken by this one), and **Remove** a dead controller (cleaning up the links it leaves); backups of the whole domain, now or every day or week, kept to a number you choose, with restore; alerts through Updates' notifications when a check fails, recovers or an account is locked out; Unix IDs (RFC 2307) for domain accounts and home folders on a data mount with a home drive; demoting this controller, or removing the domain when it's the last one.
  - **Org Units**: create, rename, describe, nest and delete organisational units, with what each contains and the policies linked to it.
  - **Computers**: joined computers with their operating system and last sign-in; create an account before a computer joins, move, enable or disable, reset, delete.
  - **DNS**: the domain's zones and records: add, change and delete A, AAAA, CNAME, MX, TXT, PTR, SRV and NS records; create reverse zones from a network; the domain's own service records are hidden unless asked for.
  - **Policies**: the domain password policy (complexity, length, history, ages, lockout) and group policies: create, rename, link to the whole domain or organisational units (optionally enforced), map network drives for users, back up and delete.
- **Settings → Active Directory** installs Samba AD and, on a standalone server, sets up a new domain, joins an existing domain as another domain controller, or joins it as a member file server (so domain accounts can use its shares); a member can leave again. The Overview shows the domain controller's health and replication.
- **Shared folders (Samba)**: per-user and per-group Read only, Read/Write and Deny permissions; guest access; hidden shares; recycle bin; **Time Machine** targets with an optional size limit; **ZFS quotas** on folders that are their own dataset; folder sizes and free space on the volume; a folder picker with filtering and quick locations; sortable columns and a read-only filesystem ACL view.
- **NFS**: per-folder NFS clients (read-only or read/write, root squashing, insecure ports), shown in the Shared Folders table. One list of exports is kept in sync for **both** the kernel NFS server and **NFS-Ganesha**, and you choose which one runs. The running server's configuration is the primary copy.
- **Services**: independently start/stop and enable/disable at boot smbd, nmbd, NFS, Avahi and WS-Discovery; install supported missing services and dependencies with confirmation (apt).
- **Network bindings**: restrict where each file-sharing service listens or advertises itself. Service Status shows the configured binding. Choose interfaces in the Configure dialog; NFS-Ganesha binds to one address on the selected interface. These control local listeners, not client access.
- **Containers**: detects LXC, where the kernel NFS server can't run, and uses NFS-Ganesha there.
- **Storage Health**: optional read-only host-side ZFS and SMART report, including pool capacity, scrub results, disk errors, and stale-report warnings. Requires separate host setup described below.
- **Logs**: every change made in Storage Console (accounts, groups, shared folders, NFS, services, settings), with who made it, its result and the details. Passwords are never recorded. Records are in `/var/log/cockpit-storage-console` and also appear in Updates > Logs.
- **Settings**: Storage Console's version, expected data mounts (a table of the folders where data disks are mounted, each with its status, disk and free space; add one from the filesystems mounted now or by folder, optionally requiring a filesystem type; a path through a link is checked where it points) and supported container dependencies. Install, update and remove it in **Updates → Plugins** with the other plugins; if the earlier automatic updater is still on, Settings offers to turn it off.
- **Export and import**: export users and share details as JSON; preview user imports and skip existing usernames. Imported users have locked passwords and a no-login shell; see the safety notes below.

Privileged actions run through Cockpit's administrative access. Commands use argument arrays, and the few shell snippets are fixed scripts with arguments passed separately. Names and paths are checked before use.

> **Testing status for the current development build:** simulated tests cover sorting, imports, service actions, network-binding validation/config generation and detected-interface targets. Every page is also opened in headless Chrome against a simulated server, with and without a chassis file, and as a domain controller (every Active Directory page). Replication repair runs against two real, running controllers (`tests/replication.test.py`; CI starts a second one on 127.0.0.2). Every other Active Directory command of the root helper runs against a real, running Samba AD domain controller in CI: accounts, organisational units, computers, lockout and unlock, password policy, Group Policy and drive maps, DNS, controllers, health checks, backups and home folders. Setting up a new domain, joining as a controller or member, leaving, demoting, removing the domain and restoring a backup need a second server or replace the running controller, so they haven't been run end to end; network bindings haven't been applied to a live service, and no real local account has been created or imported for this build.

## Requirements

- Cockpit 300 or newer (`apt install cockpit`)
- Debian or Ubuntu for the one-click service installs (everything else works on any systemd distro)
- Optional: `samba`, `nfs-kernel-server` or `nfs-ganesha`, `avahi-daemon`, `wsdd-server` (or `wsdd` on older releases). These can be installed from the page.

## Install

To install or update all seven plugins at once (Updates, Network, Scheduled Tasks, Webhooks, Storage Console, Cloud Sync and Media Manager), see [Install or update everything](https://github.com/rzv1dk/cockpit-updates#install-or-update-everything). To install only this one:

```sh
curl -fsSL https://github.com/rzv1dk/cockpit-storage-console/releases/latest/download/install.sh | sh
```

The script asks for `sudo` when it needs it. On Debian and Ubuntu it installs the release's `.deb` with apt, which also installs Cockpit if it's missing, so upgrades and removal go through apt. On other distributions it copies the plugin to `/usr/share/cockpit/storage-console`. Run the same command again to upgrade.

Then open Cockpit (`https://<host>:9090`) and reload the page. **Storage Console** appears in the menu. Turn on administrative access in Cockpit's top bar to make changes.

Options go after `sh -s --`:

```sh
curl -fsSL https://github.com/rzv1dk/cockpit-storage-console/releases/latest/download/install.sh | sh -s -- --user       # just you, no sudo
curl -fsSL https://github.com/rzv1dk/cockpit-storage-console/releases/latest/download/install.sh | sh -s -- --ref v1.0.0 # a specific release
curl -fsSL https://github.com/rzv1dk/cockpit-storage-console/releases/latest/download/install.sh | sh -s -- --uninstall
```

| Option | Meaning |
|---|---|
| `--ref REF` | release tag, branch or commit (default: the release the script came from) |
| `--files` | copy the files instead of installing the `.deb` |
| `--user` | install to `~/.local/share/cockpit` for the current user only |
| `--uninstall` | remove the plugin |

### Other ways

- **Manual `.deb`**: download it from the [latest release](https://github.com/rzv1dk/cockpit-storage-console/releases/latest), then `sudo apt install ./cockpit-storage-console_*_all.deb`.
- **From a clone**: `git clone https://github.com/rzv1dk/cockpit-storage-console.git && cd cockpit-storage-console && ./install.sh`. This installs the working tree; add `--user` for a per-user install.

> A per-user copy in `~/.local/share/cockpit` overrides the system-wide one for that user.

## Deploy to several machines

`scripts/deploy.sh` installs or updates the plugin over SSH (each host needs SSH access and sudo):

```sh
scripts/deploy.sh server1 admin@server2        # latest main from GitHub
scripts/deploy.sh --ref v1.0.0 server1 server2 # a release
scripts/deploy.sh --local server1              # this working tree, including unpushed changes
scripts/deploy.sh --uninstall server1
```

## Setup notes

- **Expected data mounts**: add this server's data mounts in **Settings → Expected data mounts**, from the filesystems mounted now or by folder. An optional filesystem type makes the check stricter. They're kept in `/etc/cockpit-storage-console/data-mounts.conf` (one per line, `/srv/data | ext4`); a line that can't be read is shown so it can be removed from the page. Mounted locations become folder shortcuts; creating or changing a home under a configured path requires that mount. Fresh installs have no configured data mounts. The optional Proxmox health feed is independent.

- **Where home folders can go:** new home folders must sit under the system's home base (the `HOME` default from `useradd`, normally `/home`) or under a configured expected data mount. No other location is built in.
- **Home folders:** editing a user's home path does not move files or change existing folder ownership, permissions, or SMB share settings. The optional create-folder action creates a new, empty `0700` directory; it never overwrites an existing folder. Account and share creation can partially succeed, so inspect the reported state before retrying. Deleting a user with the home-removal option can delete the selected home and its files.
- **Filesystem permissions:** Samba permissions and filesystem permissions both apply. The read-only ACL view displays the folder's settings, not a complete effective-access test for every user.
- **Exports and imports:** user exports include names, UIDs, GIDs, home paths and informational group and SMB state but no passwords; share exports include access rules and selected Samba settings, not credentials or a complete restorable Samba/NFS configuration. Treat the files as private. Only Storage Console user exports can be imported; imports are previewed, limited to 500 records and 1 MiB, and recheck for conflicts. Existing users, colliding UIDs, same-named groups and existing Samba accounts are skipped. New users get a locked password, a no-login shell and a new private primary group; no home folder, Samba account or supplementary group is created, and primary GIDs may differ. Password locks alone may not prevent every non-password authentication mechanism. Review access before enabling accounts. Samba's account database must be readable to check for existing Samba accounts. A failed import can leave a partially created account or group and should be inspected before retrying.
- **Samba**: shares are stored in Samba's registry (`net conf`). For them to be active, `/etc/samba/smb.conf` needs `include = registry` in `[global]`. The page warns you if it's missing. Shares defined directly in `smb.conf` are shown read-only.
- **NFS**: exports are written to `/etc/exports.d/storage-console.exports` (kernel NFS) and `/etc/ganesha/storage-console.conf` (NFS-Ganesha, included from `ganesha.conf`; a backup of `ganesha.conf` is saved as `ganesha.conf.storage-console.bak` before the first change). Only the running server is reloaded, and a change it rejects is rolled back. Only one NFS server can run at a time.
- **LXC containers**: the kernel NFS server needs the host kernel's `nfsd`, which containers can't use, so the option is disabled and NFS-Ganesha is used.
- **Guest access** also needs `map to guest = bad user` in Samba's `[global]` section.
- **Active Directory**: setting up a new domain, or joining as a controller, needs a standalone server with no Samba shares or accounts yet, a static IPv4 address, a free DNS port 53 and an upstream DNS server, and in an unprivileged LXC container UID/GID mappings that cover 3000000–3007999 for SYSVOL. A member only needs to reach a controller. New domains are made with Unix ID (RFC 2307) support. The domain's database, SYSVOL and state are kept in `/var/lib/storage-console-ad-*` (named in `/etc/samba/smb.conf`), not `/var/lib/samba`; include it in backups, or use the Domain page's backups. The previous `smb.conf` is kept as `smb.conf.storage-console-previous`; if the domain controller doesn't start, it's put back and the new folder is removed. Domain administrator passwords for joining, leaving and demoting are passed to Samba in its `PASSWD` variable, never on a command line, and never recorded. Restoring a backup makes a new controller from it, so it asks for a new controller name. Demoting or removing the domain keeps the domain's folder, renamed `….retired-DATE`. Settings are in `/etc/cockpit-storage-console/directory.json`; the timers `cockpit-storage-console-ad-check` (alerts, every 15 minutes) and `cockpit-storage-console-ad-backup` exist only while turned on, and Scheduled Tasks lists them. Group policies are edited here only for links and drive maps; use Windows' Group Policy Management for other settings.

## Optional Proxmox host health feed

The optional five-bay Minisforum chassis illustration is shown only when `/etc/cockpit-storage-console/chassis.yaml`
(or `chassis.json`) exists on the server running Cockpit. Without one, Storage Health shows the pools and disks only. YAML support requires `python3-yaml`; existing `chassis.json` files
still work when there is no YAML file. The shared front-view drawing supports `N5`, `N5 Pro`,
`N5 Air` and `N5 Max`. For example:

```yaml
model: N5 Pro
image: minisforum-n5-front
bays:
  1:
    sata_port: 5
    wwn: wwn-0x0123456789abcdef
  5:
    sata_port: 1
    wwn: null
```

Number bays left to right facing the NAS, and use the verified controller port and whole-disk WWN
(without `-partN`) for each drive. A null WWN marks a bay as expected empty; it is not a hardware
presence check. Missing mappings, replaced disks with different IDs, and stale reports stay gray.
The illustration is based on the [N5 Pro front
view](https://www.servethehome.com/minisforum-n5-pro-review-an-awesome-nas-platform/).

The web plugin runs inside the NAS container and does not directly manage host pools or disks. `host/storage-console-health` and the accompanying systemd service and timer are an optional **host-side**, read-only collector. The normal plugin installer does not install them or alter Proxmox mounts.

The collector requires Python 3, OpenZFS with `zpool status -j`, and `smartctl` on the Proxmox host. It writes `/var/lib/storage-console/health.json` every 15 minutes. SMART queries use `-n standby` to avoid waking sleeping disks; `STANDBY` and `UNKNOWN` are not passes. The report contains pool names and disk identifiers, so review who can read it. A SMART overall-health pass does not guarantee a healthy disk.

For an LXC, review the files in `host/`, install the collector and units on the host, and arrange a **read-only** bind mount of `/var/lib/storage-console` at a folder of your choice in the container. Select an unused Proxmox mount-point slot after inspecting the container configuration; do not overwrite existing mounts. The host timer and collector require host administration and are not installed from the container. The page marks old reports as stale. Then choose **Storage Health → Report file…** and enter where `health.json` appears in the container. Nothing is read until a report file is set.

The host files are available in a repository checkout or the separate `cockpit-storage-console-host-<version>.tar.gz` release asset. The plugin `.deb` and plugin tarball do not automatically install the host collector.

For example, from a reviewed checkout on the Proxmox host, after confirming the three destination files do not already exist:

```sh
sudo install -m 0755 host/storage-console-health /usr/local/sbin/storage-console-health
sudo install -m 0644 host/storage-console-health.service /etc/systemd/system/storage-console-health.service
sudo install -m 0644 host/storage-console-health.timer /etc/systemd/system/storage-console-health.timer
sudo /usr/local/sbin/storage-console-health
sudo systemctl daemon-reload
sudo systemctl enable --now storage-console-health.timer
```

Inspect `pct config <CTID>` and create the container mount directory before configuring the read-only bind mount in an unused `mpN` slot. Do not blindly reuse the slot from another installation. The collector output is readable to users who can access the bind mount.

Raw ZFS pool capacity differs from dataset-usable space.

## ZFS quotas

A shared folder can have a quota when it is **its own ZFS dataset**, mounted at the folder. The quota is ZFS
`refquota`: it limits the data in that dataset (snapshots and child datasets don't count), for SMB, NFS and local
writes alike. A folder inside a larger dataset can't have one. Storage Console doesn't create datasets or move data.

Set it under **Shared Folders → Edit → General → Quota**. Sizes are binary (`2T` is 2 TiB), and ZFS refuses a quota
below what the folder already holds.

**A server with its own ZFS** needs no setup.

**In a container (Proxmox LXC)**, `zfs` runs on the host, so install the quota service there. It accepts one kind of
request from the container: set or remove `refquota` on a dataset that the host's configuration allows.

```sh
# On the Proxmox host, from a reviewed checkout
sudo install -m 0755 host/storage-console-quota /usr/local/sbin/storage-console-quota
sudo install -m 0644 host/storage-console-quota.service /etc/systemd/system/storage-console-quota.service
sudo install -m 0644 host/storage-console-quota.conf.example /etc/storage-console-quota.conf
sudoedit /etc/storage-console-quota.conf        # add your allow = lines
sudo mkdir -p /var/lib/storage-console-quota
sudo chown 100000:100000 /var/lib/storage-console-quota   # container root, unprivileged LXC (privileged: leave as root)
sudo systemctl daemon-reload
sudo systemctl enable --now storage-console-quota
pct set CTID -mp9 /var/lib/storage-console-quota,mp=/mnt/storage-console-quota   # use a free mpN slot
```

Restart the container if the new mount doesn't appear. Then choose **Settings → ZFS quotas → Quota folder…** and enter `/mnt/storage-console-quota`.

Each limited dataset has to be visible in the container as its own mount: a bind mount of a parent dataset does not
include its child datasets, so give each one its own `mpN` entry. For a volume Proxmox itself manages
(`subvol-…`), use `pct resize` instead, so Proxmox's recorded size stays right.

Anyone with root in the container can raise or remove the quota of an allowed dataset, so list only the datasets
that container serves.

## Development

The plugin is plain JavaScript with no build step. The files are in `src/`:

| File | Purpose |
|---|---|
| `manifest.json` | Cockpit menu entry |
| `index.html` | page shell |
| `nas.js` | system layer: commands, config parsing and writing |
| `app.js` | page shell, state and shared helpers (plain DOM) |
| `pages-*.js` | the pages: Overview, Logs and Settings (`pages-system.js`), Users and User Groups (`pages-users.js`), Shared Folders, SMB and NFS (`pages-shares.js`), Service Status (`pages-services.js`), the Active Directory section (`pages-domain.js`) |
| `cockpit-storage-console-runner` | the root helper |
| `../host/` | optional host services: health report and ZFS quotas |
| `app.css` | styles (follows Cockpit's light and dark theme) |

To work on it live, link the folder into your Cockpit user directory and reload the browser after each edit:

```sh
ln -s "$PWD/src" ~/.local/share/cockpit/storage-console
```

Tests: `node tests/storage-console.test.js`, `node tests/storage-transfer.test.js`, `python3 tests/runner.test.py`, `python3 tests/logs.test.py`, `python3 tests/quota.test.py`, and the browser test `python3 tests/ui/ui.test.py` (needs `pip install playwright` and Google Chrome). `tests/directory.test.py` runs the root helper's Active Directory commands against a real Samba domain controller; it changes the domain, so it only runs as root with `STORAGE_CONSOLE_AD_TEST=1` on a throwaway server (CI provisions one). `tests/replication.test.py` does the same for replication repair with a second controller (`STORAGE_CONSOLE_AD_PEER_CONF`, its smb.conf; `STORAGE_CONSOLE_AD_ADMIN_PASSWORD` for role transfers).

## Releases

Merging a change to `main` that raises `VERSION` publishes that version: once the tests pass, the workflow creates the `vX.Y.Z` tag and the release by itself. A push to `main` whose version already has a tag publishes nothing. Pushing a `vX.Y.Z` tag by hand still works.

Pushing a tag such as `v1.0.0` runs `.github/workflows/release.yml`. It checks syntax, builds `cockpit-storage-console_<version>_all.deb`, a tarball and an `install.sh` pinned to that tag, and publishes them in a GitHub release with `SHA256SUMS`. The install command above always fetches the newest release's `install.sh`. Pull requests run the same checks and build.

```sh
git tag v1.0.0 && git push origin v1.0.0
```

## Verifying a release

Every release file published from now on is signed by GitHub Actions with a build provenance attestation, which records the repository, workflow and commit that built it. Unlike `SHA256SUMS`, the signature is not stored in this repository, so it also shows the file came from this repository's own release workflow. With the [GitHub CLI](https://cli.github.com/):

```sh
gh attestation verify cockpit-storage-console_<version>_all.deb --repo rzv1dk/cockpit-storage-console
```

Releases published before this change carry only their checksums.

## License

[Apache License 2.0](LICENSE)

### Earlier automatic updater

Earlier versions offered a scheduled GitHub updater (`host/storage-console-updater`). Updates now come from Settings' Plugins page, so Settings no longer sets it up; if it's still enabled on a server, Settings shows it and offers **Turn off**.

## Root helper and settings

Storage Console's root helper, `/usr/local/sbin/cockpit-storage-console-runner`, keeps its settings files (`/etc/cockpit-storage-console`: expected data mounts, the host health report file, the chassis layout) and its change records, and answers the checks that used to be shell commands. From 0.7.0 every change Storage Console makes with administrative access goes through it as well: account, group, share and service commands run only if they are among the programs Storage Console uses (`exec`, which refuses anything else, such as a shell or Python), the configuration files it manages (Samba, NFS, Avahi and WS-Discovery settings) are written by `write-file`, which replaces a file in one step only if nobody changed it since the page read it and keeps its owner and mode, new empty home folders are made by `make-home` without following links, and new shared folders are made, and given to their group, by `share-folder`, which never goes through a link that a user other than root could have made or changed. The installer puts it in place; otherwise the page installs it the first time it opens with administrative access. From 0.5.0, `/etc/storage-console` is moved to `/etc/cockpit-storage-console` automatically. Without administrative access, Storage Console shows a lock screen. The version is in `VERSION`.
