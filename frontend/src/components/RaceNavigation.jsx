import { Lettering } from "@/components/studio/Lettering";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { FrontWingLogo } from "./FrontWingLogo";
import { Sidebar } from "./Sidebar";
import { getCurrentUser } from "@/lib/api";

const links = [
  ["/", "Race briefing"],
  ["/ghost-battle", "Ghost Battle"],
  ["/strategy", "Strategy Engineer"],
  ["/#race-engineer", "Race Engineer"],
];

export function RaceNavigation() {
  const location = useLocation();
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [user, setUser] = useState(getCurrentUser());
  const [motionPaused, setMotionPaused] = useState(() => {
    try {
      return localStorage.getItem("frontwing-motion") === "paused";
    } catch {
      return false;
    }
  });
  const toolsMenu = useRef(null);
  const toolsButton = useRef(null);
  const drawer = useRef(null);
  const previousFocus = useRef(null);
  const closeArchive = useCallback(() => setArchiveOpen(false), []);

  useEffect(() => {
    setMenuOpen(false);
    setArchiveOpen(false);
  }, [location.pathname, location.hash]);

  useEffect(() => {
    if (!menuOpen) return;
    const outside = (event) => {
      if (!toolsMenu.current?.contains(event.target)) setMenuOpen(false);
    };
    const escape = (event) => {
      if (event.key !== "Escape") return;
      setMenuOpen(false);
      toolsButton.current?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
      document.removeEventListener("focusin", outside);
    };
  }, [menuOpen]);
  useEffect(() => {
    const auth = () => setUser(getCurrentUser());
    const openAuth = () => {
      setArchiveOpen(true);
      setMenuOpen(false);
    };
    const toggleArchive = () => setArchiveOpen((value) => !value);
    const archiveShortcut = (event) => {
      if (
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === "b" &&
        !["INPUT", "TEXTAREA", "SELECT"].includes(event.target?.tagName)
      ) {
        event.preventDefault();
        setArchiveOpen((value) => !value);
      }
    };
    window.addEventListener("frontwing-auth-changed", auth);
    window.addEventListener("frontwing-auth-unauthorized", auth);
    window.addEventListener("frontwing-open-auth-modal", openAuth);
    window.addEventListener("frontwing-toggle-sidebar", toggleArchive);
    window.addEventListener("toggle-sidebar", toggleArchive);
    window.addEventListener("keydown", archiveShortcut);
    window.addEventListener("toggle-search-overlay", closeArchive);
    window.addEventListener("toggle-command-palette", closeArchive);
    return () => {
      window.removeEventListener("frontwing-auth-changed", auth);
      window.removeEventListener("frontwing-auth-unauthorized", auth);
      window.removeEventListener("frontwing-open-auth-modal", openAuth);
      window.removeEventListener("frontwing-toggle-sidebar", toggleArchive);
      window.removeEventListener("toggle-sidebar", toggleArchive);
      window.removeEventListener("keydown", archiveShortcut);
      window.removeEventListener("toggle-search-overlay", closeArchive);
      window.removeEventListener("toggle-command-palette", closeArchive);
    };
  }, [closeArchive]);
  useEffect(() => {
    try {
      localStorage.setItem(
        "frontwing-motion",
        motionPaused ? "paused" : "running",
      );
    } catch {
      /* Local setting for this tab. */
    }
    document.documentElement.dataset.motion = motionPaused
      ? "paused"
      : "running";
    window.dispatchEvent(
      new CustomEvent("frontwing-motion-changed", {
        detail: { paused: motionPaused },
      }),
    );
  }, [motionPaused]);
  useEffect(() => {
    if (!archiveOpen) return;
    previousFocus.current = document.activeElement;
    (
      drawer.current?.querySelector('input[type="email"]') ||
      drawer.current?.querySelector("button")
    )?.focus();
    const onKeyDown = (event) => {
      if (event.key === "Escape") setArchiveOpen(false);
      if (event.key !== "Tab") return;
      const focusable = [
        ...drawer.current.querySelectorAll(
          'button, a[href], input, select, textarea, [tabindex="0"]',
        ),
      ].filter((el) => el.getClientRects().length && !el.disabled);
      const first = focusable[0],
        last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      }
      if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    const oldOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = oldOverflow;
      (previousFocus.current?.isConnected
        ? previousFocus.current
        : toolsButton.current
      )?.focus();
    };
  }, [archiveOpen]);

  return (
    <>
      <a className="skip-content" href="#main-content">
        Skip to content
      </a>
      <header className="desk-mast">
        <div className="desk-mast-inner">
          <Link className="desk-brand" to="/" aria-label="FrontWing home">
            <FrontWingLogo variant="mark" size={32} />
            <span><Lettering>FrontWing</Lettering></span>
          </Link>
          <nav className="desk-nav" aria-label="Main navigation">
            {links.map(([to, label]) => {
              const engineer =
                location.hash === "#race-engineer" ||
                location.pathname.startsWith("/investigate/");
              const active =
                to === "/"
                  ? (location.pathname === "/" && !engineer) ||
                    location.pathname.startsWith("/race/")
                  : to.includes("#")
                    ? engineer
                    : location.pathname.startsWith(to);
              return (
                <Link
                  key={to}
                  to={to}
                  aria-current={active ? "page" : undefined}
                  onClick={() => {
                    if (to.includes("#") && location.hash === "#race-engineer")
                      document.querySelector("#race-engineer input")?.focus();
                  }}
                >
                  <Lettering>{label}</Lettering>
                </Link>
              );
            })}
          </nav>
          <div className="desk-utilities">
            <fw-appearance />
            <div className="desk-tools" ref={toolsMenu}>
              <button
                className="desk-tools-trigger"
                ref={toolsButton}
                type="button"
                aria-expanded={menuOpen}
                aria-controls="desk-tools-menu"
                aria-label={
                  menuOpen ? "Close paddock menu" : "Open paddock menu"
                }
                onClick={() => setMenuOpen(!menuOpen)}
              >
                <svg
                  viewBox="0 0 24 24"
                  width="20"
                  height="20"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  aria-hidden="true"
                >
                  {menuOpen ? (
                    <path d="m5 5 14 14M19 5 5 19" />
                  ) : (
                    <path d="M3 6h18M3 12h18M3 18h18" />
                  )}
                </svg>
              </button>
              {menuOpen && (
                <div
                  id="desk-tools-menu"
                  className="desk-tools-menu"
                  aria-label="Paddock tools"
                >
                  <Link to="/paddock" onClick={() => setMenuOpen(false)}>
                    My paddock
                  </Link>
                  <Link
                    to="/history?tab=dna"
                    onClick={() => setMenuOpen(false)}
                  >
                    Driver DNA
                  </Link>
                  <Link
                    to="/history?tab=teams"
                    onClick={() => setMenuOpen(false)}
                  >
                    Team development
                  </Link>
                  <Link
                    to="/ghost-battle/latest/race"
                    onClick={() => setMenuOpen(false)}
                  >
                    Race Time Machine
                  </Link>
                  <button
                    onClick={() => {
                      setMenuOpen(false);
                      toolsButton.current?.focus();
                      window.dispatchEvent(new Event("toggle-search-overlay"));
                    }}
                  >
                    Search FrontWing <kbd>Ctrl K</kbd>
                  </button>
                  <button
                    onClick={() => {
                      toolsButton.current?.focus();
                      setMenuOpen(false);
                      setArchiveOpen(true);
                    }}
                  >
                    Investigation archive <kbd>Ctrl B</kbd>
                  </button>
                  <button
                    onClick={() => {
                      toolsButton.current?.focus();
                      window.dispatchEvent(
                        new Event("frontwing-open-auth-modal"),
                      );
                    }}
                  >
                    {user ? user.name || "Account" : "Sign in"}
                  </button>
                  <button
                    onClick={() => setMotionPaused((value) => !value)}
                    aria-pressed={motionPaused}
                  >
                    {motionPaused
                      ? "Resume visual motion"
                      : "Pause visual motion"}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>
      <div className="archive-layer" hidden={!archiveOpen}>
        <button
          className="archive-backdrop"
          aria-label="Close archive"
          tabIndex={-1}
          onClick={() => setArchiveOpen(false)}
        />
        <section
          ref={drawer}
          className="archive-panel"
          role="dialog"
          aria-modal="true"
          aria-label="Investigation archive and account"
        >
          <div className="archive-title">
            <span>Investigation archive</span>
            <button
              onClick={() => setArchiveOpen(false)}
              aria-label="Close investigation archive"
            >
              Close ×
            </button>
          </div>
          <Sidebar onNavigate={closeArchive} />
        </section>
      </div>
    </>
  );
}
