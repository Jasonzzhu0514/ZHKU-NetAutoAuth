#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
package=luci-app-zhku-campus-auth
sdk_version=25.12.5
sdk_archive="openwrt-sdk-${sdk_version}-x86-64_gcc-14.3.0_musl.Linux-x86_64.tar.zst"
sdk_sha256=0c8df0151a1e88feb7c03d694d61f6a18d51872815b7c811d76e2b77504d5e9c
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
archive=${OPENWRT_SDK_ARCHIVE:-"$work/$sdk_archive"}
if [[ -z ${OPENWRT_SDK_ARCHIVE:-} ]]; then
  curl --fail --location --silent --show-error --retry 3 \
    "https://downloads.openwrt.org/releases/$sdk_version/targets/x86/64/$sdk_archive" -o "$archive"
fi
printf '%s  %s\n' "$sdk_sha256" "$archive" | sha256sum --check
mkdir "$work/sdk"
tar --zstd --extract --file "$archive" --directory "$work/sdk" --strip-components=1

cd "$work/sdk"
cp -a "$root/openwrt/$package" package/
make defconfig
make "package/$package/compile" V=s

mapfile -t packages < <(find bin/packages -type f -name "$package-*.apk")
if [[ ${#packages[@]} -ne 1 ]]; then
  echo "Expected one $package APK, found ${#packages[@]}" >&2
  exit 1
fi
apk=staging_dir/host/bin/apk
"$apk" --allow-untrusted verify "${packages[0]}"
mkdir "$work/check"
"$apk" --allow-untrusted extract --destination "$work/check" --no-chown "${packages[0]}"
test "$(stat -c '%a' "$work/check/etc/config/zhku-campus-auth")" = 600
grep -Fx /etc/config/zhku-campus-auth "$work/check/lib/apk/packages/$package.conffiles"
mkdir -p "$root/dist/openwrt"
install -m 644 "${packages[0]}" "$root/dist/openwrt/"
