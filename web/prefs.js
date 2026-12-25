// Settings kept on this phone. A plain script in <head>, so the saved theme applies before the first paint.
(() => {
  const KEY = "pi-mobile-settings";
  const BARS = { dark: "#111111", light: "#fcfcfc" };
  const prefs = { theme: "system", text: "normal", enterSends: true, vibrate: true };
  try {
    Object.assign(prefs, JSON.parse(localStorage.getItem(KEY) || "{}"));
  } catch {
    // Private browsing can refuse storage; the defaults still work.
  }

  function apply() {
    const root = document.documentElement;
    if (prefs.theme === "system") delete root.dataset.theme;
    else root.dataset.theme = prefs.theme;
    root.dataset.text = prefs.text;
    for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
      meta.content = BARS[prefs.theme] || (meta.media.includes("dark") ? BARS.dark : BARS.light);
    }
  }

  window.piPrefs = {
    get: (name) => prefs[name],
    set(name, value) {
      prefs[name] = value;
      try {
        localStorage.setItem(KEY, JSON.stringify(prefs));
      } catch {
        // applies until the page closes
      }
      apply();
    },
  };

  // Only iPhones need the page to reach under the home bar. On Android it makes Chrome count the
  // gesture bar twice when the keyboard opens, which hides the bottom of the message box.
  const apple = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (apple) document.querySelector('meta[name="viewport"]').content += ", viewport-fit=cover";

  apply();
})();
