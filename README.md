# Little Zen Pin & Side Panel

Standalone Zen mod that turns **Little Zen** into an edge-docked, webpanel-style browser companion with an always-on-top toggle. Works independently with or without Zia loaded.

## Features

1. **Always-on-Top Pin Button & Dynamic Site-Colored Topbar in Little Zen**
   - Adds a pushpin button inside the left of Little Zen's URL bar (diagonal slash when unpinned, slanted solid pin when pinned).
   - Toggles native Always-on-Top in place (instant, no reload — `WS_EX_TOPMOST` on Windows, `NSFloatingWindowLevel` on macOS) so Little Zen stays above all other apps like Picture-in-Picture.
   - Dynamically samples the loaded webpage's top edge (Zia-style) to tint Little Zen's topbar, URL bar, space pill, and window buttons with matching hue-tinted light/mid/dark ink (toggleable via `extensions.little-zen-pin.site-color`).
2. **Floating Multi-Panel Tab Switcher Pill**
   - Displays a lightweight, hardware-accelerated floating vertical capsule right beside Little Zen (`8px` off its inner edge—right side when docked left, left side when docked right) showing favicons for every open web-panel tab plus a `+` button at the bottom to add new panel tabs.
   - Smoothly glides alongside Little Zen while dragging or resizing, follows its Z-order, Always-on-Top pin state, and minimize/restore state natively on Windows and macOS, updates the dynamic topbar color on tab switch, and remembers all open panel tabs and active selection across restarts.
3. **Edge-Docked Side Panel Toolbar Button**
   - Adds a customizable **Little Zen Panel** toolbar button to the main Zen toolbar.
   - Click to open a full-height Little Zen window docked at the edge of the content area beside Zen's sidebar, or — if it's already open — bring it back to the front (restoring it if minimized). The button is a plain launcher, not a toggle.
   - The panel is a normal window: clicking back into Zen puts Zen in front of it. Use Little Zen's **Pin** button if you want it to stay above everything.
   - Remembers your last URL, panel width, and left/right edge preference.
   - **Drag-to-Snap & Adoption:** Dragging *any* Little Zen window (whether opened from the toolbar button or Zen's own shortcut) over Zen shows Zia-style **Dock on left** / **Dock on right** dropzones. Dropping into either side attaches that Little Zen window to the browser, remembers the edge for future clicks, and lets the toolbar button bring it back to the foreground.
   - Right-click the toolbar button to switch between **Dock on Left Edge** / **Dock on Right Edge**, **Snap Panel to Edge**, or **Close Panel**.

## Platform Support

- **Windows:** Supported (`user32.dll` + `gdi32.dll` + `dwmapi.dll` via `js-ctypes`).
- **macOS:** Supported (`AppKit` + `CoreGraphics` + `libobjc` via `js-ctypes`, Apple Silicon & Intel).
- **Linux:** Not yet implemented (the script exits cleanly without modifying Linux windows).

## Preferences (Sine Mod Settings)

- **Enable edge snapping (webpanels)** (`extensions.little-zen-pin.enable-webpanels`, default `true`) — toggles the toolbar launcher button, edge docking, and drag-to-snap dropzones.
- **Enable tab switcher for Little Zen** (`extensions.little-zen-pin.enable-tab-switcher`, default `true`) — toggles the floating multi-tab switcher pill beside Little Zen.
- **Dynamic site-colored topbar in Little Zen** (`extensions.little-zen-pin.site-color`, default `true`) — toggles adaptive webpage-tinted topbar colors.

## Files

- `theme.json` — Sine mod manifest targeting `chrome://browser/content/browser.xhtml`.
- `preferences.json` — Sine mod settings definition.
- `chrome.css` — Styles `#little-zen-panel-button`, `#zen-little-window-pin-button`, the dynamic site-colored topbar, drag-to-snap dropzones, and narrow-width URL bar layout.
- `switcher.xhtml` — Minimal borderless floating tab switcher pill window.
- `little-zen-pin.uc.js` — Implements the Little Zen pin toggle, edge-docked side panel controller, drag-to-snap, site color sampler, and floating tab switcher.
