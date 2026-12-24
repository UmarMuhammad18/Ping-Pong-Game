(() => {
  const WORLD_W = 960;
  const WORLD_H = 540;
  const FIXED_DT = 1 / 60;
  const MAX_FRAME_DT = 0.1;
  const PADDLE_INSET = 83;
  const BLADE_W = 56;
  const BLADE_STEPS = 48;
  // Local x runs from the hitting tip toward the handle. One rim for art and physics.
  const BLADE_RIM = Array.from({ length: BLADE_STEPS }, (_, i) => {
    const a = i * 2 * Math.PI / BLADE_STEPS;
    return { x: (1 + Math.cos(a)) * BLADE_W / 2, y: Math.sin(a) / 2 };
  });
  const PADDLE_COLORS = {
    player: { light: "#b9ecfa", dark: "#4586ac", seam: "#dcf7ff" },
    cpu: { light: "#ffd0a7", dark: "#bc6954", seam: "#ffe8cb" },
  };
  const BALL_R = 9;
  const PLAYER_SPEED = 720;
  const READY_TIME = 1.25;
  const INTRO_MS = 850;
  const LIVES = 5;
  const STORAGE_KEY = "simple-pong-v2";
  const POWER_DURATION = 7;
  const POWER_SPAWN_CHANCE = 0.16;
  const GAME_KEYS = new Set(["ArrowUp", "ArrowDown", "KeyW", "KeyS", "Space", "KeyR", "Escape", "KeyP"]);

  const LEVELS = [
    { name: "Beginner", ballSpeed: 320, cpuSpeed: 175, paddleHeight: 118, pointsToAdvance: 1, aiError: 0, aiDelay: 0.16 },
    { name: "Novice", ballSpeed: 350, cpuSpeed: 310, paddleHeight: 108, pointsToAdvance: 3, aiError: 40, aiDelay: 0.24 },
    { name: "Rookie", ballSpeed: 380, cpuSpeed: 340, paddleHeight: 98, pointsToAdvance: 3, aiError: 34, aiDelay: 0.21 },
    { name: "Amateur", ballSpeed: 410, cpuSpeed: 370, paddleHeight: 90, pointsToAdvance: 4, aiError: 28, aiDelay: 0.18 },
    { name: "Intermediate", ballSpeed: 440, cpuSpeed: 400, paddleHeight: 82, pointsToAdvance: 4, aiError: 22, aiDelay: 0.16 },
    { name: "Skilled", ballSpeed: 470, cpuSpeed: 430, paddleHeight: 76, pointsToAdvance: 4, aiError: 18, aiDelay: 0.14 },
    { name: "Advanced", ballSpeed: 500, cpuSpeed: 460, paddleHeight: 70, pointsToAdvance: 5, aiError: 14, aiDelay: 0.12 },
    { name: "Expert", ballSpeed: 535, cpuSpeed: 500, paddleHeight: 64, pointsToAdvance: 5, aiError: 10, aiDelay: 0.1 },
    { name: "Master", ballSpeed: 570, cpuSpeed: 540, paddleHeight: 58, pointsToAdvance: 5, aiError: 7, aiDelay: 0.08 },
    { name: "Legend", ballSpeed: 620, cpuSpeed: 590, paddleHeight: 52, pointsToAdvance: 6, aiError: 4, aiDelay: 0.06 },
  ];

  const POWER_LABEL = { wide: "WIDE", slow: "SLOW", multi: "MULTI", magnet: "MAGNET", burst: "BURST" };
  const POWER_TIP = {
    wide: "Your paddle is bigger", slow: "The ball moves slower", multi: "A second ball joined",
    magnet: "The ball bends toward your paddle", burst: "Your hits are stronger",
  };
  const POWER_MARK = { wide: "W", slow: "S", multi: "M", magnet: "G", burst: "B" };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rand = (a, b) => a + Math.random() * (b - a);

  const DEFAULT_SETTINGS = { master: 0.8, sfx: 0.9, music: 0.35, shake: true, spokenCommentary: false };

  function loadSave() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { highscore: 0, bestLevel: 1, settings: { ...DEFAULT_SETTINGS } };
      const p = JSON.parse(raw);
      return {
        highscore: p.highscore || 0,
        bestLevel: p.bestLevel || 1,
        settings: { ...DEFAULT_SETTINGS, ...(p.settings || {}) },
      };
    } catch {
      return { highscore: 0, bestLevel: 1, settings: { ...DEFAULT_SETTINGS } };
    }
  }

  function writeSave(save) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(save)); } catch { /* ignore */ }
  }

  const audio = (() => {
    let ctx = null, master = null, sfxBus = null, musicBus = null, musicTimer = null, musicStep = 0;
    const theme = [262, 330, 392, 523, 392, 330, 294, 349];
    function ensure() {
      if (ctx) return ctx;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC({ latencyHint: "interactive" });
      master = ctx.createGain();
      sfxBus = ctx.createGain();
      musicBus = ctx.createGain();
      sfxBus.connect(master);
      musicBus.connect(master);
      master.connect(ctx.destination);
      return ctx;
    }
    function ramp(g, value) {
      if (!ctx) return;
      g.gain.setTargetAtTime(value * value, ctx.currentTime, 0.04);
    }
    function apply(s) {
      if (!master) return;
      ramp(master, s.master); ramp(sfxBus, s.sfx); ramp(musicBus, s.music);
    }
    function beep(freq, dur, type, gain, pan = 0, bus = sfxBus) {
      if (!ctx || !bus) return;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      const p = ctx.createStereoPanner();
      osc.type = type;
      osc.frequency.value = freq;
      p.pan.value = pan;
      const now = ctx.currentTime;
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(gain, now + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(g); g.connect(p); p.connect(bus);
      osc.start(now);
      osc.stop(now + dur + 0.02);
      osc.onended = () => { osc.disconnect(); g.disconnect(); p.disconnect(); };
    }
    return {
      unlock(s) {
        const c = ensure();
        if (c?.state === "suspended") void c.resume();
        apply(s);
      },
      apply,
      sfxHit(n, pan) { const f = 220 + n * 280 + (Math.random() * 30 - 15); beep(f, 0.09, "square", 0.12, pan); beep(f * 0.5, 0.12, "triangle", 0.08, pan); },
      sfxWall() { beep(140 + Math.random() * 20, 0.07, "sine", 0.08); },
      sfxScore(ok) { if (ok) { beep(523, 0.12, "triangle", 0.14); beep(784, 0.18, "sine", 0.1); } else { beep(196, 0.18, "sawtooth", 0.1); beep(130, 0.22, "sine", 0.08); } },
      sfxLevel() { beep(392, 0.12, "triangle", 0.12); setTimeout(() => beep(523, 0.12, "triangle", 0.12), 90); setTimeout(() => beep(659, 0.2, "triangle", 0.14), 180); },
      sfxPower() { beep(880, 0.1, "square", 0.1); beep(1320, 0.16, "sine", 0.08); },
      sfxUi() { beep(640, 0.06, "triangle", 0.07); },
      sfxOver(win) {
        const notes = win ? [523, 659, 784, 1046] : [330, 247, 196, 130];
        notes.forEach((f, i) => setTimeout(() => beep(f, 0.2, win ? "triangle" : "sine", 0.11), i * 110));
      },
      startMusic() {
        this.stopMusic();
        if (!ctx) return;
        const tick = () => {
          if (!ctx || !musicBus) return;
          const f = theme[musicStep % theme.length];
          musicStep += 1;
          beep(f, 0.22, "sine", 0.045, 0, musicBus);
          beep(f / 2, 0.28, "triangle", 0.03, 0, musicBus);
          musicTimer = window.setTimeout(tick, 420);
        };
        tick();
      },
      stopMusic() { if (musicTimer != null) { clearTimeout(musicTimer); musicTimer = null; } },
    };
  })();

  const speech = (() => {
    const engine = window.speechSynthesis;
    let lastSpoken = -Infinity;
    const voice = () => engine?.getVoices().find((v) => v.localService && /^en[-_]/i.test(v.lang));
    return {
      available: () => Boolean(voice() && window.SpeechSynthesisUtterance),
      cancel() { if (engine?.speaking || engine?.pending) engine.cancel(); },
      say(line, volume, important) {
        const speaker = voice();
        const now = performance.now();
        if (!speaker || !window.SpeechSynthesisUtterance || volume <= 0 || (!important && (engine.speaking || now - lastSpoken < 2500))) return;
        this.cancel();
        const clip = new SpeechSynthesisUtterance(line);
        clip.voice = speaker;
        clip.volume = volume;
        clip.rate = 1.05;
        engine.speak(clip);
        lastSpoken = now;
      },
    };
  })();

  class Input {
    constructor() {
      this.keys = new Set();
      this.pointerY = null;
      this.holdDir = 0;
      this.pausePressed = false;
      this.restartPressed = false;
      this.mode = "menu";
      this.canvas = null;
      this.surface = null;
      this.pointerId = null;
      this.onKeyDown = (e) => {
        if (!GAME_KEYS.has(e.code) || e.altKey || e.ctrlKey || e.metaKey) return;
        const courtFocused = e.target === this.canvas;
        if (this.mode === "playing" || this.mode === "levelup") {
          if (!courtFocused) return;
        } else if (this.mode === "paused") {
          if (!(["Escape", "KeyP", "KeyR"].includes(e.code) || (courtFocused && e.code === "Space"))) return;
        } else if (this.mode !== "gameover" || e.code !== "KeyR") return;
        e.preventDefault();
        if (e.code === "Space" || e.code === "Escape" || e.code === "KeyP") {
          if (!e.repeat) this.pausePressed = true;
        } else if (e.code === "KeyR") {
          if (!e.repeat) this.restartPressed = true;
        } else this.keys.add(e.code);
      };
      this.onKeyUp = (e) => this.keys.delete(e.code);
      this.onBlur = () => this.reset();
      this.onPointerDown = (e) => {
        if (this.mode !== "playing" || this.pointerId != null) return;
        this.focus();
        this.pointerId = e.pointerId;
        this.surface?.setPointerCapture?.(e.pointerId);
        this.samplePointer(e);
        e.preventDefault();
      };
      this.onPointerMove = (e) => {
        if (this.mode !== "playing" || (this.pointerId != null && e.pointerId !== this.pointerId)) return;
        if (e.pointerType === "mouse") { this.samplePointer(e); return; }
        if (this.pointerId != null || e.buttons) this.samplePointer(e);
      };
      this.onPointerUp = (e) => {
        if (this.pointerId != null && e.pointerId !== this.pointerId) return;
        this.pointerId = null;
        if (e.pointerType !== "mouse") this.pointerY = null;
      };
      this.onPointerLeave = (e) => {
        if (e.pointerType === "mouse" && this.pointerId == null) this.pointerY = null;
      };
    }
    attach(canvas, surface) {
      this.canvas = canvas;
      this.surface = surface;
      canvas.tabIndex = 0;
      const opts = { capture: true };
      window.addEventListener("keydown", this.onKeyDown, opts);
      window.addEventListener("keyup", this.onKeyUp, opts);
      window.addEventListener("blur", this.onBlur);
      surface.addEventListener("pointerdown", this.onPointerDown);
      surface.addEventListener("pointermove", this.onPointerMove);
      surface.addEventListener("pointerup", this.onPointerUp);
      surface.addEventListener("pointercancel", this.onPointerUp);
      surface.addEventListener("pointerleave", this.onPointerLeave);
    }
    reset() {
      if (this.pointerId != null && this.surface?.hasPointerCapture(this.pointerId)) this.surface.releasePointerCapture(this.pointerId);
      this.pointerId = null;
      this.pointerY = null;
      this.keys.clear();
      this.holdDir = 0;
      this.pausePressed = this.restartPressed = false;
    }
    focus() { this.canvas?.focus({ preventScroll: true }); }
    samplePointer(e) {
      const rect = this.canvas.getBoundingClientRect();
      if (rect.height <= 0) return;
      this.pointerY = clamp((e.clientY - rect.top) / rect.height, 0, 1);
    }
    sample() {
      let moveY = this.holdDir;
      if (this.keys.has("ArrowUp") || this.keys.has("KeyW")) moveY -= 1;
      if (this.keys.has("ArrowDown") || this.keys.has("KeyS")) moveY += 1;
      try {
        for (const pad of navigator.getGamepads?.() ?? []) {
          if (!pad) continue;
          const axis = pad.axes[1] ?? 0;
          if (Math.abs(axis) > 0.18) moveY += axis;
          if (pad.buttons[12]?.pressed) moveY -= 1;
          if (pad.buttons[13]?.pressed) moveY += 1;
        }
      } catch { /* ignore */ }
      moveY = clamp(moveY, -1, 1);
      const { pausePressed, restartPressed } = this;
      this.pausePressed = this.restartPressed = false;
      return { moveY, pointerY: moveY === 0 ? this.pointerY : null, pausePressed, restartPressed };
    }
  }

  class Juice {
    constructor() {
      this.pool = Array.from({ length: 220 }, () => ({ x: 0, y: 0, vx: 0, vy: 0, life: 0, max: 1, r: 2, color: "#fff", alive: false }));
      this.floaters = [];
      this.trauma = 0;
      this.hitstop = 0;
      this.paddleFlashL = 0;
      this.paddleFlashR = 0;
      this.reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      this.shakeEnabled = true;
    }
    addTrauma(v) { if (this.shakeEnabled && !this.reduced) this.trauma = Math.min(1, this.trauma + v); }
    burst(x, y, color, n = 16, speed = 220) {
      const count = this.reduced ? Math.ceil(n * 0.35) : n;
      for (let i = 0; i < count; i++) {
        const p = this.pool.find((q) => !q.alive);
        if (!p) break;
        const a = Math.random() * Math.PI * 2;
        const s = speed * (0.4 + Math.random() * 0.8);
        Object.assign(p, { x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 0.25 + Math.random() * 0.45, r: 1.5 + Math.random() * 2.5, color, alive: true });
        p.max = p.life;
      }
    }
    pop(x, y, text, color) { this.floaters.push({ x, y, text, color, life: 0.85, max: 0.85 }); }
    step(dt) {
      this.trauma = Math.max(0, this.trauma - dt * 1.8);
      this.hitstop = Math.max(0, this.hitstop - dt);
      this.paddleFlashL *= Math.exp(-14 * dt);
      this.paddleFlashR *= Math.exp(-14 * dt);
      for (const p of this.pool) {
        if (!p.alive) continue;
        p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 80 * dt;
        if (p.life <= 0) p.alive = false;
      }
      this.floaters = this.floaters.filter((f) => { f.life -= dt; f.y -= 46 * dt; return f.life > 0; });
    }
    shakeOffset(t) {
      const s = this.trauma * this.trauma;
      if (s <= 0.001) return { x: 0, y: 0 };
      return { x: (Math.sin(t * 47.1) * 11 + Math.sin(t * 23.7) * 5) * s, y: (Math.cos(t * 41.3) * 9 + Math.sin(t * 17.2) * 4) * s };
    }
  }

  class Game {
    constructor(canvas, surface) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d");
      this.input = new Input();
      this.juice = new Juice();
      const save = loadSave();
      this.highscore = save.highscore;
      this.bestLevel = save.bestLevel;
      this.settings = save.settings;
      this.juice.shakeEnabled = this.settings.shake;
      this.mode = "menu";
      this.resumeMode = "playing";
      this.settingsOpen = false;
      this.readyT = 0;
      this.won = false;
      this.level = 1;
      this.playerScore = 0;
      this.cpuScore = 0;
      this.lives = LIVES;
      this.progress = 0;
      this.rally = 0;
      this.longestRally = 0;
      this.left = { front: PADDLE_INSET, side: -1, y: WORLD_H / 2 - 55, h: 110, vy: 0 };
      this.right = { front: WORLD_W - PADDLE_INSET, side: 1, y: WORLD_H / 2 - 55, h: 110, vy: 0 };
      this.balls = [];
      this.power = null;
      this.activePower = null;
      this.powerLeft = 0;
      this.aiTarget = WORLD_H / 2;
      this.aiDelay = 0;
      this.acc = 0;
      this.last = 0;
      this.time = 0;
      this.transitionT = 0;
      this.running = false;
      this.onHud = () => {};
      this.call = { tag: "Pre-match", line: "Welcome courtside. One point gets you past Beginner." };
      this.input.attach(canvas, surface);
      this.resize();
      document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") this.persist(); });
    }
    persist() { writeSave({ highscore: this.highscore, bestLevel: this.bestLevel, settings: this.settings }); }
    comment(tag, line, important = false) {
      this.call = { tag, line };
      if (this.settings.spokenCommentary && !this.settingsOpen) speech.say(line, this.settings.master, important);
    }
    setSettings(partial) {
      this.settings = { ...this.settings, ...partial };
      this.juice.shakeEnabled = this.settings.shake;
      audio.apply(this.settings);
      this.persist();
      this.onHud();
    }
    hud() {
      const lv = LEVELS[this.level - 1];
      return {
        mode: this.mode, playerScore: this.playerScore, cpuScore: this.cpuScore, lives: this.lives,
        level: this.level, levelName: lv.name, progress: this.progress, progressMax: lv.pointsToAdvance,
        highscore: this.highscore, rally: this.rally, powerUp: this.activePower, powerLeft: this.powerLeft,
        call: this.call, ready: this.readyT > 0, won: this.won, settings: this.settings, longestRally: this.longestRally, bestLevel: this.bestLevel,
      };
    }
    resize() {
      const { width, height } = this.canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.round(width * dpr));
      const h = Math.max(1, Math.round(height * dpr));
      if (this.canvas.width !== w) this.canvas.width = w;
      if (this.canvas.height !== h) this.canvas.height = h;
      this.displayScale = width / WORLD_W;
    }
    startLoop() {
      if (this.running) return;
      this.running = true;
      this.last = performance.now();
      const loop = (t) => {
        if (!this.running) return;
        let dt = Math.min((t - this.last) / 1000, MAX_FRAME_DT);
        this.last = t;
        this.acc += dt;
        if (this.mode !== "paused" && !this.settingsOpen) this.time += dt;
        const inp = this.input.sample();
        this.handleMeta(inp);
        while (this.acc >= FIXED_DT) { this.update(FIXED_DT, inp); this.acc -= FIXED_DT; }
        if (this.mode !== "menu") this.draw();
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    }
    handleMeta(inp) {
      if (this.settingsOpen) return;
      if ((this.mode === "playing" || this.mode === "levelup") && inp.pausePressed) this.pause();
      else if (this.mode === "paused" && inp.pausePressed) this.resume();
      else if ((this.mode === "paused" || this.mode === "gameover") && inp.restartPressed) this.beginRun();
    }
    beginRun() {
      audio.unlock(this.settings);
      audio.startMusic();
      this.won = false;
      this.level = 1;
      this.playerScore = 0;
      this.cpuScore = 0;
      this.lives = LIVES;
      this.lastLifeSaveCalled = false;
      this.progress = 0;
      this.rally = 0;
      this.longestRally = 0;
      this.activePower = null;
      this.powerLeft = 0;
      this.power = null;
      this.juice = new Juice();
      this.juice.shakeEnabled = this.settings.shake;
      this.applyLevel();
      this.left.y = (WORLD_H - this.left.h) / 2;
      this.right.y = (WORLD_H - this.right.h) / 2;
      this.input.reset();
      this.serve(false, READY_TIME);
      this.comment("Opening serve", "Here comes the first serve. Catch it with the edge of your paddle to aim.", true);
      this.mode = "playing";
      this.onHud();
      this.input.focus();
    }
    goHome() {
      this.input.reset();
      audio.stopMusic();
      speech.cancel();
      this.persist();
      this.mode = "menu";
      this.onHud();
    }
    pause() {
      if (this.mode !== "playing" && this.mode !== "levelup") return;
      this.resumeMode = this.mode;
      this.mode = "paused";
      this.input.reset();
      audio.stopMusic();
      speech.cancel();
      this.onHud();
    }
    resume() {
      if (this.settingsOpen || this.mode !== "paused") return;
      this.mode = this.resumeMode;
      this.input.reset();
      audio.startMusic();
      this.onHud();
      this.input.focus();
    }
    applyLevel() {
      const lv = LEVELS[this.level - 1];
      this.left.h = lv.paddleHeight;
      this.right.h = lv.paddleHeight;
      this.left.y = clamp(this.left.y, 0, WORLD_H - this.left.h);
      this.right.y = clamp(this.right.y, 0, WORLD_H - this.right.h);
      this.progress = 0;
      this.aiDelay = 0;
      this.aiTarget = WORLD_H / 2;
    }
    serve(towardRight, delay = 0) {
      this.readyT = delay;
      const lv = LEVELS[this.level - 1];
      const angle = rand(-0.55, 0.55);
      const speed = lv.ballSpeed * (this.activePower === "slow" ? 0.62 : 1);
      this.balls = [{ x: WORLD_W / 2, y: WORLD_H / 2, r: BALL_R, speed, dx: Math.cos(angle) * speed * (towardRight ? 1 : -1), dy: Math.sin(angle) * speed, trail: [] }];
    }
    grantPower(kind) {
      this.activePower = kind;
      this.powerLeft = POWER_DURATION;
      audio.sfxPower();
      this.juice.pop(WORLD_W / 2, 90, POWER_LABEL[kind], "#38bdf8");
      this.comment("Power-up", `${POWER_LABEL[kind]} is in play. ${POWER_TIP[kind]}.`, true);
      if (kind === "wide") this.left.h = Math.min(LEVELS[this.level - 1].paddleHeight * 1.55, 170);
      if (kind === "multi" && this.balls[0]) {
        const b = this.balls[0];
        this.balls.push({ ...b, trail: [], dy: -b.dy || rand(-180, 180), dx: b.dx * 0.92 });
      }
      this.onHud();
    }
    clearPower() {
      this.activePower = null;
      this.powerLeft = 0;
      this.left.h = LEVELS[this.level - 1].paddleHeight;
      this.left.y = clamp(this.left.y, 0, WORLD_H - this.left.h);
      this.onHud();
    }
    update(dt, inp) {
      if (this.settingsOpen || this.mode === "paused") return;
      this.juice.step(dt);
      if (this.mode === "levelup") {
        this.transitionT -= dt;
        if (this.transitionT <= 0) { this.mode = "playing"; this.serve(Math.random() > 0.5, 0.8); this.onHud(); }
        return;
      }
      if (this.mode !== "playing" || this.juice.hitstop > 0) return;
      const prevY = this.left.y;
      if (inp.moveY !== 0) this.left.y += inp.moveY * PLAYER_SPEED * dt;
      else if (inp.pointerY != null) {
        const target = inp.pointerY * WORLD_H - this.left.h / 2;
        this.left.y += (target - this.left.y) * (1 - Math.exp(-22 * dt));
      }
      this.left.y = clamp(this.left.y, 0, WORLD_H - this.left.h);
      this.left.vy = (this.left.y - prevY) / dt;
      if (this.readyT > 0) {
        this.readyT = Math.max(0, this.readyT - dt);
        if (this.readyT === 0) this.onHud();
        return;
      }
      this.updateAi(dt);
      if (this.activePower) {
        this.powerLeft -= dt;
        if (this.powerLeft <= 0) this.clearPower();
      }
      if (this.power) { this.power.life -= dt; if (this.power.life <= 0) this.power = null; }
      for (const b of [...this.balls]) this.stepBall(b, dt);
      if (this.mode === "playing" && this.balls.length === 0) this.serve(true);
    }
    updateAi(dt) {
      const lv = LEVELS[this.level - 1];
      const approaching = this.balls.find((b) => b.dx > 0);
      this.aiDelay -= dt;
      if (this.aiDelay <= 0) {
        this.aiDelay = lv.aiDelay * (0.7 + Math.random() * 0.6);
        if (this.level === 1) {
          // Beginner reacts to the ball on its half instead of predicting the bounce.
          this.aiTarget = approaching?.x > WORLD_W * 0.54 ? approaching.y : WORLD_H / 2;
        } else if (approaching) {
          const t = (this.right.front - approaching.x) / Math.max(approaching.dx, 1);
          let pred = approaching.y + approaching.dy * t;
          const period = WORLD_H * 2;
          pred = ((pred % period) + period) % period;
          if (pred > WORLD_H) pred = period - pred;
          this.aiTarget = pred + (Math.random() * 2 - 1) * lv.aiError;
        } else this.aiTarget = WORLD_H / 2;
      }
      const center = this.right.y + this.right.h / 2;
      const diff = this.aiTarget - center;
      const prev = this.right.y;
      if (Math.abs(diff) > 6) this.right.y += Math.sign(diff) * lv.cpuSpeed * dt;
      else this.right.y += (WORLD_H / 2 - this.right.h / 2 - this.right.y) * 0.4 * dt;
      this.right.y = clamp(this.right.y, 0, WORLD_H - this.right.h);
      this.right.vy = (this.right.y - prev) / dt;
    }
    stepBall(b, dt) {
      if (this.activePower === "magnet" && b.dx < 0) b.dy += (this.left.y + this.left.h / 2 - b.y) * 1.6 * dt;
      b.x += b.dx * dt; b.y += b.dy * dt;
      b.trail.push({ x: b.x, y: b.y });
      if (b.trail.length > 8) b.trail.shift();
      if (b.y - b.r <= 0) { b.y = b.r; b.dy = Math.abs(b.dy); audio.sfxWall(); this.juice.burst(b.x, 4, "#c4c4cc", 8, 140); }
      else if (b.y + b.r >= WORLD_H) { b.y = WORLD_H - b.r; b.dy = -Math.abs(b.dy); audio.sfxWall(); this.juice.burst(b.x, WORLD_H - 4, "#c4c4cc", 8, 140); }
      if (b.dx < 0 && this.hitPaddle(b, this.left)) { this.bounce(b, this.left, 1); this.juice.paddleFlashL = 1; this.onRallyHit(b, -0.7); }
      else if (b.dx > 0 && this.hitPaddle(b, this.right)) { this.bounce(b, this.right, -1); this.juice.paddleFlashR = 1; this.onRallyHit(b, 0.7); }
      if (this.power && Math.hypot(b.x - this.power.x, b.y - this.power.y) < 22 + b.r) {
        const k = this.power.kind; this.power = null; this.grantPower(k);
      }
      if (b.x + b.r < 0) { this.removeBall(b); if (!this.balls.length) this.onCpuPoint(); }
      else if (b.x - b.r > WORLD_W) { this.removeBall(b); if (!this.balls.length) this.onPlayerPoint(); }
    }
    removeBall(b) { this.balls = this.balls.filter((x) => x !== b); }
    bladeOverlaps(x, y, r, h) {
      if (x < -r || x > BLADE_W + r || Math.abs(y) > h / 2 + r) return false;
      const rr = r * r;
      let inside = true;
      for (let i = 0; i < BLADE_STEPS; i++) {
        const a = BLADE_RIM[i], b = BLADE_RIM[(i + 1) % BLADE_STEPS];
        const dx = b.x - a.x, dy = (b.y - a.y) * h;
        const px = x - a.x, py = y - a.y * h;
        if (dx * py - dy * px < 0) inside = false;
        const t = clamp((px * dx + py * dy) / (dx * dx + dy * dy), 0, 1);
        if ((px - t * dx) ** 2 + (py - t * dy) ** 2 <= rr) return true;
      }
      return inside;
    }
    hitPaddle(b, p) {
      return this.bladeOverlaps((b.x - p.front) * p.side, b.y - p.y - p.h / 2, b.r, p.h);
    }
    bounce(b, p, dir) {
      // Release at this height's curved rim, not at the tip's collision plane.
      const y = b.y - p.y - p.h / 2;
      let outside = -b.r - 1, inside = (b.x - p.front) * p.side;
      for (let i = 0; i < 12; i++) {
        const mid = (outside + inside) / 2;
        if (this.bladeOverlaps(mid, y, b.r, p.h)) inside = mid;
        else outside = mid;
      }
      b.x = p.front + p.side * (outside - 0.15);
      const rel = (b.y - (p.y + p.h / 2)) / (p.h / 2);
      const spin = clamp(p.vy / 900, -0.35, 0.35);
      const ang = clamp(rel * 0.95 + spin, -1.05, 1.05) + rand(-0.05, 0.05);
      const lv = LEVELS[this.level - 1];
      const burst = this.activePower === "burst" ? 1.28 : 1;
      b.speed = Math.min(b.speed * 1.035, lv.ballSpeed * 1.65) * burst;
      if (this.activePower === "slow") b.speed = Math.min(b.speed, lv.ballSpeed * 0.7);
      b.dx = Math.cos(ang) * b.speed * dir;
      b.dy = Math.sin(ang) * b.speed;
      if (Math.abs(b.dx) < 80) b.dx = 80 * dir;
    }
    onRallyHit(b, pan) {
      this.rally += 1;
      this.longestRally = Math.max(this.longestRally, this.rally);
      if (this.lives === 1 && pan < 0 && !this.lastLifeSaveCalled) {
        this.lastLifeSaveCalled = true;
        this.comment("Last-life save", "What a save! Still in it on one life.", true);
      } else if (this.rally === 3 || this.rally === 6 || this.rally % 10 === 0) {
        this.comment("Rally watch", `${this.rally} returns and counting. Neither paddle is giving in.`);
      }
      const speedN = clamp(b.speed / 700, 0, 1);
      audio.sfxHit(speedN, pan);
      this.juice.addTrauma(0.12 + speedN * 0.12);
      this.juice.hitstop = this.juice.reduced ? 0 : 0.02;
      this.juice.burst(b.x, b.y, pan < 0 ? "#9fd8f6" : "#f6b38b", 10, 140 + speedN * 80);
      if (!this.power && !this.activePower && Math.random() < POWER_SPAWN_CHANCE) {
        const kinds = ["wide", "slow", "multi", "magnet", "burst"];
        this.power = { x: clamp(WORLD_W / 2 + rand(-40, 40), 180, WORLD_W - 180), y: clamp(b.y + rand(-60, 60), 40, WORLD_H - 40), kind: kinds[Math.floor(Math.random() * kinds.length)], life: 8 };
      }
      this.onHud();
    }
    bumpHigh() {
      if (this.playerScore > this.highscore) this.highscore = this.playerScore;
      if (this.level > this.bestLevel) this.bestLevel = this.level;
      this.persist();
    }
    onPlayerPoint() {
      this.playerScore += 1; this.progress += 1; this.rally = 0;
      audio.sfxScore(true);
      this.juice.addTrauma(0.4);
      this.juice.pop(WORLD_W * 0.35, WORLD_H / 2, "+1", "#9fd8f6");
      this.bumpHigh();
      const lv = LEVELS[this.level - 1];
      if (this.progress >= lv.pointsToAdvance) {
        if (this.level >= LEVELS.length) this.finish(true);
        else {
          this.level += 1; this.applyLevel(); this.bumpHigh(); this.mode = "levelup"; this.transitionT = 1.35;
          this.comment("Court cleared", `That does it! Next up: Court ${this.level}, ${LEVELS[this.level - 1].name}.`, true);
          audio.sfxLevel(); this.juice.addTrauma(0.55); this.juice.burst(WORLD_W / 2, WORLD_H / 2, "#9fd8f6", 24, 240);
        }
      } else {
        this.comment("Point to you", `${this.progress} of ${lv.pointsToAdvance} points needed on this court.`);
        this.serve(false);
      }
      this.onHud();
    }
    onCpuPoint() {
      this.cpuScore += 1; this.lives -= 1; this.rally = 0;
      audio.sfxScore(false);
      this.juice.addTrauma(0.5);
      this.juice.pop(WORLD_W * 0.65, WORLD_H / 2, "FAULT", "#f6b38b");
      if (this.lives <= 0) this.finish(false);
      else {
        if (this.lives === 1) this.comment("Last life", "One life left. Every return counts now.", true);
        else this.comment("Point to CPU", `The CPU takes that one. ${this.lives} lives left.`);
        this.serve(true);
      }
      this.onHud();
    }
    finish(won) {
      this.won = won; this.mode = "gameover";
      const best = this.playerScore > 0 && this.playerScore >= this.highscore;
      this.bumpHigh();
      this.comment("Full time", won ? "Legend goes down. That's all ten courts cleared!"
        : `That's the run. ${this.playerScore} ${this.playerScore === 1 ? "point" : "points"} and Court ${this.level}${best ? ", matching your best score or better" : ""}.`, true);
      audio.sfxOver(won); audio.stopMusic(); this.onHud();
    }
    draw() {
      const { ctx, canvas } = this;
      ctx.setTransform(canvas.width / WORLD_W, 0, 0, canvas.height / WORLD_H, 0, 0);
      ctx.clearRect(0, 0, WORLD_W, WORLD_H);
      const shake = this.juice.shakeOffset(this.time);
      ctx.translate(shake.x, shake.y);
      const g = ctx.createLinearGradient(0, 0, 0, WORLD_H);
      g.addColorStop(0, "#031323"); g.addColorStop(1, "#061827");
      ctx.fillStyle = g; ctx.fillRect(-20, -20, WORLD_W + 40, WORLD_H + 40);
      this.drawNet();
      this.drawPaddle(this.left, PADDLE_COLORS.player, this.juice.paddleFlashL);
      this.drawPaddle(this.right, PADDLE_COLORS.cpu, this.juice.paddleFlashR);
      const visualScale = Math.max(0.1, this.displayScale);
      if (this.power) {
        const r = Math.max(13, 7 / visualScale);
        ctx.fillStyle = "#38bdf8"; ctx.beginPath(); ctx.arc(this.power.x, this.power.y, r, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = "#031323"; ctx.font = `700 ${r * 1.25}px system-ui`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(POWER_MARK[this.power.kind], this.power.x, this.power.y + 0.5);
      }
      for (const b of this.balls) {
        b.trail.forEach((t, i) => {
          ctx.fillStyle = `rgba(231,246,255,${((i + 1) / b.trail.length) * 0.18})`;
          ctx.beginPath(); ctx.arc(t.x, t.y, b.r * 0.7, 0, Math.PI * 2); ctx.fill();
        });
        const halo = Math.max(b.r + 2, 5 / visualScale);
        const glow = ctx.createRadialGradient(b.x, b.y, b.r, b.x, b.y, halo);
        glow.addColorStop(0, "#94cce7c0"); glow.addColorStop(1, "#94cce700");
        ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(b.x, b.y, halo, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2); ctx.fill();
      }
      for (const p of this.juice.pool) {
        if (!p.alive) continue;
        ctx.globalAlpha = (p.life / p.max) * 0.85;
        ctx.fillStyle = p.color;
        ctx.fillRect(p.x - p.r * 0.5, p.y - p.r * 0.5, p.r, p.r);
        ctx.globalAlpha = 1;
      }
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      for (const f of this.juice.floaters) {
        ctx.globalAlpha = f.life / f.max; ctx.fillStyle = f.color;
        ctx.font = "600 18px Inter, system-ui, Arial"; ctx.fillText(f.text, f.x, f.y); ctx.globalAlpha = 1;
      }
      if (this.mode === "paused") { ctx.fillStyle = "rgba(11, 18, 32, 0.55)"; ctx.fillRect(0, 0, WORLD_W, WORLD_H); }
    }
    drawNet() {
      const { ctx } = this;
      const x = WORLD_W / 2;
      const top = 20, bottom = WORLD_H - top;
      const left = x - 10, right = x + 10;

      // A top-down view of the net and its shadow. The ball is drawn above it.
      ctx.fillStyle = "#020b13";
      ctx.fillRect(left + 6, top + 3, right - left + 4, bottom - top + 3);
      ctx.fillStyle = "#102735";
      ctx.fillRect(left, top, right - left, bottom - top);
      ctx.strokeStyle = "#304d60";
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      for (let y = top + 8; y < bottom; y += 9) {
        ctx.moveTo(left, y); ctx.lineTo(right, y);
      }
      ctx.moveTo(x - 3, top); ctx.lineTo(x - 3, bottom);
      ctx.moveTo(x + 4, top); ctx.lineTo(x + 4, bottom);
      ctx.stroke();

      // Pale binding on the top edge, darker binding below it, and end clamps.
      ctx.fillStyle = "#829eac";
      ctx.fillRect(left - 1, top, 4, bottom - top);
      ctx.fillStyle = "#426175";
      ctx.fillRect(right - 2, top, 3, bottom - top);
      for (const y of [top, bottom]) {
        ctx.fillStyle = "#040e18";
        ctx.beginPath(); ctx.roundRect(x - 16, y - 6, 35, 16, 4); ctx.fill();
        ctx.fillStyle = "#526f80";
        ctx.beginPath(); ctx.roundRect(x - 17, y - 7, 34, 13, 4); ctx.fill();
        ctx.fillStyle = "#aec3cb";
        ctx.beginPath(); ctx.arc(x - 8, y - 1, 3, 0, Math.PI * 2); ctx.fill();
      }
    }
    drawPaddle(p, color, flash) {
      const { ctx } = this;
      ctx.save();
      ctx.translate(p.front, p.y + p.h / 2);
      ctx.scale(p.side, 1);
      // The grip faces the baseline and sits underneath the playable blade.
      const grip = ctx.createLinearGradient(0, -10, 0, 10);
      grip.addColorStop(0, "#f2c899"); grip.addColorStop(0.45, "#c38b61"); grip.addColorStop(1, "#76503e");
      ctx.fillStyle = grip;
      ctx.beginPath();
      ctx.roundRect(43, -11, 35, 22, [3, 6, 6, 3]);
      ctx.fill();
      ctx.fillStyle = "#654940"; ctx.fillRect(58, -5, 16, 2.5);
      ctx.fillStyle = color.seam; ctx.fillRect(58, 1, 16, 2);

      const blade = (inset) => {
        ctx.beginPath();
        BLADE_RIM.forEach((point, i) => {
          const x = inset + point.x * (1 - 2 * inset / BLADE_W);
          const y = point.y * (p.h - 2 * inset);
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        });
        ctx.closePath();
      };
      ctx.fillStyle = "#f4cba5"; blade(0); ctx.fill();
      const rubber = ctx.createLinearGradient(3, -p.h / 2, BLADE_W, p.h / 2);
      rubber.addColorStop(0, color.light); rubber.addColorStop(1, color.dark);
      ctx.fillStyle = rubber; blade(2.5); ctx.fill();
      ctx.strokeStyle = color.seam;
      ctx.lineWidth = 1.8;
      ctx.globalAlpha = 0.62;
      ctx.beginPath();
      ctx.ellipse(BLADE_W / 2, 0, BLADE_W / 2 - 6.5, p.h / 2 - 6.5, 0, Math.PI * 0.73, Math.PI * 1.33);
      ctx.stroke();
      if (flash > 0.02) {
        ctx.globalAlpha = flash * 0.42;
        ctx.fillStyle = "#fff"; blade(0); ctx.fill();
      }
      ctx.restore();
    }
  }

  const byId = (id) => document.getElementById(id);
  const canvas = byId("game");
  const game = new Game(canvas, canvas);
  const overlay = byId("overlay");
  const panels = { pause: byId("pausePanel"), over: byId("overPanel") };
  const broadcast = byId("broadcast");
  const loadingScreen = byId("loadingScreen");
  const homeScreen = byId("homeScreen");
  const matchScreen = byId("pong");
  const playBtn = byId("playBtn");
  const homeSettingsBtn = byId("homeSettingsBtn");
  const pauseBtn = byId("pauseBtn");
  const controls = byId("paddle-controls");
  const settingsBtn = byId("settingsBtn");
  const settingsDialog = byId("settingsDialog");
  let lastMode = "menu";
  let introDone = false;

  function text(id, value) {
    const node = byId(id);
    value = String(value);
    if (node.textContent !== value) node.textContent = value;
  }

  function showPanel(name) {
    overlay.hidden = !name;
    canvas.tabIndex = name ? -1 : 0;
    for (const [key, panel] of Object.entries(panels)) panel.hidden = key !== name;
  }

  function renderHud() {
    const h = game.hud();
    game.input.mode = game.settingsOpen ? "settings" : h.mode;
    text("playerScore", h.playerScore);
    text("cpuScore", h.cpuScore);
    text("courtLabel", `${String(h.level).padStart(2, "0")} / ${LEVELS.length} · ${h.levelName}`);
    text("lives", `${h.lives} ${h.lives === 1 ? "life" : "lives"}`);
    text("target", `Target ${h.progress}/${h.progressMax}`);
    byId("progress").style.width = `${100 * h.progress / h.progressMax}%`;
    const atHome = h.mode === "menu";
    broadcast.hidden = !atHome;
    homeScreen.hidden = !atHome || !introDone;
    matchScreen.hidden = atHome;
    if (!atHome && lastMode === "menu") game.resize();
    text("homeBest", h.highscore);
    text("homeBestCourt", String(h.bestLevel).padStart(2, "0"));
    const inRun = ["playing", "levelup", "paused"].includes(h.mode);
    pauseBtn.hidden = !inRun;
    text("pauseBtn", h.mode === "paused" ? "Resume" : "Pause");
    // Keep the layout still on touch screens when the pause panel appears.
    controls.hidden = !inRun;
    controls.inert = h.mode !== "playing" || game.settingsOpen;
    text("commentaryTag", h.call.tag);
    text("commentaryLine", h.call.line);
    text("rallyNow", `Rally ${h.rally}`);
    text("rallyBest", `Best ${h.longestRally}`);
    const cue = h.mode === "levelup" ? `Court ${h.level} · ${h.levelName}`
      : h.mode === "playing" && h.ready ? "Get ready" : "";
    text("courtCue", cue);
    byId("courtCue").hidden = !cue;
    if (h.mode === "paused") {
      showPanel("pause");
      if (lastMode !== "paused" && !game.settingsOpen) byId("resumeBtn").focus({ preventScroll: true });
    } else if (h.mode === "gameover") {
      text("overTitle", h.won ? "You cleared Legend" : "Game over");
      text("overBody", `Score ${h.playerScore} · Best rally ${h.longestRally} · Court ${h.level}`);
      showPanel("over");
      if (lastMode !== "gameover") byId("againBtn").focus({ preventScroll: true });
    } else showPanel(null);
    lastMode = h.mode;
  }

  game.onHud = renderHud;
  text("homeCourtCount", LEVELS.length);
  text("homeLives", LIVES);
  renderHud();
  setTimeout(() => {
    introDone = true;
    loadingScreen.hidden = true;
    renderHud();
  }, matchMedia("(prefers-reduced-motion: reduce)").matches ? 200 : INTRO_MS);
  window.addEventListener("resize", () => game.resize());
  new ResizeObserver(() => game.resize()).observe(canvas);

  playBtn.onclick = () => {
    game.beginRun();
    game.startLoop();
  };
  function returnHome() {
    game.goHome();
    playBtn.focus({ preventScroll: true });
  }
  byId("pauseHomeBtn").onclick = returnHome;
  byId("overHomeBtn").onclick = returnHome;
  byId("resumeBtn").onclick = () => game.resume();
  byId("restartBtn").onclick = () => game.beginRun();
  byId("againBtn").onclick = () => game.beginRun();
  pauseBtn.onclick = () => { if (game.mode === "paused") game.resume(); else game.pause(); };
  function openSettings() {
    game.settingsOpen = true;
    game.pause();
    game.input.reset();
    const s = game.settings;
    byId("volMaster").value = s.master;
    byId("volSfx").value = s.sfx;
    byId("volMusic").value = s.music;
    byId("shake").checked = s.shake;
    const canSpeak = speech.available();
    byId("spokenCommentary").checked = s.spokenCommentary;
    byId("spokenCommentary").disabled = !canSpeak;
    byId("speechNote").hidden = canSpeak;
    renderHud();
    settingsDialog.showModal();
  }
  settingsBtn.onclick = homeSettingsBtn.onclick = openSettings;
  byId("closeSettings").onclick = () => settingsDialog.close();
  settingsDialog.addEventListener("close", () => {
    game.settingsOpen = false;
    renderHud();
    const restoreFocus = game.mode === "menu" ? homeSettingsBtn : game.mode === "paused" ? byId("resumeBtn") : settingsBtn;
    restoreFocus.focus({ preventScroll: true });
  });
  for (const id of ["volMaster", "volSfx", "volMusic"]) {
    document.getElementById(id).oninput = (e) => {
      const key = id === "volMaster" ? "master" : id === "volSfx" ? "sfx" : "music";
      game.setSettings({ [key]: Number(e.target.value) });
    };
  }
  byId("shake").onchange = (e) => game.setSettings({ shake: e.target.checked });
  byId("spokenCommentary").onchange = (e) => game.setSettings({ spokenCommentary: e.target.checked });

  function bindHold(btn, dir) {
    let heldPointer = null;
    const down = (e) => {
      if (game.mode !== "playing" || game.settingsOpen || heldPointer != null) return;
      e.preventDefault();
      btn.setPointerCapture(e.pointerId);
      heldPointer = e.pointerId;
      game.input.pointerY = null;
      game.input.holdDir = dir;
      game.input.focus();
    };
    const up = (e) => {
      if (heldPointer !== e.pointerId) return;
      heldPointer = null;
      if (game.input.holdDir === dir) game.input.holdDir = 0;
    };
    btn.addEventListener("pointerdown", down);
    btn.addEventListener("pointerup", up);
    btn.addEventListener("pointercancel", up);
    btn.addEventListener("lostpointercapture", up);
  }
  bindHold(document.getElementById("upBtn"), -1);
  bindHold(document.getElementById("downBtn"), 1);
})();
