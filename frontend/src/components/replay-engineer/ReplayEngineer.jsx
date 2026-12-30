import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { submitEngineerQuery } from "@/lib/api";
import { finishTurn } from "@/lib/pendingInvestigations";
import { explain, engineerRequest, stamp } from "./evidence.js";
import "./engineer.css";
import { ReadAnswer } from "./LocalSpeech";

const questions = [
  ["instant", "Compare inputs"],
  ["braking", "Find braking points"],
  ["pace", "Who gained over 200 m?"],
  ["sectors", "Biggest sector gap"],
];

export function VoiceInput({ onText, onPause }) {
  const Recognition =
    window.SpeechRecognition || window.webkitSpeechRecognition;
  const voice = useRef(null);
  const [status, setStatus] = useState("");
  useEffect(() => () => voice.current?.abort(), []);
  if (!Recognition || !("processLocally" in Recognition.prototype)) return null;
  function record() {
    if (voice.current) {
      voice.current.stop();
      return;
    }
    onPause?.();
    try {
      const rec = new Recognition();
      rec.processLocally = true;
      rec.lang = "en-US";
      rec.onresult = (e) => onText(e.results[0][0].transcript.slice(0, 650));
      rec.onend = () => {
        voice.current = null;
        setStatus((s) => (s === "Listening" ? "" : s));
      };
      rec.onerror = () =>
        setStatus("Local dictation unavailable. Type your question instead.");
      voice.current = rec;
      rec.start();
      setStatus("Listening");
    } catch {
      voice.current = null;
      setStatus("Local dictation unavailable. Type your question instead.");
    }
  }
  return (
    <>
      <button type="button" onClick={record}>
        {status === "Listening" ? "Stop dictation" : "Dictate on device"}
      </button>
      {status && <small role="status">{status}</small>}
    </>
  );
}

function EngineerPanel({ data, a, b, current, onSeek, onPause }) {
  const [kind, setKind] = useState("instant");
  const [question, setQuestion] = useState("");
  const [history, setHistory] = useState([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef(null);
  const thread = useRef(null);
  useEffect(() => () => request.current?.abort(), []);
  const notes = explain(kind, a, b, current);
  const choices = a.segment || b.segment ? questions.slice(0, 2) : questions;

  async function ask(e) {
    e.preventDefault();
    const text = question.trim();
    if (!text || busy) return;
    onPause?.();
    if (!localStorage.getItem("frontwing_token")) {
      window.dispatchEvent(new CustomEvent("frontwing-open-auth-modal"));
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    const { prompt, context } = engineerRequest(
      data,
      a,
      b,
      current,
      text,
      notes,
    );
    const id = thread.current || crypto.randomUUID();
    setError("");
    setBusy(true);
    try {
      const reply = await submitEngineerQuery(
        prompt,
        id,
        controller.signal,
        context,
      );
      if (controller.signal.aborted) return;
      if (
        reply.session_id &&
        data.session_id &&
        data.session_id !== reply.session_id
      ) {
        throw new Error(
          "The answer refers to a different event. It was excluded from this replay.",
        );
      }
      const answer =
        reply.final_answer ||
        reply.executive_summary ||
        reply.investigation_report?.["Executive Summary"];
      if (
        typeof answer !== "string" ||
        !answer.trim() ||
        ["backfilling", "in_progress", "backfill_in_progress"].includes(
          reply.status,
        )
      )
        throw new Error(
          "No analysis is available for this question yet. The local readings are still available.",
        );
      thread.current = reply.id || id;
      setHistory((list) =>
        [
          { question: text, time: current, answer, id: reply.id },
          ...list,
        ].slice(0, 4),
      );
      setQuestion("");
      window.dispatchEvent(new CustomEvent("frontwing-history-updated"));
    } catch (err) {
      if (!controller.signal.aborted) {
        finishTurn("engineer", id);
        setError(err.message || "Race Engineer is unavailable.");
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return (
    <>
      <div className="re-choices" role="group" aria-label="Replay analysis">
        {choices.map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={kind === value}
            onClick={() => {
              onPause?.();
              setKind(value);
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="re-brief">
        <section>
          <h3>
            Recorded evidence <span>{stamp(current)}</span>
          </h3>
          {notes.map((row, i) => (
            <div key={i} className="re-reading">
              <p>{row.text}</p>
              {Number.isFinite(row.time) && (
                <button type="button" onClick={() => onSeek(row.time)}>
                  {row.label} · {stamp(row.time)}
                </button>
              )}
            </div>
          ))}
          <small>
            {[...new Set([a.source, b.source].filter(Boolean))].join(" / ") ||
              "Recorded timing"}{" "}
            · {a.segment ? "Loaded race window" : "Independent lap clocks"} ·
            Values between samples are interpolated.
          </small>
        </section>
        <form onSubmit={ask}>
          <label htmlFor="replay-question">Ask the AI race engineer</label>
          <textarea
            id="replay-question"
            rows="2"
            maxLength={650}
            value={question}
            onFocus={() => onPause?.()}
            onChange={(e) => setQuestion(e.target.value)}
            disabled={busy}
            placeholder="How do their braking inputs differ here?"
          />
          <small>
            Includes this event, both drivers and the readings shown. AI
            questions are saved to your account.
          </small>
          <div className="re-ask">
            <button
              className="re-submit"
              disabled={busy || question.trim().length < 2}
            >
              {busy ? "Investigating…" : "Ask about this moment"}
            </button>
            {!busy && <VoiceInput onPause={onPause} onText={setQuestion} />}
          </div>
          {error && <p role="alert">{error}</p>}
        </form>
      </div>
      <div aria-live="polite">
        {history.map((turn, i) => (
          <article key={i} className="re-answer">
            <h3>{turn.question}</h3>
            <p>{turn.answer}</p>
            <ReadAnswer text={turn.answer} />
            <button type="button" onClick={() => onSeek(turn.time)}>
              Return to {stamp(turn.time)}
            </button>
            {turn.id && (
              <Link to={"/investigate/" + encodeURIComponent(turn.id)}>
                View AI investigation
              </Link>
            )}
          </article>
        ))}
      </div>
    </>
  );
}

export function ReplayEngineer({ data, focus, current, onSeek, onPause }) {
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState(null);
  const drivers = data.drivers || [];
  const a = drivers.find((d) => d.code === focus) || drivers[0];
  const rivals = drivers.filter((d) => d !== a);
  const b = rivals.find((d) => d.code === choice) || rivals[0];
  if (!a || !b) return null;
  return (
    <details
      className="re-engineer"
      onToggle={(e) => {
        setOpen(e.currentTarget.open);
        if (e.currentTarget.open) onPause?.();
      }}
    >
      <summary>
        Replay engineer{" "}
        <span>
          {a.code} / {b.code} · {stamp(current)}
        </span>
      </summary>
      {open && (
        <div className="re-interior">
          <div className="re-pair">
            <h2>Read the telemetry</h2>
            <label>
              Compare {a.code} with
              <select
                value={b.code}
                onChange={(e) => setChoice(e.target.value)}
              >
                {rivals.map((d) => (
                  <option key={d.code} value={d.code}>
                    {d.code} · {d.name || d.team_name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <EngineerPanel
            key={[data.session_id, a.code, b.code].join("/")}
            {...{ data, a, b, current, onSeek, onPause }}
          />
        </div>
      )}
    </details>
  );
}
