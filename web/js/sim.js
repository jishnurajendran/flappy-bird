// Pure Flappy Bird simulation. Mirrors aiver.py's physics and pipe logic,
// with no DOM/pygame dependency so it can run in a Web Worker.
//
// Units are pixels and "frames" (one physics tick per frame), exactly like the
// original pygame loop.

export const GAME = Object.freeze({
  width: 551,
  height: 720,
  groundY: 520,
  skylineHeight: 50,
  birdStartX: 100,
  birdStartY: 250,
  birdWidth: 34,
  birdHeight: 24,
  gravity: 0.5,
  flapVelocity: -7,
  maxFall: 7,
  scrollSpeed: 1,
  pipeWidth: 52,
  pipeImageHeight: 800,
});

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function rng() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rng, min, max) {
  return min + Math.floor(rng() * (max - min + 1));
}

export function distance(ax, ay, bx, by) {
  return Math.hypot(ax - bx, ay - by);
}

export class FlappySim {
  constructor(options = {}) {
    this.gravity = options.gravity ?? GAME.gravity;
    this.gapMin = options.gapMin ?? 110;
    this.gapMax = options.gapMax ?? 150;
    this.timerMin = options.timerMin ?? 180;
    this.timerMax = options.timerMax ?? 250;
    this.scrollSpeed = options.scrollSpeed ?? GAME.scrollSpeed;
    this.maxScore = options.maxScore ?? 50;
    this.maxFrames = options.maxFrames ?? 20000;
    this.seed = options.seed ?? 1;
    this.rng = mulberry32(this.seed);
    this.reset();
  }

  reset() {
    this.rng = mulberry32(this.seed);
    this.bird = {
      x: GAME.birdStartX,
      y: GAME.birdStartY,
      vel: 0,
      flap: false,
      alive: true,
      points: 0,
      imageIndex: 0,
    };
    this.pipes = [];
    this.pipeTimer = 0;
    this.score = 0;
    this.frames = 0;
    this.deadBy = null;
  }

  get alive() {
    return this.bird.alive && this.frames < this.maxFrames;
  }

  get done() {
    return !this.alive || this.score >= this.maxScore;
  }

  birdRect() {
    return {
      left: this.bird.x - GAME.birdWidth / 2,
      right: this.bird.x + GAME.birdWidth / 2,
      top: this.bird.y - GAME.birdHeight / 2,
      bottom: this.bird.y + GAME.birdHeight / 2,
    };
  }

  spawnPipe() {
    const yTop = randInt(this.rng, -600, -480);
    const gap = randInt(this.rng, this.gapMin, this.gapMax);
    const yBottom = yTop + gap + GAME.pipeImageHeight;
    this.pipes.push({ type: "top", x: 550, y: yTop, passed: false });
    this.pipes.push({ type: "bottom", x: 550, y: yBottom, passed: false });
    this.pipeTimer = randInt(this.rng, this.timerMin, this.timerMax);
  }

  // Index of the pipe pair the bird is currently aiming at. Advances only
  // when the bird has fully cleared a pair, matching the original.
  targetPipeIndex() {
    const { pipes, bird } = this;
    if (pipes.length < 2) return 0;
    let index = 0;
    const birdLeft = bird.x - GAME.birdWidth / 2;
    for (let i = 0; i + 1 < pipes.length && i < 5; i += 2) {
      if (birdLeft > pipes[i].x + GAME.pipeWidth) index = i + 2;
    }
    return Math.min(index, pipes.length - 2);
  }

  // The 3 inputs the trained network sees: bird y, distance to the bottom
  // edge of the top pipe, distance to the top edge of the bottom pipe.
  inputs() {
    const { pipes, bird } = this;
    if (pipes.length === 0) {
      return [
        bird.y,
        distance(bird.x, bird.y, 550, 265),
        distance(bird.x, bird.y, 550, 380),
      ];
    }
    const index = this.targetPipeIndex();
    const top = pipes[index];
    const bottom = pipes[index + 1];
    return [
      bird.y,
      distance(bird.x, bird.y, top.x + GAME.pipeWidth, top.y + GAME.pipeImageHeight),
      distance(bird.x, bird.y, bottom.x + GAME.pipeWidth, bottom.y),
    ];
  }

  collides() {
    const b = this.birdRect();
    if (b.bottom >= GAME.groundY) return "ground";
    if (b.top <= GAME.skylineHeight) return "sky";
    for (const p of this.pipes) {
      const px = p.x;
      const py = p.y;
      if (
        b.right > px &&
        b.left < px + GAME.pipeWidth &&
        b.bottom > py &&
        b.top < py + GAME.pipeImageHeight
      ) {
        return "pipe";
      }
    }
    return null;
  }

