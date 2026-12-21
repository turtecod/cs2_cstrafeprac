import type { CSPlayerPawn } from "cs_script/point_script";
import { isHistoryLimit } from "../core/practiceHistory";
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
  | { type: "mode"; mode: PracticeMode; openStrafe?: boolean }
  | { type: "reset" }
  | { type: "hud" }
  | { type: "speed-pause" }
  | { type: "advanced"; enabled?: boolean }
  | { type: "history"; limit: number | null };

export function parseChatCommand(text: string): PracticeCommand | undefined {
  const command = text.trim().toLowerCase().replace(/\s+/g, " ");
  if (Object.hasOwn(weaponCommands, command)) {
    return { type: "weapon", weaponName: weaponCommands[command as keyof typeof weaponCommands] };
  }
  if (command === "!history" || command.startsWith("!history ")) {
    const value = command.slice("!history".length).trim();
    const limit = Number(value);
    return { type: "history", limit: /^\d+$/.test(value) && isHistoryLimit(limit) ? limit : null };
  }
  switch (command) {
    case "!lane": return { type: "lane", lane: "open" };
    case "!peek": return { type: "lane", lane: "peek" };
    case "!mode open": return { type: "mode", mode: "OPEN" };
    case "!mode static": return { type: "mode", mode: "OPEN", openStrafe: false };
    case "!mode peek": return { type: "mode", mode: "PEEK_CORNER" };
    case "!mode move": return { type: "mode", mode: "OPEN", openStrafe: true };
    case "!mode analysis": return { type: "mode", mode: "ANALYSIS" };
    case "!reset": return { type: "reset" };
    case "!hud": return { type: "hud" };
    case "!speedpause": return { type: "speed-pause" };
    case "!advanced": return { type: "advanced" };
    case "!advanced on": return { type: "advanced", enabled: true };
    case "!advanced off": return { type: "advanced", enabled: false };
    default: return undefined;
  }
}

export function givePracticeWeapon(pawn: CSPlayerPawn, weaponName: PracticeWeapon): void {
  pawn.DestroyWeapons();
  pawn.GiveNamedItem(weaponName, true);
}
