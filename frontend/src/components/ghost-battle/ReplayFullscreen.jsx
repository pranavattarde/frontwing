import { useEffect, useRef, useState } from "react";

export function ReplayFullscreen() {
  const target = useRef(null);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    function changed() {
      setExpanded(
        Boolean(
          document.fullscreenElement &&
            document.fullscreenElement === target.current,
        ),
      );
    }
    function escape(e) {
      if (
        e.key === "Escape" &&
        target.current?.classList.contains("replay-expanded")
      ) {
        target.current.classList.remove("replay-expanded");
        setExpanded(false);
      }
    }
    document.addEventListener("fullscreenchange", changed);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("fullscreenchange", changed);
      document.removeEventListener("keydown", escape);
      target.current?.classList.remove("replay-expanded");
    };
  }, []);
  async function toggle(e) {
    const panel =
      e.currentTarget.closest(
        "[data-replay-fullscreen],.replay-desk,.ev-replay",
      ) || e.currentTarget.closest(".replay-view");
    target.current = panel;
    if (document.fullscreenElement === panel) {
      await document.exitFullscreen();
      return;
    }
    if (panel.requestFullscreen && !expanded) {
      try {
        await panel.requestFullscreen();
        return;
      } catch {
        /* Some embedded and mobile browsers only allow video. */
      }
    }
    setExpanded(panel.classList.toggle("replay-expanded"));
  }
  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={expanded}
      aria-label={expanded ? "Exit fullscreen" : "Fullscreen"}
      className="replay-expand"
      title={expanded ? "Exit fullscreen" : "Fullscreen"}
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        aria-hidden="true"
      >
        <path
          d={
            expanded
              ? "M1 6h5V1m8 0v5h5M1 14h5v5m8 0v-5h5"
              : "M1 7V1h6m6 0h6v6M1 13v6h6m6 0h6v-6"
          }
        />
      </svg>
      <span>{expanded ? "Exit" : "Full screen"}</span>
    </button>
  );
}
