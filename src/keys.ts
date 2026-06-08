/**
 * Registry that maps a session **name** to the Stream Deck key(s) watching it,
 * and paints those keys as session state changes.
 *
 * State lives per session name; keys are just displays. Several keys may watch the
 * same name, and each key picks its own animation per state (Disconnected, Idle,
 * Busy, Attention, Error, Sleep) — built-in or a drop-in custom animation.
 *
 * One interval per name drives everything at ~17fps. Each tick computes the image
 * for every key from the elapsed time and that key's chosen style, then repaints
 * **only when the image actually changed** (see {@link lastImgById}). That dedup is
 * what keeps static styles (a dot, a still custom frame) from spamming `setImage`,
 * and lets slow built-ins (the idle blink, the attention pulse) share the same
 * fast loop as the busy animation without extra bookkeeping.
 */

import streamDeck, { type KeyAction } from "@elgato/streamdeck";

import {
	BUSY_FRAME_COUNT,
	busyCodeFrame,
	busyFrame,
	busyRainFrame,
	busySlotFrame,
	errorFrame,
	errorSlotFrame,
	idleSlotFrame,
	idleSvg,
	neutralSvg,
	poolWaitingSvg,
	questionPulseFrame,
	questionSlotFrame,
	questionSvg,
	questionWiggleFrame,
	randomCodeToken,
	robotOutlineSvg,
	SLEEP_FRAME_COUNT,
	sleepFrame,
	unconfiguredSvg
} from "./render";
import { customFrameCount, customImage, isCustom } from "./animations";

export type SessionState = "busy" | "question" | "idle" | "offline" | "error" | "sleep";

/** Per-key animation choice for each state: a built-in style id or `custom:<dir>`. */
export type KeyStyles = {
	disconnected: string;
	idle: string;
	busy: string;
	attention: string;
	error: string;
	sleep: string;
};

/** Per-key options carried in from the Property Inspector. */
export type KeyOptions = Partial<KeyStyles> & {
	/** Minutes of idle before the key falls asleep; 0/blank = never. */
	sleepAfterMin?: number;
	/** Minutes a key may stay busy with no new activity before reverting to idle; 0/blank = never. */
	busyTimeoutMin?: number;
};

const DEFAULT_STYLES: KeyStyles = {
	disconnected: "robot",
	idle: "face",
	busy: "code",
	attention: "pulse",
	error: "smoke",
	sleep: "zzz"
};

/** ~17 fps base tick. Per-key repaints are de-duped, so a slow style costs nothing extra. */
const FRAME_MS = 60;

const log = streamDeck.logger.createScope("keys");

/**
 * Stream Deck renders SVG most reliably from a base64 data URI; a bare `<svg>`
 * string can silently no-op on some app builds. Encode every image this way.
 */
function toImage(svg: string): string {
	return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}

// The registry is keyed by a **routing key**: the opaque string that identifies a
// session. For an explicitly-named key it is the configured name; for an auto-assign
// pool slot it is the session's `session_id` (so two sessions sharing a CLAUDE_BUTTON
// name still get distinct keys). The text painted on the key is a separate *display
// label* (see {@link labelByKey}), which falls back to the routing key when unset.
// Keeping these distinct is what lets a pool slot route by session_id yet show a name
// — and is the seam along which Tier 2 (named keys claimed per-session) will extend.
const actionsByName = new Map<string, Map<string, KeyAction>>();
const nameById = new Map<string, string>();
const labelByKey = new Map<string, string>();
const stylesById = new Map<string, KeyStyles>();
const stateByName = new Map<string, SessionState>();
const timerByName = new Map<string, NodeJS.Timeout>();
const startedAtByName = new Map<string, number>();
const sleepAfterMsByName = new Map<string, number>();
const busyTimeoutMsByName = new Map<string, number>();
const lastImgById = new Map<string, string>();

// Per-name schedules for the time-derived built-ins.
const codeByName = new Map<string, { beat: number; word: string; color: string }>();
const blinkByName = new Map<string, { next: number }>();
const wiggleByName = new Map<string, { start: number }>();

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

const rand = (min: number, max: number): number => min + Math.random() * (max - min);

// --- time-derived built-in schedules --------------------------------------

