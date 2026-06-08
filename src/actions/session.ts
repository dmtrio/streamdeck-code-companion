import { spawn } from "node:child_process";

import streamDeck, { action, type DidReceiveSettingsEvent, type KeyAction, type KeyDownEvent, type SendToPluginEvent, SingletonAction, type WillAppearEvent, type WillDisappearEvent } from "@elgato/streamdeck";

import { attach, getHostAppForKeyId, type KeyOptions, registerSlot, unregisterSlot } from "../keys";
import { DATASOURCE, ensureAnimationsDir, menuItems, refresh } from "../animations";

/** Reveal a folder in the OS file manager (Finder / Explorer / xdg). */
function openFolder(dir: string): void {
	const log = streamDeck.logger.createScope("animations");
	let cmd: string;
	if (process.platform === "win32") cmd = "explorer";
	else if (process.platform === "darwin") cmd = "/usr/bin/open";
	else cmd = "xdg-open";
	try {
		const child = spawn(cmd, [dir], { stdio: "ignore" });
		child.on("error", (err) => log.error(`failed to open ${dir}: ${err}`));
	} catch (err) {
		log.error(`failed to open ${dir}`, err);
	}
}

/**
 * Per-key settings, configured in the Property Inspector. Each state has its own
 * animation choice (a built-in style id, or `custom:<dir>` for a drop-in animation).
 */
export type SessionSettings = {
	/** The session name this key watches; matched against the hook's CLAUDE_BUTTON (or cwd basename). */
	name?: string;
	/** Auto-assign: ignore `name` and join the shared pool, claimed by the next connecting session. */
	pool?: boolean;
	/** Optional override for the app to focus on press; blank = use the auto-detected host app. */
	focusApp?: string;
	disconnectedStyle?: string;
	idleStyle?: string;
	busyStyle?: string;
	attentionStyle?: string;
	errorStyle?: string;
	sleepStyle?: string;
	/** Minutes idle before the key sleeps (string from the PI field); blank/0 = never. */
	sleepAfter?: string;
	/** Minutes busy with no activity before reverting to idle (string from the PI field); blank/0 = never. */
	busyTimeout?: string;
	/** Legacy keys from v0.1 (pre per-state dropdowns); read as fallbacks. */
	offlineStyle?: string;
	questionStyle?: string;
};

function toOptions(s: SessionSettings): KeyOptions {
	return {
		disconnected: s.disconnectedStyle ?? s.offlineStyle,
		idle: s.idleStyle,
		busy: s.busyStyle,
		attention: s.attentionStyle ?? s.questionStyle,
		error: s.errorStyle,
		sleep: s.sleepStyle,
		sleepAfterMin: Number(s.sleepAfter) || 0,
		busyTimeoutMin: Number(s.busyTimeout) || 0
	};
}

/**
 * One key = one watched Claude Code session. Placed up to 6 times on a Mini;
 * each placement is an independent instance with its own settings. The bridge
 * paints state onto the key; pressing it brings the session's app forward so you
 * can see and answer the prompt (focus-first — answering blind is useless).
 */
@action({ UUID: "io.dmetr.code-companion.session" })
export class ClaudeSession extends SingletonAction<SessionSettings> {
	override onWillAppear(ev: WillAppearEvent<SessionSettings>): void {
		const coords = "coordinates" in ev.payload ? ev.payload.coordinates : undefined;
		if (ev.action.isKey()) this.apply(ev.action, ev.payload.settings, coords);
	}

	override onDidReceiveSettings(ev: DidReceiveSettingsEvent<SessionSettings>): void {
		const coords = "coordinates" in ev.payload ? ev.payload.coordinates : undefined;
		if (ev.action.isKey()) this.apply(ev.action, ev.payload.settings, coords);
	}

	override onWillDisappear(ev: WillDisappearEvent<SessionSettings>): void {
		unregisterSlot(ev.action.id);
	}

	/**
	 * Register the key as a claimable slot: a pool slot when auto-assign is on, a named
	 * slot when it has a name, or inert (the "set name" placeholder) when neither.
	 */
	private apply(action: KeyAction, s: SessionSettings, coordinates?: { column: number; row: number }): void {
		const name = (s.name ?? "").trim();
		const col = coordinates?.column ?? 0;
		const row = coordinates?.row ?? 0;
		if (s.pool) {
			registerSlot(action, "", true, toOptions(s), col, row);
		} else if (name) {
			registerSlot(action, name, false, toOptions(s), col, row);
		} else {
			unregisterSlot(action.id); // drop any prior slot binding
			attach(action, "", toOptions(s)); // shows the "set name" placeholder
		}
	}

	/**
	 * Populate the per-state animation dropdowns. Each `<sdpi-select datasource="…">`
	 * asks for its list when the Property Inspector opens; we reply with the built-in
	 * options for that state plus any drop-in custom animations. A refresh request
	 * (the user hit the dropdown's refresh button) re-reads the animations folder so
	 * newly added animations appear without restarting the plugin.
	 */
	override onSendToPlugin(ev: SendToPluginEvent<{ event?: string; isRefresh?: boolean }, SessionSettings>): void {
		const event = ev.payload?.event;
		if (!event) return;

		// "Open animations folder" button: create it if missing, then reveal it.
		if (event === "openAnimations") {
			openFolder(ensureAnimationsDir());
			return;
		}

		const state = DATASOURCE[event];
		if (!state) return;
		if (ev.payload?.isRefresh) refresh();
		void streamDeck.ui.sendToPropertyInspector({ event, items: menuItems(state) });
	}

	override onKeyDown(ev: KeyDownEvent<SessionSettings>): void {
		const log = streamDeck.logger.createScope("focus");
		const { name, focusApp } = ev.payload.settings;
		// Manual override wins; otherwise use the app auto-detected from hook events for
		// whichever session this key is currently bound to (its runtime routing key —
		// works for auto-assigned pool slots, which have no configured name).
		const override = (focusApp ?? "").trim();
		const app = override || getHostAppForKeyId(ev.action.id);
		if (!app) {
			log.debug(`onKeyDown: no focus target yet for "${name ?? ""}" (no override, host app not learned)`);
			return;
		}
		// `open -a <App>` activates the app and brings its frontmost window forward;
		// it needs no accessibility/automation permission. We capture the exit code
		// and stderr so failures are visible instead of silently swallowed.
		log.debug(`onKeyDown: /usr/bin/open -a "${app}"`);
		try {
			const child = spawn("/usr/bin/open", ["-a", app], { stdio: ["ignore", "ignore", "pipe"] });
			let stderr = "";
			child.stderr?.on("data", (d: Buffer) => (stderr += d.toString()));
			child.on("error", (err) => log.error(`open spawn error for "${app}": ${err}`));
			child.on("exit", (code) => log.debug(`open "${app}" exited code=${code}${stderr ? ` stderr=${stderr.trim()}` : ""}`));
		} catch (err) {
			log.error(`failed to focus "${app}"`, err);
		}
	}
}
