import * as THREE from 'three';
import './style.css';

const $ = (selector) => document.querySelector(selector);
const clamp = THREE.MathUtils.clamp;
const lerp = THREE.MathUtils.lerp;
const rad = THREE.MathUtils.degToRad;
const deg = THREE.MathUtils.radToDeg;

const ui = {
  canvas: $('#flight-canvas'),
  sensorState: $('#sensor-state'),
  sensorLabel: $('#sensor-label'),
  sensorDetail: $('#sensor-detail'),
  roll: $('#roll-value'),
  pitch: $('#pitch-value'),
  yaw: $('#yaw-value'),
  lid: $('#lid-value'),
  throttle: $('#throttle-fill'),
  power: $('#power-label'),
  mach: $('#mach-value'),
  speed: $('#speed-value'),
  altitude: $('#altitude-value'),
  heading: $('#heading-value'),
  position: $('#target-distance'),
  score: $('#score-value'),
  combo: $('#combo-value'),
  best: $('#best-value'),
  hullFill: $('#hull-fill'),
  hullReadout: $('#hull-readout'),
  coursePointer: $('#course-pointer'),
  battleStatus: $('#battle-status'),
  fire: $('#fire-button'),
  missile: $('#missile-button'),
  invite: $('#invite-button'),
  shockwave: $('#shockwave'),
  damageFlash: $('#damage-flash'),
  weaponFlash: $('#weapon-flash'),
  hitMarker: $('#hit-marker'),
  combatCallout: $('#combat-callout'),
  combatKicker: $('#combat-kicker'),
  combatLabel: $('#combat-label'),
  targetHpFill: $('#target-hp-fill'),
  rollDirection: $('#roll-direction-button'),
  pitchDirection: $('#pitch-direction-button'),
  headingReset: $('#heading-button'),
  fullscreen: $('#fullscreen-button'),
  toast: $('#toast'),
};

const sensor = {
  lid: 100,
  accel: [0, 0, -1],
  gyro: [0, 0, 0],
  revision: 0,
  accelerometerAvailable: false,
  gyroscopeAvailable: false,
  lidAvailable: false,
  lastUpdate: 0,
};

const pageOptions = new URLSearchParams(location.search);
const keyboardPilot = pageOptions.get('pilot') === 'keyboard'
  || !['127.0.0.1', 'localhost', '::1'].includes(location.hostname);
const freezeFlightForVisualQa = pageOptions.get('freeze') === '1';
const requestedQaPosition = (pageOptions.get('qa-pos') || '').split(',').map(Number);
const qaPosition = freezeFlightForVisualQa
  && requestedQaPosition.length === 3
  && requestedQaPosition.every(Number.isFinite)
  ? requestedQaPosition
  : null;
const qaPitch = Number(pageOptions.get('pitch')) || 0;

let toastTimer = 0;
let socketWasLive = false;

function isLive() {
  return !keyboardPilot && sensor.accelerometerAvailable && performance.now() - sensor.lastUpdate < 1400;
}

function showToast(message) {
  ui.toast.textContent = message;
  ui.toast.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ui.toast.classList.remove('is-visible'), 1700);
}

function updateConnectionUI() {
  if (keyboardPilot) {
    ui.sensorState.classList.add('is-online');
    ui.sensorLabel.textContent = '键盘飞行员已就位';
    ui.sensorDetail.textContent = 'WASD TILT · QE YAW';
    return;
  }
  const live = isLive();
  ui.sensorState.classList.toggle('is-online', live);
  ui.sensorLabel.textContent = live ? '本机姿态正在飞行' : '等待本机姿态';
  ui.sensorDetail.textContent = live
    ? `${sensor.gyroscopeAvailable ? '6-AXIS IMU' : 'GRAVITY ONLY'} · ${sensor.lidAvailable ? 'HINGE ONLINE' : 'NO HINGE'}`
    : 'LOCAL BRIDGE';
  if (live && !socketWasLive) showToast('体素世界已连接 · 自由飞行');
  socketWasLive = live;
}

function connectSensor() {
  if (keyboardPilot) {
    updateConnectionUI();
    return;
  }
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const socket = new WebSocket(`${protocol}//${location.host}/sensor`);
  socket.addEventListener('message', (event) => {
    let payload;
    try { payload = JSON.parse(event.data); } catch { return; }
    if (payload.type === 'status') {
      sensor.accelerometerAvailable = Boolean(payload.accelerometer);
      sensor.gyroscopeAvailable = Boolean(payload.gyroscope);
      sensor.lidAvailable = Boolean(payload.lid);
    }
    if (payload.type === 'sensor') {
      sensor.lid = Number.isFinite(Number(payload.lid)) ? Number(payload.lid) : sensor.lid;
      sensor.accel = Array.isArray(payload.accel) ? payload.accel.map(Number) : sensor.accel;
      sensor.gyro = Array.isArray(payload.gyro) ? payload.gyro.map(Number) : sensor.gyro;
      sensor.accelerometerAvailable = payload.accelerometerAvailable !== false;
      sensor.gyroscopeAvailable = Boolean(payload.gyroscopeAvailable);
      sensor.lidAvailable = payload.lidAvailable !== false && sensor.lid >= 0;
      sensor.lastUpdate = performance.now();
      sensor.revision += 1;
    }
    updateConnectionUI();
  });
  socket.addEventListener('close', () => {
    sensor.accelerometerAvailable = false;
    sensor.gyroscopeAvailable = false;
    updateConnectionUI();
    setTimeout(connectSensor, 900);
  });
  socket.addEventListener('error', () => socket.close());
}

