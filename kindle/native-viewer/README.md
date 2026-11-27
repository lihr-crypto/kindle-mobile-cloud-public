# 独立图片窗口 native-viewer v3

目标：保留已有1072×1448两页PNG、手机编辑和当前清单，改用受系统窗口管理的X11窗口显示；不使用Mesquite或直接写framebuffer，不停止GUI、沙箱、休眠等系统服务。正式Dashboard（日常工作台）以run模式调用bin/native.sh，没有时长限制；浏览器备用放在屏内菜单。

已通过设备测试的90秒trial模式仍可供开发诊断；正式run模式持续运行，点画面展开六按钮菜单，支持天气/事项/手机选页/刷新/浏览器/退出，不缩小底图。前三项和刷新通过私有RAM原子命令文件交给控制器；只接收固定枚举值，切页会取消旧下载防止旧图覆盖新页。浏览器按钮返回专用42状态，在清理自己的进程后由主入口安排已验证的浏览器交接。菜单10秒收起。主程序创建窗口前设置L:A/N:application/自己的ID/PC:N，监听Expose、Visibility和Configure事件补画；失败的新PNG保留最后有效图，后台每60秒只下载当前页到私有缓存，长期设备凭据仍只进入curl stdin。current模式跟随手机选页，weather/work模式使用对应固定端点。

二进制优先复制到RAM运行；若固件禁止RAM执行，则使用自有安装路径，不改挂载权限。下载、等待和保护进程在退出时回收。保护进程仅对/proc/PID/exe精确匹配当前自有二进制的进程发TERM。原生退出后等待Scriptlet收尾，仅当仍在本启动器/自己的应用时请求主页，避免打断用户随后打开的其他应用。这个行为已做桌面Shell进程测试；Kindle触摸/系统面板/睡眠仍需实测。

## 验证

实际设备glibc2.20/X11/libenvload，QEMU ARM+Cortex-A9，隔离Xvfb：

- 8bit和24bit实际绘制后读回像素，mismatches=0。
- 遮挡解除触发Expose、缩放到536×724、无效替换保留旧图、有效替换更新，最终像素读回一致。
- 实际X11 ButtonPress点按展开/关闭，正常退出。
- ELF布局继续受verify-native.mjs约束，防止旧加载器再次误读.ARM.exidx。

以上是模拟环境检查；全屏、唤醒与耗电需在目标设备上另行验证。不要分发厂商库、设备日志或个人画面。

## 构建与依赖

在仓库根目录运行`node kindle/native-viewer/build-toolbar.mjs`与`node kindle/native-viewer/build.mjs`，使用已核验的Zig0.14.1；用 PAPERCAL_DEVICE_SYSROOT 指向自己的设备 sysroot；也可设置 PAPERCAL_ZIG 和 PAPERCAL_X11_HEADERS。X11开发头文件在work/toolchains/xorg-headers，设备已提供libX11.so.6作为链接接口；运行时不捆绑厂商DSO、不设置rpath。构建去除本机绝对源路径。显示协议参考kterm的原生窗口标题与Xlib。

PNG解码使用上游[nothings/stb](https://github.com/nothings/stb/blob/master/stb_image.h)的stb_image v2.30，仅编译PNG，保留源文件末尾MIT/Public Domain授权。当前vendored文件SHA256为594c2fe35d49488b4382dbfaec8f98366defca819d916ac95becf3e75f4200b3。


## 会话内保持唤醒

原生VisibilityNotify写入私有RAM可见性标记；独立保活子进程仅在窗口可见且powerd.state=active时，通过touchScreenSaverTimeout重置闲置计时，间隔30秒。该接口亦由[KOReader的resetT1Timeout](https://github.com/koreader/koreader/blob/master/frontend/device/kindle/powerd.lua)使用；不设置preventScreenSaver/disableScreenOff或screenSaverTimeout，不调前光。手动休眠、窗口完全遮挡或退出时不保活。每个LIPC命令有独立3秒等待上限，退出会回收命令/等待进程，防止它们阻塞退出或遗留。awake.log记录状态变化及退出时成功次数；本机模拟不能代替当前固件的实际保活与一小时以上验收。
