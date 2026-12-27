import { CanvasTexture, DoubleSide, ShaderMaterial } from "three";
import { articulation, tagJoints } from "./articulation";

// Project a bespoke two-sided stencil in chassis coordinates. Both mesh
// resolutions use the same metre scale, including baked vertex occlusion.
export function stencil(text = "FRONTWING") {
  const surface = document.createElement("canvas");
  surface.width = 1024;
  surface.height = 256;
  const ctx = surface.getContext("2d");
  ctx.fillStyle = "white";
  ctx.textBaseline = "middle";
  ctx.font = "italic 900 166px Arial, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(text.toUpperCase(), 512, 139, 980);
  ctx.fillRect(28, 221, 952, 6);
  return new CanvasTexture(surface);
}

const vertexShader = `
  ${articulation}
  #ifdef TOUR
    uniform vec3 separation;
  #endif
  varying vec3 world, surfaceNormal, baked, localPoint;
  varying float steering;
  void main() {
    vec4 point = modelMatrix * vec4(position, 1.);
    localPoint = point.xyz;
    steering = joint == 3. ? 1. : 0.;
    surfaceNormal = mat3(modelMatrix) * normal;
    articulate(point.xyz, surfaceNormal);
    #ifdef TOUR
      if (joint == 1. || joint == 2.) {
        point.z += sign(localPoint.z) * separation.x;
        point.y += .08 * separation.x;
      }
      if (joint == 3.) point.y += separation.y;
      if (joint == 4.) point.xy += vec2(-.36,.27)*separation.z;
      if (joint == 5.) point.xy += vec2(.33,.39)*separation.z;
    #endif
    world = point.xyz;
    baked = color.rgb;
    gl_Position = projectionMatrix * viewMatrix * point;
  }
`;

