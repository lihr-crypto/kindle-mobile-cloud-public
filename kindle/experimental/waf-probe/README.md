# 原生全屏诊断 V5（仍未完成设备验收）

正式网页保持版本10，正式Start与个人配置不变；本目录不进入公开安装包。V4故障入口已经移除。V5由独立的`Papercal-Inspect`启动，运行一次即重新写入DISABLED；源码默认禁用，安装时仅为这一轮开启。

## 已定位的崩溃

V4的window-tool在设备identify阶段SIGSEGV。已用设备实际glibc2.20和X11库在隔离QEMU ARM环境复现：无参数、PID1/PID2均返回139；GDB显示动态加载器向0x103e4写入，尚未到main。

LLD原产物将.ARM.exidx放在DT_REL与DT_JMPREL之间。glibc2.20的[dynamic-link.h](https://github.com/bminor/glibc/blob/glibc-2.20/elf/dynamic-link.h#L125-L136)在立即绑定时将两段长度相加，进而误读中间的unwind数据。native/relocations.ld调整顺序，verify-native.mjs在构建时直接检查实际ELF的两段必须相邻。回归测试先在旧产物失败，再在新产物通过。

修正版在同一设备库下正常返回64/68；Xvfb合成窗口下完成进程文件/cmdline/PID归属、缺失ID补全、PC:N双标题更新，以及错误PID/窗口/外部应用拒绝；包含设备libenvload预载的启动检查也通过。这是电脑仿真证据，尚不替代实际Kindle运行。

## 本轮检查

1. 两个无界面原生自检必须返回64和68；失败即恢复正式网页，不启动测试窗口。
2. 等Scriptlet释放后才启动自己的Mesquite应用，记录修改前后的窗口树、可见8bit画面和JS解码数据。
3. 只允许L:A/N:application且厂商Mesquite文件、唯一-l应用参数、窗口_NET_WM_PID全部匹配自己的测试ID；其他应用及重复标记拒绝。
4. 采集完成自动调用Papercal-Recover恢复正式网页。独立45秒保护程序、会话和日志均放在RAM，USB目录不可用也可请求Home；仅作用于自己仍在前台的会话。

设备输出在`/extensions/papercal-dashboard/state/waf-probe/`。只读FBIOGET和可见framebuffer，不写framebuffer、不读整个虚拟缓冲区，不修改stock浏览器、系统服务、沙箱或休眠。厂商库/引擎只留私有.state，不公开分发。

## 构建

`node build-native.mjs`使用官方SHA核验的Zig0.14.1，目标arm-linux-gnueabihf.2.17/cortex_a9；PAPERCAL_ZIG可覆盖编译器路径。X11占位DSO只用于链接，不安装到设备。`node build.mjs`内嵌PNG与JS。

整屏、图像可见、顶部面板恢复、手动退出和休眠唤醒仍需设备验证；修复启动崩溃不等于这些项目已通过。