const renderer = new THREE.WebGLRenderer({ canvas: ui.canvas, antialias: true, logarithmicDepthBuffer: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight, false);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.AgXToneMapping;
renderer.toneMappingExposure = 1.18;

const scene = new THREE.Scene();
// The inverse-curvature world is meant to reveal terrain far beyond an Earth
// horizon. Keep the first 260 km crisp, then use only a long atmospheric fade
// so the rising far body remains readable almost a thousand kilometres away.
scene.fog = new THREE.Fog(0xbcc8c0, 420000, 6000000);

// A wide action-camera lens makes distant landforms look deceptively small.
// Keep the scenic flight lens long enough for the massif to occupy the frame,
// then add only a restrained FOV expansion at afterburner speed.
const CRUISE_FOV = 60;
const AFTERBURNER_FOV = 66;
const camera = new THREE.PerspectiveCamera(CRUISE_FOV, innerWidth / innerHeight, 0.5, 6600000);
document.documentElement.dataset.scaleFov = `${CRUISE_FOV}-${AFTERBURNER_FOV}deg-vertical`;
scene.add(camera);
const qaCenterRaycaster = new THREE.Raycaster();
const qaScreenCenter = new THREE.Vector2(0, 0);
let qaCenterRaycastCaptured = false;

function captureQaCenterHit() {
  if (!qaPosition || qaCenterRaycastCaptured) return;
  qaCenterRaycaster.setFromCamera(qaScreenCenter, camera);
  const hit = qaCenterRaycaster.intersectObjects(scene.children, true)
    .find((intersection) => {
      if (intersection.object.isPoints) return false;
      let ancestor = intersection.object;
      while (ancestor) {
        if (!ancestor.visible) return false;
        ancestor = ancestor.parent;
      }
      return true;
    });
  if (!hit) return;
  let namedObject = hit.object;
  while (namedObject && !namedObject.name && namedObject.parent) namedObject = namedObject.parent;
  document.documentElement.dataset.qaCenterHit = namedObject?.name || hit.object.type;
  document.documentElement.dataset.qaCenterHitDistance = hit.distance.toFixed(1);
  qaCenterRaycastCaptured = true;
}

function makeSky() {
  return new THREE.Mesh(
    new THREE.SphereGeometry(6500000, 48, 28),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        zenith: { value: new THREE.Color(0x355f7c) },
        horizon: { value: new THREE.Color(0xd6cdb6) },
        low: { value: new THREE.Color(0x7f8980) },
        sunDir: { value: new THREE.Vector3(-0.12, 0.14, -0.983).normalize() },
      },
      vertexShader: 'varying vec3 vP; void main(){vP=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: `
        varying vec3 vP; uniform vec3 zenith; uniform vec3 horizon; uniform vec3 low; uniform vec3 sunDir;
        void main(){vec3 n=normalize(vP);float h=n.y;vec3 upper=mix(horizon,zenith,smoothstep(.01,.62,h));
        vec3 lower=mix(low,horizon,smoothstep(-.25,.025,h));vec3 color=h>=0.?upper:lower;
        float sunFacing=max(dot(n,sunDir),0.);float warmHalo=pow(sunFacing,4.);float halo=pow(sunFacing,15.);float disc=smoothstep(.99945,.99976,sunFacing);
        color+=vec3(1.,.54,.2)*warmHalo*.31+vec3(1.,.76,.42)*halo*.46+vec3(1.,.94,.72)*disc*.94;gl_FragColor=vec4(color,1.);}
      `,
    })
  );
}
const sky = makeSky();
scene.add(sky);
document.documentElement.dataset.vistaMethod = 'pure-realtime-3d / procedural-landscape';

scene.add(new THREE.HemisphereLight(0xe4f2f4, 0x41382b, 0.72));
scene.add(new THREE.AmbientLight(0xc8d4cf, 0.1));
const sunlight = new THREE.DirectionalLight(0xffc77f, 3.65);
sunlight.position.set(-280, 520, 180);
const sunlightTarget = new THREE.Object3D();
scene.add(sunlightTarget, sunlight);
sunlight.target = sunlightTarget;
const valleyFillTarget = new THREE.Object3D();
const valleyFill = new THREE.DirectionalLight(0xcfe8ee, 1.08);
scene.add(valleyFillTarget, valleyFill);
valleyFill.target = valleyFillTarget;

const sun = new THREE.Mesh(
  new THREE.SphereGeometry(34, 24, 16),
  new THREE.MeshBasicMaterial({ color: 0xfff0a3, fog: false })
);
sun.position.set(-520, 590, -980);
scene.add(sun);

// One world unit is treated as one metre by the flight model and HUD. A
// two-metre voxel keeps trees near 9–11 m instead of the previous 35–43 m.
const BLOCK = 2;
const CHUNK_BLOCKS = 32;
const CHUNK_WORLD = BLOCK * CHUNK_BLOCKS;
// The 184 m detailed radius matches the close LOD cutout. A third full chunk
// ring doubled draw calls while sitting behind the already detailed terrain
// sheet; two rings preserve every visible two-metre block around the aircraft.
const CHUNK_RADIUS = 2;
const WATER_LEVEL = 5;
// This is not a regional mountain enlarged for the camera. The authored body
// spans roughly 60,000 km summit-to-abyss along its climb axis and 30,000 km
// vertically. The visible 315 km clipmap is therefore less than one percent
// of the mountain, while local voxels and trees remain true metre-scale cues.
const WORLD_MOUNTAIN_SLOPE = 0.38;
const WORLD_MOUNTAIN_MIN_HEIGHT = -6500000;
const WORLD_MOUNTAIN_MAX_HEIGHT = 8500000;
// The reference radius is Earth-sized, but its sign is reversed: distant land
// rises rather than falling below a horizon. This value is used in the actual
// terrain height, so voxels, trees, physics, and all LODs share one surface.
const PLANET_RADIUS_METRES = 6371000;
const blockGeometry = new THREE.BoxGeometry(BLOCK, BLOCK, BLOCK);
const blockMaterials = {
  grass: new THREE.MeshLambertMaterial({ color: 0x405f3d }),
  meadow: new THREE.MeshLambertMaterial({ color: 0x68784d }),
  jungle: new THREE.MeshLambertMaterial({ color: 0x244632, emissive: 0x09150f, emissiveIntensity: 0.07 }),
  sand: new THREE.MeshLambertMaterial({ color: 0xb79b68 }),
  stone: new THREE.MeshLambertMaterial({ color: 0x75685e, emissive: 0x241e1a, emissiveIntensity: 0.13 }),
  snow: new THREE.MeshLambertMaterial({ color: 0xe7e2d4, emissive: 0x3d3b35, emissiveIntensity: 0.11 }),
  alpine: new THREE.MeshLambertMaterial({ color: 0x394f40, emissive: 0x0b1711, emissiveIntensity: 0.07 }),
  dirt: new THREE.MeshLambertMaterial({ color: 0x765944, emissive: 0x1f1711, emissiveIntensity: 0.1 }),
  trunk: new THREE.MeshLambertMaterial({ color: 0x654b36 }),
  leaves: new THREE.MeshLambertMaterial({ color: 0x244f37 }),
};
const chunks = new Map();
const chunkBuildQueue = [];
const queuedChunkKeys = new Set();
let neededChunkKeys = new Set();
const dummy = new THREE.Object3D();
let lastChunkX = Number.NaN;
let lastChunkZ = Number.NaN;

function fract(value) { return value - Math.floor(value); }
function hash2(x, z) { return fract(Math.sin(x * 127.1 + z * 311.7) * 43758.5453123); }
function smooth(value) { return value * value * (3 - 2 * value); }

function valueNoise(x, z) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = smooth(fract(x));
  const fz = smooth(fract(z));
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return lerp(lerp(a, b, fx), lerp(c, d, fx), fz);
}

function fbm(x, z) {
  let total = 0;
  let amplitude = 0.58;
  let frequency = 0.028;
  for (let octave = 0; octave < 4; octave += 1) {
    total += (valueNoise(x * frequency, z * frequency) * 2 - 1) * amplitude;
    frequency *= 2.07;
    amplitude *= 0.5;
  }
  return total;
}

function mountainField(gx, gz, cellSize, seed, minHeight, heightRange, minRadius, radiusRange) {
  const homeX = Math.floor(gx / cellSize);
  const homeZ = Math.floor(gz / cellSize);
  let peak = 0;

  for (let offsetX = -1; offsetX <= 1; offsetX += 1) {
    for (let offsetZ = -1; offsetZ <= 1; offsetZ += 1) {
      const cellX = homeX + offsetX;
      const cellZ = homeZ + offsetZ;
      const centerX = (cellX + 0.5 + (hash2(cellX + seed, cellZ - seed) - 0.5) * 0.54) * cellSize;
      const centerZ = (cellZ + 0.5 + (hash2(cellX - seed * 0.7, cellZ + seed * 1.3) - 0.5) * 0.54) * cellSize;
      const radius = minRadius + hash2(cellX + seed * 2.1, cellZ - seed * 1.7) * radiusRange;
      const height = minHeight + hash2(cellX - seed * 1.8, cellZ + seed * 2.4) * heightRange;
      const stretch = 0.72 + hash2(cellX + 17.3, cellZ - seed) * 0.56;
      const angle = hash2(cellX - 44.1, cellZ + seed * 3.2) * Math.PI;
      const dx = gx - centerX;
      const dz = gz - centerZ;
      const rotatedX = Math.cos(angle) * dx - Math.sin(angle) * dz;
      const rotatedZ = Math.sin(angle) * dx + Math.cos(angle) * dz;
      const distance = Math.hypot(rotatedX / radius, rotatedZ / (radius * stretch));
      if (distance >= 1) continue;

      const body = Math.pow(1 - distance, 0.92);
      const crags = (valueNoise(gx * 0.045 + seed, gz * 0.045 - seed) * 2 - 1) * Math.min(18, height * 0.035) * body;
      const ridges = 0.97 + Math.abs(valueNoise(gx * 0.018 - seed, gz * 0.018 + seed) * 2 - 1) * 0.055 * (1 - distance);
      peak = Math.max(peak, height * body * ridges + crags);
    }
  }
  return peak;
}

// One authored hero massif owns the end of the opening valley. The broad base,
// lower shoulders and single dominant crown are deliberately hierarchical:
// when every procedural peak has the same importance, none of them feels big.
function monumentalMassif(gx, gz) {
  const lobes = [
    [120, -15000, 4200, 5600, 6500, 0.64],
    [-5200, -16600, 2920, 4900, 5900, 0.74],
    [5500, -17100, 3080, 5100, 6100, 0.72],
    [-3100, -21700, 3440, 5400, 7000, 0.7],
    [6100, -23100, 3280, 5200, 6800, 0.71],
  ];
  let height = 0;
  for (let index = 0; index < lobes.length; index += 1) {
    const [cx, cz, peak, radiusX, radiusZ, profile] = lobes[index];
    const distance = Math.hypot((gx - cx) / radiusX, (gz - cz) / radiusZ);
    if (distance >= 1) continue;
    const body = Math.pow(1 - distance, profile);
    const angle = Math.atan2((gz - cz) / radiusZ, (gx - cx) / radiusX);
    // Deep radial erosion is part of the silhouette, not a color trick. Broad
    // buttresses catch the sun while ravines remain real valleys in the mesh.
    const erosionPhase = valueNoise(gx * 0.0028 + index * 13, gz * 0.0028 - index * 21) * 2.4;
    const ridgeWave = Math.abs(Math.sin(angle * (5 + index % 3) + distance * 8.4 + erosionPhase));
    const ridgeFan = 0.7 + Math.pow(ridgeWave, 0.48) * (0.36 + distance * 0.13);
    const shoulderNoise = Math.abs(valueNoise(gx * 0.005 + index * 19, gz * 0.005 - index * 27) * 2 - 1);
    const shoulder = 0.9 + shoulderNoise * 0.14;
    const hangingValleys = Math.pow(1 - ridgeWave, 4) * peak * 0.13 * THREE.MathUtils.smoothstep(distance, 0.15, 0.88);
    const cirques = valueNoise(gx * 0.016 - 70, gz * 0.016 + 130) * Math.min(64, peak * 0.038) * body;
    height = Math.max(height, peak * body * ridgeFan * shoulder - hangingValleys - cirques);
  }
  // A broad crown prevents the old row of equal, thin needles. It rises more
  // than six real kilometres above the trees but still has kilometres of
  // shoulder beneath it, so it reads as a massif rather than a cone.
  const crownDistance = Math.hypot((gx + 80) / 3300, (gz + 15500) / 4300);
  if (crownDistance < 1) {
    const crownAngle = Math.atan2((gz + 15500) / 4300, (gx + 80) / 3300);
    const crownRibs = Math.pow(Math.abs(Math.sin(crownAngle * 7 + crownDistance * 9.5)), 0.58);
    const crown = 4700 * Math.pow(1 - crownDistance, 0.52)
      * (0.82 + crownRibs * 0.22)
      * (0.94 + Math.abs(valueNoise(gx * 0.008 - 18, gz * 0.008 + 61) * 2 - 1) * 0.09);
    height = Math.max(height, crown);
  }

  // Carve a physical U-shaped glacial trough through the foreground wall.
  // Seeing its floor, two side walls, cloud belt and summit at once supplies
  // the depth stack that a single uninterrupted slope can never communicate.
  const depth = -gz;
  const troughPresence = THREE.MathUtils.smoothstep(depth, 7200, 10800)
    * (1 - THREE.MathUtils.smoothstep(depth, 23800, 27000));
  const troughCenter = Math.sin((gz + 9200) * 0.0003) * 520;
  const troughHalfWidth = 620 + THREE.MathUtils.smoothstep(depth, 7200, 23800) * 980;
  const trough = (1 - THREE.MathUtils.smoothstep(Math.abs(gx - troughCenter), troughHalfWidth, troughHalfWidth + 1100))
    * troughPresence;
  height *= 1 - trough * 0.88;
  return height;
}

// The opening flight passes through a colossal geological gate. Its inner
// faces rise abruptly only a few hundred metres from the river, creating the
// close-range occlusion and parallax that raw mountain-height numbers cannot.
function colossalGateway(gx, gz) {
  const depth = -gz;
  if (depth < 5000 || depth > 12800 || Math.abs(gx) > 7600) return 0;
  const center = Math.sin((gz + 5100) * 0.00042) * 260;
  const corridorDistance = Math.abs(gx - center);
  // The gateway is a kilometre-wide navigable valley, not a spawn wall. Its
  // sides arrive after a long open approach and can be flown around entirely.
  const opening = THREE.MathUtils.smoothstep(depth, 5200, 11000);
  const corridorHalfWidth = lerp(720, 1900, opening);
  if (corridorDistance < corridorHalfWidth) return 0;
  const corridorWall = THREE.MathUtils.smoothstep(corridorDistance, corridorHalfWidth, corridorHalfWidth + 760);
  const formations = [
    [-2900, -6900, 920, 2700, 4200],
    [-4700, -9800, 1320, 3600, 5100],
    [3300, -8200, 1080, 3100, 4600],
    [5600, -11300, 1540, 4200, 5600],
  ];
  let height = 0;
  for (let index = 0; index < formations.length; index += 1) {
    const [cx, cz, peak, radiusX, radiusZ] = formations[index];
    const distance = Math.hypot((gx - cx) / radiusX, (gz - cz) / radiusZ);
    if (distance >= 1) continue;
    const mass = Math.pow(1 - distance, 0.62);
    const buttresses = 0.88 + Math.abs(valueNoise(gx * 0.008 + index * 17, gz * 0.008 - index * 31) * 2 - 1) * 0.16;
    const terraces = 0.94 + Math.sin((gx + gz) * 0.014 + index) * 0.035;
    height = Math.max(height, peak * mass * buttresses * terraces);
  }
  const approach = THREE.MathUtils.smoothstep(-gz, 5000, 6100);
  const release = 1 - THREE.MathUtils.smoothstep(-gz, 11700, 12800);
  return height * corridorWall * approach * release;
}

// The main landmass is a true continental island: rainforest coast, an open
// river lowland and a northern glaciated range all share one continuous mesh.
function mainIslandStrength(gx, gz) {
  const coastWarpX = (valueNoise(gx * 0.00017 + 610, gz * 0.00017 - 330) - 0.5) * 2600;
  const coastWarpZ = (valueNoise(gx * 0.0002 - 240, gz * 0.0002 + 710) - 0.5) * 2200;
  const nx = (gx + coastWarpX) / 30000;
  const nz = (gz + 18000 + coastWarpZ) / 22500;
  const coastalFray = (valueNoise(gx * 0.00052 - 910, gz * 0.00052 + 520) - 0.5) * 0.12;
  const distance = Math.hypot(nx, nz) + coastalFray;
  return 1 - THREE.MathUtils.smoothstep(distance, 0.83, 1.035);
}

// A separate volcanic island sits across open ocean to the south-east. Its
// 24 km footprint, enclosed lagoon and high rim make it a destination that can
// be crossed, entered and circumnavigated instead of a distant silhouette.
function calderaIslandStrength(gx, gz) {
  const warpX = (valueNoise(gx * 0.00046 - 820, gz * 0.00046 + 190) - 0.5) * 1050;
  const warpZ = (valueNoise(gx * 0.00053 + 440, gz * 0.00053 - 730) - 0.5) * 860;
  const distance = Math.hypot((gx - 21500 + warpX) / 7200, (gz - 10500 + warpZ) / 6100);
  return 1 - THREE.MathUtils.smoothstep(distance, 0.76, 1.035);
}

function islandStrength(gx, gz) {
  return Math.max(mainIslandStrength(gx, gz), calderaIslandStrength(gx, gz));
}

function calderaRelief(gx, gz) {
  const dx = (gx - 21500) / 7200;
  const dz = (gz - 10500) / 6100;
  const distance = Math.hypot(dx, dz);
  if (distance >= 1.08) return 0;
  const outerMass = Math.pow(Math.max(0, 1 - distance), 0.68) * 520;
  const rim = THREE.MathUtils.smoothstep(distance, 0.28, 0.54)
    * (1 - THREE.MathUtils.smoothstep(distance, 0.72, 0.98));
  const radialRibs = 0.76 + Math.pow(Math.abs(Math.sin(Math.atan2(dz, dx) * 9 + distance * 12)), 0.52) * 0.36;
  return outerMass + rim * (820 + valueNoise(gx * 0.0013 + 92, gz * 0.0013 - 51) * 420) * radialRibs;
}

// The western rainforest province is a raised tableland cut by a navigable
// canyon. Waterfalls and forest can sit on its actual surface, and the plateau
// can be approached from every side.
function rainforestEscarpment(gx, gz) {
  const dx = (gx + 13500) / 6500;
  const dz = (gz + 10800) / 7800;
  const distance = Math.hypot(dx, dz);
  if (distance >= 1) return 0;
  const table = Math.pow(1 - distance, 0.48) * 1280;
  const shelves = 0.82 + Math.floor(valueNoise(gx * 0.00092 + 320, gz * 0.00092 - 440) * 5) * 0.045;
  const canyonCenter = -13700 + Math.sin((gz + 11000) * 0.00048) * 860;
  const canyonWidth = 220 + THREE.MathUtils.smoothstep(-gz, 3500, 18000) * 420;
  const canyon = 1 - THREE.MathUtils.smoothstep(Math.abs(gx - canyonCenter), canyonWidth, canyonWidth + 760);
  const canyonDepth = canyon * THREE.MathUtils.smoothstep(-gz, 2800, 6500)
    * (1 - THREE.MathUtils.smoothstep(-gz, 17700, 21000));
  return Math.max(0, table * shelves - canyonDepth * 1160);
}

function rainforestStrength(gx, gz, height = 0) {
  const humidity = valueNoise(gx * 0.0011 + 1220, gz * 0.0011 - 860);
  const wet = THREE.MathUtils.smoothstep(humidity, 0.27, 0.64);
  // A world-mountain has several inhabited atmospheric belts rather than one
  // privileged sea level. Repeating the temperate band every 12.4 vertical
  // kilometres keeps metre-scale forests visible as rulers far above and far
  // below the starting shelf without making the whole mountain green.
  const climateCycle = 6200;
  const wrappedAltitude = ((((height + climateCycle * 0.5) % climateCycle) + climateCycle) % climateCycle) - climateCycle * 0.5;
  const habitatBand = 1 - THREE.MathUtils.smoothstep(Math.abs(wrappedAltitude), 620, 1550);
  const shelter = 0.58 + THREE.MathUtils.smoothstep(
    valueNoise(gx * 0.00043 - 510, gz * 0.00043 + 720),
    0.24,
    0.78,
  ) * 0.42;
  return clamp(habitatBand * (0.42 + wet * 0.58) * shelter, 0, 1);
}

function smoothMountainTerrace(value, step) {
  const scaled = value / step;
  const whole = Math.floor(scaled);
  const transition = THREE.MathUtils.smoothstep(fract(scaled), 0.12, 0.88);
  return (whole + transition) * step;
}

const WORLD_AXIAL_NOISE_ORIGIN = valueNoise(913, -311);
const WORLD_PLANET_FOLD_ORIGIN = valueNoise(-151, 487);
const WORLD_CONTINENT_FOLD_ORIGIN = valueNoise(72, -219);
const WORLD_RIB_NOISE_ORIGIN = valueNoise(51, -83);

// This is no longer an island with mountains placed on top. It is a tiny local
// patch of one Earth-sized mountain: its planet-scale folds live hundreds to
// thousands of kilometres apart, while regional ravines and metre-scale
// surface detail are nested into the same continuous body.
function terrainHeight(gx, gz) {
  // The inhabited shoulder is long along the contour, broad toward the upper
  // mountain and deliberately narrow toward the abyss. From the opening route
  // this puts a rising planetary flank on one side and a genuine lower-world
  // drop on the other instead of making the settlement look like a plain.
  const shelfDistance = gz > 0
    ? Math.hypot(gx * 0.48, gz * 2.45)
    : Math.hypot(gx * 0.48, gz * 1.05);
  const worldReveal = THREE.MathUtils.smoothstep(shelfDistance, 1800, 35000);

  // The climb direction itself meanders on a multi-thousand-kilometre scale.
  // All large fields are anchored at the inhabited shelf so their enormous
  // absolute amplitudes cannot create an artificial wall beside the spawn.
  const axialWarp = (
    valueNoise(gx * 0.00000042 + 913, gz * 0.00000035 - 311)
    - WORLD_AXIAL_NOISE_ORIGIN
  ) * 620000
    + Math.sin(gx * 0.0000022 + Math.sin(gz * 0.0000008) * 1.7) * 105000;
  const climbCoordinate = -gz + axialWarp;
  const planetaryRise = climbCoordinate * WORLD_MOUNTAIN_SLOPE;

  // A single planetary shoulder is hundreds of kilometres deep. Smaller
  // ridges remain nested inside it, so the player sees land to fly through but
  // never sees the complete mountain feature that contains that land.
  const terraceCoordinate = smoothMountainTerrace(climbCoordinate, 120000);
  const terraces = (terraceCoordinate - climbCoordinate) * 0.14;
  const greatFold = (
    valueNoise(gx * 0.00000055 - 151, gz * 0.00000046 + 487)
    - WORLD_PLANET_FOLD_ORIGIN
  ) * 520000;
  const middleFold = (
    valueNoise(gx * 0.0000042 + 72, gz * 0.0000034 - 219)
    - WORLD_CONTINENT_FOLD_ORIGIN
  ) * 62000;
  const regionalFold = (
    valueNoise(gx * 0.000012 + 118, gz * 0.000010 - 73)
    - valueNoise(118, -73)
  ) * 10500;
  const ribPhase = gx * 0.0000075 + gz * 0.0000024
    + (valueNoise(gx * 0.0000032 + 51, gz * 0.0000028 - 83) - WORLD_RIB_NOISE_ORIGIN) * 5.4;
  const buttresses = Math.pow(Math.abs(Math.sin(ribPhase)), 2.15)
    * (9000 + THREE.MathUtils.smoothstep(Math.abs(climbCoordinate), 60000, 1200000) * 86000);

  // Narrow ravines cut through several strata at once. Their depth grows in
  // both directions away from the inhabited shoulder, exposing lower layers
  // without turning the approach into one close vertical wall.
  const ravineSignal = Math.abs(valueNoise(gx * 0.000055 - 660, gz * 0.000047 + 280) * 2 - 1);
  const ravines = Math.pow(1 - ravineSignal, 6.5)
    * (620 + THREE.MathUtils.smoothstep(Math.abs(climbCoordinate), 9000, 420000) * 11500);
  const shelfRoughness = fbm(gx * 0.72, gz * 0.72) * 38
    + Math.pow(Math.abs(valueNoise(gx * 0.0047 + 80, gz * 0.0047 - 40) * 2 - 1), 3) * 34;

  const worldBody = planetaryRise + terraces + greatFold + middleFold + regionalFold + buttresses - ravines + shelfRoughness;
  const worldX = gx * BLOCK;
  const worldZ = gz * BLOCK;
  const inverseCurvature = (worldX * worldX + worldZ * worldZ) / (2 * PLANET_RADIUS_METRES * BLOCK);
  // The game begins on one inhabited shoulder, not at the mountain's foot.
  // Its broad blend gives the player room to read 13–23 m trees before the
  // upper crown and lower abyss diverge over many kilometres of travel.
  const inhabitedShelf = 68
    + fbm(gx * 1.35, gz * 1.35) * 10
    + (valueNoise(gx * 0.0032 + 44, gz * 0.0032 - 91) - 0.5) * 22;
  return clamp(
    Math.floor(lerp(inhabitedShelf, worldBody, worldReveal) + inverseCurvature),
    WORLD_MOUNTAIN_MIN_HEIGHT,
    WORLD_MOUNTAIN_MAX_HEIGHT,
  );
}

function terrainWorldYAt(worldX, worldZ, clearance = 0) {
  return terrainHeight(worldX / BLOCK, worldZ / BLOCK) * BLOCK + clearance;
}

function topMaterialName(height, gx, gz) {
  const habitat = rainforestStrength(gx, gz, height);
  if (habitat > 0.58) return habitat > 0.73 ? 'jungle' : (hash2(gx * 3, gz * 3) > 0.5 ? 'grass' : 'meadow');
  if (habitat > 0.2) return 'alpine';
  const iceStrata = valueNoise(gx * 0.0008 + height * 0.0011 + 240, gz * 0.0008 - 170);
  if (height > 850 && iceStrata > 0.29) return 'snow';
  if (height < -8500 && iceStrata > 0.82) return 'snow';
  return Math.sin(height * 0.013 + gx * 0.0017 - gz * 0.0011) > 0.62 ? 'alpine' : 'stone';
}

function matrixAt(x, y, z, sx = 1, sy = 1, sz = 1) {
  dummy.position.set(x, y, z);
  dummy.scale.set(sx, sy, sz);
  dummy.rotation.set(0, 0, 0);
  dummy.updateMatrix();
  return dummy.matrix.clone();
}

function addInstances(group, matrices, material) {
  if (!matrices.length) return;
  const mesh = new THREE.InstancedMesh(blockGeometry, material, matrices.length);
  matrices.forEach((matrix, index) => mesh.setMatrixAt(index, matrix));
  mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
  mesh.computeBoundingSphere();
  group.add(mesh);
}

function beginChunkBuild(cx, cz) {
  const group = new THREE.Group();
  group.userData.chunkX = cx;
  group.userData.chunkZ = cz;
  group.position.set(cx * CHUNK_WORLD, 0, cz * CHUNK_WORLD);
  return {
    cx,
    cz,
    key: `${cx},${cz}`,
    group,
    nextCell: 0,
    tops: { grass: [], meadow: [], jungle: [], alpine: [], sand: [], stone: [], snow: [] },
    dirt: [],
    rockColumns: [],
    trunks: [],
    leaves: [],
  };
}

function buildChunkCell(build, cell) {
  const lx = Math.floor(cell / CHUNK_BLOCKS);
  const lz = cell % CHUNK_BLOCKS;
  const gx = build.cx * CHUNK_BLOCKS + lx;
  const gz = build.cz * CHUNK_BLOCKS + lz;
  const height = terrainHeight(gx, gz);
  const x = (lx + 0.5) * BLOCK;
  const z = (lz + 0.5) * BLOCK;
  const topY = (height + 0.5) * BLOCK;
  build.tops[topMaterialName(height, gx, gz)].push(matrixAt(x, topY, z));
  if (height !== 0) {
    // Positive terrain can still use the old filled mountain volume. Below
    // the inhabited datum, however, extruding a column back up to y=0 would
    // fill the open abyss and trap a high-flying camera inside solid geometry.
    // Give lower strata a shallow physical crust instead.
    const columnHeight = height > 0 ? height : 10;
    const columnCenterY = height > 0 ? height * BLOCK * 0.5 : (height - columnHeight * 0.5) * BLOCK;
    const column = matrixAt(x, columnCenterY, z, 1, columnHeight, 1);
    if (Math.abs(height) >= 40) build.rockColumns.push(column);
    else build.dirt.push(column);
  }

  const treeChance = hash2(gx + 912.4, gz - 417.8);
  const rainforest = rainforestStrength(gx, gz, height);
  const treeThreshold = rainforest > 0.35 ? 0.955 - rainforest * 0.018 : 0.992;
  if (rainforest > 0.38 && topMaterialName(height, gx, gz) !== 'stone' && treeChance > treeThreshold) {
    const trunkHeight = 2 + Math.floor(hash2(gx - 31, gz + 72) * 2);
    build.trunks.push(matrixAt(x, (height + 1 + trunkHeight * 0.5) * BLOCK, z, 0.42, trunkHeight, 0.42));
    const crownY = (height + trunkHeight + 1.7) * BLOCK;
    build.leaves.push(matrixAt(x, crownY, z, 2.1, 1.6, 2.1));
    build.leaves.push(matrixAt(x, crownY + BLOCK * 1.15, z, 1.35, 1, 1.35));
  }
}

function finishChunkBuild(build) {
  Object.entries(build.tops).forEach(([name, matrices]) => addInstances(build.group, matrices, blockMaterials[name]));
  addInstances(build.group, build.dirt, blockMaterials.dirt);
  addInstances(build.group, build.rockColumns, blockMaterials.stone);
  addInstances(build.group, build.trunks, blockMaterials.trunk);
  addInstances(build.group, build.leaves, blockMaterials.leaves);
  scene.add(build.group);
  chunks.set(build.key, build.group);
}

function createChunk(cx, cz) {
  const build = beginChunkBuild(cx, cz);
  while (build.nextCell < CHUNK_BLOCKS * CHUNK_BLOCKS) {
    buildChunkCell(build, build.nextCell);
    build.nextCell += 1;
  }
  finishChunkBuild(build);
}

let pendingChunkBuild = null;
function buildNextQueuedChunk(sampleBudget = 112) {
  if (pendingChunkBuild && !neededChunkKeys.has(pendingChunkBuild.key)) pendingChunkBuild = null;
  while (!pendingChunkBuild && chunkBuildQueue.length) {
    const next = chunkBuildQueue.shift();
    queuedChunkKeys.delete(next.key);
    if (!neededChunkKeys.has(next.key) || chunks.has(next.key)) continue;
    pendingChunkBuild = beginChunkBuild(next.cx, next.cz);
  }
  if (!pendingChunkBuild) return;
  const build = pendingChunkBuild;
  const finalCell = Math.min(CHUNK_BLOCKS * CHUNK_BLOCKS, build.nextCell + sampleBudget);
  while (build.nextCell < finalCell) {
    buildChunkCell(build, build.nextCell);
    build.nextCell += 1;
  }
  if (build.nextCell < CHUNK_BLOCKS * CHUNK_BLOCKS) return;
  finishChunkBuild(build);
  pendingChunkBuild = null;
}

function updateChunks(force = false) {
  const cx = Math.floor(camera.position.x / CHUNK_WORLD);
  const cz = Math.floor(camera.position.z / CHUNK_WORLD);
  const enteredNewChunk = force || cx !== lastChunkX || cz !== lastChunkZ;

  if (enteredNewChunk) {
    lastChunkX = cx;
    lastChunkZ = cz;
    const nextNeeded = new Set();
    const missing = [];
    for (let dx = -CHUNK_RADIUS; dx <= CHUNK_RADIUS; dx += 1) {
      for (let dz = -CHUNK_RADIUS; dz <= CHUNK_RADIUS; dz += 1) {
        const chunkX = cx + dx;
        const chunkZ = cz + dz;
        const key = `${chunkX},${chunkZ}`;
        nextNeeded.add(key);
        if (!chunks.has(key) && !queuedChunkKeys.has(key) && pendingChunkBuild?.key !== key) {
          missing.push({ key, cx: chunkX, cz: chunkZ, distance: dx * dx + dz * dz });
        }
      }
    }
    neededChunkKeys = nextNeeded;
    missing.sort((a, b) => a.distance - b.distance);

    if (force) {
      for (const item of missing) createChunk(item.cx, item.cz);
    } else {
      for (const item of missing) {
        chunkBuildQueue.push(item);
        queuedChunkKeys.add(item.key);
      }
    }

    // Retain one trailing ring. This avoids a visible edge while the new front
    // ring is being built and also stops rapid boundary crossings from popping.
    for (const [key, group] of chunks) {
      const dx = Math.abs(group.userData.chunkX - cx);
      const dz = Math.abs(group.userData.chunkZ - cz);
      if (dx <= CHUNK_RADIUS + 1 && dz <= CHUNK_RADIUS + 1) continue;
      scene.remove(group);
      chunks.delete(key);
    }
  }

  // Building one chunk per rendered frame removes the large periodic hitch
  // caused by generating an entire nine-chunk row in a single frame.
  if (!force) buildNextQueuedChunk();
}

// Close terrain remains genuinely voxel-built. In the distance, a quantised
// heightfield replaces skyscraper-like macro columns: the silhouette stays
// blocky, while proper normals let broad mountain shoulders catch the light.
const LOD_GRID = 192;
const LOD_STEP_BLOCKS = 20;
const LOD_RECENTER_BLOCKS = LOD_STEP_BLOCKS * 12;
const LOD_WORLD_SIZE = LOD_GRID * LOD_STEP_BLOCKS * BLOCK;
const distantTerrainGeometry = new THREE.PlaneGeometry(LOD_WORLD_SIZE, LOD_WORLD_SIZE, LOD_GRID, LOD_GRID);
distantTerrainGeometry.rotateX(-Math.PI / 2);
const distantTerrainPositions = distantTerrainGeometry.attributes.position;
const distantTerrainBaseXZ = new Float32Array(distantTerrainPositions.count * 2);
const distantTerrainColors = new THREE.BufferAttribute(new Float32Array(distantTerrainPositions.count * 3), 3);
const distantTerrainDisplayColors = new Float32Array(distantTerrainPositions.count * 3);
const lodColor = new THREE.Color();
const lodWarmStone = new THREE.Color(0xa18b78);
const lodWarmSnow = new THREE.Color(0xf4ead3);
for (let index = 0; index < distantTerrainPositions.count; index += 1) {
  distantTerrainBaseXZ[index * 2] = distantTerrainPositions.getX(index);
  distantTerrainBaseXZ[index * 2 + 1] = distantTerrainPositions.getZ(index);
}
distantTerrainGeometry.setAttribute('color', distantTerrainColors);
const distantTerrainMaterial = new THREE.MeshStandardMaterial({
  color: 0xffffff,
  vertexColors: true,
  roughness: 0.96,
  metalness: 0,
  flatShading: true,
  fog: true,
  dithering: true,
  polygonOffset: true,
  polygonOffsetFactor: 1,
  polygonOffsetUnits: 1,
});
const terrainClearanceCenter = new THREE.Vector2();
distantTerrainMaterial.onBeforeCompile = (shader) => {
  shader.uniforms.uTerrainClearanceCenter = { value: terrainClearanceCenter };
  shader.uniforms.uTerrainClearanceRadius = { value: 112 };
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vTerrainWorldPosition;')
    .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvTerrainWorldPosition = (modelMatrix * vec4(transformed, 1.0)).xyz;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vTerrainWorldPosition;\nuniform vec2 uTerrainClearanceCenter;\nuniform float uTerrainClearanceRadius;')
    .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif (distance(vTerrainWorldPosition.xz, uTerrainClearanceCenter) < uTerrainClearanceRadius) discard;')
    .replace('#include <color_fragment>', '#include <color_fragment>\nvec3 terrainNormal = normalize(cross(dFdx(vTerrainWorldPosition), dFdy(vTerrainWorldPosition)));\nif (terrainNormal.y < 0.0) terrainNormal *= -1.0;\nfloat terrainSun = max(dot(terrainNormal, normalize(vec3(-0.46, 0.72, -0.52))), 0.0);\nfloat terrainLight = 0.82 + 0.24 * terrainSun;\nvec3 terrainTint = mix(vec3(0.86, 0.93, 0.97), vec3(1.09, 1.01, 0.87), terrainSun);\nfloat terrainWash = sin(vTerrainWorldPosition.x * 0.0017 + vTerrainWorldPosition.z * 0.0011) * 0.5 + sin(vTerrainWorldPosition.x * -0.0031 + vTerrainWorldPosition.z * 0.0022) * 0.25;\nfloat terrainSteepness = 1.0 - terrainNormal.y;\nfloat terrainStrata = 0.5 + 0.5 * sin(vTerrainWorldPosition.y * 0.019 + terrainWash * 5.0);\nfloat terrainAltitude = smoothstep(90.0, 360.0, vTerrainWorldPosition.y);\nfloat terrainRock = smoothstep(0.16, 0.58, terrainSteepness) * (0.28 + terrainStrata * 0.52) * terrainAltitude;\nfloat lowlandForest = smoothstep(22.0, 52.0, vTerrainWorldPosition.y) * (1.0 - smoothstep(235.0, 430.0, vTerrainWorldPosition.y));\nvec3 forestColor = vec3(0.065, 0.165, 0.085) * (0.93 + terrainWash * 0.08 + terrainSun * 0.12);\ndiffuseColor.rgb *= terrainTint * terrainLight * (0.985 + terrainWash * 0.025);\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.46, 0.425, 0.38) * (0.9 + terrainSun * 0.18), terrainRock);\ndiffuseColor.rgb = mix(diffuseColor.rgb, forestColor, lowlandForest * 0.7);\ndiffuseColor.rgb = max(diffuseColor.rgb, vec3(0.055, 0.09, 0.06));');
};
distantTerrainMaterial.customProgramCacheKey = () => 'terrain-camera-clearance-geology-inverse-physical-v7';
const distantTerrain = new THREE.Mesh(distantTerrainGeometry, distantTerrainMaterial);
distantTerrain.name = 'near-terrain-lod';
distantTerrain.frustumCulled = false;
distantTerrain.renderOrder = -3;
scene.add(distantTerrain);
let lastLodAnchorX = Number.NaN;
let lastLodAnchorZ = Number.NaN;
let pendingLodBuild = null;
let committedLodHeights = null;
let committedLodColors = null;

function terrainColorAt(height, gx, gz) {
  const materialName = topMaterialName(height, gx, gz);
  lodColor.copy(blockMaterials[materialName].color);
  const broadVariation = valueNoise(gx * 0.0024 + 19, gz * 0.0024 - 33) - 0.5;
  const fineVariation = valueNoise(gx * 0.011 - 61, gz * 0.011 + 27) - 0.5;
  const variation = broadVariation * 0.15 + fineVariation * 0.045;
  lodColor.offsetHSL(variation * 0.11, variation * 0.22, variation);
  if (materialName === 'stone') {
    const warmStrata = 0.12 + THREE.MathUtils.smoothstep(Math.sin(height * 0.078 + broadVariation * 4), -0.3, 0.72) * 0.18;
    lodColor.lerp(lodWarmStone, warmStrata);
  }
  if (materialName === 'snow') lodColor.lerp(lodWarmSnow, 0.08 + Math.max(0, broadVariation) * 0.16);
  return lodColor;
}

function bakeTerrainLight(heights, baseColors, outputColors, grid, stepWorld, atmosphericLift = 0) {
  const stride = grid + 1;
  for (let row = 0; row < stride; row += 1) {
    const up = Math.max(0, row - 1);
    const down = Math.min(grid, row + 1);
    for (let column = 0; column < stride; column += 1) {
      const left = Math.max(0, column - 1);
      const right = Math.min(grid, column + 1);
      const index = row * stride + column;
      const slopeX = (heights[row * stride + right] - heights[row * stride + left]) / Math.max(stepWorld, (right - left) * stepWorld);
      const slopeZ = (heights[down * stride + column] - heights[up * stride + column]) / Math.max(stepWorld, (down - up) * stepWorld);
      const inverseLength = 1 / Math.hypot(slopeX, 1, slopeZ);
      const diffuse = clamp((-slopeX * 0.34 + 0.88 - slopeZ * 0.32) * inverseLength, 0, 1);
      const brightness = 0.8 + diffuse * 0.3;
      const source = index * 3;
      outputColors[source] = clamp(baseColors[source] * brightness + 0.73 * atmosphericLift, 0.1, 1);
      outputColors[source + 1] = clamp(baseColors[source + 1] * brightness + 0.79 * atmosphericLift, 0.13, 1);
      outputColors[source + 2] = clamp(baseColors[source + 2] * brightness + 0.79 * atmosphericLift, 0.1, 1);
    }
  }
}

function updateDistantTerrain(force = false) {
  // The detail and continental rings are present before the first playable
  // frame, so the opening view already contains a complete, readable world.
  // mountains never wait for the aircraft to approach before becoming sharp.
  updateLongDistantTerrain(force);
  updateFarDistantTerrain(force);
  updateUltraDistantTerrain(force);
  updateCosmicDistantTerrain(force);
  const cameraGX = camera.position.x / BLOCK;
  const cameraGZ = camera.position.z / BLOCK;
  const anchorX = Math.round(cameraGX / LOD_RECENTER_BLOCKS) * LOD_RECENTER_BLOCKS;
  const anchorZ = Math.round(cameraGZ / LOD_RECENTER_BLOCKS) * LOD_RECENTER_BLOCKS;
  if (!force && anchorX === lastLodAnchorX && anchorZ === lastLodAnchorZ) return;
  if (pendingLodBuild?.anchorX === anchorX && pendingLodBuild?.anchorZ === anchorZ) return;
  pendingLodBuild = {
    anchorX,
    anchorZ,
    nextIndex: 0,
    heights: new Float32Array(distantTerrainPositions.count),
    colors: new Float32Array(distantTerrainPositions.count * 3),
    reusable: new Uint8Array(distantTerrainPositions.count),
  };
  // A recenter normally moves only eight grid cells. Reuse the overlapping
  // 94% of the previous heightfield and calculate just the newly exposed rim.
  if (committedLodHeights && Number.isFinite(lastLodAnchorX) && Number.isFinite(lastLodAnchorZ)) {
    const stride = LOD_GRID + 1;
    const shiftX = Math.round((anchorX - lastLodAnchorX) / LOD_STEP_BLOCKS);
    const shiftZ = Math.round((anchorZ - lastLodAnchorZ) / LOD_STEP_BLOCKS);
    for (let row = 0; row < stride; row += 1) {
      const oldRow = row + shiftZ;
      if (oldRow < 0 || oldRow >= stride) continue;
      for (let column = 0; column < stride; column += 1) {
        const oldColumn = column + shiftX;
        if (oldColumn < 0 || oldColumn >= stride) continue;
        const index = row * stride + column;
        const oldIndex = oldRow * stride + oldColumn;
        pendingLodBuild.heights[index] = committedLodHeights[oldIndex];
        pendingLodBuild.colors[index * 3] = committedLodColors[oldIndex * 3];
        pendingLodBuild.colors[index * 3 + 1] = committedLodColors[oldIndex * 3 + 1];
        pendingLodBuild.colors[index * 3 + 2] = committedLodColors[oldIndex * 3 + 2];
        pendingLodBuild.reusable[index] = 1;
      }
    }
  }
  if (force) {
    while (pendingLodBuild) processDistantTerrainBuild(distantTerrainPositions.count);
  }
}

function processDistantTerrainBuild(sampleBudget = 28) {
  if (!pendingLodBuild) return;
  const build = pendingLodBuild;
  let samplesBuilt = 0;
  while (build.nextIndex < distantTerrainPositions.count && samplesBuilt < sampleBudget) {
    const index = build.nextIndex;
    build.nextIndex += 1;
    if (build.reusable[index]) continue;
    const localX = distantTerrainBaseXZ[index * 2];
    const localZ = distantTerrainBaseXZ[index * 2 + 1];
    const gx = build.anchorX + localX / BLOCK;
    const gz = build.anchorZ + localZ / BLOCK;
    const height = terrainHeight(gx, gz);
    // Twelve-metre terraces retain the voxel-world language without turning a
    // kilometre of relief into a single vertical cuboid face.
    const quantisedWorldHeight = Math.round(((height + 1) * BLOCK) / 8) * 8;
    build.heights[index] = quantisedWorldHeight - 3;
    const color = terrainColorAt(height, gx, gz);
    build.colors[index * 3] = color.r;
    build.colors[index * 3 + 1] = color.g;
    build.colors[index * 3 + 2] = color.b;
    samplesBuilt += 1;
  }
  if (build.nextIndex < distantTerrainPositions.count || pendingLodBuild !== build) return;

  for (let index = 0; index < distantTerrainPositions.count; index += 1) distantTerrainPositions.setY(index, build.heights[index]);
  // Slope light is already evaluated from screen-space derivatives in the
  // material shader. Re-baking all 37k vertices at every recenter caused a
  // visible main-thread stall with no meaningful visual gain.
  distantTerrainColors.array.set(build.colors);
  distantTerrainPositions.needsUpdate = true;
  distantTerrainColors.needsUpdate = true;
  distantTerrain.position.set(build.anchorX * BLOCK, 0, build.anchorZ * BLOCK);
  lastLodAnchorX = build.anchorX;
  lastLodAnchorZ = build.anchorZ;
  committedLodHeights = build.heights;
  committedLodColors = build.colors;
  pendingLodBuild = null;
}

// Continental ring: 256 m samples preserve the silhouette, provinces, coast
// and snowfields from 4–31 km. It is fully built before play begins.
const LONG_LOD_GRID = 256;
const LONG_LOD_STEP_BLOCKS = 128;
const LONG_LOD_RECENTER_BLOCKS = LONG_LOD_STEP_BLOCKS * 16;
const LONG_LOD_WORLD_SIZE = LONG_LOD_GRID * LONG_LOD_STEP_BLOCKS * BLOCK;
const longTerrainGeometry = new THREE.PlaneGeometry(LONG_LOD_WORLD_SIZE, LONG_LOD_WORLD_SIZE, LONG_LOD_GRID, LONG_LOD_GRID);
longTerrainGeometry.rotateX(-Math.PI / 2);
const longTerrainPositions = longTerrainGeometry.attributes.position;
const longTerrainBaseXZ = new Float32Array(longTerrainPositions.count * 2);
const longTerrainColors = new THREE.BufferAttribute(new Float32Array(longTerrainPositions.count * 3), 3);
const longTerrainDisplayColors = new Float32Array(longTerrainPositions.count * 3);
for (let index = 0; index < longTerrainPositions.count; index += 1) {
  longTerrainBaseXZ[index * 2] = longTerrainPositions.getX(index);
  longTerrainBaseXZ[index * 2 + 1] = longTerrainPositions.getZ(index);
}
longTerrainGeometry.setAttribute('color', longTerrainColors);
const longTerrainMaterial = new THREE.MeshStandardMaterial({
  color: 0xffffff,
  vertexColors: true,
  roughness: 0.98,
  metalness: 0,
  flatShading: true,
  fog: true,
  dithering: true,
  polygonOffset: true,
  polygonOffsetFactor: 1.5,
  polygonOffsetUnits: 1.5,
});
longTerrainMaterial.onBeforeCompile = (shader) => {
  shader.uniforms.uTerrainClearanceCenter = { value: terrainClearanceCenter };
  shader.uniforms.uLongTerrainInnerRadius = { value: 3420 };
  shader.uniforms.uLongTerrainOuterRadius = { value: 31000 };
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vTerrainWorldPosition;')
    .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvTerrainWorldPosition = (modelMatrix * vec4(transformed, 1.0)).xyz;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vTerrainWorldPosition;\nuniform vec2 uTerrainClearanceCenter;\nuniform float uLongTerrainInnerRadius;\nuniform float uLongTerrainOuterRadius;')
    .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nfloat longTerrainDistance = distance(vTerrainWorldPosition.xz, uTerrainClearanceCenter);\nif (longTerrainDistance < uLongTerrainInnerRadius || longTerrainDistance > uLongTerrainOuterRadius) discard;')
    .replace('#include <color_fragment>', '#include <color_fragment>\nvec3 terrainFaceNormal = normalize(cross(dFdx(vTerrainWorldPosition), dFdy(vTerrainWorldPosition)));\nif (terrainFaceNormal.y < 0.0) terrainFaceNormal *= -1.0;\nfloat terrainFaceSun = max(dot(terrainFaceNormal, normalize(vec3(-0.46, 0.72, -0.52))), 0.0);\nfloat terrainFaceLight = 0.84 + 0.2 * terrainFaceSun;\nvec3 terrainFaceTint = mix(vec3(0.88, 0.94, 0.97), vec3(1.08, 1.01, 0.88), terrainFaceSun);\nfloat mountainWash = sin(vTerrainWorldPosition.x * 0.0008 + vTerrainWorldPosition.z * 0.0013) * 0.5 + sin(vTerrainWorldPosition.x * 0.0019 - vTerrainWorldPosition.z * 0.0011) * 0.24;\nfloat faceSteepness = 1.0 - terrainFaceNormal.y;\nfloat faceStrata = 0.5 + 0.5 * sin(vTerrainWorldPosition.y * 0.014 + mountainWash * 6.0);\nfloat faceAltitude = smoothstep(140.0, 520.0, vTerrainWorldPosition.y);\nfloat faceRock = smoothstep(0.14, 0.54, faceSteepness) * (0.26 + faceStrata * 0.5) * faceAltitude;\nfloat faceForest = smoothstep(24.0, 64.0, vTerrainWorldPosition.y) * (1.0 - smoothstep(250.0, 470.0, vTerrainWorldPosition.y));\nvec3 faceForestColor = vec3(0.07, 0.16, 0.086) * (0.94 + mountainWash * 0.07 + terrainFaceSun * 0.1);\ndiffuseColor.rgb *= terrainFaceTint * terrainFaceLight * (0.987 + mountainWash * 0.02);\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.475, 0.44, 0.395) * (0.91 + terrainFaceSun * 0.16), faceRock);\ndiffuseColor.rgb = mix(diffuseColor.rgb, faceForestColor, faceForest * 0.66);\ndiffuseColor.rgb = max(diffuseColor.rgb, vec3(0.06, 0.09, 0.065));');
};
longTerrainMaterial.customProgramCacheKey = () => 'terrain-long-geology-inverse-physical-v5';
const longTerrain = new THREE.Mesh(longTerrainGeometry, longTerrainMaterial);
longTerrain.name = 'continental-terrain-lod';
longTerrain.frustumCulled = false;
longTerrain.renderOrder = -2;
longTerrain.visible = false;
scene.add(longTerrain);
let lastLongLodAnchorX = Number.NaN;
let lastLongLodAnchorZ = Number.NaN;
let pendingLongLodBuild = null;
let committedLongLodHeights = null;
let committedLongLodColors = null;

function updateLongDistantTerrain(force = false) {
  const cameraGX = camera.position.x / BLOCK;
  const cameraGZ = camera.position.z / BLOCK;
  const anchorX = Math.round(cameraGX / LONG_LOD_RECENTER_BLOCKS) * LONG_LOD_RECENTER_BLOCKS;
  const anchorZ = Math.round(cameraGZ / LONG_LOD_RECENTER_BLOCKS) * LONG_LOD_RECENTER_BLOCKS;
  if (!force && anchorX === lastLongLodAnchorX && anchorZ === lastLongLodAnchorZ) return;
  if (pendingLongLodBuild?.anchorX === anchorX && pendingLongLodBuild?.anchorZ === anchorZ) return;
  pendingLongLodBuild = {
    anchorX,
    anchorZ,
    nextIndex: 0,
    heights: new Float32Array(longTerrainPositions.count),
    colors: new Float32Array(longTerrainPositions.count * 3),
    reusable: new Uint8Array(longTerrainPositions.count),
  };
  if (committedLongLodHeights && Number.isFinite(lastLongLodAnchorX) && Number.isFinite(lastLongLodAnchorZ)) {
    const stride = LONG_LOD_GRID + 1;
    const shiftX = Math.round((anchorX - lastLongLodAnchorX) / LONG_LOD_STEP_BLOCKS);
    const shiftZ = Math.round((anchorZ - lastLongLodAnchorZ) / LONG_LOD_STEP_BLOCKS);
    for (let row = 0; row < stride; row += 1) {
      const oldRow = row + shiftZ;
      if (oldRow < 0 || oldRow >= stride) continue;
      for (let column = 0; column < stride; column += 1) {
        const oldColumn = column + shiftX;
        if (oldColumn < 0 || oldColumn >= stride) continue;
        const index = row * stride + column;
        const oldIndex = oldRow * stride + oldColumn;
        pendingLongLodBuild.heights[index] = committedLongLodHeights[oldIndex];
        pendingLongLodBuild.colors[index * 3] = committedLongLodColors[oldIndex * 3];
        pendingLongLodBuild.colors[index * 3 + 1] = committedLongLodColors[oldIndex * 3 + 1];
        pendingLongLodBuild.colors[index * 3 + 2] = committedLongLodColors[oldIndex * 3 + 2];
        pendingLongLodBuild.reusable[index] = 1;
      }
    }
  }
  if (force) {
    while (pendingLongLodBuild) processLongTerrainBuild(longTerrainPositions.count);
  }
}

function processLongTerrainBuild(sampleBudget = 20) {
  if (!pendingLongLodBuild) return;
  const build = pendingLongLodBuild;
  let samplesBuilt = 0;
  while (build.nextIndex < longTerrainPositions.count && samplesBuilt < sampleBudget) {
    const index = build.nextIndex;
    build.nextIndex += 1;
    if (build.reusable[index]) continue;
    const localX = longTerrainBaseXZ[index * 2];
    const localZ = longTerrainBaseXZ[index * 2 + 1];
    const gx = build.anchorX + localX / BLOCK;
    const gz = build.anchorZ + localZ / BLOCK;
    const height = terrainHeight(gx, gz);
    build.heights[index] = Math.round(((height + 1) * BLOCK) / 16) * 16 - 7;
    const color = terrainColorAt(height, gx, gz);
    build.colors[index * 3] = color.r;
    build.colors[index * 3 + 1] = color.g;
    build.colors[index * 3 + 2] = color.b;
    samplesBuilt += 1;
  }
  if (build.nextIndex < longTerrainPositions.count || pendingLongLodBuild !== build) return;

  for (let index = 0; index < longTerrainPositions.count; index += 1) longTerrainPositions.setY(index, build.heights[index]);
  longTerrainColors.array.set(build.colors);
  longTerrainPositions.needsUpdate = true;
  longTerrainColors.needsUpdate = true;
  longTerrain.position.set(build.anchorX * BLOCK, -7, build.anchorZ * BLOCK);
  longTerrain.visible = true;
  lastLongLodAnchorX = build.anchorX;
  lastLongLodAnchorZ = build.anchorZ;
  committedLongLodHeights = build.heights;
  committedLongLodColors = build.colors;
  pendingLongLodBuild = null;
}

// Horizon clipmap: the same terrain function continues past the continent and
// across the ocean. At 1.04 km samples it reaches a 100 km radius while still
// being real geometry rather than a painted backdrop.
const FAR_LOD_GRID = 192;
const FAR_LOD_STEP_BLOCKS = 820;
const FAR_LOD_RECENTER_BLOCKS = FAR_LOD_STEP_BLOCKS * 8;
const FAR_LOD_WORLD_SIZE = FAR_LOD_GRID * FAR_LOD_STEP_BLOCKS * BLOCK;
const farTerrainGeometry = new THREE.PlaneGeometry(FAR_LOD_WORLD_SIZE, FAR_LOD_WORLD_SIZE, FAR_LOD_GRID, FAR_LOD_GRID);
farTerrainGeometry.rotateX(-Math.PI / 2);
const farTerrainPositions = farTerrainGeometry.attributes.position;
const farTerrainBaseXZ = new Float32Array(farTerrainPositions.count * 2);
const farTerrainColors = new THREE.BufferAttribute(new Float32Array(farTerrainPositions.count * 3), 3);
const farTerrainDisplayColors = new Float32Array(farTerrainPositions.count * 3);
for (let index = 0; index < farTerrainPositions.count; index += 1) {
  farTerrainBaseXZ[index * 2] = farTerrainPositions.getX(index);
  farTerrainBaseXZ[index * 2 + 1] = farTerrainPositions.getZ(index);
}
farTerrainGeometry.setAttribute('color', farTerrainColors);
const farTerrainMaterial = new THREE.MeshLambertMaterial({
  color: 0xffffff,
  vertexColors: true,
  flatShading: true,
  fog: true,
  dithering: true,
  polygonOffset: true,
  polygonOffsetFactor: 2,
  polygonOffsetUnits: 2,
});
farTerrainMaterial.onBeforeCompile = (shader) => {
  shader.uniforms.uTerrainClearanceCenter = { value: terrainClearanceCenter };
  shader.uniforms.uFarTerrainInnerRadius = { value: 30000 };
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vTerrainWorldPosition;')
    .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvTerrainWorldPosition = (modelMatrix * vec4(transformed, 1.0)).xyz;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vTerrainWorldPosition;\nuniform vec2 uTerrainClearanceCenter;\nuniform float uFarTerrainInnerRadius;')
    .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif (distance(vTerrainWorldPosition.xz, uTerrainClearanceCenter) < uFarTerrainInnerRadius) discard;')
    .replace('#include <color_fragment>', '#include <color_fragment>\nfloat horizonWash = sin(vTerrainWorldPosition.x * 0.00042 + vTerrainWorldPosition.z * 0.00061);\ndiffuseColor.rgb *= 0.995 + horizonWash * 0.012;\ndiffuseColor.rgb = max(diffuseColor.rgb, vec3(0.19, 0.205, 0.195));');
};
farTerrainMaterial.customProgramCacheKey = () => 'terrain-horizon-natural-inverse-physical-v6';

const farTerrain = new THREE.Mesh(farTerrainGeometry, farTerrainMaterial);
farTerrain.name = 'horizon-terrain-lod';
farTerrain.frustumCulled = false;
farTerrain.renderOrder = -1;
farTerrain.visible = false;
scene.add(farTerrain);
let lastFarLodAnchorX = Number.NaN;
let lastFarLodAnchorZ = Number.NaN;
let pendingFarLodBuild = null;
let committedFarLodHeights = null;
let committedFarLodColors = null;

function updateFarDistantTerrain(force = false) {
  const cameraGX = camera.position.x / BLOCK;
  const cameraGZ = camera.position.z / BLOCK;
  const anchorX = Math.round(cameraGX / FAR_LOD_RECENTER_BLOCKS) * FAR_LOD_RECENTER_BLOCKS;
  const anchorZ = Math.round(cameraGZ / FAR_LOD_RECENTER_BLOCKS) * FAR_LOD_RECENTER_BLOCKS;
  if (!force && anchorX === lastFarLodAnchorX && anchorZ === lastFarLodAnchorZ) return;
  if (pendingFarLodBuild?.anchorX === anchorX && pendingFarLodBuild?.anchorZ === anchorZ) return;
  pendingFarLodBuild = {
    anchorX,
    anchorZ,
    nextIndex: 0,
    heights: new Float32Array(farTerrainPositions.count),
    colors: new Float32Array(farTerrainPositions.count * 3),
    reusable: new Uint8Array(farTerrainPositions.count),
  };
  if (committedFarLodHeights && Number.isFinite(lastFarLodAnchorX) && Number.isFinite(lastFarLodAnchorZ)) {
    const stride = FAR_LOD_GRID + 1;
    const shiftX = Math.round((anchorX - lastFarLodAnchorX) / FAR_LOD_STEP_BLOCKS);
    const shiftZ = Math.round((anchorZ - lastFarLodAnchorZ) / FAR_LOD_STEP_BLOCKS);
    for (let row = 0; row < stride; row += 1) {
      const oldRow = row + shiftZ;
      if (oldRow < 0 || oldRow >= stride) continue;
      for (let column = 0; column < stride; column += 1) {
        const oldColumn = column + shiftX;
        if (oldColumn < 0 || oldColumn >= stride) continue;
        const index = row * stride + column;
        const oldIndex = oldRow * stride + oldColumn;
        pendingFarLodBuild.heights[index] = committedFarLodHeights[oldIndex];
        pendingFarLodBuild.colors[index * 3] = committedFarLodColors[oldIndex * 3];
        pendingFarLodBuild.colors[index * 3 + 1] = committedFarLodColors[oldIndex * 3 + 1];
        pendingFarLodBuild.colors[index * 3 + 2] = committedFarLodColors[oldIndex * 3 + 2];
        pendingFarLodBuild.reusable[index] = 1;
      }
    }
  }
  if (force) {
    while (pendingFarLodBuild) processFarTerrainBuild(farTerrainPositions.count);
  }
}

function processFarTerrainBuild(sampleBudget = 12) {
  if (!pendingFarLodBuild) return;
  const build = pendingFarLodBuild;
  let samplesBuilt = 0;
  while (build.nextIndex < farTerrainPositions.count && samplesBuilt < sampleBudget) {
    const index = build.nextIndex;
    build.nextIndex += 1;
    if (build.reusable[index]) continue;
    const localX = farTerrainBaseXZ[index * 2];
    const localZ = farTerrainBaseXZ[index * 2 + 1];
    const gx = build.anchorX + localX / BLOCK;
    const gz = build.anchorZ + localZ / BLOCK;
    const height = terrainHeight(gx, gz);
    build.heights[index] = Math.round(((height + 1) * BLOCK) / 48) * 48 - 18;
    const color = terrainColorAt(height, gx, gz);
    build.colors[index * 3] = color.r;
    build.colors[index * 3 + 1] = color.g;
    build.colors[index * 3 + 2] = color.b;
    samplesBuilt += 1;
  }
  if (build.nextIndex < farTerrainPositions.count || pendingFarLodBuild !== build) return;

  for (let index = 0; index < farTerrainPositions.count; index += 1) farTerrainPositions.setY(index, build.heights[index]);
  farTerrainColors.array.set(build.colors);
  farTerrainPositions.needsUpdate = true;
  farTerrainColors.needsUpdate = true;
  farTerrain.position.set(build.anchorX * BLOCK, -18, build.anchorZ * BLOCK);
  farTerrain.visible = true;
  lastFarLodAnchorX = build.anchorX;
  lastFarLodAnchorZ = build.anchorZ;
  committedFarLodHeights = build.heights;
  committedFarLodColors = build.colors;
  pendingFarLodBuild = null;
}

// Ultra-distance inverse-curvature ring. The detailed far mesh still owns the
// first 157 km; this coarse physical continuation reaches almost 1,000 km in
// the cardinal directions, where an Earth-radius inverse surface has already
// risen about 78 km. It is geometry generated by terrainHeight, not a skybox.
const ULTRA_LOD_GRID = 192;
const ULTRA_LOD_STEP_BLOCKS = 5200;
const ULTRA_LOD_RECENTER_BLOCKS = ULTRA_LOD_STEP_BLOCKS * 4;
const ULTRA_LOD_WORLD_SIZE = ULTRA_LOD_GRID * ULTRA_LOD_STEP_BLOCKS * BLOCK;
const ultraTerrainGeometry = new THREE.PlaneGeometry(
  ULTRA_LOD_WORLD_SIZE,
  ULTRA_LOD_WORLD_SIZE,
  ULTRA_LOD_GRID,
  ULTRA_LOD_GRID,
);
ultraTerrainGeometry.rotateX(-Math.PI / 2);
const ultraTerrainPositions = ultraTerrainGeometry.attributes.position;
const ultraTerrainBaseXZ = new Float32Array(ultraTerrainPositions.count * 2);
const ultraTerrainColors = new THREE.BufferAttribute(new Float32Array(ultraTerrainPositions.count * 3), 3);
for (let index = 0; index < ultraTerrainPositions.count; index += 1) {
  ultraTerrainBaseXZ[index * 2] = ultraTerrainPositions.getX(index);
  ultraTerrainBaseXZ[index * 2 + 1] = ultraTerrainPositions.getZ(index);
}
ultraTerrainGeometry.setAttribute('color', ultraTerrainColors);
const ultraTerrainMaterial = new THREE.MeshLambertMaterial({
  color: 0xffffff,
  vertexColors: true,
  flatShading: true,
  fog: true,
  dithering: true,
  polygonOffset: true,
  polygonOffsetFactor: 3,
  polygonOffsetUnits: 3,
});
ultraTerrainMaterial.onBeforeCompile = (shader) => {
  shader.uniforms.uTerrainClearanceCenter = { value: terrainClearanceCenter };
  shader.uniforms.uUltraTerrainInnerRadius = { value: 145000 };
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vTerrainWorldPosition;')
    .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvTerrainWorldPosition = (modelMatrix * vec4(transformed, 1.0)).xyz;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vTerrainWorldPosition;\nuniform vec2 uTerrainClearanceCenter;\nuniform float uUltraTerrainInnerRadius;')
    .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif (distance(vTerrainWorldPosition.xz, uTerrainClearanceCenter) < uUltraTerrainInnerRadius) discard;')
    .replace('#include <color_fragment>', '#include <color_fragment>\nfloat ultraDistance = distance(vTerrainWorldPosition.xz, uTerrainClearanceCenter);\nfloat ultraLift = smoothstep(145000.0, 920000.0, ultraDistance);\nvec3 aerialStone = mix(vec3(0.45, 0.47, 0.44), vec3(0.57, 0.60, 0.58), ultraLift);\ndiffuseColor.rgb = mix(diffuseColor.rgb, aerialStone, 0.18 + ultraLift * 0.28);\ndiffuseColor.rgb = max(diffuseColor.rgb, vec3(0.18, 0.19, 0.18));');
};
ultraTerrainMaterial.customProgramCacheKey = () => 'terrain-ultra-inverse-physical-v1';

const ultraTerrain = new THREE.Mesh(ultraTerrainGeometry, ultraTerrainMaterial);
ultraTerrain.name = 'inverse-curvature-ultra-terrain-lod';
ultraTerrain.frustumCulled = false;
ultraTerrain.renderOrder = 0;
ultraTerrain.visible = false;
scene.add(ultraTerrain);
let lastUltraLodAnchorX = Number.NaN;
let lastUltraLodAnchorZ = Number.NaN;
let pendingUltraLodBuild = null;
let committedUltraLodHeights = null;
let committedUltraLodColors = null;

function updateUltraDistantTerrain(force = false) {
  const cameraGX = camera.position.x / BLOCK;
  const cameraGZ = camera.position.z / BLOCK;
  const anchorX = Math.round(cameraGX / ULTRA_LOD_RECENTER_BLOCKS) * ULTRA_LOD_RECENTER_BLOCKS;
  const anchorZ = Math.round(cameraGZ / ULTRA_LOD_RECENTER_BLOCKS) * ULTRA_LOD_RECENTER_BLOCKS;
  if (!force && anchorX === lastUltraLodAnchorX && anchorZ === lastUltraLodAnchorZ) return;
  if (pendingUltraLodBuild?.anchorX === anchorX && pendingUltraLodBuild?.anchorZ === anchorZ) return;
  pendingUltraLodBuild = {
    anchorX,
    anchorZ,
    nextIndex: 0,
    heights: new Float32Array(ultraTerrainPositions.count),
    colors: new Float32Array(ultraTerrainPositions.count * 3),
    reusable: new Uint8Array(ultraTerrainPositions.count),
  };
  if (committedUltraLodHeights && Number.isFinite(lastUltraLodAnchorX) && Number.isFinite(lastUltraLodAnchorZ)) {
    const stride = ULTRA_LOD_GRID + 1;
    const shiftX = Math.round((anchorX - lastUltraLodAnchorX) / ULTRA_LOD_STEP_BLOCKS);
    const shiftZ = Math.round((anchorZ - lastUltraLodAnchorZ) / ULTRA_LOD_STEP_BLOCKS);
    for (let row = 0; row < stride; row += 1) {
      const oldRow = row + shiftZ;
      if (oldRow < 0 || oldRow >= stride) continue;
      for (let column = 0; column < stride; column += 1) {
        const oldColumn = column + shiftX;
        if (oldColumn < 0 || oldColumn >= stride) continue;
        const index = row * stride + column;
        const oldIndex = oldRow * stride + oldColumn;
        pendingUltraLodBuild.heights[index] = committedUltraLodHeights[oldIndex];
        pendingUltraLodBuild.colors[index * 3] = committedUltraLodColors[oldIndex * 3];
        pendingUltraLodBuild.colors[index * 3 + 1] = committedUltraLodColors[oldIndex * 3 + 1];
        pendingUltraLodBuild.colors[index * 3 + 2] = committedUltraLodColors[oldIndex * 3 + 2];
        pendingUltraLodBuild.reusable[index] = 1;
      }
    }
  }
  if (force) {
    while (pendingUltraLodBuild) processUltraTerrainBuild(ultraTerrainPositions.count);
  }
}

function processUltraTerrainBuild(sampleBudget = 10) {
  if (!pendingUltraLodBuild) return;
  const build = pendingUltraLodBuild;
  let samplesBuilt = 0;
  while (build.nextIndex < ultraTerrainPositions.count && samplesBuilt < sampleBudget) {
    const index = build.nextIndex;
    build.nextIndex += 1;
    if (build.reusable[index]) continue;
    const localX = ultraTerrainBaseXZ[index * 2];
    const localZ = ultraTerrainBaseXZ[index * 2 + 1];
    const gx = build.anchorX + localX / BLOCK;
    const gz = build.anchorZ + localZ / BLOCK;
    const height = terrainHeight(gx, gz);
    build.heights[index] = Math.round((height * BLOCK) / 256) * 256;
    const color = terrainColorAt(height, gx, gz);
    build.colors[index * 3] = color.r;
    build.colors[index * 3 + 1] = color.g;
    build.colors[index * 3 + 2] = color.b;
    samplesBuilt += 1;
  }
  if (build.nextIndex < ultraTerrainPositions.count || pendingUltraLodBuild !== build) return;

  for (let index = 0; index < ultraTerrainPositions.count; index += 1) {
    ultraTerrainPositions.setY(index, build.heights[index]);
  }
  ultraTerrainColors.array.set(build.colors);
  ultraTerrainPositions.needsUpdate = true;
  ultraTerrainColors.needsUpdate = true;
  ultraTerrain.position.set(build.anchorX * BLOCK, 0, build.anchorZ * BLOCK);
  ultraTerrain.visible = true;
  lastUltraLodAnchorX = build.anchorX;
  lastUltraLodAnchorZ = build.anchorZ;
  committedUltraLodHeights = build.heights;
  committedUltraLodColors = build.colors;
  pendingUltraLodBuild = null;
}

// Cosmic continuation: the 0.38 downhill slope reaches the bottom of the
// inverse Earth-radius curve around 2,421 km. This ring extends beyond 6,100
// km, so even the abyssward view contains physical terrain that falls for
// thousands of kilometres and then visibly climbs back toward the sky.
const COSMIC_LOD_GRID = 160;
const COSMIC_LOD_STEP_BLOCKS = 38400;
const COSMIC_LOD_RECENTER_BLOCKS = COSMIC_LOD_STEP_BLOCKS * 2;
const COSMIC_LOD_WORLD_SIZE = COSMIC_LOD_GRID * COSMIC_LOD_STEP_BLOCKS * BLOCK;
const cosmicTerrainGeometry = new THREE.PlaneGeometry(
  COSMIC_LOD_WORLD_SIZE,
  COSMIC_LOD_WORLD_SIZE,
  COSMIC_LOD_GRID,
  COSMIC_LOD_GRID,
);
cosmicTerrainGeometry.rotateX(-Math.PI / 2);
const cosmicTerrainPositions = cosmicTerrainGeometry.attributes.position;
const cosmicTerrainBaseXZ = new Float32Array(cosmicTerrainPositions.count * 2);
const cosmicTerrainColors = new THREE.BufferAttribute(new Float32Array(cosmicTerrainPositions.count * 3), 3);
for (let index = 0; index < cosmicTerrainPositions.count; index += 1) {
  cosmicTerrainBaseXZ[index * 2] = cosmicTerrainPositions.getX(index);
  cosmicTerrainBaseXZ[index * 2 + 1] = cosmicTerrainPositions.getZ(index);
}
cosmicTerrainGeometry.setAttribute('color', cosmicTerrainColors);
const cosmicTerrainMaterial = new THREE.MeshLambertMaterial({
  color: 0xffffff,
  vertexColors: true,
  flatShading: true,
  fog: true,
  dithering: true,
  polygonOffset: true,
  polygonOffsetFactor: 4,
  polygonOffsetUnits: 4,
});
cosmicTerrainMaterial.onBeforeCompile = (shader) => {
  shader.uniforms.uTerrainClearanceCenter = { value: terrainClearanceCenter };
  shader.uniforms.uCosmicTerrainInnerRadius = { value: 900000 };
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vTerrainWorldPosition;')
    .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvTerrainWorldPosition = (modelMatrix * vec4(transformed, 1.0)).xyz;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vTerrainWorldPosition;\nuniform vec2 uTerrainClearanceCenter;\nuniform float uCosmicTerrainInnerRadius;')
    .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif (distance(vTerrainWorldPosition.xz, uTerrainClearanceCenter) < uCosmicTerrainInnerRadius) discard;')
    .replace('#include <color_fragment>', '#include <color_fragment>\nfloat cosmicDistance = distance(vTerrainWorldPosition.xz, uTerrainClearanceCenter);\nfloat cosmicAir = smoothstep(900000.0, 5800000.0, cosmicDistance);\nvec3 cosmicStone = mix(vec3(0.40, 0.43, 0.41), vec3(0.60, 0.62, 0.60), cosmicAir);\ndiffuseColor.rgb = mix(diffuseColor.rgb, cosmicStone, 0.34 + cosmicAir * 0.34);\ndiffuseColor.rgb = max(diffuseColor.rgb, vec3(0.20, 0.21, 0.20));');
};
cosmicTerrainMaterial.customProgramCacheKey = () => 'terrain-cosmic-inverse-physical-v1';

const cosmicTerrain = new THREE.Mesh(cosmicTerrainGeometry, cosmicTerrainMaterial);
cosmicTerrain.name = 'inverse-curvature-cosmic-terrain-lod';
cosmicTerrain.frustumCulled = false;
cosmicTerrain.renderOrder = 1;
cosmicTerrain.visible = false;
scene.add(cosmicTerrain);
let lastCosmicLodAnchorX = Number.NaN;
let lastCosmicLodAnchorZ = Number.NaN;
let pendingCosmicLodBuild = null;

function updateCosmicDistantTerrain(force = false) {
  const cameraGX = camera.position.x / BLOCK;
  const cameraGZ = camera.position.z / BLOCK;
  const anchorX = Math.round(cameraGX / COSMIC_LOD_RECENTER_BLOCKS) * COSMIC_LOD_RECENTER_BLOCKS;
  const anchorZ = Math.round(cameraGZ / COSMIC_LOD_RECENTER_BLOCKS) * COSMIC_LOD_RECENTER_BLOCKS;
  if (!force && anchorX === lastCosmicLodAnchorX && anchorZ === lastCosmicLodAnchorZ) return;
  if (pendingCosmicLodBuild?.anchorX === anchorX && pendingCosmicLodBuild?.anchorZ === anchorZ) return;
  pendingCosmicLodBuild = {
    anchorX,
    anchorZ,
    nextIndex: 0,
    heights: new Float32Array(cosmicTerrainPositions.count),
    colors: new Float32Array(cosmicTerrainPositions.count * 3),
  };
  if (force) {
    while (pendingCosmicLodBuild) processCosmicTerrainBuild(cosmicTerrainPositions.count);
  }
}

function processCosmicTerrainBuild(sampleBudget = 8) {
  if (!pendingCosmicLodBuild) return;
  const build = pendingCosmicLodBuild;
  const finalIndex = Math.min(cosmicTerrainPositions.count, build.nextIndex + sampleBudget);
  while (build.nextIndex < finalIndex) {
    const index = build.nextIndex;
    build.nextIndex += 1;
    const localX = cosmicTerrainBaseXZ[index * 2];
    const localZ = cosmicTerrainBaseXZ[index * 2 + 1];
    const gx = build.anchorX + localX / BLOCK;
    const gz = build.anchorZ + localZ / BLOCK;
    const height = terrainHeight(gx, gz);
    build.heights[index] = Math.round((height * BLOCK) / 2048) * 2048;
    const color = terrainColorAt(height, gx, gz);
    build.colors[index * 3] = color.r;
    build.colors[index * 3 + 1] = color.g;
    build.colors[index * 3 + 2] = color.b;
  }
  if (build.nextIndex < cosmicTerrainPositions.count || pendingCosmicLodBuild !== build) return;

  for (let index = 0; index < cosmicTerrainPositions.count; index += 1) {
    cosmicTerrainPositions.setY(index, build.heights[index]);
  }
  cosmicTerrainColors.array.set(build.colors);
  cosmicTerrainPositions.needsUpdate = true;
  cosmicTerrainColors.needsUpdate = true;
  cosmicTerrain.position.set(build.anchorX * BLOCK, 0, build.anchorZ * BLOCK);
  cosmicTerrain.visible = true;
  lastCosmicLodAnchorX = build.anchorX;
  lastCosmicLodAnchorZ = build.anchorZ;
  pendingCosmicLodBuild = null;
}

const waterMaterial = new THREE.MeshBasicMaterial({
  color: 0x315e68,
  transparent: false,
  opacity: 1,
  depthWrite: true,
  side: THREE.DoubleSide,
  fog: true,
  dithering: true,
});
waterMaterial.onBeforeCompile = (shader) => {
  shader.uniforms.uWaterTime = { value: 0 };
  waterMaterial.userData.shader = shader;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vOceanWorldPosition;')
    .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvOceanWorldPosition = (modelMatrix * vec4(transformed, 1.0)).xyz;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vOceanWorldPosition;\nuniform float uWaterTime;')
    .replace('#include <color_fragment>', '#include <color_fragment>\nfloat oceanLongWave = 0.5 + 0.5 * sin(vOceanWorldPosition.x * 0.00135 + vOceanWorldPosition.z * 0.00102 + uWaterTime * 0.22);\nfloat oceanCrossWave = 0.5 + 0.5 * sin(vOceanWorldPosition.x * -0.0023 + vOceanWorldPosition.z * 0.00265 - uWaterTime * 0.31);\nfloat flowThread = smoothstep(0.91, 1.0, 0.5 + 0.5 * sin(vOceanWorldPosition.z * 0.0058 + sin(vOceanWorldPosition.x * 0.0018) * 2.4 + uWaterTime * 0.42));\nfloat oceanGlint = smoothstep(0.78, 1.0, oceanLongWave * 0.63 + oceanCrossWave * 0.37);\nfloat goldenPath = 1.0 - smoothstep(120.0, 920.0, abs(vOceanWorldPosition.x + vOceanWorldPosition.z * 0.13));\nfloat waterDistance = distance(cameraPosition, vOceanWorldPosition);\nfloat waterGrazing = pow(1.0 - clamp(normalize(cameraPosition - vOceanWorldPosition).y, 0.0, 1.0), 2.0);\nfloat horizonReflection = smoothstep(720.0, 7600.0, waterDistance) * waterGrazing;\ndiffuseColor.rgb *= 0.94 + oceanLongWave * 0.032 + oceanCrossWave * 0.012;\ndiffuseColor.rgb += vec3(0.035, 0.06, 0.065) * oceanGlint + vec3(0.11, 0.15, 0.16) * flowThread * (0.028 + waterGrazing * 0.035) + vec3(0.22, 0.16, 0.085) * goldenPath * (0.025 + oceanLongWave * 0.04);\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.45, 0.57, 0.59), 0.08 + horizonReflection * 0.24);');
};
waterMaterial.customProgramCacheKey = () => 'continental-ocean-flow-v3';
const water = new THREE.Mesh(new THREE.PlaneGeometry(220000, 220000), waterMaterial);
water.name = 'continental-ocean';
water.rotation.x = -Math.PI / 2;
const waterSurfaceY = (WATER_LEVEL + 1) * BLOCK + 0.35;
water.position.y = waterSurfaceY;
water.renderOrder = 1;
scene.add(water);
water.visible = false;
document.documentElement.dataset.waterRenderer = 'disabled / no global sea-level plane';
document.documentElement.dataset.terrainScale = '6,144 km high-visibility patch on a 60,000 km world-mountain climb';
document.documentElement.dataset.worldScale = '1 world unit = 1 metre';
document.documentElement.dataset.treeHeight = '13–23 m inhabited-belt canopy';
document.documentElement.dataset.mountainHeight = '30,000 km authored summit-to-abyss relief';
document.documentElement.dataset.oceanDepth = 'not applicable: the former ocean is now open abyss';
document.documentElement.dataset.terrainStyle = 'pure-3d inverse-curvature world-mountain / no backdrop';
document.documentElement.dataset.terrainRenderer = '40m near / 256m shoulder / 1640m far / 10.4km ultra / 76.8km cosmic physical terrain';
document.documentElement.dataset.voxelDetail = '2 m physical / terraced 16–48 m mountain strata';
document.documentElement.dataset.terrainLodUpdate = 'incremental-double-buffer';
document.documentElement.dataset.terrainOcclusionGuard = 'lit-flat-shaded-camera-cutout';
document.documentElement.dataset.viewDistance = '3.8 km detail / 31 km shoulder / 157 km far / 998 km ultra / 6144 km cosmic terrain';
document.documentElement.dataset.treeRenderer = '2.6 km instanced inhabited-belt canopy lod';
document.documentElement.dataset.worldTopology = 'one 60,000 km inverse-curvature world-mountain / remote body rises into view / summit theoretically visible through clear air';
document.documentElement.dataset.planetCurvature = 'inverse 6371 km radius / physical terrain rises with distance / no horizon occlusion';

const clouds = [];
const cloudPlacements = [
  [-6000, 2600, -18000, 1.02],
  [7000, 2400, -22000, 0.94],
  [-12000, 3000, -28000, 0.98],
  [13000, 3200, -33000, 0.9],
  [-19000, 1900, -12000, 0.94],
  [21000, 2700, -42000, 1.0],
  [-24000, 3500, -52000, 0.92],
  [30000, 2300, -10000, 0.7],
];

// Clouds are real low-poly volumes. The former Points sprites always faced the
// camera and flattened the whole mountain into a painted backdrop.
const cloudPuffGeometry = new THREE.SphereGeometry(1, 14, 10);
const cloudVolumeMaterials = [
  new THREE.MeshLambertMaterial({ color: 0x9ba9a5, emissive: 0x56615e, emissiveIntensity: 0.46, transparent: true, opacity: 0.38, depthWrite: false, fog: true }),
  new THREE.MeshLambertMaterial({ color: 0xe0e4dd, emissive: 0x777b75, emissiveIntensity: 0.34, transparent: true, opacity: 0.46, depthWrite: false, fog: true }),
  new THREE.MeshLambertMaterial({ color: 0xffedd0, emissive: 0x8b7458, emissiveIntensity: 0.3, transparent: true, opacity: 0.52, depthWrite: false, fog: true }),
];
const cloudPuffDummy = new THREE.Object3D();
const cloudPuffBaseScale = [
  new THREE.Vector3(320, 190, 275),
  new THREE.Vector3(390, 245, 335),
  new THREE.Vector3(300, 220, 275),
];

function softenCloudMaterial(material, cacheKey) {
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      'float cloudFacing = abs(dot(normalize(normal), normalize(vViewPosition)));\ndiffuseColor.a *= smoothstep(0.04, 0.72, cloudFacing);\n#include <opaque_fragment>',
    );
  };
  material.customProgramCacheKey = () => cacheKey;
}
cloudVolumeMaterials.forEach((material, index) => softenCloudMaterial(material, `solid-cloud-soft-edge-v2-${index}`));

function makeCloudPuffMesh(positions, material, layer, seedOffset, scaleMultiplier = 1, geometry = cloudPuffGeometry) {
  const count = positions.length / 3;
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  for (let index = 0; index < count; index += 1) {
    const variation = 0.7 + hash2(index + seedOffset, layer * 37.1 + 9.4) * 0.62;
    const stretch = 0.76 + hash2(index * 4.7, seedOffset - layer * 11.2) * 0.44;
    cloudPuffDummy.position.set(positions[index * 3], positions[index * 3 + 1], positions[index * 3 + 2]);
    cloudPuffDummy.rotation.set(
      (hash2(index + 7.3, seedOffset) - 0.5) * 0.36,
      hash2(index - 13.1, seedOffset + 4.8) * Math.PI,
      (hash2(index + 21.7, seedOffset - 18.2) - 0.5) * 0.3,
    );
    cloudPuffDummy.scale.copy(cloudPuffBaseScale[layer]).multiplyScalar(variation * scaleMultiplier);
    cloudPuffDummy.scale.y *= stretch;
    cloudPuffDummy.updateMatrix();
    mesh.setMatrixAt(index, cloudPuffDummy.matrix);
  }
  mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
  mesh.frustumCulled = false;
  return mesh;
}

function makeCloud(index) {
  const group = new THREE.Group();
  const layerPositions = [[], [], []];
  const towerHeight = index === cloudPlacements.length - 1 ? 0.38 : 0.62;
  for (let piece = 0; piece < 68; piece += 1) {
    const heightBias = Math.pow(hash2(piece + index * 43, 18.3), 1.55) * towerHeight;
    const layer = heightBias < 0.24 ? 0 : heightBias < 0.7 ? 1 : 2;
    const spread = 1 - heightBias * 0.44;
    const angle = hash2(piece * 17.1, index * 29.4) * Math.PI * 2;
    const radius = Math.sqrt(hash2(piece * 7.3 + index, 93.1)) * 1120 * spread;
    layerPositions[layer].push(
      Math.cos(angle) * radius + Math.sin(heightBias * 9 + index) * 170,
      (heightBias - 0.2) * 1850 + (hash2(piece, index + 11) - 0.5) * 260,
      Math.sin(angle) * radius * 0.5 + (hash2(index - piece, 4.2) - 0.5) * 320,
    );
  }
  layerPositions.forEach((positions, layer) => {
    const volume = makeCloudPuffMesh(positions, cloudVolumeMaterials[layer], layer, index * 47.3 + 11.7);
    volume.renderOrder = -1 + layer * 0.01;
    group.add(volume);
  });
  const [cloudX, clearance, cloudZ, scale] = cloudPlacements[index];
  const cloudY = terrainWorldYAt(cloudX, cloudZ, clearance);
  group.scale.setScalar(scale);
  group.position.set(cloudX, cloudY, cloudZ);
  group.userData.drift = 1.6 + hash2(index, 36) * 2.4;
  group.userData.homeY = cloudY;
  group.userData.clearance = clearance;
  scene.add(group);
  clouds.push(group);
}
for (let index = 0; index < cloudPlacements.length; index += 1) makeCloud(index);

// A fixed orographic cloud belt wraps the hero mountain. It is intentionally
// not attached to the camera and it never forms a horizon-wide flat sheet:
// the mountain can pass behind individual depth-tested cells, while large sky
// holes keep the formation reading as cumulus rather than water mist.
const lowCloudDeck = new THREE.Group();
// Dense cloudlets need far fewer segments than the sparse hero clouds. Their
// overlap supplies the soft silhouette, so extra per-puff polygons only cost
// frame time without adding visible volume at kilometre viewing distances.
const lowCloudPuffGeometry = new THREE.SphereGeometry(1, 8, 6);
const lowCloudMaterials = [
  new THREE.MeshLambertMaterial({ color: 0x91a5a1, emissive: 0x53625f, emissiveIntensity: 0.44, transparent: true, opacity: 0.43, depthWrite: false, depthTest: true, fog: true }),
  new THREE.MeshLambertMaterial({ color: 0xe2e7df, emissive: 0x747a73, emissiveIntensity: 0.32, transparent: true, opacity: 0.52, depthWrite: false, depthTest: true, fog: true }),
  new THREE.MeshLambertMaterial({ color: 0xffedcf, emissive: 0x897258, emissiveIntensity: 0.28, transparent: true, opacity: 0.58, depthWrite: false, depthTest: true, fog: true }),
];
lowCloudMaterials.forEach((material, index) => softenCloudMaterial(material, `orographic-cloud-soft-edge-v2-${index}`));
const lowCloudLayerPositions = [[], [], []];
let lowCloudCellCount = 0;
function addLowCloudCell(centerX, centerZ, radius, seed, baseY, towerHeight) {
  lowCloudCellCount += 1;
  const surfaceY = terrainWorldYAt(centerX, centerZ, baseY);
  for (let piece = 0; piece < 24; piece += 1) {
    const heightBias = Math.pow(hash2(seed + piece * 3.17, 47.2 - piece), 1.62);
    const layer = heightBias < 0.28 ? 0 : heightBias < 0.7 ? 1 : 2;
    const angle = hash2(seed - piece * 8.3, 119.4 + piece) * Math.PI * 2;
    const spread = (1 - heightBias * 0.64) * radius;
    const pieceRadius = Math.sqrt(hash2(seed + piece * 11.7, 307.2 - piece)) * spread;
    lowCloudLayerPositions[layer].push(
      centerX + Math.cos(angle) * pieceRadius,
      surfaceY + heightBias * towerHeight + (hash2(piece + seed, 73.1) - 0.5) * 42,
      centerZ + Math.sin(angle) * pieceRadius * 0.72,
    );
  }
}

for (let row = 0; row < 7; row += 1) {
  const z = -21000 - row * 4800;
  const halfWidth = 7000 + row * 1800;
  for (let column = 0; column < 4; column += 1) {
    const seed = row * 19.7 + column * 41.3;
    const centerX = lerp(-halfWidth, halfWidth, (column + 0.5) / 4) + (hash2(seed, 5.2) - 0.5) * 1500;
    // Preserve a broad, irregular window around the central crown and its
    // waterfall; cloud overlap at the sides makes its exposed summit feel tall.
    if (Math.abs(centerX) < 2600 && row < 5) continue;
    const centerZ = z + (hash2(seed, 27.8) - 0.5) * 1700;
    addLowCloudCell(
      centerX,
      centerZ,
      760 + hash2(seed, 88.1) * 720,
      seed,
      1280 + row * 145 + hash2(seed, 11.6) * 340,
      480 + hash2(seed, 62.4) * 760,
    );
  }
}
for (let index = 0; index < 12; index += 1) {
  const side = index % 2 === 0 ? -1 : 1;
  addLowCloudCell(
    side * (12000 + hash2(index * 3.1, 907.2) * 16000),
    -18000 - hash2(index * 7.7, 219.4) * 42000,
    820 + hash2(index, 149.8) * 720,
    1300 + index * 31.7,
    1500 + index * 58 + hash2(index, 37.4) * 640,
    520 + hash2(index, 88.2) * 820,
  );
}
// South of the inhabited shoulder, successive cloud archipelagos descend with
// the mountain instead of forming a flat fog floor. Looking down therefore
// reveals kilometres of open sky between physical lower ribs.
for (let row = 0; row < 3; row += 1) {
  const z = 6500 + row * 7600;
  for (let column = 0; column < 3; column += 1) {
    const seed = 1700 + row * 43.7 + column * 19.1;
    addLowCloudCell(
      (column - 1) * (5200 + row * 2100) + (hash2(seed, 8.4) - 0.5) * 1800,
      z + (hash2(seed, 32.9) - 0.5) * 2600,
      920 + hash2(seed, 54.1) * 900,
      seed,
      980 + row * 320,
      620 + hash2(seed, 71.6) * 960,
    );
  }
}
for (let layer = 0; layer < lowCloudMaterials.length; layer += 1) {
  const stratum = makeCloudPuffMesh(
    lowCloudLayerPositions[layer],
    lowCloudMaterials[layer],
    layer,
    880 + layer * 91.4,
    layer === 1 ? 0.46 : 0.43,
    lowCloudPuffGeometry,
  );
  stratum.renderOrder = 2.2 + layer * 0.01;
  lowCloudDeck.add(stratum);
}
lowCloudDeck.userData.anchorX = 0;
lowCloudDeck.userData.anchorZ = 0;
scene.add(lowCloudDeck);
document.documentElement.dataset.lowCloudSea = `stacked summitward and abyssward cloud archipelagos / ${lowCloudCellCount} cumulus cells / 100–260 m cloudlets`;

const lightShaftMaterial = new THREE.ShaderMaterial({
  uniforms: {
    uColor: { value: new THREE.Color(0xffd58b) },
    uOpacity: { value: 0.017 },
  },
  transparent: true,
  depthWrite: false,
  depthTest: true,
  blending: THREE.AdditiveBlending,
  side: THREE.DoubleSide,
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    varying vec2 vUv;
    uniform vec3 uColor;
    uniform float uOpacity;
    void main() {
      float lengthFade = pow(sin(vUv.y * 3.14159265), 0.46);
      float filament = 0.72 + sin(vUv.y * 37.0 + vUv.x * 11.0) * 0.09;
      gl_FragColor = vec4(uColor, uOpacity * lengthFade * filament);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }
  `,
});
const worldUpAxis = new THREE.Vector3(0, 1, 0);
function makeLightShaft(start, end, nearRadius, farRadius, opacityScale = 1) {
  const direction = end.clone().sub(start);
  const length = direction.length();
  const material = lightShaftMaterial.clone();
  material.uniforms = THREE.UniformsUtils.clone(lightShaftMaterial.uniforms);
  material.uniforms.uOpacity.value *= opacityScale;
  const shaft = new THREE.Mesh(
    new THREE.CylinderGeometry(nearRadius, farRadius, length, 16, 1, true),
    material,
  );
  shaft.position.copy(start).add(end).multiplyScalar(0.5);
  shaft.quaternion.setFromUnitVectors(worldUpAxis, direction.normalize());
  shaft.renderOrder = 2;
  scene.add(shaft);
  return shaft;
}
const lightShafts = [
  makeLightShaft(new THREE.Vector3(-9000, terrainWorldYAt(-9000, -36000, 11200), -36000), new THREE.Vector3(-2500, terrainWorldYAt(-2500, -22500, 460), -22500), 210, 1500, 1.18),
  makeLightShaft(new THREE.Vector3(-1800, terrainWorldYAt(-1800, -33000, 9800), -33000), new THREE.Vector3(2600, terrainWorldYAt(2600, -24000, 320), -24000), 170, 1220, 0.86),
  makeLightShaft(new THREE.Vector3(-13800, terrainWorldYAt(-13800, -41000, 10400), -41000), new THREE.Vector3(-7200, terrainWorldYAt(-7200, -26000, 760), -26000), 240, 1360, 0.74),
];
document.documentElement.dataset.atmosphere = 'procedural-cloud-volumes / world-space-crepuscular-rays';
document.documentElement.dataset.cloudRenderer = 'instanced solid cloud volumes / no camera-facing cloud sprites';

