// Training worker: evaluates a population headlessly and evolves it, posting
// generation stats plus the champion network so the UI can replay it live.

import { FlappySim, mulberry32 } from "./sim.js";
import { genomeToModel, modelToGenome, networkFor, resetInnovations } from "./genome.js";
import { Population } from "./population.js";

let running = false;
let runToken = 0;

function evaluate(genome, simCfg, seeds, maxScore) {
  const net = networkFor(genome);
  let fitness = 0;
  let bestScore = 0;
  for (const seed of seeds) {
    const sim = new FlappySim({ ...simCfg, seed, maxScore });
    while (!sim.done) {
      const out = net.activate(sim.inputs())[0];
      sim.step(out > 0.5 ? 1 : 0);
    }
    fitness += sim.fitness();
    bestScore = Math.max(bestScore, sim.score);
  }
  fitness /= seeds.length;
  genome.fitness = fitness;
  return { fitness, score: bestScore };
}

function cloneModel(model) {
  return model ? JSON.parse(JSON.stringify(model)) : null;
}

async function train(config) {
  const token = ++runToken;
  running = true;
  resetInnovations();
  const rng = mulberry32(config.rngSeed ?? ((Date.now() ^ (Math.random() * 0xffffffff)) >>> 0));
  const seedGenome = config.seedModel ? modelToGenome(config.seedModel) : null;
  const pop = new Population(config, rng, seedGenome);
  const simCfg = {
    gravity: config.gravity,
    gapMin: config.gapMin,
    gapMax: config.gapMax,
    maxScore: config.maxScore,
    maxFrames: config.maxFrames,
  };
  let champion = null;

  while (running && token === runToken) {
    const seeds = [];
    for (let i = 0; i < config.episodes; i++) {
      seeds.push(((pop.generation * 7919 + i * 104729 + 13) >>> 0) || 1);
    }
    const results = pop.genomes.map((g) => evaluate(g, simCfg, seeds, config.maxScore));

    let bestIdx = 0;
    let fitnessSum = 0;
    let scoreSum = 0;
    for (let i = 0; i < results.length; i++) {
      fitnessSum += results[i].fitness;
      scoreSum += results[i].score;
      if (results[i].fitness > results[bestIdx].fitness) bestIdx = i;
    }
    const best = results[bestIdx];
    const bestGenome = pop.genomes[bestIdx];
    if (!champion || best.fitness > champion.fitness) {
      champion = {
        fitness: best.fitness,
        score: best.score,
        model: genomeToModel(bestGenome),
        seed: seeds[0],
        generation: pop.generation,
      };
    }

    self.postMessage({
      type: "generation",
      generation: pop.generation,
      best: best.fitness,
      avg: fitnessSum / results.length,
      bestScore: best.score,
      avgScore: scoreSum / results.length,
      champion: {
        ...champion,
        model: cloneModel(champion.model),
      },
      live: {
        model: genomeToModel(bestGenome),
        seed: seeds[0],
        fitness: best.fitness,
        score: best.score,
      },
      nodes: bestGenome.nodes.size,
      connections: [...bestGenome.connections.values()].filter((c) => c.enabled).length,
    });

    pop.evolve(results.map((r) => r.fitness));
    // Yield so a stop message can be handled between generations.
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  if (token === runToken) self.postMessage({ type: "stopped" });
}

self.onmessage = (event) => {
  const msg = event.data;
  if (msg.type === "start") {
    running = false;
    train(msg.config);
  } else if (msg.type === "stop") {
    running = false;
  }
};