  // flap: 1 to flap this frame, 0 otherwise. Returns true while the episode
  // continues.
  step(flap) {
    if (!this.alive) return false;
    this.frames += 1;
    const bird = this.bird;

    // --- Bird.update(): animate, gravity, move, flap ---
    bird.imageIndex = (bird.imageIndex + 1) % 30;
    bird.vel += this.gravity;
    if (bird.vel > GAME.maxFall) bird.vel = GAME.maxFall;
    if (bird.y - GAME.birdHeight / 2 < 500) bird.y += Math.trunc(bird.vel);
    if (bird.vel === 0) bird.flap = false;
    if (flap && !bird.flap && bird.y - GAME.birdHeight / 2 > 0 && bird.alive) {
      bird.flap = true;
      bird.vel = GAME.flapVelocity;
    }

    // --- scoring (fixed bird-start x, like the original) ---
    for (const p of this.pipes) {
      if (p.type === "bottom" && GAME.birdStartX > p.x + GAME.pipeWidth / 2 && !p.passed) {
        p.passed = true;
        bird.points += 1;
        this.score += 1;
      }
    }

    // --- collision ---
    const hit = this.collides();
    if (hit) {
      bird.alive = false;
      this.deadBy = hit;
      return false;
    }

    // --- move pipes and cull ---
    for (const p of this.pipes) p.x -= this.scrollSpeed;
    this.pipes = this.pipes.filter((p) => p.x > GAME.birdStartX - 200);

    // --- spawn ---
    if (this.pipeTimer <= 0 && bird.alive) this.spawnPipe();
    this.pipeTimer -= 1;

    return this.alive;
  }

  fitness() {
    // Pipes dominate; surviving frames break ties between birds that all die
    // on the first pipe.
    return this.score * 100 + this.frames * 0.1;
  }
}

export class FlappyPopulationSim {
  constructor(entries, options = {}) {
    this.gravity = options.gravity ?? GAME.gravity;
    this.gapMin = options.gapMin ?? 110;
    this.gapMax = options.gapMax ?? 150;
    this.timerMin = options.timerMin ?? 180;
    this.timerMax = options.timerMax ?? 250;
    this.scrollSpeed = options.scrollSpeed ?? GAME.scrollSpeed;
    this.maxScore = options.maxScore ?? 50;
    this.maxFrames = options.maxFrames ?? 20000;
    this.seed = options.seed ?? 1;
    this.rng = mulberry32(this.seed);

    this.birds = entries.map((e, i) => ({
      id: i,
      genomeIndex: e.genomeIndex ?? i,
      net: e.net,
      model: e.model ?? null,
      isElite: Boolean(e.isElite),
      x: GAME.birdStartX,
      y: GAME.birdStartY,
      vel: 0,
      flap: false,
      alive: true,
      score: 0,
      frames: 0,
      fitness: 0,
      imageIndex: i % 30,
      deadBy: null,
      lastOutput: 0,
      lastInputs: [GAME.birdStartY, 450, 450],
    }));

    this.pipes = [];
    this.pipeTimer = 0;
    this.score = 0;
    this.frames = 0;
    this.aliveCount = this.birds.length;
    this.totalCount = this.birds.length;
    this.recentDeaths = [];
    this.leader = this.birds[0] ?? null;
  }

  get done() {
    return this.aliveCount === 0 || this.frames >= this.maxFrames || this.score >= this.maxScore;
  }

  setPhysics({ gravity, gapMin, gapMax }) {
    if (gravity !== undefined) this.gravity = gravity;
    if (gapMin !== undefined) this.gapMin = gapMin;
    if (gapMax !== undefined) this.gapMax = gapMax;
  }

  spawnPipe() {
    const yTop = randInt(this.rng, -600, -480);
    const gap = randInt(this.rng, this.gapMin, this.gapMax);
    const yBottom = yTop + gap + GAME.pipeImageHeight;
    this.pipes.push({ type: "top", x: 550, y: yTop, passed: false });
    this.pipes.push({ type: "bottom", x: 550, y: yBottom, passed: false });
    this.pipeTimer = randInt(this.rng, this.timerMin, this.timerMax);
  }

  targetPipeIndex() {
    const { pipes } = this;
    if (pipes.length < 2) return 0;
    let index = 0;
    const birdLeft = GAME.birdStartX - GAME.birdWidth / 2;
    for (let i = 0; i + 1 < pipes.length && i < 5; i += 2) {
      if (birdLeft > pipes[i].x + GAME.pipeWidth) index = i + 2;
    }
    return Math.min(index, pipes.length - 2);
  }

