// Device pixels per CSS pixel for the game's canvases (0.5.02, the battery). Current phones report
// 3 or more, which makes the floor's canvas nine times the pixels of a ratio of 1: every frame the
// whole of it is cleared, drawn and handed to the graphics chip. At 2 the canvas has 44% of the
// pixels of 3 and text and thin lines stay sharp at a phone's size (the browser scales the picture
// up the last step); the game screen sets that cap on touch screens (setMaxPixelRatio). The floor,
// its chunk cache and the small map all read the ratio here, so they always agree.

let cap = Infinity;

/** The most device pixels per CSS pixel the canvases use (Infinity, or anything not above 0: no cap). */
export function setMaxPixelRatio(n) {
  cap = n > 0 ? n : Infinity;
}

/** Device pixels per CSS pixel to draw at: the screen's, no more than the cap. */
export function pixelRatio() {
  return Math.min(globalThis.devicePixelRatio || 1, cap);
}

/** The cap a device gets: 2 on a touch screen (a phone or tablet), none elsewhere. */
export const TOUCH_MAX_RATIO = 2;
export const maxRatioFor = (touch) => (touch ? TOUCH_MAX_RATIO : Infinity);