const fragmentShader = `
  varying vec3 world, surfaceNormal, baked, localPoint;
  varying float highlight, steering;
  uniform sampler2D lettering;
  uniform sampler2D instruments;
  #ifdef TOUR
    uniform vec3 compound;
  #endif
  uniform vec3 paint;
  uniform float dark;
  uniform vec3 red;
  uniform vec3 trim;
  uniform float sweep;
  const vec3 graphite = vec3(0.022,0.023,0.026);

  // Rectangular overhead strips and a broad side reflector, with a soft
  // horizon. Procedural reflections keep even the mobile model texture-light.
  float strip(float d, float width, float softness) {
    return 1. - smoothstep(width, width + softness, abs(d));
  }
  void main() {
    vec3 n = normalize(surfaceNormal);
    if (!gl_FrontFacing) n = -n;
    vec3 v = normalize(cameraPosition - world);
    vec3 r = reflect(-v,n);
    float fresnel = pow(clamp(1.-dot(n,v), 0., 1.), 4.);
    float ao = clamp(baked.r, .035, 1.);
    vec3 base = graphite;
    float gloss = .11, blur = .17;
    float x = localPoint.x, y = localPoint.y, z = abs(localPoint.z);
    #if defined(PAINTED)
      float slash = x - y * (.62 + sweep) - z * (.36 - sweep);
      base = paint;
      if ((slash > -.50 && slash < .17) || (x < -1.1 && z > .18)) base = trim;
      if (sweep != 0. && x > .5 && y < .29 + sweep*.22) base = trim;
      if (sweep != 0. && z < .105 && y > .96 && x < .12) base = red;
      if (slash < -2.52 || (slash > .22 && slash < .30) || (x > 1.75 && y > .60)) base = red;
      if (y > .85 && x > 0. && z < .11) base = mix(base,graphite, .3);
      if (x < -1.2 && z < .038) base = graphite;
      if (x < -1.2 && abs(z - .055)<.005) base = red;
      vec2 uv = vec2((x-.52) * sign(world.z)/1.22+.5, (y-.43)/.282+.5);
      if (z>.375 && abs(n.z)>.26 && max(abs(uv.x-.5),abs(uv.y-.5))<.5) {
        float mask = texture2D(lettering,uv).a;
        base = mix(base, dot(base,vec3(.333))>.34 ? graphite : vec3(.98),mask);
      }
      gloss = .34;
      blur = .033;
    #elif defined(TYRE)
      base = vec3(.031,.031,.034);
      gloss = .077;
      blur = .42;
    #elif defined(LETTER)
      base = vec3(.84,.017,.008);
      #ifdef TOUR
        base = compound;
      #endif
      gloss = .06;
    #elif defined(STEEL)
      base = vec3(.32,.32,.31);
      gloss = .54;
      blur = .045;
    #elif defined(RIM)
      base = vec3(.044,.045,.05);
      gloss = .19;
      blur = .13;
    #else
      if (x < -2.38 && y>.238 && z>.16) base = red;
      if (x > 1.8 && y>1.09) base = red;
    #endif
    float displayLight = 0.;
    if (steering > .5) {
      base = graphite;
      gloss = .09;
      if (x > -.982 && z < .096) {
        vec2 uv = vec2(.5 - localPoint.z/.19, .5 + (y-.627)/.11);
        base = texture2D(instruments,uv).rgb;
        displayLight = .84;
        if (x > -.976 && z > .043) {
          base = y < .636 ? vec3(.015,.19,.65) : vec3(.91,.44,.01);
          displayLight = .15;
        }
      }
    }
    vec3 key = normalize(vec3(-.45, .88, .56));
    vec3 side = normalize(vec3(.45,.58,-.68));
    float light = .18 + .81*max(dot(n,key),0.) + .67*max(dot(n,side),0.) + .13*n.y;
    vec3 color = base * light;
    vec3 reflection = vec3(.43,.49,.58) * smoothstep(.12,.87,r.y);
    reflection += vec3(1.,.97,.92) * strip(r.z-.24*r.x-.28,.09,blur) * smoothstep(.0,.55,r.y)*2.15;
    reflection += vec3(.83,.91,1.) * strip(r.x+.59,.038,blur)*smoothstep(.2,.5,r.y);
    reflection += vec3(.93,.98,1.) * strip(r.y-.20,.027,blur)*smoothstep(.08,.75,abs(r.z));
    reflection += vec3(1.,.048,.026)*strip(r.y+.05,.09,.24)*smoothstep(.15,.85,r.x);
    color += reflection * (gloss + .39*fresnel);
    color += vec3(.43,.49,.57)*fresnel*(.32+dark*.3)*max(0.,n.y+.36);
    color *= ao * (.66+.34*smoothstep(0.,.35,world.y));
    color = mix(color,base,displayLight);
    color += highlight * vec3(.12,.088,.058) * (.3+fresnel);
    gl_FragColor = vec4(color,1.);
    #include <colorspace_fragment>
  }
`;

function finish(name) {
  if (/^(Navy|Blue|Yellow)$/.test(name)) return "PAINTED";
  if (/^Rubber/.test(name)) return "TYRE";
  if (/^Tire_Paint|Caliper|Gold/.test(name)) return "LETTER";
  if (/Metal|Lip|Mirror/.test(name)) return "STEEL";
  if (/^Wheel/.test(name)) return "RIM";
  return "CARBON";
}

export function dress(model, uniforms) {
  const materials = new Map();
  model.updateMatrixWorld(true);
  model.traverse((mesh) => {
    if (!mesh.isMesh) return;
    tagJoints(mesh);
    const original = mesh.material;
    const type = finish(original.name);
    // The original sponsor graphics are separate mesh overlays.
    if (["White", "Red"].includes(original.name)) mesh.visible = false;
    if (!materials.has(type))
      materials.set(
        type,
        new ShaderMaterial({
          side: DoubleSide,
          vertexColors: true,
          defines: { [type]: 1, ...(uniforms.separation ? { TOUR: 1 } : {}) },
          uniforms,
          vertexShader,
          fragmentShader,
        }),
      );
    mesh.material = materials.get(type);
    original.dispose();
  });
  return () => {
    model.traverse((mesh) => mesh.geometry?.dispose());
    materials.forEach((material) => material.dispose());
  };
}
