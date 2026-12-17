# LidFlight 运行与验收手册

最后验证：2026-08-25（Asia/Shanghai）

## 用户入口

双击 `play.command`，或在项目目录运行：

```sh
./play.command
```

它会依次完成网页构建、原生传感器构建、独立运行包同步、后台服务重启，并打开：

```text
http://127.0.0.1:43177/
```

运行包自动放在当前用户的 `Library/Application Support/LidFlight`，不依赖项目位于固定用户名或固定 Documents 路径。后台服务名为 `local.lidflight.bridge`。

## 硬件与权限

- 目标：带可用 Apple Silicon 运动传感器与开合角传感器的 MacBook。
- 需要 Node.js、clang、macOS IOKit/CoreFoundation。
- 原始传感器只通过本机标准输入和 `ws://127.0.0.1:43177/sensor` 进入游戏，不上传外网。
- 当前这台 Mac 的正式验证：`6-AXIS IMU · HINGE ONLINE`、`gyro-6axis`、开合角 115°；连续原始消息约每 20–50 ms 一条。
- 六轴 IMU 没有磁力计，绝对航向从当前归零方向开始；这是相对航向，不冒充指南针。

## 操作

- 倾斜整台 Mac：飞机一比一滚转、俯仰；滚转也会平滑改变航向。
- 改变屏幕开合角：连续控制推力。
- `R`：当前姿态归零。
- `Space`：机关枪；`X`：导弹。
- “翻转左右 / 翻转前后”：只在硬件安装方向确实相反时使用。
- 当前服务器保留联机、血量、武器与移动目标；AI 主动攻击暂时禁用。

## 当前世界版本

- 正式资源：`assets/index-DeSBM3nj.js`。
- 120 × 90 km 连续大陆级巨岛；200 km 海洋地平线。
- 三层连续地形：40 m 近景、256 m 大陆层、1040 m 地平线层。
- 约 30 km 外的 9.4 km 主峰、雨林台地与峡谷、独立火山环岛与内湖。
- 4 座 2.6–5.2 km 实体天空岛，带 16–24 m 树和瀑布。
- 一只翼展 1.12 km 的移动空中巨物，带 2.4 m 鸟群比例尺，约 5.8 分钟绕行一圈。

## 有效验收入口

普通硬件入口：

```text
http://127.0.0.1:43177/
```

固定位置仅用于世界几何截图；它不会改变正常游戏：

```text
/?pilot=keyboard&freeze=1
/?pilot=keyboard&freeze=1&qa-pos=16500,5200,-18000&heading=0&pitch=0
/?pilot=keyboard&freeze=1&qa-pos=16500,5000,-29000&heading=180&pitch=0
/?pilot=keyboard&freeze=1&qa-pos=0,3200,-42000&heading=180&pitch=-5
/?pilot=keyboard&freeze=1&qa-pos=0,12000,60000&heading=-48&pitch=-15
```

关键证据在 `output/playwright/continental-world/`：

- `production-real-sensor.png`：正式服务与真实传感器。
- `final-spawn.png`：出生盆地与完整深度层。
- `approach-15km.png`：飞入主峰路线。
- `final-return-ocean.png`：主峰背面返回海洋。
- `ocean-caldera-birdseye-fixed.png`：大海、主大陆与独立火山岛。
- `final-sky-front.png` / `final-sky-back.png`：同一实体天空岛正反面。
- `final-colossus.png`：移动巨物与山体比例。

最终正式稳态采样：P95 17.4 ms、P99 17.7 ms、最大 28.1 ms、240 帧中 1 帧超过 25 ms；浏览器警告与错误均为 0。

## 恢复点与失效条件

大陆重构前快照：

```text
backups/2026-08-25-pre-continental-rebuild/lidflight-pre-continental.tgz
SHA-256 790166e5e6875d4cb4142e50af1272b8aa727d3c46ccf04c3214642f657e665a
```

快照已通过 gzip 完整性、目录清单和哈希检查。恢复时先解压到新的临时目录核对，不覆盖当前工作区。

以下变化需要重新验收：macOS 大版本、Apple 传感器设备名/IOKit 接口、Three.js/Vite 版本、地形 LOD 尺寸、透明云实例数、相机映射或 launchd 运行包结构。浏览器若仍显示旧资源，重新运行 `play.command` 并确认首页引用的哈希资源与本手册一致。

尚未声明：没有在第二台 Apple Silicon MacBook 上做过安装验收，因此不声称所有其他型号已经通过；本次用户对最终“巨构感”的主观验收也仍待本人试玩。
