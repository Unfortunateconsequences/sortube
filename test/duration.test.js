const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

require("../i18n.js");
require("../duration.js");
const I18n = globalThis.SortubeI18n;
const D = globalThis.SortubeDuration;

test("SLIDER_STOPS is strictly increasing from 0 to 600 with piecewise steps", () => {
  const stops = D.SLIDER_STOPS;
  assert.equal(stops[0], 0);
  assert.equal(stops[1], 5);
  assert.equal(stops[stops.length - 1], 600);
  for (let i = 1; i < stops.length; i += 1) {
    assert.ok(stops[i] > stops[i - 1], `stop[${i}] (${stops[i]}) > stop[${i - 1}] (${stops[i - 1]})`);
  }
  assert.equal(stops[12], 60);
  assert.equal(stops[24], 180);
  assert.equal(stops[30], 360);
});

test("minutesToSliderIndex and sliderIndexToMinutes round-trip cleanly", () => {
  D.SLIDER_STOPS.forEach((minutes, index) => {
    assert.equal(D.minutesToSliderIndex(minutes), index);
    assert.equal(D.sliderIndexToMinutes(index), minutes);
  });
  assert.equal(D.sliderIndexToMinutes(D.minutesToSliderIndex(75)), 70);
  assert.equal(D.minutesToSliderIndex(-10), 0);
  assert.equal(D.minutesToSliderIndex(999), D.SLIDER_STOPS.length - 1);
  assert.equal(D.sliderIndexToPercent(0), 0);
  assert.equal(D.sliderIndexToPercent(D.SLIDER_STOPS.length - 1), 100);
});

test("normalizeMinutes clamps and rounds to 5-minute increments", () => {
  assert.equal(D.normalizeMinutes(62, 60), 60);
  assert.equal(D.normalizeMinutes(63, 60), 65);
  assert.equal(D.normalizeMinutes(1, 60), 5);
  assert.equal(D.normalizeMinutes(900, 60), 600);
  assert.equal(D.normalizeMinutes("bad", 60), 60);
});

test("detectLocale resolves regional variants, system priority and English fallback", () => {
  assert.equal(I18n.detectLocale(["ru-RU", "en-US"]), "ru");
  assert.equal(I18n.detectLocale(["de-AT"]), "de");
  assert.equal(I18n.detectLocale(["pt-PT"]), "pt_BR");
  assert.equal(I18n.detectLocale(["zh-Hans-CN"]), "zh_CN");
  assert.equal(I18n.detectLocale(["zh-Hant-TW"]), "zh_TW");
  assert.equal(I18n.detectLocale(["zh-HK"]), "zh_TW");
  assert.equal(I18n.detectLocale(["xx-UNKNOWN", "uk-UA"]), "uk");
  assert.equal(I18n.detectLocale(["xx-UNKNOWN"]), "en");
  assert.equal(I18n.detectLocale([]), "en");

  // Verify navigator.languages takes priority over chrome.i18n.getUILanguage
  const sandbox = {
    navigator: { languages: ["ja-JP"], language: "ja-JP" },
    chrome: { i18n: { getUILanguage: () => "en-US" } }
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "i18n.js"), "utf8"), sandbox);
  assert.equal(sandbox.SortubeI18n.detectLocale(), "ja");
});

