// Inline SVG drawings for the interface: building icons, DEB's face, ID-badge portraits.
// All markup here is static or built from validated values (see safeColor), so it is safe as HTML.
import { safeColor } from './dom.js';
import { SUPPLIES, SUPPLY_MARKS } from '../content/supplies.js';

const S = 'stroke="#111" stroke-width="2"';

/**
 * (0.5.02) A supply's symbol (SUPPLY_MARKS: what it does for the security holding it) on a round
 * badge in the supply's colour, centred on (cx, cy) with radius r, as SVG to go inside another
 * drawing's viewBox. `ring`: the badge's rim colour.
 */
function markAt(track, cx, cy, r, ring = '#111') {
  const k = r / 7;
  const edge = ring === '#111' ? '' : `<circle cx="${cx}" cy="${cy}" r="${(r * 1.17).toFixed(2)}" fill="#111"/>`;
  return `${edge}<circle cx="${cx}" cy="${cy}" r="${r}" fill="${SUPPLIES[track].color}" stroke="${ring}" stroke-width="${(r / 5).toFixed(2)}"/>`
    + `<path d="${SUPPLY_MARKS[track]}" transform="translate(${cx} ${cy}) scale(${k.toFixed(3)})" fill="#fff" stroke="#111" stroke-width="${(1.5 / k).toFixed(2)}" stroke-linejoin="round" paint-order="stroke"/>`;
}

/**
 * (0.5.02) One of the four supplies as a badge: its symbol, white, on a disc of its colour. The sheet's
 * stock, the handbook and the machines' icons all use it, so a player learns four symbols once.
 */
export function supplyBadge(track) {
  if (!Object.hasOwn(SUPPLY_MARKS, track)) return '';
  return `<svg class="supply-badge" viewBox="0 0 20 20" aria-hidden="true" focusable="false">${markAt(track, 10, 10, 8.6)}</svg>`;
}

/**
 * A machine of The Back (0.4, stage 3): a coloured machine with a window showing what it makes and
 * the yellow out arrow; (0.5.02) and in its corner the badge of what that supply does for security.
 */
function machine(track, color, inside) {
  return `<rect x="3" y="3" width="34" height="34" rx="5" fill="#4b5058" ${S}/>
    <rect x="6.5" y="6.5" width="27" height="27" rx="4" fill="${color}" stroke="#111" stroke-width="1.6"/>
    <g transform="translate(23.5 15.5) scale(0.84) translate(-20 -19)">
    <circle cx="20" cy="19" r="9.5" fill="#fbfbf4" stroke="#111" stroke-width="1.8"/>${inside}</g>
    <path d="M32 24l6.5 4.5-6.5 4.5z" fill="#ffe14a" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/>
    ${markAt(track, 12, 28, 9.2, '#fbfbf4')}`;
}

