# OpenWrt 白云校园网认证

在 LuCI 的「服务 → 校园网认证」打开页面。顶部显示认证服务器报告的在线账号、IP 和在线 MAC，以及路由器配置的下次认证账号。点击「刷新状态」可以主动查询，即使自动守护已关闭。在「认证账号」添加账号和密码、选择要使用的账号，最后点「保存并应用」。切换后下次认证会使用新账号，当前在线会话继续保留。

路由器的 WAN 接入白云校区办公区校园网后，服务会定期查询认证状态。它只在明确离线时提交登录，并再次查询状态确认结果。无法确认状态或故障时自动延长检查间隔。

连接状态卡提供「立即认证」和「注销」。选中已保存的账号即可手动认证，新建或改过密码的账号须先保存。换账号时，先注销在线会话，再选择新账号并认证。手动注销会暂时停止守护的自动重连，重新认证成功后恢复，路由器重启也会清除暂停状态。

默认关闭守护。关闭守护会停止重新认证，已有校园网会话会自然过期。本版支持办公区。校园网现有认证接口使用 HTTP。账号与密码写入路由器上 root 专用的 `/etc/config/zhku-campus-auth`，有权限导出配置的管理员也能读取。服务状态、进程参数和日志不包含密码。

## 安装

从 [GitHub Releases](https://github.com/Jasonzzhu0514/ZHKU-NetAutoAuth/releases) 下载 `luci-app-zhku-campus-auth-*.apk` 和 `SHA256SUMS`。APK 面向使用 APK 包管理器的 OpenWrt 25.12 及更新版本。包里只有脚本和 LuCI 资源，可用于不同 CPU 架构。

在下载目录核对 APK 的校验值，替换示例中的版本号：

```sh
grep 'luci-app-zhku-campus-auth-1.0.0-r5.apk$' SHA256SUMS | sha256sum -c
```

把 APK 上传到路由器的 `/tmp`，在路由器执行：

```sh
apk update
apk add --allow-untrusted /tmp/luci-app-zhku-campus-auth-1.0.0-r5.apk
```

Release 中的 APK 来自项目自身的构建，安装单个包时用 `--allow-untrusted`。软件源需要能提供 LuCI、rpcd、curl、jsonfilter 和 flock。安装完成后刷新 LuCI，进入「服务 → 校园网认证」。同包升级会保留 UCI 配置。

## 构建

在安装了 OpenWrt SDK 构建依赖的 Linux x86_64 环境运行 `./scripts/build-openwrt.sh`，输出到 `dist/openwrt/`。脚本使用并校验 OpenWrt 25.12 SDK。

使用与目标固件对应的 [OpenWrt SDK](https://downloads.openwrt.org/)。包内是脚本和 LuCI 资源，没有需要针对 CPU 重新编译的程序。SDK 会按固件使用的包管理器生成 `.apk` 或 `.ipk`。

在 SDK 目录执行，替换项目路径：

```sh
ln -s /path/to/ZHKU-NetAutoAuth/openwrt/luci-app-zhku-campus-auth package/luci-app-zhku-campus-auth
make defconfig
make package/luci-app-zhku-campus-auth/compile V=s
find bin/packages -name 'luci-app-zhku-campus-auth*'
```

如果固件使用 opkg，通过对应固件的 SDK 构建 IPK，再使用该固件的包管理器安装。

## 从路由器旧版迁移

旧版在路由器上使用 `zhku-netauth`，新版使用 `zhku-campus-auth`。安装新版不会导入旧凭据。启用新版前，先在 LuCI 或通过旧服务脚本停用旧守护，以免两套程序同时认证，然后在新版页面重新填写凭据并保存应用。

## 本地测试

在装有 Python 3、BusyBox、curl 和 jq（或原生 jsonfilter）的机器上执行：

```sh
python3 openwrt/tests/test_portal.py
```

测试只连接本机模拟服务器，使用虚构凭据。

## 路由器内存实测

在 OpenWrt SNAPSHOT `r35297-25ee12629e`（`qualcommax/ipq50xx`，`aarch64_cortex-a53`）上，通过 SSH 从标准输入临时运行守护逻辑。测试使用局域网模拟门户和虚构凭据，将状态写到标准输出。路由器的安装包、配置和现有服务保持原样。

| 场景 | RSS |
| --- | ---: |
| 守护主进程 | 1,188 KiB（约 1.16 MiB） |
| 空闲进程树（主进程和 sleep） | 2,120 KiB（约 2.07 MiB） |
| 模拟查询及认证时进程树最高采样值 | 5,892 KiB（约 5.75 MiB） |

初次测试开始前系统报告 `MemTotal=175376 KiB`、`MemAvailable=24080 KiB`。上表是 1.0.0-r2 复测结果。以约 1 秒间隔读取 `/proc/*/status` 的 `VmRSS`，按父子进程关系加总。共享内存页可能重复计算，瞬时峰值可能落在两个采样点之间。测试覆盖选中已保存账号、离线检查、提交模拟认证、确认在线并返回 IP 和 MAC，未覆盖长时间运行或实际校园网认证。
