import { useEffect, useRef, useState } from "react";

export function useTeamRadio() {
  const [voice, setVoice] = useState(null);
  const [speaking, setSpeaking] = useState(false);
  const [failed, setFailed] = useState(false);
  const owner = useRef(null);
  const synth = window.speechSynthesis;
  function stop() {
    if (owner.current) {
      owner.current = null;
      synth.cancel();
      setSpeaking(false);
    }
  }
  useEffect(() => {
    if (!synth || !window.SpeechSynthesisUtterance) return;
    const update = () =>
      setVoice(
        synth
          .getVoices()
          .find((v) => v.localService && /^en(-|$)/i.test(v.lang)) || null,
      );
    const hide = () => {
      if (document.hidden && owner.current) {
        owner.current = null;
        synth.cancel();
        setSpeaking(false);
      }
    };
    update();
    synth.addEventListener("voiceschanged", update);
    document.addEventListener("visibilitychange", hide);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      synth.removeEventListener("voiceschanged", update);
      if (owner.current) {
        owner.current = null;
        synth.cancel();
      }
    };
  }, [synth]);
  function read(text) {
    if (!voice || !text) return;
    stop();
    const line = new SpeechSynthesisUtterance(text.slice(0, 1400));
    owner.current = line;
    line.voice = voice;
    line.lang = voice.lang;
    line.rate = 1;
    setSpeaking(true);
    setFailed(false);
    line.onend = line.onerror = (e) => {
      if (owner.current !== line) return;
      setSpeaking(false);
      owner.current = null;
      if (e.type === "error" && !["canceled", "interrupted"].includes(e.error))
        setFailed(true);
    };
    synth.speak(line);
  }
  return { available: !!voice, speaking, failed, read, stop };
}

export function ReadAnswer({ text }) {
  const radio = useTeamRadio();
  if (!radio.available) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => (radio.speaking ? radio.stop() : radio.read(text))}
      >
        {radio.speaking ? "Stop reading" : "Read answer aloud"}
      </button>
      {radio.failed && <small role="status">Voice playback unavailable.</small>}
    </>
  );
}
