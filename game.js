"use strict";

const canvas = document.querySelector("#game");
const ctx = canvas.getContext("2d", { alpha: false });
ctx.imageSmoothingEnabled = false;

const W = 390, H = 844, HUD_H = 58;
const AREA_ENDS = [1450, 3000, 4650];
const AREA_NAMES = ["PLAINS", "RIVER", "ANCIENT RUINS"];
const fireButton = document.querySelector("#fire");
const bombButton = document.querySelector("#bomb");
const keys = new Set();
const touch = { joyId: null, joyOrigin: null, joyCurrent: null, fireIds: new Set(), bombIds: new Set() };

let audio;
let state;
let lastTime = performance.now();
let frameId;
let audioTick = 0;

const AIR_DATA = {
  scout: { hp: 1, score: 140, w: 19, h: 18 },
  dart: { hp: 1, score: 240, w: 15, h: 24 },
  wing: { hp: 1, score: 180, w: 18, h: 18 },
  hunter: { hp: 2, score: 420, w: 24, h: 22 }
};
const GROUND_DATA = {
  turret: { hp: 2, score: 320, w: 26, h: 26 },
  radar: { hp: 2, score: 550, w: 29, h: 29 },
  missile: { hp: 3, score: 760, w: 31, h: 35 }
};
const SECRET_NAMES = ["ANCIENT TOWER", "ENERGY CORE", "LOST BEACON"];

function freshState() {
  return {
    mode: "start", score: 0, hi: Number(localStorage.getItem("skyRaidHi") || 0),
    world: 0, area: 0, lastArea: -1, scrollSpeed: 84, elapsed: 0,
    lives: 3, player: { x: W / 2, y: 686, w: 22, h: 25, invuln: 0, fireCd: 0 },
    air: [], airShots: [], enemyShots: [], ground: [], bombs: [], explosions: [], secrets: [],
    spawnStep: 0, nextAir: 1.1, nextGroundWorld: 280, formationId: 0,
    streak: 0, survival: 0, threat: 1, radarSuppression: 0,
    reticlePing: 0, bombCd: 0, shake: 0, flash: 0,
    notice: "", noticeTime: 0, areaCard: 0, boss: null, bossStarted: false,
    gameOverDelay: 0, ambience: 0, testEvents: [],
    firstGroundSeen: false, groundHintTime: 0
  };
}

function reset() {
  state = freshState();
  touch.fireIds.clear(); touch.bombIds.clear(); touch.joyId = null; touch.joyOrigin = null; touch.joyCurrent = null;
  fireButton.classList.remove("active"); bombButton.classList.remove("active", "pulse-hint");
}

function begin() {
  ensureAudio();
  if (state.mode === "start") {
    state.mode = "playing";
    showArea(0);
    sfx("area");
  } else if (state.mode === "gameover" || state.mode === "victory") {
    reset(); state.mode = "playing"; showArea(0); sfx("area");
  }
}

function ensureAudio() {
  if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
  if (audio.state === "suspended") audio.resume();
}

function beep(freq, duration, type = "square", volume = .025, end = freq, delay = 0) {
  if (!audio) return;
  const t = audio.currentTime + delay;
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.type = type; osc.frequency.setValueAtTime(freq, t); osc.frequency.linearRampToValueAtTime(end, t + duration);
  gain.gain.setValueAtTime(volume, t); gain.gain.exponentialRampToValueAtTime(.001, t + duration);
  osc.connect(gain).connect(audio.destination); osc.start(t); osc.stop(t + duration);
}

function sfx(name) {
  if (name === "fire") beep(780, .045, "square", .018, 520);
  if (name === "bomb") beep(170, .16, "sawtooth", .035, 75);
  if (name === "hit") beep(110, .12, "square", .035, 60);
  if (name === "enemy") beep(300, .08, "square", .025, 120);
  if (name === "explode") { beep(90, .2, "sawtooth", .045, 35); beep(55, .17, "square", .02, 35, .05); }
  if (name === "secret") [523, 659, 784, 1047].forEach((f, i) => beep(f, .14, "square", .035, f, i * .09));
  if (name === "area") [220, 330, 440].forEach((f, i) => beep(f, .12, "square", .025, f, i * .1));
  if (name === "over") beep(190, .8, "square", .04, 42);
}