// Code-busy: a token shown for 360ms then blanked for 120ms, regenerated each beat.
const CODE_BEAT_MS = 480;
const CODE_SHOW_MS = 360;
function codeFlash(name: string, elapsed: number): { word: string; color: string } {
	const beat = Math.floor(elapsed / CODE_BEAT_MS);
	let c = codeByName.get(name);
	if (!c || c.beat !== beat) {
		const t = randomCodeToken();
		c = { beat, word: t.word, color: t.color };
		codeByName.set(name, c);
	}
	const within = elapsed - beat * CODE_BEAT_MS;
	return { word: within < CODE_SHOW_MS ? c.word : "", color: c.color };
}

// Idle: a brief eye-blink every 1-3 minutes (a rare easter egg).
const BLINK_MS = 170;
function idleBlinkClosed(name: string, elapsed: number): boolean {
	let b = blinkByName.get(name);
	if (!b) {
		b = { next: elapsed + rand(60_000, 180_000) };
		blinkByName.set(name, b);
	}
	if (elapsed >= b.next + BLINK_MS) b.next = elapsed + rand(60_000, 180_000);
	return elapsed >= b.next && elapsed < b.next + BLINK_MS;
}

// Attention wiggle: a short, exaggerated shake (with a slight grow) about every 5s.
const WIGGLE_MS = 720;
function wiggleParams(name: string, elapsed: number): { deg: number; scale: number } {
	let w = wiggleByName.get(name);
	if (!w) {
		w = { start: elapsed + rand(4500, 5500) };
		wiggleByName.set(name, w);
	}
	const into = elapsed - w.start;
	if (into >= WIGGLE_MS) {
		w.start = elapsed + rand(4500, 5500);
		return { deg: 0, scale: 1 };
	}
	if (into < 0) return { deg: 0, scale: 1 };
	const prog = into / WIGGLE_MS;
	return { deg: 20 * Math.sin(prog * Math.PI * 2 * 3), scale: 1 + 0.25 * Math.sin(prog * Math.PI) };
}

// Slot settle (attention/error): a one-shot transition out of the busy spin. The phase
// rises 0→1 over SLOT_SETTLE_MS and then clamps, so the reels coast to a stop on the
// result and hold it (the dedup in paintTick means the held frame costs no repaints).
// Because elapsed resets on each setState, it replays only when the state is re-entered.
const SLOT_SETTLE_MS = 1800;
const slotSettlePhase = (elapsed: number): number => Math.min(1, elapsed / SLOT_SETTLE_MS);
// ms since the reels finished landing — drives the fade-others/blink-result flourish.
const slotHeldMs = (elapsed: number): number => Math.max(0, elapsed - SLOT_SETTLE_MS);

// --- per-key image resolution ---------------------------------------------

/**
 * The image a key should show right now, given its routing key's state and elapsed
 * time. `key` is the routing key (used for state/schedule lookups); the text drawn on
 * the key is the separate display label (so a pool slot keyed by session_id still
 * shows its session name).
 */
function imageFor(key: string, id: string, state: SessionState, elapsed: number): string {
	const st = stylesById.get(id) ?? DEFAULT_STYLES;
	const label = labelByKey.get(key) ?? key;
	const sleepMs = sleepAfterMsByName.get(key) ?? 0;
	// Sleep is reached two ways: an explicit "sleep" state (Claude's idle_prompt), or
	// the per-key idle timer expiring. Restart the sleep animation from frame 0 either way.
	const fromTimeout = state === "idle" && sleepMs > 0 && elapsed >= sleepMs;
	const asleep = state === "sleep" || fromTimeout;
	const sleepElapsed = fromTimeout ? elapsed - sleepMs : elapsed;

	// Which of the six per-key styles applies, and the SVG fallback when a custom one is chosen.
	let style: string;
	let builtin: () => string;
	if (state === "offline") {
		style = st.disconnected;
		builtin = () => (st.disconnected === "robot" ? robotOutlineSvg(label) : neutralSvg(label));
	} else if (asleep) {
		style = st.sleep;
		builtin = () => sleepFrame(label, Math.floor(sleepElapsed / 200) % SLEEP_FRAME_COUNT);
	} else if (state === "idle") {
		style = st.idle;
		builtin = () => (st.idle === "slot" ? idleSlotFrame(label) : idleSvg(label, idleBlinkClosed(key, elapsed)));
	} else if (state === "busy") {
		style = st.busy;
		builtin = () => {
			if (st.busy === "code") {
				const c = codeFlash(key, elapsed);
				return busyCodeFrame(label, c.word, c.color);
			}
			const f = Math.floor(elapsed / FRAME_MS) % BUSY_FRAME_COUNT;
			if (st.busy === "rain") return busyRainFrame(label, f);
			if (st.busy === "slot") return busySlotFrame(label, f);
			return busyFrame(label, f);
		};
	} else if (state === "question") {
		style = st.attention;
		builtin = () => {
			if (st.attention === "static") return questionSvg(label);
			if (st.attention === "slot") return questionSlotFrame(label, slotSettlePhase(elapsed), slotHeldMs(elapsed));
			if (st.attention === "wiggle") {
				const w = wiggleParams(key, elapsed);
				return questionWiggleFrame(label, w.deg, w.scale);
			}
			return questionPulseFrame(label, Math.floor(elapsed / 850) % 2 === 1);
		};
	} else {
		style = st.error;
		builtin = () =>
			st.error === "slot"
				? errorSlotFrame(label, slotSettlePhase(elapsed), slotHeldMs(elapsed))
				: errorFrame(label, Math.floor(elapsed / FRAME_MS) % BUSY_FRAME_COUNT);
	}

	if (isCustom(style)) {
		const img = customImage(style, label, asleep ? sleepElapsed : elapsed);
		if (img) return img; // else the folder vanished — fall through to the built-in
	}
	return toImage(builtin());
}

