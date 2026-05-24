import { spawn } from "node:child_process";

import streamDeck, { action, type DidReceiveSettingsEvent, type KeyDownEvent, SingletonAction, type WillAppearEvent, type WillDisappearEvent } from "@elgato/streamdeck";

import { attach, type BusyStyle, detach, getHostApp, type KeyOptions, type OfflineStyle, type QuestionStyle } from "../keys";

/** Per-key settings, configured in the Property Inspector. */
export type SessionSettings = {
	/** The session name this key watches; matched against the hook's CLAUDE_BUTTON (or cwd basename). */
	name?: string;
	/** Optional override for the app to focus on press; blank = use the auto-detected host app. */
	focusApp?: string;
	/** Which busy animation to show while working: "scope" (oscilloscope) or "rain" (matrix). */
	busyStyle?: BusyStyle;
	/** What to show when no session is connected: "dot" or "robot" (grey outline). */
	offlineStyle?: OfflineStyle;
	/** How the question state calls for attention: "static", "pulse", or "wiggle". */
	questionStyle?: QuestionStyle;
	/** Minutes idle before the robot sleeps (string from the PI field); blank/0 = never. */
	sleepAfter?: string;
};

function toOptions(s: SessionSettings): KeyOptions {
	return {
		busyStyle: s.busyStyle,
		offlineStyle: s.offlineStyle,
		questionStyle: s.questionStyle,
		sleepAfterMin: Number(s.sleepAfter) || 0
	};
}

/**
 * One key = one watched Claude Code session. Placed up to 6 times on a Mini;
 * each placement is an independent instance with its own settings. The bridge
 * paints state onto the key; pressing it brings the session's app forward so you
 * can see and answer the prompt (focus-first — answering blind is useless).
 */
@action({ UUID: "io.dmetr.claude-companion.session" })
export class ClaudeSession extends SingletonAction<SessionSettings> {
	override onWillAppear(ev: WillAppearEvent<SessionSettings>): void {
		const s = ev.payload.settings;
		if (ev.action.isKey()) attach(ev.action, s.name ?? "", toOptions(s));
	}

	override onDidReceiveSettings(ev: DidReceiveSettingsEvent<SessionSettings>): void {
		const s = ev.payload.settings;
		if (ev.action.isKey()) attach(ev.action, s.name ?? "", toOptions(s));
	}

	override onWillDisappear(ev: WillDisappearEvent<SessionSettings>): void {
		detach(ev.action.id);
	}

	override onKeyDown(ev: KeyDownEvent<SessionSettings>): void {
		const log = streamDeck.logger.createScope("focus");
		const { name, focusApp } = ev.payload.settings;
		// Manual override wins; otherwise use the app auto-detected from hook events.
		const override = (focusApp ?? "").trim();
		const app = override || (name ? getHostApp(name.trim()) : undefined);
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
