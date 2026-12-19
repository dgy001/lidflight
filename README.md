# LID//FLIGHT

A WebGL flight experiment with two control paths. Fly with the keyboard in demo mode, or map MacBook chassis tilt and hinge angle to flight controls on supported hardware.

![View from a flight over a mountain valley in demo mode](docs/preview.webp)

## Try the sensor-free mode first

With Node.js 24, run

```sh
npm ci
npm run build
node server.mjs --demo
```

Open [127.0.0.1:43177](http://127.0.0.1:43177/). Press **R** to reset orientation. Stop the server with **Ctrl+C**. The original server supports LAN play and binds to all interfaces, so use a trusted network.

## MacBook sensor mode

传感器模式需要支持的 Apple Silicon MacBook 与 Xcode Command Line Tools。先阅读[运行手册](RUNBOOK.md)，再决定是否运行 `npm run play`。该命令会编译原生程序、复制运行文件并注册用户级后台服务。体验时坐稳，托住底座，避免拉扯屏幕或大幅倾斜设备。

[Sensor reader](native/macmotion.c) · [WebSocket bridge](server.mjs) · [Renderer and controls](src/main.js) · [Third-party notices](THIRD_PARTY_NOTICES.md)

The automated check builds the browser client and checks the server syntax. Physical sensor support must be tested on a compatible Mac.
