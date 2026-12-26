// Both renderers use the same print plate. A radius of 512 is the tread edge.
export function printSidewall(plate, compound) {
  const ctx = plate.getContext("2d");
  ctx.setTransform(1, 0, 0, 1, 512, 512);
  ctx.fillStyle = "#202126";
  ctx.fillRect(-512, -512, 1024, 1024);

  function arc(r, width, ink, start = 0, end = Math.PI * 2) {
    ctx.beginPath();
    ctx.arc(0, 0, r, start, end);
    ctx.strokeStyle = ink;
    ctx.lineWidth = width;
    ctx.stroke();
  }
  function lettering(text, r, size, step) {
    ctx.save();
    ctx.fillStyle = compound.colour;
    ctx.font = "italic 900 " + size + "px Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.rotate((-(text.length - 1) * step) / 2);
    for (const letter of text) {
      ctx.fillText(letter, 0, -r);
      ctx.rotate(step);
    }
    ctx.restore();
  }

  arc(465, 3, "#111215");
  arc(460, 3, "#44454a");
  arc(448, 6, compound.colour);
  arc(350, 4, "#101114");
  arc(344, 3, "#56575b");
  arc(335, 6, "#0c0c0f");
  ctx.save();
  for (let i = 0; i < 2; i++) {
    arc(401, 28, compound.colour, -0.88, 0.88);
    arc(378, 5, compound.colour, -0.88, 0.88);
    lettering(
      i ? compound.name.toUpperCase() : "FRONTWING",
      398,
      i ? 84 : 63,
      i ? 0.18 : 0.118,
    );
    ctx.save();
    ctx.rotate(0.96);
    for (let n = 0; n < 5; n++) {
      ctx.fillStyle = compound.colour;
      ctx.fillRect(378, 0, 36, 7);
      ctx.rotate(0.034);
    }
    ctx.restore();
    ctx.rotate(Math.PI);
  }
  ctx.restore();
  ctx.fillStyle = "#e8d78f";
  ctx.fillRect(355, -90, 10, 10);
  ctx.fillStyle = "#d2d1c5";
  ctx.fillRect(-374, -40, 16, 80);
  ctx.fillStyle = "#101113";
  for (let n = 0; n < 18; n++) ctx.fillRect(-373, -37 + n * 4, 14, (n % 3) + 1);
}

// Draw the wheel end-on in the same texture, inside the unused centre.
// This keeps the manual rotation control available even without a GPU.
export function paintRim(plate) {
  const ctx = plate.getContext("2d");
  function disk(radius, colour) {
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, 2 * Math.PI);
    ctx.fillStyle = colour;
    ctx.fill();
  }
  disk(326, "#a5a3a1");
  disk(322, "#505158");
  disk(305, "#14151b");
  disk(282, "#060607");
  disk(221, "#373739");
  disk(212, "#16161a");
  ctx.save();
  for (let i = 0; i < 12; i++) {
    ctx.rotate(Math.PI / 6);
    ctx.fillStyle = "#4d4e53";
    ctx.beginPath();
    ctx.moveTo(65, -20);
    ctx.lineTo(310, 10);
    ctx.lineTo(306, 39);
    ctx.lineTo(65, 20);
    ctx.fill();
    ctx.strokeStyle = "#86868b";
    ctx.lineWidth = 3;
    ctx.stroke();
  }
  ctx.restore();
  disk(98, "#26272b");
  disk(79, "#74767b");
  disk(66, "#14151b");
  disk(48, "#cc9c6c");
  disk(36, "#090a0b");
}

export function drawPoster(canvas, plate, rotation) {
  const ctx = canvas.getContext("2d");
  const size = Math.min(canvas.width / 2.3, canvas.height / 2.3);
  ctx.setTransform(size, 0, 0, size, canvas.width / 2, canvas.height / 2);
  ctx.clearRect(-2, -2, 4, 4);
  ctx.transform(0.85, 0.08, 0, 0.975, -0.23, 0.09);
  // Extrude the slick shoulder with a faint reflection along the rolling surface.
  for (let i = 20; i >= 0; i--) {
    ctx.beginPath();
    ctx.arc(i * 0.029, -i * 0.011, 0.99, 0, 2 * Math.PI);
    ctx.fillStyle = i === 20 ? "#696b73" : "#1b1c21";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(i * 0.029, -i * 0.011, 0.97, -1.24, -0.68);
    ctx.lineWidth = 0.036;
    ctx.strokeStyle = "#383b42";
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(0, 0, 0.984, 0, 2 * Math.PI);
  ctx.save();
  ctx.clip();
  ctx.rotate(-rotation);
  ctx.drawImage(plate, -1, -1, 2, 2);
  ctx.restore();
}
