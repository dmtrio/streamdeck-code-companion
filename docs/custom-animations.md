# Custom animations

Code Companion ships with built-in animations for each key state, but you can add
your own — a key state is just a looping sequence of full-key frames, so you can
draw **anything** (not only the robot). A custom animation can be selected for any
state: Disconnected, Idle, Busy, Attention, Error, or Sleep.

## Where animations live

Drop a folder into:

```
~/.config/streamdeck-code-companion/animations/<your-animation>/
```

This lives outside the plugin bundle, so your animations survive plugin updates and
reinstalls. Each folder is one animation:

```
~/.config/streamdeck-code-companion/animations/neon-pulse/
├── animation.json        # metadata (see below)
├── 000.svg               # frames, played in sorted filename order, then looped
├── 001.svg
├── 002.svg
└── …
```

### `animation.json`

```json
{
  "label": "Neon Pulse",
  "fps": 12
}
```

| Field   | Meaning                                                                 |
| ------- | ---------------------------------------------------------------------- |
| `label` | Name shown in the Property Inspector dropdown. Defaults to the folder name. |
| `fps`   | Frames per second (1–30). Defaults to `12`.                            |

### Frames

- **Canvas: 144 × 144** (the @2x key resolution). The deck scales it down cleanly
  to 72 × 72 on a Stream Deck Mini, so keep important content large and centered.
- **Full-key takeover:** your frame *is* the whole key — background included. There
  is no robot chassis or label drawn underneath unless you draw it yourself.
- **Format:** `.svg` (recommended — text, scales perfectly, supports the label
  token below) or `.png`.
- **Naming:** any names that sort into the right order, e.g. `000.svg`, `001.svg`,
  … The sequence loops.
- **Frame rate:** the deck repaints at ~17 fps, so author at **≤ 15 fps** for smooth
  playback. A single frame = a static image (perfectly fine for, say, Disconnected).
- **Session label (SVG only):** include the token `{{label}}` anywhere in an SVG
  frame and it is replaced at runtime with the watched session name (e.g. `frontend`).
  Omit it if you don't want a label.

## Making it appear in Stream Deck

1. Add your folder under the path above.
2. In the Stream Deck app, select the Code Companion key and open its settings.
3. The animation appears under **Custom** in every state's dropdown. (The list is
   read when the settings panel opens; reopen it if you added the folder while it
   was already open.)
4. Pick it for the state you want, and you're done.

---

## Prompt for generating an animation with an LLM

Copy the block below into your LLM of choice. Fill in the two bracketed lines, then
save each file it produces into a new folder under
`~/.config/streamdeck-code-companion/animations/`.

```
You are creating a looping animation for an Elgato Stream Deck key. The animation
is a sequence of SVG frames that the device plays in order and loops.

Hard requirements for every frame:
- Each frame is a complete, standalone SVG document.
- viewBox="0 0 144 144", width="144" height="144" (this is the full key; it scales
  down to 72x72 on a Mini, so keep content large and centered).
- The frame fills the whole key — draw your own background (a dark background such
  as #0b1220 reads well, but it's your call).
- Self-contained: no external images, fonts, or scripts. Inline everything. Use
  generic font families (e.g. -apple-system, Helvetica, Arial, monospace).
- Optional: anywhere you want the watched session's name to appear, put the literal
  token {{label}} in the text — the plugin substitutes it at runtime. Keep labels
  short; they render small on the key.

Design brief:
- Theme / concept: [DESCRIBE WHAT YOU WANT — e.g. "a pulsing neon heart", "a
  spinning loading ring in cyan", "rain of falling stars"]
- Which key state this is for: [e.g. Busy / Idle / Error / Disconnected / Sleep]

Output:
- Produce 12 frames named 000.svg through 011.svg that loop seamlessly (frame 011
  should flow back into frame 000).
- Also produce an animation.json:
  { "label": "<short name>", "fps": 12 }
- Give me each file's full contents in its own clearly labeled code block.
```
