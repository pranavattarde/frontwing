import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigationType } from "react-router-dom";
import { cachedFeature, fetchFeaturedRace } from "@/lib/featuredRace";
import { usePublication } from "@/lib/publication";
import { Lettering } from "@/components/studio/Lettering";
import { CarControls } from "@/components/studio/CarControls";
import { StartLights } from "@/components/landing/StartLights";
import { directTour } from "@/components/landing/director";
import { stations } from "@/components/landing/sequence";
import { Scenery } from "@/components/landing/Scenery";
import "@/components/landing/landing.css";
import "@/components/landing/lab.css";

const compounds = ["Soft", "Medium", "Hard"];
const questions = [
  "Where did the lead change in the latest race?",
  "Who gained the most through the pit stops?",
  "How did the winner manage their tyres?",
];
const chapters = [
  null,
  ["Race briefing", "Read the", "race.", "Open briefing", "/briefing"],
  ["Ghost Battle", "Chase a", "ghost.", "Start a battle", "/ghost-battle"],
  [
    "Strategy Engineer",
    "Box now",
    "or stay out?",
    "Test a pit call",
    "/strategy",
  ],
  [
    "Race Engineer",
    "Ask the",
    "pit wall.",
    "Open question",
    "/briefing#race-engineer",
  ],
  ["My paddock", "Follow", "your grid.", "Build my paddock", "/paddock"],
];
const actions = [
  "Spin the wheels",
  "Change timing lap",
  "Move the ghost car",
  "Change tyre compound",
  "Next race question",
  "Spin the wheels",
];
const modes = ["Side by side", "Staggered"];
let seenLaunch = false;
let returnVisit;
function quietMotion() {
  return (
    document.documentElement.dataset.motion === "paused" ||
    matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}
function loadFeature(_key, signal) {
  return fetchFeaturedRace(
    AbortSignal.any([signal, AbortSignal.timeout(45000)]),
  );
}

function Action({ to, children }) {
  return (
    <Link to={to} className="tour-link">
      <Lettering>{children}</Lettering>
      <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
        <path
          d="M3 17 17 3M4 3h13v13"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.3"
        />
      </svg>
    </Link>
  );
}

function Toggle({ items, choice, select, name }) {
  return (
    <div className="tour-switch" role="group" aria-label={name}>
      {items.map((label, i) => (
        <button
          key={label}
          type="button"
          aria-pressed={choice === i}
          onClick={() => select(i)}
        >
          {name === "Tyre compound" && <i aria-hidden="true" data-tyre={i} />}
          {label}
        </button>
      ))}
    </div>
  );
}

function hasTiming(feature) {
  const points = feature?.crossings;
  return Boolean(
    feature?.moment &&
    points?.length > 1 &&
    points[0].lap !== points.at(-1).lap &&
    [points[0].lead, points.at(-1).lead].every(Number.isFinite),
  );
}

function Description({ children }) {
  return (
    <p>
      {children.split(/(\s+)/).map((word, i) =>
        i % 2 ? (
          word
        ) : (
          <span className="tour-term" key={i}>
            {word}
          </span>
        ),
      )}
    </p>
  );
}

function Moment({ feature, choice, select }) {
  const moment = feature?.moment;
  if (!moment)
    return (
      <p>
        Explore the classified result, tyre stints and lap times. Open a turning
        point to see how the order changed.
      </p>
    );
  const points = feature.crossings || [];
  const end = points.at(-1),
    start = points[0];
  if (!hasTiming(feature))
    return (
      <p>
        Compare the gaps between {moment.a} and {moment.b} across laps{" "}
        {moment.first} to {moment.last}.
      </p>
    );
  const measured = choice ? end : start;
  const leader = measured.lead > 0 ? moment.a : moment.b;
  const names = feature.surnames || {};
  return (
    <>
      <Description>{`${feature.stale ? "Saved timing · " : ""}${feature.year} ${feature.name}. See how ${names[moment.a] || moment.a} moved ahead of ${names[moment.b] || moment.b}${moment.kind === "pit" ? " through the pit stops" : ""}.`}</Description>
      <div className="tour-laps">
        <Toggle
          name="Lap at the timing line"
          items={["Lap " + start.lap, "Lap " + end.lap]}
          choice={choice}
          select={select}
        />
        <output>
          {measured.lead === 0
            ? "Level"
            : leader + " ahead by " + Math.abs(measured.lead).toFixed(3) + " s"}
        </output>
      </div>
    </>
  );
}

function Chapter({ index, feature, choice, select }) {
  const [label, first, second, action, path] = chapters[index];
  const url =
    index === 4
      ? "/briefing?q=" +
        encodeURIComponent(questions[choice]) +
        "#race-engineer"
      : path;
  return (
    <section className="tour-copy" aria-labelledby="tour-title">
      <div className="tour-rubric">
        <b>0{index}</b> / {label}
      </div>
      <h2 id="tour-title">
        <Lettering>{first}</Lettering>{" "}
        <em>
          <Lettering delay={65}>{second}</Lettering>
        </em>
      </h2>
      {index === 1 && (
        <Moment feature={feature} choice={choice} select={select} />
      )}
      {index === 2 && (
        <>
          <Description>
            Put two laps on the same clock. Scrub by distance to see who brakes
            later and who gets back on the throttle first.
          </Description>
          <Toggle
            name="Ghost car spacing"
            items={modes}
            choice={choice}
            select={select}
          />
        </>
      )}
      {index === 3 && (
        <>
          <Description>
            Move a pit stop, change the compound and compare the projected gap
            with the race that actually happened.
          </Description>
          <Toggle
            name="Tyre compound"
            items={compounds}
            choice={choice}
            select={select}
          />
        </>
      )}
      {index === 4 && (
        <>
          <Description>
            Take a question to Race Engineer. Follow the answer back to the
            timings and laps behind it.
          </Description>
          <button
            className="tour-question"
            type="button"
            onClick={() => select((choice + 1) % questions.length)}
            title="Next example question"
          >
            <span>“{questions[choice]}”</span>
            <b>0{choice + 1} / 03</b>
          </button>
        </>
      )}
      {index === 5 && (
        <>
          <Description>
            Keep your drivers, teams and saved comparisons together. Follow
            driving styles and team pace through the season.
          </Description>
          <div className="tour-tools">
            <Link to="/history?tab=dna">Driver DNA</Link>
            <Link to="/history?tab=teams">Team development</Link>
            <Link to="/ghost-battle/latest/race">Race Time Machine</Link>
          </div>
        </>
      )}
      <Action to={url}>{action}</Action>
    </section>
  );
}

function GridStart({ replay, quiet, director, parts }) {
  const [mode, setMode] = useState("");
  const [speed, setSpeed] = useState(210);
  const [cut, setCut] = useState(52);
  const [angle, setAngle] = useState(11);
  const wind = mode === "air";
  const wing = mode === "front";
  const level = wing ? angle / 18 : wind ? speed / 340 : cut / 100;
  const controlName = wing
    ? "Flap angle"
    : wind
      ? "Wind speed"
      : "Scan position";
  const lastButton = useRef();
  const close = () => {
    setMode("");
    lastButton.current?.focus({ preventScroll: true });
  };
  function toggle(event, next) {
    lastButton.current = event.currentTarget;
    setMode(mode === next ? "" : next);
  }
  useLayoutEffect(() => {
    director.current?.examine(mode, level);
  }, [director, mode, level]);
  useEffect(() => {
    const escape = (event) => {
      if (event.key === "Escape") {
        if (mode) close();
        else parts?.reset();
      }
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [mode, parts]);
  return (
    <>
      <div className="tour-mast">
        <span>
          <i />
          Formula 1 analysis
        </span>
        <div className="lab-switch" role="group" aria-label="Explore the car">
          <button
            type="button"
            className="lab-wing"
            aria-pressed={wing}
            onClick={(e) => toggle(e, "front")}
          >
            <svg viewBox="0 0 34 20" aria-hidden="true">
              <path d="M15 2h4l1 12h-6zM1 7v11l13-2m6 0 13 2V7M1 9l12 1.5M1 13h12M21 10.5 33 9M21 13h12" />
            </svg>
            Front wing
          </button>
          <button
            type="button"
            aria-pressed={wind}
            onClick={(e) => toggle(e, "air")}
          >
            <svg viewBox="0 0 26 18" aria-hidden="true">
              <path d="M1 6C11 6 9 1 16 1H25M1 10C10 10 10 5 17 5H22M1 14C11 14 13 11 16 11H25M16 15H22" />
            </svg>
            Wind tunnel
          </button>
          <button
            type="button"
            aria-pressed={mode === "scan"}
            onClick={(e) => toggle(e, "scan")}
          >
            <svg viewBox="0 0 24 20" aria-hidden="true">
              <path d="M7 3H3V7M17 3H21V7M3 13V17H7M17 17H21V13M12 0V20M5 11H9M15 8H19" />
            </svg>
            Cutaway
          </button>
        </div>
        {!quiet && (
          <button
            type="button"
            onClick={replay}
            aria-label="Replay starting lights"
          >
            <svg
              width="15"
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <path d="M3 3v6h6M3 9a7.25 7.25 0 1 1 1.4 5" />
            </svg>
            Replay start
          </button>
        )}
      </div>
      <h1 className="tour-wordmark">
        <Lettering>FrontWing</Lettering>
      </h1>
      {parts && !mode && (
        <div className="tour-mechanisms">
          <span>Drag to rotate · Tap a part</span>
          <CarControls parts={parts} />
        </div>
      )}
      <div className="tour-kickoff">
        <Description>
          Replay the battles, compare laps and test pit calls with real Formula
          1 race data.
        </Description>
        <Action to="/briefing">Open FrontWing</Action>
      </div>
      {mode && (
        <div className="lab-console" data-experiment={mode}>
          <label htmlFor="lab-setting">
            {controlName}
            <output htmlFor="lab-setting">
              {wing ? angle : wind ? speed : cut}
              <small>{wing ? "°" : wind ? "km/h" : "%"}</small>
            </output>
          </label>
          <div>
            <input
              id="lab-setting"
              aria-label={controlName}
              type="range"
              min="0"
              max={wing ? 18 : wind ? 340 : 100}
              step={wind ? 5 : 1}
              value={wing ? angle : wind ? speed : cut}
              aria-valuetext={
                wing
                  ? angle + " degrees of flap travel"
                  : wind
                    ? speed + " kilometres per hour"
                    : cut + " percent from the nose"
              }
              onChange={(event) =>
                (wing ? setAngle : wind ? setSpeed : setCut)(
                  Number(event.target.value),
                )
              }
              style={{ "--level": level * 100 + "%" }}
            />
            <span>
              {wing ? "Low drag" : wind ? "Illustrative airflow" : "Nose"}
            </span>
            <span>
              {wing
                ? "More front load"
                : wind
                  ? speed === 0
                    ? "Stopped"
                    : speed < 180
                      ? "Wings loaded"
                      : speed < 310
                        ? "Flaps adjusting"
                        : "Low drag"
                  : "Rear wing"}
            </span>
          </div>
          <button type="button" aria-label="Close car view" onClick={close}>
            <svg
              width="20"
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <path d="M3 3 17 17M17 3 3 17" />
            </svg>
          </button>
        </div>
      )}
      {wing && <FrontWingProfile angle={angle} />}
    </>
  );
}

function FrontWingProfile({ angle }) {
  return (
    <div className="wing-profile">
      <div>
        <h2>Front wing</h2>
        <p>
          Raising the flaps turns more air upwards. That pushes the front tyres
          harder into the track and increases drag.
        </p>
      </div>
      <figure>
        <svg viewBox="0 -18 204 94" aria-hidden="true">
          <path
            d="M4 65H200M120 8V68M3 46H198"
            fill="none"
            stroke="currentColor"
            opacity=".4"
            strokeDasharray="3 5"
          />
          <path
            d="M8 56C7 43 68 44 113 43Q55 51 41 59Q9 67 8 56Z"
            fill="currentColor"
          />
          <g transform={`rotate(${-angle} 120 43)`}>
            <path
              d="M118 38Q143 32 197 16Q175 29 126 47C114 51 108 41 118 38Z"
              fill="#ff4836"
            />
            <path
              d="M119 30 Q158 22 198 9"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.25"
            />
          </g>
          <circle
            cx="120"
            cy="43"
            r="3.1"
            fill="#12141c"
            stroke="currentColor"
          />
        </svg>
        <figcaption>Flap travel · Illustrative airflow</figcaption>
      </figure>
    </div>
  );
}

function Rail({ index, go }) {
  return (
    <nav className="tour-rail" aria-label="Explore FrontWing">
      <button
        type="button"
        onClick={() => go(index === 5 ? 0 : index + 1)}
        className="tour-next"
      >
        <svg
          viewBox="0 0 21 25"
          width="18"
          height="22"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          aria-hidden="true"
        >
          <path d="m2 4 8.5 8L19 4M2 13l8.5 8L19 13" />
        </svg>
        <span>
          {index === 5
            ? "Back to start"
            : index === 0
              ? "Scroll to explore"
              : "Next chapter"}
        </span>
      </button>
      <div>
        {stations.map((name, i) => (
          <button
            key={name}
            type="button"
            aria-current={i === index ? "step" : undefined}
            aria-label={"Go to " + name}
            onClick={() => go(i)}
          >
            <small>{i === 0 ? "00" : "0" + i}</small>
            <span>{name}</span>
          </button>
        ))}
      </div>
      <Link className="tour-enter" to="/briefing">
        Race briefing <b aria-hidden="true">↗</b>
      </Link>
    </nav>
  );
}

export function Landing() {
  const root = useRef(null),
    director = useRef(null);
  const { key } = useLocation();
  const navigation = useNavigationType();
  const [visit] = useState(() =>
    navigation === "POP" && key === returnVisit?.key ? returnVisit : null,
  );
  const [quiet, setQuiet] = useState(quietMotion);
  const [intro, setIntro] = useState(
    () => key === "default" && !seenLaunch && !quietMotion(),
  );
  const [index, goTo] = useState(visit?.chapter || 0);
  const [parts, setParts] = useState(null);
  const [options, setOptions] = useState(visit?.options || [0, 0, 1, 0, 0, 0]);
  const choices = useRef(options);
  const data = usePublication("feature", loadFeature);
  const record = data.value || (data.error && cachedFeature());
  const feature = record && data.error ? { ...record, stale: true } : record;
  const choice = options[index];
  const select = (value) =>
    setOptions((old) => old.map((option, n) => (n === index ? value : option)));
  useLayoutEffect(() => {
    const tour = directTour(root.current, goTo, visit?.chapter || 0);
    director.current = tour;
    setParts(tour.mechanics);
    return () => {
      returnVisit = {
        key,
        chapter: tour.currentChapter(),
        options: choices.current,
      };
      tour.destroy();
    };
  }, [key, visit]);
  useEffect(() => {
    seenLaunch = true;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setQuiet(quietMotion());
    window.addEventListener("frontwing-motion-changed", update);
    reduced.addEventListener("change", update);
    return () => {
      window.removeEventListener("frontwing-motion-changed", update);
      reduced.removeEventListener("change", update);
    };
  }, []);
  useLayoutEffect(() => {
    choices.current = options;
    director.current.choose(choice);
  }, [choice, options]);
  function lightsOut() {
    setIntro(false);
    director.current.launch();
  }
  return (
    <main
      className="tour"
      ref={root}
      data-chapter={index}
      data-choice={choice}
      data-start={intro ? "waiting" : "running"}
      data-quiet={quiet}
      aria-label="Explore FrontWing"
    >
      {intro && <StartLights onFinish={lightsOut} quiet={quiet} />}
      <div className="tour-stage">
        <div className="tour-scene">
          <Scenery index={index} feature={feature} choice={choice} />
          {!index ? (
            <GridStart
              replay={() => setIntro(true)}
              quiet={quiet}
              director={director}
              parts={parts}
            />
          ) : (
            <Chapter
              key={index}
              index={index}
              choice={choice}
              select={select}
              feature={feature}
            />
          )}
          <img
            src="/studio/view-0.webp"
            alt=""
            className="tour-still"
            fetchpriority="high"
          />
          {index === 2 && (
            <img
              src="/studio/view-0.webp"
              alt=""
              className="tour-still tour-double"
            />
          )}
          <canvas aria-hidden="true" />
          <button
            type="button"
            className="tour-control"
            aria-label={
              quiet && (index === 0 || index === 5)
                ? "Rotate car"
                : actions[index]
            }
            disabled={index === 1 && !hasTiming(feature)}
            onClick={(e) => {
              if (!director.current.activate(e)) return;
              if (index === 1 || index === 2) select(1 - choice);
              if (index === 3 || index === 4) select((choice + 1) % 3);
            }}
          />
        </div>
        <Rail index={index} go={(i) => director.current.go(i)} />
      </div>
    </main>
  );
}
