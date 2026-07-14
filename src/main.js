import './styles.css';

const urls = import.meta.glob('../assets/**/*.png', { eager: true, query: '?url', import: 'default' });

const W = 1280, H = 720, T = 32, COLS = 36, ROWS = 18, OX = 64, OY = 80;
const C = {
  fog: '#03060c', floor: '#0a1422', wall: '#16293d', rim: '#24506b',
  player: '#46f0e0', plankton: '#b8f5c8', sonar: '#5ef2ff',
  amber: '#ffd166', violet: '#c46bff', orange: '#ff7a59', ink: '#0b0a1f',
  text: '#e6edf3', muted: '#8a94a6',
};
const DIRS = {
  up: { x: 0, y: -1, f: 2 }, down: { x: 0, y: 1, f: 0 },
  left: { x: -1, y: 0, f: 4 }, right: { x: 1, y: 0, f: 6 },
};
const OPP = { up: 'down', down: 'up', left: 'right', right: 'left' };
const KEYS = { ArrowUp: 'up', w: 'up', W: 'up', ArrowDown: 'down', s: 'down', S: 'down', ArrowLeft: 'left', a: 'left', A: 'left', ArrowRight: 'right', d: 'right', D: 'right' };

const canvas = document.querySelector('#game');
const ctx = canvas.getContext('2d');
ctx.imageSmoothingEnabled = false;

function sheet(name, count) {
  return Array.from({ length: count }, (_, i) => {
    const key = `../assets/${name}/${i}.png`;
    const img = new Image();
    img.src = urls[key];
    return img;
  });
}
const img = {
  player: sheet('glimmerfin', 8),
  lantern: sheet('lanternjaw', 16),
  gloam: sheet('gloamfin', 8),
  flarefish: sheet('flarefish', 8),
  flare: sheet('flare-bloom', 8),
  tile: sheet('trench-walls', 19),
};

const rand = (() => { let s = 7349; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); })();
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const tileCenter = (c, r) => ({ x: OX + c * T + T / 2, y: OY + r * T + T / 2 });
const toTile = (p) => ({ c: clamp(Math.floor((p.x - OX) / T), 0, COLS - 1), r: clamp(Math.floor((p.y - OY) / T), 0, ROWS - 1) });
const atCenter = (e) => Math.abs((e.x - OX - T / 2) % T) < 1.8 && Math.abs((e.y - OY - T / 2) % T) < 1.8;

function makeMaze() {
  const g = Array.from({ length: ROWS }, () => Array(COLS).fill(1));
  const hRows = [1, 4, 7, 10, 12, 15, 16];
  for (const r of hRows) for (let c = 1; c < COLS - 1; c++) g[r][c] = 0;
  const stems = [2, 5, 8, 12, 15, 20, 23, 27, 30, 33];
  for (const c of stems) for (let r = 1; r <= 16; r++) if (r !== 8 && r !== 9) g[r][c] = 0;
  for (let r = 5; r <= 14; r++) for (const c of [3, 10, 17, 18, 25, 32]) g[r][c] = 0;
  for (let r = 7; r <= 9; r++) for (let c = 15; c <= 20; c++) g[r][c] = 0;
  for (let c = 14; c <= 21; c++) { g[6][c] = 1; g[10][c] = 1; }
  g[6][17] = 0; g[6][18] = 0;
  g[7][14] = g[8][14] = g[9][14] = g[7][21] = g[8][21] = g[9][21] = 1;
  g[12][0] = g[12][35] = 0;
  return g;
}

class AudioKit {
  constructor() { this.ctx = null; this.muted = false; }
  init() { if (!this.ctx) this.ctx = new (window.AudioContext || window.webkitAudioContext)(); }
  beep(freq, dur = 0.08, type = 'sine', gain = 0.05) {
    if (this.muted || !this.ctx) return;
    const o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type; o.frequency.value = freq; g.gain.value = gain;
    o.connect(g); g.connect(this.ctx.destination); o.start();
    g.gain.exponentialRampToValueAtTime(0.0001, this.ctx.currentTime + dur);
    o.stop(this.ctx.currentTime + dur);
  }
}

