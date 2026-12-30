import { worksBlue } from "../studio/finish.js";
import { garageSpec } from "./garageModels.js";

// Both the interactive garage and the timing replay use the session entry,
// including constructor changes. The pattern controls the engine cover,
// nose pinstripes and floor cut, independently of timing-tower colours.
export function teamLivery(name, color) {
  const label = (name || "FrontWing").replace(
    /-AMG Petronas F1 Team| Formula 1 Team| F1 Team$/gi,
    "",
  );
  const hex = color?.replace(/^#/, "");
  const spec = garageSpec(label, /^[a-f\d]{6}$/i.test(hex) ? "#" + hex : null);
  const works = /red bull|rbr/i.test(label);
  const pattern = /mercedes|aston martin|williams/i.test(label)
    ? 1
    : /mclaren|haas|audi|sauber/i.test(label)
      ? 2
      : /racing bulls|^rb\b|alpha.?tauri|alpine|toro rosso/i.test(label)
        ? 3
        : 0;
  return {
    label,
    works,
    pattern,
    paint: works ? worksBlue : spec.base || "#586073",
    trim: works ? "#0b1225" : spec.detail,
    accent: works ? "#ed2016" : spec.accent,
    sweep: works ? 0 : (spec.sweep - 0.17) * 3.6,
  };
}
