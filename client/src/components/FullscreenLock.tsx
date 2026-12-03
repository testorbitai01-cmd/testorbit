import { useEffect, useState } from 'react';
import { Maximize } from 'lucide-react';
import { Outlet } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { enterFullscreen, isFullscreen, isFullscreenSupported, lockKeyboard, onFullscreenChange, unlockKeyboard } from '@/services/fullscreen';

/**
 * Full-screen lock for the student flow, from "Register for assessment" until the assessment is
 * submitted (registration, device check, instructions and the assessment itself).
 * In full screen the keyboard is locked (Chrome / Edge on computers): Esc, Alt+Tab, Ctrl+W, the
 * Windows key and similar shortcuts no longer work until the assessment is submitted. Browsers
 * still keep a way out (holding Esc), so whenever a student leaves full screen the page is covered
 * until they go back. The page underneath stays mounted: typed registration details, answers
 * and timers are never lost. Devices without full-screen support skip the lock.
 */
export function FullscreenLock() {
  const supported = isFullscreenSupported();
  const [active, setActive] = useState(() => !supported || isFullscreen());
  useEffect(() => {
    if (!supported) return;
    const update = () => setActive(isFullscreen());
    update();
    return onFullscreenChange(update);
  }, [supported]);
  // While in full screen, take over Esc, Alt+Tab, Ctrl+W, the Windows key etc. (released after submission).
  useEffect(() => {
    if (supported && active) lockKeyboard();
    return unlockKeyboard;
  }, [supported, active]);

  const locked = supported && !active;
  return (
    <>
      <div inert={locked} aria-hidden={locked || undefined}>
        <Outlet />
      </div>
      {locked && (
        <div role="dialog" aria-modal="true" aria-labelledby="fullscreen-lock-title" className="fixed inset-0 z-[100] flex items-center justify-center bg-navy-950/95 px-4">
          <div className="max-w-md rounded-2xl bg-white p-6 text-center shadow-xl">
            <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-brand-50 text-brand-700">
              <Maximize className="size-6" />
            </span>
            <h2 id="fullscreen-lock-title" className="mt-4 text-lg font-semibold text-ink">
              Full screen required
            </h2>
            <p className="mt-2 text-sm text-ink-muted">The assessment must be completed in full screen. Your details and answers are kept. Return to full screen to continue.</p>
            <Button className="mt-5 w-full" icon={<Maximize className="size-4" />} onClick={() => void enterFullscreen()}>
              Continue in full screen
            </Button>
          </div>
        </div>
      )}
    </>
  );
}
