# ✈️ LID//FLIGHT

> **I turned an Apple Silicon MacBook's hidden lid & chassis tilt sensors into a physical 3D voxel dogfight flight stick.**
>
> *把一台 Apple Silicon MacBook 变成零外设、零漂移的 3D 物理飞行操纵杆。*

No external HOTAS. No camera. No cloud. Just a tiny macOS **IOKit** reader tapping directly into the Apple Silicon SPU accelerometer/gyroscope and the HID **Lid Angle Sensor**, streaming JSON Lines over a localhost WebSocket straight into a Three.js dogfight cockpit.

---

### 🤯 Wait—how does it actually work?

| Physical Gesture | Aircraft Control | Why It Feels Like Magic |
| :--- | :--- | :--- |
| **Tilt MacBook forward / back** | **Pitch** | 1:1 attitude lock — level the laptop, instant wings-level |
| **Tilt MacBook left / right** | **Roll** | Zero drift, zero accumulation |
| **Swivel MacBook on desk** | **Yaw / Heading** | Built-in SPU gyroscope tracks horizontal rotation |
| **Nudge screen hinge +20°** | **0–100% Afterburner** | The MacBook lid itself is your physical throttle lever |

```mermaid
flowchart LR
    A["MacBook SPU Accel / Gyro + Lid Angle HID"] -->|IOKit C Reader| B["native/macmotion.c (JSONL)"]
    B -->|Localhost WS| C["server.mjs (127.0.0.1)"]
    C -->|Real-time Attitude| D["Three.js Voxel Dogfight Engine"]
```

---

### 🚀 30-Second Takeoff

Double-click `play.command` on macOS, or run:

```bash
npm install
npm run play
```

1. Set your MacBook on a flat desk and click **"Zero & Takeoff"**.
2. Hold the bottom chassis lightly with both hands (please stay seated and don't grab the screen bezel!).
3. No Apple Silicon sensor? Run pure keyboard/mouse simulation mode:

```bash
npm run demo
```

*(Controls fallback: `WASD` / Arrows for pitch & roll, `Q`/`E` for yaw, `[` / `]` for throttle, `R` to re-zero, `F` fullscreen.)*

---

### 🔧 Compatibility & Safety

* Tested on **MacBook Air M4 (`Mac16,12`), macOS 15.6.1** (targets M2+ Apple Silicon SPU HID sensors & Lid Angle Sensor).
* These HID interfaces are undocumented internal Apple sensors and may change across macOS releases; if unavailable, the game gracefully falls back to keyboard controls.
* **Hardware safety:** Always support the MacBook from the base chassis with small, gentle tilts—never yank the display edge.
* Prior reverse-engineering credits are documented in [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).
