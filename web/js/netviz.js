// Live neural network topology & activation visualizer.

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

const INPUT_LABELS = {
  [-1]: "Bird Y",
  [-2]: "Top Pipe",
  [-3]: "Bot Pipe",
};

export class NetworkVisualizer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
  }

  syncSize() {
    const { canvas } = this;
    const rect = canvas.getBoundingClientRect();
    const cssW = Math.max(240, Math.round(rect.width || canvas.clientWidth || 380));
    const cssH = Math.max(115, Math.round(rect.height || canvas.clientHeight || 138));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    return { w: cssW, h: cssH, dpr };
  }

  computeLayers(model) {
    const inputIds = model.meta.input_ids;
    const outputIds = model.meta.output_ids;
    const allNodeIds = model.nodes.map((n) => n.id);
    const hiddenIds = allNodeIds.filter((id) => !outputIds.includes(id));

    const layerOf = new Map();
    for (const id of inputIds) layerOf.set(id, 0);

    const incoming = new Map();
    for (const id of allNodeIds) incoming.set(id, []);
    for (const c of model.connections) {
      if (incoming.has(c.to)) incoming.get(c.to).push(c.from);
    }

    // Longest-path relaxation for hidden nodes
    for (const id of hiddenIds) layerOf.set(id, 1);
    for (let iter = 0; iter < hiddenIds.length + 2; iter++) {
      for (const id of hiddenIds) {
        let best = 1;
        for (const from of incoming.get(id) ?? []) {
          if (layerOf.has(from)) best = Math.max(best, layerOf.get(from) + 1);
        }
        layerOf.set(id, best);
      }
    }

    let maxHiddenLayer = 0;
    for (const id of hiddenIds) {
      maxHiddenLayer = Math.max(maxHiddenLayer, layerOf.get(id) ?? 1);
    }
    const outputLayer = maxHiddenLayer + 1;
    for (const id of outputIds) layerOf.set(id, outputLayer);

    const layers = Array.from({ length: outputLayer + 1 }, () => []);
    for (const id of inputIds) layers[0].push(id);
    for (const id of hiddenIds) layers[layerOf.get(id)].push(id);
    for (const id of outputIds) layers[outputLayer].push(id);

    return layers;
  }

  draw(model, trace = null) {
    const { ctx } = this;
    const { w, h, dpr } = this.syncSize();
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = "rgba(6, 11, 20, 0.72)";
    ctx.fillRect(0, 0, w, h);

    if (!model) {
      ctx.fillStyle = "rgba(148, 163, 184, 0.55)";
      ctx.font = "11px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.fillText("Waiting for network…", 16, h / 2);
      ctx.restore();
      return;
    }

    const layers = this.computeLayers(model);
    const padLeft = 68;
    const padRight = 92;
    const padY = 18;
    const usableW = Math.max(60, w - padLeft - padRight);
    const usableH = Math.max(40, h - padY * 2);

    const pos = new Map();
    const numLayers = layers.length;
    for (let li = 0; li < numLayers; li++) {
      const ids = layers[li];
      const x = numLayers === 1 ? padLeft + usableW / 2 : padLeft + (usableW * li) / (numLayers - 1);
      for (let ni = 0; ni < ids.length; ni++) {
        const y =
          ids.length === 1
            ? padY + usableH / 2
            : padY + (usableH * (ni + 0.5)) / ids.length;
        pos.set(ids[ni], { x, y });
      }
    }

    // Draw connections
    for (const c of model.connections) {
      const a = pos.get(c.from);
      const b = pos.get(c.to);
      if (!a || !b) continue;
      const absW = Math.abs(c.weight);
      const alpha = clamp(0.28 + absW * 0.25, 0.25, 0.92);
      ctx.strokeStyle =
        c.weight >= 0
          ? `rgba(74, 222, 128, ${alpha.toFixed(2)})`
          : `rgba(251, 113, 133, ${alpha.toFixed(2)})`;
      ctx.lineWidth = clamp(absW * 0.95, 0.9, 3.4);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }

    const outputId = model.meta.output_ids[0];
    const values = trace?.values;
    const outputVal = trace?.outputs?.[0] ?? 0;

    ctx.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace";

    for (const [id, p] of pos) {
      const isInput = id < 0;
      const isOutput = id === outputId;
      const r = isOutput ? 10 : isInput ? 7.5 : 7;
      let fill = "#0f172a";
      let stroke = "#64748b";

      if (isInput) {
        const raw = values ? values.get(id) ?? 0 : 0;
        const norm = clamp(raw / 520, 0, 1);
        fill = `rgba(56, 189, 248, ${(0.22 + norm * 0.72).toFixed(2)})`;
        stroke = "#38bdf8";
      } else if (isOutput) {
        const active = outputVal > 0.5;
        if (active) {
          ctx.save();
          ctx.fillStyle = "rgba(74, 222, 128, 0.25)";
          ctx.beginPath();
          ctx.arc(p.x, p.y, r + 5, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
          fill = "#4ade80";
          stroke = "#bbf7d0";
        } else {
          fill = "#1e293b";
          stroke = "#64748b";
        }
      } else {
        const act = values ? clamp(values.get(id) ?? 0, 0, 1) : 0.5;
        fill = `rgba(167, 139, 250, ${(0.2 + act * 0.75).toFixed(2)})`;
        stroke = "#a78bfa";
      }

      ctx.fillStyle = fill;
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.75;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      if (isInput) {
        ctx.fillStyle = "#94a3b8";
        ctx.textAlign = "right";
        ctx.fillText(INPUT_LABELS[id] ?? `In ${id}`, p.x - 13, p.y + 3.5);
      } else if (isOutput) {
        ctx.textAlign = "left";
        ctx.fillStyle = outputVal > 0.5 ? "#4ade80" : "#94a3b8";
        ctx.font = "600 10.5px ui-monospace, SFMono-Regular, Menlo, monospace";
        ctx.fillText(`${outputVal > 0.5 ? "FLAP" : "GLIDE"} ${outputVal.toFixed(2)}`, p.x + 15, p.y + 3.5);
        ctx.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace";
      }
    }

    ctx.restore();
  }
}
