import streamDeck from "@elgato/streamdeck";

import { ClaudeSession } from "./actions/session";
import { startBridge } from "./bridge";

streamDeck.logger.setLevel("debug");
streamDeck.logger.info("claude-companion boot: image-encoding=datauri build=" + new Date().toISOString());

streamDeck.actions.registerAction(new ClaudeSession());

// Connect first so the WebSocket is ready, then stand up the hook listener.
streamDeck
	.connect()
	.then(() => startBridge())
	.catch((err) => streamDeck.logger.error("failed to start", err));
