import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FullscreenLock } from '@/components/FullscreenLock';

/** Simulate a browser with (or without) the Fullscreen API. */
function stubFullscreen(supported: boolean) {
  let element: Element | null = null;
  Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, get: () => supported });
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => element });
  const request = vi.fn(async () => {
    element = document.documentElement;
    document.dispatchEvent(new Event('fullscreenchange'));
  });
  document.documentElement.requestFullscreen = request;
  const leave = () => {
    element = null;
    document.dispatchEvent(new Event('fullscreenchange'));
  };
  return { request, leave };
}

afterEach(() => {
  Reflect.deleteProperty(document, 'fullscreenEnabled');
  Reflect.deleteProperty(document, 'fullscreenElement');
});

function renderLocked() {
  render(
    <MemoryRouter initialEntries={['/register']}>
      <Routes>
        <Route element={<FullscreenLock />}>
          <Route path="/register" element={<input aria-label="Full name" defaultValue="Asha" />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

describe('FullscreenLock', () => {
  it('covers the page until the student is in full screen, and again whenever they leave it — keeping what they typed', async () => {
    const fs = stubFullscreen(true);
    renderLocked();
    expect(screen.getByRole('dialog', { name: 'Full screen required' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Full name' })).toBeNull(); // hidden from use behind the lock

    await userEvent.click(screen.getByRole('button', { name: 'Continue in full screen' }));
    expect(fs.request).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog', { name: 'Full screen required' })).toBeNull();
    const input = screen.getByRole('textbox', { name: 'Full name' });
    await userEvent.type(input, ' Kumar');

    act(() => fs.leave()); // Esc
    expect(screen.getByRole('dialog', { name: 'Full screen required' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Continue in full screen' }));
    expect(screen.getByRole('textbox', { name: 'Full name' })).toHaveValue('Asha Kumar'); // page stayed mounted
  });

  it('locks the keyboard (Esc, Alt+Tab, …) while in full screen and releases it when the lock ends', async () => {
    const fs = stubFullscreen(true);
    const lock = vi.fn(async () => undefined);
    const unlock = vi.fn();
    Object.defineProperty(navigator, 'keyboard', { configurable: true, value: { lock, unlock } });
    try {
      const { unmount } = render(
        <MemoryRouter initialEntries={['/assessment/s1']}>
          <Routes>
            <Route element={<FullscreenLock />}>
              <Route path="/assessment/s1" element={<p>Question 1</p>} />
            </Route>
          </Routes>
        </MemoryRouter>,
      );
      expect(lock).not.toHaveBeenCalled(); // not in full screen yet
      await userEvent.click(screen.getByRole('button', { name: 'Continue in full screen' }));
      expect(fs.request).toHaveBeenCalled();
      expect(lock).toHaveBeenCalledWith();
      unmount(); // e.g. submitted: the student leaves the locked pages
      expect(unlock).toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(navigator, 'keyboard');
    }
  });

  it('never blocks devices without full-screen support (e.g. iPhone Safari)', () => {
    stubFullscreen(false);
    renderLocked();
    expect(screen.queryByRole('dialog', { name: 'Full screen required' })).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Full name' })).toBeInTheDocument();
  });
});