// The sky layer is navigable geography, not a panorama. Each island has a
// kilometre-scale rock volume, a lit underside, a forest of real 16–24 m trees
// and waterfalls that hang in world space. Flying past it exposes a different
// back and underside, which is the test a backdrop can never pass.
const skyIslandRockMaterial = new THREE.MeshLambertMaterial({
  color: 0x87938e,
  emissive: 0x3d4744,
  emissiveIntensity: 0.5,
  flatShading: true,
  fog: true,
});
const skyIslandTopMaterial = new THREE.MeshLambertMaterial({
  color: 0x536f4c,
  emissive: 0x253b28,
  emissiveIntensity: 0.42,
  flatShading: true,
  fog: true,
});
const skyIslandTrunkMaterial = new THREE.MeshLambertMaterial({ color: 0x65462f, emissive: 0x24170f, emissiveIntensity: 0.26, fog: true });
const skyIslandCanopyMaterial = new THREE.MeshLambertMaterial({ color: 0x173f2e, emissive: 0x0c2218, emissiveIntensity: 0.48, flatShading: true, fog: true });
const skyIslandWaterMaterial = new THREE.MeshBasicMaterial({ color: 0xc7e5e1, transparent: true, opacity: 0.62, depthWrite: false, fog: true });
const skyIslandRockGeometry = new THREE.DodecahedronGeometry(1, 1);
const skyIslandSpireGeometry = new THREE.ConeGeometry(1, 1, 7, 1, false);
skyIslandSpireGeometry.rotateZ(Math.PI);
const skyTreeTrunkGeometry = new THREE.BoxGeometry(1, 1, 1);
const skyTreeCanopyGeometry = new THREE.DodecahedronGeometry(1, 0);

