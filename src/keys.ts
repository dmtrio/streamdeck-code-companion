/**
 * Registry that maps a session **name** to the Stream Deck key(s) watching it,
 * and paints those keys as session state changes.
 *
 * State lives per session name; keys are just displays. Several keys may watch
 * the same name (they all repaint together). The busy spinner runs as a single
 * per-name interval that paints every key in the bucket each tick, so keys that
 * appear mid-animation are picked up automatically.
 */

import streamDeck, { type KeyAction } from "@elgato/streamdeck";
import { BUSY_FRAME_COUNT, busyFrame, busyRainFrame, errorFrame, errorSvg, idleSvg, neutralSvg, questionPulseFrame, questionSvg, questionWiggleFrame, robotOutlineSvg, SLEEP_FRAME_COUNT, sleepFrame, unconfiguredSvg } from "./render";

export type SessionState = "busy" | "question" | "idle" | "offline" | "error";

/** Which busy animation a key shows while working. */
export type BusyStyle = "scope" | "rain";

/** What a key shows when no session is connected. */
export type OfflineStyle = "dot" | "robot";

/** How the question state calls for attention. */
export type QuestionStyle = "static" | "pulse" | "wiggle";

/** Per-key options carried in from the Property Inspector. */
export type KeyOptions = {
	busyStyle?: BusyStyle;
	offlineStyle?: OfflineStyle;
	questionStyle?: QuestionStyle;
	/** Minutes of idle before the robot falls asleep; 0/blank = never. */
	sleepAfterMin?: number;
};

/** ~17 fps for a lively oscilloscope scroll. Raise the ms if traffic feels chatty. */
const FRAME_MS = 60;

const log = streamDeck.logger.createScope("keys");

/**
 * Stream Deck renders SVG most reliably from a base64 data URI; a bare `<svg>`
 * string can silently no-op on some app builds. Encode every image this way.
 */
function toImage(svg: string): string {
	return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}

const actionsByName = new Map<string, Map<string, KeyAction>>();
const nameById = new Map<string, string>();
const styleById = new Map<string, BusyStyle>();
const offlineById = new Map<string, OfflineStyle>();
const stateByName = new Map<string, SessionState>();
const timerByName = new Map<string, NodeJS.Timeout>();
const frameByName = new Map<string, number>();
// Per-name behaviour for the timer-driven states (last attached key wins).
const questionStyleByName = new Map<string, QuestionStyle>();
const sleepAfterMsByName = new Map<string, number>();
const asleepByName = new Map<string, boolean>();

/** Encode the busy frame for a key's chosen style. */
function busyImage(style: BusyStyle, name: string, f: number): string {
	return toImage(style === "rain" ? busyRainFrame(name, f) : busyFrame(name, f));
}

function bucket(name: string): Map<string, KeyAction> {
	let b = actionsByName.get(name);
	if (!b) {
		b = new Map();
		actionsByName.set(name, b);
	}
	return b;
}

function stopTimer(name: string): void {
	const t = timerByName.get(name);
	if (t) {
		clearInterval(t);
		timerByName.delete(name);
	}
}

function offlineSvg(action: KeyAction, name: string): string {
	return offlineById.get(action.id) === "robot" ? robotOutlineSvg(name) : neutralSvg(name);
}

function paintStatic(action: KeyAction, name: string, state: SessionState | undefined): void {
	const svg =
		state === "question" ? questionSvg(name)
			: state === "idle" ? idleSvg(name)
				: state === "error" ? errorSvg(name)
					: offlineSvg(action, name); // "offline" + unknown both fall here
	void action.setImage(toImage(svg));
}

function startBusy(name: string): void {
	stopTimer(name);
	frameByName.set(name, 0);
	const tick = (): void => {
		const b = actionsByName.get(name);
		if (!b || b.size === 0) {
			stopTimer(name);
			return;
		}
		const f = frameByName.get(name) ?? 0;
		// Each key may use a different busy style, so render per action.
		for (const [id, a] of b) void a.setImage(busyImage(styleById.get(id) ?? "scope", name, f));
		frameByName.set(name, (f + 1) % BUSY_FRAME_COUNT);
	};
	tick();
	timerByName.set(name, setInterval(tick, FRAME_MS));
}

function paintAll(name: string, svg: string): void {
	const b = actionsByName.get(name);
	if (!b) return;
	const img = toImage(svg);
	for (const a of b.values()) void a.setImage(img);
}

