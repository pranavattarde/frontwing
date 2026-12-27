import { raceOutline } from "../track-relief/outline";

function Dial({ choice }) {
  return (
    <svg className="tour-dial" viewBox="-250 -250 500 500">
      {Array.from({ length: 96 }, (_, i) => (
        <path
          key={i}
          d={"M0 -230v" + (i % 8 ? 7 : 21)}
          stroke="currentColor"
          opacity={i % 8 ? 0.5 : 1}
          transform={"rotate(" + i * 3.75 + ")"}
        />
      ))}
      <circle r="201" fill="none" stroke="currentColor" strokeDasharray="1 9" />
      <path d="M-247 0h494M0-247v494" stroke="currentColor" strokeWidth=".5" />
      <circle
        r="237"
        pathLength="3"
        fill="none"
        stroke="var(--tour-accent)"
        strokeWidth="3"
        strokeDasharray=".9 2.1"
        transform={"rotate(" + (choice * 120 - 89) + ")"}
      />
    </svg>
  );
}

function Trace({ feature, choice }) {
  const outline = feature && raceOutline("", feature.name, feature.year);
  if (!outline) return null;
  return (
    <svg
      key={choice}
      className="tour-trace"
      viewBox={outline.viewBox}
      fill="none"
      strokeLinejoin="round"
    >
      <path
        d={outline.path}
        stroke="currentColor"
        strokeWidth="14"
        opacity=".11"
      />
      <path
        d={outline.path}
        stroke="currentColor"
        strokeWidth=".65"
        strokeDasharray="3 1"
        opacity=".43"
      />
      <path
        d={outline.path}
        stroke="var(--tour-accent)"
        strokeWidth="1.75"
        pathLength="1"
        strokeDasharray="1"
      />
    </svg>
  );
}

function Strakes() {
  return (
    <svg
      className="tour-strakes"
      viewBox="0 0 1200 480"
      fill="none"
      preserveAspectRatio="none"
    >
      {Array.from({ length: 27 }, (_, i) => (
        <path
          key={i}
          d={`M-40 ${380 + i * 2} Q340 ${10 + i * 21} 620 ${206 + i * 5} T1280 ${10 + i * 15}`}
          stroke="currentColor"
          strokeWidth={i % 6 === 0 ? 1.6 : 0.6}
          pathLength="1"
        />
      ))}
    </svg>
  );
}

export function Scenery({ index, feature, choice }) {
  return (
    <div className="tour-back" aria-hidden="true">
      <div className="tour-lane">
        <div className="tour-road">
          <i />
          <i />
          <i />
          <i />
          <i />
          <i />
        </div>
      </div>
      {index === 1 && <Trace feature={feature} choice={choice} />}
      {index === 2 && (
        <div className="tour-speed">
          <b />
          <b />
          <b />
          <b />
        </div>
      )}
      {(index === 3 || index === 4) && <Dial choice={choice} />}
      {index === 4 && <Strakes />}
      {index === 5 && (
        <div className="tour-finish">
          {Array.from({ length: 68 }, (_, i) => (
            <i key={i} />
          ))}
        </div>
      )}
      {index !== 0 && (
        <div className="tour-plate" key={index}>
          <span>0{index}</span>
        </div>
      )}
    </div>
  );
}
