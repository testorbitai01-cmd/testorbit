/**
 * Browser full-screen helpers (standard API, with Safari's older `webkit` names).
 * Browsers only allow entering full screen from a user action (a click or key press), and the
 * student can always leave it with Esc; see FullscreenLock for how the flow handles that.
 * Phones without the API (e.g. iPhone Safari) simply skip the lock.
 */
type WebkitDocument = Document & {
  webkitFullscreenEnabled?: boolean;
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};
type WebkitElement = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };

const doc = () => document as WebkitDocument;

export function isFullscreenSupported(): boolean {
  return typeof document !== 'undefined' && Boolean(document.fullscreenEnabled || doc().webkitFullscreenEnabled);
}

export function isFullscreen(): boolean {
  return Boolean(document.fullscreenElement || doc().webkitFullscreenElement);
}

/** Enter full screen. Must be called from a click/key handler; never throws. */
export async function enterFullscreen(): Promise<boolean> {
  if (!isFullscreenSupported() || isFullscreen()) return isFullscreen();
  const el = document.documentElement as WebkitElement;
  try {
    if (el.requestFullscreen) await el.requestFullscreen({ navigationUI: 'hide' });
    else await el.webkitRequestFullscreen?.();
  } catch {
    // Refused (no user action, or blocked by the browser): the lock screen offers a button.
  }
  return isFullscreen();
}

/** Leave full screen if active; never throws. */
export async function exitFullscreen(): Promise<void> {
  if (!isFullscreen()) return;
  try {
    if (document.exitFullscreen) await document.exitFullscreen();
    else await doc().webkitExitFullscreen?.();
  } catch {
    // Already left.
  }
}

/** Subscribe to full-screen changes; returns the unsubscribe function. */
export function onFullscreenChange(listener: () => void): () => void {
  document.addEventListener('fullscreenchange', listener);
  document.addEventListener('webkitfullscreenchange', listener);
  return () => {
    document.removeEventListener('fullscreenchange', listener);
    document.removeEventListener('webkitfullscreenchange', listener);
  };
}

/** Keyboard Lock API (Chromium desktop only; only takes effect in full screen). */
type KeyboardLockNavigator = Navigator & { keyboard?: { lock?: (keys?: string[]) => Promise<void>; unlock?: () => void } };

/**
 * Capture every key in full screen, so Esc, Alt+Tab, Ctrl+W, Ctrl+Tab, the Windows key and similar
 * system / browser shortcuts reach the page instead of leaving it. Holding Esc still exits full
 * screen (the browser always keeps that way out). No-op where unsupported; never throws.
 */
export function lockKeyboard(): void {
  void (navigator as KeyboardLockNavigator).keyboard?.lock?.().catch(() => undefined);
}

export function unlockKeyboard(): void {
  try {
    (navigator as KeyboardLockNavigator).keyboard?.unlock?.();
  } catch {
    // Not locked.
  }
}
