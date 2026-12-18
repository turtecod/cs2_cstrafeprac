import * as Valve from "cs_script/point_script";
import type { CSPrecache, Entity } from "cs_script/point_script";

type Vector = ReturnType<Entity["GetAbsOrigin"]>;

// All strips have a one-unit Y width. Their X lengths double at each index.
const stripCount = 14;
const stripModels = Array.from({ length: stripCount }, (_, index) => stripModel(index));
const radiansToDegrees = 180 / Math.PI;
const loadTimeout = 20;

let modelPrecache: CSPrecache | undefined;
let loadDeadline = 0;
let state: "idle" | "loading" | "ready" | "failed" = "idle";

export function prepareGraphModels(): void {
  if (state !== "idle") return;
  try {
    modelPrecache = Valve.Instance.Precache({ resources: stripModels });
    loadDeadline = Valve.Instance.GetGameTime() + loadTimeout;
    state = modelPrecache ? "loading" : "failed";
  } catch {
    state = "failed";
  }
}

export function graphModelStatus(): typeof state {
  if (state === "loading") {
    try {
      if (modelPrecache?.IsLoadedForAll()) state = "ready";
      else if (Valve.Instance.GetGameTime() >= loadDeadline) state = "failed";
    } catch {
      state = "failed";
    }
  }
  return state;
}

export function releaseGraphModelAssets(): void {
  try {
    modelPrecache?.Release();
  } catch {
    // The engine can release the request before the script reload callback.
  } finally {
    modelPrecache = undefined;
    state = "idle";
  }
}

export function graphModelPlacement(start: Vector, end: Vector, normal: Vector, width: number) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const dz = end.z - start.z;
  const horizontal = Math.hypot(dx, dy);
  const length = Math.hypot(horizontal, dz);
  if (!Number.isFinite(length) || !Number.isFinite(width) || length <= 0 || width <= 0) {
    throw new Error("invalid wall graph model dimensions");
  }

  // Round the aspect ratio up so adjacent histogram bars have room between them.
  const index = Math.max(0, Math.min(stripCount - 1, Math.ceil(Math.log2(length / width)) + 4));
  const model = stripModel(index);
  const scale = length / 2 ** (index - 4);

  const yaw = Math.atan2(dy, dx);
  const pitch = Math.atan2(-dz, horizontal);
  const sinPitch = Math.sin(pitch);
  const cosYaw = Math.cos(yaw);
  const sinYaw = Math.sin(yaw);
  // Keep local Z (the thin face's normal) aligned with the wall plane normal.
  const localY = -sinYaw * normal.x + cosYaw * normal.y;
  const localZ = sinPitch * (cosYaw * normal.x + sinYaw * normal.y) + Math.cos(pitch) * normal.z;
  const roll = Math.atan2(-localY, localZ);

  return {
    model,
    scale,
    origin: { x: start.x + dx / 2, y: start.y + dy / 2, z: start.z + dz / 2 },
    angles: { pitch: pitch * radiansToDegrees, yaw: yaw * radiansToDegrees, roll: roll * radiansToDegrees },
  };
}

function stripModel(index: number): string {
  return `models/cstrafe_practice/graph/strip_${index}.vmdl`;
}
