// Tiny dependency-free line chart for training progress.

export class TrainingChart {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
  }

  draw(history) {
    const { ctx, canvas } = this;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "rgba(8,14,24,0.55)";
    ctx.fillRect(0, 0, w, h);

    const pad = { left: 34, right: 10, top: 12, bottom: 20 };
    const plotW = w - pad.left - pad.right;
    const plotH = h - pad.top - pad.bottom;
    const data = history.slice(-240);
    const max = Math.max(5, ...data.map((d) => Math.max(d.bestScore, d.avgScore)));

    ctx.strokeStyle = "rgba(255,255,255,0.09)";
    ctx.fillStyle = "rgba(255,255,255,0.45)";
    ctx.font = "10px ui-monospace, monospace";
    ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const y = pad.top + (plotH * i) / 4;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(w - pad.right, y);
      ctx.stroke();
      const value = Math.round((max * (4 - i)) / 4);
      ctx.fillText(String(value), 4, y + 3);
    }

    if (data.length < 2) {
      ctx.fillText("waiting for generations…", pad.left + 8, pad.top + plotH / 2);
      return;
    }

    const xAt = (i) => pad.left + (plotW * i) / (data.length - 1);
    const yAt = (v) => pad.top + plotH - (plotH * Math.min(v, max)) / max;

    const line = (key, color) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      data.forEach((d, i) => {
        const x = xAt(i);
        const y = yAt(d[key]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
    };
    line("avgScore", "rgba(148,163,184,0.8)");
    line("bestScore", "#4ade80");

    ctx.fillStyle = "#4ade80";
    ctx.fillText("best", w - 74, pad.top + 10);
    ctx.fillStyle = "rgba(148,163,184,0.9)";
    ctx.fillText("avg", w - 40, pad.top + 10);
  }
}