/**
 * Idle behaviour: occasional eye-blink (a rare easter egg, every 1-3 minutes),
 * and — if configured — falling asleep after a stretch of inactivity so a key
 * that's been free a long time reads as dormant. Repaints only on transitions.
 */
const IDLE_TICK_MS = 150;
function randBlinkTicks(): number {
	// 1-3 minutes, in 150ms ticks (400..1200).
	return 400 + Math.floor(Math.random() * 800);
}
function startIdle(name: string): void {
	stopTimer(name);
	const sleepMs = sleepAfterMsByName.get(name) ?? 0;
	asleepByName.set(name, false);
	paintAll(name, idleSvg(name, false)); // eyes open now
	let tick = 0;
	let nextBlink = randBlinkTicks();
	const interval = setInterval(() => {
		const b = actionsByName.get(name);
		if (!b || b.size === 0) {
			stopTimer(name);
			return;
		}
		tick++;
		if (sleepMs > 0 && tick * IDLE_TICK_MS >= sleepMs) {
			startSleep(name); // hands the timer over to the sleep animation
			return;
		}
		if (tick === nextBlink) {
			paintAll(name, idleSvg(name, true)); // close
		} else if (tick === nextBlink + 1) {
			paintAll(name, idleSvg(name, false)); // reopen
			nextBlink = tick + randBlinkTicks();
		}
	}, IDLE_TICK_MS);
	timerByName.set(name, interval);
}

/** Sleep: animated white "z"s rising; entered after a configured idle stretch. */
const SLEEP_TICK_MS = 200;
function startSleep(name: string): void {
	stopTimer(name);
	asleepByName.set(name, true);
	frameByName.set(name, 0);
	const interval = setInterval(() => {
		const b = actionsByName.get(name);
		if (!b || b.size === 0) {
			stopTimer(name);
			return;
		}
		const f = frameByName.get(name) ?? 0;
		paintAll(name, sleepFrame(name, f));
		frameByName.set(name, (f + 1) % SLEEP_FRAME_COUNT);
	}, SLEEP_TICK_MS);
	timerByName.set(name, interval);
}

/** Error: static red face with smoke puffs rising off the top. */
function startError(name: string): void {
	stopTimer(name);
	frameByName.set(name, 0);
	const interval = setInterval(() => {
		const b = actionsByName.get(name);
		if (!b || b.size === 0) {
			stopTimer(name);
			return;
		}
		const f = frameByName.get(name) ?? 0;
		paintAll(name, errorFrame(name, f));
		frameByName.set(name, (f + 1) % BUSY_FRAME_COUNT);
	}, FRAME_MS);
	timerByName.set(name, interval);
}

/**
 * Question attention animation per the name's chosen style: a colour-toggling
 * pulse (~every 1.7s) or an occasional wiggle (~every 25-30s). "static" paints once.
 */
const Q_TICK_MS = 60;
function randWiggleTicks(): number {
	return Math.round((4500 + Math.random() * 1000) / Q_TICK_MS); // ~5s between wiggles
}
function startQuestion(name: string): void {
	stopTimer(name);
	const style = questionStyleByName.get(name) ?? "pulse";

	if (style === "static") {
		paintAll(name, questionSvg(name));
		return;
	}

	if (style === "pulse") {
		let on = false;
		paintAll(name, questionPulseFrame(name, false));
		const interval = setInterval(() => {
			const b = actionsByName.get(name);
			if (!b || b.size === 0) {
				stopTimer(name);
				return;
			}
			on = !on;
			paintAll(name, questionPulseFrame(name, on));
		}, 850);
		timerByName.set(name, interval);
		return;
	}

	// wiggle: a short, exaggerated shake (with a slight grow) about every 5s
	paintAll(name, questionWiggleFrame(name, 0, 1));
	let tick = 0;
	let burstStart = randWiggleTicks();
	const burstLen = 12; // ~720ms
	const interval = setInterval(() => {
		const b = actionsByName.get(name);
		if (!b || b.size === 0) {
			stopTimer(name);
			return;
		}
		tick++;
		const into = tick - burstStart;
		if (into >= 0 && into < burstLen) {
			const prog = into / burstLen;
			const deg = 20 * Math.sin(prog * Math.PI * 2 * 3); // 3 swings, ±20°
			const scale = 1 + 0.25 * Math.sin(prog * Math.PI); // grow to 1.25 mid-shake
			paintAll(name, questionWiggleFrame(name, deg, scale));
		} else if (into === burstLen) {
			paintAll(name, questionWiggleFrame(name, 0, 1)); // settle
			burstStart = tick + randWiggleTicks();
		}
	}, Q_TICK_MS);
	timerByName.set(name, interval);
}

