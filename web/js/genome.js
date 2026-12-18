// Minimal NEAT-style genome: nodes + weighted connections with innovation
// numbers, structural mutation, and crossover.

import { Network } from "./network.js";

export const INPUT_IDS = [-1, -2, -3];
export const OUTPUT_IDS = [0];

let nextNodeId = 1;
let nextInnovation = 1;
const innovationMap = new Map();

export function resetInnovations() {
  nextNodeId = Math.max(1, ...OUTPUT_IDS.map((id) => id + 1));
  nextInnovation = 1;
  innovationMap.clear();
}

function innovationFor(from, to) {
  const key = `${from}>${to}`;
  if (!innovationMap.has(key)) innovationMap.set(key, nextInnovation++);
  return innovationMap.get(key);
}

function gaussian(rng) {
  let u = 0;
  let v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export function randomWeight(rng, range = 1) {
  return (rng() * 2 - 1) * range;
}

export function newNode(id, rng) {
  return {
    id,
    bias: randomWeight(rng, 1),
    response: 1,
    activation: "sigmoid",
    activationScale: 1,
    aggregation: "sum",
  };
}

export function addConnection(genome, from, to, weight, enabled = true) {
  const key = `${from}>${to}`;
  genome.connections.set(key, {
    from,
    to,
    weight,
    enabled,
    innovation: innovationFor(from, to),
  });
}

export function createGenome(rng) {
  const nodes = new Map();
  for (const id of OUTPUT_IDS) nodes.set(id, newNode(id, rng));
  const genome = { nodes, connections: new Map(), fitness: 0 };
  for (const from of INPUT_IDS) {
    for (const to of OUTPUT_IDS) addConnection(genome, from, to, randomWeight(rng), true);
  }
  return genome;
}

export function cloneGenome(g) {
  const nodes = new Map();
  for (const [id, n] of g.nodes) nodes.set(id, { ...n });
  const connections = new Map();
  for (const [key, c] of g.connections) connections.set(key, { ...c });
  return { nodes, connections, fitness: g.fitness ?? 0 };
}

function hasPath(genome, from, to) {
  const stack = [from];
  const seen = new Set();
  while (stack.length) {
    const current = stack.pop();
    if (current === to) return true;
    if (seen.has(current)) continue;
    seen.add(current);
    for (const c of genome.connections.values()) {
      if (c.enabled && c.from === current) stack.push(c.to);
    }
  }
  return false;
}

function addRandomConnection(genome, rng) {
  const sources = [...INPUT_IDS, ...[...genome.nodes.keys()].filter((id) => !OUTPUT_IDS.includes(id))];
  const targets = [...genome.nodes.keys()];
  for (let attempt = 0; attempt < 20; attempt++) {
    const from = sources[Math.floor(rng() * sources.length)];
    const to = targets[Math.floor(rng() * targets.length)];
    if (from === to) continue;
    if (from >= 0 && hasPath(genome, to, from)) continue; // would cycle
    const key = `${from}>${to}`;
    if (genome.connections.has(key)) continue;
    addConnection(genome, from, to, randomWeight(rng), true);
    return true;
  }
  return false;
}

function addRandomNode(genome, rng) {
  const enabled = [...genome.connections.values()].filter((c) => c.enabled);
  if (!enabled.length) return false;
  const conn = enabled[Math.floor(rng() * enabled.length)];
  conn.enabled = false;
  const id = nextNodeId++;
  genome.nodes.set(id, newNode(id, rng));
  addConnection(genome, conn.from, id, 1, true);
  addConnection(genome, id, conn.to, conn.weight, true);
  return true;
}

export function mutate(genome, cfg, rng) {
  for (const c of genome.connections.values()) {
    if (rng() < cfg.weightMutateRate) {
      if (rng() < 0.9) c.weight += gaussian(rng) * cfg.weightPower;
      else c.weight = randomWeight(rng);
      c.weight = Math.max(-30, Math.min(30, c.weight));
    }
  }
  for (const n of genome.nodes.values()) {
    if (rng() < cfg.biasMutateRate) {
      n.bias += gaussian(rng) * 0.5;
      n.bias = Math.max(-30, Math.min(30, n.bias));
    }
  }
  if (rng() < cfg.toggleRate && genome.connections.size) {
    const all = [...genome.connections.values()];
    const c = all[Math.floor(rng() * all.length)];
    c.enabled = !c.enabled;
  }
  if (rng() < cfg.addConnectionRate) addRandomConnection(genome, rng);
  if (rng() < cfg.addNodeRate) addRandomNode(genome, rng);
  genome.fitness = 0;
}

export function crossover(a, b, rng) {
  const [fitter, other] = (a.fitness ?? 0) >= (b.fitness ?? 0) ? [a, b] : [b, a];
  const child = { nodes: new Map(), connections: new Map(), fitness: 0 };
  for (const [id, n] of fitter.nodes) child.nodes.set(id, { ...n });
  for (const [key, ca] of fitter.connections) {
    const cb = other.connections.get(key);
    const chosen = cb && rng() < 0.5 ? cb : ca;
    const copy = { ...chosen };
    if (!copy.enabled && rng() < 0.25) copy.enabled = true;
    child.connections.set(key, copy);
    if (copy.from >= 0 && !child.nodes.has(copy.from)) {
      const source = fitter.nodes.get(copy.from) ?? other.nodes.get(copy.from);
      if (source) child.nodes.set(copy.from, { ...source });
    }
    if (copy.to >= 0 && !child.nodes.has(copy.to)) {
      const target = fitter.nodes.get(copy.to) ?? other.nodes.get(copy.to);
      if (target) child.nodes.set(copy.to, { ...target });
    }
  }
  if (child.connections.size === 0) addConnection(child, INPUT_IDS[0], OUTPUT_IDS[0], randomWeight(rng), true);
  return child;
}

export function genomeToModel(g) {
  return {
    meta: {
      inputs: INPUT_IDS.length,
      outputs: OUTPUT_IDS.length,
      input_ids: INPUT_IDS,
      output_ids: OUTPUT_IDS,
    },
    nodes: [...g.nodes.values()].map((n) => ({
      id: n.id,
      bias: n.bias,
      response: n.response ?? 1,
      activation: n.activation ?? "sigmoid",
      activationScale: n.activationScale ?? 1,
      aggregation: n.aggregation ?? "sum",
    })),
    connections: [...g.connections.values()]
      .filter((c) => c.enabled)
      .map((c) => ({ from: c.from, to: c.to, weight: c.weight })),
  };
}

export function modelToGenome(model) {
  const nodes = new Map();
  let maxId = 0;
  for (const n of model.nodes) {
    nodes.set(n.id, {
      id: n.id,
      bias: n.bias ?? 0,
      response: n.response ?? 1,
      activation: n.activation ?? "sigmoid",
      activationScale: n.activationScale ?? 1,
      aggregation: n.aggregation ?? "sum",
    });
    maxId = Math.max(maxId, n.id);
  }
  const genome = { nodes, connections: new Map(), fitness: 0 };
  for (const c of model.connections) {
    addConnection(genome, c.from, c.to, c.weight, true);
    maxId = Math.max(maxId, c.from, c.to);
  }
  nextNodeId = Math.max(nextNodeId, maxId + 1);
  return genome;
}

export function networkFor(g) {
  return new Network(genomeToModel(g));
}
