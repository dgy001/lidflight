import http from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { networkInterfaces } from 'node:os';
import readline from 'node:readline';
import { WebSocketServer, WebSocket } from 'ws';

const root = fileURLToPath(new URL('./dist/', import.meta.url));
const portArg = process.argv.find((value) => value.startsWith('--port='));
const port = portArg ? Number(portArg.split('=')[1]) : 43177;
const demoMode = process.argv.includes('--demo');
const shouldOpen = process.argv.includes('--open');
// Temporary sightseeing mode: AI aircraft keep flying as moving scenery and
// valid player targets, but the authoritative server rejects their weapons.
const AI_ATTACKS_ENABLED = false;

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
};

let latest = {
  type: 'status',
  accelerometer: false,
  gyroscope: false,
  lid: false,
  root: false,
  demo: demoMode,
};

const server = http.createServer((request, response) => {
  const rawPath = decodeURIComponent((request.url || '/').split('?')[0]);
  if (rawPath === '/api/network') {
    const addresses = Object.values(networkInterfaces())
      .flat()
      .filter((address) => address && address.family === 'IPv4' && !address.internal)
      .map((address) => `http://${address.address}:${port}/`);
    response.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
    });
    response.end(JSON.stringify({ addresses }));
    return;
  }
  const requested = rawPath === '/' ? 'index.html' : rawPath.replace(/^\/+/, '');
  const safePath = normalize(requested).replace(/^(\.\.(\/|\\|$))+/, '');
  let filePath = join(root, safePath);

  if (!existsSync(filePath) || !statSync(filePath).isFile()) {
    filePath = join(root, 'index.html');
  }

  response.writeHead(200, {
    'Content-Type': mime[extname(filePath)] || 'application/octet-stream',
    'Cache-Control': 'no-store',
    'Cross-Origin-Opener-Policy': 'same-origin',
  });
  createReadStream(filePath).pipe(response);
});

const websocketServer = new WebSocketServer({ noServer: true });
const battleServer = new WebSocketServer({ noServer: true });

server.on('upgrade', (request, socket, head) => {
  const pathname = new URL(request.url || '/', 'http://localhost').pathname;
  const target = pathname === '/sensor' ? websocketServer : pathname === '/battle' ? battleServer : null;
  if (!target) {
    socket.destroy();
    return;
  }
  target.handleUpgrade(request, socket, head, (client) => target.emit('connection', client, request));
});

const players = new Map();
const missiles = new Map();
const battleEvents = [];
const callsigns = ['VIPER', 'MAMBA', 'RAVEN', 'COMET', 'FALCON', 'NOVA', 'GHOST', 'TIGER'];
const colors = [0xff5d4f, 0x55ddff, 0xffc857, 0xb875ff, 0x5dff9a, 0xff73c8];
let playerSerial = 0;
let missileSerial = 0;
let eventSerial = 0;
let spawnSerial = 20;

function finiteVector(value, length, fallback) {
  if (!Array.isArray(value) || value.length !== length) return fallback;
  const next = value.map(Number);
  // The mountain's authored climb now spans tens of thousands of kilometres.
  // Keep multiplayer positions bounded, but do not collapse the traversable
  // world back to the former 1,000 km server limit.
  return next.every(Number.isFinite) ? next.map((number) => Math.max(-100000000, Math.min(100000000, number))) : fallback;
}

function spawnPoint(index) {
  const angle = index * 2.399963;
  const radius = 80 + (index % 5) * 36;
  return [Math.cos(angle) * radius, 96 + (index % 3) * 16, Math.sin(angle) * radius];
}

function publicPlayer(player) {
  return {
    id: player.id,
    callsign: player.callsign,
    color: player.color,
    position: player.position,
    quaternion: player.quaternion,
    speed: player.speed,
    hp: player.hp,
    kills: player.kills,
    deaths: player.deaths,
    spawnSeq: player.spawnSeq,
    bot: Boolean(player.bot),
  };
}

function pushBattleEvent(type, position, data = {}) {
  battleEvents.push({ id: `e${++eventSerial}`, type, position: [...position], at: Date.now(), ...data });
  while (battleEvents.length > 32) battleEvents.shift();
}

