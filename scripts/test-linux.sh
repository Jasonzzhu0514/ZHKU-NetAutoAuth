#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."

# Use an isolated session, data directory and keyring containing test data only.
test_root=$(mktemp -d)
trap 'rm -rf -- "$test_root"' EXIT
export XDG_DATA_HOME="$test_root/data"
export XDG_RUNTIME_DIR="$test_root/runtime"
unset GNOME_KEYRING_CONTROL GNOME_KEYRING_PID
mkdir -m 700 -p "$XDG_DATA_HOME" "$XDG_RUNTIME_DIR"
timeout 60s xvfb-run -a dbus-run-session -- bash -euo pipefail -c '
    printf "zhku-test-keyring-password\n" | gnome-keyring-daemon --unlock --components=secrets
    cargo test --locked encrypted_storage_roundtrip_replacement_and_deletion -- --ignored --test-threads=1
    cargo test --locked --bin zhku-netautoauth-gui hidden_linux_window_keeps_receiving_updates -- --ignored --test-threads=1
'
