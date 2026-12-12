import { useState } from "react";
import { Link } from "react-router-dom";
import { ShareLink } from "../RaceEvidence";
import { preferences, savePreferences } from "./preferences";
export function MomentActions({ href, label, pause }) {
  const [saved, setSaved] = useState("");
  const [error, setError] = useState(false);
  function bookmark() {
    const p = preferences();
    const ok = savePreferences({
      ...p,
      saved: [
        { url: href, label },
        ...p.saved.filter((x) => x.url !== href),
      ].slice(0, 25),
    });
    setSaved(ok ? href : "");
    setError(!ok);
  }
  return (
    <div className="replay-keys" onClickCapture={pause}>
      <ShareLink href={href}>Copy replay link</ShareLink>
      {saved === href ? (
        <Link className="ev-link" to="/paddock">
          Saved · My paddock
        </Link>
      ) : (
        <button type="button" onClick={bookmark}>
          Save moment
        </button>
      )}
      {error && (
        <small role="status">Storage unavailable. Copy the link instead.</small>
      )}
    </div>
  );
}
