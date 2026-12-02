/** Efficient Canvas holographic core. States drive animation from real system activity. */

const STATES = {
  idle: { spin: 0.32, pulse: 0.45, glow: 0.62, rings: 6, particles: 48, spokes: 12 },
  listening: { spin: 0.72, pulse: 1.05, glow: 1, rings: 7, particles: 64, spokes: 14 },
  thinking: { spin: 1.25, pulse: 0.8, glow: 0.88, rings: 8, particles: 72, spokes: 16 },
  speaking: { spin: 0.82, pulse: 1.28, glow: 1.12, rings: 7, particles: 68, spokes: 14 },
  researching: { spin: 1.08, pulse: 0.9, glow: 0.92, rings: 8, particles: 76, spokes: 16 },
  executing: { spin: 1.45, pulse: 1.05, glow: 1.02, rings: 8, particles: 84, spokes: 18 },
  waiting: { spin: 0.26, pulse: 0.58, glow: 0.68, rings: 5, particles: 36, spokes: 10 },
  offline: { spin: 0.08, pulse: 0.18, glow: 0.3, rings: 3, particles: 16, spokes: 6 },
  warning: { spin: 0.55, pulse: 1.15, glow: 0.72, rings: 5, particles: 40, spokes: 10, rgb: "228, 194, 122" },
  error: { spin: 0.22, pulse: 1.35, glow: 0.55, rings: 4, particles: 28, spokes: 8, rgb: "255, 140, 140" },
};

