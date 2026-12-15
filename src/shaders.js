import { ICE, POOL, POOL_DEPTH, SIM_SIZE } from './config.js';

const f = (n) => n.toFixed(5);

// Constantes et fonctions partagées par tous les shaders.
export const common = /* glsl */ `
  #define PI 3.14159265
  const vec2 POOL = vec2(${f(POOL.width)}, ${f(POOL.depth)});
  const vec2 SIM_TEXEL = vec2(${f(1 / SIM_SIZE.x)}, ${f(1 / SIM_SIZE.y)});
  const float POOL_DEPTH = ${f(POOL_DEPTH)};
  const float ICE_HEIGHT = ${f(ICE.height)};
  const float ICE_EDGE = ${f(ICE.edge)};
  const float ICE_MELTED_EDGE = ${f(ICE.meltedEdge)};

  uniform sampler2D uSdf;   // distance au bord du logo (monde, positive à l'intérieur)
  uniform sampler2D uState; // R : hauteur, G : vitesse, BA : déplacement du logo (monde)
  uniform float uTime;

  vec2 worldToUv(vec2 xz) { return xz / POOL + 0.5; }

  bool inPool(vec2 uv) {
    return all(greaterThanEqual(uv, vec2(0.0))) && all(lessThanEqual(uv, vec2(1.0)));
  }

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
  }

  // Bleus tirés du bleu Absolu (#3e78ff).
  const vec3 TILE = vec3(0.60, 0.79, 1.0);
  const vec3 GROUT = vec3(0.90, 0.95, 1.0);
  const vec3 DEEP = vec3(0.16, 0.44, 0.95);
  const vec3 SUN_DIR = vec3(-0.28, 0.86, -0.42);

  // Ciel reflété par la surface : clair, avec un soleil net pour les scintillements.
  vec3 sky(vec3 r) {
    vec3 c = mix(vec3(0.92, 0.96, 1.0), vec3(0.62, 0.78, 1.0), clamp(r.y, 0.0, 1.0));
    float s = max(dot(r, normalize(SUN_DIR)), 0.0);
    return c + vec3(1.0, 0.97, 0.9) * (pow(s, 900.0) * 8.0 + pow(s, 60.0) * 0.25);
  }

  // Caustiques animées (d'après « Tileable Water Caustic », Dave Hoskins / joltz0r).
  float caustic(vec2 uv, float time) {
    vec2 p = mod(uv * 2.0 * PI, 2.0 * PI) - 250.0;
    vec2 i = p;
    float c = 1.0;
    for (int n = 0; n < 4; n++) {
      float t = time * (1.0 - 3.5 / float(n + 1));
      i = p + vec2(cos(t - i.x) + sin(t + i.y), sin(t - i.y) + cos(t + i.x));
      c += 1.0 / length(vec2(p.x / (sin(i.x + t) / 0.005), p.y / (cos(i.y + t) / 0.005)));
    }
    c = 1.17 - pow(c / 4.0, 1.4);
    return pow(abs(c), 8.0);
  }

  // Carrelage de piscine : petits carreaux, joints clairs, légère variation par carreau.
  vec3 tiles(vec2 xz) {
    vec2 g = xz / 0.16;
    vec2 cell = floor(g);
    vec2 a = abs(fract(g) - 0.5);
    float grout = smoothstep(0.43, 0.47, max(a.x, a.y));
    vec3 tile = TILE * (0.94 + 0.08 * hash(cell));
    return mix(tile, GROUT, grout);
  }
`;

// ——— Simulation (passe plein écran sur la grille de hauteurs) ———

