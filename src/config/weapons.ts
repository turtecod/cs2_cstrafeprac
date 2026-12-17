const MAX_SPEED: Readonly<Partial<Record<string, number>>> = {
  weapon_ak47: 215,
  weapon_m4a1: 225,
  weapon_m4a1_silencer: 225,
  weapon_awp: 200,
  weapon_ssg08: 230,
  weapon_deagle: 230,
  weapon_usp_silencer: 240,
  weapon_glock: 240,
  weapon_hkp2000: 240,
  weapon_galilar: 215,
  weapon_famas: 220,
};

const DEFAULT_MAX_SPEED = 220;
const SCOPED_AWP_MAX_SPEED = 100;

export function getAccuracyThreshold(weaponName: string, scoped: boolean): number {
  const maxSpeed = weaponName === "weapon_awp" && scoped
    ? SCOPED_AWP_MAX_SPEED
    : Object.hasOwn(MAX_SPEED, weaponName)
      ? MAX_SPEED[weaponName] ?? DEFAULT_MAX_SPEED
      : DEFAULT_MAX_SPEED;

  return maxSpeed * 34 / 100;
}