  inputsForBird(bird, topPipe, bottomPipe) {
    if (!topPipe || !bottomPipe) {
      return [
        bird.y,
        distance(bird.x, bird.y, 550, 265),
        distance(bird.x, bird.y, 550, 380),
      ];
    }
    return [
      bird.y,
      distance(bird.x, bird.y, topPipe.x + GAME.pipeWidth, topPipe.y + GAME.pipeImageHeight),
      distance(bird.x, bird.y, bottomPipe.x + GAME.pipeWidth, bottomPipe.y),
    ];
  }

  collidesBird(bird) {
    const left = bird.x - GAME.birdWidth / 2;
    const right = bird.x + GAME.birdWidth / 2;
    const top = bird.y - GAME.birdHeight / 2;
    const bottom = bird.y + GAME.birdHeight / 2;
    if (bottom >= GAME.groundY) return "ground";
    if (top <= GAME.skylineHeight) return "sky";
    for (const p of this.pipes) {
      const px = p.x;
      const py = p.y;
      if (
        right > px &&
        left < px + GAME.pipeWidth &&
        bottom > py &&
        top < py + GAME.pipeImageHeight
      ) {
        return "pipe";
      }
    }
    return null;
  }

  finishFitness() {
    for (const bird of this.birds) {
      bird.fitness = bird.score * 100 + bird.frames * 0.1;
    }
  }

  step() {
    if (this.done) {
      this.finishFitness();
      return false;
    }
    this.frames += 1;

    let topPipe = null;
    let bottomPipe = null;
    if (this.pipes.length >= 2) {
      const idx = this.targetPipeIndex();
      topPipe = this.pipes[idx];
      bottomPipe = this.pipes[idx + 1];
    }

    for (const bird of this.birds) {
      if (!bird.alive) continue;
      const inputs = this.inputsForBird(bird, topPipe, bottomPipe);
      const out = bird.net.activate(inputs)[0];
      bird.lastInputs = inputs;
      bird.lastOutput = out;

      bird.imageIndex = (bird.imageIndex + 1) % 30;
      bird.vel += this.gravity;
      if (bird.vel > GAME.maxFall) bird.vel = GAME.maxFall;
      if (bird.y - GAME.birdHeight / 2 < 500) bird.y += Math.trunc(bird.vel);
      if (bird.vel === 0) bird.flap = false;
      if (out > 0.5 && !bird.flap && bird.y - GAME.birdHeight / 2 > 0 && bird.alive) {
        bird.flap = true;
        bird.vel = GAME.flapVelocity;
      }
    }

    for (const p of this.pipes) {
      if (p.type === "bottom" && GAME.birdStartX > p.x + GAME.pipeWidth / 2 && !p.passed) {
        p.passed = true;
        this.score += 1;
      }
    }

    let nextLeader = null;
    let bestDeadOrAlive = this.leader;
    for (const bird of this.birds) {
      if (!bird.alive) {
        if (!bestDeadOrAlive || bird.fitness > bestDeadOrAlive.fitness) {
          bestDeadOrAlive = bird;
        }
        continue;
      }
      bird.score = this.score;
      bird.frames = this.frames;
      bird.fitness = bird.score * 100 + bird.frames * 0.1;

      const hit = this.collidesBird(bird);
      if (hit) {
        bird.alive = false;
        bird.deadBy = hit;
        this.aliveCount -= 1;
        this.recentDeaths.push({ x: bird.x, y: bird.y, age: 0, isElite: bird.isElite });
        if (this.recentDeaths.length > 32) this.recentDeaths.shift();
        if (!bestDeadOrAlive || bird.fitness > bestDeadOrAlive.fitness) {
          bestDeadOrAlive = bird;
        }
      } else if (!nextLeader) {
        nextLeader = bird;
      }
    }
    this.leader = nextLeader ?? bestDeadOrAlive;

    for (let i = this.recentDeaths.length - 1; i >= 0; i--) {
      this.recentDeaths[i].age += 1;
      if (this.recentDeaths[i].age > 18) this.recentDeaths.splice(i, 1);
    }

    for (const p of this.pipes) p.x -= this.scrollSpeed;
    this.pipes = this.pipes.filter((p) => p.x > GAME.birdStartX - 200);

    if (this.pipeTimer <= 0 && this.aliveCount > 0) this.spawnPipe();
    this.pipeTimer -= 1;

    if (this.done) this.finishFitness();
    return !this.done;
  }

  liveSummary() {
    let bestFitness = 0;
    let fitnessSum = 0;
    let scoreSum = 0;
    for (const bird of this.birds) {
      fitnessSum += bird.fitness;
      scoreSum += bird.score;
      if (bird.fitness > bestFitness) bestFitness = bird.fitness;
    }
    const n = Math.max(1, this.birds.length);
    return {
      aliveCount: this.aliveCount,
      totalCount: this.totalCount,
      currentScore: this.score,
      bestFitness,
      avgFitness: fitnessSum / n,
      avgScore: scoreSum / n,
    };
  }
}
