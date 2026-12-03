(function initPopup() {
  var DEFAULTS = {
    enabled: true,
    minEnabled: true,
    minMinutes: 60,
    maxEnabled: false,
    maxMinutes: 180
  };
  var D = globalThis.SortubeDuration;
  var enabledInput = document.getElementById("enabled");
  var minEnabledInput = document.getElementById("min-enabled");
  var maxEnabledInput = document.getElementById("max-enabled");
  var minRange = document.getElementById("min-minutes");
  var maxRange = document.getElementById("max-minutes");
  var minLabel = document.getElementById("min-label");
  var maxLabel = document.getElementById("max-label");
  var presets = document.querySelectorAll("[data-min]");

  function markPreset(minutes, minOn) {
    presets.forEach(function (button) {
      button.setAttribute("aria-pressed", String(minOn && Number(button.dataset.min) === minutes));
    });
  }

  function normalize(value, fallback) {
    var n = Math.round(Number(value) / 5) * 5;
    if (!Number.isFinite(n)) return fallback;
    return Math.min(600, Math.max(5, n));
  }

  function paint() {
    var minOn = minEnabledInput.checked;
    var maxOn = maxEnabledInput.checked;
    var minMinutes = normalize(minRange.value, DEFAULTS.minMinutes);
    var maxMinutes = normalize(maxRange.value, DEFAULTS.maxMinutes);
    minRange.value = String(minMinutes);
    maxRange.value = String(maxMinutes);
    minRange.disabled = !minOn;
    maxRange.disabled = !maxOn;
    minLabel.textContent = D.formatThreshold(minMinutes);
    maxLabel.textContent = D.formatThreshold(maxMinutes);
    document.getElementById("min-bound").classList.toggle("is-off", !minOn);
    document.getElementById("max-bound").classList.toggle("is-off", !maxOn);
    markPreset(minMinutes, minOn);
  }

  function snapshot() {
    return {
      enabled: enabledInput.checked,
      minEnabled: minEnabledInput.checked,
      minMinutes: normalize(minRange.value, DEFAULTS.minMinutes),
      maxEnabled: maxEnabledInput.checked,
      maxMinutes: normalize(maxRange.value, DEFAULTS.maxMinutes)
    };
  }

  function save() {
    paint();
    if (!globalThis.chrome || !chrome.storage || !chrome.storage.local) return;
    chrome.storage.local.set(snapshot());
  }

  function clampPair(moved) {
    if (!minEnabledInput.checked || !maxEnabledInput.checked) return;
    var minMinutes = normalize(minRange.value, DEFAULTS.minMinutes);
    var maxMinutes = normalize(maxRange.value, DEFAULTS.maxMinutes);
    if (minMinutes <= maxMinutes) return;
    if (moved === "min") maxRange.value = String(minMinutes);
    else minRange.value = String(maxMinutes);
  }

  if (!globalThis.chrome || !chrome.storage || !chrome.storage.local) {
    paint();
  } else chrome.storage.local.get(DEFAULTS, function (stored) {
    enabledInput.checked = stored.enabled !== false;
    minEnabledInput.checked = stored.minEnabled !== false;
    maxEnabledInput.checked = stored.maxEnabled === true;
    minRange.value = String(normalize(stored.minMinutes, DEFAULTS.minMinutes));
    maxRange.value = String(normalize(
      stored.maxMinutes == null ? DEFAULTS.maxMinutes : stored.maxMinutes,
      DEFAULTS.maxMinutes
    ));
    paint();
  });

  enabledInput.addEventListener("change", save);
  minEnabledInput.addEventListener("change", function () {
    clampPair("min");
    save();
  });
  maxEnabledInput.addEventListener("change", function () {
    clampPair("max");
    save();
  });

  minRange.addEventListener("input", function () {
    clampPair("min");
    save();
  });
  maxRange.addEventListener("input", function () {
    clampPair("max");
    save();
  });

  presets.forEach(function (button) {
    button.addEventListener("click", function () {
      minEnabledInput.checked = true;
      minRange.value = String(Number(button.dataset.min));
      clampPair("min");
      save();
    });
  });
})();
