/**
 * Bridge configuration, loaded once at boot from an optional JSON file:
 *
 *   ~/.config/streamdeck-code-companion/bridge.json
 *   { "host": "127.0.0.1", "port": 8765, "token": "optional-shared-secret",
 *     "factoryPatterns": ["\\barchon\\b"] }
 *
 * Defaults bind to loopback, which is correct for local sessions and for SSH
 * reverse tunnels (the remote forwards its own localhost back to this Mac). For
 * the WireGuard / Pangolin path the remote POSTs to the Mac's tunnel IP, so set
 * `host` to "0.0.0.0" (or the tunnel IP) and set a `token` — see README.
 *
 * The file lives outside the .sdPlugin bundle so it survives plugin reinstalls.
 */

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export type BridgeConfig = {
	host: string;
	port: number;
	token?: string;
	/**
	 * Case-insensitive regexes matched against a Bash/PowerShell command; a match shows the
	 * "factory" state instead of plain "shell" (e.g. an Archon software-factory run).
	 */
	factoryPatterns: string[];
};

const DEFAULTS: BridgeConfig = { host: "127.0.0.1", port: 8765, factoryPatterns: ["\\barchon\\b"] };

export function configPath(): string {
	return join(homedir(), ".config", "streamdeck-code-companion", "bridge.json");
}

export function loadConfig(): BridgeConfig {
	try {
		const parsed = JSON.parse(readFileSync(configPath(), "utf8")) as Partial<BridgeConfig>;
		return {
			host: typeof parsed.host === "string" && parsed.host.length ? parsed.host : DEFAULTS.host,
			port: Number.isInteger(parsed.port) ? (parsed.port as number) : DEFAULTS.port,
			token: typeof parsed.token === "string" && parsed.token.length ? parsed.token : undefined,
			factoryPatterns: Array.isArray(parsed.factoryPatterns)
				? parsed.factoryPatterns.filter((p): p is string => typeof p === "string" && p.length > 0)
				: DEFAULTS.factoryPatterns
		};
	} catch {
		return { ...DEFAULTS };
	}
}
