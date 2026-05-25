// Rasterizes assets/icon-bot.svg into the menu icons Stream Deck shows for the
// plugin: the action-list icon (Session) and the category icon, each at 1x and 2x.
// Run with `npm run gen:icons`. Output is white-on-transparent PNG.

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { Resvg } from "@resvg/resvg-js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const svg = readFileSync(join(root, "assets", "icon-bot.svg"), "utf8");

const bundle = "io.dmetr.code-companion.sdPlugin/imgs";
const targets = [
	["actions/session/icon.png", 20], // action-list icon (menu)
	["actions/session/icon@2x.png", 40],
	["plugin/category-icon.png", 28], // category icon (submenu header)
	["plugin/category-icon@2x.png", 56]
];

for (const [rel, size] of targets) {
	const png = new Resvg(svg, { fitTo: { mode: "width", value: size } }).render().asPng();
	const out = join(root, bundle, rel);
	writeFileSync(out, png);
	console.log(`wrote ${rel} (${size}x${size})`);
}
