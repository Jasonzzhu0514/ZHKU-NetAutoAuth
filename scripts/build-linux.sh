#!/usr/bin/env bash
set -euo pipefail

project_root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
cd "$project_root"
variant=${1:-compat}
release_tag=${RELEASE_TAG:-}
. /etc/os-release

if [[ $(uname -m) != x86_64 || ${ID:-} != ubuntu ]]; then
    echo 'Release packages must be built on x86_64 Ubuntu.' >&2
    exit 1
fi
case "$variant" in
    compat)
        baseline=20.04
        binary=zhku-netautoauth-gui
        ;;
    desktop)
        baseline=22.04
        binary=zhku-netautoauth-desktop
        ;;
    *) echo 'Usage: scripts/build-linux.sh [compat|desktop]' >&2; exit 1 ;;
esac
if [[ ${VERSION_ID:-} != "$baseline" ]]; then
    echo "Build $variant packages on Ubuntu $baseline to preserve the minimum glibc version." >&2
    exit 1
fi

metadata=$(cargo metadata --locked --no-deps --format-version 1)
desktop_metadata=$(cargo metadata --manifest-path src-tauri/Cargo.toml --locked --no-deps --format-version 1)
version=$(python3 -c 'import json,sys; print(next(p["version"] for p in json.load(sys.stdin)["packages"] if p["name"] == "zhku-netautoauth-gui"))' <<< "$metadata")
desktop_version=$(python3 -c 'import json,sys; print(next(p["version"] for p in json.load(sys.stdin)["packages"] if p["name"] == "zhku-netautoauth-desktop"))' <<< "$desktop_metadata")
python3 - "$version" "$desktop_version" <<'PY'
import json,sys
core,desktop=sys.argv[1:]
versions=[core,desktop]
for path in ('package.json','src-tauri/tauri.conf.json'):
    with open(path,encoding='utf-8') as source:
        versions.append(json.load(source)['version'])
if len(set(versions)) != 1:
    raise SystemExit('Core, Tauri, frontend and window versions must match.')
PY
if [[ -n "$release_tag" && "$release_tag" != "v$version" ]]; then
    echo 'Release tag must match the application version.' >&2
    exit 1
fi

cargo fmt --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
if [[ "$variant" == desktop ]]; then
    npm ci --no-audit --no-fund
    npm run build
    cargo fmt --manifest-path src-tauri/Cargo.toml --all --check
    cargo clippy --manifest-path src-tauri/Cargo.toml --locked --all-targets -- -D warnings
    cargo build --manifest-path src-tauri/Cargo.toml --locked --release --features custom-protocol
    target_dir=$(python3 -c 'import json,sys; print(json.load(sys.stdin)["target_directory"])' <<< "$desktop_metadata")
else
    cargo build --locked --release --bin "$binary"
    target_dir=$(python3 -c 'import json,sys; print(json.load(sys.stdin)["target_directory"])' <<< "$metadata")
fi
executable="$target_dir/release/$binary"
if [[ $("$executable" --version) != "ZHKU-NetAutoAuth $version" ]]; then
    echo 'Packaged executable version verification failed.' >&2
    exit 1
fi

work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
package="$work/package"
mkdir -p "$work/debian" "$package/DEBIAN" "$package/usr/lib/zhku-netautoauth" \
    "$package/usr/bin" "$package/usr/share/applications" \
    "$package/usr/share/icons/hicolor/512x512/apps" \
    "$package/usr/share/doc/zhku-netautoauth" "$project_root/dist"
install -m 755 "$executable" "$package/usr/lib/zhku-netautoauth/$binary"
ln -s "../lib/zhku-netautoauth/$binary" "$package/usr/bin/zhku-netautoauth"
install -m 644 installer/linux/zhku-netautoauth.desktop "$package/usr/share/applications/"
install -m 644 src-tauri/icons/icon.png "$package/usr/share/icons/hicolor/512x512/apps/zhku-netautoauth.png"
install -m 644 LICENSE "$package/usr/share/doc/zhku-netautoauth/copyright"
# dpkg computes library names and minimum versions from the actual baseline binary.
printf 'Source: zhku-netautoauth\n\nPackage: zhku-netautoauth\nArchitecture: amd64\n' > "$work/debian/control"
dependencies=$(cd "$work" && dpkg-shlibdeps -O -e "$executable")
dependencies=${dependencies#shlibs:Depends=}
if [[ "$variant" == compat ]]; then
    # winit / glutin load these at runtime, so ELF dependency scanning misses them.
    dependencies+=", libxkbcommon-x11-0, libgl1, libegl1"
fi
cat > "$package/DEBIAN/control" <<EOF
Package: zhku-netautoauth
Version: $version
Architecture: amd64
Maintainer: Jasonzzhu0514
Section: net
Priority: optional
Homepage: https://github.com/Jasonzzhu0514/ZHKU-NetAutoAuth
Depends: $dependencies, libayatana-appindicator3-1 | libappindicator3-1, gnome-keyring, fonts-noto-cjk, xdg-utils
Description: ZHKU Baiyun campus network authentication client
 Automatic authentication and connection guarding for Ubuntu $baseline and newer.
EOF
asset="$project_root/dist/ZHKU-NetAutoAuth-Ubuntu$baseline-amd64.deb"
dpkg-deb --build --root-owner-group "$package" "$asset"
echo "Built $asset ($version)"
