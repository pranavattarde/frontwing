import { CanvasTexture, SRGBColorSpace } from "three";

// Original artwork in steering-wheel coordinates. The readout follows the
// demonstrator's actual front-axle angle, independent of replay telemetry.
export function wheelDisplay() {
  const plate = document.createElement("canvas");
  plate.width = 512;
  plate.height = 288;
  const ctx = plate.getContext("2d");
  const texture = new CanvasTexture(plate);
  texture.colorSpace = SRGBColorSpace;
  let last;
  function dial(x, y, accent, angle) {
    ctx.save();
    ctx.translate(x, y);
    ctx.lineWidth = 4;
    for (let tick = 0; tick < 16; tick++) {
      ctx.fillStyle = tick % 4 === 0 ? accent : "#a3aaa9";
      ctx.fillRect(-2, 30, 4, 9);
      ctx.rotate(Math.PI / 8);
    }
    ctx.beginPath();
    ctx.arc(0, 0, 24, 0, Math.PI * 2);
    ctx.strokeStyle = accent;
    ctx.stroke();
    ctx.rotate(angle);
    ctx.fillStyle = "#f2f1ec";
    ctx.fillRect(-4, -21, 8, 16);
    ctx.restore();
  }
  function update({ lock, front, rear }) {
    const angle = Math.round((lock * 180) / Math.PI);
    const key = [angle, front > 0.5, rear > 0.5].join("/");
    if (key === last) return;
    last = key;
    ctx.fillStyle = "#14171b";
    ctx.fillRect(0, 0, 512, 288);
    ctx.fillStyle = "#030405";
    ctx.fillRect(136, 19, 240, 116);
    for (let i = 0; i < 13; i++) {
      ctx.fillStyle =
        Math.abs(i - 6) <= Math.abs(angle) * 0.42 ? "#f04022" : "#4e5255";
      ctx.fillRect(144 + i * 17.5, 24, 13, 10);
    }
    ctx.fillStyle = "#faf9f1";
    ctx.font = "900 81px monospace";
    ctx.textAlign = "center";
    ctx.fillText(Math.abs(angle) + "°", 255, 112);
    ctx.font = "bold 26px monospace";
    ctx.fillStyle = "#ffc336";
    ctx.fillText("FW", 159, 72);
    ctx.fillText(angle === 0 ? "C" : angle > 0 ? "L" : "R", 350, 72);
    for (const side of [-1, 1]) {
      dial(
        256 + side * 134,
        211,
        side < 0 ? "#eb341f" : "#ffbe26",
        side * 0.52,
      );
      const raised = side < 0 ? front > 0.5 : rear > 0.5;
      ctx.fillStyle = raised ? "#ffbd21" : "#aab1b3";
      ctx.fillText(side < 0 ? "FR" : "RR", 256 + side * 42, 176);
      ctx.fillRect(232 + side * 42, 190, 48, raised ? 27 : 7);
    }
    texture.needsUpdate = true;
  }
  return { texture, update };
}
