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
  // Both the React masthead and the standalone guides use this one switch.
  // Cut the visor and chin vents through the shell so they follow the plate.
  function helmet(name, sky) {
    return `
      <button type="button" data-choice="${name.toLowerCase()}" aria-label="${name}">
        <svg viewBox="0 0 38 26" aria-hidden="true" focusable="false">
          ${sky}
          <path fill-rule="evenodd" d="M9 20C9 10 14.5 4 23 4c6.9 0 11 4.6 11.6 10.5L37 22l-13 2.7L9 20Z M21 11l3.2 5L34 17l-1.5-6Z M30 19l.5 1.8 4-.7-.5-1.6Z"/>
          <path fill="var(--signal, var(--brand-red))" d="m10.1 14 7.5 2.2 3 3.6L9.5 16.7Z"/>
          <path class="visor-glint" d="M26 12h2.7l-2.6 3.3-1.8-.2Z"/>
        </svg>
      </button>`;
  }
  class AppearanceSwitch extends HTMLElement {
    connectedCallback() {
      if (this.childElementCount) return;
      this.setAttribute("role", "group");
      this.setAttribute("aria-label", "Colour theme");
      this.innerHTML =
        helmet(
          "Light",
          `<circle cx="6" cy="6" r="3"/>
           <path stroke="currentColor" stroke-width="1.6" d="M6 0v2m0 8v2M0 6h2m8 0h2M1.8 1.8l1.4 1.4m5.6 5.6 1.4 1.4M1.8 10.2l1.4-1.4m5.6-5.6 1.4-1.4"/>`,
        ) +
        helmet("Dark", '<path d="M6.5.5a6 6 0 1 0 5 8A6 6 0 0 1 6.5.5Z"/>');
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
