export const builtinAvatars = {
  'yan-regular': { label: '严茫熙 · 常规制服', module: 'yan_mangxi_regular.js' },
  'yan-street': { label: '严茫熙 · 街头风', module: 'yan_mangxi_street.js' },
} as const;

export type BuiltinAvatar = keyof typeof builtinAvatars;
export type AvatarSelection = 'default' | 'vrm' | BuiltinAvatar;

export interface ModelTuning extends RelaxedArmTuning {
  brightness: number;
}

export const brightnessRange = { min: 10, max: 200 };

export interface RelaxedArmTuning {
  abduction: number;
  wristTilt: number;
}

export const defaultRelaxedArms: Readonly<RelaxedArmTuning> = { abduction: 9.5, wristTilt: 0 };
export const builtinRelaxedArms: Readonly<RelaxedArmTuning> = { abduction: 12.5, wristTilt: 6 };
export const relaxedArmLimit: Readonly<RelaxedArmTuning> = { abduction: 26, wristTilt: 20 };

export function hasBuiltinAvatar(id: string): id is BuiltinAvatar {
  if (!Object.hasOwn(builtinAvatars, id)) return false;
  const modules: readonly string[] = import.meta.env.PIU_BUILTIN_AVATARS;
  return modules.includes(`avatars/${builtinAvatars[id as BuiltinAvatar].module}`);
}

export async function loadBuiltinAvatarData(id: BuiltinAvatar): Promise<ArrayBuffer> {
  const url = new URL(`${import.meta.env.BASE_URL}avatars/${builtinAvatars[id].module}`, document.baseURI);
  let encoded: string;
  try {
    ({ default: encoded } = await import(/* @vite-ignore */ url.href));
  } catch {
    url.searchParams.set('retry', Date.now().toString(36));
    try {
      ({ default: encoded } = await import(/* @vite-ignore */ url.href));
    } catch {
      throw new Error('内置模型资源无法加载，请检查站点的模型资源后刷新页面。');
    }
  }
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}