const BUILDING = {
  crate: `<rect x="5" y="5" width="30" height="30" fill="#c8915a" stroke="#6b3f17" stroke-width="2.5"/>
    <rect x="9.5" y="9.5" width="21" height="21" fill="none" stroke="#6b3f17" stroke-width="2"/>
    <path d="M9.5 9.5l21 21M30.5 9.5l-21 21" stroke="#6b3f17" stroke-width="2"/>`,
  sprinkler: `<path d="M20 18L5 38h30z" fill="#f97316" opacity=".6"/>
    <rect x="18" y="1" width="4" height="6" fill="#111"/>
    <circle cx="20" cy="15" r="10" fill="#374151" ${S}/>
    <circle cx="20" cy="15" r="5" fill="#dc2626"/>`,
  forklift: `<rect x="3" y="12" width="21" height="16" rx="3" fill="#eab308" ${S}/>
    <rect x="7" y="15" width="9" height="8" rx="1" fill="#1f2937"/>
    <rect x="24" y="8" width="4" height="25" fill="#374151"/>
    <path d="M28 18h10M28 28h10" stroke="#6b7280" stroke-width="3"/>
    <circle cx="9" cy="31" r="4" fill="#111"/><circle cx="20" cy="31" r="4" fill="#111"/>`,
  railgun: `<rect x="2" y="15" width="26" height="12" rx="3" fill="#475569" ${S}/>
    <rect x="26" y="18" width="12" height="6" fill="#94a3b8" ${S}/>
    <path d="M7 15v-5h8v5" fill="#facc15" stroke="#111" stroke-width="2"/>
    <path d="M8 21h14" stroke="#38bdf8" stroke-width="3" stroke-linecap="round"/>
    <circle cx="9" cy="31" r="3.5" fill="#111"/><circle cx="21" cy="31" r="3.5" fill="#111"/>`,
  salesman: `<rect x="3" y="6" width="20" height="15" rx="2" fill="#1f2937" ${S}/>
    <rect x="6" y="9" width="14" height="9" fill="#38bdf8"/>
    <path d="M9 21l-2 5M17 21l2 5" stroke="#111" stroke-width="2"/>
    <circle cx="30" cy="12" r="5" fill="#f5c9a0" stroke="#111" stroke-width="1.8"/>
    <path d="M23 35v-9q0-7 7-7t7 7v9z" fill="#b91c1c" ${S}/>
    <path d="M30 20v8" stroke="#facc15" stroke-width="2.5"/>
    <rect x="2" y="28" width="19" height="7" rx="1.5" fill="#a16207" ${S}/>`,
  wetfloor: `<path d="M20 3L38 35H2z" fill="#facc15" stroke="#111" stroke-width="2.5" stroke-linejoin="round"/>
    <path d="M20 13v11" stroke="#111" stroke-width="4" stroke-linecap="round"/><circle cx="20" cy="29.5" r="2.4" fill="#111"/>`,
  samples: `<path d="M8 26v11M32 26v11" stroke="#111" stroke-width="3"/>
    <rect x="3" y="20" width="34" height="7" rx="1.5" fill="#f472b6" ${S}/>
    <path d="M9 20l4-9h7l-3 9z" fill="#fde047" stroke="#111" stroke-width="1.6" stroke-linejoin="round"/>
    <path d="M26 20l2-11" stroke="#6b3f17" stroke-width="1.6"/><circle cx="28.3" cy="8" r="3.3" fill="#fb923c" stroke="#111" stroke-width="1.4"/>`,
  // The Back's parts (0.4).
  conv: `<rect x="2" y="9" width="36" height="22" rx="3" fill="#2b2f36" ${S}/>
    <path d="M8 14l5 6-5 6M17 14l5 6-5 6M26 14l5 6-5 6" fill="none" stroke="#facc15" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>
    <path d="M30 5l3-3 3 3-3 3z" fill="#c8915a" stroke="#111" stroke-width="1.2"/>`,
  split: `<path d="M2 15h14q6 0 10-6l4-6M16 25q6 0 10 6l4 6M2 15v10h36" fill="none" stroke="#2b2f36" stroke-width="7" stroke-linejoin="round"/>
    <path d="M10 20l11-4 7-10 5 3-6 11 6 11-5 3-7-10z" fill="#d4d8dc" stroke="#111" stroke-width="2" stroke-linejoin="round"/>`,
  // The parts that sort a belt's two rows (0.4.04): a belt with a plate on it, its arrows in the
  // left row's blue and the right row's pink.
  // (0.5) The Side Shover, as on the floor: a plough blade across the belt, the closed row behind it
  // hazard-striped, and the bright green arrow along the row everything goes on.
  shove: `<rect x="2" y="9" width="36" height="22" rx="3" fill="#2b2f36" ${S}/>
    <path d="M6 30L24 21H37V30z" fill="#f2c21b"/>
    <path d="M14 30l6-3M20 30l8-9M26 30l8-9M32 30l5-6" stroke="#222" stroke-width="2.6"/>
    <path d="M6 30L24 21H37V30z" fill="none" stroke="#111" stroke-width="1.6" stroke-linejoin="round"/>
    <path d="M6 30L24 21" stroke="#111" stroke-width="5.5" stroke-linecap="round"/>
    <path d="M6 30L24 21" stroke="#d4d8dc" stroke-width="3" stroke-linecap="round"/>
    <path d="M3 12.5h22v-4l12 6-12 6v-4H3z" fill="#7cfc00" stroke="#111" stroke-width="1.6" stroke-linejoin="round"/>`,
  swap: `<rect x="2" y="9" width="36" height="22" rx="3" fill="#2b2f36" ${S}/>
    <rect x="9" y="6" width="22" height="28" rx="4" fill="#3b4148" stroke="#a5b4fc" stroke-width="2"/>
    <path d="M12 14q8 0 14 12M12 26q8 0 14-12" fill="none" stroke="#111" stroke-width="5" stroke-linecap="round"/>
    <path d="M12 14q8 0 14 12" fill="none" stroke="#7dd3fc" stroke-width="2.6" stroke-linecap="round"/>
    <path d="M12 26q8 0 14-12" fill="none" stroke="#fca5a5" stroke-width="2.6" stroke-linecap="round"/>`,
  shuffle: `<rect x="2" y="9" width="36" height="22" rx="3" fill="#2b2f36" ${S}/>
    <rect x="7" y="6" width="26" height="28" rx="4" fill="#3b4148" stroke="#fde047" stroke-width="2"/>
    <path d="M10 14q5 0 6.5 6t6.5 6q5 0 7-6M10 26q5 0 6.5-6t6.5-6q5 0 7 6" fill="none" stroke="#111" stroke-width="5" stroke-linecap="round"/>
    <path d="M10 14q5 0 6.5 6t6.5 6q5 0 7-6" fill="none" stroke="#7dd3fc" stroke-width="2.6" stroke-linecap="round"/>
    <path d="M10 26q5 0 6.5-6t6.5-6q5 0 7 6" fill="none" stroke="#fca5a5" stroke-width="2.6" stroke-linecap="round"/>`,
  over: `<rect x="13" y="2" width="14" height="36" fill="#2b2f36" ${S}/>
    <rect x="2" y="13" width="36" height="14" fill="#2b2f36" ${S}/>
    <rect x="10" y="10" width="20" height="20" fill="#facc15" ${S}/>
    <path d="M10 14l4-4M10 22l12-12M10 30l20-20M18 30l12-12M26 30l4-4" stroke="#111" stroke-width="2.4"/>
    <rect x="15" y="10" width="10" height="20" fill="#2b2f36" stroke="#111" stroke-width="1.5"/>
    <path d="M17 22l3-4 3 4" fill="none" stroke="#facc15" stroke-width="2"/>`,
  intern: `<circle cx="20" cy="9" r="6.5" fill="#f2c9a0" ${S}/>
    <path d="M13.5 8q1-7 6.5-7t6.5 7q-3-3-6.5-3t-6.5 3z" fill="#6b4423" stroke="#111" stroke-width="1.5"/>
    <path d="M11 36v-14q0-7 9-7t9 7v14z" fill="#ff8c1a" ${S}/>
    <path d="M12 25h16M12 30h16" stroke="#f7f3b0" stroke-width="2"/>
    <path d="M28 20l8-3" stroke="#ff8c1a" stroke-width="3.5" stroke-linecap="round"/>`,
  bin: `<rect x="4" y="5" width="32" height="30" rx="4" fill="#9aa1a9" ${S}/>
    <rect x="8" y="9" width="24" height="18" fill="#2f3439"/>
    <path d="M8 13l14 14M8 21l6 6M14 9l18 18M22 9l10 10M8 27l18-18M8 19l10-10M18 27l14-14M26 27l6-6" stroke="#cfd4d8" stroke-width="1"/>
    <rect x="3" y="25" width="34" height="10" rx="2" fill="#d9372b" ${S}/>
    <path d="M9 30h22" stroke="#fff" stroke-width="2.5" stroke-dasharray="3 1.5"/>`,
  // The Back's machines (0.4, stage 3): a coloured machine with a window showing
  // what it makes, and the yellow out arrow.
  // (0.5.02) Each with the badge of what its supply does for security (machine() above).
  still: machine('dmg', '#d9372b', '<path d="M18 12h4v3q3 1 3 4v6h-10v-6q0-3 3-4z" fill="#d9372b" stroke="#111" stroke-width="1.4"/><rect x="16.5" y="19" width="7" height="3" fill="#fbfbf4"/>'),
  cannery: machine('spd', '#3fae49', '<rect x="16" y="12" width="8" height="14" rx="2" fill="#3fae49" stroke="#111" stroke-width="1.4"/><path d="M21 14l-3 5h2.5l-1.5 4 3.5-5.5h-2.5z" fill="#f2c21b"/>'),
  spooler: machine('rng', '#ff8c1a', '<circle cx="20" cy="19" r="5.5" fill="none" stroke="#111" stroke-width="4.5"/><circle cx="20" cy="19" r="5.5" fill="none" stroke="#ff8c1a" stroke-width="2.6"/>'),
  bender: machine('wire', '#8b5cf6', '<ellipse cx="18" cy="19" rx="4.5" ry="5" fill="none" stroke="#111" stroke-width="3"/><ellipse cx="22" cy="19" rx="4.5" ry="5" fill="none" stroke="#111" stroke-width="3"/><ellipse cx="18" cy="19" rx="4.5" ry="5" fill="none" stroke="#8f979f" stroke-width="1.4"/><ellipse cx="22" cy="19" rx="4.5" ry="5" fill="none" stroke="#8f979f" stroke-width="1.4"/>'),
  // (0.5) The Bundler: two intakes (the left row's blue, the right row's pink) running into its
  // wrapping ring, a bundle of Spite and Cola in it, and one way out. Two in, one out.
  bundle: `<rect x="3" y="3" width="34" height="34" rx="5" fill="#4b5058" ${S}/>
    <rect x="6.5" y="6.5" width="27" height="27" rx="4" fill="#2f8fe0" stroke="#111" stroke-width="1.6"/>
    <path d="M13 11.5l7 6M13 28.5l7-6" stroke="#111" stroke-width="4" stroke-linecap="round"/><path d="M13 11.5l7 6M13 28.5l7-6" stroke="#f5f5f5" stroke-width="2" stroke-linecap="round"/>
    <rect x="6.5" y="7" width="8" height="8" rx="1.5" fill="#15191d" stroke="#7dd3fc" stroke-width="1.8"/><rect x="6.5" y="25" width="8" height="8" rx="1.5" fill="#15191d" stroke="#fca5a5" stroke-width="1.8"/>
    <circle cx="22.5" cy="20" r="7.5" fill="none" stroke="#111" stroke-width="4"/><circle cx="22.5" cy="20" r="7.5" fill="none" stroke="#d4d8dc" stroke-width="2.2"/>
    <path d="M22.5 15a5 5 0 0 0 0 10z" fill="#e0402f"/><path d="M22.5 15a5 5 0 0 1 0 10z" fill="#3fae49"/><circle cx="22.5" cy="20" r="5" fill="none" stroke="#111" stroke-width="1.2"/>
    <path d="M31 15l7 5-7 5z" fill="#ffe14a" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/>`,
  // (0.5) The BOGO Machine: an off-white copier, one intake, two trays (blue and pink rims) and a
  // red-and-yellow "2 FOR 1" price burst. One in, two out.
  bogo: `<rect x="3" y="3" width="34" height="34" rx="5" fill="#4b5058" ${S}/>
    <rect x="6.5" y="6.5" width="27" height="27" rx="4" fill="#ece7da" stroke="#111" stroke-width="1.6"/>
    <rect x="5" y="15.5" width="8" height="9" rx="1.5" fill="#15191d" stroke="#f5f5f5" stroke-width="1.6"/>
    <rect x="26" y="7" width="8" height="8" rx="1.5" fill="#15191d" stroke="#7dd3fc" stroke-width="1.8"/><rect x="26" y="25" width="8" height="8" rx="1.5" fill="#15191d" stroke="#fca5a5" stroke-width="1.8"/>
    <path d="M20 4.5l2.6 4.6 5-1.6-1.1 5.2 4.9 2.1-4 3.5 2.9 4.4-5.3.4-.4 5.3-4.4-2.9-3.4 4-2.2-4.9-5.1 1.1 1.5-5-4.5-2.7 4.5-2.6-1.6-5.1 5.2 1.1 2.1-4.9 3.5 4z" fill="#e0402f" stroke="#111" stroke-width="1.4" stroke-linejoin="round" transform="translate(0 2) scale(1 0.95)"/>
    <circle cx="19.6" cy="20.5" r="6.2" fill="#ffe14a"/>
    <text x="19.6" y="19.6" text-anchor="middle" font-size="5.4" font-weight="900" font-family="sans-serif" fill="#b91c1c">2 FOR</text>
    <text x="19.6" y="25" text-anchor="middle" font-size="5.4" font-weight="900" font-family="sans-serif" fill="#b91c1c">1</text>`,
  // The Returns Drop (0.4.01): a chute from above in a hazard frame, with an outlet on every side.
  drop: `<rect x="5" y="5" width="30" height="30" fill="#f2c21b" ${S}/>
    <path d="M5 13l8-8M5 23l18-18M5 33l28-28M15 35l20-20M25 35l10-10" stroke="#222" stroke-width="3"/>
    <rect x="10" y="10" width="20" height="20" rx="2" fill="#8f979f" ${S}/>
    <rect x="13.5" y="13" width="13" height="13" rx="2" fill="#121417" stroke="#111" stroke-width="1.4"/>
    <path d="M16 18.5l4-1.5 3.5 1v4l-3 1.5-4-1z" fill="#c8924f" stroke="#111" stroke-width="1"/>
    <path d="M20 0.5l4.5 4.5h-9zM20 39.5l4.5-4.5h-9zM0.5 20l4.5-4.5v9zM39.5 20l-4.5-4.5v9z" fill="#ffe14a" stroke="#111" stroke-width="1.3" stroke-linejoin="round"/>`,
  // The shop floor's tools (0.4): Razor Wire's coil with its purple tag, and a crate with a steel
  // strap and corner plates.
  wire: `<path d="M3 26q4-16 8 0t8 0 8 0 8 0" fill="none" stroke="#111" stroke-width="5" stroke-linecap="round"/>
    <path d="M3 26q4-16 8 0t8 0 8 0 8 0" fill="none" stroke="#9aa1a9" stroke-width="2.2" stroke-linecap="round"/>
    <ellipse cx="7" cy="20" rx="5" ry="9" fill="none" stroke="#111" stroke-width="2.2"/><ellipse cx="15" cy="20" rx="5" ry="9" fill="none" stroke="#111" stroke-width="2.2"/>
    <ellipse cx="23" cy="20" rx="5" ry="9" fill="none" stroke="#111" stroke-width="2.2"/><ellipse cx="31" cy="20" rx="5" ry="9" fill="none" stroke="#111" stroke-width="2.2"/>
    <path d="M5 9l4 4M9 9l-4 4M21 9l4 4M25 9l-4 4M13 27l4 4M17 27l-4 4M29 27l4 4M33 27l-4 4" stroke="#111" stroke-width="1.8"/>
    <rect x="15" y="30" width="10" height="7" rx="1.5" fill="#a855f7" stroke="#111" stroke-width="1.6"/>`,
  reinforce: `<rect x="5" y="7" width="30" height="28" fill="#c8915a" stroke="#6b3f17" stroke-width="2.5"/>
    <path d="M9.5 11.5l21 19M30.5 11.5l-21 19" stroke="#6b3f17" stroke-width="2"/>
    <rect x="16" y="6" width="8" height="30" fill="#6b7280" stroke="#111" stroke-width="1.8"/>
    <path d="M5 7h7l-7 7zM35 7h-7l7 7zM5 35h7l-7-7zM35 35h-7l7-7z" fill="#9aa1a9" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/>
    <circle cx="20" cy="12" r="1.6" fill="#e5e7eb"/><circle cx="20" cy="30" r="1.6" fill="#e5e7eb"/>`,
  rebuild: `<circle cx="20" cy="20" r="15" fill="#2563eb" ${S}/>
    <path d="M12 28l10-10" stroke="#fff" stroke-width="4.5" stroke-linecap="round"/>
    <path d="M21 12a6 6 0 0 1 8 8l-3-1-3-3z" fill="#fff"/>`,
  remove: `<circle cx="20" cy="20" r="15" fill="#dc2626" ${S}/>
    <path d="M13.5 13.5l13 13M26.5 13.5l-13 13" stroke="#fff" stroke-width="4.5" stroke-linecap="round"/>`,
};