function launchMissile(player, direction, targetId, kind = 'missile', assistedTargetId = null) {
  if (player.bot && !AI_ATTACKS_ENABLED) return null;
  const target = kind === 'missile' && players.has(targetId) && targetId !== player.id ? players.get(targetId) : null;
  const launchDirection = target ? target.position.map((value, index) => value - player.position[index]) : direction;
  const magnitude = Math.hypot(...launchDirection) || 1;
  const unit = launchDirection.map((value) => value / magnitude);
  const missileId = `m${++missileSerial}`;
  missiles.set(missileId, {
    id: missileId,
    kind,
    ownerId: player.id,
    targetId: target?.id || null,
    position: player.position.map((value, index) => value + unit[index] * (kind === 'gun' ? 7 : 11)),
    velocity: unit.map((value) => value * (kind === 'gun' ? 920 : 560)),
    born: Date.now(),
    assistedTargetId,
    assistedSpawnSeq: assistedTargetId ? players.get(assistedTargetId)?.spawnSeq : null,
    assistedHitAt: assistedTargetId ? Date.now() + 90 : null,
  });
}

function pointSegmentDistanceSquared(point, start, end) {
  const segment = end.map((value, index) => value - start[index]);
  const toPoint = point.map((value, index) => value - start[index]);
  const lengthSquared = segment.reduce((total, value) => total + value * value, 0) || 1;
  const projection = Math.max(0, Math.min(1, toPoint.reduce((total, value, index) => total + value * segment[index], 0) / lengthSquared));
  return point.reduce((total, value, index) => {
    const closest = start[index] + segment[index] * projection;
    return total + (value - closest) ** 2;
  }, 0);
}

for (let index = 0; index < 2; index += 1) {
  const id = `bot-${index + 1}`;
  players.set(id, {
    id,
    callsign: `BANDIT-${String(index + 1).padStart(2, '0')}`,
    color: index ? 0xff3b77 : 0xff5d4f,
    position: [index ? 180 : -180, 185 + index * 38, -220 + index * 410],
    quaternion: [0, 0, 0, 1],
    speed: 148,
    hp: 100,
    kills: 0,
    deaths: 0,
    spawnSeq: 1,
    lastFire: 0,
    lastGun: 0,
    bot: true,
  });
}

function positionBotsAround(player) {
  const bots = [...players.values()].filter((candidate) => candidate.bot);
  bots.forEach((bot, index) => {
    bot.lastFire = Date.now() - index * 1200;
    bot.position = [
      player.position[0] + (index ? 125 : -125),
      player.position[1] + (index ? 45 : -20),
      player.position[2] - 245 - index * 55,
    ];
  });
}

battleServer.on('connection', (socket) => {
  const serial = ++playerSerial;
  const id = `p${serial}-${Math.random().toString(36).slice(2, 7)}`;
  const player = {
    id,
    callsign: `${callsigns[(serial - 1) % callsigns.length]}-${String(serial).padStart(2, '0')}`,
    color: colors[(serial - 1) % colors.length],
    position: spawnPoint(serial),
    quaternion: [0, 0, 0, 1],
    speed: 72,
    hp: 100,
    kills: 0,
    deaths: 0,
    spawnSeq: 1,
    lastFire: 0,
    lastGun: 0,
    bot: false,
  };
  players.set(id, player);
  if ([...players.values()].filter((candidate) => !candidate.bot).length === 1) {
    positionBotsAround(player);
  }
  socket.send(JSON.stringify({ type: 'welcome', self: publicPlayer(player) }));
  pushBattleEvent('join', player.position, { playerId: id, callsign: player.callsign });

  socket.on('message', (raw) => {
    let message;
    try { message = JSON.parse(String(raw)); } catch { return; }

    if (message.type === 'state') {
      player.position = finiteVector(message.position, 3, player.position);
      player.quaternion = finiteVector(message.quaternion, 4, player.quaternion);
      const speed = Number(message.speed);
      if (Number.isFinite(speed)) player.speed = Math.max(0, Math.min(500, speed));
      return;
    }

    if (message.type === 'fire') {
      const now = Date.now();
      if (now - player.lastFire < 360) return;
      player.lastFire = now;
      const direction = finiteVector(message.direction, 3, [0, 0, -1]);
      launchMissile(player, direction, message.targetId);
      return;
    }

    if (message.type === 'gun-fire') {
      const now = Date.now();
      if (now - player.lastGun < 82) return;
      player.lastGun = now;
      const direction = finiteVector(message.direction, 3, [0, 0, -1]);
      const assistedTarget = players.get(message.targetId);
      let assistedTargetId = null;
      if (assistedTarget && assistedTarget.id !== player.id) {
        const toTarget = assistedTarget.position.map((value, index) => value - player.position[index]);
        const distance = Math.hypot(...toTarget) || 1;
        const directionLength = Math.hypot(...direction) || 1;
        const alignment = toTarget.reduce((sum, value, index) => sum + value / distance * direction[index] / directionLength, 0);
        if (distance < 950 && alignment > 0.94) assistedTargetId = assistedTarget.id;
      }
      launchMissile(player, direction, null, 'gun', assistedTargetId);
    }
  });

  socket.on('close', () => {
    players.delete(id);
    for (const [missileId, missile] of missiles) if (missile.ownerId === id) missiles.delete(missileId);
    pushBattleEvent('leave', player.position, { playerId: id, callsign: player.callsign });
  });
});

