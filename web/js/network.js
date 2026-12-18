// Feed-forward network runtime. Consumes the portable model JSON produced by
// export_model.py or by the in-browser NEAT trainer.

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// neat-python 2.x sigmoid: 1 / (1 + exp(-clamp(scale * z, -60, 60))).
export function sigmoid(z, scale = 1) {
  const s = clamp(scale * z, -60, 60);
  return 1 / (1 + Math.exp(-s));
}

function aggregate(node, values) {
  if (node.aggregation === "sum" || !node.aggregation) {
    return values.reduce((a, b) => a + b, 0);
  }
  if (node.aggregation === "mean") {
    return values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
  }
  throw new Error(`unsupported aggregation: ${node.aggregation}`);
}

function activateNode(node, sum) {
  const z = (node.bias ?? 0) + (node.response ?? 1) * sum;
  if (!node.activation || node.activation === "sigmoid") {
    return sigmoid(z, node.activationScale ?? 1);
  }
  throw new Error(`unsupported activation: ${node.activation}`);
}

export class Network {
  constructor(model) {
    this.inputIds = model.meta.input_ids;
    this.outputIds = model.meta.output_ids;
    this.nodes = new Map(model.nodes.map((n) => [n.id, n]));
    this.incoming = new Map();
    for (const id of this.nodes.keys()) this.incoming.set(id, []);
    for (const c of model.connections) {
      if (!this.incoming.has(c.to)) continue;
      this.incoming.get(c.to).push(c);
    }
    this.order = this.topoOrder();
  }

  topoOrder() {
    const indegree = new Map();
    const outgoing = new Map();
    for (const id of this.nodes.keys()) {
      indegree.set(id, 0);
      outgoing.set(id, []);
    }
    for (const [to, conns] of this.incoming) {
      for (const c of conns) {
        if (this.nodes.has(c.from)) {
          indegree.set(to, indegree.get(to) + 1);
          outgoing.get(c.from).push(to);
        }
      }
    }
    const queue = [...this.nodes.keys()].filter((id) => indegree.get(id) === 0);
    const order = [];
    while (queue.length) {
      const id = queue.shift();
      order.push(id);
      for (const next of outgoing.get(id)) {
        indegree.set(next, indegree.get(next) - 1);
        if (indegree.get(next) === 0) queue.push(next);
      }
    }
    if (order.length !== this.nodes.size) throw new Error("network has a cycle");
    return order;
  }

  activate(inputs) {
    const values = new Map();
    this.inputIds.forEach((id, i) => values.set(id, inputs[i] ?? 0));
    for (const id of this.order) {
      const node = this.nodes.get(id);
      const parts = [];
      for (const c of this.incoming.get(id)) {
        if (values.has(c.from)) parts.push(values.get(c.from) * c.weight);
      }
      values.set(id, activateNode(node, aggregate(node, parts)));
    }
    return this.outputIds.map((id) => values.get(id));
  }

  activateWithTrace(inputs) {
    const values = new Map();
    this.inputIds.forEach((id, i) => values.set(id, inputs[i] ?? 0));
    for (const id of this.order) {
      const node = this.nodes.get(id);
      const parts = [];
      for (const c of this.incoming.get(id)) {
        if (values.has(c.from)) parts.push(values.get(c.from) * c.weight);
      }
      values.set(id, activateNode(node, aggregate(node, parts)));
    }
    return {
      outputs: this.outputIds.map((id) => values.get(id)),
      values,
    };
  }
}
