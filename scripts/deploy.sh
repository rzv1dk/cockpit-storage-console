#!/usr/bin/env bash
# Install or update Storage Console on other machines over SSH.
#
#   scripts/deploy.sh host1 user@host2 ...            # install from GitHub (main branch)
#   scripts/deploy.sh --ref v1.0.0 host1 host2        # a specific tag/branch
#   scripts/deploy.sh --local host1                   # copy this working tree (unpushed changes)
#   scripts/deploy.sh --uninstall host1
#
# Each host needs SSH access and sudo; you're prompted for the sudo password if needed.
set -euo pipefail

REPO="rzv1dk/cockpit-storage-console"
REF="main"; LOCAL=0; EXTRA=()
HOSTS=()
die() { echo "error: $*" >&2; exit 1; }

while [ $# -gt 0 ]; do
    case "$1" in
        --ref) [ $# -ge 2 ] || die "--ref needs a value"; REF="$2"; shift ;;
        --local) LOCAL=1 ;;
        --uninstall) EXTRA+=(--uninstall) ;;
        -h|--help) sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
        -*) die "unknown option: $1" ;;
        *) HOSTS+=("$1") ;;
    esac
    shift
done
[ ${#HOSTS[@]} -gt 0 ] || die "give at least one host (see --help)"
case "$REF" in *[!A-Za-z0-9._/-]*|"") die "invalid --ref: $REF" ;; esac

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
failed=()
for host in "${HOSTS[@]}"; do
    echo "=== $host"
    if [ "$LOCAL" -eq 1 ]; then
        # A new private folder made by mktemp on the host, so no other user there can put or change files in it.
        remote_dir=$(ssh "$host" 'mktemp -d /tmp/storage-console-deploy.XXXXXXXX') || { failed+=("$host"); continue; }
        case "$remote_dir" in
            /tmp/storage-console-deploy.*[!A-Za-z0-9]*) failed+=("$host"); continue ;;
            /tmp/storage-console-deploy.?*) ;;
            *) failed+=("$host"); continue ;;
        esac
        # shellcheck disable=SC2029  # $remote_dir was checked above
        if tar -C "$ROOT" -cz install.sh src | ssh "$host" "tar -xz -C '$remote_dir'" &&
           ssh -t "$host" "sh '$remote_dir/install.sh' ${EXTRA[*]:-}; rc=\$?; rm -rf '$remote_dir'; exit \$rc"; then :
        else failed+=("$host"); fi
    else
        case "$REF" in
            v[0-9]*) url="https://github.com/$REPO/releases/download/$REF/install.sh" ;;
            *) url="https://raw.githubusercontent.com/$REPO/$REF/install.sh" ;;
        esac
        if ssh -t "$host" "curl -fsSL '$url' | sh -s -- --ref '$REF' ${EXTRA[*]:-}"; then :
        else failed+=("$host"); fi
    fi
done

if [ ${#failed[@]} -gt 0 ]; then echo "Failed on: ${failed[*]}" >&2; exit 1; fi
echo "Done."