/** Whether a key's current style changes over time (so the name needs a ticking timer). */
function animates(state: SessionState, st: KeyStyles, sleepMs: number): boolean {
	switch (state) {
		case "busy":
		case "error":
			return true;
		case "sleep":
			return isCustom(st.sleep) ? customFrameCount(st.sleep) > 1 : true; // built-in z's animate
		case "idle":
			if (sleepMs > 0) return true; // need to tick to cross into sleep
			return isCustom(st.idle) ? customFrameCount(st.idle) > 1 : true; // built-in face blinks
		case "question":
			return isCustom(st.attention) ? customFrameCount(st.attention) > 1 : st.attention !== "static";
		case "offline":
			return isCustom(st.disconnected) ? customFrameCount(st.disconnected) > 1 : false;
	}
}

function paintTick(name: string): void {
	const b = actionsByName.get(name);
	if (!b) return;
	const state = stateByName.get(name) ?? "offline";
	const elapsed = Date.now() - (startedAtByName.get(name) ?? Date.now());

	// Busy watchdog: an interrupted/abandoned turn fires no hook, so a key can sit
	// busy forever. If the user configured a timeout, fall back to idle once the busy
	// state has gone quiet that long. `startedAtByName` resets on every busy event, so
	// this only trips after genuine silence. Off (0) by default — opt-in, because a
	// single long-running tool would otherwise false-trip to idle. Not applied to
	// "question": a pending prompt may legitimately wait a long time, and reverting it
	// to idle would hide that something needs you.
	if (state === "busy") {
		const t = busyTimeoutMsByName.get(name) ?? 0;
		if (t > 0 && elapsed >= t) {
			setState(name, "idle");
			return;
		}
	}

	for (const [id, a] of b) {
		const img = imageFor(name, id, state, elapsed);
		if (lastImgById.get(id) !== img) {
			lastImgById.set(id, img);
			void a.setImage(img);
		}
	}
}

/** Start the per-name interval if any watching key has a style that animates in this state. */
function startTimerIfNeeded(name: string): void {
	stopTimer(name);
	const b = actionsByName.get(name);
	if (!b || b.size === 0) return;
	const state = stateByName.get(name) ?? "offline";
	const sleepMs = sleepAfterMsByName.get(name) ?? 0;
	let animated = false;
	for (const id of b.keys()) {
		if (animates(state, stylesById.get(id) ?? DEFAULT_STYLES, sleepMs)) {
			animated = true;
			break;
		}
	}
	if (!animated) return;
	timerByName.set(
		name,
		setInterval(() => {
			const bb = actionsByName.get(name);
			if (!bb || bb.size === 0) {
				stopTimer(name);
				return;
			}
			paintTick(name);
		}, FRAME_MS)
	);
}

