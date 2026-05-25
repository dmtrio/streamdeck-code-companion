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
function robotChassis(screenBg: string): string {
	const orange = "#f97316";
	const outline = "#1f2937";
	return (
		`<defs>`
		+ `<linearGradient id="rb-metal" x1="0" y1="0" x2="0" y2="1">`
		+ `<stop offset="0" stop-color="#c2cad4"/><stop offset="0.5" stop-color="#8b95a1"/><stop offset="1" stop-color="#5b6470"/>`
		+ `</linearGradient>`
		+ `<clipPath id="rb-screen"><rect x="${SCR.x}" y="${SCR.y}" width="${SCR.w}" height="${SCR.h}" rx="8"/></clipPath>`
		+ `</defs>`
		// short antennae
		+ `<line x1="60" y1="32" x2="55" y2="21" stroke="#9aa3ad" stroke-width="3" stroke-linecap="round"/>`
		+ `<line x1="84" y1="32" x2="89" y2="21" stroke="#9aa3ad" stroke-width="3" stroke-linecap="round"/>`
		+ `<circle cx="55" cy="19" r="6" fill="${orange}"/><circle cx="53.4" cy="17.4" r="1.8" fill="#fde68a"/>`
		+ `<circle cx="89" cy="19" r="6" fill="${orange}"/><circle cx="87.4" cy="17.4" r="1.8" fill="#fde68a"/>`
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
