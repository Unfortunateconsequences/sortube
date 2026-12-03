(function initSortubeDuration(root) {
  var HOUR_WORD = "hours|hour|часов|часа|час|ч";
  var MINUTE_WORD = "minutes|minute|минуты|минута|минут|мин";
  var SECOND_WORD = "seconds|second|секунды|секунда|секунд|сек";

  function unit(words) {
    return "(\\d+)\\s*(?:" + words + ")(?![a-zа-яё])";
  }

  var SPOKEN_RE = new RegExp(
    unit(HOUR_WORD) + "(?:\\s*" + unit(MINUTE_WORD) + ")?(?:\\s*" + unit(SECOND_WORD) + ")?" +
      "|" + unit(MINUTE_WORD) + "(?:\\s*" + unit(SECOND_WORD) + ")?" +
      "|" + unit(SECOND_WORD),
    "gi"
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
    var match = phrase.match(new RegExp("(\\d+)\\s*(?:" + words + ")(?![a-zа-яё])", "i"));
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
        if (bare.length > 0 && bare.length <= 24) {
          if (bare === "live" || bare === "эфир" || bare.indexOf("прямой эфир") !== -1) live = true;
          if (bare === "premiere" || bare === "upcoming" || bare.indexOf("премьера") !== -1) upcoming = true;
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

  function formatThreshold(minMinutes) {
    var minutes = Math.round(Number(minMinutes) || 0);
    if (minutes % 60 === 0 && minutes >= 60) {
      var hours = minutes / 60;
      return hours === 1 ? "1 ч" : hours + " ч";
    }
    if (minutes > 60) return Math.floor(minutes / 60) + " ч " + (minutes % 60) + " мин";
    return minutes + " мин";
  }

  root.SortubeDuration = {
    parseClock: parseClock,
    parseSpokenDuration: parseSpokenDuration,
    readCard: readCard,
    classifyCard: classifyCard,
    formatThreshold: formatThreshold
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