test("all 16 locales are complete and synchronized with _locales/*/messages.json and manifest.json", () => {
  const baseKeys = Object.keys(I18n.LOCALES.en);
  assert.equal(I18n.SUPPORTED_LOCALES.length, 16);

  I18n.SUPPORTED_LOCALES.forEach((loc) => {
    const pack = I18n.LOCALES[loc];
    baseKeys.forEach((key) => {
      assert.equal(typeof pack[key], "string", `${loc}.${key} must be a string`);
      if (!key.endsWith("Prefix") && !key.endsWith("Suffix") && key !== "unitJoin" && key !== "compoundJoin") {
        assert.ok(pack[key].length > 0, `${loc}.${key} must not be empty`);
      }
    });

    const msgPath = path.join(__dirname, "..", "_locales", loc, "messages.json");
    assert.ok(fs.existsSync(msgPath), `missing ${msgPath}`);
    const parsed = JSON.parse(fs.readFileSync(msgPath, "utf8"));
    assert.equal(parsed.extName.message, pack.extName);
    assert.equal(parsed.extDescription.message, pack.extDescription);
  });

  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "manifest.json"), "utf8"));
  assert.equal(manifest.default_locale, "en");
  assert.equal(manifest.name, "__MSG_extName__");
  assert.equal(manifest.description, "__MSG_extDescription__");
  assert.deepEqual(manifest.content_scripts[0].js, ["i18n.js", "duration.js", "content.js"]);
});

test("formatThreshold, formatRangeLabel and formatRangeParts format multiple locales cleanly", () => {
  // Russian
  assert.equal(D.formatThreshold(20, "ru"), "20 мин");
  assert.equal(D.formatThreshold(60, "ru"), "1 ч");
  assert.equal(D.formatThreshold(90, "ru"), "1 ч 30 мин");
  assert.equal(D.formatThreshold(180, "ru"), "3 ч");
  assert.equal(D.formatRangeLabel(false, 0, 25, true, "ru"), "до 25 мин");
  assert.equal(D.formatRangeLabel(false, 60, 180, true, "ru"), "до 3 ч");
  assert.equal(D.formatRangeLabel(true, 20, 60, true, "ru"), "20–60 мин");
  assert.equal(D.formatRangeLabel(true, 60, 180, true, "ru"), "1–3 ч");
  assert.equal(D.formatRangeLabel(true, 60, 600, false, "ru"), "от 1 ч");
  assert.equal(D.formatRangeLabel(false, 0, 600, false, "ru"), "все видео");
  assert.equal(D.formatRangeLabel(true, 60, 60, true, "ru"), "ровно 1 ч");
  assert.equal(D.formatRangeLabel(true, 80, 180, true, "ru"), "1 ч 20 мин – 3 ч");

  // English & fallback
  assert.equal(D.formatRangeLabel(false, 0, 20, true, "en"), "up to 20 min");
  assert.equal(D.formatRangeLabel(false, 0, 20, true, "xx-INVALID"), "up to 20 min");
  assert.equal(D.formatRangeLabel(true, 60, 180, true, "en"), "1–3 h");
  assert.equal(D.formatRangeLabel(true, 60, 600, false, "en"), "from 1 h");
  assert.equal(D.formatRangeLabel(false, 0, 600, false, "en"), "all videos");

  // German, Japanese, Korean, Simplified Chinese
  assert.equal(D.formatRangeLabel(false, 0, 20, true, "de"), "bis 20 Min.");
  assert.equal(D.formatRangeLabel(false, 0, 20, true, "ja"), "20分以下");
  assert.equal(D.formatRangeLabel(true, 60, 600, false, "ja"), "1時間以上");
  assert.equal(D.formatRangeLabel(true, 80, 180, true, "ko"), "1시간 20분 – 3시간");
  assert.equal(D.formatRangeLabel(false, 0, 20, true, "zh_CN"), "20分钟以下");

  // Structured tokens reconstruct label cleanly
  I18n.SUPPORTED_LOCALES.forEach((loc) => {
    const parts = D.formatRangeParts(true, 80, 180, true, loc);
    assert.equal(parts.tokens.map((t) => t.text).join(""), parts.label);
    assert.ok(parts.tokens.some((t) => t.type === "num"));
  });
});

