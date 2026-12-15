import './style.css';
import {
  DataTexture,
  DataUtils,
  HalfFloatType,
  LinearFilter,
  Mesh,
  PerspectiveCamera,
  PlaneGeometry,
  RedFormat,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
  WebGLRenderer,
} from 'three';
import { DROP_HEIGHT, POOL, SDF_SIZE, SIM_RATE, TIMELINE } from './config.js';
import { DOT } from './logo-path.js';
import { buildLogoSdf, LOGO_SCALE, logoToWorld } from './sdf.js';
import { dropFragment, dropVertex, poolFragment, poolVertex } from './shaders.js';
import { WaveSimulation } from './simulation.js';

const canvas = document.querySelector('#scene');
const renderer = new WebGLRenderer({ canvas, antialias: true });
// Densité plafonnée à 1,5 : marge de performance sur les machines modestes.
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.autoClear = false;

// ——— Logo : champ de distance, en flottants 16 bits (filtrables partout) ———

const sdf = buildLogoSdf(SDF_SIZE.x, SDF_SIZE.y);
const half = new Uint16Array(sdf.length);
for (let i = 0; i < sdf.length; i++) half[i] = DataUtils.toHalfFloat(sdf[i]);
const sdfTexture = new DataTexture(half, SDF_SIZE.x, SDF_SIZE.y, RedFormat, HalfFloatType);
sdfTexture.minFilter = sdfTexture.magFilter = LinearFilter;
sdfTexture.needsUpdate = true;

const simulation = new WaveSimulation(renderer, sdfTexture);

const camera = new PerspectiveCamera(32, 1, 0.1, 100);
const scene = new Scene();

// ——— Piscine : un quad plein écran, tout est calculé dans le shader ———

const poolUniforms = {
  uSdf: { value: sdfTexture },
  uState: { value: simulation.texture },
  uTime: { value: 0 },
  uMelt: { value: 0 },
  uCameraPosition: { value: camera.position },
  uProjectionInverse: { value: camera.projectionMatrixInverse },
  uCameraWorld: { value: camera.matrixWorld },
};
const pool = new Mesh(
  new PlaneGeometry(2, 2),
  new ShaderMaterial({
    vertexShader: poolVertex,
    fragmentShader: poolFragment,
    uniforms: poolUniforms,
    depthTest: false,
    depthWrite: false,
  }),
);
pool.frustumCulled = false;
pool.renderOrder = -1;
scene.add(pool);

// ——— La goutte : elle tombe là où se trouvait le point du « A. » ———

const impact = logoToWorld(DOT.x, DOT.y);
const impactUv = { u: impact.x / POOL.width + 0.5, v: impact.z / POOL.depth + 0.5 };
simulation.setImpact(impactUv.u, impactUv.v);

const dropRadius = DOT.r * LOGO_SCALE * 0.9;
const drop = new Mesh(
  new SphereGeometry(1, 48, 32),
  new ShaderMaterial({
    vertexShader: dropVertex,
    fragmentShader: dropFragment,
    uniforms: { uSdf: { value: sdfTexture }, uState: { value: null }, uTime: { value: 0 } },
  }),
);
drop.visible = false;
scene.add(drop);

// ——— Caméra : plongée à 55°, recadrée selon le format de la fenêtre ———

const target = new Vector3(0, -0.3, 0.1);
const elevation = (55 * Math.PI) / 180;

function resize() {
  const { innerWidth: w, innerHeight: h } = window;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;

  const tanV = Math.tan((camera.fov * Math.PI) / 360);
  const fitWidth = 2.75 / (tanV * camera.aspect); // logo entier en largeur
  const fitHeight = 1.55 / tanV; // et la chute de la goutte en hauteur
  const distance = Math.max(fitWidth, fitHeight);

  camera.position.set(0, Math.sin(elevation), Math.cos(elevation)).multiplyScalar(distance).add(target);
  camera.lookAt(target);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
}
window.addEventListener('resize', resize);
resize();

