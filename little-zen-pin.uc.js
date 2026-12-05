// Standalone Zen mod:
// 1. Adds an Always-on-Top Pin button to Little Zen windows.
// 2. Adds a customizable toolbar button in regular Zen windows that opens,
//    hides/shows, and docks a webpanel-style Little Zen window along the browser edge.
// Works independently with or without Zia loaded.

(() => {
  if (window.__littleZenPinLoaded) {
    return;
  }
  window.__littleZenPinLoaded = true;

  const { AppConstants } = ChromeUtils.importESModule(
    "resource://gre/modules/AppConstants.sys.mjs"
  );
  const isWin = AppConstants.platform === "win";
  const isMac = AppConstants.platform === "macosx";
  if (!isWin && !isMac) {
    return;
  }

  const { ctypes } = ChromeUtils.importESModule(
    "resource://gre/modules/ctypes.sys.mjs"
  );
  const CUI =
    globalThis.CustomizableUI ||
    window.CustomizableUI ||
    ChromeUtils.importESModule(
      "moz-src:///browser/components/customizableui/CustomizableUI.sys.mjs"
    ).CustomizableUI;

  const PIN_BUTTON_ID = "zen-little-window-pin-button";
  const PANEL_WIDGET_ID = "little-zen-panel-button";
  const PANEL_CONTEXT_ID = "little-zen-panel-context";
  const ZEN_SIDEBAR_TOP_AREA = "zen-sidebar-top-buttons";
  const SINGLE_TOOLBAR_PREF = "zen.view.use-single-toolbar";

  const PREF_LAST_URL = "extensions.little-zen-pin.last-url";
  const PREF_PANEL_TABS = "extensions.little-zen-pin.panel-tabs";
  const PREF_ACTIVE_TAB = "extensions.little-zen-pin.active-tab";
  const PREF_PANEL_WIDTH = "extensions.little-zen-pin.panel-width";
  const PREF_DOCK_EDGE = "extensions.little-zen-pin.dock-edge";
  const PREF_WIDGET_PLACED = "extensions.little-zen-pin.widget-placed";
  const PREF_SITE_COLOR = "extensions.little-zen-pin.site-color";
  const PREF_ENABLE_WEBPANELS = "extensions.little-zen-pin.enable-webpanels";
  const PREF_ENABLE_TAB_SWITCHER =
    "extensions.little-zen-pin.enable-tab-switcher";
  const SWITCHER_CHROME_URI =
    "chrome://sine/content/little-zen-pin/switcher.xhtml";

  const isWebpanelsEnabled = () =>
    Services.prefs.getBoolPref(PREF_ENABLE_WEBPANELS, true);
  const isTabSwitcherEnabled = () =>
    Services.prefs.getBoolPref(PREF_ENABLE_TAB_SWITCHER, true);

  const DEFAULT_PANEL_WIDTH = 420;
  const MIN_PANEL_WIDTH = 320;
  const MAX_PANEL_WIDTH = 900;
  const PANEL_EDGE_PADDING = 4;

  const HTML_NS = "http://www.w3.org/1999/xhtml";
  const MAGNET_SHARE = 0.32;
  const MAGNET_PULL_X = 0.55;
  const MAGNET_PULL_Y = 0.35;
  const ZONE_EDGE = 44;
  const ZONE_ACTIVE_W = 350;
  const ZONE_ACTIVE_H = 580;

  const GWL_STYLE = -16;
  const GWL_EXSTYLE = -20;
  const GWLP_HWNDPARENT = -8;
  const WS_EX_TOPMOST = 0x00000008;
  const WS_EX_TOOLWINDOW = 0x00000080;
  const WS_EX_APPWINDOW = 0x00040000;
  const WS_EX_NOACTIVATE = 0x08000000;
  const SWP_NOSIZE = 0x0001;
  const SWP_NOMOVE = 0x0002;
  const SWP_NOZORDER = 0x0004;
  const SWP_NOACTIVATE = 0x0010;
  const SWP_FRAMECHANGED = 0x0020;
  const SWP_FLAGS = SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE;
  const SW_HIDE = 0;
  const SW_SHOWNOACTIVATE = 4;
  const DWMWA_EXTENDED_FRAME_BOUNDS = 9;
  const DWMWA_WINDOW_CORNER_PREFERENCE = 33;
  const DWMWA_BORDER_COLOR = 34;
  const DWMWA_SYSTEMBACKDROP_TYPE = 38;
  const DWMWCP_DONOTROUND = 1;
  const DWMWA_COLOR_NONE = 0xfffffffe;
  const DWMSBT_NONE = 1;
  const GUI_INMOVESIZE = 0x00000002;
  const VK_LBUTTON = 0x01;
  const GW_HWNDNEXT = 2;

  const is64Bit = ctypes.uintptr_t.size === 8;
  const HWND_TOPMOST = ctypes.uintptr_t(
    is64Bit ? "0xffffffffffffffff" : "0xffffffff"
  );
  const HWND_NOTOPMOST = ctypes.uintptr_t(
    is64Bit ? "0xfffffffffffffffe" : "0xfffffffe"
  );
  const HWND_NULL = ctypes.uintptr_t(0);

  // macOS AppKit / CoreGraphics constants
  const NS_NORMAL_WINDOW_LEVEL = 0;
  const NS_FLOATING_WINDOW_LEVEL = 3;
  const NS_WINDOW_ABOVE = 1;
  const NS_WINDOW_STYLE_MASK_BORDERLESS = 0;
  const NS_WINDOW_COLLECTION_BEHAVIOR_MOVE_TO_ACTIVE_SPACE = 1 << 1;
  const NS_WINDOW_COLLECTION_BEHAVIOR_TRANSIENT = 1 << 3;
  const NS_WINDOW_COLLECTION_BEHAVIOR_IGNORES_CYCLE = 1 << 6;
  const CG_EVENT_SOURCE_COMBINED_SESSION_STATE = 0;
  const CG_MOUSE_BUTTON_LEFT = 0;

  const isLittleZenWindow = (win = window) =>
    win.document?.documentElement?.hasAttribute("zen-little-window") ||
    !!win._zenStartupLittleWindow;

  function getPlatformScale(win = window) {
    const dpr = win.devicePixelRatio || 1;
    if (win.desktopToDeviceScale) {
      return dpr / win.desktopToDeviceScale;
    }
    return isMac ? 1 : dpr;
  }

  // Lazy per-window Win32 helper so handles always stay tied to this window's lifetime.
  let win32 = null;
  let macos = null;

  function ensureWin32() {
    if (win32) {
      return win32;
    }
    try {
      const RECT = new ctypes.StructType("RECT", [
        { left: ctypes.int32_t },
        { top: ctypes.int32_t },
        { right: ctypes.int32_t },
        { bottom: ctypes.int32_t },
      ]);
      const POINT = new ctypes.StructType("POINT", [
        { x: ctypes.int32_t },
        { y: ctypes.int32_t },
      ]);
      const MARGINS = new ctypes.StructType("MARGINS", [
        { cxLeftWidth: ctypes.int },
        { cxRightWidth: ctypes.int },
        { cyTopHeight: ctypes.int },
        { cyBottomHeight: ctypes.int },
      ]);
      const GUITHREADINFO = new ctypes.StructType("GUITHREADINFO", [
        { cbSize: ctypes.uint32_t },
        { flags: ctypes.uint32_t },
        { hwndActive: ctypes.uintptr_t },
        { hwndFocus: ctypes.uintptr_t },
        { hwndCapture: ctypes.uintptr_t },
        { hwndMenuOwner: ctypes.uintptr_t },
        { hwndMoveSize: ctypes.uintptr_t },
        { hwndCaret: ctypes.uintptr_t },
        { rcCaret: RECT },
      ]);

      const user32 = ctypes.open("user32.dll");
      const gdi32 = ctypes.open("gdi32.dll");
      const dwmapi = ctypes.open("dwmapi.dll");

      const SetWindowPos = user32.declare(
        "SetWindowPos",
        ctypes.winapi_abi,
        ctypes.bool,
        ctypes.uintptr_t,
        ctypes.uintptr_t,
        ctypes.int,
        ctypes.int,
        ctypes.int,
        ctypes.int,
        ctypes.uint32_t
      );
      const GetWindowLongW = user32.declare(
        "GetWindowLongW",
        ctypes.winapi_abi,
        ctypes.int32_t,
        ctypes.uintptr_t,
        ctypes.int
      );
      const GetWindowLongPtrW = user32.declare(
        is64Bit ? "GetWindowLongPtrW" : "GetWindowLongW",
        ctypes.winapi_abi,
        ctypes.intptr_t,
        ctypes.uintptr_t,
        ctypes.int
      );
      const SetWindowLongPtrW = user32.declare(
        is64Bit ? "SetWindowLongPtrW" : "SetWindowLongW",
        ctypes.winapi_abi,
        ctypes.intptr_t,
        ctypes.uintptr_t,
        ctypes.int,
        ctypes.intptr_t
      );
      const ShowWindow = user32.declare(
        "ShowWindow",
        ctypes.winapi_abi,
        ctypes.bool,
        ctypes.uintptr_t,
        ctypes.int
      );
      const IsWindowVisible = user32.declare(
        "IsWindowVisible",
        ctypes.winapi_abi,
        ctypes.bool,
        ctypes.uintptr_t
      );
      const GetWindowRect = user32.declare(
        "GetWindowRect",
        ctypes.winapi_abi,
        ctypes.bool,
        ctypes.uintptr_t,
        RECT.ptr
      );
      const GetWindowThreadProcessId = user32.declare(
        "GetWindowThreadProcessId",
        ctypes.winapi_abi,
        ctypes.uint32_t,
        ctypes.uintptr_t,
        ctypes.uint32_t.ptr
      );
      const GetGUIThreadInfo = user32.declare(
        "GetGUIThreadInfo",
        ctypes.winapi_abi,
        ctypes.bool,
        ctypes.uint32_t,
        GUITHREADINFO.ptr
      );
      const GetCursorPos = user32.declare(
        "GetCursorPos",
        ctypes.winapi_abi,
        ctypes.bool,
        POINT.ptr
      );
      const GetAsyncKeyState = user32.declare(
        "GetAsyncKeyState",
        ctypes.winapi_abi,
        ctypes.int16_t,
        ctypes.int
      );
      const GetTopWindow = user32.declare(
        "GetTopWindow",
        ctypes.winapi_abi,
        ctypes.uintptr_t,
        ctypes.uintptr_t
      );
      const GetWindow = user32.declare(
        "GetWindow",
        ctypes.winapi_abi,
        ctypes.uintptr_t,
        ctypes.uintptr_t,
        ctypes.uint32_t
      );
      const SetWindowRgn = user32.declare(
        "SetWindowRgn",
        ctypes.winapi_abi,
        ctypes.int,
        ctypes.uintptr_t,
        ctypes.uintptr_t,
        ctypes.bool
      );
      const CreateRoundRectRgn = gdi32.declare(
        "CreateRoundRectRgn",
        ctypes.winapi_abi,
        ctypes.uintptr_t,
        ctypes.int,
        ctypes.int,
        ctypes.int,
        ctypes.int,
        ctypes.int,
        ctypes.int
      );
      const DwmGetWindowAttribute = dwmapi.declare(
        "DwmGetWindowAttribute",
        ctypes.winapi_abi,
        ctypes.int32_t,
        ctypes.uintptr_t,
        ctypes.uint32_t,
        RECT.ptr,
        ctypes.uint32_t
      );
      const DwmSetWindowAttribute = dwmapi.declare(
        "DwmSetWindowAttribute",
        ctypes.winapi_abi,
        ctypes.int32_t,
        ctypes.uintptr_t,
        ctypes.uint32_t,
        ctypes.voidptr_t,
        ctypes.uint32_t
      );
      const DwmExtendFrameIntoClientArea = dwmapi.declare(
        "DwmExtendFrameIntoClientArea",
        ctypes.winapi_abi,
        ctypes.int32_t,
        ctypes.uintptr_t,
        MARGINS.ptr
      );

      win32 = {
        RECT,
        POINT,
        MARGINS,
        GUITHREADINFO,
        scratchRect: new RECT(),
        SetWindowPos,
        GetWindowLongW,
        GetWindowLongPtrW,
        SetWindowLongPtrW,
        ShowWindow,
        IsWindowVisible,
        GetWindowRect,
        GetWindowThreadProcessId,
        GetGUIThreadInfo,
        GetCursorPos,
        GetAsyncKeyState,
        GetTopWindow,
        GetWindow,
        SetWindowRgn,
        CreateRoundRectRgn,
        DwmGetWindowAttribute,
        DwmSetWindowAttribute,
        DwmExtendFrameIntoClientArea,
      };

      window.addEventListener(
        "unload",
        () => {
          try {
            user32.close();
          } catch {
            // Ignore teardown errors.
          }
          try {
            gdi32.close();
          } catch {
            // Ignore teardown errors.
          }
          try {
            dwmapi.close();
          } catch {
            // Ignore teardown errors.
          }
          win32 = null;
        },
        { once: true }
      );
      return win32;
    } catch (err) {
      console.error("little-zen-pin: failed to initialize Win32 ctypes", err);
      return null;
    }
  }

  function ensureMacOS() {
    if (macos) {
      return macos;
    }
    try {
      const objc = ctypes.open("/usr/lib/libobjc.A.dylib");
      const appkit = ctypes.open(
        "/System/Library/Frameworks/AppKit.framework/AppKit"
      );
      const cg = ctypes.open(
        "/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics"
      );

      const id = ctypes.voidptr_t;
      const SEL = ctypes.voidptr_t;
      const Class = ctypes.voidptr_t;
      const CGFloat = ctypes.double;
      const NSInteger = ctypes.int64_t;
      const NSUInteger = ctypes.uint64_t;

      const CGPoint = new ctypes.StructType("CGPoint", [
        { x: CGFloat },
        { y: CGFloat },
      ]);
      const CGSize = new ctypes.StructType("CGSize", [
        { width: CGFloat },
        { height: CGFloat },
      ]);
      const CGRect = new ctypes.StructType("CGRect", [
        { origin: CGPoint },
        { size: CGSize },
      ]);

      const isArm64 = /aarch64|arm64/i.test(Services.appinfo?.XPCOMABI || "");

      const objc_getClass = objc.declare(
        "objc_getClass",
        ctypes.default_abi,
        Class,
        ctypes.char.ptr
      );
      const sel_registerName = objc.declare(
        "sel_registerName",
        ctypes.default_abi,
        SEL,
        ctypes.char.ptr
      );

      const msgSend_id = objc.declare(
        "objc_msgSend",
        ctypes.default_abi,
        id,
        id,
        SEL
      );
      const msgSend_id_u64 = objc.declare(
        "objc_msgSend",
        ctypes.default_abi,
        id,
        id,
        SEL,
        NSUInteger
      );
      const msgSend_bool = objc.declare(
        "objc_msgSend",
        ctypes.default_abi,
        ctypes.bool,
        id,
        SEL
      );
      const msgSend_bool_id = objc.declare(
        "objc_msgSend",
        ctypes.default_abi,
        ctypes.bool,
        id,
        SEL,
        id
      );
      const msgSend_i64 = objc.declare(
        "objc_msgSend",
        ctypes.default_abi,
        NSInteger,
        id,
        SEL
      );
      const msgSend_u64 = objc.declare(
        "objc_msgSend",
        ctypes.default_abi,
        NSUInteger,
        id,
        SEL
      );
      const msgSend_point = objc.declare(
        "objc_msgSend",
        ctypes.default_abi,
        CGPoint,
        id,
        SEL
      );
      const msgSend_void_bool = objc.declare(
        "objc_msgSend",
        ctypes.default_abi,
        ctypes.void_t,
        id,
        SEL,
        ctypes.bool
      );
      const msgSend_void_id = objc.declare(
        "objc_msgSend",
        ctypes.default_abi,
        ctypes.void_t,
        id,
        SEL,
        id
      );
      const msgSend_void_i64 = objc.declare(
        "objc_msgSend",
        ctypes.default_abi,
        ctypes.void_t,
        id,
        SEL,
        NSInteger
      );
      const msgSend_void_u64 = objc.declare(
        "objc_msgSend",
        ctypes.default_abi,
        ctypes.void_t,
        id,
        SEL,
        NSUInteger
      );
      const msgSend_void_id_i64 = objc.declare(
        "objc_msgSend",
        ctypes.default_abi,
        ctypes.void_t,
        id,
        SEL,
        id,
        NSInteger
      );
      const msgSend_void_i64_i64 = objc.declare(
        "objc_msgSend",
        ctypes.default_abi,
        ctypes.void_t,
        id,
        SEL,
        NSInteger,
        NSInteger
      );
      const msgSend_void_rect_bool_bool = objc.declare(
        "objc_msgSend",
        ctypes.default_abi,
        ctypes.void_t,
        id,
        SEL,
        CGRect,
        ctypes.bool,
        ctypes.bool
      );

      let getRectFromObj;
      if (isArm64) {
        const msgSend_rect = objc.declare(
          "objc_msgSend",
          ctypes.default_abi,
          CGRect,
          id,
          SEL
        );
        getRectFromObj = (obj, sel) => msgSend_rect(obj, sel);
      } else {
        const msgSend_stret_rect = objc.declare(
          "objc_msgSend_stret",
          ctypes.default_abi,
          ctypes.void_t,
          CGRect.ptr,
          id,
          SEL
        );
        const scratchRect = new CGRect();
        getRectFromObj = (obj, sel) => {
          msgSend_stret_rect(scratchRect.address(), obj, sel);
          return scratchRect;
        };
      }

      const CGMainDisplayID = cg.declare(
        "CGMainDisplayID",
        ctypes.default_abi,
        ctypes.uint32_t
      );
      const CGDisplayBounds = cg.declare(
        "CGDisplayBounds",
        ctypes.default_abi,
        CGRect,
        ctypes.uint32_t
      );
      const CGEventSourceButtonState = cg.declare(
        "CGEventSourceButtonState",
        ctypes.default_abi,
        ctypes.bool,
        ctypes.int32_t,
        ctypes.uint32_t
      );

      const cls = {
        NSView: objc_getClass("NSView"),
        NSWindow: objc_getClass("NSWindow"),
        NSScreen: objc_getClass("NSScreen"),
        NSEvent: objc_getClass("NSEvent"),
        NSColor: objc_getClass("NSColor"),
        NSApplication: objc_getClass("NSApplication"),
      };

      const sel = {
        isKindOfClass: sel_registerName("isKindOfClass:"),
        window: sel_registerName("window"),
        frame: sel_registerName("frame"),
        setFrameDisplayAnimate: sel_registerName("setFrame:display:animate:"),
        level: sel_registerName("level"),
        setLevel: sel_registerName("setLevel:"),
        isVisible: sel_registerName("isVisible"),
        isMiniaturized: sel_registerName("isMiniaturized"),
        inLiveResize: sel_registerName("inLiveResize"),
        isKeyWindow: sel_registerName("isKeyWindow"),
        setStyleMask: sel_registerName("setStyleMask:"),
        setOpaque: sel_registerName("setOpaque:"),
        setBackgroundColor: sel_registerName("setBackgroundColor:"),
        setHasShadow: sel_registerName("setHasShadow:"),
        setExcludedFromWindowsMenu: sel_registerName(
          "setExcludedFromWindowsMenu:"
        ),
        setCollectionBehavior: sel_registerName("setCollectionBehavior:"),
        setIgnoresMouseEvents: sel_registerName("setIgnoresMouseEvents:"),
        clearColor: sel_registerName("clearColor"),
        addChildWindowOrdered: sel_registerName("addChildWindow:ordered:"),
        removeChildWindow: sel_registerName("removeChildWindow:"),
        parentWindow: sel_registerName("parentWindow"),
        windowNumber: sel_registerName("windowNumber"),
        orderWindowRelativeTo: sel_registerName("orderWindow:relativeTo:"),
        orderOut: sel_registerName("orderOut:"),
        makeKeyAndOrderFront: sel_registerName("makeKeyAndOrderFront:"),
        deminiaturize: sel_registerName("deminiaturize:"),
        screens: sel_registerName("screens"),
        count: sel_registerName("count"),
        objectAtIndex: sel_registerName("objectAtIndex:"),
        mouseLocation: sel_registerName("mouseLocation"),
        pressedMouseButtons: sel_registerName("pressedMouseButtons"),
        sharedApplication: sel_registerName("sharedApplication"),
        orderedWindows: sel_registerName("orderedWindows"),
      };

      const nil = ctypes.voidptr_t(0);

      function getPrimaryDisplayHeight() {
        const bounds = CGDisplayBounds(CGMainDisplayID());
        const h = Number(bounds.size.height);
        if (h > 0) {
          return h;
        }
        const screens = msgSend_id(cls.NSScreen, sel.screens);
        if (!screens.isNull() && Number(msgSend_u64(screens, sel.count)) > 0) {
          const primary = msgSend_id_u64(screens, sel.objectAtIndex, 0);
          if (!primary.isNull()) {
            const f = getRectFromObj(primary, sel.frame);
            if (Number(f.size.height) > 0) {
              return Number(f.size.height);
            }
          }
        }
        return window.screen?.height || 1080;
      }

      macos = {
        CGPoint,
        CGSize,
        CGRect,
        nil,
        cls,
        sel,
        msgSend_id,
        msgSend_id_u64,
        msgSend_bool,
        msgSend_bool_id,
        msgSend_i64,
        msgSend_u64,
        msgSend_point,
        msgSend_void_bool,
        msgSend_void_id,
        msgSend_void_i64,
        msgSend_void_u64,
        msgSend_void_id_i64,
        msgSend_void_i64_i64,
        msgSend_void_rect_bool_bool,
        getRectFromObj,
        getPrimaryDisplayHeight,
        CGEventSourceButtonState,
      };

      window.addEventListener(
        "unload",
        () => {
          try {
            cg.close();
          } catch {
            // Ignore teardown errors.
          }
          try {
            appkit.close();
          } catch {
            // Ignore teardown errors.
          }
          try {
            objc.close();
          } catch {
            // Ignore teardown errors.
          }
          macos = null;
        },
        { once: true }
      );
      return macos;
    } catch (err) {
      console.error("little-zen-pin: failed to initialize macOS ctypes", err);
      return null;
    }
  }

  function getNativeHwnd(win = window) {
    try {
      const baseWindow = win.docShell?.treeOwner?.QueryInterface(
        Ci.nsIBaseWindow
      );
      const handle = baseWindow?.nativeHandle;
      if (!handle) {
        return null;
      }
      if (isWin) {
        return ctypes.uintptr_t(handle);
      }
      if (isMac) {
        const api = ensureMacOS();
        if (!api) {
          return null;
        }
        const rawPtr = ctypes.cast(ctypes.uintptr_t(handle), ctypes.voidptr_t);
        if (rawPtr.isNull()) {
          return null;
        }
        const nsWin = api.msgSend_bool_id(
          rawPtr,
          api.sel.isKindOfClass,
          api.cls.NSView
        )
          ? api.msgSend_id(rawPtr, api.sel.window)
          : rawPtr;
        return nsWin && !nsWin.isNull() ? nsWin : null;
      }
      return null;
    } catch {
      return null;
    }
  }

  function getRawWindowRect(hwnd) {
    if (!hwnd) {
      return null;
    }
    if (isWin) {
      const api = ensureWin32();
      if (!api) {
        return null;
      }
      const r = api.scratchRect;
      if (!api.GetWindowRect(hwnd, r.address())) {
        return null;
      }
      return {
        left: Number(r.left),
        top: Number(r.top),
        right: Number(r.right),
        bottom: Number(r.bottom),
      };
    }
    if (isMac) {
      const api = ensureMacOS();
      if (!api || hwnd.isNull?.()) {
        return null;
      }
      const primaryH = api.getPrimaryDisplayHeight();
      const frame = api.getRectFromObj(hwnd, api.sel.frame);
      const left = Math.round(Number(frame.origin.x));
      const width = Math.round(Number(frame.size.width));
      const height = Math.round(Number(frame.size.height));
      const top = Math.round(
        primaryH - (Number(frame.origin.y) + Number(frame.size.height))
      );
      return {
        left,
        top,
        right: left + width,
        bottom: top + height,
      };
    }
    return null;
  }

  function getWindowBounds(win) {
    const hwnd = getNativeHwnd(win);
    if (!hwnd) {
      return null;
    }
    if (isWin) {
      const api = ensureWin32();
      if (!api) {
        return null;
      }
      const rawRect = new api.RECT();
      if (!api.GetWindowRect(hwnd, rawRect.address())) {
        return null;
      }
      const extRect = new api.RECT();
      const hr = api.DwmGetWindowAttribute(
        hwnd,
        DWMWA_EXTENDED_FRAME_BOUNDS,
        extRect.address(),
        api.RECT.size
      );
      const hasExt =
        Number(hr) === 0 &&
        Number(extRect.right) > Number(extRect.left) &&
        Number(extRect.bottom) > Number(extRect.top);
      const vis = hasExt ? extRect : rawRect;
      return {
        hwnd,
        raw: {
          left: Number(rawRect.left),
          top: Number(rawRect.top),
          right: Number(rawRect.right),
          bottom: Number(rawRect.bottom),
        },
        vis: {
          left: Number(vis.left),
          top: Number(vis.top),
          right: Number(vis.right),
          bottom: Number(vis.bottom),
          width: Number(vis.right - vis.left),
          height: Number(vis.bottom - vis.top),
        },
        insets: {
          left: Number(vis.left - rawRect.left),
          top: Number(vis.top - rawRect.top),
          right: Number(rawRect.right - vis.right),
          bottom: Number(rawRect.bottom - vis.bottom),
        },
      };
    }
    if (isMac) {
      const raw = getRawWindowRect(hwnd);
      if (!raw) {
        return null;
      }
      return {
        hwnd,
        raw,
        vis: {
          left: raw.left,
          top: raw.top,
          right: raw.right,
          bottom: raw.bottom,
          width: raw.right - raw.left,
          height: raw.bottom - raw.top,
        },
        insets: {
          left: 0,
          top: 0,
          right: 0,
          bottom: 0,
        },
      };
    }
    return null;
  }

  function setVisibleWindowBounds(win, visX, visY, visW, visH) {
    if (isWin) {
      const api = ensureWin32();
      const bounds = getWindowBounds(win);
      if (!api || !bounds) {
        return false;
      }
      const { hwnd, insets } = bounds;
      const outerX = Math.round(visX - insets.left);
      const outerY = Math.round(visY - insets.top);
      const outerW = Math.round(visW + insets.left + insets.right);
      const outerH = Math.round(visH + insets.top + insets.bottom);
      return api.SetWindowPos(
        hwnd,
        HWND_NULL,
        outerX,
        outerY,
        outerW,
        outerH,
        SWP_NOZORDER | SWP_NOACTIVATE
      );
    }
    if (isMac) {
      const api = ensureMacOS();
      const nsWin = getNativeHwnd(win);
      if (!api || !nsWin) {
        return false;
      }
      const x = Math.round(visX);
      const y = Math.round(visY);
      const w = Math.max(20, Math.round(visW));
      const h = Math.max(20, Math.round(visH));
      const primaryH = api.getPrimaryDisplayHeight();
      const nsY = primaryH - (y + h);
      const frame = new api.CGRect(
        new api.CGPoint(x, nsY),
        new api.CGSize(w, h)
      );
      win.__littleZenProgrammaticMoveUntil = Date.now() + 200;
      api.msgSend_void_rect_bool_bool(
        nsWin,
        api.sel.setFrameDisplayAnimate,
        frame,
        true,
        false
      );
      return true;
    }
    return false;
  }

  function isWindowTopmost(win = window) {
    const hwnd = getNativeHwnd(win);
    if (!hwnd) {
      return false;
    }
    if (isWin) {
      const api = ensureWin32();
      if (!api) {
        return false;
      }
      return (api.GetWindowLongW(hwnd, GWL_EXSTYLE) & WS_EX_TOPMOST) !== 0;
    }
    if (isMac) {
      const api = ensureMacOS();
      if (!api) {
        return false;
      }
      return (
        Number(api.msgSend_i64(hwnd, api.sel.level)) >= NS_FLOATING_WINDOW_LEVEL
      );
    }
    return false;
  }

  function setWindowTopmost(win, pinned) {
    const hwnd = getNativeHwnd(win);
    if (!hwnd) {
      return false;
    }
    if (isWin) {
      const api = ensureWin32();
      if (!api) {
        return false;
      }
      if (pinned) {
        // Windows requires transitioning through HWND_NOTOPMOST before HWND_TOPMOST
        // reliably applies WS_EX_TOPMOST on an already-created Gecko chrome window.
        api.SetWindowPos(hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_FLAGS);
        api.SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_FLAGS);
      } else {
        api.SetWindowPos(hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_FLAGS);
      }
      const actual = isWindowTopmost(win);
      win.__littleZenSwitcher?.syncTopmost(actual);
      return actual;
    }
    if (isMac) {
      const api = ensureMacOS();
      if (!api) {
        return false;
      }
      api.msgSend_void_i64(
        hwnd,
        api.sel.setLevel,
        pinned ? NS_FLOATING_WINDOW_LEVEL : NS_NORMAL_WINDOW_LEVEL
      );
      const actual = isWindowTopmost(win);
      win.__littleZenSwitcher?.syncTopmost(actual);
      return actual;
    }
    return false;
  }

  function isNativeVisible(win) {
    const hwnd = getNativeHwnd(win);
    if (!hwnd) {
      return false;
    }
    if (isWin) {
      const api = ensureWin32();
      if (!api) {
        return false;
      }
      return api.IsWindowVisible(hwnd);
    }
    if (isMac) {
      const api = ensureMacOS();
      if (!api) {
        return false;
      }
      return (
        api.msgSend_bool(hwnd, api.sel.isVisible) &&
        !api.msgSend_bool(hwnd, api.sel.isMiniaturized)
      );
    }
    return false;
  }

  function bringWindowToFront(win) {
    if (!win || win.closed) {
      return;
    }
    if (win.windowState === win.STATE_MINIMIZED) {
      win.restore();
    }
    if (isMac) {
      const api = ensureMacOS();
      const nsWin = getNativeHwnd(win);
      if (api && nsWin) {
        if (api.msgSend_bool(nsWin, api.sel.isMiniaturized)) {
          api.msgSend_void_id(nsWin, api.sel.deminiaturize, api.nil);
        }
        api.msgSend_void_id(nsWin, api.sel.makeKeyAndOrderFront, api.nil);
      }
    }
    win.focus();
  }

  function hwndKey(h) {
    if (h == null) {
      return "0";
    }
    if (typeof h.isNull === "function") {
      return h.isNull() ? "0" : String(ctypes.cast(h, ctypes.uintptr_t).value);
    }
    const v = h.value !== undefined ? h.value : h;
    return String(v);
  }

  function getWindowZOrderRankMap() {
    const order = new Map();
    if (isWin) {
      const api = ensureWin32();
      if (!api) {
        return order;
      }
      let rank = 0;
      let cur = api.GetTopWindow(HWND_NULL);
      let guard = 0;
      while (cur && hwndKey(cur) !== "0" && guard++ < 500) {
        order.set(hwndKey(cur), rank++);
        cur = api.GetWindow(cur, GW_HWNDNEXT);
      }
      return order;
    }
    if (isMac) {
      const api = ensureMacOS();
      if (!api) {
        return order;
      }
      const nsApp = api.msgSend_id(
        api.cls.NSApplication,
        api.sel.sharedApplication
      );
      if (nsApp.isNull()) {
        return order;
      }
      const wins = api.msgSend_id(nsApp, api.sel.orderedWindows);
      if (wins.isNull()) {
        return order;
      }
      const count = Math.min(500, Number(api.msgSend_u64(wins, api.sel.count)));
      for (let i = 0; i < count; i++) {
        const w = api.msgSend_id_u64(wins, api.sel.objectAtIndex, i);
        if (!w.isNull()) {
          order.set(hwndKey(w), i);
        }
      }
      return order;
    }
    return order;
  }

  function getDragState(win) {
    const hwnd = getNativeHwnd(win);
    if (!hwnd) {
      return {
        inMoveSize: false,
        inLiveResize: false,
        hasCursor: false,
        cursorX: 0,
        cursorY: 0,
        leftButtonDown: false,
      };
    }
    if (isWin) {
      const api = ensureWin32();
      if (!api) {
        return {
          inMoveSize: false,
          inLiveResize: false,
          hasCursor: false,
          cursorX: 0,
          cursorY: 0,
          leftButtonDown: false,
        };
      }
      const tid = api.GetWindowThreadProcessId(hwnd, null);
      const gti = new api.GUITHREADINFO();
      gti.cbSize = api.GUITHREADINFO.size;
      const hasGui = tid && api.GetGUIThreadInfo(tid, gti.address());
      const inMoveSize =
        !!hasGui &&
        (Number(gti.flags) & GUI_INMOVESIZE) !== 0 &&
        hwndKey(gti.hwndMoveSize) === hwndKey(hwnd);

      const pt = new api.POINT();
      const hasCursor = api.GetCursorPos(pt.address());
      const leftButtonDown = (api.GetAsyncKeyState(VK_LBUTTON) & 0x8000) !== 0;
      return {
        inMoveSize,
        inLiveResize: false,
        hasCursor: !!hasCursor,
        cursorX: Number(pt.x),
        cursorY: Number(pt.y),
        leftButtonDown,
      };
    }
    if (isMac) {
      const api = ensureMacOS();
      if (!api) {
        return {
          inMoveSize: false,
          inLiveResize: false,
          hasCursor: false,
          cursorX: 0,
          cursorY: 0,
          leftButtonDown: false,
        };
      }
      const primaryH = api.getPrimaryDisplayHeight();
      const pt = api.msgSend_point(api.cls.NSEvent, api.sel.mouseLocation);
      const cursorX = Math.round(Number(pt.x));
      const cursorY = Math.round(primaryH - Number(pt.y));
      const pressedMask = Number(
        api.msgSend_u64(api.cls.NSEvent, api.sel.pressedMouseButtons)
      );
      const leftButtonDown =
        (pressedMask & 1) !== 0 ||
        api.CGEventSourceButtonState(
          CG_EVENT_SOURCE_COMBINED_SESSION_STATE,
          CG_MOUSE_BUTTON_LEFT
        );
      const inLiveResize = api.msgSend_bool(hwnd, api.sel.inLiveResize);
      return {
        inMoveSize: inLiveResize,
        inLiveResize,
        hasCursor: true,
        cursorX,
        cursorY,
        leftButtonDown,
      };
    }
    return {
      inMoveSize: false,
      inLiveResize: false,
      hasCursor: false,
      cursorX: 0,
      cursorY: 0,
      leftButtonDown: false,
    };
  }

  function configureMacSwitcherNSWindow(pillHwnd, useTransparency) {
    const api = ensureMacOS();
    if (!api || !pillHwnd) {
      return;
    }
    api.msgSend_void_u64(
      pillHwnd,
      api.sel.setStyleMask,
      NS_WINDOW_STYLE_MASK_BORDERLESS
    );
    api.msgSend_void_bool(pillHwnd, api.sel.setOpaque, !useTransparency);
    if (useTransparency) {
      const clearColor = api.msgSend_id(api.cls.NSColor, api.sel.clearColor);
      api.msgSend_void_id(pillHwnd, api.sel.setBackgroundColor, clearColor);
    }
    api.msgSend_void_bool(pillHwnd, api.sel.setHasShadow, false);
    api.msgSend_void_bool(pillHwnd, api.sel.setExcludedFromWindowsMenu, true);
    api.msgSend_void_u64(
      pillHwnd,
      api.sel.setCollectionBehavior,
      NS_WINDOW_COLLECTION_BEHAVIOR_MOVE_TO_ACTIVE_SPACE |
        NS_WINDOW_COLLECTION_BEHAVIOR_TRANSIENT |
        NS_WINDOW_COLLECTION_BEHAVIOR_IGNORES_CYCLE
    );
    api.msgSend_void_bool(pillHwnd, api.sel.setIgnoresMouseEvents, false);
  }

  function setupSwitcherNativeWindow(pillWin, pillHwnd, lwHwnd, pillDoc) {
    let useTransparency = Services.prefs.getBoolPref(
      "widget.transparent-windows",
      true
    );
    if (isWin) {
      const api = ensureWin32();
      if (api) {
        const exBefore = Number(api.GetWindowLongPtrW(pillHwnd, GWL_EXSTYLE));
        const newEx =
          (exBefore & ~WS_EX_APPWINDOW) | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE;
        api.SetWindowLongPtrW(pillHwnd, GWL_EXSTYLE, newEx);
        api.SetWindowLongPtrW(
          pillHwnd,
          GWLP_HWNDPARENT,
          ctypes.cast(lwHwnd, ctypes.intptr_t)
        );

        // Explicitly opt out of Win11 rounded corners, borders, and Mica/Acrylic blur.
        const cornerPref = ctypes.uint32_t(DWMWCP_DONOTROUND);
        api.DwmSetWindowAttribute(
          pillHwnd,
          DWMWA_WINDOW_CORNER_PREFERENCE,
          cornerPref.address(),
          4
        );
        const borderColor = ctypes.uint32_t(DWMWA_COLOR_NONE);
        api.DwmSetWindowAttribute(
          pillHwnd,
          DWMWA_BORDER_COLOR,
          borderColor.address(),
          4
        );
        const backdropNone = ctypes.uint32_t(DWMSBT_NONE);
        api.DwmSetWindowAttribute(
          pillHwnd,
          DWMWA_SYSTEMBACKDROP_TYPE,
          backdropNone.address(),
          4
        );

        if (useTransparency) {
          const margins = new api.MARGINS(-1, -1, -1, -1);
          api.DwmExtendFrameIntoClientArea(pillHwnd, margins.address());
        } else {
          pillDoc.documentElement.setAttribute("no-transparency", "true");
        }

        api.SetWindowPos(
          pillHwnd,
          HWND_NULL,
          0,
          0,
          0,
          0,
          SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED
        );
      }
      return { useTransparency, initialShown: isNativeVisible(pillWin) };
    }
    if (isMac) {
      const api = ensureMacOS();
      if (api) {
        if (!useTransparency) {
          pillDoc.documentElement.setAttribute("no-transparency", "true");
        }
        configureMacSwitcherNSWindow(pillHwnd, useTransparency);
        // Hide until positioned beside Little Zen, then attach via addChildWindow:ordered:.
        api.msgSend_void_id(pillHwnd, api.sel.orderOut, api.nil);
      }
      return { useTransparency, initialShown: false };
    }
    return { useTransparency, initialShown: false };
  }

  function ensureMacChildAttached(pillHwnd, lwHwnd) {
    const api = ensureMacOS();
    if (!api || !pillHwnd || !lwHwnd) {
      return;
    }
    const parent = api.msgSend_id(pillHwnd, api.sel.parentWindow);
    if (parent.isNull() || hwndKey(parent) !== hwndKey(lwHwnd)) {
      api.msgSend_void_id_i64(
        lwHwnd,
        api.sel.addChildWindowOrdered,
        pillHwnd,
        NS_WINDOW_ABOVE
      );
    }
  }

  function setSwitcherNativeVisible(pillHwnd, lwHwnd, show, pinned) {
    if (!pillHwnd) {
      return;
    }
    if (isWin) {
      const api = ensureWin32();
      if (!api) {
        return;
      }
      api.ShowWindow(pillHwnd, show ? SW_SHOWNOACTIVATE : SW_HIDE);
      if (show && pinned) {
        api.SetWindowPos(pillHwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_FLAGS);
      }
      return;
    }
    if (isMac) {
      const api = ensureMacOS();
      if (!api) {
        return;
      }
      if (show) {
        api.msgSend_void_i64(
          pillHwnd,
          api.sel.setLevel,
          pinned ? NS_FLOATING_WINDOW_LEVEL : NS_NORMAL_WINDOW_LEVEL
        );
        ensureMacChildAttached(pillHwnd, lwHwnd);
        const parentNum = Number(api.msgSend_i64(lwHwnd, api.sel.windowNumber));
        if (parentNum > 0) {
          api.msgSend_void_i64_i64(
            pillHwnd,
            api.sel.orderWindowRelativeTo,
            NS_WINDOW_ABOVE,
            parentNum
          );
        }
      } else {
        const parent = api.msgSend_id(pillHwnd, api.sel.parentWindow);
        if (!parent.isNull()) {
          api.msgSend_void_id(parent, api.sel.removeChildWindow, pillHwnd);
        }
        api.msgSend_void_id(pillHwnd, api.sel.orderOut, api.nil);
      }
    }
  }

  function moveSwitcherNativeWindow(
    pillHwnd,
    x,
    y,
    w,
    h,
    { sizeChanged, useTransparency }
  ) {
    if (!pillHwnd) {
      return;
    }
    if (isWin) {
      const api = ensureWin32();
      if (!api) {
        return;
      }
      const flags =
        (sizeChanged ? 0 : SWP_NOSIZE) | SWP_NOZORDER | SWP_NOACTIVATE;
      api.SetWindowPos(pillHwnd, HWND_NULL, x, y, w, h, flags);
      if (sizeChanged && !useTransparency) {
        const rgn = api.CreateRoundRectRgn(0, 0, w + 1, h + 1, w, w);
        if (rgn) {
          api.SetWindowRgn(pillHwnd, rgn, true);
        }
      }
      return;
    }
    if (isMac) {
      const api = ensureMacOS();
      if (!api) {
        return;
      }
      const primaryH = api.getPrimaryDisplayHeight();
      const nsY = primaryH - (y + h);
      const frame = new api.CGRect(
        new api.CGPoint(x, nsY),
        new api.CGSize(w, h)
      );
      api.msgSend_void_rect_bool_bool(
        pillHwnd,
        api.sel.setFrameDisplayAnimate,
        frame,
        true,
        false
      );
    }
  }

  function syncSwitcherNativeTopmost(pillHwnd, lwHwnd, pinned, isShown) {
    if (!pillHwnd) {
      return;
    }
    if (isWin) {
      const api = ensureWin32();
      if (!api) {
        return;
      }
      api.SetWindowPos(
        pillHwnd,
        pinned ? HWND_TOPMOST : HWND_NOTOPMOST,
        0,
        0,
        0,
        0,
        SWP_FLAGS
      );
      return;
    }
    if (isMac) {
      const api = ensureMacOS();
      if (!api) {
        return;
      }
      api.msgSend_void_i64(
        pillHwnd,
        api.sel.setLevel,
        pinned ? NS_FLOATING_WINDOW_LEVEL : NS_NORMAL_WINDOW_LEVEL
      );
      if (isShown && lwHwnd) {
        ensureMacChildAttached(pillHwnd, lwHwnd);
        const parentNum = Number(api.msgSend_i64(lwHwnd, api.sel.windowNumber));
        if (parentNum > 0) {
          api.msgSend_void_i64_i64(
            pillHwnd,
            api.sel.orderWindowRelativeTo,
            NS_WINDOW_ABOVE,
            parentNum
          );
        }
      }
    }
  }

  function teardownSwitcherNativeWindow(pillHwnd, lwHwnd) {
    if (!isMac || !pillHwnd) {
      return;
    }
    const api = ensureMacOS();
    if (!api) {
      return;
    }
    const parent = api.msgSend_id(pillHwnd, api.sel.parentWindow);
    if (!parent.isNull()) {
      api.msgSend_void_id(parent, api.sel.removeChildWindow, pillHwnd);
    } else if (lwHwnd) {
      api.msgSend_void_id(lwHwnd, api.sel.removeChildWindow, pillHwnd);
    }
    api.msgSend_void_id(pillHwnd, api.sel.orderOut, api.nil);
  }

  function findTopmostMainWindowAt(screenX, screenY, preferredWin = null) {
    const candidates = [];
    const enumWins = Services.wm.getEnumerator("navigator:browser");
    while (enumWins.hasMoreElements()) {
      const w = enumWins.getNext();
      if (
        !w ||
        w.closed ||
        isLittleZenWindow(w) ||
        w.windowState === w.STATE_MINIMIZED ||
        !w.__littleZenPanel
      ) {
        continue;
      }
      const bounds = getWindowBounds(w);
      if (!bounds || !isNativeVisible(w)) {
        continue;
      }
      const { vis } = bounds;
      const margin = 16;
      if (
        screenX >= vis.left - margin &&
        screenX <= vis.right + margin &&
        screenY >= vis.top - margin &&
        screenY <= vis.bottom + margin
      ) {
        candidates.push({ win: w, hwndKey: hwndKey(bounds.hwnd) });
      }
    }
    if (candidates.length === 0) {
      return null;
    }
    if (candidates.length === 1) {
      return candidates[0].win;
    }

    const order = getWindowZOrderRankMap();
    if (order.size > 0) {
      let best = null;
      let bestRank = Infinity;
      for (const c of candidates) {
        const rank = order.get(c.hwndKey);
        if (rank !== undefined && rank < bestRank) {
          bestRank = rank;
          best = c.win;
        }
      }
      if (best) {
        return best;
      }
    }

    if (preferredWin) {
      const pref = candidates.find((c) => c.win === preferredWin);
      if (pref) {
        return pref.win;
      }
    }
    return candidates[0].win;
  }

  // ===========================================================================
  // Little Zen window: Always-on-Top Pin button
  // ===========================================================================

  function updatePinButtonState(button, pinned) {
    if (!button) {
      return;
    }
    const isPinned = !!pinned;
    button.setAttribute("pinned", isPinned ? "true" : "false");
    button.setAttribute("aria-pressed", isPinned ? "true" : "false");
    const label = isPinned ? "Unpin window from top" : "Pin window on top";
    button.setAttribute("tooltiptext", label);
    button.setAttribute("aria-label", label);
    document.documentElement.toggleAttribute("zen-little-window-pinned", isPinned);
  }

  function initLittleZenPinButton() {
    if (document.getElementById(PIN_BUTTON_ID)) {
      return;
    }
    const urlbarContainer = document.querySelector("#urlbar .urlbar-input-container");
    const navBar = document.getElementById("nav-bar");
    if (!urlbarContainer && !navBar) {
      return;
    }

    const button = document.createXULElement("toolbarbutton");
    button.id = PIN_BUTTON_ID;
    updatePinButtonState(button, isWindowTopmost(window));

    button.addEventListener("mousedown", (event) => {
      // Prevent clicking the pin button inside #urlbar from opening/focusing the URL bar.
      event.stopPropagation();
      event.preventDefault();
    });

    button.addEventListener("command", (event) => {
      event.stopPropagation();
      const next = !isWindowTopmost(window);
      const actual = setWindowTopmost(window, next);
      updatePinButtonState(button, actual);
    });

    if (urlbarContainer) {
      urlbarContainer.prepend(button);
    } else {
      const titlebarButtons = navBar.querySelector(".titlebar-buttonbox-container");
      if (titlebarButtons) {
        titlebarButtons.before(button);
      } else {
        navBar.append(button);
      }
    }

    window.addEventListener("activate", () => {
      updatePinButtonState(button, isWindowTopmost(window));
    });
  }

  function initLittleZenUrlbarCentering() {
    const root = document.documentElement;
    const urlbar = document.getElementById("urlbar");
    const inputBox = urlbar?.querySelector(".urlbar-input-box");
    const input = urlbar?.querySelector(".urlbar-input");
    const navBar = document.getElementById("nav-bar");
    if (!urlbar || !inputBox || !input || !navBar) {
      return;
    }

    let measureCanvas = null;
    let measureCtx = null;
    let rafId = 0;
    let lastLeft = "";
    let lastRight = "";
    let destroyed = false;

    function getMeasureCtx() {
      if (!measureCtx) {
        measureCanvas = document.createElementNS(HTML_NS, "canvas");
        measureCtx = measureCanvas.getContext("2d");
      }
      return measureCtx;
    }

    function measureTextWidth(el, text) {
      if (!text) {
        return 0;
      }
      const ctx = getMeasureCtx();
      if (!ctx) {
        return text.length * 7;
      }
      const cs = window.getComputedStyle(el);
      const font =
        cs.font && cs.font.trim()
          ? cs.font
          : `${cs.fontStyle || "normal"} ${cs.fontWeight || "400"} ${cs.fontSize || "13px"} ${cs.fontFamily || "sans-serif"}`;
      ctx.font = font;
      let width = ctx.measureText(text).width;
      const letterSpacing = parseFloat(cs.letterSpacing);
      if (
        Number.isFinite(letterSpacing) &&
        letterSpacing !== 0 &&
        text.length > 1
      ) {
        width += letterSpacing * (text.length - 1);
      }
      return width;
    }

    function getDisplayedUrlWidth() {
      for (const id of ["zia-url-title", "zia-url-plain"]) {
        const ziaEl = document.getElementById(id);
        if (!ziaEl) {
          continue;
        }
        const cs = window.getComputedStyle(ziaEl);
        if (
          cs.display !== "none" &&
          cs.visibility === "visible" &&
          parseFloat(cs.opacity) > 0.01
        ) {
          if (ziaEl.children.length > 0) {
            let total = 0;
            for (const child of ziaEl.children) {
              if (window.getComputedStyle(child).display === "none") {
                continue;
              }
              total += measureTextWidth(child, child.textContent || "");
            }
            if (total > 0) {
              return total;
            }
          }
          const text = ziaEl.textContent || "";
          if (text) {
            return measureTextWidth(ziaEl, text);
          }
        }
      }
      const raw = input.value || input.getAttribute("placeholder") || "";
      return measureTextWidth(input, raw);
    }

    function applyCenterPadding(leftPx, rightPx) {
      const leftVal = leftPx > 0 ? `${leftPx}px` : "0px";
      const rightVal = rightPx > 0 ? `${rightPx}px` : "0px";
      if (leftVal !== lastLeft) {
        urlbar.style.setProperty("--lz-center-left", leftVal);
        lastLeft = leftVal;
      }
      if (rightVal !== lastRight) {
        urlbar.style.setProperty("--lz-center-right", rightVal);
        lastRight = rightVal;
      }
    }

    function updateCentering() {
      rafId = 0;
      if (destroyed || window.closed) {
        return;
      }
      if (
        root.hasAttribute("zen-little-window-urlbar-only") ||
        urlbar.hasAttribute("focused") ||
        urlbar.hasAttribute("breakout-extend") ||
        urlbar.hasAttribute("open")
      ) {
        applyCenterPadding(0, 0);
        return;
      }

      const winWidth = root.clientWidth || window.innerWidth;
      if (winWidth <= 0) {
        return;
      }

      // Align to the exact horizontal center of the web content viewport when visible
      // (matching centered page headers like Discord's "Direct Messages"), falling back
      // to the window midpoint.
      let targetCenter = winWidth / 2;
      const browser = window.gBrowser?.selectedBrowser;
      if (browser) {
        const bRect = browser.getBoundingClientRect();
        if (bRect.width > 100) {
          targetCenter = (bRect.left + bRect.right) / 2;
        }
      }

      // .urlbar-input-box uses box-sizing: border-box and flex: 1 1 0, so its
      // border-box [left, right] is invariant to padding-left / padding-right.
      const boxRect = inputBox.getBoundingClientRect();
      const avail = boxRect.width;
      if (avail <= 0) {
        applyCenterPadding(0, 0);
        return;
      }

      const boxCenter = (boxRect.left + boxRect.right) / 2;
      const delta = targetCenter - boxCenter;
      const rawPad = Math.abs(2 * delta);

      let extraSiblingWidth = 0;
      for (const child of inputBox.children) {
        if (
          child === input ||
          child.id === "zia-url-title" ||
          child.id === "zia-url-plain"
        ) {
          continue;
        }
        const cs = window.getComputedStyle(child);
        if (cs.display !== "none" && cs.position !== "absolute") {
          extraSiblingWidth += child.getBoundingClientRect().width;
        }
      }

      const textW = getDisplayedUrlWidth();
      const neededW = Math.ceil(textW + extraSiblingWidth) + 12;
      const maxPad = Math.max(0, avail - neededW);
      const applied = Math.round(Math.min(rawPad, maxPad) * 2) / 2;

      if (applied < 0.5) {
        applyCenterPadding(0, 0);
      } else if (delta > 0) {
        applyCenterPadding(applied, 0);
      } else {
        applyCenterPadding(0, applied);
      }
    }

    function scheduleUpdate() {
      if (destroyed || rafId) {
        return;
      }
      rafId = window.requestAnimationFrame(updateCentering);
    }

    const ro = new ResizeObserver(scheduleUpdate);
    ro.observe(root);
    ro.observe(navBar);
    ro.observe(urlbar);
    ro.observe(inputBox);
    const tabpanels = document.getElementById("tabbrowser-tabpanels");
    if (tabpanels) {
      ro.observe(tabpanels);
    }

    const mo = new MutationObserver(() => {
      scheduleUpdate();
    });
    mo.observe(navBar, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
      attributeFilter: [
        "disabled",
        "hidden",
        "collapsed",
        "focused",
        "open",
        "showing",
        "breakout-extend",
        "has-popup-open",
        "zia-has-title",
        "value",
      ],
    });
    mo.observe(root, {
      attributes: true,
      attributeFilter: [
        "zen-little-window-urlbar-only",
        "zen-window-buttons-reversed",
      ],
    });

    const onEvent = () => scheduleUpdate();
    const tc = window.gBrowser?.tabContainer;
    window.addEventListener("resize", onEvent);
    urlbar.addEventListener("mouseenter", onEvent);
    urlbar.addEventListener("mouseleave", onEvent);
    urlbar.addEventListener("focus", onEvent, true);
    urlbar.addEventListener("blur", onEvent, true);
    input.addEventListener("input", onEvent);
    tc?.addEventListener("TabSelect", onEvent);

    const progressListener = {
      onLocationChange(_browser, webProgress) {
        if (webProgress.isTopLevel) {
          scheduleUpdate();
          window.setTimeout(scheduleUpdate, 60);
        }
      },
      onStateChange(_browser, webProgress, _request, stateFlags) {
        if (
          webProgress.isTopLevel &&
          stateFlags & Ci.nsIWebProgressListener.STATE_STOP
        ) {
          scheduleUpdate();
          window.setTimeout(scheduleUpdate, 60);
        }
      },
    };
    window.gBrowser?.addTabsProgressListener(progressListener);

    scheduleUpdate();
    window.setTimeout(scheduleUpdate, 150);
    window.setTimeout(scheduleUpdate, 500);

    window.addEventListener(
      "unload",
      () => {
        destroyed = true;
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
        ro.disconnect();
        mo.disconnect();
        window.removeEventListener("resize", onEvent);
        urlbar.removeEventListener("mouseenter", onEvent);
        urlbar.removeEventListener("mouseleave", onEvent);
        urlbar.removeEventListener("focus", onEvent, true);
        urlbar.removeEventListener("blur", onEvent, true);
        input.removeEventListener("input", onEvent);
        tc?.removeEventListener("TabSelect", onEvent);
        try {
          window.gBrowser?.removeTabsProgressListener(progressListener);
        } catch {
          // Ignore teardown errors.
        }
      },
      { once: true }
    );

    window.__littleZenUpdateUrlbarCenter = updateCentering;
  }

  function initLittleZenPopupPositioning() {
    const uiMgr = window.gZenUIManager;
    if (
      !uiMgr ||
      typeof uiMgr.panelUIPosition !== "function" ||
      uiMgr.__lzPanelPosPatched
    ) {
      return;
    }

    function computeInwardPosition(panel, anchor) {
      const effectiveAnchor =
        anchor ||
        (panel?.id === "zen-unified-site-data-panel"
          ? document.getElementById("zen-site-data-icon-button")
          : null);
      if (effectiveAnchor) {
        const rect = effectiveAnchor.getBoundingClientRect();
        const winW =
          document.documentElement.clientWidth || window.innerWidth;
        if (rect.width > 0 && winW > 0) {
          const anchorMid = (rect.left + rect.right) / 2;
          // Open inward toward the Little Zen window center so popups expand
          // straight down inside the window instead of spilling past the edge.
          return anchorMid < winW / 2
            ? "bottomleft topleft"
            : "bottomright topright";
        }
      }
      return !document.documentElement.hasAttribute(
        "zen-window-buttons-reversed"
      )
        ? "bottomleft topleft"
        : null;
    }

    const origPanelUIPosition = uiMgr.panelUIPosition.bind(uiMgr);
    uiMgr.panelUIPosition = function (panel, anchor) {
      if (isLittleZenWindow(window)) {
        const pos = computeInwardPosition(panel, anchor);
        if (pos) {
          return pos;
        }
      }
      return origPanelUIPosition(panel, anchor);
    };
    uiMgr.__lzPanelPosPatched = true;

    // On first open, Gecko positions type="arrow" panels before their view has a
    // cached width, which centers the panel over the button instead of honoring
    // "bottomleft topleft". Re-anchoring on popupshown ensures even the very
    // first open expands straight down and inward inside the Little Zen window.
    const siteDataPanel = document.getElementById(
      "zen-unified-site-data-panel"
    );
    if (siteDataPanel) {
      const onSiteDataShown = () => {
        if (!isLittleZenWindow(window)) {
          return;
        }
        const anchor = document.getElementById("zen-site-data-icon-button");
        if (!anchor) {
          return;
        }
        const pos = computeInwardPosition(siteDataPanel, anchor);
        if (pos === "bottomleft topleft") {
          try {
            siteDataPanel.moveToAnchor(anchor, pos, 0, 0, false);
          } catch {
            // Ignore if panel closed mid-transition.
          }
        }
      };
      siteDataPanel.addEventListener("popupshown", onSiteDataShown);
      window.addEventListener(
        "unload",
        () => {
          siteDataPanel.removeEventListener("popupshown", onSiteDataShown);
        },
        { once: true }
      );
    }
  }

  // ===========================================================================
  // Main browser window: Edge-Docked Little Zen Webpanel system
  // ===========================================================================

  function getDockEdge() {
    const pref = Services.prefs.getStringPref(PREF_DOCK_EDGE, "left");
    return pref === "right" ? "right" : "left";
  }

  function setDockEdge(edge) {
    Services.prefs.setStringPref(PREF_DOCK_EDGE, edge === "right" ? "right" : "left");
  }

  function getSavedPanelWidth() {
    const w = Services.prefs.getIntPref(PREF_PANEL_WIDTH, DEFAULT_PANEL_WIDTH);
    return Math.max(MIN_PANEL_WIDTH, Math.min(MAX_PANEL_WIDTH, w));
  }

  function savePanelWidth(widthCss) {
    const clamped = Math.max(
      MIN_PANEL_WIDTH,
      Math.min(MAX_PANEL_WIDTH, Math.round(widthCss))
    );
    Services.prefs.setIntPref(PREF_PANEL_WIDTH, clamped);
  }

  function getRealLittleTabs(lw) {
    if (!lw?.gBrowser?.tabs) {
      return [];
    }
    return Array.from(lw.gBrowser.tabs).filter(
      (t) => t && !t.closing && !t.hasAttribute("zen-empty-tab")
    );
  }

  function appendLittleTab(
    lw,
    url = "about:blank",
    { inBackground = false, mobile = false } = {}
  ) {
    if (!lw?.gBrowser) {
      return null;
    }
    const existingTabs = getRealLittleTabs(lw);
    const endIndex = existingTabs.length
      ? existingTabs[existingTabs.length - 1]._tPos + 1
      : lw.gBrowser.tabs.length;
    const containerId = lw.gZenLittleWindow?.userContextId ?? 0;
    const initialUrl = mobile && url !== "about:blank" ? "about:blank" : url;
    const tab = lw.gBrowser.addTrustedTab(initialUrl, {
      inBackground,
      userContextId: containerId,
      index: endIndex,
    });
    if (tab && existingTabs.length) {
      try {
        lw.gBrowser.moveTabTo(tab, {
          tabIndex: existingTabs[existingTabs.length - 1]._tPos + 1,
        });
      } catch {
        // Ignore if already at the end.
      }
    }
    if (tab && mobile) {
      setTabMobileMode(tab, true, { reload: false });
      if (url && url !== "about:blank") {
        try {
          tab.linkedBrowser.loadURI(Services.io.newURI(url), {
            triggeringPrincipal:
              Services.scriptSecurityManager.getSystemPrincipal(),
          });
        } catch {
          // Ignore malformed persisted URLs.
        }
      }
    }
    return tab || null;
  }

  const MOBILE_ATTR = "lz-mobile-site";
  const MOBILE_FF_VER = parseInt(Services.appinfo.platformVersion, 10) || 136;
  const MOBILE_USER_AGENT = `Mozilla/5.0 (Android 15; Mobile; rv:${MOBILE_FF_VER}.0) Gecko/${MOBILE_FF_VER}.0 Firefox/${MOBILE_FF_VER}.0`;
  const MOBILE_PLATFORM = "Linux armv8l";

  function applyMobileModeToBrowser(browser, enabled) {
    const bc = browser?.browsingContext;
    if (!bc) {
      return;
    }
    try {
      bc.customUserAgent = enabled ? MOBILE_USER_AGENT : "";
      if ("customPlatform" in bc) {
        bc.customPlatform = enabled ? MOBILE_PLATFORM : "";
      }
      if ("touchEventsOverride" in bc) {
        bc.touchEventsOverride = enabled ? "enabled" : "none";
      }
      if (typeof bc.setRDMPaneMaxTouchPoints === "function") {
        bc.setRDMPaneMaxTouchPoints(enabled ? 5 : 0);
      }
    } catch {
      // Ignore dead browsingContext during teardown.
    }
  }

  function setTabMobileMode(tab, enabled, { reload = false } = {}) {
    if (!tab || tab.closing) {
      return;
    }
    if (enabled) {
      tab.setAttribute(MOBILE_ATTR, "true");
    } else {
      tab.removeAttribute(MOBILE_ATTR);
    }
    const browser = tab.linkedBrowser;
    applyMobileModeToBrowser(browser, enabled);
    if (reload && browser?.currentURI?.spec && browser.currentURI.spec !== "about:blank") {
      try {
        const gB = tab.ownerGlobal?.gBrowser;
        if (gB && gB.selectedTab === tab) {
          gB.reloadWithFlags(Ci.nsIWebNavigation.LOAD_FLAGS_BYPASS_CACHE);
        } else {
          browser.reloadWithFlags(Ci.nsIWebNavigation.LOAD_FLAGS_BYPASS_CACHE);
        }
      } catch {
        // Ignore reload errors on closing tabs.
      }
    }
  }

  function isPersistablePanelUrl(url) {
    return (
      typeof url === "string" &&
      url.length > 0 &&
      url !== "about:blank" &&
      !url.startsWith("about:neterror") &&
      !url.startsWith("about:certerror")
    );
  }

  function getLastPanelUrl() {
    return Services.prefs.getStringPref(PREF_LAST_URL, "").trim();
  }

  function saveLastPanelUrl(url) {
    if (!isPersistablePanelUrl(url)) {
      return;
    }
    Services.prefs.setStringPref(PREF_LAST_URL, url);
  }

  function getSavedPanelTabs() {
    let entries = [];
    try {
      const raw = Services.prefs.getStringPref(PREF_PANEL_TABS, "");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          entries = parsed
            .map((item) => {
              if (typeof item === "string") {
                return { url: item, mobile: false };
              }
              if (item && typeof item === "object" && typeof item.url === "string") {
                return { url: item.url, mobile: !!item.mobile };
              }
              return null;
            })
            .filter((entry) => entry && isPersistablePanelUrl(entry.url));
        }
      }
    } catch {
      entries = [];
    }
    if (!entries.length) {
      const last = getLastPanelUrl();
      if (isPersistablePanelUrl(last)) {
        entries = [{ url: last, mobile: false }];
      }
    }
    const rawIdx = Services.prefs.getIntPref(PREF_ACTIVE_TAB, 0);
    const activeIndex = entries.length
      ? Math.max(0, Math.min(entries.length - 1, rawIdx))
      : 0;
    return {
      entries,
      urls: entries.map((e) => e.url),
      activeIndex,
    };
  }

  function savePanelTabsFromWindow(lw) {
    const tabs = getRealLittleTabs(lw);
    const selectedTab = lw?.gBrowser?.selectedTab;
    const saved = [];
    let lastActiveUrl = "";
    let activeIndex = 0;
    for (const tab of tabs) {
      const spec = tab.linkedBrowser?.currentURI?.spec;
      if (!isPersistablePanelUrl(spec)) {
        continue;
      }
      if (tab === selectedTab) {
        activeIndex = saved.length;
        lastActiveUrl = spec;
      }
      const mobile = tab.hasAttribute(MOBILE_ATTR);
      saved.push(mobile ? { url: spec, mobile: true } : spec);
    }
    if (saved.length) {
      Services.prefs.setStringPref(PREF_PANEL_TABS, JSON.stringify(saved));
      Services.prefs.setIntPref(PREF_ACTIVE_TAB, activeIndex);
      if (!lastActiveUrl) {
        const activeItem = saved[activeIndex];
        lastActiveUrl =
          typeof activeItem === "string" ? activeItem : activeItem.url;
      }
      Services.prefs.setStringPref(PREF_LAST_URL, lastActiveUrl);
    }
  }

  function getDefaultWidgetArea() {
    const single = Services.prefs.getBoolPref(SINGLE_TOOLBAR_PREF, true);
    if (single && CUI.areas.includes(ZEN_SIDEBAR_TOP_AREA)) {
      return ZEN_SIDEBAR_TOP_AREA;
    }
    return CUI.AREA_NAVBAR;
  }

  function ensureToolbarWidget() {
    if (!isWebpanelsEnabled()) {
      return;
    }
    const defaultArea = getDefaultWidgetArea();
    const existing = CUI.getWidget(PANEL_WIDGET_ID);
    if (!existing || existing.provider !== CUI.PROVIDER_API) {
      CUI.createWidget({
        id: PANEL_WIDGET_ID,
        type: "button",
        defaultArea,
        overflows: false,
        label: "Little Zen Panel",
        tooltiptext: "Open Little Zen panel",
        onCreated(node) {
          const win = node.ownerDocument?.defaultView || node.ownerGlobal;
          if (!win || isLittleZenWindow(win)) {
            node.hidden = true;
            return;
          }
          node.hidden = !isWebpanelsEnabled();
          node.setAttribute("context", PANEL_CONTEXT_ID);
          if (!node.__littleZenPanelBound) {
            node.__littleZenPanelBound = true;
            node.addEventListener("command", () => {
              const targetWin =
                node.ownerDocument?.defaultView || node.ownerGlobal;
              if (targetWin && !isLittleZenWindow(targetWin)) {
                targetWin.__littleZenPanel?.activate();
              }
            });
          }
          win.__littleZenPanel?.syncToolbarButton(node);
        },
      });
    }
    if (!Services.prefs.getBoolPref(PREF_WIDGET_PLACED, false)) {
      if (!CUI.getPlacementOfWidget(PANEL_WIDGET_ID)) {
        CUI.addWidgetToArea(PANEL_WIDGET_ID, defaultArea);
      }
      Services.prefs.setBoolPref(PREF_WIDGET_PLACED, true);
    }
  }

  function initMainBrowserPanel() {
    const state = {
      panelWin: null,
      detachPanelListeners: null,
      snapped: true,
      lastDockedVisRect: null,
      lastMainRaw: null,
      isSyncingBounds: false,
      resizeObserver: null,
      pollTimer: null,
      saveResizeTimer: null,
      unloaded: false,
    };

    const drop = {
      overlay: null,
      zones: {},
      bounds: null,
      mainVis: null,
      scale: 1,
      renderedSide: null,
      lastCursorX: null,
      lastCursorY: null,
    };

    function getContentAnchorEl() {
      return (
        document.getElementById("tabbrowser-tabbox") ||
        document.getElementById("zen-tabbox-wrapper") ||
        document.getElementById("zen-appcontent-wrapper")
      );
    }

    function makeDropZone(side) {
      const zone = document.createElementNS(HTML_NS, "div");
      zone.className = "lz-dock-zone";
      zone.setAttribute("side", side);
      const inner = document.createElementNS(HTML_NS, "div");
      inner.className = "lz-dock-zone-inner";
      const icon = document.createElementNS(HTML_NS, "div");
      icon.className = "lz-dock-zone-icon";
      const label = document.createElementNS(HTML_NS, "div");
      label.className = "lz-dock-zone-label";
      label.textContent = side === "left" ? "Dock on left" : "Dock on right";
      inner.append(icon, label);
      zone.appendChild(inner);
      return zone;
    }

    function ensureDropOverlay() {
      if (drop.overlay) {
        return drop.overlay;
      }
      const overlay = document.createElementNS(HTML_NS, "div");
      overlay.id = "lz-dock-drop";
      drop.zones.left = makeDropZone("left");
      drop.zones.right = makeDropZone("right");
      overlay.append(drop.zones.left, drop.zones.right);
      document.documentElement.appendChild(overlay);
      drop.overlay = overlay;
      return overlay;
    }

    function setZoneOffset(zone, x, y) {
      if (zone.style.getPropertyValue("--lz-zone-tx") !== x) {
        zone.style.setProperty("--lz-zone-tx", x);
      }
      if (zone.style.getPropertyValue("--lz-zone-ty") !== y) {
        zone.style.setProperty("--lz-zone-ty", y);
      }
    }

    function setDropSide(side, cursorCssX = 0, cursorCssY = 0) {
      const overlay = drop.overlay;
      if (!overlay) {
        return;
      }
      const changed = side !== drop.renderedSide;
      drop.renderedSide = side;
      if (changed) {
        overlay.toggleAttribute("has-side", !!side);
      }
      const box = drop.bounds;
      for (const [name, zone] of Object.entries(drop.zones)) {
        const active = name === side;
        if (changed) {
          zone.toggleAttribute("active", active);
        }
        if (!active || !box) {
          if (changed) {
            setZoneOffset(zone, "0px", "0px");
          }
          continue;
        }
        const w = Math.min(ZONE_ACTIVE_W, box.width * 0.45);
        const h = Math.min(ZONE_ACTIVE_H, box.height * 0.86);
        const clamp = (v, lo, hi) => Math.max(Math.min(lo, hi), Math.min(Math.max(lo, hi), v));
        let tx;
        if (name === "left") {
          const baseCentre = box.left + ZONE_EDGE + w / 2;
          tx = clamp(
            (cursorCssX - baseCentre) * MAGNET_PULL_X,
            8 - ZONE_EDGE,
            Math.max(0, box.width / 2 - ZONE_EDGE - w)
          );
        } else {
          const baseCentre = box.right - ZONE_EDGE - w / 2;
          tx = clamp(
            (cursorCssX - baseCentre) * MAGNET_PULL_X,
            -Math.max(0, box.width / 2 - ZONE_EDGE - w),
            ZONE_EDGE - 8
          );
        }
        const room = Math.max(0, box.height / 2 - h / 2 - 8);
        const ty = clamp(
          (cursorCssY - (box.top + box.height / 2)) * MAGNET_PULL_Y,
          -room,
          room
        );
        setZoneOffset(zone, `${tx.toFixed(1)}px`, `${ty.toFixed(1)}px`);
      }
    }

    function updateDragOverlay({ cursorScreenX, cursorScreenY }) {
      const overlay = ensureDropOverlay();
      if (!overlay.hasAttribute("open") || !drop.bounds || !drop.mainVis) {
        const mainBounds = getWindowBounds(window);
        const anchor = getContentAnchorEl();
        if (!mainBounds || !anchor) {
          return null;
        }
        const box = anchor.getBoundingClientRect();
        if (!box || box.width <= 0 || box.height <= 0) {
          return null;
        }
        drop.bounds = {
          left: box.left,
          top: box.top,
          right: box.right,
          bottom: box.bottom,
          width: box.width,
          height: box.height,
        };
        drop.mainVis = mainBounds.vis;
        drop.scale = getPlatformScale(window);
        overlay.style.setProperty("--lz-drop-left", `${box.left}px`);
        overlay.style.setProperty("--lz-drop-top", `${box.top}px`);
        overlay.style.setProperty("--lz-drop-width", `${box.width}px`);
        overlay.style.setProperty("--lz-drop-height", `${box.height}px`);
        if (!overlay.hasAttribute("open")) {
          overlay.setAttribute("open", "true");
          window.requestAnimationFrame(() => {
            if (overlay.hasAttribute("open")) {
              overlay.setAttribute("shown", "true");
            }
          });
        }
      }

      if (
        drop.lastCursorX === cursorScreenX &&
        drop.lastCursorY === cursorScreenY
      ) {
        return drop.renderedSide;
      }
      drop.lastCursorX = cursorScreenX;
      drop.lastCursorY = cursorScreenY;

      const box = drop.bounds;
      const cursorCssX = (cursorScreenX - drop.mainVis.left) / drop.scale;
      const cursorCssY = (cursorScreenY - drop.mainVis.top) / drop.scale;

      let side = null;
      if (cursorCssY >= -16 && cursorCssY <= window.innerHeight + 16) {
        if (
          cursorCssX >= -16 &&
          cursorCssX <= box.left + box.width * MAGNET_SHARE
        ) {
          side = "left";
        } else if (
          cursorCssX >= box.right - box.width * MAGNET_SHARE &&
          cursorCssX <= window.innerWidth + 16
        ) {
          side = "right";
        }
      }
      setDropSide(side, cursorCssX, cursorCssY);
      return side;
    }

    function hideDragOverlay() {
      const overlay = drop.overlay;
      if (!overlay?.hasAttribute("open")) {
        return;
      }
      overlay.removeAttribute("shown");
      overlay.removeAttribute("open");
      setDropSide(null);
      drop.bounds = null;
      drop.mainVis = null;
      drop.lastCursorX = null;
      drop.lastCursorY = null;
    }

    function getButtonNodes() {
      const btn = document.getElementById(PANEL_WIDGET_ID);
      return btn ? [btn] : [];
    }

    function isPanelAlive() {
      return !!state.panelWin && !state.panelWin.closed;
    }

    function isPanelShown() {
      return isPanelAlive() && isNativeVisible(state.panelWin);
    }

    // The button is a plain launcher (open / bring to front), never a toggle,
    // so it carries no pressed state; only the icon follows the dock edge.
    function syncToolbarButton(specificNode = null) {
      const enabled = isWebpanelsEnabled();
      const edge = getDockEdge();
      const tip = isPanelAlive()
        ? "Bring Little Zen panel to front"
        : "Open Little Zen panel";
      const targets = specificNode ? [specificNode] : getButtonNodes();
      for (const btn of targets) {
        btn.hidden = !enabled;
        btn.removeAttribute("panel-open");
        btn.removeAttribute("aria-pressed");
        btn.setAttribute("dock-edge", edge);
        btn.setAttribute("tooltiptext", tip);
      }
    }

    function computeTargetVisibleBox() {
      const mainBounds = getWindowBounds(window);
      if (!mainBounds) {
        return null;
      }
      const scale = getPlatformScale(window);
      const anchorEl = getContentAnchorEl();
      const contentRect = anchorEl?.getBoundingClientRect();
      const hasContentRect =
        contentRect && contentRect.width > 100 && contentRect.height > 100;

      const { vis } = mainBounds;
      const edge = getDockEdge();
      const pad = Math.round(PANEL_EDGE_PADDING * scale);

      const leftBound = hasContentRect
        ? Math.max(vis.left + pad, Math.round(vis.left + contentRect.left * scale + pad))
        : vis.left + pad;
      const rightBound = hasContentRect
        ? Math.min(vis.right - pad, Math.round(vis.left + contentRect.right * scale - pad))
        : vis.right - pad;
      const topBound = hasContentRect
        ? Math.max(vis.top + pad, Math.round(vis.top + contentRect.top * scale + pad))
        : vis.top + pad;
      const bottomBound = hasContentRect
        ? Math.min(vis.bottom - pad, Math.round(vis.top + contentRect.bottom * scale - pad))
        : vis.bottom - pad;

      const desiredDesktopWidth = Math.round(getSavedPanelWidth() * scale);
      const maxAvailableWidth = Math.max(
        Math.round(MIN_PANEL_WIDTH * scale),
        rightBound - leftBound
      );
      const visW = Math.min(desiredDesktopWidth, maxAvailableWidth);
      const visH = Math.max(200, bottomBound - topBound);
      const visY = topBound;
      const visX =
        edge === "right"
          ? Math.max(leftBound, rightBound - visW)
          : Math.min(rightBound - visW, leftBound);

      return { visX, visY, visW, visH, scale };
    }

    function didUserDragPanelAway() {
      if (!state.lastDockedVisRect || !isPanelShown()) {
        return false;
      }
      const cur = getWindowBounds(state.panelWin)?.vis;
      if (!cur) {
        return false;
      }
      // Allow horizontal resizing on the unlocked edge while keeping anchored edge steady.
      const edge = getDockEdge();
      const xDelta =
        edge === "right"
          ? Math.abs(cur.right - (state.lastDockedVisRect.left + state.lastDockedVisRect.width))
          : Math.abs(cur.left - state.lastDockedVisRect.left);
      const yDelta = Math.abs(cur.top - state.lastDockedVisRect.top);
      return xDelta > 16 || yDelta > 16;
    }

    function syncDockGeometry({ force = false } = {}) {
      if (!isPanelAlive() || state.isSyncingBounds) {
        return;
      }
      if (!force && (!state.snapped || !isPanelShown())) {
        return;
      }
      if (!force && didUserDragPanelAway()) {
        state.snapped = false;
        return;
      }
      if (
        window.windowState === window.STATE_MINIMIZED ||
        state.panelWin.windowState === state.panelWin.STATE_MINIMIZED
      ) {
        return;
      }
      const target = computeTargetVisibleBox();
      if (!target) {
        return;
      }
      state.isSyncingBounds = true;
      try {
        setVisibleWindowBounds(
          state.panelWin,
          target.visX,
          target.visY,
          target.visW,
          target.visH
        );
        const applied = getWindowBounds(state.panelWin)?.vis;
        state.lastDockedVisRect = applied
          ? {
              left: applied.left,
              top: applied.top,
              width: applied.width,
              height: applied.height,
            }
          : {
              left: target.visX,
              top: target.visY,
              width: target.visW,
              height: target.visH,
            };
        state.snapped = true;
      } finally {
        state.isSyncingBounds = false;
      }
      state.panelWin.__littleZenSwitcher?.syncPosition({
        forceSide: getDockEdge(),
      });
    }

    function persistCurrentPanelState() {
      if (!isPanelAlive()) {
        return;
      }
      try {
        savePanelTabsFromWindow(state.panelWin);
        if (state.snapped && state.panelWin.windowState === state.panelWin.STATE_NORMAL) {
          const bounds = getWindowBounds(state.panelWin)?.vis;
          const scale = getPlatformScale(window);
          if (bounds?.width) {
            savePanelWidth(bounds.width / scale);
          }
        }
      } catch {
        // Ignore teardown races.
      }
    }

    function startTrackingMainWindow() {
      if (!state.resizeObserver) {
        const target =
          document.getElementById("tabbrowser-tabbox") ||
          document.getElementById("zen-tabbox-wrapper") ||
          document.getElementById("zen-appcontent-wrapper") ||
          document.getElementById("browser");
        if (target) {
          state.resizeObserver = new ResizeObserver(() => {
            if (isPanelShown() && state.snapped) {
              syncDockGeometry();
            }
          });
          state.resizeObserver.observe(target);
        }
      }
      if (!state.pollTimer) {
        state.lastMainRaw = getWindowBounds(window)?.raw ?? null;
        state.pollTimer = window.setInterval(() => {
          if (!isPanelShown()) {
            return;
          }
          const curMain = getWindowBounds(window)?.raw;
          if (!curMain) {
            return;
          }
          const prev = state.lastMainRaw;
          if (
            !prev ||
            prev.left !== curMain.left ||
            prev.top !== curMain.top ||
            prev.right !== curMain.right ||
            prev.bottom !== curMain.bottom
          ) {
            state.lastMainRaw = curMain;
            if (state.snapped) {
              syncDockGeometry();
            }
          }
        }, 120);
      }
    }

    function stopTrackingMainWindow() {
      state.resizeObserver?.disconnect();
      state.resizeObserver = null;
      if (state.pollTimer) {
        window.clearInterval(state.pollTimer);
        state.pollTimer = null;
      }
    }

    function attachPanelListeners(lw) {
      const progressListener = {
        onLocationChange(browser, webProgress, request, location) {
          if (webProgress.isTopLevel && location?.spec) {
            savePanelTabsFromWindow(lw);
          }
        },
      };
      lw.gBrowser?.addTabsProgressListener(progressListener);

      const onTabsChanged = () => {
        if (lw.closed || lw.__littleZenClosing) {
          return;
        }
        savePanelTabsFromWindow(lw);
      };
      lw.gBrowser?.tabContainer?.addEventListener("TabSelect", onTabsChanged);
      lw.gBrowser?.tabContainer?.addEventListener("TabClose", onTabsChanged);
      const onClosing = () => {
        lw.__littleZenClosing = true;
      };
      lw.addEventListener("close", onClosing, { once: true });

      const onResize = () => {
        if (state.isSyncingBounds || !state.snapped || !isPanelShown()) {
          return;
        }
        if (state.saveResizeTimer) {
          window.clearTimeout(state.saveResizeTimer);
        }
        state.saveResizeTimer = window.setTimeout(() => {
          if (!isPanelAlive() || !state.snapped || !isPanelShown()) {
            return;
          }
          if (!didUserDragPanelAway()) {
            const bounds = getWindowBounds(lw)?.vis;
            const scale = getPlatformScale(window);
            if (bounds?.width) {
              savePanelWidth(bounds.width / scale);
              state.lastDockedVisRect = {
                left: bounds.left,
                top: bounds.top,
                width: bounds.width,
                height: bounds.height,
              };
            }
          }
        }, 150);
      };

      const onUnload = () => {
        lw.__littleZenClosing = true;
        if (state.saveResizeTimer) {
          window.clearTimeout(state.saveResizeTimer);
          state.saveResizeTimer = null;
        }
        if (state.panelWin === lw) {
          state.panelWin = null;
          state.detachPanelListeners = null;
          state.lastDockedVisRect = null;
        }
        stopTrackingMainWindow();
        if (!state.unloaded) {
          syncToolbarButton();
        }
      };

      lw.addEventListener("resize", onResize);
      lw.addEventListener("unload", onUnload, { once: true });

      return () => {
        try {
          lw.gBrowser?.removeTabsProgressListener(progressListener);
        } catch {
          // Ignore if panel window already tore down.
        }
        try {
          lw.gBrowser?.tabContainer?.removeEventListener("TabSelect", onTabsChanged);
          lw.gBrowser?.tabContainer?.removeEventListener("TabClose", onTabsChanged);
          lw.removeEventListener("close", onClosing);
          lw.removeEventListener("resize", onResize);
          lw.removeEventListener("unload", onUnload);
        } catch {
          // Ignore if panel window already tore down.
        }
      };
    }

    function detachPanelWindow(lw) {
      if (!lw || state.panelWin !== lw) {
        return;
      }
      if (state.saveResizeTimer) {
        window.clearTimeout(state.saveResizeTimer);
        state.saveResizeTimer = null;
      }
      state.detachPanelListeners?.();
      state.detachPanelListeners = null;
      state.panelWin = null;
      state.lastDockedVisRect = null;
      stopTrackingMainWindow();
      if (!state.unloaded) {
        syncToolbarButton();
      }
    }

    function adoptPanelWindow(lw, edge) {
      if (!isWebpanelsEnabled() || !lw || lw.closed || !isLittleZenWindow(lw)) {
        return;
      }
      // Ensure this Little Zen window is only attached to one main browser window.
      const enumWins = Services.wm.getEnumerator("navigator:browser");
      while (enumWins.hasMoreElements()) {
        const w = enumWins.getNext();
        if (w !== window && w.__littleZenPanel?.panelWindow === lw) {
          w.__littleZenPanel.detachPanelWindow(lw);
        }
      }
      if (state.panelWin && state.panelWin !== lw) {
        detachPanelWindow(state.panelWin);
      }
      if (edge === "left" || edge === "right") {
        setDockEdge(edge);
      }
      if (lw.windowState !== lw.STATE_NORMAL) {
        lw.restore();
      }
      state.panelWin = lw;
      state.snapped = true;
      if (!state.detachPanelListeners) {
        state.detachPanelListeners = attachPanelListeners(lw);
      }
      syncDockGeometry({ force: true });
      startTrackingMainWindow();
      syncToolbarButton();
      persistCurrentPanelState();
      lw.setTimeout(() => {
        if (!lw.closed && state.panelWin === lw && state.snapped) {
          syncDockGeometry({ force: true });
        }
      }, 60);
    }

    function setPanelDragging(lw, dragging) {
      if (dragging && state.panelWin === lw) {
        state.snapped = false;
      }
    }

    async function openNewPanel() {
      if (!isWebpanelsEnabled()) {
        return null;
      }
      const { ZenLittleWindow } = ChromeUtils.importESModule(
        "resource:///modules/zen/littlewindow/ZenLittleWindow.sys.mjs"
      );
      const { entries, activeIndex } = getSavedPanelTabs();
      const restoreMulti = isTabSwitcherEnabled() && entries.length > 1;
      const initialEntry = restoreMulti
        ? entries[0] || { url: "about:blank", mobile: false }
        : entries[activeIndex] || entries[0] || { url: "about:blank", mobile: false };
      const initialUrl = initialEntry.url || "about:blank";
      const deferInitialMobileLoad =
        !!initialEntry.mobile && initialUrl !== "about:blank";
      const lw = ZenLittleWindow.open({
        openerWindow: window,
        url: deferInitialMobileLoad ? "about:blank" : initialUrl,
      });
      if (!lw) {
        return null;
      }
      state.panelWin = lw;
      state.snapped = true;

      await new Promise((resolve) => {
        if (lw.gBrowserInit?.delayedStartupFinished) {
          resolve();
          return;
        }
        let done = false;
        const finish = () => {
          if (done) {
            return;
          }
          done = true;
          try {
            Services.obs.removeObserver(obs, "browser-delayed-startup-finished");
          } catch {
            // Ignore if already removed.
          }
          try {
            Services.ww.unregisterNotification(wwObs);
          } catch {
            // Ignore if already removed.
          }
          resolve();
        };
        const obs = (subject) => {
          if (subject === lw) {
            finish();
          }
        };
        const wwObs = (subject, topic) => {
          if (topic === "domwindowclosed" && subject === lw) {
            finish();
          }
        };
        Services.obs.addObserver(obs, "browser-delayed-startup-finished");
        Services.ww.registerNotification(wwObs);
      });

      if (lw.closed) {
        return null;
      }

      if (initialEntry.mobile) {
        const firstTab = getRealLittleTabs(lw)[0] || lw.gBrowser?.selectedTab;
        if (firstTab) {
          setTabMobileMode(firstTab, true, { reload: !deferInitialMobileLoad });
          if (deferInitialMobileLoad) {
            try {
              firstTab.linkedBrowser.loadURI(Services.io.newURI(initialUrl), {
                triggeringPrincipal:
                  Services.scriptSecurityManager.getSystemPrincipal(),
              });
            } catch {
              // Ignore malformed persisted URLs.
            }
          }
        }
      }

      if (restoreMulti && lw.gBrowser) {
        if (lw.gZenWorkspaces?.promiseInitialized) {
          await Promise.race([
            lw.gZenWorkspaces.promiseInitialized.catch(() => {}),
            new Promise((r) => lw.setTimeout(r, 500)),
          ]);
        }
        if (lw.closed) {
          return null;
        }
        let targetActiveTab = null;
        for (let i = 1; i < entries.length; i++) {
          const isTarget = i === activeIndex;
          const entry = entries[i];
          const t = appendLittleTab(lw, entry.url, {
            inBackground: !isTarget,
            mobile: entry.mobile,
          });
          if (isTarget && t) {
            targetActiveTab = t;
          }
        }
        if (targetActiveTab) {
          lw.gBrowser.selectedTab = targetActiveTab;
          lw.setTimeout(() => {
            if (!lw.closed && !targetActiveTab.closing) {
              lw.gBrowser.selectedTab = targetActiveTab;
            }
          }, 60);
        }
        lw.__littleZenSwitcher?.refresh();
      }

      syncDockGeometry({ force: true });
      state.detachPanelListeners = attachPanelListeners(lw);
      startTrackingMainWindow();
      syncToolbarButton();
      lw.focus();

      // Gecko's initial AppWindow show/position can settle one tick after
      // browser-delayed-startup-finished; re-sync once DWM frame bounds exist.
      const resync = () => {
        if (!lw.closed && state.panelWin === lw && state.snapped) {
          syncDockGeometry({ force: true });
          syncToolbarButton();
        }
      };
      lw.addEventListener("MozAfterPaint", resync, { once: true });
      lw.setTimeout(resync, 60);
      lw.setTimeout(resync, 180);

      if (!entries.length && lw.gURLBar) {
        lw.setTimeout(() => {
          if (!lw.closed) {
            lw.gURLBar.focus();
            lw.gURLBar.select();
          }
        }, 80);
      }
      return lw;
    }

    // Opens the panel, or brings the existing one to the foreground. Whether
    // it then stays above other windows is left to its own Pin button.
    async function showPanel({ snap = false } = {}) {
      if (!isWebpanelsEnabled()) {
        return null;
      }
      if (!isPanelAlive()) {
        return openNewPanel();
      }
      const lw = state.panelWin;
      if (lw.windowState === lw.STATE_MINIMIZED) {
        lw.restore();
      }
      if (snap) {
        state.snapped = true;
      }
      if (state.snapped) {
        syncDockGeometry({ force: true });
      }
      startTrackingMainWindow();
      syncToolbarButton();
      bringWindowToFront(lw);
      return lw;
    }

    function closePanel() {
      if (!isPanelAlive()) {
        return;
      }
      persistCurrentPanelState();
      const lw = state.panelWin;
      detachPanelWindow(lw);
      lw.close();
      syncToolbarButton();
    }

    function activate() {
      showPanel().catch(console.error);
    }

    function ensureContextMenu() {
      if (document.getElementById(PANEL_CONTEXT_ID)) {
        return;
      }
      const mainPopupSet = document.getElementById("mainPopupSet");
      if (!mainPopupSet) {
        return;
      }
      const frag = window.MozXULElement.parseXULToFragment(`
        <menupopup id="${PANEL_CONTEXT_ID}">
          <menuitem id="little-zen-dock-left" type="radio" label="Dock on Left Edge" />
          <menuitem id="little-zen-dock-right" type="radio" label="Dock on Right Edge" />
          <menuseparator />
          <menuitem id="little-zen-snap-edge" label="Snap Panel to Edge" />
          <menuitem id="little-zen-close-panel" label="Close Panel" />
        </menupopup>
      `);
      const popup = frag.firstElementChild;
      const leftItem = popup.querySelector("#little-zen-dock-left");
      const rightItem = popup.querySelector("#little-zen-dock-right");
      const snapItem = popup.querySelector("#little-zen-snap-edge");
      const closeItem = popup.querySelector("#little-zen-close-panel");

      popup.addEventListener("popupshowing", () => {
        const edge = getDockEdge();
        leftItem.setAttribute("checked", edge === "left" ? "true" : "false");
        rightItem.setAttribute("checked", edge === "right" ? "true" : "false");
        snapItem.disabled = !isPanelAlive();
        closeItem.disabled = !isPanelAlive();
      });

      leftItem.addEventListener("command", () => {
        setDockEdge("left");
        syncToolbarButton();
        if (isPanelAlive()) {
          showPanel({ snap: true });
        }
      });
      rightItem.addEventListener("command", () => {
        setDockEdge("right");
        syncToolbarButton();
        if (isPanelAlive()) {
          showPanel({ snap: true });
        }
      });
      snapItem.addEventListener("command", () => {
        if (isPanelAlive()) {
          showPanel({ snap: true });
        }
      });
      closeItem.addEventListener("command", () => {
        closePanel();
      });

      mainPopupSet.append(popup);
    }

    const onWebpanelsPrefChanged = () => {
      if (state.unloaded) {
        return;
      }
      if (isWebpanelsEnabled()) {
        ensureToolbarWidget();
        syncToolbarButton();
      } else {
        hideDragOverlay();
        state.snapped = false;
        stopTrackingMainWindow();
        syncToolbarButton();
      }
    };
    Services.prefs.addObserver(PREF_ENABLE_WEBPANELS, onWebpanelsPrefChanged);

    const onMainTabOpen = (event) => {
      const tab = event.target;
      if (!tab) {
        return;
      }
      const clearIfAdoptedMobile = () => {
        if (tab.closing) {
          return;
        }
        const bc = tab.linkedBrowser?.browsingContext;
        if (
          tab.hasAttribute?.(MOBILE_ATTR) ||
          bc?.customUserAgent === MOBILE_USER_AGENT
        ) {
          setTabMobileMode(tab, false, { reload: false });
        }
      };
      clearIfAdoptedMobile();
      try {
        tab.linkedBrowser?.addEventListener(
          "SwapDocShells",
          clearIfAdoptedMobile,
          { once: true }
        );
      } catch {
        // Ignore teardown errors.
      }
      Promise.resolve().then(clearIfAdoptedMobile);
    };
    window.gBrowser?.tabContainer?.addEventListener("TabOpen", onMainTabOpen);

    window.addEventListener("resize", () => {
      if (isPanelShown() && state.snapped) {
        syncDockGeometry();
      }
    });
    window.addEventListener("sizemodechange", () => {
      if (isPanelShown() && state.snapped) {
        window.setTimeout(() => syncDockGeometry(), 50);
      }
    });
    window.addEventListener(
      "unload",
      () => {
        state.unloaded = true;
        try {
          window.gBrowser?.tabContainer?.removeEventListener(
            "TabOpen",
            onMainTabOpen
          );
        } catch {
          // Ignore teardown errors.
        }
        Services.prefs.removeObserver(
          PREF_ENABLE_WEBPANELS,
          onWebpanelsPrefChanged
        );
        hideDragOverlay();
        stopTrackingMainWindow();
        closePanel();
      },
      { once: true }
    );

    window.__littleZenPanel = {
      activate,
      showPanel,
      closePanel,
      syncDockGeometry,
      syncToolbarButton,
      adoptPanelWindow,
      detachPanelWindow,
      updateDragOverlay,
      hideDragOverlay,
      setPanelDragging,
      get panelWindow() {
        return state.panelWin;
      },
      setDockEdgeAndSnap(edge) {
        setDockEdge(edge);
        syncToolbarButton();
        if (isPanelAlive()) {
          showPanel({ snap: true });
        }
      },
    };

    ensureContextMenu();
    ensureToolbarWidget();
    syncToolbarButton();
  }

  // ===========================================================================
  // Little Zen window: Drag-to-Snap onto Main Browser Left/Right Dropzones
  // ===========================================================================

  function initLittleZenDragSnap() {
    const drag = {
      active: false,
      isResize: false,
      hasMoved: false,
      startBounds: null,
      startCursor: null,
      activeMainWin: null,
      activeSide: null,
      cachedMainWins: null,
      cachedInsets: null,
      lastIdleRaw: null,
      idleTimer: null,
      fastTimer: null,
      fastRaf: 0,
    };

    const cachedLwHwnd = isWin ? getNativeHwnd(window) : null;
    const getLiveLwHwnd = () =>
      isWin ? cachedLwHwnd : window.closed ? null : getNativeHwnd(window);

    function cacheMainWindowsForDrag() {
      const candidates = [];
      const enumWins = Services.wm.getEnumerator("navigator:browser");
      while (enumWins.hasMoreElements()) {
        const w = enumWins.getNext();
        if (
          !w ||
          w.closed ||
          isLittleZenWindow(w) ||
          w.windowState === w.STATE_MINIMIZED ||
          !w.__littleZenPanel
        ) {
          continue;
        }
        const bounds = getWindowBounds(w);
        if (!bounds || !isNativeVisible(w)) {
          continue;
        }
        candidates.push({
          win: w,
          hwndKey: hwndKey(bounds.hwnd),
          vis: bounds.vis,
        });
      }
      if (candidates.length > 1) {
        const order = getWindowZOrderRankMap();
        if (order.size > 0) {
          candidates.sort(
            (a, b) =>
              (order.get(a.hwndKey) ?? 999999) - (order.get(b.hwndKey) ?? 999999)
          );
        }
      }
      return candidates;
    }

    function findCachedMainWindowAt(screenX, screenY) {
      const list = drag.cachedMainWins;
      if (!list) {
        return findTopmostMainWindowAt(screenX, screenY, window.opener);
      }
      const margin = 16;
      for (const item of list) {
        if (item.win.closed) {
          continue;
        }
        const { vis } = item;
        if (
          screenX >= vis.left - margin &&
          screenX <= vis.right + margin &&
          screenY >= vis.top - margin &&
          screenY <= vis.bottom + margin
        ) {
          return item.win;
        }
      }
      return null;
    }

    function getFastVisBounds() {
      const curLwHwnd = getLiveLwHwnd();
      if (drag.cachedInsets && curLwHwnd) {
        const raw = getRawWindowRect(curLwHwnd);
        if (raw) {
          const ins = drag.cachedInsets;
          const left = raw.left + ins.left;
          const top = raw.top + ins.top;
          const right = raw.right - ins.right;
          const bottom = raw.bottom - ins.bottom;
          return {
            left,
            top,
            right,
            bottom,
            width: right - left,
            height: bottom - top,
          };
        }
      }
      const full = getWindowBounds(window);
      if (full) {
        drag.cachedInsets = full.insets;
        return full.vis;
      }
      return null;
    }

    function notifyOwningMainDragStart() {
      const enumWins = Services.wm.getEnumerator("navigator:browser");
      while (enumWins.hasMoreElements()) {
        const w = enumWins.getNext();
        if (w !== window && !w.closed && w.__littleZenPanel) {
          w.__littleZenPanel.setPanelDragging(window, true);
        }
      }
    }

    function clearDragOverlay() {
      if (drag.activeMainWin && !drag.activeMainWin.closed) {
        drag.activeMainWin.__littleZenPanel?.hideDragOverlay();
      }
      drag.activeMainWin = null;
      drag.activeSide = null;
    }

    function stopFastLoop() {
      if (drag.fastTimer) {
        window.clearInterval(drag.fastTimer);
        drag.fastTimer = null;
      }
      if (drag.fastRaf) {
        window.cancelAnimationFrame(drag.fastRaf);
        drag.fastRaf = 0;
      }
    }

    function startFastLoop() {
      if (!drag.fastTimer) {
        drag.fastTimer = window.setInterval(pollActiveDrag, 8);
      }
      if (!drag.fastRaf) {
        const tick = () => {
          drag.fastRaf = 0;
          if (!drag.active || window.closed) {
            return;
          }
          pollActiveDrag();
          if (drag.active && !window.closed) {
            drag.fastRaf = window.requestAnimationFrame(tick);
          }
        };
        drag.fastRaf = window.requestAnimationFrame(tick);
      }
    }

    function processDragStep({
      inMoveSize,
      curBounds = getFastVisBounds(),
      hasCursor = false,
      cursorScreenX = 0,
      cursorScreenY = 0,
      forceResize = false,
      startBoundsOverride = null,
    }) {
      if (!inMoveSize) {
        if (!drag.active) {
          return;
        }
        const dropWin = drag.activeMainWin;
        const dropSide = drag.activeSide;
        const shouldSnap =
          isWebpanelsEnabled() &&
          !drag.isResize &&
          drag.hasMoved &&
          dropWin &&
          !dropWin.closed &&
          dropSide;
        clearDragOverlay();
        drag.active = false;
        drag.isResize = false;
        drag.hasMoved = false;
        drag.startBounds = null;
        drag.startCursor = null;
        drag.cachedMainWins = null;
        drag.cachedInsets = null;
        stopFastLoop();
        if (shouldSnap) {
          window.__littleZenSwitcher?.endFollow({ skipSync: true });
          dropWin.__littleZenPanel.adoptPanelWindow(window, dropSide);
        } else {
          window.__littleZenSwitcher?.endFollow();
        }
        if (isMac) {
          const curLwHwnd = getLiveLwHwnd();
          if (curLwHwnd) {
            drag.lastIdleRaw = getRawWindowRect(curLwHwnd);
          }
        }
        return;
      }

      if (!curBounds) {
        return;
      }
      const webpanelsOn = isWebpanelsEnabled();
      if (!drag.active) {
        drag.active = true;
        drag.isResize = !!forceResize;
        drag.hasMoved = false;
        drag.startBounds = startBoundsOverride
          ? { ...startBoundsOverride }
          : { ...curBounds };
        drag.startCursor = hasCursor
          ? { x: cursorScreenX, y: cursorScreenY }
          : null;
        drag.cachedMainWins = webpanelsOn ? cacheMainWindowsForDrag() : null;
        window.__littleZenSwitcher?.beginFollow();
      }

      // Always keep the floating tab switcher pill glued to Little Zen during
      // both moves and resizes.
      window.__littleZenSwitcher?.followRect(curBounds);

      if (!webpanelsOn || drag.isResize) {
        if (!webpanelsOn && drag.activeMainWin) {
          clearDragOverlay();
        }
        return;
      }
      if (
        forceResize ||
        Math.abs(curBounds.width - drag.startBounds.width) > 2 ||
        Math.abs(curBounds.height - drag.startBounds.height) > 2
      ) {
        drag.isResize = true;
        clearDragOverlay();
        return;
      }
      if (!drag.hasMoved) {
        const windowMoved =
          Math.abs(curBounds.left - drag.startBounds.left) > 6 ||
          Math.abs(curBounds.top - drag.startBounds.top) > 6;
        const cursorMoved =
          hasCursor &&
          drag.startCursor &&
          (Math.abs(cursorScreenX - drag.startCursor.x) > 6 ||
            Math.abs(cursorScreenY - drag.startCursor.y) > 6);
        const scale = getPlatformScale(window);
        const titlebarHeight = Math.round(56 * scale);
        const borderMargin = Math.round(6 * scale);
        const startedInTitlebar =
          !drag.startCursor ||
          (drag.startCursor.y >= drag.startBounds.top + borderMargin &&
            drag.startCursor.y <= drag.startBounds.top + titlebarHeight &&
            drag.startCursor.x >= drag.startBounds.left + borderMargin &&
            drag.startCursor.x <= drag.startBounds.right - borderMargin);
        if (!windowMoved && !(cursorMoved && startedInTitlebar)) {
          return;
        }
        drag.hasMoved = true;
        notifyOwningMainDragStart();
      }

      const ptX = hasCursor
        ? cursorScreenX
        : Math.round(curBounds.left + curBounds.width / 2);
      const ptY = hasCursor
        ? cursorScreenY
        : Math.round(curBounds.top + 20);

      const targetWin = findCachedMainWindowAt(ptX, ptY);
      if (targetWin !== drag.activeMainWin) {
        drag.activeMainWin?.__littleZenPanel?.hideDragOverlay();
        drag.activeMainWin = targetWin;
      }
      if (drag.activeMainWin) {
        drag.activeSide = drag.activeMainWin.__littleZenPanel.updateDragOverlay({
          cursorScreenX: ptX,
          cursorScreenY: ptY,
        });
      } else {
        drag.activeSide = null;
      }
    }

    function pollActiveDrag() {
      if (window.closed) {
        stopFastLoop();
        return;
      }
      const ds = getDragState(window);
      const inMoveSize = isMac
        ? ds.leftButtonDown || ds.inLiveResize
        : ds.inMoveSize;
      processDragStep({
        inMoveSize,
        curBounds: getFastVisBounds(),
        hasCursor: ds.hasCursor,
        cursorScreenX: ds.cursorX,
        cursorScreenY: ds.cursorY,
        forceResize: ds.inLiveResize,
      });
    }

    const onWebpanelsPrefChanged = () => {
      if (!isWebpanelsEnabled()) {
        clearDragOverlay();
      }
    };
    Services.prefs.addObserver(PREF_ENABLE_WEBPANELS, onWebpanelsPrefChanged);

    drag.idleTimer = window.setInterval(() => {
      if (drag.active || window.closed) {
        return;
      }
      if (!isWebpanelsEnabled() && !isTabSwitcherEnabled()) {
        return;
      }
      const ds = getDragState(window);
      if (isWin) {
        if (ds.inMoveSize) {
          processDragStep({
            inMoveSize: true,
            curBounds: getFastVisBounds(),
            hasCursor: ds.hasCursor,
            cursorScreenX: ds.cursorX,
            cursorScreenY: ds.cursorY,
          });
          if (drag.active) {
            startFastLoop();
          }
          return;
        }
        const curLwHwnd = getLiveLwHwnd();
        if (curLwHwnd) {
          const raw = getRawWindowRect(curLwHwnd);
          if (raw) {
            const prev = drag.lastIdleRaw;
            if (
              !prev ||
              prev.left !== raw.left ||
              prev.top !== raw.top ||
              prev.right !== raw.right ||
              prev.bottom !== raw.bottom
            ) {
              drag.lastIdleRaw = raw;
              window.__littleZenSwitcher?.syncPosition();
            }
          }
        }
        return;
      }

      // macOS: detect live resize or mouse-down frame move without interfering with content drags.
      const curLwHwnd = getLiveLwHwnd();
      if (!curLwHwnd) {
        return;
      }
      const raw = getRawWindowRect(curLwHwnd);
      if (!raw) {
        return;
      }
      const prev = drag.lastIdleRaw;
      const inProgrammaticMove =
        Date.now() < (window.__littleZenProgrammaticMoveUntil || 0);
      if (inProgrammaticMove) {
        drag.lastIdleRaw = raw;
        return;
      }

      if (ds.inLiveResize) {
        const startOverride = prev
          ? {
              left: prev.left,
              top: prev.top,
              right: prev.right,
              bottom: prev.bottom,
              width: prev.right - prev.left,
              height: prev.bottom - prev.top,
            }
          : null;
        processDragStep({
          inMoveSize: true,
          curBounds: {
            left: raw.left,
            top: raw.top,
            right: raw.right,
            bottom: raw.bottom,
            width: raw.right - raw.left,
            height: raw.bottom - raw.top,
          },
          hasCursor: ds.hasCursor,
          cursorScreenX: ds.cursorX,
          cursorScreenY: ds.cursorY,
          forceResize: true,
          startBoundsOverride: startOverride,
        });
        if (drag.active) {
          startFastLoop();
        }
        return;
      }

      if (ds.leftButtonDown && prev) {
        const prevW = prev.right - prev.left;
        const prevH = prev.bottom - prev.top;
        const curW = raw.right - raw.left;
        const curH = raw.bottom - raw.top;
        const sizeChanged =
          Math.abs(curW - prevW) > 1 || Math.abs(curH - prevH) > 1;
        const originMoved =
          Math.abs(raw.left - prev.left) > 1 ||
          Math.abs(raw.top - prev.top) > 1;
        if (sizeChanged || originMoved) {
          processDragStep({
            inMoveSize: true,
            curBounds: {
              left: raw.left,
              top: raw.top,
              right: raw.right,
              bottom: raw.bottom,
              width: curW,
              height: curH,
            },
            hasCursor: ds.hasCursor,
            cursorScreenX: ds.cursorX,
            cursorScreenY: ds.cursorY,
            forceResize: sizeChanged,
            startBoundsOverride: {
              left: prev.left,
              top: prev.top,
              right: prev.right,
              bottom: prev.bottom,
              width: prevW,
              height: prevH,
            },
          });
          if (drag.active) {
            startFastLoop();
          }
          return;
        }
      }

      if (!ds.leftButtonDown) {
        if (
          !prev ||
          prev.left !== raw.left ||
          prev.top !== raw.top ||
          prev.right !== raw.right ||
          prev.bottom !== raw.bottom
        ) {
          drag.lastIdleRaw = raw;
          window.__littleZenSwitcher?.syncPosition();
        } else if (!isNativeVisible(window)) {
          window.__littleZenSwitcher?.syncPosition();
        }
      }
    }, 80);

    window.addEventListener(
      "unload",
      () => {
        Services.prefs.removeObserver(
          PREF_ENABLE_WEBPANELS,
          onWebpanelsPrefChanged
        );
        if (drag.idleTimer) {
          window.clearInterval(drag.idleTimer);
          drag.idleTimer = null;
        }
        stopFastLoop();
        clearDragOverlay();
      },
      { once: true }
    );

    window.__littleZenDragSnap = {
      processDragStep,
      get state() {
        return { ...drag };
      },
    };
  }

  // ===========================================================================
  // Little Zen window: Zia-style dynamic site-colored topbar
  // ===========================================================================

  function initLittleZenSiteColor() {
    const root = document.documentElement;
    const TOP_BAND = 24;
    const FULL_VIEW_SCALE = 0.125;
    const TOP_BAND_ROWS = Math.max(1, Math.round(TOP_BAND * FULL_VIEW_SCALE));
    const LIGHT_THRESHOLD = 150;
    const INK_MAX = 90;
    const BLACKISH = 12;
    const MIN_WHITE_CONTRAST = 3;
    const MIN_COLOR_SHARE = 0.55;
    const SAME_COLOR_DISTANCE = 10;
    const CHECK_DISTANCE = 20;
    const SKIP_URLS = /^(about:(blank|newtab|home|neterror|certerror|httpsonlyerror|blocked|tabcrashed))/i;

    const canvas = document.createElementNS(HTML_NS, "canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const colorCache = new WeakMap();
    let requestId = 0;
    let appliedKey = null;
    let lastRgb = null;
    let scrollTimer = null;
    let resizeTimer = null;
    let driftTimer = null;
    let driftSuspect = null;
    const pendingTimers = new Set();

    const isSiteColorEnabled = () =>
      Services.prefs.getBoolPref(PREF_SITE_COLOR, true);

    function setFlag(name, on) {
      if (on === root.hasAttribute(name)) {
        return;
      }
      if (on) {
        root.setAttribute(name, "true");
      } else {
        root.removeAttribute(name);
      }
    }

    function brightnessOf([r, g, b]) {
      return (r * 299 + g * 587 + b * 114) / 1000;
    }

    function whiteContrastOn([r, g, b]) {
      const channel = (c) => {
        const v = c / 255;
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      };
      const lum = 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
      return 1.05 / (lum + 0.05);
    }

    function wantsDarkInk(rgb) {
      return (
        brightnessOf(rgb) > LIGHT_THRESHOLD ||
        whiteContrastOn(rgb) < MIN_WHITE_CONTRAST
      );
    }

    function colorDistance(a, b) {
      if (!a || !b) {
        return Infinity;
      }
      return (
        Math.abs(a[0] - b[0]) +
        Math.abs(a[1] - b[1]) +
        Math.abs(a[2] - b[2])
      );
    }

    function updateInkTint(rgb) {
      if (!rgb) {
        root.style.removeProperty("--lz-ink-h");
        root.style.removeProperty("--lz-ink-s");
        root.style.removeProperty("--lz-dark-ink");
        return;
      }
      const [r, g, b] = rgb.slice(0, 3).map((c) => c / 255);
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const l = (max + min) / 2;
      const d = max - min;
      let h = 0;
      let s = 0;
      if (d > 0.0001) {
        s = d / (1 - Math.abs(2 * l - 1));
        if (max === r) {
          h = 60 * (((g - b) / d) % 6);
        } else if (max === g) {
          h = 60 * ((b - r) / d + 2);
        } else {
          h = 60 * ((r - g) / d + 4);
        }
      }
      root.style.setProperty("--lz-ink-h", `${Math.round((h + 360) % 360)}`);
      root.style.setProperty("--lz-ink-s", `${Math.round(Math.min(s, 1) * 34)}%`);

      const brightness = brightnessOf(rgb);
      if (brightness >= INK_MAX) {
        root.style.removeProperty("--lz-dark-ink");
      } else {
        const t =
          brightness <= BLACKISH
            ? 0
            : Math.min(1, (brightness - BLACKISH) / (INK_MAX - 44 - BLACKISH));
        const level = brightness <= BLACKISH ? 251 : Math.round(150 + t * 26);
        root.style.setProperty(
          "--lz-dark-ink",
          `hsl(var(--lz-ink-h, 0) var(--lz-ink-s, 0%) ${((level / 255) * 100).toFixed(1)}%)`
        );
      }
    }

    function applyColor(rgb) {
      if (!isSiteColorEnabled()) {
        rgb = null;
      }
      const key = rgb ? rgb.join(",") : "none";
      if (key === appliedKey) {
        return;
      }
      appliedKey = key;
      lastRgb = rgb ? rgb.slice(0, 3) : null;
      if (!rgb) {
        root.style.removeProperty("--lz-site-bg");
        updateInkTint(null);
        setFlag("lz-site-colored", false);
        setFlag("lz-site-light", false);
        setFlag("lz-site-dark", false);
        setFlag("lz-site-mid", false);
        return;
      }
      root.style.setProperty("--lz-site-bg", `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`);
      updateInkTint(rgb);
      const brightness = brightnessOf(rgb);
      const light = wantsDarkInk(rgb);
      const spread = Math.max(...rgb.slice(0, 3)) - Math.min(...rgb.slice(0, 3));
      const vivid = !light && brightness >= 40 && spread >= 110;
      const mid = !light && (brightness >= INK_MAX || vivid);
      setFlag("lz-site-colored", true);
      setFlag("lz-site-light", light);
      setFlag("lz-site-dark", !light && !mid);
      setFlag("lz-site-mid", mid);
    }

    function readZiaCachedHostColor(browser) {
      try {
        const host = browser?.currentURI?.host;
        if (!host) {
          return null;
        }
        const raw = Services.prefs.getStringPref("zia.siteColors", "");
        if (!raw) {
          return null;
        }
        const parsed = JSON.parse(raw);
        const rgb = parsed?.[host];
        if (Array.isArray(rgb) && rgb.length >= 3) {
          return rgb.slice(0, 3).map(Number);
        }
      } catch {
        // Ignore if Zia isn't installed or pref is malformed.
      }
      return null;
    }

    function isSkippablePage(browser) {
      const spec = browser?.currentURI?.spec || "";
      return !spec || SKIP_URLS.test(spec);
    }

    function isLoading(browser) {
      if (!browser) {
        return false;
      }
      if (window.gBrowser?.getTabForBrowser(browser)?.hasAttribute("busy")) {
        return true;
      }
      try {
        return !!browser.webProgress?.isLoadingDocument;
      } catch {
        return false;
      }
    }

    async function sampleTopColor(browser) {
      const windowGlobal = browser?.browsingContext?.currentWindowGlobal;
      const width = browser?.clientWidth;
      if (!windowGlobal || !width) {
        return null;
      }
      const backing =
        browser.getAttribute("transparent") === "true"
          ? "transparent"
          : "rgb(255, 255, 255)";
      const bitmap = await windowGlobal.drawSnapshot(
        null,
        FULL_VIEW_SCALE,
        backing
      );
      if (!bitmap || !bitmap.width || !bitmap.height) {
        bitmap?.close?.();
        return null;
      }
      canvas.width = bitmap.width;
      canvas.height = Math.min(TOP_BAND_ROWS, bitmap.height);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();

      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const buckets = new Map();
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 20) {
          continue;
        }
        const key =
          ((data[i] >> 3) << 10) |
          ((data[i + 1] >> 3) << 5) |
          (data[i + 2] >> 3);
        const bucket = buckets.get(key) || { count: 0, r: 0, g: 0, b: 0 };
        bucket.count++;
        bucket.r += data[i];
        bucket.g += data[i + 1];
        bucket.b += data[i + 2];
        buckets.set(key, bucket);
      }
      let best = null;
      for (const bucket of buckets.values()) {
        if (!best || bucket.count > best.count) {
          best = bucket;
        }
      }
      if (!best) {
        return null;
      }
      return {
        rgb: [
          Math.round(best.r / best.count),
          Math.round(best.g / best.count),
          Math.round(best.b / best.count),
        ],
        share: best.count / (data.length / 4),
      };
    }

    async function updateColor({ fromDrift = false, fromScroll = false } = {}) {
      if (window.closed) {
        return;
      }
      if (!isSiteColorEnabled()) {
        applyColor(null);
        return;
      }
      const browser = window.gBrowser?.selectedBrowser;
      if (!browser || isSkippablePage(browser)) {
        applyColor(null);
        return;
      }
      if (isLoading(browser)) {
        return;
      }
      const id = ++requestId;
      let reading = null;
      try {
        reading = await sampleTopColor(browser);
      } catch {
        return;
      }
      if (
        window.closed ||
        id !== requestId ||
        browser !== window.gBrowser?.selectedBrowser ||
        isLoading(browser) ||
        !reading?.rgb
      ) {
        return;
      }
      if (fromScroll && reading.share < MIN_COLOR_SHARE) {
        return;
      }
      if (fromDrift) {
        if (
          reading.share < MIN_COLOR_SHARE ||
          colorDistance(reading.rgb, lastRgb) <= CHECK_DISTANCE
        ) {
          driftSuspect = null;
          return;
        }
        if (
          !driftSuspect ||
          colorDistance(reading.rgb, driftSuspect) > SAME_COLOR_DISTANCE
        ) {
          driftSuspect = reading.rgb;
          return;
        }
        driftSuspect = null;
      }
      applyColor(reading.rgb);
      colorCache.set(browser, reading.rgb.slice(0, 3));
    }

    function scheduleSample(delayMs) {
      const t = window.setTimeout(() => {
        pendingTimers.delete(t);
        updateColor();
      }, delayMs);
      pendingTimers.add(t);
    }

    const { STATE_START, STATE_STOP, STATE_IS_WINDOW, LOCATION_CHANGE_SAME_DOCUMENT } =
      Ci.nsIWebProgressListener;

    const progressListener = {
      onStateChange(browser, webProgress, request, stateFlags) {
        if (
          !webProgress.isTopLevel ||
          !(stateFlags & STATE_IS_WINDOW) ||
          browser !== window.gBrowser?.selectedBrowser
        ) {
          return;
        }
        if (stateFlags & STATE_START) {
          requestId++;
          driftSuspect = null;
        } else if (stateFlags & STATE_STOP) {
          if (isSkippablePage(browser)) {
            applyColor(null);
          } else {
            scheduleSample(60);
            scheduleSample(600);
            scheduleSample(1800);
          }
        }
      },
      onLocationChange(browser, webProgress, request, location, flags) {
        if (
          !webProgress.isTopLevel ||
          browser !== window.gBrowser?.selectedBrowser
        ) {
          return;
        }
        driftSuspect = null;
        if (isSkippablePage(browser)) {
          applyColor(null);
          return;
        }
        if (flags & LOCATION_CHANGE_SAME_DOCUMENT) {
          scheduleSample(150);
          scheduleSample(700);
        } else {
          const cached = readZiaCachedHostColor(browser);
          if (cached) {
            applyColor(cached);
          }
        }
      },
    };
    window.gBrowser?.addTabsProgressListener(progressListener);

    const onWheel = () => {
      if (scrollTimer) {
        window.clearTimeout(scrollTimer);
      }
      scrollTimer = window.setTimeout(() => {
        scrollTimer = null;
        updateColor({ fromScroll: true });
      }, 140);
    };
    const onResize = () => {
      if (resizeTimer) {
        window.clearTimeout(resizeTimer);
      }
      resizeTimer = window.setTimeout(() => {
        resizeTimer = null;
        updateColor();
      }, 250);
    };
    const onFocusOrVisible = () => {
      if (!document.hidden) {
        scheduleSample(150);
      }
    };
    const onPrefChanged = () => {
      if (!isSiteColorEnabled()) {
        applyColor(null);
      } else {
        appliedKey = null;
        updateColor();
      }
    };

    const onTabSelect = () => {
      requestId++;
      driftSuspect = null;
      const browser = window.gBrowser?.selectedBrowser;
      if (!browser || isSkippablePage(browser)) {
        applyColor(null);
        return;
      }
      const cached = colorCache.get(browser) ?? readZiaCachedHostColor(browser);
      if (cached) {
        applyColor(cached);
      }
      scheduleSample(60);
      scheduleSample(400);
    };
    window.gBrowser?.tabContainer?.addEventListener("TabSelect", onTabSelect);

    window.addEventListener("wheel", onWheel, { passive: true, capture: true });
    window.addEventListener("resize", onResize);
    window.addEventListener("focus", onFocusOrVisible);
    document.addEventListener("visibilitychange", onFocusOrVisible);
    Services.prefs.addObserver(PREF_SITE_COLOR, onPrefChanged);

    driftTimer = window.setInterval(() => {
      if (!document.hidden) {
        updateColor({ fromDrift: true });
      }
    }, 2500);

    window.addEventListener(
      "unload",
      () => {
        try {
          window.gBrowser?.removeTabsProgressListener(progressListener);
          window.gBrowser?.tabContainer?.removeEventListener(
            "TabSelect",
            onTabSelect
          );
        } catch {
          // Ignore teardown errors.
        }
        Services.prefs.removeObserver(PREF_SITE_COLOR, onPrefChanged);
        window.removeEventListener("wheel", onWheel, { capture: true });
        window.removeEventListener("resize", onResize);
        window.removeEventListener("focus", onFocusOrVisible);
        document.removeEventListener("visibilitychange", onFocusOrVisible);
        if (scrollTimer) {
          window.clearTimeout(scrollTimer);
        }
        if (resizeTimer) {
          window.clearTimeout(resizeTimer);
        }
        if (driftTimer) {
          window.clearInterval(driftTimer);
        }
        for (const t of pendingTimers) {
          window.clearTimeout(t);
        }
        pendingTimers.clear();
      },
      { once: true }
    );

    window.__littleZenSiteColor = {
      updateColor,
      applyColor,
    };

    scheduleSample(80);
    scheduleSample(650);
  }

  // ===========================================================================
  // Little Zen window: Lightweight Owned Floating Tab Switcher Pill
  // ===========================================================================

  function initLittleZenTabSwitcher() {
    const FALLBACK_ICON = "chrome://browser/skin/zen-icons/tab.svg";
    const PILL_GAP_CSS = 8;
    const PILL_TOP_OFFSET_CSS = 48;
    const SHADOW_PAD_CSS = 6;

    const cachedLwHwnd = getNativeHwnd(window);
    if (!cachedLwHwnd) {
      return;
    }

    let pillWin = null;
    let cachedPillHwnd = null;
    let configuredPillKey = null;
    let pillDoc = null;
    let wrapEl = null;
    let pillEl = null;
    let tabsBox = null;
    let ready = false;
    let destroyed = false;
    let useTransparency = true;
    let isShown = false;

    const getLiveLwHwnd = () =>
      isWin ? cachedLwHwnd : window.closed ? null : getNativeHwnd(window);

    function getLivePillHwnd() {
      if (!pillWin || pillWin.closed) {
        return null;
      }
      if (isWin) {
        return cachedPillHwnd;
      }
      const h = getNativeHwnd(pillWin);
      if (!h) {
        return null;
      }
      const key = hwndKey(h);
      if (configuredPillKey && key !== configuredPillKey) {
        // Gecko can recreate a popup window's NSWindow on macOS (e.g. parent minimize);
        // re-apply borderless/transparency attributes to the fresh NSWindow instance.
        configuredPillKey = key;
        configureMacSwitcherNSWindow(h, useTransparency);
      }
      return h;
    }

    let lastX = null;
    let lastY = null;
    let lastW = 0;
    let lastH = 0;
    let sizeDev = { w: 52, h: 100, padX: 6, padY: 6 };
    let lastPlaceOnLeft = false;

    let following = false;
    let lockedPlaceOnLeft = null;
    let followCache = null;

    let renderRaf = 0;
    const tabButtons = new Map();

    function getScale() {
      return getPlatformScale(window);
    }

    function getScreenAvailPx(scale) {
      const left = Math.round((window.screen.availLeft ?? 0) * scale);
      const top = Math.round((window.screen.availTop ?? 0) * scale);
      const width = Math.round((window.screen.availWidth ?? 1920) * scale);
      const height = Math.round((window.screen.availHeight ?? 1080) * scale);
      return {
        left,
        top,
        right: left + width,
        bottom: top + height,
      };
    }

    function getAttachedSide() {
      const enumWins = Services.wm.getEnumerator("navigator:browser");
      while (enumWins.hasMoreElements()) {
        const w = enumWins.getNext();
        if (
          w !== window &&
          !w.closed &&
          w.__littleZenPanel?.panelWindow === window
        ) {
          return getDockEdge();
        }
      }
      return null;
    }

    function iconSrcForTab(tab) {
      const img = tab.image || window.gBrowser?.getIcon(tab);
      return img || FALLBACK_ICON;
    }

    function titleForTab(tab) {
      const spec = tab.linkedBrowser?.currentURI?.spec;
      return tab.label || (spec && spec !== "about:blank" ? spec : "New Panel");
    }

    function setVisible(show) {
      const curPillHwnd = getLivePillHwnd();
      const curLwHwnd = getLiveLwHwnd();
      if (!ready || !curPillHwnd || !curLwHwnd || destroyed) {
        return;
      }
      const next = !!show;
      if (next === isShown) {
        if (isMac && next) {
          ensureMacChildAttached(curPillHwnd, curLwHwnd);
        }
        return;
      }
      isShown = next;
      setSwitcherNativeVisible(
        curPillHwnd,
        curLwHwnd,
        next,
        isWindowTopmost(window)
      );
    }

    function movePill(winX, winY, winW, winH) {
      const curPillHwnd = getLivePillHwnd();
      if (!ready || !curPillHwnd || destroyed) {
        return;
      }
      const x = Math.round(winX);
      const y = Math.round(winY);
      const w = Math.max(20, Math.round(winW));
      const h = Math.max(20, Math.round(winH));
      if (
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        !Number.isFinite(w) ||
        !Number.isFinite(h)
      ) {
        return;
      }
      let sizeChanged = w !== lastW || h !== lastH;
      let posChanged = x !== lastX || y !== lastY;
      if (isMac) {
        const cur = getRawWindowRect(curPillHwnd);
        if (cur) {
          sizeChanged = cur.right - cur.left !== w || cur.bottom - cur.top !== h;
          posChanged = cur.left !== x || cur.top !== y;
        } else {
          sizeChanged = true;
          posChanged = true;
        }
      }
      if (!sizeChanged && !posChanged) {
        return;
      }
      lastX = x;
      lastY = y;
      lastW = w;
      lastH = h;
      moveSwitcherNativeWindow(curPillHwnd, x, y, w, h, {
        sizeChanged,
        useTransparency,
      });
    }

    function measurePillSize() {
      if (!ready || !wrapEl || !pillEl) {
        return;
      }
      const scale = getScale();
      const wrapRect = wrapEl.getBoundingClientRect();
      const pillRect = pillEl.getBoundingClientRect();
      const padCss = useTransparency ? SHADOW_PAD_CSS : 0;
      const wCss = Math.ceil(wrapRect.width || pillRect.width + padCss * 2 || 52);
      const hCss = Math.ceil(
        wrapRect.height || pillRect.height + padCss * 2 || 96
      );
      const padX = Math.round(
        pillRect.width > 0 ? Math.max(0, pillRect.left - wrapRect.left) * scale : padCss * scale
      );
      const padY = Math.round(
        pillRect.height > 0 ? Math.max(0, pillRect.top - wrapRect.top) * scale : padCss * scale
      );
      sizeDev = {
        w: Math.round(wCss * scale),
        h: Math.round(hCss * scale),
        padX,
        padY,
      };
    }

    const openBlockingPopups = new Map();
    let popupRestoreTimer = 0;

    function isBlockingChromePopup(el) {
      if (!el || el.nodeType !== 1) {
        return false;
      }
      const tag = el.localName;
      if (tag !== "panel" && tag !== "menupopup") {
        return false;
      }
      if (
        el.id === "contentAreaContextMenu" ||
        el.getAttribute("type") === "autocomplete"
      ) {
        return false;
      }
      return true;
    }

    function hasOpenChromePopup() {
      if (openBlockingPopups.size === 0) {
        return false;
      }
      const now = Date.now();
      for (const [popup, openedAt] of openBlockingPopups.entries()) {
        if (
          !popup.isConnected ||
          (now - openedAt > 300 &&
            (popup.state === "closed" || popup.state === "hiding"))
        ) {
          openBlockingPopups.delete(popup);
        }
      }
      return openBlockingPopups.size > 0;
    }

    function shouldDisplay() {
      if (destroyed || window.closed || !ready || !isTabSwitcherEnabled()) {
        return false;
      }
      if (
        isUrlbarOnlyMode() ||
        hasOpenChromePopup() ||
        window.windowState === window.STATE_MINIMIZED ||
        !isNativeVisible(window)
      ) {
        return false;
      }
      return getRealLittleTabs(window).length > 0;
    }

    function positionFromVisBounds(visBounds, { forceSide = null } = {}) {
      if (!ready || !getLivePillHwnd() || destroyed || !visBounds) {
        return;
      }
      const bLeft = visBounds.left;
      const bTop = visBounds.top;
      const bRight = visBounds.right ?? bLeft + visBounds.width;
      const bBottom = visBounds.bottom ?? bTop + visBounds.height;
      if (
        !Number.isFinite(bLeft) ||
        !Number.isFinite(bTop) ||
        !Number.isFinite(bRight) ||
        !Number.isFinite(bBottom)
      ) {
        return;
      }

      const scale = following && followCache ? followCache.scale : getScale();
      const avail =
        following && followCache ? followCache.avail : getScreenAvailPx(scale);
      const gapPx = Math.round(PILL_GAP_CSS * scale);
      const topOffsetPx = Math.round(PILL_TOP_OFFSET_CSS * scale);
      const edgeMarginPx = Math.round(8 * scale);

      const visPillW = Math.max(24, sizeDev.w - sizeDev.padX * 2);
      const visPillH = Math.max(24, sizeDev.h - sizeDev.padY * 2);

      let placeOnLeft;
      if (forceSide) {
        placeOnLeft = forceSide === "right";
      } else if (following && lockedPlaceOnLeft !== null) {
        placeOnLeft = lockedPlaceOnLeft;
      } else {
        const attachedSide = getAttachedSide();
        if (attachedSide) {
          placeOnLeft = attachedSide === "right";
        } else {
          placeOnLeft =
            bRight + gapPx + visPillW > avail.right &&
            bLeft - gapPx - visPillW >= avail.left;
        }
      }

      // Prevent pill from clipping off-screen.
      if (
        placeOnLeft &&
        bLeft - gapPx - visPillW < avail.left &&
        bRight + gapPx + visPillW <= avail.right
      ) {
        placeOnLeft = false;
      } else if (
        !placeOnLeft &&
        bRight + gapPx + visPillW > avail.right &&
        bLeft - gapPx - visPillW >= avail.left
      ) {
        placeOnLeft = true;
      }

      lastPlaceOnLeft = placeOnLeft;

      const visPillX = placeOnLeft
        ? bLeft - gapPx - visPillW
        : bRight + gapPx;
      const maxPillY = Math.max(
        avail.top + edgeMarginPx,
        Math.min(avail.bottom, bBottom) - visPillH - edgeMarginPx
      );
      const visPillY = Math.max(
        avail.top + edgeMarginPx,
        Math.min(maxPillY, bTop + topOffsetPx)
      );

      const targetX = Math.round(visPillX - sizeDev.padX);
      const targetY = Math.round(visPillY - sizeDev.padY);
      if (
        isMac &&
        following &&
        isShown &&
        followCache &&
        followCache.relDx !== null &&
        sizeDev.w === lastW &&
        sizeDev.h === lastH &&
        targetX - bLeft === followCache.relDx &&
        targetY - bTop === followCache.relDy
      ) {
        // WindowServer carries the attached child window in 1:1 hardware lockstep.
        return;
      }
      if (isMac && following && followCache) {
        followCache.relDx = targetX - bLeft;
        followCache.relDy = targetY - bTop;
      }

      movePill(targetX, targetY, sizeDev.w, sizeDev.h);
    }

    function syncPosition({ forceSide = null } = {}) {
      if (!ready || destroyed || window.closed) {
        return;
      }
      if (!shouldDisplay()) {
        setVisible(false);
        return;
      }
      const bounds = getWindowBounds(window)?.vis;
      if (!bounds) {
        return;
      }
      positionFromVisBounds(bounds, { forceSide });
      setVisible(true);
    }

    function beginFollow() {
      if (!ready || destroyed) {
        return;
      }
      const scale = getScale();
      following = true;
      lockedPlaceOnLeft = lastPlaceOnLeft;
      let relDx = null;
      let relDy = null;
      if (isMac && isShown) {
        const curPillHwnd = getLivePillHwnd();
        const curLwHwnd = getLiveLwHwnd();
        if (curPillHwnd && curLwHwnd) {
          ensureMacChildAttached(curPillHwnd, curLwHwnd);
          const curLw = getRawWindowRect(curLwHwnd);
          const curPill = getRawWindowRect(curPillHwnd);
          if (curLw && curPill) {
            relDx = curPill.left - curLw.left;
            relDy = curPill.top - curLw.top;
          }
        }
      }
      followCache = {
        scale,
        avail: getScreenAvailPx(scale),
        relDx,
        relDy,
      };
    }

    function followRect(visBounds) {
      if (!ready || destroyed || !visBounds) {
        return;
      }
      if (!isShown) {
        if (!shouldDisplay()) {
          return;
        }
        positionFromVisBounds(visBounds);
        setVisible(true);
        return;
      }
      positionFromVisBounds(visBounds);
    }

    function endFollow({ skipSync = false } = {}) {
      following = false;
      lockedPlaceOnLeft = null;
      followCache = null;
      if (!skipSync) {
        syncPosition();
      }
    }

    function syncTopmost(pinned) {
      const curPillHwnd = getLivePillHwnd();
      const curLwHwnd = getLiveLwHwnd();
      if (!ready || !curPillHwnd || !curLwHwnd || destroyed) {
        return;
      }
      syncSwitcherNativeTopmost(curPillHwnd, curLwHwnd, pinned, isShown);
    }

    function updateSelection() {
      if (!ready || destroyed) {
        return;
      }
      const selected = window.gBrowser?.selectedTab;
      for (const [tab, entry] of tabButtons.entries()) {
        const val = tab === selected ? "true" : "false";
        if (entry.btn.getAttribute("selected") !== val) {
          entry.btn.setAttribute("selected", val);
        }
      }
    }

    function updateTabMeta(tab) {
      if (!ready || destroyed || !tab) {
        return;
      }
      const entry = tabButtons.get(tab);
      if (!entry) {
        if (!tab.closing && !tab.hasAttribute("zen-empty-tab")) {
          scheduleRender();
        }
        return;
      }
      const nextSrc = iconSrcForTab(tab);
      if (entry.lastSrc !== nextSrc) {
        entry.lastSrc = nextSrc;
        entry.img.src = nextSrc;
      }
      const nextTitle = titleForTab(tab);
      if (entry.btn.title !== nextTitle) {
        entry.btn.title = nextTitle;
      }
    }

    function createTabButton(tab, isSelected) {
      const btn = pillDoc.createElementNS(HTML_NS, "button");
      btn.type = "button";
      btn.className = "lz-sw-tab";
      btn.setAttribute("selected", isSelected ? "true" : "false");
      btn.title = titleForTab(tab);

      const img = pillDoc.createElementNS(HTML_NS, "img");
      img.className = "lz-sw-icon";
      const src = iconSrcForTab(tab);
      img.src = src;
      img.addEventListener("error", () => {
        if (img.src !== FALLBACK_ICON) {
          img.src = FALLBACK_ICON;
        }
      });
      btn.append(img);

      const closeBtn = pillDoc.createElementNS(HTML_NS, "span");
      closeBtn.className = "lz-sw-close";
      closeBtn.textContent = "×";
      closeBtn.title = "Close panel tab";
      closeBtn.addEventListener("mousedown", (event) => {
        event.preventDefault();
        event.stopPropagation();
      });
      closeBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        event.preventDefault();
        if (getRealLittleTabs(window).length > 1) {
          window.gBrowser?.removeTab(tab);
        }
        window.focus();
      });
      btn.append(closeBtn);

      btn.addEventListener("mousedown", (event) => {
        event.preventDefault();
      });
      btn.addEventListener("click", (event) => {
        if (event.button !== 0) {
          return;
        }
        if (window.gBrowser && window.gBrowser.selectedTab !== tab) {
          window.gBrowser.selectedTab = tab;
        }
        window.focus();
      });
      btn.addEventListener("auxclick", (event) => {
        if (event.button !== 1) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        if (getRealLittleTabs(window).length <= 1) {
          window.close();
        } else {
          window.gBrowser?.removeTab(tab);
          window.focus();
        }
      });

      return { btn, img, lastSrc: src };
    }

    function renderTabs() {
      renderRaf = 0;
      if (!ready || destroyed || window.closed) {
        return;
      }
      const tabs = getRealLittleTabs(window);
      const selected = window.gBrowser?.selectedTab;
      const tabSet = new Set(tabs);

      for (const [oldTab, entry] of tabButtons.entries()) {
        if (!tabSet.has(oldTab)) {
          entry.btn.remove();
          tabButtons.delete(oldTab);
        }
      }

      pillEl.toggleAttribute("multi", tabs.length > 1);

      for (let i = 0; i < tabs.length; i++) {
        const tab = tabs[i];
        let entry = tabButtons.get(tab);
        if (!entry) {
          entry = createTabButton(tab, tab === selected);
          tabButtons.set(tab, entry);
        } else {
          const selVal = tab === selected ? "true" : "false";
          if (entry.btn.getAttribute("selected") !== selVal) {
            entry.btn.setAttribute("selected", selVal);
          }
          updateTabMeta(tab);
        }
        const currentAtIdx = tabsBox.children[i];
        if (currentAtIdx !== entry.btn) {
          tabsBox.insertBefore(entry.btn, currentAtIdx || null);
        }
      }

      measurePillSize();
      syncPosition();
    }

    function scheduleRender() {
      if (!ready || destroyed || renderRaf || window.closed) {
        return;
      }
      renderRaf = window.requestAnimationFrame(renderTabs);
    }

    function isUrlbarOnlyMode() {
      const root = document.documentElement;
      return (
        root.hasAttribute("zen-little-window-urlbar-only") ||
        root.hasAttribute("zen-little-window-expanding") ||
        !!window.gZenLittleWindow?.isUrlbarOnly
      );
    }

    function closeSwitcherWindow() {
      ready = false;
      isShown = false;
      following = false;
      lockedPlaceOnLeft = null;
      followCache = null;
      if (renderRaf) {
        window.cancelAnimationFrame(renderRaf);
        renderRaf = 0;
      }
      tabButtons.clear();
      try {
        teardownSwitcherNativeWindow(getLivePillHwnd(), getLiveLwHwnd());
      } catch {
        // Ignore teardown error.
      }
      try {
        if (pillWin && !pillWin.closed) {
          pillWin.close();
        }
      } catch {
        // Ignore teardown error.
      }
      pillWin = null;
      cachedPillHwnd = null;
      configuredPillKey = null;
      pillDoc = null;
      wrapEl = null;
      pillEl = null;
      tabsBox = null;
      lastX = null;
      lastY = null;
      lastW = 0;
      lastH = 0;
    }

    function openSwitcherWindow() {
      if (
        destroyed ||
        window.closed ||
        pillWin ||
        !isTabSwitcherEnabled() ||
        isUrlbarOnlyMode()
      ) {
        return;
      }
      try {
        pillWin = Services.ww.openWindow(
          window,
          SWITCHER_CHROME_URI,
          "_blank",
          "chrome,popup,titlebar=no,resizable=no,width=52,height=100,left=-2000,top=-2000",
          null
        );
      } catch (err) {
        console.error("little-zen-pin: failed to open switcher window", err);
        return;
      }

      const onLoad = () => {
        if (
          destroyed ||
          window.closed ||
          !isTabSwitcherEnabled() ||
          !pillWin ||
          pillWin.closed
        ) {
          closeSwitcherWindow();
          return;
        }
        pillDoc = pillWin.document;
        wrapEl = pillDoc.getElementById("lz-switcher-wrap");
        pillEl = pillDoc.getElementById("lz-switcher-pill");
        tabsBox = pillDoc.getElementById("lz-switcher-tabs");
        const addBtn = pillDoc.getElementById("lz-switcher-add");
        const initPillHwnd = getNativeHwnd(pillWin);
        const initLwHwnd = getLiveLwHwnd();
        if (!wrapEl || !pillEl || !tabsBox || !addBtn || !initPillHwnd || !initLwHwnd) {
          return;
        }
        cachedPillHwnd = initPillHwnd;
        configuredPillKey = hwndKey(initPillHwnd);

        const nativeInit = setupSwitcherNativeWindow(
          pillWin,
          initPillHwnd,
          initLwHwnd,
          pillDoc
        );
        useTransparency = nativeInit.useTransparency;

        addBtn.addEventListener("mousedown", (event) => {
          event.preventDefault();
        });
        addBtn.addEventListener("click", (event) => {
          event.stopPropagation();
          const tab = appendLittleTab(window, "about:blank", {
            inBackground: false,
          });
          if (tab) {
            window.gBrowser.selectedTab = tab;
          }
          window.focus();
          window.setTimeout(() => {
            if (!window.closed && window.gURLBar) {
              window.gURLBar.focus();
              window.gURLBar.select();
            }
          }, 40);
        });

        ready = true;
        isShown = nativeInit.initialShown;
        renderTabs();
        syncTopmost(isWindowTopmost(window));

        if (Services.focus.activeWindow === pillWin && !window.closed) {
          window.focus();
        }
      };

      if (
        pillWin.document?.readyState === "complete" &&
        pillWin.document?.getElementById("lz-switcher-pill")
      ) {
        onLoad();
      } else {
        pillWin.addEventListener("load", onLoad, { once: true });
      }
    }

    const onTabAttrModified = (event) => {
      const changed = event.detail?.changed;
      if (
        !changed ||
        changed.includes("image") ||
        changed.includes("label") ||
        changed.includes("busy")
      ) {
        updateTabMeta(event.target);
      }
    };

    const tc = window.gBrowser?.tabContainer;
    if (tc) {
      tc.addEventListener("TabOpen", scheduleRender);
      tc.addEventListener("TabClose", scheduleRender);
      tc.addEventListener("TabSelect", updateSelection);
      tc.addEventListener("TabAttrModified", onTabAttrModified);
    }

    const attrObs = new MutationObserver(() => {
      if (!isTabSwitcherEnabled()) {
        return;
      }
      if (!isUrlbarOnlyMode() && !pillWin) {
        openSwitcherWindow();
      } else {
        syncPosition();
      }
    });
    attrObs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: [
        "zen-little-window-urlbar-only",
        "zen-little-window-expanding",
      ],
    });

    const onTabSwitcherPrefChanged = () => {
      if (destroyed || window.closed) {
        return;
      }
      if (isTabSwitcherEnabled()) {
        if (!pillWin && !isUrlbarOnlyMode()) {
          openSwitcherWindow();
        } else {
          syncPosition();
        }
      } else {
        closeSwitcherWindow();
      }
    };
    Services.prefs.addObserver(
      PREF_ENABLE_TAB_SWITCHER,
      onTabSwitcherPrefChanged
    );

    function popupOverlapsPill(popup) {
      if (!popup || !popup.isConnected) {
        return false;
      }
      let relLeft;
      let relRight;
      try {
        const sr = popup.getOuterScreenRect?.();
        if (sr && (sr.width > 0 || sr.height > 0)) {
          relLeft = sr.left - window.mozInnerScreenX;
          relRight = sr.right - window.mozInnerScreenX;
        }
      } catch {
        // Fall back to client rect.
      }
      if (relLeft === undefined) {
        const r = popup.getBoundingClientRect();
        if (!r || (r.width === 0 && r.height === 0)) {
          return false;
        }
        relLeft = r.left;
        relRight = r.right;
      }
      const winW = document.documentElement.clientWidth || window.innerWidth;
      if (winW <= 0) {
        return false;
      }
      // Pill sits outside the left edge when lastPlaceOnLeft, or outside the right edge otherwise.
      return lastPlaceOnLeft ? relLeft < 4 : relRight > winW - 4;
    }

    const onPopupShown = (event) => {
      const popup = event.target;
      if (!isBlockingChromePopup(popup) || !popupOverlapsPill(popup)) {
        return;
      }
      if (popupRestoreTimer) {
        window.clearTimeout(popupRestoreTimer);
        popupRestoreTimer = 0;
      }
      openBlockingPopups.set(popup, Date.now());
      syncPosition();
    };

    const onPopupHidden = (event) => {
      const popup = event.target;
      if (!openBlockingPopups.has(popup)) {
        return;
      }
      openBlockingPopups.delete(popup);
      if (openBlockingPopups.size > 0) {
        return;
      }
      if (popupRestoreTimer) {
        window.clearTimeout(popupRestoreTimer);
      }
      popupRestoreTimer = window.setTimeout(() => {
        popupRestoreTimer = 0;
        if (!destroyed && !window.closed) {
          syncPosition();
        }
      }, 80);
    };

    if (isWin) {
      document.addEventListener("popupshown", onPopupShown);
      document.addEventListener("popuphidden", onPopupHidden);
    }

    const onSizeModeChange = () => {
      syncPosition();
    };
    window.addEventListener("sizemodechange", onSizeModeChange);
    const onActivate = () => {
      if (isMac) {
        syncPosition();
      }
    };
    window.addEventListener("activate", onActivate);

    window.addEventListener(
      "unload",
      () => {
        destroyed = true;
        if (popupRestoreTimer) {
          window.clearTimeout(popupRestoreTimer);
          popupRestoreTimer = 0;
        }
        openBlockingPopups.clear();
        if (isWin) {
          document.removeEventListener("popupshown", onPopupShown);
          document.removeEventListener("popuphidden", onPopupHidden);
        }
        Services.prefs.removeObserver(
          PREF_ENABLE_TAB_SWITCHER,
          onTabSwitcherPrefChanged
        );
        attrObs.disconnect();
        if (tc) {
          tc.removeEventListener("TabOpen", scheduleRender);
          tc.removeEventListener("TabClose", scheduleRender);
          tc.removeEventListener("TabSelect", updateSelection);
          tc.removeEventListener("TabAttrModified", onTabAttrModified);
        }
        window.removeEventListener("sizemodechange", onSizeModeChange);
        window.removeEventListener("activate", onActivate);
        closeSwitcherWindow();
      },
      { once: true }
    );

    window.__littleZenSwitcher = {
      refresh: () => {
        if (!isTabSwitcherEnabled()) {
          return;
        }
        if (ready) {
          renderTabs();
        } else if (!pillWin && !isUrlbarOnlyMode()) {
          openSwitcherWindow();
        }
      },
      syncPosition,
      beginFollow,
      followRect,
      endFollow,
      syncTopmost,
      get pillWindow() {
        return pillWin;
      },
      get ready() {
        return ready;
      },
    };

    if (isTabSwitcherEnabled() && !isUrlbarOnlyMode()) {
      openSwitcherWindow();
    }
  }

  // ===========================================================================
  // Little Zen window: Request Mobile Website toggle in #zen-unified-site-data-panel
  // ===========================================================================

  function initLittleZenMobileSite() {
    if (!isLittleZenWindow(window)) {
      return;
    }
    const MOBILE_ITEM_ID = "lz-site-data-mobile-item";
    const panel = document.getElementById("zen-unified-site-data-panel");

    function syncTabBrowserMobileState(tab) {
      if (!tab || tab.closing || !tab.hasAttribute(MOBILE_ATTR)) {
        return;
      }
      applyMobileModeToBrowser(tab.linkedBrowser, true);
    }

    function toggleActiveTabMobile() {
      const tab = window.gBrowser?.selectedTab;
      if (!tab || tab.closing) {
        return false;
      }
      const next = !tab.hasAttribute(MOBILE_ATTR);
      setTabMobileMode(tab, next, { reload: true });
      savePanelTabsFromWindow(window);
      return next;
    }

    function injectMobileSettingItem() {
      if (!isLittleZenWindow(window) || window.closed) {
        return;
      }
      const list = document.getElementById("zen-site-data-settings-list");
      const section = list?.closest(".zen-site-data-section");
      if (!list || !section) {
        return;
      }
      document.getElementById(MOBILE_ITEM_ID)?.remove();

      const activeTab = window.gBrowser?.selectedTab;
      const enabled = !!activeTab?.hasAttribute(MOBILE_ATTR);

      const item = document.createXULElement("hbox");
      item.id = MOBILE_ITEM_ID;
      item.classList.add(
        "permission-popup-permission-item",
        "permission-popup-permission-item-lz-mobile"
      );
      item.setAttribute("align", "center");
      item.setAttribute("role", "button");
      item.setAttribute("state", enabled ? "allow" : "block");

      const img = document.createXULElement("toolbarbutton");
      img.classList.add(
        "permission-popup-permission-icon",
        "zen-site-data-permission-icon",
        "lz-permission-mobile-icon"
      );
      img.setAttribute("closemenu", "none");

      const labelContainer = document.createXULElement("vbox");
      labelContainer.setAttribute("flex", "1");
      labelContainer.setAttribute("align", "start");
      labelContainer.classList.add("permission-popup-permission-label-container");

      const nameLabel = document.createXULElement("label");
      nameLabel.setAttribute("flex", "1");
      nameLabel.setAttribute("class", "permission-popup-permission-label");
      nameLabel.textContent = "Request Mobile Website";

      const stateLabel = document.createXULElement("label");
      stateLabel.setAttribute(
        "class",
        "zen-permission-popup-permission-state-label"
      );
      stateLabel.textContent = enabled ? "Enabled" : "Off";

      labelContainer.append(nameLabel, stateLabel);
      item.append(img, labelContainer);

      item.addEventListener("click", (event) => {
        event.stopPropagation();
        const next = toggleActiveTabMobile();
        item.setAttribute("state", next ? "allow" : "block");
        stateLabel.textContent = next ? "Enabled" : "Off";
        try {
          panel?.hidePopup();
        } catch {
          // Ignore if already closed.
        }
      });

      list.append(item);
      section.hidden = false;
    }

    const onPopupShowing = () => {
      injectMobileSettingItem();
      Promise.resolve().then(() => {
        if (!window.closed && panel && panel.state !== "closed") {
          injectMobileSettingItem();
        }
      });
    };
    panel?.addEventListener("popupshowing", onPopupShowing);

    const tc = window.gBrowser?.tabContainer;
    const onRemotenessChange = (event) => {
      syncTabBrowserMobileState(event.target);
    };
    const onTabClose = (event) => {
      const tab = event.target;
      const adopterWin = event.detail?.adoptedBy?.ownerGlobal;
      if (
        tab?.hasAttribute?.(MOBILE_ATTR) &&
        adopterWin &&
        !isLittleZenWindow(adopterWin)
      ) {
        setTabMobileMode(tab, false, { reload: false });
      }
    };
    tc?.addEventListener("TabRemotenessChange", onRemotenessChange);
    tc?.addEventListener("TabClose", onTabClose);

    const progressListener = {
      onLocationChange(browser, webProgress) {
        if (!webProgress.isTopLevel) {
          return;
        }
        const tab = window.gBrowser?.getTabForBrowser?.(browser);
        syncTabBrowserMobileState(tab);
      },
    };
    window.gBrowser?.addTabsProgressListener(progressListener);

    window.addEventListener(
      "unload",
      () => {
        panel?.removeEventListener("popupshowing", onPopupShowing);
        try {
          tc?.removeEventListener("TabRemotenessChange", onRemotenessChange);
          tc?.removeEventListener("TabClose", onTabClose);
          window.gBrowser?.removeTabsProgressListener(progressListener);
        } catch {
          // Ignore teardown errors.
        }
      },
      { once: true }
    );

    window.__littleZenMobile = {
      isEnabled: () => !!window.gBrowser?.selectedTab?.hasAttribute(MOBILE_ATTR),
      toggle: toggleActiveTabMobile,
      setEnabled: (val, opts) => {
        const tab = window.gBrowser?.selectedTab;
        if (tab) {
          setTabMobileMode(tab, !!val, opts);
          savePanelTabsFromWindow(window);
        }
      },
    };
  }

  function start() {
    if (isLittleZenWindow(window)) {
      initLittleZenPinButton();
      initLittleZenUrlbarCentering();
      initLittleZenPopupPositioning();
      initLittleZenDragSnap();
      initLittleZenSiteColor();
      initLittleZenTabSwitcher();
      initLittleZenMobileSite();
    } else {
      initMainBrowserPanel();
    }
  }

  if (window.gBrowserInit?.delayedStartupFinished) {
    start();
  } else {
    const observer = (subject) => {
      if (subject === window) {
        Services.obs.removeObserver(
          observer,
          "browser-delayed-startup-finished"
        );
        start();
      }
    };
    Services.obs.addObserver(observer, "browser-delayed-startup-finished");
  }
})();
