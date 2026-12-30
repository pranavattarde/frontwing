import { CanvasTexture, DoubleSide, ShaderMaterial } from "three";
import { articulation, tagJoints } from "./articulation.js";
import { fitHardware } from "./hardware.js";

export const worksBlue = "#123a85";

// One atlas for the sidepods and the smaller front wing and nose marks.
// Project in metres so the two resolutions and both sides stay registered.
export function stencil(text = "FRONTWING", plate) {
  const surface = document.createElement("canvas");
  surface.width = plate?.lite ? 512 : 1024;
  surface.height = surface.width / 2;
  const ctx = surface.getContext("2d");
  if (plate?.lite) ctx.scale(0.5, 0.5);
  ctx.fillStyle = "white";
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  ctx.font = "italic 1000 178px Arial, sans-serif";
  ctx.fillText(text.toUpperCase(), 512, 141, 980);
  if (plate) {
    // The lower tiles carry the race number and a chase-facing identifier.
    ctx.font = "italic 1000 302px Arial, sans-serif";
    ctx.strokeStyle = "black";
    ctx.lineWidth = 22;
    ctx.lineJoin = "round";
    ctx.strokeText(plate.number ?? plate.code, 241, 401, 420);
    ctx.fillText(plate.number ?? plate.code, 241, 401, 420);
    ctx.font = "italic 1000 235px Arial, sans-serif";
    ctx.fillText(
      [plate.code, plate.number].filter(Boolean).join("  "),
      759,
      405,
      475,
    );
  } else {
    studioMarks(ctx);
  }
  const texture = new CanvasTexture(surface);
  texture.anisotropy = 4;
  return texture;
}

function studioMarks(ctx) {
  ctx.save();
  ctx.translate(68, 266);
  ctx.scale(6, 6);
  ctx.fill(
    new Path2D(
      "M7 5H33L29 13H16L14 19H27L23 27H11L7 37H0L11 5ZM29 16L32 28L40 13H47L47 28L56 5H64L49 37H39L39 25L32 37H24L22 25Z",
    ),
  );
  ctx.restore();
  for (let i = 0; i < 3; i++) {
    ctx.translate(0, i === 0 ? 0 : 65);
    ctx.beginPath();
    ctx.moveTo(592, 294);
    ctx.lineTo(980 - i * 96, 294);
    ctx.lineTo(935 - i * 96, 339);
    ctx.lineTo(548, 339);
    ctx.fill();
  }
}

