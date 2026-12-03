/**
 * SVG renderers. A connected session is drawn as a little retro-robot whose
 * **screen is the display**: the screen content changes with state — a scrolling
 * oscilloscope sine while busy, a "?" when it needs input, red X eyes on error,
 * and calm ring eyes when idle. A disconnected key is just a dim dot.
 *
 * Stream Deck's `setImage` does not accept animated formats (no GIF), so the busy
 * animation is pushed one SVG frame at a time on an interval (see {@link busyFrame};
 * the action layer drives the frame counter). All art is authored on a 144x144
 * canvas (@2x key resolution) and scales down cleanly to the 72x72 Mini key.
 */

/** Frames in the busy (oscilloscope) loop; chosen so the sine scrolls seamlessly. */
export const BUSY_FRAME_COUNT = 20;

/** Wavelengths the sine scrolls per loop. Higher = faster (any integer stays seamless). */
const SCROLL_CYCLES = 2;

const CANVAS = 144;
const CX = 72;
const CY = 58;

// Robot screen interior (the "display"), used for tinting, clipping, and waves.
const SCR = { x: 38, y: 40, w: 68, h: 50, left: 41, right: 103, mid: 65 } as const;

/** Escape text for safe inclusion in SVG markup. */
function esc(s: string): string {
	return s
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

/** Keep labels legible on a tiny key. */
function clampLabel(label: string): string {
	const trimmed = label.trim();
	if (trimmed.length <= 11) return trimmed;
	return trimmed.slice(0, 10) + "…";
}

function frame(bg: string, inner: string, label: string, labelFill: string): string {
	const text = esc(clampLabel(label));
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${CANVAS}" height="${CANVAS}" viewBox="0 0 ${CANVAS} ${CANVAS}">`
		+ `<rect width="${CANVAS}" height="${CANVAS}" fill="${bg}"/>`
		+ inner
		+ `<text x="${CX}" y="132" text-anchor="middle" font-family="-apple-system,Helvetica,Arial,sans-serif" `
		+ `font-size="22" font-weight="600" fill="${labelFill}">${text}</text>`
		+ `</svg>`;
}

/**
 * The robot body (everything except the screen contents): short orange-tipped
 * antennae, ears, shoulders, the metal head, and the screen panel tinted by
 * `screenBg`. Screen content is layered on top by each state. Defines a clip
 * path (`rb-screen`) so animated content stays inside the display.
 */
function robotChassis(screenBg: string, antennae = true): string {
	const orange = "#f97316";
	const outline = "#1f2937";
	return (
		`<defs>`
		+ `<linearGradient id="rb-metal" x1="0" y1="0" x2="0" y2="1">`
		+ `<stop offset="0" stop-color="#c2cad4"/><stop offset="0.5" stop-color="#8b95a1"/><stop offset="1" stop-color="#5b6470"/>`
		+ `</linearGradient>`
		+ `<clipPath id="rb-screen"><rect x="${SCR.x}" y="${SCR.y}" width="${SCR.w}" height="${SCR.h}" rx="8"/></clipPath>`
		+ `</defs>`
		// short antennae (omitted when a hard hat sits on top)
		+ (antennae
			? `<line x1="60" y1="32" x2="55" y2="21" stroke="#9aa3ad" stroke-width="3" stroke-linecap="round"/>`
				+ `<line x1="84" y1="32" x2="89" y2="21" stroke="#9aa3ad" stroke-width="3" stroke-linecap="round"/>`
				+ `<circle cx="55" cy="19" r="6" fill="${orange}"/><circle cx="53.4" cy="17.4" r="1.8" fill="#fde68a"/>`
				+ `<circle cx="89" cy="19" r="6" fill="${orange}"/><circle cx="87.4" cy="17.4" r="1.8" fill="#fde68a"/>`
			: "")
		// ears
		+ `<rect x="19" y="54" width="11" height="26" rx="4" fill="#4b5563" stroke="${outline}" stroke-width="2"/>`
		+ `<rect x="114" y="54" width="11" height="26" rx="4" fill="#4b5563" stroke="${outline}" stroke-width="2"/>`
		// shoulders hint
		+ `<rect x="64" y="98" width="16" height="6" fill="#5b6470"/>`
		+ `<rect x="52" y="102" width="40" height="9" rx="4" fill="#4b5563" stroke="${outline}" stroke-width="2"/>`
		// head + screen
		+ `<rect x="28" y="30" width="88" height="70" rx="16" fill="url(#rb-metal)" stroke="${outline}" stroke-width="3"/>`
		+ `<rect x="${SCR.x}" y="${SCR.y}" width="${SCR.w}" height="${SCR.h}" rx="8" fill="${screenBg}" stroke="#0b3a47" stroke-width="2"/>`
	);
}

/** A rounded-rect as an SVG path (so two can be combined into one even-odd shape). */
function roundRectPath(x: number, y: number, w: number, h: number, r: number): string {
	return `M${x + r} ${y} H${x + w - r} A${r} ${r} 0 0 1 ${x + w} ${y + r} V${y + h - r} `
		+ `A${r} ${r} 0 0 1 ${x + w - r} ${y + h} H${x + r} A${r} ${r} 0 0 1 ${x} ${y + h - r} `
		+ `V${y + r} A${r} ${r} 0 0 1 ${x + r} ${y} Z`;
}

/** Inset (px) by which screen content is clipped *inside* the screen outline. */
const SCREEN_INSET = 3;

/**
 * The robot face/bezel re-drawn *on top* of screen content. Stream Deck's rasterizer
 * ignores `clip-path`, so reels that scroll past the screen edge are masked here by
 * overpainting: an inner ring of `screenBg` clips content a few px inside the outline
 * (so no symbol sliver ever touches it), the metal head reclaims everything outside the
 * screen, then the screen + head outlines are restored on top.
 */
function robotScreenBezel(screenBg: string): string {
	const outline = "#1f2937";
	const i = SCREEN_INSET;
	return (
		// screenBg ring: hide partial symbols in the margin just inside the outline
		`<path d="${roundRectPath(SCR.x, SCR.y, SCR.w, SCR.h, 8)} ${roundRectPath(SCR.x + i, SCR.y + i, SCR.w - 2 * i, SCR.h - 2 * i, 6)}" fill-rule="evenodd" fill="${screenBg}"/>`
		// metal head with the screen knocked out: reclaim everything outside the screen
		+ `<path d="${roundRectPath(28, 30, 88, 70, 16)} ${roundRectPath(SCR.x, SCR.y, SCR.w, SCR.h, 8)}" fill-rule="evenodd" fill="url(#rb-metal)"/>`
		+ `<rect x="${SCR.x}" y="${SCR.y}" width="${SCR.w}" height="${SCR.h}" rx="8" fill="none" stroke="#0b3a47" stroke-width="2"/>`
		+ `<rect x="28" y="30" width="88" height="70" rx="16" fill="none" stroke="${outline}" stroke-width="3"/>`
	);
}

/** Idle screen: two cyan eyes (open rings, or closed lines mid-blink) and a slight smile. */
function faceIdle(closed: boolean): string {
	const cyan = "#67e8f9";
	const eyes = closed
		? `<line x1="49" y1="62" x2="67" y2="62" stroke="${cyan}" stroke-width="3.5" stroke-linecap="round"/>`
			+ `<line x1="79" y1="62" x2="95" y2="62" stroke="${cyan}" stroke-width="3.5" stroke-linecap="round"/>`
		: `<circle cx="58" cy="62" r="9" fill="none" stroke="${cyan}" stroke-width="3.5"/>`
			+ `<circle cx="86" cy="62" r="9" fill="none" stroke="${cyan}" stroke-width="3.5"/>`;
	return eyes + `<path d="M63 78 Q72 85 81 78" fill="none" stroke="${cyan}" stroke-width="3.5" stroke-linecap="round"/>`;
}

/** The "?" glyph: filled amber, or unfilled outline; optionally rotated + scaled (wiggle). */
function qMark(filled: boolean, deg = 0, scale = 1): string {
	const tf = deg || scale !== 1
		? ` transform="translate(72 66) rotate(${deg.toFixed(1)}) scale(${scale.toFixed(3)}) translate(-72 -66)"`
		: "";
	const common = `x="72" y="79" text-anchor="middle" font-family="-apple-system,Helvetica,Arial,sans-serif" font-size="42" font-weight="800"`;
	return filled
		? `<text ${common} fill="#fbbf24"${tf}>?</text>`
		: `<text ${common} fill="none" stroke="#7c2d12" stroke-width="2.5"${tf}>?</text>`;
}

/** Error screen: two red X eyes and a small frown. */
function faceError(): string {
	const red = "#f87171";
	const x = (cx: number, cy: number, s: number): string =>
		`<line x1="${cx - s}" y1="${cy - s}" x2="${cx + s}" y2="${cy + s}" stroke="${red}" stroke-width="4" stroke-linecap="round"/>`
		+ `<line x1="${cx + s}" y1="${cy - s}" x2="${cx - s}" y2="${cy + s}" stroke="${red}" stroke-width="4" stroke-linecap="round"/>`;
	return x(58, 62, 7) + x(86, 62, 7)
		+ `<path d="M64 82 Q72 76 80 82" fill="none" stroke="${red}" stroke-width="3" stroke-linecap="round"/>`;
}

/** Oscilloscope trace: a sine path across the screen, phase-shifted to scroll. */
function sinePath(phase: number): string {
	const amp = 15;
	const k = (2 * Math.PI * 2) / (SCR.right - SCR.left); // two wavelengths across the screen
	let d = "";
	for (let px = SCR.left; px <= SCR.right; px += 3) {
		const y = SCR.mid + amp * Math.sin(k * (px - SCR.left) + phase);
		d += `${px === SCR.left ? "M" : "L"}${px} ${y.toFixed(1)} `;
	}
	return d.trim();
}

/** One frame of the busy state: the robot with a scrolling oscilloscope sine. */
export function busyFrame(label: string, frameIndex: number): string {
	const phase = (frameIndex % BUSY_FRAME_COUNT) * ((2 * Math.PI * SCROLL_CYCLES) / BUSY_FRAME_COUNT);
	const screen =
		`<g clip-path="url(#rb-screen)">`
		+ `<line x1="${SCR.left}" y1="${SCR.mid}" x2="${SCR.right}" y2="${SCR.mid}" stroke="#0e3a47" stroke-width="1"/>`
		+ `<path d="${sinePath(phase)}" fill="none" stroke="#67e8f9" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`
		+ `</g>`;
	return frame("#0b1220", robotChassis("#06222b") + screen, label, "#cbd5e1");
}

/** One frame of the alternate busy state: green pixels raining down the screen. */
export function busyRainFrame(label: string, frameIndex: number): string {
	const top = SCR.y + 2;
	const H = SCR.h - 4; // fall region height
	const cols = [44, 52, 60, 68, 76, 84, 92, 100];
	const speed = [2, 3, 1, 3, 2, 1, 3, 2]; // screen-heights per loop (integers keep it seamless)
	const cell = 7; // vertical gap between trail pixels
	const px = 5; // pixel size
	const tail = 4;
	const t = (frameIndex % BUSY_FRAME_COUNT) / BUSY_FRAME_COUNT;
	let cells = "";
	for (let i = 0; i < cols.length; i++) {
		const x = cols[i];
		const off = (i * 53) % H;
		const head = (off + t * speed[i] * H) % H;
		for (let k = 0; k <= tail; k++) {
			const y = top + ((((head - k * cell) % H) + H) % H);
			const op = k === 0 ? 1 : Math.max(0.12, 1 - k * 0.26);
			const color = k === 0 ? "#bbf7d0" : "#22c55e";
			cells += `<rect x="${x}" y="${y.toFixed(1)}" width="${px}" height="${px}" rx="1" fill="${color}" opacity="${op.toFixed(2)}"/>`;
		}
	}
	const screen = `<g clip-path="url(#rb-screen)">${cells}</g>`;
	return frame("#0b1220", robotChassis("#04140a") + screen, label, "#86efac");
}

// Generic coding tokens + a syntax-highlight palette for the "code" busy style.
const CODE_WORDS = [
	"const", "let", "var", "def", "fn", "func", "for", "while", "if", "else",
	"map", "each", "async", "await", "return", "yield", "class", "new", "this",
	"self", "import", "from", "try", "catch", "match", "null", "nil", "true",
	"false", "void", "int", "str", "list", "dict", "enum", "&&", "||", "=>",
	"->", "::", "??", "?.", "===", "!=", "{}", "[]", "()", "<>", "|>"
];
const CODE_COLORS = [
	"#c586c0", "#569cd6", "#4ec9b0", "#ce9178", "#dcdcaa", "#9cdcfe",
	"#b5cea8", "#d7ba7d", "#4fc1ff", "#f44747", "#ffd700", "#73c991"
];

/** A fresh random (token, color) pair for the code-flash busy animation. */
export function randomCodeToken(): { word: string; color: string } {
	return {
		word: CODE_WORDS[Math.floor(Math.random() * CODE_WORDS.length)],
		color: CODE_COLORS[Math.floor(Math.random() * CODE_COLORS.length)]
	};
}

/** Busy "code" frame: a single token flashed on the screen in a highlight color. */
export function busyCodeFrame(label: string, word: string, color: string): string {
	const size = Math.min(26, Math.round(96 / Math.max(1, word.length)));
	const inner = `<g clip-path="url(#rb-screen)">`
		+ `<text x="72" y="${65 + Math.round(size / 3)}" text-anchor="middle" `
		+ `font-family="ui-monospace,Menlo,Consolas,monospace" font-size="${size}" font-weight="700" fill="${color}">${esc(word)}</text>`
		+ `</g>`;
	return frame("#0b1220", robotChassis("#0a0e14") + inner, label, "#cbd5e1");
}

/** Symbols on each slot reel, drawn as small SVG glyphs centered at (cx, cy), spanning `s`. */
function slotSymbol(type: string, cx: number, cy: number, s: number): string {
	const r = s / 2;
	switch (type) {
		case "seven":
			return `<text x="${cx}" y="${(cy + r * 0.8).toFixed(1)}" text-anchor="middle" font-family="-apple-system,Helvetica,Arial,sans-serif" font-size="${s.toFixed(1)}" font-weight="800" fill="#f87171">7</text>`;
		case "cherry":
			return `<path d="M${cx} ${(cy - r).toFixed(1)} Q${(cx + r * 0.2).toFixed(1)} ${cy.toFixed(1)} ${(cx + r * 0.5).toFixed(1)} ${(cy + r * 0.4).toFixed(1)}" fill="none" stroke="#16a34a" stroke-width="1.5"/>`
				+ `<circle cx="${(cx - r * 0.35).toFixed(1)}" cy="${(cy + r * 0.45).toFixed(1)}" r="${(r * 0.45).toFixed(1)}" fill="#ef4444"/>`
				+ `<circle cx="${(cx + r * 0.5).toFixed(1)}" cy="${(cy + r * 0.5).toFixed(1)}" r="${(r * 0.45).toFixed(1)}" fill="#dc2626"/>`;
		case "bar": {
			// Narrower than the symbol box so the solid bar (plus its stroke) stays clear
			// of the adjacent reel; pointed symbols can run full-width, this one can't.
			const bw = r * 0.66;
			return `<rect x="${(cx - bw).toFixed(1)}" y="${(cy - r * 0.45).toFixed(1)}" width="${(bw * 2).toFixed(1)}" height="${(r * 0.9).toFixed(1)}" rx="2" fill="#fbbf24" stroke="#92400e" stroke-width="1.2"/>`;
		}
		case "star": {
			let pts = "";
			for (let i = 0; i < 10; i++) {
				const a = -Math.PI / 2 + (i * Math.PI) / 5;
				const rad = i % 2 === 0 ? r : r * 0.45;
				pts += `${(cx + Math.cos(a) * rad).toFixed(1)},${(cy + Math.sin(a) * rad).toFixed(1)} `;
			}
			return `<polygon points="${pts.trim()}" fill="#fde047"/>`;
		}
		case "diamond":
			return `<polygon points="${cx},${(cy - r).toFixed(1)} ${(cx + r).toFixed(1)},${cy} ${cx},${(cy + r).toFixed(1)} ${(cx - r).toFixed(1)},${cy}" fill="#38bdf8"/>`;
		case "bell":
			return `<path d="M${cx} ${(cy - r).toFixed(1)} Q${(cx + r).toFixed(1)} ${(cy - r).toFixed(1)} ${(cx + r).toFixed(1)} ${(cy + r * 0.45).toFixed(1)} L${(cx - r).toFixed(1)} ${(cy + r * 0.45).toFixed(1)} Q${(cx - r).toFixed(1)} ${(cy - r).toFixed(1)} ${cx} ${(cy - r).toFixed(1)} Z" fill="#facc15" stroke="#a16207" stroke-width="1"/>`
				+ `<circle cx="${cx}" cy="${(cy + r * 0.62).toFixed(1)}" r="${(r * 0.2).toFixed(1)}" fill="#a16207"/>`;
		case "qmark":
			return `<text x="${cx}" y="${(cy + r * 0.72).toFixed(1)}" text-anchor="middle" font-family="-apple-system,Helvetica,Arial,sans-serif" font-size="${s.toFixed(1)}" font-weight="800" fill="#fbbf24">?</text>`;
		case "cross": {
			// Tall, narrow X: arms reach wide enough to read but stay clear of neighbours
			// three-across, while gaining height so the glyph feels big on the payline.
			const ax = r * 0.62;
			const ay = r * 0.92;
			const sw = Math.max(3.5, s * 0.16);
			return `<line x1="${(cx - ax).toFixed(1)}" y1="${(cy - ay).toFixed(1)}" x2="${(cx + ax).toFixed(1)}" y2="${(cy + ay).toFixed(1)}" stroke="#f87171" stroke-width="${sw.toFixed(1)}" stroke-linecap="round"/>`
				+ `<line x1="${(cx + ax).toFixed(1)}" y1="${(cy - ay).toFixed(1)}" x2="${(cx - ax).toFixed(1)}" y2="${(cy + ay).toFixed(1)}" stroke="#f87171" stroke-width="${sw.toFixed(1)}" stroke-linecap="round"/>`;
		}
		default:
			return "";
	}
}

/** The strip of symbols repeated up each slot reel. */
const SLOT_SYMBOLS = ["seven", "cherry", "bar", "star", "diamond", "bell"] as const;

/**
 * One frame of the slot-machine busy state: three reels side by side (3x1) spinning
 * symbols vertically at staggered speeds. Each reel scrolls an integer number of full
 * symbol cycles per loop, so the loop is seamless; reel strips are rotated so the three
 * never look identical. Shares {@link slotScreen} with the settle/idle slot variants.
 */
export function busySlotFrame(label: string, frameIndex: number): string {
	const t = (frameIndex % BUSY_FRAME_COUNT) / BUSY_FRAME_COUNT;
	const speeds = [3, 4, 5]; // full cycles per loop (integers keep it seamless)
	const cycle = SLOT_SYMBOLS.length * SLOT_PITCH;
	const offsets: number[] = [];
	const strips: string[][] = [];
	for (let ri = 0; ri < SLOT_GEO.reels; ri++) {
		offsets.push(t * speeds[ri] * cycle);
		const o = (ri * 2) % SLOT_SYMBOLS.length;
		strips.push([...SLOT_SYMBOLS.slice(o), ...SLOT_SYMBOLS.slice(0, o)]);
	}
	const screen = slotScreen(offsets, strips);
	return frame("#0b1220", robotChassis("#06222b") + screen + robotScreenBezel("#06222b"), label, "#cbd5e1");
}

// --- slot variants: settle (attention/error) and a static rest (idle) -------
// These share one reel painter, `slotScreen`, which positions an infinite symbol
// strip by a scroll offset (in px) per reel: strip position `k` sits at screen
// `payY + (k*pitch - offset)`. When `offset` is a whole multiple of the strip's
// cycle height, strip index 0 lands exactly on the centre line — which is how the
// settle animation guarantees the three reels stop on the chosen result symbol.

const SLOT_PITCH = 24; // vertical spacing between symbol centers
// Symbols magnify toward the centre line so the result reads clearly on a 72px key:
// big on the payline row, tapering to SLOT_SIZE_EDGE a full row off-centre. The settle
// result (the narrow !/X) gets an even larger centre — it can't collide three-across.
const SLOT_SIZE_CENTER = 22;
const SLOT_SIZE_EDGE = 15;
const SLOT_SIZE_RESULT = 34;

/** Reel geometry shared by every slot frame (mirrors {@link busySlotFrame}). */
const SLOT_GEO = (() => {
	const reels = 3;
	const gap = 3;
	const inset = 3;
	const areaX = SCR.x + inset;
	const areaW = SCR.w - inset * 2;
	const reelW = (areaW - gap * (reels - 1)) / reels;
	const top = SCR.y + 2;
	const bottom = SCR.y + SCR.h - 2;
	return { reels, gap, areaX, areaW, reelW, top, bottom, payY: (top + bottom) / 2 } as const;
})();

/**
 * Per-symbol opacity for the post-settle flourish: `result` is applied to the symbol
 * resting on the centre line (blinks, then holds), `other` to the rest (faded back).
 */
type SlotEmphasis = { result: number; other: number };

/** Paint three reels at the given per-reel scroll offsets + symbol strips. */
function slotScreen(
	offsets: number[],
	strips: readonly string[][],
	emphasis?: SlotEmphasis,
	centerSize: number = SLOT_SIZE_CENTER
): string {
	const { reels, gap, areaX, reelW, top, bottom, payY } = SLOT_GEO;
	const maxHalf = centerSize / 2; // widest a symbol can be (on the centre line)
	let body = "";
	for (let ri = 0; ri < reels; ri++) {
		const rx = areaX + ri * (reelW + gap);
		const cx = rx + reelW / 2;
		body += `<rect x="${rx.toFixed(1)}" y="${top}" width="${reelW.toFixed(1)}" height="${(bottom - top).toFixed(1)}" rx="3" fill="#02141a"/>`;
		const strip = strips[ri];
		const N = strip.length;
		const O = offsets[ri];
		// Draw any symbol with a sliver inside the screen rect (so partials show at the
		// edges); the bezel overpaint clips the overflow. Bound to the screen — not the
		// reel window — so symbols never spill past the head onto the shoulders.
		const vTop = SCR.y - maxHalf;
		const vBot = SCR.y + SCR.h + maxHalf;
		const kMin = Math.floor((O + vTop - payY) / SLOT_PITCH) - 1;
		const kMax = Math.ceil((O + vBot - payY) / SLOT_PITCH) + 1;
		for (let k = kMin; k <= kMax; k++) {
			const cy = payY + (k * SLOT_PITCH - O);
			// Magnify toward the centre line: full size on the payline, SLOT_SIZE_EDGE a row away.
			const taper = Math.min(1, Math.abs(cy - payY) / SLOT_PITCH);
			const symSize = centerSize + (SLOT_SIZE_EDGE - centerSize) * taper;
			if (cy + symSize / 2 < SCR.y || cy - symSize / 2 > SCR.y + SCR.h) continue;
			const sym = slotSymbol(strip[((k % N) + N) % N], cx, cy, symSize);
			const op = emphasis ? (Math.abs(cy - payY) < SLOT_PITCH / 2 ? emphasis.result : emphasis.other) : 1;
			body += op < 1 ? `<g opacity="${op.toFixed(2)}">${sym}</g>` : sym;
		}
	}
	return `<g clip-path="url(#rb-screen)">${body}</g>`;
}

/** Ease-out: full speed at the start, decelerating to a dead stop at the end. */
function decelerate(x: number): number {
	if (x <= 0) return 0;
	if (x >= 1) return 1;
	const t = 1 - x;
	return 1 - t * t * t;
}

// Decorative symbols that whir past while a reel slows (the result symbol is index 0).
const SLOT_FILLERS = ["cherry", "bar", "star", "diamond", "bell", "seven"] as const;
// Per-reel coast distance (full strip cycles) and the progress at which each reel stops.
// Staggered so reels settle left-to-right; reel 3 uses the whole settle window.
const SLOT_SPINS = [4, 5, 6] as const;
const SLOT_STOPS = [0.45, 0.7, 1.0] as const;

// Post-settle flourish, driven by ms since all three reels are home: the off-payline
// symbols fade back over FADE_MS to SLOT_DIM, while the aligned result blinks (toggling
// every BLINK_HALF) through BLINK_WINDOW, then holds full — a static, deduped end frame.
const SLOT_GROW_MS = 220; // after the reels stop, the result swells to SLOT_SIZE_RESULT over this
const SLOT_FADE_MS = 240;
const SLOT_DIM = 0.08;
const SLOT_BLINK_HALF = 180;
const SLOT_BLINK_WINDOW = 720;
const SLOT_BLINK_LOW = 0.25;

/** Opacities for the aligned result vs the other symbols, `heldMs` after the reels stop. */
function slotEmphasis(heldMs: number): SlotEmphasis | undefined {
	if (heldMs <= 0) return undefined; // still spinning — no emphasis
	const other = heldMs >= SLOT_FADE_MS ? SLOT_DIM : 1 - (1 - SLOT_DIM) * (heldMs / SLOT_FADE_MS);
	const result = heldMs < SLOT_BLINK_WINDOW && Math.floor(heldMs / SLOT_BLINK_HALF) % 2 === 1 ? SLOT_BLINK_LOW : 1;
	return { result, other };
}

/** A reel's symbol strip with `result` resting on the payline and rotated fillers above. */
function settleStrip(result: string, ri: number): string[] {
	const off = ri % SLOT_FILLERS.length;
	return [result, ...SLOT_FILLERS.slice(off), ...SLOT_FILLERS.slice(0, off)];
}

/**
 * One frame of a slot **coasting to a stop** on three of the same `result` symbol —
 * a one-shot transition out of the (already-spinning) busy state, not a fresh spin.
 * `p` is the settle progress in [0,1]: each reel decelerates from full speed to its
 * staggered stop, landing the result on the centre line. The caller clamps `p` at 1 once
 * the reels are home, so the machine then holds the result (no re-spin). `heldMs` is the
 * time since the reels stopped, driving the fade-others/blink-result flourish.
 */
function slotSettleFrame(
	label: string,
	result: string,
	screenBg: string,
	labelFill: string,
	p: number,
	heldMs: number
): string {
	const offsets: number[] = [];
	const strips: string[][] = [];
	for (let ri = 0; ri < SLOT_GEO.reels; ri++) {
		const strip = settleStrip(result, ri);
		const cycle = strip.length * SLOT_PITCH;
		const e = decelerate(Math.min(1, p / SLOT_STOPS[ri]));
		// Coast from a mid-strip position (so frame 0 reads as motion, not a flash of the
		// result) to exactly `spins` whole cycles, where strip index 0 (the result) is home.
		offsets.push(e * SLOT_SPINS[ri] * cycle + (1 - e) * (cycle / 2));
		strips.push(strip);
	}
	// While spinning the reels match the busy slot's size; once stopped, the result swells.
	const grow = Math.min(1, heldMs / SLOT_GROW_MS);
	const centerSize = SLOT_SIZE_CENTER + (SLOT_SIZE_RESULT - SLOT_SIZE_CENTER) * grow;
	const screen = slotScreen(offsets, strips, slotEmphasis(heldMs), centerSize);
	return frame("#0b1220", robotChassis(screenBg) + screen + robotScreenBezel(screenBg), label, labelFill);
}

/** Attention slot: reels spin up and land on "? ? ?" (amber, on an amber-tinted screen). */
export function questionSlotFrame(label: string, p: number, heldMs = 0): string {
	return slotSettleFrame(label, "qmark", "#241a06", "#fde68a", p, heldMs);
}

/** Error slot: reels spin up and land on "X X X" (red, on a red-tinted screen). */
export function errorSlotFrame(label: string, p: number, heldMs = 0): string {
	return slotSettleFrame(label, "cross", "#2a0b0b", "#fca5a5", p, heldMs);
}

/** Idle slot: a still machine resting on a mixed (non-winning) combo. */
export function idleSlotFrame(label: string): string {
	const strips = [
		["seven", "cherry", "bar", "star", "diamond", "bell"],
		["cherry", "bar", "star", "diamond", "bell", "seven"],
		["bar", "star", "diamond", "bell", "seven", "cherry"]
	];
	const screen = slotScreen([0, 0, 0], strips);
	return frame("#0b1220", robotChassis("#06222b") + screen + robotScreenBezel("#06222b"), label, "#cbd5e1");
}

// --- shell + factory ---------------------------------------------------------

/**
 * Shell running: a terminal prompt on the robot's screen — a green `>` chevron with a
 * blinking block cursor, and a thin progress sweep underneath that keeps moving so a
 * long command reads as "working", not "frozen". Loops over {@link BUSY_FRAME_COUNT}.
 */
export function shellFrame(label: string, frameIndex: number): string {
	const f = frameIndex % BUSY_FRAME_COUNT;
	const green = "#4ade80";
	const cursorOn = f < BUSY_FRAME_COUNT / 2;
	const trackX = 46;
	const trackW = 52;
	const barW = 18;
	// The sweep enters from the left and leaves on the right; clamp it to the track by hand
	// (the device rasterizer ignores clip-path).
	const x = trackX - barW + (f / BUSY_FRAME_COUNT) * (trackW + barW);
	const x0 = Math.max(trackX, x);
	const x1 = Math.min(trackX + trackW, x + barW);
	const screen =
		`<polyline points="50,52 64,61 50,70" fill="none" stroke="${green}" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>`
		+ (cursorOn
			? `<rect x="71" y="52" width="13" height="19" rx="1.5" fill="${green}"/>`
			: `<rect x="71" y="67" width="13" height="4" rx="1" fill="${green}"/>`)
		+ `<rect x="${trackX}" y="79" width="${trackW}" height="4" rx="2" fill="#0f3d22"/>`
		+ (x1 > x0 ? `<rect x="${x0.toFixed(1)}" y="79" width="${(x1 - x0).toFixed(1)}" height="4" rx="2" fill="#86efac"/>` : "");
	return frame("#0b1220", robotChassis("#04140a") + screen, label, "#86efac");
}

/** Yellow hard hat sitting on the robot's head (replaces the antennae). */
function hardHat(): string {
	return (
		`<path d="M37 36 C37 10 107 10 107 36 Z" fill="#facc15" stroke="#a16207" stroke-width="3" stroke-linejoin="round"/>`
		+ `<rect x="66" y="14" width="12" height="22" fill="#f59e0b"/>`
		+ `<rect x="31" y="33" width="82" height="8" rx="4" fill="#fbbf24" stroke="#a16207" stroke-width="2.5"/>`
	);
}

/**
 * Software factory: a hard-hatted robot whose screen shows crates riding a conveyor
 * belt. Crates and belt tread both advance 80px per loop (crate spacing is 40px, so the
 * loop is seamless) and the tread period (16px) is a multiple of the per-frame step
 * (4px), so the belt doesn't strobe.
 */
export function factoryFrame(label: string, frameIndex: number): string {
	const t = (frameIndex % BUSY_FRAME_COUNT) / BUSY_FRAME_COUNT;
	const L = 80; // px travelled per loop
	const left = SCR.left;
	const right = SCR.right;
	const boxW = 18;
	const beltY = 69;
	let body = "";

	// crates (clamped to the screen by hand — the device ignores clip-path)
	for (let k = 0; k < 2; k++) {
		const bx = left - boxW + ((t + k * 0.5) % 1) * L;
		const x0 = Math.max(left, bx);
		const x1 = Math.min(right, bx + boxW);
		if (x1 <= x0) continue;
		const y = beltY - boxW;
		body += `<rect x="${x0.toFixed(1)}" y="${y}" width="${(x1 - x0).toFixed(1)}" height="${boxW}" fill="#f59e0b" stroke="#92400e" stroke-width="1.5"/>`;
		const mid = bx + boxW / 2;
		if (mid > left + 1 && mid < right - 1) {
			body += `<line x1="${mid.toFixed(1)}" y1="${y}" x2="${mid.toFixed(1)}" y2="${y + 7}" stroke="#92400e" stroke-width="1.5"/>`;
		}
	}

	// belt, tread, and end rollers
	body += `<rect x="${left}" y="${beltY}" width="${right - left}" height="9" fill="#4b5563"/>`;
	for (let i = -1; i < 6; i++) {
		const dx = left + i * 16 + ((t * L) % 16);
		const x0 = Math.max(left, dx);
		const x1 = Math.min(right, dx + 6);
		if (x1 > x0) body += `<rect x="${x0.toFixed(1)}" y="${beltY + 3.5}" width="${(x1 - x0).toFixed(1)}" height="2" fill="#d1d5db"/>`;
	}
	body += `<circle cx="${left + 5}" cy="${beltY + 4.5}" r="4.5" fill="#9ca3af" stroke="#374151" stroke-width="1.5"/>`
		+ `<circle cx="${right - 5}" cy="${beltY + 4.5}" r="4.5" fill="#9ca3af" stroke="#374151" stroke-width="1.5"/>`;

	return frame("#0b1220", robotChassis("#1a1206", false) + body + hardHat(), label, "#fcd34d");
}

/**
 * Overlay a small sky-blue count badge (running sub-agents) in the key's top-right
 * corner. Works on any SVG above by splicing in before the closing tag.
 */
export function withSubagentBadge(svg: string, count: number): string {
	if (count <= 0) return svg;
	const text = count > 9 ? "9+" : String(count);
	const badge =
		`<circle cx="124" cy="20" r="14" fill="#38bdf8" stroke="#0b1220" stroke-width="3"/>`
		+ `<text x="124" y="${count > 9 ? 25 : 26}" text-anchor="middle" font-family="-apple-system,Helvetica,Arial,sans-serif" `
		+ `font-size="${count > 9 ? 15 : 19}" font-weight="800" fill="#0b1220">${text}</text>`;
	const i = svg.lastIndexOf("</svg>");
	return i < 0 ? svg : svg.slice(0, i) + badge + svg.slice(i);
}

/** Needs your input — robot with a bold amber "?" (base / static). */
export function questionSvg(label: string): string {
	return frame("#0b1220", robotChassis("#241a06") + qMark(true, 0), label, "#fde68a");
}

/** Question pulse frame: alternates amber-?-on-dark with dark-outline-?-on-yellow. */
export function questionPulseFrame(label: string, on: boolean): string {
	return on
		? frame("#0b1220", robotChassis("#facc15") + qMark(false, 0), label, "#fde68a")
		: frame("#0b1220", robotChassis("#241a06") + qMark(true, 0), label, "#fde68a");
}

/** Question wiggle frame: the amber "?" rotated by `deg` and scaled by `scale`. */
export function questionWiggleFrame(label: string, deg: number, scale = 1): string {
	return frame("#0b1220", robotChassis("#241a06") + qMark(true, deg, scale), label, "#fde68a");
}

/** Connected & idle (ready / waiting / done) — robot face. `closed` draws the blink frame. */
export function idleSvg(label: string, closed = false): string {
	return frame("#0b1220", robotChassis("#06222b") + faceIdle(closed), label, "#cbd5e1");
}

/** Frames in the sleep "z" loop. */
export const SLEEP_FRAME_COUNT = 14;

/** Closed sleepy eyes for the sleep state. */
function sleepFace(): string {
	const dim = "#3f7d86";
	return `<path d="M51 60 Q58 65 65 60" fill="none" stroke="${dim}" stroke-width="3.5" stroke-linecap="round"/>`
		+ `<path d="M79 60 Q86 65 93 60" fill="none" stroke="${dim}" stroke-width="3.5" stroke-linecap="round"/>`;
}

/** Three white "z"s that rise up-right and fade, staggered; `frameIndex` loops. */
function sleepZ(frameIndex: number): string {
	const baseX = 98;
	const baseY = 56;
	const t = (frameIndex % SLEEP_FRAME_COUNT) / SLEEP_FRAME_COUNT;
	let zs = "";
	for (let k = 0; k < 3; k++) {
		const p = (t + k / 3) % 1;
		const x = baseX + p * 22;
		const y = baseY - p * 38;
		const size = 11 + p * 12;
		const op = Math.sin(p * Math.PI); // fade in, then out
		zs += `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-family="-apple-system,Helvetica,Arial,sans-serif" `
			+ `font-size="${size.toFixed(1)}" font-weight="700" fill="#ffffff" opacity="${op.toFixed(2)}">z</text>`;
	}
	return zs;
}

/** Asleep — connected but idle a long time: closed eyes, dim screen, animated white "z"s. */
export function sleepFrame(label: string, frameIndex: number): string {
	return frame("#0b1220", robotChassis("#05171c") + sleepFace() + sleepZ(frameIndex), label, "#475569");
}

/** Static first frame of sleep (for any non-animated need / preview). */
export function sleepSvg(label: string): string {
	return sleepFrame(label, 0);
}

/** Wisps of smoke rising from the top of the head; phase `t` in [0,1) loops. */
function smoke(t: number): string {
	const emitters = [54, 72, 90];
	const baseY = 33;
	const rise = 28;
	let puffs = "";
	for (let e = 0; e < emitters.length; e++) {
		for (let s = 0; s < 2; s++) {
			const p = (t + s * 0.5 + e * 0.17) % 1;
			const y = baseY - p * rise;
			const r = 4.5 + p * 5;
			const op = Math.max(0, (1 - p) * 0.7);
			const dx = Math.sin(p * Math.PI * 2 + e) * 3;
			puffs += `<circle cx="${(emitters[e] + dx).toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(1)}" fill="#d1d5db" opacity="${op.toFixed(2)}"/>`;
		}
	}
	return puffs;
}

/** Error — robot with red X eyes on a red-tinted screen (static base). */
export function errorSvg(label: string): string {
	return frame("#0b1220", robotChassis("#2a0b0b") + faceError(), label, "#fca5a5");
}

/** One frame of the error state: the static red face with smoke rising off the top. */
export function errorFrame(label: string, frameIndex: number): string {
	const t = (frameIndex % BUSY_FRAME_COUNT) / BUSY_FRAME_COUNT;
	return frame("#0b1220", robotChassis("#2a0b0b") + faceError() + smoke(t), label, "#fca5a5");
}

/** Neutral / offline (no live session): a dim dot. */
export function neutralSvg(label: string): string {
	const inner = `<circle cx="${CX}" cy="${CY}" r="14" fill="none" stroke="#475569" stroke-width="6"/>`;
	return frame("#0b1220", inner, label, "#475569");
}

/** Neutral / offline alternative: a dim grey outline of the robot, eyes closed. */
export function robotOutlineSvg(label: string): string {
	const g = "#475569";
	const inner = (
		`<line x1="60" y1="32" x2="55" y2="21" stroke="${g}" stroke-width="2.5" stroke-linecap="round"/>`
		+ `<line x1="84" y1="32" x2="89" y2="21" stroke="${g}" stroke-width="2.5" stroke-linecap="round"/>`
		+ `<circle cx="55" cy="19" r="5" fill="none" stroke="${g}" stroke-width="2.5"/>`
		+ `<circle cx="89" cy="19" r="5" fill="none" stroke="${g}" stroke-width="2.5"/>`
		+ `<rect x="19" y="54" width="11" height="26" rx="4" fill="none" stroke="${g}" stroke-width="2.5"/>`
		+ `<rect x="114" y="54" width="11" height="26" rx="4" fill="none" stroke="${g}" stroke-width="2.5"/>`
		+ `<rect x="52" y="102" width="40" height="9" rx="4" fill="none" stroke="${g}" stroke-width="2.5"/>`
		+ `<rect x="28" y="30" width="88" height="70" rx="16" fill="none" stroke="${g}" stroke-width="3"/>`
		+ `<rect x="38" y="40" width="68" height="50" rx="8" fill="none" stroke="${g}" stroke-width="2"/>`
		// closed "sleeping" eyes
		+ `<line x1="51" y1="62" x2="65" y2="62" stroke="${g}" stroke-width="3" stroke-linecap="round"/>`
		+ `<line x1="79" y1="62" x2="93" y2="62" stroke="${g}" stroke-width="3" stroke-linecap="round"/>`
	);
	return frame("#0b1220", inner, label, "#475569");
}

/** Shown when an instance has no session name configured yet. */
export function unconfiguredSvg(): string {
	const inner = `<circle cx="${CX}" cy="${CY}" r="14" fill="none" stroke="#334155" stroke-width="6" stroke-dasharray="4 5"/>`;
	return frame("#0b1220", inner, "set name", "#475569");
}
