export interface JoystickDirections {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
}

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface VehicleLike {
  position: Vec3Like;
  entityType: number;
}

export function computeJoystickDirections(
  nx: number,
  ny: number,
  deadzone = 0.22
): JoystickDirections {
  return {
    up: ny < -deadzone,
    down: ny > deadzone,
    left: nx < -deadzone,
    right: nx > deadzone,
  };
}

export function clampJoystickOffset(
  dx: number,
  dy: number,
  maxRadius: number
): { dx: number; dy: number; nx: number; ny: number } {
  const dist = Math.hypot(dx, dy);
  let cx = dx;
  let cy = dy;
  if (dist > maxRadius && dist > 0) {
    cx = (dx / dist) * maxRadius;
    cy = (dy / dist) * maxRadius;
  }
  return {
    dx: cx,
    dy: cy,
    nx: maxRadius > 0 ? cx / maxRadius : 0,
    ny: maxRadius > 0 ? cy / maxRadius : 0,
  };
}

export function findNearestVehicle<T extends VehicleLike>(
  playerPos: Vec3Like | null | undefined,
  vehicles: T[] | null | undefined,
  maxDistance = 10.5
): T | null {
  if (!playerPos || !vehicles || vehicles.length === 0) return null;
  let best: T | null = null;
  let bestDist = maxDistance;
  for (const v of vehicles) {
    if (!v || !v.position) continue;
    const dx = v.position.x - playerPos.x;
    const dy = v.position.y - playerPos.y;
    const dz = v.position.z - playerPos.z;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (d <= bestDist) {
      bestDist = d;
      best = v;
    }
  }
  return best;
}

export function createKeyRefCounter(onChange: (code: string, pressed: boolean) => void) {
  const sources = new Map<string, Set<string>>();

  function setKeySource(code: string, sourceId: string, pressed: boolean): void {
    let set = sources.get(code);
    if (!set) {
      set = new Set<string>();
      sources.set(code, set);
    }
    const wasPressed = set.size > 0;
    if (pressed) {
      set.add(sourceId);
    } else {
      set.delete(sourceId);
    }
    const isPressed = set.size > 0;
    if (wasPressed !== isPressed) {
      onChange(code, isPressed);
    }
  }

  function releaseSource(sourceId: string): void {
    for (const code of sources.keys()) {
      setKeySource(code, sourceId, false);
    }
  }

  function isPressed(code: string): boolean {
    const set = sources.get(code);
    return !!(set && set.size > 0);
  }

  return { setKeySource, releaseSource, isPressed };
}

export function clampUnscaledDelta(deltaSeconds: number, maxDelta = 1 / 20): number {
  if (!Number.isFinite(deltaSeconds) || deltaSeconds < 0) return 0;
  return Math.min(deltaSeconds, maxDelta);
}

export function computePortraitFov(width: number, height: number, baseFov = 80): number {
  if (width <= 0 || height <= 0) return baseFov;
  const aspect = width / height;
  if (aspect >= 1) return baseFov;
  // Slightly widen vertical FOV on tall portrait phones so horizontal sightlines stay playable
  const boost = (1 - aspect) * 34;
  return Math.round(Math.min(100, Math.max(baseFov, baseFov + boost)));
}

export function pruneTouchIds(activeIds: Set<number>, liveIds: Iterable<number>): void {
  const liveSet = liveIds instanceof Set ? liveIds : new Set(liveIds);
  for (const id of activeIds) {
    if (!liveSet.has(id)) {
      activeIds.delete(id);
    }
  }
}

