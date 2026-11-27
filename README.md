# 日常工作台：手机直连版

手机流量与 Wi-Fi 均可访问的公网 HTTPS 版本，不需要账号或登录页面。默认地区是东京示例坐标，采用黑白宋体、无卡片布局。与原来 Mac 上运行的 `kindle-dashboard` 独立部署；此版本没有复制本机私人数据、登录凭据或已保存的清单。

## 使用

首次打开会自动创建一份云端清单，此浏览器之后会记住它。直接在“事项”中新增、编辑、勾选完成或重新打开；截止日期会在月历中标点。服务与持久化清单运行在云端，Mac 关机不影响天气和待办。

在“设置 → 保存专属链接”中保存链接。换手机或清理浏览器数据后，用该链接恢复同一份清单。拥有此链接的人可编辑清单，因此应保存到自己的备忘录。没有链接时仍可创建新清单，原清单不被删除。可下载 JSON 备份保存数据。

网页公开可打开，私人清单通过随机 256 位访问连接隔离；数据库保存访问凭据的 SHA-256，云端 API 的 Cookie 为 HttpOnly，HTTPS 下启用 Secure。链接放在 fragment 中，进入后立即交换连接并移除 fragment。网页源代码不包含任何用户凭据。

PWA 支持添加到主屏幕；Service Worker 仅缓存静态外壳，API、待办、额度不进入缓存。天气优先使用 Open-Meteo，服务失败时切换到 MET Norway。两个上游使用 D1 共享缓存，失败退避十五分钟；MET Norway 尊重 Expires 与 If-Modified-Since。手机关闭后，Kindle 请求仍能触发云端天气更新，无需 Mac 运行天气服务。备用源为预报，界面明确标注；其降雨柱按毫米和时间跨度显示，未知概率不会变成零。超过两小时的旧数据不再作为当前天气显示。Open-Meteo 浏览器 CORS 备用路径仍保留，普通 HTTPS GET 不携带清单凭据。

天象与日历在云端计算。手机设置开启位置跟随并授权后，网页前台会更新地名、天气和天象；锁屏/后台暂停，回到前台恢复，关闭后保留最后位置。保存固定地区可关闭跟随。地名查询由手机直连[BigDataCloud](https://www.bigdatacloud.com/docs/article/why-is-reverse-geocoding-api-free)，仅传递当前授权的位置，未授权时继续使用固定地区。

Apple 提醒事项和 Apple 日历同步按用户决定保持关闭。

## 默认地区

新清单的默认地区是东京（示例）。要换成自己的地区，在 Worker 的环境变量里设置 `DEFAULT_LOCATION`（JSON），不要写进仓库：

```json
{"name":"你的地区名","latitude":35.68,"longitude":139.69,"timeZone":"Asia/Tokyo"}
```

## AI 额度

网站无需账号，但真实 Codex 额度仍需已登录的 CLI 采集端。未接入时显示“待连接”，不会公开或借用其他人的额度。可在“设置 → 下载采集配置”中下载仅能提交本清单额度的配置，再在自己的采集主机运行：

```sh
chmod 600 /absolute/path/collector-config.json
node scripts/push-quota.mjs /absolute/path/collector-config.json --once
```

移除 `--once` 后每五分钟采集一次。CLI 只读 `account/rateLimits/read`，不启动模型任务。采集端停机后显示最后读数与时间，10 分钟后旧值、30 分钟后停止显示当前比例。只迁移天气与待办不等于已经满足 AI 额度采集端的独立常开要求。配置文件不要上传到 Git 或分享；再次下载配置会更新该清单的采集凭据。

安装与后台采集说明见 [额度采集配置](docs/QUOTA_SETUP.md)。采集主机需要保持在线；不要上传私有配置。

## Kindle 接入

正式入口使用独立X11窗口显示云端两页PNG。PW4/5.18.1.1.1已实机确认完整1072×1448画面、分钟更新、触摸退出和重复启动；正式入口取消测试版90秒限制。正式版两轮短时关屏唤醒已通过；长时间深度休眠和耗电仍待实际使用观察。

书库只保留`Dashboard.sh`（日常工作台），默认跟随手机选页。点画面显示临时菜单：天气、事项、手机选页、刷新、浏览器备用、退出。图片由系统管理的窗口持有，不直接写framebuffer。旧书库快捷入口和失败测试目录可先备份再移出设备；个人配置、清单和其他书籍保留。

手机设置生成的`dashboard.conf`保存在扩展中。下载凭据只经curl stdin传递，正常验证HTTPS；图片每分钟更新，失败保留最后有效图。首次无缓存会先下载当前页。Dashboard原生窗口可见时会定期重置闲置计时以保持显示，退出后停止；保留电源键手动休眠和当前前光亮度，不改系统闲置时长。该路径不停止GUI或powerd、不禁用沙箱。首次安装/更新需要USB，之后Kindle通过家庭Wi-Fi或手机热点联网，手机可使用流量。

完整步骤见[docs/KINDLE_SETUP.md](docs/KINDLE_SETUP.md)，本机编译见[kindle/native-viewer/README.md](kindle/native-viewer/README.md)，验证方法见[开发说明](DEVELOPMENT_STATUS.md)。公开安装包只包含自有原生程序与配置模板，不含账户凭据、厂商库或私人画面。

## 本机开发与检查

本项目使用 Sites Vinext starter，持久化为 Cloudflare D1。迁移仅包含表结构，未写入示例数据。Hosted 数据库与本机预览数据库相互独立。

```sh
npm run check
npm run dev -- --port 5174 --hostname 127.0.0.1
```

发布使用 Sites 的 source workflow、build helper 和版本部署工具。`.openai/hosting.json` 中的示例项目 ID 需替换为自己的配置。不得将 `.wrangler/`、`.sites-runtime/`、输出截图或采集配置上传到源仓库。验证方法见 [DEVELOPMENT_STATUS.md](DEVELOPMENT_STATUS.md)。

天气数据来源 [Open-Meteo](https://open-meteo.com/en/docs)，官方 [README](https://github.com/open-meteo/open-meteo) 列明支持浏览器 CORS；天文计算使用 Astronomy Engine（MIT）；Codex 采集器来自 softmutiny/kindle-ai-quota-dashboard，许可在 `licenses/codex-upstream-MIT.txt`。

MET Norway 数据按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 使用，本工作台解析并重排显示。依据 [数据模型](https://docs.api.met.no/doc/locationforecast/datamodel.html) 与 [服务条款](https://docs.api.met.no/doc/TermsOfService) 保留来源、缓存和缺失变量。

> **占位符说明**：文档、清单和代码里的 `dashboard.example.com`、`travel.example.com`、`dashboard.example.invalid`、`appgprj_REPLACE_WITH_YOUR_PROJECT_ID` 都是示例值。部署前请换成你自己的公开域名和项目 ID；`dashboard.example.com/app-icons/` 指的是你自己部署的公开工作台（见 kindle-mobile-cloud 的 `public/app-icons/`）。
