interface ConfettiPiece {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rot: number;
  vrot: number;
  color: string;
  shape: 'circle' | 'rect';
}

export class ConfettiCanvas {
  private canvas: HTMLCanvasElement;
  private rafId = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
  }

  launch(): void {
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = window.innerWidth;
    const H = window.innerHeight;
    this.canvas.width = W * dpr;
    this.canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const colors = ['#19a7b0', '#f4a261', '#e76f51', '#ffd166', '#52b788', '#38bdf8', '#f472b6'];
    const pieces: ConfettiPiece[] = Array.from({ length: 130 }, () => ({
      x: Math.random() * W,
      y: -20 - Math.random() * H * 0.45,
      vx: (Math.random() - 0.5) * 3.4,
      vy: 2.6 + Math.random() * 4.2,
      size: 7 + Math.random() * 8,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 0.16,
      color: colors[Math.floor(Math.random() * colors.length)],
      shape: Math.random() < 0.3 ? 'circle' : 'rect',
    }));

    const start = performance.now();
    cancelAnimationFrame(this.rafId);

    const frame = (now: number) => {
      ctx.clearRect(0, 0, W, H);
      const elapsed = now - start;
      let alive = false;
      for (const p of pieces) {
        p.x += p.vx + Math.sin(now * 0.003 + p.rot) * 0.6;
        p.y += p.vy;
        p.rot += p.vrot;
        if (p.y < H + 30) alive = true;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.globalAlpha = elapsed > 2800 ? Math.max(0, 1 - (elapsed - 2800) / 1000) : 1;
        if (p.shape === 'circle') {
          ctx.beginPath();
          ctx.arc(0, 0, p.size * 0.5, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillRect(-p.size / 2, -p.size * 0.35, p.size, p.size * 0.7);
        }
        ctx.restore();
      }
      if (alive && elapsed < 4000) {
        this.rafId = requestAnimationFrame(frame);
      } else {
        ctx.clearRect(0, 0, W, H);
      }
    };

    this.rafId = requestAnimationFrame(frame);
  }
}
