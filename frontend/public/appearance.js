// Runs before the first paint on both the application and the reading pages.
(() => {
  const key = "frontwing-appearance";
  const root = document.documentElement;
  const system = window.matchMedia("(prefers-color-scheme: dark)");
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  function stored(name = key) {
    try {
      return window.localStorage.getItem(name);
    } catch {
      return null;
    }
  }
  function apply(preference) {
    const theme = ["dark", "light"].includes(preference)
      ? preference
      : system.matches
        ? "dark"
        : "light";
    root.dataset.theme = theme;
    root.classList.toggle("dark", theme === "dark");
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", theme === "dark" ? "#16171b" : "#f5f3ed");
    document
      .querySelectorAll("fw-appearance button")
      .forEach((button) =>
        button.setAttribute(
          "aria-pressed",
          String(button.dataset.choice === theme),
        ),
      );
  }

  let chosen = stored();
  if (stored("frontwing-motion") === "paused") root.dataset.motion = "paused";
  apply(chosen);

  // A skipped transition still invokes its update callback. Read the latest
  // choice there, and only let the current transition clear its own styles.
  let reveal;
  function changeTheme(event, button) {
    reveal?.skipTransition();
    if (
      chosen === root.dataset.theme ||
      !document.startViewTransition ||
      reduced.matches ||
      root.dataset.motion === "paused"
    ) {
      apply(chosen);
      return;
    }

    const rect = button.getBoundingClientRect();
    const x = event.detail ? event.clientX : rect.left + rect.width / 2;
    const y = event.detail ? event.clientY : rect.top + rect.height / 2;
    const radius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y),
    );
    root.style.setProperty("--fw-reveal-origin", `${x}px ${y}px`);
    root.style.setProperty("--fw-reveal-radius", `${Math.ceil(radius) + 1}px`);
    root.dataset.themeReveal = "";

    const clear = () => {
      reveal = null;
      delete root.dataset.themeReveal;
      root.style.removeProperty("--fw-reveal-origin");
      root.style.removeProperty("--fw-reveal-radius");
    };
    try {
      const transition = document.startViewTransition(() => apply(chosen));
      reveal = transition;
      // Cancellation on a second click or resize rejects ready by design.
      transition.ready.catch(() => {});
      transition.finished.then(() => {
        if (reveal === transition) clear();
      });
    } catch {
      clear();
      apply(chosen);
    }
  }

  window.addEventListener("resize", () => reveal?.skipTransition());
  system.addEventListener("change", () => apply(chosen));
  window.addEventListener("storage", (event) => {
    if (event.key === key || event.key === null) {
      reveal?.skipTransition();
      chosen = stored();
      apply(chosen);
    }
  });
  class AppearanceSwitch extends HTMLElement {
    connectedCallback() {
      if (this.childElementCount) return;
      this.setAttribute("role", "group");
      this.setAttribute("aria-label", "Colour theme");
      this.innerHTML =
        '<button type="button" data-choice="light"><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="3.3"/><path d="M10 1v3m0 12v3M1 10h3m12 0h3M3.6 3.6l2.1 2.1m8.6 8.6 2.1 2.1m0-12.8-2.1 2.1m-8.6 8.6-2.1 2.1"/></svg>Light</button><button type="button" data-choice="dark"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M16.5 12.7A7.4 7.4 0 0 1 7.4 3a7.5 7.5 0 1 0 9.1 9.7Z"/></svg>Dark</button>';
      this.addEventListener("click", (event) => {
        const button = event.target.closest("button");
        if (!button || button.dataset.choice === chosen) return;
        chosen = button.dataset.choice;
        try {
          window.localStorage.setItem(key, chosen);
        } catch {
          /* This tab retains its choice. */
        }
        changeTheme(event, button);
      });
      apply(chosen);
    }
  }
  customElements.define("fw-appearance", AppearanceSwitch);
})();