export function createHologram(canvas) {
  const ctx = canvas.getContext("2d", { alpha: true });
  let mode = "idle";
  let level = 0;
  let raf = 0;
  let t0 = performance.now();
  let drawnW = 0;
  let drawnH = 0;
  const nodes = Array.from({ length: 144 }, (_, i) => ({
    a: (i / 144) * Math.PI * 2,
    b: (((i * 47) % 144) / 144) * Math.PI - Math.PI / 2,
    r: 0.48 + (i % 9) * 0.05,
  }));
  const particles = Array.from({ length: 96 }, (_, i) => ({
    a: Math.random() * Math.PI * 2,
    b: (Math.random() - 0.5) * Math.PI,
    r: 0.82 + Math.random() * 0.7,
    s: 0.35 + Math.random() * 0.9,
  }));

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const parent = canvas.parentElement;
    const avail = Math.min(
      parent?.clientWidth || canvas.clientWidth || 640,
      parent?.clientHeight || canvas.clientHeight || 640,
    );
    const size = Math.max(340, Math.min(avail * 1.02, 820));
    const w = Math.floor(size * dpr);
    const h = Math.floor(size * dpr);
    if (canvas.width !== w || canvas.height !== h || drawnW !== w || drawnH !== h) {
      canvas.width = w;
      canvas.height = h;
      drawnW = w;
      drawnH = h;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      canvas.style.width = `${size}px`;
      canvas.style.height = `${size}px`;
    }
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
    const cy = size / 2 + size * 0.008;
    const radius = size * 0.4 * (1 + level * 0.12);
    const elapsed = (now - t0) / 1000;
    ctx.clearRect(0, 0, size, size);

    // deep atmospheric wash
    const wash = ctx.createRadialGradient(cx, cy, radius * 0.08, cx, cy, size * 0.7);
    const rgb = cfg.rgb || "140, 220, 255";
    wash.addColorStop(0, `rgba(${rgb}, ${0.22 * cfg.glow})`);
    wash.addColorStop(0.35, `rgba(40, 140, 210, ${0.14 * cfg.glow})`);
    wash.addColorStop(0.7, `rgba(20, 70, 120, ${0.06 * cfg.glow})`);
    wash.addColorStop(1, "rgba(3, 10, 18, 0)");
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, size, size);

    // scan beam
    const beamY = cy + Math.sin(elapsed * 1.4 * cfg.pulse) * radius * 0.85;
    const beam = ctx.createLinearGradient(cx - radius * 1.2, beamY, cx + radius * 1.2, beamY);
    beam.addColorStop(0, "rgba(126, 224, 255, 0)");
    beam.addColorStop(0.5, `rgba(180, 240, 255, ${0.12 + cfg.glow * 0.1})`);
    beam.addColorStop(1, "rgba(126, 224, 255, 0)");
    ctx.fillStyle = beam;
    ctx.fillRect(cx - radius * 1.2, beamY - 1.5, radius * 2.4, 3);

    // projection pedestal
    const base = ctx.createRadialGradient(cx, size * 0.9, 2, cx, size * 0.9, size * 0.4);
    base.addColorStop(0, `rgba(160, 240, 255, ${0.55 * cfg.glow})`);
    base.addColorStop(0.4, `rgba(90, 190, 235, ${0.22 * cfg.glow})`);
    base.addColorStop(1, "rgba(126, 224, 255, 0)");
    ctx.fillStyle = base;
    ctx.beginPath();
    ctx.ellipse(cx, size * 0.9, size * 0.34, size * 0.048, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = `rgba(190, 245, 255, ${0.4 * cfg.glow})`;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.ellipse(cx, size * 0.9, size * 0.26, size * 0.032, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(cx, size * 0.9, size * 0.18, size * 0.02, 0, 0, Math.PI * 2);
    ctx.stroke();

    // outer guide ring
    ctx.strokeStyle = `rgba(126, 224, 255, ${0.18 + cfg.glow * 0.12})`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 1.55, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([4, 10]);
    ctx.strokeStyle = `rgba(228, 194, 122, ${0.2 + cfg.pulse * 0.15})`;
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 1.68, elapsed * 0.4, elapsed * 0.4 + Math.PI * 1.4);
    ctx.stroke();
    ctx.setLineDash([]);

    // orbital rings
    for (let i = 0; i < cfg.rings; i += 1) {
      const tilt = 0.34 + i * 0.1;
      const rot = elapsed * cfg.spin * (i % 2 ? -0.9 : 1) + i * 0.55;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rot * 0.35);
      ctx.scale(1, tilt);
      ctx.strokeStyle = i % 2
        ? `rgba(228, 194, 122, ${0.3 + cfg.pulse * 0.28})`
        : `rgba(126, 224, 255, ${0.38 + cfg.pulse * 0.32})`;
      ctx.lineWidth = 1.2 + (i === 0 ? 0.8 : 0);
      ctx.beginPath();
      ctx.arc(0, 0, radius * (1.05 + i * 0.14 + level * 0.05), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // radial spokes
    ctx.save();
    ctx.translate(cx, cy);
    const spin = elapsed * cfg.spin;
    for (let i = 0; i < cfg.spokes; i += 1) {
      const ang = spin * 0.35 + (i / cfg.spokes) * Math.PI * 2;
      ctx.strokeStyle = `rgba(150, 220, 255, ${0.08 + cfg.glow * 0.08})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.cos(ang) * radius * 0.35, Math.sin(ang) * radius * 0.35);
      ctx.lineTo(Math.cos(ang) * radius * 1.35, Math.sin(ang) * radius * 1.35);
      ctx.stroke();
    }
    ctx.restore();

    // latitude + meridian wireframe
    ctx.save();
    ctx.translate(cx, cy);
    for (let lat = -3; lat <= 3; lat += 1) {
      const y = (lat / 3.4) * radius;
      const rr = Math.sqrt(Math.max(0, radius * radius - y * y));
      ctx.strokeStyle = `rgba(126, 224, 255, ${0.14 + cfg.glow * 0.12})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(0, y, rr, rr * 0.2, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    for (let mer = 0; mer < 12; mer += 1) {
      const ang = spin * 0.55 + (mer / 12) * Math.PI;
      ctx.strokeStyle = `rgba(180, 230, 255, ${0.1 + cfg.glow * 0.1})`;
      ctx.beginPath();
      for (let t = -Math.PI / 2; t <= Math.PI / 2; t += 0.08) {
        const x = Math.cos(t) * radius * Math.cos(ang);
        const y = Math.sin(t) * radius;
        const z = Math.cos(t) * radius * Math.sin(ang);
        const sx = x * (0.88 + z / (radius * 4.2));
        if (t === -Math.PI / 2) ctx.moveTo(sx, y);
        else ctx.lineTo(sx, y);
      }
      ctx.stroke();
    }
    ctx.restore();

    // hexagonal shell hints
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(spin * 0.2);
    ctx.strokeStyle = `rgba(126, 224, 255, ${0.16 + cfg.glow * 0.1})`;
    ctx.lineWidth = 1.1;
    for (const scale of [0.72, 1.0, 1.28]) {
      ctx.beginPath();
      for (let i = 0; i < 6; i += 1) {
        const a = (i / 6) * Math.PI * 2 - Math.PI / 6;
        const x = Math.cos(a) * radius * scale;
        const y = Math.sin(a) * radius * scale * 0.78;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.stroke();
    }
    ctx.restore();

    // nodes + chords
    ctx.save();
    ctx.translate(cx, cy);
    const pts = nodes.map(node => {
      const a = node.a + spin;
      const y = Math.sin(node.b) * radius * node.r;
      const xz = Math.cos(node.b) * radius * node.r;
      const x = Math.cos(a) * xz;
      const z = Math.sin(a) * xz;
      return { x, y, z, s: (z + radius) / (2 * radius) };
    });
    ctx.lineWidth = 1;
    for (let i = 0; i < pts.length; i += 3) {
      const a = pts[i];
      const b = pts[(i + 17) % pts.length];
      ctx.globalAlpha = 0.1 + a.s * 0.3;
      ctx.strokeStyle = "rgba(126, 224, 255, 0.6)";
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    for (const p of pts) {
      ctx.globalAlpha = 0.28 + p.s * 0.72;
      ctx.fillStyle = p.s > 0.55 ? "#f2fbff" : "#7ee0ff";
      ctx.beginPath();
      ctx.arc(p.x, p.y, 1.15 + p.s * 2.4 + level * 0.9, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    // floating particles
    for (let i = 0; i < cfg.particles; i += 1) {
      const p = particles[i % particles.length];
      const a = p.a + elapsed * p.s * cfg.spin * 0.38;
      const x = cx + Math.cos(a) * Math.cos(p.b) * radius * p.r;
      const y = cy + Math.sin(p.b) * radius * p.r * 0.72 + Math.sin(elapsed * 2.2 + i) * 2.4;
      ctx.fillStyle = `rgba(190, 240, 255, ${0.22 + cfg.glow * 0.4})`;
      ctx.beginPath();
      ctx.arc(x, y, 1.15 + (i % 4) * 0.35, 0, Math.PI * 2);
      ctx.fill();
    }

    // luminous core
    const coreR = radius * (0.42 + level * 0.12 + Math.sin(elapsed * 3.4 * cfg.pulse) * 0.03);
    const halo = ctx.createRadialGradient(cx, cy, 1, cx, cy, coreR * 1.55);
    halo.addColorStop(0, `rgba(255, 255, 255, ${0.55 + cfg.glow * 0.2})`);
    halo.addColorStop(0.35, `rgba(170, 235, 255, ${0.35 * cfg.glow})`);
    halo.addColorStop(1, "rgba(10, 40, 70, 0)");
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, coreR * 1.55, 0, Math.PI * 2);
    ctx.fill();

    const core = ctx.createRadialGradient(cx, cy, 2, cx, cy, coreR);
    core.addColorStop(0, "#ffffff");
    core.addColorStop(0.25, "rgba(200, 245, 255, 0.98)");
    core.addColorStop(0.65, "rgba(50, 150, 220, 0.4)");
    core.addColorStop(1, "rgba(10, 40, 70, 0)");
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(cx, cy, coreR, 0, Math.PI * 2);
    ctx.fill();

    // brand mark
    ctx.fillStyle = "rgba(245, 252, 255, 0.96)";
    ctx.font = `700 ${Math.max(15, size * 0.052)}px "Segoe UI Variable Display", "Segoe UI", sans-serif`;
    ctx.textAlign = "center";
    ctx.shadowColor = "rgba(126, 224, 255, 0.45)";
    ctx.shadowBlur = 12;
    ctx.fillText("JARVIS", cx, cy + 6);
    ctx.shadowBlur = 0;
    ctx.fillStyle = "rgba(160, 200, 220, 0.95)";
    ctx.font = `500 ${Math.max(11, size * 0.028)}px "Segoe UI", sans-serif`;
    ctx.fillText(String(mode).toUpperCase(), cx, cy + radius * 1.48);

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
