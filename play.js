// A small browser demo of Woosh! It saves nothing, sends nothing and loads nothing from other sites.
// It plays by itself until someone taps Play, and pauses whenever it can't be seen.
(() => {
  'use strict';
  const root = document.querySelector('[data-demo]');
  const canvas = root && root.querySelector('canvas');
  const ctx = canvas && canvas.getContext('2d');
  if (!ctx) return; // The picture underneath stays visible.

  const W = 360, H = 540;
  const EDGE = 26;            // The frame's thickness
  const BEAD = 7.2;
  const REACH = 40;           // How far a current reaches on each side
  const LIFE = 0.95;          // How long a current lasts, in seconds
  const STEP = 1 / 120;
  const COLORS = {
    pink: { light: '#ffb3d6', main: '#f2367f', dark: '#a80f51' },
    blue: { light: '#a9dcff', main: '#1b8df2', dark: '#0b4fa8' },
    gold: { light: '#fff0a8', main: '#ffb31a', dark: '#c47300' }
  };
  const DRAINS = [
    { color: 'pink', x: 180, y: 462, r: 36 },
    { color: 'blue', x: 64, y: 262, r: 34 },
    { color: 'gold', x: 296, y: 262, r: 34 }
  ];

  const $ = name => root.querySelector(`[data-${name}]`);
  const playButton = $('play'), tools = $('tools'), bar = $('bar'), percent = $('percent'), status = $('status');
  const still = window.matchMedia('(prefers-reduced-motion: reduce)');

  let beads, total, streams, drops, labels, swirl, boardTime, clearedAt;
  let playing = false, visible = true, frameId = 0, last = 0, spare = 0, shownPercent = -1;
  let current = null, pointerId = null, guide = null, guideWait = 1.2;

  const drainOf = color => DRAINS.find(d => d.color === color);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  // ---- Board ----

  function reset() {
    beads = []; streams = []; drops = []; labels = [];
    swirl = { pink: 0, blue: 0, gold: 0 };
    boardTime = 0; clearedAt = 0; current = null; guide = null; guideWait = 1.2;
    const gap = BEAD * 2.15;
    const add = (color, x, y) => beads.push({ color, x, y, vx: 0, vy: 0, gone: 0, drain: null, stream: null });
    // A pink heart, like the one in the game's tutorial.
    ['.##...##.', '####.####', '#########', '.#######.', '..#####..', '...###...', '....#....'].forEach((row, j) =>
      [...row].forEach((cell, i) => { if (cell === '#') add('pink', 180 + (i - 4) * gap, 88 + j * gap); }));
    // Two round groups on the opposite sides from their drains.
    for (const [color, cx, cy] of [['gold', 98, 378], ['blue', 262, 378]]) {
      add(color, cx, cy);
      for (const [count, radius] of [[6, gap], [10, gap * 2]])
        for (let k = 0; k < count; k++) {
          const a = k / count * Math.PI * 2;
          add(color, cx + Math.cos(a) * radius, cy + Math.sin(a) * radius);
        }
    }
    total = beads.length;
    updateProgress();
  }

  function updateProgress() {
    const value = Math.floor((total - beads.filter(b => !b.drain).length) / total * 100);
    if (value === shownPercent) return;
    shownPercent = value;
    bar.style.width = value + '%';
    percent.textContent = value + '% CLEAN';
  }

  // ---- Currents ----

  function startStream(x, y) {
    current = { points: [{ x, y, dx: 0, dy: 0, age: 0 }], caught: 0, praised: false };
    streams.push(current);
  }

  function moveStream(x, y) {
    if (!current) return;
    x = clamp(x, EDGE + 6, W - EDGE - 6);
    y = clamp(y, EDGE + 6, H - EDGE - 6);
    let from = current.points[current.points.length - 1];
    if (!from) { current.points.push({ x, y, dx: 0, dy: 0, age: 0 }); return; }
    const distance = Math.hypot(x - from.x, y - from.y);
    if (distance < 5) return;
    // Fill the gaps in a fast swipe, so beads are never skipped.
    const steps = Math.ceil(distance / 9), dx = (x - from.x) / distance, dy = (y - from.y) / distance;
    if (from.dx === 0 && from.dy === 0) { from.dx = dx; from.dy = dy; }
    for (let i = 1; i <= steps; i++)
      current.points.push({ x: from.x + (x - from.x) * i / steps, y: from.y + (y - from.y) * i / steps, dx, dy, age: 0 });
  }

  // ---- Physics ----

  function step(dt) {
    boardTime += dt;
    for (const s of streams) {
      for (const p of s.points) p.age += dt;
      while (s.points.length && s.points[0].age > LIFE) s.points.shift();
    }
    streams = streams.filter(s => s.points.length || s === current);
    for (const color in swirl) swirl[color] = Math.max(0, swirl[color] - dt * 1.6);

    const drag = Math.exp(-2.4 * dt);
    for (const b of beads) {
      if (b.drain) { // Spiral into the drain.
        b.gone += dt * 3;
        const a = Math.atan2(b.y - b.drain.y, b.x - b.drain.x) + dt * 12;
        const r = Math.hypot(b.x - b.drain.x, b.y - b.drain.y) * Math.exp(-7 * dt);
        b.x = b.drain.x + Math.cos(a) * r;
        b.y = b.drain.y + Math.sin(a) * r;
        continue;
      }
      push(b, dt);
      for (const d of DRAINS) {
        const dx = d.x - b.x, dy = d.y - b.y, distance = Math.hypot(dx, dy) || 1;
        if (d.color === b.color) {
          if (distance < d.r - 4) { capture(b, d); break; }
          if (distance < d.r + 42) {
            const pull = 900 * (1 - distance / (d.r + 42)) + 120;
            b.vx += dx / distance * pull * dt;
            b.vy += dy / distance * pull * dt;
          }
        } else if (distance < d.r + BEAD) {
          // Other colors slide round the edge.
          b.x = d.x - dx / distance * (d.r + BEAD);
          b.y = d.y - dy / distance * (d.r + BEAD);
          const inward = (b.vx * dx + b.vy * dy) / distance;
          if (inward > 0) { b.vx -= dx / distance * inward * 1.3; b.vy -= dy / distance * inward * 1.3; }
        }
      }
      b.vx *= drag; b.vy *= drag;
      const speed = Math.hypot(b.vx, b.vy);
      if (speed > 620) { b.vx *= 620 / speed; b.vy *= 620 / speed; }
      b.x += b.vx * dt; b.y += b.vy * dt;
    }
    beads = beads.filter(b => b.gone < 1);
    separate();
    for (const b of beads) if (!b.drain) keepInside(b);

    for (const d of drops) { d.age += dt; d.x += d.vx * dt; d.y += d.vy * dt; d.vy += 160 * dt; }
    drops = drops.filter(d => d.age < 0.7);
    for (const l of labels) { l.age += dt; l.y -= 18 * dt; }
    labels = labels.filter(l => l.age < l.life);
  }

  function push(b, dt) {
    let best = 0, point = null, from = null;
    for (const s of streams)
      for (const p of s.points) {
        const distance = Math.hypot(b.x - p.x, b.y - p.y);
        if (distance >= REACH) continue;
        const strength = (1 - distance / REACH * 0.6) * (1 - p.age / LIFE);
        if (strength > best) { best = strength; point = p; from = s; }
      }
    if (!point || (point.dx === 0 && point.dy === 0)) return;
    b.stream = from;
    // Carry the bead along, and draw it gently towards the middle of the current.
    const side = (b.x - point.x) * -point.dy + (b.y - point.y) * point.dx;
    const speed = 170 + 360 * best, follow = 1 - Math.exp(-13 * best * dt);
    b.vx += (point.dx * speed + point.dy * side * 5 - b.vx) * follow;
    b.vy += (point.dy * speed - point.dx * side * 5 - b.vy) * follow;
  }

  function separate() {
    const gap = BEAD * 2;
    for (let i = 0; i < beads.length; i++) {
      const a = beads[i];
      if (a.drain) continue;
      for (let j = i + 1; j < beads.length; j++) {
        const b = beads[j];
        if (b.drain) continue;
        const dx = b.x - a.x, dy = b.y - a.y;
        if (Math.abs(dx) >= gap || Math.abs(dy) >= gap) continue;
        const distance = Math.hypot(dx, dy) || 0.01;
        if (distance >= gap) continue;
        const nx = dx / distance, ny = dy / distance, half = (gap - distance) / 2;
        a.x -= nx * half; a.y -= ny * half;
        b.x += nx * half; b.y += ny * half;
        const closing = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
        if (closing < 0) {
          a.vx += nx * closing * 0.55; a.vy += ny * closing * 0.55;
          b.vx -= nx * closing * 0.55; b.vy -= ny * closing * 0.55;
        }
      }
    }
  }

  function keepInside(b) {
    const lo = EDGE + BEAD, right = W - EDGE - BEAD, bottom = H - EDGE - BEAD, bounce = -0.35;
    if (b.x < lo) { b.x = lo; b.vx *= bounce; } else if (b.x > right) { b.x = right; b.vx *= bounce; }
    if (b.y < lo) { b.y = lo; b.vy *= bounce; } else if (b.y > bottom) { b.y = bottom; b.vy *= bounce; }
    // Rounded corners
    const corner = 46, cx = clamp(b.x, EDGE + corner, W - EDGE - corner), cy = clamp(b.y, EDGE + corner, H - EDGE - corner);
    const dx = b.x - cx, dy = b.y - cy, distance = Math.hypot(dx, dy), limit = corner - BEAD;
    if (dx && dy && distance > limit) {
      b.x = cx + dx / distance * limit;
      b.y = cy + dy / distance * limit;
      const out = (b.vx * dx + b.vy * dy) / distance;
      if (out > 0) { b.vx -= dx / distance * out * 1.3; b.vy -= dy / distance * out * 1.3; }
    }
  }

  function capture(b, d) {
    b.drain = d;
    swirl[d.color] = 1;
    for (let i = 0; i < 3; i++) {
      const a = Math.random() * Math.PI * 2, speed = 40 + Math.random() * 90;
      drops.push({ x: d.x + Math.cos(a) * d.r * 0.7, y: d.y + Math.sin(a) * d.r * 0.7, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed - 40, age: 0 });
    }
    const s = b.stream;
    if (s) {
      s.caught++;
      if (s.label && s.label.age < 0.9) { s.label.text = 'x' + s.caught; s.label.age = 0; s.label.y = d.y - d.r - 12; s.label.x = d.x; }
      else labels.push(s.label = { text: 'x' + s.caught, x: d.x, y: d.y - d.r - 12, size: 25, age: 0, life: 1.1 });
      if (s.caught >= PRAISE && !s.praised) {
        s.praised = true;
        labels.push({ text: 'NICE FLOW!', x: W / 2, y: 72, size: 32, age: 0, life: 1.6 });
      }
    }
    updateProgress();
    if (!beads.some(x => !x.drain)) {
      clearedAt = boardTime;
      current = null; guide = null;
      labels.push({ text: 'PERFECTLY CLEAN!', x: W / 2, y: 230, size: 31, age: 0, life: 2.6 });
      if (playing) status.textContent = 'Perfectly clean! A new board is starting.';
    }
  }

  const PRAISE = 15; // The same number as the game

  // ---- Playing by itself ----

  function autoPlay(dt) {
    if (clearedAt) return;
    if (boardTime > 32) { reset(); return; } // Start again if it ever gets stuck.
    if (!guide) {
      guideWait -= dt;
      if (guideWait > 0) return;
      const left = beads.filter(b => !b.drain);
      if (!left.length) return;
      // Aim at whichever bead has the most friends of its own color nearby.
      let target = left[0], most = -1, group = [];
      for (const b of left) {
        const near = left.filter(o => o.color === b.color && Math.hypot(o.x - b.x, o.y - b.y) < 55);
        if (near.length > most) { most = near.length; target = b; group = near; }
      }
      const x = group.reduce((sum, b) => sum + b.x, 0) / group.length, y = group.reduce((sum, b) => sum + b.y, 0) / group.length;
      const d = drainOf(target.color), distance = Math.hypot(d.x - x, d.y - y) || 1, back = 58;
      const start = { x: clamp(x - (d.x - x) / distance * back, 34, W - 34), y: clamp(y - (d.y - y) / distance * back, 34, H - 34) };
      guide = { start, middle: { x, y }, end: { x: d.x, y: d.y }, t: 0, time: 0.45 + distance / 520 };
      startStream(start.x, start.y);
    }
    guide.t = Math.min(1, guide.t + dt / guide.time);
    const t = guide.t < 0.5 ? 2 * guide.t * guide.t : 1 - Math.pow(-2 * guide.t + 2, 2) / 2;
    // Pass through the middle of the group on the way to the drain.
    const first = Math.hypot(guide.middle.x - guide.start.x, guide.middle.y - guide.start.y);
    const second = Math.hypot(guide.end.x - guide.middle.x, guide.end.y - guide.middle.y);
    const along = t * (first + second);
    const [a, b, k] = along < first ? [guide.start, guide.middle, along / (first || 1)] : [guide.middle, guide.end, (along - first) / (second || 1)];
    guide.x = a.x + (b.x - a.x) * k;
    guide.y = a.y + (b.y - a.y) * k;
    moveStream(guide.x, guide.y);
    if (guide.t >= 1) { guide = null; current = null; guideWait = 0.75; }
  }

  // ---- Drawing ----

  const tray = document.createElement('canvas');
  const sprites = {};
  let scale = 0;

  function resize() {
    const next = clamp(canvas.clientWidth / W * (window.devicePixelRatio || 1), 1, 3);
    if (!canvas.clientWidth || Math.abs(next - scale) < 0.01) return;
    scale = next;
    canvas.width = tray.width = Math.round(W * scale);
    canvas.height = tray.height = Math.round(H * scale);
    drawTray(tray.getContext('2d'));
    for (const color in COLORS) sprites[color] = makeBead(COLORS[color]);
    draw();
  }

  function box(c, inset, radius) {
    c.beginPath();
    c.roundRect(inset, inset, W - inset * 2, H - inset * 2, radius);
  }

  function drawTray(c) {
    c.setTransform(scale, 0, 0, scale, 0, 0);
    c.clearRect(0, 0, W, H);
    const rim = c.createLinearGradient(0, 0, W, H);
    rim.addColorStop(0, '#fffaf2'); rim.addColorStop(0.5, '#f5e6dc'); rim.addColorStop(1, '#e4cfcb');
    c.save();
    c.shadowColor = 'rgba(46, 52, 150, 0.35)'; c.shadowBlur = 12 * scale; c.shadowOffsetY = 5 * scale;
    c.fillStyle = rim; box(c, 9, 62); c.fill();
    c.restore();
    c.strokeStyle = 'rgba(255, 255, 255, 0.9)'; c.lineWidth = 2; box(c, 11, 60); c.stroke();
    // The floor sits lower than the frame, so its edge is in shadow.
    c.fillStyle = '#efe9ee'; box(c, EDGE, 46); c.fill();
    c.save();
    box(c, EDGE, 46); c.clip();
    c.shadowColor = 'rgba(96, 72, 120, 0.5)'; c.shadowBlur = 12 * scale; c.shadowOffsetY = 4 * scale;
    c.strokeStyle = '#e6d5d3'; c.lineWidth = 4; box(c, EDGE - 2, 48); c.stroke();
    c.restore();
    c.lineCap = 'round'; c.lineWidth = 6;
    for (const [x1, y1, x2, y2, color] of [[150, 17, 210, 17, '#c59be6'], [150, H - 17, 210, H - 17, '#c59be6'],
      [17, 120, 17, 168, '#7fdccb'], [W - 17, 120, W - 17, 168, '#7fdccb']]) {
      c.strokeStyle = color; c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke();
    }
    for (const d of DRAINS) {
      const k = COLORS[d.color];
      c.save();
      c.shadowColor = 'rgba(70, 50, 100, 0.35)'; c.shadowBlur = 6 * scale; c.shadowOffsetY = 2 * scale;
      c.fillStyle = k.main; c.beginPath(); c.arc(d.x, d.y, d.r, 0, 7); c.fill();
      c.restore();
      for (let i = 1; i <= 5; i++) {
        const r = d.r * (1 - i * 0.16);
        c.fillStyle = i % 2 ? k.dark : k.main;
        c.beginPath(); c.arc(d.x, d.y + i * 0.5, r, 0, 7); c.fill();
      }
      const hole = c.createRadialGradient(d.x, d.y + 2, 0, d.x, d.y + 2, d.r * 0.85);
      hole.addColorStop(0, 'rgba(20, 0, 40, 0.6)'); hole.addColorStop(1, 'rgba(20, 0, 40, 0)');
      c.fillStyle = hole; c.beginPath(); c.arc(d.x, d.y, d.r * 0.85, 0, 7); c.fill();
      c.strokeStyle = k.light; c.lineWidth = 2.5; c.beginPath(); c.arc(d.x, d.y, d.r - 2.5, 3.5, 5.6); c.stroke();
    }
  }

  function makeBead(k) {
    const size = BEAD * 2 + 6, s = document.createElement('canvas');
    s.width = s.height = Math.ceil(size * scale);
    const c = s.getContext('2d');
    c.scale(scale, scale);
    const m = size / 2;
    c.fillStyle = 'rgba(60, 40, 100, 0.22)'; c.beginPath(); c.ellipse(m + 0.8, m + 2.2, BEAD, BEAD * 0.9, 0, 0, 7); c.fill();
    const body = c.createRadialGradient(m - BEAD * 0.35, m - BEAD * 0.4, BEAD * 0.1, m, m, BEAD);
    body.addColorStop(0, k.light); body.addColorStop(0.42, k.main); body.addColorStop(1, k.dark);
    c.fillStyle = body; c.beginPath(); c.arc(m, m, BEAD, 0, 7); c.fill();
    c.fillStyle = 'rgba(255, 255, 255, 0.9)'; c.beginPath(); c.ellipse(m - BEAD * 0.36, m - BEAD * 0.42, BEAD * 0.26, BEAD * 0.17, -0.6, 0, 7); c.fill();
    return s;
  }

  function ribbon(points, width, shift) {
    const left = [], right = [];
    points.forEach((p, i) => {
      // Thin where it is old and at its very tip.
      const w = width * Math.sqrt(Math.max(0, 1 - p.age / LIFE)) * Math.min(1, (i + 1) / 4);
      const wave = shift * Math.sin(i * 0.55 - boardTime * 9);
      left.push([p.x - p.dy * (w + wave), p.y + p.dx * (w + wave)]);
      right.push([p.x + p.dy * (w - wave), p.y - p.dx * (w - wave)]);
    });
    const tip = points[points.length - 1];
    ctx.beginPath();
    ctx.moveTo(left[0][0], left[0][1]);
    for (const [x, y] of left) ctx.lineTo(x, y);
    const tipAngle = Math.atan2(tip.dx, -tip.dy);
    ctx.arc(tip.x, tip.y, width * Math.sqrt(Math.max(0, 1 - tip.age / LIFE)), tipAngle, tipAngle + Math.PI, true);
    for (let i = right.length - 1; i >= 0; i--) ctx.lineTo(right[i][0], right[i][1]);
    ctx.closePath();
  }

  function draw() {
    if (!scale) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(tray, 0, 0);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);

    for (const d of DRAINS) {
      if (swirl[d.color] <= 0) continue;
      ctx.strokeStyle = `rgba(235, 250, 255, ${swirl[d.color] * 0.9})`;
      ctx.lineWidth = 2.4; ctx.lineCap = 'round';
      for (let arm = 0; arm < 4; arm++) {
        ctx.beginPath();
        for (let i = 0; i <= 14; i++) {
          const r = d.r * (0.92 - i * 0.055), a = arm * Math.PI / 2 + i * 0.22 + boardTime * 7;
          ctx.lineTo(d.x + Math.cos(a) * r, d.y + Math.sin(a) * r);
        }
        ctx.stroke();
      }
    }

    ctx.save();
    ctx.beginPath(); ctx.roundRect(EDGE, EDGE, W - EDGE * 2, H - EDGE * 2, 46); ctx.clip();
    for (const s of streams) {
      if (s.points.length < 2) continue;
      ribbon(s.points, 27, 1.6); ctx.fillStyle = 'rgba(236, 250, 255, 0.75)'; ctx.fill();
      ribbon(s.points, 24, 1.2); ctx.fillStyle = 'rgba(88, 190, 250, 0.62)'; ctx.fill();
      ribbon(s.points, 14, 2.2); ctx.fillStyle = 'rgba(160, 226, 255, 0.55)'; ctx.fill();
      ribbon(s.points, 3, 6); ctx.fillStyle = 'rgba(255, 255, 255, 0.8)'; ctx.fill();
    }
    ctx.restore();

    const size = BEAD * 2 + 6;
    for (const b of beads) {
      const k = 1 - b.gone;
      ctx.globalAlpha = Math.min(1, k * 1.6);
      ctx.drawImage(sprites[b.color], b.x - size * k / 2, b.y - size * k / 2, size * k, size * k);
    }
    ctx.globalAlpha = 1;

    for (const d of drops) {
      ctx.fillStyle = `rgba(120, 208, 255, ${1 - d.age / 0.7})`;
      ctx.beginPath(); ctx.arc(d.x, d.y, 2.6 * (1 - d.age), 0, 7); ctx.fill();
    }

    const finger = guide && guide.x !== undefined ? guide : null;
    if (finger) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.4)'; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(finger.x, finger.y, 15, 0, 7); ctx.fill(); ctx.stroke();
    }

    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    for (const l of labels) {
      const pop = l.age < 0.12 ? 0.8 + l.age / 0.12 * 0.2 : 1;
      ctx.globalAlpha = clamp((l.life - l.age) / 0.3, 0, 1);
      ctx.font = `800 ${l.size * pop}px ui-rounded, "SF Pro Rounded", "Arial Rounded MT Bold", "Trebuchet MS", sans-serif`;
      ctx.strokeStyle = '#14287f'; ctx.lineWidth = 6; ctx.strokeText(l.text, l.x, l.y);
      ctx.fillStyle = '#ffffff'; ctx.fillText(l.text, l.x, l.y);
    }
    ctx.globalAlpha = 1;
  }

  // ---- Running ----

  const shouldRun = () => visible && !document.hidden && (playing || !still.matches);

  function frame(now) {
    frameId = 0;
    if (!shouldRun()) return;
    spare += Math.min(0.05, (now - last) / 1000); // Never try to catch up after a long pause.
    last = now;
    while (spare >= STEP) {
      spare -= STEP;
      if (!playing) autoPlay(STEP);
      step(STEP);
      if (clearedAt && boardTime - clearedAt > 2.6) { reset(); if (playing) status.textContent = ''; }
    }
    draw();
    frameId = requestAnimationFrame(frame);
  }

  function run() {
    if (frameId || !shouldRun()) return;
    last = performance.now();
    spare = 0;
    frameId = requestAnimationFrame(frame);
  }

  function setPlaying(on) {
    playing = on;
    pointerId = null;
    root.classList.toggle('playing', on);
    playButton.hidden = on;
    tools.hidden = !on;
    reset();
    draw();
    status.textContent = on ? 'Swipe the beads into the drains with matching colors.' : '';
    (on ? $('again') : playButton).focus({ preventScroll: true });
    run();
  }

  // ---- Touch and mouse ----

  function place(e) {
    const r = canvas.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width * W, (e.clientY - r.top) / r.height * H];
  }

  canvas.addEventListener('pointerdown', e => {
    if (!playing || clearedAt || pointerId !== null || e.button !== 0) return;
    e.preventDefault();
    pointerId = e.pointerId;
    canvas.setPointerCapture(pointerId);
    const [x, y] = place(e);
    startStream(clamp(x, EDGE + 6, W - EDGE - 6), clamp(y, EDGE + 6, H - EDGE - 6));
  });
  canvas.addEventListener('pointermove', e => {
    if (e.pointerId !== pointerId) return;
    const moves = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    for (const m of moves.length ? moves : [e]) moveStream(...place(m));
  });
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture'])
    canvas.addEventListener(name, e => {
      if (e.pointerId !== pointerId) return;
      pointerId = null;
      current = null;
    });

  playButton.addEventListener('click', () => setPlaying(true));
  $('again').addEventListener('click', () => { reset(); draw(); });
  $('stop').addEventListener('click', () => setPlaying(false));
  root.addEventListener('keydown', e => { if (e.key === 'Escape' && playing) setPlaying(false); });

  reset();
  root.classList.add('ready');
  playButton.hidden = false;
  new ResizeObserver(resize).observe(canvas);
  resize();
  new IntersectionObserver(entries => { visible = entries[entries.length - 1].isIntersecting; run(); }).observe(canvas);
  document.addEventListener('visibilitychange', run);
  still.addEventListener('change', run);
  run();
})();
