/* Display settings, kept in this browser. Holds the values, puts them on the
   page as classes and CSS variables, and draws the form. No game state. */
window.TownSettings = (() => {
  const STORE_KEY = "maplewood55_settings";

  const SECTIONS = [
    { title: "On Screen", items: [
      { key: "clean", type: "toggle", initial: false, label: "Hide all panels", note: "Shows only the town and your controls. Tap Show or press U to bring the panels back." },
      { key: "stats", type: "choice", initial: "all", label: "Stats in the top bar", options: [["all", "All"], ["key", "Essentials"], ["off", "Off"]], note: "Essentials are cash, energy, and health, plus fuel and car condition while driving." },
      { key: "clock", type: "toggle", initial: true, label: "Clock and weather" },
      { key: "map", type: "toggle", initial: true, label: "Map" },
      { key: "chat", type: "toggle", initial: true, label: "Chat" },
      { key: "hints", type: "toggle", initial: true, label: "Action hints", note: "Prompts such as “Press E to enter,” and your current job." },
      { key: "names", type: "toggle", initial: true, label: "Names over people" },
    ] },
    { title: "Your Character", items: [
      { key: "marker", type: "toggle", initial: true, label: "Ring around you", note: "Points the way you face and stays visible at night and under trees." },
      { key: "zoom", type: "range", initial: 100, min: 80, max: 200, step: 10, label: "Zoom" },
    ] },
    { title: "Panels", items: [
      { key: "panelSize", type: "range", initial: 100, min: 70, max: 120, step: 5, label: "Panel size" },
      { key: "panelOpacity", type: "range", initial: 100, min: 30, max: 100, step: 5, label: "Panel opacity", note: "Lower it to see the town through the panels." },
    ] },
    { title: "Touch Controls", touch: true, items: [
      { key: "controlSize", type: "range", initial: 100, min: 80, max: 140, step: 5, label: "Control size", note: "Limited to what fits on your screen." },
      { key: "controlOpacity", type: "range", initial: 100, min: 30, max: 100, step: 5, label: "Control opacity" },
      { key: "leftHanded", type: "toggle", initial: false, label: "Left-handed", note: "Places the stick on the right and the buttons on the left." },
    ] },
    { title: "Sound", items: [
      { key: "sound", type: "toggle", initial: true, label: "Sound effects" },
    ] },
  ];
  const ITEMS = SECTIONS.reduce((all, s) => all.concat(s.items), []);

  const values = {};
  let listener = () => {};

  function valid(item, value) {
    if (item.type === "toggle") return typeof value === "boolean";
    if (item.type === "choice") return item.options.some(([id]) => id === value);
    return typeof value === "number" && value >= item.min && value <= item.max;
  }

  function load() {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(STORE_KEY)) || {}; } catch (_) {}
    for (const item of ITEMS) values[item.key] = valid(item, saved[item.key]) ? saved[item.key] : item.initial;
  }

  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(values)); } catch (_) {}
  }

  function apply() {
    const { classList } = document.body;
    classList.toggle("ui-clean", values.clean);
    classList.toggle("ui-stats-key", values.stats === "key");
    classList.toggle("ui-stats-off", values.stats === "off");
    for (const key of ["clock", "map", "chat", "hints"]) classList.toggle(`ui-no-${key}`, !values[key]);
    classList.toggle("ui-left", values.leftHanded);
    layoutControls();
    const { style } = document.documentElement;
    style.setProperty("--panel-scale", values.panelSize / 100);
    style.setProperty("--panel-opacity", values.panelOpacity / 100);
    style.setProperty("--control-opacity", values.controlOpacity / 100);
    listener();
  }

  // The stick and a row of buttons need about 330px. When that doesn't fit, the
  // horn moves above the others, and the size stops where the two would touch.
  function layoutControls() {
    const wanted = values.controlSize / 100;
    const room = window.innerWidth - 44;
    const stacked = wanted * 330 > room;
    document.body.classList.toggle("ui-stacked", stacked);
    document.documentElement.style.setProperty("--control-scale", stacked ? Math.min(wanted, room / 262).toFixed(3) : wanted);
  }

  function set(key, value) {
    const item = ITEMS.find((i) => i.key === key);
    if (!item || !valid(item, value)) return;
    values[key] = value;
    save();
    apply();
  }

  function reset() {
    for (const item of ITEMS) values[item.key] = item.initial;
    save();
    apply();
  }

  function row(item) {
    const id = `set-${item.key}`;
    const note = item.note ? `<small id="${id}-note">${item.note}</small>` : "";
    const described = item.note ? `aria-describedby="${id}-note"` : "";
    if (item.type === "toggle") {
      return `<div class="set-row"><label for="${id}">${item.label}${note}</label>
        <input type="checkbox" class="set-switch" role="switch" id="${id}" data-set="${item.key}" ${described} ${values[item.key] ? "checked" : ""}></div>`;
    }
    if (item.type === "choice") {
      return `<div class="set-row set-wrap" role="radiogroup" aria-labelledby="${id}" ${described}><div><span id="${id}">${item.label}</span>${note}</div>
        <div class="set-choice">${item.options.map(([value, label]) => `<label><input type="radio" name="${id}" value="${value}" data-set="${item.key}" ${values[item.key] === value ? "checked" : ""}><span>${label}</span></label>`).join("")}</div></div>`;
    }
    return `<div class="set-row set-wrap"><label for="${id}">${item.label}${note}</label>
      <div class="set-range"><input type="range" id="${id}" data-set="${item.key}" min="${item.min}" max="${item.max}" step="${item.step}" value="${values[item.key]}" ${described}><output for="${id}">${values[item.key]}%</output></div></div>`;
  }

  function render(root, showTouch) {
    root.innerHTML = `${SECTIONS.filter((s) => showTouch || !s.touch).map((s) => `<div class="modal-section"><h4>${s.title}</h4>${s.items.map(row).join("")}</div>`).join("")}
      <div class="set-foot"><button type="button" class="btn-sm" id="set-bench">Server Statistics</button>
      <button type="button" class="btn-sm warn" id="set-reset">Reset to Defaults</button></div>`;
    root.querySelectorAll("[data-set]").forEach((input) => {
      input.addEventListener("input", () => {
        const key = input.dataset.set;
        if (input.type === "checkbox") set(key, input.checked);
        else if (input.type === "radio") set(key, input.value);
        else {
          set(key, Number(input.value));
          input.nextElementSibling.textContent = `${input.value}%`;
        }
      });
    });
    root.querySelector("#set-reset").onclick = () => {
      reset();
      render(root, showTouch);
      root.querySelector("#set-reset").focus({ preventScroll: true });
    };
  }

  load();
  return { values, set, apply, layoutControls, render, onChange(fn) { listener = fn; } };
})();
