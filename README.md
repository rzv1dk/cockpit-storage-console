# cockpit-storage-console
Cockpit Plugin for User and Share Management

Storage Console is a [Cockpit](https://cockpit-project.org/) page for running a small NAS: who can sign in, which folders are shared, and how.

## Features

- **Users**: create, edit and delete local accounts; set login and SMB passwords; "file access only" (no shell) accounts; enable or disable SMB access.
- **User groups**: create groups and manage their members. The `sudo` group is shown as *administrators*, and you can't lock yourself out of it.
- **Shared folders (Samba)**: per-user and per-group Read only, Read/Write and Deny permissions; guest access; hidden shares; recycle bin; **Time Machine** targets with an optional size limit; folder sizes and free space on the volume; a folder browser for picking paths.
- **NFS**: per-folder NFS clients (read-only or read/write, root squashing, insecure ports). One list of exports is kept in sync for **both** the kernel NFS server and **NFS-Ganesha**, and you choose which one runs. The running server's configuration is the primary copy.
- **Services**: start, stop, enable and disable smbd, nmbd, NFS, Avahi (Bonjour) and WS-Discovery, and **install them with one click** if they're missing (apt).
- **Containers**: detects LXC, where the kernel NFS server can't run, and uses NFS-Ganesha there.

Privileged actions run through Cockpit's administrative access. Every command is passed as an argument list, never as a shell string, and names and paths are checked before use.

## Requirements

- Cockpit 300 or newer (`apt install cockpit`)
- Debian or Ubuntu for the one-click service installs (everything else works on any systemd distro)
- Optional: `samba`, `nfs-kernel-server` or `nfs-ganesha`, `avahi-daemon`, `wsdd-server` (or `wsdd` on older releases). These can be installed from the page.

## Install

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
scripts/deploy.sh nas1 admin@nas2              # latest main from GitHub
scripts/deploy.sh --ref v1.0.0 nas1 nas2       # a release
scripts/deploy.sh --local nas1                 # this working tree, including unpushed changes
scripts/deploy.sh --uninstall nas1
```

## Setup notes

- **Samba**: shares are stored in Samba's registry (`net conf`). For them to be active, `/etc/samba/smb.conf` needs `include = registry` in `[global]`. The page warns you if it's missing. Shares defined directly in `smb.conf` are shown read-only.
- **NFS**: exports are written to `/etc/exports.d/storage-console.exports` (kernel NFS) and `/etc/ganesha/storage-console.conf` (NFS-Ganesha, included from `ganesha.conf`; a backup of `ganesha.conf` is saved as `ganesha.conf.storage-console.bak` before the first change). Only the running server is reloaded, and a change it rejects is rolled back. Only one NFS server can run at a time.
- **LXC containers**: the kernel NFS server needs the host kernel's `nfsd`, which containers can't use, so the option is disabled and NFS-Ganesha is used.
- **Guest access** also needs `map to guest = bad user` in Samba's `[global]` section.

## Development

The plugin is plain JavaScript with no build step. The files are in `src/`:

| File | Purpose |
|---|---|
| `manifest.json` | Cockpit menu entry |
| `index.html` | page shell |
| `nas.js` | system layer: commands, config parsing and writing |
| `app.js` | user interface (plain DOM) |
| `app.css` | styles (follows Cockpit's light and dark theme) |

To work on it live, link the folder into your Cockpit user directory and reload the browser after each edit:

```sh
ln -s "$PWD/src" ~/.local/share/cockpit/storage-console
```

## Releases

Pushing a tag such as `v1.0.0` runs `.github/workflows/release.yml`. It checks syntax, builds `cockpit-storage-console_<version>_all.deb`, a tarball and an `install.sh` pinned to that tag, and publishes them in a GitHub release with `SHA256SUMS`. The install command above always fetches the newest release's `install.sh`. Pull requests run the same checks and build.

```sh
git tag v1.0.0 && git push origin v1.0.0
```

## License

[Apache License 2.0](LICENSE)
