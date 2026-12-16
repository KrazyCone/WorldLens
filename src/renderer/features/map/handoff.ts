/**
 * Guards for the automatic 2D map <-> 3D viewer hand-off.
 *
 * Kept outside React on purpose. The old MapPage kept the "armed" flag in
 * component state, so leaving the 3D view remounted the map with the flag
 * fresh and the restored block-level zoom could trigger the dive straight
 * back to 3D. The flag now lives here: a hand-off only fires after the map
 * has really been seen at a wider zoom, it stays disarmed for a short while
 * after every switch, and the map remembers to reopen at a wide zoom.
 */

/** Zoom (blocks per pixel) at which zooming in opens the 3D view. */
export const AUTO_3D_SCALE = 1;
/** The map must zoom out past this level before the hand-off arms again. */
export const AUTO_3D_REARM_SCALE = 2.5;
/** Zoom the map reopens at after the viewer sends the user back. */
export const MAP_RETURN_SCALE = 4;

const SUPPRESS_MS = 1500;
const FOCUS_TIMEOUT_MS = 5000;

let armed = false;
let suppressUntil = 0;
let pendingFocus: { x: number; z: number; scale: number; at: number } | null = null;

/**
 * True when the map should now open the 3D view. Passing a scale above the
 * re-arm level arms the hand-off; a scale at block detail fires it once.
 */
export function shouldHandOff(scale: number, enabled: boolean, now = Date.now()): boolean {
  if (!enabled) {
    if (scale > AUTO_3D_REARM_SCALE) armed = true;
    return false;
  }
  if (scale > AUTO_3D_REARM_SCALE) {
    armed = true;
    return false;
  }
  if (!armed || scale > AUTO_3D_SCALE || now < suppressUntil) return false;
  armed = false;
  suppressUntil = now + SUPPRESS_MS;
  return true;
}

/** Stop automatic 3D hand-off for a moment, e.g. after the viewer sent the user back. */
export function suppressHandOff(now = Date.now()): void {
  armed = false;
  suppressUntil = now + SUPPRESS_MS;
}

/** Remember where the 2D map should open after the 3D view switched to it. */
export function requestMapFocus(x: number, z: number, scale = MAP_RETURN_SCALE): void {
  pendingFocus = { x, z, scale, at: Date.now() };
}

export function takeMapFocus(now = Date.now()): { x: number; z: number; scale: number } | null {
  if (!pendingFocus) return null;
  const focus = pendingFocus;
  pendingFocus = null;
  if (now - focus.at > FOCUS_TIMEOUT_MS) return null;
  return { x: focus.x, z: focus.z, scale: focus.scale };
}

/** Reset the module state. Used by tests. */
export function resetHandoffState(): void {
  armed = false;
  suppressUntil = 0;
  pendingFocus = null;
}
