#!/bin/sh
# MarkEase 卸载脚本（由 "卸载 MarkEase" 桌面图标通过 pkexec 调用）
#
# 删除内容：
#   1. deb 包本身（/opt/markease、桌面项、图标）
#   2. 当前登录用户的日志 / 缓存 / 配置
#
# 通过 PKEXEC_UID 拿到调用者的 uid —— pkexec 下 $HOME 是 root 的，
# 不能直接用它去删用户目录。

set -e

uid="${PKEXEC_UID:-0}"
user_home=""
if [ "$uid" != "0" ]; then
    user_home=$(getent passwd "$uid" 2>/dev/null | cut -d: -f6)
fi

DEBIAN_FRONTEND=noninteractive apt-get remove -y markease || true

if [ -n "$user_home" ] && [ -d "$user_home" ]; then
    rm -rf "$user_home/.local/state/markease" \
           "$user_home/.cache/markease" \
           "$user_home/.config/markease" \
           "$user_home/.markease"
fi

# 桌面数据库缓存刷新（包已移除，失败无所谓）
if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database -q /usr/share/applications >/dev/null 2>&1 || true
fi

exit 0
