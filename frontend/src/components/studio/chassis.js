import { CanvasTexture, Mesh, MeshBasicMaterial, PlaneGeometry } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";

export async function loadChassis(small, signal) {
  const file = small ? "/studio/fw-lite.glb" : "/studio/fw.glb";
  const response = await fetch(file, { signal });
  if (!response.ok) throw new Error("Show car unavailable");
  const bytes = await response.arrayBuffer();
  const { scene: car } = await new GLTFLoader()
    .setMeshoptDecoder(MeshoptDecoder)
    .parseAsync(bytes, "");
  if (signal.aborted) {
    car.traverse((o) => {
      o.geometry?.dispose();
      o.material?.dispose();
    });
    signal.throwIfAborted();
  }
  return car;
}

// Baked contact patches sit on the ground plane and rotate with the model.
export function footprint() {
  const surface = document.createElement("canvas");
  surface.width = 768;
  surface.height = 384;
  const ctx = surface.getContext("2d");
  ctx.translate(384, 192);
  ctx.scale(96, 96);
  function patch(x, z, w, h, density) {
    ctx.save();
    ctx.translate(x, z);
    ctx.scale(w, h);
    const falloff = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    falloff.addColorStop(0, "rgba(0,0,0," + density + ")");
    falloff.addColorStop(0.46, "rgba(0,0,0," + density * 0.74 + ")");
    falloff.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = falloff;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }
  patch(-0.24, 0, 3.18, 1.4, 0.74);
  patch(0.24, 0, 2.46, 0.97, 0.9);
  patch(-2.72, 0, 0.5, 1.17, 0.68);
  for (const x of [-1.7, 1.7])
    for (const z of [-0.81, 0.81]) {
      patch(x, z, 0.59, 0.36, 0.71);
      patch(x, z, 0.265, 0.204, 1);
    }
  const floor = new Mesh(
    new PlaneGeometry(8, 4),
    new MeshBasicMaterial({
      map: new CanvasTexture(surface),
      transparent: true,
      depthWrite: false,
    }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.001;
  return floor;
}
