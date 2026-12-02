/** Efficient Canvas holographic core. States drive animation, not fake activity. */

const STATES = {
  idle: { spin: 0.25, pulse: 0.35, glow: 0.45, rings: 3 },
  listening: { spin: 0.55, pulse: 0.9, glow: 0.85, rings: 4 },
  thinking: { spin: 1.1, pulse: 0.7, glow: 0.7, rings: 5 },
  speaking: { spin: 0.7, pulse: 1.15, glow: 1, rings: 4 },
  researching: { spin: 0.95, pulse: 0.8, glow: 0.75, rings: 5 },
  executing: { spin: 1.25, pulse: 0.95, glow: 0.9, rings: 5 },
  waiting: { spin: 0.2, pulse: 0.5, glow: 0.55, rings: 3 },
  offline: { spin: 0.08, pulse: 0.15, glow: 0.25, rings: 2 },
};

export function createHologram(canvas) {
  const ctx = canvas.getContext("2d");
  let mode = "idle";
  let level = 0;
  let raf = 0;
  let t0 = performance.now();
  const nodes = Array.from({ length: 48 }, (_, i) => ({
    a: (i / 48) * Math.PI * 2,
    b: ((i * 17) % 48) / 48 * Math.PI - Math.PI / 2,
    r: 0.55 + (i % 5) * 0.06,
  }));

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const size = Math.min(canvas.clientWidth || 360, canvas.clientHeight || 360, 420);
    canvas.width = Math.floor(size * dpr);
    canvas.height = Math.floor(size * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    canvas.style.width = `${size}px`;
    canvas.style.height = `${size}px`;
    return size;
  }

  function setState(next, audioLevel = 0) {
    mode = STATES[next] ? next : "idle";
    level = Math.max(0, Math.min(1, Number(audioLevel) || 0));
  }

  function frame(now) {
    const size = resize();
    const cfg = STATES[mode] || STATES.idle;
    const cx = size / 2;
    const cy = size / 2 + 6;
    const radius = size * 0.28 * (1 + level * 0.08);
    const elapsed = (now - t0) / 1000;
    ctx.clearRect(0, 0, size, size);

    // projection base
    const grd = ctx.createRadialGradient(cx, size * 0.86, 4, cx, size * 0.86, size * 0.28);
    grd.addColorStop(0, "rgba(126,224,255,0.35)");
    grd.addColorStop(1, "rgba(126,224,255,0)");
    ctx.fillStyle = grd;
    ctx.beginPath();
    ctx.ellipse(cx, size * 0.86, size * 0.22, size * 0.035, 0, 0, Math.PI * 2);
    ctx.fill();

    // outer glow
    const glow = ctx.createRadialGradient(cx, cy, radius * 0.2, cx, cy, radius * 2.1);
    glow.addColorStop(0, `rgba(180,240,255,${0.35 * cfg.glow})`);
    glow.addColorStop(0.45, `rgba(60,170,255,${0.18 * cfg.glow})`);
    glow.addColorStop(1, "rgba(6,16,24,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, size, size);

    // orbital rings
    for (let i = 0; i < cfg.rings; i += 1) {
      const tilt = 0.45 + i * 0.12;
      const rot = elapsed * cfg.spin * (i % 2 ? -1 : 1) + i;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rot * 0.35);
      ctx.scale(1, tilt);
      ctx.strokeStyle = i % 2 ? `rgba(228,194,122,${0.35 + cfg.pulse * 0.2})` : `rgba(126,224,255,${0.4 + cfg.pulse * 0.25})`;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(0, 0, radius * (1.15 + i * 0.18 + level * 0.05), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // wireframe sphere nodes + chords
    ctx.save();
    ctx.translate(cx, cy);
    const spin = elapsed * cfg.spin;
    const pts = nodes.map(node => {
      const a = node.a + spin;
      const y = Math.sin(node.b) * radius * node.r;
      const xz = Math.cos(node.b) * radius * node.r;
      const x = Math.cos(a) * xz;
      const z = Math.sin(a) * xz;
      return { x, y, z, s: (z + radius) / (2 * radius) };
    });
    ctx.strokeStyle = "rgba(126,224,255,0.22)";
    ctx.lineWidth = 1;
    for (let i = 0; i < pts.length; i += 3) {
      const a = pts[i];
      const b = pts[(i + 7) % pts.length];
      ctx.globalAlpha = 0.15 + a.s * 0.35;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    for (const p of pts) {
      ctx.globalAlpha = 0.35 + p.s * 0.65;
      ctx.fillStyle = p.s > 0.55 ? "#e8f7ff" : "#7ee0ff";
      ctx.beginPath();
      ctx.arc(p.x, p.y, 1.4 + p.s * 1.8 + level, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    // core
    const core = ctx.createRadialGradient(cx, cy, 2, cx, cy, radius * 0.55);
    core.addColorStop(0, "#ffffff");
    core.addColorStop(0.35, `rgba(170,230,255,${0.95})`);
    core.addColorStop(1, "rgba(20,90,140,0)");
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(cx, cy, radius * (0.42 + level * 0.08 + Math.sin(elapsed * 3 * cfg.pulse) * 0.02), 0, Math.PI * 2);
    ctx.fill();

    // brand
    ctx.fillStyle = "rgba(232,246,255,0.92)";
    ctx.font = `600 ${Math.max(11, size * 0.045)}px "Segoe UI", sans-serif`;
    ctx.textAlign = "center";
    ctx.fillText("JARVIS", cx, cy + 4);
    ctx.fillStyle = "rgba(147,169,186,0.95)";
    ctx.font = `${Math.max(10, size * 0.032)}px "Segoe UI", sans-serif`;
    ctx.fillText(mode, cx, cy + radius * 1.55);

    raf = requestAnimationFrame(frame);
  }

  function start() {
    cancelAnimationFrame(raf);
    t0 = performance.now();
    raf = requestAnimationFrame(frame);
  }

  function stop() {
    cancelAnimationFrame(raf);
  }

  return { setState, start, stop, resize };
}
