# Pin Little Zen & Web Panel

A Sine mod that lets you pin any Little Zen window so it always stays visible and on top of any app!

## Features

**Always-on-Top Pin Button**
- Adds a pin button to any Little Zen window.
- Sets always-on-top for that window (instant, no reload — `WS_EX_TOPMOST` on Windows, `NSFloatingWindowLevel` on macOS) so Little Zen stays above all other apps.

**Multi-tab capabilities!**
- Run multiple websites in the same Little Zen window! Easily swap between them without needing to reload the page.
- Can be disabled in settings.

**Request Mobile Website (Little Zen only)**
- Adds a **Request Mobile Website** toggle under Settings in Little Zen's Site Data / Extensions menu.
- Switches that Little Zen tab to a mobile User-Agent + touch emulation, remembers it per panel tab, and cleanly resets back to desktop if you open the tab in a full Space.

**Little Zen windows can snap to edges now!**
- Little Zen windows can be dragged to snap to the side of the browser like a web panel.
- Adds a dedicated toolbar button to show/hide the web panel.
- The panel is a normal window: clicking back into Zen puts Zen in front of it. Use Little Zen's **Pin** button if you want it to stay above everything.
- Remembers your last URL, panel width, and left/right edge preference.
- Right-click the toolbar button to switch between **Dock on Left Edge** / **Dock on Right Edge**, **Snap Panel to Edge**, or **Close Panel**.
- Can be disabled in settings.

## Platform Support

- **Windows:** Supported (`user32.dll` + `gdi32.dll` + `dwmapi.dll` via `js-ctypes`).
- **macOS:** Supported (`AppKit` + `CoreGraphics` + `libobjc` via `js-ctypes`, Apple Silicon & Intel).
- **Linux:** Not yet implemented.

## Files

- `theme.json` — Sine mod manifest targeting `chrome://browser/content/browser.xhtml`.
- `preferences.json` — Sine mod settings definition.
- `chrome.css` — Styles `#little-zen-panel-button` (main toolbar), `#zen-little-window-pin-button` (Little Zen titlebar), the drag-to-snap dropzones, and hides the `Ctrl+O` shortcut badge when docked narrow (`max-width: 560px`) to leave more room for the URL.
- `switcher.xhtml` — Minimal borderless floating tab switcher pill window.
- `little-zen-pin.uc.js` — Implements the Little Zen pin toggle, edge-docked web panel controller, drag-to-snap, and floating tab switcher.

## Credits

- Drag-to-snap dropzone design and interaction adapted from [Zia](https://github.com/z1n-k/zia) by [z1n-k](https://github.com/z1n-k).

## Disclaimer

This is a hobby project — I can barely code, Gemini Neon carried this repo. If you find any bugs, please do let me know! If you want to use some of the code from this project (I genuinely don't know why, the code quality is probably atrocious), feel free to do so!