/** Bind (or rebind, on rename) a key action to a session name and paint it. */
export function attach(action: KeyAction, rawName: string, opts: KeyOptions = {}): void {
	const name = rawName.trim();
	const id = action.id;
	const style = opts.busyStyle ?? "scope";
	const prev = nameById.get(id);

	if (prev && prev !== name) detach(id);

	if (!name) {
		nameById.delete(id);
		styleById.delete(id);
		offlineById.delete(id);
		void action.setImage(toImage(unconfiguredSvg()));
		return;
	}

	bucket(name).set(id, action);
	nameById.set(id, name);
	styleById.set(id, style);
	offlineById.set(id, opts.offlineStyle ?? "dot");
	questionStyleByName.set(name, opts.questionStyle ?? "pulse");
	sleepAfterMsByName.set(name, opts.sleepAfterMin && opts.sleepAfterMin > 0 ? opts.sleepAfterMin * 60_000 : 0);

	const state = stateByName.get(name);
	if (state === "busy") {
		void action.setImage(busyImage(style, name, frameByName.get(name) ?? 0));
		if (!timerByName.has(name)) startBusy(name);
	} else if (state === "idle") {
		if (asleepByName.get(name)) {
			void action.setImage(toImage(sleepFrame(name, frameByName.get(name) ?? 0)));
			if (!timerByName.has(name)) startSleep(name);
		} else {
			void action.setImage(toImage(idleSvg(name, false)));
			if (!timerByName.has(name)) startIdle(name);
		}
	} else if (state === "question") {
		void action.setImage(toImage(questionSvg(name)));
		if (!timerByName.has(name)) startQuestion(name);
	} else if (state === "error") {
		void action.setImage(toImage(errorFrame(name, frameByName.get(name) ?? 0)));
		if (!timerByName.has(name)) startError(name);
	} else {
		paintStatic(action, name, state);
	}
	log.debug(`attached key ${id} -> "${name}" (state=${state ?? "neutral"}, busy=${style}, q=${opts.questionStyle ?? "pulse"})`);
}

/** Remove a key action (key disappeared, page/folder change, settings rename). */
export function detach(id: string): void {
	const name = nameById.get(id);
	nameById.delete(id);
	styleById.delete(id);
	offlineById.delete(id);
	if (!name) return;
	const b = actionsByName.get(name);
	b?.delete(id);
	if (b && b.size === 0) {
		stopTimer(name);
		actionsByName.delete(name);
		asleepByName.delete(name);
		// stateByName is intentionally kept: a key reappearing for this name
		// restores its last known state.
	}
}

/**
 * Apply a session state to every key watching `name`.
 * @returns `true` when at least one key was repainted, `false` when no key watches the name.
 */
export function setState(name: string, state: SessionState): boolean {
	const b = actionsByName.get(name);
	if (!b || b.size === 0) {
		return false;
	}
	stateByName.set(name, state);
	if (state === "busy") {
		startBusy(name);
	} else if (state === "idle") {
		startIdle(name);
	} else if (state === "question") {
		startQuestion(name);
	} else if (state === "error") {
		startError(name);
	} else {
		stopTimer(name);
		for (const a of b.values()) paintStatic(a, name, state);
	}
	return true;
}

/** Names currently watched by at least one key (for /health and logging). */
export function watchedNames(): string[] {
	return [...actionsByName.keys()];
}

// --- host-app registry (for click-to-focus) -------------------------------
// The GUI app hosting each session, learned from hook events (notifier-detected).
const hostAppByName = new Map<string, string>();

/** Record the app hosting the session named `name` (called by the bridge). */
export function setHostApp(name: string, app: string): void {
	if (app) hostAppByName.set(name, app);
}

/** The auto-detected host app for `name`, if one has been learned. */
export function getHostApp(name: string): string | undefined {
	return hostAppByName.get(name);
}

/** Snapshot of learned host apps (for /health). */
export function hostApps(): Record<string, string> {
	return Object.fromEntries(hostAppByName);
}