class Game {
  constructor() {
    this.audio = new AudioKit();
    this.state = 'title';
    this.menu = 0;
    this.pauseMenu = 0;
    this.overMenu = 0;
    this.keys = new Set();
    this.mode = new URLSearchParams(location.search).get('proof') || '';
    this.resetRun();
    this.state = 'title';
    if (this.mode === 'gameover') { this.state = 'gameover'; this.score = 1840; this.depth = 3; }
    if (this.mode === 'gameplay') this.startDive(true);
  }
  resetRun() {
    this.score = 0; this.depth = 1; this.lives = 3; this.gameTime = 0;
    this.maze = makeMaze();
    this.den = new Set(['15,7','16,7','17,7','18,7','19,7','20,7','15,8','16,8','17,8','18,8','19,8','20,8','15,9','16,9','17,9','18,9','19,9','20,9']);
    this.gate = { c: 17, r: 6 };
    this.spawn = { c: 17, r: 16 };
    this.initTrench();
  }
  initTrench(keepPlankton = false) {
    this.revealed = Array.from({ length: ROWS }, () => Array(COLS).fill(false));
    this.lit = Array.from({ length: ROWS }, () => Array(COLS).fill(0));
    if (!keepPlankton) {
      this.plankton = new Set();
      for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
        if (this.open(c, r, true) && !this.den.has(`${c},${r}`) && !(r === 12 && (c === 0 || c === 35))) this.plankton.add(`${c},${r}`);
      }
    }
    const p = tileCenter(this.spawn.c, this.spawn.r);
    this.player = { ...p, dir: 'left', desired: 'left', speed: 128, g: 0, hold: 0, sonarCd: 0, inkCd: 0 };
    this.predators = [
      this.pred('lantern', 16, 8, 0),
      this.pred('gloam', 17, 8, 5),
      this.pred('flare', 18, 8, 10),
    ];
    this.drifters = [];
    this.inks = [];
    this.pulses = [];
    this.alerts = [];
    this.flares = [];
    this.drifterTimer = 10;
    this.countdown = 2.2;
    this.state = 'countdown';
    this.revealLight();
  }
  pred(kind, c, r, release) {
    const p = tileCenter(c, r);
    return { kind, ...p, dir: 'up', desired: 'up', mode: 'den', release, speed: 64, fix: null, linger: 0, mark: 0, alert: 0, pingTimer: kind === 'gloam' ? 2 : 0, flareTimer: 3.5, flareState: 0, search: 0, lastPing: -10, cornerSlow: 0 };
  }
  startDive(proof = false) {
    this.audio.init();
    this.resetRun();
    if (proof) {
      this.state = 'playing';
      for (let i = 0; i < 28; i++) this.update(1 / 30);
      this.emitSonar();
      this.predators[1].x = this.player.x - 128; this.predators[1].y = this.player.y; this.predators[1].mode = 'chase'; this.predators[1].mark = 2;
      this.predators[2].x = this.player.x + 176; this.predators[2].y = this.player.y - 96; this.predators[2].mode = 'wander'; this.predators[2].flareState = 0.9;
    }
  }
  open(c, r, predator = false) {
    if (r < 0 || r >= ROWS) return false;
    if (c < 0 || c >= COLS) return r === 12;
    if (!predator && this.den.has(`${c},${r}`)) return false;
    return this.maze[r][c] === 0;
  }
  neigh(c, r, predator = true) {
    const out = [];
    for (const [name, d] of Object.entries(DIRS)) {
      let nc = c + d.x, nr = r + d.y;
      if (nr === 12 && nc < 0) nc = COLS - 1;
      if (nr === 12 && nc >= COLS) nc = 0;
      if (this.open(nc, nr, predator)) out.push({ name, c: nc, r: nr });
    }
    return out;
  }
  tileKey(e) { const t = toTile(e); return `${t.c},${t.r}`; }
  canMoveFrom(e, dir, predator = false) {
    const t = toTile(e), d = DIRS[dir];
    return this.open(t.c + d.x, t.r + d.y, predator);
  }
  wrap(e) {
    if (e.y > OY + 12 * T && e.y < OY + 13 * T) {
      if (e.x < OX - 16) e.x = OX + COLS * T + 16;
      if (e.x > OX + COLS * T + 16) e.x = OX - 16;
    }
  }
  lineClear(a, b) {
    const steps = Math.ceil(dist(a, b) / 8);
    for (let i = 1; i < steps; i++) {
      const x = a.x + (b.x - a.x) * i / steps, y = a.y + (b.y - a.y) * i / steps;
      const t = toTile({ x, y });
      if (this.maze[t.r]?.[t.c] === 1) return false;
    }
    return true;
  }
  blockedByInk(pred) {
    return this.inks.some((ink) => ink.life > 0 && (dist(ink, pred) < 80 || this.segmentCircle(pred, this.player, ink, 80)));
  }
  segmentCircle(a, b, c, r) {
    const abx = b.x - a.x, aby = b.y - a.y;
    const t = clamp(((c.x - a.x) * abx + (c.y - a.y) * aby) / (abx * abx + aby * aby), 0, 1);
    return Math.hypot(a.x + abx * t - c.x, a.y + aby * t - c.y) < r;
  }
  update(dt) {
    this.gameTime += dt;
    for (const a of this.alerts) a.life -= dt;
    this.alerts = this.alerts.filter((a) => a.life > 0);
    for (const p of this.pulses) p.t += dt;
    this.pulses = this.pulses.filter((p) => p.t < 1.8);
    for (const f of this.flares) f.t += dt;
    this.flares = this.flares.filter((f) => f.t < 1.9);
    for (const ink of this.inks) ink.life -= dt;
    this.inks = this.inks.filter((i) => i.life > 0);
    if (this.state === 'countdown') { this.countdown -= dt; this.revealLight(); if (this.countdown <= 0) this.state = 'playing'; return; }
    if (this.state !== 'playing') return;
    const pl = this.player;
    pl.sonarCd = Math.max(0, pl.sonarCd - dt); pl.inkCd = Math.max(0, pl.inkCd - dt);
    if (pl.hold > 0) pl.hold -= dt; else pl.g *= Math.pow(0.5, dt / 0.9);
    this.movePlayer(dt);
    this.eat();
    this.updateDrifters(dt);
    this.updatePredators(dt);
    this.updatePulses();
    this.revealLight();
    this.revealFlares();
    if (this.plankton.size === 0) {
      this.score += 500; this.depth++; this.audio.beep(170, 0.3, 'sawtooth', 0.06);
      this.state = 'cleared'; this.clearTimer = 2;
    }
  }
  movePlayer(dt) {
    const p = this.player;
    if (p.desired === OPP[p.dir]) p.dir = p.desired;
    if (atCenter(p)) {
      const tc = tileCenter(toTile(p).c, toTile(p).r); p.x = tc.x; p.y = tc.y;
      if (this.canMoveFrom(p, p.desired)) p.dir = p.desired;
      else if (!this.canMoveFrom(p, p.dir)) return;
    }
    const d = DIRS[p.dir]; p.x += d.x * p.speed * dt; p.y += d.y * p.speed * dt; this.wrap(p);
  }
  moveEntity(e, dt, speed, target = null) {
    if (target && atCenter(e)) {
      const t = toTile(e), next = this.pathNext(t, target, true);
      if (next) e.desired = next.name;
    }
    if (atCenter(e)) {
      const tc = tileCenter(toTile(e).c, toTile(e).r); e.x = tc.x; e.y = tc.y;
      const ns = this.neigh(toTile(e).c, toTile(e).r, true).filter((n) => n.name !== OPP[e.dir] || this.neigh(toTile(e).c, toTile(e).r, true).length === 1);
      if (!target || !this.canMoveFrom(e, e.desired, true)) e.desired = (ns[Math.floor(rand() * ns.length)] || ns[0])?.name || e.dir;
      if (this.canMoveFrom(e, e.desired, true)) {
        if (e.dir && e.desired !== e.dir && e.desired !== OPP[e.dir] && e.kind === 'gloam' && e.mode === 'chase') e.cornerSlow = 2;
        e.dir = e.desired;
      }
    }
    const d = DIRS[e.dir]; e.x += d.x * speed * dt; e.y += d.y * speed * dt; this.wrap(e);
  }
  pathNext(start, goal, predator) {
    const q = [start], seen = new Set([`${start.c},${start.r}`]), prev = new Map();
    while (q.length) {
      const n = q.shift();
      if (n.c === goal.c && n.r === goal.r) break;
      for (const nb of this.neigh(n.c, n.r, predator)) {
        const k = `${nb.c},${nb.r}`;
        if (!seen.has(k)) { seen.add(k); prev.set(k, { from: n, name: nb.name }); q.push({ c: nb.c, r: nb.r }); }
      }
    }
    let k = `${goal.c},${goal.r}`, step = null;
    if (!prev.has(k)) return null;
    while (prev.has(k)) {
      const p = prev.get(k);
      step = { name: p.name, c: Number(k.split(',')[0]), r: Number(k.split(',')[1]) };
      if (p.from.c === start.c && p.from.r === start.r) return step;
      k = `${p.from.c},${p.from.r}`;
    }
    return step;
  }
  updatePredators(dt) {
    const mult = Math.min(1.4, 1 + 0.08 * (this.depth - 1));
    for (const pr of this.predators) {
      pr.release -= dt; pr.mark = Math.max(0, pr.mark - dt); pr.alert = Math.max(0, pr.alert - dt); pr.cornerSlow = Math.max(0, pr.cornerSlow - dt);
      if (pr.mode === 'den' && pr.release <= 0) pr.mode = 'wander';
      if (pr.mode === 'den') continue;
      const pt = toTile(this.player), blinded = (pr.kind !== 'gloam') && this.blockedByInk(pr);
      if (pr.kind === 'lantern' || pr.kind === 'flare') {
        const range = 128 + 192 * this.player.g;
        if (!blinded && dist(pr, this.player) < range && this.lineClear(pr, this.player)) {
          if (pr.kind === 'flare' && pr.mode !== 'chase') this.alert(pr, C.orange);
          pr.mode = 'chase'; pr.fix = pt; pr.linger = 2;
        } else if (blinded) { pr.mode = 'wander'; pr.fix = null; pr.flareTimer = 7; }
        else if (pr.mode === 'chase') { pr.linger -= dt; if (pr.linger <= 0) { pr.mode = 'wander'; pr.fix = null; if (pr.kind === 'flare') pr.flareTimer = 7; } }
      }
      if (pr.kind === 'gloam') this.updateGloam(pr, dt);
      if (pr.kind === 'flare' && pr.mode !== 'chase') this.updateFlare(pr, dt);
      const target = pr.mode === 'chase' && pr.fix ? pr.fix : null;
      let speed = 116 * mult;
      if (pr.kind === 'lantern' && pr.mode !== 'chase') speed = 64;
      if (pr.kind === 'gloam' && pr.mode === 'chase') speed = (pr.cornerSlow > 0 ? 115 + (2 - pr.cornerSlow) / 2 * 19 : 134) * mult;
      this.moveEntity(pr, dt, speed, target);
      if (dist(pr, this.player) < 22) this.caught();
    }
  }
  updateGloam(pr, dt) {
    const pt = toTile(this.player);
    const hearing = dist(pr, this.player) < 64;
    if (hearing) { this.acquireGloam(pr, pt); return; }
    pr.pingTimer -= dt;
    if (pr.mode === 'chase' && pr.fix && toTile(pr).c === pr.fix.c && toTile(pr).r === pr.fix.r) {
      pr.mode = 'search'; pr.search = 1.2;
    }
    if (pr.mode === 'search') {
      pr.search -= dt;
      if (pr.search <= 0 && this.gameTime - pr.lastPing > 3) { this.enemyPing(pr, 'lost'); pr.search = 5; }
      else if (pr.search < -4) { pr.mode = 'wander'; pr.fix = null; }
    }
    if (pr.mode === 'wander' && pr.pingTimer <= 0 && this.gameTime - pr.lastPing > 3) this.enemyPing(pr, 'normal');
  }
  acquireGloam(pr, tile) {
    if (pr.mode !== 'chase' || !pr.fix || pr.fix.c !== tile.c || pr.fix.r !== tile.r) this.alert(pr, C.violet);
    pr.mode = 'chase'; pr.fix = tile;
  }
  enemyPing(pr, type) {
    pr.lastPing = this.gameTime; pr.pingTimer = 4;
    this.pulses.push(this.makePulse(toTile(pr), type === 'lost' ? '#ff9d4d' : C.violet, 10, false, pr));
    this.audio.beep(type === 'lost' ? 220 : 330, 0.12, 'triangle', 0.04);
  }
  updateFlare(pr, dt) {
    pr.flareTimer -= dt;
    if (pr.flareTimer <= 0 && pr.flareState <= 0) { pr.flareState = 1.9; this.flares.push({ source: pr, t: 0 }); this.audio.beep(95, 0.35, 'sawtooth', 0.05); }
    if (pr.flareState > 0) {
      pr.flareState -= dt;
      if (pr.flareState < 1.35 && pr.flareState > 0.35 && dist(pr, this.player) < 192 && !this.blockedByInk(pr)) {
        this.alert(pr, C.orange); pr.mode = 'chase'; pr.fix = toTile(this.player); pr.linger = 2; pr.flareState = 0; pr.flareTimer = 7;
      }
      if (pr.flareState <= 0) pr.flareTimer = 7;
    }
  }
  updateDrifters(dt) {
    this.drifterTimer -= dt;
    if (this.drifterTimer <= 0 && this.drifters.length < 2) {
      const p = tileCenter(this.gate.c, this.gate.r);
      this.drifters.push({ ...p, dir: 'up', desired: 'left' });
      this.drifterTimer = 25;
    }
    for (const d of this.drifters) this.moveEntity(d, dt, 64, null);
  }
  eat() {
    const k = this.tileKey(this.player);
    if (this.plankton.delete(k)) { this.score += 10; this.player.g = clamp(this.player.g + 0.34, 0, 1); this.player.hold = 1; this.audio.beep(740, 0.045, 'sine', 0.035); }
    this.drifters = this.drifters.filter((d) => {
      if (dist(d, this.player) < 22) { this.score += 200; this.audio.beep(520, 0.13, 'triangle', 0.05); return false; }
      return true;
    });
  }
  caught() {
    this.audio.beep(80, 0.4, 'sawtooth', 0.08);
    this.lives--;
    if (this.mode === 'hunt') { this.player.x = tileCenter(2, 1).x; this.player.y = tileCenter(2, 1).y; return; }
    if (this.lives <= 0) this.state = 'gameover';
    else this.initTrench(true);
  }
  alert(pr, color) {
    if (pr.alert <= 0.05) { pr.alert = 0.5; this.alerts.push({ x: pr.x, y: pr.y, color, life: 0.5 }); this.audio.beep(120, 0.1, 'square', 0.04); }
  }
  emitSonar() {
    if (this.player.sonarCd > 0) return;
    this.player.sonarCd = 1.5;
    const range = Math.max(5, 9 - (this.depth - 1));
    this.pulses.push(this.makePulse(toTile(this.player), C.sonar, range, true, null));
    this.audio.beep(450, 0.16, 'triangle', 0.045);
  }
  makePulse(origin, color, range, friendly, source) {
    const cells = [{ c: origin.c, r: origin.r, d: 0, from: null }];
    const q = [cells[0]], seen = new Set([`${origin.c},${origin.r}`]);
    while (q.length) {
      const n = q.shift();
      if (n.d >= range) continue;
      for (const nb of this.neigh(n.c, n.r, true)) {
        const k = `${nb.c},${nb.r}`;
        if (!seen.has(k)) { seen.add(k); const cell = { c: nb.c, r: nb.r, d: n.d + 1, from: nb.name }; cells.push(cell); q.push(cell); }
      }
    }
    return { origin, color, range, friendly, source, cells, t: 0, hit: new Set() };
  }
  updatePulses() {
    for (const pulse of this.pulses) {
      const front = pulse.t * 13;
      for (const cell of pulse.cells) if (cell.d <= front && !pulse.hit.has(`${cell.c},${cell.r}`)) {
        pulse.hit.add(`${cell.c},${cell.r}`);
        if (pulse.friendly) {
          this.revealAround(cell.c, cell.r);
          for (const pr of this.predators) {
            const pt = toTile(pr);
            if (pt.c === cell.c && pt.r === cell.r && pr.kind !== 'lantern') { pr.mark = 1.5; if (pr.kind === 'gloam') this.acquireGloam(pr, toTile(this.player)); }
          }
        } else {
          const pt = toTile(this.player);
          if (pt.c === cell.c && pt.r === cell.r && pulse.source) this.acquireGloam(pulse.source, pt);
        }
      }
    }
  }
  revealAround(c, r) {
    if (c >= 0 && c < COLS && r >= 0 && r < ROWS) this.revealed[r][c] = true;
    for (const nb of this.neigh(c, r, true)) this.revealed[nb.r][nb.c] = true;
    for (const d of Object.values(DIRS)) {
      const nc = c + d.x, nr = r + d.y;
      if (nc >= 0 && nc < COLS && nr >= 0 && nr < ROWS && this.maze[nr][nc] === 1) this.revealed[nr][nc] = true;
    }
  }
  revealLight() {
    this.lit = Array.from({ length: ROWS }, () => Array(COLS).fill(0));
    const V = 96 + 64 * this.player.g;
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      const p = tileCenter(c, r);
      if (dist(p, this.player) < V && this.lineClear(this.player, p)) { this.lit[r][c] = 1; this.revealAround(c, r); }
    }
  }
  revealFlares() {
    for (const f of this.flares) if (f.t > 0.45 && f.t < 1.55) {
      for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) if (dist(tileCenter(c, r), f.source) < 192) {
        this.lit[r][c] = 1; this.revealed[r][c] = true;
      }
    }
  }
  draw() {
    ctx.clearRect(0, 0, W, H); ctx.fillStyle = C.fog; ctx.fillRect(0, 0, W, H);
    if (this.state === 'title') return this.drawTitle();
    if (this.state === 'how') return this.drawHow();
    this.drawGame();
    if (this.state === 'countdown') this.centerText(`DIVE ${Math.max(1, Math.ceil(this.countdown))}`, 60, C.text);
    if (this.state === 'paused') this.drawPause();
    if (this.state === 'cleared') { this.clearTimer -= 1 / 60; this.centerText(`DEPTH ${this.depth - 1} CLEARED`, 48, C.text); if (this.clearTimer <= 0) this.initTrench(false); }
    if (this.state === 'gameover') this.drawGameOver();
  }
  drawTitle() {
    this.drawBackdrop();
    ctx.fillStyle = C.text; ctx.textAlign = 'center'; ctx.font = '92px ui-monospace, Menlo, Consolas, monospace'; ctx.fillText('FATHOM', W / 2, 220);
    ctx.fillStyle = C.sonar; ctx.font = '24px ui-monospace, Menlo, Consolas, monospace'; ctx.fillText('HUNT IN THE DARK', W / 2, 270);
    ['DIVE', 'HOW TO PLAY'].forEach((m, i) => {
      ctx.fillStyle = this.menu === i ? C.player : C.text; ctx.font = '34px ui-monospace, Menlo, Consolas, monospace'; ctx.fillText(m, W / 2, 380 + i * 56);
    });
    ctx.fillStyle = C.muted; ctx.font = '18px ui-monospace, Menlo, Consolas, monospace'; ctx.fillText('ARROWS/WASD MOVE  SPACE SONAR  SHIFT INK  M MUTE', W / 2, 610);
  }
  drawHow() {
    this.drawBackdrop();
    ctx.textAlign = 'left'; ctx.fillStyle = C.text; ctx.font = '44px ui-monospace, Menlo, Consolas, monospace'; ctx.fillText('HOW TO PLAY', 210, 150);
    ctx.font = '22px ui-monospace, Menlo, Consolas, monospace'; ctx.fillStyle = C.text;
    [
      'Graze plankton to score and kindle your light.',
      'Your glow reveals straight lines; sonar bends through corridors.',
      'Lanternjaw follows light and masquerades as an amber drifter.',
      'Gloamfin hears sonar and close movement. It is faster on straights.',
      'Flarefish lights a moving disc. Leave the bloom or drop ink.',
      'Ink blinds Lanternjaw and Flarefish. It does not fool Gloamfin.',
      '',
      'ENTER/SPACE begins. ESC returns.'
    ].forEach((s, i) => { ctx.fillStyle = i === 7 ? C.player : C.text; ctx.fillText(s, 210, 220 + i * 36); });
  }
  drawBackdrop() {
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) if ((r + c) % 4 === 0) {
      ctx.globalAlpha = 0.12; this.drawTile(c, r, this.maze[r][c] ? this.wallFrame(c, r) : 16); ctx.globalAlpha = 1;
    }
  }
  drawGame() {
    this.drawHud();
    ctx.save();
    ctx.beginPath(); ctx.rect(OX, OY, COLS * T, ROWS * T); ctx.clip();
    this.drawMaze();
    this.drawInk();
    this.drawEntities();
    this.drawEffects();
    this.drawVisionMask();
    this.drawSonar();
    this.drawAlerts();
    ctx.restore();
  }
  drawHud() {
    ctx.fillStyle = C.fog; ctx.fillRect(0, 0, W, 80); ctx.fillRect(0, 656, W, 64);
    ctx.textAlign = 'left'; ctx.fillStyle = C.text; ctx.font = '48px ui-monospace, Menlo, Consolas, monospace'; ctx.fillText(String(this.score).padStart(6, '0'), 64, 54);
    ctx.textAlign = 'right'; ctx.fillStyle = C.muted; ctx.font = '20px ui-monospace, Menlo, Consolas, monospace'; ctx.fillText('KINDLE', 1216, 34);
    for (let i = 0; i < this.lives; i++) ctx.drawImage(img.player[6], 72 + i * 34, 672, 24, 24);
    this.gauge(448, 676, 150, 'SONAR', 1 - this.player.sonarCd / 1.5, C.sonar);
    this.gauge(650, 676, 150, 'INK', 1 - this.player.inkCd / 8, C.player);
    ctx.textAlign = 'right'; ctx.fillStyle = C.text; ctx.font = '24px ui-monospace, Menlo, Consolas, monospace'; ctx.fillText(`DEPTH ${this.depth}`, 1216, 694);
  }
  gauge(x, y, w, label, fill, color) {
    ctx.strokeStyle = C.rim; ctx.strokeRect(x, y, w, 12); ctx.fillStyle = color; ctx.fillRect(x + 2, y + 2, (w - 4) * clamp(fill, 0, 1), 8);
    ctx.fillStyle = C.muted; ctx.textAlign = 'center'; ctx.font = '14px ui-monospace, Menlo, Consolas, monospace'; ctx.fillText(label, x + w / 2, y + 32);
  }
  drawMaze() {
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      const insideVision = dist(tileCenter(c, r), this.player) < 192 + 128 * this.player.g;
      if (!insideVision || !this.revealed[r][c]) { this.drawTile(c, r, 17); continue; }
      ctx.globalAlpha = this.lit[r][c] ? 1 : 0.32;
      this.drawTile(c, r, c === this.gate.c && r === this.gate.r ? 18 : (this.maze[r][c] ? this.wallFrame(c, r) : 16));
      if (this.plankton.has(`${c},${r}`)) this.dot(OX + c * T + 16, OY + r * T + 16, 3, C.plankton, this.lit[r][c] ? 0.9 : 0.35);
      ctx.globalAlpha = 1;
    }
  }
  drawTile(c, r, frame) { ctx.drawImage(img.tile[frame], OX + c * T, OY + r * T, T, T); }
  wallFrame(c, r) {
    let m = 0; if (this.maze[r - 1]?.[c]) m |= 1; if (this.maze[r]?.[c + 1]) m |= 2; if (this.maze[r + 1]?.[c]) m |= 4; if (this.maze[r]?.[c - 1]) m |= 8; return m;
  }
  drawEntities() {
    const frame2 = Math.floor(this.gameTime * 8) % 2;
    for (const d of this.drifters) this.drawAmber(d, true);
    for (const pr of this.predators) {
      if (pr.mode === 'den') continue;
      if (pr.kind === 'lantern') this.drawAmber(pr, false);
      const t = toTile(pr), lit = this.lit[t.r]?.[t.c] || pr.mark > 0 || pr.alert > 0 || this.inFlare(pr);
      if (!lit && pr.kind !== 'lantern') continue;
      let frames = img[pr.kind === 'lantern' ? 'lantern' : pr.kind === 'gloam' ? 'gloam' : 'flarefish'];
      let idx = DIRS[pr.dir]?.f || 0;
      if (pr.kind === 'lantern' && pr.mode !== 'chase') idx = 8 + Math.floor(this.gameTime * 8) % 8; else idx += frame2;
      ctx.globalAlpha = lit ? 1 : 0.35; ctx.drawImage(frames[idx], pr.x - 16, pr.y - 16, 32, 32); ctx.globalAlpha = 1;
    }
    const pf = DIRS[this.player.dir].f + (this.keys.size ? frame2 : 0);
    this.glow(this.player.x, this.player.y, 60 + this.player.g * 40, C.player, 0.18);
    ctx.drawImage(img.player[pf], this.player.x - 16, this.player.y - 16, 32, 32);
  }
  drawAmber(e, drifter) {
    const inCircle = dist(e, this.player) < 192 + 128 * this.player.g;
    if (!inCircle) return;
    this.glow(e.x, e.y, 34, C.amber, 0.4); this.dot(e.x, e.y, 4, C.amber, 1);
    const t = toTile(e);
    if ((this.lit[t.r]?.[t.c] || this.inFlare(e)) && drifter) ctx.drawImage(img.lantern[8 + Math.floor(this.gameTime * 8) % 8], e.x - 16, e.y - 16, 32, 32);
  }
  inFlare(e) { return this.flares.some((f) => f.t > 0.45 && f.t < 1.55 && dist(e, f.source) < 192); }
  drawInk() { for (const ink of this.inks) { ctx.globalAlpha = clamp(ink.life / 3, 0, 0.8); this.glow(ink.x, ink.y, 85, C.ink, 0.7); ctx.globalAlpha = 1; } }
  drawEffects() {
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    for (const f of this.flares) {
      const frame = f.t < 0.5 ? Math.floor(f.t / 0.5 * 3) : f.t < 1.5 ? 3 + Math.floor((f.t - 0.5) * 3) : 6 + Math.floor((f.t - 1.5) / 0.4 * 2);
      const s = 384; ctx.drawImage(img.flare[clamp(frame, 0, 7)], f.source.x - s / 2, f.source.y - s / 2, s, s);
    }
    ctx.restore();
  }
  drawVisionMask() {
    const R = 192 + 128 * this.player.g;
    ctx.save(); ctx.globalCompositeOperation = 'destination-over'; this.glow(this.player.x, this.player.y, R, C.player, 0.08); ctx.restore();
    ctx.save(); ctx.fillStyle = C.fog; ctx.beginPath(); ctx.rect(OX, OY, COLS * T, ROWS * T); ctx.arc(this.player.x, this.player.y, R, 0, Math.PI * 2, true); ctx.fill('evenodd'); ctx.restore();
  }
  drawSonar() {
    ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.lineWidth = 3;
    for (const p of this.pulses) {
      const front = p.t * 13;
      for (const cell of p.cells) {
        const age = front - cell.d;
        if (age < 0 || age > 1.8) continue;
        const a = 1 - age / 1.8, pos = tileCenter(cell.c, cell.r);
        ctx.strokeStyle = p.color; ctx.globalAlpha = a * 0.9;
        ctx.beginPath();
        if (!cell.from) ctx.arc(pos.x, pos.y, 10 + age * 7, 0, Math.PI * 2);
        else {
          const d = DIRS[cell.from], ang = Math.atan2(d.y, d.x);
          ctx.arc(pos.x, pos.y, 12, ang - 1.15, ang + 1.15);
        }
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1; ctx.restore();
  }
  drawAlerts() {
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    for (const a of this.alerts) { const k = a.life / 0.5; ctx.strokeStyle = a.color; ctx.globalAlpha = k; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(a.x, a.y, 20 + (1 - k) * 60, 0, Math.PI * 2); ctx.stroke(); }
    ctx.restore(); ctx.globalAlpha = 1;
  }
  dot(x, y, r, color, a) { this.glow(x, y, r * 5, color, 0.18 * a); ctx.globalAlpha = a; ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1; }
  glow(x, y, r, color, alpha) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, color); g.addColorStop(1, 'rgba(3,6,12,0)');
    ctx.globalAlpha = alpha; ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;
  }
  centerText(text, size, color) { ctx.textAlign = 'center'; ctx.fillStyle = color; ctx.font = `${size}px ui-monospace, Menlo, Consolas, monospace`; ctx.fillText(text, W / 2, H / 2); }
  drawPause() {
    ctx.fillStyle = 'rgba(3,6,12,.72)'; ctx.fillRect(0, 0, W, H); this.centerText('PAUSED', 52, C.text);
    ['RESUME', 'RESTART', 'QUIT TO MENU'].forEach((m, i) => { ctx.fillStyle = this.pauseMenu === i ? C.player : C.text; ctx.font = '28px ui-monospace, Menlo, Consolas, monospace'; ctx.fillText(m, W / 2, 410 + i * 42); });
  }
  drawGameOver() {
    ctx.fillStyle = 'rgba(3,6,12,.86)'; ctx.fillRect(0, 0, W, H);
    this.centerText('GAME OVER', 64, C.orange);
    ctx.font = '28px ui-monospace, Menlo, Consolas, monospace'; ctx.fillStyle = C.text; ctx.fillText(`FINAL SCORE ${this.score}`, W / 2, 410); ctx.fillText(`DEPTH REACHED ${this.depth}`, W / 2, 450);
    ['PLAY AGAIN', 'MENU'].forEach((m, i) => { ctx.fillStyle = this.overMenu === i ? C.player : C.text; ctx.fillText(m, W / 2, 515 + i * 42); });
  }
}

