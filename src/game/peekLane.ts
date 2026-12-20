import { Entities, type Entity } from "cs_script/point_script";

export const PEEK_DISTANCES = ["near", "mid", "far"] as const;
export type PeekDistance = (typeof PEEK_DISTANCES)[number];
export const PEEK_GAPS = ["narrow", "mid", "wide"] as const;
export type PeekGap = (typeof PEEK_GAPS)[number];

const distancePositions: Record<PeekDistance, number> = { near: 0, mid: 0.5, far: 1 };
const gapPositions: Record<PeekGap, number> = { narrow: 0, mid: 0.5, wide: 1 };

function findMovers(name: string): Entity[] {
  return Entities.FindByName(name).filter((entity) =>
    entity.IsValid() && entity.GetClassName() === "func_movelinear");
}

export class PeekLane {
  private currentDistance: PeekDistance = "mid";
  private currentGap: PeekGap = "mid";
  private wall: Entity | undefined;
  private shutters: Entity[] = [];

  get distance(): PeekDistance {
    return this.currentDistance;
  }

  get gap(): PeekGap {
    return this.currentGap;
  }

  get issue(): string {
    if (!this.wall?.IsValid()) return "Use one func_movelinear named peek_wall";
    if (this.shutters.length === 0 || this.shutters.some((shutter) => !shutter.IsValid())) {
      return "Check func_movelinear peek_gap";
    }
    if (!this.shuttersReady()) return "Parent each peek_gap to peek_wall";
    return "";
  }

  refreshEntities(): void {
    const walls = findMovers("peek_wall");
    this.wall = walls.length === 1 ? walls[0] : undefined;
    this.shutters = findMovers("peek_gap");
    this.setDistance(this.currentDistance);
    this.setGap(this.currentGap);
  }

  setDistance(distance: PeekDistance): void {
    this.currentDistance = distance;
    if (this.wall?.IsValid()) {
      this.wall.FireInput({ input: "SetPosition", value: distancePositions[distance] });
    }
  }

  setGap(gap: PeekGap): void {
    this.currentGap = gap;
    if (!this.shuttersReady()) return;
    for (const shutter of this.shutters) {
      shutter.FireInput({ input: "SetPosition", value: gapPositions[gap] });
    }
  }

  private shuttersReady(): boolean {
    return this.wall?.IsValid() === true &&
      this.shutters.every((shutter) => shutter.IsValid() && shutter.GetParent() === this.wall);
  }
}
