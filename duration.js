(function initSortubeDuration(root) {
  var HOUR_WORD =
    "hours|hour|часов|часа|час|ч|horas|hora|heures|heure|stunden|stunde|std|ore|ora|" +
    "годин|години|година|год|godziny|godzin|godzina|godz|saat|時間|시간|小时|小時|घंटे|घंटा|jam";
  var MINUTE_WORD =
    "minutes|minute|mins|min|минуты|минута|минут|мин|minutos|minuto|minuten|minuti|" +
    "хвилин|хвилини|хвилина|хв|minuty|minut|minuta|dakika|dk|分|분|分钟|分鐘|मिनट|menit|mnt";
  var SECOND_WORD =
    "seconds|second|secs|sec|секунды|секунда|секунд|сек|segundos|segundo|secondes|seconde|" +
    "sekunden|sekunde|sek|secondi|secondo|секунд|секунди|секунда|sekund|sekundy|sekunda|saniye|秒|초|सेकंड|detik";

  var LIVE_EXACT = {
    "live": true,
    "эфир": true,
    "en vivo": true,
    "en directo": true,
    "ao vivo": true,
    "en direct": true,
    "dal vivo": true,
    "наживо": true,
    "na żywo": true,
    "canlı": true,
    "ライブ": true,
    "실시간": true,
    "直播": true,
    "लाइव": true
  };

  var LIVE_SUBSTRINGS = [
    "прямой эфир",
    "прямий ефір",
    "正在直播"
  ];

  var UPCOMING_SUBSTRINGS = [
    "premiere",
    "upcoming",
    "премьера",
    "прем'єра",
    "premiera",
    "estreno",
    "estreia",
    "première",
    "anteprima",
    "prömiyer",
    "プレミア",
    "公開予定",
    "최초 공개",
    "首播",
    "即将上映",
    "即將上映",
    "प्रीमियर",
    "tayang perdana"
  ];

  var FALLBACK_PACK = {
    unitMin: "min",
    unitHour: "h",
    unitJoin: " ",
    compoundJoin: " ",
    rangeAll: "all videos",
    rangeUpToPrefix: "up to ",
    rangeUpToSuffix: "",
    rangeFromPrefix: "from ",
    rangeFromSuffix: "",
    rangeExactPrefix: "exact ",
    rangeExactSuffix: "",
    rangeSep: " – ",
    compactRangeSep: "–"
  };

  function unit(words) {
    return "(\\d+)\\s*(?:" + words + ")(?!\\p{L})";
  }

  var SPOKEN_RE = new RegExp(
    unit(HOUR_WORD) + "(?:\\s*" + unit(MINUTE_WORD) + ")?(?:\\s*" + unit(SECOND_WORD) + ")?" +
      "|" + unit(MINUTE_WORD) + "(?:\\s*" + unit(SECOND_WORD) + ")?" +
      "|" + unit(SECOND_WORD),
    "giu"
  );

  function parseClock(text) {
    var compact = String(text || "").replace(/[\s\u200b\u200e\u200f\ufeff]/g, "");
    var hours = compact.match(/^(\d{1,2}):(\d{2}):(\d{2})$/);
    if (hours) {
      var h = Number(hours[1]);
      var m = Number(hours[2]);
      var s = Number(hours[3]);
      if (m > 59 || s > 59) return null;
      return h * 3600 + m * 60 + s;
    }
    var minutes = compact.match(/^(\d{1,3}):(\d{2})$/);
    if (minutes) {
      var mm = Number(minutes[1]);
      var ss = Number(minutes[2]);
      if (ss > 59) return null;
      return mm * 60 + ss;
    }
    return null;
  }

  function amount(phrase, words) {
    var match = phrase.match(new RegExp("(\\d+)\\s*(?:" + words + ")(?!\\p{L})", "iu"));
    return match ? Number(match[1]) : 0;
  }

  function parseSpokenDuration(text) {
    if (!text) return null;
    var source = String(text).toLowerCase().replace(/,/g, " ");
    var last = "";
    var match;
    SPOKEN_RE.lastIndex = 0;
    while ((match = SPOKEN_RE.exec(source))) {
      last = match[0];
      if (match.index === SPOKEN_RE.lastIndex) SPOKEN_RE.lastIndex += 1;
    }
    if (!last) return null;
    return amount(last, HOUR_WORD) * 3600 + amount(last, MINUTE_WORD) * 60 + amount(last, SECOND_WORD);
  }

  function hasAnySubstring(text, needles) {
    for (var i = 0; i < needles.length; i += 1) {
      if (text.indexOf(needles[i]) !== -1) return true;
    }
    return false;
  }

  function clockWeight(node) {
    var weight = 1;
    var current = node;
    for (var i = 0; current && i < 8; i += 1) {
      var tag = current.tagName || "";
      var className = typeof current.className === "string" ? current.className : "";
      var overlay = current.getAttribute && current.getAttribute("overlay-style");
      if (tag === "YTD-THUMBNAIL-OVERLAY-TIME-STATUS-RENDERER" || overlay) weight = Math.max(weight, 3);
      if (/badge|overlay|time-status|thumbnail/i.test(tag + " " + className)) weight = Math.max(weight, 2);
      current = current.parentElement || (current.parentNode && current.parentNode.host) || null;
    }
    return weight;
  }

  function readCard(card) {
    var best = null;
    var order = 0;
    var shorts = false;
    var live = false;
    var upcoming = false;
    var videoId = null;
    var seen = 0;
    var stack = [card];

    while (stack.length) {
      var current = stack.pop();
      if (!current) continue;
      if (++seen > 2500) break;

      if (current.nodeType === 3) {
        var raw = current.nodeValue || "";
        var bare = raw.replace(/\s+/g, " ").trim().toLowerCase();
        if (bare.length > 0 && bare.length <= 28) {
          if (LIVE_EXACT[bare] || hasAnySubstring(bare, LIVE_SUBSTRINGS)) live = true;
          if (hasAnySubstring(bare, UPCOMING_SUBSTRINGS)) upcoming = true;
        }
        var seconds = parseClock(raw);
        if (seconds != null) {
          var weight = clockWeight(current.parentNode);
          order += 1;
          if (!best || weight > best.weight || (weight === best.weight && order > best.order)) {
            best = { seconds: seconds, weight: weight, order: order };
          }
        }
        continue;
      }

      if (current.nodeType !== 1 && current.nodeType !== 11) continue;

      if (current.nodeType === 1) {
        var href = current.tagName === "A" ? current.getAttribute("href") || "" : "";
        if (href.indexOf("/shorts/") !== -1) shorts = true;
        if (!videoId && href.indexOf("watch") !== -1) {
          var idMatch = href.match(/[?&]v=([\w-]{6,})/);
          if (idMatch) videoId = idMatch[1];
        }
        var overlayStyle = current.getAttribute("overlay-style");
        if (overlayStyle === "LIVE") live = true;
        if (overlayStyle === "UPCOMING") upcoming = true;

        if (!best || best.weight < 3) {
          var label = current.getAttribute("aria-label") || "";
          var spoken = parseSpokenDuration(label);
          var labelClocks = label.match(/(\d{1,2}:\d{2}:\d{2}|\d{1,3}:\d{2})(?!\d)/g);
          var labelSeconds = spoken;
          if (labelClocks) {
            var parsedLabelClock = parseClock(labelClocks[labelClocks.length - 1]);
            if (parsedLabelClock != null) labelSeconds = parsedLabelClock;
          }
          if (labelSeconds != null) {
            var labelWeight = clockWeight(current);
            order += 1;
            if (!best || labelWeight > best.weight || (labelWeight === best.weight && order > best.order)) {
              best = { seconds: labelSeconds, weight: labelWeight, order: order };
            }
          }
        }
      }

      if (current.shadowRoot) stack.push(current.shadowRoot);
      var children = current.childNodes;
      for (var i = children.length - 1; i >= 0; i -= 1) stack.push(children[i]);
    }

    return {
      seconds: best ? best.seconds : null,
      shorts: shorts,
      live: live,
      upcoming: upcoming,
      videoId: videoId
    };
  }

  function classifyCard(card, minSeconds, maxSeconds) {
    var info = readCard(card);
    if (info.shorts) return { action: "hide", reason: "shorts", info: info };
    if (info.live) return { action: "hide", reason: "live", info: info };
    if (info.upcoming) return { action: "hide", reason: "upcoming", info: info };
    if (info.seconds == null) return { action: "pending", reason: "noduration", info: info };
    if (minSeconds != null && info.seconds < minSeconds) return { action: "hide", reason: "short", info: info };
    if (maxSeconds != null && info.seconds > maxSeconds) return { action: "hide", reason: "long", info: info };
    return { action: "keep", reason: "duration", info: info };
  }

  var SLIDER_STOPS = [
    0,
    5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60,
    70, 80, 90, 100, 110, 120, 130, 140, 150, 160, 170, 180,
    210, 240, 270, 300, 330, 360,
    420, 480, 540, 600
  ];

  function normalizeMinutes(value, fallback) {
    var n = Math.round(Number(value) / 5) * 5;
    if (!Number.isFinite(n)) return fallback;
    return Math.min(600, Math.max(5, n));
  }

  function sliderIndexToMinutes(index) {
    var i = Math.round(Number(index));
    if (!Number.isFinite(i)) i = 0;
    i = Math.max(0, Math.min(SLIDER_STOPS.length - 1, i));
    return SLIDER_STOPS[i];
  }

  function minutesToSliderIndex(minutes) {
    var raw = Number(minutes);
    if (Number.isFinite(raw) && raw <= 0) return 0;
    var target = normalizeMinutes(minutes, SLIDER_STOPS[1]);
    var bestIndex = 1;
    var bestDiff = Infinity;
    for (var i = 1; i < SLIDER_STOPS.length; i += 1) {
      var diff = Math.abs(SLIDER_STOPS[i] - target);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIndex = i;
      }
    }
    return bestIndex;
  }

  function sliderIndexToPercent(index) {
    var maxIndex = SLIDER_STOPS.length - 1;
    var clamped = Math.max(0, Math.min(maxIndex, Number(index) || 0));
    return (clamped / maxIndex) * 100;
  }

  function resolvePack(locale) {
    if (root.SortubeI18n && typeof root.SortubeI18n.getLocalePack === "function") {
      return root.SortubeI18n.getLocalePack(locale);
    }
    return FALLBACK_PACK;
  }

  function pushThresholdTokens(tokens, minMinutes, pack) {
    var minutes = Math.round(Number(minMinutes) || 0);
    if (minutes % 60 === 0 && minutes >= 60) {
      tokens.push({ type: "num", text: String(minutes / 60) });
      tokens.push({ type: "unit", text: pack.unitJoin + pack.unitHour });
      return tokens;
    }
    if (minutes > 60) {
      tokens.push({ type: "num", text: String(Math.floor(minutes / 60)) });
      tokens.push({ type: "unit", text: pack.unitJoin + pack.unitHour + pack.compoundJoin });
      tokens.push({ type: "num", text: String(minutes % 60) });
      tokens.push({ type: "unit", text: pack.unitJoin + pack.unitMin });
      return tokens;
    }
    tokens.push({ type: "num", text: String(minutes) });
    tokens.push({ type: "unit", text: pack.unitJoin + pack.unitMin });
    return tokens;
  }

  function joinTokens(tokens) {
    var text = "";
    for (var i = 0; i < tokens.length; i += 1) {
      text += tokens[i].text;
    }
    return text;
  }

  function formatThreshold(minMinutes, locale) {
    var pack = resolvePack(locale);
    return joinTokens(pushThresholdTokens([], minMinutes, pack));
  }

  function formatRangeParts(minEnabled, minMinutes, maxMinutes, maxEnabled, locale) {
    var pack = resolvePack(locale);
    var hasMax = maxEnabled !== false;
    var tokens = [];

    if (!minEnabled && !hasMax) {
      tokens.push({ type: "prefix", text: pack.rangeAll });
    } else if (!minEnabled) {
      if (pack.rangeUpToPrefix) tokens.push({ type: "prefix", text: pack.rangeUpToPrefix });
      pushThresholdTokens(tokens, maxMinutes, pack);
      if (pack.rangeUpToSuffix) tokens.push({ type: "suffix", text: pack.rangeUpToSuffix });
    } else if (!hasMax) {
      if (pack.rangeFromPrefix) tokens.push({ type: "prefix", text: pack.rangeFromPrefix });
      pushThresholdTokens(tokens, minMinutes, pack);
      if (pack.rangeFromSuffix) tokens.push({ type: "suffix", text: pack.rangeFromSuffix });
    } else if (minMinutes === maxMinutes) {
      if (pack.rangeExactPrefix) tokens.push({ type: "prefix", text: pack.rangeExactPrefix });
      pushThresholdTokens(tokens, minMinutes, pack);
      if (pack.rangeExactSuffix) tokens.push({ type: "suffix", text: pack.rangeExactSuffix });
    } else if (minMinutes < 60 && maxMinutes <= 60) {
      tokens.push({ type: "num", text: String(minMinutes) });
      tokens.push({ type: "sep", text: pack.compactRangeSep });
      tokens.push({ type: "num", text: String(maxMinutes) });
      tokens.push({ type: "unit", text: pack.unitJoin + pack.unitMin });
    } else if (minMinutes >= 60 && minMinutes % 60 === 0 && maxMinutes >= 60 && maxMinutes % 60 === 0) {
      tokens.push({ type: "num", text: String(minMinutes / 60) });
      tokens.push({ type: "sep", text: pack.compactRangeSep });
      tokens.push({ type: "num", text: String(maxMinutes / 60) });
      tokens.push({ type: "unit", text: pack.unitJoin + pack.unitHour });
    } else {
      pushThresholdTokens(tokens, minMinutes, pack);
      tokens.push({ type: "sep", text: pack.rangeSep });
      pushThresholdTokens(tokens, maxMinutes, pack);
    }

    return {
      label: joinTokens(tokens),
      tokens: tokens
    };
  }

  function formatRangeLabel(minEnabled, minMinutes, maxMinutes, maxEnabled, locale) {
    return formatRangeParts(minEnabled, minMinutes, maxMinutes, maxEnabled, locale).label;
  }

  root.SortubeDuration = {
    SLIDER_STOPS: SLIDER_STOPS,
    parseClock: parseClock,
    parseSpokenDuration: parseSpokenDuration,
    readCard: readCard,
    classifyCard: classifyCard,
    normalizeMinutes: normalizeMinutes,
    sliderIndexToMinutes: sliderIndexToMinutes,
    minutesToSliderIndex: minutesToSliderIndex,
    sliderIndexToPercent: sliderIndexToPercent,
    formatThreshold: formatThreshold,
    formatRangeParts: formatRangeParts,
    formatRangeLabel: formatRangeLabel
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
