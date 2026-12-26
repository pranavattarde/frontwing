import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

// Axle along +Z. Each section is a list of [radius, axial position] pairs.
function turned(profile, segments = 128) {
  const path = profile.map(([r, z]) => new THREE.Vector2(r, z));
  return new THREE.LatheGeometry(path, segments).rotateX(Math.PI / 2);
}

// Shallow, irregular rubber grain catches the edge light without cutting grooves.
function rubberGrain() {
  const grain = new Uint8Array(128 * 128);
  let seed = 1271;
  for (let i = 0; i < grain.length; i++) {
    seed = (1664525 * seed + 1013904223) >>> 0;
    grain[i] = seed >>> 24;
  }
  const texture = new THREE.DataTexture(grain, 128, 128, THREE.RedFormat);
  texture.wrapS = THREE.RepeatWrapping;
  texture.repeat.x = 4;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function makeWheel(print, grain) {
  const wheel = new THREE.Group();
  function part(geometry, material) {
    const mesh = new THREE.Mesh(geometry, material);
    wheel.add(mesh);
    return mesh;
  }
  const metal = (color, roughness) =>
    new THREE.MeshStandardMaterial({
      color,
      metalness: 0.86,
      roughness,
    });
  const alloy = metal(0xa7a5a0, 0.28);
  const graphite = metal(0x54545a, 0.34);
  const barrel = metal(0x25252b, 0.44);
  const titanium = metal(0xd79d65, 0.32);

  // A continuous slick, crowned slightly across its width with rounded shoulders.
  const rubber = new THREE.MeshStandardMaterial({
    color: 0x1c1d20,
    roughness: 0.56,
    bumpMap: grain,
    bumpScale: 0.00045,
  });
  part(
    turned([
      [0.63, -0.46],
      [0.87, -0.46],
      [0.927, -0.449],
      [0.963, -0.425],
      [0.985, -0.386],
      [0.996, -0.33],
      [1, -0.003],
      [1.001, 0],
      [1, 0.003],
      [0.996, 0.33],
      [0.985, 0.386],
      [0.963, 0.425],
      [0.927, 0.449],
      [0.902, 0.455],
    ]),
    rubber,
  );
  const wall = turned([
    [0.927, 0.449],
    [0.9, 0.462],
    [0.854, 0.469],
    [0.783, 0.475],
    [0.712, 0.468],
    [0.669, 0.453],
    [0.641, 0.447],
    [0.61, 0.422],
  ]);
  const { position, uv } = wall.attributes;
  for (let i = 0; i < position.count; i++) {
    uv.setXY(i, (position.getX(i) + 1) / 2, (position.getY(i) + 1) / 2);
  }
  part(wall, new THREE.MeshStandardMaterial({ map: print, roughness: 0.74 }));
  part(
    turned([
      [0.638, 0.432],
      [0.643, 0.45],
      [0.636, 0.464],
      [0.626, 0.464],
      [0.61, 0.433],
      [0.61, 0.28],
      [0.585, 0.23],
      [0, 0.23],
    ]),
    barrel,
  );
  part(
    turned([
      [0.635, 0.464],
      [0.628, 0.468],
      [0.619, 0.46],
      [0.617, 0.449],
    ]),
    alloy,
  );
  part(
    turned([
      [0.477, 0.236],
      [0.477, 0.265],
      [0.467, 0.272],
      [0.215, 0.272],
    ]),
    graphite,
  );
  for (const radius of [0.46, 0.433, 0.406, 0.379, 0.352]) {
    part(
      turned([
        [radius, 0.273],
        [radius - 0.006, 0.273],
      ]),
      barrel,
    );
  }

  const profile = new THREE.Shape();
  profile.moveTo(0.145, -0.042);
  profile.lineTo(0.53, 0.01);
  profile.lineTo(0.61, -0.006);
  profile.lineTo(0.615, 0.088);
  profile.lineTo(0.145, 0.026);
  profile.closePath();
  const spoke = new THREE.ExtrudeGeometry(profile, {
    depth: 0.054,
    bevelSize: 0.007,
    bevelThickness: 0.009,
    bevelSegments: 2,
  });
  spoke.translate(0, 0, 0.354);
  for (let i = 0; i < 12; i++)
    part(spoke, graphite).rotation.z = (i * Math.PI) / 6;
  part(
    turned([
      [0.201, 0.28],
      [0.201, 0.38],
      [0.18, 0.425],
      [0, 0.425],
    ]),
    graphite,
  );
  part(
    turned([
      [0.158, 0.426],
      [0.143, 0.44],
      [0.117, 0.44],
      [0.117, 0.415],
    ]),
    alloy,
  );
  part(
    turned(
      [
        [0.11, 0.412],
        [0.11, 0.468],
        [0.094, 0.484],
        [0.071, 0.484],
        [0.066, 0.44],
      ],
      12,
    ),
    titanium,
  );
  part(
    turned([
      [0.07, 0.478],
      [0.058, 0.49],
      [0.058, 0.44],
      [0, 0.44],
    ]),
    barrel,
  );
  return wheel;
}

export function createWheel(canvas, plate) {
  const context = canvas.getContext("webgl2", {
    alpha: true,
    antialias: true,
    powerPreference: "low-power",
  });
  if (!context) return null;
  const renderer = new THREE.WebGLRenderer({
    canvas,
    context,
    alpha: true,
    antialias: true,
  });
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 20);
  camera.position.set(4.3, 1.9, 6.7);
  camera.lookAt(0, 0, 0);
  const studio = new RoomEnvironment();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const lightMap = pmrem.fromScene(studio, 0.04);
  scene.environment = lightMap.texture;
  scene.environmentIntensity = 0.54;
  pmrem.dispose();
  studio.dispose();
  function light(color, intensity, x, y, z) {
    const lamp = new THREE.DirectionalLight(color, intensity);
    lamp.position.set(x, y, z);
    scene.add(lamp);
  }
  light(0xfff6e8, 2.35, -4, 4, 6);
  light(0xdde6f8, 4.6, 2, 3, -5);
  light(0xe2ebff, 1.5, 5, 1, 1);
  const print = new THREE.CanvasTexture(plate);
  print.colorSpace = THREE.SRGBColorSpace;
  print.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  const grain = rubberGrain();
  const wheel = makeWheel(print, grain);
  scene.add(wheel);
  return {
    resize(width, height) {
      const aspect = width / height;
      const y = Math.max(1.16, 1.17 / aspect);
      Object.assign(camera, {
        left: -y * aspect,
        right: y * aspect,
        top: y,
        bottom: -y,
      });
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);
    },
    draw(angle, repaint) {
      if (repaint) print.needsUpdate = true;
      wheel.rotation.z = angle;
      renderer.render(scene, camera);
    },
    dispose() {
      const resources = new Set([print, grain, lightMap]);
      wheel.children.forEach(({ geometry, material }) => {
        resources.add(geometry);
        resources.add(material);
      });
      resources.forEach((resource) => resource.dispose());
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
