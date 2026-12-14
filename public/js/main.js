/* ============================================================
   Que Sera Sera — Phase 1 interaction layer
   Vanilla JS. No dependencies. No emoji, SVG icons only.
   Storage keys: qss_theme, qss_a11y, qss_terms_accepted, qss_reservations
   ============================================================ */
(function () {
  "use strict";

  var KEY_THEME = "qss_theme";
  var KEY_A11Y = "qss_a11y";
  var KEY_TERMS = "qss_terms_accepted";
  var KEY_RESERVATIONS = "qss_reservations";
  var TERMS_VERSION = "2026-11-29";
  /* Cloudflare Pages Functions under functions/api. Bookings are mirrored into
     D1, and cancelling removes the database row before the local copy. */
  var REMOTE_API = "/api";

  var docEl = document.documentElement;
  var body = document.body;

  /* The no-script class is dropped here, not by an inline script, so the page
     can ship a strict script-src 'self' CSP with no hash to maintain. */
  docEl.classList.remove("no-js");

  /* ---------- WhatsApp message builder ---------- */
  var WHATSAPP_NUMBER = "917700004311";
  var WHATSAPP_BASE = "https://wa.me/" + WHATSAPP_NUMBER;
  var GENERIC_WHATSAPP_TEXT = "Hi Que Sera Sera team, I would like to request a table.";
  /* Reservations are for restaurant dining only: no bar table booking. */
  var DINING_LABELS = {
    alacarte: "À La Carte Dining (1+ PAX)",
    "set-lunch": "Set Lunch Package (₹899++ · Min 5 PAX)",
    corporate: "Corporate Lunch / Private Dining Inquiry"
  };

  function escapeField(value) {
    return String(value == null ? "" : value).replace(/[\"\n\r\t]/g, " ");
  }

  function diningLabel(booking) {
    if (!booking) return "";
    if (booking.diningType && DINING_LABELS[booking.diningType]) {
      return DINING_LABELS[booking.diningType];
    }
    return "";
  }

  /* Every message carries the guest's own details. Empty fields are left as a
     blank line the guest can finish in WhatsApp rather than a placeholder. */
  function whatsappText(booking) {
    var date = booking.date || "";
    if (/^\d{4}-\d{2}-\d{2}$/.test(date)) date = formatDate(date);
    var time = booking.time || "";
    if (/^\d{2}:\d{2}$/.test(time)) time = formatTime(time);
    var guests = booking.guests ? escapeField(booking.guests) + " PAX" : "";
    return "Hi Que Sera Sera team, I would like to request a table. Please call me back to confirm." +
      "\n\nDining: " + escapeField(diningLabel(booking)) +
      "\nName: " + escapeField(booking.name) +
      "\nPhone: " + escapeField(booking.phone) +
      "\nGuests: " + guests +
      "\nDate: " + escapeField(date) +
      "\nTime: " + escapeField(time) +
      "\nBooking ID: " + escapeField(booking.id) +
      "\nNotes: " + escapeField(booking.notes);
  }

  function defaultWhatsappUrl() {
    return WHATSAPP_BASE + "?text=" + encodeURIComponent(GENERIC_WHATSAPP_TEXT);
  }

  function selectedDiningType() {
    var checked = document.querySelector('input[name="diningType"]:checked');
    return checked ? checked.value : "";
  }

  function waUrl(number, booking) {
    return "https://wa.me/" + (number || WHATSAPP_NUMBER) +
      "?text=" + encodeURIComponent(whatsappText(booking));
  }

  function buildWhatsappMessage(booking) {
    return waUrl(WHATSAPP_NUMBER, booking);
  }

  /* Reads the reservation form as strings, so a half-filled form still produces
     a usable message. */
  function readFormFields() {
    function val(id) {
      var el = document.getElementById(id);
      return el ? el.value.trim() : "";
    }
    return {
      name: val("resName"),
      phone: val("resPhone"),
      guests: val("resGuests"),
      date: val("resDate"),
      time: val("resTime"),
      notes: val("resNotes"),
      diningType: selectedDiningType()
    };
  }

  /* Keeps every WhatsApp link on the page carrying the details already typed
     into the reservation form. */
  function syncWhatsappLinks() {
    /* Pages without the reservation form (set-lunch.html, menu.html) have no
       details to sync, and their hand-written messages must stay as authored. */
    if (!document.getElementById("reservationForm")) return;
    var booking = readFormFields();
    var links = document.querySelectorAll('a[href^="https://wa.me/"]');
    for (var i = 0; i < links.length; i += 1) {
      /* The confirmation link and the widget carry a saved booking reference,
         not the half-filled form, so the form must not rewrite them. */
      if (links[i].hasAttribute("data-wa-confirm")) continue;
      /* The set lunch link keeps its own wording; see syncLunchWhatsappLink. */
      if (links[i].hasAttribute("data-wa-lunch")) continue;
      var match = links[i].getAttribute("href").match(/wa\.me\/(\d+)/);
      if (!match) continue;
      links[i].setAttribute("href", waUrl(match[1], booking));
    }
  }

  /* The set lunch button ships with a real WhatsApp URL in the markup, so it
     works with JavaScript off. Once the guest fills the booking form, their
     date, time and party size are folded into that same message. */
  var LUNCH_WHATSAPP_TEXT = "Hi Que Sera Sera, I would like to book the ₹899++ Set Lunch (Min 5 PAX).";

  function syncLunchWhatsappLink(useForm) {
    var link = document.getElementById("lunchWhatsappBtn");
    if (!link) return;
    var lines = [LUNCH_WHATSAPP_TEXT];
    if (useForm) {
      var booking = readFormFields();
      var date = /^\d{4}-\d{2}-\d{2}$/.test(booking.date) ? formatDate(booking.date) : booking.date;
      var time = /^\d{2}:\d{2}$/.test(booking.time) ? formatTime(booking.time) : booking.time;
      if (date) lines.push("Date: " + escapeField(date));
      if (time) lines.push("Time: " + escapeField(time));
      if (booking.guests && Number(booking.guests) >= SET_LUNCH_MIN_GUESTS) {
        lines.push("Guests: " + escapeField(booking.guests) + " PAX");
      }
    }
    link.setAttribute("href", WHATSAPP_BASE + "?text=" + encodeURIComponent(lines.join("\n")));
  }

  function composeWhatsappFromForm() {
    return buildWhatsappMessage(readFormFields());
  }
  /* ---------- bar: age check, no reservations ---------- */
  var BAR_MIN_AGE = 25;
  function initBarAgeGate() {
    var form = document.getElementById("barAgeForm");
    var input = document.getElementById("barAge");
    var menu = document.getElementById("barMenu");
    var gate = document.getElementById("barGate");
    var note = document.getElementById("barGateNote");
    if (!form || !input || !menu || !gate || !note) return;
    form.addEventListener("submit", function (event) {
      event.preventDefault();
      var age = parseInt(input.value, 10);
      if (!age || age < 1 || age > 120) {
        note.textContent = "Enter your age in years to continue.";
        input.focus();
        return;
      }
      if (age > BAR_MIN_AGE) {
        note.textContent = "";
        gate.hidden = true;
        menu.hidden = false;
        menu.setAttribute("tabindex", "-1");
        menu.focus();
      } else {
        menu.hidden = true;
        note.textContent = "The bar menu is for guests aged 25 and over. The restaurant and set lunch are open to all ages.";
        input.value = "";
        input.focus();
      }
    });
  }

  window.addEventListener("DOMContentLoaded", function () {
    initBarAgeGate();
    syncWhatsappLinks();
    refreshConfirmWidget();
    var form = document.getElementById("reservationForm");
    if (form) {
      form.addEventListener("input", function () {
        syncWhatsappLinks();
        syncLunchWhatsappLink(true);
      });
      form.addEventListener("change", function () {
        syncWhatsappLinks();
        syncLunchWhatsappLink(true);
      });
    }
  });


  /* ---------- storage helpers ---------- */
  function readJSON(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return fallback;
      return JSON.parse(raw);
    } catch (err) {
      return fallback;
    }
  }

  function writeJSON(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (err) {
      return false;
    }
  }

  function readReservations() {
    var list = readJSON(KEY_RESERVATIONS, []);
    return Array.isArray(list) ? list : [];
  }

  function writeReservations(list) {
    return writeJSON(KEY_RESERVATIONS, list);
  }

  /* ---------- booking API ---------- */
  function apiEnabled() {
    return Boolean(REMOTE_API) && window.location.protocol !== "file:";
  }

  function honeypotValue() {
    var field = document.getElementById("resWebsite");
    return field ? String(field.value || "").trim() : "";
  }

  function postReservation(booking) {
    return fetch(REMOTE_API + "/reservations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: booking.id,
        name: booking.name,
        phone: booking.phone,
        guests: booking.guests,
        date: booking.date,
        time: booking.time,
        notes: booking.notes,
        diningType: booking.diningType,
        termsVersion: TERMS_VERSION,
        /* Hidden from guests; only an automated form filler fills it in. */
        website: honeypotValue()
      })
    }).then(function (response) {
      if (!response.ok) {
        var error = new Error("create failed with " + response.status);
        error.status = response.status;
        throw error;
      }
      return response.json();
    }).then(function (body) {
      if (!body || !body.booking) throw new Error("create returned no booking");
      return body.booking;
    });
  }

  /* Resolves once the row is gone from the database. A 404 means it is already
     gone, which is the state we want; anything else is a real failure.
     The server only deletes when the booking code AND the phone number on the
     row match, so the stored phone travels with the request. */
  function deleteReservationRemotely(id, phone) {
    var controller = typeof AbortController === "function" ? new AbortController() : null;
    var timer = controller
      ? window.setTimeout(function () { controller.abort(); }, 8000)
      : null;
    function stopTimer() {
      if (timer) window.clearTimeout(timer);
    }
    return fetch(REMOTE_API + "/reservations/" + encodeURIComponent(id), {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone: normalizePhone(phone) }),
      keepalive: true,
      signal: controller ? controller.signal : undefined
    }).then(function (response) {
      stopTimer();
      if (response.ok || response.status === 404) return true;
      /* 400 means the code + phone pair matches no row: already deleted, or a
         record written before phones were normalized. Nothing is left for this
         device to remove remotely, so the local copy can still go. Everything
         else (429, 5xx, a missing phone) is a real failure. */
      if (response.status === 400 && normalizePhone(phone)) return true;
      throw new Error("delete failed with " + response.status);
    }, function (error) {
      stopTimer();
      throw error;
    });
  }

  function digitsOnly(value) {
    return String(value || "").replace(/\D/g, "");
  }

  function phoneKey(value) {
    var d = digitsOnly(value);
    return d.length > 10 ? d.slice(-10) : d;
  }

  /* A booking code is a reference, not a password: it is paired with the
     guest's phone number on every read and cancel. 8 random characters from
     crypto.getRandomValues, in two groups (QSS-8F3K-92LP), so codes cannot be
     guessed or enumerated. */
  var CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

  function makeReservationId() {
    var bytes = new Uint8Array(8);
    if (window.crypto && typeof window.crypto.getRandomValues === "function") {
      window.crypto.getRandomValues(bytes);
    } else {
      for (var b = 0; b < bytes.length; b += 1) bytes[b] = Math.floor(Math.random() * 256);
    }
    var out = "";
    for (var i = 0; i < bytes.length; i += 1) {
      /* 32 characters, and 256 is a multiple of 32, so this stays unbiased. */
      out += CODE_ALPHABET.charAt(bytes[i] % CODE_ALPHABET.length);
    }
    return "QSS-" + out.slice(0, 4) + "-" + out.slice(4);
  }

  /* The 10 significant digits, matching the server's normalization. */
  function normalizePhone(value) {
    var digits = String(value == null ? "" : value).replace(/\D/g, "").replace(/^0+/, "");
    if (digits.length > 10) digits = digits.slice(-10);
    return digits.length === 10 ? digits : "";
  }

  function formatDate(iso) {
    if (!iso) return "";
    var parts = iso.split("-");
    if (parts.length !== 3) return iso;
    var d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    if (isNaN(d.getTime())) return iso;
    return new Intl.DateTimeFormat("en-IN", {
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric"
    }).format(d);
  }

  function formatTime(value) {
    if (!value) return "";
    var parts = value.split(":");
    if (parts.length < 2) return value;
    var d = new Date();
    d.setHours(Number(parts[0]), Number(parts[1]), 0, 0);
    return new Intl.DateTimeFormat("en-IN", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true
    }).format(d);
  }

  /* 0 is Sunday, 6 Saturday. -1 marks a date the browser cannot read. */
  function weekdayOf(iso) {
    var parts = String(iso || "").split("-");
    if (parts.length !== 3) return -1;
    var d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    return isNaN(d.getTime()) ? -1 : d.getDay();
  }

  function minutesOf(value) {
    var match = /^(\d{2}):(\d{2})$/.exec(String(value || ""));
    if (!match) return NaN;
    return Number(match[1]) * 60 + Number(match[2]);
  }

  /* The set lunch is the only package with a party minimum and a weekday,
     12:00–5:00 PM window. Everything else is a straight 1 to 40 party. */
  var SET_LUNCH_MIN_GUESTS = 5;
  var SET_LUNCH_OPEN_MINUTES = 12 * 60;
  /* The package ends at 5:00 PM, so 4:00 PM is the last start time. */
  var SET_LUNCH_LAST_START_MINUTES = 16 * 60;

  function todayISO() {
    var d = new Date();
    var m = String(d.getMonth() + 1).padStart(2, "0");
    var day = String(d.getDate()).padStart(2, "0");
    return d.getFullYear() + "-" + m + "-" + day;
  }

  /* ---------- toast ---------- */
  var toastEl = document.getElementById("toast");
  var toastText = document.getElementById("toastText");
  var toastTimer = null;

  function showToast(message) {
    if (!toastEl || !toastText) return;
    toastText.textContent = message;
    toastEl.hidden = false;
    /* A manual popover lands in the browser's top layer, so feedback stays
       visible above an open reservation or cancellation dialog. */
    try {
      if (toastEl.showPopover && !toastEl.matches(":popover-open")) toastEl.showPopover();
    } catch (err) {}
    toastEl.style.animation = "none";
    /* force restart of the entrance animation */
    void toastEl.offsetWidth;
    toastEl.style.animation = "";
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () {
      try {
        if (toastEl.hidePopover && toastEl.matches(":popover-open")) toastEl.hidePopover();
      } catch (err) {}
      toastEl.hidden = true;
    }, 2800);
  }

  /* ---------- copy to clipboard ---------- */
  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text);
    }
    return new Promise(function (resolve, reject) {
      var area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      try {
        var ok = document.execCommand("copy");
        document.body.removeChild(area);
        if (ok) resolve();
        else reject(new Error("copy failed"));
      } catch (err) {
        document.body.removeChild(area);
        reject(err);
      }
    });
  }

  function markCopied(button) {
    if (!button) return;
    var originalLabel = button.getAttribute("aria-label");
    button.classList.add("is-copied");
    var iconUse = button.querySelector("use");
    if (iconUse) iconUse.setAttribute("href", "#i-check");
    window.setTimeout(function () {
      button.classList.remove("is-copied");
      if (iconUse) iconUse.setAttribute("href", "#i-copy");
      if (originalLabel) button.setAttribute("aria-label", originalLabel);
    }, 1800);
  }

  document.addEventListener("click", function (event) {
    var button = event.target.closest("[data-copy]");
    if (!button) return;
    var value = button.getAttribute("data-copy");
    var label = button.getAttribute("data-copy-label") || "Text";
    copyText(value).then(function () {
      markCopied(button);
      showToast(label + " copied");
    }).catch(function () {
      showToast("Could not copy. Select the text and copy manually.");
    });
  });

  /* ---------- theme ---------- */
  var themeToggle = document.getElementById("themeToggle");
  var themeButtons = document.querySelectorAll("[data-set-theme]");

  function getPreferredTheme() {
    var stored = null;
    try { stored = localStorage.getItem(KEY_THEME); } catch (err) {}
    if (stored === "dark" || stored === "light") return stored;
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches
      ? "light"
      : "dark";
  }

  function applyTheme(theme, persist) {
    docEl.setAttribute("data-theme", theme);
    if (persist) {
      try { localStorage.setItem(KEY_THEME, theme); } catch (err) {}
    }
    if (themeToggle) {
      var toLight = theme === "dark";
      themeToggle.setAttribute("aria-label", toLight ? "Switch to light mode" : "Switch to dark mode");
      themeToggle.setAttribute("aria-pressed", theme === "light" ? "true" : "false");
    }
    var metas = document.querySelectorAll('meta[name="theme-color"]');
    metas.forEach(function (meta) {
      meta.setAttribute("content", theme === "light" ? "#F3EEE4" : "#0B0B0D");
    });
  }

  applyTheme(
    (function () {
      var params = new URLSearchParams(window.location.search);
      var requested = params.get("theme");
      return requested === "light" || requested === "dark" ? requested : getPreferredTheme();
    })(),
    false
  );

  if (themeToggle) {
    themeToggle.addEventListener("click", function () {
      var next = docEl.getAttribute("data-theme") === "light" ? "dark" : "light";
      applyTheme(next, true);
    });
  }

  themeButtons.forEach(function (button) {
    button.addEventListener("click", function () {
      applyTheme(button.getAttribute("data-set-theme"), true);
    });
  });

  /* ---------- accessibility preferences ---------- */
  var a11yInputs = document.querySelectorAll("[data-a11y]");
  var a11yPrefs = readJSON(KEY_A11Y, { contrast: false, large: false, motion: false });

  function applyA11y(prefs) {
    docEl.classList.toggle("a11y-contrast", Boolean(prefs.contrast));
    docEl.classList.toggle("a11y-large", Boolean(prefs.large));
    docEl.classList.toggle("a11y-reduced", Boolean(prefs.motion));
    /* Read by the hero scroll choreography (CSS + JS) to disable pinning. */
    docEl.setAttribute("data-reduced-motion", prefs.motion ? "true" : "false");
    a11yInputs.forEach(function (input) {
      var key = input.getAttribute("data-a11y");
      input.checked = Boolean(prefs[key]);
    });
    if (typeof updateVinylScroll === "function") updateVinylScroll();
  }

  applyA11y(a11yPrefs);

  a11yInputs.forEach(function (input) {
    input.addEventListener("change", function () {
      a11yPrefs[input.getAttribute("data-a11y")] = input.checked;
      writeJSON(KEY_A11Y, a11yPrefs);
      applyA11y(a11yPrefs);
    });
  });

  var a11yReset = document.getElementById("a11yReset");
  if (a11yReset) {
    a11yReset.addEventListener("click", function () {
      a11yPrefs = { contrast: false, large: false, motion: false };
      writeJSON(KEY_A11Y, a11yPrefs);
      applyA11y(a11yPrefs);
      showToast("Accessibility settings reset");
    });
  }

  /* ---------- scroll progress & header ---------- */
  var progressBar = document.getElementById("scrollProgress");
  var header = document.getElementById("siteHeader");
  var scrollQueued = false;

  function updateScrollUI() {
    var scrollTop = window.scrollY || window.pageYOffset;
    var max = document.documentElement.scrollHeight - window.innerHeight;
    var ratio = max > 0 ? Math.min(1, Math.max(0, scrollTop / max)) : 0;
    if (progressBar) progressBar.style.transform = "scaleX(" + ratio + ")";
    if (header) header.classList.toggle("is-scrolled", scrollTop > 12);
    scrollQueued = false;
  }

  window.addEventListener("scroll", function () {
    if (!scrollQueued) {
      scrollQueued = true;
      window.requestAnimationFrame(updateScrollUI);
    }
  }, { passive: true });
  window.addEventListener("resize", updateScrollUI);
  updateScrollUI();

  /* ---------- rotating vinyl hero ---------- */
  var heroTrack = document.getElementById("heroTrack");
  var vinylDisc = document.getElementById("vinyl-disc-group");
  var vinylTonearm = document.getElementById("vinyl-tonearm");
  var vinylStages = [
    {
      index: "01",
      name: "SET LUNCH",
      hours: "12:00 PM – 5:00 PM",
      title: "European Comfort & Daytime Plates",
      meta: "₹899++ per guest • Minimum 5 guests"
    },
    {
      index: "02",
      name: "GOLDEN HOUR",
      hours: "5:00 PM – 8:00 PM",
      title: "Artisanal Coffee & Aperitifs",
      meta: "Single-Origin Pour-Overs & Signature Spritzes"
    },
    {
      index: "03",
      name: "LATE DINING",
      hours: "8:00 PM – LATE",
      title: "Candlelit Dining & Cocktail Bar",
      meta: "Andheri Lokhandwala • +91 77000 04311"
    }
  ];
  var vinylStageAt = [0, 0.33, 0.66];
  var vinylPills = Array.prototype.slice.call(document.querySelectorAll("[data-vinyl-stage]"));
  var vinylReadoutIndex = document.getElementById("vinylReadoutIndex");
  var vinylReadoutName = document.getElementById("vinylReadoutName");
  var vinylReadoutHours = document.getElementById("vinylReadoutHours");
  var vinylReadoutTitle = document.getElementById("vinylReadoutTitle");
  var vinylReadoutMeta = document.getElementById("vinylReadoutMeta");
  var vinylMotionQuery = window.matchMedia
    ? window.matchMedia("(prefers-reduced-motion: reduce)")
    : null;
  var vinylQueued = false;
  var vinylStage = 0;

  function vinylReduced() {
    return Boolean(vinylMotionQuery && vinylMotionQuery.matches) ||
      docEl.getAttribute("data-reduced-motion") === "true" ||
      docEl.classList.contains("a11y-reduced");
  }

  function setVinylStage(index) {
    var next = Math.min(vinylStages.length - 1, Math.max(0, index));
    vinylStage = next;
    var stage = vinylStages[next];
    if (vinylReadoutIndex) vinylReadoutIndex.textContent = stage.index;
    if (vinylReadoutName) vinylReadoutName.textContent = stage.name;
    if (vinylReadoutHours) vinylReadoutHours.textContent = stage.hours;
    if (vinylReadoutTitle) vinylReadoutTitle.textContent = stage.title;
    if (vinylReadoutMeta) vinylReadoutMeta.textContent = stage.meta;
    vinylPills.forEach(function (pill, i) {
      var active = i === next;
      pill.classList.toggle("is-active", active);
      if (active) pill.setAttribute("aria-current", "step");
      else pill.removeAttribute("aria-current");
    });
  }

  function setVinylProgress(progress) {
    var p = Math.min(1, Math.max(0, progress));
    if (vinylDisc) {
      vinylDisc.setAttribute("transform", "rotate(" + (p * 540).toFixed(2) + " 240 240)");
    }
    if (vinylTonearm) {
      vinylTonearm.setAttribute("transform", "rotate(" + (12 + p * 16).toFixed(2) + " 452 44)");
    }
    setVinylStage(p >= 0.66 ? 2 : p >= 0.33 ? 1 : 0);
  }

  function updateVinylScroll() {
    vinylQueued = false;
    if (!heroTrack) return;
    if (vinylReduced()) {
      /* Keep the record static; the stage pills switch the readout on click. */
      if (vinylDisc) vinylDisc.removeAttribute("transform");
      if (vinylTonearm) vinylTonearm.setAttribute("transform", "rotate(12 452 44)");
      return;
    }
    var rect = heroTrack.getBoundingClientRect();
    var progress = Math.min(1, Math.max(0, -rect.top / Math.max(1, rect.height - window.innerHeight)));
    setVinylProgress(progress);
  }

  function requestVinylUpdate() {
    if (vinylQueued) return;
    vinylQueued = true;
    window.requestAnimationFrame(updateVinylScroll);
  }

  if (heroTrack) {
    window.addEventListener("scroll", requestVinylUpdate, { passive: true });
    window.addEventListener("resize", requestVinylUpdate);
    if (vinylMotionQuery) {
      if (vinylMotionQuery.addEventListener) {
        vinylMotionQuery.addEventListener("change", updateVinylScroll);
      } else if (vinylMotionQuery.addListener) {
        vinylMotionQuery.addListener(updateVinylScroll);
      }
    }

    vinylPills.forEach(function (pill, index) {
      pill.addEventListener("click", function () {
        if (vinylReduced()) {
          setVinylStage(index);
          return;
        }
        var target = vinylStageAt[index];
        var rect = heroTrack.getBoundingClientRect();
        var distance = Math.max(1, rect.height - window.innerHeight);
        var top = (window.scrollY || window.pageYOffset) + rect.top + target * distance;
        window.scrollTo({ top: top, behavior: "smooth" });
      });
    });

    setVinylStage(0);
    updateVinylScroll();
  }

  /* ---------- reveal ---------- */
  var prefersReduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if ("IntersectionObserver" in window && !prefersReduced && !a11yPrefs.motion) {
    docEl.classList.add("js-reveal");
    var revealObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-in");
          revealObserver.unobserve(entry.target);
        }
      });
    }, { rootMargin: "0px 0px -8% 0px", threshold: 0.05 });
    document.querySelectorAll(".reveal").forEach(function (el) {
      revealObserver.observe(el);
    });
  }

  var yearEl = document.getElementById("year");
  if (yearEl) yearEl.textContent = String(new Date().getFullYear());

  /* ---------- drawers ---------- */
  var menuDrawer = document.getElementById("mobileMenu");
  var searchDrawer = document.getElementById("searchDrawer");
  var backdrop = document.getElementById("drawerBackdrop");
  var drawerOpen = null;
  var lastDrawerTrigger = null;

  function drawerIsOpen() {
    return drawerOpen !== null;
  }

  function openDrawer(drawer, trigger) {
    if (!drawer) return;
    if (drawerOpen && drawerOpen !== drawer) closeDrawer(false);
    lastDrawerTrigger = trigger || document.activeElement;
    drawerOpen = drawer;
    drawer.setAttribute("aria-hidden", "false");
    drawer.inert = false;
    drawer.classList.add("is-open");
    if (menuOpen) menuOpen.setAttribute("aria-expanded", drawer === menuDrawer ? "true" : "false");
    if (backdrop) {
      backdrop.hidden = false;
      window.requestAnimationFrame(function () {
        backdrop.classList.add("is-open");
      });
    }
    body.classList.add("drawer-open");
    window.setTimeout(function () {
      var focusTarget = drawer.querySelector("input, button, a");
      if (focusTarget) focusTarget.focus();
    }, 120);
  }

  function closeDrawer(restoreFocus) {
    if (!drawerOpen) return;
    var drawer = drawerOpen;
    drawer.classList.remove("is-open");
    drawer.setAttribute("aria-hidden", "true");
    drawer.inert = true;
    drawerOpen = null;
    if (menuOpen) menuOpen.setAttribute("aria-expanded", "false");
    if (backdrop) {
      backdrop.classList.remove("is-open");
      window.setTimeout(function () {
        if (!drawerOpen) backdrop.hidden = true;
      }, 420);
    }
    body.classList.remove("drawer-open");
    if (restoreFocus !== false && lastDrawerTrigger && typeof lastDrawerTrigger.focus === "function") {
      lastDrawerTrigger.focus();
    }
    lastDrawerTrigger = null;
  }

  if (backdrop) {
    backdrop.addEventListener("click", function () {
      closeDrawer();
    });
  }

  document.querySelectorAll("[data-close-drawer]").forEach(function (button) {
    button.addEventListener("click", function () {
      closeDrawer();
    });
  });

  var menuOpen = document.getElementById("menuOpen");
  if (menuOpen) {
    menuOpen.addEventListener("click", function () {
      if (drawerOpen === menuDrawer) closeDrawer();
      else openDrawer(menuDrawer, menuOpen);
    });
  }

  var searchTriggers = document.querySelectorAll("[data-open-search]");
  searchTriggers.forEach(function (trigger) {
    trigger.addEventListener("click", function () {
      openDrawer(searchDrawer, trigger);
      window.setTimeout(function () {
        var input = document.getElementById("siteSearch");
        if (input) input.focus();
      }, 180);
    });
  });

  document.querySelectorAll(".drawer__nav a").forEach(function (link) {
    link.addEventListener("click", function () {
      closeDrawer(false);
    });
  });

  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape" && drawerOpen) {
      closeDrawer();
      return;
    }
    if (event.key !== "Tab" || !drawerOpen) return;
    var focusable = drawerOpen.querySelectorAll(
      'a[href], button:not([disabled]), input:not([disabled]), textarea, select, [tabindex]:not([tabindex="-1"])'
    );
    if (!focusable.length) return;
    var first = focusable[0];
    var last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });

  /* ---------- dialogs ---------- */
  var termsModal = document.getElementById("termsModal");
  var reservationModal = document.getElementById("reservationModal");
  var manageModal = document.getElementById("manageModal");
  var confirmModal = document.getElementById("confirmModal");
  var a11yModal = document.getElementById("a11yModal");
  var allDialogs = document.querySelectorAll("dialog.modal");

  function openDialog(dialog) {
    if (!dialog) return;
    if (drawerOpen) closeDrawer(false);
    if (typeof dialog.showModal === "function") {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute("open", "");
    }
    body.classList.add("modal-open");
  }

  function closeDialog(dialog) {
    if (!dialog) return;
    if (typeof dialog.close === "function" && dialog.open) dialog.close();
    else dialog.removeAttribute("open");
  }

  allDialogs.forEach(function (dialog) {
    dialog.addEventListener("click", function (event) {
      if (event.target === dialog) {
        closeDialog(dialog);
        if (dialog === confirmModal) pendingCancelId = null;
      }
    });
    dialog.addEventListener("close", function () {
      var stillOpen = false;
      allDialogs.forEach(function (item) {
        if (item.open) stillOpen = true;
      });
      if (!stillOpen) body.classList.remove("modal-open");
    });
  });

  document.addEventListener("click", function (event) {
    var closer = event.target.closest("[data-close-modal]");
    if (!closer) return;
    var dialog = closer.closest("dialog");
    if (dialog) closeDialog(dialog);
  });

  /* ---------- tabs (terms / privacy) ---------- */
  var tabs = Array.prototype.slice.call(document.querySelectorAll('[role="tab"]'));
  function activateTab(tab, focus) {
    tabs.forEach(function (item) {
      var selected = item === tab;
      item.setAttribute("aria-selected", selected ? "true" : "false");
      item.classList.toggle("is-active", selected);
      item.tabIndex = selected ? 0 : -1;
      var panel = document.getElementById(item.getAttribute("aria-controls"));
      if (panel) panel.hidden = !selected;
    });
    if (focus) tab.focus();
  }

  tabs.forEach(function (tab, index) {
    tab.addEventListener("click", function () {
      activateTab(tab, false);
    });
    tab.addEventListener("keydown", function (event) {
      var next = null;
      if (event.key === "ArrowRight") next = tabs[(index + 1) % tabs.length];
      if (event.key === "ArrowLeft") next = tabs[(index - 1 + tabs.length) % tabs.length];
      if (event.key === "Home") next = tabs[0];
      if (event.key === "End") next = tabs[tabs.length - 1];
      if (next) {
        event.preventDefault();
        activateTab(next, true);
      }
    });
  });

  /* ---------- terms acceptance ---------- */
  var termsCheckbox = document.getElementById("termsAgree");
  var termsAccept = document.getElementById("termsAccept");
  var termsStatus = document.getElementById("termsStatus");
  var pendingAfterTerms = null;

  function getTermsRecord() {
    var record = readJSON(KEY_TERMS, null);
    if (record && record.acceptedAt) return record;
    return null;
  }

  function termsAccepted() {
    return Boolean(getTermsRecord());
  }

  function formatTimestamp(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    return new Intl.DateTimeFormat("en-IN", {
      day: "numeric",
      month: "long",
      year: "numeric"
    }).format(d);
  }

  function syncTermsUI() {
    var record = getTermsRecord();
    if (termsStatus) {
      termsStatus.textContent = record
        ? "Already accepted on " + formatTimestamp(record.acceptedAt) + ". Accepting again refreshes the timestamp."
        : "Acceptance is recorded with a timestamp on this device.";
    }
    var consentText = document.getElementById("formConsentText");
    var consent = document.getElementById("formConsent");
    if (consentText) {
      consentText.textContent = record
        ? "Terms accepted on " + formatTimestamp(record.acceptedAt) + ". You can review them any time."
        : "You'll be asked to accept the Terms & Privacy before the booking is sent.";
    }
    if (consent) consent.classList.toggle("is-accepted", Boolean(record));
    if (resSubmit) resSubmit.removeAttribute("aria-disabled");
  }

  function openTerms(afterAccept, tabName) {
    if (!termsModal) return;
    pendingAfterTerms = typeof afterAccept === "function" ? afterAccept : null;
    if (termsCheckbox) termsCheckbox.checked = false;
    if (termsAccept) termsAccept.disabled = true;
    syncTermsUI();
    if (tabName === "privacy") {
      var privacyTab = document.getElementById("tabPrivacy");
      if (privacyTab) activateTab(privacyTab, false);
    } else {
      var termsTab = document.getElementById("tabTerms");
      if (termsTab) activateTab(termsTab, false);
    }
    openDialog(termsModal);
    window.setTimeout(function () {
      if (termsCheckbox) termsCheckbox.focus();
    }, 100);
  }

  document.querySelectorAll("[data-open-terms]").forEach(function (button) {
    button.addEventListener("click", function () {
      openTerms(null, button.getAttribute("data-terms-tab"));
    });
  });

  if (termsCheckbox && termsAccept) {
    termsCheckbox.addEventListener("change", function () {
      termsAccept.disabled = !termsCheckbox.checked;
    });
    termsAccept.addEventListener("click", function () {
      if (!termsCheckbox.checked) return;
      var record = {
        acceptedAt: new Date().toISOString(),
        version: TERMS_VERSION
      };
      writeJSON(KEY_TERMS, record);
      syncTermsUI();
      closeDialog(termsModal);
      showToast("Terms accepted");
      var callback = pendingAfterTerms;
      pendingAfterTerms = null;
      if (callback) window.setTimeout(callback, 180);
    });
  }

  termsModal && termsModal.addEventListener("close", function () {
    pendingAfterTerms = null;
  });

  /* ---------- reservation ---------- */
  var reservationForm = document.getElementById("reservationForm");
  var reservationView = document.getElementById("reservationView");
  var reservationSuccess = document.getElementById("reservationSuccess");
  var resSubmit = document.getElementById("resSubmit");
  var resDate = document.getElementById("resDate");
  var resGuests = document.getElementById("resGuests");
  var setLunchHint = document.getElementById("setLunchHint");
  var resIdValue = document.getElementById("resIdValue");
  var resSummary = document.getElementById("resSummary");
  var reservationTitle = document.getElementById("reservationTitle");
  var lastReservationId = null;

  if (resDate) resDate.min = todayISO();

  function openReservation(guestCount) {
    if (!reservationModal) return;
    if (lastReservationId) {
      if (reservationForm) reservationForm.reset();
      if (resDate) resDate.min = todayISO();
      if (resGuests) resGuests.value = "2";
      lastReservationId = null;
    }
    if (reservationView) reservationView.hidden = false;
    if (reservationSuccess) reservationSuccess.hidden = true;
    if (reservationTitle) reservationTitle.textContent = "Set a place for you";
    if (typeof guestCount === "number" && resGuests) resGuests.value = String(guestCount);
    syncTermsUI();
    updateGuestHint();
    openDialog(reservationModal);
    window.setTimeout(function () {
      var first = document.getElementById("resName");
      if (first && !first.value) first.focus();
    }, 100);
  }

  document.querySelectorAll("[data-open-reservation]").forEach(function (button) {
    button.addEventListener("click", function () {
      var guests = Number(button.getAttribute("data-guests") || NaN);
      openReservation(isNaN(guests) ? null : guests);
    });
  });

  function updateGuestHint() {
    if (!setLunchHint) return;
    setLunchHint.hidden = selectedDiningType() !== "set-lunch";
  }

  /* Choosing the set lunch lifts the party straight to its five-guest floor;
     typing a smaller party afterwards is caught by validation. */
  function keepSetLunchMinimum() {
    if (selectedDiningType() !== "set-lunch" || !resGuests) return;
    var count = Number(resGuests.value);
    if (!isNaN(count) && count > 0 && count < SET_LUNCH_MIN_GUESTS) {
      resGuests.value = String(SET_LUNCH_MIN_GUESTS);
    }
  }

  function syncDiningType() {
    keepSetLunchMinimum();
    updateGuestHint();
    clearFieldError(resGuests);
    clearFieldError(resDate);
    clearFieldError(resTime);
  }

  if (resGuests) {
    resGuests.addEventListener("input", updateGuestHint);
  }

  document.querySelectorAll('input[name="diningType"]').forEach(function (input) {
    input.addEventListener("change", syncDiningType);
  });

  function setFieldError(input, message) {
    if (!input) return;
    var field = input.closest(".field");
    var error = document.querySelector('[data-error-for="' + input.id + '"]');
    if (field) field.classList.add("has-error");
    if (error) {
      error.textContent = message;
      error.hidden = false;
    }
    input.setAttribute("aria-invalid", "true");
  }

  function clearFieldError(input) {
    if (!input) return;
    var field = input.closest(".field");
    var error = document.querySelector('[data-error-for="' + input.id + '"]');
    if (field) field.classList.remove("has-error");
    if (error) {
      error.hidden = true;
      error.textContent = "";
    }
    input.removeAttribute("aria-invalid");
  }

  ["resName", "resPhone", "resGuests", "resDate", "resTime"].forEach(function (id) {
    var input = document.getElementById(id);
    if (input) {
      input.addEventListener("input", function () {
        clearFieldError(input);
      });
    }
  });

  function validateReservation() {
    var name = document.getElementById("resName");
    var phone = document.getElementById("resPhone");
    var guests = document.getElementById("resGuests");
    var date = document.getElementById("resDate");
    var time = document.getElementById("resTime");
    var firstInvalid = null;

    [name, phone, guests, date, time].forEach(function (input) {
      if (input) clearFieldError(input);
    });

    if (!name || name.value.trim().length < 2) {
      setFieldError(name, "Please tell us who the table is for.");
      firstInvalid = firstInvalid || name;
    }
    var phoneDigits = digitsOnly(phone && phone.value);
    if (phoneDigits.length < 10 || phoneDigits.length > 13) {
      setFieldError(phone, "Enter a phone number with 10 to 13 digits, including the country code if you use one.");
      firstInvalid = firstInvalid || phone;
    }
    var guestCount = Number(guests && guests.value);
    var guestCountSane = Boolean(guests && guests.value) && !isNaN(guestCount);
    if (!guestCountSane || guestCount < 1 || guestCount > 40) {
      setFieldError(guests, "Parties of 1 to 40 can be requested here.");
      firstInvalid = firstInvalid || guests;
    }

    var diningType = selectedDiningType();
    var isSetLunch = diningType === "set-lunch";
    if (isSetLunch && guestCountSane && guestCount >= 1 && guestCount < SET_LUNCH_MIN_GUESTS) {
      setFieldError(guests, "The set lunch is for five guests or more. Choose À La Carte Dining for a smaller party.");
      firstInvalid = firstInvalid || guests;
    }

    if (!date || !date.value) {
      setFieldError(date, "Choose the day you would like to join us.");
      firstInvalid = firstInvalid || date;
    } else if (date.value < todayISO()) {
      setFieldError(date, "That date has passed. Please choose today or later.");
      firstInvalid = firstInvalid || date;
    } else if (isSetLunch) {
      var weekday = weekdayOf(date.value);
      if (weekday === 0 || weekday === 6) {
        setFieldError(date, "The set lunch is served Monday to Friday. Choose a weekday or À La Carte Dining.");
        firstInvalid = firstInvalid || date;
      }
    }

    if (!time || !time.value) {
      setFieldError(time, "Choose a time and we will confirm it by phone.");
      firstInvalid = firstInvalid || time;
    } else if (isSetLunch) {
      var minutes = minutesOf(time.value);
      if (!isNaN(minutes) && (minutes < SET_LUNCH_OPEN_MINUTES || minutes > SET_LUNCH_LAST_START_MINUTES)) {
        setFieldError(time, "The set lunch is served from 12:00 PM to 5:00 PM, with the last start time at 4:00 PM.");
        firstInvalid = firstInvalid || time;
      }
    }

    if (firstInvalid) {
      firstInvalid.focus();
      return false;
    }
    return true;
  }
  window.qssValidateReservation = validateReservation;

  /* synced marks a booking the database has acknowledged: cancelling one of
     those must not delete the local record until the row is gone remotely. */
  function commitReservation(saved, synced, title, toastMessage) {
    saved.synced = synced;
    saved.diningType = saved.diningType || selectedDiningType();
    var list = readReservations();
    list.unshift(saved);
    writeReservations(list);
    lastReservationId = saved.id;

    if (resSubmit) {
      resSubmit.classList.remove("is-loading");
      resSubmit.removeAttribute("aria-busy");
      resSubmit.disabled = false;
    }

    if (resIdValue) resIdValue.textContent = saved.id;
    if (resSummary) {
      resSummary.innerHTML = "";
      [
        ["Dining", diningLabel(saved)],
        ["Name", saved.name],
        ["Date", formatDate(saved.date)],
        ["Time", formatTime(saved.time)],
        ["Guests", String(saved.guests) + " PAX"],
        ["Phone", saved.phone]
      ].forEach(function (pair) {
        if (!pair[1]) return;
        var wrap = document.createElement("div");
        var dt = document.createElement("dt");
        var dd = document.createElement("dd");
        dt.textContent = pair[0];
        dd.textContent = pair[1];
        wrap.appendChild(dt);
        wrap.appendChild(dd);
        resSummary.appendChild(wrap);
      });
    }

    updateConfirmLinks(saved);

    if (reservationView) reservationView.hidden = true;
    if (reservationSuccess) reservationSuccess.hidden = false;
    if (reservationTitle) reservationTitle.textContent = title || "Your table is requested";
    if (reservationSuccess) {
      reservationSuccess.setAttribute("tabindex", "-1");
      reservationSuccess.focus({ preventScroll: true });
    }
    if (reservationModal) {
      reservationModal.scrollTop = 0;
      var panel = reservationModal.querySelector(".modal__panel");
      if (panel) panel.scrollTop = 0;
    }
    showToast(toastMessage || "Table requested");
  }

  function submitReservation() {
    if (!reservationForm || !validateReservation()) return;

    if (!termsAccepted()) {
      openTerms(submitReservation);
      return;
    }

    if (resSubmit) {
      resSubmit.classList.add("is-loading");
      resSubmit.setAttribute("aria-busy", "true");
      resSubmit.disabled = true;
    }

    var booking = collectBookingFromForm();

    if (!apiEnabled()) {
      /* No D1 yet; still hand the details to WhatsApp so the team can reply. */
      openWhatsappWithBooking(booking);
      commitReservation(booking, false);
      return;
    }

    postReservation(booking).then(function (saved) {
      commitReservation(saved, true);
    }).catch(function () {
      /* The table is still requested, and the request still shows on this device.
         It is marked unsynced so cancelling it never waits on a row we never
         confirmed writing. */
      commitReservation(booking, false);
    });
  }

  if (reservationForm) {
    reservationForm.addEventListener("submit", function (event) {
      event.preventDefault();
      submitReservation();
    });
  }

  var copyResIdBtn = document.getElementById("copyResId");
  if (copyResIdBtn) {
    copyResIdBtn.addEventListener("click", function () {
      if (!lastReservationId) return;
      copyText(lastReservationId).then(function () {
        markCopied(copyResIdBtn);
        showToast("Reservation ID copied");
      }).catch(function () {
        showToast("Could not copy. Select the ID and copy manually.");
      });
    });
  }

  /* ---------- WhatsApp booking send ---------- */
  var resSubmit = document.getElementById("resSubmit");
  var whatsappNotice = document.getElementById("whatsappNotice");
  if (resSubmit && resSubmit.getAttribute("data-whatsapp-reserve")) {
    resSubmit.addEventListener("click", function () {
      if (!reservationForm) return;
      if (!validateReservation()) {
        showToast("Please fix the highlighted fields before sending.");
        return;
      }
      if (!termsAccepted()) {
        /* Accepting the terms resumes the same send, keeping one booking ID. */
        openTerms(function () {
          if (resSubmit) resSubmit.click();
        });
        return;
      }
      if (resSubmit) {
        resSubmit.classList.add("is-loading");
        resSubmit.setAttribute("aria-busy", "true");
        resSubmit.disabled = true;
      }
      if (whatsappNotice) whatsappNotice.hidden = false;
      var booking = collectBookingFromForm();
      var url = buildWhatsappMessage(booking);
      var sentTitle = "Your table request is opened in WhatsApp";
      var sentToast = "WhatsApp opened with your booking";
      window.setTimeout(function () {
        if (whatsappNotice) whatsappNotice.hidden = true;
        window.open(url, "_blank", "noopener");
        /* The row is written to D1 here too, so cancelling can delete it there. */
        if (!apiEnabled()) {
          commitReservation(booking, false, sentTitle, sentToast);
          return;
        }
        postReservation(booking).then(function (saved) {
          commitReservation(saved, true, sentTitle, sentToast);
        }).catch(function () {
          commitReservation(booking, false, sentTitle, sentToast);
        });
      }, 120);
    });
  }

  /* Confirmation screen and floating widget: both carry the saved booking's
     own ID and details, so WhatsApp opens with the record already written. */
  function updateConfirmLinks(booking) {
    var confirm = document.getElementById("resWhatsappConfirm");
    if (confirm && booking && booking.id) {
      confirm.setAttribute("href", waUrl(WHATSAPP_NUMBER, booking));
    }

    var widget = document.getElementById("contactWidget");
    if (!widget) return;
    var label = widget.querySelector(".contact-widget__label");
    if (booking && booking.id) {
      widget.setAttribute("href", waUrl(WHATSAPP_NUMBER, booking));
      widget.setAttribute(
        "aria-label",
        "Confirm reservation " + booking.id + " on WhatsApp at +91 77000 04311"
      );
      if (label) label.textContent = "Confirm via WhatsApp";
    } else {
      widget.setAttribute("href", defaultWhatsappUrl());
      widget.setAttribute("aria-label", "WhatsApp Que Sera Sera on +91 77000 04311");
      if (label) label.textContent = "WhatsApp the restaurant";
    }
  }

  function refreshConfirmWidget() {
    var list = readReservations();
    updateConfirmLinks(list.length ? list[0] : null);
  }

  function openWhatsappWithBooking(booking) {
    var url = buildWhatsappMessage(booking);
    window.open(url, "_blank", "noopener");
  }

  function collectBookingFromForm() {
    var name = document.getElementById("resName");
    var phone = document.getElementById("resPhone");
    var guests = document.getElementById("resGuests");
    var date = document.getElementById("resDate");
    var time = document.getElementById("resTime");
    var notes = document.getElementById("resNotes");
    return {
      id: makeReservationId(),
      name: name ? name.value.trim() : "",
      phone: phone ? phone.value.trim() : "",
      guests: guests ? Number(guests.value) : 2,
      date: date ? date.value : "",
      time: time ? time.value : "13:00",
      notes: notes ? notes.value.trim() : "",
      diningType: selectedDiningType(),
      createdAt: new Date().toISOString()
    };
  }

  /* ---------- manage / cancel ---------- */
  var manageForm = document.getElementById("manageForm");
  var manageResults = document.getElementById("manageResults");
  var manageEmpty = document.getElementById("manageEmpty");
  var manageQuery = document.getElementById("manageQuery");
  var manageSubmit = document.getElementById("manageSubmit");
  var pendingCancelId = null;
  var confirmDelete = document.getElementById("confirmDelete");
  var confirmCancelBtn = document.getElementById("confirmCancel");

  function buildBookingCard(booking) {
    var article = document.createElement("article");
    article.className = "booking";

    var top = document.createElement("div");
    top.className = "booking__top";
    var id = document.createElement("span");
    id.className = "booking__id";
    id.textContent = booking.id;
    var status = document.createElement("span");
    status.className = "chip";
    status.textContent = "Requested";
    top.appendChild(id);
    top.appendChild(status);

    var meta = document.createElement("dl");
    meta.className = "booking__meta";
    [
      ["Dining", diningLabel(booking)],
      ["Name", booking.name],
      ["Guests", String(booking.guests) + " PAX"],
      ["Date", formatDate(booking.date)],
      ["Time", formatTime(booking.time)]
    ].forEach(function (pair) {
      if (!pair[1]) return;
      var wrap = document.createElement("div");
      var dt = document.createElement("dt");
      var dd = document.createElement("dd");
      dt.textContent = pair[0];
      dd.textContent = pair[1];
      wrap.appendChild(dt);
      wrap.appendChild(dd);
      meta.appendChild(wrap);
    });

    var actions = document.createElement("div");
    actions.className = "booking__actions";

    var copy = document.createElement("button");
    copy.type = "button";
    copy.className = "text-btn";
    copy.setAttribute("data-copy", booking.id);
    copy.setAttribute("data-copy-label", "Reservation ID");
    var copyIcon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    copyIcon.setAttribute("class", "icon");
    copyIcon.setAttribute("aria-hidden", "true");
    var copyUse = document.createElementNS("http://www.w3.org/2000/svg", "use");
    copyUse.setAttribute("href", "#i-copy");
    copyIcon.appendChild(copyUse);
    copy.appendChild(copyIcon);
    copy.appendChild(document.createTextNode("Copy ID"));

    var cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "text-btn";
    cancel.setAttribute("data-cancel", booking.id);
    var cancelIcon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    cancelIcon.setAttribute("class", "icon");
    cancelIcon.setAttribute("aria-hidden", "true");
    var cancelUse = document.createElementNS("http://www.w3.org/2000/svg", "use");
    cancelUse.setAttribute("href", "#i-close");
    cancelIcon.appendChild(cancelUse);
    cancel.appendChild(cancelIcon);
    cancel.appendChild(document.createTextNode("Cancel booking"));

    actions.appendChild(copy);
    actions.appendChild(cancel);

    article.appendChild(top);
    article.appendChild(meta);
    if (booking.notes) {
      var note = document.createElement("p");
      note.className = "visit-card__note";
      note.style.marginTop = "0.6rem";
      note.textContent = booking.notes;
      article.appendChild(note);
    }
    article.appendChild(actions);
    return article;
  }

  function renderBookings(list, message) {
    if (!manageResults) return;
    manageResults.innerHTML = "";
    if (manageEmpty) manageEmpty.hidden = true;
    if (!list.length) return;

    if (message) {
      var status = document.createElement("p");
      status.className = "manage__hint";
      status.textContent = message;
      manageResults.appendChild(status);
    }

    list.forEach(function (booking) {
      manageResults.appendChild(buildBookingCard(booking));
    });
  }

  function renderManageError(title, message) {
    if (!manageResults) return;
    manageResults.innerHTML = "";
    var box = document.createElement("div");
    box.className = "manage__error";
    box.setAttribute("role", "alert");
    var strong = document.createElement("strong");
    strong.textContent = title;
    box.appendChild(strong);
    box.appendChild(document.createTextNode(message));
    manageResults.appendChild(box);
  }

  function refreshManageList() {
    if (!manageResults) return;
    var list = readReservations();
    manageResults.innerHTML = "";
    if (manageEmpty) manageEmpty.hidden = list.length > 0;
    if (list.length) {
      renderBookings(list, "Saved on this device");
    }
  }

  function openManage() {
    if (!manageModal) return;
    if (manageQuery) manageQuery.value = "";
    var field = manageQuery && manageQuery.closest(".field");
    if (field) field.classList.remove("has-error");
    if (manageResults) manageResults.innerHTML = "";
    var list = readReservations();
    if (manageEmpty) manageEmpty.hidden = list.length > 0;
    if (list.length) renderBookings(list, "Saved on this device");
    openDialog(manageModal);
    window.setTimeout(function () {
      if (manageQuery) manageQuery.focus();
    }, 100);
  }

  document.querySelectorAll("[data-open-manage]").forEach(function (button) {
    button.addEventListener("click", function () {
      if (reservationModal && reservationModal.open) closeDialog(reservationModal);
      openManage();
    });
  });

  if (manageForm) {
    manageForm.addEventListener("submit", function (event) {
      event.preventDefault();
      if (!manageQuery) return;
      var query = manageQuery.value.trim();
      if (!query) {
        setFieldError(manageQuery, "Enter a reservation ID or the phone number you booked with.");
        manageQuery.focus();
        return;
      }
      clearFieldError(manageQuery);

      if (manageSubmit) {
        manageSubmit.classList.add("is-loading");
        manageSubmit.setAttribute("aria-busy", "true");
        manageSubmit.disabled = true;
      }
      if (manageResults) {
        manageResults.innerHTML =
          '<div class="manage__loading" role="status" aria-label="Finding your booking">' +
          '<div class="skeleton"></div><div class="skeleton"></div></div>';
      }
      if (manageEmpty) manageEmpty.hidden = true;

      window.setTimeout(function () {
        if (manageSubmit) {
          manageSubmit.classList.remove("is-loading");
          manageSubmit.removeAttribute("aria-busy");
          manageSubmit.disabled = false;
        }
        var list = readReservations();
        var q = query.toUpperCase();
        var qPhone = phoneKey(query);
        var matches = list.filter(function (booking) {
          if (booking.id.toUpperCase() === q) return true;
          if (qPhone.length >= 10 && phoneKey(booking.phone) === qPhone) return true;
          return false;
        });

        if (matches.length) {
          renderBookings(matches, matches.length === 1 ? "1 booking found" : matches.length + " bookings found");
        } else if (!list.length) {
          if (manageResults) manageResults.innerHTML = "";
          if (manageEmpty) manageEmpty.hidden = false;
        } else {
          renderManageError(
            "No booking matches that search.",
            "Check the reservation ID or use the phone number you booked with. Bookings made by phone are not stored in this browser — call +91 77000 04311 and the team will find you."
          );
        }
      }, 620);
    });
  }

  if (manageResults) {
    manageResults.addEventListener("click", function (event) {
      var cancelButton = event.target.closest("[data-cancel]");
      if (!cancelButton) return;
      pendingCancelId = cancelButton.getAttribute("data-cancel");
      openDialog(confirmModal);
      window.setTimeout(function () {
        if (confirmCancelBtn) confirmCancelBtn.focus();
      }, 80);
    });
  }

  if (confirmCancelBtn) {
    confirmCancelBtn.addEventListener("click", function () {
      pendingCancelId = null;
      closeDialog(confirmModal);
      var firstCancel = manageResults && manageResults.querySelector("[data-cancel]");
      if (firstCancel) firstCancel.focus();
    });
  }

  /* Drops the local half of the record. The database row is removed first, by
     the cancel flow below, so the two never disagree. */
  function permanentlyDeleteReservation(id) {
    var list = readReservations().filter(function (booking) {
      return booking.id !== id;
    });
    writeReservations(list);
  }

  function setDeleteBusy(busy) {
    if (!confirmDelete) return;
    confirmDelete.classList.toggle("is-loading", busy);
    confirmDelete.disabled = busy;
    if (busy) confirmDelete.setAttribute("aria-busy", "true");
    else confirmDelete.removeAttribute("aria-busy");
  }

  function finishCancellation(id) {
    permanentlyDeleteReservation(id);
    pendingCancelId = null;
    setDeleteBusy(false);
    closeDialog(confirmModal);
    refreshManageList();
    refreshConfirmWidget();
    showToast("Reservation " + id + " permanently deleted");
    var input = document.getElementById("manageQuery");
    if (input) {
      input.value = "";
      clearFieldError(input);
      input.focus();
    }
  }

  if (confirmDelete) {
    confirmDelete.addEventListener("click", function () {
      if (!pendingCancelId) return;
      var id = pendingCancelId;
      var stored = null;
      readReservations().forEach(function (booking) {
        if (booking.id === id) stored = booking;
      });
      var reachedDatabase = Boolean(stored && stored.synced === true);

      setDeleteBusy(true);
      /* The stored record carries the phone number the row was written with;
         the server refuses the delete without it. */
      var removal = apiEnabled()
        ? deleteReservationRemotely(id, stored && stored.phone)
        : Promise.resolve(true);

      removal.then(function () {
        finishCancellation(id);
      }).catch(function () {
        setDeleteBusy(false);
        if (reachedDatabase) {
          /* The row could not be confirmed gone (rate limit or an outage), so
             the device copy stays and the guest is told where to finish. */
          showToast("Could not delete the booking record. Message +91 77000 04311 on WhatsApp to cancel.");
          return;
        }
        /* This booking never reached the database, so there is no remote record
           left to remove. */
        finishCancellation(id);
      });
    });
  }

  /* ---------- accessibility modal ---------- */
  document.querySelectorAll("[data-open-a11y]").forEach(function (button) {
    button.addEventListener("click", function () {
      openDialog(a11yModal);
    });
  });

  /* ---------- search ---------- */
  var searchInput = document.getElementById("siteSearch");
  var searchResults = document.getElementById("searchResults");
  var searchStatus = document.getElementById("searchStatus");
  var searchClear = document.getElementById("searchClear");
  var searchSuggestions = document.getElementById("searchSuggestions");
  var searchItems = [];

  function buildSearchIndex() {
    searchItems = [
      { title: "Set lunch", meta: "₹899++ per guest · Mon–Fri · 12:00–5:00 PM · minimum 5 guests", group: "The menu", target: "set-lunch", keywords: "set lunch menu prix fixe lunch deal weekday lunch" },
      { title: "Starters", meta: "Set lunch, course one", group: "The menu", target: "set-lunch", keywords: "starters appetiser first course set lunch" },
      { title: "Mains", meta: "Set lunch, course two", group: "The menu", target: "set-lunch", keywords: "mains main course set lunch" },
      { title: "Brownie dessert", meta: "Set lunch, course three", group: "The menu", target: "set-lunch", keywords: "brownie dessert sweet set lunch" },
      { title: "Add-ons", meta: "Set lunch, on request", group: "The menu", target: "set-lunch", keywords: "add ons extras supplements set lunch" },
      { title: "Reserve a table", meta: "Request a table · confirmation by WhatsApp", group: "Actions", action: "reserve", keywords: "book booking table reservation reserve" },
      { title: "Manage or cancel a booking", meta: "Find a reservation stored on this device", group: "Actions", action: "manage", keywords: "cancel change manage booking reservation delete" },
      { title: "Terms & Conditions", meta: "Reservations, set lunch, WhatsApp cancellations", group: "Actions", action: "terms", keywords: "terms conditions legal cancellation policy" },
      { title: "Privacy Policy", meta: "What is stored and how to delete it", group: "Actions", action: "privacy", keywords: "privacy data storage localstorage delete" },
      { title: "Accessibility settings", meta: "Contrast, larger text, reduced motion", group: "Actions", action: "a11y", keywords: "accessibility a11y contrast text size motion disability" },
      { title: "Phone numbers", meta: "+91 77000 04311 · +91 77000 04322", group: "Contact", target: "visit", keywords: "phone call whatsapp contact number" },
      { title: "Address & directions", meta: "Andheri Lokhandwala, Andheri West, Mumbai 400053", group: "Contact", target: "visit", keywords: "address directions maps location lokhandwala andheri west parking" },
      { title: "Set lunch hours", meta: "Mon–Fri 12:00 PM – 5:00 PM · other hours confirmed on booking", group: "Contact", target: "visit", keywords: "hours open timings lunch dinner bar" },
      { title: "The bar", meta: "Cocktails, evening tables, low light", group: "The house", target: "bar", keywords: "bar cocktails drinks evening" },
      { title: "The house", meta: "All-day eatery · European fine dining kitchen", group: "The house", target: "house", keywords: "about house kitchen european fine dining" },
      { title: "WhatsApp the restaurant", meta: "Message +91 77000 04311 on WhatsApp", group: "Contact", action: "whatsapp", keywords: "whatsapp message restaurant contact table booking" }
    ];

    var faqButtons = document.querySelectorAll(".accordion__trigger");
    faqButtons.forEach(function (button) {
      var question = button.querySelector("span");
      var panelId = button.getAttribute("aria-controls");
      var panel = panelId ? document.getElementById(panelId) : null;
      if (!question || !panel) return;
      searchItems.push({
        title: question.textContent.trim(),
        meta: "Question in Before you ask",
        group: "Questions",
        target: "faq",
        faq: panelId,
        keywords: panel.textContent.trim()
      });
    });
  }

  manageModal && manageModal.addEventListener("close", function () {
    pendingCancelId = null;
  });

  /* ============================================================
   MODULE 3 — UI: MODALS (TERMS, RESERVATION, MANAGE, CONFIRM)
   ============================================================ */

  /* ---------- accessibility modal ---------- */
  document.querySelectorAll("[data-open-a11y]").forEach(function (button) {
    button.addEventListener("click", function () {
      openDialog(a11yModal);
    });
  });

  /* ============================================================
   MODULE 4 — UI: SLIDE-OUT LIVE SEARCH
   ============================================================ */

  /* ---------- search ---------- */
  var searchInput = document.getElementById("siteSearch");
  var searchResults = document.getElementById("searchResults");
  var searchStatus = document.getElementById("searchStatus");
  var searchClear = document.getElementById("searchClear");
  var searchSuggestions = document.getElementById("searchSuggestions");
  var searchItems = [];

  function buildSearchIndex() {
    searchItems = [
      { title: "Set lunch", meta: "₹899++ per guest · Mon–Fri · 12:00–5:00 PM · minimum 5 guests", group: "The menu", target: "set-lunch", keywords: "set lunch menu prix fixe lunch deal weekday lunch" },
      { title: "Starters", meta: "Set lunch, course one", group: "The menu", target: "set-lunch", keywords: "starters appetiser first course set lunch" },
      { title: "Mains", meta: "Set lunch, course two", group: "The menu", target: "set-lunch", keywords: "mains main course set lunch" },
      { title: "Brownie dessert", meta: "Set lunch, course three", group: "The menu", target: "set-lunch", keywords: "brownie dessert sweet set lunch" },
      { title: "Add-ons", meta: "Set lunch, on request", group: "The menu", target: "set-lunch", keywords: "add ons extras supplements set lunch" },
      { title: "Guest favourites", meta: "À la carte plates guests order again", group: "The menu", target: "favourites", keywords: "guest favourites popular dishes a la carte highlights" },
      { title: "Handmade Basil Tortellini Pasta", meta: "À la carte · with Lemon Basil Ricotta", group: "The menu", target: "favourites", keywords: "tortellini pasta basil lemon ricotta" },
      { title: "Braised Broccoli Risotto", meta: "À la carte", group: "The menu", target: "favourites", keywords: "risotto broccoli vegetarian" },
      { title: "Baked Lasagna", meta: "À la carte", group: "The menu", target: "favourites", keywords: "lasagna baked pasta" },
      { title: "Tempura Cheese Balls & Asparagus Cheese Balls", meta: "À la carte small plates", group: "The menu", target: "favourites", keywords: "tempura cheese balls asparagus starters" },
      { title: "Italian Tiramisu & Apple Crumble Tart", meta: "À la carte desserts", group: "The menu", target: "favourites", keywords: "tiramisu apple crumble tart dessert" },
      { title: "Limoncello cocktails", meta: "Come Sit With Me · Meet Me at Sunset · It Felt Like Summer · Let's Not Go Home Yet", group: "The bar", target: "bar", keywords: "limoncello cocktails come sit with me meet me at sunset it felt like summer let's not go home yet" },
      { title: "Zero-proof refreshers", meta: "Lemon Days · Basil State of Mind · Fresh Lime Water", group: "The bar", target: "bar", keywords: "zero proof alcohol free mocktail lemon days basil state of mind lime water" },
      { title: "Guest reviews", meta: "Four five-star reviews from the Google listing", group: "The house", target: "reviews", keywords: "reviews ratings google guests testimonials" },
      { title: "Dining types", meta: "À la carte (1+ PAX) · set lunch (min 5 PAX) · corporate inquiry", group: "The menu", action: "reserve", keywords: "dining type a la carte set lunch corporate private dining group inquiry pax" },
      { title: "Reserve a table", meta: "Request a table · confirmation by phone", group: "Actions", action: "reserve", keywords: "book booking table reservation reserve" },
      { title: "Manage or cancel a booking", meta: "Find a reservation stored on this device", group: "Actions", action: "manage", keywords: "cancel change manage booking reservation delete" },
      { title: "Terms & Conditions", meta: "Reservations, set lunch, cancellations", group: "Actions", action: "terms", keywords: "terms conditions legal cancellation policy" },
      { title: "Privacy Policy", meta: "What is stored and how to delete it", group: "Actions", action: "privacy", keywords: "privacy data storage localstorage delete" },
      { title: "Accessibility settings", meta: "Contrast, larger text, reduced motion", group: "Actions", action: "a11y", keywords: "accessibility a11y contrast text size motion disability" },
      { title: "Phone numbers", meta: "+91 77000 04311 · +91 77000 04322", group: "Contact", target: "visit", keywords: "phone call whatsapp contact number" },
      { title: "Address & directions", meta: "Andheri Lokhandwala, Andheri West, Mumbai 400053", group: "Contact", target: "visit", keywords: "address directions maps location lokhandwala andheri west parking" },
      { title: "Set lunch hours", meta: "Mon–Fri 12:00 PM – 5:00 PM · other hours confirmed on booking", group: "Contact", target: "visit", keywords: "hours open timings lunch dinner bar" },
      { title: "The bar", meta: "Cocktails, evening tables, low light", group: "The house", target: "bar", keywords: "bar cocktails drinks evening" },
      { title: "The house", meta: "All-day eatery · European fine dining kitchen", group: "The house", target: "house", keywords: "about house kitchen european fine dining" }
    ];

    var faqButtons = document.querySelectorAll(".accordion__trigger");
    faqButtons.forEach(function (button) {
      var question = button.querySelector("span");
      var panelId = button.getAttribute("aria-controls");
      var panel = panelId ? document.getElementById(panelId) : null;
      if (!question || !panel) return;
      searchItems.push({
        title: question.textContent.trim(),
        meta: "Question in Before you ask",
        group: "Questions",
        target: "faq",
        faq: panelId,
        keywords: panel.textContent.trim()
      });
    });
  }

  function escapeHTML(value) {
    return String(value).replace(/[&<>"']/g, function (char) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char];
    });
  }

  function highlight(text, query) {
    var safe = escapeHTML(text);
    if (!query) return safe;
    var escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    try {
      return safe.replace(new RegExp("(" + escaped + ")", "ig"), "<mark>$1</mark>");
    } catch (err) {
      return safe;
    }
  }

  function closeSearchAndScroll(targetId, faqId) {
    closeDrawer(false);
    window.setTimeout(function () {
      if (faqId) {
        var trigger = document.querySelector('[aria-controls="' + faqId + '"]');
        if (trigger && trigger.getAttribute("aria-expanded") !== "true") trigger.click();
      }
      var target = document.getElementById(targetId);
      if (target) {
        target.scrollIntoView({ behavior: "smooth", block: "start" });
        target.setAttribute("tabindex", "-1");
        window.setTimeout(function () { target.focus({ preventScroll: true }); }, 500);
      }
    }, 120);
  }

  function performAction(action) {
    closeDrawer(false);
    window.setTimeout(function () {
      if (action === "reserve") openReservation(null);
      if (action === "manage") openManage();
      if (action === "terms") openTerms(null, null);
      if (action === "privacy") openTerms(null, "privacy");
      if (action === "whatsapp") {
        var booking = collectBookingFromForm();
        var url = buildWhatsappMessage(booking);
        window.open(url, "_blank", "noopener");
      }
      if (action === "a11y") openDialog(a11yModal);
    }, 120);
  }

  function searchSite(rawQuery) {
    if (!searchResults) return;
    var query = String(rawQuery || "").trim();
    searchResults.innerHTML = "";
    if (searchClear) searchClear.hidden = !query;
    if (searchSuggestions) searchSuggestions.hidden = Boolean(query);

    if (!query) {
      if (searchStatus) searchStatus.textContent = "Type to search the menu, questions and contact details.";
      return;
    }

    var needle = query.toLowerCase();
    var matches = searchItems.filter(function (item) {
      return (
        item.title.toLowerCase().indexOf(needle) !== -1 ||
        item.meta.toLowerCase().indexOf(needle) !== -1 ||
        (item.keywords || "").toLowerCase().indexOf(needle) !== -1
      );
    });

    if (!matches.length) {
      if (searchStatus) searchStatus.textContent = "No results for “" + query + "”.";
      searchResults.innerHTML =
        '<div class="search-empty"><strong>Nothing found</strong>' +
        "Try “set lunch”, “reservation”, “address” or “hours”. You can also call +91 77000 04311.</div>";
      return;
    }

    if (searchStatus) {
      searchStatus.textContent = matches.length + (matches.length === 1 ? " result" : " results") + " for “" + query + "”";
    }

    var groups = [];
    matches.forEach(function (item) {
      if (groups.indexOf(item.group) === -1) groups.push(item.group);
    });

    groups.forEach(function (group) {
      var section = document.createElement("div");
      section.className = "search-result-group";
      var label = document.createElement("p");
      label.className = "label";
      label.textContent = group;
      section.appendChild(label);

      matches.filter(function (item) {
        return item.group === group;
      }).forEach(function (item) {
        var button = document.createElement("button");
        button.type = "button";
        button.className = "search-result";
        if (item.target) button.setAttribute("data-target", item.target);
        if (item.faq) button.setAttribute("data-faq", item.faq);
        if (item.action) button.setAttribute("data-action", item.action);
        var strong = document.createElement("strong");
        strong.innerHTML = highlight(item.title, query);
        var meta = document.createElement("span");
        meta.innerHTML = highlight(item.meta, query);
        button.appendChild(strong);
        button.appendChild(meta);
        section.appendChild(button);
      });
      searchResults.appendChild(section);
    });
  }

  buildSearchIndex();

  if (searchInput) {
    var searchTimer = null;
    searchInput.addEventListener("input", function () {
      window.clearTimeout(searchTimer);
      var value = searchInput.value;
      searchTimer = window.setTimeout(function () {
        searchSite(value);
    }, 120);
    });
    searchInput.addEventListener("keydown", function (event) {
      if (event.key === "Enter") {
        event.preventDefault();
        var first = searchResults && searchResults.querySelector(".search-result");
        if (first) first.click();
      }
    });
  }

  if (searchClear) {
    searchClear.addEventListener("click", function () {
      if (!searchInput) return;
      searchInput.value = "";
      searchInput.focus();
      searchSite("");
    });
  }

  document.querySelectorAll("[data-search-term]").forEach(function (chip) {
    chip.addEventListener("click", function () {
      if (!searchInput) return;
      searchInput.value = chip.getAttribute("data-search-term");
      searchSite(searchInput.value);
      searchInput.focus();
    });
  });

  if (searchResults) {
    searchResults.addEventListener("click", function (event) {
      var result = event.target.closest(".search-result");
      if (!result) return;
      var action = result.getAttribute("data-action");
      if (action) {
        performAction(action);
        return;
      }
      var target = result.getAttribute("data-target");
      var faq = result.getAttribute("data-faq");
      if (target) closeSearchAndScroll(target, faq);
    });
  }

  /* ---------- accordion ---------- */
  var accordion = document.getElementById("faqAccordion");
  if (accordion) {
    accordion.addEventListener("click", function (event) {
      var trigger = event.target.closest(".accordion__trigger");
      if (!trigger) return;
      var expanded = trigger.getAttribute("aria-expanded") === "true";
      var panel = document.getElementById(trigger.getAttribute("aria-controls"));
      trigger.setAttribute("aria-expanded", expanded ? "false" : "true");
      if (panel) panel.hidden = expanded;
    });
  }

  /* ---------- initial UI sync ---------- */
  syncTermsUI();

  /* Show terms & privacy on first visit if not already accepted. */
  if (!termsAccepted()) {
    window.setTimeout(function () {
      if (termsModal && !termsModal.open) {
        openTerms(null, null);
      }
    }, 600);
  }

  /* Drawers start inert so their off-screen content stays out of the tab order. */
  [menuDrawer, searchDrawer].forEach(function (drawer) {
    if (drawer) {
      drawer.inert = true;
      drawer.setAttribute("aria-hidden", "true");
    }
  });

  /* A deep link to a dialog (for future phases) */
  var hash = window.location.hash;
  if (hash === "#reserve-dialog") openReservation(null);
  if (hash === "#manage-dialog") openManage();
})();
