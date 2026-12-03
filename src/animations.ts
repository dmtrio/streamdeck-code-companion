/**
 * Custom, user-authored animations.
 *
 * A user drops a folder into
 *
 *   ~/.config/streamdeck-code-companion/animations/<dir>/
 *
 * containing an `animation.json` ({ "label": "Neon Pulse", "fps": 12 }) and a
 * sorted sequence of full-key frames (`000.svg`, `001.svg`, …; `.svg` or `.png`).
 * Because a custom animation is just frames, it can drive **any** state — it shows
 * up in every state dropdown in the Property Inspector. SVG frames may contain a
 * `{{label}}` token which is replaced with the watched session name at paint time.
 *
 * This module is node-only (it reads the filesystem) and is deliberately kept out
 * of render.ts so the pure SVG renderers there stay safe to bundle for the browser
 * preview. Frames are read once and cached; {@link refresh} drops the cache so a
 * newly dropped-in animation is picked up the next time the dropdowns are opened.
 */

import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** Style values for custom animations are namespaced so they never collide with built-ins. */
export const CUSTOM_PREFIX = "custom:";

/** True when a chosen style refers to a custom (drop-in) animation rather than a built-in. */
export function isCustom(style: string | undefined): style is string {
	return !!style && style.startsWith(CUSTOM_PREFIX);
}

/** The selectable states, in Property-Inspector order. */
export type StateKey = "disconnected" | "idle" | "busy" | "attention" | "error" | "sleep" | "shell" | "factory";

/** Built-in options per state; `value` is the style id understood by the painter (keys.ts). */
export const BUILTIN: Record<StateKey, { value: string; label: string }[]> = {
	disconnected: [
		{ value: "dot", label: "Dot" },
		{ value: "robot", label: "Robot outline" }
	],
	idle: [
		{ value: "face", label: "Robot face" },
		{ value: "slot", label: "Slot machine (still)" }
	],
	busy: [
		{ value: "scope", label: "Oscilloscope" },
		{ value: "rain", label: "Matrix rain" },
		{ value: "code", label: "Code keywords" },
		{ value: "slot", label: "Slot machine" }
	],
	attention: [
		{ value: "static", label: "Static" },
		{ value: "pulse", label: "Pulse (color toggle)" },
		{ value: "wiggle", label: "Wiggle (occasional)" },
		{ value: "slot", label: "Slot machine (???)" }
	],
	error: [
		{ value: "smoke", label: "Smoke" },
		{ value: "slot", label: "Slot machine (XXX)" }
	],
	sleep: [{ value: "zzz", label: "Zzz" }],
	shell: [{ value: "prompt", label: "Prompt + progress sweep" }],
	factory: [{ value: "belt", label: "Hard hat + conveyor belt" }]
};

/** Maps a Property-Inspector datasource event name to the state it populates. */
export const DATASOURCE: Record<string, StateKey> = {
	animsDisconnected: "disconnected",
	animsIdle: "idle",
	animsBusy: "busy",
	animsAttention: "attention",
	animsError: "error",
	animsSleep: "sleep",
	animsShell: "shell",
	animsFactory: "factory"
};

/** Root folder for drop-in animations (sibling of bridge.json; survives plugin reinstalls). */
export function animationsDir(): string {
	return join(homedir(), ".config", "streamdeck-code-companion", "animations");
}

/** Like {@link animationsDir}, but creates the folder first so there's somewhere to drop into. */
export function ensureAnimationsDir(): string {
	const dir = animationsDir();
	try {
		mkdirSync(dir, { recursive: true });
	} catch {
		/* best effort — opening will surface any real problem */
	}
	return dir;
}

/** A single frame: either raw SVG text (templatable) or a ready PNG data URI. */
type Frame = { svg?: string; uri?: string };
type Loaded = { fps: number; frames: Frame[] };

const cache = new Map<string, Loaded | null>();

function dirOf(style: string): string {
	return join(animationsDir(), style.slice(CUSTOM_PREFIX.length));
}

/** Read & cache a custom animation's frames + fps; null if missing, empty, or unreadable. */
function load(style: string): Loaded | null {
	const hit = cache.get(style);
	if (hit !== undefined) return hit;

	let loaded: Loaded | null = null;
	try {
		const dir = dirOf(style);
		let fps = 12;
		try {
			const meta = JSON.parse(readFileSync(join(dir, "animation.json"), "utf8")) as { fps?: number };
			if (typeof meta.fps === "number" && meta.fps > 0) fps = Math.min(30, meta.fps);
		} catch {
			/* no/invalid animation.json — keep default fps */
		}
		const frames: Frame[] = readdirSync(dir)
			.filter((f) => /\.(svg|png)$/i.test(f))
			.sort()
			.map((f) => {
				const p = join(dir, f);
				return /\.svg$/i.test(f)
					? { svg: readFileSync(p, "utf8") }
					: { uri: `data:image/png;base64,${readFileSync(p).toString("base64")}` };
			});
		if (frames.length) loaded = { fps, frames };
	} catch {
		loaded = null;
	}
	cache.set(style, loaded);
	return loaded;
}

/** Drop all cached frames so freshly dropped-in animations are re-read (called on PI refresh). */
export function refresh(): void {
	cache.clear();
}

function escName(s: string): string {
	return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function frameToImage(frame: Frame, label: string): string {
	if (frame.uri) return frame.uri;
	const svg = (frame.svg ?? "").replace(/\{\{\s*label\s*\}\}/g, escName(label));
	return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}

/**
 * The current frame of a custom animation as a Stream Deck image, chosen from
 * `elapsedMs` and the animation's fps. Returns null when the animation can't be
 * loaded, so the caller can fall back to a built-in.
 */
export function customImage(style: string, label: string, elapsedMs: number): string | null {
	const a = load(style);
	if (!a) return null;
	const idx = Math.floor(elapsedMs / (1000 / a.fps)) % a.frames.length;
	return frameToImage(a.frames[idx], label);
}

/** Frame count for a custom style (0 = missing/unloadable, 1 = effectively static). */
export function customFrameCount(style: string): number {
	return load(style)?.frames.length ?? 0;
}

/** A dropdown entry: a selectable option, or a labelled group of options. */
type Option = { value: string; label: string };
type MenuItem = Option | { label: string; children: Option[] };

/** Grouped dropdown items for a state: the built-ins, plus any drop-in animations. */
export function menuItems(state: StateKey): MenuItem[] {
	const items: MenuItem[] = [{ label: "Built-in", children: BUILTIN[state] ?? [] }];

	let customs: Option[] = [];
	try {
		customs = readdirSync(animationsDir(), { withFileTypes: true })
			.filter((d) => d.isDirectory())
			.map((d) => {
				let label = d.name;
				try {
					const meta = JSON.parse(
						readFileSync(join(animationsDir(), d.name, "animation.json"), "utf8")
					) as { label?: string };
					if (typeof meta.label === "string" && meta.label.trim()) label = meta.label.trim();
				} catch {
					/* fall back to the folder name */
				}
				return { value: CUSTOM_PREFIX + d.name, label };
			});
	} catch {
		/* animations folder doesn't exist yet — built-ins only */
	}

	if (customs.length) items.push({ label: "Custom", children: customs });
	return items;
}