test("parseClock and parseSpokenDuration handle multilingual spoken durations and live badges", () => {
  assert.equal(D.parseClock("1:05:10"), 3910);
  assert.equal(D.parseClock("1:05"), 65);
  assert.equal(D.parseClock("1:99"), null);
  assert.equal(D.parseSpokenDuration("Длинный ролик, 1 час 2 минуты"), 3720);
  assert.equal(D.parseSpokenDuration("Stream 45 minutes 10 seconds"), 2710);
  assert.equal(D.parseSpokenDuration("Dokumentation, 1 Stunde 15 Minuten"), 4500);
  assert.equal(D.parseSpokenDuration("Charla 2 horas 5 minutos"), 7500);
  assert.equal(D.parseSpokenDuration("解説動画 1時間30分"), 5400);
  assert.equal(D.parseSpokenDuration("강의 45분 10초"), 2710);

  // Live detection in Japanese / Spanish text node mock
  const liveCard = {
    nodeType: 1,
    tagName: "YTD-RICH-ITEM-RENDERER",
    getAttribute: () => null,
    childNodes: [
      { nodeType: 3, nodeValue: "En vivo" }
    ]
  };
  assert.equal(D.readCard(liveCard).live, true);
});

test("all extension JS files parse cleanly without syntax errors", () => {
  ["i18n.js", "duration.js", "popup.js", "content.js"].forEach((file) => {
    const code = fs.readFileSync(path.join(__dirname, "..", file), "utf8");
    assert.doesNotThrow(() => new vm.Script(code, { filename: file }));
  });
});

