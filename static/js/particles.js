// A particle field that shows the air. What you see is driven by real values:
//   density/size/opacity <- AQI band (more, larger, murkier particles as air gets worse)
//   drift speed          <- measured wind (still air = particles hang and jitter)
//   colour               <- the NAQI band colour, muddied toward smog-grey as it worsens
//   scan mode            <- while a new location loads, particles orbit the AQI ring
// It pauses when off-screen or in a background tab, and draws one still frame for people who
// prefer reduced motion.
const PALETTE = [[45, 190, 114], [140, 198, 63], [242, 197, 0], [242, 140, 27], [209, 47, 38], [142, 27, 46]];
const SMOG = [96, 84, 76];
const mix = (a, b, k) => a.map((v, i) => Math.round(v + (b[i] - v) * k));
const lerp = (a, b, k) => a + (b - a) * k;
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

export class AirParticles {
  constructor(canvas, hero, ring) {
    this.canvas = canvas; this.ctx = canvas.getContext("2d");
    this.hero = hero; this.ring = ring;
    this.parts = []; this.blobs = [];
    this.w = 0; this.h = 0; this.dpr = 1;
    this.t = 0; this.last = 0; this.raf = 0;
    this.scan = 0; this.scanTarget = 0;
    this.pointer = { x: -999, y: -999 };
    this.visible = true;
    this.reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.target = { count: 70, size: 1.2, alpha: 0.3, speed: 14, jitter: 4, color: PALETTE[1], blobs: 0, blobAlpha: 0 };
    this.size = 1.2; this.alpha = 0.3; this.speed = 14; this.rgb = PALETTE[1].join(",");

    this.resize();
    new ResizeObserver(() => this.resize()).observe(hero);
    new IntersectionObserver((e) => { this.visible = e[0].isIntersecting; this.kick(); }).observe(hero);
    document.addEventListener("visibilitychange", () => this.kick());
    hero.addEventListener("pointermove", (e) => {
      const r = hero.getBoundingClientRect();
      this.pointer.x = e.clientX - r.left; this.pointer.y = e.clientY - r.top;
    });
    hero.addEventListener("pointerleave", () => { this.pointer.x = this.pointer.y = -999; });
    window.matchMedia("(prefers-reduced-motion: reduce)").addEventListener?.("change", (e) => { this.reduce = e.matches; this.kick(); });
  }

  resize() {
    const r = this.hero.getBoundingClientRect();
    this.w = Math.max(r.width, 1); this.h = Math.max(r.height, 1);
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (this.reduce || !this.raf) this.draw();
  }

  /** Feed it the real air: { aqi, level, pm25, wind (km/h) } */
  setAir({ aqi, level, wind }) {
    const dens = clamp(aqi, 0, 500) / 500;
    const area = clamp((this.w * this.h) / (1366 * 560), 0.45, 1.15);
    const dark = document.documentElement.dataset.theme === "dark";
    const base = mix(PALETTE[level], SMOG, 0.08 + level * 0.1);
    const w = Number.isFinite(wind) ? wind : 8;
    this.target = {
      count: Math.round((34 + Math.pow(dens, 0.7) * 470) * area),
      size: 0.8 + level * 0.42,
      alpha: (dark ? 0.26 : 0.2) + level * 0.075,
      speed: 6 + Math.min(w, 30) * 1.8,
      jitter: w < 6 ? 16 : 5,                     // still air: particles hang and shiver
      color: dark ? mix(base, [255, 255, 255], 0.18) : base,
      blobs: level >= 2 ? (level - 1) * 3 : 0,
      blobAlpha: 0.035 + level * 0.016,
    };
    if (this.reduce) { this.reseedStatic(); this.draw(); } else this.kick();
  }

  setScanning(on) {
    this.scanTarget = on ? 1 : 0;
    if (!on && !this.reduce) {                    // arrival burst: particles fly outward from the ring
      const { cx, cy } = this.center();
      for (const p of this.parts) {
        const dx = p.x - cx, dy = p.y - cy, d = Math.hypot(dx, dy) || 1;
        const k = 140 + Math.random() * 220;
        p.vx += (dx / d) * k; p.vy += (dy / d) * k;
      }
    }
    this.kick();
  }

  center() {
    const hr = this.hero.getBoundingClientRect(), rr = this.ring.getBoundingClientRect();
    return { cx: rr.left - hr.left + rr.width / 2, cy: rr.top - hr.top + rr.height / 2 };
  }

  spawn(full) {
    return {
      x: Math.random() * this.w, y: Math.random() * this.h, vx: 0, vy: 0,
      r: 0.6 + Math.random() * 0.9, z: 0.4 + Math.random() * 0.6, ph: Math.random() * 6.28,
      orbit: 90 + Math.random() * 230, f: full ? 1 : 0, dying: false,
    };
  }

  reseedStatic() {
    this.parts = Array.from({ length: Math.min(this.target.count, 360) }, () => this.spawn(true));
    this.blobs = Array.from({ length: this.target.blobs }, () => this.blob());
    this.size = this.target.size; this.alpha = this.target.alpha; this.rgb = this.target.color.join(",");
  }

