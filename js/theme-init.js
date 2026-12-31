/* Applies the saved theme before first paint (avoids a light flash in dark mode).
   Classic script, loaded in <head>. Keep it tiny. */
(function () {
  try {
    var v = localStorage.getItem("pos.theme");
    if (v === "light" || v === "dark") document.documentElement.setAttribute("data-theme", v);
  } catch (e) { /* storage blocked: follow the system */ }
})();
