// Simple NEAT-style population: elitism, tournament selection, crossover,
// structural mutation. No speciation, which keeps the showcase training
// fast and easy to follow.

import { cloneGenome, createGenome, crossover, mutate } from "./genome.js";

export class Population {
  constructor(cfg, rng, seedGenome = null) {
    this.cfg = cfg;
    this.rng = rng;
    this.generation = 0;
    this.genomes = [];
    for (let i = 0; i < cfg.popSize; i++) {
      if (seedGenome) {
        const g = cloneGenome(seedGenome);
        if (i > 0) {
          mutate(g, cfg, rng);
          mutate(g, cfg, rng);
        }
        this.genomes.push(g);
      } else {
        this.genomes.push(createGenome(rng));
      }
    }
  }

  tournament(ranked) {
    let best = null;
    for (let i = 0; i < 3; i++) {
      const pick = ranked[Math.floor(this.rng() * ranked.length)];
      if (!best || pick.f > best.f) best = pick;
    }
    return best.g;
  }

  evolve(fitnesses) {
    const ranked = this.genomes
      .map((g, i) => ({ g, f: fitnesses[i] }))
      .sort((a, b) => b.f - a.f);
    const eliteCount = Math.max(1, Math.floor(this.cfg.popSize * this.cfg.elitism));
    const next = ranked.slice(0, eliteCount).map((x) => cloneGenome(x.g));
    while (next.length < this.cfg.popSize) {
      const parentA = this.tournament(ranked);
      const parentB = this.tournament(ranked);
      const child =
        this.rng() < this.cfg.crossoverRate
          ? crossover(parentA, parentB, this.rng)
          : cloneGenome(parentA);
      mutate(child, this.cfg, this.rng);
      next.push(child);
    }
    this.genomes = next;
    this.generation += 1;
  }
}
