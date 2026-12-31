/* Maplewood 1955 — Open-World 1950s Life Simulator Client */
(() => {
  // Safari before 16 and Firefox before 112 have no roundRect.
  if (!CanvasRenderingContext2D.prototype.roundRect) {
    CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h, radius) {
      const r = Math.min(radius, w / 2, h / 2);
      this.moveTo(x + r, y);
      this.arcTo(x + w, y, x + w, y + h, r);
      this.arcTo(x + w, y + h, x, y + h, r);
      this.arcTo(x, y + h, x, y, r);
      this.arcTo(x, y, x + w, y, r);
      this.closePath();
    };
  }

  const canvas = document.getElementById("world-canvas");
  const ctx = canvas.getContext("2d");
  const mmCanvas = document.getElementById("minimap-canvas");
  const mmCtx = mmCanvas.getContext("2d");
  const sparkCanvas = document.getElementById("bench-sparkline");
  const sparkCtx = sparkCanvas.getContext("2d");

  // UI elements
  const loginOverlay = document.getElementById("login-overlay");
  const nameInput = document.getElementById("player-name-input");
  const pinInput = document.getElementById("player-pin-input");
  const loginError = document.getElementById("login-error");
  const joinBtn = document.getElementById("join-btn");
  const benchControls = document.getElementById("bench-controls");
  const urlParams = new URLSearchParams(location.search);
  const adminKey = urlParams.get("admin_key") || "";
  // Two people can't share a citizen, so don't start every visitor as "Marty".
  const suggestedName = `Marty ${100 + Math.floor(Math.random() * 9900)}`;
  nameInput.value = suggestedName;
  try {
    const savedName = localStorage.getItem("maplewood55_name");
    if (savedName) nameInput.value = savedName;
  } catch (_) {}
  const hudTop = document.getElementById("hud-top");
  const chatPanel = document.getElementById("chat-panel");
  const chatMessages = document.getElementById("chat-messages");
  const chatForm = document.getElementById("chat-form");
  const chatInput = document.getElementById("chat-input");
  const minimapWrap = document.getElementById("minimap-wrap");
  const questBanner = document.getElementById("quest-banner");
  const contextPrompt = document.getElementById("context-prompt");
  const benchPanel = document.getElementById("bench-panel");
  const modalOverlay = document.getElementById("modal-overlay");
  const modalTitle = document.getElementById("modal-title");
  const modalTag = document.getElementById("modal-tag");
  const modalBody = document.getElementById("modal-body");
  const toastBox = document.getElementById("toast-box");
  const connectionBanner = document.getElementById("connection-banner");
  const touchControls = document.getElementById("touch-controls");
  const helpButton = document.getElementById("touch-help");
  const touchStick = document.getElementById("touch-stick");
  const touchKnob = document.getElementById("touch-knob");
  const crashCard = document.getElementById("crash-card");
  const deathOverlay = document.getElementById("death-overlay");
  const settings = TownSettings.values;
  const calmMotion = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };

  // Game State
  let ws = null;
  let myId = null;
  let world = null; // What is open today in the world you're in
  let atlas = null; // Everything the server knows, open or not
  let profile = null;
  let town = null; // Shared state: wear, weather, projects, news
  let structures = []; // Buildings standing now
  let solids = []; // The ones cars and people bump into
  let helpSite = null; // What pressing R would repair
  let worldTimeMin = 8 * 60 + 30;
  let remoteEntities = new Map(); // id -> interpolated entity
  let skidMarks = [];
  let keys = {};
  let activeModal = null;
  let activeMinigameCleanup = null;
  let dead = false;

  // Local player physics state
  const local = {
    x: 800, y: 405, angle: 0,
    inCar: false,
    carX: 725, carY: 455, carAngle: 0, speed: 0,
    // Shove and spin left over from a collision; both die away quickly.
    pushX: 0, pushY: 0, spin: 0,
    placeSeq: 0, // Which server placement our position reports follow
    safeUntil: 0,
    potholeUntil: 0,
    workingUntil: 0,
    walking: false,
  };
  const cam = { x: 800, y: 405 };

  // Server statistics
  let benchStats = { tick_ms: 0, avg_tick_ms: 0, players: 1, bots: 0, total_ents: 1, visible_ents: 1, cull_pct: 0, bw_kbps: 0, aoi: true };
  let tickHistory = [];
  let rttPingMs = 0;
  let frameCount = 0;
  let lastFpsTs = performance.now();
  let clientFps = 60;
  let lastMoveSend = 0;

  // Canvas size in CSS pixels, device pixel ratio, and world zoom
  const view = { w: 0, h: 0, dpr: 1, zoom: 1, cx: 0, cy: 0 };
  function resize() {
    view.w = window.innerWidth;
    view.h = window.innerHeight;
    view.dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(view.w * view.dpr);
    canvas.height = Math.round(view.h * view.dpr);
    // Zoom out on phones so there is time to steer. Zoom in on very wide screens
    // so the view stays inside the 950px radius the server sends players for.
    // The player's own zoom setting obeys the same limit.
    const fitted = Math.min(1, Math.max(0.6, Math.min(view.w, view.h) / 620));
    view.zoom = Math.max(view.w / 1900, view.h / 1900, fitted * (settings.zoom / 100));
    TownSettings.layoutControls();
    layoutHUD();
  }

  // The HUD wraps on narrow screens; panels below it follow its bottom edge.
  function layoutHUD() {
    // With the bar hidden, leave room for the Show button in its place.
    const bottom = settings.clean ? 46 : hudTop.getBoundingClientRect().bottom;
    if (bottom > 0) document.documentElement.style.setProperty("--hud-bottom", `${Math.round(bottom)}px`);
  }
  window.addEventListener("resize", resize);
  TownSettings.onChange(() => {
    RetroAudio.setMuted(!settings.sound);
    document.getElementById("btn-mute").textContent = settings.sound ? "Sound: On" : "Sound: Off";
    if (settings.clean) benchPanel.classList.add("hidden");
    resize();
  });
  TownSettings.apply();

  function toast(msg) {
    if (!msg) return;
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = msg;
    toastBox.appendChild(el);
    while (toastBox.children.length > 3) toastBox.firstChild.remove();
    setTimeout(() => el.remove(), 3800);
  }

  function addChatLine(entry) {
    const div = document.createElement("div");
    div.className = `chat-line ${entry.kind || ""}`;
    div.innerHTML = `<span style="opacity:.6">[${entry.ts}]</span> <b>${escapeHtml(entry.sender)}:</b> ${escapeHtml(entry.text)}`;
    chatMessages.appendChild(div);
    while (chatMessages.children.length > 100) chatMessages.firstChild.remove();
    chatMessages.scrollTop = chatMessages.scrollHeight;
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function sendWS(obj) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(obj));
    }
  }

  const usd = (n) => `$${Number(n).toFixed(2)}`;
  const carDamage = () => (profile.car_damage && profile.car_damage[profile.car_id]) || 0;
  const billsDue = () => Object.values(profile.bills_due || {}).reduce((a, b) => a + b, 0);
  const distToGarage = () => Math.hypot(local.carX - world.garage.door.x, local.carY - world.garage.door.y);
  const canTow = () => carDamage() >= 100 && distToGarage() > world.garage.radius
    && (local.inCar || Math.hypot(local.x - local.carX, local.y - local.carY) < 78);

  function stopMotion() {
    local.speed = local.pushX = local.pushY = local.spin = 0;
  }

  // The server moved us, for example with a tow truck.
  function applyPlacement(place) {
    if (!place) return;
    local.placeSeq = place.seq;
    local.x = place.x; local.y = place.y; local.angle = place.angle;
    local.inCar = place.in_car;
    local.carX = place.car_x; local.carY = place.car_y; local.carAngle = place.car_angle;
    stopMotion();
    local.safeUntil = performance.now() + 1500;
    cam.x = local.x;
    cam.y = local.y;
    skidMarks = [];
    particles.length = 0;
    refreshPlace();
    updateHUD();
  }

  function sendAction(action, extra = {}) {
    sendWS({ type: "action", action, admin_key: adminKey, ...extra });
  }

  function showLoginError(msg) {
    if (!msg) {
      loginError.classList.add("hidden");
      loginError.textContent = "";
      return;
    }
    loginError.textContent = msg;
    loginError.classList.remove("hidden");
  }

  function resetJoinButton() {
    joinBtn.disabled = false;
    joinBtn.textContent = "Enter Maplewood";
  }

  // The server is replaced on every deploy and stops when nobody is playing, so
  // a dropped connection is normal: sign back in without losing the session.
  const MAX_RECONNECTS = 8;
  const HIDDEN_DISCONNECT_MS = 60000;
  const CLOSE_REPLACED = 4001; // The same citizen signed in elsewhere
  let credentials = null;
  let reconnectAttempts = 0;
  let reconnectTimer = null;
  let hiddenTimer = null;
  let paused = false;
  let lastServerError = "";

  function connectAndJoin() {
    const pname = nameInput.value.trim().slice(0, 18) || suggestedName;
    credentials = { name: pname, pin: pinInput.value.trim().slice(0, 32) };
    showLoginError("");
    joinBtn.disabled = true;
    joinBtn.textContent = "Connecting...";
    RetroAudio.unlock();
    try { localStorage.setItem("maplewood55_name", pname); } catch (_) {}

    if (ws && ws.readyState === WebSocket.OPEN) sendJoin();
    else openSocket();
  }

  function sendJoin() {
    sendWS({ type: "join", name: credentials.name, pin: credentials.pin });
  }

  function openSocket() {
    clearTimeout(reconnectTimer);
    lastServerError = "";
    const proto = location.protocol === "https:" ? "wss" : "ws";
    const socket = new WebSocket(`${proto}://${location.host}/ws`);
    ws = socket;
    socket.onopen = () => { if (socket === ws) sendJoin(); };
    socket.onmessage = (ev) => { if (socket === ws) handleServerMessage(JSON.parse(ev.data)); };
    socket.onclose = (ev) => { if (socket === ws) handleClose(ev.code); };
  }

  function handleClose(code) {
    ws = null;
    const wasConnecting = joinBtn.disabled;
    resetJoinButton();
    if (!profile) {
      if (wasConnecting) showLoginError("We couldn't reach Maplewood. Please try again.");
    } else if (code === CLOSE_REPLACED) {
      returnToLogin("You signed in as this citizen in another tab or on another device. Select Enter Maplewood to play here instead.");
    } else if (document.hidden) {
      paused = true;
    } else if (reconnectAttempts >= MAX_RECONNECTS) {
      returnToLogin(lastServerError || "The connection to Maplewood was lost. Select Enter Maplewood to keep playing.");
    } else {
      connectionBanner.classList.remove("hidden");
      const delay = reconnectAttempts === 0 ? 250 : Math.min(8000, 1000 * 2 ** (reconnectAttempts - 1));
      reconnectAttempts++;
      reconnectTimer = setTimeout(openSocket, delay);
    }
  }

  function returnToLogin(message) {
    closeModal();
    hideCrash();
    hideDeath();
    profile = null;
    reconnectAttempts = 0;
    remoteEntities.clear();
    keys = {};
    [hudTop, chatPanel, minimapWrap, questBanner, contextPrompt, benchPanel, connectionBanner]
      .forEach((el) => el.classList.add("hidden"));
    document.body.classList.remove("playing");
    loginOverlay.classList.remove("hidden");
    showLoginError(message);
  }

  // Leave town after a minute in a background tab and come back on return, so
  // forgotten tabs don't hold a place in the world.
  document.addEventListener("visibilitychange", () => {
    keys = {};
    clearTimeout(hiddenTimer);
    if (document.hidden) {
      hiddenTimer = setTimeout(() => {
        if (!profile || !ws) return;
        paused = true;
        ws.close();
      }, HIDDEN_DISCONNECT_MS);
    } else if (paused) {
      paused = false;
      reconnectAttempts = 0;
      connectionBanner.classList.remove("hidden");
      if (!ws) openSocket();
      // Otherwise the old socket is still closing, and handleClose reconnects.
    }
  });

  function handleServerMessage(msg) {
    if (msg.type === "auth_error") {
      lastServerError = msg.message || "You couldn't join Maplewood. Please try again.";
      if (profile) {
        ws.close(); // A reconnect was refused: handleClose retries, then gives up.
        return;
      }
      resetJoinButton();
      showLoginError(lastServerError);
      return;
    }
    if (msg.type === "welcome") {
      resetJoinButton();
      showLoginError("");
      const isReconnect = Boolean(profile);
      reconnectAttempts = 0;
      connectionBanner.classList.add("hidden");
      remoteEntities.clear();
      stopMotion();
      local.placeSeq = 0;
      particles.length = 0;
      hideCrash();
      myId = msg.id;
      world = atlas = msg.world;
      profile = msg.profile;
      if (benchControls) {
        const allowControls = msg.public_bench !== false || Boolean(adminKey);
        benchControls.classList.toggle("hidden", !allowControls);
      }
      local.x = profile.x;
      local.y = profile.y;
      local.angle = profile.angle || 0;
      local.inCar = !!profile.in_car;
      local.carX = profile.car_x;
      local.carY = profile.car_y;
      local.carAngle = profile.car_angle || 0;
      cam.x = local.x;
      cam.y = local.y;
      applyTown(msg.town);
      env.snow = sky().snow;

      if (document.activeElement) document.activeElement.blur();
      document.body.classList.add("playing");
      loginOverlay.classList.add("hidden");
      hudTop.classList.remove("hidden");
      chatPanel.classList.remove("hidden");
      minimapWrap.classList.remove("hidden");
      chatMessages.textContent = "";
      (msg.chat_log || []).forEach(addChatLine);
      updateHUD();
      layoutHUD();
      toast(isReconnect
        ? `Reconnected. Welcome back to ${world.place.name}.`
        : `Welcome to ${world.place.name} 1955, ${profile.name}! ${usesTouch ? "Tap" : "Press"} F near your car to drive.`);
    } else if (msg.type === "profile") {
      profile = msg.profile;
      applyPlacement(msg.place);
      if (msg.place) closeModal();
      updateHUD();
      if (msg.toast) {
        toast(msg.toast);
        if (msg.toast.includes("Earned") || msg.toast.includes("Paid")) RetroAudio.cash();
        else if (msg.toast.includes("Romance") || msg.toast.includes("said yes")) RetroAudio.romance();
      }
      if (activeModal) renderModalContent(activeModal);
    } else if (msg.type === "crash") {
      // No modal refresh: it would throw away a shift in progress.
      profile = msg.profile;
      updateHUD();
      showCrash(msg.report);
    } else if (msg.type === "died") {
      profile = msg.profile;
      closeModal();
      applyPlacement(msg.place);
      updateHUD();
      showDeath(msg.report);
    } else if (msg.type === "state") {
      worldTimeMin = msg.t;
      if (msg.bench) {
        benchStats = msg.bench;
        tickHistory.push(benchStats.tick_ms);
        if (tickHistory.length > 60) tickHistory.shift();
        updateBenchUI();
      }
      const seen = new Set();
      for (const e of msg.ents || []) {
        if (e.id === myId) continue;
        seen.add(e.id);
        const prev = remoteEntities.get(e.id);
        if (prev) {
          prev.tx = e.x; prev.ty = e.y; prev.ta = e.a;
          prev.drv = e.drv; prev.cx = e.cx; prev.cy = e.cy; prev.ca = e.ca;
          prev.cc = e.cc; prev.ck = e.ck; prev.lk = e.lk; prev.c = e.c; prev.say = e.say; prev.bot = e.bot;
          prev.slowing = (e.v || 0) < prev.v - 4;
          prev.v = e.v || 0; prev.dmg = e.dmg || 0; prev.down = e.down;
          prev.act = e.act; prev.hid = e.hid;
        } else {
          remoteEntities.set(e.id, { v: 0, dmg: 0, ...e, tx: e.x, ty: e.y, ta: e.a });
        }
      }
      for (const id of remoteEntities.keys()) {
        if (!seen.has(id)) remoteEntities.delete(id);
      }
    } else if (msg.type === "town") {
      applyTown(msg.town);
    } else if (msg.type === "chat") {
      addChatLine(msg.entry);
    } else if (msg.type === "pong") {
      rttPingMs = Math.max(1, Math.round(performance.now() - msg.ts));
    }
  }

  // Periodic RTT ping
  setInterval(() => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      sendWS({ type: "ping", ts: performance.now() });
    }
  }, 1500);

  // Format 1955 clock
  function formatClock(totalMin) {
    const m = Math.floor(totalMin) % (24 * 60);
    let h = Math.floor(m / 60);
    const min = m % 60;
    const ampm = h >= 12 ? "PM" : "AM";
    h = h % 12 || 12;
    return `${h}:${String(min).padStart(2, "0")} ${ampm}`;
  }

  function updateHUD() {
    if (!profile) return;
    document.getElementById("stat-cash").textContent = `$${profile.cash.toFixed(2)}`;
    const due = billsDue();
    document.getElementById("stat-bills").textContent = `$${due.toFixed(2)}`;
    document.getElementById("stat-energy").textContent = `${Math.round(profile.energy)}`;
    document.getElementById("stat-mood").textContent = `${Math.round(profile.happiness)}%`;
    const car = world.cars[profile.car_id] || world.cars.coupe_52;
    const fuelPct = Math.round((profile.fuel / car.fuel_cap) * 100);
    document.getElementById("stat-fuel").textContent = `${fuelPct}%`;
    setGauge("health", profile.health, `${Math.round(profile.health)}`);
    setGauge("car", 100 - carDamage(), carDamage() >= 100 ? "Wrecked" : `${100 - carDamage()}%`);
    const pObj = profile.partner_id ? atlas.partners.find((p) => p.id === profile.partner_id) : null;
    document.getElementById("stat-partner").textContent = pObj ? `${pObj.name.split(" ")[0]} (${profile.partner_status})` : "Single";
    document.getElementById("hud-mode-badge").textContent = local.inCar ? "DRIVING" : "ON FOOT";
    hudTop.classList.toggle("driving", local.inCar);
    layoutHUD(); // Some stats come and go, which can change the height

    // Active delivery banner
    if (profile.active_delivery) {
      const ad = profile.active_delivery;
      const stop = ad.stops[ad.done];
      questBanner.textContent = `${routeOf(ad).title} (${ad.done} of ${ad.stops.length}): ${capital(verbNow(ad))} ${stop.name}, then ${usesTouch ? "tap" : "press"} E`;
      questBanner.classList.remove("hidden");
    } else {
      questBanner.classList.add("hidden");
    }
  }

  function setGauge(name, percent, text) {
    const el = document.getElementById(`stat-${name}`);
    el.textContent = text;
    el.parentElement.classList.toggle("low", percent <= 35);
  }

  let crashTimer = null;
  function hideCrash() {
    clearTimeout(crashTimer);
    crashCard.classList.add("hidden");
  }

  function showCrash(r) {
    const verdict = { you: r.other === "the town" ? "You damaged town property" : "You are at fault", them: `${r.other} is at fault`, none: "No one else was involved" }[r.fault];
    const rows = [];
    if (r.damage) rows.push(["Damage to your car", `${r.damage}%`, "amt-neg"]);
    if (r.injury) rows.push(["Injury", `−${r.injury} health`, "amt-neg"]);
    if (r.claim) rows.push(["Claim added to your bills", usd(r.claim), "amt-neg"]);
    if (r.payout) rows.push([`Paid to you by ${r.other}`, `+${usd(r.payout)}`, "amt-pos"]);
    const next = carDamage() >= 100 ? "Your car won't run. Stand beside it to call a tow truck."
      : r.damage ? "Visit Rocket Motors on Main Street for repairs." : "";
    crashCard.className = `fault-${r.fault}`;
    crashCard.innerHTML = `
      <div class="crash-head"><span>ACCIDENT REPORT</span><b>${escapeHtml(verdict)}</b></div>
      <p>${escapeHtml(r.reason)}</p>
      ${rows.map(([label, value, cls]) => `<div class="row-between"><span>${escapeHtml(label)}</span><span class="${cls}">${value}</span></div>`).join("")}
      ${next ? `<p class="crash-next">${next}</p>` : ""}`;
    clearTimeout(crashTimer);
    crashTimer = setTimeout(hideCrash, 9000);
    if (r.injury) hurtFlash = Math.min(1, 0.35 + r.injury / 60);
    if (r.payout) RetroAudio.cash();
  }

  function showDeath(r) {
    dead = true;
    keys = {};
    hideCrash();
    hurtFlash = 0;
    RetroAudio.death();
    document.getElementById("death-cause").textContent = r.reason;
    const saved = profile.saved || { day: profile.day, cash: profile.cash };
    document.getElementById("death-save").textContent =
      `You'll return to your last save: Day ${saved.day} with ${usd(saved.cash)} in cash. Progress since then is lost.`;
    deathOverlay.classList.remove("hidden");
    document.getElementById("btn-respawn").focus();
  }

  function hideDeath() {
    dead = false;
    deathOverlay.classList.add("hidden");
  }

  function updateBenchUI() {
    document.getElementById("bench-pill-ms").textContent = `${benchStats.tick_ms.toFixed(1)} ms`;
    document.getElementById("b-tick").textContent = `${benchStats.tick_ms.toFixed(2)} ms`;
    document.getElementById("b-avg-tick").textContent = `${benchStats.avg_tick_ms.toFixed(2)} ms`;
    document.getElementById("b-fps").textContent = `${clientFps}`;
    document.getElementById("b-ping").textContent = `${rttPingMs} ms`;
    document.getElementById("b-total").textContent = `${benchStats.total_ents} (${benchStats.players} online)`;
    document.getElementById("b-vis").textContent = `${benchStats.visible_ents}`;
    document.getElementById("b-cull").textContent = `${benchStats.cull_pct.toFixed(1)}%`;
    document.getElementById("b-bw").textContent = `${benchStats.bw_kbps.toFixed(1)} KB/s`;
    document.getElementById("btn-aoi").textContent = `Nearby Only: ${benchStats.aoi ? "On" : "Off"}`;

    // Draw sparkline
    const w = sparkCanvas.width, h = sparkCanvas.height;
    sparkCtx.clearRect(0, 0, w, h);
    // 50ms budget line (20Hz)
    sparkCtx.strokeStyle = "rgba(217, 72, 72, 0.45)";
    sparkCtx.beginPath();
    sparkCtx.moveTo(0, 8);
    sparkCtx.lineTo(w, 8);
    sparkCtx.stroke();

    if (tickHistory.length > 1) {
      const maxVal = Math.max(10, ...tickHistory);
      sparkCtx.strokeStyle = "#39b5a6";
      sparkCtx.lineWidth = 2;
      sparkCtx.beginPath();
      tickHistory.forEach((v, idx) => {
        const px = (idx / (tickHistory.length - 1)) * w;
        const py = h - 4 - (v / maxVal) * (h - 12);
        if (idx === 0) sparkCtx.moveTo(px, py);
        else sparkCtx.lineTo(px, py);
      });
      sparkCtx.stroke();
    }
  }

  // -------------------------------------------------------------------------
  // Building & Mini-Game Modals
  // -------------------------------------------------------------------------
  function openBuildingModal(b) {
    if (activeMinigameCleanup) { activeMinigameCleanup(); activeMinigameCleanup = null; }
    activeModal = b;
    modalTag.textContent = `${b.district.toUpperCase()} • ${world.place.name.toUpperCase()} 1955`;
    modalTitle.textContent = b.name;
    renderModalContent(b);
    modalOverlay.classList.remove("hidden");
    RetroAudio.door();
  }

  function closeModal() {
    if (activeMinigameCleanup) { activeMinigameCleanup(); activeMinigameCleanup = null; }
    activeModal = null;
    modalOverlay.classList.add("hidden");
    modalOverlay.classList.remove("see-through");
  }

  function renderModalContent(b) {
    // Settings don't depend on the profile, and redrawing would drop a slider mid-drag.
    if (!profile || !world || b.type === "settings") return;
    if (b.type === "home") renderHomeModal();
    else if (b.type === "diner") renderDinerModal();
    else if (b.type === "factory") renderFactoryModal();
    else if (b.type === "bank") renderBankModal();
    else if (b.type === "dealership") renderDealershipModal();
    else if (b.type === "park" || b.type === "cinema" || b.type === "drive_in") renderSocialModal(b);
    else if (b.type === "town" || b.type === "works") renderTownModal();
    else if (b.type === "station") renderStationModal(b);
    else if (b.type === "clothing" || b.type === "look") renderLookModal(b);
    else if (b.type === "inn") renderInnModal(b);
    else if (b.type === "grill") renderGrillModal(b);
    else if (b.type === "boathouse") renderBoathouseModal(b);
    else if (b.type === "route_job" || b.type === "post_office") renderRouteModal(b);
    else renderServiceModal(b);
  }

  function renderHomeModal() {
    const ht = world.house_tiers[profile.house_tier];
    const due = billsDue();
    const partnerObj = profile.partner_id ? world.partners.find((p) => p.id === profile.partner_id) : null;
    modalBody.innerHTML = `
      <p style="font-size:13px;color:#43505e;margin-bottom:8px;">
        Residence: <b>${ht.name}</b> • Day ${profile.day} •
        ${partnerObj ? `Living with <b>${partnerObj.name}</b> (pays 35% of the mortgage)` : "Living alone. Visit the diner, the park, or the cinema to meet someone."}
      </p>
      <div class="modal-section">
        <h4>Household Bills and Rest</h4>
        <div class="row-between"><span>Mortgage</span><span class="amt-neg">$${profile.bills_due.mortgage.toFixed(2)}</span></div>
        <div class="row-between"><span>Electricity and water</span><span class="amt-neg">$${profile.bills_due.utilities.toFixed(2)}</span></div>
        <div class="row-between"><span>Groceries and milk delivery</span><span class="amt-neg">$${profile.bills_due.groceries.toFixed(2)}</span></div>
        ${profile.bills_due.claims ? `<div class="row-between"><span>Accident claims</span><span class="amt-neg">${usd(profile.bills_due.claims)}</span></div>` : ""}
        <div style="display:flex;gap:10px;margin-top:12px;flex-wrap:wrap;">
          <button class="btn-primary teal" id="m-pay-bills">Pay All Bills ($${due.toFixed(2)})</button>
          <button class="btn-primary gold" id="m-sleep" title="Restores all energy and health, and saves the game">Sleep Until Morning</button>
        </div>
      </div>
      <div class="modal-section">
        <h4>Save Point</h4>
        <div class="row-between">
          <span>Last save: <b>Day ${profile.saved.day}, ${usd(profile.saved.cash)} in cash</b>. If you die, you return here. Sleeping restores your energy and health, and also saves.</span>
          <button class="btn-primary teal" id="m-save">Save Now</button>
        </div>
      </div>
      <div class="modal-section">
        <h4>Mirror and Wardrobe</h4>
        <div class="row-between"><span>Change your skin, hair, and clothes for free.</span><button class="btn-primary teal" id="m-look">Change Your Look</button></div>
      </div>
      <div class="modal-section">
        <h4>Home Furnishings</h4>
        <div class="card-grid">
          ${world.furniture.map((f) => {
            const owned = profile.furniture.includes(f.id);
            return `<div class="item-tile">
              <div><b>${f.name}</b><p>${f.desc}</p></div>
              <button class="btn-sm ${owned ? "" : "accent"}" data-buy-furn="${f.id}" ${owned ? "disabled" : ""}>
                ${owned ? "Owned ✓" : `Buy ($${f.price})`}
              </button>
            </div>`;
          }).join("")}
        </div>
      </div>
    `;
    document.getElementById("m-pay-bills").onclick = () => sendAction("pay_bills");
    document.getElementById("m-look").onclick = openLookModal;
    document.getElementById("m-save").onclick = () => sendAction("save_game");
    document.getElementById("m-sleep").onclick = () => sendAction("sleep_next_day");
    modalBody.querySelectorAll("[data-buy-furn]").forEach((btn) => {
      btn.onclick = () => sendAction("buy_furniture", { item_id: btn.dataset.buyFurn });
    });
  }

  function renderDinerModal() {
    const betty = world.partners.find((p) => p.id === "betty");
    const rom = profile.romance.betty || 10;
    modalBody.innerHTML = `
      <div class="modal-section">
        <h4>Daily Job: Short-Order Cook ($18 + Tips)</h4>
        <p style="font-size:12.5px;color:#43505e;margin-bottom:10px;">
          Serve the right dish for each of 6 tickets. Better accuracy earns bigger tips. A shift uses 25 energy.
        </p>
        ${wageNote("diner")}
        <div id="diner-game-area">
          <button class="btn-primary" id="btn-start-diner-job" ${profile.energy < 15 ? "disabled" : ""}>Start Diner Shift</button>
          ${tiredNote()}
        </div>
      </div>
      <div class="modal-section">
        <h4>Blue Plate Special ($3)</h4>
        <div class="row-between">
          <span>Meatloaf and mashed potatoes restore 30 health. You have <b>${Math.round(profile.health)} of 100</b>.</span>
          <button class="btn-sm accent" id="btn-meal" ${profile.health >= 100 ? "disabled" : ""}>Order</button>
        </div>
      </div>
      <div class="modal-section">
        <h4>Meet ${betty.name}, ${betty.role}</h4>
        <p style="font-size:12px;color:#43505e;margin-bottom:8px;">${betty.bio}</p>
        <div class="romance-bar"><div style="width:${rom}%"></div></div>
        <div style="font-size:11px;font-weight:800;margin:4px 0 10px;">Romance: ${rom}%</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="btn-sm" data-soc="chat">Chat (5 Energy)</button>
          <button class="btn-sm accent" data-soc="milkshake">Share Milkshakes ($3.50)</button>
          <button class="btn-sm warn" data-soc="propose">Propose (75% Romance)</button>
        </div>
      </div>
    `;
    document.getElementById("btn-start-diner-job").onclick = startDinerMinigame;
    document.getElementById("btn-meal").onclick = () => sendAction("eat_meal");
    modalBody.querySelectorAll("[data-soc]").forEach((btn) => {
      btn.onclick = () => sendAction("social_partner", { partner_id: "betty", kind: btn.dataset.soc });
    });
  }

  function startDinerMinigame() {
    const menu = [
      { id: "burger", label: "Cheeseburger" },
      { id: "shake", label: "Cherry Shake" },
      { id: "pie", label: "Apple Pie" },
      { id: "coffee", label: "Hot Coffee" },
      { id: "fries", label: "Crinkle Fries" },
    ];
    let step = 0, hits = 0;
    const totalOrders = 6;
    let current = menu[Math.floor(Math.random() * menu.length)];
    const area = document.getElementById("diner-game-area");

    function renderStep() {
      area.innerHTML = `
        <div class="minigame-stage">
          <div style="font-size:12px;opacity:.8">Order ${step + 1} of ${totalOrders} • ${hits} correct</div>
          <div class="order-ticket">Serve: ${current.label}</div>
          <div class="food-buttons">
            ${menu.map((m) => `<button class="food-btn" data-food="${m.id}">${m.label}</button>`).join("")}
          </div>
        </div>
      `;
      area.querySelectorAll("[data-food]").forEach((b) => {
        b.onclick = () => {
          if (b.dataset.food === current.id) { hits++; RetroAudio.hit(); }
          else { RetroAudio.miss(); }
          step++;
          if (step >= totalOrders) {
            const score = Math.round((hits / totalOrders) * 100);
            sendAction("complete_job", { job_id: "diner_cook", score });
          } else {
            current = menu[Math.floor(Math.random() * menu.length)];
            renderStep();
          }
        };
      });
    }
    renderStep();
  }

  function renderFactoryModal() {
    modalBody.innerHTML = `
      <div class="modal-section">
        <h4>Daily Job: Assembly Line ($32 + Bonus)</h4>
        <p style="font-size:12.5px;color:#43505e;margin-bottom:10px;">
          Select <b>Rivet</b> as each chrome bumper passes through the green zone. A shift has 6 parts and uses 25 energy.
        </p>
        ${wageNote("factory")}
        <div id="factory-game-area">
          <button class="btn-primary" id="btn-start-factory-job" ${profile.energy < 15 ? "disabled" : ""}>Start Factory Shift</button>
          ${tiredNote()}
        </div>
      </div>
    `;
    document.getElementById("btn-start-factory-job").onclick = startFactoryMinigame;
  }

  function startFactoryMinigame() {
    const area = document.getElementById("factory-game-area");
    let partIdx = 0, hits = 0, pos = 0, speed = 1.15;
    const totalParts = 6;
    let rafId = null;

    area.innerHTML = `
      <div class="minigame-stage">
        <div id="fac-hud" style="font-size:12px;opacity:.85">Part 1 of ${totalParts} • 0 riveted</div>
        <div class="conveyor-track">
          <div class="conveyor-zone"></div>
          <div class="conveyor-part" id="fac-part"></div>
        </div>
        <button class="btn-primary teal" id="fac-rivet-btn">Rivet</button>
      </div>
    `;
    const partEl = document.getElementById("fac-part");
    const hudEl = document.getElementById("fac-hud");

    function nextPart() {
      partIdx++;
      pos = 0;
      speed = 1.15 + partIdx * 0.14;
      if (partIdx >= totalParts) {
        cancelAnimationFrame(rafId);
        activeMinigameCleanup = null;
        const score = Math.round((hits / totalParts) * 100);
        sendAction("complete_job", { job_id: "factory_line", score });
        return;
      }
      hudEl.textContent = `Part ${partIdx + 1} of ${totalParts} • ${hits} riveted`;
    }

    document.getElementById("fac-rivet-btn").onclick = () => {
      if (pos >= 39 && pos <= 59) { hits++; RetroAudio.hit(); }
      else { RetroAudio.miss(); }
      nextPart();
    };

    let lastTs = performance.now();
    function loop(now) {
      // Speed is per 60 Hz frame; scale it so 120 Hz screens aren't twice as hard.
      pos += speed * Math.max(0, Math.min(6, (now - lastTs) * 0.06));
      lastTs = now;
      if (pos > 96) { RetroAudio.miss(); nextPart(); }
      if (partIdx < totalParts) {
        partEl.style.left = `${pos}%`;
        rafId = requestAnimationFrame(loop);
      }
    }
    rafId = requestAnimationFrame(loop);
    activeMinigameCleanup = () => cancelAnimationFrame(rafId);
  }

  // -------------------------------------------------------------------------
  // Stations, shops, inns and jobs that are a round of stops
  // -------------------------------------------------------------------------
  const routeOf = (delivery) => world.routes[delivery.job || "mail_driver"] || world.routes.mail_driver;
  const verbNow = (delivery) => { const { verbs } = routeOf(delivery); return verbs[delivery.done % verbs.length]; };

  // The server turns away anyone below 15 energy, so say so before the shift.
  const tiredNote = () => (profile.energy < 15 ? `<p class="town-note">You're too tired for a shift. Get some rest first.</p>` : "");

  function routeCard(jobId) {
    const route = world.routes[jobId], active = profile.active_delivery;
    const mine = active && (active.job || "mail_driver") === jobId;
    let body = `<button class="btn-primary teal" data-start-route="${jobId}" ${profile.energy < 15 ? "disabled" : ""}>Start ${escapeHtml(route.title)}</button>
      ${tiredNote()}`;
    if (active) {
      body = `<div class="row-between"><span>${mine ? "In progress" : `You're already on another job: ${escapeHtml(routeOf(active).title)}`} (${active.done} of ${active.stops.length} done). Next stop: <b>${escapeHtml(active.stops[active.done].name)}</b></span>
        <button class="btn-sm warn" data-cancel-route>Cancel Job</button></div>`;
    }
    return `<div class="modal-section"><h4>Daily Job: ${escapeHtml(route.title)} ($${route.reward})</h4>
      <p class="town-note">${escapeHtml(route.pitch)} The job has ${route.count} stops and uses ${route.energy} energy.</p>${body}</div>`;
  }

  function wireRoutes() {
    modalBody.querySelectorAll("[data-start-route]").forEach((btn) => {
      btn.onclick = () => { sendMove(); sendAction("start_delivery", { job_id: btn.dataset.startRoute }); closeModal(); };
    });
    modalBody.querySelectorAll("[data-cancel-route]").forEach((btn) => { btn.onclick = () => sendAction("cancel_route"); });
  }

  function renderRouteModal(b) {
    modalBody.innerHTML = `<p class="town-lead">${escapeHtml(b.desc)}</p>${routeCard(b.job_id)}`;
    wireRoutes();
  }

  function renderStationModal(b) {
    const open = (w) => !w.needs || town.built.includes(w.needs);
    const project = (w) => atlas.lots.find((l) => l.id === w.needs);
    const growing = world.worlds.filter((w) => w.grows && !town.built.includes(w.grows.needs));
    modalBody.innerHTML = `
      <p class="town-lead">${escapeHtml(b.desc)}</p>
      <div class="modal-section"><h4>Departures</h4>
        ${world.worlds.filter((w) => w.id !== world.place.id).map((w) => {
          const fare = w.id === world.worlds[0].id ? 0 : world.ticket;
          return `<div class="row-between"><span><b>${escapeHtml(w.name)}</b><br>${escapeHtml(w.blurb)}${open(w) ? "" : `<br><b>Opens when the town finishes ${escapeHtml(`the ${project(w).name}`)}.</b>`}</span>
            <button class="btn-primary ${open(w) ? "teal" : ""}" data-travel="${w.id}" ${open(w) && profile.cash >= fare ? "" : "disabled"}>${open(w) ? `Travel (${fare ? usd(fare) : "Free"})` : "Not Open Yet"}</button></div>`;
        }).join("")}
        <p class="town-note">Your car travels with you, and the trip home is always free.</p>
        ${growing.map((w) => `<p class="town-note">${escapeHtml(w.name)} is growing too: ${escapeHtml(`the ${atlas.lots.find((l) => l.id === w.grows.needs).name}`)} will open a new district.</p>`).join("")}
      </div>
      ${b.job_id ? routeCard(b.job_id) : ""}`;
    modalBody.querySelectorAll("[data-travel]").forEach((btn) => {
      btn.onclick = () => {
        // Tickets are for people on foot.
        if (local.inCar) toggleCar();
        sendMove();
        sendAction("travel", { to: btn.dataset.travel });
      };
    });
    wireRoutes();
  }

  function renderInnModal(b) {
    modalBody.innerHTML = `
      <p class="town-lead">${escapeHtml(b.desc)}</p>
      <div class="modal-section"><h4>Take a Room for the Afternoon ($5)</h4>
        <div class="row-between"><span>A nap restores 50 energy and 20 health. You have ${Math.round(profile.energy)} energy and ${Math.round(profile.health)} health.<br>Only sleeping at home starts a new day and saves the game.</span>
        <button class="btn-primary teal" id="m-inn">Rest</button></div></div>`;
    document.getElementById("m-inn").onclick = () => { sendMove(); sendAction("rest_inn"); };
  }

  function renderGrillModal(b) {
    modalBody.innerHTML = `
      <p class="town-lead">${escapeHtml(b.desc)}</p>
      <div class="modal-section"><h4>Catch of the Day ($3)</h4>
        <div class="row-between"><span>Grilled fish restores 30 health. You have <b>${Math.round(profile.health)} of 100</b>.</span>
        <button class="btn-primary teal" id="m-grill" ${profile.health >= 100 ? "disabled" : ""}>Order</button></div></div>`;
    document.getElementById("m-grill").onclick = () => sendAction("eat_meal");
  }

  function renderBoathouseModal(b) {
    modalBody.innerHTML = `
      <p class="town-lead">${escapeHtml(b.desc)}</p>
      <div class="modal-section"><h4>Daily Job: Lake Fishing ($24 + Bonus)</h4>
        <p class="town-note">Watch the line and reel in the moment a fish bites. Reel too early and it gets away. A trip has 5 casts and uses 25 energy.</p>
        <div id="fish-area"><button class="btn-primary teal" id="btn-fish" ${profile.energy < 15 ? "disabled" : ""}>Start Fishing</button>${tiredNote()}</div></div>`;
    document.getElementById("btn-fish").onclick = startFishing;
  }

  function startFishing() {
    const area = document.getElementById("fish-area"), casts = 5, BITE_MS = 900;
    let cast = 0, caught = 0, biting = false, timer = null;
    area.innerHTML = `<div class="minigame-stage"><div id="fish-hud" style="font-size:12px;opacity:.8"></div>
      <div class="order-ticket" id="fish-state" role="status"></div><button class="btn-primary teal" id="fish-reel">Reel In</button></div>`;
    const hud = document.getElementById("fish-hud"), state = document.getElementById("fish-state");
    function next() {
      biting = false;
      hud.textContent = `Cast ${cast + 1} of ${casts} • ${caught} caught`;
      state.textContent = "Waiting for a bite…";
      timer = setTimeout(() => {
        biting = true;
        state.textContent = "A bite!";
        timer = setTimeout(() => land(false), BITE_MS);
      }, 900 + Math.random() * 2200);
    }
    function land(hit) {
      clearTimeout(timer);
      if (hit) { caught++; RetroAudio.hit(); } else RetroAudio.miss();
      if (++cast < casts) return next();
      activeMinigameCleanup = null;
      sendAction("complete_job", { job_id: "fishing", score: Math.round((caught / casts) * 100) });
    }
    document.getElementById("fish-reel").onclick = () => land(biting);
    activeMinigameCleanup = () => clearTimeout(timer);
    next();
  }

  // --- Looks ----------------------------------------------------------------
  const lookFor = (look, shirt) => {
    const { looks } = world;
    return { skin: looks.skins[look.skin], hair: looks.hair[look.hair], style: look.style, pants: looks.pants[look.pants], hat: look.hat, top: look.top, color: shirt };
  };
  // Townspeople have no saved look: theirs follows from their id.
  function lookOf(e) {
    if (e.lk) {
      const [skin, hair, style, pants, hat, top] = e.lk.split("|");
      return lookFor({ skin, hair, style: Number(style), pants, hat, top }, e.c);
    }
    let h = 7;
    for (let i = 0; i < e.id.length; i++) h = (h * 31 + e.id.charCodeAt(i)) >>> 0;
    const { looks } = world;
    return {
      skin: looks.skins[h % looks.skins.length], hair: TownArt.HAIR[(h >> 3) % TownArt.HAIR.length], style: (h >> 6) % 4,
      pants: looks.pants[(h >> 9) % looks.pants.length], hat: e.bot && !e.job && h % 3 === 0, color: e.c,
    };
  }

  function openLookModal() {
    if (!profile || dead) return;
    openBuildingModal({ type: "look", name: "Your Look", district: "Mirror" });
  }

  function renderLookModal(b) {
    const { looks } = world, { look } = profile;
    const shop = b.type === "clothing";
    const swatches = (key, colors, current, label) => `<div class="look-row"><span>${label}</span><div class="swatches">${colors.map((c, i) => {
      const on = key === "shirt" ? c === current : i === current;
      return `<button class="swatch ${on ? "on" : ""}" style="background:${c}" data-look="${key}" data-value="${key === "shirt" ? c : i}" aria-pressed="${on}" aria-label="${label} ${i + 1}"></button>`;
    }).join("")}</div></div>`;
    const worn = (slot, label) => {
      const owned = looks.garments.filter((g) => g.slot === slot && profile.wardrobe.includes(g.id));
      return `<div class="look-row"><span>${label}</span><div class="swatches">${[{ id: "", name: "None" }, ...owned].map((g) =>
        `<button class="btn-sm ${look[slot] === g.id ? "accent" : ""}" data-look="${slot}" data-value="${g.id}" aria-pressed="${look[slot] === g.id}">${escapeHtml(g.name)}</button>`).join("")}</div></div>`;
    };
    const stock = shop ? looks.garments.filter((g) => g.shop === b.id) : [];
    modalBody.innerHTML = `
      ${shop ? `<p class="town-lead">${escapeHtml(b.desc)}</p><div class="modal-section"><h4>For Sale</h4><div class="card-grid">${stock.map((g) => {
        const owned = profile.wardrobe.includes(g.id);
        return `<div class="item-tile"><div class="garment"><canvas data-preview="${g.id}" width="120" height="120" aria-hidden="true"></canvas><b>${escapeHtml(g.name)}</b></div>
          <button class="btn-sm ${owned ? "" : "accent"}" data-garment="${g.id}" ${owned || profile.cash < g.price ? "disabled" : ""}>${owned ? "Owned ✓" : `Buy ($${g.price})`}</button></div>`;
      }).join("")}</div></div>` : ""}
      <div class="modal-section look-panel">
        <canvas id="look-preview" width="280" height="280" role="img" aria-label="How you look now"></canvas>
        <div class="look-options">
          ${swatches("skin", looks.skins, look.skin, "Skin")}
          ${swatches("hair", looks.hair, look.hair, "Hair")}
          <div class="look-row"><span>Style</span><div class="swatches">${looks.styles.map((s, i) => `<button class="btn-sm ${look.style === i ? "accent" : ""}" data-look="style" data-value="${i}" aria-pressed="${look.style === i}">${s}</button>`).join("")}</div></div>
          ${swatches("shirt", looks.shirts, profile.avatar_color, "Shirt")}
          ${swatches("pants", looks.pants, look.pants, "Pants")}
          ${worn("top", "Top")}
          ${worn("hat", "Hat")}
        </div>
      </div>
      <p class="town-note">Everyone in town can see your look. More hats and jackets are sold at ${[...new Set(looks.garments.map((g) => g.shop))].filter((id) => id !== b.id).map((id) => escapeHtml(atlas.buildings.find((o) => o.id === id).name)).join(" and ").replace(/ and (?=.* and )/g, ", ").replace(/(, .*) and /, "$1, and ")}.</p>`;
    drawLook(document.getElementById("look-preview"), look);
    modalBody.querySelectorAll("[data-preview]").forEach((el) => {
      const g = looks.garments.find((item) => item.id === el.dataset.preview);
      drawLook(el, { ...look, [g.slot]: g.id });
    });
    modalBody.querySelectorAll("[data-look]").forEach((btn) => {
      btn.onclick = () => {
        const { look: key, value } = btn.dataset;
        sendAction("set_look", { look: { [key]: ["shirt", "hat", "top"].includes(key) ? value : Number(value) } });
      };
    });
    modalBody.querySelectorAll("[data-garment]").forEach((btn) => {
      btn.onclick = () => { sendMove(); sendAction("buy_garment", { item_id: btn.dataset.garment }); };
    });
  }

  function drawLook(el, look) {
    const c = el.getContext("2d"), size = el.width / 34;
    c.scale(size, size);
    TownArt.person(c, { x: 17, y: 16, angle: Math.PI / 2, moving: false, ...lookFor(look, profile.avatar_color) }, { sun: { x: 0.2, y: 0.3, dark: 0.15 }, time: 0 });
  }

  function renderBankModal() {
    const curTier = world.house_tiers[profile.house_tier];
    const nextTier = world.house_tiers[profile.house_tier + 1];
    const due = billsDue();
    modalBody.innerHTML = `
      <div class="modal-section">
        <h4>Home Upgrades</h4>
        <p style="font-size:13px;margin-bottom:10px;">
          Current home: <b>${curTier.name}</b> ($${curTier.daily_mortgage} daily mortgage, ${curTier.max_energy} maximum energy)
        </p>
        <div style="display:flex;gap:10px;flex-wrap:wrap;">
          <button class="btn-primary teal" id="bank-pay-bills">Pay All Bills ($${due.toFixed(2)})</button>
          ${nextTier
            ? `<button class="btn-primary gold" id="bank-upgrade-house">Upgrade to ${nextTier.name} ($${nextTier.cost})</button>`
            : `<span style="font-weight:800;color:#1f7a4c;">You own the finest home in town ✓</span>`}
        </div>
      </div>
      <div class="modal-section">
        <h4>Recent Income and Expenses</h4>
        ${(profile.ledger || []).slice(0, 12).map((row) => `
          <div class="row-between">
            <span>Day ${row.day}: ${escapeHtml(row.label)}</span>
            <span class="${row.amount >= 0 ? "amt-pos" : "amt-neg"}">${row.amount >= 0 ? "+" : "−"}$${Math.abs(row.amount).toFixed(2)}</span>
          </div>
        `).join("")}
      </div>
    `;
    document.getElementById("bank-pay-bills").onclick = () => sendAction("pay_bills");
    const up = document.getElementById("bank-upgrade-house");
    if (up) up.onclick = () => sendAction("upgrade_house");
  }

  function renderBodyShop(car) {
    const damage = carDamage();
    const cost = damage * car.repair_rate;
    const claims = profile.bills_due.claims || 0;
    const here = distToGarage() <= world.garage.radius;
    let action = `<b class="amt-pos">No damage</b>`;
    if (damage && !here) {
      action = damage >= 100
        ? `<button class="btn-primary gold" id="btn-tow">Call a Tow Truck (${usd(world.tow_fee)})</button>`
        : `<b>Bring the car here for repairs</b>`;
    } else if (damage) {
      action = `<button class="btn-primary" id="btn-repair">${profile.cash >= cost ? `Repair Car (${usd(cost)})` : `Pay Toward Repairs (${usd(cost)} Total)`}</button>`;
    }
    const history = (profile.accidents || []).map((a) => {
      const money = a.payout ? `<span class="amt-pos">+${usd(a.payout)}</span>`
        : a.claim ? `<span class="amt-neg">−${usd(a.claim)}</span>` : "<span>No claim</span>";
      return `<div class="row-between"><span>Day ${a.day}: ${escapeHtml(a.reason)}</span>${money}</div>`;
    }).join("");
    return `
      <div class="modal-section">
        <h4>Johnny's Body Shop</h4>
        <div class="condition-bar" role="img" aria-label="Car condition ${100 - damage}%"><div class="${damage > 60 ? "bad" : damage > 25 ? "worn" : ""}" style="width:${100 - damage}%"></div></div>
        <div class="row-between"><span>Condition: <b>${damage >= 100 ? "Wrecked" : `${100 - damage}%`}</b></span>${action}</div>
        ${claims ? `<div class="row-between"><span>Accident claims due: <b class="amt-neg">${usd(claims)}</b></span><button class="btn-sm warn" id="btn-claims">Settle Claims</button></div>` : ""}
      </div>
      ${history ? `<div class="modal-section"><h4>Accident Record</h4>${history}</div>` : ""}`;
  }

  function renderDealershipModal() {
    const car = world.cars[profile.car_id];
    const fuelPct = Math.round((profile.fuel / car.fuel_cap) * 100);
    modalBody.innerHTML = `
      ${renderBodyShop(car)}
      <div class="modal-section">
        <h4>Gas ($0.29 per Gallon)</h4>
        <p style="font-size:13px;margin-bottom:10px;">Current car: <b>${car.name}</b> • Fuel: <b>${fuelPct}%</b></p>
        <button class="btn-primary gold" id="btn-refuel">Fill the Tank</button>
      </div>
      <div class="modal-section">
        <h4>Paint Shop (${usd(world.paint_price)})</h4>
        ${distToGarage() <= world.garage.radius ? `<div class="swatches">${world.paints.map((c) => `<button class="swatch ${myColor() === c.color ? "on" : ""}" style="background:${c.color}" data-paint="${c.color}" title="${c.name}" aria-label="${c.name}" ${myColor() === c.color || profile.cash < world.paint_price ? "disabled" : ""}></button>`).join("")}</div>` : `<p class="town-note">Bring the car here to have it painted.</p>`}
      </div>
      <div class="modal-section">
        <h4>Showroom</h4>
        <div class="card-grid">
          ${Object.values(world.cars).map((c) => {
            const owned = profile.owned_cars.includes(c.id);
            const active = profile.car_id === c.id;
            return `<div class="item-tile">
              <div>
                <canvas class="car-preview" data-car="${c.id}" width="192" height="100" aria-hidden="true"></canvas>
                <b>${c.name}</b>
                <p>Top speed: ${c.max_speed} • Tank: ${c.fuel_cap}</p>
              </div>
              <button class="btn-sm ${active ? "" : "accent"}" data-buy-car="${c.id}" ${active ? "disabled" : ""}>
                ${active ? "Current Car ✓" : owned ? "Switch to This Car" : `Buy ($${c.price})`}
              </button>
            </div>`;
          }).join("")}
        </div>
      </div>
    `;
    modalBody.querySelectorAll("[data-car]").forEach((el) => {
      const c = world.cars[el.dataset.car], g = el.getContext("2d");
      g.scale(2.9, 2.9);
      TownArt.car(g, { x: 33, y: 17, angle: 0, color: profile.car_paint[c.id] || c.color, accent: c.accent, kind: c.body }, { sun: { x: 0.1, y: 0.2, dark: 0.1 }, snow: 0, time: 0 });
    });
    modalBody.querySelectorAll("[data-paint]").forEach((btn) => {
      btn.onclick = () => { sendMove(); sendAction("paint_car", { color: btn.dataset.paint }); };
    });
    document.getElementById("btn-refuel").onclick = () => sendAction("refuel");
    [["btn-repair", "repair_car"], ["btn-tow", "tow_car"], ["btn-claims", "pay_claims"]].forEach(([id, action]) => {
      const btn = document.getElementById(id);
      if (btn) btn.onclick = () => sendAction(action);
    });
    modalBody.querySelectorAll("[data-buy-car]").forEach((btn) => {
      btn.onclick = () => sendAction("buy_car", { car_id: btn.dataset.buyCar });
    });
  }

  function renderSocialModal(b) {
    const isMovie = b.type === "cinema" || b.type === "drive_in";
    modalBody.innerHTML = `
      <p style="font-size:13px;color:#43505e;margin-bottom:8px;">${b.desc}</p>
      <div class="modal-section">
        <h4>Townspeople and Romance</h4>
        <div class="card-grid">
          ${world.partners.map((p) => {
            const rom = profile.romance[p.id] || 10;
            const isMyPartner = profile.partner_id === p.id;
            return `<div class="item-tile">
              <div>
                <b>${p.name} ${isMyPartner ? "♥" : ""}</b>
                <p>${p.role}</p>
                <p style="margin-top:4px;">${p.bio}</p>
                <div class="romance-bar" style="margin-top:8px;"><div style="width:${rom}%"></div></div>
                <div style="font-size:11px;font-weight:800;margin-top:3px;">Romance: ${rom}%</div>
              </div>
              <div style="display:flex;gap:5px;flex-wrap:wrap;">
                <button class="btn-sm" data-p="${p.id}" data-k="chat">Chat</button>
                <button class="btn-sm accent" data-p="${p.id}" data-k="${isMovie ? "cinema" : "milkshake"}">
                  ${isMovie ? "Movie ($6)" : "Date ($3.50)"}
                </button>
                <button class="btn-sm warn" data-p="${p.id}" data-k="propose">${isMyPartner ? "Partner ♥" : "Propose"}</button>
              </div>
            </div>`;
          }).join("")}
        </div>
      </div>
    `;
    modalBody.querySelectorAll("[data-p]").forEach((btn) => {
      btn.onclick = () => sendAction("social_partner", { partner_id: btn.dataset.p, kind: btn.dataset.k });
    });
  }

  // -------------------------------------------------------------------------
  // The town: what changed, what needs work, and lending a hand
  // -------------------------------------------------------------------------
  const FINE = { c: 100, g: 1 };
  const treeState = (id) => ({ ...FINE, ...(town && town.trees[id]) });
  const lampState = (id) => (town && town.lamps[id]) || FINE;
  const WEATHER_NAMES = { clear: "clear", cloudy: "cloudy", rain: "rain", storm: "storm", snow: "snow", fog: "fog" };
  const capital = (s) => s[0].toUpperCase() + s.slice(1);

  function applyTown(next) {
    town = next;
    refreshPlace();
    if (activeModal && activeModal.type === "town") refreshTownModal();
  }

  // The world you're in, as wide as it is today.
  function refreshPlace() {
    if (!town) return;
    const span = (w) => Math.max(w.w, w.grows ? w.grows.w : 0);
    const here = world.worlds.find((w) => local.x >= w.x - 200 && local.x <= w.x + span(w) + 200) || world.worlds[0];
    const moved = !world.place || world.place.id !== here.id;
    const place = { ...here, w: here.grows && town.built.includes(here.grows.needs) ? here.grows.w : here.w };
    // Keep only what is here and open: roads and mountains are drawn past the
    // edge of their world, so they would show up in the others.
    const isHere = (item) => (!item.needs || town.built.includes(item.needs)) && item.x >= place.x - 200 && item.x <= place.x + place.w + 200;
    world = { ...atlas, place };
    for (const key of ["roads", "buildings", "barriers", "trees", "lamps", "lots", "partners"]) world[key] = atlas[key].filter(isHere);
    structures = [...world.buildings, ...world.lots.filter((l) => l.type !== "road" && town.built.includes(l.id))];
    // Walls go up once the foundation is in. Parks and the drive-in stay open.
    const rising = town.projects.filter((p) => p.work > 22).map((p) => world.lots.find((l) => l.id === p.id)).filter(Boolean);
    solids = [...structures, ...rising, ...world.barriers].filter((b) => !TownArt.isOpen(b.type));
    if (moved) {
      env.snow = sky().snow;
      env.rain = env.snowing = env.fog = 0;
      document.getElementById("hud-place").textContent = `${here.name.toUpperCase()} 1955`;
    }
  }

  const inBounds = (x, y, pad) => {
    const { place } = world;
    return [Math.max(place.x + pad, Math.min(place.x + place.w - pad, x)), Math.max(place.y + pad, Math.min(place.y + place.h - pad, y))];
  };

  // Season and weather where you are: it never snows at the beach.
  function sky() {
    const { weather, season, snow } = town;
    const theme = world.place ? world.place.theme : "town";
    if (theme === "beach") return { season: "summer", weather: weather === "snow" || weather === "fog" ? "clear" : weather, snow: 0 };
    if (theme === "mountain") return { season: "winter", weather: weather === "rain" || weather === "storm" ? "snow" : weather, snow: 0.85 };
    return { season, weather, snow: snow / 100 };
  }

  const outside = (b, x, y) => Math.hypot(Math.max(b.x - x, 0, x - b.x - b.w), Math.max(b.y - y, 0, y - b.y - b.h));

  // The nearest thing you could work on from here, on foot.
  function findHelpSite() {
    if (!town || local.inCar) return null;
    let best = null;
    const consider = (site, distance) => {
      if (distance < 72 && (!best || distance < best.distance)) best = { ...site, distance };
    };
    const spot = (site) => consider(site, Math.hypot(local.x - site.x, local.y - site.y));
    for (const p of town.potholes) spot({ kind: "pothole", id: p.id, x: p.x, y: p.y, c: p.c, verb: "fill this pothole" });
    for (const l of world.lamps) {
      const s = lampState(l.id);
      if (s.down || s.c < 60) spot({ kind: "lamp", id: l.id, x: l.x, y: l.y, c: s.c, verb: "fix this street lamp" });
    }
    for (const t of world.trees) {
      const s = treeState(t.id);
      if (s.down || s.c < 75) spot({ kind: "tree", id: t.id, x: t.x, y: t.y, c: s.c, verb: s.down ? "clear and replant this tree" : "treat this tree" });
    }
    for (const b of structures) {
      const s = town.buildings[b.id];
      if (s && s.c < 88) consider({ kind: "building", id: b.id, place: b, x: b.door.x, y: b.door.y, c: s.c, verb: `repair ${b.name}` }, outside(b, local.x, local.y) + 8);
    }
    for (const p of town.projects) {
      const place = world.lots.find((l) => l.id === p.id) || structures.find((b) => `paint:${b.id}` === p.id);
      if (place) consider({ kind: "project", id: p.id, place, x: place.door.x, y: place.door.y, c: p.work, ready: p.ready, verb: p.name.startsWith("Repaint") ? "paint" : `build the ${p.name}` }, outside(place, local.x, local.y) + 12);
    }
    return best;
  }

  let nextHelpAt = 0;
  function lendHand() {
    const now = performance.now();
    if (!helpSite || local.inCar || now < nextHelpAt) return;
    nextHelpAt = now + 560;
    sendMove(); // The server checks the distance, so tell it where we are first.
    sendAction("help_repair", { kind: helpSite.kind, id: helpSite.id });
    if (profile.energy < 4 || (helpSite.kind === "project" && !helpSite.ready)) return;
    const place = helpSite.place;
    const x = place ? Math.max(place.x, Math.min(place.x + place.w, local.x)) : helpSite.x;
    const y = place ? Math.max(place.y, Math.min(place.y + place.h, local.y)) : helpSite.y;
    if (x !== local.x || y !== local.y) local.angle = Math.atan2(y - local.y, x - local.x);
    local.workingUntil = now + 620;
    RetroAudio.hammer();
    for (let i = 0; i < 7; i++) workDust(local.x + Math.cos(local.angle) * 18, local.y + Math.sin(local.angle) * 18);
  }

  function hitPotholes(now) {
    if (now < local.potholeUntil || Math.abs(local.speed) < 120) return;
    const hole = town.potholes.find((p) => Math.hypot(p.x - local.carX, p.y - local.carY) < 19);
    if (!hole) return;
    local.potholeUntil = now + 1300;
    sendMove();
    sendWS({ type: "crash", ps: local.placeSeq, with: "pothole", id: hole.id, v: Math.abs(local.speed) });
    if (!calmMotion.matches) shake = Math.max(shake, 7);
    local.speed *= 0.72;
    RetroAudio.crash(0.12);
    for (let i = 0; i < 8; i++) workDust(hole.x, hole.y);
  }

  function openTownModal() {
    if (!profile || !town) return;
    openBuildingModal({ type: "town", name: "Town Notice Board", district: "Public Works" });
  }

  // The town stays visible behind this one, so changes can be judged as they're made.
  function openSettings() {
    if (!profile || dead) return;
    closeModal();
    keys = {};
    activeModal = { type: "settings" };
    modalTag.textContent = "SAVED ON THIS DEVICE";
    modalTitle.textContent = "Settings";
    TownSettings.render(modalBody, usesTouch);
    document.getElementById("set-bench").onclick = () => {
      closeModal();
      benchPanel.classList.remove("hidden");
    };
    modalOverlay.classList.add("see-through");
    modalOverlay.classList.remove("hidden");
    modalOverlay.firstElementChild.scrollTop = 0;
  }

  const toggleHUD = () => TownSettings.set("clean", !settings.clean);

  const townPlan = (b) => world.lots.find((l) => l.id === b.id && !town.built.includes(l.id));

  // The board updates while open. Wait while a button is held, or its click is lost.
  let pointerHeld = false;
  window.addEventListener("pointerdown", () => { pointerHeld = true; }, true);
  for (const type of ["pointerup", "pointercancel"]) window.addEventListener(type, () => { setTimeout(() => { pointerHeld = false; }, 0); }, true);
  function refreshTownModal() {
    if (pointerHeld) return;
    const focused = document.activeElement && document.activeElement.dataset && document.activeElement.dataset.give;
    renderTownModal();
    if (focused) {
      const again = modalBody.querySelector(`[data-give="${focused}"]`);
      if (again) again.focus({ preventScroll: true });
    }
  }

  function meter(percent, label, tone = "") {
    return `<div class="condition-bar" role="img" aria-label="${escapeHtml(label)}"><div class="${tone}" style="width:${percent}%"></div></div>`;
  }

  function renderTownModal() {
    const [first, ...later] = town.projects;
    const give = (id, amounts) => amounts.map((n) =>
      `<button class="btn-sm ${n > 5 ? "accent" : ""}" data-give="${id}|${n}" ${profile.cash < n ? "disabled" : ""}>Donate $${n}</button>`).join("");
    const ranks = world.civic_ranks;
    const civic = profile.civic || 0;
    const rank = ranks.reduce((best, r) => (civic >= r.points ? r : best), ranks[0]);
    const next = ranks[ranks.indexOf(rank) + 1];
    modalBody.innerHTML = `
      <p class="town-lead">${capital(town.season)} ${town.year}, day ${town.season_day}. Weather: ${WEATHER_NAMES[town.weather]}.
        Town fund: <b class="amt-pos">${usd(town.fund)}</b>, replenished by taxes every midnight. Well-kept businesses pay more.</p>
      ${first ? `<div class="modal-section">
        <h4>Now Building</h4>
        <div class="row-between"><b>${escapeHtml(first.name)}</b><span>${first.work}% complete</span></div>
        ${meter(first.work, `${first.work}% built`)}
        <p class="town-note">${escapeHtml(first.perk)} ${first.ready ? "The crew works on it when no urgent repairs are needed." : "<b>Awaiting funds.</b> Taxes arrive at midnight, or you can donate."}</p>
        <div class="town-give">${give(first.id, [5, 20, 50])}</div>
      </div>` : ""}
      <div class="modal-section">
        <h4>Repairs Needed (${town.repair_count})</h4>
        ${town.repairs.length ? town.repairs.map((r) => {
          const helper = town.workers.find((w) => w.status.endsWith(`: ${r.name}`));
          return `<div class="row-between"><span>${escapeHtml(r.name)}</span><span>${helper ? `<b>${escapeHtml(helper.name)}</b>, ` : ""}${r.c}%</span></div>`;
        }).join("") : `<p class="town-note">Everything is in good shape today.</p>`}
        <p class="town-note">Walk up to any of these and hold <b>R</b> to help. Each round uses 4 energy and pays up to $1.25.</p>
        <div class="town-give">${give("", [5, 20])}<span class="town-note">to the Town Repair Fund</span></div>
      </div>
      <div class="modal-section">
        <h4>Your Standing: ${escapeHtml(rank.title)}</h4>
        ${meter(next ? Math.round(((civic - rank.points) / (next.points - rank.points)) * 100) : 100, `${civic} community points`)}
        <p class="town-note">${civic} community points. ${next ? `Earn ${next.points - civic} more to become ${escapeHtml(next.title)}` : "The town couldn't be prouder"}.${rank.mood ? ` Your standing adds ${rank.mood} mood each morning.` : " A higher standing lifts your mood each morning."}</p>
      </div>
      ${later.length ? `<div class="modal-section"><h4>Planned Projects</h4>
        <p class="town-note">Donations move a project up the list.</p>
        ${later.map((p) => `<div class="row-between"><span><b>${escapeHtml(p.name)}</b> (${usd(p.cost)})<br>${escapeHtml(p.perk)}${p.paid ? ` ${usd(p.paid)} donated so far.` : ""}</span><span class="town-give">${give(p.id, [5, 20])}</span></div>`).join("")}
      </div>` : ""}
      <div class="modal-section"><h4>Town Staff</h4>
        ${town.workers.map((w) => `<div class="row-between"><span><b>${escapeHtml(w.name)}</b> ${escapeHtml(w.title)}</span><span class="town-status">${escapeHtml(w.status)}</span></div>`).join("")}
      </div>
      <div class="modal-section"><h4>Town News</h4>
        ${town.news.map((n) => `<div class="row-between"><span>${escapeHtml(n.text)}</span><span class="town-status">${n.day === town.day ? "Today" : town.day - n.day === 1 ? "Yesterday" : `${town.day - n.day} days ago`}</span></div>`).join("")}
      </div>`;
    modalBody.querySelectorAll("[data-give]").forEach((btn) => {
      const [id, amount] = btn.dataset.give.split("|");
      btn.onclick = () => sendAction("donate", { project_id: id, amount: Number(amount) });
    });
  }

  function renderServiceModal(b) {
    const services = {
      pie_shop: { title: "Pie and Coffee ($2)", text: `Restores 20 energy. You have ${Math.round(profile.energy)}.`, label: "Order", action: "eat_pie" },
      clinic: { title: "See the Doctor ($6)", text: `Restores full health. You have ${Math.round(profile.health)} of 100.`, label: "Get Treated", action: "see_doctor" },
      ballpark: { title: "Play a Few Innings", text: "Adds 12 mood and uses 10 energy.", label: "Play Ball", action: "play_ball" },
    };
    const s = services[b.type];
    modalBody.innerHTML = `
      <p class="town-lead">${escapeHtml(b.desc)}</p>
      ${s ? `<div class="modal-section"><h4>${s.title}</h4><div class="row-between"><span>${s.text}</span><button class="btn-primary teal" id="m-service">${s.label}</button></div></div>` : ""}`;
    if (s) document.getElementById("m-service").onclick = () => sendAction(s.action);
  }

  function wageNote(buildingId) {
    const c = (town.buildings[buildingId] || FINE).c;
    const percent = Math.round((0.8 + 0.3 * (c / 100)) * 100);
    return `<p class="town-note">Building condition: ${c}%. Today's wage is ${percent}% of the standard rate.</p>`;
  }

  // -------------------------------------------------------------------------
  // Input & Driving / Walking Physics
  // -------------------------------------------------------------------------
  window.addEventListener("keydown", (e) => {
    const focused = document.activeElement;
    if (focused && focused.tagName === "INPUT") {
      if (e.key === "Escape") {
        focused.blur();
        if (activeModal && activeModal.type === "settings") closeModal();
      }
      return;
    }
    // Leave browser shortcuts such as Ctrl+F alone.
    if (!profile || dead || !e.key || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    keys[k] = true;
    if (k.startsWith("arrow") && !activeModal) e.preventDefault();
    if (e.repeat) return;

    if (k === "escape" && activeModal) closeModal();
    if (k === "b") benchPanel.classList.toggle("hidden");
    if (activeModal) return;
    if (k === "h") honk();
    if (k === "f") toggleCar();
    if (k === "e") handleInteract();
    if (k === "t") openTownModal();
    if (k === "u") toggleHUD();
    if (k === "o") openSettings();
    if (k === "c") openLookModal();
    if (k === "enter") {
      e.preventDefault();
      keys = {};
      document.body.classList.add("chatting"); // Shows a hidden chat while typing
      chatInput.focus();
    }
  });

  window.addEventListener("keyup", (e) => {
    if (e.key) keys[e.key.toLowerCase()] = false;
  });

  // No keyup arrives after the window loses focus, which would leave a key stuck.
  window.addEventListener("blur", () => { keys = {}; });

  function honk() {
    if (local.inCar) RetroAudio.horn();
  }

  // Touch controls: an on-screen stick stands in for WASD, buttons for E, F, H.
  let usesTouch = false;
  let stickPointer = null;

  function enableTouch() {
    if (usesTouch) return;
    usesTouch = true;
    document.body.classList.add("touch");
    chatInput.placeholder = "Tap to chat…";
    layoutHUD();
  }
  if (window.matchMedia && window.matchMedia("(hover: none) and (pointer: coarse)").matches) enableTouch();
  window.addEventListener("touchstart", enableTouch, { passive: true, once: true });

  function moveStick(e) {
    const box = touchStick.getBoundingClientRect();
    const reach = box.width / 2; // On screen; the knob moves in unscaled pixels
    const travel = touchStick.offsetWidth * 0.3;
    let dx = (e.clientX - box.left - reach) / reach;
    let dy = (e.clientY - box.top - reach) / reach;
    const len = Math.hypot(dx, dy);
    if (len > 1) { dx /= len; dy /= len; }
    touchKnob.style.transform = `translate(${dx * travel}px, ${dy * travel}px)`;
    keys.arrowleft = dx < -0.32;
    keys.arrowright = dx > 0.32;
    keys.arrowup = dy < -0.32;
    keys.arrowdown = dy > 0.32;
  }

  function releaseStick(e) {
    if (e.pointerId !== stickPointer) return;
    stickPointer = null;
    touchKnob.style.transform = "";
    keys.arrowleft = keys.arrowright = keys.arrowup = keys.arrowdown = false;
  }

  touchStick.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    if (document.activeElement) document.activeElement.blur();
    stickPointer = e.pointerId;
    touchStick.setPointerCapture(e.pointerId);
    moveStick(e);
  });
  touchStick.addEventListener("pointermove", (e) => { if (e.pointerId === stickPointer) moveStick(e); });
  touchStick.addEventListener("pointerup", releaseStick);
  touchStick.addEventListener("pointercancel", releaseStick);

  const touchActions = { e: handleInteract, f: toggleCar, h: honk };
  touchControls.querySelectorAll("[data-key]").forEach((btn) => {
    btn.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      if (profile && !activeModal && !dead) touchActions[btn.dataset.key]();
    });
  });
  // Held rather than tapped, like the R key
  helpButton.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    helpButton.setPointerCapture(e.pointerId);
    keys.r = !activeModal && !dead;
  });
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) helpButton.addEventListener(type, () => { keys.r = false; });
  // iOS Safari still offers its long-press menu and double-tap zoom without this.
  touchControls.addEventListener("touchstart", (e) => e.preventDefault(), { passive: false });
  touchControls.addEventListener("contextmenu", (e) => e.preventDefault());

  function toggleCar() {
    if (local.inCar) {
      local.inCar = false;
      stopMotion();
      // Step out on whichever side isn't inside a wall.
      for (const side of [0.5, -0.5, 1, 0]) {
        local.x = local.carX + Math.cos(local.carAngle + Math.PI * side) * 34;
        local.y = local.carY + Math.sin(local.carAngle + Math.PI * side) * 34;
        if (!collidesBuilding(local.x, local.y, 14)) break;
      }
      RetroAudio.door();
      updateHUD();
    } else {
      const dist = Math.hypot(local.x - local.carX, local.y - local.carY);
      if (dist < 78) {
        local.inCar = true;
        local.x = local.carX;
        local.y = local.carY;
        local.angle = local.carAngle;
        RetroAudio.door();
        updateHUD();
      } else {
        toast("Walk closer to your car to get in.");
      }
    }
  }

  function findNearbyBuilding() {
    if (!world) return null;
    // Plans can be read on foot; from a car they would only be in the way.
    const plans = local.inCar ? [] : world.lots.filter((l) => !town.built.includes(l.id));
    for (const b of [...structures, ...plans]) {
      const d = Math.hypot(local.x - b.door.x, local.y - b.door.y);
      if (d < (townPlan(b) ? 46 : 82)) return b;
    }
    return null;
  }

  function handleInteract() {
    // Priority 1: Active mail delivery dropoff!
    if (profile.active_delivery) {
      const ad = profile.active_delivery;
      const stop = ad.stops[ad.done];
      if (Math.hypot(local.x - stop.x, local.y - stop.y) < 120) {
        sendMove(); // The server checks the distance, so tell it where we are first.
        sendAction("deliver_stop");
        return;
      }
    }
    const b = findNearbyBuilding();
    if (canTow() && (local.inCar || !b || b.type === "mailbox")) {
      sendMove(); // The tow truck also needs to know where the car is.
      sendAction("tow_car");
      return;
    }
    if (b && townPlan(b)) openTownModal();
    else if (b && b.type !== "mailbox") openBuildingModal(b);
  }

  const buildingAt = (x, y, pad) =>
    solids.find((b) => x > b.x - pad && x < b.x + b.w + pad && y > b.y - pad && y < b.y + b.h + pad);
  const collidesBuilding = (x, y, pad) => Boolean(buildingAt(x, y, pad));

  function sendMove() {
    lastMoveSend = performance.now();
    sendWS({
      type: "move",
      x: local.x, y: local.y, a: local.angle,
      drv: local.inCar ? 1 : 0,
      cx: local.carX, cy: local.carY, ca: local.carAngle,
      fuel: profile.fuel,
      v: Math.round(local.inCar ? local.speed : 0),
      ps: local.placeSeq,
    });
  }

  // -------------------------------------------------------------------------
  // Collisions. The client sees and feels them; the server settles who pays.
  // -------------------------------------------------------------------------
  const MIN_IMPACT = 60; // Same limit as the server
  const CAR_HALF_L = 24, CAR_HALF_W = 13;
  const particles = [];
  let shake = 0;
  let hurtFlash = 0;
  let lastReport = 0;

  // What a car at x, y runs into. Trees stop cars at the trunk; you can drive
  // under the leaves. Saplings and anything already knocked over don't.
  function carObstacle(x, y) {
    const b = buildingAt(x, y, 22);
    if (b) return { kind: "building", id: b.id };
    const t = world.trees.find((c) => Math.hypot(x - c.x, y - c.y) < 24 && !treeState(c.id).down && treeState(c.id).g > 0.6);
    if (t) return { kind: "tree", id: t.id };
    const l = world.lamps.find((c) => Math.hypot(x - c.x, y - c.y) < 17 && !lampState(c.id).down);
    if (l) return { kind: "lamp", id: l.id };
    for (const e of remoteEntities.values()) if (e.veh && !e.drv && Math.hypot(x - e.cx, y - e.cy) < 34) return { kind: "truck", id: e.id };
    return null;
  }
  const collidesCarObstacle = (x, y) => Boolean(carObstacle(x, y));

  function reportCrash(details) {
    const now = performance.now();
    if (now - lastReport < 400) return;
    lastReport = now;
    sendWS({ type: "crash", ps: local.placeSeq, ...details });
  }

  function impactEffects(x, y, impact) {
    const force = Math.min(1, impact / 450);
    if (!calmMotion.matches) shake = Math.max(shake, 5 + force * 13);
    RetroAudio.crash(force);
    for (let i = 0; i < 8 + force * 22; i++) {
      const a = Math.random() * Math.PI * 2, s = 50 + Math.random() * 260 * (0.4 + force);
      const kind = i % 3 === 0 ? "glass" : i % 3 === 1 ? "spark" : "chrome";
      addParticle({ kind, x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 0.35 + Math.random() * 0.7, size: 1.5 + Math.random() * 3 });
    }
  }

  function addParticle(p) {
    if (particles.length > 340) particles.shift();
    particles.push({ ...p, max: p.life, spin: Math.random() * 6 });
  }

  function smokeFrom(x, y, angle, damage, dt) {
    if (damage < 50 || Math.random() > dt * (damage >= 100 ? 16 : (damage - 40) / 6)) return;
    addParticle({
      kind: damage >= 80 ? "smoke" : "steam",
      x: x + Math.cos(angle) * 16 + Math.random() * 6 - 3, y: y + Math.sin(angle) * 16 + Math.random() * 6 - 3,
      vx: 8 + Math.random() * 12, vy: -22 - Math.random() * 18, life: 1.2 + Math.random() * 0.8, size: 4 + Math.random() * 3,
    });
  }

  function stepEffects(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const airy = isAiry(p.kind);
      const drag = Math.pow(airy || p.kind === "leaf" || p.kind === "petal" ? 0.6 : 0.03, dt);
      p.vx *= drag;
      p.vy *= drag;
      if (airy) p.size += 9 * dt;
    }
    shake = shake < 0.3 ? 0 : shake * Math.pow(0.012, dt);
    hurtFlash = Math.max(0, hurtFlash - dt * 0.9);
    smokeFrom(local.carX, local.carY, local.carAngle, carDamage(), dt);
    for (const e of remoteEntities.values()) if (e.drv) smokeFrom(e.x, e.y, e.a, e.dmg, dt);
  }

  // Overlap of two rotated cars: the shortest push that separates them, away
  // from the second one, or null when they don't touch.
  function carOverlap(ax, ay, aa, bx, by, ba) {
    const dx = ax - bx, dy = ay - by;
    if (dx * dx + dy * dy > 3200) return null;
    let best = null;
    for (const angle of [aa, aa + Math.PI / 2, ba, ba + Math.PI / 2]) {
      const nx = Math.cos(angle), ny = Math.sin(angle);
      const reach = (a) => CAR_HALF_L * Math.abs(Math.cos(a) * nx + Math.sin(a) * ny)
        + CAR_HALF_W * Math.abs(Math.cos(a) * ny - Math.sin(a) * nx);
      const gap = dx * nx + dy * ny;
      const depth = reach(aa) + reach(ba) - Math.abs(gap);
      if (depth <= 0) return null;
      if (!best || depth < best.depth) best = { depth, nx: gap < 0 ? -nx : nx, ny: gap < 0 ? -ny : ny };
    }
    return best;
  }

  // Whether a person at x, y touches a car.
  function carTouches(carX, carY, angle, x, y, radius) {
    const dx = x - carX, dy = y - carY;
    const along = Math.abs(dx * Math.cos(angle) + dy * Math.sin(angle));
    const across = Math.abs(dy * Math.cos(angle) - dx * Math.sin(angle));
    return Math.hypot(Math.max(0, along - CAR_HALF_L), Math.max(0, across - CAR_HALF_W)) < radius;
  }

  const inSafeZone = () => world.safe_zones.some((z) => Math.hypot(local.x - z.x, local.y - z.y) < z.r);

  function checkTraffic() {
    const now = performance.now();
    if (now < local.safeUntil) return;
    const shared = inSafeZone();
    for (const e of remoteEntities.values()) {
      if (e.hid) continue;
      if (!local.inCar) {
        // Only simulated drivers can hurt you: other players' cars pass by.
        if (!e.bot || !e.drv || e.v < 40 || !carTouches(e.x, e.y, e.a, local.x, local.y, 9)) continue;
        sendMove();
        reportCrash({ with: e.id });
        impactEffects(local.x, local.y, 90);
        // Thrown clear, to whichever side of the car we were on.
        const side = (local.y - e.y) * Math.cos(e.a) - (local.x - e.x) * Math.sin(e.a) < 0 ? -1 : 1;
        local.pushX = Math.cos(e.a) * e.v * 0.8 - Math.sin(e.a) * side * 170;
        local.pushY = Math.sin(e.a) * e.v * 0.8 + Math.cos(e.a) * side * 170;
        local.safeUntil = now + 1800;
        return;
      }
      if (e.drv) {
        if (!e.bot && shared) continue;
        const hit = carOverlap(local.carX, local.carY, local.carAngle, e.x, e.y, e.a);
        if (hit) collideWithCar(e, hit);
      } else if (e.bot && !e.down && Math.abs(local.speed) > 40 && carTouches(local.carX, local.carY, local.carAngle, e.x, e.y, 8)) {
        sendMove();
        reportCrash({ with: e.id });
        impactEffects(e.x, e.y, 90);
        local.speed *= 0.35;
        e.down = 1;
      }
    }
  }

  function collideWithCar(e, hit) {
    const dirX = Math.cos(local.carAngle), dirY = Math.sin(local.carAngle);
    const dist = Math.hypot(e.x - local.carX, e.y - local.carY) || 1;
    const toX = (e.x - local.carX) / dist, toY = (e.y - local.carY) / dist;
    const velX = dirX * local.speed + local.pushX, velY = dirY * local.speed + local.pushY;
    const closing = (velX - Math.cos(e.a) * e.v) * toX + (velY - Math.sin(e.a) * e.v) * toY;

    if (closing >= MIN_IMPACT) {
      sendMove(); // Speed and position at the moment of impact
      reportCrash({ with: e.id, ox: e.x, oy: e.y });
      impactEffects((local.carX + e.x) / 2, (local.carY + e.y) / 2, closing);
    }
    if (closing > 0) {
      // Equal masses that crumple: each car takes a bit over half of the change.
      const outX = velX - toX * closing * 0.6, outY = velY - toY * closing * 0.6;
      local.speed = outX * dirX + outY * dirY;
      local.pushX = outX - dirX * local.speed;
      local.pushY = outY - dirY * local.speed;
      if (closing >= MIN_IMPACT) {
        const twist = dirX * toY - dirY * toX;
        local.spin = Math.max(-3, Math.min(3, -twist * closing * 0.012));
      }
      e.v = 0; // Until the server says otherwise, so one hit isn't counted twice
    }
    const x = local.carX + hit.nx * hit.depth, y = local.carY + hit.ny * hit.depth;
    if (!collidesCarObstacle(x, y)) {
      local.carX = local.x = x;
      local.carY = local.y = y;
    }
  }

  function stepPhysics(dt) {
    if (!profile || !world) return;
    stepEffects(dt);
    stepWeather(dt);
    if (activeModal || dead) return;

    const up = keys["w"] || keys["arrowup"];
    const down = keys["s"] || keys["arrowdown"];
    const left = keys["a"] || keys["arrowleft"];
    const right = keys["d"] || keys["arrowright"];

    if (local.inCar) {
      const car = world.cars[profile.car_id] || world.cars.coupe_52;
      const damage = carDamage();
      const hasFuel = profile.fuel > 0.2 && damage < 100;
      const maxSpeed = car.max_speed * (1 - 0.45 * (damage / 100));
      // Wet roads and snow take away grip: slower to start, stop and turn.
      const grip = 1 - 0.16 * env.wet - 0.3 * Math.min(1, env.snow * 1.4);
      if (up && hasFuel) local.speed += car.accel * grip * dt;
      else if (down && hasFuel) local.speed -= car.accel * 0.75 * grip * dt;
      else local.speed *= Math.pow(0.18, dt);

      if (!hasFuel && (up || down)) local.speed = Math.min(local.speed, 65);
      local.speed = Math.max(-maxSpeed * 0.45, Math.min(maxSpeed, local.speed));
      local.braking = (down && local.speed > 5) || (up && local.speed < -5);

      if (Math.abs(local.speed) > 12) {
        const turnDir = local.speed >= 0 ? 1 : -1;
        const turnScale = Math.min(1.0, Math.abs(local.speed) / 140) * grip;
        if (left) local.carAngle -= car.turn_rate * turnScale * turnDir * dt;
        if (right) local.carAngle += car.turn_rate * turnScale * turnDir * dt;
        // Bent steering pulls to the right.
        if (damage > 50) local.carAngle += ((damage - 50) / 50) * 0.22 * turnScale * dt;
        // Burn realistic tiny fuel while driving
        profile.fuel = Math.max(0, profile.fuel - (Math.abs(local.speed) * dt) * 0.0045);
        if (((left || right) && Math.abs(local.speed) > 250) || (local.braking && Math.abs(local.speed) > 150)) {
          skidMarks.push({ x: local.carX, y: local.carY, a: 0.45 });
          if (skidMarks.length > 90) skidMarks.shift();
        }
      }

      const [nx, ny] = inBounds(
        local.carX + (Math.cos(local.carAngle) * local.speed + local.pushX) * dt,
        local.carY + (Math.sin(local.carAngle) * local.speed + local.pushY) * dt, 50);
      local.carAngle += local.spin * dt;
      if (!collidesCarObstacle(nx, ny) || collidesCarObstacle(local.carX, local.carY)) {
        local.carX = nx;
        local.carY = ny;
      } else {
        // Only the speed going into the wall counts, so a scrape is no wreck.
        const blockedX = collidesCarObstacle(nx, local.carY), blockedY = collidesCarObstacle(local.carX, ny);
        const both = blockedX === blockedY;
        const into = Math.abs(local.speed) * (both ? 1 : Math.abs(blockedX ? Math.cos(local.carAngle) : Math.sin(local.carAngle)));
        const struck = carObstacle(nx, ny);
        if (into >= MIN_IMPACT) {
          sendMove();
          reportCrash({ with: "wall", v: into, kind: struck.kind, id: struck.id });
          const front = Math.sign(local.speed) * CAR_HALF_L;
          impactEffects(local.carX + Math.cos(local.carAngle) * front, local.carY + Math.sin(local.carAngle) * front, into);
        }
        if (struck.kind === "lamp" && into > 150) {
          town.lamps[struck.id] = { c: 0, down: 1 }; // Snaps off; the server confirms
          local.speed *= 0.55;
        } else {
          local.speed *= -0.25;
        }
        local.pushX = local.pushY = local.spin = 0;
      }
      local.x = local.carX;
      local.y = local.carY;
      local.angle = local.carAngle;
      hitPotholes(performance.now());
    } else {
      let dx = (right ? 1 : 0) - (left ? 1 : 0);
      let dy = (down ? 1 : 0) - (up ? 1 : 0);
      local.walking = Boolean(dx || dy);
      if (dx || dy) {
        const len = Math.hypot(dx, dy);
        dx /= len; dy /= len;
        const walkSpeed = 185;
        const [nx, ny] = inBounds(local.x + dx * walkSpeed * dt, local.y + dy * walkSpeed * dt, 40);
        // Slide along walls, and never trap someone who is already inside one.
        const stuck = collidesBuilding(local.x, local.y, 14);
        if (stuck || !collidesBuilding(nx, local.y, 14)) local.x = nx;
        if (stuck || !collidesBuilding(local.x, ny, 14)) local.y = ny;
        local.angle = Math.atan2(dy, dx);
      }
    }

    if (!local.inCar && (local.pushX || local.pushY)) {
      const [nx, ny] = inBounds(local.x + local.pushX * dt, local.y + local.pushY * dt, 40);
      if (!collidesBuilding(nx, ny, 14)) { local.x = nx; local.y = ny; }
    }
    const fade = Math.pow(0.02, dt);
    local.pushX = Math.abs(local.pushX) < 2 ? 0 : local.pushX * fade;
    local.pushY = Math.abs(local.pushY) < 2 ? 0 : local.pushY * fade;
    local.spin *= fade;
    checkTraffic();

    // Smooth camera follow
    cam.x += (local.x - cam.x) * Math.min(1, dt * 8);
    cam.y += (local.y - cam.y) * Math.min(1, dt * 8);

    // Interpolate remote entities smoothly
    for (const e of remoteEntities.values()) {
      e.x += (e.tx - e.x) * Math.min(1, dt * 12);
      e.y += (e.ty - e.y) * Math.min(1, dt * 12);
      const turn = Math.atan2(Math.sin(e.ta - e.a), Math.cos(e.ta - e.a));
      e.a += turn * Math.min(1, dt * 14);
    }

    helpSite = findHelpSite();
    if (keys.r) lendHand();
    helpButton.classList.toggle("hidden", !helpSite);

    // Send authoritative movement updates at 20Hz
    const now = performance.now();
    if (now - lastMoveSend >= 50) {
      sendMove();
      document.getElementById("hud-clock").textContent = `Day ${profile.day} • ${formatClock(worldTimeMin)} • ${capital(sky().season)}, ${WEATHER_NAMES[sky().weather]}`;
      const car = world.cars[profile.car_id] || world.cars.coupe_52;
      document.getElementById("stat-fuel").textContent = `${Math.round((profile.fuel / car.fuel_cap) * 100)}%`;
    }

    // Context prompt
    let promptText = "";
    if (profile.active_delivery) {
      const stop = profile.active_delivery.stops[profile.active_delivery.done];
      if (Math.hypot(local.x - stop.x, local.y - stop.y) < 120) {
        promptText = `Press E to ${verbNow(profile.active_delivery)} ${stop.name}`;
      }
    }
    if (!promptText && canTow() && (local.inCar || !findNearbyBuilding())) {
      promptText = `Press E to call a tow truck (${usd(world.tow_fee)})`;
    }
    if (!promptText) {
      const nb = findNearbyBuilding();
      if (nb && townPlan(nb)) promptText = `Press E to view plans: ${nb.name}`;
      else if (nb && nb.type !== "mailbox") promptText = `Press E to enter ${nb.type === "home" ? "your home" : nb.name}`;
      else if (!local.inCar && Math.hypot(local.x - local.carX, local.y - local.carY) < 78) promptText = "Press F to get in your car";
    }
    if (helpSite) {
      const state = helpSite.kind === "project" && !helpSite.ready ? "needs funds, press T to donate" : `${helpSite.c}%`;
      promptText += `${promptText ? "  •  " : ""}Hold R to help ${helpSite.verb} (${state})`;
    }
    if (promptText) {
      contextPrompt.textContent = usesTouch ? promptText.replace("Press E", "Tap E").replace("Press F", "Tap F").replace("press T", "tap Town") : promptText;
      contextPrompt.classList.remove("hidden");
    } else {
      contextPrompt.classList.add("hidden");
    }
  }

  // -------------------------------------------------------------------------
  // Renderer. TownArt knows how things look; this decides what is in view.
  // -------------------------------------------------------------------------
  const FONT = "'Avenir Next', sans-serif";
  const PARTICLE_COLORS = {
    glass: "210, 240, 250", spark: "255, 196, 70", chrome: "150, 158, 168", dust: "176, 152, 118",
    leaf: "206, 118, 48", petal: "244, 190, 206", smoke: "48, 46, 46", steam: "235, 238, 240", chimney: "120, 118, 120",
  };
  const isAiry = (kind) => kind === "smoke" || kind === "steam" || kind === "chimney";

  function drawParticles() {
    for (const p of particles) {
      const left = p.life / p.max;
      const airy = isAiry(p.kind);
      ctx.fillStyle = `rgba(${PARTICLE_COLORS[p.kind]}, ${(airy ? left * 0.45 : left).toFixed(3)})`;
      if (airy) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.spin + p.life * (p.kind === "leaf" || p.kind === "petal" ? 2 : 6));
        ctx.fillRect(-p.size, -p.size / 2, p.size * 2, p.size);
        ctx.restore();
      }
    }
  }

  // Someone knocked over: lying down with stars circling.
  function drawKnockedDown(x, y, color, name) {
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = color;
    ctx.strokeStyle = "#1c232b";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(0, 0, 15, 8, 0.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#f5d7b8";
    ctx.beginPath();
    ctx.arc(15, 7, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#ffd646";
    ctx.font = "bold 12px sans-serif";
    ctx.textAlign = "center";
    for (let i = 0; i < 3; i++) {
      const a = performance.now() * 0.004 + i * 2.1;
      ctx.fillText("★", 15 + Math.cos(a) * 13, 6 + Math.sin(a) * 6);
    }
    ctx.fillStyle = "#ffffff";
    ctx.font = `bold 11px ${FONT}`;
    ctx.fillText(name, 0, -18);
    ctx.restore();
  }

  // What the light and the weather are doing. Changes fade in over a few seconds.
  const env = {
    season: "spring", snow: 0, wet: 0, rain: 0, snowing: 0, fog: 0, dark: 0, golden: 0, flash: 0,
    sun: { x: 0, y: 0.4, dark: 0.3 }, time: 0, windy: false, raining: false, calm: false,
  };
  let nextLightning = 0;

  function stepWeather(dt) {
    if (!town) return;
    const { weather: w, season, snow } = sky();
    const wetting = w === "rain" || w === "storm";
    const fade = (key, to, rate) => { env[key] += (to - env[key]) * Math.min(1, dt * rate); };
    env.season = season;
    env.time += dt;
    env.calm = calmMotion.matches;
    env.windy = w === "storm";
    env.raining = wetting;
    fade("snow", snow, 0.6);
    fade("rain", wetting ? 1 : 0, 0.5);
    fade("wet", wetting ? 1 : 0, wetting ? 0.3 : 0.05);
    fade("snowing", w === "snow" ? 1 : 0, 0.5);
    fade("fog", w === "fog" ? 1 : 0, 0.3);

    const hr = worldTimeMin / 60;
    const ramp = (from, to) => Math.max(0, Math.min(1, (hr - from) / (to - from)));
    env.dark = Math.max(1 - ramp(5, 7), ramp(17.5, 20));
    const dull = w === "clear" ? 1 : w === "cloudy" ? 0.5 : 0.3;
    env.golden = (hr > 12 ? ramp(16, 18.5) * (1 - ramp(18.5, 20)) : ramp(5, 6.5) * (1 - ramp(6.5, 9))) * dull;
    // The sun swings from east to west: long shadows early and late, short at noon.
    const day = Math.max(0, Math.min(1, (hr - 6) / 13));
    env.sun.x = -Math.cos(day * Math.PI) * 1.05 * (1 - env.dark * 0.6);
    env.sun.y = 0.42;
    env.sun.dark = (0.12 + 0.2 * dull) * (1 - env.dark * 0.55);

    env.flash = Math.max(0, env.flash - dt * 3);
    const now = performance.now();
    if (w === "storm" && now > nextLightning) {
      if (nextLightning) {
        if (!calmMotion.matches) env.flash = 1;
        RetroAudio.thunder();
      }
      nextLightning = now + 9000 + Math.random() * 14000;
    }
  }

  // Smoke from chimneys, falling leaves and dust around people at work.
  function stepAmbience(dt, near) {
    if (!town || calmMotion.matches) return;
    const { season } = env;
    const cold = season === "winter" || season === "autumn";
    const hr = worldTimeMin / 60;
    for (const b of structures) {
      if (!near(b.x, b.y, b.w, b.h)) continue;
      const active = b.type === "factory" ? hr > 7 && hr < 19 : cold;
      if (!active) continue;
      for (const [x, y] of TownArt.chimneys(b)) {
        if (Math.random() < dt * (b.type === "factory" ? 5 : 2)) {
          addParticle({ kind: b.type === "factory" ? "chimney" : "steam", x, y, vx: 9 + Math.random() * 8, vy: -14 - Math.random() * 10, life: 2.4 + Math.random(), size: b.type === "factory" ? 7 : 3.5 });
        }
      }
    }
    if (season === "autumn" || season === "spring") {
      for (const t of world.trees) {
        const s = treeState(t.id);
        if (s.down || !near(t.x - 40, t.y - 40, 80, 80) || Math.random() > dt * (season === "autumn" ? 0.5 : 0.16)) continue;
        const a = Math.random() * 6.3;
        addParticle({ kind: season === "autumn" ? "leaf" : "petal", x: t.x + Math.cos(a) * t.r, y: t.y + Math.sin(a) * t.r, vx: 14 + Math.random() * 20, vy: 14 + Math.random() * 16, life: 2 + Math.random() * 1.5, size: 2 });
      }
    }
    for (const e of remoteEntities.values()) {
      if (e.act && !e.down && Math.random() < dt * 5) workDust(e.x + Math.cos(e.a) * 18, e.y + Math.sin(e.a) * 18);
    }
  }

  function workDust(x, y) {
    const a = Math.random() * 6.3;
    addParticle({ kind: Math.random() < 0.2 ? "spark" : "dust", x, y, vx: Math.cos(a) * 34, vy: Math.sin(a) * 26 - 12, life: 0.5 + Math.random() * 0.4, size: 1.6 + Math.random() * 1.6 });
  }

  const myColor = () => profile.car_paint[profile.car_id] || (world.cars[profile.car_id] || world.cars.coupe_52).color;

  // Drawn over treetops and darkness, so you can always find yourself.
  function drawMarker(now) {
    const r = (local.inCar ? 38 : 21) + (calmMotion.matches ? 0 : Math.sin(now * 0.005) * 1.5);
    ctx.save();
    ctx.translate(view.w / 2, view.h / 2);
    ctx.scale(view.zoom, view.zoom);
    ctx.translate(local.x - view.cx, local.y - view.cy);
    ctx.rotate(local.inCar ? local.carAngle : local.angle);
    ctx.lineJoin = "round";
    for (const [color, width] of [["rgba(20, 26, 34, 0.75)", 6], ["#ffe14d", 3]]) {
      ctx.strokeStyle = color;
      ctx.lineWidth = width / Math.min(1, view.zoom);
      ctx.beginPath();
      ctx.arc(0, 0, r, 0.45, Math.PI * 2 - 0.45);
      ctx.moveTo(r - 1, -7);
      ctx.lineTo(r + 9, 0);
      ctx.lineTo(r - 1, 7);
      ctx.stroke();
    }
    ctx.restore();
  }

  function renderWorld() {
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    ctx.clearRect(0, 0, view.w, view.h);
    if (!world || !profile || !town) return;

    const z = view.zoom;
    view.cx = cam.x + (Math.random() - 0.5) * shake;
    view.cy = cam.y + (Math.random() - 0.5) * shake;
    const box = { x1: view.cx - view.w / 2 / z, x2: view.cx + view.w / 2 / z, y1: view.cy - view.h / 2 / z, y2: view.cy + view.h / 2 / z };
    const near = (x, y, w, h, pad = 60) => TownArt.seen(box, x - pad, y - pad, w + pad * 2, h + pad * 2);
    const shown = (e) => near(e.x, e.y, 0, 0);
    const now = performance.now();

    ctx.save();
    ctx.translate(view.w / 2, view.h / 2);
    ctx.scale(z, z);
    ctx.translate(-view.cx, -view.cy);

    // 1. The ground and everything lying on it
    TownArt.ground(ctx, world, env, box);
    TownArt.plants(ctx, world, env, box);
    TownArt.paths(ctx, world, structures, env);
    for (const p of town.potholes) if (near(p.x, p.y, 0, 0)) TownArt.pothole(ctx, p);
    for (const s of skidMarks) {
      ctx.fillStyle = `rgba(20,20,22,${s.a})`;
      ctx.fillRect(s.x - 3, s.y - 3, 6, 6);
    }

    // 2. Building sites and buildings
    town.projects.forEach((p, i) => {
      const lot = world.lots.find((l) => l.id === p.id);
      if (lot && near(lot.x, lot.y, lot.w, lot.h)) TownArt.site(ctx, lot, p.work, i === 0, env, world.roads);
    });
    const jobs = [...remoteEntities.values()].filter((e) => e.act && e.job === "crew");
    const scale = Math.min(2, Math.max(1, view.dpr * z));
    for (const b of structures) {
      if (!near(b.x, b.y, b.w, b.h)) continue;
      const state = town.buildings[b.id] || { c: 100 };
      if (b.type === "park") TownArt.park(ctx, b, env, state);
      else if (b.type === "ballpark") TownArt.ballpark(ctx, b);
      else if (b.type === "drive_in") TownArt.driveIn(ctx, b, env);
      else {
        TownArt.building(ctx, b, env, { ...state, tier: b.type === "home" ? profile.house_tier : 0 }, scale);
        if (jobs.some((e) => e.act === "building" && Math.hypot(e.x - b.door.x, e.y - b.door.y) < 60)) TownArt.scaffold(ctx, b);
      }
      // Entrance marker
      const pulse = 1 + Math.sin(now * 0.004) * 0.08;
      ctx.strokeStyle = TownArt.isHouse(b) && b.type !== "home" ? "rgba(217, 72, 72, 0.55)" : "rgba(255, 224, 125, 0.95)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(b.door.x, b.door.y, 14 * pulse, 9 * pulse, 0, 0, Math.PI * 2);
      ctx.stroke();
      if (b.job_id && Math.hypot(b.door.x - local.x, b.door.y - local.y) < 420) {
        TownArt.label(ctx, "★ Daily Job", b.door.x, b.door.y + (b.door.y > b.y ? 27 : -18), "#ffe07d");
      }
    }

    // 3. Trunks and lamp posts; their tops are drawn above people and cars
    const treesHere = world.trees.filter((t) => near(t.x, t.y, 0, 0, 120));
    const lampsHere = world.lamps.filter((l) => near(l.x, l.y, 0, 0, 120));
    for (const t of treesHere) TownArt.treeBase(ctx, t, treeState(t.id), env);
    for (const l of lampsHere) TownArt.lampBase(ctx, l, lampState(l.id), env);
    for (const e of jobs) if (e.act !== "building" && e.act !== "project" && shown(e)) TownArt.workZone(ctx, e.x, e.y);

    // 4. Townsfolk who can become partners
    for (const p of world.partners) {
      if (!shown(p)) continue;
      const rom = profile.romance[p.id] || 0;
      TownArt.person(ctx, { ...lookOf({ id: p.id, c: p.color }), x: p.x, y: p.y, angle: Math.atan2(local.y - p.y, local.x - p.x) }, env);
      if (settings.names) TownArt.label(ctx, `${p.name}${profile.partner_id === p.id ? " ♥" : ""} (${rom}%)`, p.x, p.y - 18, "#ffd9e2");
    }

    if (profile.active_delivery) {
      const stop = profile.active_delivery.stops[profile.active_delivery.done];
      ctx.strokeStyle = "#ffd646";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(stop.x, stop.y, 24 + Math.sin(now * 0.008) * 9, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 5. The place you could help with
    if (helpSite && !local.inCar) {
      ctx.strokeStyle = "rgba(255, 178, 64, 0.95)";
      ctx.lineWidth = 3;
      ctx.setLineDash([9, 7]);
      ctx.lineDashOffset = -now * 0.02;
      ctx.beginPath();
      const p = helpSite.place;
      if (p) ctx.roundRect(p.x - 8, p.y - 8, p.w + 16, p.h + 16, 12);
      else ctx.arc(helpSite.x, helpSite.y, 26, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 6. Everyone else, then you
    const beams = [];
    const light = (x, y, angle, damage) => {
      if (env.dark > 0.2 && damage < 100) beams.push({ x, y, angle, width: damage > 40 ? 0.6 : 1 }); // One headlight goes first
    };
    for (const e of remoteEntities.values()) {
      if (e.veh && !e.drv && near(e.cx, e.cy, 0, 0)) {
        TownArt.car(ctx, { x: e.cx, y: e.cy, angle: e.ca, color: "#d9a441", kind: "truck", parked: true, busy: e.act }, env);
      }
      if (e.hid || !shown(e)) continue;
      if (e.drv) {
        TownArt.car(ctx, {
          x: e.x, y: e.y, angle: e.a, damage: e.dmg, color: e.veh ? "#d9a441" : e.cc || "#48bfb2",
          kind: e.veh ? "truck" : e.ck || "hard", accent: "#f4efe2", braking: e.slowing,
        }, env);
        light(e.x, e.y, e.a, e.dmg);
        if (settings.names) TownArt.label(ctx, e.n, e.x, e.y - 24, e.job ? "#ffcf87" : e.bot ? "#d6e2ec" : "#ffe07d");
      } else if (e.down) {
        drawKnockedDown(e.x, e.y, e.c, e.n);
      } else {
        const moving = Math.hypot(e.tx - e.x, e.ty - e.y) > 0.6;
        TownArt.person(ctx, { ...lookOf(e), x: e.x, y: e.y, angle: e.a, act: e.act, job: e.job, moving }, env);
        if (settings.names) TownArt.label(ctx, e.n, e.x, e.y - 18, e.job ? "#ffcf87" : e.bot ? "#d6e2ec" : "#ffe07d");
        if (e.say) TownArt.speech(ctx, e.say, e.x, e.y - 40);
      }
      if (e.say && e.drv) TownArt.speech(ctx, e.say, e.x, e.y - 46);
    }

    const myCar = world.cars[profile.car_id] || world.cars.coupe_52;
    TownArt.car(ctx, {
      x: local.carX, y: local.carY, angle: local.carAngle, damage: carDamage(), color: myColor(), accent: myCar.accent,
      kind: myCar.body, braking: local.inCar && local.braking, parked: !local.inCar,
    }, env);
    if (local.inCar) light(local.carX, local.carY, local.carAngle, carDamage());
    else {
      const act = now < local.workingUntil && helpSite ? helpSite.kind : "";
      TownArt.person(ctx, { ...lookFor(profile.look, profile.avatar_color), x: local.x, y: local.y, angle: local.angle, moving: local.walking, act }, env);
      if (settings.names) TownArt.label(ctx, profile.name, local.x, local.y - 18, "#ffffff");
    }

    for (const l of lampsHere) TownArt.lampTop(ctx, l, lampState(l.id), env);
    for (const t of treesHere) {
      // Leaves turn see-through while you're underneath
      TownArt.treeTop(ctx, t, treeState(t.id), env, Math.hypot(local.x - t.x, local.y - t.y) < t.r + 22 ? 0.45 : 1);
    }
    drawParticles();
    TownArt.clouds(ctx, env, box, world.place);
    ctx.restore();

    // 7. Night, with light from lamps, windows and headlights
    if (env.dark > 0.03) {
      const lights = [{ x: local.x, y: local.y, r: 120, a: 0.4 }];
      for (const l of lampsHere) {
        const s = lampState(l.id);
        if (!s.down && s.c >= 60) lights.push({ x: l.x, y: l.y - 8, r: 165, a: 0.95, glow: 0.8 });
      }
      for (const b of structures) {
        if (b.type === "park" || !near(b.x, b.y, b.w, b.h, 160)) continue;
        const front = b.door.y > b.y ? b.y + b.h : b.y;
        lights.push({ x: b.door.x, y: front, r: 130, a: 0.8, glow: 0.6 }, { x: b.x + b.w / 2, y: b.y + b.h - 24, r: b.w * 0.6, a: 0.65 });
      }
      for (const b of beams) lights.push({ x: b.x, y: b.y, r: 46, a: 0.6 });
      TownArt.night(ctx, env, view, lights, beams);
    }
    if (settings.marker) drawMarker(now);
    TownArt.weather(ctx, env, view);

    if (hurtFlash > 0.01) {
      const reach = Math.max(view.w, view.h);
      const red = ctx.createRadialGradient(view.w / 2, view.h / 2, reach * 0.25, view.w / 2, view.h / 2, reach * 0.7);
      red.addColorStop(0, "rgba(190, 20, 20, 0)");
      red.addColorStop(1, `rgba(190, 20, 20, ${(hurtFlash * 0.75).toFixed(3)})`);
      ctx.fillStyle = red;
      ctx.fillRect(0, 0, view.w, view.h);
    }

    stepAmbience(frameDt, near);
    renderMinimap();
  }

  function renderMinimap() {
    if (!world || !profile || settings.clean || !settings.map) return;
    // Fit the whole world you're in, whatever its shape
    const { place } = world, W = mmCanvas.width, H = mmCanvas.height;
    const scale = Math.min(W / place.w, H / place.h), sx = scale, sy = scale;
    mmCtx.setTransform(1, 0, 0, 1, 0, 0);
    mmCtx.fillStyle = "#2b333b";
    mmCtx.fillRect(0, 0, W, H);
    mmCtx.translate((W - place.w * scale) / 2 - place.x * scale, (H - place.h * scale) / 2 - place.y * scale);
    mmCtx.save();
    mmCtx.beginPath();
    mmCtx.rect(place.x * sx, place.y * sy, place.w * sx, place.h * sy);
    mmCtx.clip();
    mmCtx.fillStyle = env.snow > 0.5 ? "#c9d3da" : env.season === "autumn" ? "#8b8a52" : "#5b8e58";
    mmCtx.fillRect(place.x * sx, place.y * sy, place.w * sx, place.h * sy);
    for (const b of world.barriers) {
      if (b.kind === "sea") {
        mmCtx.fillStyle = "#e6d3a0";
        mmCtx.fillRect(b.x * sx, 1025 * sy, b.w * sx, (b.y - 1025) * sy);
      }
      mmCtx.fillStyle = b.kind === "peaks" ? "#737d89" : "#3f8fae";
      mmCtx.fillRect(b.x * sx, b.y * sy, b.w * sx, b.h * sy);
    }

    mmCtx.fillStyle = "#3c434d";
    for (const r of world.roads) mmCtx.fillRect(r.x * sx, r.y * sy, r.w * sx, r.h * sy);

    mmCtx.strokeStyle = "rgba(255, 244, 214, 0.7)";
    mmCtx.lineWidth = 1;
    for (const l of world.lots) if (!town.built.includes(l.id)) mmCtx.strokeRect(l.x * sx, l.y * sy, l.w * sx, l.h * sy);
    for (const b of structures) {
      mmCtx.fillStyle = b.type === "home" ? "#54e0cf" : (b.job_id ? "#f5c542" : b.color);
      mmCtx.fillRect(b.x * sx, b.y * sy, b.w * sx, b.h * sy);
    }

    // Places that need work
    mmCtx.fillStyle = "#ff9a3c";
    for (const r of town.repairs) {
      mmCtx.beginPath();
      mmCtx.moveTo(r.x * sx, r.y * sy - 4);
      mmCtx.lineTo(r.x * sx + 3.5, r.y * sy + 2.5);
      mmCtx.lineTo(r.x * sx - 3.5, r.y * sy + 2.5);
      mmCtx.fill();
    }

    // Remote dots
    for (const e of remoteEntities.values()) {
      if (e.hid) continue;
      mmCtx.fillStyle = e.job === "crew" ? "#ffcf4a" : e.bot ? "rgba(255,255,255,0.7)" : "#ff6161";
      mmCtx.fillRect(e.x * sx - 1.5, e.y * sy - 1.5, 3, 3);
    }

    // Active delivery marker
    if (profile.active_delivery) {
      const stop = profile.active_delivery.stops[profile.active_delivery.done];
      mmCtx.fillStyle = "#ffea00";
      mmCtx.beginPath();
      mmCtx.arc(stop.x * sx, stop.y * sy, 4.5, 0, Math.PI * 2);
      mmCtx.fill();
    }

    // Your car, so you can find it on foot
    if (!local.inCar) {
      mmCtx.fillStyle = "#101418";
      mmCtx.fillRect(local.carX * sx - 3.5, local.carY * sy - 2.5, 7, 5);
      mmCtx.fillStyle = carDamage() >= 100 ? "#ff6161" : "#7cf5e6";
      mmCtx.fillRect(local.carX * sx - 2.5, local.carY * sy - 1.5, 5, 3);
    }

    mmCtx.restore();
    // Local player dot
    mmCtx.fillStyle = "#ffffff";
    mmCtx.strokeStyle = "#d93b44";
    mmCtx.lineWidth = 2;
    mmCtx.beginPath();
    mmCtx.arc(local.x * sx, local.y * sy, 3.8, 0, Math.PI * 2);
    mmCtx.fill();
    mmCtx.stroke();
  }

  // Main 60 FPS Loop
  let lastFrameTs = performance.now();
  let frameDt = 0;
  function mainLoop(now) {
    const dt = Math.min(0.05, (now - lastFrameTs) / 1000);
    lastFrameTs = now;
    frameDt = dt;
    frameCount++;
    if (now - lastFpsTs >= 1000) {
      clientFps = Math.round((frameCount * 1000) / (now - lastFpsTs));
      frameCount = 0;
      lastFpsTs = now;
    }
    stepPhysics(dt);
    renderWorld();
    requestAnimationFrame(mainLoop);
  }
  requestAnimationFrame(mainLoop);

  // Wire UI Buttons
  joinBtn.onclick = connectAndJoin;
  nameInput.addEventListener("keydown", (e) => { if (e.key === "Enter") connectAndJoin(); });
  pinInput.addEventListener("keydown", (e) => { if (e.key === "Enter") connectAndJoin(); });
  document.getElementById("btn-close-modal").onclick = closeModal;
  document.getElementById("btn-respawn").onclick = hideDeath;
  crashCard.onclick = hideCrash;
  // Give the keyboard back to the game after a click on a HUD button.
  [hudTop, benchPanel].forEach((panel) => panel.addEventListener("click", () => document.activeElement.blur()));
  document.getElementById("btn-town").onclick = openTownModal;
  document.getElementById("btn-toggle-bench").onclick = () => benchPanel.classList.toggle("hidden");
  document.getElementById("btn-close-bench").onclick = () => benchPanel.classList.add("hidden");
  document.getElementById("btn-mute").onclick = () => TownSettings.set("sound", !settings.sound);
  document.getElementById("btn-settings").onclick = openSettings;
  document.getElementById("btn-hide-hud").onclick = toggleHUD;
  document.getElementById("btn-show-hud").onclick = (e) => {
    toggleHUD();
    e.currentTarget.blur();
  };
  chatInput.addEventListener("blur", () => document.body.classList.remove("chatting"));

  benchPanel.querySelectorAll("[data-bench]").forEach((btn) => {
    btn.onclick = () => {
      const cmd = btn.dataset.bench;
      if (cmd === "spawn25") sendAction("bench_spawn_bots", { count: 25 });
      else if (cmd === "spawn100") sendAction("bench_spawn_bots", { count: 100 });
      else if (cmd === "clear") sendAction("bench_clear_bots");
      else if (cmd === "aoi") sendAction("bench_toggle_aoi");
    };
  });

  chatForm.onsubmit = (e) => {
    e.preventDefault();
    const txt = chatInput.value.trim();
    if (txt) {
      sendWS({ type: "chat", text: txt });
      chatInput.value = "";
    }
    chatInput.blur();
  };
})();
