/* ==========================================================
   THEME — "ตามระบบ" (system) · "สว่าง" (light) · "มืด" (dark)
   The choice is a per-browser preference (localStorage). It is
   applied as data-theme on <html>; no attribute = follow the OS.
   js/theme-init.js applies the saved choice before first paint.
   ========================================================== */

const KEY = "pos.theme";
export const THEMES = ["system", "light", "dark"];
import { t, onLangChange } from "./i18n.js";

const themeLabel = (id) => t("theme." + id);

const ICONS = {
  system: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor" stroke="none"/></svg>`,
  light: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>`,
  dark: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>`,
};

export function getTheme() {
  try {
    const v = localStorage.getItem(KEY);
    return THEMES.includes(v) ? v : "system";
  } catch {
    return "system";
  }
}

export function applyTheme(pref) {
  const root = document.documentElement;
  if (pref === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", pref);
}

export function cycleTheme() {
  const next = THEMES[(THEMES.indexOf(getTheme()) + 1) % THEMES.length];
  try { localStorage.setItem(KEY, next); } catch { /* private mode: still applies this session */ }
  applyTheme(next);
  refreshThemeButtons();
  return next;
}

function refreshThemeButtons() {
  const pref = getTheme();
  document.querySelectorAll("[data-theme-btn]").forEach((b) => {
    b.innerHTML = `${ICONS[pref]}<span class="theme-label">${themeLabel(pref)}</span>`;
    b.setAttribute("aria-label", t("theme.aria", { theme: themeLabel(pref) }));
    b.title = t("theme.title", { theme: themeLabel(pref) });
  });
}

/* Call once after the DOM is ready. Every [data-theme-btn] cycles the theme. */
export function bindThemeButtons() {
  applyTheme(getTheme());
  document.querySelectorAll("[data-theme-btn]").forEach((b) => (b.onclick = cycleTheme));
  refreshThemeButtons();
  onLangChange(refreshThemeButtons);
}
