(function initSortube() {
  if (globalThis.__sortubeStarted) return;
  globalThis.__sortubeStarted = true;

  var I18n = globalThis.SortubeI18n;
  var D = globalThis.SortubeDuration;
  var activeLocale = I18n ? I18n.detectLocale() : "en";
  var DEFAULTS = {
    enabled: true,
    minEnabled: true,
    minMinutes: 60,
    maxEnabled: true,
    maxMinutes: 180
  };
  var MAX_PUMPS = 18;
  var MAX_STALLS = 3;
  var PENDING_TRIES = 8;
  var TOAST_MIN_LOADING_MS = 260;
  var TOAST_DONE_HOLD_MS = 2200;
  var TOAST_EXIT_MS = 240;
  var SPRING_CRIT_EASING =
    "linear(0, 0.046 5%, 0.149 10%, 0.272 15%, 0.394 20%, 0.605 30%, 0.755 40%, 0.853 50%, 0.914 60%, 0.951 70%, 0.972 80%, 0.984 90%, 1)";

  var settings = {
    enabled: DEFAULTS.enabled,
    minEnabled: DEFAULTS.minEnabled,
    minMinutes: DEFAULTS.minMinutes,
    maxEnabled: DEFAULTS.maxEnabled,
    maxMinutes: DEFAULTS.maxMinutes
  };
  var remembered = new Set();
  var pumps = 0;
  var stalls = 0;
  var userInterrupted = false;
  var allowAutoScroll = false;
  var autoScrolling = false;
  var returnedToTop = false;
  var settled = false;
  var pumping = false;
  var active = false;
  var pumpTimer = null;
  var scanTimer = null;
  var followupTimer = null;
  var pageEnteredAt = Date.now();
  var observer = null;
  var popupActiveUntil = 0;
  var lastPublishedStatus = null;
  var currentFeedState = "idle";
  var toastState = "idle";
  var toastLoadingAt = 0;
  var toastDoneTimer = null;
  var toastHideTimer = null;
  var toastRemoveTimer = null;

  function normalizeMinutes(value, fallback) {
    return D.normalizeMinutes(value, fallback);
  }

  function bounds() {
    return {
      min: settings.minEnabled ? settings.minMinutes * 60 : null,
      max: settings.maxEnabled ? settings.maxMinutes * 60 : null
    };
  }

  function rangeKey() {
    var limit = bounds();
    return (limit.min == null ? "" : String(limit.min)) + ":" + (limit.max == null ? "" : String(limit.max));
  }

  function isHome() {
    var path = location.pathname.replace(/\/+$/, "") || "/";
    if (path !== "/") return false;
    var browse = document.querySelector("ytd-browse");
    if (!browse) return true;
    var subtype = browse.getAttribute("page-subtype");
    return !subtype || subtype === "home";
  }

  function homeRoot() {
    return document.querySelector("ytd-two-column-browse-results-renderer")
      || document.querySelector("ytd-browse")
      || null;
  }

  function clearTimers() {
    clearTimeout(scanTimer);
    clearTimeout(pumpTimer);
    clearTimeout(followupTimer);
    scanTimer = null;
    pumpTimer = null;
    followupTimer = null;
  }

  function clearMarks() {
    document.querySelectorAll("[data-sortube-state]").forEach(function (el) {
      el.classList.remove("sortube-hidden");
      el.style.removeProperty("display");
      delete el.dataset.sortubeState;
      delete el.dataset.sortubeReason;
      delete el.dataset.sortubeRange;
      delete el.dataset.sortubeTries;
      delete el.dataset.sortubeVideoId;
    });
  }

  function resetSession() {
    clearTimers();
    remembered = new Set();
    pumps = 0;
    stalls = 0;
    userInterrupted = false;
    returnedToTop = false;
    settled = false;
    pumping = false;
    allowAutoScroll = (window.scrollY || 0) < 160;
    pageEnteredAt = Date.now();
    clearMarks();
  }

  function mark(el, action, reason) {
    el.dataset.sortubeState = action;
    el.dataset.sortubeReason = reason;
    el.dataset.sortubeRange = rangeKey();
    var hide = action === "hide";
    el.classList.toggle("sortube-hidden", hide);
    if (hide) el.style.setProperty("display", "none", "important");
    else el.style.removeProperty("display");
  }

  function decided(el) {
    return el.dataset.sortubeRange === rangeKey()
      && (el.dataset.sortubeState === "keep" || (el.dataset.sortubeState === "hide" && el.dataset.sortubeReason !== "noduration"));
  }

  function isAd(el) {
    return !!el.querySelector(
      "ytd-ad-slot-renderer, ytd-display-ad-renderer, ytd-promoted-sparkles-web-renderer, ytd-brand-video-singleton-renderer, ytd-statement-banner-renderer"
    );
  }

  function sectionHasShorts(section) {
    if (section.matches("ytd-reel-shelf-renderer")) return true;
    if (section.querySelector("ytd-reel-shelf-renderer, ytd-rich-shelf-renderer[is-shorts], a[href*='/shorts/']")) return true;
    var stack = [section];
    var seen = 0;
    while (stack.length && seen < 500) {
      var node = stack.pop();
      if (!node) continue;
      seen += 1;
      if (node.nodeType === 1 && node.tagName === "A" && (node.getAttribute("href") || "").indexOf("/shorts/") !== -1) return true;
      if (node.shadowRoot) stack.push(node.shadowRoot);
      var children = node.childNodes;
      if (!children) continue;
      for (var i = children.length - 1; i >= 0; i -= 1) stack.push(children[i]);
    }
    return false;
  }

  function hideShortShelves(root) {
    root.querySelectorAll("ytd-rich-section-renderer, ytd-reel-shelf-renderer").forEach(function (section) {
      if (decided(section)) return;
      if (sectionHasShorts(section)) mark(section, "hide", "shorts");
    });
  }

  function hideAds(root) {
    root.querySelectorAll(
      "ytd-ad-slot-renderer, ytd-display-ad-renderer, ytd-promoted-sparkles-web-renderer, ytd-statement-banner-renderer"
    ).forEach(function (ad) {
      var host = ad.closest("ytd-rich-item-renderer, ytd-rich-section-renderer") || ad;
      if (!decided(host)) mark(host, "hide", "ad");
    });
  }

  function anchorId(card) {
    var link = card.querySelector("a[href*='watch?v='], a[href*='/shorts/']");
    if (!link) return "";
    var href = link.getAttribute("href") || "";
    var match = href.match(/[?&]v=([\w-]{6,})/);
    return match ? match[1] : href;
  }

  function classifyItem(card) {
    var seenId = anchorId(card);
    if (seenId && card.dataset.sortubeVideoId && card.dataset.sortubeVideoId !== seenId) {
      card.classList.remove("sortube-hidden");
      card.style.removeProperty("display");
      delete card.dataset.sortubeState;
      delete card.dataset.sortubeReason;
      delete card.dataset.sortubeRange;
      delete card.dataset.sortubeTries;
      delete card.dataset.sortubeVideoId;
    }
    if (card.dataset.sortubeReason === "noduration" || card.dataset.sortubeState === "pending" || !decided(card)) {
      if (isAd(card)) {
        mark(card, "hide", "ad");
        return;
      }
      var limit = bounds();
      var result = D.classifyCard(card, limit.min, limit.max);
      if (result.info.videoId) card.dataset.sortubeVideoId = result.info.videoId;
      if (result.action === "pending" && result.info.videoId && remembered.has(result.info.videoId)) {
        mark(card, "keep", "remembered");
        return;
      }
      if (result.action === "pending") {
        var tries = Number(card.dataset.sortubeTries || 0) + 1;
        card.dataset.sortubeTries = String(tries);
        if (tries >= PENDING_TRIES) mark(card, "hide", "noduration");
        else mark(card, "pending", "noduration");
        return;
      }
      mark(card, result.action, result.reason);
      if (result.action === "keep" && result.info.videoId) remembered.add(result.info.videoId);
    }
  }

  function collapseSections(root) {
    root.querySelectorAll("ytd-rich-section-renderer").forEach(function (section) {
      if (section.dataset.sortubeReason === "shorts" || section.dataset.sortubeReason === "ad") return;
      var items = section.querySelectorAll(":scope > #content ytd-rich-item-renderer, ytd-rich-item-renderer");
      if (!items.length) return;
      var pending = false;
      var keep = false;
      items.forEach(function (item) {
        if (item.dataset.sortubeState === "keep") keep = true;
        if (!item.dataset.sortubeState || item.dataset.sortubeState === "pending") pending = true;
      });
      if (!pending && !keep) mark(section, "hide", "empty-section");
      else if (section.dataset.sortubeReason === "empty-section") mark(section, "keep", "section");
    });
  }

  function targetCount(root) {
    var sample = root.querySelector("ytd-rich-item-renderer:not(.sortube-hidden)")
      || root.querySelector("ytd-rich-item-renderer");
    var grid = root.querySelector("ytd-rich-grid-renderer #contents") || root;
    var rect = sample ? sample.getBoundingClientRect() : null;
    var cardWidth = rect && rect.width > 40 ? rect.width : 360;
    var cardHeight = rect && rect.height > 40 ? rect.height : 290;
    var cols = Math.max(1, Math.round((grid.clientWidth || window.innerWidth) / cardWidth));
    var rows = Math.max(2, Math.ceil((window.innerHeight - 72) / cardHeight));
    return Math.min(cols * rows, 24);
  }

  function counts(root) {
    var items = root.querySelectorAll("ytd-rich-item-renderer");
    var kept = 0;
    var pending = 0;
    items.forEach(function (item) {
      if (item.closest("ytd-rich-section-renderer.sortube-hidden")) return;
      if (item.dataset.sortubeState === "keep") kept += 1;
      if (item.dataset.sortubeState === "pending") pending += 1;
    });
    return { items: items.length, kept: kept, pending: pending };
  }

  function prefersReducedMotion() {
    return typeof window !== "undefined"
      && typeof window.matchMedia === "function"
      && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function isPopupOpen() {
    return popupActiveUntil > Date.now();
  }

  function statusTextFor(state) {
    if (state === "loading") return I18n ? I18n.t("statusPicking", null, activeLocale) : "Picking videos";
    if (state === "done") return I18n ? I18n.t("statusDone", null, activeLocale) : "Selection complete";
    return "";
  }

  function makeSvgNode(tag, attrs) {
    var node = typeof document.createElementNS === "function"
      ? document.createElementNS("http://www.w3.org/2000/svg", tag)
      : document.createElement(tag);
    if (attrs && typeof node.setAttribute === "function") {
      Object.keys(attrs).forEach(function (key) {
        node.setAttribute(key, String(attrs[key]));
      });
    }
    return node;
  }

  function clearToastTimers() {
    clearTimeout(toastDoneTimer);
    clearTimeout(toastHideTimer);
    clearTimeout(toastRemoveTimer);
    toastDoneTimer = null;
    toastHideTimer = null;
    toastRemoveTimer = null;
  }

  function ensureToast() {
    var el = document.getElementById("sortube-toast");
    if (el) return el;
    el = document.createElement("div");
    el.id = "sortube-toast";
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    el.dataset.state = "idle";

    var icon = document.createElement("span");
    icon.className = "sortube-toast__icon";
    icon.setAttribute("aria-hidden", "true");

    var spinner = makeSvgNode("svg", { class: "sortube-toast__spinner", viewBox: "0 0 16 16", fill: "none" });
    spinner.appendChild(makeSvgNode("circle", {
      class: "sortube-toast__spinner-track",
      cx: 8,
      cy: 8,
      r: 5.5,
      "stroke-width": 1.8
    }));
    spinner.appendChild(makeSvgNode("path", {
      class: "sortube-toast__spinner-arc",
      d: "M8 2.5A5.5 5.5 0 0 1 13.5 8",
      "stroke-width": 1.8,
      "stroke-linecap": "round"
    }));

    var check = makeSvgNode("svg", { class: "sortube-toast__check", viewBox: "0 0 16 16", fill: "none" });
    check.appendChild(makeSvgNode("circle", {
      class: "sortube-toast__check-ring",
      cx: 8,
      cy: 8,
      r: 6,
      "stroke-width": 1.5
    }));
    check.appendChild(makeSvgNode("path", {
      class: "sortube-toast__check-path",
      d: "M4.9 8.3L7.1 10.5L11.3 5.9",
      pathLength: 1,
      "stroke-width": 1.8,
      "stroke-linecap": "round",
      "stroke-linejoin": "round"
    }));

    icon.appendChild(spinner);
    icon.appendChild(check);

    var textWrap = document.createElement("span");
    textWrap.className = "sortube-toast__text";

    el.appendChild(icon);
    el.appendChild(textWrap);
    el._textWrap = textWrap;
    document.documentElement.appendChild(el);
    return el;
  }

  function updateToastText(el, nextText, shouldAnimate) {
    var wrap = el._textWrap;
    if (!wrap) return;
    var prevText = wrap._currentText || "";
    if (prevText === nextText) return;
    wrap._currentText = nextText;

    if (wrap._exitNode && wrap._exitNode.parentNode === wrap) {
      wrap._exitNode.parentNode.removeChild(wrap._exitNode);
      wrap._exitNode = null;
    }

    if (!shouldAnimate || !prevText || prefersReducedMotion() || typeof wrap.animate !== "function") {
      wrap.textContent = "";
      var plain = document.createElement("span");
      plain.className = "sortube-toast__glyph";
      plain.textContent = nextText;
      wrap.appendChild(plain);
      wrap._glyph = plain;
      return;
    }

    var exitGlyph = document.createElement("span");
    exitGlyph.className = "sortube-toast__glyph sortube-toast__glyph--exit";
    exitGlyph.textContent = prevText;
    wrap.appendChild(exitGlyph);
    wrap._exitNode = exitGlyph;
    var exitAnim = exitGlyph.animate(
      [
        { transform: "translateY(0%)", opacity: 1, filter: "blur(0px)" },
        { transform: "translateY(-65%)", opacity: 0, filter: "blur(2px)" }
      ],
      { duration: 170, easing: SPRING_CRIT_EASING, fill: "forwards" }
    );
    exitAnim.onfinish = function () {
      if (exitGlyph.parentNode === wrap) wrap.removeChild(exitGlyph);
      if (wrap._exitNode === exitGlyph) wrap._exitNode = null;
    };

    if (!wrap._glyph || wrap._glyph.parentNode !== wrap) {
      var glyph = document.createElement("span");
      glyph.className = "sortube-toast__glyph";
      wrap.appendChild(glyph);
      wrap._glyph = glyph;
    }
    wrap._glyph.textContent = nextText;
    wrap._glyph.animate(
      [
        { transform: "translateY(65%)", opacity: 0, filter: "blur(2px)" },
        { transform: "translateY(0%)", opacity: 1, filter: "blur(0px)" }
      ],
      { duration: 210, easing: SPRING_CRIT_EASING, fill: "both" }
    );
  }

  function removeToast(immediate) {
    clearToastTimers();
    toastState = "idle";
    var el = document.getElementById("sortube-toast");
    if (!el) return;
    if (immediate || prefersReducedMotion()) {
      el.remove();
      return;
    }
    if (el.classList) el.classList.remove("is-visible");
    toastRemoveTimer = window.setTimeout(function () {
      toastRemoveTimer = null;
      var node = document.getElementById("sortube-toast");
      if (node && toastState === "idle") node.remove();
    }, TOAST_EXIT_MS);
  }

  function scheduleToastAutoHide() {
    clearTimeout(toastHideTimer);
    toastHideTimer = window.setTimeout(function () {
      toastHideTimer = null;
      removeToast(false);
    }, TOAST_DONE_HOLD_MS);
  }

  function applyToastState(nextState) {
    var existing = document.getElementById("sortube-toast");
    if (nextState === "idle" || isPopupOpen()) {
      if (existing || toastState !== "idle") removeToast(false);
      return;
    }

    clearTimeout(toastRemoveTimer);
    toastRemoveTimer = null;

    if (nextState === "loading") {
      clearTimeout(toastDoneTimer);
      clearTimeout(toastHideTimer);
      toastDoneTimer = null;
      toastHideTimer = null;
      var el = ensureToast();
      var hadText = !!(el._textWrap && el._textWrap._currentText);
      toastState = "loading";
      toastLoadingAt = Date.now();
      el.dataset.state = "loading";
      updateToastText(el, statusTextFor("loading"), hadText);
      if (el.classList) {
        if (typeof window.requestAnimationFrame === "function") {
          window.requestAnimationFrame(function () { el.classList.add("is-visible"); });
        } else {
          el.classList.add("is-visible");
        }
      }
      return;
    }

    if (nextState === "done") {
      if (toastState === "done" && existing) return;
      if (toastState === "loading" && !prefersReducedMotion()) {
        var elapsed = Date.now() - toastLoadingAt;
        if (elapsed < TOAST_MIN_LOADING_MS) {
          clearTimeout(toastDoneTimer);
          toastDoneTimer = window.setTimeout(function () {
            toastDoneTimer = null;
            if (!isPopupOpen() && currentFeedState === "done") {
              applyToastState("done");
            }
          }, TOAST_MIN_LOADING_MS - elapsed);
          return;
        }
      }
      var doneEl = ensureToast();
      var animateSwap = toastState === "loading";
      toastState = "done";
      doneEl.dataset.state = "done";
      updateToastText(doneEl, statusTextFor("done"), animateSwap);
      if (doneEl.classList) {
        if (typeof window.requestAnimationFrame === "function") {
          window.requestAnimationFrame(function () { doneEl.classList.add("is-visible"); });
        } else {
          doneEl.classList.add("is-visible");
        }
      }
      scheduleToastAutoHide();
    }
  }

  function publishFeedStatus(state) {
    if (lastPublishedStatus === state) return;
    lastPublishedStatus = state;
    if (!globalThis.chrome || !chrome.storage || !chrome.storage.local) return;
    try {
      chrome.storage.local.set({
        feedStatus: {
          state: state,
          updatedAt: Date.now()
        }
      });
    } catch (err) {}
  }

  function setFeedStatus(state) {
    currentFeedState = state;
    publishFeedStatus(state);
    applyToastState(state);
  }

  function nudge() {
    var scroller = document.scrollingElement || document.documentElement;
    var continuation = document.querySelector("ytd-continuation-item-renderer");
    autoScrolling = true;
    if (continuation && continuation.scrollIntoView) {
      continuation.scrollIntoView({ block: "end", inline: "nearest" });
    }
    scroller.scrollTop = scroller.scrollHeight;
    window.setTimeout(function () {
      autoScrolling = false;
    }, 500);
  }

  function finishScroll() {
    if (!allowAutoScroll || userInterrupted || pumps === 0 || returnedToTop) return;
    returnedToTop = true;
    autoScrolling = true;
    window.scrollTo({ top: 0, behavior: "smooth" });
    window.setTimeout(function () {
      autoScrolling = false;
    }, 900);
  }

  function shouldPump(state, target) {
    return allowAutoScroll
      && !userInterrupted
      && !document.hidden
      && state.kept < target
      && pumps < MAX_PUMPS
      && stalls < MAX_STALLS;
  }

  function schedulePump() {
    if (pumpTimer || pumping || settled) return;
    pumpTimer = window.setTimeout(function () {
      pumpTimer = null;
      if (!settings.enabled || !isHome() || settled) return;
      var root = homeRoot();
      if (!root) return;
      var target = targetCount(root);
      var state = counts(root);
      if (!shouldPump(state, target)) {
        settled = true;
        setFeedStatus("done");
        finishScroll();
        return;
      }
      var beforeCount = state.items;
      pumps += 1;
      pumping = true;
      setFeedStatus("loading");
      nudge();
      followupTimer = window.setTimeout(function () {
        pumping = false;
        var nextRoot = homeRoot();
        var nextCount = nextRoot ? nextRoot.querySelectorAll("ytd-rich-item-renderer").length : beforeCount;
        if (nextCount <= beforeCount) stalls += 1;
        else stalls = 0;
        scan();
      }, 800);
    }, 500);
  }

  function scan() {
    if (!settings.enabled || !isHome()) {
      if (active) {
        active = false;
        clearTimers();
        pumping = false;
        clearMarks();
      }
      setFeedStatus("idle");
      return;
    }
    active = true;
    var root = homeRoot();
    if (!root) {
      if (Date.now() - pageEnteredAt < 10000) scheduleScan();
      return;
    }

    hideAds(root);
    hideShortShelves(root);
    root.querySelectorAll("ytd-rich-item-renderer").forEach(function (card) {
      if (card.closest("ytd-rich-section-renderer.sortube-hidden, ytd-reel-shelf-renderer.sortube-hidden")) return;
      classifyItem(card);
    });
    collapseSections(root);

    var state = counts(root);
    if (!state.items) {
      if (Date.now() - pageEnteredAt < 10000) scheduleScan();
      return;
    }

    var target = targetCount(root);
    if (settled) {
      setFeedStatus("done");
      return;
    }

    var waitingForFirstBadges = state.pending > 0 && pumps === 0 && Date.now() - pageEnteredAt < 1100;
    if (waitingForFirstBadges) {
      setFeedStatus("loading");
      scheduleScan();
      return;
    }

    if (shouldPump(state, target)) {
      setFeedStatus("loading");
      schedulePump();
      return;
    }

    settled = true;
    setFeedStatus("done");
    finishScroll();
  }

  function scheduleScan() {
    if (scanTimer) clearTimeout(scanTimer);
    scanTimer = window.setTimeout(function () {
      scanTimer = null;
      try {
        scan();
      } catch (err) {
        console.warn("[Sortube]", err);
      }
    }, 120);
  }

  function onUserIntent(event) {
    if (autoScrolling) return;
    if (event && event.type === "wheel" && Math.abs(event.deltaY) < 8) return;
    userInterrupted = true;
  }

  function bindUiEvents() {
    window.addEventListener("wheel", onUserIntent, { passive: true });
    window.addEventListener("touchmove", onUserIntent, { passive: true });
    window.addEventListener("keydown", function (event) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "PageDown" || event.key === "PageUp" || event.key === " " || event.key === "Home" || event.key === "End") {
        onUserIntent(event);
      }
    }, true);
    document.addEventListener("yt-navigate-finish", function () {
      resetSession();
      allowAutoScroll = true;
      setFeedStatus(settings.enabled && isHome() ? "loading" : "idle");
      scheduleScan();
    }, true);
    window.addEventListener("popstate", function () {
      resetSession();
      setFeedStatus(settings.enabled && isHome() ? "loading" : "idle");
      scheduleScan();
    });
  }

  function bindObserver() {
    if (observer) observer.disconnect();
    observer = new MutationObserver(function (mutations) {
      for (var i = 0; i < mutations.length; i += 1) {
        var target = mutations[i].target;
        if (target && target.id === "sortube-toast") continue;
        if (target && target.closest && target.closest("#sortube-toast")) continue;
        scheduleScan();
        return;
      }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  function applyStored(stored) {
    var source = stored || DEFAULTS;
    var rawMin = source.minMinutes == null ? DEFAULTS.minMinutes : source.minMinutes;
    var minEnabled = source.minEnabled !== false && source.minEnabled !== "false" && Number(rawMin) > 0;
    var maxEnabled = source.maxEnabled !== false && source.maxEnabled !== "false";
    var maxMinutes = normalizeMinutes(
      source.maxMinutes == null ? DEFAULTS.maxMinutes : source.maxMinutes,
      DEFAULTS.maxMinutes
    );
    var minMinutes = minEnabled ? normalizeMinutes(rawMin, DEFAULTS.minMinutes) : 0;
    if (minEnabled && maxEnabled && minMinutes > maxMinutes) minMinutes = maxMinutes;
    settings = {
      enabled: source.enabled !== false && source.enabled !== "false",
      minEnabled: minEnabled,
      minMinutes: minMinutes,
      maxEnabled: maxEnabled,
      maxMinutes: maxMinutes
    };
  }

  bindUiEvents();

  try {
    var storageQuery = {
      enabled: DEFAULTS.enabled,
      minEnabled: DEFAULTS.minEnabled,
      minMinutes: DEFAULTS.minMinutes,
      maxEnabled: DEFAULTS.maxEnabled,
      maxMinutes: DEFAULTS.maxMinutes,
      popupActiveUntil: 0
    };
    chrome.storage.local.get(storageQuery, function (stored) {
      var source = stored || DEFAULTS;
      popupActiveUntil = Number(source.popupActiveUntil) || 0;
      applyStored(source);
      allowAutoScroll = (window.scrollY || 0) < 160;
      bindObserver();
      if (settings.enabled && isHome()) setFeedStatus("loading");
      else setFeedStatus("idle");
      scheduleScan();
    });
    chrome.storage.onChanged.addListener(function (changes, area) {
      if (area !== "local") return;
      if (Object.prototype.hasOwnProperty.call(changes, "popupActiveUntil")) {
        popupActiveUntil = Number(changes.popupActiveUntil.newValue) || 0;
        if (isPopupOpen()) {
          removeToast(false);
        } else if (currentFeedState === "loading") {
          applyToastState("loading");
        }
      }
      var nextMaxEnabled = Object.prototype.hasOwnProperty.call(changes, "maxEnabled")
        ? changes.maxEnabled.newValue !== false && changes.maxEnabled.newValue !== "false"
        : settings.maxEnabled;
      var nextMinEnabled = Object.prototype.hasOwnProperty.call(changes, "minEnabled")
        ? changes.minEnabled.newValue !== false && changes.minEnabled.newValue !== "false"
        : settings.minEnabled;
      var nextMaxMinutes = Object.prototype.hasOwnProperty.call(changes, "maxMinutes")
        ? normalizeMinutes(changes.maxMinutes.newValue, DEFAULTS.maxMinutes)
        : settings.maxMinutes;
      var nextMinMinutes = Object.prototype.hasOwnProperty.call(changes, "minMinutes")
        ? (Number(changes.minMinutes.newValue) <= 0 ? 0 : normalizeMinutes(changes.minMinutes.newValue, DEFAULTS.minMinutes))
        : settings.minMinutes;
      if (nextMinMinutes <= 0) nextMinEnabled = false;
      if (nextMinEnabled && nextMaxEnabled && nextMinMinutes > nextMaxMinutes) nextMinMinutes = nextMaxMinutes;
      var next = {
        enabled: Object.prototype.hasOwnProperty.call(changes, "enabled")
          ? changes.enabled.newValue !== false
          : settings.enabled,
        minEnabled: nextMinEnabled,
        minMinutes: nextMinMinutes,
        maxEnabled: nextMaxEnabled,
        maxMinutes: nextMaxMinutes
      };
      if (
        next.enabled === settings.enabled
        && next.minEnabled === settings.minEnabled
        && next.minMinutes === settings.minMinutes
        && next.maxEnabled === settings.maxEnabled
        && next.maxMinutes === settings.maxMinutes
      ) return;
      settings = next;
      resetSession();
      allowAutoScroll = true;
      if (!settings.enabled || !isHome()) {
        active = false;
        setFeedStatus("idle");
      } else {
        setFeedStatus("loading");
        scheduleScan();
      }
    });
  } catch (err) {
    bindObserver();
    if (settings.enabled && isHome()) setFeedStatus("loading");
    scheduleScan();
  }
})();
