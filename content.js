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

  function rangeLabel() {
    return D.formatRangeLabel(settings.minEnabled, settings.minMinutes, settings.maxMinutes, settings.maxEnabled, activeLocale);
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

  function chip() {
    var el = document.getElementById("sortube-status");
    if (!el) {
      el = document.createElement("div");
      el.id = "sortube-status";
      el.setAttribute("role", "status");
      el.setAttribute("aria-live", "polite");
      document.documentElement.appendChild(el);
    }
    return el;
  }

  function removeChip() {
    var el = document.getElementById("sortube-status");
    if (el) el.remove();
  }

  function updateChip(state, kept) {
    var el = chip();
    var matchedText = I18n ? I18n.t("chipMatched", { count: kept }, activeLocale) : ("matched " + kept);
    var statusKey = state === "loading" ? "chipLoading" : (state === "short" ? "chipShort" : "chipDone");
    var statusText = I18n
      ? I18n.t(statusKey, null, activeLocale)
      : (state === "loading" ? "loading feed" : (state === "short" ? "no more matches" : "screen filled"));
    var label = "Sortube · " + rangeLabel() + " · " + matchedText + " · " + statusText;
    if (el.textContent !== label) el.textContent = label;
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
        updateChip(state.kept >= target ? "done" : "short", state.kept);
        finishScroll();
        return;
      }
      var beforeCount = state.items;
      pumps += 1;
      pumping = true;
      updateChip("loading", state.kept);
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
        removeChip();
      }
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
      updateChip(state.kept >= target ? "done" : "short", state.kept);
      return;
    }

    var waitingForFirstBadges = state.pending > 0 && pumps === 0 && Date.now() - pageEnteredAt < 1100;
    if (waitingForFirstBadges) {
      updateChip("loading", state.kept);
      scheduleScan();
      return;
    }

    if (shouldPump(state, target)) {
      updateChip("loading", state.kept);
      schedulePump();
      return;
    }

    settled = true;
    updateChip(state.kept >= target ? "done" : "short", state.kept);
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
      scheduleScan();
    }, true);
    window.addEventListener("popstate", function () {
      resetSession();
      scheduleScan();
    });
  }

  function bindObserver() {
    if (observer) observer.disconnect();
    observer = new MutationObserver(function (mutations) {
      for (var i = 0; i < mutations.length; i += 1) {
        var target = mutations[i].target;
        if (target && target.id === "sortube-status") continue;
        if (target && target.closest && target.closest("#sortube-status")) continue;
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
    chrome.storage.local.get(DEFAULTS, function (stored) {
      applyStored(stored || DEFAULTS);
      allowAutoScroll = (window.scrollY || 0) < 160;
      bindObserver();
      scheduleScan();
    });
    chrome.storage.onChanged.addListener(function (changes, area) {
      if (area !== "local") return;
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
        removeChip();
      } else scheduleScan();
    });
  } catch (err) {
    bindObserver();
    scheduleScan();
  }
})();
