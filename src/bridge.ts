/**
 * Embedded HTTP listener that turns Claude Code hook events into key repaints.
 *
 * The notifier script (see hooks/notify-streamdeck.sh) POSTs the raw hook JSON
 * to /event, with the session name carried in the `X-Claude-Button` header
 * (because the hook payload itself does not include env vars like CLAUDE_BUTTON).
 *
 * Contract:
 *   POST /event
 *     header  X-Claude-Button: <name>        (optional; falls back to basename cwd)
 *     header  X-Bridge-Token:  <secret>      (required only if a token is configured)
 *     body    <raw Claude Code hook JSON on stdin>
 *   GET  /health -> { ok, watching: [...names] }
 */

import { createServer, type IncomingMessage } from "node:http";
import { hostname } from "node:os";
import { basename } from "node:path";

import streamDeck from "@elgato/streamdeck";

import { loadConfig } from "./config";
import { hostApps, setHostApp, type SessionState, setState, subagentStart, subagentStop, watchedNames } from "./keys";

const log = streamDeck.logger.createScope("bridge");

const MAX_BODY = 256 * 1024;

type HookPayload = {
	hook_event_name?: string;
	session_id?: string;
	cwd?: string;
	message?: string;
	tool_name?: string;
	tool_input?: { command?: unknown; run_in_background?: unknown; [key: string]: unknown };
	tool_response?: unknown;
	agent_id?: string;
	// Notification subtype may arrive under one of these keys; confirmed via logs.
	subtype?: string;
	notification_type?: string;
	type?: string;
	[key: string]: unknown;
};

/** States that may be set explicitly via the X-Claude-State header. */
const VALID_STATES = ["busy", "question", "idle", "offline", "error", "sleep", "shell", "factory"] as const;

/** Tools whose command line decides between the "shell" and "factory" states. */
const SHELL_TOOLS = new Set(["Bash", "PowerShell"]);

/** Compiled `factoryPatterns` from bridge.json (set in startBridge). */
let factoryRes: RegExp[] = [];

/** The command a shell tool is running, or null when the payload isn't a shell tool call. */
function shellCommand(p: HookPayload): string | null {
	if (!p.tool_name || !SHELL_TOOLS.has(p.tool_name)) return null;
	return typeof p.tool_input?.command === "string" ? p.tool_input.command : "";
}

const isFactoryCommand = (cmd: string): boolean => factoryRes.some((re) => re.test(cmd));

/**
 * An explicit state from the `X-Claude-State` header, bypassing event mapping.
 * Lets any script drive a key directly, e.g. show "error" on a failed build:
 *   mycmd || curl -s localhost:8765/event -H 'X-Claude-Button: Luc' -H 'X-Claude-State: error' -d '{}'
 * (Claude Code's hook payloads don't expose tool exit status, so errors can't be
 * auto-detected — this is the reliable way to flag one.)
 */
function explicitState(req: IncomingMessage): SessionState | null {
	const h = req.headers["x-claude-state"];
	const v = (Array.isArray(h) ? h[0] : h)?.trim().toLowerCase();
	return v && (VALID_STATES as readonly string[]).includes(v) ? (v as SessionState) : null;
}

/** Map a hook event to a display state, or null when it should be ignored. */
function classify(payload: HookPayload): SessionState | null {
	switch (payload.hook_event_name) {
		case "SessionStart": // a terminal connected — light the key up as ready
			return "idle";
		case "SessionEnd": // session closed — dim the key
			return "offline";
		case "UserPromptSubmit": // turn started — go busy immediately, before any tool runs
			return "busy";
		case "PreToolUse": {
			// A command line is running: "factory" for a software-factory run, else plain "shell".
			// (Sub-second commands never show it — keys.ts holds busy for a short grace period.)
			const cmd = shellCommand(payload);
			if (cmd === null) return "busy";
			return isFactoryCommand(cmd) ? "factory" : "shell";
		}
		case "PostToolUse": {
			// A factory run launched in the background outlives its tool call, so keep showing it
			// until the next tool call or the end of the turn.
			const cmd = shellCommand(payload);
			if (cmd !== null && payload.tool_input?.run_in_background === true && isFactoryCommand(cmd)) return "factory";
			return "busy";
		}
		case "Stop":
			return "idle";
		case "StopFailure": // the turn ended on an API error
		case "PostToolUseFailure": // a tool call failed
			return "error";
		case "Notification":
			return classifyNotification(payload);
		default:
			// SubagentStop, PreCompact, etc.
			return null;
	}
}

/**
 * Notification covers "needs permission", "idle / waiting", and a few non-state
 * events. The carrying field was confirmed against live payloads (LOG 01) to be
 * `notification_type`, with values `permission_prompt` / `idle_prompt` (and
 * `auth_success`, `elicitation_dialog`). We switch on it directly and fall back
 * to message-text sniffing only for unknown/older builds.
 */