  blob() {
    return { x: Math.random() * this.w, y: Math.random() * this.h, r: 70 + Math.random() * 120,
             ph: Math.random() * 6.28, f: 0, dying: false };
  }

  kick() {
    if (this.reduce || !this.visible || document.hidden) { cancelAnimationFrame(this.raf); this.raf = 0; return; }
    if (!this.raf) { this.last = performance.now(); this.raf = requestAnimationFrame((n) => this.frame(n)); }
  }

  frame(now) {
    this.raf = 0;
    const dt = Math.min((now - this.last) / 1000, 0.05); this.last = now; this.t += dt;
    this.step(dt); this.draw();
    this.kick();
  }

  step(dt) {
    const T = this.target, k = Math.min(1, dt * 1.6);
    this.size = lerp(this.size, T.size, k); this.alpha = lerp(this.alpha, T.alpha, k);
    this.speed = lerp(this.speed, T.speed, k);
    this.scan = lerp(this.scan, this.scanTarget, Math.min(1, dt * 2.4));
    const rgb = this.rgb.split(",").map(Number).map((v, i) => Math.round(lerp(v, T.color[i], k)));
    this.rgb = rgb.join(",");

    // grow/shrink the population smoothly instead of popping
    const alive = this.parts.filter((p) => !p.dying).length;
    const rate = 6;
    if (alive < T.count) for (let i = 0; i < Math.min(rate, T.count - alive); i++) this.parts.push(this.spawn(false));
    else if (alive > T.count) {
      let n = Math.min(rate, alive - T.count);
      for (const p of this.parts) { if (n <= 0) break; if (!p.dying) { p.dying = true; n--; } }
    }
    const balive = this.blobs.filter((b) => !b.dying).length;
    if (balive < T.blobs) this.blobs.push(this.blob());
    else if (balive > T.blobs) { const b = this.blobs.find((x) => !x.dying); if (b) b.dying = true; }

    const { cx, cy } = this.scan > 0.01 ? this.center() : { cx: 0, cy: 0 };
    const t = this.t, sp = this.speed;
    for (const p of this.parts) {
      const n = Math.sin(p.x * 0.0045 + t * 0.25 + p.ph) + Math.cos(p.y * 0.006 - t * 0.19);
      const ang = n * 1.6;
      let tx = Math.cos(ang) * sp * p.z + (Math.random() - 0.5) * T.jitter;
      let ty = Math.sin(ang) * sp * p.z * 0.6 - 2 + (Math.random() - 0.5) * T.jitter;
      if (this.scan > 0.01) {                      // orbit the ring while data loads
        const dx = p.x - cx, dy = p.y - cy, d = Math.hypot(dx, dy) || 1;
        const vt = 150 * p.z, vr = (p.orbit - d) * 1.1;
        tx = lerp(tx, (-dy / d) * vt + (dx / d) * vr, this.scan);
        ty = lerp(ty, (dx / d) * vt + (dy / d) * vr, this.scan);
      }
      const px = p.x - this.pointer.x, py = p.y - this.pointer.y, pd = Math.hypot(px, py);
      if (pd < 110) { const f = (1 - pd / 110) * 520 * dt; p.vx += (px / (pd || 1)) * f; p.vy += (py / (pd || 1)) * f; }
      const a = Math.min(1, dt * 2.2);
      p.vx += (tx - p.vx) * a; p.vy += (ty - p.vy) * a;
      p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.x < -10) p.x = this.w + 10; else if (p.x > this.w + 10) p.x = -10;
      if (p.y < -10) p.y = this.h + 10; else if (p.y > this.h + 10) p.y = -10;
      p.f = p.dying ? p.f - dt * 1.2 : Math.min(1, p.f + dt * 1.2);
    }
    this.parts = this.parts.filter((p) => p.f > 0 || !p.dying);
    for (const b of this.blobs) {
      b.x += Math.cos(t * 0.05 + b.ph) * 6 * dt; b.y += Math.sin(t * 0.04 + b.ph) * 4 * dt;
      b.f = b.dying ? b.f - dt * 0.5 : Math.min(1, b.f + dt * 0.5);
    }
    this.blobs = this.blobs.filter((b) => b.f > 0 || !b.dying);
  }

  draw() {
    const { ctx } = this;
    ctx.clearRect(0, 0, this.w, this.h);
    for (const b of this.blobs) {
      const g = ctx.createRadialGradient(b.x, b.y, 0, b.x, b.y, b.r);
      const a = this.target.blobAlpha * b.f;
      g.addColorStop(0, `rgba(${this.rgb},${a})`); g.addColorStop(1, `rgba(${this.rgb},0)`);
      ctx.fillStyle = g; ctx.fillRect(b.x - b.r, b.y - b.r, b.r * 2, b.r * 2);
    }
    ctx.fillStyle = `rgb(${this.rgb})`;
    for (const p of this.parts) {
      ctx.globalAlpha = clamp(p.f, 0, 1) * this.alpha * (0.45 + p.z * 0.55);
      const r = p.r * this.size * p.z;
      if (r < 1.3) ctx.fillRect(p.x, p.y, r * 1.6, r * 1.6);
      else { ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 6.2832); ctx.fill(); }
    }
    ctx.globalAlpha = 1;
  }
}