function runPopupSandbox(navigatorMock, options = {}) {
  function makeElement(id, extra = {}) {
    const listeners = {};
    const classSet = new Set();
    const attrs = {};
    let ownText = "";
    const el = {
      id,
      className: "",
      value: extra.value ?? "",
      checked: extra.checked ?? false,
      disabled: false,
      hidden: false,
      max: "",
      dataset: extra.dataset || {},
      style: {},
      children: [],
      parentNode: null,
      get textContent() {
        if (this.children.length === 0) return ownText;
        return this.children.map((c) => c.textContent).join("");
      },
      set textContent(v) {
        ownText = String(v ?? "");
        this.children = [];
      },
      classList: {
        add(name) { classSet.add(name); },
        remove(name) { classSet.delete(name); },
        toggle(name, force) {
          if (force === undefined) {
            if (classSet.has(name)) classSet.delete(name);
            else classSet.add(name);
          } else if (force) classSet.add(name);
          else classSet.delete(name);
        },
        contains(name) { return classSet.has(name); }
      },
      setAttribute(k, v) { attrs[k] = String(v); },
      getAttribute(k) { return attrs[k]; },
      appendChild(child) {
        child.parentNode = this;
        this.children.push(child);
        return child;
      },
      removeChild(child) {
        this.children = this.children.filter((c) => c !== child);
        child.parentNode = null;
      },
      getBoundingClientRect() { return { left: 0, width: 300 }; },
      addEventListener(type, fn) {
        listeners[type] = listeners[type] || [];
        listeners[type].push(fn);
      },
      dispatch(type, event = {}) {
        (listeners[type] || []).forEach((fn) => fn(event));
      }
    };
    return el;
  }

  const elements = {
    controls: makeElement("controls"),
    "status-slot": makeElement("status-slot", { dataset: { state: "idle" } }),
    "status-pill": makeElement("status-pill"),
    "status-text": makeElement("status-text"),
    enabled: makeElement("enabled", { checked: true }),
    "min-minutes": makeElement("min-minutes", { value: "12", dataset: { i18nAttr: "aria-label:minDurationAria" } }),
    "max-minutes": makeElement("max-minutes", { value: "24", dataset: { i18nAttr: "aria-label:maxDurationAria" } }),
    "range-summary": makeElement("range-summary"),
    "dual-range": makeElement("dual-range"),
    "range-fill": makeElement("range-fill"),
    "min-thumb": makeElement("min-thumb"),
    "max-thumb": makeElement("max-thumb"),
    "range-ticks": makeElement("range-ticks"),
    caption: makeElement("caption", { dataset: { i18n: "durationCaption" } }),
    toggleLabel: makeElement("toggleLabel", { dataset: { i18nAttr: "title:toggleTitle" } }),
    presetsSection: makeElement("presetsSection", { dataset: { i18nAttr: "aria-label:presetsAria" } })
  };

  const presetButtons = [
    makeElement("p1", { dataset: { min: "0", max: "20", maxEnabled: "true", i18n: "presetUnder20" } }),
    makeElement("p2", { dataset: { min: "20", max: "60", maxEnabled: "true", i18n: "preset20to60" } }),
    makeElement("p3", { dataset: { min: "60", max: "180", maxEnabled: "true", i18n: "preset1to3h" } }),
    makeElement("p4", { dataset: { min: "60", max: "600", maxEnabled: "false", i18n: "presetOver1h" } })
  ];

  const allNodes = [...Object.values(elements), ...presetButtons];
  const windowListeners = {};
  const documentEl = {
    lang: "en",
    title: "",
    documentElement: { lang: "en" },
    getElementById(id) { return elements[id]; },
    querySelectorAll(selector) {
      if (selector === ".presets button") return presetButtons;
      if (selector === "[data-i18n]") return allNodes.filter((n) => n.dataset && n.dataset.i18n);
      if (selector === "[data-i18n-attr]") return allNodes.filter((n) => n.dataset && n.dataset.i18nAttr);
      return [];
    },
    createElement() { return makeElement("span"); }
  };

  const storageData = options.initialStorage ? { ...options.initialStorage } : null;
  const storageListeners = [];
  const chromeMock = storageData ? {
    storage: {
      local: {
        get(defaults, cb) {
          const result = {};
          Object.keys(defaults).forEach((k) => {
            result[k] = Object.prototype.hasOwnProperty.call(storageData, k) ? storageData[k] : defaults[k];
          });
          cb(result);
        },
        set(items) {
          Object.assign(storageData, items);
        }
      },
      onChanged: {
        addListener(fn) { storageListeners.push(fn); }
      }
    }
  } : undefined;

  const sandbox = {
    navigator: navigatorMock,
    document: documentEl,
    window: {
      addEventListener(type, fn) {
        windowListeners[type] = fn;
      },
      matchMedia: options.reducedMotion ? () => ({ matches: true }) : undefined
    },
    setTimeout,
    clearTimeout,
    setInterval: options.useIntervals ? setInterval : undefined,
    clearInterval: options.useIntervals ? clearInterval : undefined,
    chrome: chromeMock
  };
  sandbox.globalThis = sandbox;

  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "i18n.js"), "utf8"), sandbox, { filename: "i18n.js" });
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "duration.js"), "utf8"), sandbox, { filename: "duration.js" });
  const popupCode = fs.readFileSync(path.join(__dirname, "..", "popup.js"), "utf8");
  vm.runInNewContext(popupCode, sandbox, { filename: "popup.js" });

  function emitStorageChange(changes) {
    storageListeners.forEach((fn) => fn(changes, "local"));
  }

  return { elements, presetButtons, documentEl, windowListeners, sandbox, storageData, emitStorageChange };
}