export const simVertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// R = hauteur, G = vitesse verticale (schéma d'Evan Wallace, WebGL Water).
// BA = déplacement accumulé du logo, poussé par les vagues qui le traversent.
export const simFragment = /* glsl */ `
  ${common}
  uniform float uMeltRate; // part de glace fondue pendant ce pas
  uniform vec4 uDrop;      // xy : centre (uv), z : intensité, w : rayon (monde)
  uniform vec2 uImpact;    // point d'impact (uv), d'où partent les déformations
  uniform float uWarp;     // force avec laquelle les vagues tordent le logo
  varying vec2 vUv;

  // Champ tourbillonnant sans divergence : le logo se tord sans se tasser.
  vec2 curl(vec2 p) {
    const float e = 0.05;
    float dx = noise(p + vec2(e, 0)) - noise(p - vec2(e, 0));
    float dy = noise(p + vec2(0, e)) - noise(p - vec2(0, e));
    return vec2(dy, -dx) / (2.0 * e);
  }

  void main() {
    vec4 s = texture2D(uState, vUv);
    vec4 l = texture2D(uState, vUv - vec2(SIM_TEXEL.x, 0.0));
    vec4 r = texture2D(uState, vUv + vec2(SIM_TEXEL.x, 0.0));
    vec4 d = texture2D(uState, vUv - vec2(0.0, SIM_TEXEL.y));
    vec4 u = texture2D(uState, vUv + vec2(0.0, SIM_TEXEL.y));

    // Vagues.
    float avg = 0.25 * (l.r + r.r + d.r + u.r);
    s.g += (avg - s.r) * 2.0;
    s.g *= 0.996;
    s.r += s.g;
    s.r += (avg - s.r) * 0.004; // lisse à peine le grain des hautes fréquences

    // Bords absorbants : pas de vagues renvoyées par les limites de la zone.
    vec2 e = min(vUv, 1.0 - vUv) * POOL;
    s.rg *= mix(0.95, 1.0, smoothstep(0.0, 0.4, min(e.x, e.y)));

    // Déformation : chaque front de vague pousse le logo en s'éloignant de
    // l'impact et le fait tourbillonner. Le déplacement s'accumule.
    vec2 slope = vec2(r.r - l.r, u.r - d.r) / (2.0 * SIM_TEXEL * POOL);
    float agitation = min(length(slope), 3.0);
    vec2 radial = normalize((vUv - uImpact) * POOL + 1e-5);
    vec2 swirl = curl(vUv * POOL * 1.6 + uTime * 0.25);
    vec2 push = (radial * 0.6 + swirl * 0.5) * agitation * uWarp * 0.03;
    s.ba = mix(s.ba, 0.25 * (l.ba + r.ba + d.ba + u.ba), 0.3) + push;

    // La glace qui fond agite la surface au-dessus d'elle.
    float ice = smoothstep(-0.05, 0.05, texture2D(uSdf, vUv - s.ba / POOL).r);
    s.r += uMeltRate * ice * (noise(vUv * POOL * 9.0 + uTime * 3.0) - 0.5) * 2.0;

    // Impact de goutte : un creux en cloche.
    if (uDrop.z != 0.0) {
      float b = max(0.0, 1.0 - length((vUv - uDrop.xy) * POOL) / uDrop.w);
      s.r += (0.5 - cos(b * PI) * 0.5) * uDrop.z;
    }

    gl_FragColor = s;
  }
`;

// ——— Piscine : surface, eau, glaçon et carrelage, en un seul lancer de rayons ———