export function buildingIcon(k) {
  return `<svg viewBox="0 0 40 40" aria-hidden="true" focusable="false">${BUILDING[k] || BUILDING.crate}</svg>`;
}

/** DEB the HR chatbot. mood: 'flat' | 'angry' | 'smug'. */
export function debFace(mood = 'flat') {
  const face = mood === 'angry' ? '#fca5a5' : '#d1d5db';
  let eyes, mouth, extra = '';
  if (mood === 'angry') {
    eyes = `<circle cx="21" cy="30" r="4.5" fill="#fff" stroke="#1f2937" stroke-width="2.5"/><circle cx="21" cy="30.5" r="2" fill="#dc2626"/>
      <circle cx="39" cy="30" r="4.5" fill="#fff" stroke="#1f2937" stroke-width="2.5"/><circle cx="39" cy="30.5" r="2" fill="#dc2626"/>`;
    extra = '<path d="M13 21l12 5M47 21l-12 5" stroke="#1f2937" stroke-width="3.5" stroke-linecap="round"/>';
    mouth = '<path d="M20 45q10-8 20 0" fill="none" stroke="#1f2937" stroke-width="3.5" stroke-linecap="round"/>';
  } else if (mood === 'smug') {
    eyes = `<path d="M16 29a5 5 0 0 0 10 0z" fill="#fff" stroke="#1f2937" stroke-width="2.5"/><circle cx="21" cy="30.5" r="1.8" fill="#1f2937"/>
      <path d="M34 29a5 5 0 0 0 10 0z" fill="#fff" stroke="#1f2937" stroke-width="2.5"/><circle cx="39" cy="30.5" r="1.8" fill="#1f2937"/>
      <path d="M15 29h12M33 29h12" stroke="#1f2937" stroke-width="3" stroke-linecap="round"/>`;
    mouth = '<path d="M20 41q11 6 21-4" fill="none" stroke="#1f2937" stroke-width="3.5" stroke-linecap="round"/>';
    extra = '<path d="M14 22l11-1M35 20l11 3" stroke="#1f2937" stroke-width="2.5" stroke-linecap="round"/>';
  } else {
    eyes = `<circle cx="21" cy="29" r="5" fill="#fff" stroke="#1f2937" stroke-width="2.5"/><circle cx="21" cy="29" r="2.1" fill="#1f2937"/>
      <circle cx="39" cy="29" r="5" fill="#fff" stroke="#1f2937" stroke-width="2.5"/><circle cx="39" cy="29" r="2.1" fill="#1f2937"/>`;
    mouth = `<rect x="19" y="39" width="22" height="6" rx="1.5" fill="#fff" stroke="#1f2937" stroke-width="2.5"/>
      <path d="M24.5 39v6M30 39v6M35.5 39v6" stroke="#1f2937" stroke-width="1.6"/>`;
  }
  return `<svg viewBox="0 0 60 60" aria-hidden="true" focusable="false">
    <line x1="30" y1="5" x2="30" y2="13" stroke="#374151" stroke-width="3"/>
    <circle cx="30" cy="5" r="4" fill="#dc2626" stroke="#1f2937" stroke-width="1.5"/>
    <rect x="2.5" y="25" width="6" height="13" rx="2" fill="#9ca3af" stroke="#1f2937" stroke-width="2"/>
    <rect x="51.5" y="25" width="6" height="13" rx="2" fill="#9ca3af" stroke="#1f2937" stroke-width="2"/>
    <rect x="8" y="13" width="44" height="40" rx="9" fill="${face}" stroke="#1f2937" stroke-width="3"/>
    ${extra}${eyes}${mouth}</svg>`;
}