function vibrate(pattern) { navigator.vibrate?.(pattern); }
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function distance(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
function seeded(n) { const x = Math.sin(n * 12.9898) * 43758.5453; return x - Math.floor(x); }

function showNotice(text, time = 1.5) { state.notice = text; state.noticeTime = time; }
function showArea(index) { state.areaCard = 1.35; state.lastArea = index; state.testEvents.push(`area:${index + 1}`); }

function addScore(points) {
  state.score += points;
  if (state.score > state.hi) {
    state.hi = state.score;
    localStorage.setItem("skyRaidHi", String(state.hi));
  }
}

function fireAir() {
  if (state.mode !== "playing") { begin(); return; }
  const p = state.player;
  if (p.fireCd > 0) return;
  p.fireCd = .12;
  state.airShots.push({ x: p.x - 6, y: p.y - 15, vy: -510 }, { x: p.x + 6, y: p.y - 15, vy: -510 });
  sfx("fire");
}

function dropBomb() {
  if (state.mode !== "playing") { begin(); return; }
  if (state.bombCd > 0 || state.bombs.length >= 2) return;
  state.bombCd = .48;
  const p = state.player;
  const target = getReticle();
  state.bombs.push({ x: p.x, y: p.y - 5, sx: p.x, sy: p.y - 5, tx: target.x, ty: target.y, age: 0, duration: .46, tracksScroll: !state.bossStarted });
  sfx("bomb"); vibrate(20);
}

function getReticle() { return { x: state.player.x, y: clamp(state.player.y - 103, HUD_H + 28, H - 170) }; }

function killAir(enemy) {
  if (enemy.dead) return;
  enemy.dead = true; addScore(enemy.score); state.streak += 1;
  explode(enemy.x, enemy.y, "air"); sfx("enemy");
  if (enemy.formation && !state.air.some(e => !e.dead && e.formation === enemy.formation)) {
    addScore(700); showNotice("FORMATION CLEAR +700"); state.testEvents.push("formation-clear");
  }
}

function hitGround(target) {
  if (target.dead) return;
  target.hp -= 1; explode(target.x, target.y, "ground", 4); sfx("enemy");
  if (target.hp <= 0) {
    target.dead = true; addScore(target.score); explode(target.x, target.y, "ground", 12); sfx("explode");
    if (target.type === "radar") {
      state.radarSuppression = 10; state.threat = Math.max(1, state.threat - .8);
      showNotice("RADAR DOWN — THREAT REDUCED", 2); state.testEvents.push("radar-down");
    }
  }
}

function revealSecret(secret) {
  if (secret.revealed) return;
  secret.revealed = true; secret.dead = false; addScore(secret.value);
  showNotice(`SECRET FOUND +${secret.value}`, 2.8); explode(secret.x, secret.y, "secret", 24);
  sfx("secret"); vibrate([40, 35, 40, 35, 100]); state.testEvents.push("secret-found");
}

function explode(x, y, layer, count = 8) {
  const colors = layer === "secret" ? ["#f2bf4c", "#55d6d0", "#f4e7bd"] : ["#ef5b5b", "#f2bf4c", "#f4e7bd"];
  for (let i = 0; i < count; i++) state.explosions.push({ x, y, vx: (seeded(i + performance.now()) - .5) * 95, vy: (seeded(i * 3 + performance.now()) - .5) * 95, life: .25 + seeded(i * 8) * .35, color: colors[i % colors.length] });
}

function spawnAirPattern() {
  const area = state.area;
  const pattern = state.spawnStep++ % (area > 1 ? 5 : 4);
  const pressureCount = state.threat > 2.8 ? 1 : 0;
  if (pattern === 0) {
    const side = state.spawnStep % 2 ? -1 : 1;
    for (let i = 0; i < 2 + pressureCount; i++) addAir("scout", W / 2 + side * (70 + i * 30), -20 - i * 34, { phase: i * .7 });
  } else if (pattern === 1) {
    addAir("dart", 70 + seeded(state.spawnStep) * 250, -28, { targetX: state.player.x });
  } else if (pattern === 2) {
    const id = ++state.formationId;
    [-1, 0, 1].forEach((n, i) => addAir("wing", W / 2 + n * 42, -25 - Math.abs(n) * 18, { formation: id, slot: i }));
  } else if (pattern === 3 && area >= 1) {
    addAir("hunter", state.spawnStep % 2 ? 54 : W - 54, -30, {});
  } else {
    addAir("scout", 70, -20, { phase: 0 }); addAir("scout", W - 70, -50, { phase: 2 });
  }
}

function addAir(type, x, y, extra = {}) {
  const d = AIR_DATA[type];
  state.air.push({ type, x, y, hp: d.hp, score: d.score, w: d.w, h: d.h, age: 0, shootCd: 1.2 + seeded(state.spawnStep * 7) * 1.5, dead: false, ...extra });
}

const GROUND_PATTERNS = [
  [[.22, "turret"], [.74, "turret"]],
  [[.50, "radar"], [.20, "turret"]],
  [[.28, "missile"], [.70, "turret"]],
  [[.52, "turret"], [.80, "missile"]]
];

function spawnGroundPattern() {
  const pattern = GROUND_PATTERNS[(state.nextGroundWorld / 310 | 0) % GROUND_PATTERNS.length];
  const yBase = -45;
  for (const [fraction, type] of pattern) {
    const d = GROUND_DATA[type];
    state.ground.push({ type, x: 42 + fraction * (W - 84), y: yBase - seeded(fraction * state.world) * 44, hp: d.hp, score: d.score, w: d.w, h: d.h, dead: false, fireCd: 1.3 + seeded(state.world + fraction) * 1.8 });
  }
  state.nextGroundWorld += state.area === 2 ? 290 : 330;
}

function createSecrets() {
  if (state.secrets.length) return;
  state.secrets = [
    { name: SECRET_NAMES[0], worldAt: 1120, x: 92, y: -999, value: 5000, revealed: false, passed: false },
    { name: SECRET_NAMES[1], worldAt: 2620, x: 298, y: -999, value: 6500, revealed: false, passed: false },
    { name: SECRET_NAMES[2], worldAt: 4050, x: 172, y: -999, value: 8000, revealed: false, passed: false }
  ];
}

function update(dt) {
  state.noticeTime = Math.max(0, state.noticeTime - dt);
  state.areaCard = Math.max(0, state.areaCard - dt);
  state.shake = Math.max(0, state.shake - dt * 20);
  state.flash = Math.max(0, state.flash - dt);
  state.reticlePing = Math.max(0, state.reticlePing - dt);
  for (const e of state.explosions) { e.x += e.vx * dt; e.y += e.vy * dt; e.life -= dt; }
  state.explosions = state.explosions.filter(e => e.life > 0);
  if (state.mode !== "playing") return;

  state.groundHintTime = Math.max(0, state.groundHintTime - dt);
  if (!state.firstGroundSeen && state.ground.length > 0) {
    const g = state.ground.find(t => t.y > HUD_H && t.y < H - 180);
    if (g) {
      state.firstGroundSeen = true;
      state.groundHintTime = 3.5;
      bombButton.classList.add("pulse-hint");
    }
  }
  if (state.groundHintTime <= 0 && bombButton.classList.contains("pulse-hint")) {
    bombButton.classList.remove("pulse-hint");
  }

  createSecrets();
  state.elapsed += dt; state.survival += dt;
  state.player.invuln = Math.max(0, state.player.invuln - dt);
  state.player.fireCd = Math.max(0, state.player.fireCd - dt);
  state.bombCd = Math.max(0, state.bombCd - dt);
  state.radarSuppression = Math.max(0, state.radarSuppression - dt);
  state.threat = clamp(1 + state.streak * .055 + state.survival / 42 - (state.radarSuppression > 0 ? 1.15 : 0), 1, 4.2);
  state.scrollSpeed = 84 + state.area * 8 + Math.min(8, state.threat * 2);

  if (!state.bossStarted) {
    state.world += state.scrollSpeed * dt;
    const newArea = state.world < AREA_ENDS[0] ? 0 : state.world < AREA_ENDS[1] ? 1 : 2;
    if (newArea !== state.area) { state.area = newArea; showArea(newArea); sfx("area"); }
    if (state.world >= AREA_ENDS[2]) startBoss();
  }

  updatePlayer(dt);
  if (touch.fireIds.size || keys.has("Space")) fireAir();

  if (!state.bossStarted) {
    state.nextAir -= dt;
    if (state.nextAir <= 0) {
      spawnAirPattern();
      state.nextAir = clamp(2.15 - state.threat * .24, 1.05, 2);
    }
    if (state.world >= state.nextGroundWorld) spawnGroundPattern();
  }

  updateSecrets(dt);
  updateAir(dt);
  updateGround(dt);
  updateShots(dt);
  updateBombs(dt);
  if (state.boss) updateBoss(dt);
  collisions();
  cleanup();
  ambience(dt);
}

function updatePlayer(dt) {
  const p = state.player;
  let dx = 0, dy = 0;
  if (keys.has("ArrowLeft") || keys.has("KeyA")) dx -= 1;
  if (keys.has("ArrowRight") || keys.has("KeyD")) dx += 1;
  if (keys.has("ArrowUp") || keys.has("KeyW")) dy -= 1;
  if (keys.has("ArrowDown") || keys.has("KeyS")) dy += 1;
  if (dx || dy) {
    const length = Math.hypot(dx, dy); p.x += dx / length * 235 * dt; p.y += dy / length * 235 * dt;
  } else if (touch.joyId !== null && touch.joyOrigin && touch.joyCurrent) {
    const jx = touch.joyCurrent.x - touch.joyOrigin.x;
    const jy = touch.joyCurrent.y - touch.joyOrigin.y;
    const dist = Math.hypot(jx, jy);
    const deadZone = 8;
    if (dist > deadZone) {
      const factor = Math.min((dist - deadZone) / 30, 1);
      p.x += (jx / dist) * factor * 235 * dt;
      p.y += (jy / dist) * factor * 235 * dt;
    }
  }
  p.x = clamp(p.x, 18, W - 18); p.y = clamp(p.y, HUD_H + 45, H - 112);
}

function updateAir(dt) {
  const p = state.player;
  for (const e of state.air) {
    e.age += dt; e.shootCd -= dt;
    if (e.type === "scout") { e.y += (95 + state.threat * 7) * dt; e.x += Math.sin(e.age * 2.7 + (e.phase || 0)) * 48 * dt; }
    if (e.type === "dart") { e.y += (160 + e.age * 42) * dt; e.x += ((e.targetX || p.x) - e.x) * .45 * dt; }
    if (e.type === "wing") { e.y += 104 * dt; e.x += Math.sin(e.age * 1.8) * 20 * dt; }
    if (e.type === "hunter") { e.y += 72 * dt; e.x += clamp(p.x - e.x, -65, 65) * dt; }
    if (e.shootCd <= 0 && e.y > 70 && e.y < 530 && state.enemyShots.length < 13) {
      const angle = Math.atan2(p.y - e.y, p.x - e.x);
      const speed = e.type === "hunter" ? 155 : 125;
      state.enemyShots.push({ x: e.x, y: e.y + 8, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, layer: "air" });
      e.shootCd = clamp(2.6 - state.threat * .2, 1.45, 2.6) + seeded(e.age * 19) * .7;
    }
  }
}

function updateGround(dt) {
  for (const g of state.ground) {
    g.y += state.scrollSpeed * dt;
    g.fireCd -= dt;
    if (!g.dead && g.type !== "radar" && g.y > 100 && g.y < 580 && g.fireCd <= 0 && state.enemyShots.length < 13) {
      const p = state.player; const angle = Math.atan2(p.y - g.y, p.x - g.x);
      state.enemyShots.push({ x: g.x, y: g.y, vx: Math.cos(angle) * 105, vy: Math.sin(angle) * 105, layer: "ground" });
      g.fireCd = clamp(3.3 - state.threat * .25, 2.1, 3.3);
    }
  }
}

function updateShots(dt) {
  for (const s of state.airShots) { s.y += s.vy * dt; }
  for (const s of state.enemyShots) { s.x += s.vx * dt; s.y += s.vy * dt; }
}

function updateBombs(dt) {
  for (const b of state.bombs) {
    b.age += dt; if (b.tracksScroll) b.ty += state.scrollSpeed * dt; const t = clamp(b.age / b.duration, 0, 1); const arc = Math.sin(t * Math.PI) * 22;
    b.x = b.sx + (b.tx - b.sx) * t; b.y = b.sy + (b.ty - b.sy) * t - arc;
    if (t >= 1 && !b.impacted) { b.impacted = true; bombImpact(b.tx, b.ty); }
  }
}

function bombImpact(x, y) {
  explode(x, y, "ground", 10); sfx("explode"); state.shake = 3;
  for (const g of state.ground) if (!g.dead && Math.hypot(g.x - x, g.y - y) < 36) hitGround(g);
  for (const secret of state.secrets) if (!secret.revealed && Math.hypot(secret.x - x, secret.y - y) < 31) revealSecret(secret);
  if (state.boss?.active && !state.boss.core.dead && Math.hypot(state.boss.x - x, state.boss.y + 45 - y) < 48) {
    state.boss.core.hp -= 1; explode(state.boss.x, state.boss.y + 42, "ground", 9); showNotice("GROUND CORE HIT");
    if (state.boss.core.hp <= 0) { state.boss.core.dead = true; addScore(3500); sfx("explode"); state.testEvents.push("boss-core-down"); }
    checkBossWin();
  }
}

function updateSecrets() {
  const r = getReticle();
  for (const s of state.secrets) {
    s.y = HUD_H + (state.world - s.worldAt);
    if (!s.revealed && s.y > HUD_H && s.y < H && Math.hypot(s.x - r.x, s.y - r.y) < 52 && state.reticlePing <= 0) {
      state.reticlePing = .34; beep(880, .025, "sine", .009, 940); state.testEvents.push("secret-ping");
    }
    if (!s.passed && s.y > H + 30) s.passed = true;
  }
}

function collisions() {
  for (const shot of state.airShots) {
    if (shot.dead) continue;
    for (const e of state.air) if (!e.dead && Math.abs(shot.x - e.x) < e.w * .55 && Math.abs(shot.y - e.y) < e.h * .6) {
      shot.dead = true; e.hp -= 1; if (e.hp <= 0) killAir(e); else sfx("enemy"); break;
    }
    if (state.boss?.active) hitBossUpperWithShot(shot);
  }
  const p = state.player;
  if (p.invuln <= 0) {
    const shot = state.enemyShots.find(s => Math.hypot(s.x - p.x, s.y - p.y) < 10);
    const enemy = state.air.find(e => !e.dead && Math.abs(e.x - p.x) < (e.w + p.w) * .4 && Math.abs(e.y - p.y) < (e.h + p.h) * .4);
    if (shot || enemy) { if (shot) shot.dead = true; playerHit(); }
  }
}

function playerHit() {
  const p = state.player; state.lives -= 1; state.streak = 0; state.survival = 0;
  explode(p.x, p.y, "air", 20); sfx("hit"); state.shake = 6; state.flash = .22; vibrate([80, 35, 100]);
  state.testEvents.push("player-hit");
  if (state.lives <= 0) {
    state.mode = "gameover"; sfx("over"); state.testEvents.push("gameover");
  } else {
    p.x = W / 2; p.y = 686; p.invuln = 1.5; state.enemyShots.length = 0;
    showNotice("SR-83 RESPAWN", 1.5); state.testEvents.push("respawn");
  }
}

function startBoss() {
  if (state.bossStarted) return;
  state.bossStarted = true; state.areaCard = 0; state.air.length = 0; state.enemyShots.length = 0;
  state.boss = { active: true, x: W / 2, y: 150, age: 0, shootCd: 1.3,
    upper: [{ ox: -52, hp: 8, dead: false }, { ox: 52, hp: 8, dead: false }],
    core: { hp: 9, dead: false }
  };
  showNotice("WARNING — OBELISK-7", 3); sfx("area"); state.testEvents.push("boss-start");
}

function updateBoss(dt) {
  const b = state.boss; if (!b.active) return;
  b.age += dt; b.x = W / 2 + Math.sin(b.age * .65) * 73; b.shootCd -= dt;
  if (b.shootCd <= 0 && state.enemyShots.length < 12) {
    for (const part of b.upper) if (!part.dead) {
      const x = b.x + part.ox; const angle = Math.atan2(state.player.y - b.y, state.player.x - x);
      state.enemyShots.push({ x, y: b.y, vx: Math.cos(angle) * 130, vy: Math.sin(angle) * 130, layer: "air" });
    }
    b.shootCd = clamp(1.45 - state.threat * .06, 1.08, 1.45);
  }
}

function hitBossUpperWithShot(shot) {
  const b = state.boss;
  for (const part of b.upper) if (!part.dead && Math.abs(shot.x - (b.x + part.ox)) < 24 && Math.abs(shot.y - b.y) < 28) {
    shot.dead = true; part.hp -= 1; sfx("enemy");
    if (part.hp <= 0) { part.dead = true; addScore(2500); explode(b.x + part.ox, b.y, "air", 18); sfx("explode"); state.testEvents.push("boss-upper-down"); }
    checkBossWin(); break;
  }
}

function checkBossWin() {
  const b = state.boss;
  if (b && b.core.dead && b.upper.every(p => p.dead)) {
    b.active = false; state.mode = "victory"; addScore(10000); explode(b.x, b.y + 20, "secret", 45); sfx("secret"); vibrate([80,40,80,40,180]); state.testEvents.push("victory");
  }
}

function cleanup() {
  state.air = state.air.filter(e => !e.dead && e.y < H + 60 && e.x > -70 && e.x < W + 70);
  state.airShots = state.airShots.filter(s => !s.dead && s.y > HUD_H - 15);
  state.enemyShots = state.enemyShots.filter(s => !s.dead && s.y > HUD_H - 20 && s.y < H + 30 && s.x > -30 && s.x < W + 30);
  state.ground = state.ground.filter(g => !g.dead && g.y < H + 60);
  state.bombs = state.bombs.filter(b => !b.impacted);
}

function ambience(dt) {
  if (!audio) return;
  audioTick -= dt;
  if (audioTick <= 0) {
    const notes = state.bossStarted ? [110, 110, 147, 123] : [110, 139, 165, 139, 123, 139, 185, 165];
    const index = Math.floor(state.elapsed * 2.5) % notes.length;
    beep(notes[index], .08, "triangle", .006, notes[index]); audioTick = .4;
  }
}

function draw() {
  ctx.save();
  if (state.shake) ctx.translate((seeded(performance.now()) - .5) * state.shake, (seeded(performance.now() * 2) - .5) * state.shake);
  drawTerrain(); drawSecrets(); drawGround(); drawBoss(); drawAir(); drawProjectiles(); drawPlayer(); drawEffects(); drawReticle(); drawHud();
  if (state.mode === "start") drawStart();
  if (state.mode === "gameover") drawEnd(false);
  if (state.mode === "victory") drawEnd(true);
  if (state.areaCard > 0 && state.mode === "playing") drawAreaCard();
  drawJoystick();
  if (state.flash > 0) { ctx.fillStyle = "rgba(239,91,91,.3)"; ctx.fillRect(0, 0, W, H); }
  ctx.restore();
}

function drawTerrain() {
  const area = state.area;
  const palettes = [
    ["#596b3b", "#71804b", "#3d5435"], ["#4f6842", "#477f87", "#2b596c"], ["#40394b", "#65555e", "#273b47"]
  ];
  const p = palettes[area]; ctx.fillStyle = p[0]; ctx.fillRect(0, HUD_H, W, H - HUD_H);
  const offset = state.world % 96;
  if (area === 0) {
    ctx.fillStyle = p[1];
    for (let row = -1; row < 10; row++) for (let col = 0; col < 5; col++) {
      const seed = row + col * 7 + Math.floor(state.world / 96) * 3;
      const x = col * 88 + seeded(seed) * 35 - 15, y = HUD_H + row * 96 + offset;
      ctx.fillRect(x, y, 42 + seeded(seed + 3) * 28, 18); ctx.fillRect(x + 8, y - 8, 25, 8);
    }
    ctx.fillStyle = p[2];
    for (let y = HUD_H - 50 + (state.world % 140); y < H; y += 140) { ctx.fillRect(12, y, 52, 5); ctx.fillRect(300, y + 50, 70, 5); }
  } else if (area === 1) {
    ctx.fillStyle = p[2]; ctx.fillRect(0, HUD_H, W, H - HUD_H);
    ctx.fillStyle = p[1];
    ctx.beginPath(); ctx.moveTo(116, HUD_H);
    for (let y = HUD_H; y <= H; y += 32) ctx.lineTo(112 + Math.sin((y + state.world) * .015) * 34, y);
    for (let y = H; y >= HUD_H; y -= 32) ctx.lineTo(270 + Math.sin((y + state.world) * .013 + 2) * 38, y);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = "#78b3aa";
    for (let y = HUD_H - 70 + (state.world % 110); y < H; y += 110) ctx.fillRect(148 + Math.sin(y * .02) * 25, y, 62, 3);
    ctx.fillStyle = p[0]; ctx.fillRect(0, HUD_H, 78, H); ctx.fillRect(316, HUD_H, 74, H);
  } else {
    ctx.fillStyle = p[1];
    for (let y = HUD_H - 70 + (state.world % 88); y < H; y += 88) {
      ctx.fillRect(25, y, 88, 9); ctx.fillRect(275, y + 28, 90, 9); ctx.fillRect(145, y + 50, 70, 7);
    }
    ctx.fillStyle = "#8c765f";
    for (let y = HUD_H - 110 + (state.world % 180); y < H; y += 180) {
      ctx.fillRect(48, y, 23, 36); ctx.fillRect(319, y + 55, 23, 36); ctx.fillRect(179, y + 96, 32, 32);
      ctx.fillStyle = "#242c3a"; ctx.fillRect(54, y + 7, 11, 21); ctx.fillRect(325, y + 62, 11, 21); ctx.fillStyle = "#8c765f";
    }
  }
  ctx.fillStyle = "rgba(9,13,24,.18)";
  for (let y = HUD_H - 40 + (state.world % 64); y < H; y += 64) ctx.fillRect(0, y, W, 2);
}

function drawSecrets() {
  for (const s of state.secrets) if (s.revealed && s.y > HUD_H - 40 && s.y < H + 40) {
    ctx.save(); ctx.translate(s.x, s.y);
    ctx.fillStyle = "#101827"; ctx.fillRect(-18, -18, 36, 36);
    ctx.fillStyle = "#55d6d0"; ctx.fillRect(-13, -13, 26, 26);
    ctx.fillStyle = "#f2bf4c"; ctx.fillRect(-6, -22, 12, 44); ctx.fillRect(-22, -6, 44, 12);
    ctx.fillStyle = "#f4e7bd"; ctx.fillRect(-4, -4, 8, 8); ctx.restore();
  }
}

function drawGround() {
  for (const g of state.ground) {
    ctx.save(); ctx.translate(g.x | 0, g.y | 0);
    ctx.fillStyle = "rgba(9,13,24,.28)"; ctx.fillRect(-g.w / 2 - 3, -g.h / 2 - 3, g.w + 6, g.h + 6);
    if (g.type === "turret") {
      ctx.fillStyle = "#303746"; ctx.fillRect(-12, -10, 24, 20); ctx.fillStyle = "#c7a95d"; ctx.fillRect(-8, -7, 16, 14); ctx.fillStyle = "#151b2c"; ctx.fillRect(-2, -17, 4, 13);
    } else if (g.type === "radar") {
      ctx.fillStyle = "#253b3b"; ctx.fillRect(-13, -8, 26, 17); ctx.strokeStyle = "#55d6d0"; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(0, -7, 10, Math.PI, Math.PI * 2); ctx.stroke(); ctx.fillStyle = "#f2bf4c"; ctx.fillRect(-2, -10, 4, 15);
    } else {
      ctx.fillStyle = "#55404a"; ctx.fillRect(-14, -15, 28, 30); ctx.fillStyle = "#ef5b5b"; ctx.fillRect(-8, -12, 6, 20); ctx.fillRect(3, -12, 6, 20); ctx.fillStyle = "#f4e7bd"; ctx.fillRect(-8, -16, 6, 5); ctx.fillRect(3, -16, 6, 5);
    }
    ctx.restore();
  }
}

function drawAir() {
  for (const e of state.air) {
    ctx.save(); ctx.translate(e.x | 0, e.y | 0);
    ctx.fillStyle = "rgba(9,13,24,.26)"; ctx.fillRect(-e.w / 2 - 2, -e.h / 2 - 2, e.w + 4, e.h + 4);
    if (e.type === "scout") { ctx.fillStyle = "#ef5b5b"; ctx.fillRect(-9, -3, 18, 7); ctx.fillRect(-4, -9, 8, 18); ctx.fillStyle = "#f4e7bd"; ctx.fillRect(-2, -6, 4, 8); }
    if (e.type === "dart") { ctx.fillStyle = "#f2bf4c"; ctx.fillRect(-3, -12, 6, 24); ctx.fillRect(-7, 1, 14, 8); ctx.fillStyle = "#151b2c"; ctx.fillRect(-1, -8, 2, 8); }
    if (e.type === "wing") { ctx.fillStyle = "#bd6a91"; ctx.fillRect(-9, -4, 18, 9); ctx.fillRect(-5, -9, 10, 18); ctx.fillStyle = "#f4e7bd"; ctx.fillRect(-2, -6, 4, 7); }
    if (e.type === "hunter") { ctx.fillStyle = "#b9c6cc"; ctx.fillRect(-12, -5, 24, 11); ctx.fillRect(-7, -10, 14, 20); ctx.fillStyle = "#ef5b5b"; ctx.fillRect(-3, -7, 6, 10); }
    ctx.restore();
  }
}

function drawPlayer() {
  const p = state.player;
  if (state.mode === "gameover" || (p.invuln > 0 && ((p.invuln * 12) | 0) % 2)) return;
  ctx.save(); ctx.translate(p.x | 0, p.y | 0);
  ctx.fillStyle = "#f4e7bd"; ctx.fillRect(-3, -13, 6, 26); ctx.fillRect(-10, 1, 20, 9);
  ctx.fillStyle = "#55d6d0"; ctx.fillRect(-7, -6, 14, 13); ctx.fillRect(-12, 6, 24, 5);
  ctx.fillStyle = "#ef5b5b"; ctx.fillRect(-2, -9, 4, 7);
  ctx.fillStyle = "#f2bf4c"; ctx.fillRect(-8, 12, 4, 5); ctx.fillRect(4, 12, 4, 5); ctx.restore();
}

function drawProjectiles() {
  ctx.fillStyle = "#f4e7bd"; for (const s of state.airShots) ctx.fillRect((s.x - 1) | 0, (s.y - 6) | 0, 3, 12);
  for (const s of state.enemyShots) { ctx.fillStyle = s.layer === "ground" ? "#f2bf4c" : "#ef5b5b"; ctx.fillRect((s.x - 3) | 0, (s.y - 3) | 0, 6, 6); }
  for (const b of state.bombs) { ctx.fillStyle = "#151b2c"; ctx.fillRect((b.x - 4) | 0, (b.y - 5) | 0, 8, 10); ctx.fillStyle = "#f2bf4c"; ctx.fillRect((b.x - 2) | 0, (b.y - 6) | 0, 4, 4); }
}

function drawReticle() {
  if (state.mode !== "playing") return;
  const r = getReticle(); const ping = state.reticlePing > 0;
  const hintPulse = state.groundHintTime > 0 && (((performance.now() / 200) | 0) % 2 === 0);
  ctx.strokeStyle = ping || hintPulse ? "#f2bf4c" : "rgba(244,231,189,.72)"; ctx.lineWidth = ping || hintPulse ? 2 : 1;
  ctx.strokeRect((r.x - 10) | 0, (r.y - 10) | 0, 20, 20);
  ctx.beginPath(); ctx.moveTo(r.x - 16, r.y); ctx.lineTo(r.x - 6, r.y); ctx.moveTo(r.x + 6, r.y); ctx.lineTo(r.x + 16, r.y); ctx.moveTo(r.x, r.y - 16); ctx.lineTo(r.x, r.y - 6); ctx.moveTo(r.x, r.y + 6); ctx.lineTo(r.x, r.y + 16); ctx.stroke();

  if (state.groundHintTime > 0) {
    ctx.fillStyle = "#f2bf4c";
    ctx.font = "bold 11px monospace";
    ctx.textAlign = "center";
    const isTouch = navigator.maxTouchPoints > 0 || 'ontouchstart' in window;
    const hintText = isTouch ? "GROUND TARGET — TAP BOMB" : "GROUND TARGET — PRESS X TO BOMB";
    ctx.fillText(hintText, W / 2, Math.max(HUD_H + 20, r.y - 25));
  }
}

function drawBoss() {
  const b = state.boss; if (!b) return;
  ctx.save(); ctx.translate(b.x | 0, b.y | 0);
  ctx.fillStyle = "#202738"; ctx.fillRect(-72, -27, 144, 72); ctx.fillStyle = "#766075"; ctx.fillRect(-58, -18, 116, 48);
  ctx.fillStyle = "#303849"; ctx.fillRect(-28, -42, 56, 86);
  for (const part of b.upper) if (!part.dead) { ctx.fillStyle = "#ef5b5b"; ctx.fillRect(part.ox - 20, -20, 40, 35); ctx.fillStyle = "#f4e7bd"; ctx.fillRect(part.ox - 5, -29, 10, 25); }
  if (!b.core.dead) { ctx.fillStyle = "#f2bf4c"; ctx.fillRect(-19, 26, 38, 33); ctx.fillStyle = "#55d6d0"; ctx.fillRect(-9, 34, 18, 18); }
  ctx.fillStyle = "#151b2c"; ctx.fillRect(-75, 42, 150, 8); ctx.restore();
}

function drawEffects() { for (const e of state.explosions) { ctx.fillStyle = e.color; const size = e.life > .3 ? 4 : 2; ctx.fillRect(e.x | 0, e.y | 0, size, size); } }

function drawHud() {
  ctx.fillStyle = "#090d18"; ctx.fillRect(0, 0, W, HUD_H); ctx.fillStyle = "#28304a"; ctx.fillRect(0, HUD_H - 3, W, 3);
  ctx.textAlign = "left"; ctx.font = "bold 10px monospace"; ctx.fillStyle = "#55d6d0"; ctx.fillText("SCORE", 10, 15); ctx.fillText("HI-SCORE", 142, 15); ctx.fillText("LIFE", 324, 15);
  ctx.fillStyle = "#f4e7bd"; ctx.font = "bold 17px monospace"; ctx.fillText(String(state.score).padStart(7, "0"), 10, 37); ctx.fillText(String(state.hi).padStart(7, "0"), 142, 37);
  ctx.fillStyle = "#ef5b5b"; for (let i = 0; i < state.lives; i++) { ctx.fillRect(325 + i * 18, 28, 12, 5); ctx.fillRect(329 + i * 18, 23, 4, 14); }
  ctx.fillStyle = "#f2bf4c"; ctx.font = "bold 9px monospace"; ctx.textAlign = "right"; ctx.fillText(`THREAT ${state.threat.toFixed(1)}`, W - 8, 51);
  if (state.noticeTime > 0) {
    ctx.fillStyle = "rgba(9,13,24,.9)"; ctx.fillRect(32, 75, W - 64, 34); ctx.strokeStyle = "#f2bf4c"; ctx.strokeRect(33, 76, W - 66, 32);
    ctx.fillStyle = "#f4e7bd"; ctx.font = "bold 13px monospace"; ctx.textAlign = "center"; ctx.fillText(state.notice, W / 2, 97);
  }
}

function drawJoystick() {
  if (touch.joyId !== null && touch.joyOrigin && touch.joyCurrent && state.mode === "playing") {
    const { x: ox, y: oy } = touch.joyOrigin;
    const { x: cx, y: cy } = touch.joyCurrent;
    ctx.save();
    ctx.beginPath(); ctx.arc(ox, oy, 38, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(85,214,208,0.12)"; ctx.fill();
    ctx.strokeStyle = "rgba(85,214,208,0.3)"; ctx.lineWidth = 2; ctx.stroke();
    
    const dist = Math.hypot(cx - ox, cy - oy);
    const angle = Math.atan2(cy - oy, cx - ox);
    const thumbDist = Math.min(dist, 38);
    const tx = ox + Math.cos(angle) * thumbDist;
    const ty = oy + Math.sin(angle) * thumbDist;
    
    ctx.beginPath(); ctx.arc(tx, ty, 16, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(244,231,189,0.45)"; ctx.fill();
    ctx.restore();
  }
}

function overlayBox(y, h) { ctx.fillStyle = "rgba(9,13,24,.94)"; ctx.fillRect(30, y, W - 60, h); ctx.strokeStyle = "#55d6d0"; ctx.lineWidth = 3; ctx.strokeRect(32, y + 2, W - 64, h - 4); }

function drawStart() {
  overlayBox(170, 390); ctx.textAlign = "center";
  ctx.fillStyle = "#f4e7bd"; ctx.font = "bold 36px monospace"; ctx.fillText("SKY RAID", W / 2, 220);
  ctx.fillStyle = "#f2bf4c"; ctx.font = "bold 24px monospace"; ctx.fillText("1983", W / 2, 255);
  
  ctx.fillStyle = "#55d6d0"; ctx.font = "bold 13px monospace"; ctx.fillText("--- CONTROLS ---", W / 2, 300);
  ctx.fillStyle = "#f4e7bd"; ctx.font = "11px monospace";
  ctx.fillText("MOVE: ARROW KEYS / WASD", W / 2, 325);
  ctx.fillText("AIR FIRE: SPACE", W / 2, 345);
  ctx.fillText("GROUND BOMB: X", W / 2, 365);

  ctx.fillStyle = "#55d6d0"; ctx.font = "bold 13px monospace"; ctx.fillText("--- TARGETING ---", W / 2, 410);
  ctx.fillStyle = "#f4e7bd"; ctx.font = "11px monospace";
  ctx.fillText("AIR TARGET    → FIRE", W / 2, 435);
  ctx.fillText("GROUND TARGET → BOMB", W / 2, 455);
  ctx.fillStyle = "#8a91a5"; ctx.font = "10px monospace";
  ctx.fillText("(BOMB HITS THE RETICLE)", W / 2, 475);

  if (((performance.now() / 500) | 0) % 2) { ctx.fillStyle = "#ef5b5b"; ctx.font = "bold 17px monospace"; ctx.fillText("PRESS FIRE TO START", W / 2, 525); }
}

function drawAreaCard() {
  ctx.fillStyle = "rgba(9,13,24,.86)"; ctx.fillRect(55, 320, W - 110, 104); ctx.strokeStyle = "#f4e7bd"; ctx.strokeRect(57, 322, W - 114, 100);
  ctx.textAlign = "center"; ctx.fillStyle = "#55d6d0"; ctx.font = "bold 13px monospace"; ctx.fillText(`AREA ${state.area + 1}`, W / 2, 357);
  ctx.fillStyle = "#f4e7bd"; ctx.font = "bold 22px monospace"; ctx.fillText(AREA_NAMES[state.area], W / 2, 394);
}

function drawEnd(victory) {
  overlayBox(225, 280); ctx.textAlign = "center"; ctx.fillStyle = victory ? "#55d6d0" : "#ef5b5b"; ctx.font = "bold 27px monospace"; ctx.fillText(victory ? "MISSION COMPLETE" : "MISSION FAILED", W / 2, 290);
  ctx.fillStyle = "#f4e7bd"; ctx.font = "bold 18px monospace"; ctx.fillText(`SCORE ${String(state.score).padStart(7, "0")}`, W / 2, 340);
  if (victory) { ctx.fillStyle = "#f2bf4c"; ctx.font = "bold 13px monospace"; ctx.fillText("OBELISK-7 DESTROYED", W / 2, 378); }
  if (((performance.now() / 500) | 0) % 2) { ctx.fillStyle = "#55d6d0"; ctx.font = "bold 15px monospace"; ctx.fillText("PRESS FIRE TO RETRY", W / 2, 445); }
}

function pointFromEvent(e) {
  const rect = canvas.getBoundingClientRect();
  return { x: (e.clientX - rect.left) * W / rect.width, y: (e.clientY - rect.top) * H / rect.height };
}

canvas.addEventListener("pointerdown", e => {
  e.preventDefault(); ensureAudio(); if (state.mode !== "playing") begin();
  const p = pointFromEvent(e);
  if (touch.joyId === null && p.x < W * 0.5) { 
    touch.joyId = e.pointerId; 
    touch.joyOrigin = { x: p.x, y: p.y }; 
    touch.joyCurrent = { x: p.x, y: p.y };
    try { canvas.setPointerCapture?.(e.pointerId); } catch {} 
  }
});
canvas.addEventListener("pointermove", e => { 
  if (e.pointerId === touch.joyId) { 
    const p = pointFromEvent(e); 
    touch.joyCurrent = { x: p.x, y: p.y }; 
  } 
});
function releaseMove(e) { 
  if (e.pointerId === touch.joyId) { 
    touch.joyId = null; touch.joyOrigin = null; touch.joyCurrent = null; 
  } 
}
canvas.addEventListener("pointerup", releaseMove); canvas.addEventListener("pointercancel", releaseMove); canvas.addEventListener("lostpointercapture", releaseMove);

function bindAction(button, set, action) {
  button.addEventListener("pointerdown", e => { e.preventDefault(); ensureAudio(); set.add(e.pointerId); button.classList.add("active"); try { button.setPointerCapture?.(e.pointerId); } catch {} action(); });
  const release = e => { set.delete(e.pointerId); if (!set.size) button.classList.remove("active"); };
  button.addEventListener("pointerup", release); button.addEventListener("pointercancel", release); button.addEventListener("lostpointercapture", release);
}
bindAction(fireButton, touch.fireIds, fireAir); bindAction(bombButton, touch.bombIds, dropBomb);

addEventListener("keydown", e => {
  if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Space"].includes(e.code)) e.preventDefault();
  keys.add(e.code); ensureAudio();
  if (e.code === "Space") fireAir();
  if (e.code === "KeyX" && !e.repeat) dropBomb();
  if (e.code === "KeyR") reset();
});
addEventListener("keyup", e => keys.delete(e.code));
addEventListener("blur", () => { keys.clear(); touch.fireIds.clear(); touch.bombIds.clear(); touch.joyId = null; touch.joyOrigin = null; touch.joyCurrent = null; fireButton.classList.remove("active"); bombButton.classList.remove("active"); });

function loop(now) {
  const dt = Math.min(.033, (now - lastTime) / 1000); lastTime = now;
  update(dt); draw(); frameId = requestAnimationFrame(loop);
}

reset();
frameId = requestAnimationFrame(loop);

// Small read-only/testing surface for smoke tests and future series reuse.
window.__skyRaid = {
  snapshot: () => ({ mode: state.mode, score: state.score, lives: state.lives, area: state.area + 1, world: Math.round(state.world), threat: state.threat, air: state.air.length, ground: state.ground.length, bombs: state.bombs.length, boss: !!state.boss?.active, events: [...state.testEvents] }),
  start: begin,
  setWorld: value => { state.world = Number(value); },
  revealTestSecret: () => { createSecrets(); const s = state.secrets.find(v => !v.revealed); s.x = state.player.x; s.y = getReticle().y; s.worldAt = state.world - (s.y - HUD_H); dropBomb(); },
  hitPlayer: playerHit,
  startBoss,
  weakenBoss: () => { if (!state.boss) startBoss(); state.boss.upper.forEach(p => p.hp = 1); state.boss.core.hp = 1; },
  restart: reset
};
