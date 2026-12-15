import {
  Color,
  FloatType,
  HalfFloatType,
  LinearFilter,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector4,
  WebGLRenderTarget,
} from 'three';
import { SIM_SIZE } from './config.js';
import { simFragment, simVertex } from './shaders.js';

/**
 * Grille de hauteurs d'eau calculée sur le GPU, en ping-pong entre deux textures.
 * Chaque pas propage les vagues, tord le logo, agite l'eau au-dessus de la glace
 * qui fond et ajoute l'impact éventuel d'une goutte.
 */
export class WaveSimulation {
  constructor(renderer, sdfTexture) {
    this.renderer = renderer;

    // Flottants 32 bits si la carte sait les filtrer, sinon 16 bits (iOS notamment).
    const ext = renderer.extensions;
    const full = ext.has('EXT_color_buffer_float') && ext.has('OES_texture_float_linear');
    const options = {
      type: full ? FloatType : HalfFloatType,
      format: RGBAFormat,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
      depthBuffer: false,
    };
    this.targets = [
      new WebGLRenderTarget(SIM_SIZE.x, SIM_SIZE.y, options),
      new WebGLRenderTarget(SIM_SIZE.x, SIM_SIZE.y, options),
    ];

    this.material = new ShaderMaterial({
      vertexShader: simVertex,
      fragmentShader: simFragment,
      uniforms: {
        uState: { value: null },
        uSdf: { value: sdfTexture },
        uMeltRate: { value: 0 },
        uDrop: { value: new Vector4() },
        uImpact: { value: new Vector2(0.5, 0.5) },
        uWarp: { value: 0 },
        uTime: { value: 0 },
      },
      depthTest: false,
      depthWrite: false,
    });
    this.scene = new Scene();
    this.scene.add(new Mesh(new PlaneGeometry(2, 2), this.material));
    this.camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);

    this.reset();
  }

  /** Point d'impact (uv), d'où partent les déformations du logo. */
  setImpact(u, v) {
    this.material.uniforms.uImpact.value.set(u, v);
  }

  /** Force de déformation du logo par les vagues (0 à 1) et horloge de l'animation. */
  setWarp(warp, time) {
    this.material.uniforms.uWarp.value = warp;
    this.material.uniforms.uTime.value = time;
  }

  /** Texture de l'état courant : R = hauteur, G = vitesse, BA = déplacement du logo. */
  get texture() {
    return this.targets[0].texture;
  }

  /** Eau parfaitement calme. */
  reset() {
    const { renderer } = this;
    const clearColor = renderer.getClearColor(new Color());
    const clearAlpha = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 0);
    for (const target of this.targets) {
      renderer.setRenderTarget(target);
      renderer.clear(true, false, false);
    }
    renderer.setRenderTarget(null);
    renderer.setClearColor(clearColor, clearAlpha);
  }

  /**
   * Un pas de simulation.
   * @param {number} meltRate part de glace fondue depuis le pas précédent (0 à 1)
   * @param {?{u: number, v: number, strength: number, radius: number}} drop impact éventuel
   */
  step(meltRate = 0, drop = null) {
    const { uniforms } = this.material;
    uniforms.uState.value = this.targets[0].texture;
    uniforms.uMeltRate.value = meltRate;
    if (drop) uniforms.uDrop.value.set(drop.u, drop.v, drop.strength, drop.radius);
    else uniforms.uDrop.value.set(0, 0, 0, 1);

    this.renderer.setRenderTarget(this.targets[1]);
    this.renderer.render(this.scene, this.camera);
    this.renderer.setRenderTarget(null);
    this.targets.reverse();
  }
}
