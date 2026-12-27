import { useState } from "react";
import { Link } from "react-router-dom";
import { FrontWingLogo } from "../components/FrontWingLogo";
import { Lettering } from "../components/studio/Lettering";
import { Chequers, parallax } from "../components/studio/RaceArt";

const surfaces = [
  ["Canvas", "--paper"],
  ["Panel", "--panel"],
  ["Raised", "--layer"],
  ["Divider", "--rule"],
  ["Ink", "--ink"],
  ["Race red", "--red"],
];
const compounds = [
  ["S", "Soft"],
  ["M", "Medium"],
  ["H", "Hard"],
  ["I", "Intermediate"],
  ["W", "Wet"],
];
const timing = [
  ["Session best", "Fastest sector in the session", "--fastest"],
  ["Personal best", "Fastest sector for this driver", "--success"],
  ["Slower sector", "Outside the driver’s best", "--warning"],
];

export function DesignSystemShowcase() {
  const [view, setView] = useState("Timing");
  const [question, setQuestion] = useState("");
  return (
    <main className="desk-reference">
      <header {...parallax}>
        <Chequers/>
        <p className="eyebrow">FrontWing / Interface reference</p>
        <h1><Lettering>The race desk.</Lettering></h1>
        <p>
          The colours, timing marks and controls used across the briefing,
          replay and strategy workspaces.
        </p>
      </header>
      <section>
        <h2>Identity</h2>
        <div className="reference-mark">
          <FrontWingLogo variant="mark" size={50} />
          <strong>FrontWing</strong>
        </div>
      </section>
      <section>
        <h2>Surfaces &amp; ink</h2>
        <div className="reference-swatches">
          {surfaces.map(([name, token]) => (
            <div key={token}>
              <i style={{ background: `var(${token})` }} />
              <strong>{name}</strong>
              <code>{token}</code>
            </div>
          ))}
        </div>
      </section>
      <section>
        <h2>Race notation</h2>
        <div className="reference-tabs" role="group" aria-label="Notation">
          {["Timing", "Tyres"].map((name) => (
            <button
              key={name}
              aria-pressed={view === name}
              onClick={() => setView(name)}
            >
              {name}
            </button>
          ))}
        </div>
        {view === "Timing" ? (
          <dl>
            {timing.map(([name, description, color]) => (
              <div key={name}>
                <dt style={{ color: `var(${color})` }}>{name}</dt>
                <dd>{description}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <dl>
            {compounds.map(([letter, name]) => (
              <div key={letter}>
                <dt>{letter}</dt>
                <dd>{name}</dd>
              </div>
            ))}
          </dl>
        )}
      </section>
      <section>
        <h2>Race Engineer input</h2>
        <label htmlFor="reference-query">Race question</label>
        <input
          id="reference-query"
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          placeholder="Compare two drivers at a Grand Prix"
          maxLength={2000}
        />
        {question.trim() ? (
          <Link
            className="reference-action"
            to={`/briefing?q=${encodeURIComponent(question.trim())}#race-engineer`}
          >
            Open in Race Engineer
          </Link>
        ) : (
          <button className="reference-action" disabled>
            Open in Race Engineer
          </button>
        )}
      </section>
    </main>
  );
}