test("popup.js initializes with Russian system locale, handles dual-range interactions and spring physics", () => {
  const { elements, presetButtons, documentEl, windowListeners, sandbox } = runPopupSandbox({
    languages: ["ru-RU", "en-US"],
    language: "ru-RU"
  });

  assert.equal(documentEl.documentElement.lang, "ru");
  assert.equal(elements.caption.textContent, "Длительность видео");
  assert.equal(presetButtons[0].textContent, "до 20 мин");
  assert.equal(elements["min-minutes"].getAttribute("aria-label"), "Минимальная длительность");
  assert.equal(elements["range-summary"].textContent, "1–3 ч");
  assert.equal(elements["range-summary"].getAttribute("aria-label"), "1–3 ч");
  assert.equal(elements["range-ticks"].children.length, 4);
  assert.equal(elements["range-ticks"].children[0].textContent, "0");
  assert.equal(elements["range-ticks"].children[3].textContent, "10 ч+");
  assert.equal(presetButtons[2].getAttribute("aria-pressed"), "true");

  // Click preset "до 20 мин"
  presetButtons[0].dispatch("click");
  assert.equal(elements["min-minutes"].value, "0");
  assert.equal(elements["max-minutes"].value, String(D.minutesToSliderIndex(20)));
  assert.equal(elements["range-summary"].textContent, "до 20 мин");
  assert.equal(elements["range-fill"].style.left, "0.000%");
  assert.equal(presetButtons[0].getAttribute("aria-pressed"), "true");

  // Click preset "от 1 ч"
  presetButtons[3].dispatch("click");
  assert.equal(elements["min-minutes"].value, String(D.minutesToSliderIndex(60)));
  assert.equal(elements["max-minutes"].value, String(D.SLIDER_STOPS.length - 1));
  assert.equal(elements["range-summary"].textContent, "от 1 ч");
  assert.equal(presetButtons[3].getAttribute("aria-pressed"), "true");

  // Click preset "20–60 мин"
  presetButtons[1].dispatch("click");
  assert.equal(elements["range-summary"].textContent, "20–60 мин");
  assert.equal(presetButtons[1].getAttribute("aria-pressed"), "true");

  // Pointer drag on dual-range
  elements["dual-range"].dispatch("pointerdown", { button: 0, clientX: 0, pointerId: 1 });
  assert.equal(elements["min-thumb"].classList.contains("is-dragging"), true);
  assert.equal(elements["min-minutes"].value, "0");
  assert.equal(elements["range-summary"].textContent, "до 1 ч");
  windowListeners.pointerup();
  assert.equal(elements["min-thumb"].classList.contains("is-dragging"), false);

  // Toggle enabled -> controls gets is-paused
  elements.enabled.checked = false;
  elements.enabled.dispatch("change");
  assert.equal(elements.controls.classList.contains("is-paused"), true);
  assert.equal(elements["range-summary"].textContent, "до 1 ч");

  // Critically damped spring physics
  const spring = { value: 0, velocity: 0, target: 50 };
  for (let i = 0; i < 6; i += 1) {
    sandbox.__SortubeSpring.stepCriticallyDampedSpring(spring, 1 / 60);
  }
  assert.ok(spring.value > 0 && spring.value < 50);
  assert.ok(spring.velocity > 0);
  const xBefore = spring.value;
  const vBefore = spring.velocity;
  spring.target = 10;
  sandbox.__SortubeSpring.stepCriticallyDampedSpring(spring, 0.0005);
  assert.ok(Math.abs(spring.value - xBefore) < 0.5);
  assert.ok(spring.velocity > 0 && Math.abs(spring.velocity - vBefore) < vBefore * 0.25);
  const springFull = { value: 0, velocity: 0, target: 100 };
  for (let t = 0; t < 11; t += 1) {
    sandbox.__SortubeSpring.stepCriticallyDampedSpring(springFull, 1 / 60);
  }
  assert.ok(Math.abs(springFull.value - 100) < 1.2, `expected near 100 after ~183ms, got ${springFull.value}`);
});

test("popup.js auto-detects non-Russian system locales (German and Japanese)", () => {
  const deRun = runPopupSandbox({ languages: ["de-DE"], language: "de-DE" });
  assert.equal(deRun.documentEl.documentElement.lang, "de");
  assert.equal(deRun.elements.caption.textContent, "Videolänge");
  assert.equal(deRun.presetButtons[0].textContent, "< 20 Min.");
  assert.equal(deRun.elements["range-summary"].textContent, "1–3 Std.");
  assert.equal(deRun.elements["range-ticks"].children[3].textContent, "10 Std.+");

  const jaRun = runPopupSandbox({ languages: ["ja"], language: "ja" });
  assert.equal(jaRun.documentEl.documentElement.lang, "ja");
  assert.equal(jaRun.elements.caption.textContent, "動画の長さ");
  assert.equal(jaRun.elements["range-summary"].textContent, "1–3時間");
  jaRun.presetButtons[0].dispatch("click");
  assert.equal(jaRun.elements["range-summary"].textContent, "20分以下");
});

