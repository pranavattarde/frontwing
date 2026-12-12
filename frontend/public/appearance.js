// Runs before the first paint on both the application and the reading pages.
(() => {
  const key = "frontwing-appearance";
  const system = window.matchMedia("(prefers-color-scheme: dark)");
  function stored() {
    try {
      return window.localStorage.getItem(key);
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
    document.documentElement.dataset.theme = theme;
    document.documentElement.classList.toggle("dark", theme === "dark");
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

  apply(stored());
  let chosen = stored();
  system.addEventListener("change", () => apply(chosen));
  window.addEventListener("storage", (event) => {
    if (event.key === key || event.key === null) {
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
        if (!button) return;
        chosen = button.dataset.choice;
        try {
          window.localStorage.setItem(key, chosen);
        } catch {
          /* This tab retains its choice. */
        }
        apply(chosen);
      });
      apply(chosen);
    }
  }
  customElements.define("fw-appearance", AppearanceSwitch);
})();