setInterval(() => {
  const dt = 1 / 30;
  const now = Date.now();
  const humans = [...players.values()].filter((player) => !player.bot);
  const bots = [...players.values()].filter((player) => player.bot);
  for (let botIndex = 0; botIndex < bots.length; botIndex += 1) {
    const bot = bots[botIndex];
    // Round-robin assignment prevents every AI chasing an abandoned browser
    // tab while the active pilot flies alone into an empty world.
    const target = humans.length ? humans[botIndex % humans.length] : null;
    if (target) {
      const targetDistance = Math.hypot(...target.position.map((value, index) => value - bot.position[index]));
      if (targetDistance > 950) {
        const side = botIndex % 2 ? 1 : -1;
        bot.position = [
          target.position[0] + side * 210,
          Math.max(90, target.position[1] + 35),
          target.position[2] - 330,
        ];
      }
    }
    const anchor = target?.position || [0, 155, 0];
    const phase = now * 0.00042 + (bot.id === 'bot-1' ? 0 : Math.PI);
    const desired = [
      anchor[0] + Math.cos(phase) * 230,
      Math.max(105, anchor[1] + 35 + Math.sin(phase * 1.7) * 70),
      anchor[2] + Math.sin(phase) * 230,
    ];
    const direction = desired.map((value, index) => value - bot.position[index]);
    const magnitude = Math.hypot(...direction) || 1;
    const chaseSpeed = target && magnitude > 420 ? Math.min(285, Math.max(205, target.speed + 58)) : bot.speed;
    for (let index = 0; index < 3; index += 1) bot.position[index] += direction[index] / magnitude * chaseSpeed * dt;
    const yaw = Math.atan2(-direction[0], -direction[2]);
    bot.quaternion = [0, Math.sin(yaw * 0.5), 0, Math.cos(yaw * 0.5)];
    if (AI_ATTACKS_ENABLED && target && now - bot.lastFire > 2400) {
      bot.lastFire = now;
      const aim = target.position.map((value, index) => value - bot.position[index]);
      launchMissile(bot, aim, target.id);
    }
  }

  for (const [missileId, missile] of missiles) {
    const target = missile.kind === 'missile' && missile.targetId ? players.get(missile.targetId) : null;
    if (target) {
      const desired = target.position.map((value, index) => value - missile.position[index]);
      const magnitude = Math.hypot(...desired) || 1;
      for (let index = 0; index < 3; index += 1) {
        const desiredVelocity = desired[index] / magnitude * 560;
        missile.velocity[index] += (desiredVelocity - missile.velocity[index]) * 0.16;
      }
    }
    const previousPosition = [...missile.position];
    for (let index = 0; index < 3; index += 1) missile.position[index] += missile.velocity[index] * dt;

    let hit = null;
    if (missile.assistedTargetId && now >= missile.assistedHitAt) {
      const assistedTarget = players.get(missile.assistedTargetId);
      if (assistedTarget?.spawnSeq === missile.assistedSpawnSeq) hit = assistedTarget;
    }
    if (!hit) {
      for (const candidate of players.values()) {
        if (candidate.id === missile.ownerId) continue;
        const hitRadius = missile.kind === 'gun' ? 14 : 22;
        if (pointSegmentDistanceSquared(candidate.position, previousPosition, missile.position) < hitRadius * hitRadius) { hit = candidate; break; }
      }
    }

    if (hit) {
      missiles.delete(missileId);
      const missileOwner = players.get(missile.ownerId);
      const damage = missile.kind === 'gun' ? 8 : missileOwner?.bot ? 12 : 34;
      const impactPosition = [...hit.position];
      hit.hp -= damage;
      pushBattleEvent('hit', impactPosition, {
        playerId: hit.id,
        ownerId: missile.ownerId,
        weapon: missile.kind,
        damage,
        remainingHp: Math.max(0, hit.hp),
        callsign: hit.callsign,
      });
      if (hit.hp <= 0) {
        const owner = players.get(missile.ownerId);
        if (owner) owner.kills += 1;
        hit.deaths += 1;
        pushBattleEvent('kill', impactPosition, {
          playerId: hit.id,
          ownerId: missile.ownerId,
          weapon: missile.kind,
          callsign: hit.callsign,
        });
        hit.hp = 100;
        hit.spawnSeq += 1;
        hit.position = spawnPoint(++spawnSerial);
        if (!hit.bot && humans.length === 1) positionBotsAround(hit);
      }
      continue;
    }
    if (now - missile.born > (missile.kind === 'gun' ? 1500 : 7000)) missiles.delete(missileId);
  }
}, 1000 / 30);

