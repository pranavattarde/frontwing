import { CanvasTexture, SRGBColorSpace } from "three";

// The garage shows front-axle angle. In the cockpit the same LCD uses
// the current car's recorded speed and gear, including missing channels.
export function wheelDisplay() {
  const plate = document.createElement("canvas");
  plate.width = 512;
  plate.height = 288;
  const ctx = plate.getContext("2d");
  const texture = new CanvasTexture(plate);
  texture.colorSpace = SRGBColorSpace;
  const white = "#fffcef";
  const amber = "#ffc13a";
  const vermilion = "#ff4927";
  let last;

  function rect(x, y, w, h, color) {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  }
  function disc(x, y, radius, color) {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, 2 * Math.PI);
    ctx.fillStyle = color;
    ctx.fill();
  }
  function label(text, x, y, size, color) {
    ctx.font = `900 ${size}px Arial, sans-serif`;
    ctx.textAlign = "center";
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }

  function wing(side, active) {
    const accent = side < 0 ? vermilion : amber;
    const x = 256 + side * 134;
    const indicator = 256 + side * 43;
    label(side < 0 ? "FRONT" : "REAR", indicator, 184, 20, white);
    rect(indicator - 32, 197, 64, 32, "#020407");
    for (let i = 0; i < 3; i++) {
      const lit = active ? i === 0 : i === 2;
      rect(indicator - 27, 201 + i * 9, 54, 6, lit ? accent : "#3b4047");
    }

    // The rotary pointers advance two detents when a flap actuates.
    ctx.save();
    ctx.translate(x, 202);
    disc(0, 0, 47, "#07090b");
    disc(0, 0, 30, accent);
    disc(0, 0, 25, "#1e252d");
    for (let i = 0; i < 16; i++) {
      rect(-2, -44, 4, i % 4 ? 7 : 12, i % 4 ? "#a3aaae" : accent);
      ctx.rotate(Math.PI / 8);
    }
    ctx.rotate(((active ? 1 : -1) * Math.PI) / 8);
    rect(-10, -23, 20, 46, "#444d56");
    rect(-5, -27, 10, 23, white);
    disc(0, 6, 5, "#15191c");
    ctx.restore();
  }

  function update({ lock, front, rear, reading }) {
    const angle = Math.round((lock * 180) / Math.PI);
    const speed = Number.isFinite(reading?.s) ? Math.round(reading.s) : "--";
    const gear = reading?.g ?? "-";
    const rpm = Number.isFinite(reading?.rpm) ? Math.round(reading.rpm) : null;
    const key = [angle, front > 0.5, rear > 0.5, speed, gear, rpm].join("/");
    if (key === last) return;
    last = key;
    rect(0, 0, 512, 288, "#14191f");
    for (const side of [-1, 1]) {
      // Recesses around the raised switches on the actual wheel mesh.
      disc(256 + side * 149, 102, 30, "#06080b");
      disc(256 + side * 216, 147, 30, "#06080b");
      disc(256 + side * 190, 57, 30, "#06080b");
      const bolt = 256 + side * 225;
      disc(bolt, 89, 8, "#8a939d");
      disc(bolt, 89, 4, "#111417");
      if (!reading) wing(side, (side < 0 ? front : rear) > 0.5);
    }

    // The glass spans x 146..366 and y 28..119 on both mesh resolutions.
    rect(138, 21, 236, 108, "#464d55");
    rect(141, 24, 230, 102, "#020407");
    rect(183, 141, 146, 4, "#414750");
    if (reading) {
      label(String(gear), 207, 108, 73, amber);
      label(String(speed), 296, 84, 47, white);
      label("KM/H", 296, 110, 22, white);
      if (rpm != null) {
        // A compact rev strip above the same RPM value as the HUD.
        for (let i = 0; i < 12; i++) {
          const lamp = i < 4 ? "#4ae3a1" : i < 9 ? vermilion : "#53acff";
          rect(
            150 + 18 * i,
            131,
            14,
            13,
            rpm >= 7800 + i * 400 ? lamp : "#323538",
          );
        }
        rect(150, 155, 212, 66, "#040508");
        label(String(rpm), 256, 203, 48, white);
      }
      texture.needsUpdate = true;
      return;
    }
    label(Math.abs(angle) + "°", 256, 107, 73, white);
    rect(251, 31, 10, 14, white);
    for (const side of [-1, 1]) {
      const turn = -side * angle;
      const lit = turn > 0;
      const x = 256 + side * 83;
      rect(x - 19, 54, 38, 56, lit ? amber : "#222832");
      label(side < 0 ? "L" : "R", x, 95, 36, lit ? "#111417" : "#a9b2bc");
      // Seven segments per side cover the demonstrator's 14° of lock.
      for (let i = 1; i <= 7; i++) {
        const on = turn >= 2 * i - 1;
        const color = i > 5 ? vermilion : amber;
        rect(251 + side * i * 14, 32, 10, 11, on ? color : "#414750");
      }
    }
    texture.needsUpdate = true;
  }
  return { texture, update };
}
