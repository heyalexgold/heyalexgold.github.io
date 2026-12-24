// ---------- the garden: a pitcher and a plant box, bottom right of the "this website" page ----------
// Both are ordinary blocks (see the block engine in index.html): drag them, stretch the plant box by its
// corners, and turn the pitcher by the knob on top. Water, dirt and plants are drawn on a coarse pixel grid;
// the boxes and the pitcher's outline are plain straight lines, however they are turned.
(() => {
  const P = 3;                                   // one art pixel = 3 screen px
  const rgb = h => (0xff000000 | (parseInt(h.slice(5, 7), 16) << 16) | (parseInt(h.slice(3, 5), 16) << 8) | parseInt(h.slice(1, 3), 16)) >>> 0;
  const GREEN = rgb('#2f6e1e'), PETAL = rgb('#f5b81c'), SEEDS = rgb('#5a3413'), SEEDS2 = rgb('#7a4a1e'), BERRY = rgb('#e0281c'), BELL = rgb('#7d5fc4'), BELL2 = rgb('#a48be0');
  const WATER = '#2e75b6', DRY = rgb('#e2a74e'), WET = rgb('#643a1a');
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const { sin, cos, floor, round, hypot, abs, PI } = Math;
  const room = document.querySelector('.garden-room');          // on phones the garden lives inside this space
  const onPage = () => currentPage === 'website';

  // a small canvas addressed in art pixels
  class Raster {
    constructor(parent) {
      this.cv = document.createElement('canvas'); this.cv.className = 'px'; this.ctx = this.cv.getContext('2d');
      parent.appendChild(this.cv); this.w = this.h = 0;
    }
    size(w, h) {
      if (w === this.w && h === this.h) return;
      this.w = this.cv.width = w; this.h = this.cv.height = h;
      this.cv.style.width = w * P + 'px'; this.cv.style.height = h * P + 'px';
      this.img = this.ctx.createImageData(w, h); this.buf = new Uint32Array(this.img.data.buffer);
    }
    set(x, y, c) { x = floor(x); y = floor(y); if (x >= 0 && y >= 0 && x < this.w && y < this.h) this.buf[y * this.w + x] = c; }
    line(x0, y0, x1, y1, c) {
      x0 = floor(x0); y0 = floor(y0); x1 = floor(x1); y1 = floor(y1);
      const n = Math.max(abs(x1 - x0), abs(y1 - y0)) || 1;
      for (let i = 0; i <= n; i++) this.set(round(x0 + (x1 - x0) * i / n), round(y0 + (y1 - y0) * i / n), c);
    }
    flush() { this.ctx.putImageData(this.img, 0, 0); }
  }

  let touched = false;                           // once either block is moved, window resizes stop re-pinning them
  const text = Block.all.find(b => b.wraps);     // the page's text box, which stays put from then on too
  const touch = () => { touched = true; if (text) text.moved = true; };
  let ready = false;

  // ---------- the plant box ----------
  const SOIL = 11, COLS = 1000;                  // dirt depth (rows) and the widest box it can fill (columns)
  const wet = new Float32Array(COLS * SOIL);     // 0 = dry, 1 = soaked
  const DAMP = 0.12;                             // about how wet dirt must be to show dark
  const grain = Float32Array.from(wet, () => Math.random());   // no two bits of dirt take up water alike
  const dark = new Uint8Array(wet.length);       // what shows: 1 = wet dirt, which is also what feeds roots
  const SEG = 8;                                 // stem segments
  const plant = (kind, x, side, max, curve) => ({ kind, x, side, max, grow: 0, leaf: 0, leafV: 0,
    a: new Float32Array(SEG), v: new Float32Array(SEG),            // how far each segment has swung, and how fast
    rest: Array.from({ length: SEG }, (_, i) => curve(i)) });      // the shape the stem grows into
  const SPROUT = 7.5;                            // stem height of a seedling
  const lean = Math.random() * 6;
  const plants = [
    plant('bush', 19, 1, 31, i => 0.2 * sin(i * 1.3 + lean)),      // forks as it climbs, then sets berries
    plant('spire', 41, -1, 35, i => 0.07 * sin(i * 0.9 + 2)),      // leafy below, a spike of bells that opens from the bottom up
    plant('sunflower', 83, 1, 72, i => 0.05 * sin(i * 0.9)),       // twice the others: stretch the box up to see its flower; past the edge until the box is stretched
  ];
  // stems shoot up in spurts, and the leaves catch up in between
  const heightOf = p => SPROUT + (p.max - SPROUT) * (p.grow - sin(p.grow * 8 * PI) / (8 * PI) * 0.8);

  class PlantBox extends Block {
    constructor(...args) {
      super(...args);
      this.r = new Raster(this.content); this.live = true;
      this.vx = this.vy = 0; this.px = this.x; this.py = this.y + this.h;
      this.draw();
    }
    // plants and dirt hang off the box's bottom-left corner, so stretching it uncovers more ground to the right
    // and more height for the sunflower
    draw() {
      super.draw();
      if (this.live) { this.r.size(Math.ceil(this.w / P), Math.ceil(this.h / P)); this.paint(); wake(); }
    }
    overflowing() { return this.w < 60 || this.h < 81; }
    move(x, y) { touch(); super.move(...fence(this, x, y)); }
    resize(s, corner, dx, dy) {
      touch();
      if (MOBILE) { dx = clamp(dx, corner.includes('l') ? -s.x : -s.w, corner.includes('l') ? s.w : room.clientWidth - s.x - s.w); dy = clamp(dy, corner.includes('t') ? -s.y : -s.h, corner.includes('t') ? s.h : room.clientHeight - s.y - s.h); }
      super.resize(s, corner, dx, dy);
    }
    soilTop() { return this.y + this.h - SOIL * P; }

    paint() {
      const r = this.r, top = r.h - SOIL;
      r.buf.fill(0);
      for (const p of plants) if (p.x - 12 < r.w) this.paintPlant(p, top);
      for (let y = 0; y < SOIL; y++) for (let x = 0; x < r.w; x++) {
        r.set(x, top + y, dark[y * COLS + x] ? WET : DRY);
      }
      r.flush();
    }

    paintPlant(p, top) {
      const r = this.r, g = p.grow, L = heightOf(p), seg = L / SEG, shape = Math.min(1, g * 1.6);
      const ang = i => p.a[i] + p.rest[i] * shape, pts = [[p.x + 0.5, top - 0.5]];
      for (let i = 0; i < SEG; i++) { const [x, y] = pts[i]; pts.push([x + sin(ang(i)) * seg, y - cos(ang(i)) * seg]); }
      const at = d => { const k = clamp(d / seg, 0, SEG - 0.001), i = floor(k), f = k - i; return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f, ang(i)]; };
      for (let i = 0; i < SEG; i++) r.line(...pts[i], ...pts[i + 1], GREEN);

      // a leaf: out to one side, `lift` above level, `fat` pixels thick in the middle
      const leaf = ([x, y, a], side, len, lift, fat) => {
        const t = a + side * p.leaf, ux = side * cos(lift), uy = -sin(lift), dx = ux * cos(t) - uy * sin(t), dy = ux * sin(t) + uy * cos(t);
        const n = round(len), flat = abs(dx) >= abs(dy);
        for (let i = 0; i < n; i++) {
          const w = Math.max(1, round(fat * sin(PI * (i + 0.7) / (n + 0.4))));
          for (let j = 0; j < w; j++) { const o = j - (w - 1) / 2; r.set(x + dx * (i + 1) + (flat ? 0 : o), y + dy * (i + 1) + (flat ? o : 0), GREEN); }
        }
      };
      // new leaves start as a nub folded up against the stem, then lengthen and open out
      const unfold = (d, from = d) => clamp((L - from - 1.5) / 8, 0, 1);
      const crown = (len, lift) => { leaf(at(L), 1, len, lift, 2); leaf(at(L), -1, len, lift, 2); };   // the pair at the growing tip
      leaf(at(3.5), -p.side, 3 + 3 * shape, 0.5 - 0.35 * shape, 2);           // a seedling is a crown and one low leaf

      if (p.kind === 'bush') {
        [11, 15.5, 20, 24.5].forEach((d, k) => {
          const u = unfold(d); if (!u) return;
          const side = k % 2 ? -p.side : p.side, n = round(u * (10 - k * 1.3));
          let [x, y, a] = at(d); a += side * (1.25 + p.leaf);
          for (let i = 1; i <= n; i++) {                                      // a branch, bending up towards the light
            x += sin(a); y -= cos(a); a -= side * 0.09; r.set(x, y, GREEN);
            if (i % 4 === 3 && n - i > 1) { leaf([x, y, 0], side, Math.min(3, n - i), -0.7, 1); leaf([x, y, 0], side, Math.min(3, n - i), 1.3, 1); }
          }
          leaf([x, y, 0], side, 1 + 3 * u, 0.3, 2);
          const ripe = clamp((g - 0.78 - k * 0.045) / 0.05, 0, 1);            // berries, one branch at a time
          if (ripe) for (let i = 0; i < (ripe < 1 ? 1 : 4); i++) r.set(x + (i & 1), y + 1.5 + (i >> 1), BERRY);
        });
        leaf(at(7), p.side, unfold(7) * 5, 0.3, 2); crown(4 - shape, 0.7);
      } else if (p.kind === 'spire') {
        [7, 10.5, 14, 17.5].forEach((d, k) => { const u = unfold(d); if (u) leaf(at(d), k % 2 ? -p.side : p.side, 1 + u * (7 - k), 1.2 - 0.8 * u, 2); });
        for (let d = 20; d < L - 0.5; d += 2.5) {                             // bells, wide at the bottom of the spike
          const up = (d - 20) / (p.max - 20), open = g > 0.6 + 0.34 * up, [x, y] = at(d), w = open ? round(3.4 - 2.2 * up) : 1;
          for (const side of [-1, 1]) for (let i = 1; i <= w; i++) { r.set(x + side * i, y, open ? BELL : GREEN); if (open && i === w) r.set(x + side * i, y + 1, BELL2); }
        }
        if (g < 0.93) crown(4 - 2 * shape, 0.8 + 0.3 * shape); else { const [x, y] = at(L); r.set(x, y, BELL2); r.set(x, y - 1, BELL2); }
      } else {
        for (let k = 0, d = 11; d < p.max * 0.8; k++, d += 6) {              // broad leaves, one side then the other
          const u = unfold(d); if (u) leaf(at(d), k % 2 ? p.side : -p.side, 1 + u * (8.5 - k * 0.6), 1.1 - 0.95 * u, 1 + 2 * u);
        }
        leaf(at(7), p.side, unfold(7) * 6, 0.3, 2);
        if (g < 0.3) crown(4 - shape, 0.7);
        const bud = clamp((g - 0.3) / 0.35, 0, 1), open = clamp((g - 0.62) / 0.38, 0, 1);
        const [hx, hy, a] = at(L), R = 1 + 1.6 * bud + 4.2 * open;
        if (bud) for (let y = -9; y <= 9; y++) for (let x = -9; x <= 9; x++) {
          const d = hypot(x, y), turn = ((Math.atan2(y, x) - a) / (2 * PI) + 2) % 1 * 12, order = (floor(turn) * 5) % 12 / 12;
          const petal = clamp(open * 2.2 - order * 1.2, 0, 1);                // petals open one after another
          const disc = 1 + 1.6 * bud + 0.5 * open;
          if (d <= disc) r.set(hx + x, hy + y, open < 0.12 ? GREEN : (x + y) & 1 ? SEEDS : SEEDS2);
          else if (petal && d <= disc + (R - disc) * petal * (0.6 + 0.48 * sin(PI * (turn % 1)))) r.set(hx + x, hy + y, PETAL);
          else if (d <= disc + 0.8 && open < 0.9) r.set(hx + x, hy + y, GREEN);
        }
      }
    }
  }

  // stems are chains of stiff segments: firm at the root, whippier towards the tip, harder to bend the further they
  // go. Moving the box leaves them behind; they lean, come back, and settle within a couple of swings.
  const FIRM = { bush: 0.95, spire: 0.9, sunflower: 0.8 };                      // woody, or carrying a heavy head
  const taper = Array.from({ length: SEG }, (_, i) => 1.7 - 1.1 * i / (SEG - 1));
  function swing(dt, dvx, dvy) {
    let energy = 0;
    const bend = new Float32Array(SEG + 1);
    for (const p of plants) {
      const tall = clamp((heightOf(p) - 36) / 36, 0, 1);                       // the sunflower: slower still, and too heavy to throw far
      const w1 = 2 * PI * FIRM[p.kind] * (3.6 - 1.7 * clamp((heightOf(p) - SPROUT) / 28, 0, 1) - 0.5 * tall);   // taller = slower
      const K = (w1 * 2 * SEG / PI) ** 2, inner = 0.28 / w1;                     // the stem's own fibres soak up the wobble
      const n = Math.max(1, Math.ceil(dt * 1500)), h = dt / n;
      for (let i = 0; i < SEG; i++) p.v[i] -= clamp(dvx * 0.0088 * (1 - 0.35 * tall) * cos(p.a[i]) - dvy * 0.005 * sin(p.a[i]), -7, 7);
      p.leafV += clamp(dvy * 0.009, -8, 8);
      for (let s = 0; s < n; s++) {
        for (let i = 0; i < SEG; i++) {
          const d = p.a[i] - (i ? p.a[i - 1] : 0), dv = p.v[i] - (i ? p.v[i - 1] : 0);
          bend[i] = K * taper[i] * (d * (1 + Math.min(2, 40 * d * d)) + inner * dv);
        }
        for (let i = 0; i < SEG; i++) p.v[i] += (bend[i + 1] - bend[i] - (0.8 + 0.25 * abs(p.v[i])) * p.v[i]) * h;   // and the air drags on it
        for (let i = 0; i < SEG; i++) p.a[i] = clamp(p.a[i] + p.v[i] * h, -1.3, 1.3);
        p.leafV += (-900 * p.leaf - 16 * p.leafV) * h; p.leaf = clamp(p.leaf + p.leafV * h, -0.6, 0.6);
      }
      energy += abs(p.v[SEG - 1]) + abs(p.a[SEG - 1]) * 5 + abs(p.leafV) + abs(p.leaf) * 5;
    }
    return energy;
  }

  // water in the dirt: a damp patch that spreads unevenly, settles a touch, and slowly dries up
  const next = new Float32Array(wet.length);
  let soggy = 0;                                 // how much water the dirt holds
  function soak(dt) {
    const W = Math.min(COLS, box.r.w + 40);
    next.set(wet);
    const pass = (i, j, pull) => {               // wetter dirt lets water through faster, so the patch keeps a clean edge
      const m = wet[i], n = wet[j], q = ((m - n) * 7 * Math.max(m, n) * (0.15 + 0.85 * grain[j] * grain[i]) + pull * m * (1 - n)) * dt;
      next[i] -= q; next[j] += q;
    };
    for (let y = 0; y < SOIL; y++) for (let x = 0; x < W; x++) {
      const i = y * COLS + x;
      if (x < W - 1) pass(i, i + 1, 0);
      if (y < SOIL - 1) pass(i, i + COLS, 0.15);
    }
    soggy = 0;
    for (let y = 0; y < SOIL; y++) for (let x = 0; x < W; x++) {
      const i = y * COLS + x;
      wet[i] = clamp(next[i] - dt * (0.004 + 0.008 * grain[i]), 0, 1);
      // each bit of dirt changes colour in its own time, so a patch fills in, and dries out, in specks
      const damp = wet[i] > DAMP * (0.4 + 1.2 * grain[i]) ? 1 : 0;
      if (damp !== dark[i] && Math.random() < dt * (damp ? 0.4 + 3 * grain[i] ** 2 : 0.35)) dark[i] = damp;
      soggy += wet[i] + dark[i];
    }
    for (const p of plants) {                    // plants grow while there is dark dirt round their roots
      if (p.grow >= 1) continue;
      let n = 0;
      for (let y = 0; y < SOIL; y++) for (let x = p.x - 5; x <= p.x + 5; x++) n += dark[y * COLS + x];
      p.grow = Math.min(1, p.grow + dt / 24 * Math.min(1, n / (11 * SOIL) / 0.45));
    }
  }
  function absorb(col) {                         // a drop lands near enough here: the nearest column with room takes it
    col += floor(Math.random() * 7) - 3;
    for (let d = 0; d < 9; d++) for (const x of d ? [col - d, col + d] : [col]) {
      if (x < 0 || x >= Math.min(COLS, box.r.w) || wet[x] > 0.96) continue;
      wet[x] = Math.min(1, wet[x] + 0.55); soggy += 0.55; return;
    }
  }

  // ---------- the pitcher ----------
  const PW = 30, PH = 45, CX = PW / 2, CY = PH / 2;             // its box, in art pixels
  const GLASS = [[7, 12], [26, 12], [22, 23], [22, 40], [7, 40], [7, 12]];
  const GRIP = [[7, 18], [3, 18], [3, 34], [7, 34]];
  const TIP = [26.5 - CX, 12.5 - CY];                          // the end of the spout, from the centre
  const LEVEL = 25;                                            // the water line when upright
  const shape = GLASS.slice(0, 5).map(([x, y]) => [x + 0.5 - CX, y + 0.5 - CY]);
  // area of the pitcher on the low side of a water line
  function below(pts, nx, ny, d) {
    let area = 0, first = null, last = null;
    const put = p => { if (last) area += last[0] * p[1] - p[0] * last[1]; else first = p; last = p; };
    pts.forEach((a, i) => {
      const b = pts[(i + 1) % pts.length], da = a[0] * nx + a[1] * ny - d, db = b[0] * nx + b[1] * ny - d;
      if (da >= 0) put(a);
      if (da >= 0 !== db >= 0) { const t = da / (da - db); put([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
    });
    if (last) put(first);
    return abs(area) / 2;
  }
  const FULL = below(shape, 0, 1, LEVEL + 0.5 - CY);

  class Pitcher extends Block {
    constructor(...args) {
      super(...args);
      this.angle = 0; this.slosh = this.sloshV = this.flow = 0; this.vx = this.vy = 0; this.px = this.x; this.py = this.y;
      this.chrome = document.createElement('div'); this.chrome.className = 'chrome';      // white box + corners; turns with the pitcher
      this.chrome.append(...this.el.querySelectorAll('.handle'));
      this.knob = document.createElement('div'); this.knob.className = 'knob';
      Object.entries({ role: 'slider', tabindex: 0, 'aria-label': 'Tilt the pitcher', 'aria-valuemin': -180, 'aria-valuemax': 180 }).forEach(([k, v]) => this.knob.setAttribute(k, v));
      this.chrome.appendChild(this.knob); this.el.appendChild(this.chrome);
      this.cv = document.createElement('canvas'); this.el.appendChild(this.cv); this.ctx = this.cv.getContext('2d');
      this.knob.addEventListener('pointerdown', e => this.turnStart(e));
      this.knob.addEventListener('keydown', e => {
        const d = { ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5 }[e.key];
        if (d) { e.preventDefault(); this.turn(this.angle + d * PI / 180, this.x, this.y); }
      });
      this.live = true; this.draw();
    }
    draw() { super.draw(); if (this.live) wake(); }
    move(x, y) {
      touch();
      const [ox, oy] = [this.x, this.y];
      super.move(...fence(this, x, y));
      if (abs(this.x - x) > SNAP) super.move(...fence(this, x, y));   // a quick diagonal lift: sideways is clear once it's up
      if (this.x === ox && this.y === oy) wake();
    }
    resize(s, corner, dx, dy) { this.move(s.x + dx, s.y + dy); }   // one size: its corners just carry it

    // how far a turned pitcher is into another block (keeping the usual gap), as the shortest way out
    sink(o) {
      const c = cos(this.angle), s = sin(this.angle), hw = this.w / 2, hh = this.h / 2, ow = o.w / 2 + GAP, oh = o.h / 2 + GAP;
      const dx = this.x + hw - o.x - o.w / 2, dy = this.y + hh - o.y - o.h / 2;
      let best = null;
      for (const [ax, ay] of [[1, 0], [0, 1], [c, s], [-s, c]]) {
        const d = dx * ax + dy * ay;
        const pen = hw * abs(c * ax + s * ay) + hh * abs(-s * ax + c * ay) + ow * abs(ax) + oh * abs(ay) - abs(d);
        if (pen <= 0.01) return null;
        if (!best || pen < best.pen) best = { pen, x: ax * (d < 0 ? -pen : pen), y: ay * (d < 0 ? -pen : pen) };
      }
      return best;
    }
    hits(o) { return this.angle ? (this.sink(o) || { pen: 0 }).pen > 1 : super.hits(o); }   // 1px of slack: positions are whole pixels

    turnStart(e) {
      e.stopPropagation();
      if (e.button) return;
      e.preventDefault();
      const home = [this.x, this.y], b = this.el.getBoundingClientRect(), cx = b.left + this.w / 2, cy = b.top + this.h / 2;
      const aim = ev => Math.atan2(ev.clientX - cx, cy - ev.clientY), off = this.angle - aim(e);
      this.knob.classList.add('dragging');
      track(this.knob, e, ev => this.turn(aim(ev) + off, ...home), () => this.knob.classList.remove('dragging'));
    }
    // turn to an angle; if a corner would dig into a block, the pitcher is nudged off it
    turn(a, hx, hy) {
      touch();
      const was = [this.angle, this.x, this.y];
      a = Math.atan2(sin(a), cos(a));
      const square = round(a / (PI / 2)) * PI / 2; if (abs(a - square) < 0.06) a = square;   // settles on right angles
      this.angle = a || 1e-9; this.x = hx; this.y = hy;
      let clear = false;
      for (let k = 0; k < 12 && !clear; k++) {
        clear = true;
        for (const o of this.others()) { const p = this.sink(o); if (p) { this.x += p.x; this.y += p.y; clear = false; } }
      }
      if (!clear) [this.angle, this.x, this.y] = was;
      else { this.angle = a; this.x = round(this.x); this.y = round(this.y); this.sloshV += clamp(a - was[0], -0.4, 0.4) * 1.5; }
      this.knob.setAttribute('aria-valuenow', round(this.angle * 180 / PI));
      this.draw();
    }
    local(x, y) { const c = cos(this.angle), s = sin(this.angle); return [x * c - y * s, x * s + y * c]; }   // pitcher -> upright, about its centre
    spout() { const [x, y] = this.local(...TIP); return [this.x + this.w / 2 + x * P, this.y + this.h / 2 + y * P]; }

    // the surface stays level however the pitcher is held (and rocks a little when shoved);
    // it holds the same amount for good, and runs out of the spout whenever the spout is under the surface
    settle() {
      const tip = abs(this.slosh) < 0.03 ? 0 : this.slosh, nx = sin(tip), ny = cos(tip), pts = shape.map(p => this.local(...p));
      let lo = -40, hi = 40;
      for (let i = 0; i < 22; i++) { const m = (lo + hi) / 2; below(pts, nx, ny, m) > FULL ? lo = m : hi = m; }
      const [tx, ty] = this.local(...TIP), lip = tx * nx + ty * ny, head = lip - lo;
      this.flow = head > 0.15 ? clamp((head / 7) ** 1.3, 0.05, 1) : 0;
      this.line = [nx, ny, lo];
    }
    paint() {
      const W = 244, H = 243, q = Math.max(1, window.devicePixelRatio || 1), c = this.ctx, w = round(W * q), h = round(H * q), [nx, ny, d] = this.line;
      if (this.cv.width !== w) { this.cv.width = w; this.cv.height = h; }
      this.chrome.style.transform = this.angle ? `rotate(${this.angle}rad)` : '';
      c.setTransform(w / W, 0, 0, h / H, 0, 0); c.clearRect(0, 0, W, H);
      const mx = W / 2, my = H / 2, trace = path => { c.beginPath(); path.forEach(([x, y], i) => { const [u, v] = this.local(x + 0.5 - CX, y + 0.5 - CY); c[i ? 'lineTo' : 'moveTo'](mx + u * P, my + v * P); }); };
      // water: level, with a stepped pixel surface, held inside the glass
      c.save(); trace(GLASS); c.clip(); c.fillStyle = WATER;
      for (let x = -40; x < 40; x++) { const top = my + round((d - (x + 0.5) * nx) / ny) * P; c.fillRect(mx + x * P, top, P + 0.5, H - top); }
      c.restore();
      c.strokeStyle = c.fillStyle = '#000'; c.lineWidth = P; c.lineJoin = 'miter'; c.miterLimit = 3;
      trace(GRIP); c.stroke(); trace(GLASS.slice(0, 5)); c.closePath(); c.stroke();
      c.translate(mx, my); c.rotate(this.angle);                // the stem and knob
      c.fillRect(-P / 2, (-CY - 9) * P, P, 9 * P);
      c.fillRect(-2.5 * P, (-CY - 11) * P, 5 * P, 3 * P); c.fillRect(-1.5 * P, (-CY - 12) * P, 3 * P, 5 * P);
    }
  }

  // ---------- the pothos: water the "alex gold" box and vines come up on it and drape over its edges ----------
  const pot = MOBILE ? null : Block.all.find(b => b.page === '_side');
  const LEAF = [rgb('#2f6e1e'), rgb('#418a2b')], VEIN = rgb('#a9cf5a'), NEW = rgb('#6fae3c');
  const HEART = [['#'], ['#.#', '###', '.#.'], ['.#.#.', '##+##', '##+##', '.###.', '..#..'], ['.##.##.', '###+###', '###+###', '.##+##.', '..###..', '...#...']];
  const LINK = 2.5, ivy = { grow: 0, water: 0, lean: 0, leanV: 0, x: 0, y: 0 };      // water: seconds of growing left in it
  // where along the top each vine starts, how long it gets, when it sets off, and whether it falls behind the box
  const vines = [[-0.03, 40, 0.1], [0.98, 47, 0.16], [0.9, 25, 0.34], [0.24, 52, 0.12, true], [0.5, 39, 0.2, true], [0.73, 58, 0.05, true]]
    .map(([u, max, from, behind], k) => ({ u, max, from, behind, k, nodes: [] }));
  const crown = [[0.62, 6, 1], [0.2, 5, -1], [0.84, 5, 1], [0.42, 7, -1], [0.06, 3, -1], [0.73, 3, 1], [0.31, 3, 1], [0.95, 3, 1], [0.52, 3, -1]];
  const reach = v => { const g = clamp((ivy.grow - v.from) / (0.97 - v.from), 0, 1); return v.max * (g - sin(g * 6 * PI) / (6 * PI) * 0.7); };

  // each vine is a hanging cord: it can't stretch, is a little stiff, and heavy enough to mostly follow the box:
  // it trails a bit, swings back, and settles
  function dangle(dt) {
    if (!pot) return 0;
    if (ivy.water > 0) { ivy.water = Math.max(0, ivy.water - dt); ivy.grow = Math.min(1, ivy.grow + dt / 26); }
    const X = pot.x / P, Y = pot.y / P, W = pot.w / P;
    let dx = X - ivy.x, dy = Y - ivy.y, fastest = 0;
    if (hypot(dx, dy) > 50) { for (const v of vines) for (const q of v.nodes) { q.x += dx; q.y += dy; } ivy.x = X; ivy.y = Y; dx = dy = 0; }   // put somewhere else, not dragged
    ivy.leanV += clamp(-dx / dt * 0.012 - ivy.lean * 170 * dt - ivy.leanV * 11 * dt, -3, 3); ivy.lean = clamp(ivy.lean + ivy.leanV * dt, -0.5, 0.5);
    const n = Math.max(1, Math.ceil(dt * 120)), h = dt / n, keep = Math.exp(-3.2 * h), cx = dx * 0.72 / n, cy = dy * 0.72 / n;
    for (const v of vines) {
      const L = reach(v), N = v.nodes, want = L > 0 ? Math.ceil(L / LINK) + 1 : 0;
      while (N.length < want) { const q = N[N.length - 1]; N.push(q ? { x: q.x + Math.random() * 0.1 - 0.05, y: q.y + 0.6, vx: 0, vy: 0 } : { x: X + v.u * W, y: Y - 1, vx: 0, vy: 0 }); }
      if (N.length < 2) continue;
      const last = Math.max(0.6, L - (N.length - 2) * LINK);      // a new tip starts below the old one, so it can't end up balanced on top
      for (let s = 1; s <= n; s++) {
        for (const q of N) { q.x += cx; q.y += cy; q.ox = q.x; q.oy = q.y; q.vy += 420 * h; q.x += q.vx * h; q.y += q.vy * h; }
        N[0].x = ivy.x + dx * s / n + v.u * W; N[0].y = ivy.y + dy * s / n - 1;
        for (let k = 0; k < 12; k++) for (let i = 1; i < N.length; i++) {
          const a = N[i - 1], b = N[i], len = i === N.length - 1 ? last : LINK, ex = b.x - a.x, ey = b.y - a.y, d = hypot(ex, ey) || 1e-6;
          const w = i === 1 ? 0 : 0.5, f = (d - len) / d; a.x += ex * f * w; a.y += ey * f * w; b.x -= ex * f * (1 - w); b.y -= ey * f * (1 - w);
          if (i > 1 && i < N.length - 1) {       // it won't fold sharply
            const c = N[i - 2], gx = b.x - c.x, gy = b.y - c.y, g = hypot(gx, gy) || 1e-6;
            if (g < LINK * 1.9) { const m = (LINK * 1.9 - g) / g * 0.3; b.x += gx * m; b.y += gy * m; }
          }
        }
        for (const q of N) { q.vx = (q.x - q.ox) / h * keep; q.vy = (q.y - q.oy) / h * keep; }
      }
      for (const q of N) fastest = Math.max(fastest, hypot(q.vx, q.vy));
    }
    ivy.x = X; ivy.y = Y;
    return (fastest > 1 ? fastest : 0) + (abs(ivy.lean) > 0.01 ? 1 : 0) + abs(ivy.leanV);
  }
  function paintVines() {
    if (!pot || !ivy.grow) return;
    if (!ivy.r) { ivy.r = new Raster(pot.el); ivy.r.cv.classList.add('pothos'); pot.el.insertBefore(ivy.r.cv, pot.el.querySelector('.handle')); }
    // room around the box for the vines, but never past the edge of the page
    const r = ivy.r, W = pot.w / P, H = pot.h / P, ML = 16, MT = 14, page = document.documentElement;
    const right = clamp(floor((page.clientWidth + scrollX - pot.x - pot.w) / P), 0, 16), under = clamp(floor((Math.max(document.body.offsetHeight, innerHeight) - pot.y - pot.h) / P), 0, 64);
    r.size(ML + Math.ceil(W) + right, MT + Math.ceil(H) + under); r.buf.fill(0);
    r.cv.style.left = -ML * P + 'px'; r.cv.style.top = -MT * P + 'px';
    let hide = false;
    const put = (x, y, c) => { x = floor(x); y = floor(y); if (!hide || x < 0 || x >= W || y < 0 || y >= H) r.set(x + ML, y + MT, c); };
    // a heart-shaped leaf hanging from (x, y), its tip swept to one side
    const heart = (x, y, size, side, c) => {
      const art = HEART[clamp(floor(size), 0, 3)], half = (art[0].length - 1) / 2;
      art.forEach((row, j) => { for (let i = 0; i < row.length; i++) if (row[i] !== '.') put(x + i - half + side * floor(j / 2), y + j, row[i] === '+' ? VEIN : c); });
    };
    const trail = v => {
      const N = v.nodes, L = reach(v); if (N.length < 2) return;
      hide = v.behind;
      const at = d => { const k = clamp(d / LINK, 0, N.length - 1.001), i = floor(k), f = k - i, a = N[i], b = N[i + 1], wig = sin(d * 0.35 + v.k * 2) * Math.min(1, d / 8); return [a.x + (b.x - a.x) * f - ivy.x + wig, a.y + (b.y - a.y) * f - ivy.y]; };
      for (let d = 0; d < L; d += 0.5) put(...at(d), GREEN);
      for (let k = 0, d = 2.5; d < L; k++, d += 5) {
        const side = (k + v.k) % 2 ? 1 : -1, [x, y] = at(d), size = Math.min(3 - (v.k + k) % 3 * 0.5 - d / v.max, (L - d) / 4);
        put(x + side, y, GREEN); heart(x + side * (1 + clamp(size, 0, 2.5)), y, size, side, size < 1.2 ? NEW : LEAF[k % 2]);
      }
    };
    vines.filter(v => v.behind).forEach(trail);
    hide = false;
    crown.forEach(([u, tall, side], k) => {      // the tuft on top, one leaf at a time
      const g = clamp((ivy.grow - k * 0.05) / 0.22, 0, 1); if (!g) return;
      const t = ivy.lean + side * 0.35, top = tall * g + 1;
      for (let d = 0; d <= top; d += 0.5) put(u * W + sin(t) * d, -1 - cos(t) * d, GREEN);
      heart(u * W + sin(t) * top + side, -1 - cos(t) * top - (g > 0.5 ? 1 : 0), g * (k < 4 ? 3 : 2.2), side, g < 0.45 ? NEW : LEAF[k % 2]);
    });
    vines.filter(v => !v.behind).forEach(trail);
    r.flush();
  }
  if (pot) { const draw = pot.draw; pot.draw = function () { draw.call(this); if (ivy.grow) wake(); }; ivy.x = pot.x / P; ivy.y = pot.y / P; }

  // phones: both blocks stay inside their space, since the page around it scrolls
  const fence = (b, x, y) => MOBILE ? [clamp(x, 0, room.clientWidth - b.w), clamp(y, 0, room.clientHeight - b.h)] : [x, y];

  // ---------- loose water ----------
  const sky = document.createElement('canvas'); sky.className = 'px garden-water';
  const sctx = sky.getContext('2d');
  let drops = [], owed = 0;
  const G = 900;                                 // gravity on loose water, px/s²

  function pour(dt) {
    const [x, y] = jug.spout(), out = jug.local(1, 0), f = jug.flow, v = 20 + 55 * f;
    owed += f * 82 * dt;
    for (; owed >= 1; owed--) {
      const t = Math.random() * dt;              // spread along the frame so the stream has no gaps
      drops.push({ x: x + (Math.random() - 0.5) * P * 1.4, y: y + (Math.random() - 0.5) * P, vx: out[0] * v + clamp(jug.vx * 0.6, -400, 400) + (Math.random() - 0.5) * 14,
        vy: Math.max(0, out[1] * v) + G * t + clamp(jug.vy * 0.6, -200, 400), age: 0, slide: 0, over: null });
    }
    if (drops.length > 900) drops.splice(0, drops.length - 900);
  }
  function fall(dt) {
    const solids = Block.all.filter(b => b !== jug && !b.floating && b.el.isConnected && b.el.style.display !== 'none');
    const o = origin(), floorY = innerHeight + scrollY - o.y + 40, spray = [];
    drops = drops.filter(p => {
      p.age += dt;
      if (p.over) {                              // running along the top of a block, off the nearer end
        const b = p.over; p.x += p.slide * dt; p.y = b.y - 1;
        if (p.x > b.x && p.x < b.x + b.w) return p.age < 5;
        p.over = null; p.vx = p.slide * 0.6; p.vy = 0;
      }
      const ox = p.x, oy = p.y;
      p.vy += G * dt; p.x += p.vx * dt; p.y += p.vy * dt;
      for (const b of solids) {
        const within = p.x > b.x && p.x < b.x + b.w, was = ox > b.x && ox < b.x + b.w;
        if (b === box) {
          if (within && p.y >= b.y && (was || oy < b.y)) {        // through the open top, onto the dirt
            if (p.y < b.soilTop()) continue;
            if (oy <= b.y + b.h) {
              absorb(floor((p.x - b.x) / P));
              if (Math.random() < 0.12) spray.push({ x: p.x, y: b.soilTop() - 2, vx: (Math.random() - 0.5) * 130, vy: -60 - Math.random() * 90, age: 0, slide: 0, over: null });
              return false;
            }
          } else if (was && !within && oy > b.y && oy < b.y + b.h) { p.x = ox; p.vx *= -0.3; }   // inside wall
          else if (within && !was && p.y > b.y && p.y < b.y + b.h) { p.x = ox; p.vx *= -0.3; }   // outside wall
          continue;
        }
        if (within && oy <= b.y && p.y >= b.y) {                  // lands on a block
          if (b === pot && Math.random() < 0.75) { ivy.water = Math.min(14, ivy.water + 0.11); return false; }
          if (p.vy > 260 && Math.random() < 0.5) { p.y = b.y - 1; p.vy *= -0.12 - Math.random() * 0.14; p.vx += (Math.random() - 0.5) * 120; }
          else { p.over = b; p.slide = (p.x - b.x < b.w / 2 ? -1 : 1) * (70 + Math.random() * 90); }
        } else if (within && !was && p.y > b.y && p.y < b.y + b.h) { p.x = ox; p.vx *= -0.3; }
      }
      return p.y < floorY && p.age < 8;
    });
    drops.push(...spray);
  }
  function paintDrops() {
    const w = Math.ceil(innerWidth / P) + 1, h = Math.ceil(innerHeight / P) + 1;
    if (sky.width !== w || sky.height !== h) { sky.width = w; sky.height = h; sky.style.width = w * P + 'px'; sky.style.height = h * P + 'px'; }
    sctx.clearRect(0, 0, w, h); sctx.fillStyle = WATER;
    const o = origin(), sx = scrollX - o.x, sy = scrollY - o.y;
    for (const p of drops) {
      const len = p.over ? 1 : clamp(round(abs(p.vy) / 36 / P), 1, 5);    // faster water draws longer
      sctx.fillRect(floor((p.x - sx) / P), floor((p.y - sy) / P) - len + 1, 1, len);
    }
  }
  // where the blocks' (0,0) is on the page
  const origin = () => { if (!MOBILE) return { x: 0, y: 0 }; const r = room.getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY }; };

  // ---------- the clock: runs only while something is moving, wet or growing ----------
  let raf = 0, lastT = 0, lastTouch = 0, soilT = 0;
  function wake() { lastTouch = performance.now(); if (ready && !raf && onPage()) { lastT = 0; raf = requestAnimationFrame(tick); } }
  function speed(b, dt, y) {                     // the block's velocity, and how much it just changed
    const vx = clamp((b.x - b.px) / dt, -2500, 2500), vy = clamp((y - b.py) / dt, -2500, 2500);
    const ox = b.vx, oy = b.vy;
    b.vx += (vx - ox) * 0.5; b.vy += (vy - oy) * 0.5; b.px = b.x; b.py = y;
    return [b.vx - ox, b.vy - oy];
  }
  function tick(t) {
    raf = 0;
    if (!onPage()) return;
    const dt = lastT ? clamp((t - lastT) / 1000, 0.004, 0.034) : 1 / 60; lastT = t;
    step(dt);
    if (drops.length || jug.flow || soggy > 0.01 || ivy.water > 0 || moving > 0.05 || performance.now() - lastTouch < 800) raf = requestAnimationFrame(tick);
  }
  let moving = 0;
  function step(dt) {
    const [bx, by] = speed(box, dt, box.y + box.h), [jx] = speed(jug, dt, jug.y);
    moving = swing(dt, bx, by) + dangle(dt);
    jug.sloshV += -jx * 0.004 - (90 * jug.slosh + 3.2 * jug.sloshV) * dt;
    jug.slosh = clamp(jug.slosh + jug.sloshV * dt, -0.45, 0.45);
    moving += abs(jug.slosh) * 5 + abs(jug.sloshV);
    jug.settle();
    if (jug.flow) pour(dt);
    if (drops.length) fall(dt);
    soilT += dt; for (; soilT > 1 / 30; soilT -= 1 / 30) if (soggy > 0.001) soak(1 / 30);
    jug.paint(); box.paint(); paintVines(); paintDrops();
  }

  // ---------- put them on the page ----------
  // bottom right corner of the window, side by side, but never on top of the page's text: if the window is
  // too short for that the pitcher goes above the plant box, or (narrow windows) the pair goes under the text
  const BW = 207, BH = 180, JW = PW * P, JH = PH * P;
  function corner() {
    const x = MOBILE ? room.clientWidth - BW : LAYOUT.right - BW, y = MOBILE ? room.clientHeight - BH : innerHeight - 27 - BH;
    const beside = y => ({ box: { x, y }, jug: { x: x - GAP - JW, y: y + BH - JH } });
    if (MOBILE) return beside(y);
    const under = text.y + text.h + GAP, edge = text.x + text.w + GAP;
    if (y >= under || x - GAP - JW >= edge) return beside(y);
    if (x >= edge && y - GAP - JH > 160) return { box: { x, y }, jug: { x, y: y - GAP - JH } };
    return beside(under);
  }
  const opts = { page: 'website', bare: true, mobile: true };
  const box = new PlantBox(0, 0, BW, BH, { ...opts, cls: 'garden plantbox', place: () => touched ? {} : corner().box });
  const jug = new Pitcher(0, 0, JW, JH, { ...opts, cls: 'garden pitcher', place: () => touched ? {} : corner().jug });
  box.el.setAttribute('role', 'img'); box.el.setAttribute('aria-label', 'A box of dirt with seedlings that grow when watered');
  if (MOBILE) room.append(box.el, jug.el);
  document.body.appendChild(sky);

  function pin() {
    for (const b of [box, jug]) { Object.assign(b, b.place()); b.px = b.x; b.py = b === box ? b.y + b.h : b.y; b.draw(); }
    if (!MOBILE) document.body.style.minHeight = Math.max(box.y + box.h, jug.y + jug.h) + 27 + 'px';
  }
  window.gardenShow = on => {
    sky.style.display = on ? '' : 'none';
    if (!MOBILE) for (const b of [box, jug]) b.el.style.display = on ? '' : 'none';
    drops = [];
    if (ivy.r) ivy.r.cv.style.display = on ? '' : 'none';
    if (on) { pin(); wake(); }
  };
  window.addEventListener('resize', () => { if (onPage()) pin(); });
  ready = true;
  window.garden = { box, jug, plants, wet, dark, ivy, step, absorb, drops: () => drops };   // for poking at from the console
  gardenShow(onPage());
})();