/** Bind (or rebind, on rename/settings change) a key action to a session name and paint it. */
export function attach(action: KeyAction, rawName: string, opts: KeyOptions = {}): void {
	const name = rawName.trim();
	const id = action.id;
	const prev = nameById.get(id);

	if (prev && prev !== name) detach(id);

	if (!name) {
		nameById.delete(id);
		stylesById.delete(id);
		lastImgById.delete(id);
		void action.setImage(toImage(unconfiguredSvg()));
		return;
	}

	const styles: KeyStyles = {
		disconnected: opts.disconnected ?? DEFAULT_STYLES.disconnected,
		idle: opts.idle ?? DEFAULT_STYLES.idle,
		busy: opts.busy ?? DEFAULT_STYLES.busy,
		attention: opts.attention ?? DEFAULT_STYLES.attention,
		error: opts.error ?? DEFAULT_STYLES.error,
		sleep: opts.sleep ?? DEFAULT_STYLES.sleep
	};

	bucket(name).set(id, action);
	nameById.set(id, name);
	stylesById.set(id, styles);
	sleepAfterMsByName.set(name, opts.sleepAfterMin && opts.sleepAfterMin > 0 ? opts.sleepAfterMin * 60_000 : 0);
	busyTimeoutMsByName.set(name, opts.busyTimeoutMin && opts.busyTimeoutMin > 0 ? opts.busyTimeoutMin * 60_000 : 0);
	if (!startedAtByName.has(name)) startedAtByName.set(name, Date.now());

	// Paint this key immediately (don't disturb the shared clock for keys already running).
	const state = stateByName.get(name) ?? "offline";
	const img = imageFor(name, id, state, Date.now() - (startedAtByName.get(name) ?? Date.now()));
	lastImgById.set(id, img);
	void action.setImage(img);
	startTimerIfNeeded(name);

	log.debug(`attached key ${id} -> "${name}" (state=${state}, busy=${styles.busy}, attention=${styles.attention})`);
}

/** Remove a key action (key disappeared, page/folder change, settings rename). */
export function detach(id: string): void {
	const name = nameById.get(id);
	nameById.delete(id);
	stylesById.delete(id);
	lastImgById.delete(id);
	if (!name) return;
	const b = actionsByName.get(name);
	b?.delete(id);
	if (b && b.size === 0) {
		stopTimer(name);
		actionsByName.delete(name);
		startedAtByName.delete(name);
		labelByKey.delete(name);
		codeByName.delete(name);
		blinkByName.delete(name);
		wiggleByName.delete(name);
		// stateByName / sleepAfterMsByName kept: a key reappearing restores its last state.
	}
}

/**
 * Apply a session state to every key watching `name`.
 * @returns `true` when at least one key was repainted, `false` when no key watches the name.
 */
export function setState(name: string, state: SessionState): boolean {
	const b = actionsByName.get(name);
	if (!b || b.size === 0) return false;

	stateByName.set(name, state);
	startedAtByName.set(name, Date.now());
	codeByName.delete(name);
	blinkByName.delete(name);
	wiggleByName.delete(name);
	for (const id of b.keys()) lastImgById.delete(id);

	paintTick(name);
	startTimerIfNeeded(name);
	return true;
}

/** Names currently watched by at least one key (for /health and logging). */
export function watchedNames(): string[] {
	return [...actionsByName.keys()];
}

// --- auto-assign pool ------------------------------------------------------
// A pool key has no preset name. When a session fires an event that no named key
// (and no already-claimed pool slot) watches, the bridge calls claimPool() to bind
// the next free pool key to that session — keyed by the session's routing key
// (session_id), labelled with its display name. It then becomes an ordinary watcher
// via attach() and the normal paint pipeline takes over. Because the binding is by
// session_id, two sessions sharing a name each get their own slot.
//
// "Next free" is spatial: pool keys are ordered top-left -> bottom-right so a fresh
// session lands on a predictable slot. When every pool key is claimed, the least
// recently active *inactive* slot (offline, then sleep, then idle — oldest first)
// is evicted. A slot that is busy / awaiting a prompt / in error is never stolen;
// if only those remain the claim fails and the event is dropped (it will claim a
// slot on its next event, once one frees up). An evicted session simply re-claims
// a (possibly different) slot the next time it's active.
//
// Tier 2 will reuse pickPoolSlot()/claim machinery to let explicitly-named keys also
// be claimed per-session (first same-name session takes the named key, the rest
// overflow here) — hence the routing-key/label split lives in the shared layer above.

type PoolEntry = { action: KeyAction; opts: KeyOptions; col: number; row: number };

const poolById = new Map<string, PoolEntry>();
const routeByPoolId = new Map<string, string>(); // claimed pool key id -> routing key (session_id)
const poolIdByRoute = new Map<string, string>(); // routing key -> claimed pool key id

