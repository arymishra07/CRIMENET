import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePlayback } from '@/features/map/hooks/use-playback';

const [FROM, TO] = [Date.parse('2016-12-23T00:00:00Z'), Date.parse('2026-12-23T00:00:00Z')];

beforeEach(() => { vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] }); });
afterEach(() => { vi.useRealTimers(); });

describe('letting the incidents appear in their order', () => {
  it('takes about 20 seconds for ten years, and stops at the end', () => {
    const { result } = renderHook(() => usePlayback(FROM, TO));
    expect(result.current).toMatchObject({ moment: TO, playing: false });
    act(() => result.current.toggle());
    expect(result.current).toMatchObject({ moment: FROM, playing: true });
    act(() => { vi.advanceTimersByTime(10_000); });
    expect((result.current.moment - FROM) / (TO - FROM)).toBeCloseTo(0.5, 1);
    act(() => { vi.advanceTimersByTime(11_000); });
    expect(result.current).toMatchObject({ moment: TO, playing: false });
  });

  it('stops when the slider is moved by hand', () => {
    const { result } = renderHook(() => usePlayback(FROM, TO));
    act(() => result.current.toggle());
    act(() => result.current.moveTo(FROM + 1000));
    act(() => { vi.advanceTimersByTime(5000); });
    expect(result.current).toMatchObject({ moment: FROM + 1000, playing: false });
  });
});