export const poolVertex = /* glsl */ `
  uniform mat4 uProjectionInverse;
  uniform mat4 uCameraWorld;
  varying vec3 vRay;
  void main() {
    vec4 view = uProjectionInverse * vec4(position.xy, 1.0, 1.0);
    vRay = (uCameraWorld * vec4(view.xyz / view.w, 0.0)).xyz;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

export const poolFragment = /* glsl */ `
  ${common}
  uniform vec3 uCameraPosition;
  uniform float uMelt;   // 0 → 1 : il fond jusqu'à disparaître
  varying vec3 vRay;

  float waveHeight(vec2 uv) {
    return inPool(uv) ? texture2D(uState, uv).r : 0.0;
  }

  vec3 surfaceNormal(vec2 xz) {
    vec2 uv = worldToUv(xz);
    vec2 ex = vec2(SIM_TEXEL.x, 0.0), ez = vec2(0.0, SIM_TEXEL.y);
    vec2 span = 2.0 * SIM_TEXEL * POOL;
    return normalize(vec3(
      (waveHeight(uv - ex) - waveHeight(uv + ex)) / span.x,
      1.0,
      (waveHeight(uv - ez) - waveHeight(uv + ez)) / span.y
    ));
  }

  // Distance au bord du logo (négative à l'intérieur), à travers la déformation.
  float logoDistance(vec2 xz) {
    vec2 uv = worldToUv(xz);
    if (!inPool(uv)) return 1.0;
    vec2 warped = uv - texture2D(uState, uv).ba / POOL;
    return -texture2D(uSdf, warped).r;
  }

  // Le glaçon : le logo extrudé, arêtes vives. En fondant, il s'amincit,
  // s'arrondit, s'affaisse et se ronge irrégulièrement.
  float iceDistance(vec3 p) {
    float m = uMelt;
    float d2 = logoDistance(p.xz);
    d2 += m * 0.1;
    d2 += m * (noise(p.xz * 7.0 + uTime * 0.6) - 0.5) * 0.06;
    float r = mix(ICE_EDGE, ICE_MELTED_EDGE, m);
    float halfHeight = 0.5 * ICE_HEIGHT * (1.0 - m * 0.9);
    float cy = -POOL_DEPTH + halfHeight;
    vec2 q = vec2(d2 + r, abs(p.y - cy) - halfHeight + r);
    return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
  }

  vec3 iceNormal(vec3 p) {
    const vec2 e = vec2(0.003, 0.0);
    return normalize(vec3(
      iceDistance(p + e.xyy) - iceDistance(p - e.xyy),
      iceDistance(p + e.yxy) - iceDistance(p - e.yxy),
      iceDistance(p + e.yyx) - iceDistance(p - e.yyx)
    ));
  }

  // Fond de la piscine : carrelage, caustiques déformées par les vagues,
  // ombre légère sous le logo en verre.
  vec3 poolFloor(vec2 xz) {
    vec3 c = tiles(xz);
    vec3 n = surfaceNormal(xz + SUN_DIR.xz * 0.3);
    float k = caustic(xz * 0.55 + n.xz * 0.6, uTime * 0.45);
    float presence = 1.0 - uMelt;
    float shade = smoothstep(0.08, -0.02, logoDistance(xz - SUN_DIR.xz * 0.12)) * presence;
    c *= 1.0 - 0.08 * shade; // le verre ne fait qu'une ombre légère
    c += vec3(0.85, 0.95, 1.0) * k * 0.5;
    return c;
  }

  // Lumière qui a traversé l'eau sur une distance t : teinte bleue profonde.
  vec3 throughWater(vec3 c, float t) {
    c *= exp(-t * vec3(0.55, 0.22, 0.08));
    return mix(c, DEEP, 1.0 - exp(-t * 0.35));
  }

  // Carrelage éclairé tel qu'on le voit à travers le verre.
  vec3 litTiles(vec2 xz) {
    return tiles(xz) + vec3(0.85, 0.95, 1.0) * caustic(xz * 0.55, uTime * 0.45) * 0.45;
  }

  // Le logo en verre : transparent, il dévie le carrelage selon l'épaisseur
  // traversée, décompose légèrement la lumière et brille sur ses arêtes.
  vec3 shadeIce(vec3 p, vec3 rd) {
    vec3 n = iceNormal(p);
    float facing = max(dot(n, -rd), 0.0);
    float fresnel = 0.04 + 0.96 * pow(1.0 - facing, 5.0);
    vec3 r = reflect(rd, n);

    // Réfraction par canal (dispersion) : chaque couleur est déviée un peu différemment.
    vec3 behind;
    float thick = 0.0;
    for (int i = 0; i < 3; i++) {
      vec3 rt = refract(rd, n, 0.70 + 0.025 * float(i));
      // Réflexion totale interne : on voit alors l'eau reflétée dans le verre.
      if (dot(rt, rt) < 1e-4) rt = r * vec3(1.0, -1.0, 1.0);
      float t = (p.y + POOL_DEPTH) / max(-rt.y, 0.2);
      behind[i] = litTiles(p.xz + rt.xz * t * 1.4)[i];
      thick += t / 3.0;
    }
    // Teinte de verre très légère, plus marquée dans l'épaisseur.
    vec3 c = behind * exp(-thick * vec3(0.5, 0.2, 0.08));

    // Volume : les flancs rasants s'assombrissent un peu, comme au bord d'un verre épais.
    c *= 0.95 + 0.1 * max(dot(n, normalize(SUN_DIR)), 0.0);
    c *= 1.0 - 0.3 * smoothstep(0.55, 0.95, 1.0 - facing);

    // Reflets : l'eau claire au-dessus, l'eau profonde en dessous, et un éclat de soleil.
    vec3 refl = mix(DEEP, vec3(0.9, 0.96, 1.0), clamp(r.y * 0.5 + 0.5, 0.0, 1.0));
    c = mix(c, refl, fresnel);
    // Éclat net : sur une face plane, un reflet large blanchirait des lettres entières.
    c += vec3(1.0, 0.98, 0.94) * pow(max(dot(r, normalize(SUN_DIR)), 0.0), 1500.0) * 0.8;

    // Arêtes : là où la normale bascule entre le dessus et le flanc, le verre brille.
    float edge = smoothstep(0.12, 0.45, n.y) * smoothstep(0.97, 0.7, n.y);
    c += vec3(0.95, 0.98, 1.0) * edge * 0.5;
    return c;
  }

  // Sous l'eau : on cherche le glaçon, sinon on tombe sur le carrelage.
  vec3 underwater(vec3 ro, vec3 rd) {
    float tFloor = (ro.y + POOL_DEPTH) / max(-rd.y, 1e-3);
    float tStart = max((ro.y + POOL_DEPTH - ICE_HEIGHT - 0.02) / max(-rd.y, 1e-3), 0.0);
    float t = tStart;
    for (int i = 0; i < 72; i++) {
      if (t > tFloor) break;
      vec3 p = ro + rd * t;
      float d = iceDistance(p);
      if (d < 0.0008) return throughWater(shadeIce(p, rd), t);
      t += max(d * 0.85, 0.0015);
    }
    return throughWater(poolFloor((ro + rd * tFloor).xz), tFloor);
  }

  void main() {
    vec3 rd = normalize(vRay);
    vec3 ro = uCameraPosition;
    if (rd.y >= -1e-3) {
      gl_FragColor = vec4(sky(rd), 1.0);
      return;
    }

    // Surface de l'eau (plan y = 0, normale donnée par les vagues).
    vec3 p = ro + rd * (-ro.y / rd.y);
    vec3 n = surfaceNormal(p.xz);
    float fresnel = 0.02 + 0.98 * pow(1.0 - max(dot(n, -rd), 0.0), 5.0);
    vec3 below = underwater(p, refract(rd, n, 1.0 / 1.33));
    vec3 c = mix(below, sky(reflect(rd, n)), fresnel);
    gl_FragColor = vec4(c, 1.0);
  }
`;

// ——— Goutte ———

export const dropVertex = /* glsl */ `
  varying vec3 vWorld;
  varying vec3 vNormal;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    vNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

export const dropFragment = /* glsl */ `
  ${common}
  varying vec3 vWorld;
  varying vec3 vNormal;

  void main() {
    vec3 N = normalize(vNormal);
    vec3 V = normalize(cameraPosition - vWorld);
    float fresnel = 0.05 + 0.95 * pow(1.0 - max(dot(N, V), 0.0), 3.0);
    // Une sphère d'eau renverse et resserre la piscine derrière elle.
    vec3 T = refract(-V, N, 1.0 / 1.33);
    vec3 behind = tiles(vWorld.xz + T.xz * 1.2 - N.xz * 0.3);
    behind = mix(behind, DEEP, 0.45);
    vec3 c = mix(behind, sky(reflect(-V, N)), fresnel);
    gl_FragColor = vec4(c, 1.0);
  }
`;