/** An ID badge on a clip, in a player's colour. mood: 'happy' | 'flat' | 'cross'. */
export function badge(color, mood = 'flat') {
  const c = safeColor(color);
  const mouth = mood === 'happy' ? '<path d="M24 43q6 5 12 0" fill="none" stroke="#1f2937" stroke-width="2.2" stroke-linecap="round"/>'
    : mood === 'cross' ? '<path d="M24 45q6-5 12 0" fill="none" stroke="#1f2937" stroke-width="2.2" stroke-linecap="round"/><path d="M22 32l6 2M38 32l-6 2" stroke="#1f2937" stroke-width="2" stroke-linecap="round"/>'
      : '<path d="M25 44h10" stroke="#1f2937" stroke-width="2.2" stroke-linecap="round"/>';
  return `<svg viewBox="0 0 60 76" aria-hidden="true" focusable="false">
    <rect x="23" y="1" width="14" height="9" rx="2" fill="#6b7280" stroke="#1f2937" stroke-width="2"/>
    <rect x="3" y="7" width="54" height="67" rx="6" fill="#fff" stroke="#1f2937" stroke-width="3"/>
    <path d="M4.5 13a5 5 0 0 1 5-5h41a5 5 0 0 1 5 5v4h-51z" fill="${c}"/>
    <circle cx="30" cy="39" r="13" fill="#f2c9a0" stroke="#1f2937" stroke-width="2.5"/>
    <path d="M17.5 36q2-12 12.5-12t12.5 12q-6-6-12.5-5t-12.5 5z" fill="#5b3a1e"/>
    <circle cx="25" cy="38" r="1.8" fill="#1f2937"/><circle cx="35" cy="38" r="1.8" fill="#1f2937"/>
    ${mouth}
    <rect x="12" y="60" width="36" height="7" rx="3" fill="${c}" stroke="#1f2937" stroke-width="1.5"/></svg>`;
}

export const SUNGLASSES = `<svg viewBox="0 0 40 16" aria-hidden="true" focusable="false">
  <path d="M1 3h38" stroke="#111" stroke-width="2.5"/>
  <path d="M3 3h14l-2 9q-1 3-5 3t-6-3z" fill="#111"/><path d="M23 3h14l-1 9q-2 3-6 3t-5-3z" fill="#111"/>
  <path d="M6 6l4 0" stroke="#fff" stroke-width="1.5" opacity=".7"/></svg>`;

export const CLOCK = `<svg viewBox="0 0 40 40" aria-hidden="true" focusable="false">
  <circle cx="20" cy="20" r="16" fill="#fff" stroke="#111" stroke-width="3"/>
  <path d="M20 10v10l7 5" stroke="#111" stroke-width="3" fill="none" stroke-linecap="round"/></svg>`;