test("popup.js renders localized status indicator, tracks feedStatus changes and manages heartbeat", () => {
  const { elements, windowListeners, storageData, emitStorageChange } = runPopupSandbox(
    { languages: ["ru-RU"], language: "ru-RU" },
    {
      reducedMotion: true,
      initialStorage: {
        enabled: true,
        feedStatus: { state: "loading", updatedAt: Date.now() }
      }
    }
  );

  assert.ok(storageData.popupActiveUntil > Date.now());
  assert.equal(elements["status-slot"].dataset.state, "loading");
  assert.equal(elements["status-text"].textContent, "Подбираем видео");

  emitStorageChange({
    feedStatus: { newValue: { state: "done", updatedAt: Date.now() } }
  });
  assert.equal(elements["status-slot"].dataset.state, "done");
  assert.equal(elements["status-text"].textContent, "Подбор завершён");

  // Pausing filter collapses status indicator
  elements.enabled.checked = false;
  elements.enabled.dispatch("change");
  assert.equal(elements["status-slot"].dataset.state, "idle");

  // Closing popup clears heartbeat immediately
  windowListeners.pagehide();
  assert.equal(storageData.popupActiveUntil, 0);
});

test("content.js removes central overlay, publishes feedStatus and shows corner toast only when popup is closed", () => {
  const createdById = {};
  function makeMockNode(tag = "div") {
    const classSet = new Set();
    const attrs = {};
    let ownText = "";
    const node = {
      tagName: String(tag).toUpperCase(),
      id: "",
      dataset: {},
      children: [],
      parentNode: null,
      get textContent() {
        if (this.children.length === 0) return ownText;
        return this.children.map((c) => c.textContent).join("");
      },
      set textContent(v) {
        ownText = String(v ?? "");
        this.children = [];
      },
      classList: {
        add(n) { classSet.add(n); },
        remove(n) { classSet.delete(n); },
        toggle(n, f) { if (f) classSet.add(n); else classSet.delete(n); },
        contains(n) { return classSet.has(n); }
      },
      setAttribute(k, v) { attrs[k] = String(v); },
      getAttribute(k) { return attrs[k]; },
      appendChild(child) {
        child.parentNode = this;
        this.children.push(child);
        if (child.id) createdById[child.id] = child;
        return child;
      },
      removeChild(child) {
        this.children = this.children.filter((c) => c !== child);
        child.parentNode = null;
      },
      remove() {
        if (this.id && createdById[this.id] === this) delete createdById[this.id];
      }
    };
    return node;
  }

  const cardEl = {
    dataset: {},
    classList: { toggle() {}, remove() {} },
    style: { setProperty() {}, removeProperty() {} },
    querySelector: () => null,
    closest: () => null,
    nodeType: 1,
    tagName: "YTD-RICH-ITEM-RENDERER",
    getAttribute: () => null,
    childNodes: [
      {
        nodeType: 1,
        tagName: "A",
        getAttribute: (k) => (k === "href" ? "/watch?v=testvid0001" : null),
        childNodes: [{ nodeType: 3, nodeValue: "1:30:00" }]
      }
    ]
  };
  const homeRootEl = {
    querySelector: () => null,
    querySelectorAll(sel) {
      if (sel === "ytd-rich-item-renderer") return [cardEl];
      return [];
    }
  };
  const storageData = { popupActiveUntil: 0 };
  const storageListeners = [];
  const docRoot = makeMockNode("html");

  const sandbox = {
    navigator: { languages: ["es-ES"], language: "es-ES" },
    location: { pathname: "/" },
    innerWidth: 1280,
    innerHeight: 800,
    scrollY: 0,
    MutationObserver: class { observe() {} disconnect() {} },
    document: {
      hidden: false,
      documentElement: docRoot,
      getElementById(id) { return createdById[id] || null; },
      createElement(tag) { return makeMockNode(tag); },
      createElementNS(_ns, tag) { return makeMockNode(tag); },
      querySelector(sel) {
        if (sel === "ytd-browse") return { getAttribute: () => "home" };
        if (sel === "ytd-two-column-browse-results-renderer") return homeRootEl;
        return null;
      },
      querySelectorAll() { return []; },
      addEventListener() {}
    },
    window: {
      scrollY: 0,
      innerWidth: 1280,
      innerHeight: 800,
      addEventListener() {},
      setTimeout(fn, ms) { return setTimeout(fn, ms); },
      scrollTo() {},
      matchMedia: () => ({ matches: true })
    },
    chrome: {
      storage: {
        local: {
          get(defaults, cb) {
            cb({ ...defaults, ...storageData });
          },
          set(items) {
            Object.assign(storageData, items);
          }
        },
        onChanged: {
          addListener(fn) { storageListeners.push(fn); }
        }
      }
    },
    setTimeout,
    clearTimeout
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "i18n.js"), "utf8"), sandbox, { filename: "i18n.js" });
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "duration.js"), "utf8"), sandbox, { filename: "duration.js" });
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "content.js"), "utf8"), sandbox, { filename: "content.js" });

  return new Promise((resolve) => {
    setTimeout(() => {
      assert.equal(createdById["sortube-status"], undefined);
      assert.ok(createdById["sortube-toast"]);
      assert.equal(createdById["sortube-toast"].dataset.state, "loading");
      assert.equal(createdById["sortube-toast"].textContent, "Buscando videos");
      assert.equal(storageData.feedStatus.state, "loading");

      // Opening popup immediately suppresses the page toast
      const future = Date.now() + 4000;
      storageData.popupActiveUntil = future;
      storageListeners.forEach((fn) => fn({ popupActiveUntil: { newValue: future } }, "local"));
      assert.equal(createdById["sortube-toast"], undefined);

      // Closing popup while loading restores the toast without matched count
      storageData.popupActiveUntil = 0;
      storageListeners.forEach((fn) => fn({ popupActiveUntil: { newValue: 0 } }, "local"));
      assert.ok(createdById["sortube-toast"]);
      assert.equal(createdById["sortube-toast"].textContent, "Buscando videos");

      // Re-enabling with enough matched cards transitions toast to done ("Selección completada")
      const cards = Array.from({ length: 12 }, (_, idx) => ({
        ...cardEl,
        dataset: {},
        childNodes: [
          {
            nodeType: 1,
            tagName: "A",
            getAttribute: (k) => (k === "href" ? `/watch?v=testvid00${idx}` : null),
            childNodes: [{ nodeType: 3, nodeValue: "1:30:00" }]
          }
        ]
      }));
      homeRootEl.querySelectorAll = (sel) => (sel === "ytd-rich-item-renderer" ? cards : []);
      storageListeners.forEach((fn) => fn({ maxMinutes: { newValue: 185 } }, "local"));
      setTimeout(() => {
        assert.equal(storageData.feedStatus.state, "done");
        assert.ok(createdById["sortube-toast"]);
        assert.equal(createdById["sortube-toast"].dataset.state, "done");
        assert.equal(createdById["sortube-toast"].textContent, "Selección completada");

        // Clean up timers by disabling filter
        storageListeners.forEach((fn) => fn({ enabled: { newValue: false } }, "local"));
        assert.equal(storageData.feedStatus.state, "idle");
        assert.equal(createdById["sortube-toast"], undefined);
        resolve();
      }, 160);
    }, 180);
  });
});