function makeSkyIsland(position, radiusX, radiusZ, depth, seed) {
  const group = new THREE.Group();
  group.name = `sky-island-${seed.toFixed(1)}`;
  group.position.copy(position);

  const core = new THREE.Mesh(skyIslandRockGeometry, skyIslandRockMaterial);
  core.scale.set(radiusX * 0.88, depth * 0.64, radiusZ * 0.86);
  core.position.y = -depth * 0.5;
  core.rotation.set(0.08, seed * 0.17, -0.035);
  group.add(core);
  for (let lobe = 0; lobe < 4; lobe += 1) {
    const angle = seed + lobe * Math.PI * 0.5;
    const buttress = new THREE.Mesh(skyIslandRockGeometry, skyIslandRockMaterial);
    buttress.position.set(Math.cos(angle) * radiusX * 0.38, -depth * (0.48 + hash2(seed, lobe) * 0.3), Math.sin(angle) * radiusZ * 0.36);
    buttress.scale.set(radiusX * (0.38 + hash2(lobe, seed + 4) * 0.2), depth * (0.32 + hash2(seed + 9, lobe) * 0.3), radiusZ * (0.34 + hash2(lobe + 7, seed) * 0.2));
    buttress.rotation.set(hash2(seed, lobe + 21) * 0.18, angle, hash2(lobe + 4, seed) * 0.16);
    group.add(buttress);
  }
  for (let spire = 0; spire < 7; spire += 1) {
    const angle = seed * 0.23 + spire * Math.PI * 0.285;
    const radial = spire === 0 ? 0 : 0.16 + hash2(seed + spire, 68.2) * 0.34;
    const rockSpire = new THREE.Mesh(skyIslandSpireGeometry, skyIslandRockMaterial);
    rockSpire.position.set(Math.cos(angle) * radiusX * radial, -depth * (0.7 + hash2(spire, seed + 31) * 0.22), Math.sin(angle) * radiusZ * radial);
    rockSpire.scale.set(
      radiusX * (0.17 + hash2(seed, spire + 61) * 0.2),
      depth * (0.72 + hash2(spire + 9, seed) * 0.6),
      radiusZ * (0.16 + hash2(seed + 12, spire) * 0.19),
    );
    rockSpire.rotation.y = angle * 0.42;
    group.add(rockSpire);
  }

  const surfaceY = depth * 0.14 + 90;
  for (let patch = 0; patch < 6; patch += 1) {
    const angle = seed * 0.31 + patch * Math.PI * 0.37;
    const topPatch = new THREE.Mesh(skyIslandRockGeometry, skyIslandTopMaterial);
    const radial = patch === 0 ? 0 : 0.24 + hash2(seed + patch, 86.7) * 0.22;
    const patchHeight = 180 + hash2(seed, patch + 29) * 170;
    topPatch.position.set(Math.cos(angle) * radiusX * radial, surfaceY - patchHeight * 0.72 + hash2(patch, seed + 17) * 28, Math.sin(angle) * radiusZ * radial);
    topPatch.scale.set(
      radiusX * (patch === 0 ? 0.62 : 0.34 + hash2(patch + 8, seed) * 0.18),
      patchHeight,
      radiusZ * (patch === 0 ? 0.58 : 0.32 + hash2(seed + 13, patch) * 0.18),
    );
    topPatch.rotation.set((hash2(patch, seed) - 0.5) * 0.08, angle * 0.37, (hash2(seed + 5, patch) - 0.5) * 0.08);
    group.add(topPatch);
  }

  const treeCount = 52;
  const trunks = new THREE.InstancedMesh(skyTreeTrunkGeometry, skyIslandTrunkMaterial, treeCount);
  const canopies = new THREE.InstancedMesh(skyTreeCanopyGeometry, skyIslandCanopyMaterial, treeCount);
  const islandTreeDummy = new THREE.Object3D();
  for (let index = 0; index < treeCount; index += 1) {
    const angle = hash2(index + seed, 71.4) * Math.PI * 2;
    const radius = Math.sqrt(hash2(index * 7.7, seed + 33.1)) * 0.82;
    const x = Math.cos(angle) * radiusX * radius;
    const z = Math.sin(angle) * radiusZ * radius;
    const treeHeight = 16 + hash2(index + 91, seed) * 8;
    islandTreeDummy.position.set(x, surfaceY + treeHeight * 0.34, z);
    islandTreeDummy.rotation.set(0, hash2(seed + index, 28.5) * Math.PI, 0);
    islandTreeDummy.scale.set(1.5, treeHeight * 0.68, 1.5);
    islandTreeDummy.updateMatrix();
    trunks.setMatrixAt(index, islandTreeDummy.matrix);
    islandTreeDummy.position.y = surfaceY + treeHeight * 0.82;
    islandTreeDummy.scale.set(6 + treeHeight * 0.12, 5 + treeHeight * 0.13, 6 + treeHeight * 0.12);
    islandTreeDummy.updateMatrix();
    canopies.setMatrixAt(index, islandTreeDummy.matrix);
  }
  trunks.instanceMatrix.setUsage(THREE.StaticDrawUsage);
  canopies.instanceMatrix.setUsage(THREE.StaticDrawUsage);
  group.add(trunks, canopies);

  for (let fall = 0; fall < 2; fall += 1) {
    const angle = seed * 0.71 + fall * 2.35;
    const length = depth * (0.72 + hash2(seed, fall + 44) * 0.48);
    const waterfall = new THREE.Mesh(new THREE.CylinderGeometry(7, 18, length, 7, 1), skyIslandWaterMaterial);
    waterfall.position.set(Math.cos(angle) * radiusX * 0.82, surfaceY - length * 0.5, Math.sin(angle) * radiusZ * 0.82);
    waterfall.rotation.z = (hash2(seed, fall + 13) - 0.5) * 0.035;
    group.add(waterfall);
  }
  group.traverse((child) => { if (child.isMesh) child.frustumCulled = false; });
  scene.add(group);
  return group;
}