const vertexShader = `
  ${articulation}
  #ifdef TOUR
    uniform vec3 separation;
  #endif
  varying vec3 world, surfaceNormal, panelNormal, baked, localPoint;
  varying float steering;
  void main() {
    #ifdef REPLAY
      // Replay geometry is already in chassis metres. Apply the car's
      // track pose only after steering and wheel rotation about local hubs.
      vec4 point = vec4(position, 1.);
      panelNormal = normal;
    #else
      vec4 point = modelMatrix * vec4(position, 1.);
      panelNormal = mat3(modelMatrix) * normal;
    #endif
    // Seat the two thumb buttons on the outer switch wells. The source
    // placement covers the left/right indicators of the wider display.
    #ifdef RED
      if (joint == 3.) point.z += sign(point.z)*.041;
    #endif
    localPoint = point.xyz;
    steering = joint == 3. ? 1. : 0.;
    surfaceNormal = panelNormal;
    articulate(point.xyz, surfaceNormal);
    #ifdef REPLAY
      point = modelMatrix * point;
      surfaceNormal = mat3(modelMatrix) * surfaceNormal;
    #endif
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
  varying vec3 world, surfaceNormal, panelNormal, baked, localPoint;
  varying float highlight, steering;
  uniform sampler2D lettering;
  uniform sampler2D instruments;
  #if defined(TOUR) || defined(REPLAY)
    uniform vec3 compound;
  #endif
  #ifdef REPLAY
    uniform float replayFade;
  #endif
  #ifdef TOUR
    uniform float scan;
  #endif
  uniform vec3 paint;
  uniform float dark;
  uniform vec3 red;
  uniform vec3 trim;
  uniform float sweep;
  uniform float pattern;
  uniform float works;
  uniform float garage;
  const vec3 graphite = vec3(.012,.014,.019);
  const vec3 gold = vec3(1.,.53,.012);
  const vec3 enamel = vec3(.95,.96,.98);

  float strip(float d, float width, float softness) {
    return 1. - smoothstep(width, width + softness, abs(d));
  }
  // Fade the twill below pixel scale instead of aliasing on camera moves.
  float weave(vec2 p) {
    vec2 v = vec2(p.x+p.y, p.y-p.x)*105.;
    vec2 pixel = fwidth(v);
    float warp = sin(6.283*v.x) * sin(6.283*v.y);
    return warp * (1. - smoothstep(.13,.58,max(pixel.x,pixel.y)));
  }
  float printInk(vec2 uv, vec2 origin, vec2 size) {
    vec2 mask = step(abs(uv-.5),vec2(.499));
    return texture2D(lettering, origin + clamp(uv,.001,.999) * size).a * mask.x * mask.y;
  }
  #ifdef REPLAY
    // Keep one continuous outline across a two-tone engine cover, even
    // when a bright reflection would wash out the number underneath.
    vec3 numberInk(vec3 base, vec2 uv, inout float gloss) {
      vec2 mask = step(abs(uv-.5),vec2(.499));
      vec4 decal = texture2D(lettering, clamp(uv,.001,.999) * .5);
      float opacity = mask.x * mask.y * decal.a;
      gloss *= 1. - .94*opacity;
      return mix(base, mix(graphite,enamel,decal.r), opacity);
    }
  #endif
  void main() {
    vec3 n = normalize(surfaceNormal);
    if (!gl_FrontFacing) n = -n;
    vec3 panel = normalize(panelNormal) * (gl_FrontFacing ? 1. : -1.);
    vec3 v = normalize(cameraPosition - world);
    vec3 r = reflect(-v,n);
    float facing = clamp(dot(n,v),0.,1.);
    float fresnel = pow(1.-facing, 4.);
    float ao = clamp(baked.r, .027, 1.);
    vec3 base = graphite;
    float gloss = .095, blur = .105;
    float x = localPoint.x, y = localPoint.y, z = abs(localPoint.z);
    float side = sign(localPoint.z);
    vec2 hub = vec2(x-sign(x)*1.70, y-.375);
    float radius = length(hub);
    #if defined(PAINTED)
      base = paint;
      gloss = .235;
      float edge = x - .61*y + .29*z - sweep*.61;
      vec3 tip = mix(red,gold,works);
      // Sweep up from the undercut into the engine cover, with an inset keyline.
      float arc = y - .775 + .30*(x-.265)*(x-.265) + z*.16 - sweep*.115;
      if (pattern == 1.) arc = y - .91 + .22*x + .22*z;
      if (pattern == 2.) arc = y - .67 - .20*abs(x-.19);
      if (pattern == 3.) arc = y - .74 + .09*sin(7.*x) + .16*z;
      if (x>-.63 && y>.68 && z<.29) {
        if (arc<.13 && arc>-.099) base = red;
        if (arc<-.11 && arc>-.121) base = tip;
        if (arc>.13 && arc<.16) base = trim;
        if (x>.92) base = mix(base,trim,smoothstep(.92,1.16,x)*.58);
      } else if (x< -1.18 && z<.32 && y>.26) {
        float spine = z / max(.095,.178+.065*(x+1.75));
        if (spine>.66) base = trim;
        if (spine>.71 && spine<.79) base = red;
        if (pattern == 1. && spine<.107) base = red;
        if (pattern == 2. && spine>.44) base = trim;
        if (pattern == 3. && abs(spine-.51)<.039) base = red;
        if (x< -2.44) base = red;
        if (x< -2.52) base = tip;
        #ifdef REPLAY
        if (panel.y>.36) {
          vec2 uv = vec2(-localPoint.z/.32,-(x+1.66)/.418)+.5;
          base = numberInk(base,uv,gloss);
        }
        #else
        if (y>.445 && panel.y>.53 && x< -1.77) {
          vec2 uv = vec2(localPoint.z/.21,(x+2.055)/.17)+.5;
          base = mix(base,enamel,printInk(uv,vec2(0.),vec2(.5)));
        }
        #endif
      } else if (x< -2.1 && z>.31) {
        base = mix(trim,paint,.44);
        if (z>.87) {
          float d = x + y*.79;
          if (d < -2.31 || y<.115) base = red;
          if (abs(d+2.285)<.006) base = tip;
          vec2 uv = vec2((x+2.371)*sign(panel.z)/.321,(y-.24)/.18)+.5;
          base = mix(base,enamel,printInk(uv,vec2(0.),vec2(.5)));
        }
      } else {
        float line = y - .315 - .10*edge - .08*edge*edge + sweep*.1;
        if (pattern == 1.) line = y - .26 - .15*x;
        if (pattern == 2.) line = y - .32 + .12*x - .19*x*x;
        if (pattern == 3.) line = y - .25 + .09*sin(6.*x) - .14*x;
        if (line<.0) base = trim;
        if (line>.012 && line<.056) base = red;
        if (abs(line-.065)<.004) base = tip;
        if (y>.605 && z>.31) base = mix(base,paint*1.52,.73*smoothstep(.605,.705,y));
        if (pattern == 2. && z>.34 && y>.56+.23*x) base = trim;
        if (x>-.51 && z>.32 && panel.y>.44) {
          // Tapered radiator outlets on the inboard shoulder of each sidepod.
          float rib = (x + .53*z + .12)*16.;
          float width = .087 - .003*floor(rib);
          if (rib>0. && rib<10. && abs(z-.434+.005*floor(rib))<width) {
            float slot = strip(fract(rib)-.4,.145,.073);
            base = mix(base,graphite*.36,slot);
            ao *= 1.-.62*slot;
          }
        }
        if (x<-.72 && y<.63) {
          if (edge< -1.47) base = trim;
          if (abs(edge+1.42)<.035) base = red;
        }
        if (z>.35 && abs(panel.z)>.18 && y<.64) {
          vec2 uv = vec2((x-.135)*side/1.07, (y-.498)/.196)+.5;
          vec3 ink = dot(base,vec3(.333))>.42 ? graphite : enamel;
          base = mix(base,ink,printInk(uv,vec2(0.,.5),vec2(1.,.5)));
        }
      }
      if (y>.756 && x<-.68 && z>.38) base = red;
      if (x>-.253 && x<-.12 && y>.86 && z<.105) base = graphite;
      #ifdef REPLAY
        if (x>.68 && z<.28 && abs(panel.z)>.3) {
          vec2 uv = vec2((x-1.06)*side/.408, (y-.82)/.192)+.5;
          base = numberInk(base,uv,gloss);
        }
        if (x > -1.32 && x < -.45 && y < .72 && z < .27 &&
            (panel.z*side < -.18 || (panel.x > .3 && z < .215))) {
          base = graphite * (1. + .35*weave(vec2(x+z,y)));
          gloss = .045;
        }
      #endif
      blur = .044;
    #elif defined(YELLOW)
      base = mix(red,gold,works);
      float intake = length(vec2(y-.995,z));
      if (x>-.3 && intake<.097) base = graphite*.26;
      gloss = .18;
      blur = .06;
    #elif defined(RED)
      if (garage>.5 && (x < -1.4 || (x>1. && x<1.3))) discard;
      base = vec3(.91,.013,.008);
      if (x>2.) base = vec3(3.,.055,.013);
      gloss = .135;
    #elif defined(WHITE)
      if (garage>.5) discard;
      base = enamel;
    #elif defined(TYRE)
      float rubber = .019 + .008*smoothstep(.345,.375,radius);
      float grain = fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))));
      float ring = strip(radius-.352,.0009,.0015) + strip(radius-.259,.001,.0015);
      base = vec3(.95,.976,1.)*(rubber + .005*grain + .009*ring);
      #ifdef REPLAY
        // Mould lines and a faint scuff on the rotating tread, in wheel
        // coordinates so they stay attached while the front hubs steer.
        float axial = z - (x < 0. ? .81 : .765);
        float seam = strip(abs(axial)-.056,.00085,.002);
        float tread = smoothstep(.353,.366,radius);
        float scuff = strip(hub.x-.035-.26*axial,.009,.019)*step(.32,hub.y);
        base *= 1. + tread*(.28*seam + .37*scuff);
      #endif
      gloss = .043;
      blur = .52;
    #elif defined(LETTER)
      base = vec3(.94,.015,.005);
      #if defined(TOUR) || defined(REPLAY)
        base = compound;
      #endif
      gloss = .048;
    #elif defined(STEEL)
      base = vec3(.21,.234,.25);
      gloss = .52;
      blur = .036;
    #elif defined(LOCK)
      base = radius>.038 ? vec3(.18,.2,.22) : (side>0. ? vec3(.68,.03,.012) : vec3(.018,.09,.41));
      gloss = .48;
      blur = .028;
    #elif defined(RIM)
      float channel = strip(radius-.216,.001,.002) + strip(radius-.201,.0009,.002);
      base = vec3(.025,.03,.039) * (1.+.53*channel);
      if (radius>.221 && radius<.224) base = vec3(.235,.248,.26);
      if (radius>.205 && radius<.22 && hub.y>.199 && abs(hub.x)<.024) base = red;
      gloss = .18;
      blur = .087;
    #else
      float fibre = weave(vec2(x + z*.37, y+z*.83));
      base *= 1. + fibre*.4;
      gloss += fibre*.021;
      if (x< -2.12 && z>.15 && y>.23) {
        if (z>.78) base = red;
        if (abs(z-.758)<.014) base = enamel;
      }
      if (x>-.26 && x<0. && y>.90 && length(vec2(y-.995,z))<.092) {
        base = vec3(.004,.005,.008);
        gloss = .013;
      }
      if (x>1.88 && y>.84) {
        if (z>.515) base = mix(paint,trim,.45);
        if (y>.98 && x>2.33) base = red;
        if (x>2.14 && z<.516) {
          #ifdef REPLAY
          vec2 uv = vec2(-localPoint.z/.99, (y-.917)/.161)+.5;
          base = mix(base,enamel,printInk(uv,vec2(.5,0.),vec2(.5)));
          #else
          vec2 uv = vec2(localPoint.z/1.01,(x-2.255)/.191)*sign(panel.y)+.5;
          base = mix(base,enamel,printInk(uv,vec2(0.,.5),vec2(1.,.5)));
          #endif
        }
        if (z>.51 && abs(panel.z)>.65) {
          vec2 uv = vec2((x-2.146)*side/.25,(y-.925)/.138)+.5;
          #ifdef REPLAY
          base = numberInk(base,uv,gloss);
          #else
          base = mix(base,enamel,printInk(uv,vec2(.5,0.),vec2(.5)));
          #endif
        }
      }
      if (x> -1.14 && x<-.44 && y>.76 && z<.33) {
        base = mix(paint,graphite,.65);
        if (abs(x+.624)<.019) base = red;
      }
    #endif
    float displayLight = 0.;
    if (steering > .5) {
      base = graphite;
      gloss = .09;
      if (x > -.984 && z < .095 && abs(y-.627)<.055) {
        vec2 uv = vec2(.5 - localPoint.z/.19, .5 + (y-.627)/.11);
        base = texture2D(instruments,uv).rgb;
        displayLight = .84;
        if (x > -.976 && z > .043) {
          base = y < .636 ? vec3(.015,.19,.65) : vec3(.91,.44,.01);
          displayLight = .15;
        }
        #ifdef RED
          base = vec3(.95,.03,.006);
          displayLight = .28;
        #endif
      }
    }
    vec3 key = normalize(vec3(-.54,.85,.49));
    vec3 fill = normalize(vec3(.25,.62,-.82));
    float light = .32 + .91*max(dot(n,key),0.) + .54*max(dot(n,fill),0.) + .18*n.y;
    vec3 color = base * light;
    vec3 reflection = vec3(.28,.37,.55) * smoothstep(.23,.93,r.y);
    reflection += vec3(1.,.98,.96)*strip(r.z-.22*r.x-.28,.085,blur)*smoothstep(.0,.45,r.y)*2.08;
    reflection += vec3(.74,.87,1.)*strip(r.x+.67,.028,blur)*smoothstep(.1,.6,r.y);
    reflection += vec3(.94,.975,1.)*strip(r.y-.19,.016,blur)*smoothstep(.1,.74,abs(r.z));
    reflection += vec3(.37,.46,.74)*strip(r.y+.05,.03,blur)*smoothstep(.23,.83,r.x);
    color += reflection * (gloss + .42*fresnel);
    color += vec3(.50,.69,.93)*fresnel*(.23+dark*.44)*max(0.,n.y+.42);
    color *= ao * (.63+.37*smoothstep(0.,.35,localPoint.y));
    color = mix(color,base,displayLight);
    color += highlight * vec3(.12,.088,.058) * (.3+fresnel);
    #ifdef TOUR
      if (scan > -3.1 && x < scan) {
        // A moving cross-section keeps the real suspension, uprights, cockpit
        // and floor visible after the outer skins are peeled away.
        float edge = strip(x-scan,.009,.014);
        #if defined(PAINTED) || defined(TYRE) || defined(LETTER) || defined(RIM) || defined(YELLOW) || defined(RED) || defined(WHITE)
          if (edge<.1 && facing>.22) discard;
        #endif
        color = vec3(.042,.12,.18) + vec3(.58,.84,1.)*(fresnel+.5*light*ao);
        color += vec3(1.,.19,.01)*edge;
      }
    #endif
    gl_FragColor = vec4(color,1.);
    #ifdef REPLAY
      gl_FragColor.a = replayFade;
    #endif
    #include <colorspace_fragment>
  }
`;

