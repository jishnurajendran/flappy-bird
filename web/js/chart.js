// HiDPI interactive line chart for live and generational evolution progress.

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export class TrainingChart {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.metric = "pipes"; // "pipes" | "fitness"
    this.hoverIndex = null;
    this.lastHistory = [];
    this.lastLivePoint = null;
    this.pointsMeta = [];

    canvas.addEventListener("mousemove", (e) => {
      if (!this.pointsMeta.length) return;
      const rect = canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      let nearestIdx = 0;
      let nearestDist = Infinity;
      for (let i = 0; i < this.pointsMeta.length; i++) {
        const d = Math.abs(this.pointsMeta[i].x - x);
        if (d < nearestDist) {
          nearestDist = d;
          nearestIdx = i;
        }
      }
      this.hoverIndex = nearestDist <= 28 ? nearestIdx : null;
      this.draw(this.lastHistory, this.lastLivePoint);
    });

    canvas.addEventListener("mouseleave", () => {
      if (this.hoverIndex !== null) {
        this.hoverIndex = null;
        this.draw(this.lastHistory, this.lastLivePoint);
      }
    });
  }

  setMetric(metric) {
    this.metric = metric === "fitness" ? "fitness" : "pipes";
    this.draw(this.lastHistory, this.lastLivePoint);
  }

  syncSize() {
    const { canvas } = this;
    const rect = canvas.getBoundingClientRect();
    const cssW = Math.max(240, Math.round(rect.width || canvas.clientWidth || 380));
    const cssH = Math.max(140, Math.round(rect.height || canvas.clientHeight || 168));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    return { w: cssW, h: cssH, dpr };
  }

  draw(history = [], livePoint = null) {
    this.lastHistory = history;
    this.lastLivePoint = livePoint;

    const { ctx } = this;
    const { w, h, dpr } = this.syncSize();
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = "rgba(6, 11, 20, 0.72)";
    ctx.fillRect(0, 0, w, h);

    const pad = { left: 38, right: 14, top: 14, bottom: 22 };
    const plotW = Math.max(40, w - pad.left - pad.right);
    const plotH = Math.max(40, h - pad.top - pad.bottom);

    const isPipes = this.metric === "pipes";
    const getBest = (d) => (isPipes ? d.bestScore : d.best);
    const getAvg = (d) => (isPipes ? d.avgScore : d.avg);

    const completed = history.slice(-119).map((d, idx) => ({
      ...d,
      generation: d.generation ?? Math.max(0, history.length - Math.min(119, history.length) + idx),
      isLive: false,
    }));

    const points = [...completed];
    if (livePoint) {
      points.push({ ...livePoint, isLive: true });
    }

    // All-time record across entire run
    let record = 0;
    for (const d of history) record = Math.max(record, getBest(d));
    if (livePoint) record = Math.max(record, getBest(livePoint));

    const maxData = points.reduce((m, d) => Math.max(m, getBest(d), getAvg(d)), 0);
    const max = isPipes ? Math.max(5, Math.ceil(maxData * 1.12)) : Math.max(100, Math.ceil(maxData * 1.12));

    // Horizontal grid & Y ticks
    ctx.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const y = pad.top + (plotH * i) / 4;
      ctx.strokeStyle = "rgba(148, 163, 184, 0.1)";
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(w - pad.right, y);
      ctx.stroke();

      const val = (max * (4 - i)) / 4;
      const label = val >= 1000 ? `${(val / 1000).toFixed(1)}k` : String(Math.round(val));
      ctx.fillStyle = "rgba(148, 163, 184, 0.65)";
      ctx.textAlign = "right";
      ctx.fillText(label, pad.left - 6, y + 3.5);
    }
    ctx.textAlign = "left";

    if (points.length === 0) {
      this.pointsMeta = [];
      ctx.fillStyle = "rgba(148, 163, 184, 0.55)";
      ctx.fillText("Ready to evolve…", pad.left + 8, pad.top + plotH / 2);
      ctx.restore();
      return;
    }

    const xAt = (i) => {
      if (points.length === 1) return pad.left + plotW * 0.5;
      return pad.left + (plotW * i) / (points.length - 1);
    };
    const yAt = (v) => pad.top + plotH - (plotH * clamp(v, 0, max)) / max;

    // Record dashed reference line
    if (record > 0) {
      const ry = yAt(record);
      ctx.save();
      ctx.strokeStyle = "rgba(251, 191, 36, 0.45)";
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pad.left, ry);
      ctx.lineTo(w - pad.right, ry);
      ctx.stroke();
      ctx.restore();
    }

    // X-axis generation labels
    ctx.fillStyle = "rgba(148, 163, 184, 0.65)";
    const labelCount = Math.min(5, points.length);
    for (let k = 0; k < labelCount; k++) {
      const idx = labelCount === 1 ? 0 : Math.round((k * (points.length - 1)) / (labelCount - 1));
      const p = points[idx];
      const lx = xAt(idx);
      ctx.textAlign = k === 0 && labelCount > 1 ? "left" : k === labelCount - 1 && labelCount > 1 ? "right" : "center";
      ctx.fillText(`G${p.generation}`, lx, h - 6);
    }
    ctx.textAlign = "left";

    // Build point coordinates
    this.pointsMeta = points.map((p, i) => ({
      x: xAt(i),
      yBest: yAt(getBest(p)),
      yAvg: yAt(getAvg(p)),
      point: p,
    }));

    const solidCount = livePoint ? this.pointsMeta.length - 1 : this.pointsMeta.length;

    // Gradient area fill under best line
    if (this.pointsMeta.length >= 2) {
      const grad = ctx.createLinearGradient(0, pad.top, 0, pad.top + plotH);
      grad.addColorStop(0, "rgba(74, 222, 128, 0.22)");
      grad.addColorStop(1, "rgba(74, 222, 128, 0.0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(this.pointsMeta[0].x, pad.top + plotH);
      for (const m of this.pointsMeta) ctx.lineTo(m.x, m.yBest);
      ctx.lineTo(this.pointsMeta[this.pointsMeta.length - 1].x, pad.top + plotH);
      ctx.closePath();
      ctx.fill();
    }

    // Draw completed solid lines
    const drawSegmentSeries = (key, color, width) => {
      if (solidCount >= 2) {
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.lineJoin = "round";
        ctx.lineCap = "round";
        ctx.beginPath();
        for (let i = 0; i < solidCount; i++) {
          const m = this.pointsMeta[i];
          if (i === 0) ctx.moveTo(m.x, m[key]);
          else ctx.lineTo(m.x, m[key]);
        }
        ctx.stroke();
      }
      // Dashed connector to live point
      if (livePoint && solidCount >= 1) {
        const prev = this.pointsMeta[solidCount - 1];
        const curr = this.pointsMeta[solidCount];
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(prev.x, prev[key]);
        ctx.lineTo(curr.x, curr[key]);
        ctx.stroke();
        ctx.restore();
      }
    };

    drawSegmentSeries("yAvg", "rgba(56, 189, 248, 0.85)", 1.75);
    drawSegmentSeries("yBest", "#4ade80", 2.25);

    // Pulsing live dot
    if (livePoint) {
      const curr = this.pointsMeta[this.pointsMeta.length - 1];
      const pulse = 0.5 + 0.5 * Math.sin(performance.now() * 0.008);

      ctx.fillStyle = "#38bdf8";
      ctx.beginPath();
      ctx.arc(curr.x, curr.yAvg, 3, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = `rgba(74, 222, 128, ${(0.18 + pulse * 0.2).toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(curr.x, curr.yBest, 6 + pulse * 4, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#4ade80";
      ctx.beginPath();
      ctx.arc(curr.x, curr.yBest, 3.8, 0, Math.PI * 2);
      ctx.fill();
    }

    // Hover crosshair & tooltip
    if (this.hoverIndex !== null && this.pointsMeta[this.hoverIndex]) {
      const m = this.pointsMeta[this.hoverIndex];
      const p = m.point;

      ctx.save();
      ctx.strokeStyle = "rgba(226, 232, 240, 0.28)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(m.x, pad.top);
      ctx.lineTo(m.x, pad.top + plotH);
      ctx.stroke();

      ctx.fillStyle = "#38bdf8";
      ctx.beginPath();
      ctx.arc(m.x, m.yAvg, 3.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#4ade80";
      ctx.beginPath();
      ctx.arc(m.x, m.yBest, 4.5, 0, Math.PI * 2);
      ctx.fill();

      const bestStr = isPipes ? String(p.bestScore) : Math.round(p.best);
      const avgStr = isPipes ? p.avgScore.toFixed(1) : Math.round(p.avg);
      const label = `Gen ${p.generation}${p.isLive ? " (live)" : ""} · Best ${bestStr} · Avg ${avgStr}`;
      ctx.font = "600 10px ui-monospace, SFMono-Regular, Menlo, monospace";
      const tw = ctx.measureText(label).width + 14;
      const th = 20;
      const tx = clamp(m.x - tw / 2, pad.left, w - pad.right - tw);
      const ty = pad.top + 2;

      ctx.fillStyle = "rgba(8, 13, 24, 0.92)";
      ctx.strokeStyle = "rgba(148, 163, 184, 0.3)";
      ctx.beginPath();
      ctx.roundRect(tx, ty, tw, th, 5);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#e2e8f0";
      ctx.fillText(label, tx + 7, ty + 13.5);
      ctx.restore();
    }

    ctx.restore();
  }
}
