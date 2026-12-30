import { useEffect, useRef } from "react";
import * as THREE from "three";
import { attachPreview } from "./garageStage";
import "./garage.css";

const plates = import.meta.glob("./stills/*.webp", {
  eager: true,
  import: "default",
  query: "?url",
});

function constructorSlug(team) {
  const slug = team
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return slug === "rb-f1-team" ? "racing-bulls" : slug;
}
function stillFor(team, color, code, number) {
  const slug = constructorSlug(team);
  const file = [
    slug,
    color.slice(1).toLowerCase(),
    code?.toLowerCase() || "car",
    number ?? "x",
  ].join("-");
  return plates["./stills/" + file + ".webp"];
}

export function GarageShowcar({ team }) {
  const name = team?.name || team?.team_name || "";
  const plate = stillFor(name, team?.color || team?.team_color || "#aaaaaa");
  return (
    <img
      src={plate || "/garage/chassis.webp"}
      alt=""
      width="600"
      height="255"
    />
  );
}

// The race archive has team and driver names but doesn't always publish
// paint or number. Only use a pre-rendered plate if both identities match.
export function garageArtwork(team, code) {
  if (!team) return null;
  const slug = constructorSlug(team);
  const key = (code || "car").toLowerCase();
  for (const [file, url] of Object.entries(plates)) {
    const match = file.match(
      /^\.\/stills\/(.+)-([a-f0-9]{6})-([a-z0-9]+)-(x|\d+)\.webp$/,
    );
    if (match && match[1] === slug && match[3] === key)
      return {
        url,
        color: "#" + match[2],
        number: match[4] === "x" ? undefined : Number(match[4]),
      };
  }
  return null;
}

export function GaragePreview({ kind, team, color, code, number }) {
  const canvas = useRef(null);
  const plate = stillFor(team, color, code, number);
  useEffect(
    () =>
      attachPreview(canvas.current, { kind, team, color, code, number, plate }),
    [kind, team, color, code, number, plate],
  );
  const hsl = new THREE.Color(color || "#bd3337").getHSL({});
  return (
    <span aria-hidden="true" className={"garage-preview garage-" + kind}>
      <img
        src={
          plate ||
          (kind === "car" ? "/garage/chassis.webp" : "/garage/helmet.webp")
        }
        alt=""
        decoding="async"
        loading="lazy"
        style={
          plate
            ? undefined
            : {
                filter:
                  "hue-rotate(" +
                  Math.round(hsl.h * 360) +
                  "deg) saturate(" +
                  hsl.s +
                  ")",
              }
        }
      />
      <canvas ref={canvas} />
    </span>
  );
}

export function GarageRoster({ teams, selected, onTeam, onDriver }) {
  return (
    <div className="garage-roster">
      {teams.map((team) => {
        const name = team.name || team.team_name;
        const displayName = name.replace(
          /-AMG Petronas F1 Team| Formula 1 Team| F1 Team$/gi,
          "",
        );
        const color = team.color || team.team_color || "#bd3337";
        const count = team.drivers.filter((d) =>
          selected.includes(d.code),
        ).length;
        const all = count > 0 && count === team.drivers.length;
        const slug = name.toLowerCase().replace(/[^a-z0-9]/g, "-");
        return (
          <article
            key={team.id || name}
            className="garage-entry"
            style={{ "--constructor-paint": color }}
            data-picked={count > 0}
          >
            <button
              type="button"
              className="garage-constructor"
              id={"team-card-" + slug}
              aria-label={"Select " + name + " drivers"}
              aria-pressed={all || (count ? "mixed" : false)}
              onClick={() => onTeam(team)}
            >
              <span className="garage-heading">
                <strong title={name}>{displayName}</strong>
                <span className="garage-count">
                  {count} / {team.drivers.length}
                </span>
              </span>
              <GaragePreview kind="car" team={name} color={color} />
            </button>
            <div className="garage-drivers">
              {team.drivers.map((driver) => {
                const picked = selected.includes(driver.code);
                return (
                  <button
                    type="button"
                    key={driver.code}
                    id={"driver-card-" + driver.code.toLowerCase()}
                    className="garage-seat"
                    aria-pressed={picked}
                    aria-label={"Select " + (driver.name || driver.code)}
                    onClick={() => onDriver(driver.code)}
                  >
                    <GaragePreview
                      kind="driver"
                      team={name}
                      color={color}
                      code={driver.code}
                      number={driver.number}
                    />
                    <span className="garage-driver-copy">
                      <span className="garage-driver-code">
                        {driver.code}{" "}
                        {driver.number != null && (
                          <small>#{driver.number}</small>
                        )}
                      </span>
                      <span className="garage-surname">
                        {driver.last_name || driver.name}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </article>
        );
      })}
    </div>
  );
}