function classifyNotification(p: HookPayload): SessionState | null {
	const type = `${p.notification_type ?? p.subtype ?? p.type ?? ""}`.toLowerCase();
	switch (type) {
		case "permission_prompt":
		case "elicitation_dialog":
			return "question";
		case "idle_prompt":
			return "sleep"; // Claude has been waiting a while — doze the bot off
		case "auth_success":
			return null; // not a session state
	}

	// Fallback for builds that don't send notification_type.
	const msg = `${p.message ?? ""}`.toLowerCase();
	if (/permission|elicit|approve|confirm|allow/.test(msg)) return "question";
	if (/waiting for your input|idle/.test(msg)) return "sleep";
	return "question";
}

/**
 * Record the GUI app hosting this session (sent by the notifier after walking the
 * process tree), so pressing the key can focus it. Only for local sessions — a
 * remote session's host app can't be focused on this Mac.
 */
function captureHostApp(req: IncomingMessage, button: string): void {
	const appHeader = req.headers["x-claude-host-app"];
	const app = (Array.isArray(appHeader) ? appHeader[0] : appHeader)?.trim();
	if (!app) return;

	const hostHeader = req.headers["x-claude-host"];
	const host = (Array.isArray(hostHeader) ? hostHeader[0] : hostHeader)?.trim().toLowerCase();
	const local = hostname().split(".")[0].toLowerCase();
	if (host && host !== local) return;

	setHostApp(button, app);
}

function resolveButton(req: IncomingMessage, payload: HookPayload): string {
	const header = req.headers["x-claude-button"];
	const fromHeader = (Array.isArray(header) ? header[0] : header)?.trim();
	if (fromHeader) return fromHeader;
	if (payload.cwd) return basename(payload.cwd);
	return "";
}

function handleEvent(req: IncomingMessage, body: string): void {
	let payload: HookPayload = {};
	if (body.trim().length) {
		try {
			payload = JSON.parse(body) as HookPayload;
		} catch {
			log.warn(`non-JSON body ignored: ${body.slice(0, 200)}`);
		}
	}

	const event = payload.hook_event_name ?? "(none)";

	// Notification subtypes are confirmed (notification_type); keep raw payloads
	// at debug for the occasional unknown subtype.
	if (event === "Notification") {
		log.debug(`Notification raw payload: ${JSON.stringify(payload)}`);
	}

	const button = resolveButton(req, payload);
	if (!button) {
		log.warn(`event ${event}: no X-Claude-Button and no cwd to fall back on; ignored`);
		return;
	}

	captureHostApp(req, button);

	// Sub-agents don't change the state; they drive a count badge on top of it.
	if (event === "SubagentStart" || event === "SubagentStop") {
		const id = typeof payload.agent_id === "string" ? payload.agent_id : "";
		const seen = event === "SubagentStart" ? subagentStart(button, id) : subagentStop(button, id);
		log.debug(`${event} "${button}"${seen ? "" : " (no key watches it)"}`);
		return;
	}

	const state = explicitState(req) ?? classify(payload);
	if (!state) {
		log.debug(`event ${event} (button "${button}"): no state mapping; ignored`);
		return;
	}

	const painted = setState(button, state);
	if (painted) {
		log.debug(`${event} -> "${button}" = ${state}`);
	} else {
		log.info(`event ${event} for "${button}" -> ${state}, but no key watches "${button}"; ignored`);
	}
}

export function startBridge(): void {
	const cfg = loadConfig();
	factoryRes = cfg.factoryPatterns.flatMap((p) => {
		try {
			return [new RegExp(p, "i")];
		} catch {
			log.warn(`ignoring invalid factoryPatterns entry: ${p}`);
			return [];
		}
	});

	const server = createServer((req, res) => {
		const path = (req.url ?? "").split("?")[0];

		if (req.method === "GET" && path === "/health") {
			res.writeHead(200, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ ok: true, watching: watchedNames(), hostApps: hostApps() }));
			return;
		}

		if (req.method !== "POST" || path !== "/event") {
			res.writeHead(404).end();
			return;
		}

		if (cfg.token) {
			const got = req.headers["x-bridge-token"];
			if ((Array.isArray(got) ? got[0] : got) !== cfg.token) {
				log.warn("rejected /event: missing or wrong X-Bridge-Token");
				res.writeHead(401).end();
				return;
			}
		}

		const chunks: Buffer[] = [];
		let size = 0;
		req.on("data", (c: Buffer) => {
			size += c.length;
			if (size > MAX_BODY) {
				req.destroy();
				return;
			}
			chunks.push(c);
		});
		req.on("end", () => {
			// Acknowledge immediately; painting is fire-and-forget so we never
			// hold up the hook (and therefore Claude Code) on a slow repaint.
			res.writeHead(200, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ ok: true }));
			try {
				handleEvent(req, Buffer.concat(chunks).toString("utf8"));
			} catch (err) {
				log.error("failed to handle event", err);
			}
		});
		req.on("error", (err) => log.error("request error", err));
	});

	server.on("error", (err) => log.error(`bridge error on ${cfg.host}:${cfg.port}`, err));
	server.listen(cfg.port, cfg.host, () => {
		log.info(`bridge listening on http://${cfg.host}:${cfg.port}/event — token ${cfg.token ? "required" : "disabled"}`);
	});
}