const game = new Game();
let last = performance.now(), acc = 0, step = 1 / 120;
function loop(now) {
  acc += Math.min(0.05, (now - last) / 1000); last = now;
  while (acc >= step) { game.update(step); acc -= step; }
  game.draw(); requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

addEventListener('keydown', (e) => {
  if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight',' ','Shift','Enter','Escape'].includes(e.key)) e.preventDefault();
  game.audio.init();
  const dir = KEYS[e.key];
  if (dir) {
    if (game.state === 'title') game.menu = (game.menu + (dir === 'down' ? 1 : dir === 'up' ? -1 : 0) + 2) % 2;
    else if (game.state === 'paused') game.pauseMenu = (game.pauseMenu + (dir === 'down' ? 1 : dir === 'up' ? -1 : 0) + 3) % 3;
    else if (game.state === 'gameover') game.overMenu = (game.overMenu + (dir === 'down' ? 1 : dir === 'up' ? -1 : 0) + 2) % 2;
    else game.player.desired = dir;
    game.keys.add(e.key);
  }
  if (e.key === 'm' || e.key === 'M') game.audio.muted = !game.audio.muted;
  if (e.key === ' ' || e.key === 'Enter') {
    if (game.state === 'title') game.menu === 0 ? game.startDive() : game.state = 'how';
    else if (game.state === 'how') game.startDive();
    else if (game.state === 'paused') { if (game.pauseMenu === 0) game.state = 'playing'; if (game.pauseMenu === 1) game.startDive(); if (game.pauseMenu === 2) game.state = 'title'; }
    else if (game.state === 'gameover') game.overMenu === 0 ? game.startDive() : game.state = 'title';
    else if (game.state === 'playing' && e.key === ' ') game.emitSonar();
  }
  if (e.key === 'Shift' && game.state === 'playing' && game.player.inkCd <= 0) { game.player.inkCd = 8; game.inks.push({ x: game.player.x, y: game.player.y, life: 3 }); game.audio.beep(150, 0.12, 'sine', 0.04); }
  if ((e.key === 'Escape' || e.key === 'p' || e.key === 'P') && (game.state === 'playing' || game.state === 'countdown')) game.state = 'paused';
  else if (e.key === 'Escape' && game.state === 'how') game.state = 'title';
});
addEventListener('keyup', (e) => game.keys.delete(e.key));

window.__fathom = game;
