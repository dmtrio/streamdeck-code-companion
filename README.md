# Stream Deck Claude Companion

Turn a Stream Deck into an always-visible status surface for your Claude Code
sessions. Each key shows the live state of one named session:

| State | Key | Triggered by |
|-------|-----|--------------|
| **busy** | rotating blue spinner | `UserPromptSubmit` / `PreToolUse` / `PostToolUse` |
| **question** | amber `?` | `Notification` (permission / elicitation) |
| **idle / done** | green check | `Stop` (or an idle `Notification`) |

Updates are event-driven via Claude Code hooks — no polling, no TUI scraping.
Works identically for local sessions and remote sessions over SSH. The plugin
**only displays state**; answering prompts and focusing the terminal stay native
Stream Deck keystroke actions (see [Non-goals](#non-goals)).

> Design docs live in the Obsidian vault: `Projects/Stream Deck Claude Companion`
> (PRD / DES / REF / RFC 01 / LOG 01). This repo is the implementation of RFC 01.

## How it works

```
CLAUDE_BUTTON=frontend claude
   └─ hook fires ─> notify-streamdeck.sh  (reads $CLAUDE_BUTTON, forwards raw hook JSON)
        └─ POST 127.0.0.1:8765/event ─> Bridge (embedded in the plugin's Node process)
             └─ resolves the key whose name == "frontend" ─> setImage(state)
```

The bridge is **not** a separate process — it's an HTTP listener that boots
inside the plugin. One artifact. The session name rides in the `X-Claude-Button`
HTTP header because the raw hook payload does not carry environment variables.

## Requirements

- **Stream Deck app v7.1 or newer.** ⚠️ The plugin's Node backend requires it; on
  7.0.x it will not load. Update via the Stream Deck app (Preferences → check for
  updates) or re-download from Elgato before testing on hardware.
- **Node.js v24+** (for building; the Stream Deck app manages the plugin's own Node runtime).
- `@elgato/cli` for build/link/validate: `npm install -g @elgato/cli`.

## Build & install

```bash
npm install
npm run build           # rollup -> io.dmetr.claude-companion.sdPlugin/bin/plugin.js
npm run validate        # streamdeck validate
npm run link            # registers the plugin with the Stream Deck app
```

During development, `npm run watch` rebuilds on change and restarts the plugin.

## Configure your keys

1. In the Stream Deck app, find **Claude Companion → Claude Session** and drag it
   onto a key. Repeat for each session you want to track (up to 6 on a Mini).
2. Select the key and, in the Property Inspector, set **Session name** — e.g.
   `frontend`, `remote-api`. This is the name the key watches.
3. A configured-but-idle key shows a neutral dot with its label; an unconfigured
   key shows a dashed "set name" placeholder.

## Launch Claude bound to a key

Tag the session with the matching name:

```bash
CLAUDE_BUTTON=frontend claude
```

If `CLAUDE_BUTTON` is unset, the bridge falls back to the **basename of the
session's working directory**. So running `claude` inside `~/proj/frontend`
lights the key named `frontend` too.

Ergonomic upgrade: set `CLAUDE_BUTTON` automatically per project with `direnv`
(`.envrc`: `export CLAUDE_BUTTON=frontend`) or a shell alias, so you never have
to remember it.

## Press to focus

Pressing a key brings the session's app forward (focus-first — answering blind is
useless), and **it figures out the app on its own — no configuration.**

How: a hook runs as a descendant of the Claude process, which lives inside your
terminal/editor. The notifier walks the process tree up to the first GUI `.app`
bundle (e.g. `claude → zsh → …Code Helper.app` → **Visual Studio Code**) and sends
that app name to the bridge, which remembers it per session. On press, the plugin
runs `open -a "<app>"` (no accessibility/automation permission needed). This works
for any GUI terminal/editor — VS Code, Terminal, iTerm, Ghostty, WezTerm, kitty,
Warp, etc.

Optional **Focus on press** field in the Property Inspector — leave it blank for
auto-detect; set it only to override the app, or for cases auto-detect can't cover:

- **tmux / screen** reparent the process, breaking the chain → set the field manually.
- **Remote SSH sessions** detect the *remote* terminal, which this Mac can't focus,
  so the bridge ignores host info from other machines → set the field to your local
  SSH client app (e.g. the terminal you SSH from).

Limitation either way: it focuses the app's frontmost window, not a specific tab/split.

## Hooks (already installed)

The notifier and hook wiring are installed on this machine:

- Script: `~/.claude/hooks/notify-streamdeck.sh` (source: [`hooks/notify-streamdeck.sh`](hooks/notify-streamdeck.sh))
- Wired into `~/.claude/settings.json` for `UserPromptSubmit`, `PreToolUse`,
  `PostToolUse`, `Notification`, and `Stop`, all pointing at the script.

`UserPromptSubmit` is what makes a key flip to **busy the instant you submit** —
without it, busy only fires once Claude runs a tool, so turns that think/write
first (or use no tools) look laggy or never light up. Note: Claude Code may need
a restart (or a pass through `/hooks`) to pick up newly added hook events.

The notifier is fire-and-forget (1s connect / 2s max timeout, output discarded,
always exits 0), so a stopped or unreachable bridge never blocks Claude Code.

To install on another machine, copy the script into `~/.claude/hooks/`, `chmod
+x` it, and add the same four hook entries to that machine's `~/.claude/settings.json`.

## Remote sessions (SSH)

The bridge listens on one local port (`127.0.0.1:8765` by default). Remote Claude
Code reaches it by pointing the notifier at a tunnel. Two options:

### Option A — SSH reverse tunnel (per-connection, zero standing infra)

Forward the port back to the Mac when you connect:

```bash
ssh -R 8765:localhost:8765 your-remote-host
# or persist it in ~/.ssh/config:
#   Host your-remote-host
#       RemoteForward 8765 localhost:8765
```

On the remote, the default `STREAMDECK_BRIDGE_URL` (`http://127.0.0.1:8765/event`)
now tunnels straight back to the Mac. Loopback binding is enough — no config
change needed. Tied to the SSH session.

### Option B — WireGuard / Pangolin (persistent, survives reconnects)

The remote POSTs to the Mac's tunnel IP, so the bridge must listen on that
interface. Create `~/.config/streamdeck-claude/bridge.json` on the Mac:

```json
{ "host": "0.0.0.0", "port": 8765, "token": "pick-a-long-random-secret" }
```

Then on the remote, point the notifier at the Mac and pass the token:

```bash
export STREAMDECK_BRIDGE_URL="http://<mac-wireguard-ip>:8765/event"
export STREAMDECK_BRIDGE_TOKEN="pick-a-long-random-secret"
```

(Set these in the remote shell profile or `.envrc` alongside `CLAUDE_BUTTON`.)

> **Bind beyond loopback only with a token.** With `host: "0.0.0.0"` the port is
> reachable by anything that can route to it; the optional `X-Bridge-Token` check
> keeps strangers from flickering your keys. Restart the Stream Deck plugin after
> editing `bridge.json` (`streamdeck restart io.dmetr.claude-companion`).

## Configuration reference

`~/.config/streamdeck-claude/bridge.json` (all optional; shown with defaults):

| Key | Default | Notes |
|-----|---------|-------|
| `host` | `127.0.0.1` | set to `0.0.0.0` / tunnel IP for WireGuard |
| `port` | `8765` | bridge listen port |
| `token` | _(none)_ | require `X-Bridge-Token`; strongly advised when not on loopback |

Notifier environment variables (read by `notify-streamdeck.sh`):

| Var | Purpose |
|-----|---------|
| `CLAUDE_BUTTON` | session name → `X-Claude-Button` (fallback: cwd basename) |
| `STREAMDECK_BRIDGE_URL` | bridge endpoint (default `http://127.0.0.1:8765/event`) |
| `STREAMDECK_BRIDGE_TOKEN` | shared secret → `X-Bridge-Token` |

## Verify it works

1. Place two keys named `a` and `b`.
2. `CLAUDE_BUTTON=a claude` in one dir, `CLAUDE_BUTTON=b claude` in another.
3. Trigger a tool in `a` → key `a` animates busy; `b` is unchanged.
4. Drive `a` to a permission prompt → key `a` shows `?`; answer it → busy → idle on stop.
5. Repeat over SSH with a reverse tunnel → identical behavior.

Quick smoke test of the bridge without Claude:

```bash
curl -s localhost:8765/health
curl -s -X POST localhost:8765/event -H 'X-Claude-Button: a' \
  -H 'Content-Type: application/json' -d '{"hook_event_name":"PreToolUse"}'
```

## Troubleshooting

- **Keys don't react:** confirm the plugin is running (`streamdeck list`), the SD
  app is ≥ 7.1, and the key's name matches `CLAUDE_BUTTON` exactly.
- **Plugin logs:** `io.dmetr.claude-companion.sdPlugin/logs/` (the plugin logs at
  `debug`; raw `Notification` payloads are logged at `info` to confirm subtypes).
- **Nothing on remote:** test the tunnel — `curl localhost:8765/health` from the
  remote should return the Mac's bridge health.

## Designing key animations

Stream Deck can't play GIFs, so animation = the plugin pushing one image per tick.
An animation is therefore just a function `frame(i) → svg` plus a frame count and
a frame rate. The pieces:

- **`src/render.ts`** — the renderers. Static states are one-shot functions
  (`idleSvg`, `questionSvg`, `neutralSvg`, `unconfiguredSvg`); **`busyFrame(label, i)`**
  is the animated one (12-tick ring rotated 30° per frame). `BUSY_FRAME_COUNT` is
  the loop length.
- **`src/keys.ts`** — `FRAME_MS` sets the deck frame rate (default 120 ms ≈ 8 fps;
  raise it if the WebSocket feels chatty). `startBusy()` is the timer that pushes
  busy frames; copy its shape to animate another state.

Iterate without touching the deck:

```bash
npm run preview      # bundles render.ts -> opens preview/index.html
```

The preview page renders any state at real 72px and 144px sizes with a live FPS
slider, animating `busyFrame` exactly as the deck would. Edit `render.ts`, re-run
`npm run preview`, refresh.

**To change the busy spinner:** rewrite `busyFrame(label, i)` to draw frame `i`
(keep it seamless: frame `BUSY_FRAME_COUNT` should look like frame 0). Anything
SVG can draw — progress rings, bouncing dots, pulses, a sweeping arc.

**To animate a currently-static state** (e.g. a pulsing `question`): turn its
renderer into a `fooFrame(label, i)` function and drive it from a per-name timer
like `startBusy` does, started when `setState` enters that state and cleared when
it leaves.

**Designed (non-parametric) art:** export a numbered PNG/SVG frame sequence from
Figma/After Effects/Rive/etc., drop it in the plugin bundle, and load+cycle the
files instead of generating SVG. Heavier and raster, but anything you can draw.

## Non-goals (MVP)

- The plugin does **not** type answers — use native Stream Deck Hotkey/Text
  actions to send number answers to the focused window.
- Pressing a key **does** focus the session's app (see [Press to focus](#press-to-focus)),
  but it focuses the app/frontmost window, not the exact terminal tab.
- No TUI scraping for real option labels (hooks don't expose menu text).
- No cross-machine session discovery beyond name matching.

## Layout

```
io.dmetr.claude-companion.sdPlugin/   plugin bundle (manifest, built bin, imgs, PI)
src/
  plugin.ts        entry: register action, connect, start bridge
  actions/session.ts   the "Claude Session" key action
  keys.ts          name -> key registry; paints state; drives the spinner
  bridge.ts        embedded HTTP listener + event classification/routing
  render.ts        SVG renderers for each state
  config.ts        loads ~/.config/streamdeck-claude/bridge.json
hooks/notify-streamdeck.sh   the hook notifier (also installed to ~/.claude/hooks)
```
