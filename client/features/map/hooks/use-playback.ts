import { useEffect, useState } from 'react';

/** Playing the whole period takes this long at the first speed, whether it is a week or ten years. */
const WHOLE_MS = 20_000;

/** The point in time that the slider shows, and its movement. Without a choice it stands at the end. */
export function usePlayback(from: number, to: number) {
  const [at, setAt] = useState<number | null>(null);
  const [wanted, setWanted] = useState(false);
  const [speed, setSpeed] = useState(1);
  const moment = at === null ? to : Math.min(Math.max(at, from), to);
  const playing = wanted && moment < to;

  useEffect(() => {
    if (!playing) return;
    const step = ((to - from) / WHOLE_MS) * speed;
    let last: number | null = null;
    let frame = requestAnimationFrame(function tick(now) {
      const passed = last === null ? 0 : now - last;
      last = now;
      setAt((before) => (before === null || before + passed * step >= to ? null : before + passed * step));
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing, from, to, speed]);

  return {
    moment,
    playing,
    speed,
    setSpeed,
    /** Moving the slider by hand stops the playing. */
    moveTo: (next: number | null) => { setWanted(false); setAt(next); },
    /** Playing from the end starts again from the beginning. */
    toggle: () => { setAt(moment >= to ? from : moment); setWanted(!playing); },
  };
}