export function finish(name) {
  if (name === "Navy") return "PAINTED";
  if (["Yellow", "Red", "White"].includes(name)) return name.toUpperCase();
  if (/^Rubber/.test(name)) return "TYRE";
  if (/^Tire_Paint|Caliper|Gold/.test(name)) return "LETTER";
  if (/Metal|Lip|Mirror/.test(name)) return "STEEL";
  if (name === "Wheel_Lock_V4") return "LOCK";
  if (/^Wheel/.test(name)) return "RIM";
  return "CARBON";
}

export function paintMaterial(type, uniforms) {
  return new ShaderMaterial({
    side: DoubleSide,
    vertexColors: true,
    defines: {
      [type]: 1,
      ...(uniforms.separation ? { TOUR: 1 } : {}),
      ...(uniforms.replayFade ? { REPLAY: 1 } : {}),
    },
    uniforms,
    vertexShader,
    fragmentShader,
  });
}

export function dress(model, uniforms, lite) {
  const materials = new Map();
  fitHardware(model, lite);
  model.updateMatrixWorld(true);
  model.traverse((mesh) => {
    if (!mesh.isMesh) return;
    tagJoints(mesh);
    const original = mesh.material;
    const type = finish(original.name);
    if (!materials.has(type))
      materials.set(type, paintMaterial(type, uniforms));
    mesh.material = materials.get(type);
    original.dispose();
  });
  return () => {
    model.traverse((mesh) => mesh.geometry?.dispose());
    materials.forEach((material) => material.dispose());
  };
}
