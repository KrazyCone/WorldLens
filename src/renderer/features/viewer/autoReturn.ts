/**
 * When the 3D camera is high above the world, the map has more to show than
 * the LOD view. This decision is a tiny pure function so the page effect stays
 * trivial and the threshold is tested.
 */

/** Above this camera height the viewer returns to the 2D map. */
export const AUTO_2D_HEIGHT = 300;

export function shouldReturnTo2D(cameraY: number, enabled: boolean, threshold = AUTO_2D_HEIGHT): boolean {
  return enabled && Number.isFinite(cameraY) && cameraY > threshold;
}
