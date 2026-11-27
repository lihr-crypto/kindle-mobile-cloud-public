# Codex 额度采集

网页版与 Kindle 无需登录。额度读取来自你已登录的 Codex CLI；显示剩余百分比及重置时间，不显示或推算 token 个数。

手机工作台「设置 → 下载采集配置」会生成这份清单专用的 `collector-config.json`。这个凭据只允许写入额度，不能读取或编辑待办；重新下载会替换旧凭据。

Mac 上先下载配置，再运行一次验证：

```sh
# 在本仓库根目录执行
chmod 600 /你的路径/collector-config.json
node scripts/push-quota.mjs /你的路径/collector-config.json --once
```

确认手机看到额度后，可以安装登录用户的采集服务：

```sh
node scripts/install-quota-service.mjs /你的路径/collector-config.json --start
```

每五分钟通过 `account/rateLimits/read` 读取并上传额度。服务配置不包含账号 token，清单写入凭据保存在当前用户的 Application Support 目录，权限为 600。安装器不会自行改变 Codex 登录状态。

停止服务：

```sh
launchctl bootout gui/$(id -u) "$HOME/Library/LaunchAgents/com.papercal.dashboard.quota.plist"
```

Mac 关机或休眠时采集停止；日历、月相、待办与云端天气仍可以更新。额度超过 10 分钟标记旧值，超过 30 分钟隐藏读数。要实现 Mac 关机后额度仍更新，需要另一个可长期运行且已登录 Codex 的主机，当前没有擅自部署或登录这样的主机。

当前验证：用户确认可新建统一清单后，真实只读额度已成功上传该清单；当前用户的 LaunchAgent 已安装，首轮上传成功。服务使用该清单的独立写入凭据，Mac 休眠/关机期间仍会停止更新。

## Claude 额度（快照）

Claude 没有可以在后台轮询的读取命令，所以 Claude 额度不是实时采集，而是一次快照：取桌面 App 用量卡（`get_usage`）里账号级的 5 小时和每周（所有模型）两项，推送到同一份清单的 `claude` 来源。网页、App 和 Claude Code 的用量都包含在内。

- 手机「设置 → AI 额度来源」选择 Kindle 和手机显示 Codex 还是 Claude。两个来源分开保存，互不覆盖；旧的 Codex 采集不带来源标记，仍按 Codex 处理。
- 刷新：在桌面 App 里打开这个仓库，说「更新 Kindle 额度」或运行 `/update-kindle-quota`。它调用 `get_usage`，再用 `scripts/push-claude-usage.mjs` 推送。脚本使用与 Codex 相同的采集凭据（`~/Library/Application Support/PapercalDashboard/collector-config.json`，只允许写入额度）；重新下载采集配置会同时替换两者的凭据。
- 读数在下一次推送前不会变化，界面标「截至 …」：15 分钟内算新鲜，12 小时内作为旧值照常显示，之后隐藏。缺任一窗口时脚本整体不推送，不会拼出半份读数。
- 定时：可以在桌面 App 里建一个定时任务反复运行上面的刷新。每次运行本身会花掉一点额度，只在桌面 App 开着、Mac 未休眠时执行。
- 回退：新版把 Codex 读数同时镜像在原来的位置，万一退回旧版本，Codex 仍能显示；Claude 来源只在新版中可见。
