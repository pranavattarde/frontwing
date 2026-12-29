import { useEffect, useRef, useState } from "react";
import { GarageShowcar } from "../GarageRoster";
import { CarControls } from "../../studio/CarControls";
import "./grid-preview.css";

const angles = [
  { label: "Studio", yaw: 54, pitch: 13 },
  { label: "Side", yaw: 90, pitch: 3 },
  { label: "Front", yaw: 0, pitch: 6 },
  { label: "Top", yaw: 90, pitch: 90 },
];

function useStudio(canvas, name, paint, view) {
  const [studio, setStudio] = useState(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const node = canvas.current;
    if (
      navigator.connection?.saveData ||
      !window.WebGL2RenderingContext ||
      !window.ResizeObserver ||
      !window.IntersectionObserver
    )
      return;
    const life = new AbortController();
    let disposed = false;
    let instance;
    const fallback = () => {
      if (!disposed) setReady(false);
    };
    async function load() {
      try {
        const { createStudio } = await import("./studio");
        if (disposed) return;
        instance = await createStudio(node, fallback, life.signal);
        if (disposed) return instance.dispose();
        setStudio(instance);
      } catch {
        fallback();
      }
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      load();
    });
    observer.observe(node);
    return () => {
      disposed = true;
      life.abort();
      observer.disconnect();
      instance?.dispose();
      setStudio(null);
      setReady(false);
    };
  }, [canvas]);

  useEffect(() => {
    // The session catalogue and roster can take longer than the mesh.
    // Keep one orbit and one renderer while the selected entry changes.
    if (studio) setReady(studio.setTeam(name, paint));
  }, [studio, name, paint]);

  useEffect(() => {
    if (studio && ready) studio.aim(view.yaw, view.pitch, Boolean(view.label));
  }, [studio, ready, view]);
  return ready && studio ? studio.parts : null;
}

export default function GridPreview({ team, race, round }) {
  const name = team?.name || team?.team_name;
  const paint = team?.color || team?.team_color || "#bd3337";
  const [view, setView] = useState(angles[0]);
  const canvas = useRef(null);
  const drag = useRef(null);
  const parts = useStudio(canvas, name, paint, view);
  const ready = !!parts;

  function rotate(yaw) {
    setView({ yaw: ((Math.round(yaw) % 360) + 360) % 360, pitch: 13 });
  }
  function startDrag(event) {
    if (!ready || !event.isPrimary || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      yaw: view.yaw,
    };
  }
  function orbit(event) {
    const start = drag.current;
    if (!start || start.id !== event.pointerId) return;
    const dx = event.clientX - start.x;
    if (Math.hypot(dx, event.clientY - start.y) <= 5) return;
    rotate(start.yaw + (dx / event.currentTarget.clientWidth) * 320);
  }
  function steer(event) {
    const step = event.shiftKey ? 1 : 10;
    const keys = {
      ArrowLeft: view.yaw - step,
      ArrowDown: view.yaw - step,
      ArrowRight: view.yaw + step,
      ArrowUp: view.yaw + step,
      Home: 0,
      End: 359,
    };
    if (!Object.hasOwn(keys, event.key)) return;
    event.preventDefault();
    rotate(keys[event.key]);
  }

  return (
    <figure
      className="grid-preview"
      data-ready={ready}
      style={{
        "--orbit-tilt": Math.sin((view.yaw * Math.PI) / 180) * 8 + "deg",
      }}
    >
      <figcaption>
        <strong>{name || "FrontWing"}</strong>
        <span>
          {round ? "R" + String(round).padStart(2, "0") + " / " : ""}
          {race || "Garage"}
        </span>
      </figcaption>
      <div className="grid-preview-stage">
        <div className="grid-preview-road" aria-hidden="true">
          <i />
          <i />
          <i />
        </div>
        <span className="grid-preview-number" aria-hidden="true">
          {round ? String(round).padStart(2, "0") : "GP"}
        </span>
        {!ready &&
          (name ? (
            <GarageShowcar team={team} />
          ) : (
            <img src="/studio/view-0.webp" alt="" width="1620" height="783" />
          ))}
        <canvas
          ref={canvas}
          aria-hidden={!ready}
          role="slider"
          aria-label="Rotate car"
          aria-valuemin={0}
          aria-valuemax={359}
          aria-valuenow={view.yaw}
          aria-valuetext={
            (view.label ? view.label + ", " : "") + view.yaw + " degrees"
          }
          tabIndex={ready ? 0 : -1}
          onPointerDown={startDrag}
          onPointerMove={orbit}
          onLostPointerCapture={() => {
            drag.current = null;
          }}
          onKeyDown={steer}
        />
      </div>
      <div className={ready ? "grid-preview-toolbar" : ""}>
        {parts && <CarControls parts={parts} />}
        <div className="grid-preview-controls">
          {ready ? (
            <>
              <span aria-hidden="true">
                <span>{String(view.yaw).padStart(3, "0")}° / </span>Drag
                <span> to orbit</span>
              </span>
              <div role="group" aria-label="Car camera angles">
                {angles.map((angle, index) => (
                  <button
                    key={angle.label}
                    type="button"
                    aria-pressed={angle === view}
                    onClick={() => {
                      parts.wide();
                      setView(angle);
                    }}
                  >
                    <span aria-hidden="true">0{index + 1}</span>
                    {angle.label}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <span>Garage / Static view</span>
          )}
        </div>
      </div>
    </figure>
  );
}
