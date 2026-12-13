import type { Material } from 'three';
import type { ModelTuning } from './avatars';

// Apply exposure before tone mapping. Keep the previous MToon correction at
// 100% and do not touch alpha, texture colors, stage lights or shadow passes.
export function attachBrightness(material: Material, tuning: ModelTuning): void {
  const toon = 'isMToonMaterial' in material && material.isMToonMaterial;
  const gain = toon ? 'vec3(0.33, 0.30, 0.24) * modelBrightness' : 'modelBrightness';
  const compile = material.onBeforeCompile.bind(material);
  const brightness = { get value() { return (tuning.brightness ?? 100) / 100; } };
  material.onBeforeCompile = (shader, renderer) => {
    compile(shader, renderer);
    shader.uniforms.modelBrightness = brightness;
    const token = '#include <tonemapping_fragment>';
    shader.fragmentShader = 'uniform float modelBrightness;\n' + shader.fragmentShader.replace(
      token, `gl_FragColor.rgb *= ${gain};\n${token}`,
    );
  };
}