const skyIslands = [
  makeSkyIsland(new THREE.Vector3(16500, terrainWorldYAt(16500, -23500, 5100), -23500), 1800, 1400, 900, 4.7),
  makeSkyIsland(new THREE.Vector3(-23000, terrainWorldYAt(-23000, -38500, 6800), -38500), 2600, 1900, 1400, 12.9),
  makeSkyIsland(new THREE.Vector3(8500, terrainWorldYAt(8500, -54000, 8400), -54000), 1600, 1200, 1100, 27.3),
  makeSkyIsland(new THREE.Vector3(39000, terrainWorldYAt(39000, 17000, 4600), 17000), 1300, 1000, 780, 42.1),
];
document.documentElement.dataset.skyGeography = `${skyIslands.length} detached physical mountain ribs / 2.6–5.2 km spans / 16–24 m scale trees`;

function makeMistTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const context = canvas.getContext('2d');
  const gradient = context.createRadialGradient(128, 32, 4, 128, 32, 126);
  gradient.addColorStop(0, 'rgba(226,238,234,.48)');
  gradient.addColorStop(0.5, 'rgba(205,224,221,.24)');
  gradient.addColorStop(1, 'rgba(190,213,211,0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 256, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const valleyMists = [];
const mistTexture = makeMistTexture();
for (let index = 0; index < 11; index += 1) {
  const gz = -1250 - index * 690;
  const gx = Math.sin((gz + 620) * 0.00118) * 260 + Math.sin((gz - 900) * 0.0024) * 92;
  const mist = new THREE.Sprite(new THREE.SpriteMaterial({ map: mistTexture, color: 0xd9e8e4, transparent: true, opacity: 0.13, depthWrite: false, fog: true }));
  mist.position.set(gx + (hash2(index, 17) - 0.5) * 720, 95 + hash2(index, 31) * 210, gz);
  mist.scale.set(1250 + hash2(index, 47) * 1100, 170 + hash2(index, 53) * 180, 1);
  mist.visible = false;
  scene.add(mist);
  valleyMists.push(mist);
}

// Horizontal cloud shelves provide an unambiguous altitude ruler: forest at
// the valley floor, cloud at 0.8–2.2 km, and snow summits still rising above it.
// These are real depth-tested objects, so flying around a ridge changes their
// occlusion and parallax instead of revealing a backdrop trick.
const orographicMists = [];
const orographicMistPlacements = [
  [-980, 780, -2700, 1900, 230],
  [920, 1040, -3650, 2400, 270],
  [-620, 1390, -5050, 2850, 310],
  [1180, 1760, -6650, 3400, 350],
  [-160, 2180, -8350, 4300, 410],
];
for (let index = 0; index < orographicMistPlacements.length; index += 1) {
  const [x, y, z, width, height] = orographicMistPlacements[index];
  const mist = new THREE.Sprite(new THREE.SpriteMaterial({
    map: mistTexture,
    color: index < 2 ? 0xc8dbd6 : 0xdce4df,
    transparent: true,
    opacity: 0.1,
    depthWrite: false,
    depthTest: true,
    fog: true,
  }));
  mist.position.set(x, y, z);
  mist.scale.set(width, height, 1);
  mist.userData.phase = index * 0.83;
  // Kept only as a legacy tuning reference. Camera-facing fog shelves made
  // the cliff look painted; the instanced cloud volumes now carry this role.
  mist.visible = false;
  scene.add(mist);
  orographicMists.push(mist);
}

const waterfallFlowMaterial = new THREE.ShaderMaterial({
  uniforms: { uTime: { value: 0 } },
  transparent: true,
  depthWrite: false,
  depthTest: true,
  blending: THREE.AdditiveBlending,
  side: THREE.DoubleSide,
  vertexShader: `
    varying vec2 vUv;
    uniform float uTime;
    void main() {
      vUv = uv;
      vec3 moved = position;
      moved.x += sin(uv.y * 31.0 + uTime * 1.8) * 8.0;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(moved, 1.0);
    }
  `,
  fragmentShader: `
    varying vec2 vUv;
    uniform float uTime;
    void main() {
      float edge = smoothstep(0.0, 0.13, vUv.x) * smoothstep(0.0, 0.13, 1.0 - vUv.x);
      float stream = 0.58 + 0.42 * sin(vUv.x * 73.0 + vUv.y * 19.0 - uTime * 4.2);
      float broken = smoothstep(0.18, 0.92, stream);
      float fallFade = smoothstep(0.0, 0.08, vUv.y) * smoothstep(0.0, 0.06, 1.0 - vUv.y);
      vec3 color = mix(vec3(0.34, 0.67, 0.72), vec3(0.91, 0.97, 0.91), broken);
      gl_FragColor = vec4(color, edge * fallFade * (0.19 + broken * 0.34));
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }
  `,
});
const painterlyWaterfall = new THREE.Mesh(
  new THREE.PlaneGeometry(138, 2320, 12, 112),
  waterfallFlowMaterial,
);
painterlyWaterfall.position.set(-1580, 1260, -3220);
painterlyWaterfall.rotation.y = -0.08;
painterlyWaterfall.renderOrder = 3;
scene.add(painterlyWaterfall);
const waterfallMist = new THREE.Sprite(new THREE.SpriteMaterial({
  map: mistTexture,
  color: 0xcfe6df,
  transparent: true,
  opacity: 0.34,
  depthWrite: false,
  fog: true,
}));
waterfallMist.position.set(-1580, 105, -3150);
waterfallMist.scale.set(720, 180, 1);
scene.add(waterfallMist);
painterlyWaterfall.visible = false;
waterfallMist.visible = false;

const waterfallMaterial = new THREE.MeshBasicMaterial({ color: 0xf1f6ee, transparent: true, opacity: 0.66, depthWrite: false, fog: true });
const waterfallDummy = new THREE.Object3D();
const waterfallCool = new THREE.Color(0xb7d1cd);
const waterfallFoam = new THREE.Color(0xf2f2df);
const waterfalls = [];

function makeVoxelWaterfall(x, z, baseY, height, width, lean = 0) {
  const segmentHeight = 44;
  const segments = Math.ceil(height / segmentHeight);
  const waterfall = new THREE.InstancedMesh(blockGeometry, waterfallMaterial, segments);
  for (let index = 0; index < segments; index += 1) {
    const progress = index / Math.max(1, segments - 1);
    const sway = Math.sin(index * 0.83 + x * 0.001) * width * 0.08;
    waterfallDummy.position.set(x + sway, baseY + (index + 0.5) * segmentHeight, z - progress * lean);
    waterfallDummy.rotation.set(0, Math.sin(index * 0.47) * 0.055, 0);
    waterfallDummy.scale.set((width * (0.78 + Math.sin(index * 1.7) * 0.12)) / BLOCK, segmentHeight / BLOCK, 1.45);
    waterfallDummy.updateMatrix();
    waterfall.setMatrixAt(index, waterfallDummy.matrix);
    waterfall.setColorAt(index, index % 5 === 0 || index < 2 ? waterfallFoam : waterfallCool);
  }
  waterfall.instanceMatrix.setUsage(THREE.StaticDrawUsage);
  waterfall.frustumCulled = false;
  waterfall.renderOrder = 2;
  scene.add(waterfall);
  waterfalls.push(waterfall);
}

// Legacy straight stacks are kept as a reusable effect but not instantiated in
// the vista. The cascades below sample the actual terrain and hug its surface.
function makeTerrainCascade(startX, startZ, endX, endZ, width, segments, seed) {
  const cascade = new THREE.InstancedMesh(blockGeometry, waterfallMaterial, segments - 1);
  const points = [];
  for (let index = 0; index < segments; index += 1) {
    const progress = index / (segments - 1);
    const x = lerp(startX, endX, progress) + Math.sin(progress * 12.4 + seed) * width * 0.34;
    const z = lerp(startZ, endZ, progress) + Math.sin(progress * 7.1 + seed * 0.7) * 34;
    const y = terrainHeight(x / BLOCK, z / BLOCK) * BLOCK + 13 + Math.sin(progress * 21.0 + seed) * 5;
    points.push(new THREE.Vector3(x, y, z));
  }

  const segmentDirection = new THREE.Vector3();
  const segmentMidpoint = new THREE.Vector3();
  for (let index = 0; index < points.length - 1; index += 1) {
    const current = points[index];
    const next = points[index + 1];
    segmentDirection.copy(next).sub(current);
    const length = segmentDirection.length();
    segmentMidpoint.copy(current).add(next).multiplyScalar(0.5);
    waterfallDummy.position.copy(segmentMidpoint);
    waterfallDummy.quaternion.setFromUnitVectors(worldUpAxis, segmentDirection.normalize());
    // Small gaps and width changes keep the cascade from reading as a ruler.
    const broken = index % 11 === 6 ? 0.52 : 1;
    waterfallDummy.scale.set(
      (width * (0.72 + hash2(index + seed, 18.1) * 0.34)) / BLOCK,
      (length * broken) / BLOCK,
      2.1 + hash2(index, seed + 91.4) * 1.2,
    );
    waterfallDummy.updateMatrix();
    cascade.setMatrixAt(index, waterfallDummy.matrix);
    cascade.setColorAt(index, index % 7 === 0 ? waterfallFoam : waterfallCool);
  }
  cascade.instanceMatrix.setUsage(THREE.StaticDrawUsage);
  cascade.frustumCulled = false;
  cascade.renderOrder = 2;
  scene.add(cascade);
  waterfalls.push(cascade);
}

makeTerrainCascade(-5200, -22500, -6600, -36500, 120, 90, 7.2);
makeTerrainCascade(7400, -26000, 9100, -43000, 100, 88, 19.6);

// Hundreds of real rock volumes break the massif's large triangles into
// ledges, talus shelves and sun-catching buttresses. They are half-embedded in
// the sampled terrain, so none can float or become a camera-facing decal.
const HERO_OUTCROP_MAX = 760;
const heroOutcropGeometry = new THREE.DodecahedronGeometry(1, 0);
const heroOutcropMaterial = new THREE.MeshLambertMaterial({
  color: 0xffffff,
  vertexColors: true,
  flatShading: true,
  emissive: 0x2d2b27,
  emissiveIntensity: 0.18,
  fog: true,
});
const heroOutcrops = new THREE.InstancedMesh(heroOutcropGeometry, heroOutcropMaterial, HERO_OUTCROP_MAX);
const heroOutcropDummy = new THREE.Object3D();
const heroOutcropNormal = new THREE.Vector3();
const heroOutcropColor = new THREE.Color();
let heroOutcropCount = 0;

for (let sample = 0; sample < 3100 && heroOutcropCount < HERO_OUTCROP_MAX; sample += 1) {
  const gx = lerp(-3600, 3600, hash2(sample + 311.8, 97.4));
  const gz = lerp(-7900, -1750, hash2(sample * 4.73 - 88.1, 603.2));
  const massifHeight = monumentalMassif(gx, gz);
  if (massifHeight < 300) continue;
  const height = terrainHeight(gx, gz);
  const materialName = topMaterialName(height, gx, gz);
  if (materialName !== 'stone') continue;

  const span = 9;
  const left = terrainHeight(gx - span, gz);
  const right = terrainHeight(gx + span, gz);
  const near = terrainHeight(gx, gz + span);
  const far = terrainHeight(gx, gz - span);
  heroOutcropNormal.set(left - right, span * 2, near - far).normalize();
  const steepness = 1 - heroOutcropNormal.y;
  if (steepness < 0.055 && hash2(sample, 221.7) < 0.76) continue;

  const variation = hash2(sample * 8.1, 117.6);
  const shelf = hash2(sample - 41.7, 887.3);
  const scaleX = 24 + variation * 70 + steepness * 68;
  const scaleY = 3 + shelf * 9 + steepness * 12;
  const scaleZ = 10 + hash2(sample * 3.4, 42.8) * 34;
  heroOutcropDummy.position.set(gx * BLOCK, (height + 1) * BLOCK - scaleY * 0.56, gz * BLOCK);
  heroOutcropDummy.quaternion.setFromUnitVectors(worldUpAxis, heroOutcropNormal);
  heroOutcropDummy.rotateY(hash2(sample + 8.9, 332.1) * Math.PI);
  heroOutcropDummy.scale.set(scaleX, scaleY, scaleZ);
  heroOutcropDummy.updateMatrix();
  heroOutcrops.setMatrixAt(heroOutcropCount, heroOutcropDummy.matrix);

  heroOutcropColor.copy(terrainColorAt(height, gx, gz));
  heroOutcropColor.offsetHSL(0, -0.025, 0.018);
  heroOutcrops.setColorAt(heroOutcropCount, heroOutcropColor);
  heroOutcropCount += 1;
}
heroOutcrops.count = heroOutcropCount;
heroOutcrops.instanceMatrix.setUsage(THREE.StaticDrawUsage);
heroOutcrops.frustumCulled = false;
// Do not add this experimental layer to the scene. Even terrain-matched
// instance colors produced black back-facing shards from the flight camera.
// The eroded heightfield itself now supplies the physical cliff relief.
document.documentElement.dataset.geologyRelief = 'native eroded terrain facets / separate outcrop layer disabled';

function makeBirdTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 96;
  canvas.height = 48;
  const context = canvas.getContext('2d');
  context.strokeStyle = '#15241f';
  context.lineWidth = 7;
  context.lineCap = 'round';
  context.beginPath();
  context.moveTo(7, 31);
  context.quadraticCurveTo(27, 8, 48, 28);
  context.quadraticCurveTo(69, 8, 89, 31);
  context.stroke();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const vistaFlocks = [];
function makeVistaFlock(center, count, spread, size, seed) {
  const positions = new Float32Array(count * 3);
  for (let index = 0; index < count; index += 1) {
    const angle = hash2(index + seed, 501.2) * Math.PI * 2;
    const radius = Math.sqrt(hash2(index * 3.9 + seed, 707.4));
    positions[index * 3] = Math.cos(angle) * radius * spread.x;
    positions[index * 3 + 1] = (hash2(index * 8.3, seed + 27.1) - 0.5) * spread.y;
    positions[index * 3 + 2] = Math.sin(angle) * radius * spread.z;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const flock = new THREE.Points(geometry, new THREE.PointsMaterial({
    map: makeBirdTexture(),
    color: 0x213029,
    transparent: true,
    opacity: 0.86,
    alphaTest: 0.1,
    depthWrite: false,
    fog: true,
    size,
    sizeAttenuation: true,
  }));
  flock.position.copy(center);
  flock.userData.home = center.clone();
  flock.userData.phase = seed;
  flock.userData.drift = 3.5 + hash2(seed, 19.3) * 5.5;
  flock.frustumCulled = false;
  scene.add(flock);
  vistaFlocks.push(flock);
}

makeVistaFlock(new THREE.Vector3(-180, terrainWorldYAt(-180, -4200, 350), -4200), 18, new THREE.Vector3(360, 92, 190), 1.8, 3.1);
makeVistaFlock(new THREE.Vector3(-6100, terrainWorldYAt(-6100, -21000, 1850), -21000), 25, new THREE.Vector3(620, 180, 330), 2.6, 17.4);
makeVistaFlock(new THREE.Vector3(7200, terrainWorldYAt(7200, -33500, 3900), -33500), 32, new THREE.Vector3(920, 290, 520), 3.2, 43.8);

// A physical sky colossus supplies the missing moving scale reference. It is
// over a kilometre from wingtip to wingtip, yet the attached 2.4 m birds retain
// their actual size. Its slow five-minute circuit can be intercepted and flown
// around from any direction; no camera-facing card or forced camera is used.
const colossusHullGeometry = new THREE.SphereGeometry(1, 18, 12);
const colossusHullMaterial = new THREE.MeshLambertMaterial({
  color: 0xa5b4b2,
  emissive: 0x445657,
  emissiveIntensity: 0.62,
  flatShading: true,
  fog: true,
});
const colossusBellyMaterial = new THREE.MeshLambertMaterial({
  color: 0xc9c8b7,
  emissive: 0x5c625d,
  emissiveIntensity: 0.68,
  flatShading: true,
  fog: true,
});
const colossusGlowMaterial = new THREE.MeshBasicMaterial({ color: 0x9effe2, toneMapped: false, fog: true });
const skyColossus = new THREE.Group();
skyColossus.name = 'sky-colossus';

function addColossusVolume(scale, position, material = colossusHullMaterial, rotation = [0, 0, 0]) {
  const volume = new THREE.Mesh(colossusHullGeometry, material);
  volume.scale.set(...scale);
  volume.position.set(...position);
  volume.rotation.set(...rotation);
  volume.frustumCulled = false;
  skyColossus.add(volume);
  return volume;
}

addColossusVolume([92, 72, 305], [0, 0, 0]);
addColossusVolume([70, 38, 210], [0, -55, 35], colossusBellyMaterial);
const colossusLeftWing = addColossusVolume([360, 24, 142], [-255, 18, 10], colossusHullMaterial, [0, 0.18, 0.045]);
const colossusRightWing = addColossusVolume([360, 24, 142], [255, 18, 10], colossusHullMaterial, [0, -0.18, -0.045]);
addColossusVolume([128, 26, 112], [-70, 8, 292], colossusHullMaterial, [0.05, -0.42, 0]);
addColossusVolume([128, 26, 112], [70, 8, 292], colossusHullMaterial, [0.05, 0.42, 0]);
addColossusVolume([34, 74, 78], [0, 62, 244], colossusHullMaterial, [0.16, 0, 0]);
for (const side of [-1, 1]) {
  const eye = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 7), colossusGlowMaterial);
  eye.scale.set(11, 8, 5);
  eye.position.set(side * 42, 30, -278);
  skyColossus.add(eye);
}
const escortPositions = new Float32Array(54 * 3);
for (let index = 0; index < 54; index += 1) {
  const angle = hash2(index + 88.3, 17.2) * Math.PI * 2;
  const radius = 420 + hash2(index * 9.1, 44.8) * 620;
  escortPositions[index * 3] = Math.cos(angle) * radius;
  escortPositions[index * 3 + 1] = (hash2(index + 14.6, 92.1) - 0.5) * 250;
  escortPositions[index * 3 + 2] = Math.sin(angle) * radius * 0.72;
}
const escortGeometry = new THREE.BufferGeometry();
escortGeometry.setAttribute('position', new THREE.BufferAttribute(escortPositions, 3));
const colossusEscorts = new THREE.Points(escortGeometry, new THREE.PointsMaterial({
  map: makeBirdTexture(),
  color: 0x173027,
  size: 2.4,
  sizeAttenuation: true,
  transparent: true,
  opacity: 0.9,
  alphaTest: 0.1,
  depthWrite: false,
  fog: true,
}));
colossusEscorts.frustumCulled = false;
skyColossus.add(colossusEscorts);
scene.add(skyColossus);

