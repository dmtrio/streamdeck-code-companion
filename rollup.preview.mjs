import typescript from "@rollup/plugin-typescript";

// Bundles the pure SVG renderers to a global (IIFE) script the preview page loads
// with a plain <script> tag. IIFE (not ESM) so it works from a file:// URL without
// a local server — browsers block ES-module imports over file://.
export default {
	input: "src/render.ts",
	output: { file: "preview/render.js", format: "iife", name: "Render" },
	plugins: [
		typescript({
			compilerOptions: { noImplicitOverride: false, sourceMap: false, declaration: false, outDir: "preview" }
		})
	]
};
