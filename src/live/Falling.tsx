import { useEffect, useRef } from "react";

/** Rain or snow falling between the map and the panels. Faint, so the map stays readable. */
export function Falling({ rain, snow, dark }: { rain: number; snow: number; dark: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current!;
    const c = canvas.getContext("2d")!;
    const scale = Math.min(devicePixelRatio, 2);
    let w = 0;
    let h = 0;
    const fit = new ResizeObserver(() => {
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      canvas.width = w * scale;
      canvas.height = h * scale;
    });
    fit.observe(canvas);

    // Fractions of the screen, so that a resize moves nothing. `near` is 0 far away, 1 close by.
    const flakes = Array.from({ length: 260 }, () => ({ x: Math.random(), y: Math.random(), near: Math.random(), sway: Math.random() * 6.28 }));
    const tone = dark ? "210 222 240" : snow ? "255 255 255" : "62 84 112";
    let frame = 0;
    let last = 0;
    const draw = (t: number) => {
      frame = requestAnimationFrame(draw);
      // 30 frames a second is plenty, and leaves the rest to the map.
      if (t - last < 30) return;
      const dt = Math.min(0.1, (t - last) / 1000);
      last = t;
      c.setTransform(scale, 0, 0, scale, 0, 0);
      c.clearRect(0, 0, w, h);
      c.lineCap = "round";
      if (snow) {
        c.lineWidth = 0.75;
        c.strokeStyle = "rgb(96 118 150 / 0.55)";
      }
      const amount = Math.max(rain, snow) * Math.min(1, (w * h) / 900_000 + 0.25);
      for (const f of flakes.slice(0, Math.round(flakes.length * amount))) {
        const speed = snow ? 35 + 55 * f.near : 650 + 500 * f.near;
        f.y += (speed * dt) / h;
        f.x += ((snow ? 14 * Math.sin(t / 1400 + f.sway) : -0.16 * speed) * dt) / w;
        if (f.y > 1.03) {
          f.y = -0.03;
          f.x = Math.random() * 1.1;
        }
        if (f.x < -0.02) f.x += 1.04;
        const x = f.x * w;
        const y = f.y * h;
        c.beginPath();
        if (snow) {
          c.fillStyle = `rgb(${tone} / ${0.45 + 0.45 * f.near})`;
          c.arc(x, y, 1 + 1.8 * f.near, 0, 6.28);
          c.fill();
          // White on a white city needs an edge.
          if (!dark) c.stroke();
        } else {
          const long = 9 + 13 * f.near;
          c.strokeStyle = `rgb(${tone} / ${0.24 + 0.26 * f.near})`;
          c.lineWidth = 0.8 + 0.6 * f.near;
          c.moveTo(x, y);
          c.lineTo(x + 0.16 * long, y - long);
          c.stroke();
        }
      }
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      fit.disconnect();
    };
  }, [rain, snow, dark]);

  return <canvas className="falling" ref={ref} aria-hidden />;
}