function updateSkyColossus(elapsed) {
  const angle = elapsed * 0.018 + 0.65;
  const colossusX = Math.cos(angle) * 8000;
  const colossusZ = -20000 + Math.sin(angle) * 5200;
  skyColossus.position.set(
    colossusX,
    terrainWorldYAt(colossusX, colossusZ, 3700 + Math.sin(angle * 1.7) * 520),
    colossusZ,
  );
  skyColossus.rotation.set(Math.sin(elapsed * 0.07) * 0.025, Math.PI - angle, Math.sin(elapsed * 0.11) * 0.035);
  const wingPulse = Math.sin(elapsed * 0.62) * 0.026;
  colossusLeftWing.rotation.z = 0.045 + wingPulse;
  colossusRightWing.rotation.z = -0.045 - wingPulse;
  colossusEscorts.rotation.y = elapsed * 0.045;
}
updateSkyColossus(0);
document.documentElement.dataset.skyColossus = '1120 m physical moving creature / 2.4 m escort birds / 5.8 min free-flight circuit';

function updateVistaLandmarks(elapsed) {
  for (let index = 0; index < vistaFlocks.length; index += 1) {
    const flock = vistaFlocks[index];
    flock.position.x = flock.userData.home.x + Math.sin(elapsed * 0.09 + flock.userData.phase) * 150 + elapsed * flock.userData.drift;
    flock.position.y = flock.userData.home.y + Math.sin(elapsed * 0.7 + flock.userData.phase) * 18;
    flock.rotation.y = Math.sin(elapsed * 0.13 + flock.userData.phase) * 0.32;
  }
  updateSkyColossus(elapsed);
}

document.documentElement.dataset.landmarkScale = '13–23 m trees / 1.8–3.2 m birds / kilometre cloud cells / 1120 m moving colossus';
document.documentElement.dataset.monumentalComposition = '60deg lens / inhabited shoulder / continuous upper crown and lower abyss';

function updateClouds(dt) {
  waterfallFlowMaterial.uniforms.uTime.value += dt;
  for (const cloud of clouds) {
    cloud.position.x += dt * cloud.userData.drift;
    let dx = cloud.position.x - camera.position.x;
    let dz = cloud.position.z - camera.position.z;
    if (dx > 60000) cloud.position.x -= 120000;
    if (dx < -60000) cloud.position.x += 120000;
    if (dz > 70000) cloud.position.z -= 140000;
    if (dz < -70000) cloud.position.z += 140000;
    if (Math.abs(dx) > 60000 || Math.abs(dz) > 70000) {
      cloud.userData.homeY = terrainWorldYAt(cloud.position.x, cloud.position.z, cloud.userData.clearance);
    }
    cloud.position.y = cloud.userData.homeY + Math.sin(cloud.position.x * 0.00018) * 24;
  }
  lowCloudDeck.position.y = Math.sin(performance.now() * 0.000055) * 7;
  for (let index = 0; index < valleyMists.length; index += 1) {
    valleyMists[index].material.opacity = 0.105 + Math.sin(performance.now() * 0.00022 + index) * 0.022;
  }
  for (let index = 0; index < orographicMists.length; index += 1) {
    const mist = orographicMists[index];
    mist.position.x += Math.sin(performance.now() * 0.00005 + mist.userData.phase) * dt * 1.8;
    mist.material.opacity = 0.085 + Math.sin(performance.now() * 0.00016 + mist.userData.phase) * 0.018;
  }
}

// A broadleaf canopy LOD turns the warm coastal half of the mega-island into
// a continuous rainforest. Individual crowns stay at a real 13–23 m scale, so
// the 2–3.7 km peaks retain their Bierstadt-like immensity.
const SCENIC_TREE_MAX = 9000;
const SCENIC_TREE_SPACING_BLOCKS = 10;
const SCENIC_TREE_GRID_RADIUS = 130;
const SCENIC_TREE_RECENTER_BLOCKS = 1400;
const scenicTreeOffsets = [];
for (let offsetX = -SCENIC_TREE_GRID_RADIUS; offsetX <= SCENIC_TREE_GRID_RADIUS; offsetX += 1) {
  for (let offsetZ = -SCENIC_TREE_GRID_RADIUS; offsetZ <= SCENIC_TREE_GRID_RADIUS; offsetZ += 1) {
    const distance = Math.hypot(offsetX, offsetZ) * SCENIC_TREE_SPACING_BLOCKS * BLOCK;
    const blueNoiseKeep = hash2(offsetX + 841.3, offsetZ - 613.7) >= 0.42;
    if (blueNoiseKeep && distance >= 34 && distance <= 2600) scenicTreeOffsets.push(offsetX, offsetZ);
  }
}
const scenicTreeLowerGeometry = new THREE.BoxGeometry(8.4, 4.2, 7.6);
scenicTreeLowerGeometry.translate(0, 8.0, 0);
const scenicTreeUpperGeometry = new THREE.BoxGeometry(5.8, 4.3, 6.6);
scenicTreeUpperGeometry.translate(0, 11.65, 0);
const scenicTreeAccentGeometry = new THREE.BoxGeometry(4.7, 3.4, 4.9);
scenicTreeAccentGeometry.translate(0, 9.8, 0);
const scenicTreeTrunkGeometry = new THREE.CylinderGeometry(0.44, 0.64, 8.2, 6);
scenicTreeTrunkGeometry.translate(0, 4.1, 0);
const scenicTreeMaterial = new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0x06120b, emissiveIntensity: 0.12, fog: true, flatShading: true });
const scenicTreeTrunkMaterial = new THREE.MeshLambertMaterial({ color: 0x65503b, emissive: 0x160e08, emissiveIntensity: 0.1, fog: true, flatShading: true });
const scenicTreesLower = new THREE.InstancedMesh(scenicTreeLowerGeometry, scenicTreeMaterial, SCENIC_TREE_MAX);
const scenicTreesUpper = new THREE.InstancedMesh(scenicTreeUpperGeometry, scenicTreeMaterial, SCENIC_TREE_MAX);
const scenicTreesAccent = new THREE.InstancedMesh(scenicTreeAccentGeometry, scenicTreeMaterial, SCENIC_TREE_MAX);
const scenicTreeTrunks = new THREE.InstancedMesh(scenicTreeTrunkGeometry, scenicTreeTrunkMaterial, SCENIC_TREE_MAX);
scenicTreesLower.name = 'rainforest-lower-canopies';
scenicTreesUpper.name = 'rainforest-upper-canopies';
scenicTreesAccent.name = 'rainforest-accent-canopies';
scenicTreeTrunks.name = 'rainforest-trunks';
const scenicTreeDummy = new THREE.Object3D();
const scenicTreeColor = new THREE.Color();
const scenicTreeHighlight = new THREE.Color(0x426342);
const scenicTreePalette = [0x173b2d, 0x204a34, 0x2b5637, 0x1b433d].map((color) => new THREE.Color(color));
let lastScenicTreeAnchorX = Number.NaN;
let lastScenicTreeAnchorZ = Number.NaN;
let pendingScenicTreeBuild = null;
const scenicTreeCommitMatrix = new THREE.Matrix4();
for (const mesh of [scenicTreesLower, scenicTreesUpper, scenicTreesAccent, scenicTreeTrunks]) {
  mesh.count = 0;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  scene.add(mesh);
}

function updateScenicTrees(force = false) {
  const cameraGX = camera.position.x / BLOCK;
  const cameraGZ = camera.position.z / BLOCK;
  const anchorX = Math.round(cameraGX / SCENIC_TREE_RECENTER_BLOCKS) * SCENIC_TREE_RECENTER_BLOCKS;
  const anchorZ = Math.round(cameraGZ / SCENIC_TREE_RECENTER_BLOCKS) * SCENIC_TREE_RECENTER_BLOCKS;
  if (!force && anchorX === lastScenicTreeAnchorX && anchorZ === lastScenicTreeAnchorZ) return;
  if (pendingScenicTreeBuild?.anchorX === anchorX && pendingScenicTreeBuild?.anchorZ === anchorZ) return;
  const matrixSize = SCENIC_TREE_MAX * 16;
  const colorSize = SCENIC_TREE_MAX * 3;
  pendingScenicTreeBuild = {
    anchorX,
    anchorZ,
    nextCell: 0,
    count: 0,
    matrices: Array.from({ length: 4 }, () => new Float32Array(matrixSize)),
    colors: Array.from({ length: 3 }, () => new Float32Array(colorSize)),
  };
  if (force) {
    while (pendingScenicTreeBuild) processScenicTreeBuild(SCENIC_TREE_MAX * 12);
  }
}

function storeScenicTreeMatrix(build, layer, instance) {
  scenicTreeDummy.matrix.toArray(build.matrices[layer], instance * 16);
}

function storeScenicTreeColor(build, layer, instance) {
  const offset = instance * 3;
  build.colors[layer][offset] = scenicTreeColor.r;
  build.colors[layer][offset + 1] = scenicTreeColor.g;
  build.colors[layer][offset + 2] = scenicTreeColor.b;
}

function processScenicTreeBuild(sampleBudget = 100) {
  if (!pendingScenicTreeBuild) return;
  const build = pendingScenicTreeBuild;
  const totalCells = scenicTreeOffsets.length / 2;
  const finalCell = Math.min(totalCells, build.nextCell + sampleBudget);
  while (build.nextCell < finalCell && build.count < SCENIC_TREE_MAX) {
    const cell = build.nextCell;
    build.nextCell += 1;
    const offsetX = scenicTreeOffsets[cell * 2];
    const offsetZ = scenicTreeOffsets[cell * 2 + 1];
    const gx = build.anchorX + offsetX * SCENIC_TREE_SPACING_BLOCKS;
    const gz = build.anchorZ + offsetZ * SCENIC_TREE_SPACING_BLOCKS;
    const worldX = gx * BLOCK;
    const worldZ = gz * BLOCK;
    const height = terrainHeight(gx, gz);
    const rainforest = rainforestStrength(gx, gz, height);
    const slopeSpan = 28;
    const slopeX = (terrainHeight(gx + slopeSpan, gz) - terrainHeight(gx - slopeSpan, gz)) / (slopeSpan * 2);
    const slopeZ = (terrainHeight(gx, gz + slopeSpan) - terrainHeight(gx, gz - slopeSpan)) / (slopeSpan * 2);
    if (Math.hypot(slopeX, slopeZ) > 0.46) continue;
    const forestCluster = THREE.MathUtils.smoothstep(valueNoise(gx * 0.0031 + 274, gz * 0.0031 - 198), 0.39, 0.7);
    const treeThreshold = 0.83 - rainforest * 0.055 - forestCluster * 0.085;
    if (forestCluster <= 0.02) continue;
    if (rainforest < 0.24 || hash2(gx + 912.4, gz - 417.8) < treeThreshold) continue;
    if (topMaterialName(height, gx, gz) === 'stone' || topMaterialName(height, gx, gz) === 'snow') continue;

    const instance = build.count;
    const variation = hash2(gx - 31, gz + 72);
    const crownShape = hash2(gx + 151, gz - 203);
    const lean = hash2(gx - 419, gz + 37) - 0.5;
    const emergent = hash2(gx + 661, gz - 557) > 0.955 ? 1.34 : 1;
    const scale = (0.94 + variation * 0.68) * emergent;
    const worldY = (height + 1) * BLOCK;

    scenicTreeDummy.position.set(worldX, worldY, worldZ);
    scenicTreeDummy.rotation.set(0, variation * Math.PI * 2, 0);
    scenicTreeDummy.scale.set(scale * (0.84 + crownShape * 0.3), scale * (0.93 + crownShape * 0.16), scale * (0.9 + (1 - crownShape) * 0.26));
    scenicTreeDummy.updateMatrix();
    storeScenicTreeMatrix(build, 0, instance);

    scenicTreeDummy.position.set(worldX + lean * 2.4, worldY, worldZ - lean * 1.7);
    scenicTreeDummy.rotation.set(0, (variation + 0.17) * Math.PI * 2, 0);
    scenicTreeDummy.scale.set(scale * (0.86 + (1 - crownShape) * 0.22), scale * (0.98 + variation * 0.12), scale * (0.82 + crownShape * 0.3));
    scenicTreeDummy.updateMatrix();
    storeScenicTreeMatrix(build, 1, instance);

    scenicTreeDummy.position.set(worldX - lean * 2.1, worldY, worldZ + lean * 2.8);
    scenicTreeDummy.rotation.set(0, (variation - 0.21) * Math.PI * 2, 0);
    scenicTreeDummy.scale.set(scale * (0.72 + crownShape * 0.22), scale * (0.82 + (1 - crownShape) * 0.18), scale * (0.76 + variation * 0.22));
    scenicTreeDummy.updateMatrix();
    storeScenicTreeMatrix(build, 2, instance);

    scenicTreeDummy.position.set(worldX, worldY, worldZ);
    scenicTreeDummy.rotation.set(0, variation * Math.PI * 2, 0);
    scenicTreeDummy.scale.set(0.82 + crownShape * 0.24, scale * (0.94 + crownShape * 0.12), 0.82 + crownShape * 0.24);
    scenicTreeDummy.updateMatrix();
    storeScenicTreeMatrix(build, 3, instance);

    scenicTreeColor.copy(scenicTreePalette[Math.min(scenicTreePalette.length - 1, Math.floor(variation * scenicTreePalette.length))]);
    scenicTreeColor.lerp(scenicTreeHighlight, crownShape * 0.08);
    storeScenicTreeColor(build, 0, instance);
    scenicTreeColor.lerp(scenicTreeHighlight, 0.17);
    storeScenicTreeColor(build, 1, instance);
    scenicTreeColor.lerp(scenicTreePalette[0], 0.28);
    storeScenicTreeColor(build, 2, instance);
    build.count += 1;
  }
  if (build.nextCell < totalCells && build.count < SCENIC_TREE_MAX) return;

  const treeMeshes = [scenicTreesLower, scenicTreesUpper, scenicTreesAccent, scenicTreeTrunks];
  for (let instance = 0; instance < build.count; instance += 1) {
    for (let layer = 0; layer < treeMeshes.length; layer += 1) {
      scenicTreeCommitMatrix.fromArray(build.matrices[layer], instance * 16);
      treeMeshes[layer].setMatrixAt(instance, scenicTreeCommitMatrix);
    }
    for (let layer = 0; layer < 3; layer += 1) {
      const offset = instance * 3;
      scenicTreeColor.setRGB(build.colors[layer][offset], build.colors[layer][offset + 1], build.colors[layer][offset + 2]);
      treeMeshes[layer].setColorAt(instance, scenicTreeColor);
    }
  }
  scenicTreesLower.count = build.count;
  scenicTreesUpper.count = build.count;
  scenicTreesAccent.count = build.count;
  scenicTreeTrunks.count = build.count;
  for (const mesh of [scenicTreesLower, scenicTreesUpper, scenicTreesAccent, scenicTreeTrunks]) mesh.instanceMatrix.needsUpdate = true;
  if (scenicTreesLower.instanceColor) scenicTreesLower.instanceColor.needsUpdate = true;
  if (scenicTreesUpper.instanceColor) scenicTreesUpper.instanceColor.needsUpdate = true;
  if (scenicTreesAccent.instanceColor) scenicTreesAccent.instanceColor.needsUpdate = true;
  lastScenicTreeAnchorX = build.anchorX;
  lastScenicTreeAnchorZ = build.anchorZ;
  document.documentElement.dataset.scenicTreeCount = String(build.count);
  pendingScenicTreeBuild = null;
}