/** Register (or update) a key as an auto-assign pool slot. */
export function registerPool(action: KeyAction, opts: KeyOptions, col: number, row: number): void {
	const id = action.id;
	poolById.set(id, { action, opts, col, row });

	const claimedRoute = routeByPoolId.get(id);
	if (claimedRoute) {
		// Settings changed while this slot holds a live session: refresh its styles
		// in place (re-attach under the same routing key) without dropping the binding.
		attach(action, claimedRoute, opts);
		return;
	}

	// Unclaimed: drop any stale binding and show the waiting placeholder.
	if (nameById.has(id)) detach(id);
	const img = toImage(poolWaitingSvg());
	lastImgById.set(id, img);
	void action.setImage(img);
	log.debug(`registered pool key ${id} at (${col},${row}); pool size ${poolById.size}`);
}

/** Remove a key from the pool (key disappeared, or auto-assign toggled off). */
export function unregisterPool(id: string): void {
	const route = routeByPoolId.get(id);
	if (route) {
		detach(id); // release the session binding it currently holds
		routeByPoolId.delete(id);
		poolIdByRoute.delete(route);
	}
	poolById.delete(id);
}

/** Inactive states are evictable; oldest (least-recently-active) first within a tier. */
const EVICT_TIERS: SessionState[] = ["offline", "sleep", "idle"];

/** Pick a free pool key, or evict the best inactive one. Returns its id, or null. */
function pickPoolSlot(): string | null {
	const free: PoolEntry[] = [];
	for (const [id, e] of poolById) if (!routeByPoolId.has(id)) free.push(e);
	if (free.length) {
		free.sort((a, b) => a.row - b.row || a.col - b.col);
		return free[0].action.id;
	}
	// All claimed — evict by tier, then by oldest activity (startedAtByName).
	for (const tier of EVICT_TIERS) {
		let bestId: string | null = null;
		let bestAt = Infinity;
		for (const [id, route] of routeByPoolId) {
			if ((stateByName.get(route) ?? "offline") !== tier) continue;
			const at = startedAtByName.get(route) ?? 0;
			if (at < bestAt) {
				bestAt = at;
				bestId = id;
			}
		}
		if (bestId) {
			const victim = routeByPoolId.get(bestId)!;
			routeByPoolId.delete(bestId);
			poolIdByRoute.delete(victim);
			log.info(`pool full — evicting "${labelByKey.get(victim) ?? victim}" (${tier}) to make room`);
			return bestId;
		}
	}
	return null; // every slot is busy/question/error — leave them be
}

/**
 * Bind the next available pool key to a session. `route` is the routing key
 * (session_id, or the name when no id is available); `label` is the text to paint.
 * Returns true if a slot was claimed (caller should then setState), false if the
 * pool is empty or fully occupied by active sessions. A no-op (returns true) if
 * `route` already holds a pool slot.
 */
export function claimPool(route: string, label: string): boolean {
	const r = route.trim();
	if (!r) return false;
	if (poolIdByRoute.has(r)) return true; // already claimed (shouldn't normally reach here)

	const id = pickPoolSlot();
	if (!id) return false;
	const entry = poolById.get(id)!;
	// Set the label before attach() so the slot's first paint shows the name, not the id.
	labelByKey.set(r, label.trim() || r);
	// attach() detaches any previous routing key on this key (the evicted victim) for us.
	attach(entry.action, r, entry.opts);
	routeByPoolId.set(id, r);
	poolIdByRoute.set(r, id);
	log.debug(`claimed pool key ${id} -> "${label}" (route ${r})`);
	return true;
}

/** Snapshot of pool assignments (for /health): pool key id -> display label. */
export function poolStatus(): { size: number; claimed: Record<string, string> } {
	const claimed: Record<string, string> = {};
	for (const [id, route] of routeByPoolId) claimed[id] = labelByKey.get(route) ?? route;
	return { size: poolById.size, claimed };
}

// --- host-app registry (for click-to-focus) -------------------------------
// The GUI app hosting each session, learned from hook events (notifier-detected),
// keyed by routing key so per-session focus works even for auto-assigned pool slots.
const hostAppByRoute = new Map<string, string>();

/** Record the app hosting the session at routing key `route` (called by the bridge). */
export function setHostApp(route: string, app: string): void {
	if (app) hostAppByRoute.set(route, app);
}

/** The auto-detected host app for the session a given key is currently bound to. */
export function getHostAppForKeyId(id: string): string | undefined {
	const route = nameById.get(id);
	return route ? hostAppByRoute.get(route) : undefined;
}

/** Snapshot of learned host apps (for /health). */
export function hostApps(): Record<string, string> {
	return Object.fromEntries(hostAppByRoute);
}
