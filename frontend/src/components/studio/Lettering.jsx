/** Keep one accessible copy and retain word boundaries for narrow layouts. */
export function Lettering({ children, delay = 0 }) {
  const text = String(children ?? "");
  let index = 0;
  return (
    <span className="fw-type" style={{ "--intro-delay": delay + "ms" }}>
      <span className="sr-only">{text}</span>
      <span aria-hidden="true" className="fw-glyphs">
        {text.split(/(\s+)/).map((word, n) =>
          /\s/.test(word) ? (
            word
          ) : (
            <span key={n} className="fw-word">
              {Array.from(word).map((letter, i) => (
                <span
                  key={i}
                  className="fw-letter"
                  style={{ "--order": index++ }}
                >
                  {letter}
                </span>
              ))}
            </span>
          ),
        )}
      </span>
    </span>
  );
}