function makeAircraft() {
  const aircraft = new THREE.Group();
  const hull = new THREE.MeshPhysicalMaterial({ color: 0xf0f4f1, metalness: 0.42, roughness: 0.24, clearcoat: 0.55, side: THREE.DoubleSide });
  const dark = new THREE.MeshStandardMaterial({ color: 0x15222a, metalness: 0.3, roughness: 0.34 });
  const accent = new THREE.MeshBasicMaterial({ color: 0xff843d });

  // A tapered body plus a separate nose keeps the rear view readable as an
  // aircraft silhouette instead of exposing the flat base of one large cone.
  const fuselage = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.22, 4.45, 10), hull);
  fuselage.rotation.x = Math.PI / 2;
  fuselage.position.z = -0.05;
  aircraft.add(fuselage);

  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.23, 1.65, 10), hull);
  nose.rotation.x = -Math.PI / 2;
  nose.position.z = -3.08;
  aircraft.add(nose);

  const wingsGeometry = new THREE.BufferGeometry();
  wingsGeometry.setAttribute('position', new THREE.Float32BufferAttribute([
    -0.12,0,-1.25, -3.25,0,1.25, -0.38,0,0.82,
     0.12,0,-1.25,  0.38,0,0.82,  3.25,0,1.25,
  ], 3));
  wingsGeometry.computeVertexNormals();
  aircraft.add(new THREE.Mesh(wingsGeometry, hull));

  const tailplane = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.08, 0.56), hull);
  tailplane.position.set(0, 0.02, 1.87);
  aircraft.add(tailplane);

  const tailFin = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.92, 0.72), hull);
  tailFin.position.set(0, 0.46, 1.78);
  tailFin.rotation.x = 0.16;
  aircraft.add(tailFin);

  const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.46, 20, 12), dark);
  canopy.scale.set(0.7, 0.42, 1.5);
  canopy.position.set(0, 0.3, -0.98);
  aircraft.add(canopy);

  for (const x of [-0.42, 0.42]) {
    const engine = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.25, 1.45, 12), dark);
    engine.rotation.x = Math.PI / 2;
    engine.position.set(x, -0.12, 1.62);
    aircraft.add(engine);
    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.15, 1.45, 12, 1, true), accent.clone());
    flame.material.transparent = true;
    flame.material.opacity = 0.72;
    flame.rotation.x = -Math.PI / 2;
    flame.position.set(x, -0.12, 2.82);
    flame.userData.engineFlame = true;
    aircraft.add(flame);
  }
  aircraft.position.set(0, -0.64, -13.4);
  aircraft.scale.setScalar(0.3);
  return aircraft;
}

const aircraft = makeAircraft();
aircraft.name = 'player-aircraft';
camera.add(aircraft);
const aircraftLight = new THREE.PointLight(0xffffff, 7, 16, 1.5);
aircraftLight.position.set(-2, 2, -4);
camera.add(aircraftLight);

const worldUp = new THREE.Vector3(0, 1, 0);
const rawBodyUp = new THREE.Vector3(0, 1, 0);
const predictedWorldUp = new THREE.Vector3(0, 1, 0);
const mappedGyro = new THREE.Vector3();
const gyroAxis = new THREE.Vector3();
const fusedPose = new THREE.Quaternion();
const gyroDelta = new THREE.Quaternion();
const gravityCorrection = new THREE.Quaternion();
const correctionStep = new THREE.Quaternion();
const neutralInverse = new THREE.Quaternion();
const physicalPose = new THREE.Quaternion();
const headingQuaternion = new THREE.Quaternion();
const cameraPose = new THREE.Quaternion();
const forward = new THREE.Vector3();
const fallbackEuler = new THREE.Euler();
const attitudeEuler = new THREE.Euler();
const pressedKeys = new Set();
const INITIAL_WORLD_HEADING = 90;

let rollDirection = Number(localStorage.getItem('macTwinRollDirection')) || -1;
let pitchDirection = Number(localStorage.getItem('macTwinPitchDirection')) || 1;
let fusedPoseInitialized = false;
let lastFusedRevision = -1;
let lastFusionTime = 0;
let headingRadians = rad(INITIAL_WORLD_HEADING);
let filteredBankTurn = 0;
let renderedRoll = 0;
let renderedPitch = 0;
let renderedYaw = 0;
let filteredLidAngle = sensor.lid;
let fallbackRoll = 0;
let fallbackPitch = qaPitch;
const requestedHeading = Number(pageOptions.get('heading'));
let fallbackYaw = pageOptions.has('heading') && Number.isFinite(requestedHeading)
  ? requestedHeading
  : INITIAL_WORLD_HEADING;

function resetSensorFusion() {
  fusedPoseInitialized = false;
  lastFusedRevision = -1;
  lastFusionTime = 0;
  neutralInverse.identity();
  headingRadians = rad(INITIAL_WORLD_HEADING);
  filteredBankTurn = 0;
}

function updateSensorFusion() {
  if (lastFusedRevision === sensor.revision) return;
  lastFusedRevision = sensor.revision;

  const sampleTime = sensor.lastUpdate;
  const [ax, ay, az] = sensor.accel;
  const accelLength = Math.hypot(ax, ay, az);
  rawBodyUp.set(rollDirection * ax, -az, pitchDirection * -ay);
  if (rawBodyUp.lengthSq() < 0.2) rawBodyUp.set(0, 1, 0);
  rawBodyUp.normalize();

  if (!fusedPoseInitialized || sampleTime - lastFusionTime > 250) {
    // The first frame gets absolute roll and pitch from gravity. Yaw starts at
    // zero because a six-axis IMU has no compass reference.
    fusedPose.setFromUnitVectors(rawBodyUp, worldUp).normalize();
    fusedPoseInitialized = true;
    lastFusionTime = sampleTime;
    return;
  }

  const sampleDt = clamp((sampleTime - lastFusionTime) / 1000, 0, 0.05);
  lastFusionTime = sampleTime;
  if (sampleDt <= 0) return;

  if (sensor.gyroscopeAvailable) {
    const [gx, gy, gz] = sensor.gyro;
    // Convert the SPU's sensor frame into the Three.js body frame. The SPU
    // acceleration vector points along gravity, so its angular-rate signs are
    // the opposite of the naïve axis shuffle. Keeping both measurements in
    // the same frame prevents the gyro and gravity correction fighting.
    mappedGyro.set(
      -pitchDirection * gx,
      pitchDirection * rollDirection * gz,
      rollDirection * gy,
    );
    const gyroSpeed = mappedGyro.length();
    if (gyroSpeed > 0.35) {
      gyroAxis.copy(mappedGyro).multiplyScalar(1 / gyroSpeed);
      gyroDelta.setFromAxisAngle(gyroAxis, rad(gyroSpeed * sampleDt));
      // Angular rate is measured in body coordinates, so integrate it on the
      // right side of the body-to-world attitude quaternion.
      fusedPose.multiply(gyroDelta).normalize();
    }
  } else {
    mappedGyro.set(0, 0, 0);
  }

  // Acceleration cannot distinguish gravity from a shove. Only trust it near
  // 1 g and use it as a slow drift reference; the gyro remains the fast path.
  const accelError = Math.abs(accelLength - 1);
  const accelConfidence = 1 - THREE.MathUtils.smoothstep(accelError, 0.025, 0.16);
  if (accelConfidence > 0 && accelLength > 0.2) {
    predictedWorldUp.copy(rawBodyUp).applyQuaternion(fusedPose).normalize();
    gravityCorrection.setFromUnitVectors(predictedWorldUp, worldUp);
    const correctionRate = sensor.gyroscopeAvailable ? 0.85 : 8;
    const correctionAmount = (1 - Math.exp(-sampleDt * correctionRate)) * accelConfidence;
    correctionStep.identity().slerp(gravityCorrection, correctionAmount);
    fusedPose.premultiply(correctionStep).normalize();
  }

  document.documentElement.dataset.fusionMode = sensor.gyroscopeAvailable ? 'gyro-6axis' : 'gravity-only';
  document.documentElement.dataset.gyroX = mappedGyro.x.toFixed(3);
  document.documentElement.dataset.gyroY = mappedGyro.y.toFixed(3);
  document.documentElement.dataset.gyroZ = mappedGyro.z.toFixed(3);
  document.documentElement.dataset.poseQ = fusedPose.toArray().map((value) => value.toFixed(5)).join(',');
}

function updateAttitude(dt) {
  if (isLive()) {
    updateSensorFusion();
    physicalPose.copy(neutralInverse).multiply(fusedPose).normalize();
    attitudeEuler.setFromQuaternion(physicalPose, 'YXZ');
    renderedRoll = deg(attitudeEuler.z);
    renderedPitch = deg(attitudeEuler.x);

    // Banking still curves the aircraft's course, while every immediate body
    // rotation comes directly from the fused physical MacBook attitude.
    const bankInput = Math.sign(renderedRoll) * Math.max(0, Math.abs(renderedRoll) - 0.6);
    filteredBankTurn = lerp(filteredBankTurn, bankInput, 1 - Math.exp(-dt * 7));
    headingRadians += rad(filteredBankTurn * 0.52) * dt;

    headingQuaternion.setFromAxisAngle(worldUp, headingRadians);
    cameraPose.copy(headingQuaternion).multiply(physicalPose).normalize();
    attitudeEuler.setFromQuaternion(cameraPose, 'YXZ');
    renderedRoll = deg(attitudeEuler.z);
    renderedPitch = deg(attitudeEuler.x);
    renderedYaw = deg(attitudeEuler.y);
  } else {
    const rollInput = Number(pressedKeys.has('KeyD')) - Number(pressedKeys.has('KeyA'));
    const pitchInput = Number(pressedKeys.has('KeyW')) - Number(pressedKeys.has('KeyS'));
    const yawInput = Number(pressedKeys.has('KeyQ')) - Number(pressedKeys.has('KeyE'));
    fallbackRoll = lerp(fallbackRoll, rollInput * 42, 1 - Math.exp(-dt * (rollInput ? 7 : 4)));
    fallbackPitch = qaPosition
      ? qaPitch
      : lerp(fallbackPitch, pitchInput * 24, 1 - Math.exp(-dt * (pitchInput ? 7 : 4)));
    fallbackYaw += yawInput * 65 * dt;
    fallbackYaw -= fallbackRoll * 0.52 * dt;
    fallbackEuler.set(rad(fallbackPitch), rad(fallbackYaw), rad(fallbackRoll), 'YXZ');
    cameraPose.setFromEuler(fallbackEuler);
    renderedRoll = fallbackRoll;
    renderedPitch = fallbackPitch;
    renderedYaw = fallbackYaw;
    document.documentElement.dataset.fusionMode = 'keyboard';
  }
  // Sensor fusion already rejects noise. A second camera slerp caused the
  // visible aircraft to lag behind the physical MacBook, so render it direct.
  camera.quaternion.copy(cameraPose);

  const rawLid = isLive() && sensor.lidAvailable ? sensor.lid : 92;
  filteredLidAngle += (rawLid - filteredLidAngle) * (1 - Math.exp(-dt * 12));
  return clamp(0.5 + (filteredLidAngle - 90) / 40, 0, 1);
}

function surfaceHeightAt(x, z) {
  const gx = Math.floor(x / BLOCK);
  const gz = Math.floor(z / BLOCK);
  return terrainHeight(gx, gz) * BLOCK;
}

function placeCameraSafely(position, clearance = 1200) {
  camera.position.fromArray(position);
  camera.position.y = Math.max(camera.position.y, surfaceHeightAt(camera.position.x, camera.position.z) + clearance);
}

const flight = { speed: 72, altitude: 0, supersonic: false };
// Begin below the first cloud shelf and close enough to the canopy for trees
// to read as metres. The six-kilometre summit can then be judged against a
// continuous stack of forest, cliff, cloud and snow instead of empty air.
placeCameraSafely(qaPosition || [0, 0, 0], qaPosition ? 24 : 1200);
if (qaPosition) document.documentElement.dataset.qaPosition = qaPosition.join(',');
updateChunks(true);
updateDistantTerrain(true);
updateScenicTrees(true);

const gateBlockGeometry = new THREE.BoxGeometry(5.4, 5.4, 5.4);
const gateLocalNormal = new THREE.Vector3(0, 0, 1);
const gateDirectionScratch = new THREE.Vector3();
const gateToTarget = new THREE.Vector3();
const gateLocalTarget = new THREE.Vector3();
const inverseCameraPose = new THREE.Quaternion();
const gateBursts = [];
let gateHitTimer = 0;

const game = {
  score: 0,
  combo: 0,
  best: Number(localStorage.getItem('lidFlightBestScore')) || 0,
  serial: 0,
  gates: [],
};

function makeGate(position, direction, lowRun) {
  const material = new THREE.MeshStandardMaterial({
    color: 0x9effe7,
    emissive: 0x44ffd0,
    emissiveIntensity: 1.4,
    transparent: true,
    opacity: 0.42,
    roughness: 0.28,
    metalness: 0.12,
  });
  const segments = 24;
  const radius = 21;
  const blocks = new THREE.InstancedMesh(gateBlockGeometry, material, segments);
  const block = new THREE.Object3D();
  for (let index = 0; index < segments; index += 1) {
    const angle = (index / segments) * Math.PI * 2;
    block.position.set(Math.cos(angle) * radius, Math.sin(angle) * radius, 0);
    block.rotation.set(0, 0, angle);
    block.scale.set(1.18, 0.72, 0.72);
    block.updateMatrix();
    blocks.setMatrixAt(index, block.matrix);
  }
  blocks.instanceMatrix.setUsage(THREE.StaticDrawUsage);
  blocks.computeBoundingSphere();

  const group = new THREE.Group();
  group.position.copy(position);
  group.quaternion.setFromUnitVectors(gateLocalNormal, direction);
  group.add(blocks);
  scene.add(group);
  return {
    group,
    blocks,
    material,
    position: position.clone(),
    direction: direction.clone(),
    radius,
    lowRun,
    minDistance: Number.POSITIVE_INFINITY,
  };
}

function appendGate() {
  const serial = game.serial;
  game.serial += 1;
  const previous = game.gates.at(-1);
  const direction = new THREE.Vector3();
  const position = new THREE.Vector3();
  let lowRun = false;

  if (!previous) {
    direction.set(0, 0, -1).applyQuaternion(camera.quaternion);
    direction.y = 0;
    if (direction.lengthSq() < 0.1) direction.set(0, 0, -1);
    direction.normalize();
    position.copy(camera.position).addScaledVector(direction, 250);
    position.y = camera.position.y - 4;
  } else {
    const yaw = (hash2(serial + 41, serial * 3 + 9) - 0.5) * 0.82;
    direction.copy(previous.direction).applyAxisAngle(worldUp, yaw);
    direction.y = 0;
    direction.normalize();
    const spacing = 255 + hash2(serial + 8, serial - 13) * 85;
    position.copy(previous.position).addScaledVector(direction, spacing);

    lowRun = serial % 4 === 2;
    const terrain = surfaceHeightAt(position.x, position.z);
    const clearance = lowRun ? 31 : 58 + hash2(serial * 5, 117) * 70;
    const desiredY = terrain + clearance;
    position.y = clamp(desiredY, previous.position.y - 72, previous.position.y + 72);
    position.y = Math.max(position.y, terrain + 28);
    direction.copy(position).sub(previous.position).normalize();
  }

  game.gates.push(makeGate(position, direction, lowRun));
}

function refreshGateStyles() {
  game.gates.forEach((gate, index) => {
    const active = index === 0;
    gate.material.color.setHex(active ? 0xffaa55 : 0x9effe7);
    gate.material.emissive.setHex(active ? 0xff681f : 0x44ffd0);
    gate.material.emissiveIntensity = active ? 2.4 : 1.25;
    gate.material.opacity = active ? 0.96 : Math.max(0.18, 0.48 - index * 0.055);
  });
}

