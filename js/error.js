/* ============================================================
   Que Sera Sera — error pages
   Keeps the site theme across error pages. No dependencies.
   ============================================================ */
(function () {
  "use strict";

  var KEY_THEME = "qss_theme";
  var docEl = document.documentElement;
  var themeToggle = document.getElementById("themeToggle");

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
      themeToggle.setAttribute(
        "aria-label",
        theme === "dark" ? "Switch to light mode" : "Switch to dark mode"
      );
      themeToggle.setAttribute("aria-pressed", theme === "light" ? "true" : "false");
    }
  }

  applyTheme(getPreferredTheme(), false);

  if (themeToggle) {
    themeToggle.addEventListener("click", function () {
      applyTheme(docEl.getAttribute("data-theme") === "light" ? "dark" : "light", true);
    });
  }

  var year = document.getElementById("year");
  if (year) year.textContent = String(new Date().getFullYear());
})();
