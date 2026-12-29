/* Maplewood 1955 — Open-World 1950s Life Simulator MMO Benchmark Client */
(() => {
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

  // Game State
  let ws = null;
  let myId = null;
  let world = null;
  let profile = null;
  let worldTimeMin = 8 * 60 + 30;
  let remoteEntities = new Map(); // id -> interpolated entity
  let skidMarks = [];
  let keys = {};
  let activeModal = null;
  let activeMinigameCleanup = null;

  // Local player physics state
  const local = {
    x: 800, y: 405, angle: 0,
    inCar: false,
    carX: 725, carY: 455, carAngle: 0, speed: 0,
  };
  const cam = { x: 800, y: 405 };

  // Benchmark client telemetry
  let benchStats = { tick_ms: 0, avg_tick_ms: 0, players: 1, bots: 0, total_ents: 1, visible_ents: 1, cull_pct: 0, bw_kbps: 0, aoi: true };
  let tickHistory = [];
  let rttPingMs = 0;
  let frameCount = 0;
  let lastFpsTs = performance.now();
  let clientFps = 60;
  let lastMoveSend = 0;

  // Static decorative trees generated deterministically around sidewalks & park
  const trees = [];
  function generateTrees() {
    trees.length = 0;
    const spots = [
      [560, 210], [560, 330], [1005, 220], [1395, 240], [1740, 220], [2180, 240], [2420, 280],
      [1110, 1340], [1140, 1520], [1390, 1340], [1400, 1530], [1260, 1550],
      [560, 820], [560, 1360], [1480, 820], [1700, 820], [2580, 820], [2850, 860],
      [750, 1620], [1250, 1650], [2380, 1550], [2820, 1450],
    ];
    for (const [x, y] of spots) trees.push({ x, y, r: 22 + ((x * 7 + y * 3) % 10) });
  }

  function resize() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  }
  window.addEventListener("resize", resize);
  resize();

  function toast(msg) {
    if (!msg) return;
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = msg;
    toastBox.appendChild(el);
    setTimeout(() => el.remove(), 3800);
  }

  function addChatLine(entry) {
    const div = document.createElement("div");
    div.className = `chat-line ${entry.kind || ""}`;
    div.innerHTML = `<span style="opacity:.6">[${entry.ts}]</span> <b>${escapeHtml(entry.sender)}:</b> ${escapeHtml(entry.text)}`;
    chatMessages.appendChild(div);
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

  function connectAndJoin() {
    const pname = (nameInput.value || "Marty").trim().slice(0, 18) || "Marty";
    const pin = (pinInput.value || "").trim().slice(0, 32);
    showLoginError("");
    joinBtn.disabled = true;
    joinBtn.textContent = "Connecting...";
    try { localStorage.setItem("maplewood55_name", pname); } catch (_) {}

    if (ws && ws.readyState === WebSocket.OPEN) {
      sendWS({ type: "join", name: pname, pin });
      return;
    }
    const proto = location.protocol === "https:" ? "wss" : "ws";
    ws = new WebSocket(`${proto}://${location.host}/ws`);

    ws.onopen = () => {
      sendWS({ type: "join", name: pname, pin });
    };

    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.type === "auth_error") {
        joinBtn.disabled = false;
        joinBtn.textContent = "Enter Maplewood";
        showLoginError(msg.message || "Unable to join Maplewood.");
        return;
      }
      if (msg.type === "welcome") {
        joinBtn.disabled = false;
        joinBtn.textContent = "Enter Maplewood";
        showLoginError("");
        myId = msg.id;
        world = msg.world;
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
        generateTrees();

        loginOverlay.classList.add("hidden");
        hudTop.classList.remove("hidden");
        chatPanel.classList.remove("hidden");
        minimapWrap.classList.remove("hidden");
        (msg.chat_log || []).forEach(addChatLine);
        updateHUD();
        toast(`Welcome to Maplewood 1955, ${profile.name}! Press F near your car to drive.`);
      } else if (msg.type === "profile") {
        profile = msg.profile;
        updateHUD();
        if (msg.toast) {
          toast(msg.toast);
          if (msg.toast.includes("Earned") || msg.toast.includes("Paid")) RetroAudio.cash();
          else if (msg.toast.includes("Romance") || msg.toast.includes("YES")) RetroAudio.romance();
        }
        if (activeModal) renderModalContent(activeModal);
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
            prev.cc = e.cc; prev.say = e.say; prev.bot = e.bot;
          } else {
            remoteEntities.set(e.id, { ...e, tx: e.x, ty: e.y, ta: e.a });
          }
        }
        for (const id of remoteEntities.keys()) {
          if (!seen.has(id)) remoteEntities.delete(id);
        }
      } else if (msg.type === "chat") {
        addChatLine(msg.entry);
      } else if (msg.type === "pong") {
        rttPingMs = Math.max(1, Math.round(performance.now() - msg.ts));
      }
    };

    ws.onerror = () => {
      joinBtn.disabled = false;
      joinBtn.textContent = "Enter Maplewood";
      showLoginError("Could not reach the Maplewood server. Please try again.");
    };

    ws.onclose = () => {
      joinBtn.disabled = false;
      joinBtn.textContent = "Enter Maplewood";
      if (profile) {
        toast("Disconnected from Maplewood server. Refresh the page to reconnect.");
      }
    };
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
    const due = Object.values(profile.bills_due || {}).reduce((a, b) => a + b, 0);
    document.getElementById("stat-bills").textContent = `$${due.toFixed(2)}`;
    document.getElementById("stat-energy").textContent = `${Math.round(profile.energy)}`;
    document.getElementById("stat-mood").textContent = `${Math.round(profile.happiness)}%`;
    const car = world.cars[profile.car_id] || world.cars.coupe_52;
    const fuelPct = Math.round((profile.fuel / car.fuel_cap) * 100);
    document.getElementById("stat-fuel").textContent = `${fuelPct}%`;
    const pObj = profile.partner_id ? world.partners.find((p) => p.id === profile.partner_id) : null;
    document.getElementById("stat-partner").textContent = pObj ? `${pObj.name.split(" ")[0]} (${profile.partner_status})` : "Single";
    document.getElementById("hud-mode-badge").textContent = local.inCar ? `DRIVING: ${car.name.split(" ").slice(0, 2).join(" ")}` : "ON FOOT";

    // Active delivery banner
    if (profile.active_delivery) {
      const ad = profile.active_delivery;
      const stop = ad.stops[ad.done];
      questBanner.textContent = `MAIL ROUTE (${ad.done}/3): Drive to ${stop.name} and press E!`;
      questBanner.classList.remove("hidden");
    } else {
      questBanner.classList.add("hidden");
    }
  }

  function updateBenchUI() {
    document.getElementById("bench-pill-ms").textContent = `${benchStats.tick_ms.toFixed(1)}ms`;
    document.getElementById("b-tick").textContent = `${benchStats.tick_ms.toFixed(2)} ms`;
    document.getElementById("b-avg-tick").textContent = `${benchStats.avg_tick_ms.toFixed(2)} ms`;
    document.getElementById("b-fps").textContent = `${clientFps}`;
    document.getElementById("b-ping").textContent = `${rttPingMs} ms`;
    document.getElementById("b-total").textContent = `${benchStats.total_ents} (${benchStats.players}P/${benchStats.bots}B)`;
    document.getElementById("b-vis").textContent = `${benchStats.visible_ents}`;
    document.getElementById("b-cull").textContent = `${benchStats.cull_pct.toFixed(1)}%`;
    document.getElementById("b-bw").textContent = `${benchStats.bw_kbps.toFixed(1)} KB/s`;
    document.getElementById("btn-aoi").textContent = `AOI: ${benchStats.aoi ? "ON" : "OFF"}`;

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
    modalTag.textContent = `${b.district.toUpperCase()} • MAPLEWOOD 1955`;
    modalTitle.textContent = b.name;
    renderModalContent(b);
    modalOverlay.classList.remove("hidden");
    RetroAudio.door();
  }

  function closeModal() {
    if (activeMinigameCleanup) { activeMinigameCleanup(); activeMinigameCleanup = null; }
    activeModal = null;
    modalOverlay.classList.add("hidden");
  }

  function renderModalContent(b) {
    if (!profile || !world) return;
    if (b.type === "home") renderHomeModal();
    else if (b.type === "diner") renderDinerModal();
    else if (b.type === "factory") renderFactoryModal();
    else if (b.type === "post_office") renderPostOfficeModal();
    else if (b.type === "bank") renderBankModal();
    else if (b.type === "dealership") renderDealershipModal();
    else if (b.type === "park" || b.type === "cinema") renderSocialModal(b);
  }

  function renderHomeModal() {
    const ht = world.house_tiers[profile.house_tier];
    const due = Object.values(profile.bills_due).reduce((a, b) => a + b, 0);
    const partnerObj = profile.partner_id ? world.partners.find((p) => p.id === profile.partner_id) : null;
    modalBody.innerHTML = `
      <p style="font-size:13px;color:#43505e;margin-bottom:8px;">
        Current Residence: <b>${ht.name}</b> • Day ${profile.day} •
        ${partnerObj ? `Living with <b>${partnerObj.name}</b> (35% mortgage split active!)` : "Living solo — visit Starlight Diner or Park to meet a partner!"}
      </p>
      <div class="modal-section">
        <h4>Daily Household Bills &amp; Rest</h4>
        <div class="row-between"><span>Mortgage / Rent</span><span class="amt-neg">$${profile.bills_due.mortgage.toFixed(2)}</span></div>
        <div class="row-between"><span>Electricity &amp; Water</span><span class="amt-neg">$${profile.bills_due.utilities.toFixed(2)}</span></div>
        <div class="row-between"><span>Groceries &amp; Milk Delivery</span><span class="amt-neg">$${profile.bills_due.groceries.toFixed(2)}</span></div>
        <div style="display:flex;gap:10px;margin-top:12px;flex-wrap:wrap;">
          <button class="btn-primary teal" id="m-pay-bills">Pay All Bills ($${due.toFixed(2)})</button>
          <button class="btn-primary gold" id="m-sleep">Sleep Until Tomorrow (+Full Energy)</button>
        </div>
      </div>
      <div class="modal-section">
        <h4>1955 Mid-Century Home Furnishings</h4>
        <div class="card-grid">
          ${world.furniture.map((f) => {
            const owned = profile.furniture.includes(f.id);
            return `<div class="item-tile">
              <div><b>${f.name}</b><p>${f.desc}</p></div>
              <button class="btn-sm ${owned ? "" : "accent"}" data-buy-furn="${f.id}" ${owned ? "disabled" : ""}>
                ${owned ? "Installed ✓" : `Buy ($${f.price})`}
              </button>
            </div>`;
          }).join("")}
        </div>
      </div>
    `;
    document.getElementById("m-pay-bills").onclick = () => sendAction("pay_bills");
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
        <h4>Daily Job — Starlight Short-Order Line Cook ($18 + Tips)</h4>
        <p style="font-size:12.5px;color:#43505e;margin-bottom:10px;">
          Match 6 incoming 1955 diner tickets fast to earn top tips! Costs 25 Energy.
        </p>
        <div id="diner-game-area">
          <button class="btn-primary" id="btn-start-diner-job">Clock In for Diner Shift</button>
        </div>
      </div>
      <div class="modal-section">
        <h4>Social — Meet ${betty.name} (${betty.role})</h4>
        <p style="font-size:12px;color:#43505e;margin-bottom:8px;">${betty.bio}</p>
        <div class="romance-bar"><div style="width:${rom}%"></div></div>
        <div style="font-size:11px;font-weight:800;margin:4px 0 10px;">Romance: ${rom}%</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="btn-sm" data-soc="chat">Chat (-5 Energy)</button>
          <button class="btn-sm accent" data-soc="milkshake">Share Milkshakes ($3.50)</button>
          <button class="btn-sm warn" data-soc="propose">Ask to Be Partners (75%+)</button>
        </div>
      </div>
    `;
    document.getElementById("btn-start-diner-job").onclick = startDinerMinigame;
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
          <div style="font-size:12px;opacity:.8">ORDER ${step + 1} OF ${totalOrders} • ACCURACY: ${hits}/${step}</div>
          <div class="order-ticket">SERVE: ${current.label.toUpperCase()}!</div>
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
        <h4>Daily Job — Apex Radio &amp; Auto Assembly Line ($32 + Bonus)</h4>
        <p style="font-size:12.5px;color:#43505e;margin-bottom:10px;">
          Press <b>RIVET NOW</b> when each chrome bumper glides through the green inspection zone! 6 parts per shift (25 Energy).
        </p>
        <div id="factory-game-area">
          <button class="btn-primary" id="btn-start-factory-job">Clock In on Assembly Line</button>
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
        <div id="fac-hud" style="font-size:12px;opacity:.85">PART 1 OF ${totalParts} • RIVETS: 0</div>
        <div class="conveyor-track">
          <div class="conveyor-zone"></div>
          <div class="conveyor-part" id="fac-part"></div>
        </div>
        <button class="btn-primary teal" id="fac-rivet-btn">RIVET NOW! (Click)</button>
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
      hudEl.textContent = `PART ${partIdx + 1} OF ${totalParts} • RIVETS: ${hits}`;
    }

    document.getElementById("fac-rivet-btn").onclick = () => {
      if (pos >= 39 && pos <= 59) { hits++; RetroAudio.hit(); }
      else { RetroAudio.miss(); }
      nextPart();
    };

    function loop() {
      pos += speed;
      if (pos > 96) { RetroAudio.miss(); nextPart(); }
      if (partIdx < totalParts) {
        partEl.style.left = `${pos}%`;
        rafId = requestAnimationFrame(loop);
      }
    }
    rafId = requestAnimationFrame(loop);
    activeMinigameCleanup = () => cancelAnimationFrame(rafId);
  }

  function renderPostOfficeModal() {
    const ad = profile.active_delivery;
    modalBody.innerHTML = `
      <div class="modal-section">
        <h4>Daily Driving Job — Maplewood Mail &amp; Telegram Courier ($28)</h4>
        <p style="font-size:13px;color:#43505e;margin-bottom:12px;">
          Grab 3 urgent parcels, hop in your 1950s car (<b>F</b>), and drive to each highlighted golden beacon across Maplewood!
        </p>
        ${ad
          ? `<p style="font-weight:800;color:#1f7a4c;">Route active (${ad.done}/3 delivered)! Next stop: ${ad.stops[ad.done].name}</p>`
          : `<button class="btn-primary teal" id="btn-start-mail">Pick Up 3 Mail Sacks &amp; Start Route</button>`}
      </div>
    `;
    const btn = document.getElementById("btn-start-mail");
    if (btn) btn.onclick = () => { sendAction("start_delivery"); closeModal(); };
  }

  function renderBankModal() {
    const curTier = world.house_tiers[profile.house_tier];
    const nextTier = world.house_tiers[profile.house_tier + 1];
    const due = Object.values(profile.bills_due).reduce((a, b) => a + b, 0);
    modalBody.innerHTML = `
      <div class="modal-section">
        <h4>Realty &amp; Home Upgrades</h4>
        <p style="font-size:13px;margin-bottom:10px;">
          Current Home: <b>${curTier.name}</b> ($${curTier.daily_mortgage}/day mortgage, ${curTier.max_energy} max energy)
        </p>
        <div style="display:flex;gap:10px;flex-wrap:wrap;">
          <button class="btn-primary teal" id="bank-pay-bills">Pay Bills Due ($${due.toFixed(2)})</button>
          ${nextTier
            ? `<button class="btn-primary gold" id="bank-upgrade-house">Upgrade to ${nextTier.name} ($${nextTier.cost})</button>`
            : `<span style="font-weight:800;color:#1f7a4c;">Top Tier Estate Owned ✓</span>`}
        </div>
      </div>
      <div class="modal-section">
        <h4>1955 Personal Ledger (Recent Income &amp; Expenses)</h4>
        ${(profile.ledger || []).slice(0, 12).map((row) => `
          <div class="row-between">
            <span>Day ${row.day} — ${escapeHtml(row.label)}</span>
            <span class="${row.amount >= 0 ? "amt-pos" : "amt-neg"}">${row.amount >= 0 ? "+" : "-"}$${Math.abs(row.amount).toFixed(2)}</span>
          </div>
        `).join("")}
      </div>
    `;
    document.getElementById("bank-pay-bills").onclick = () => sendAction("pay_bills");
    const up = document.getElementById("bank-upgrade-house");
    if (up) up.onclick = () => sendAction("upgrade_house");
  }

  function renderDealershipModal() {
    const car = world.cars[profile.car_id];
    const fuelPct = Math.round((profile.fuel / car.fuel_cap) * 100);
    modalBody.innerHTML = `
      <div class="modal-section">
        <h4>Rocket Gas &amp; Service ($0.29 / Gallon)</h4>
        <p style="font-size:13px;margin-bottom:10px;">Current Ride: <b>${car.name}</b> • Fuel Tank: <b>${fuelPct}%</b></p>
        <button class="btn-primary gold" id="btn-refuel">Fill Tank to 100%</button>
      </div>
      <div class="modal-section">
        <h4>1950s Classic Showroom</h4>
        <div class="card-grid">
          ${Object.values(world.cars).map((c) => {
            const owned = profile.owned_cars.includes(c.id);
            const active = profile.car_id === c.id;
            return `<div class="item-tile">
              <div>
                <div style="height:10px;border-radius:4px;background:${c.color};border:1.5px solid #222;margin-bottom:6px;"></div>
                <b>${c.name}</b>
                <p>Top Speed: ${c.max_speed} • Fuel Cap: ${c.fuel_cap}</p>
              </div>
              <button class="btn-sm ${active ? "" : "accent"}" data-buy-car="${c.id}" ${active ? "disabled" : ""}>
                ${active ? "Driving Now ✓" : owned ? "Switch Keys" : `Buy ($${c.price})`}
              </button>
            </div>`;
          }).join("")}
        </div>
      </div>
    `;
    document.getElementById("btn-refuel").onclick = () => sendAction("refuel");
    modalBody.querySelectorAll("[data-buy-car]").forEach((btn) => {
      btn.onclick = () => sendAction("buy_car", { car_id: btn.dataset.buyCar });
    });
  }

  function renderSocialModal(b) {
    modalBody.innerHTML = `
      <p style="font-size:13px;color:#43505e;margin-bottom:8px;">${b.desc}</p>
      <div class="modal-section">
        <h4>Maplewood Townsfolk &amp; Romance</h4>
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
                <button class="btn-sm accent" data-p="${p.id}" data-k="${b.type === "cinema" ? "cinema" : "milkshake"}">
                  ${b.type === "cinema" ? "Movie ($6)" : "Date ($3.50)"}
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
  // Input & Driving / Walking Physics
  // -------------------------------------------------------------------------
  window.addEventListener("keydown", (e) => {
    if (document.activeElement === chatInput || document.activeElement === nameInput) {
      if (e.key === "Escape") document.activeElement.blur();
      return;
    }
    const k = e.key.toLowerCase();
    keys[k] = true;

    if (k === "escape" && activeModal) closeModal();
    if (k === "b" && profile) benchPanel.classList.toggle("hidden");
    if (k === "h" && local.inCar) RetroAudio.horn();
    if (k === "f" && profile && !activeModal) toggleCar();
    if (k === "e" && profile && !activeModal) handleInteract();
  });

  window.addEventListener("keyup", (e) => {
    keys[e.key.toLowerCase()] = false;
  });

  function toggleCar() {
    if (local.inCar) {
      local.inCar = false;
      local.speed = 0;
      local.x = local.carX + Math.cos(local.carAngle + Math.PI * 0.5) * 34;
      local.y = local.carY + Math.sin(local.carAngle + Math.PI * 0.5) * 34;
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
        toast("Walk closer to your parked car to hop in!");
      }
    }
  }

  function findNearbyBuilding() {
    if (!world) return null;
    for (const b of world.buildings) {
      const d = Math.hypot(local.x - b.door.x, local.y - b.door.y);
      if (d < 82) return b;
    }
    return null;
  }

  function handleInteract() {
    // Priority 1: Active mail delivery dropoff!
    if (profile.active_delivery) {
      const ad = profile.active_delivery;
      const stop = ad.stops[ad.done];
      if (Math.hypot(local.x - stop.x, local.y - stop.y) < 120) {
        sendAction("deliver_stop");
        return;
      }
    }
    const b = findNearbyBuilding();
    if (b && b.type !== "mailbox") {
      openBuildingModal(b);
    }
  }

  function collidesBuilding(nx, ny, pad) {
    if (!world) return false;
    for (const b of world.buildings) {
      if (b.type === "park") continue;
      if (nx > b.x - pad && nx < b.x + b.w + pad && ny > b.y - pad && ny < b.y + b.h + pad) {
        return true;
      }
    }
    return false;
  }

  function stepPhysics(dt) {
    if (!profile || !world || activeModal) return;

    const up = keys["w"] || keys["arrowup"];
    const down = keys["s"] || keys["arrowdown"];
    const left = keys["a"] || keys["arrowleft"];
    const right = keys["d"] || keys["arrowright"];

    if (local.inCar) {
      const car = world.cars[profile.car_id] || world.cars.coupe_52;
      const hasFuel = profile.fuel > 0.2;
      if (up && hasFuel) local.speed += car.accel * dt;
      else if (down && hasFuel) local.speed -= car.accel * 0.75 * dt;
      else local.speed *= Math.pow(0.18, dt);

      if (!hasFuel && (up || down)) local.speed = Math.min(local.speed, 65);
      local.speed = Math.max(-car.max_speed * 0.45, Math.min(car.max_speed, local.speed));

      if (Math.abs(local.speed) > 12) {
        const turnDir = local.speed >= 0 ? 1 : -1;
        const turnScale = Math.min(1.0, Math.abs(local.speed) / 140);
        if (left) local.carAngle -= car.turn_rate * turnScale * turnDir * dt;
        if (right) local.carAngle += car.turn_rate * turnScale * turnDir * dt;
        // Burn realistic tiny fuel while driving
        profile.fuel = Math.max(0, profile.fuel - (Math.abs(local.speed) * dt) * 0.0045);
        if ((left || right) && Math.abs(local.speed) > 250) {
          skidMarks.push({ x: local.carX, y: local.carY, a: 0.45 });
          if (skidMarks.length > 90) skidMarks.shift();
        }
      }

      const nx = Math.max(50, Math.min(world.width - 50, local.carX + Math.cos(local.carAngle) * local.speed * dt));
      const ny = Math.max(50, Math.min(world.height - 50, local.carY + Math.sin(local.carAngle) * local.speed * dt));
      if (!collidesBuilding(nx, ny, 22)) {
        local.carX = nx;
        local.carY = ny;
      } else {
        local.speed *= -0.25;
      }
      local.x = local.carX;
      local.y = local.carY;
      local.angle = local.carAngle;
    } else {
      let dx = (right ? 1 : 0) - (left ? 1 : 0);
      let dy = (down ? 1 : 0) - (up ? 1 : 0);
      if (dx || dy) {
        const len = Math.hypot(dx, dy);
        dx /= len; dy /= len;
        const walkSpeed = 185;
        const nx = Math.max(40, Math.min(world.width - 40, local.x + dx * walkSpeed * dt));
        const ny = Math.max(40, Math.min(world.height - 40, local.y + dy * walkSpeed * dt));
        if (!collidesBuilding(nx, ny, 14)) {
          local.x = nx;
          local.y = ny;
        }
        local.angle = Math.atan2(dy, dx);
      }
    }

    // Smooth camera follow
    cam.x += (local.x - cam.x) * Math.min(1, dt * 8);
    cam.y += (local.y - cam.y) * Math.min(1, dt * 8);

    // Interpolate remote MMO entities smoothly
    for (const e of remoteEntities.values()) {
      e.x += (e.tx - e.x) * Math.min(1, dt * 12);
      e.y += (e.ty - e.y) * Math.min(1, dt * 12);
      e.a = e.ta;
    }

    // Send authoritative movement updates at 20Hz
    const now = performance.now();
    if (now - lastMoveSend >= 50) {
      lastMoveSend = now;
      sendWS({
        type: "move",
        x: local.x, y: local.y, a: local.angle,
        drv: local.inCar ? 1 : 0,
        cx: local.carX, cy: local.carY, ca: local.carAngle,
        fuel: profile.fuel,
      });
      document.getElementById("hud-clock").textContent = `Day ${profile.day} • ${formatClock(worldTimeMin)}`;
      const car = world.cars[profile.car_id] || world.cars.coupe_52;
      document.getElementById("stat-fuel").textContent = `${Math.round((profile.fuel / car.fuel_cap) * 100)}%`;
    }

    // Context prompt
    let promptText = "";
    if (profile.active_delivery) {
      const stop = profile.active_delivery.stops[profile.active_delivery.done];
      if (Math.hypot(local.x - stop.x, local.y - stop.y) < 120) {
        promptText = `Press E to deliver mail to ${stop.name}`;
      }
    }
    if (!promptText) {
      const nb = findNearbyBuilding();
      if (nb && nb.type !== "mailbox") promptText = `Press E to enter ${nb.name}`;
      else if (!local.inCar && Math.hypot(local.x - local.carX, local.y - local.carY) < 78) promptText = "Press F to hop in your 1950s car";
    }
    if (promptText) {
      contextPrompt.textContent = promptText;
      contextPrompt.classList.remove("hidden");
    } else {
      contextPrompt.classList.add("hidden");
    }
  }

  // -------------------------------------------------------------------------
  // 1950s Maplewood Canvas 2D Renderer
  // -------------------------------------------------------------------------
  function drawClassicCar(x, y, angle, color, accent, isNight) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);

    // Headlight cones at dusk/night!
    if (isNight) {
      const grad = ctx.createRadialGradient(22, 0, 4, 95, 0, 120);
      grad.addColorStop(0, "rgba(255, 244, 190, 0.45)");
      grad.addColorStop(1, "rgba(255, 244, 190, 0.0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(20, -10);
      ctx.lineTo(155, -52);
      ctx.lineTo(155, 52);
      ctx.lineTo(20, 10);
      ctx.closePath();
      ctx.fill();
    }

    // Drop shadow
    ctx.fillStyle = "rgba(0,0,0,0.28)";
    ctx.beginPath();
    ctx.roundRect(-24, -13, 50, 28, 8);
    ctx.fill();

    // 1950s Tail-Finned Body
    ctx.fillStyle = color;
    ctx.strokeStyle = "#1d242c";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(-24, -13, 48, 26, 7);
    ctx.fill();
    ctx.stroke();

    // Chrome side trim + tailfins
    ctx.fillStyle = accent || "#f7f1de";
    ctx.fillRect(-23, -12, 12, 3);
    ctx.fillRect(-23, 9, 12, 3);
    // Windshield & Cabin Roof
    ctx.fillStyle = "#9ad8e8";
    ctx.fillRect(-8, -9, 20, 18);
    ctx.fillStyle = accent || "#f7f1de";
    ctx.beginPath();
    ctx.roundRect(-10, -8, 15, 16, 4);
    ctx.fill();
    // Chrome bumpers
    ctx.fillStyle = "#e8edf2";
    ctx.fillRect(22, -11, 3, 22);
    ctx.fillRect(-25, -11, 3, 22);
    // Taillights
    ctx.fillStyle = "#ff3b3b";
    ctx.fillRect(-25, -10, 2.5, 4);
    ctx.fillRect(-25, 6, 2.5, 4);

    ctx.restore();
  }

  function drawCitizen(x, y, angle, color, name, say, isBot) {
    ctx.save();
    ctx.translate(x, y);

    // Shadow
    ctx.fillStyle = "rgba(0,0,0,0.24)";
    ctx.beginPath();
    ctx.ellipse(0, 7, 10, 6, 0, 0, Math.PI * 2);
    ctx.fill();

    // 1950s jacket / dress body
    ctx.fillStyle = color;
    ctx.strokeStyle = "#1c232b";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Hair / Fedora hat indicator facing direction
    ctx.fillStyle = "#f5d7b8";
    ctx.beginPath();
    ctx.arc(Math.cos(angle) * 3, Math.sin(angle) * 3, 5.5, 0, Math.PI * 2);
    ctx.fill();

    // Nameplate
    ctx.font = "bold 11px 'Avenir Next', sans-serif";
    ctx.textAlign = "center";
    ctx.fillStyle = "rgba(24, 30, 38, 0.78)";
    const tw = ctx.measureText(name).width + 10;
    ctx.beginPath();
    ctx.roundRect(-tw / 2, -28, tw, 15, 5);
    ctx.fill();
    ctx.fillStyle = isBot ? "#d6e2ec" : "#ffe07d";
    ctx.fillText(name, 0, -17);

    // Speech bubble
    if (say) {
      ctx.font = "bold 11px 'Avenir Next', sans-serif";
      const sw = ctx.measureText(say).width + 14;
      ctx.fillStyle = "#fffdf5";
      ctx.strokeStyle = "#222a33";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(-sw / 2, -50, sw, 18, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#222a33";
      ctx.fillText(say, 0, -37);
    }
    ctx.restore();
  }

  function renderWorld() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!world || !profile) return;

    const ox = canvas.width / 2 - cam.x;
    const oy = canvas.height / 2 - cam.y;

    // Day/Night darkness factor (bright 7AM-6PM, warm dusk 6-8PM, cozy night 8PM-5AM)
    const hr = worldTimeMin / 60;
    let nightAlpha = 0.0;
    if (hr >= 19 || hr < 5.5) nightAlpha = 0.42;
    else if (hr >= 17) nightAlpha = ((hr - 17) / 2) * 0.42;
    else if (hr >= 5.5 && hr < 7) nightAlpha = (1 - (hr - 5.5) / 1.5) * 0.42;
    const isNight = nightAlpha > 0.16;

    ctx.save();
    ctx.translate(ox, oy);

    // 1. Lush 1950s Maplewood grass & subtle lawn grid
    ctx.fillStyle = "#6ca365";
    ctx.fillRect(0, 0, world.width, world.height);
    ctx.fillStyle = "#649a5d";
    for (let x = 0; x < world.width; x += 120) ctx.fillRect(x, 0, 60, world.height);

    // 2. Sidewalks & Asphalt Roads with 1950s double-yellow centerlines
    for (const r of world.roads) {
      ctx.fillStyle = "#d9d1bd"; // concrete sidewalk curb
      ctx.fillRect(r.x - 14, r.y - 14, r.w + 28, r.h + 28);
    }
    for (const r of world.roads) {
      ctx.fillStyle = "#3f464f";
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.strokeStyle = "#e8be4a";
      ctx.lineWidth = 3;
      ctx.setLineDash([18, 14]);
      ctx.beginPath();
      if (r.w > r.h) {
        ctx.moveTo(r.x + 12, r.y + r.h / 2);
        ctx.lineTo(r.x + r.w - 12, r.y + r.h / 2);
      } else {
        ctx.moveTo(r.x + r.w / 2, r.y + 12);
        ctx.lineTo(r.x + r.w / 2, r.y + r.h - 12);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Drift skid marks
    for (const s of skidMarks) {
      ctx.fillStyle = `rgba(25,25,25,${s.a})`;
      ctx.fillRect(s.x - 3, s.y - 3, 6, 6);
    }

    // 3. 1950s Buildings & Park
    for (const b of world.buildings) {
      if (b.type === "park") {
        // Town Square Park + Octagonal Gazebo
        ctx.fillStyle = "#599455";
        ctx.strokeStyle = "#e4d8bd";
        ctx.lineWidth = 10;
        ctx.beginPath();
        ctx.roundRect(b.x, b.y, b.w, b.h, 24);
        ctx.fill();
        ctx.stroke();
        // Gazebo center
        const gx = b.x + b.w / 2, gy = b.y + b.h / 2;
        ctx.fillStyle = b.roof;
        ctx.strokeStyle = b.trim;
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(gx, gy, 54, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "#222a33";
        ctx.font = "900 13px 'Avenir Next', sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("TOWN GAZEBO", gx, gy + 5);
      } else {
        // Building drop shadow
        ctx.fillStyle = "rgba(0,0,0,0.22)";
        ctx.beginPath();
        ctx.roundRect(b.x + 10, b.y + 12, b.w, b.h, 12);
        ctx.fill();

        // Walls + Mid-century roof + trim
        ctx.fillStyle = b.color;
        ctx.strokeStyle = "#1e252e";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.roundRect(b.x, b.y, b.w, b.h, 12);
        ctx.fill();
        ctx.stroke();

        // Roof cap
        ctx.fillStyle = b.roof;
        ctx.beginPath();
        ctx.roundRect(b.x + 12, b.y + 12, b.w - 24, b.h - 46, 8);
        ctx.fill();

        // Trim stripe
        ctx.fillStyle = b.trim;
        ctx.fillRect(b.x + 6, b.y + b.h - 26, b.w - 12, 8);

        // Glowing entrance mat
        ctx.fillStyle = b.type === "mailbox" ? "#d94848" : "#ffe07d";
        ctx.beginPath();
        ctx.arc(b.door.x, b.door.y, 13, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#1e252e";
        ctx.lineWidth = 2;
        ctx.stroke();

        // Retro Sign / Marquee
        ctx.font = "900 14px 'Avenir Next', sans-serif";
        ctx.textAlign = "center";
        ctx.fillStyle = isNight && (b.type === "diner" || b.type === "cinema" || b.type === "dealership") ? "#7cf5e6" : "#fffdf6";
        ctx.fillText(b.name.toUpperCase(), b.x + b.w / 2, b.y + b.h / 2 - 4);
        if (b.job_id) {
          ctx.font = "800 11px 'Avenir Next', sans-serif";
          ctx.fillStyle = "#ffe07d";
          ctx.fillText("★ DAILY JOB AVAILABLE ★", b.x + b.w / 2, b.y + b.h / 2 + 16);
        }
      }
    }

    // 4. Trees
    for (const tr of trees) {
      ctx.fillStyle = "rgba(0,0,0,0.2)";
      ctx.beginPath();
      ctx.arc(tr.x + 6, tr.y + 7, tr.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#3f7d47";
      ctx.beginPath();
      ctx.arc(tr.x, tr.y, tr.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#569c57";
      ctx.beginPath();
      ctx.arc(tr.x - 5, tr.y - 5, tr.r * 0.68, 0, Math.PI * 2);
      ctx.fill();
    }

    // 5. Townsfolk NPCs (Potential Partners!)
    for (const p of world.partners) {
      const rom = profile.romance[p.id] || 0;
      const heart = profile.partner_id === p.id ? " ♥" : "";
      drawCitizen(p.x, p.y, Math.PI * 0.5, p.color, `${p.name}${heart} (${rom}%)`, "", false);
    }

    // 6. Active Delivery Beacon Ring
    if (profile.active_delivery) {
      const stop = profile.active_delivery.stops[profile.active_delivery.done];
      const pulse = 24 + Math.sin(performance.now() * 0.008) * 9;
      ctx.strokeStyle = "#ffd646";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(stop.x, stop.y, pulse, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 7. Remote Online Players & Simulated MMO Citizens
    for (const e of remoteEntities.values()) {
      if (e.drv) {
        drawClassicCar(e.x, e.y, e.a, e.cc || "#48bfb2", "#fff", isNight);
        // Car nameplate
        ctx.font = "bold 10px 'Avenir Next', sans-serif";
        ctx.textAlign = "center";
        ctx.fillStyle = e.bot ? "rgba(255,255,255,0.85)" : "#ffe07d";
        ctx.fillText(e.n, e.x, e.y - 22);
      } else {
        drawCitizen(e.x, e.y, e.a, e.c, e.n, e.say, !!e.bot);
      }
    }

    // 8. Local Player's 1950s Car & Character
    const myCar = world.cars[profile.car_id] || world.cars.coupe_52;
    drawClassicCar(local.carX, local.carY, local.carAngle, myCar.color, myCar.accent, isNight);
    if (!local.inCar) {
      drawCitizen(local.x, local.y, local.angle, profile.avatar_color, profile.name, "", false);
    }

    ctx.restore();

    // 9. Atmospheric Dusk / Night Tint
    if (nightAlpha > 0.01) {
      ctx.fillStyle = `rgba(18, 28, 52, ${nightAlpha.toFixed(3)})`;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    // 10. Mini-Map Radar
    renderMinimap();
  }

  function renderMinimap() {
    if (!world || !profile) return;
    const sx = mmCanvas.width / world.width;
    const sy = mmCanvas.height / world.height;
    mmCtx.fillStyle = "#5b8e58";
    mmCtx.fillRect(0, 0, mmCanvas.width, mmCanvas.height);

    mmCtx.fillStyle = "#3c434d";
    for (const r of world.roads) mmCtx.fillRect(r.x * sx, r.y * sy, r.w * sx, r.h * sy);

    for (const b of world.buildings) {
      mmCtx.fillStyle = b.type === "home" ? "#54e0cf" : (b.job_id ? "#f5c542" : b.color);
      mmCtx.fillRect(b.x * sx, b.y * sy, b.w * sx, b.h * sy);
    }

    // Remote dots
    for (const e of remoteEntities.values()) {
      mmCtx.fillStyle = e.bot ? "rgba(255,255,255,0.7)" : "#ff6161";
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
  function mainLoop(now) {
    const dt = Math.min(0.05, (now - lastFrameTs) / 1000);
    lastFrameTs = now;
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
  document.getElementById("btn-toggle-bench").onclick = () => benchPanel.classList.toggle("hidden");
  document.getElementById("btn-close-bench").onclick = () => benchPanel.classList.add("hidden");
  document.getElementById("btn-mute").onclick = (e) => {
    const m = RetroAudio.toggleMute();
    e.target.textContent = m ? "SFX: OFF" : "SFX: ON";
  };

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