function makeGateBurst(position, options = {}) {
  const count = options.count || 54;
  const life = options.life || 0.7;
  const speed = options.speed || 42;
  const positions = new Float32Array(count * 3);
  const velocities = [];
  for (let index = 0; index < count; index += 1) {
    const angle = (index / count) * Math.PI * 2;
    const radius = options.spherical ? hash2(index + 19, game.serial + 7) * 5 : 14 + hash2(index, game.serial) * 12;
    const z = options.spherical ? hash2(index + 9, game.serial) * 2 - 1 : (hash2(index + 9, game.serial) - 0.5) * 0.18;
    const radial = Math.sqrt(Math.max(0, 1 - z * z));
    const direction = new THREE.Vector3(Math.cos(angle) * radial, Math.sin(angle) * radial, z);
    positions[index * 3] = direction.x * radius;
    positions[index * 3 + 1] = direction.y * radius;
    positions[index * 3 + 2] = direction.z * radius;
    velocities.push(direction.multiplyScalar(speed * (0.45 + hash2(index, 5) * 0.85)));
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const material = new THREE.PointsMaterial({ color: options.color || 0xffd07a, size: options.size || 4.2, transparent: true, opacity: 1, depthWrite: false });
  const points = new THREE.Points(geometry, material);
  points.position.copy(position);
  scene.add(points);
  gateBursts.push({ points, geometry, material, velocities, life, maxLife: life, drag: options.drag || 2.2 });
}

function updateGateBursts(dt) {
  for (let burstIndex = gateBursts.length - 1; burstIndex >= 0; burstIndex -= 1) {
    const burst = gateBursts[burstIndex];
    burst.life -= dt;
    const positions = burst.geometry.attributes.position.array;
    for (let index = 0; index < burst.velocities.length; index += 1) {
      const velocity = burst.velocities[index];
      positions[index * 3] += velocity.x * dt;
      positions[index * 3 + 1] += velocity.y * dt;
      positions[index * 3 + 2] += velocity.z * dt;
      velocity.multiplyScalar(Math.exp(-dt * burst.drag));
    }
    burst.geometry.attributes.position.needsUpdate = true;
    burst.material.opacity = clamp(burst.life / burst.maxLife, 0, 1);
    if (burst.life > 0) continue;
    scene.remove(burst.points);
    burst.geometry.dispose();
    burst.material.dispose();
    gateBursts.splice(burstIndex, 1);
  }
}

function finishActiveGate(passed) {
  const gate = game.gates.shift();
  scene.remove(gate.group);
  gate.material.dispose();

  if (passed) {
    game.combo += 1;
    const lowBonus = flight.altitude < 48 ? 150 : 0;
    const earned = 100 * game.combo + lowBonus;
    game.score += earned;
    if (game.score > game.best) {
      game.best = game.score;
      localStorage.setItem('lidFlightBestScore', String(game.best));
    }
    makeGateBurst(gate.position);
    document.body.classList.remove('is-gate-hit');
    void document.body.offsetWidth;
    document.body.classList.add('is-gate-hit');
    clearTimeout(gateHitTimer);
    gateHitTimer = setTimeout(() => document.body.classList.remove('is-gate-hit'), 460);
    ui.combo.classList.add('is-hot');
    setTimeout(() => ui.combo.classList.remove('is-hot'), 280);
    showToast(`${lowBonus ? '低空穿越' : '航门命中'} · +${earned}`);
  } else {
    game.combo = 0;
    showToast('错过航门 · 连击中断');
  }

  appendGate();
  refreshGateStyles();
}

function updateGame(dt, elapsed) {
  updateGateBursts(dt);
  const activeGate = game.gates[0];
  if (!activeGate) return;

  game.gates.forEach((gate, index) => {
    gate.blocks.rotation.z += dt * (index === 0 ? 0.32 : 0.13);
    const pulse = index === 0 ? 1 + Math.sin(elapsed * 4.8) * 0.035 : 1;
    gate.group.scale.setScalar(pulse);
  });

  gateToTarget.copy(activeGate.position).sub(camera.position);
  const distance = gateToTarget.length();
  activeGate.minDistance = Math.min(activeGate.minDistance, distance);
  const alongRoute = gateToTarget.dot(activeGate.direction);

  inverseCameraPose.copy(camera.quaternion).invert();
  gateLocalTarget.copy(gateToTarget).applyQuaternion(inverseCameraPose);
  const bearing = Math.atan2(gateLocalTarget.x, -gateLocalTarget.z);
  ui.coursePointer.style.setProperty('--bearing', `${deg(bearing).toFixed(1)}deg`);
  ui.position.textContent = `${Math.round(distance)} M${activeGate.lowRun ? ' · LOW' : ''}`;
  ui.score.textContent = Math.round(game.score).toString().padStart(6, '0');
  ui.combo.textContent = `×${Math.max(1, game.combo)}`;
  ui.best.textContent = Math.round(game.best).toString().padStart(6, '0');

  if (distance < activeGate.radius * 0.73) {
    finishActiveGate(true);
  } else if (alongRoute < -12 || (activeGate.minDistance < 90 && distance > activeGate.minDistance + 60)) {
    finishActiveGate(false);
  } else if (distance > 1100) {
    for (const gate of game.gates) {
      scene.remove(gate.group);
      gate.material.dispose();
    }
    game.gates.length = 0;
    game.combo = 0;
    for (let index = 0; index < 6; index += 1) appendGate();
    refreshGateStyles();
    showToast('航线已重新接到前方');
  }
}

const enemyPlanes = new Map();
const battleMissiles = new Map();
const handledBattleEvents = new Set();
const battleMissileGeometry = new THREE.BoxGeometry(1.3, 1.3, 5.8);
const battleMissileMaterial = new THREE.MeshBasicMaterial({ color: 0xff6b2c });
const battleGunGeometry = new THREE.BoxGeometry(0.48, 0.48, 4.2);
const battleGunMaterial = new THREE.MeshBasicMaterial({ color: 0xffe36e });
const targetDirection = new THREE.Vector3();
const targetPosition = new THREE.Vector3();
const localTargetDirection = new THREE.Vector3();
const aimDirection = new THREE.Vector3();
const leadPosition = new THREE.Vector3();

const battle = {
  socket: null,
  id: null,
  self: null,
  targetId: null,
  spawnSeq: null,
  sendAccumulator: 0,
  lastFire: 0,
  lastGun: 0,
  firing: false,
  previousHp: null,
  audioContext: null,
  noiseBuffer: null,
  gunSolution: false,
  feedbackTimer: 0,
};

function removeEnemyPlane(id) {
  const remote = enemyPlanes.get(id);
  if (!remote) return;
  scene.remove(remote.model);
  remote.model.traverse((child) => {
    if (!child.isMesh) return;
    child.geometry?.dispose();
    if (Array.isArray(child.material)) child.material.forEach((material) => material.dispose());
    else child.material?.dispose();
  });
  enemyPlanes.delete(id);
}

function createEnemyPlane(player) {
  const model = makeAircraft();
  model.name = `remote-aircraft-${player.callsign}`;
  model.position.fromArray(player.position);
  model.quaternion.fromArray(player.quaternion);
  model.scale.setScalar(1.65);
  // Fixed-position world QA deliberately teleports far away from the battle
  // spawn. Pursuing demo pilots can otherwise arrive inside the camera and
  // cover the landscape capture; normal play and all network state are intact.
  model.visible = !qaPosition;
  model.traverse((child) => {
    if (!child.isMesh) return;
    child.material = child.material.clone();
    if (!child.userData.engineFlame && child.material.color) {
      child.material.color.setHex(player.color);
      if (child.material.emissive) {
        child.material.emissive.setHex(player.color);
        child.material.emissiveIntensity = 0.12;
      }
    }
  });
  const flashMaterials = [];
  model.traverse((child) => {
    if (!child.isMesh || !child.material?.emissive) return;
    child.material.userData.baseEmissiveIntensity = child.material.emissiveIntensity || 0;
    flashMaterials.push(child.material);
  });
  scene.add(model);
  const remote = {
    model,
    callsign: player.callsign,
    hp: player.hp,
    spawnSeq: player.spawnSeq,
    targetPosition: new THREE.Vector3().fromArray(player.position),
    targetQuaternion: new THREE.Quaternion().fromArray(player.quaternion),
    velocity: new THREE.Vector3(),
    lastSnapshotAt: performance.now(),
    hitEnergy: 0,
    flashMaterials,
  };
  enemyPlanes.set(player.id, remote);
  return remote;
}

function updateBattleSnapshot(snapshot) {
  const aiAttacksEnabled = snapshot.aiAttacksEnabled !== false;
  document.documentElement.dataset.aiAttacks = aiAttacksEnabled ? 'enabled' : 'disabled';
  document.body.classList.toggle('is-scenic', !aiAttacksEnabled);
  if (!aiAttacksEnabled && battle.self) ui.battleStatus.textContent = `${battle.self.callsign} · AI 停火`;
  const snapshotTime = performance.now();
  const visiblePlayers = new Set();
  for (const player of snapshot.players || []) {
    if (player.id === battle.id) {
      battle.self = player;
      if (battle.spawnSeq !== player.spawnSeq) {
        battle.spawnSeq = player.spawnSeq;
        if (!qaPosition) placeCameraSafely(player.position);
        showToast('重新部署 · 加入战区');
      }
      continue;
    }
    visiblePlayers.add(player.id);
    const remote = enemyPlanes.get(player.id) || createEnemyPlane(player);
    remote.callsign = player.callsign;
    remote.hp = player.hp;
    leadPosition.fromArray(player.position);
    if (remote.spawnSeq !== player.spawnSeq) {
      remote.spawnSeq = player.spawnSeq;
      remote.velocity.set(0, 0, 0);
      remote.targetPosition.copy(leadPosition);
      remote.model.position.copy(leadPosition);
      remote.hitEnergy = 0;
    } else {
      const snapshotDt = clamp((snapshotTime - remote.lastSnapshotAt) / 1000, 0.01, 0.2);
      aimDirection.copy(leadPosition).sub(remote.targetPosition);
      if (aimDirection.length() < 80) remote.velocity.lerp(aimDirection.multiplyScalar(1 / snapshotDt), 0.28);
      else remote.velocity.set(0, 0, 0);
      remote.targetPosition.copy(leadPosition);
    }
    remote.targetQuaternion.fromArray(player.quaternion);
    remote.lastSnapshotAt = snapshotTime;
  }
  for (const id of enemyPlanes.keys()) if (!visiblePlayers.has(id)) removeEnemyPlane(id);

  const visibleMissiles = new Set();
  for (const missile of snapshot.missiles || []) {
    visibleMissiles.add(missile.id);
    let projectile = battleMissiles.get(missile.id);
    if (!projectile) {
      const isGun = missile.kind === 'gun';
      const mesh = new THREE.Mesh(isGun ? battleGunGeometry : battleMissileGeometry, isGun ? battleGunMaterial : battleMissileMaterial);
      mesh.position.fromArray(missile.position);
      scene.add(mesh);
      projectile = { mesh, kind: missile.kind, targetPosition: new THREE.Vector3() };
      battleMissiles.set(missile.id, projectile);
    }
    projectile.targetPosition.fromArray(missile.position);
  }
  for (const [id, projectile] of battleMissiles) {
    if (visibleMissiles.has(id)) continue;
    scene.remove(projectile.mesh);
    battleMissiles.delete(id);
  }

  for (const event of snapshot.events || []) {
    if (handledBattleEvents.has(event.id)) continue;
    handledBattleEvents.add(event.id);
    const eventPosition = new THREE.Vector3().fromArray(event.position);
    if (event.type === 'hit') {
      makeGateBurst(eventPosition, { count: 24, life: 0.32, speed: 34, size: 2.7, color: 0xffd66e, spherical: true, drag: 4.6 });
      const remote = enemyPlanes.get(event.playerId);
      if (remote) remote.hitEnergy = 1;
      if (event.ownerId === battle.id) showCombatFeedback(event, false);
    }
    if (event.type === 'kill') {
      makeGateBurst(eventPosition, { count: 148, life: 1.05, speed: 96, size: 7.5, color: 0xff6b2c, spherical: true, drag: 1.7 });
      makeGateBurst(eventPosition, { count: 72, life: 0.62, speed: 58, size: 4.4, color: 0xfff1a3, spherical: true, drag: 2.8 });
      if (event.ownerId === battle.id) showCombatFeedback(event, true);
    }
    if (event.type === 'join' && event.playerId !== battle.id) showToast(`${event.callsign} 加入战局`);
  }
  while (handledBattleEvents.size > 160) handledBattleEvents.delete(handledBattleEvents.values().next().value);

  const hull = clamp(battle.self?.hp ?? 100, 0, 100);
  if (battle.previousHp !== null && hull < battle.previousHp) {
    ui.damageFlash.classList.remove('is-active');
    void ui.damageFlash.offsetWidth;
    ui.damageFlash.classList.add('is-active');
    playCombatSound('damage');
  }
  battle.previousHp = hull;
  ui.score.textContent = String(battle.self?.kills || 0).padStart(2, '0');
  ui.combo.textContent = String(hull).padStart(3, '0');
  ui.combo.classList.toggle('is-danger', hull <= 34);
  ui.hullFill.style.width = `${hull}%`;
  ui.hullReadout.textContent = `${hull}%`;
  document.body.classList.toggle('is-critical', hull <= 34);
  ui.best.textContent = String(snapshot.players?.length || 1).padStart(2, '0');
}

function connectBattle() {
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const requestedServer = pageOptions.get('battle');
  const battleUrl = requestedServer || `${protocol}//${location.host}/battle`;
  const socket = new WebSocket(battleUrl);
  battle.socket = socket;
  ui.battleStatus.textContent = '正在连接多人战局';

  socket.addEventListener('open', () => {
    ui.battleStatus.textContent = '多人空战在线';
  });
  socket.addEventListener('message', (event) => {
    let payload;
    try { payload = JSON.parse(event.data); } catch { return; }
    if (payload.type === 'welcome') {
      battle.id = payload.self.id;
      battle.self = payload.self;
      battle.spawnSeq = payload.self.spawnSeq;
      battle.previousHp = payload.self.hp;
      if (!qaPosition) placeCameraSafely(payload.self.position);
      ui.battleStatus.textContent = `${payload.self.callsign} · 战局在线`;
      showToast(`${payload.self.callsign} 已进入战区`);
    } else if (payload.type === 'battle-snapshot') {
      updateBattleSnapshot(payload);
    }
  });
  socket.addEventListener('close', () => {
    if (battle.socket !== socket) return;
    ui.battleStatus.textContent = '连接中断 · 正在重连';
    battle.id = null;
    setTimeout(connectBattle, 900);
  });
  socket.addEventListener('error', () => socket.close());
}

function chooseBattleTarget() {
  forward.set(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
  let bestId = null;
  let bestScore = -Infinity;
  let currentScore = -Infinity;
  let currentDistance = Infinity;
  let currentAlignment = -1;
  for (const [id, remote] of enemyPlanes) {
    targetDirection.copy(remote.targetPosition).sub(camera.position);
    const distance = targetDirection.length();
    if (distance < 1) continue;
    const alignment = targetDirection.normalize().dot(forward);
    // A nearby bandit behind the wing is a better fight than a perfectly
    // centered speck several kilometres away. The pointer can guide the pilot
    // through the turn, so distance carries most of the target score.
    const score = alignment * 1.8 - distance / 650;
    if (id === battle.targetId) {
      currentScore = score;
      currentDistance = distance;
      currentAlignment = alignment;
    }
    if (score > bestScore) {
      bestScore = score;
      bestId = id;
    }
  }
  const keepCurrent = enemyPlanes.has(battle.targetId)
    && currentDistance < 2200
    && currentAlignment > -0.45
    && bestScore < currentScore + 0.34;
  battle.targetId = keepCurrent ? battle.targetId : bestId;
}

function ensureBattleAudio() {
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return null;
    battle.audioContext ||= new AudioContextClass();
    if (battle.audioContext.state === 'suspended') battle.audioContext.resume();
    if (!battle.noiseBuffer) {
      battle.noiseBuffer = battle.audioContext.createBuffer(1, battle.audioContext.sampleRate, battle.audioContext.sampleRate);
      const data = battle.noiseBuffer.getChannelData(0);
      for (let index = 0; index < data.length; index += 1) data[index] = Math.random() * 2 - 1;
    }
    return battle.audioContext;
  } catch { return null; }
}

function playCombatSound(kind) {
  const context = ensureBattleAudio();
  if (!context) return;
  const now = context.currentTime;
  const settings = {
    gun: { start: 128, end: 42, duration: 0.065, volume: 0.075, type: 'square', noise: 0.024 },
    hit: { start: 880, end: 340, duration: 0.075, volume: 0.065, type: 'triangle', noise: 0.018 },
    kill: { start: 126, end: 31, duration: 0.42, volume: 0.15, type: 'sawtooth', noise: 0.12 },
    missile: { start: 240, end: 58, duration: 0.34, volume: 0.1, type: 'sawtooth', noise: 0.07 },
    damage: { start: 76, end: 28, duration: 0.22, volume: 0.12, type: 'square', noise: 0.06 },
  }[kind];
  if (!settings) return;

  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.type = settings.type;
  oscillator.frequency.setValueAtTime(settings.start * (0.94 + Math.random() * 0.12), now);
  oscillator.frequency.exponentialRampToValueAtTime(settings.end, now + settings.duration);
  gain.gain.setValueAtTime(settings.volume, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + settings.duration);
  oscillator.connect(gain).connect(context.destination);
  oscillator.start(now);
  oscillator.stop(now + settings.duration + 0.01);

  const noise = context.createBufferSource();
  const noiseFilter = context.createBiquadFilter();
  const noiseGain = context.createGain();
  noise.buffer = battle.noiseBuffer;
  noiseFilter.type = kind === 'hit' ? 'highpass' : 'lowpass';
  noiseFilter.frequency.value = kind === 'hit' ? 1700 : 680;
  noiseGain.gain.setValueAtTime(settings.noise, now);
  noiseGain.gain.exponentialRampToValueAtTime(0.001, now + settings.duration * 0.72);
  noise.connect(noiseFilter).connect(noiseGain).connect(context.destination);
  noise.start(now, Math.random() * 0.6);
  noise.stop(now + settings.duration);
}

function triggerWeaponFlash(isMissile = false) {
  ui.weaponFlash.classList.remove('is-active', 'is-missile');
  void ui.weaponFlash.offsetWidth;
  ui.weaponFlash.classList.toggle('is-missile', isMissile);
  ui.weaponFlash.classList.add('is-active');
}

function showCombatFeedback(event, isKill) {
  clearTimeout(battle.feedbackTimer);
  ui.hitMarker.classList.remove('is-active', 'is-kill');
  ui.combatCallout.classList.remove('is-active', 'is-kill');
  void ui.hitMarker.offsetWidth;
  ui.hitMarker.classList.toggle('is-kill', isKill);
  ui.combatCallout.classList.toggle('is-kill', isKill);
  ui.combatKicker.textContent = isKill ? 'KILL CONFIRMED' : 'HIT CONFIRMED';
  ui.combatLabel.textContent = isKill
    ? `${event.callsign || 'BANDIT'} DESTROYED`
    : `−${String(event.damage || 0).padStart(2, '0')} HULL · ${Math.max(0, event.remainingHp ?? 0)}%`;
  ui.hitMarker.classList.add('is-active');
  ui.combatCallout.classList.add('is-active');
  document.documentElement.dataset.lastCombatEvent = isKill ? 'kill' : 'hit';
  playCombatSound(isKill ? 'kill' : 'hit');
  battle.feedbackTimer = setTimeout(() => {
    ui.hitMarker.classList.remove('is-active', 'is-kill');
    ui.combatCallout.classList.remove('is-active', 'is-kill');
  }, isKill ? 820 : 500);
}

function fireMachineGun() {
  const now = performance.now();
  if (!battle.id || battle.socket?.readyState !== WebSocket.OPEN || now - battle.lastGun < 86) return;
  battle.lastGun = now;
  forward.set(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
  battle.gunSolution = false;
  const target = battle.targetId ? enemyPlanes.get(battle.targetId) : null;
  if (target) {
    aimDirection.copy(target.targetPosition).sub(camera.position);
    const distance = aimDirection.length();
    const alignment = distance > 0 ? aimDirection.multiplyScalar(1 / distance).dot(forward) : -1;
    if (alignment > 0.965 && distance < 950) {
      const travelTime = distance / 920;
      leadPosition.copy(target.targetPosition).addScaledVector(target.velocity, travelTime * 0.82);
      forward.copy(leadPosition).sub(camera.position).normalize();
      battle.gunSolution = true;
    }
  }
  battle.socket.send(JSON.stringify({
    type: 'gun-fire',
    direction: forward.toArray(),
    targetId: battle.gunSolution ? battle.targetId : null,
  }));
  playCombatSound('gun');
  triggerWeaponFlash(false);
}

function startMachineGun() {
  if (battle.firing) return;
  battle.firing = true;
  ui.fire.classList.add('is-firing');
  document.body.classList.add('is-firing');
  fireMachineGun();
}

function stopMachineGun() {
  battle.firing = false;
  ui.fire.classList.remove('is-firing');
  document.body.classList.remove('is-firing');
}

function fireMissile() {
  const now = performance.now();
  if (!battle.id || battle.socket?.readyState !== WebSocket.OPEN || now - battle.lastFire < 380) return;
  battle.lastFire = now;
  forward.set(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
  battle.socket.send(JSON.stringify({
    type: 'fire',
    direction: forward.toArray(),
    targetId: battle.targetId,
  }));
  ui.missile.classList.add('is-cooling');
  setTimeout(() => ui.missile.classList.remove('is-cooling'), 360);
  playCombatSound('missile');
  triggerWeaponFlash(true);
  showToast(battle.targetId ? '导弹发射 · 目标锁定' : '导弹发射 · 无锁定');
}

async function shareBattleAddress() {
  try {
    const response = await fetch('/api/network');
    const { addresses = [] } = await response.json();
    const address = addresses[0] || location.origin;
    await navigator.clipboard.writeText(address);
    showToast(`联机地址已复制 · ${address}`);
  } catch {
    showToast(`联机地址 · ${location.origin}`);
  }
}

function updateBattle(dt) {
  updateGateBursts(dt);
  if (battle.firing) fireMachineGun();
  for (const remote of enemyPlanes.values()) {
    remote.model.position.lerp(remote.targetPosition, 1 - Math.exp(-dt * 13));
    remote.model.quaternion.slerp(remote.targetQuaternion, 1 - Math.exp(-dt * 13));
    remote.hitEnergy *= Math.exp(-dt * 9);
    remote.model.scale.setScalar(1.65 + remote.hitEnergy * 0.24);
    for (const material of remote.flashMaterials) {
      material.emissiveIntensity = material.userData.baseEmissiveIntensity + remote.hitEnergy * 4.8;
    }
  }
  for (const projectile of battleMissiles.values()) {
    targetDirection.copy(projectile.targetPosition).sub(projectile.mesh.position);
    if (targetDirection.lengthSq() > 0.01) {
      projectile.mesh.quaternion.setFromUnitVectors(gateLocalNormal, targetDirection.clone().normalize());
    }
    projectile.mesh.position.lerp(projectile.targetPosition, 1 - Math.exp(-dt * 24));
  }

  chooseBattleTarget();
  const target = battle.targetId ? enemyPlanes.get(battle.targetId) : null;
  if (target) {
    targetPosition.copy(target.targetPosition);
    targetDirection.copy(targetPosition).sub(camera.position);
    const distance = targetDirection.length();
    inverseCameraPose.copy(camera.quaternion).invert();
    localTargetDirection.copy(targetDirection).applyQuaternion(inverseCameraPose);
    const bearing = Math.atan2(localTargetDirection.x, -localTargetDirection.z);
    const alignment = targetDirection.normalize().dot(forward.set(0, 0, -1).applyQuaternion(camera.quaternion).normalize());
    const gunSolution = alignment > 0.965 && distance < 950;
    ui.coursePointer.style.setProperty('--bearing', `${deg(bearing).toFixed(1)}deg`);
    ui.coursePointer.classList.remove('is-searching');
    ui.position.textContent = `${target.callsign} · ${Math.round(distance)} M${gunSolution ? ' · GUN' : ''}`;
    ui.targetHpFill.style.width = `${clamp(target.hp ?? 100, 0, 100)}%`;
    document.body.classList.add('has-target');
    document.body.classList.toggle('has-gun-solution', gunSolution);
  } else {
    ui.coursePointer.style.setProperty('--bearing', '0deg');
    ui.coursePointer.classList.add('is-searching');
    ui.position.textContent = '等待敌机加入';
    document.body.classList.remove('has-target');
    document.body.classList.remove('has-gun-solution');
  }

  battle.sendAccumulator += dt;
  if (battle.sendAccumulator >= 0.05 && battle.id && battle.socket?.readyState === WebSocket.OPEN) {
    battle.sendAccumulator = 0;
    battle.socket.send(JSON.stringify({
      type: 'state',
      position: camera.position.toArray(),
      quaternion: camera.quaternion.toArray(),
      speed: flight.speed,
    }));
  }
}

function formatAngle(value) {
  const safe = Math.abs(value) < 0.05 ? 0 : value;
  return `${safe >= 0 ? '+' : '−'}${Math.abs(safe).toFixed(1).padStart(5, '0')}°`;
}

function updateFlight(dt, throttle, elapsed) {
  const targetSpeed = 42 + throttle * 155;
  flight.speed = lerp(flight.speed, targetSpeed, 1 - Math.exp(-dt * 1.6));
  const speedFov = CRUISE_FOV
    + THREE.MathUtils.smoothstep(flight.speed, 105, 197) * (AFTERBURNER_FOV - CRUISE_FOV);
  camera.fov = lerp(camera.fov, speedFov, 1 - Math.exp(-dt * 2.4));
  camera.updateProjectionMatrix();
  forward.set(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
  if (!freezeFlightForVisualQa) camera.position.addScaledVector(forward, flight.speed * dt);

  const surface = surfaceHeightAt(camera.position.x, camera.position.z);
  const minimumY = surface + 20;
  if (camera.position.y < minimumY) camera.position.y = lerp(camera.position.y, minimumY, 1 - Math.exp(-dt * 8));
  camera.position.y = clamp(camera.position.y, minimumY, 180000);
  flight.altitude = camera.position.y - surface;

  water.position.x = camera.position.x;
  water.position.z = camera.position.z;
  if (waterMaterial.userData.shader) waterMaterial.userData.shader.uniforms.uWaterTime.value = elapsed;
  terrainClearanceCenter.set(camera.position.x, camera.position.z);
  sky.position.copy(camera.position);
  sun.position.set(camera.position.x - 5400, camera.position.y + 2500, camera.position.z - 9000);
  sunlight.position.set(camera.position.x - 4200, camera.position.y + 3400, camera.position.z - 6600);
  sunlightTarget.position.set(camera.position.x, camera.position.y - 500, camera.position.z - 3300);
  valleyFill.position.set(camera.position.x + 900, camera.position.y + 1600, camera.position.z + 1200);
  valleyFillTarget.position.set(camera.position.x, camera.position.y - 280, camera.position.z - 3200);
  updateChunks();
  updateDistantTerrain();
  updateClouds(dt);
  updateVistaLandmarks(elapsed);
  updateScenicTrees();
  if (elapsed > 1.2) captureQaCenterHit();

  const mach = flight.speed / 343;
  if (mach >= 1 && !flight.supersonic) {
    flight.supersonic = true;
    ui.shockwave.classList.remove('is-active');
    void ui.shockwave.offsetWidth;
    ui.shockwave.classList.add('is-active');
    showToast('MACH 1 · 方块世界超音速');
  } else if (mach < 0.94) flight.supersonic = false;

  for (const child of aircraft.children) {
    if (!child.userData.engineFlame) continue;
    const pulse = Math.sin(elapsed * 36) * 0.05;
    child.scale.set(0.8 + throttle * 0.35, 0.68 + throttle * 1.5 + pulse, 0.8 + throttle * 0.35);
    child.material.opacity = 0.25 + throttle * 0.7;
  }

  ui.mach.textContent = mach.toFixed(2);
  ui.speed.textContent = Math.round(flight.speed * 1.944).toString().padStart(3, '0');
  ui.altitude.textContent = Math.round(flight.altitude).toLocaleString('en-US');
  ui.heading.textContent = `${((Math.round(renderedYaw) % 360 + 360) % 360).toString().padStart(3, '0')}°`;
  ui.roll.textContent = formatAngle(renderedRoll);
  ui.pitch.textContent = formatAngle(renderedPitch);
  ui.yaw.textContent = formatAngle(renderedYaw);
  ui.lid.textContent = `${Math.round(filteredLidAngle)}°`;
  ui.throttle.style.height = `${Math.max(2, throttle * 98)}%`;
  ui.power.textContent = throttle > 0.88 ? 'AFTERBURNER' : throttle > 0.48 ? 'MIL POWER' : 'CRUISE';
  document.body.classList.toggle('is-afterburner', throttle > 0.88);
  updateBattle(dt, elapsed);
}

ui.rollDirection.addEventListener('click', () => {
  rollDirection *= -1;
  resetSensorFusion();
  localStorage.setItem('macTwinRollDirection', String(rollDirection));
  showToast('左右方向已翻转');
});
ui.pitchDirection.addEventListener('click', () => {
  pitchDirection *= -1;
  resetSensorFusion();
  localStorage.setItem('macTwinPitchDirection', String(pitchDirection));
  showToast('前后方向已翻转');
});
ui.headingReset.addEventListener('click', () => {
  if (isLive() && fusedPoseInitialized) {
    neutralInverse.copy(fusedPose).invert();
    headingRadians = rad(INITIAL_WORLD_HEADING);
    filteredBankTurn = 0;
    showToast('当前 Mac 姿态已设为零位');
  } else {
    fallbackRoll = 0;
    fallbackPitch = 0;
    fallbackYaw = INITIAL_WORLD_HEADING;
    showToast('姿态已归零');
  }
});
ui.fullscreen.addEventListener('click', async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch { showToast('浏览器未允许全屏'); }
});
ui.fire.addEventListener('pointerdown', (event) => {
  event.preventDefault();
  ui.fire.setPointerCapture?.(event.pointerId);
  startMachineGun();
});
ui.fire.addEventListener('pointerup', stopMachineGun);
ui.fire.addEventListener('pointercancel', stopMachineGun);
ui.fire.addEventListener('lostpointercapture', stopMachineGun);
ui.missile.addEventListener('click', fireMissile);
ui.invite.addEventListener('click', shareBattleAddress);

addEventListener('keydown', (event) => {
  if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE'].includes(event.code)) pressedKeys.add(event.code);
  if (event.code === 'Space') {
    event.preventDefault();
    startMachineGun();
  }
  if (event.code === 'KeyX' && !event.repeat) fireMissile();
  if (event.code === 'KeyR') ui.headingReset.click();
  if (event.code === 'KeyF') ui.fullscreen.click();
});
addEventListener('keyup', (event) => {
  pressedKeys.delete(event.code);
  if (event.code === 'Space') stopMachineGun();
});
addEventListener('blur', stopMachineGun);
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight, false);
});

connectSensor();
connectBattle();
updateConnectionUI();

const clock = new THREE.Clock();
const frameDurations = [];

function recordFrameDuration(milliseconds) {
  frameDurations.push(milliseconds);
  if (frameDurations.length < 240) return;
  const sorted = frameDurations.slice().sort((a, b) => a - b);
  const percentile = (value) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * value))];
  document.documentElement.dataset.frameP95 = percentile(0.95).toFixed(2);
  document.documentElement.dataset.frameP99 = percentile(0.99).toFixed(2);
  document.documentElement.dataset.frameMax = sorted.at(-1).toFixed(2);
  document.documentElement.dataset.frameOver25 = String(sorted.filter((value) => value > 25).length);
  frameDurations.length = 0;
}

function animate() {
  const rawDt = clock.getDelta();
  const dt = Math.min(rawDt, 0.04);
  recordFrameDuration(rawDt * 1000);
  const throttle = updateAttitude(dt);
  updateFlight(dt, throttle, clock.elapsedTime);
  processDistantTerrainBuild();
  processLongTerrainBuild();
  processFarTerrainBuild();
  processUltraTerrainBuild();
  processCosmicTerrainBuild();
  processScenicTreeBuild();
  renderer.render(scene, camera);
  requestAnimationFrame(animate);
}
requestAnimationFrame(animate);
