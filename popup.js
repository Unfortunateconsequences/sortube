(function initPopup() {
  var DEFAULTS = {
    enabled: true,
    minEnabled: true,
    minMinutes: 60,
    maxEnabled: true,
    maxMinutes: 180
  };
  var I18n = globalThis.SortubeI18n;
  var D = globalThis.SortubeDuration;
  var MAX_INDEX = D.SLIDER_STOPS.length - 1;
  var activeLocale = I18n ? I18n.detectLocale() : "en";
  var localePack = I18n ? I18n.getLocalePack(activeLocale) : null;

  var TICKS = [
    { minutes: 0, label: localePack ? localePack.tickZero : "0", edge: "start" },
    { minutes: 60, label: localePack ? localePack.tickHour1 : "1 h" },
    { minutes: 180, label: localePack ? localePack.tickHours3 : "3 h" },
    { minutes: 600, label: localePack ? localePack.tickHours10Plus : "10 h+", edge: "end" }
  ];

  /* Critically damped harmonic oscillator (zeta = 1, ~180ms settle) */
  var SPRING_OMEGA = 38;
  var SPRING_CRIT_EASING =
    "linear(0, 0.046 5%, 0.149 10%, 0.272 15%, 0.394 20%, 0.605 30%, 0.755 40%, 0.853 50%, 0.914 60%, 0.951 70%, 0.972 80%, 0.984 90%, 1)";

  var controlsEl = document.getElementById("controls");
  var enabledInput = document.getElementById("enabled");
  var minRange = document.getElementById("min-minutes");
  var maxRange = document.getElementById("max-minutes");
  var summaryEl = document.getElementById("range-summary");
  var dualRange = document.getElementById("dual-range");
  var rangeFill = document.getElementById("range-fill");
  var minThumb = document.getElementById("min-thumb");
  var maxThumb = document.getElementById("max-thumb");
  var ticksEl = document.getElementById("range-ticks");
  var presets = document.querySelectorAll(".presets button");

  minRange.max = String(MAX_INDEX);
  maxRange.max = String(MAX_INDEX);

  var minSpring = { value: D.sliderIndexToPercent(12), velocity: 0, target: D.sliderIndexToPercent(12) };
  var maxSpring = { value: D.sliderIndexToPercent(24), velocity: 0, target: D.sliderIndexToPercent(24) };
  var rafId = null;
  var lastFrameTime = 0;
  var activeDrag = null;
  var activePointerId = null;
  var prevSummaryState = null;

  function applyI18n() {
    if (!I18n || !localePack) return;
    if (document.documentElement) {
      document.documentElement.lang = localePack.htmlLang || activeLocale;
    }
    if (typeof document.title === "string") {
      document.title = localePack.extName || "Sortube";
    }
    if (typeof document.querySelectorAll === "function") {
      document.querySelectorAll("[data-i18n]").forEach(function (el) {
        var key = el.dataset && el.dataset.i18n;
        if (key) el.textContent = I18n.t(key, null, activeLocale);
      });
      document.querySelectorAll("[data-i18n-attr]").forEach(function (el) {
        var spec = el.dataset && el.dataset.i18nAttr;
        if (!spec) return;
        spec.split(",").forEach(function (pair) {
          var idx = pair.indexOf(":");
          if (idx === -1) return;
          var attr = pair.slice(0, idx).trim();
          var key = pair.slice(idx + 1).trim();
          if (attr && key) el.setAttribute(attr, I18n.t(key, null, activeLocale));
        });
      });
    }
  }

  function prefersReducedMotion() {
    return typeof window !== "undefined"
      && typeof window.matchMedia === "function"
      && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function stepCriticallyDampedSpring(spring, dt, omega) {
    var w = omega || SPRING_OMEGA;
    var y0 = spring.value - spring.target;
    var v0 = spring.velocity;
    if (Math.abs(y0) < 0.02 && Math.abs(v0) < 0.15) {
      spring.value = spring.target;
      spring.velocity = 0;
      return true;
    }
    var exp = Math.exp(-w * dt);
    var c = v0 + w * y0;
    var nextValue = spring.target + exp * (y0 + c * dt);
    var nextVelocity = exp * (v0 - w * c * dt);
    if (Math.abs(nextValue - spring.target) < 0.02 && Math.abs(nextVelocity) < 0.15) {
      spring.value = spring.target;
      spring.velocity = 0;
      return true;
    }
    spring.value = nextValue;
    spring.velocity = nextVelocity;
    return false;
  }

  function renderTicks() {
    ticksEl.textContent = "";
    TICKS.forEach(function (item) {
      var tick = document.createElement("span");
      tick.className = "dual-range__tick";
      var pct = D.sliderIndexToPercent(D.minutesToSliderIndex(item.minutes));
      tick.style.left = pct.toFixed(3) + "%";
      if (item.edge) tick.dataset.edge = item.edge;
      tick.textContent = item.label;
      ticksEl.appendChild(tick);
    });
  }

  function clampIndices(minIdx, maxIdx, moved) {
    var minVal = Math.max(0, Math.min(MAX_INDEX - 1, Math.round(Number(minIdx) || 0)));
    var maxVal = Math.max(1, Math.min(MAX_INDEX, Math.round(Number(maxIdx) || 1)));
    if (minVal > maxVal) {
      if (moved === "min") minVal = Math.min(maxVal, MAX_INDEX - 1);
      else maxVal = Math.max(1, minVal);
    }
    return { minIdx: minVal, maxIdx: maxVal };
  }

  function currentIndices() {
    return clampIndices(minRange.value, maxRange.value, "min");
  }

  function applyTrackVisuals(minPct, maxPct) {
    var clampedMin = Math.max(0, Math.min(100, minPct));
    var clampedMax = Math.max(clampedMin, Math.min(100, maxPct));
    minThumb.style.left = clampedMin.toFixed(3) + "%";
    maxThumb.style.left = clampedMax.toFixed(3) + "%";
    rangeFill.style.left = clampedMin.toFixed(3) + "%";
    rangeFill.style.width = Math.max(0, clampedMax - clampedMin).toFixed(3) + "%";
  }

  function stopSpringLoop() {
    if (rafId != null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(rafId);
    }
    rafId = null;
    lastFrameTime = 0;
  }

  function tickSprings(now) {
    var dt = lastFrameTime ? Math.min(0.05, Math.max(0.001, (now - lastFrameTime) / 1000)) : 1 / 60;
    lastFrameTime = now;
    var minDone = stepCriticallyDampedSpring(minSpring, dt, SPRING_OMEGA);
    var maxDone = stepCriticallyDampedSpring(maxSpring, dt, SPRING_OMEGA);
    applyTrackVisuals(minSpring.value, maxSpring.value);
    if (minDone && maxDone) {
      stopSpringLoop();
      return;
    }
    rafId = requestAnimationFrame(tickSprings);
  }

  function syncTrackPositions(minIdx, maxIdx, animate) {
    var nextMinPct = D.sliderIndexToPercent(minIdx);
    var nextMaxPct = D.sliderIndexToPercent(maxIdx);
    minSpring.target = nextMinPct;
    maxSpring.target = nextMaxPct;

    if (!animate || prefersReducedMotion() || typeof requestAnimationFrame !== "function") {
      stopSpringLoop();
      minSpring.value = nextMinPct;
      minSpring.velocity = 0;
      maxSpring.value = nextMaxPct;
      maxSpring.velocity = 0;
      applyTrackVisuals(nextMinPct, nextMaxPct);
      return;
    }

    if (rafId == null) {
      lastFrameTime = 0;
      rafId = requestAnimationFrame(tickSprings);
    }
  }

  function markPreset(minEnabled, minMinutes, maxMinutes, maxEnabled) {
    presets.forEach(function (button) {
      var presetMin = Number(button.dataset.min || 0);
      var presetMax = Number(button.dataset.max);
      var presetMinOn = presetMin > 0;
      var presetMaxOn = button.dataset.maxEnabled !== "false";
      var matched = minEnabled === presetMinOn
        && maxEnabled === presetMaxOn
        && (!presetMinOn || minMinutes === presetMin)
        && (!presetMaxOn || maxMinutes === presetMax);
      button.setAttribute("aria-pressed", String(matched));
    });
  }

  /* Language-agnostic fallback tokenizer when raw strings are passed */
  function tokenizeFallback(label) {
    var tokens = [];
    var re = /(\d+)|(\s*[–-]\s*)|([^\d–-]+)/g;
    var match;
    while ((match = re.exec(label)) !== null) {
      if (match[1]) tokens.push({ type: "num", text: match[1] });
      else if (match[2]) tokens.push({ type: "sep", text: match[2] });
      else if (match[3]) tokens.push({ type: tokens.length === 0 ? "prefix" : "unit", text: match[3] });
    }
    if (!tokens.length) tokens.push({ type: "prefix", text: label });
    return tokens;
  }

  function animateElement(el, keyframes, duration) {
    if (!el || typeof el.animate !== "function" || prefersReducedMotion()) return null;
    if (el._activeAnim) {
      try { el._activeAnim.cancel(); } catch (err) {}
    }
    var anim = el.animate(keyframes, {
      duration: duration,
      easing: SPRING_CRIT_EASING,
      fill: "both"
    });
    el._activeAnim = anim;
    anim.onfinish = function () {
      if (el._activeAnim === anim) el._activeAnim = null;
    };
    return anim;
  }

  function createDigitSlot(digitChar) {
    var slot = document.createElement("span");
    slot.className = "counter-digit";
    var glyph = document.createElement("span");
    glyph.className = "counter-glyph";
    glyph.textContent = digitChar;
    slot.appendChild(glyph);
    slot._glyph = glyph;
    return slot;
  }

  function updateDigitSlot(slot, nextChar, dir, shouldAnimate) {
    var prevChar = slot._glyph.textContent;
    if (prevChar === nextChar) return;
    if (slot._exitNode && slot._exitNode.parentNode === slot) {
      slot._exitNode.parentNode.removeChild(slot._exitNode);
      slot._exitNode = null;
    }

    if (shouldAnimate && typeof slot.animate === "function" && !prefersReducedMotion()) {
      var exitGlyph = document.createElement("span");
      exitGlyph.className = "counter-glyph counter-glyph--exit";
      exitGlyph.textContent = prevChar;
      slot.appendChild(exitGlyph);
      slot._exitNode = exitGlyph;
      var exitAnim = exitGlyph.animate(
        [
          { transform: "translateY(0%) scale(1)", opacity: 1, filter: "blur(0px)" },
          { transform: "translateY(" + (-72 * dir) + "%) scale(0.9)", opacity: 0, filter: "blur(2px)" }
        ],
        { duration: 170, easing: SPRING_CRIT_EASING, fill: "forwards" }
      );
      exitAnim.onfinish = function () {
        if (exitGlyph.parentNode === slot) slot.removeChild(exitGlyph);
        if (slot._exitNode === exitGlyph) slot._exitNode = null;
      };
    }

    slot._glyph.textContent = nextChar;
    if (shouldAnimate) {
      animateElement(
        slot._glyph,
        [
          { transform: "translateY(" + (72 * dir) + "%) scale(0.9)", opacity: 0, filter: "blur(2px)" },
          { transform: "translateY(0%) scale(1)", opacity: 1, filter: "blur(0px)" }
        ],
        200
      );
    }
  }

  function buildTokenNode(token) {
    var el = document.createElement("span");
    el.className = "counter-token counter-token--" + token.type;
    if (token.type === "num") {
      el.classList.add("counter-num");
      el._slots = [];
      for (var i = 0; i < token.text.length; i += 1) {
        var slot = createDigitSlot(token.text[i]);
        el.appendChild(slot);
        el._slots.push(slot);
      }
    } else {
      el.textContent = token.text;
    }
    return el;
  }

  function updateNumToken(el, nextText, dir, shouldAnimate) {
    var oldSlots = el._slots || [];
    if (oldSlots.length === nextText.length) {
      for (var i = 0; i < nextText.length; i += 1) {
        updateDigitSlot(oldSlots[i], nextText[i], dir, shouldAnimate);
      }
      return;
    }
    el.textContent = "";
    el._slots = [];
    for (var j = 0; j < nextText.length; j += 1) {
      var slot = createDigitSlot(nextText[j]);
      el.appendChild(slot);
      el._slots.push(slot);
      if (shouldAnimate) {
        animateElement(
          slot._glyph,
          [
            { transform: "translateY(" + (65 * dir) + "%) scale(0.92)", opacity: 0, filter: "blur(2px)" },
            { transform: "translateY(0%) scale(1)", opacity: 1, filter: "blur(0px)" }
          ],
          200
        );
      }
    }
  }

  function renderSummary(rangeOrLabel, score, shouldAnimate) {
    var label = typeof rangeOrLabel === "string" ? rangeOrLabel : rangeOrLabel.label;
    var tokens = typeof rangeOrLabel === "string" ? tokenizeFallback(rangeOrLabel) : rangeOrLabel.tokens;

    summaryEl.setAttribute("aria-label", label);
    summaryEl.dataset.value = label;

    var signature = tokens.map(function (t) { return t.type; }).join("|");

    if (!prevSummaryState) {
      summaryEl.textContent = "";
      var initialNodes = tokens.map(buildTokenNode);
      initialNodes.forEach(function (node) { summaryEl.appendChild(node); });
      prevSummaryState = {
        label: label,
        score: score,
        signature: signature,
        tokens: tokens,
        nodes: initialNodes
      };
      return;
    }

    if (prevSummaryState.label === label) return;

    var dir = score >= prevSummaryState.score ? 1 : -1;

    if (prevSummaryState.signature === signature) {
      for (var i = 0; i < tokens.length; i += 1) {
        var nextTok = tokens[i];
        var prevTok = prevSummaryState.tokens[i];
        var node = prevSummaryState.nodes[i];
        if (nextTok.text === prevTok.text) continue;
        if (nextTok.type === "num") {
          updateNumToken(node, nextTok.text, dir, shouldAnimate);
        } else {
          node.textContent = nextTok.text;
          if (shouldAnimate) {
            animateElement(
              node,
              [
                { transform: "translateY(" + (6 * dir) + "px)", opacity: 0, filter: "blur(2px)" },
                { transform: "translateY(0px)", opacity: 1, filter: "blur(0px)" }
              ],
              190
            );
          }
        }
      }
      prevSummaryState.label = label;
      prevSummaryState.score = score;
      prevSummaryState.tokens = tokens;
      return;
    }

    summaryEl.textContent = "";
    var nextNodes = tokens.map(buildTokenNode);
    nextNodes.forEach(function (node) {
      summaryEl.appendChild(node);
      if (shouldAnimate) {
        animateElement(
          node,
          [
            { transform: "translateY(" + (7 * dir) + "px)", opacity: 0, filter: "blur(2px)" },
            { transform: "translateY(0px)", opacity: 1, filter: "blur(0px)" }
          ],
          200
        );
      }
    });
    prevSummaryState = {
      label: label,
      score: score,
      signature: signature,
      tokens: tokens,
      nodes: nextNodes
    };
  }

  function paint(options) {
    var opts = options || {};
    var isEnabled = enabledInput.checked;
    var clamped = currentIndices();
    var minIdx = clamped.minIdx;
    var maxIdx = clamped.maxIdx;

    minRange.value = String(minIdx);
    maxRange.value = String(maxIdx);

    var minEnabled = minIdx > 0;
    var maxEnabled = maxIdx < MAX_INDEX;
    var minMinutes = D.sliderIndexToMinutes(minIdx);
    var maxMinutes = D.sliderIndexToMinutes(maxIdx);

    controlsEl.classList.toggle("is-paused", !isEnabled);

    var range = typeof D.formatRangeParts === "function"
      ? D.formatRangeParts(minEnabled, minMinutes, maxMinutes, maxEnabled, activeLocale)
      : D.formatRangeLabel(minEnabled, minMinutes, maxMinutes, maxEnabled, activeLocale);
    var score = (minEnabled ? minMinutes : 0) + (maxEnabled ? maxMinutes : 700);
    renderSummary(range, score, opts.animateSummary !== false);

    syncTrackPositions(minIdx, maxIdx, opts.animateSlider === true);
    markPreset(minEnabled, minMinutes, maxMinutes, maxEnabled);
  }

  function snapshot() {
    var clamped = currentIndices();
    var minIdx = clamped.minIdx;
    var maxIdx = clamped.maxIdx;
    return {
      enabled: enabledInput.checked,
      minEnabled: minIdx > 0,
      minMinutes: D.sliderIndexToMinutes(minIdx),
      maxEnabled: maxIdx < MAX_INDEX,
      maxMinutes: D.sliderIndexToMinutes(maxIdx)
    };
  }

  function save(options) {
    paint(options);
    if (!globalThis.chrome || !chrome.storage || !chrome.storage.local) return;
    chrome.storage.local.set(snapshot());
  }

  function clientXToIndex(clientX) {
    var rect = ticksEl.getBoundingClientRect();
    if (!rect.width) return 0;
    var ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return Math.round(ratio * MAX_INDEX);
  }

  function pickClosestThumb(clientX) {
    var rect = ticksEl.getBoundingClientRect();
    if (!rect.width) return "max";
    var ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    var pointerIdx = ratio * MAX_INDEX;
    var minIdx = Number(minRange.value);
    var maxIdx = Number(maxRange.value);
    if (minIdx === maxIdx) {
      return pointerIdx < minIdx ? "min" : "max";
    }
    return Math.abs(pointerIdx - minIdx) <= Math.abs(pointerIdx - maxIdx) ? "min" : "max";
  }

  function updateThumbStates(hoveredThumb, draggingThumb) {
    minThumb.classList.toggle("is-hovered", hoveredThumb === "min" && !draggingThumb);
    maxThumb.classList.toggle("is-hovered", hoveredThumb === "max" && !draggingThumb);
    minThumb.classList.toggle("is-dragging", draggingThumb === "min");
    maxThumb.classList.toggle("is-dragging", draggingThumb === "max");
    minThumb.style.zIndex = (draggingThumb === "min" || hoveredThumb === "min") ? "4" : "2";
    maxThumb.style.zIndex = (draggingThumb === "max" || hoveredThumb === "max") ? "4" : "3";
  }

  function applyPointerIndex(which, idx) {
    if (which === "min") {
      var clampedMin = Math.min(idx, Number(maxRange.value), MAX_INDEX - 1);
      if (String(clampedMin) === minRange.value && rafId == null) return;
      minRange.value = String(clampedMin);
    } else {
      var clampedMax = Math.max(1, Math.max(idx, Number(minRange.value)));
      if (String(clampedMax) === maxRange.value && rafId == null) return;
      maxRange.value = String(clampedMax);
    }
    save({ animateSlider: false, animateSummary: true });
  }

  function finishPreload() {
    if (!document.body || !document.body.classList) return;
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          document.body.classList.remove("is-preload");
        });
      });
    } else {
      document.body.classList.remove("is-preload");
    }
  }

  applyI18n();
  renderTicks();

  if (!globalThis.chrome || !chrome.storage || !chrome.storage.local) {
    paint({ animateSlider: false, animateSummary: false });
    finishPreload();
  } else {
    chrome.storage.local.get(DEFAULTS, function (stored) {
      enabledInput.checked = stored.enabled !== false;
      var minEnabled = stored.minEnabled !== false;
      var maxEnabled = stored.maxEnabled !== false;
      var maxMinutes = maxEnabled
        ? D.normalizeMinutes(stored.maxMinutes == null ? DEFAULTS.maxMinutes : stored.maxMinutes, DEFAULTS.maxMinutes)
        : 600;
      var minMinutes = minEnabled && Number(stored.minMinutes) > 0
        ? D.normalizeMinutes(stored.minMinutes == null ? DEFAULTS.minMinutes : stored.minMinutes, DEFAULTS.minMinutes)
        : 0;
      var minIdx = minEnabled ? D.minutesToSliderIndex(minMinutes) : 0;
      var maxIdx = maxEnabled ? D.minutesToSliderIndex(maxMinutes) : MAX_INDEX;
      var clamped = clampIndices(minIdx, maxIdx, "min");
      minRange.value = String(clamped.minIdx);
      maxRange.value = String(clamped.maxIdx);
      paint({ animateSlider: false, animateSummary: false });
      finishPreload();
    });
  }

  enabledInput.addEventListener("change", function () {
    save({ animateSlider: false, animateSummary: false });
  });

  minRange.addEventListener("input", function () {
    var clamped = clampIndices(minRange.value, maxRange.value, "min");
    minRange.value = String(clamped.minIdx);
    maxRange.value = String(clamped.maxIdx);
    save({ animateSlider: true, animateSummary: true });
  });

  maxRange.addEventListener("input", function () {
    var clamped = clampIndices(minRange.value, maxRange.value, "max");
    minRange.value = String(clamped.minIdx);
    maxRange.value = String(clamped.maxIdx);
    save({ animateSlider: true, animateSummary: true });
  });

  minRange.addEventListener("focus", function () { minThumb.classList.add("is-focused"); });
  minRange.addEventListener("blur", function () { minThumb.classList.remove("is-focused"); });
  maxRange.addEventListener("focus", function () { maxThumb.classList.add("is-focused"); });
  maxRange.addEventListener("blur", function () { maxThumb.classList.remove("is-focused"); });

  dualRange.addEventListener("pointerdown", function (event) {
    if (event.button != null && event.button !== 0) return;
    activeDrag = pickClosestThumb(event.clientX);
    activePointerId = event.pointerId;
    if (typeof dualRange.setPointerCapture === "function" && event.pointerId != null) {
      try { dualRange.setPointerCapture(event.pointerId); } catch (err) {}
    }
    updateThumbStates(null, activeDrag);
    applyPointerIndex(activeDrag, clientXToIndex(event.clientX));
  });

  dualRange.addEventListener("pointermove", function (event) {
    if (activeDrag) {
      if (activePointerId != null && event.pointerId != null && event.pointerId !== activePointerId) return;
      applyPointerIndex(activeDrag, clientXToIndex(event.clientX));
      return;
    }
    updateThumbStates(pickClosestThumb(event.clientX), null);
  });

  dualRange.addEventListener("pointerleave", function () {
    if (!activeDrag) updateThumbStates(null, null);
  });

  function endDrag() {
    if (!activeDrag) return;
    activeDrag = null;
    activePointerId = null;
    updateThumbStates(null, null);
  }

  window.addEventListener("pointerup", endDrag);
  window.addEventListener("pointercancel", endDrag);

  presets.forEach(function (button) {
    button.addEventListener("click", function () {
      var targetMin = Number(button.dataset.min || 0);
      var targetMax = button.dataset.maxEnabled === "false" ? 600 : Number(button.dataset.max);
      var minIdx = targetMin > 0 ? D.minutesToSliderIndex(targetMin) : 0;
      var maxIdx = button.dataset.maxEnabled === "false" ? MAX_INDEX : D.minutesToSliderIndex(targetMax);
      var clamped = clampIndices(minIdx, maxIdx, "min");
      minRange.value = String(clamped.minIdx);
      maxRange.value = String(clamped.maxIdx);
      save({ animateSlider: true, animateSummary: true });
    });
  });

  globalThis.__SortubeSpring = {
    stepCriticallyDampedSpring: stepCriticallyDampedSpring,
    OMEGA: SPRING_OMEGA
  };
})();
