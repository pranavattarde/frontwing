import { Lettering } from "@/components/studio/Lettering";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Link, useLocation } from "react-router-dom";
import { FrontWingLogo } from "./FrontWingLogo";
import { Sidebar } from "./Sidebar";
import { getCurrentUser } from "@/lib/api";
import "./race-navigation.css";

const links = [
  ["/briefing", "Race briefing"],
  ["/ghost-battle", "Ghost Battle"],
  ["/strategy", "Strategy Engineer"],
  ["/briefing#race-engineer", "Race Engineer"],
];

const paddockLinks = [
  ["/paddock", "My paddock"],
  ["/history?tab=dna", "Driver DNA"],
  ["/history?tab=teams", "Team development"],
  ["/ghost-battle/latest/race", "Race Time Machine"],
];

// The hit areas stay flat. Only the type and the surfaces inside them move.
function lean(event) {
  if (
    event.pointerType !== "mouse" ||
    document.documentElement.dataset.motion === "paused" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  )
    return;
  const node = event.currentTarget;
  const { x, y, width, height } = node.getBoundingClientRect();
  node.style.setProperty(
    "--nav-yaw",
    (16 * ((event.clientX - x) / width - 0.5)).toFixed(2) + "deg",
  );
  node.style.setProperty(
    "--nav-pitch",
    (14 * (0.5 - (event.clientY - y) / height)).toFixed(2) + "deg",
  );
}

function NavigationRail() {
  const location = useLocation();
  const nav = useRef(null);
  const inBriefing = /^\/briefing\/?$/.test(location.pathname);
  const engineer =
    (inBriefing &&
      (location.hash === "#race-engineer" ||
        new URLSearchParams(location.search).has("q"))) ||
    location.pathname.startsWith("/investigate/");

  // Measure the actual label widths, including after the display font loads.
  useLayoutEffect(() => {
    const host = nav.current;
    const update = () => {
      const active = host.querySelector("[aria-current]");
      host.style.setProperty("--line-width", (active?.offsetWidth ?? 0) + "px");
      if (active) host.style.setProperty("--line-x", active.offsetLeft + "px");
    };
    update();
    if (!window.ResizeObserver) {
      window.addEventListener("resize", update);
      return () => window.removeEventListener("resize", update);
    }
    const observer = new ResizeObserver(update);
    observer.observe(host);
    host.querySelectorAll("a").forEach((item) => observer.observe(item));
    return () => observer.disconnect();
  }, [location.pathname, engineer]);

  return (
    <nav ref={nav} className="desk-nav" aria-label="Main navigation">
      {links.map(([to, label]) => {
        const active =
          to === "/briefing"
            ? (inBriefing && !engineer) || location.pathname.startsWith("/race/")
            : to.includes("#")
              ? engineer
              : location.pathname.startsWith(to);
        return (
          <Link
            key={to}
            to={to}
            aria-current={active ? "page" : undefined}
            onPointerMove={lean}
            onClick={() => {
              if (to.includes("#") && location.hash === "#race-engineer")
                document.querySelector("#race-engineer input")?.focus();
            }}
          >
            <span className="nav-drum">
              <Lettering>{label}</Lettering>
              <span aria-hidden="true" className="nav-drum-face">
                {label}
              </span>
            </span>
          </Link>
        );
      })}
    </nav>
  );
}

function PaddockHeading() {
  return (
    <div className="paddock-heading" aria-hidden="true" onPointerMove={lean}>
      <strong>Paddock</strong>
      <div className="paddock-wing">
        {[0, 1, 2].map((i) => (
          <svg key={i} viewBox="0 0 176 32" style={{ "--level": i }}>
            <path
              fill="currentColor"
              d="M2 0 72 8l8 5h16l8-5 70-8v12l-69 10-9 6H80l-9-6L2 12z"
            />
            <path
              fill="#101113"
              opacity=".4"
              d="M2 9 71 19l9 6h16l9-6 69-10v3l-69 10-9 6H80l-9-6L2 12z"
            />
          </svg>
        ))}
      </div>
    </div>
  );
}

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
  const toolsPanel = useRef(null);
  const focusOnOpen = useRef(null);
  const drawer = useRef(null);
  const previousFocus = useRef(null);
  const closeArchive = useCallback(() => setArchiveOpen(false), []);

  useEffect(() => {
    setMenuOpen(false);
    setArchiveOpen(false);
  }, [location.pathname, location.hash]);

  useLayoutEffect(() => {
    if (!menuOpen) return;
    toolsPanel.current.scrollTop = 0;
    if (focusOnOpen.current !== null) {
      const items = [...toolsPanel.current.querySelectorAll("a,button")];
      items.at(focusOnOpen.current)?.focus();
      focusOnOpen.current = null;
    }
  }, [menuOpen]);

  function stepMenu(event) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const { key, target } = event;
    const trigger = target === toolsButton.current;
    const step = key === "ArrowDown" ? 1 : key === "ArrowUp" ? -1 : 0;
    if (!step && (trigger || !["Home", "End"].includes(key))) return;
    event.preventDefault();
    const edge = key === "End" || key === "ArrowUp" ? -1 : 0;
    if (!menuOpen) {
      focusOnOpen.current = edge;
      setMenuOpen(true);
      return;
    }
    const items = [...toolsPanel.current.querySelectorAll("a,button")];
    const next =
      trigger || !step ? edge : (items.indexOf(target) + step) % items.length;
    items.at(next)?.focus();
  }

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
          <Link
            className="desk-brand"
            to="/"
            aria-label="FrontWing home"
            onPointerMove={lean}
          >
            <span className="nav-badge" aria-hidden="true">
              <FrontWingLogo variant="mark" size={32} />
              <FrontWingLogo variant="mark" size={32} />
              <FrontWingLogo variant="mark" size={32} />
            </span>
            <span>
              <Lettering>FrontWing</Lettering>
            </span>
          </Link>
          <NavigationRail />
          <div className="desk-utilities">
            <fw-appearance />
            <div className="desk-tools" ref={toolsMenu} onKeyDown={stepMenu}>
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
                onPointerMove={lean}
              >
                <span className="nav-blades" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
              </button>
              <nav
                ref={toolsPanel}
                id="desk-tools-menu"
                className="desk-tools-menu"
                aria-label="Paddock tools"
                aria-hidden={!menuOpen}
                inert={menuOpen ? undefined : ""}
              >
                <PaddockHeading />
                {paddockLinks.map(([to, label], index) => (
                  <Link key={to} to={to} onClick={() => setMenuOpen(false)}>
                    <small aria-hidden="true">0{index + 1}</small>
                    <span>{label}</span>
                  </Link>
                ))}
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
                  <span>
                    {motionPaused
                      ? "Resume visual motion"
                      : "Pause visual motion"}
                  </span>
                  <span className="nav-motion" aria-hidden="true" />
                </button>
              </nav>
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
