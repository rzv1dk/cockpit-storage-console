#!/bin/sh
# Storage Console – Cockpit plugin installer.
#
#   curl -fsSL https://github.com/rzv1dk/cockpit-storage-console/releases/latest/download/install.sh | sh
#
# Asks for sudo when needed. On Debian/Ubuntu it installs the release's .deb with apt
# (which also pulls in Cockpit); elsewhere it copies the plugin to /usr/share/cockpit.
# From a clone, ./install.sh installs the working tree.
#
# Options (with curl: ... | sh -s -- OPTIONS):
#   --ref REF       release tag, branch or commit to install (default: this script's release)
#   --files         copy files instead of installing the .deb
#   --user          install for the current user only (~/.local/share/cockpit), no sudo
#   --uninstall     remove the plugin
#   -h, --help      show this help
set -eu

REPO="rzv1dk/cockpit-storage-console"
PKG="cockpit-storage-console"
NAME="storage-console"
REF="main"            # release builds replace this with their tag
MODE="system"
ACTION="install"
FILES=0

say() { printf '%s\n' "$*"; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }
usage() {
    say "Usage: install.sh [--ref REF] [--files] [--user] [--uninstall]"
    say "  curl -fsSL https://github.com/$REPO/releases/latest/download/install.sh | sh"
    say "  ... | sh -s -- --user        (options after 'sh -s --')"
    exit 0
}

while [ $# -gt 0 ]; do
    case "$1" in
        --ref) [ $# -ge 2 ] || die "--ref needs a value"; REF="$2"; shift ;;
        --files) FILES=1 ;;
        --user) MODE="user" ;;
        --uninstall) ACTION="uninstall" ;;
        -h|--help) usage ;;
        *) die "unknown option: $1 (see --help)" ;;
    esac
    shift
done
case "$REF" in *[!A-Za-z0-9._/-]*|"") die "invalid --ref: $REF" ;; esac

# Privilege: run privileged steps through sudo (or doas) unless already root.
SUDO=""
if [ "$MODE" = "system" ] && [ "$(id -u)" -ne 0 ]; then
    if command -v sudo >/dev/null 2>&1; then SUDO="sudo"
    elif command -v doas >/dev/null 2>&1; then SUDO="doas"
    else die "this needs root: run it as root, or use --user"; fi
fi
if [ "$MODE" = "user" ] && [ "$(id -u)" -eq 0 ]; then die "--user installs for a normal user; run it without sudo"; fi

if [ "$MODE" = "system" ]; then DEST="/usr/share/cockpit/$NAME"
else DEST="${XDG_DATA_HOME:-$HOME/.local/share}/cockpit/$NAME"; fi

deb_installed() {
    command -v dpkg-query >/dev/null 2>&1 &&
        dpkg-query -W -f='${Status}' "$PKG" 2>/dev/null | grep -q "ok installed"
}

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT INT TERM

# ---------- uninstall ----------
if [ "$ACTION" = "uninstall" ]; then
    if [ "$MODE" = "system" ] && deb_installed; then
        $SUDO apt-get remove -y "$PKG"
    elif [ -e "$DEST" ] || [ -L "$DEST" ]; then
        $SUDO rm -rf "$DEST"; say "Removed $DEST"
    else
        say "Storage Console is not installed at $DEST"
    fi
    exit 0
fi

# ---------- .deb (Debian/Ubuntu, release tags only) ----------
case "$REF" in v[0-9]*) IS_TAG=1 ;; *) IS_TAG=0 ;; esac
LOCAL_SRC=""
case "$0" in */install.sh|install.sh) [ -f "$(dirname "$0")/src/manifest.json" ] && LOCAL_SRC="$(cd "$(dirname "$0")/src" && pwd)" ;; esac