// ——— Chronologie ———

const clamp01 = (x) => Math.min(Math.max(x, 0), 1);
const easeOutCubic = (x) => 1 - (1 - x) ** 3;
const easeOutQuad = (x) => 1 - (1 - x) ** 2;
const easeOutBack = (x) => 1 + 2.2 * (x - 1) ** 3 + 1.2 * (x - 1) ** 2;

// Impacts : la goutte, puis la gouttelette de rebond.
const IMPACTS = [
  { time: TIMELINE.dropImpact, strength: -0.14, radius: dropRadius * 1.8 },
  { time: TIMELINE.rebound, strength: -0.06, radius: dropRadius * 0.9 },
];

let startTime = 0;
let lastTime = 0;
let accumulator = 0;
let previousMelt = 0;
let nextImpact = 0;
// Fonte et impacts en attente des prochains pas de simulation.
let pendingMelt = 0;
const pendingHits = [];

function restart(now) {
  startTime = lastTime = now;
  accumulator = 0;
  previousMelt = 0;
  nextImpact = 0;
  pendingMelt = 0;
  pendingHits.length = 0;
  simulation.reset();
}

function updateDrop(t) {
  const { dropShow, dropFall, dropImpact } = TIMELINE;
  drop.visible = t >= dropShow && t < dropImpact;
  if (!drop.visible) return;

  // Suspendue, la goutte grossit ; puis elle tombe en accélérant et s'étire.
  const grow = easeOutBack(clamp01((t - dropShow) / (dropFall - dropShow)));
  const fall = clamp01((t - dropFall) / (dropImpact - dropFall));
  const r = dropRadius * Math.max(grow, 0.001);
  const stretch = 1 + 0.45 * fall * fall;
  drop.scale.set(r / Math.sqrt(stretch), r * stretch, r / Math.sqrt(stretch));
  drop.position.set(impact.x, r * stretch + DROP_HEIGHT * (1 - fall * fall), impact.z);
}

// ?capture : horloge fixe à 60 images/s, pour des captures fidèles même
// quand le rendu est lent. window.__waterTime expose le temps de l'animation.
const capture = new URLSearchParams(location.search).has('capture');
let frameCount = 0;

function frame(now) {
  now = capture ? frameCount++ / 60 : now / 1000;
  if (!startTime) restart(now);
  let t = now - startTime;
  if (t > TIMELINE.loop) {
    restart(now);
    t = 0;
  }

  // La fonte part d'un coup à l'impact, puis ralentit.
  const melt = easeOutQuad(clamp01((t - TIMELINE.dropImpact) / TIMELINE.meltDuration));
  const warp = easeOutCubic(clamp01((t - TIMELINE.dropImpact) / TIMELINE.warpDuration));
  simulation.setWarp(warp, t);
  updateDrop(t);

  // Pas fixes de simulation ; fonte et impacts passent dans les prochains pas joués.
  accumulator = Math.min(accumulator + (now - lastTime), 6 / SIM_RATE);
  lastTime = now;
  pendingMelt += melt - previousMelt;
  previousMelt = melt;
  while (nextImpact < IMPACTS.length && t >= IMPACTS[nextImpact].time) {
    const { strength, radius } = IMPACTS[nextImpact++];
    pendingHits.push({ ...impactUv, strength, radius });
  }
  while (accumulator >= 1 / SIM_RATE) {
    simulation.step(pendingMelt, pendingHits.shift() ?? null);
    pendingMelt = 0;
    accumulator -= 1 / SIM_RATE;
  }

  poolUniforms.uState.value = simulation.texture;
  poolUniforms.uTime.value = t;
  poolUniforms.uMelt.value = melt;
  renderer.clear();
  renderer.render(scene, camera);
  window.__waterTime = t;
  requestAnimationFrame(frame);
}

// Un clic rejoue l'animation depuis le début.
canvas.addEventListener('click', () => restart(capture ? frameCount / 60 : performance.now() / 1000));

requestAnimationFrame(frame);
