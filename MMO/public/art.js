/* Maplewood 1955: how the town looks. Draws on a canvas and keeps no game state.
   `env` describes the moment: season, snow, wetness, darkness, sun and time. */
window.TownArt = (() => {
  const FONT = "'Avenir Next', 'Trebuchet MS', sans-serif";
  const INK = "#1e252e";
  const TAU = Math.PI * 2;

  // ---------------------------------------------------------------- helpers
  function canvas(w, h) {
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.ceil(w));
    c.height = Math.max(1, Math.ceil(h));
    return c;
  }

  // The same seed always gives the same town.
  function seeded(text) {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    return () => {
      h = Math.imul(h ^ (h >>> 15), 2246822507);
      h = Math.imul(h ^ (h >>> 13), 3266489909);
      h ^= h >>> 16;
      return (h >>> 0) / 4294967296;
    };
  }

  function shade(hex, by) {
    const n = parseInt(hex.slice(1), 16);
    const to = by < 0 ? 0 : 255, k = Math.abs(by);
    const mix = (v) => Math.round(v + (to - v) * k);
    return `rgb(${mix(n >> 16)}, ${mix((n >> 8) & 255)}, ${mix(n & 255)})`;
  }

  function box(c, x, y, w, h, r = 0) {
    c.beginPath();
    if (r) c.roundRect(x, y, w, h, r);
    else c.rect(x, y, w, h);
  }

  function softDisc(size, inner, outer) {
    const c = canvas(size, size), g = c.getContext("2d");
    const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grad.addColorStop(0, inner);
    grad.addColorStop(0.35, inner.replace(/[\d.]+\)$/, (a) => `${parseFloat(a) * 0.62})`));
    grad.addColorStop(1, outer);
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
    return c;
  }

  const cache = new Map();
  function once(key, make) {
    let v = cache.get(key);
    if (!v) cache.set(key, (v = make()));
    return v;
  }

  // ---------------------------------------------------------------- surfaces
  const GRASS = {
    spring: ["#74ad63", "#5f9a50", "#8cc276"],
    summer: ["#6fa35a", "#5b8d49", "#86b56b"],
    autumn: ["#96995a", "#7f8148", "#b0a868"],
    winter: ["#8d9a78", "#7a8868", "#a3ad90"],
  };

  function grass(ctx, season) {
    return once(`grass:${season}`, () => {
      const c = canvas(256, 256), g = c.getContext("2d"), rnd = seeded("grass");
      const [base, dark, light] = GRASS[season];
      g.fillStyle = base;
      g.fillRect(0, 0, 256, 256);
      // Draw near an edge twice, so the tile repeats without a seam.
      const wrap = (x, y, r, draw) => {
        for (const ox of [0, x < r ? 256 : x > 256 - r ? -256 : 0]) {
          for (const oy of [0, y < r ? 256 : y > 256 - r ? -256 : 0]) draw(x + ox, y + oy);
        }
      };
      for (let i = 0; i < 26; i++) {
        const r = 18 + rnd() * 34;
        g.globalAlpha = 0.09;
        g.fillStyle = i % 2 ? dark : light;
        wrap(rnd() * 256, rnd() * 256, r, (x, y) => { g.beginPath(); g.ellipse(x, y, r, r * 0.7, 0, 0, TAU); g.fill(); });
      }
      for (let i = 0; i < 950; i++) {
        g.globalAlpha = 0.25 + rnd() * 0.35;
        g.strokeStyle = rnd() < 0.55 ? dark : light;
        g.lineWidth = 1;
        const lean = rnd() * 3 - 1.5, tall = 2 + rnd() * 3;
        wrap(rnd() * 256, rnd() * 256, 6, (x, y) => { g.beginPath(); g.moveTo(x, y); g.lineTo(x + lean, y - tall); g.stroke(); });
      }
      return ctx.createPattern(c, "repeat");
    });
  }

  function speckle(ctx, name, base, tones, count) {
    return once(`speckle:${name}`, () => {
      const c = canvas(200, 200), g = c.getContext("2d"), rnd = seeded(name);
      g.fillStyle = base;
      g.fillRect(0, 0, 200, 200);
      for (let i = 0; i < count; i++) {
        g.globalAlpha = 0.12 + rnd() * 0.3;
        g.fillStyle = tones[i % tones.length];
        const s = 0.8 + rnd() * 1.8;
        g.fillRect(rnd() * 198, rnd() * 198, s, s);
      }
      return ctx.createPattern(c, "repeat");
    });
  }
  const asphalt = (ctx) => speckle(ctx, "asphalt", "#474c53", ["#2f3338", "#6b7178", "#3a3e44"], 1500);
  const concrete = (ctx) => speckle(ctx, "concrete", "#cfc8b8", ["#b0a998", "#e6e0d2", "#9f9888"], 900);

  const isAcross = (r) => r.w > r.h;
  const seen = (view, x, y, w, h) => x < view.x2 && x + w > view.x1 && y < view.y2 && y + h > view.y1;

  // Roads run on past the edge of the map, as if to the next town.
  // `closed` marks an end that stops at a beach or a mountain.
  const BEYOND = 1100;
  function stretch(r, place) {
    if (isAcross(r)) return { x: place.x - BEYOND, y: r.y, w: place.w + BEYOND * 2, h: r.h };
    const y1 = r.closed === "n" ? r.y : place.y - BEYOND, y2 = r.closed === "s" ? r.y + r.h : place.y + place.h + BEYOND;
    return { x: r.x, y: y1, w: r.w, h: y2 - y1 };
  }

  // Sand, water and mountains: ground that isn't grass or street
  function terrain(ctx, world, env, view) {
    const { place } = world, wide = { x: place.x - BEYOND, w: place.w + BEYOND * 2 };
    for (const b of world.barriers) {
      if (b.kind === "sea") {
        ctx.fillStyle = speckle(ctx, "sand", "#ecd9a6", ["#d8c088", "#fff0c8", "#c9ad74"], 1300);
        ctx.fillRect(wide.x, 1025, wide.w, b.y - 1025 + 40);
        water(ctx, env, view, { x: wide.x, y: b.y, w: wide.w, h: b.h + BEYOND }, true);
      } else if (b.kind === "lake" && seen(view, b.x - 40, b.y - 40, b.w + 80, b.h + 80)) {
        water(ctx, env, view, b, false);
      } else if (b.kind === "peaks") peaks(ctx, view, { ...b, ...wide });
    }
  }

  function water(ctx, env, view, b, open) {
    ctx.save();
    if (!open) {
      ctx.fillStyle = env.snow > 0.4 ? "#dfe4e8" : "#cdbb8c";
      box(ctx, b.x - 16, b.y - 16, b.w + 32, b.h + 32, 74); ctx.fill();
      box(ctx, b.x, b.y, b.w, b.h, 60); ctx.clip();
    }
    const deep = ctx.createLinearGradient(0, b.y, 0, b.y + (open ? 420 : b.h));
    deep.addColorStop(0, open ? "#79cfd0" : "#6aa9bd"); deep.addColorStop(0.35, open ? "#3f9fb6" : "#4688a3"); deep.addColorStop(1, open ? "#1f6a8c" : "#356f8c");
    ctx.fillStyle = deep;
    ctx.fillRect(b.x, b.y, b.w, b.h);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.28)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    const t = env.calm ? 0 : env.time;
    for (let row = Math.max(0, Math.floor((view.y1 - b.y) / 34)); b.y + row * 34 < Math.min(view.y2, b.y + b.h); row++) {
      const y = b.y + 22 + row * 34, shift = ((row * 71 + t * (row % 2 ? 9 : -9)) % 130 + 130) % 130;
      for (let x = Math.floor((Math.max(view.x1, b.x) - 130) / 130) * 130 + shift; x < Math.min(view.x2, b.x + b.w); x += 130) {
        ctx.moveTo(x, y); ctx.quadraticCurveTo(x + 14, y - 5, x + 28, y);
      }
    }
    ctx.stroke();
    if (open) {
      // Surf washing in and out
      for (const [off, alpha] of [[0, 0.85], [16, 0.4]]) {
        ctx.strokeStyle = `rgba(255, 255, 255, ${alpha})`; ctx.lineWidth = 5;
        ctx.beginPath();
        for (let x = Math.floor(view.x1 / 24) * 24; x < view.x2 + 24; x += 24) ctx.lineTo(x, b.y + off + 3 + Math.sin(x * 0.021 + t) * 5 + Math.sin(t * 0.8 + off) * 5);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  function peaks(ctx, view, b) {
    if (view.y1 > b.y + b.h + 40) return;
    const base = b.y + b.h;
    ctx.fillStyle = "#8d96a0"; ctx.fillRect(b.x, b.y - BEYOND, b.w, base - b.y + BEYOND - 60);
    for (const [step, tall, tone, drop] of [[250, 330, "#737d89", 90], [190, 210, "#5f6974", 0]]) {
      const rnd = seeded(`peaks${step}`);
      for (let i = 0; i * step < b.w + step; i++) {
        const x = b.x + i * step + rnd() * 60, h = tall * (0.75 + rnd() * 0.5), half = step * 0.75, foot = base - drop;
        if (!seen(view, x - half, foot - h, half * 2, h)) continue;
        ctx.fillStyle = tone; ctx.beginPath(); ctx.moveTo(x - half, foot); ctx.lineTo(x, foot - h); ctx.lineTo(x + half, foot); ctx.fill();
        ctx.fillStyle = "rgba(20, 28, 40, 0.24)"; ctx.beginPath(); ctx.moveTo(x, foot - h); ctx.lineTo(x + half, foot); ctx.lineTo(x + half * 0.2, foot); ctx.fill();
        ctx.fillStyle = "#f4f8fc"; ctx.beginPath(); ctx.moveTo(x, foot - h); ctx.lineTo(x - half * 0.36, foot - h * 0.64); ctx.lineTo(x - half * 0.12, foot - h * 0.7);
        ctx.lineTo(x + half * 0.05, foot - h * 0.6); ctx.lineTo(x + half * 0.36, foot - h * 0.64); ctx.fill();
      }
    }
  }

  function ground(ctx, world, env, view) {
    ctx.fillStyle = grass(ctx, env.season);
    ctx.fillRect(view.x1, view.y1, view.x2 - view.x1, view.y2 - view.y1);
    if (env.snow > 0.02) {
      ctx.fillStyle = `rgba(240, 244, 250, ${(env.snow * 0.88).toFixed(3)})`;
      ctx.fillRect(view.x1, view.y1, view.x2 - view.x1, view.y2 - view.y1);
    }
    terrain(ctx, world, env, view);
    const roads = world.roads.filter((r) => !r.continues).map((r) => stretch(r, world.place)).filter((r) => seen(view, r.x - 16, r.y - 16, r.w + 32, r.h + 32));

    ctx.fillStyle = "rgba(40, 46, 34, 0.22)";
    for (const r of roads) ctx.fillRect(r.x - 17, r.y - 17, r.w + 34, r.h + 34);
    ctx.fillStyle = concrete(ctx);
    for (const r of roads) ctx.fillRect(r.x - 15, r.y - 15, r.w + 30, r.h + 30);

    // Joints in the sidewalk
    ctx.strokeStyle = "rgba(92, 84, 70, 0.4)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const r of roads) {
      if (isAcross(r)) {
        for (let x = Math.ceil(view.x1 / 24) * 24; x < view.x2; x += 24) {
          ctx.moveTo(x, r.y - 15); ctx.lineTo(x, r.y);
          ctx.moveTo(x, r.y + r.h); ctx.lineTo(x, r.y + r.h + 15);
        }
      } else {
        for (let y = Math.ceil(Math.max(view.y1, r.y) / 24) * 24; y < Math.min(view.y2, r.y + r.h); y += 24) {
          ctx.moveTo(r.x - 15, y); ctx.lineTo(r.x, y);
          ctx.moveTo(r.x + r.w, y); ctx.lineTo(r.x + r.w + 15, y);
        }
      }
    }
    ctx.stroke();
    if (env.snow > 0.05) {
      ctx.fillStyle = `rgba(238, 243, 250, ${(env.snow * 0.55).toFixed(3)})`;
      for (const r of roads) ctx.fillRect(r.x - 15, r.y - 15, r.w + 30, r.h + 30);
    }

    // Curb, then asphalt
    ctx.fillStyle = "#8f897c";
    for (const r of roads) ctx.fillRect(r.x - 3, r.y - 3, r.w + 6, r.h + 6);
    ctx.fillStyle = asphalt(ctx);
    for (const r of roads) ctx.fillRect(r.x, r.y, r.w, r.h);
    // Tire-darkened lanes
    ctx.fillStyle = "rgba(20, 22, 26, 0.13)";
    for (const r of roads) {
      for (const lane of [0.28, 0.72]) {
        if (isAcross(r)) ctx.fillRect(r.x, r.y + r.h * lane - 14, r.w, 28);
        else ctx.fillRect(r.x + r.w * lane - 14, r.y, 28, r.h);
      }
    }
    if (env.wet > 0.02) {
      ctx.fillStyle = `rgba(22, 34, 52, ${(env.wet * 0.34).toFixed(3)})`;
      for (const r of roads) ctx.fillRect(r.x, r.y, r.w, r.h);
    }
    markings(ctx, world, view);
    if (env.snow > 0.1) {
      // Snow stays between the tire tracks
      ctx.fillStyle = `rgba(232, 238, 246, ${(env.snow * 0.5).toFixed(3)})`;
      for (const r of roads) {
        for (const [from, size] of [[0, 0.12], [0.42, 0.16], [0.88, 0.12]]) {
          if (isAcross(r)) ctx.fillRect(r.x, r.y + r.h * from, r.w, r.h * size);
          else ctx.fillRect(r.x + r.w * from, r.y, r.w * size, r.h);
        }
      }
    }
    if (env.wet > 0.15) puddles(ctx, world, env, view);
  }

  function markings(ctx, world, view) {
    const { place } = world;
    const across = world.roads.filter((r) => isAcross(r) && !r.continues), down = world.roads.filter((r) => !isAcross(r));
    const line = (r, crossing, start, end) => {
      // Double yellow line, broken at every crossing
      let from = start;
      ctx.beginPath();
      for (const c of [...crossing, null]) {
        const to = c ? (isAcross(r) ? c.x : c.y) - 34 : Math.max(from, end);
        for (const off of [-2.6, 2.6]) {
          if (isAcross(r)) { ctx.moveTo(from, r.y + r.h / 2 + off); ctx.lineTo(to, r.y + r.h / 2 + off); }
          else { ctx.moveTo(r.x + r.w / 2 + off, from); ctx.lineTo(r.x + r.w / 2 + off, to); }
        }
        if (c) from = (isAcross(r) ? c.x + c.w : c.y + c.h) + 34;
      }
      ctx.stroke();
    };
    ctx.strokeStyle = "rgba(226, 184, 72, 0.9)";
    ctx.lineWidth = 2;
    const byPosition = (a, b) => (a.x - b.x) || (a.y - b.y);
    for (const r of across) line(r, down.slice().sort(byPosition), place.x - BEYOND, place.x + place.w + BEYOND);
    for (const r of down) {
      const s = stretch(r, place);
      line(r, across.filter((a) => a.y + a.h > s.y).sort((a, b) => a.y - b.y), s.y, s.y + s.h);
    }

    // Zebra crossings and stop lines
    ctx.fillStyle = "rgba(240, 238, 228, 0.78)";
    for (const a of across) {
      for (const d of down) {
        if (!seen(view, d.x - 40, a.y - 40, d.w + 80, a.h + 80)) continue;
        // No crossing where the street ends at the junction
        const s = stretch(d, place), up = s.y < a.y - 24, on = s.y + s.h > a.y + a.h + 24;
        for (let y = a.y + 7; y < a.y + a.h - 8; y += 15) {
          ctx.fillRect(d.x - 24, y, 19, 8);
          ctx.fillRect(d.x + d.w + 5, y, 19, 8);
        }
        for (let x = d.x + 7; x < d.x + d.w - 8; x += 15) {
          if (up) ctx.fillRect(x, a.y - 24, 8, 19);
          if (on) ctx.fillRect(x, a.y + a.h + 5, 8, 19);
        }
        ctx.fillRect(d.x - 32, a.y + a.h / 2 + 5, 4, a.h / 2 - 9);
        ctx.fillRect(d.x + d.w + 28, a.y + 4, 4, a.h / 2 - 9);
        if (up) ctx.fillRect(d.x + 4, a.y - 32, d.w / 2 - 9, 4);
        if (on) ctx.fillRect(d.x + d.w / 2 + 5, a.y + a.h + 28, d.w / 2 - 9, 4);
      }
    }

    // Arrows for which side to drive on: the wrong one puts you at fault
    ctx.fillStyle = "rgba(240, 238, 228, 0.42)";
    const arrow = (x, y, angle) => {
      if (!seen(view, x - 20, y - 20, 40, 40)) return;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.fillRect(-16, -2, 20, 4);
      ctx.beginPath();
      ctx.moveTo(4, -7); ctx.lineTo(16, 0); ctx.lineTo(4, 7);
      ctx.fill();
      ctx.restore();
    };
    for (const r of world.roads.filter(isAcross)) {
      for (let x = r.x + 200; x < r.x + r.w - 100; x += 370) {
        arrow(x, r.y + r.h * 0.72, 0);
        arrow(x, r.y + r.h * 0.28, Math.PI);
      }
    }
    for (const r of down) {
      for (let y = r.y + 170; y < r.y + r.h - 100; y += 370) {
        arrow(r.x + r.w * 0.28, y, Math.PI / 2);
        arrow(r.x + r.w * 0.72, y, -Math.PI / 2);
      }
    }
  }

  function puddles(ctx, world, env, view) {
    const spots = once(`puddles:${world.place.id}:${world.place.w}`, () => {
      const rnd = seeded("puddles"), list = [];
      for (const r of world.roads) {
        for (let i = 0; i < 16; i++) list.push({ x: r.x + rnd() * r.w, y: r.y + rnd() * r.h, r: 9 + rnd() * 17, phase: rnd() * 3 });
      }
      return list;
    });
    for (const p of spots) {
      if (!seen(view, p.x - 40, p.y - 40, 80, 80)) continue;
      ctx.fillStyle = `rgba(150, 178, 204, ${(env.wet * 0.3).toFixed(3)})`;
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, p.r * 1.35, p.r * 0.72, 0.2, 0, TAU);
      ctx.fill();
      if (env.raining) {
        const t = (env.time * 0.9 + p.phase) % 1;
        ctx.strokeStyle = `rgba(225, 238, 250, ${((1 - t) * 0.5).toFixed(3)})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.ellipse(p.x + p.phase * 3 - 4, p.y, t * p.r * 0.8, t * p.r * 0.45, 0, 0, TAU);
        ctx.stroke();
      }
    }
  }

  // Bushes and flower beds between the buildings, all kept off roads and lots
  function plants(ctx, world, env, view) {
    const list = once(`plants:${world.place.id}:${world.place.w}`, () => {
      const { place } = world;
      const rnd = seeded("plants"), spots = [];
      const taken = [...world.roads.map((r) => ({ ...r, pad: 34 })), ...world.buildings.map((b) => ({ ...b, pad: 30 })), ...world.lots.map((b) => ({ ...b, pad: 24 })), ...world.barriers.map((b) => (b.kind === "sea" ? { x: b.x, y: 1025, w: b.w, h: 900, pad: 0 } : { ...b, pad: 30 }))];
      const doors = [...world.buildings, ...world.lots].map((b) => b.door);
      doors.push(world.driveway, world.garage, { x: world.garage.x, y: 1000 }, { x: world.driveway.x, y: 390 });
      for (let i = 0; i < 900 && spots.length < 190; i++) {
        const x = place.x + 20 + rnd() * (place.w - 40), y = place.y + 20 + rnd() * (place.h - 40);
        if (taken.some((t) => x > t.x - t.pad && x < t.x + t.w + t.pad && y > t.y - t.pad && y < t.y + t.h + t.pad)) continue;
        if (doors.some((d) => Math.hypot(d.x - x, d.y - y) < 70)) continue;
        spots.push({ x, y, bush: rnd() < 0.35, s: 0.8 + rnd() * 0.5, hue: Math.floor(rnd() * 4) });
      }
      return spots;
    });
    const petals = ["#f4d35e", "#f28aa0", "#ffffff", "#b79ae0"];
    const leaf = { spring: "#4f8f49", summer: "#467f41", autumn: "#a4703a", winter: "#6f6a54" }[env.season];
    for (const p of list) {
      if (!seen(view, p.x - 20, p.y - 20, 40, 40)) continue;
      if (p.bush) {
        ctx.fillStyle = "rgba(20, 28, 18, 0.22)";
        ctx.beginPath(); ctx.ellipse(p.x + 3, p.y + 5, 13 * p.s, 9 * p.s, 0, 0, TAU); ctx.fill();
        ctx.fillStyle = leaf;
        for (const [dx, dy, r] of [[-6, 1, 7], [6, 2, 7], [0, -3, 8.5]]) { ctx.beginPath(); ctx.arc(p.x + dx * p.s, p.y + dy * p.s, r * p.s, 0, TAU); ctx.fill(); }
        ctx.fillStyle = env.snow > 0.3 ? "rgba(245, 248, 252, 0.85)" : "rgba(255, 255, 220, 0.14)";
        ctx.beginPath(); ctx.arc(p.x - 2, p.y - 5 * p.s, 6 * p.s, 0, TAU); ctx.fill();
      } else if (env.season !== "winter" && env.snow < 0.2) {
        for (let i = 0; i < 6; i++) {
          const x = p.x + Math.cos(i * 2.4) * (3 + i * 1.7) * p.s, y = p.y + Math.sin(i * 2.4) * (2 + i * 1.2) * p.s;
          ctx.fillStyle = env.season === "autumn" ? ["#c9772f", "#b5522c", "#d9a63c"][i % 3] : petals[(p.hue + (i % 2)) % 4];
          ctx.beginPath(); ctx.arc(x, y, 1.9, 0, TAU); ctx.fill();
        }
      }
    }
  }

  // Walks from the sidewalk to each door, the driveway and the tow lot
  function paths(ctx, world, buildings, env) {
    ctx.fillStyle = concrete(ctx);
    for (const b of buildings) {
      const south = b.door.y > b.y;
      if (south) ctx.fillRect(b.door.x - 13, b.y + b.h - 2, 26, b.door.y - b.y - b.h + 24);
      else ctx.fillRect(b.door.x - 13, b.door.y - 26, 26, b.y - b.door.y + 30);
    }
    if (world.place.theme !== "town") return;
    ctx.fillRect(world.driveway.x - 26, world.driveway.y - 62, 52, 139);
    ctx.strokeStyle = "rgba(92, 84, 70, 0.45)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let y = world.driveway.y - 20; y < 405; y += 42) { ctx.moveTo(world.driveway.x - 26, y); ctx.lineTo(world.driveway.x + 26, y); }
    ctx.stroke();
    const lot = world.garage;
    ctx.fillStyle = asphalt(ctx);
    ctx.fillRect(lot.x - 44, lot.y - 82, 88, 229);
    ctx.strokeStyle = "rgba(240, 238, 228, 0.55)";
    ctx.lineWidth = 2;
    ctx.strokeRect(lot.x - 30, lot.y - 46, 60, 92);
    ctx.fillStyle = "#e8c468";
    ctx.font = `900 11px ${FONT}`;
    ctx.textAlign = "center";
    ctx.fillText("TOW LOT", lot.x, lot.y - 62);
    if (env.snow > 0.1) {
      ctx.fillStyle = `rgba(238, 243, 250, ${(env.snow * 0.4).toFixed(3)})`;
      ctx.fillRect(world.driveway.x - 26, world.driveway.y - 62, 52, 139);
      ctx.fillRect(lot.x - 44, lot.y - 82, 88, 229);
    }
  }

  function pothole(ctx, p) {
    const rnd = seeded(p.id), size = 8 + (100 - p.c) * 0.09;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.strokeStyle = "rgba(18, 19, 22, 0.75)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU + rnd();
      ctx.moveTo(Math.cos(a) * size * 0.8, Math.sin(a) * size * 0.6);
      ctx.lineTo(Math.cos(a) * size * 1.5, Math.sin(a) * size * 1.1);
      ctx.lineTo(Math.cos(a + 0.25) * size * 1.9, Math.sin(a + 0.25) * size * 1.5);
    }
    ctx.stroke();
    const blob = (k, color) => {
      const r2 = seeded(p.id + "rim");
      ctx.fillStyle = color;
      ctx.beginPath();
      for (let i = 0; i < 11; i++) {
        const a = (i / 11) * TAU, r = size * k * (0.8 + r2() * 0.35);
        ctx.lineTo(Math.cos(a) * r * 1.2, Math.sin(a) * r * 0.85);
      }
      ctx.closePath();
      ctx.fill();
    };
    blob(1.12, "#6d7075");
    blob(1, "#1c1d20");
    ctx.translate(1, 1.6);
    blob(0.66, "#3a342d");
    ctx.restore();
  }

  // Cones and a barrier around a job on the street
  function workZone(ctx, x, y) {
    for (const [dx, dy] of [[-30, -16], [30, -16], [-30, 18], [30, 18]]) {
      ctx.fillStyle = "rgba(0, 0, 0, 0.25)";
      ctx.beginPath(); ctx.ellipse(x + dx + 2, y + dy + 3, 6, 4, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = "#e8702a";
      ctx.beginPath(); ctx.arc(x + dx, y + dy, 5, 0, TAU); ctx.fill();
      ctx.fillStyle = "#fff4e0";
      ctx.beginPath(); ctx.arc(x + dx, y + dy, 3, 0, TAU); ctx.fill();
      ctx.fillStyle = "#e8702a";
      ctx.beginPath(); ctx.arc(x + dx, y + dy, 1.5, 0, TAU); ctx.fill();
    }
  }

  // ---------------------------------------------------------------- shadows
  // The outline swept by a box of some height, so shadows swing with the sun.
  function boxShadow(ctx, env, x, y, w, h, height) {
    const dx = env.sun.x * height, dy = env.sun.y * height;
    const near = dx >= 0 ? x : x + w, far = dx >= 0 ? x + w : x;
    ctx.fillStyle = `rgba(16, 20, 34, ${env.sun.dark.toFixed(3)})`;
    ctx.beginPath();
    ctx.moveTo(near, y);
    ctx.lineTo(far, y);
    ctx.lineTo(far + dx, y + dy);
    ctx.lineTo(far + dx, y + h + dy);
    ctx.lineTo(near + dx, y + h + dy);
    ctx.lineTo(near, y + h);
    ctx.closePath();
    ctx.fill();
  }

  // ---------------------------------------------------------------- buildings
  const FRONT = 46; // Height of the wall we see below the roof
  const MARGIN = 46; // Room in the sprite for awnings and signs
  const PAINT = [
    null,
    { wall: "#e6cf9a", roof: "#5c6f5a", trim: "#fffaf0" },
    { wall: "#a9c7c0", roof: "#7a4b3f", trim: "#fff6df" },
    { wall: "#dca88f", roof: "#48566b", trim: "#fdf3e4" },
  ];
  const isHouse = (b) => b.type === "home" || b.type === "mailbox";
  const isOpen = (type) => type === "road" || type === "park" || type === "ballpark" || type === "drive_in";

  function coat(b, paint, tier) {
    const p = PAINT[paint || 0];
    if (p) return p;
    if (b.type === "home" && tier === 1) return { wall: "#efe3c4", roof: "#4e7a78", trim: "#ffffff" };
    if (b.type === "home" && tier >= 2) return { wall: "#e9ece8", roof: "#cfd4cf", trim: "#d9793f" };
    return { wall: b.color, roof: b.roof, trim: b.trim };
  }

  // Everything but shadows and light, drawn once and reused until it changes.
  const sprites = new Map();
  function building(ctx, b, env, state, scale) {
    const c = Math.ceil(state.c / 12);
    const lit = env.dark > 0.35 && state.c > 25;
    const snow = Math.round(env.snow * 4);
    const key = [c, state.paint || 0, lit ? 1 : 0, snow, state.tier || 0, scale].join();
    let s = sprites.get(b.id);
    if (!s || s.key !== key) {
      s = { key, image: canvas((b.w + MARGIN * 2) * scale, (b.h + MARGIN * 2) * scale) };
      const g = s.image.getContext("2d");
      g.scale(scale, scale);
      g.translate(MARGIN - b.x, MARGIN - b.y);
      paintBuilding(g, b, { ...state, lit, snow: snow / 4 });
      sprites.set(b.id, s);
    }
    boxShadow(ctx, env, b.x, b.y + 8, b.w, b.h - 8, isHouse(b) ? 26 : 38);
    ctx.drawImage(s.image, b.x - MARGIN, b.y - MARGIN, b.w + MARGIN * 2, b.h + MARGIN * 2);
  }

  function fitText(g, text, x, y, width, size, weight = 900, italic = "") {
    let px = size;
    do g.font = `${italic} ${weight} ${px}px ${FONT}`; while (g.measureText(text).width > width && --px > 7);
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(text, x, y);
    g.textBaseline = "alphabetic";
  }

  function windowPane(g, x, y, w, h, lit, boarded, trim) {
    g.fillStyle = trim;
    g.fillRect(x - 2.5, y - 2.5, w + 5, h + 5);
    const glass = g.createLinearGradient(x, y, x + w, y + h);
    if (lit) { glass.addColorStop(0, "#ffe9a8"); glass.addColorStop(1, "#ffbf5c"); }
    else { glass.addColorStop(0, "#a9cfdc"); glass.addColorStop(0.5, "#5c8296"); glass.addColorStop(1, "#7fa8b8"); }
    g.fillStyle = glass;
    g.fillRect(x, y, w, h);
    if (!lit) {
      g.fillStyle = "rgba(255, 255, 255, 0.35)";
      g.beginPath(); g.moveTo(x + w * 0.15, y); g.lineTo(x + w * 0.4, y); g.lineTo(x + w * 0.1, y + h); g.lineTo(x, y + h); g.lineTo(x, y + h * 0.5); g.fill();
    }
    g.strokeStyle = trim;
    g.lineWidth = 1.4;
    g.beginPath();
    for (let i = 1; i < Math.round(w / 16); i++) { const px = x + (w * i) / Math.round(w / 16); g.moveTo(px, y); g.lineTo(px, y + h); }
    g.stroke();
    if (boarded) {
      g.fillStyle = "#9b7748";
      g.strokeStyle = "#5d4527";
      g.lineWidth = 0.8;
      for (const [dy, tilt] of [[0.1, 0.05], [0.42, -0.04], [0.72, 0.03]]) {
        g.save();
        g.translate(x + w / 2, y + h * dy + 3);
        g.rotate(tilt);
        g.fillRect(-w / 2 - 4, -3, w + 8, 6);
        g.strokeRect(-w / 2 - 4, -3, w + 8, 6);
        g.restore();
      }
    }
  }

  function door(g, x, y, h, color, lit) {
    g.fillStyle = "rgba(0, 0, 0, 0.3)";
    g.fillRect(x - 13, y - h - 2, 26, h + 2);
    g.fillStyle = color;
    g.fillRect(x - 11, y - h, 22, h);
    g.fillStyle = lit ? "#ffd98a" : "#86aebd";
    g.fillRect(x - 7, y - h + 4, 14, h * 0.4);
    g.fillStyle = "#f0d27a";
    g.beginPath(); g.arc(x + 7, y - h * 0.4, 1.6, 0, TAU); g.fill();
  }

  function awning(g, x, y, w, a, b) {
    g.fillStyle = "rgba(0, 0, 0, 0.25)";
    g.fillRect(x + 2, y + 12, w, 5);
    const stripes = Math.max(4, Math.round(w / 12)), sw = w / stripes;
    for (let i = 0; i < stripes; i++) {
      g.fillStyle = i % 2 ? b : a;
      g.beginPath();
      g.moveTo(x + i * sw, y);
      g.lineTo(x + (i + 1) * sw, y);
      g.lineTo(x + (i + 1) * sw, y + 11);
      g.arc(x + (i + 0.5) * sw, y + 11, sw / 2, 0, Math.PI);
      g.closePath();
      g.fill();
    }
  }

  // Neon tubing or a painted board
  function sign(g, text, x, y, w, h, o) {
    g.fillStyle = "rgba(0, 0, 0, 0.32)";
    box(g, x - w / 2 + 3, y - h / 2 + 4, w, h, 5); g.fill();
    g.fillStyle = o.back;
    g.strokeStyle = o.edge;
    g.lineWidth = 2.5;
    box(g, x - w / 2, y - h / 2, w, h, 5); g.fill(); g.stroke();
    if (o.lit && o.neon) { g.shadowColor = o.neon; g.shadowBlur = 14; g.fillStyle = shade(o.neon, 0.55); }
    else g.fillStyle = o.ink;
    fitText(g, text, x, y + 1, w - 16, h * 0.56, 900, o.italic ? "italic" : "");
    g.shadowBlur = 0;
    g.shadowColor = "transparent";
  }

  function shingles(g, x, y, w, h, color) {
    g.save();
    box(g, x, y, w, h); g.clip();
    g.strokeStyle = shade(color, -0.22);
    g.lineWidth = 1;
    g.beginPath();
    for (let row = 0, py = y + 7; py < y + h; py += 7, row++) {
      g.moveTo(x, py); g.lineTo(x + w, py);
      for (let px = x + (row % 2 ? 6 : 0); px < x + w; px += 12) { g.moveTo(px, py - 7); g.lineTo(px, py); }
    }
    g.globalAlpha = 0.6;
    g.stroke();
    g.restore();
  }

  function chimney(g, x, y) {
    g.fillStyle = "rgba(0, 0, 0, 0.3)"; g.fillRect(x + 3, y + 4, 18, 18);
    g.fillStyle = "#9a5444"; g.fillRect(x, y, 18, 18);
    g.strokeStyle = "#6d372b"; g.lineWidth = 1; g.strokeRect(x, y, 18, 18);
    g.fillStyle = "#241a18"; g.fillRect(x + 5, y + 5, 8, 8);
  }

  function chimneys(b) {
    if (b.type === "factory") return [[b.x + 60, b.y + 40], [b.x + 112, b.y + 40]];
    if (isHouse(b)) return [[b.x + b.w * 0.72 + 9, b.y + 28]];
    return [];
  }

  function roofBox(g, x, y, w, color) {
    g.fillStyle = "rgba(0, 0, 0, 0.28)"; g.fillRect(x + 4, y + 5, w, w * 0.7);
    g.fillStyle = color; g.fillRect(x, y, w, w * 0.7);
    g.strokeStyle = "rgba(0, 0, 0, 0.35)"; g.lineWidth = 1; g.strokeRect(x, y, w, w * 0.7);
    g.beginPath();
    for (let i = 1; i < 5; i++) { g.moveTo(x + (w * i) / 5, y + 3); g.lineTo(x + (w * i) / 5, y + w * 0.7 - 3); }
    g.stroke();
  }

  function paintBuilding(g, b, state) {
    const { wall, roof, trim } = coat(b, state.paint, state.tier);
    const rnd = seeded(b.id);
    const { x, y, w, h } = b;
    const wallY = y + h - FRONT, south = b.door.y > y;
    const worn = state.c;
    const gabled = isHouse(b) && !(b.type === "home" && state.tier >= 2);
    const boarded = (i) => worn < 45 && (i * 7 + b.id.length) % 3 === 0;

    // --- Front wall
    const face = g.createLinearGradient(0, wallY, 0, y + h);
    face.addColorStop(0, shade(wall, -0.24));
    face.addColorStop(0.3, wall);
    face.addColorStop(1, shade(wall, -0.12));
    g.fillStyle = face;
    g.fillRect(x + 3, wallY, w - 6, FRONT);
    g.strokeStyle = shade(wall, -0.3);
    g.lineWidth = 0.8;
    g.globalAlpha = 0.55;
    g.beginPath();
    if (["bank", "factory", "post_office", "fire_station", "works"].includes(b.type)) {
      for (let row = 0, py = wallY + 6; py < y + h; py += 6, row++) {
        g.moveTo(x + 3, py); g.lineTo(x + w - 3, py);
        for (let px = x + 3 + (row % 2 ? 7 : 0); px < x + w - 3; px += 14) { g.moveTo(px, py - 6); g.lineTo(px, py); }
      }
    } else {
      for (let py = wallY + 5; py < y + h; py += 5) { g.moveTo(x + 3, py); g.lineTo(x + w - 3, py); }
    }
    g.stroke();
    g.globalAlpha = 1;
    g.fillStyle = shade(wall, -0.45);
    g.fillRect(x + 3, y + h - 5, w - 6, 5);

    const doorX = south ? b.door.x : x + w / 2;
    if (b.type === "fire_station") {
      for (const bay of [0.2, 0.5, 0.8]) {
        const bx = x + w * bay - 30;
        g.fillStyle = trim; g.fillRect(bx - 3, wallY + 6, 66, FRONT - 6);
        g.fillStyle = "#8d2620"; g.fillRect(bx, wallY + 9, 60, FRONT - 9);
        for (let i = 0; i < 4; i++) { g.fillStyle = state.lit ? "#ffd98a" : "#7d9fae"; g.fillRect(bx + 5 + i * 13.5, wallY + 14, 10, 9); }
      }
    } else {
      const big = !isHouse(b) && b.type !== "factory";
      const ww = big ? 44 : 26, step = big ? 60 : 46;
      let i = 0;
      for (let wx = x + 20; wx + ww < x + w - 12; wx += step, i++) {
        if (Math.abs(wx + ww / 2 - doorX) < ww / 2 + 17) continue;
        windowPane(g, wx, wallY + 14, ww, FRONT - 26, state.lit && rnd() < 0.8, boarded(i), trim);
        if (isHouse(b)) {
          g.fillStyle = shade(roof, -0.1);
          g.fillRect(wx - 8, wallY + 12, 5, FRONT - 22);
          g.fillRect(wx + ww + 3, wallY + 12, 5, FRONT - 22);
        }
      }
      door(g, doorX, y + h - 1, FRONT - 14, isHouse(b) ? shade(roof, -0.15) : "#5a3a2a", state.lit);
      if (["diner", "pie_shop", "post_office", "dealership", "clothing", "grill", "boathouse"].includes(b.type)) awning(g, x + 12, wallY + 2, w - 24, b.type === "diner" ? "#d94848" : trim, b.type === "diner" ? "#fff6e6" : shade(wall, -0.15));
    }
    if (b.type === "bank") {
      for (let i = 0; i <= 6; i++) {
        const px = x + 14 + ((w - 40) * i) / 6;
        const col = g.createLinearGradient(px, 0, px + 12, 0);
        col.addColorStop(0, "#f4efe0"); col.addColorStop(1, "#a59d88");
        g.fillStyle = col;
        g.fillRect(px, wallY, 12, FRONT);
      }
    }
    if (b.type === "diner") {
      for (let i = 0; i < 3; i++) { g.fillStyle = i % 2 ? "#54d1c9" : "#dfe7ec"; g.fillRect(x + 3, y + h - 12 + i * 3, w - 6, 2); }
    }

    // --- Roof
    const top = y - 4, roofH = h - FRONT + 6;
    if (gabled) {
      const over = 9, half = roofH * 0.52;
      const back = g.createLinearGradient(0, top, 0, top + half);
      back.addColorStop(0, shade(roof, -0.32)); back.addColorStop(1, shade(roof, -0.12));
      g.fillStyle = back;
      g.fillRect(x - over, top, w + over * 2, half);
      const front = g.createLinearGradient(0, top + half, 0, top + roofH + 6);
      front.addColorStop(0, shade(roof, 0.2)); front.addColorStop(1, shade(roof, -0.05));
      g.fillStyle = front;
      g.fillRect(x - over, top + half, w + over * 2, roofH - half + 6);
      shingles(g, x - over, top, w + over * 2, roofH + 6, roof);
      g.fillStyle = shade(roof, 0.35);
      g.fillRect(x - over, top + half - 2, w + over * 2, 3.5);
      g.fillStyle = trim;
      g.fillRect(x - over, top + roofH + 5, w + over * 2, 3.5);
      g.fillStyle = "rgba(0, 0, 0, 0.3)";
      g.fillRect(x + 3, top + roofH + 8.5, w - 6, 5);
      for (const [cx, cy] of chimneys(b)) chimney(g, cx - 9, cy - 9);
      if (b.type === "home" && state.tier === 1) {
        // A dormer comes with the bigger house
        g.fillStyle = shade(roof, -0.25); g.fillRect(x + 60, top + half + 8, 58, 30);
        windowPane(g, x + 72, top + half + 16, 34, 16, state.lit, false, trim);
      }
      wear(g, b, worn, rnd, top, roofH, wallY);
      roofSnow(g, x, w, top, roofH, state.snow, true);
      if (b.type === "mailbox") {
        g.fillStyle = state.snow > 0.4 ? "#4a5560" : "rgba(255, 253, 240, 0.92)";
        fitText(g, b.name, x + w * 0.4, top + half + (roofH - half) / 2 + 3, w * 0.7, 13, 800);
      }
    } else {
      g.fillStyle = shade(trim, -0.12);
      box(g, x - 3, top, w + 6, roofH + 4, 4); g.fill();
      g.strokeStyle = INK; g.lineWidth = 1.5; g.stroke();
      const flat = g.createLinearGradient(x, top, x + w, top + roofH);
      flat.addColorStop(0, shade(roof, 0.12)); flat.addColorStop(1, shade(roof, -0.12));
      g.fillStyle = flat;
      g.fillRect(x + 5, top + 8, w - 10, roofH - 14);
      g.fillStyle = "rgba(0, 0, 0, 0.22)"; // Parapet shadow
      g.fillRect(x + 5, top + 8, w - 10, 5);
      g.fillRect(x + 5, top + 8, 4, roofH - 14);
      g.save();
      box(g, x + 5, top + 8, w - 10, roofH - 14); g.clip();
      for (let i = 0; i < w * 1.6; i++) { g.fillStyle = i % 2 ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.13)"; g.fillRect(x + rnd() * w, top + rnd() * roofH, 1.6, 1.6); }
      g.restore();
      if (b.type === "factory") {
        for (let i = 0; i < 4; i++) {
          // Saw-tooth skylights
          const sx = x + 170 + i * 68;
          g.fillStyle = shade(roof, -0.25); g.fillRect(sx, top + 24, 54, roofH - 78);
          g.fillStyle = state.lit ? "#ffd98a" : "#8fb4c2"; g.fillRect(sx + 34, top + 28, 16, roofH - 86);
        }
        for (const [cx, cy] of chimneys(b)) {
          g.fillStyle = "rgba(0, 0, 0, 0.3)"; g.beginPath(); g.arc(cx + 5, cy + 7, 18, 0, TAU); g.fill();
          g.fillStyle = "#a35c48"; g.beginPath(); g.arc(cx, cy, 17, 0, TAU); g.fill();
          g.strokeStyle = "#e9dcc6"; g.lineWidth = 3; g.beginPath(); g.arc(cx, cy, 13, 0, TAU); g.stroke();
          g.fillStyle = "#1c1716"; g.beginPath(); g.arc(cx, cy, 9, 0, TAU); g.fill();
        }
      } else {
        roofBox(g, x + 26, top + 22, 32, "#aab3b8");
        roofBox(g, x + w - 62, top + 26, 28, "#98a3a9");
        g.fillStyle = "#5c6468"; g.beginPath(); g.arc(x + w - 90, top + 36, 5, 0, TAU); g.fill();
      }
      if (b.type === "clinic") {
        g.fillStyle = "#ffffff"; box(g, x + w / 2 - 20, top + 18, 40, 40, 5); g.fill();
        g.fillStyle = "#d23b3b"; g.fillRect(x + w / 2 - 5, top + 23, 10, 30); g.fillRect(x + w / 2 - 15, top + 33, 30, 10);
      }
      if (b.type === "home") {
        windowPane(g, x + 90, top + 34, 110, 26, state.lit, false, trim);
        g.fillStyle = trim; g.fillRect(x - 3, top + roofH - 2, w + 6, 6);
      }
      wear(g, b, worn, rnd, top, roofH, wallY);
      roofSnow(g, x + 5, w - 10, top + 8, roofH - 14, state.snow, false);
      if (b.type !== "home") {
        const neon = { diner: "#54e8dc", cinema: "#ff5f8f", dealership: "#6ef0ff", pie_shop: "#ff9fb8", grill: "#ffd166", inn: "#8ff0c4" }[b.type];
        const signY = south ? top + roofH - 24 : top + 30;
        sign(g, b.name.toUpperCase(), x + w / 2, signY, Math.min(w - 40, 300), 32, {
          lit: state.lit, neon, back: neon ? "#232833" : shade(roof, -0.4), edge: neon || trim, ink: "#fff8e4", italic: b.type === "diner" || b.type === "pie_shop",
        });
      }
    }

    // --- Entrances that face north
    if (!south) {
      const cx = b.door.x;
      if (b.type === "cinema") {
        g.fillStyle = "#2a2430"; box(g, cx - 92, y - 26, 184, 32, 4); g.fill();
        g.fillStyle = "#fff8e2"; box(g, cx - 84, y - 20, 168, 20, 2); g.fill();
        g.fillStyle = "#b32642"; fitText(g, "NOW: STARLIGHT SERENADE", cx, y - 9, 158, 12);
        for (let i = 0; i <= 18; i++) {
          g.fillStyle = state.lit ? "#fff2b0" : "#d8b45c";
          g.beginPath(); g.arc(cx - 88 + (176 * i) / 18, y - 24, 2.2, 0, TAU); g.arc(cx - 88 + (176 * i) / 18, y + 3, 2.2, 0, TAU); g.fill();
        }
      } else awning(g, cx - 34, y - 14, 68, trim, shade(wall, -0.1));
    }

    if (b.type === "dealership") {
      // Two pumps beside the lot
      for (const px of [x + 30, x + 70]) {
        g.fillStyle = "rgba(0, 0, 0, 0.3)"; g.fillRect(px + 3, y + h + 10, 13, 17);
        g.fillStyle = "#d94848"; box(g, px, y + h + 6, 13, 18, 3); g.fill();
        g.fillStyle = "#fff8e4"; g.fillRect(px + 2.5, y + h + 9, 8, 6);
        g.fillStyle = state.lit ? "#fff2b0" : "#f4f0e2"; g.beginPath(); g.arc(px + 6.5, y + h + 5, 5, 0, TAU); g.fill();
      }
    }

  }

  function roofSnow(g, x, w, top, roofH, amount, gabled) {
    if (amount <= 0) return;
    const lip = gabled ? 9 : 0, edge = top + roofH * (gabled ? 0.9 : 0.62), steps = Math.round(w / 30), step = (w + lip * 2) / steps;
    g.fillStyle = `rgba(246, 249, 253, ${(amount * (gabled ? 0.92 : 0.72)).toFixed(2)})`;
    g.beginPath();
    g.moveTo(x - lip, top);
    g.lineTo(x + w + lip, top);
    g.lineTo(x + w + lip, edge);
    for (let i = steps; i > 0; i--) g.quadraticCurveTo(x - lip + step * (i - 0.5), edge + (i % 2 ? 9 : -4), x - lip + step * (i - 1), edge);
    g.closePath();
    g.fill();
  }

  // Stains first, then cracks, then holes in the roof
  function wear(g, b, c, rnd, top, roofH, wallY) {
    const { x, w } = b;
    if (c > 82) return;
    const bad = (82 - c) / 77;
    for (let i = 0; i < 5 + bad * 16; i++) {
      const sx = x + 8 + rnd() * (w - 20), len = 8 + rnd() * 26;
      const run = g.createLinearGradient(0, wallY, 0, wallY + len);
      run.addColorStop(0, `rgba(58, 44, 28, ${(0.18 + bad * 0.35).toFixed(2)})`);
      run.addColorStop(1, "rgba(58, 44, 28, 0)");
      g.fillStyle = run;
      g.fillRect(sx, wallY, 3 + rnd() * 7, len);
    }
    if (c > 70) return;
    g.strokeStyle = "rgba(26, 20, 16, 0.75)";
    g.lineWidth = 1.3;
    for (let i = 0; i < 2 + bad * 7; i++) {
      let px = x + 12 + rnd() * (w - 24), py = wallY + 4 + rnd() * 12;
      g.beginPath(); g.moveTo(px, py);
      for (let k = 0; k < 4; k++) { px += rnd() * 12 - 6; py += 3 + rnd() * 6; g.lineTo(px, py); }
      g.stroke();
    }
    for (let i = 0; i < 2 + bad * 9; i++) {
      const px = x + 14 + rnd() * (w - 50), py = top + 16 + rnd() * (roofH - 44), s = 7 + rnd() * 13;
      g.fillStyle = i % 3 ? "#5a4632" : "#191310";
      g.beginPath();
      for (let k = 0; k < 7; k++) { const a = (k / 7) * TAU, r = s * (0.65 + rnd() * 0.5); g.lineTo(px + s + Math.cos(a) * r, py + Math.sin(a) * r * 0.7); }
      g.closePath(); g.fill();
    }
    if (c < 45) {
      // A tarpaulin over the worst of it
      const px = x + w * 0.55, py = top + roofH * 0.3;
      g.fillStyle = "#3f6fa3"; g.beginPath(); g.moveTo(px, py); g.lineTo(px + 62, py + 5); g.lineTo(px + 57, py + 42); g.lineTo(px - 5, py + 37); g.closePath(); g.fill();
      g.strokeStyle = "rgba(255, 255, 255, 0.4)"; g.lineWidth = 1; g.stroke();
      g.beginPath(); g.moveTo(px + 20, py + 2); g.lineTo(px + 14, py + 39); g.stroke();
    }
  }

  function scaffold(ctx, b) {
    const y = b.y + b.h - FRONT + 6, half = Math.min(72, b.w / 2 - 6), cx = b.door.x + (b.door.x + 80 < b.x + b.w ? 40 : -40);
    const base = b.door.y > b.y ? b.y + b.h + 8 : b.y + b.h + 6;
    ctx.strokeStyle = "#c9a15b";
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let i = 0; i <= 3; i++) { const px = cx - half + (half * 2 * i) / 3; ctx.moveTo(px, y - 26); ctx.lineTo(px, base); }
    ctx.stroke();
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let i = 0; i < 3; i++) { const px = cx - half + (half * 2 * i) / 3; ctx.moveTo(px, y - 20); ctx.lineTo(px + (half * 2) / 3, base); }
    ctx.stroke();
    ctx.fillStyle = "#b98a4e";
    ctx.fillRect(cx - half - 6, y - 10, half * 2 + 12, 6);
    ctx.fillRect(cx - half - 6, y + 14, half * 2 + 12, 6);
  }

  // ---------------------------------------------------------------- open places
  function park(ctx, b, env, state) {
    ctx.save();
    box(ctx, b.x, b.y, b.w, b.h, 24); ctx.clip();
    ctx.fillStyle = env.snow > 0.5 ? "rgba(255, 255, 255, 0.25)" : "rgba(60, 130, 58, 0.35)";
    ctx.fillRect(b.x, b.y, b.w, b.h);
    const gx = b.x + b.w / 2, gy = b.y + b.h / 2;
    ctx.strokeStyle = "#cdbf9c";
    ctx.lineWidth = 20;
    ctx.beginPath();
    ctx.moveTo(gx, b.y - 10); ctx.lineTo(gx, b.y + b.h + 10);
    ctx.moveTo(b.x - 10, gy); ctx.lineTo(b.x + b.w + 10, gy);
    ctx.stroke();
    ctx.lineWidth = 16;
    ctx.beginPath(); ctx.arc(gx, gy, 84, 0, TAU); ctx.stroke();
    if (env.season !== "winter") {
      const colors = env.season === "autumn" ? ["#c9772f", "#d9a63c"] : ["#f28aa0", "#f4d35e", "#ffffff"];
      for (let i = 0; i < 40; i++) {
        const a = (i / 40) * TAU, r = 100 + (i % 2) * 6;
        if (Math.abs(Math.sin(a * 2)) < 0.26) continue;
        ctx.fillStyle = colors[i % colors.length];
        ctx.beginPath(); ctx.arc(gx + Math.cos(a) * r, gy + Math.sin(a) * r, 3, 0, TAU); ctx.fill();
      }
    }
    ctx.restore();
    ctx.strokeStyle = "#e9dfc6"; ctx.lineWidth = 5;
    box(ctx, b.x, b.y, b.w, b.h, 24); ctx.stroke();
    for (const [dx, dy] of [[-112, -28], [112, -28], [-112, 30], [112, 30]]) {
      ctx.fillStyle = "rgba(0, 0, 0, 0.25)"; ctx.fillRect(gx + dx - 15, gy + dy - 2, 34, 11);
      ctx.fillStyle = "#8a5e38"; ctx.fillRect(gx + dx - 17, gy + dy - 5, 34, 4); ctx.fillRect(gx + dx - 17, gy + dy, 34, 4);
    }
    // Gazebo roof: eight panels lit from the sun's side
    const R = 56;
    ctx.fillStyle = `rgba(16, 20, 34, ${env.sun.dark.toFixed(3)})`;
    ctx.beginPath(); ctx.arc(gx + env.sun.x * 30, gy + env.sun.y * 30, R, 0, TAU); ctx.fill();
    const light = Math.atan2(-env.sun.y, -env.sun.x);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU + Math.PI / 8, mid = a + Math.PI / 8;
      ctx.fillStyle = shade(state.c < 50 ? "#b5a98e" : "#efe6d0", Math.cos(mid - light) * 0.16 - 0.1);
      ctx.beginPath(); ctx.moveTo(gx, gy);
      ctx.lineTo(gx + Math.cos(a) * R, gy + Math.sin(a) * R);
      ctx.lineTo(gx + Math.cos(a + Math.PI / 4) * R, gy + Math.sin(a + Math.PI / 4) * R);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = "rgba(120, 96, 50, 0.6)"; ctx.lineWidth = 1.5; ctx.stroke();
    }
    if (env.snow > 0.2) { ctx.fillStyle = `rgba(250, 252, 255, ${(env.snow * 0.8).toFixed(2)})`; ctx.beginPath(); ctx.arc(gx, gy, R * 0.8, 0, TAU); ctx.fill(); }
    ctx.fillStyle = "#c8a24a"; ctx.beginPath(); ctx.arc(gx, gy, 7, 0, TAU); ctx.fill();
  }

  function ballpark(ctx, b) {
    const hx = b.x + b.w / 2, hy = b.y + b.h - 40;
    ctx.save();
    box(ctx, b.x, b.y, b.w, b.h, 10); ctx.clip();
    ctx.fillStyle = "rgba(60, 130, 58, 0.45)"; ctx.fillRect(b.x, b.y, b.w, b.h);
    ctx.fillStyle = "rgba(255, 255, 230, 0.09)";
    for (let i = 0; i < b.w; i += 50) ctx.fillRect(b.x + i, b.y, 25, b.h);
    ctx.fillStyle = "#b98352";
    ctx.beginPath(); ctx.moveTo(hx, hy + 14); ctx.arc(hx, hy - 60, 104, Math.PI * 0.86, Math.PI * 0.14); ctx.closePath(); ctx.fill();
    ctx.save();
    ctx.translate(hx, hy - 70); ctx.rotate(Math.PI / 4);
    ctx.fillStyle = "#6aa25a"; ctx.fillRect(-42, -42, 84, 84);
    ctx.fillStyle = "#ffffff";
    for (const [px, py] of [[-46, -46], [46, -46], [-46, 46], [46, 46]]) ctx.fillRect(px - 4, py - 4, 8, 8);
    ctx.restore();
    ctx.fillStyle = "#b98352"; ctx.beginPath(); ctx.arc(hx, hy - 70, 10, 0, TAU); ctx.fill();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.85)"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(b.x + 20, b.y + 50); ctx.lineTo(hx, hy); ctx.lineTo(b.x + b.w - 20, b.y + 50); ctx.stroke();
    ctx.restore();
    ctx.strokeStyle = "#2f5b3f"; ctx.lineWidth = 6;
    box(ctx, b.x, b.y, b.w, b.h, 10); ctx.stroke();
    for (const bx of [b.x + 14, b.x + b.w - 66]) for (let i = 0; i < 4; i++) { ctx.fillStyle = i % 2 ? "#c9ced2" : "#8f979d"; ctx.fillRect(bx, b.y + b.h - 78 + i * 13, 52, 11); }
    sign(ctx, b.name.toUpperCase(), hx, b.y + 20, 210, 24, { back: "#27503a", edge: "#f2ead7", ink: "#fff8e4" });
  }

  function driveIn(ctx, b, env) {
    ctx.fillStyle = asphalt(ctx);
    box(ctx, b.x, b.y, b.w, b.h, 8); ctx.fill();
    ctx.strokeStyle = "rgba(240, 238, 228, 0.5)"; ctx.lineWidth = 2;
    for (let row = 0; row < 3; row++) {
      ctx.beginPath();
      for (let i = 0; i <= 11; i++) { const x = b.x + 30 + i * 42, y = b.y + 26 + row * 58; ctx.moveTo(x, y); ctx.lineTo(x, y + 36); }
      ctx.stroke();
      for (let i = 0; i < 11; i += 2) { ctx.fillStyle = "#d8dde0"; ctx.fillRect(b.x + 70 + i * 42, b.y + 40 + row * 58, 4, 12); }
    }
    // The screen, its back to the south
    const sx = b.x + b.w / 2 - 150, sy = b.y + b.h - 66;
    boxShadow(ctx, env, sx, sy + 30, 300, 20, 40);
    ctx.fillStyle = "#2a2d36"; ctx.fillRect(sx - 6, sy - 4, 312, 54);
    if (env.dark > 0.35) {
      const t = Math.sin(env.time * 1.7) * 0.5 + 0.5, film = ctx.createLinearGradient(sx, 0, sx + 300, 0);
      film.addColorStop(0, `rgb(${Math.round(110 + t * 90)}, 130, 190)`);
      film.addColorStop(1, `rgb(210, ${Math.round(130 + t * 70)}, 120)`);
      ctx.fillStyle = film;
    } else ctx.fillStyle = "#f1eee2";
    ctx.fillRect(sx, sy, 300, 44);
    sign(ctx, b.name.toUpperCase(), b.x + 120, b.y + b.h - 26, 200, 26, { back: "#232833", edge: "#f5d061", ink: "#fff8e4", neon: "#ffd75e", lit: env.dark > 0.35 });
  }

  // ---------------------------------------------------------------- building sites
  function site(ctx, lot, work, isNext, env, roads) {
    const { x, y, w, h } = lot;
    const open = isOpen(lot.type);
    ctx.fillStyle = env.snow > 0.4 ? "rgba(214, 208, 200, 0.7)" : "rgba(150, 116, 78, 0.55)";
    if (work > 0) { box(ctx, x - 8, y - 8, w + 16, h + 16, 12); ctx.fill(); }
    if (work <= 0) {
      // Survey stakes and string
      ctx.strokeStyle = "rgba(255, 244, 214, 0.75)"; ctx.lineWidth = 1.2;
      ctx.setLineDash([6, 5]); ctx.strokeRect(x, y, w, h); ctx.setLineDash([]);
      for (const [px, py] of [[x, y], [x + w, y], [x, y + h], [x + w, y + h]]) {
        ctx.fillStyle = "#c79a5c"; ctx.fillRect(px - 2, py - 7, 4, 13);
        ctx.fillStyle = "#e8702a"; ctx.fillRect(px + 2, py - 7, 8, 5);
      }
    } else if (open) {
      const done = Math.min(1, work / 100);
      ctx.fillStyle = lot.type === "ballpark" ? "rgba(90, 150, 80, 0.7)" : "#50555c";
      ctx.fillRect(x + 6, y + 6, (w - 12) * done, h - 12);
      ctx.strokeStyle = "#7a5c36"; ctx.lineWidth = 4; ctx.setLineDash([4, 22]); ctx.strokeRect(x, y, w, h); ctx.setLineDash([]);
    } else {
      // Foundation, then studs, then rafters and roof boards
      const slab = Math.min(1, work / 22);
      ctx.fillStyle = "#6b5236"; ctx.fillRect(x, y, w, h);
      ctx.fillStyle = concrete(ctx); ctx.fillRect(x + 6, y + 6, (w - 12) * slab, h - 12);
      if (work > 22) {
        const walls = Math.min(1, (work - 22) / 28), wood = "#d9b277";
        boxShadow(ctx, env, x + 6, y + 6, w - 12, h - 12, 22 * walls);
        ctx.fillStyle = concrete(ctx); ctx.fillRect(x + 6, y + 6, w - 12, h - 12);
        ctx.strokeStyle = shade(wood, -0.25); ctx.lineWidth = 7; ctx.strokeRect(x + 10, y + 10, w - 20, h - 20);
        ctx.strokeStyle = wood; ctx.lineWidth = 4; ctx.strokeRect(x + 10, y + 10 - 3 * walls, w - 20, h - 20);
        ctx.beginPath(); ctx.moveTo(x + w * 0.55, y + 10); ctx.lineTo(x + w * 0.55, y + h - 10); ctx.moveTo(x + 10, y + h * 0.5); ctx.lineTo(x + w * 0.55, y + h * 0.5); ctx.stroke();
        const wallY = y + h - FRONT;
        for (let px = x + 12; px < x + 12 + (w - 24) * walls; px += 18) {
          ctx.fillStyle = shade(wood, -0.12); ctx.fillRect(px, wallY + 6, 5, FRONT - 6);
          ctx.fillStyle = wood; ctx.fillRect(px, wallY + 6, 2.5, FRONT - 6);
        }
        ctx.fillStyle = wood; ctx.fillRect(x + 8, wallY + 2, (w - 16) * walls, 5);
      }
      if (work > 50) {
        const rafters = Math.min(1, (work - 50) / 22), roofH = h - FRONT + 6;
        ctx.strokeStyle = "#c2955a"; ctx.lineWidth = 5;
        ctx.beginPath();
        for (let px = x + 8; px < x + 8 + (w - 16) * rafters; px += 20) { ctx.moveTo(px, y); ctx.lineTo(px, y + roofH); }
        ctx.moveTo(x, y + roofH / 2); ctx.lineTo(x + w * rafters, y + roofH / 2);
        ctx.stroke();
        if (work > 72) {
          const boards = Math.min(1, (work - 72) / 26), bw = w * boards;
          ctx.fillStyle = shade(lot.roof, 0.05); ctx.fillRect(x - 4, y - 4, bw + 8, roofH + 6);
          shingles(ctx, x - 4, y - 4, bw + 8, roofH + 6, lot.roof);
          ctx.fillStyle = shade(lot.color, -0.05); ctx.fillRect(x + 4, y + h - FRONT + 6, (w - 8) * boards, FRONT - 10);
        }
      }
    }
    if (work > 0) {
      // Lumber and a sawhorse beside the plot
      const tight = roads.some((r) => x + w + 76 > r.x && x + w < r.x && r.h > r.w);
      const px = tight ? x - 62 : x + w + 14; // Whichever side is clear of the road
      for (let i = 0; i < 4; i++) { ctx.fillStyle = i % 2 ? "#d9b277" : "#c39a60"; ctx.fillRect(px, y + h - 44 + i * 7, 46, 6); }
      ctx.fillStyle = "#7f7466"; ctx.beginPath(); ctx.ellipse(px + 20, y + h - 68, 20, 12, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = "#978b7a"; ctx.beginPath(); ctx.ellipse(px + 18, y + h - 72, 13, 8, 0, 0, TAU); ctx.fill();
    }
    // A board that says what is coming
    const by = lot.door.y > y ? y + h + 14 : y + 24, bx = x + w / 2;
    if (work < 22 || open) {
      ctx.fillStyle = "#7a5c36"; ctx.fillRect(bx - 58, by + 10, 5, 22); ctx.fillRect(bx + 53, by + 10, 5, 22);
      ctx.fillStyle = "rgba(0, 0, 0, 0.28)"; ctx.fillRect(bx - 77, by - 13, 160, 36);
      ctx.fillStyle = "#fff8e4"; ctx.strokeStyle = INK; ctx.lineWidth = 2;
      ctx.fillRect(bx - 80, by - 17, 160, 36); ctx.strokeRect(bx - 80, by - 17, 160, 36);
      ctx.fillStyle = isNext ? "#b32f2f" : "#5c6672"; fitText(ctx, isNext ? "COMING SOON" : "PLANNED", bx, by - 8, 144, 10, 800);
      ctx.fillStyle = INK; fitText(ctx, lot.name, bx, by + 7, 146, 14);
    }
  }

  // ---------------------------------------------------------------- trees
  const LEAVES = {
    spring: [["#5b9b4b", "#7dbb62", "#a5d684"], ["#d98aa6", "#f0aec4", "#ffd6e2"]],
    summer: [["#3f7f3d", "#5a9c4d", "#7db865"], ["#4a8a44", "#63a552", "#8cc273"]],
    autumn: [["#a8481f", "#d2702c", "#efa148"], ["#a07a1c", "#d0a22f", "#efcb5c"]],
  };

  function crown(season, variant) {
    return once(`crown:${season}:${variant}`, () => {
      const S = 240, c = canvas(S, S), g = c.getContext("2d"), rnd = seeded(`crown${variant}`);
      g.translate(S / 2, S / 2);
      if (season === "winter") {
        g.lineCap = "round";
        const branch = (x, y, a, len, width) => {
          if (width < 1) return;
          const x2 = x + Math.cos(a) * len, y2 = y + Math.sin(a) * len;
          g.strokeStyle = "#5d4836"; g.lineWidth = width;
          g.beginPath(); g.moveTo(x, y); g.lineTo(x2, y2); g.stroke();
          branch(x2, y2, a - 0.35 - rnd() * 0.3, len * 0.72, width * 0.62);
          branch(x2, y2, a + 0.35 + rnd() * 0.3, len * 0.72, width * 0.62);
        };
        for (let i = 0; i < 6; i++) branch(0, 0, (i / 6) * TAU + rnd() * 0.5, 34, 8);
        return c;
      }
      const [dark, mid, light] = LEAVES[season][variant % 2];
      const blobs = [];
      for (let i = 0; i < 26; i++) { const a = rnd() * TAU, r = Math.sqrt(rnd()) * 66; blobs.push([Math.cos(a) * r, Math.sin(a) * r, 20 + rnd() * 18]); }
      const layer = (color, dx, dy, k) => { g.fillStyle = color; for (const [x, y, r] of blobs) { g.beginPath(); g.arc(x * k + dx, y * k + dy, r * (k === 1 ? 1 : 0.75), 0, TAU); g.fill(); } };
      layer(dark, 3, 5, 1);
      layer(mid, -4, -5, 0.9);
      layer(light, -13, -15, 0.62);
      for (let i = 0; i < 420; i++) {
        const a = rnd() * TAU, r = Math.sqrt(rnd()) * 92;
        g.fillStyle = [dark, mid, light][i % 3]; g.globalAlpha = 0.55;
        g.beginPath(); g.ellipse(Math.cos(a) * r - 3, Math.sin(a) * r - 4, 4, 2.4, a, 0, TAU); g.fill();
      }
      g.globalAlpha = 1;
      return c;
    });
  }

  const treeVariant = (t) => [0, 1, 2, 0, 2][Math.round(t.x / 10 + t.y / 10) % 5];

  // Palms and pines look the same all year
  function evergreen(kind) {
    return once(`crown:${kind}`, () => {
      const c = canvas(240, 240), g = c.getContext("2d"), rnd = seeded(kind);
      g.translate(120, 120);
      if (kind === "palm") {
        for (let i = 0; i < 11; i++) {
          g.save(); g.rotate((i / 11) * TAU + rnd() * 0.3);
          const len = 82 + rnd() * 22;
          g.fillStyle = i % 2 ? "#4c9a55" : "#3b8349";
          g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(len * 0.5, -21, len, 4); g.quadraticCurveTo(len * 0.5, 15, 0, 0); g.fill();
          g.strokeStyle = "rgba(20, 60, 34, 0.55)"; g.lineWidth = 2; g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(len * 0.5, -5, len, 4); g.stroke();
          for (let k = 0.25; k < 0.95; k += 0.12) { g.beginPath(); g.moveTo(len * k, -2); g.lineTo(len * k + 9, -13 + k * 6); g.moveTo(len * k, 0); g.lineTo(len * k + 9, 11 - k * 5); g.stroke(); }
          g.restore();
        }
        g.fillStyle = "#7a5433"; for (const [x, y] of [[-6, -4], [6, -3], [0, 7]]) { g.beginPath(); g.arc(x, y, 7, 0, TAU); g.fill(); }
      } else {
        for (const [r, color] of [[84, "#234d3a"], [64, "#2f6249"], [44, "#3d7859"], [23, "#54906d"]]) {
          g.fillStyle = color; g.beginPath();
          for (let i = 0; i < 26; i++) { const a = (i / 26) * TAU, k = r * (i % 2 ? 0.76 : 0.95 + rnd() * 0.12); g.lineTo(Math.cos(a) * k, Math.sin(a) * k); }
          g.closePath(); g.fill();
        }
      }
      return c;
    });
  }
  const crownOf = (t, env) => (t.kind ? evergreen(t.kind) : crown(env.season, treeVariant(t)));

  function treeBase(ctx, t, state, env) {
    const g = state.g || 1;
    if (state.down) {
      ctx.fillStyle = "rgba(0, 0, 0, 0.22)"; ctx.beginPath(); ctx.ellipse(t.x + 44, t.y + 12, 52, 20, 0.15, 0, TAU); ctx.fill();
      ctx.strokeStyle = "#6b4c33"; ctx.lineWidth = 12; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(t.x + 8, t.y + 2); ctx.lineTo(t.x + 48, t.y + 8); ctx.stroke(); ctx.lineCap = "butt";
      ctx.save(); ctx.translate(t.x + 72, t.y + 11); ctx.scale(1.15, 0.7);
      ctx.drawImage(crownOf(t, env), -t.r * 1.3, -t.r * 1.3, t.r * 2.6, t.r * 2.6); ctx.restore();
      ctx.fillStyle = "#8a6544"; ctx.beginPath(); ctx.arc(t.x, t.y, 9, 0, TAU); ctx.fill();
      ctx.strokeStyle = "#c9a878"; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(t.x, t.y, 5.5, 0, TAU); ctx.arc(t.x, t.y, 2.5, 0, TAU); ctx.stroke();
      return;
    }
    ctx.fillStyle = `rgba(16, 24, 26, ${(env.sun.dark * (env.season === "winter" && !t.kind ? 0.45 : 1)).toFixed(3)})`;
    ctx.beginPath();
    ctx.ellipse(t.x + env.sun.x * 34 * g, t.y + env.sun.y * 34 * g + 3, t.r * 1.15 * g, t.r * g, 0, 0, TAU);
    ctx.fill();
    if (env.season === "autumn" && g > 0.6 && !t.kind) {
      const rnd = seeded(t.id);
      for (let i = 0; i < 16; i++) { ctx.fillStyle = ["#c9672b", "#d9a63c", "#a4481f"][i % 3]; const a = rnd() * TAU, r = t.r * (0.7 + rnd() * 0.9); ctx.fillRect(t.x + Math.cos(a) * r, t.y + Math.sin(a) * r, 4, 3); }
    }
    ctx.fillStyle = "#65472f"; ctx.beginPath(); ctx.arc(t.x, t.y, 3 + 5 * g, 0, TAU); ctx.fill();
    if (g < 0.6) { ctx.fillStyle = "#c79a5c"; ctx.fillRect(t.x + 8, t.y - 12, 3, 22); }
  }

  function treeTop(ctx, t, state, env, alpha) {
    if (state.down) return;
    const sway = env.calm ? 0 : Math.sin(env.time * (env.windy ? 2.6 : 1.1) + t.x) * (env.windy ? 3.2 : 1.1);
    const size = t.r * 3.2 * (state.g || 1);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(t.x + sway, t.y - 5 + sway * 0.3);
    ctx.rotate(sway * 0.008 + (t.x % 7));
    ctx.drawImage(crownOf(t, env), -size / 2, -size / 2, size, size);
    if (env.snow > 0.25) {
      ctx.fillStyle = `rgba(250, 252, 255, ${(env.snow * 0.55).toFixed(2)})`;
      for (const [dx, dy, r] of [[-0.18, -0.14, 0.2], [0.16, -0.05, 0.16], [-0.02, 0.19, 0.15]]) { ctx.beginPath(); ctx.arc(dx * size, dy * size, r * size, 0, TAU); ctx.fill(); }
    }
    if (state.c < 75) {
      ctx.strokeStyle = "#e9d2a6"; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(-7, 2); ctx.lineTo(3, -5); ctx.lineTo(10, 3); ctx.stroke();
    }
    ctx.restore();
  }

  // ---------------------------------------------------------------- street lamps
  function lampBase(ctx, l, state, env) {
    if (state.down) {
      ctx.strokeStyle = "#39424c"; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(l.x, l.y); ctx.lineTo(l.x + 36, l.y + 9); ctx.stroke();
      ctx.fillStyle = "#59636d"; ctx.beginPath(); ctx.arc(l.x + 40, l.y + 10, 6, 0, TAU); ctx.fill();
      ctx.fillStyle = "rgba(200, 225, 235, 0.9)"; for (const [dx, dy] of [[48, 6], [51, 13], [45, 17]]) ctx.fillRect(l.x + dx, l.y + dy, 3, 2);
      ctx.fillStyle = "#23292f"; ctx.beginPath(); ctx.arc(l.x, l.y, 5, 0, TAU); ctx.fill();
      return;
    }
    ctx.strokeStyle = `rgba(16, 20, 34, ${env.sun.dark.toFixed(3)})`; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(l.x, l.y); ctx.lineTo(l.x + env.sun.x * 44, l.y + env.sun.y * 44); ctx.stroke();
    ctx.fillStyle = "#23292f"; ctx.beginPath(); ctx.arc(l.x, l.y, 5, 0, TAU); ctx.fill();
  }

  function lampTop(ctx, l, state, env) {
    if (state.down) return;
    const works = !(state.c < 60);
    ctx.strokeStyle = "#39424c"; ctx.lineWidth = 3.5; ctx.beginPath(); ctx.moveTo(l.x, l.y); ctx.lineTo(l.x, l.y - 22); ctx.stroke();
    ctx.fillStyle = "#2b333b"; ctx.beginPath(); ctx.arc(l.x, l.y - 24, 8, 0, TAU); ctx.fill();
    ctx.fillStyle = !works ? "#6e675a" : env.dark > 0.25 ? "#fff0b8" : "#e8e2cc";
    ctx.beginPath(); ctx.arc(l.x, l.y - 24, 5.5, 0, TAU); ctx.fill();
  }

  // ---------------------------------------------------------------- vehicles
  const CAR_SCALE = 3;
  function carSprite(color, accent, kind) {
    return once(`car:${kind}:${color}:${accent}`, () => {
      const c = canvas(64 * CAR_SCALE, 40 * CAR_SCALE), g = c.getContext("2d");
      g.scale(CAR_SCALE, CAR_SCALE);
      g.translate(32, 20);
      const chrome = g.createLinearGradient(0, -13, 0, 13);
      chrome.addColorStop(0, "#ffffff"); chrome.addColorStop(0.45, "#aeb8c1"); chrome.addColorStop(0.55, "#74808b"); chrome.addColorStop(1, "#e6ecf0");
      // Whitewall tires peeking out
      for (const [tx, ty] of [[-19, -13.6], [11, -13.6], [-19, 10.6], [11, 10.6]]) { g.fillStyle = "#15181b"; box(g, tx, ty, 10, 3, 1); g.fill(); g.fillStyle = "#eee9dc"; g.fillRect(tx + 2, ty + (ty < 0 ? 0 : 2), 6, 1); }
      if (kind === "truck" || kind === "pickup") { truckBody(g, color, chrome, kind === "truck"); return c; }
      if (kind === "rod") { rodBody(g, color, accent, chrome); return c; }

      const body = () => {
        g.beginPath();
        g.moveTo(-25, -10.5);
        g.quadraticCurveTo(-24, -13.2, -17, -13);
        g.lineTo(12, -12.8);
        g.quadraticCurveTo(22, -12.4, 24, -7.5);
        g.quadraticCurveTo(25.2, 0, 24, 7.5);
        g.quadraticCurveTo(22, 12.4, 12, 12.8);
        g.lineTo(-17, 13);
        g.quadraticCurveTo(-24, 13.2, -25, 10.5);
        g.lineTo(-23.4, 0);
        g.closePath();
      };
      const paint = g.createLinearGradient(0, -13, 0, 13);
      paint.addColorStop(0, shade(color, -0.3)); paint.addColorStop(0.2, shade(color, 0.12)); paint.addColorStop(0.42, shade(color, 0.42));
      paint.addColorStop(0.62, color); paint.addColorStop(1, shade(color, -0.4));
      g.fillStyle = paint; body(); g.fill();
      g.strokeStyle = "rgba(20, 24, 30, 0.9)"; g.lineWidth = 1; g.stroke();
      // Two-tone fins and side spears
      g.fillStyle = accent;
      for (const s of [-1, 1]) {
        g.beginPath(); g.moveTo(-26, s * 11.6); g.lineTo(-7, s * 11.8); g.lineTo(-11, s * 9.2); g.lineTo(-25, s * 8.4); g.closePath(); g.fill();
        g.fillStyle = "rgba(0, 0, 0, 0.28)"; g.fillRect(-25, s * 8.2 - 0.4, 15, 0.8); g.fillStyle = accent;
        g.strokeStyle = "#e9eef2"; g.lineWidth = 0.8; g.beginPath(); g.moveTo(-7, s * 11.6); g.lineTo(17, s * 10.8); g.stroke();
      }
      // Hood crease and ornament, trunk line
      g.strokeStyle = "rgba(0, 0, 0, 0.3)"; g.lineWidth = 0.7;
      g.beginPath(); g.moveTo(12, -8.6); g.quadraticCurveTo(22, -7, 22.4, 0); g.quadraticCurveTo(22, 7, 12, 8.6); g.moveTo(-15, -8); g.lineTo(-22.5, -7); g.moveTo(-15, 8); g.lineTo(-22.5, 7); g.stroke();
      g.fillStyle = "rgba(255, 255, 255, 0.35)"; g.fillRect(12.5, -0.7, 9, 1.4);
      g.fillStyle = "#f2f6f8"; g.fillRect(20, -0.8, 3, 1.6);

      if (kind === "open") {
        // Top down: red leather seats
        g.fillStyle = "#2b1f1d"; box(g, -12.5, -9, 21, 18, 4); g.fill();
        g.fillStyle = "#f4ead6"; box(g, -11.5, -8, 6, 16, 2.5); g.fill();
        g.fillStyle = "#e5d8bd"; box(g, -1.5, -8, 6, 7.4, 2); g.fill(); box(g, -1.5, 0.6, 6, 7.4, 2); g.fill();
        g.fillStyle = "rgba(170, 215, 230, 0.75)"; g.beginPath(); g.moveTo(8, -9); g.lineTo(12, -7.6); g.lineTo(12, 7.6); g.lineTo(8, 9); g.closePath(); g.fill();
        g.strokeStyle = "#e9eef2"; g.lineWidth = 1; g.stroke();
      } else {
        const glass = g.createLinearGradient(0, -9, 0, 9);
        glass.addColorStop(0, "#35515f"); glass.addColorStop(0.4, "#8fc0d0"); glass.addColorStop(0.55, "#567988"); glass.addColorStop(1, "#263d49");
        g.fillStyle = glass; box(g, -14, -9.6, 26, 19.2, 6); g.fill();
        const roof = g.createLinearGradient(0, -9, 0, 9);
        roof.addColorStop(0, shade(accent, -0.25)); roof.addColorStop(0.4, shade(accent, 0.25)); roof.addColorStop(1, shade(accent, -0.3));
        g.fillStyle = roof; box(g, kind === "wagon" ? -21 : -10, -8.2, kind === "wagon" ? 26.5 : 15.5, 16.4, 4.5); g.fill();
        if (kind === "wagon") {
          // Wood panels and a roof rack
          for (const s of [-1, 1]) { g.fillStyle = "#a8713d"; g.fillRect(-22, s * 11 - 1.6, 27, 3.2); g.strokeStyle = "#e3bd84"; g.lineWidth = 0.8; g.strokeRect(-22, s * 11 - 1.6, 27, 3.2); }
          g.strokeStyle = "rgba(240, 244, 247, 0.85)"; g.lineWidth = 0.9; g.beginPath();
          for (let x = -18; x <= 2; x += 5) { g.moveTo(x, -6); g.lineTo(x, 6); }
          g.moveTo(-18, -6); g.lineTo(2, -6); g.moveTo(-18, 6); g.lineTo(2, 6); g.stroke();
        }
        g.fillStyle = "rgba(255, 255, 255, 0.45)"; g.beginPath(); g.moveTo(8, -8); g.lineTo(10.4, -7); g.lineTo(10.4, -2); g.lineTo(8, -4); g.fill();
      }
      g.fillStyle = chrome; box(g, 23, -11.4, 2.8, 22.8, 1.4); g.fill(); box(g, -27, -11.4, 2.8, 22.8, 1.4); g.fill();
      for (const s of [-1, 1]) {
        g.fillStyle = "#fff6cf"; g.beginPath(); g.arc(22, s * 8.6, 2.3, 0, TAU); g.fill(); g.strokeStyle = "#aeb8c1"; g.lineWidth = 0.7; g.stroke();
        g.fillStyle = "#e0342f"; g.fillRect(-26, s * 9.8 - 1.6, 2.4, 3.2);
      }
      return c;
    });
  }

  // Open wheels, a bare engine and flames
  function rodBody(g, color, accent, chrome) {
    g.fillStyle = "#15181b"; for (const [x, y, w, h] of [[-23, -14.5, 14, 6], [-23, 8.5, 14, 6], [11, -13, 10, 4.5], [11, 8.5, 10, 4.5]]) { box(g, x, y, w, h, 2); g.fill(); }
    g.strokeStyle = "#8d979f"; g.lineWidth = 2; g.beginPath(); g.moveTo(16, -11); g.lineTo(16, 11); g.moveTo(-16, -11); g.lineTo(-16, 11); g.stroke();
    const paint = g.createLinearGradient(0, -9, 0, 9);
    paint.addColorStop(0, shade(color, -0.3)); paint.addColorStop(0.4, shade(color, 0.35)); paint.addColorStop(1, shade(color, -0.35));
    g.fillStyle = paint; g.strokeStyle = "rgba(15, 18, 24, 0.95)"; g.lineWidth = 1;
    g.beginPath(); g.moveTo(-25, -8.5); g.lineTo(3, -8.5); g.lineTo(23, -5); g.lineTo(23, 5); g.lineTo(3, 8.5); g.lineTo(-25, 8.5); g.closePath(); g.fill(); g.stroke();
    g.fillStyle = accent;
    for (const s of [-1, 1]) { g.beginPath(); g.moveTo(22, s * 4.8); g.lineTo(2, s * 8.2); g.lineTo(9, s * 5.6); g.lineTo(-5, s * 6.4); g.lineTo(10, s * 3.4); g.lineTo(22, s * 3); g.closePath(); g.fill(); }
    g.fillStyle = chrome; box(g, 9, -3.4, 10, 6.8, 1.5); g.fill();
    g.fillStyle = "#2a2f35"; for (const x of [11, 14, 17]) { g.beginPath(); g.arc(x, 0, 1.3, 0, TAU); g.fill(); }
    g.fillStyle = "#4f7787"; box(g, -13, -7.4, 17, 14.8, 3); g.fill();
    g.fillStyle = shade(color, 0.15); box(g, -12, -6.8, 12, 13.6, 3); g.fill();
    for (const s of [-1, 1]) { g.fillStyle = "#fff6cf"; g.beginPath(); g.arc(23, s * 5.6, 2, 0, TAU); g.fill(); g.fillStyle = "#e0342f"; g.fillRect(-26, s * 6.5 - 1.3, 2, 2.6); }
  }

  // Cab in front, open bed behind. The town's trucks carry a ladder and tools.
  function truckBody(g, color, chrome, equipped) {
    const paint = g.createLinearGradient(0, -13, 0, 13);
    paint.addColorStop(0, shade(color, -0.3)); paint.addColorStop(0.4, shade(color, 0.35)); paint.addColorStop(1, shade(color, -0.35));
    g.fillStyle = paint; box(g, -26, -12.5, 52, 25, 5); g.fill(); g.strokeStyle = "rgba(20, 24, 30, 0.9)"; g.lineWidth = 1; g.stroke();
    g.fillStyle = "#4a3b2b"; g.fillRect(-23.5, -10, 24, 20);
    g.strokeStyle = "#6a553d"; g.lineWidth = 0.8; g.beginPath(); for (let y = -8; y < 10; y += 3) { g.moveTo(-23.5, y); g.lineTo(0.5, y); } g.stroke();
    if (equipped) {
    g.strokeStyle = "#e6c27c"; g.lineWidth = 1.4; g.beginPath(); g.moveTo(-23, -7.5); g.lineTo(0, -7.5); g.moveTo(-23, -3.5); g.lineTo(0, -3.5); for (let x = -21; x < 0; x += 4) { g.moveTo(x, -7.5); g.lineTo(x, -3.5); } g.stroke();
    g.fillStyle = "#e8702a"; for (const x of [-19, -14]) { g.beginPath(); g.arc(x, 5, 2.4, 0, TAU); g.fill(); }
    g.fillStyle = "#8d979f"; g.fillRect(-9, 2.5, 7, 6);
    }
    g.fillStyle = "#6f9fb1"; box(g, 2, -10, 12, 20, 3); g.fill();
    g.fillStyle = shade(color, 0.3); box(g, 2.5, -9, 8, 18, 3); g.fill();
    if (equipped) { g.fillStyle = "#ffb52e"; g.fillRect(5, -4, 3, 8); }
    g.fillStyle = chrome; box(g, 24.5, -11, 2.6, 22, 1.2); g.fill();
    for (const s of [-1, 1]) { g.fillStyle = "#fff6cf"; g.beginPath(); g.arc(23.4, s * 8.6, 2, 0, TAU); g.fill(); g.fillStyle = "#e0342f"; g.fillRect(-27, s * 9.6 - 1.4, 2, 2.8); }
  }

  function car(ctx, o, env) {
    const { x, y, angle, damage = 0 } = o;
    ctx.save();
    ctx.translate(x + env.sun.x * 7, y + env.sun.y * 7 + 2);
    ctx.rotate(angle);
    ctx.fillStyle = `rgba(12, 16, 26, ${(env.sun.dark + 0.08).toFixed(3)})`;
    box(ctx, -27, -13.5, 53, 27, 8); ctx.fill();
    ctx.restore();
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.drawImage(carSprite(o.color, o.accent || "#f7f1de", o.kind || "hard"), -32, -20, 64, 40);
    if (o.braking) {
      ctx.fillStyle = "rgba(255, 60, 50, 0.45)";
      for (const s of [-1, 1]) { ctx.beginPath(); ctx.arc(-26, s * 9, 7, 0, TAU); ctx.fill(); }
    }
    if (o.kind === "truck" && o.busy && Math.floor(env.time * 3) % 2) { ctx.fillStyle = "rgba(255, 190, 60, 0.55)"; ctx.beginPath(); ctx.arc(6.5, 0, 9, 0, TAU); ctx.fill(); }
    if (damage > 10) carDamage(ctx, damage);
    if (env.snow > 0.4 && o.parked) { ctx.fillStyle = "rgba(250, 252, 255, 0.75)"; box(ctx, -10, -7, 14, 14, 4); ctx.fill(); }
    ctx.restore();
  }

  // Dents pile up in a fixed order, so a car looks the same from frame to frame.
  const DENTS = [[12, -10, 7, 3.5], [15, 7, 6, 4], [-14, 9, 7, 3], [2, -11, 6, 2.5], [-18, -8, 5, 4], [6, 11, 7, 2.5]];
  function carDamage(ctx, damage) {
    DENTS.slice(0, Math.ceil(damage / 17)).forEach(([dx, dy, rx, ry], i) => {
      ctx.fillStyle = "rgba(28, 26, 26, 0.55)";
      ctx.beginPath(); ctx.ellipse(dx, dy, rx, ry, i * 0.7, 0, TAU); ctx.fill();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.4)"; ctx.lineWidth = 0.8;
      ctx.beginPath(); ctx.moveTo(dx - rx, dy - ry * 0.4); ctx.lineTo(dx + rx * 0.7, dy + ry * 0.5); ctx.stroke();
    });
    if (damage > 30) {
      ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 0.9; ctx.beginPath();
      for (const [cx, cy] of [[6, -8], [11, -5], [12, 3], [7, 8]]) { ctx.moveTo(8.5, -1); ctx.lineTo(cx, cy); }
      ctx.stroke();
    }
    if (damage >= 70) {
      ctx.fillStyle = "#23262a"; ctx.fillRect(13, -8, 8, 16);
      ctx.fillStyle = "#6b7178"; ctx.fillRect(15, -5, 4, 10);
    }
  }

  // ---------------------------------------------------------------- people
  // Seen from above: shoulders, swinging arms, stepping shoes and a hat.
  const HAIR = ["#4a3222", "#2a2320", "#a5713a", "#7c7a78", "#c99a4b"];
  const disc = (ctx, x, rx, ry, color) => { ctx.fillStyle = color; ctx.beginPath(); ctx.ellipse(x, 0, rx, ry, 0, 0, TAU); ctx.fill(); };

  // Hats and tops by garment id. Drawn facing right, with the head at 2, 0.
  const HATS = {
    fedora(ctx) { disc(ctx, 1.4, 8, 7.2, "#4b4540"); disc(ctx, 0.9, 4.9, 4.2, "#6a625b"); ctx.fillStyle = "#23201e"; ctx.fillRect(4.2, -3.4, 1.3, 6.8); },
    ball_cap(ctx) { ctx.fillStyle = "#8f2430"; box(ctx, 4, -4, 7, 8, 3); ctx.fill(); disc(ctx, 1.2, 6, 5.8, "#b32f3d"); disc(ctx, 1.2, 1.2, 1.2, "#fff4e0"); },
    straw_hat(ctx) { disc(ctx, 1.4, 11, 10.4, "#e3c67e"); ctx.strokeStyle = "#c9a656"; ctx.lineWidth = 0.7; ctx.beginPath(); ctx.arc(1.4, 0, 8.4, 0, TAU); ctx.stroke(); disc(ctx, 1.2, 5.6, 5.2, "#c0503f"); disc(ctx, 1.2, 4.7, 4.3, "#efd896"); },
    beanie(ctx) { disc(ctx, 1, 6.4, 6.2, "#2f6b74"); ctx.strokeStyle = "#e9e2cf"; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.arc(1, 0, 4.6, 0, TAU); ctx.stroke(); disc(ctx, 0.6, 2.2, 2.2, "#f4efe2"); },
    cowboy(ctx) { disc(ctx, 1.4, 10.6, 7.6, "#7d5836"); disc(ctx, 1, 5.4, 4.2, "#9a7048"); ctx.fillStyle = "#5c3f25"; ctx.fillRect(-3, -0.7, 8, 1.4); },
  };
  const TOPS = {
    stripes: { draw(ctx) { ctx.fillStyle = "rgba(255, 255, 255, 0.85)"; for (const y of [-7.6, -3.6, 1.6, 5.8]) ctx.fillRect(-4.6, y, 9.4, 1.7); } },
    varsity: { base: "#8c2b38", sleeve: "#efe6cf", draw(ctx) { ctx.fillStyle = "#efe6cf"; ctx.fillRect(4.2, -5, 1.5, 10); ctx.font = `900 6px ${FONT}`; ctx.textAlign = "center"; ctx.fillText("M", -3.4, 7.6); } },
    leather: { base: "#25272c", sleeve: "#1a1c20", draw(ctx) { ctx.strokeStyle = "#8f979f"; ctx.lineWidth = 0.9; ctx.beginPath(); ctx.moveTo(-4, -6.5); ctx.lineTo(5, -4); ctx.moveTo(-4, 6.5); ctx.lineTo(5, 4); ctx.stroke(); } },
    aloha: { base: "#e4573d", sleeve: "#c9452f", draw(ctx) { ctx.fillStyle = "#ffe08a"; for (const [x, y] of [[-3, -7], [2, -7.6], [-4, 0], [-2, 7], [3, 7]]) { ctx.beginPath(); ctx.arc(x, y, 1.6, 0, TAU); ctx.fill(); } } },
    parka: { base: "#c7772c", sleeve: "#a8611f", draw(ctx) { ctx.fillStyle = "#e9dcc2"; ctx.beginPath(); ctx.arc(0.6, 0, 7.2, 0, TAU); ctx.fill(); } },
  };

  function person(ctx, o, env) {
    const { x, y, angle } = o;
    const skin = o.skin || "#edc6a0", hair = o.hair || HAIR[0], style = o.style || 0;
    const top = TOPS[o.top], color = top && top.base ? top.base : o.color;
    const stride = o.moving ? Math.sin(env.time * 10 + x * 0.01) : 0;
    const swing = o.act ? Math.sin(env.time * 9) : 0;
    ctx.fillStyle = `rgba(12, 16, 26, ${(env.sun.dark + 0.06).toFixed(3)})`;
    ctx.beginPath(); ctx.ellipse(x + env.sun.x * 9, y + env.sun.y * 9 + 3, 11, 7.5, 0, 0, TAU); ctx.fill();
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    for (const s of [-1, 1]) {
      ctx.fillStyle = "#2c2622"; box(ctx, -3 + stride * s * 6, s * 4 - 2.3, 8.5, 4.6, 2.2); ctx.fill();
      if (o.pants) { ctx.fillStyle = o.pants; box(ctx, -5.5 + stride * s * 6, s * 4 - 2.7, 9, 5.4, 2.2); ctx.fill(); }
    }
    // Arms
    ctx.strokeStyle = top && top.sleeve ? top.sleeve : shade(color, -0.25); ctx.lineWidth = o.top === "parka" ? 6 : 4.6; ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(0, -8.5); ctx.lineTo(o.act ? 9 : 2 - stride * 5, o.act ? -5 : -9.5);
    ctx.moveTo(0, 8.5); ctx.lineTo(o.act ? 9 + swing * 3 : 2 + stride * 5, o.act ? 4 : 9.5);
    ctx.stroke();
    ctx.fillStyle = skin;
    for (const [hx, hy] of o.act ? [[10, -5], [10 + swing * 3, 4]] : [[3 - stride * 5, -9.7], [3 + stride * 5, 9.7]]) { ctx.beginPath(); ctx.arc(hx, hy, 2.3, 0, TAU); ctx.fill(); }
    if (o.act) {
      // A broom, a rake or a hammer
      ctx.strokeStyle = "#a5753f"; ctx.lineWidth = 2;
      const long = o.act === "sweep" || o.act === "tree" || o.act === "pothole";
      ctx.beginPath(); ctx.moveTo(6, -6); ctx.lineTo(long ? 24 : 16, 2 + swing * 5); ctx.stroke();
      ctx.fillStyle = o.act === "sweep" ? "#d8b45c" : "#7c868f";
      ctx.save(); ctx.translate(long ? 24 : 16, 2 + swing * 5); ctx.fillRect(-2, -5, 5, 10); ctx.restore();
    }
    const torso = ctx.createLinearGradient(-6, 0, 7, 0);
    torso.addColorStop(0, shade(color, -0.28)); torso.addColorStop(0.55, color); torso.addColorStop(1, shade(color, 0.18));
    ctx.fillStyle = torso; ctx.strokeStyle = "rgba(20, 24, 30, 0.85)"; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.ellipse(0, 0, o.top === "parka" ? 8 : 6.6, o.top === "parka" ? 11.6 : 10.6, 0, 0, TAU); ctx.fill(); ctx.stroke();
    if (top) top.draw(ctx);
    const covered = o.job === "crew" || o.hat;
    if (style === 2) { ctx.fillStyle = shade(hair, -0.15); box(ctx, -7.5, -5, 9, 10, 4); ctx.fill(); }
    if (style === 3 && !covered) { ctx.fillStyle = shade(hair, -0.1); ctx.beginPath(); ctx.arc(-5.6, 0, 3.4, 0, TAU); ctx.fill(); }
    if (o.job === "crew") { ctx.fillStyle = "#ffd23f"; ctx.fillRect(-4, -7.5, 7, 2.4); ctx.fillRect(-4, 5.1, 7, 2.4); }
    if (o.job === "staff") { ctx.fillStyle = "rgba(255, 255, 255, 0.9)"; ctx.fillRect(2.5, -4.5, 3.6, 9); }
    ctx.fillStyle = skin; ctx.beginPath(); ctx.arc(2, 0, 5.6, 0, TAU); ctx.fill();
    if (o.job === "crew") {
      ctx.fillStyle = "#f6b92b"; ctx.beginPath(); ctx.ellipse(1.4, 0, 7, 6.2, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = "#ffdc7a"; ctx.fillRect(-4.5, -1.1, 11, 2.2);
    } else if (HATS[o.hat]) {
      HATS[o.hat](ctx);
    } else if (o.hat) {
      const felt = shade(color, -0.45);
      ctx.fillStyle = felt; ctx.beginPath(); ctx.ellipse(1.2, 0, 7.6, 6.8, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = shade(color, -0.25); ctx.beginPath(); ctx.ellipse(0.8, 0, 4.6, 3.9, 0, 0, TAU); ctx.fill();
    } else if (style !== 4) {
      ctx.fillStyle = hair; ctx.beginPath(); ctx.arc(0.6, 0, 5.6, Math.PI * 0.42, Math.PI * 1.58); ctx.fill();
      if (style === 1) { ctx.beginPath(); ctx.ellipse(3.4, 0, 3.4, 4.2, 0, 0, TAU); ctx.fill(); ctx.fillStyle = shade(hair, 0.25); ctx.beginPath(); ctx.ellipse(4, -0.8, 1.6, 2.4, 0, 0, TAU); ctx.fill(); }
    }
    ctx.restore();
  }

  function label(ctx, text, x, y, color) {
    ctx.font = `bold 11px ${FONT}`;
    ctx.textAlign = "center";
    const w = ctx.measureText(text).width + 10;
    ctx.fillStyle = "rgba(24, 30, 38, 0.72)";
    box(ctx, x - w / 2, y - 11, w, 15, 5); ctx.fill();
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }

  function speech(ctx, text, x, y) {
    ctx.font = `bold 11px ${FONT}`;
    ctx.textAlign = "center";
    const w = ctx.measureText(text).width + 14;
    ctx.fillStyle = "#fffdf5"; ctx.strokeStyle = "#222a33"; ctx.lineWidth = 1.5;
    box(ctx, x - w / 2, y - 13, w, 18, 6); ctx.fill(); ctx.stroke();
    ctx.fillStyle = "#222a33"; ctx.fillText(text, x, y);
  }

  // ---------------------------------------------------------------- light & weather
  const hole = () => once("hole", () => softDisc(128, "rgba(0, 0, 0, 1)", "rgba(0, 0, 0, 0)"));
  const warm = () => once("warm", () => softDisc(128, "rgba(255, 200, 110, 0.55)", "rgba(255, 170, 70, 0)"));
  const beam = () => once("beam", () => {
    const c = canvas(200, 140), g = c.getContext("2d");
    const grad = g.createRadialGradient(0, 70, 4, 0, 70, 195);
    grad.addColorStop(0, "rgba(255, 240, 190, 0.95)"); grad.addColorStop(0.5, "rgba(255, 236, 180, 0.4)"); grad.addColorStop(1, "rgba(255, 236, 180, 0)");
    g.fillStyle = grad;
    g.filter = "blur(5px)";
    g.beginPath(); g.moveTo(0, 60); g.lineTo(200, 14); g.lineTo(200, 126); g.lineTo(0, 80); g.closePath(); g.fill();
    return c;
  });

  // Night is a dark sheet with holes where the light falls.
  let sheet = null;
  function night(ctx, env, view, lights, beams) {
    if (env.dark < 0.03) return;
    const k = 0.25, w = Math.ceil(view.w * k), h = Math.ceil(view.h * k);
    if (!sheet || sheet.width !== w || sheet.height !== h) sheet = canvas(w, h);
    const g = sheet.getContext("2d");
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = "source-over";
    g.clearRect(0, 0, w, h);
    g.fillStyle = `rgba(12, 20, 48, ${(env.dark * 0.7).toFixed(3)})`;
    g.fillRect(0, 0, w, h);
    g.globalCompositeOperation = "destination-out";
    const s = view.zoom * k;
    const place = (c, scale) => c.setTransform(scale, 0, 0, scale, (view.w / 2) * (scale / view.zoom) - view.cx * scale, (view.h / 2) * (scale / view.zoom) - view.cy * scale);
    place(g, s);
    for (const l of lights) { g.globalAlpha = Math.min(1, l.a); g.drawImage(hole(), l.x - l.r, l.y - l.r, l.r * 2, l.r * 2); }
    for (const b of beams) {
      g.save(); g.globalAlpha = 0.85; g.translate(b.x, b.y); g.rotate(b.angle); g.drawImage(beam(), 20, -70 * b.width, 200, 140 * b.width); g.restore();
    }
    g.globalAlpha = 1;
    ctx.save();
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    ctx.drawImage(sheet, 0, 0, view.w, view.h);
    ctx.globalCompositeOperation = "lighter";
    const z = view.zoom;
    ctx.translate(view.w / 2, view.h / 2); ctx.scale(z, z); ctx.translate(-view.cx, -view.cy);
    for (const l of lights) if (l.glow) { ctx.globalAlpha = env.dark * l.glow; ctx.drawImage(warm(), l.x - l.r * 0.7, l.y - l.r * 0.7, l.r * 1.4, l.r * 1.4); }
    for (const b of beams) { ctx.save(); ctx.globalAlpha = env.dark * 0.16; ctx.translate(b.x, b.y); ctx.rotate(b.angle); ctx.drawImage(beam(), 20, -70 * b.width, 200, 140 * b.width); ctx.restore(); }
    ctx.restore();
  }

  // Slow cloud shadows drifting over the town
  function clouds(ctx, env, view, place) {
    if (env.dark > 0.5 || env.calm) return;
    const puff = once("cloud", () => {
      const c = canvas(320, 220), g = c.getContext("2d"), rnd = seeded("cloud"), blob = softDisc(128, "rgba(20, 28, 48, 0.5)", "rgba(20, 28, 48, 0)");
      for (let i = 0; i < 13; i++) { const s = 90 + rnd() * 80; g.drawImage(blob, rnd() * (320 - s), rnd() * (220 - s), s, s); }
      return c;
    });
    ctx.save();
    ctx.globalAlpha = 0.32 * (1 - env.dark);
    for (let i = 0; i < 5; i++) {
      const x = ((i * 977 + env.time * 14) % 4600) - 700, y = (i * 613) % 2000 - 100;
      if (seen(view, x + place.x, y, 800, 520)) ctx.drawImage(puff, x + place.x, y, 800, 520);
    }
    ctx.restore();
  }

  // Rain, snow and fog in front of everything, in screen space
  function weather(ctx, env, view) {
    const { w, h } = view, t = env.time, area = Math.min(1.6, (w * h) / 900000);
    const wrap = (v, size) => ((v % size) + size) % size;
    const driftX = view.cx * view.zoom, driftY = view.cy * view.zoom;
    if (env.rain > 0.02) {
      ctx.strokeStyle = `rgba(196, 214, 234, ${(0.4 * env.rain).toFixed(3)})`;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      const slant = env.windy ? 0.42 : 0.16, count = 170 * area * (env.windy ? 1.5 : 1);
      for (let i = 0; i < count; i++) {
        const speed = 900 + (i % 7) * 70, len = 13 + (i % 5) * 3;
        const y = wrap(i * 131.7 + t * speed - driftY, h + 40) - 20, x = wrap(i * 97.3 - t * speed * slant - driftX, w + 60) - 30;
        ctx.moveTo(x, y); ctx.lineTo(x - len * slant, y + len);
      }
      ctx.stroke();
      ctx.fillStyle = `rgba(48, 62, 84, ${(0.2 * env.rain).toFixed(3)})`;
      ctx.fillRect(0, 0, w, h);
    }
    if (env.snowing > 0.02) {
      ctx.fillStyle = `rgba(255, 255, 255, ${(0.9 * env.snowing).toFixed(3)})`;
      for (let i = 0; i < 190 * area; i++) {
        const near = 0.6 + (i % 5) * 0.2, y = wrap(i * 83.9 + t * 62 * near - driftY * near, h + 20) - 10;
        const x = wrap(i * 149.1 + Math.sin(t * 0.8 + i) * 18 - t * 16 - driftX * near, w + 20) - 10;
        ctx.beginPath(); ctx.arc(x, y, 1.1 + near, 0, TAU); ctx.fill();
      }
    }
    if (env.fog > 0.02) {
      ctx.fillStyle = `rgba(214, 220, 224, ${(0.3 * env.fog).toFixed(3)})`;
      ctx.fillRect(0, 0, w, h);
      const bank = once("fog", () => softDisc(256, "rgba(228, 233, 236, 0.75)", "rgba(228, 233, 236, 0)"));
      ctx.save(); ctx.globalAlpha = 0.42 * env.fog;
      for (let i = 0; i < 7; i++) { const s = 520 + i * 60; ctx.drawImage(bank, wrap(i * 311 + t * (9 + i) - driftX * 0.6, w + s) - s, wrap(i * 197 - driftY * 0.6, h + s) - s, s, s * 0.8); }
      ctx.restore();
    }
    if (env.golden > 0.02) { ctx.fillStyle = `rgba(255, 138, 52, ${(0.15 * env.golden).toFixed(3)})`; ctx.fillRect(0, 0, w, h); }
    if (env.flash > 0.02) { ctx.fillStyle = `rgba(226, 234, 255, ${(0.5 * env.flash).toFixed(3)})`; ctx.fillRect(0, 0, w, h); }
    // Edges fall off a little, as in an old photograph
    const key = `vignette:${w}x${h}`;
    if (once.vignetteKey !== key) { cache.delete(once.vignetteKey); once.vignetteKey = key; }
    ctx.drawImage(once(key, () => {
      const c = canvas(w / 4, h / 4), g = c.getContext("2d"), r = Math.hypot(w, h) / 8;
      const v = g.createRadialGradient(w / 8, h / 8, r * 0.62, w / 8, h / 8, r * 1.02);
      v.addColorStop(0, "rgba(24, 16, 8, 0)"); v.addColorStop(1, "rgba(24, 16, 8, 0.3)");
      g.fillStyle = v; g.fillRect(0, 0, c.width, c.height);
      return c;
    }), 0, 0, w, h);
  }

  return {
    HAIR, isHouse, isOpen, seen, ground, plants, paths, pothole, workZone, building, park, ballpark, driveIn, site, scaffold,
    treeBase, treeTop, lampBase, lampTop, car, person, label, speech, night, clouds, weather, chimneys,
  };
})();