if [ "$MODE" = "system" ] && [ "$FILES" -eq 0 ] && [ -z "$LOCAL_SRC" ] && [ "$IS_TAG" -eq 1 ] && command -v apt-get >/dev/null 2>&1; then
    VER="${REF#v}"
    DEB="${PKG}_${VER}_all.deb"
    say "Downloading $PKG $VER ..."
    curl -fsSL "https://github.com/$REPO/releases/download/$REF/$DEB" -o "$TMP/$DEB" || die "download failed: $DEB"
    chmod 0644 "$TMP/$DEB"; chmod 0755 "$TMP"   # so apt's sandbox user can read it
    if [ -e "$DEST" ] && ! deb_installed; then
        say "Replacing the copied install at $DEST with the package"; $SUDO rm -rf "$DEST"
    fi
    $SUDO apt-get install -y "$TMP/$DEB"
    say "Installed Storage Console $VER. Open Cockpit (https://<this-host>:9090) and reload the page."
    exit 0
fi

# ---------- copy files ----------
if [ "$MODE" = "system" ] && deb_installed; then
    die "installed from the .deb package; upgrade with this script without --files, or 'apt remove $PKG' first"
fi
if [ -n "$LOCAL_SRC" ]; then
    SRC="$LOCAL_SRC"
else
    command -v curl >/dev/null 2>&1 || die "curl is required"
    say "Downloading $REPO@$REF ..."
    curl -fsSL "https://codeload.github.com/$REPO/tar.gz/$REF" -o "$TMP/src.tar.gz" || die "download failed for $REF"
    tar -xzf "$TMP/src.tar.gz" -C "$TMP"
    SRC="$(find "$TMP" -mindepth 2 -maxdepth 2 -type d -name src | head -n 1)"
    [ -n "$SRC" ] && [ -f "$SRC/manifest.json" ] || die "downloaded archive has no src/manifest.json"
fi

STAGE="$TMP/stage"
mkdir -p "$STAGE"
for f in manifest.json index.html app.js nas.js app.css; do
    [ -f "$SRC/$f" ] && [ ! -L "$SRC/$f" ] || die "missing plugin file: $f"
    cp "$SRC/$f" "$STAGE/$f"
done
# Files newer releases add (older releases don't have them): the shared kit, the Overview's version
# check and update (0.4.0), the root helper (0.5.0), the page split by area (0.8.0) and the Active Directory pages (0.9.0).
for f in cockpit-kit.js cockpit-kit.css cockpit-layout.css plugin-update.js cockpit-storage-console-runner \
         pages-system.js pages-users.js pages-shares.js pages-services.js pages-domain.js boot.js; do
    if [ -f "$SRC/$f" ] && [ ! -L "$SRC/$f" ]; then cp "$SRC/$f" "$STAGE/$f"; fi
done
chmod 0755 "$STAGE"; chmod 0644 "$STAGE"/*

$SUDO mkdir -p "$(dirname "$DEST")"
$SUDO rm -rf "$DEST"
$SUDO cp -R "$STAGE" "$DEST"
if [ "$MODE" = "system" ]; then $SUDO chown -R root:root "$DEST"; fi
say "Installed Storage Console to $DEST"

# The root helper: installed as root, then it moves /etc/storage-console to /etc/cockpit-storage-console.
# Without root here, the page installs it the first time it opens with administrative access.
if [ -f "$STAGE/cockpit-storage-console-runner" ] && { [ "$(id -u)" -eq 0 ] || [ -n "$SUDO" ]; }; then
    $SUDO install -m 0755 "$STAGE/cockpit-storage-console-runner" /usr/local/sbin/cockpit-storage-console-runner &&
        $SUDO /usr/local/sbin/cockpit-storage-console-runner migrate >/dev/null &&
        say "Installed the root helper /usr/local/sbin/cockpit-storage-console-runner"
fi

if [ "$MODE" = "system" ]; then
    command -v cockpit-bridge >/dev/null 2>&1 || say "note: Cockpit isn't installed (sudo apt install cockpit)."
    for u in /home/*/.local/share/cockpit/"$NAME"; do
        [ -e "$u" ] && say "note: $u overrides this install for that user; remove it to use the system copy."
    done
fi
say "Reload Cockpit in your browser to see \"Storage Console\"."