setInterval(() => {
  const payload = JSON.stringify({
    type: 'battle-snapshot',
    aiAttacksEnabled: AI_ATTACKS_ENABLED,
    players: [...players.values()].map(publicPlayer),
    missiles: [...missiles.values()].map(({ id, kind, ownerId, targetId, position }) => ({ id, kind, ownerId, targetId, position })),
    events: battleEvents.filter((event) => Date.now() - event.at < 1400),
  });
  for (const client of battleServer.clients) if (client.readyState === WebSocket.OPEN) client.send(payload);
}, 50);

function broadcast(payload) {
  const serialized = typeof payload === 'string' ? payload : JSON.stringify(payload);
  for (const client of websocketServer.clients) {
    if (client.readyState === WebSocket.OPEN) client.send(serialized);
  }
}

websocketServer.on('connection', (socket) => {
  socket.send(JSON.stringify(latest));
});

if (demoMode) {
  const started = performance.now();
  setInterval(() => {
    const t = (performance.now() - started) / 1000;
    latest = {
      type: 'sensor',
      roll: Math.sin(t * 0.72) * 18,
      pitch: Math.sin(t * 0.43 + 1.1) * 11,
      yaw: Math.sin(t * 0.27) * 32,
      lid: 100 + Math.sin(t * 0.21) * 18,
      accel: [0, 0, -1],
      gyro: [0, 0, Math.cos(t * 0.27) * 8.64],
      samples: Math.floor(t * 100),
      accelerometerAvailable: true,
      gyroscopeAvailable: true,
      lidAvailable: true,
      demo: true,
    };
    broadcast(latest);
  }, 16);
} else {
  const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  input.on('line', (line) => {
    try {
      latest = JSON.parse(line);
      broadcast(latest);
    } catch {
      // Sensor stdout is a JSON-lines protocol; ignore unrelated diagnostics.
    }
  });
  input.on('close', () => {
    latest = { type: 'status', accelerometer: false, gyroscope: false, lid: false, root: false };
    broadcast(latest);
  });
}

server.listen(port, '0.0.0.0', () => {
  const url = `http://127.0.0.1:${port}`;
  console.log(`\nLidFlight ready → ${url}`);
  for (const addresses of Object.values(networkInterfaces())) {
    for (const address of addresses || []) {
      if (address.family === 'IPv4' && !address.internal) console.log(`LAN battle → http://${address.address}:${port}/`);
    }
  }
  console.log(demoMode ? 'Demo sensor is active.' : 'Waiting for the MacBook sensor stream.');
  console.log('Press Control-C to land.\n');
  if (shouldOpen) spawn('open', [url], { stdio: 'ignore', detached: true }).unref();
});

function shutdown() {
  websocketServer.close();
  battleServer.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 500).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
