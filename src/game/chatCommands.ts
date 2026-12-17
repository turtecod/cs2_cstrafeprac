import type { CSPlayerPawn } from "cs_script/point_script";
import type { PracticeMode } from "./botManager";

const weaponCommands = {
  "!ak": "weapon_ak47",
  "!m4": "weapon_m4a1",
  "!m4a1": "weapon_m4a1_silencer",
  "!awp": "weapon_awp",
  "!deagle": "weapon_deagle",
  "!usp": "weapon_usp_silencer",
} as const;

export type PracticeWeapon = (typeof weaponCommands)[keyof typeof weaponCommands];

export type PracticeCommand =
  | { type: "weapon"; weaponName: PracticeWeapon }
  | { type: "lane"; lane: "open" | "peek" }
  | { type: "mode"; mode: PracticeMode }
  | { type: "reset" }
  | { type: "hud" };

export function parseChatCommand(text: string): PracticeCommand | undefined {
  const command = text.trim().toLowerCase().replace(/\s+/g, " ");
  if (Object.hasOwn(weaponCommands, command)) {
    return { type: "weapon", weaponName: weaponCommands[command as keyof typeof weaponCommands] };
  }
  switch (command) {
    case "!lane": return { type: "lane", lane: "open" };
    case "!peek": return { type: "lane", lane: "peek" };
    case "!mode static": return { type: "mode", mode: "STATIC" };
    case "!mode peek": return { type: "mode", mode: "PEEK_CORNER" };
    case "!mode move": return { type: "mode", mode: "MOVING_TARGET" };
    case "!reset": return { type: "reset" };
    case "!hud": return { type: "hud" };
    default: return undefined;
  }
}

export function givePracticeWeapon(pawn: CSPlayerPawn, weaponName: PracticeWeapon): void {
  pawn.DestroyWeapons();
  pawn.GiveNamedItem(weaponName, true);
}
