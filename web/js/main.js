// UI controller: live multi-bird neuroevolution loop, telemetry HUD,
// live chart & brain visualizer, and interactive controls.

import { FlappySim, FlappyPopulationSim, mulberry32 } from "./sim.js";
import { Network } from "./network.js";
import { Population } from "./population.js";
import { genomeToModel, modelToGenome, networkFor, resetInnovations } from "./genome.js";
import { Renderer } from "./renderer.js";
import { TrainingChart } from "./chart.js";
import { NetworkVisualizer } from "./netviz.js";

const $ = (id) => document.getElementById(id);
const STEP_MS = 1000 / 60;

const DEFAULT_PLAY_CONFIG = {
  gravity: 0.5,
  gapMin: 110,
  gapMax: 150,
  maxScore: Infinity,
};

const PRESETS = {
  classic: {
    seedSource: "scratch",
    popSize: 60,
    maxScore: 50,
    gap: 130,
    gravity: 0.5,
    weightMutateRate: 80,
    addConnectionRate: 12,
    addNodeRate: 5,
    elitism: 10,
    speed: 2,
  },
  fast: {
    seedSource: "scratch",
    popSize: 100,
    maxScore: 30,
    gap: 140,
    gravity: 0.5,
    weightMutateRate: 90,
    addConnectionRate: 18,
    addNodeRate: 8,
    elitism: 10,
    speed: 5,
  },
  hard: {
    seedSource: "scratch",
    popSize: 80,
    maxScore: 50,
    gap: 105,
    gravity: 0.6,
    weightMutateRate: 80,
    addConnectionRate: 14,
    addNodeRate: 6,
    elitism: 10,
    speed: 2,
  },
  finetune: {
    seedSource: "saved",
    popSize: 60,
    maxScore: 50,
    gap: 130,
    gravity: 0.5,
    weightMutateRate: 45,
    addConnectionRate: 6,
    addNodeRate: 2,
    elitism: 15,
    speed: 2,
  },
};

const renderer = new Renderer($("game"));
const chart = new TrainingChart($("chart"));
const netViz = new NetworkVisualizer($("netCanvas"));

const state = {
  mode: "train", // "train" | "play"
  savedModel: null,
  champion: null,
  running: true,
  speed: 2, // 1 | 2 | 5 | 20 | "max"
  sensors: true,
  flockView: "all", // "all" | "top15" | "leader"
  chartMetric: "pipes", // "pipes" | "fitness"
  playSource: "saved", // "saved" | "champion"

  // Training state
  trainConfig: {
    seedSource: "scratch",
    popSize: 60,
    maxScore: 50,
    gap: 130,
    gravity: 0.5,
    weightMutateRate: 0.8,
    biasMutateRate: 0.5,
    weightPower: 0.5,
    toggleRate: 0.02,
    addConnectionRate: 0.12,
    addNodeRate: 0.05,
    crossoverRate: 0.75,
    elitism: 0.1,
  },
  runSalt: 1,
  population: null,
  popSim: null,
  history: [],

  // Play state
  playSim: null,
  playNet: null,
  playModel: null,
  playRestartDelay: 0,

  // Timing & telemetry
  lastFrame: performance.now(),
  accumulator: 0,
  fpsSmoothed: 60,
  ticksThisWindow: 0,
  perfUpdated: 0,
  uiUpdated: 0,
  toastTimer: null,
};

const randomSeed = () => (Math.random() * 0xffffffff) >>> 0;

function showToast(text, duration = 2200) {
  const el = $("stageToast");
  el.textContent = text;
  el.classList.add("is-visible");
  if (state.toastTimer) clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    el.classList.remove("is-visible");
  }, duration);
}

function setSegmentedActive(containerSelector, attr, value) {
  const root = document.querySelector(containerSelector);
  if (!root) return;
  for (const btn of root.querySelectorAll(".seg-btn")) {
    const active = btn.dataset[attr] === String(value);
    btn.classList.toggle("is-active", active);
    if (btn.getAttribute("role") === "tab") {
      btn.setAttribute("aria-selected", String(active));
    }
  }
}

function setSliderValue(id, value) {
  const input = $(id);
  if (!input) return;
  input.value = value;
  updateSliderFill(input);
  input.dispatchEvent(new Event("sync"));
}

function updateSliderFill(input) {
  const min = Number(input.min);
  const max = Number(input.max);
  const val = Number(input.value);
  const pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
  input.style.setProperty("--pct", `${pct.toFixed(1)}%`);
}

function updateNeatSummary() {
  const w = Math.round(state.trainConfig.weightMutateRate * 100);
  const c = Math.round(state.trainConfig.addConnectionRate * 100);
  const n = Math.round(state.trainConfig.addNodeRate * 100);
  $("neatSummary").textContent = `${w}% · ${c}% · ${n}%`;
}

// ---------------------------------------------------------------- Training lifecycle

function makePopulationConfig() {
  const c = state.trainConfig;
  return {
    popSize: c.popSize,
    weightMutateRate: c.weightMutateRate,
    biasMutateRate: c.biasMutateRate,
    weightPower: c.weightPower,
    toggleRate: c.toggleRate,
    addConnectionRate: c.addConnectionRate,
    addNodeRate: c.addNodeRate,
    crossoverRate: c.crossoverRate,
    elitism: c.elitism,
  };
}

function spawnCurrentGeneration() {
  const pop = state.population;
  const c = state.trainConfig;
  const seed = ((pop.generation * 7919 + state.runSalt + 13) >>> 0) || 1;
  const eliteCount =
    pop.generation === 0
      ? c.seedSource === "saved" && state.savedModel
        ? 1
        : 0
      : Math.max(1, Math.floor(pop.genomes.length * pop.cfg.elitism));

  const entries = pop.genomes.map((g, i) => ({
    genomeIndex: i,
    net: networkFor(g),
    model: genomeToModel(g),
    isElite: i < eliteCount,
  }));

  state.popSim = new FlappyPopulationSim(entries, {
    gravity: c.gravity,
    gapMin: Math.max(60, c.gap - 20),
    gapMax: c.gap + 20,
    maxScore: c.maxScore,
    maxFrames: 20000,
    seed,
  });
}

function initTrainingPopulation({ toast = "Flock evolved from scratch" } = {}) {
  resetInnovations();
  state.runSalt = randomSeed();
  const rng = mulberry32(state.runSalt);
  const useSaved = state.trainConfig.seedSource === "saved" && state.savedModel;
  const seedGenome = useSaved ? modelToGenome(state.savedModel) : null;

  state.population = new Population(makePopulationConfig(), rng, seedGenome);
  state.history = [];
  state.champion = null;
  $("playChampionTab").disabled = true;

  spawnCurrentGeneration();
  updateStatusPill();
  syncTelemetry(true);
  if (toast) showToast(toast);
}

function completeGeneration() {
  const pop = state.population;
  const sim = state.popSim;
  if (!pop || !sim) return;

  sim.finishFitness();
  const birds = sim.birds;
  const fitnesses = new Array(birds.length);
  let bestIdx = 0;
  let fitnessSum = 0;
  let scoreSum = 0;

  for (let i = 0; i < birds.length; i++) {
    const b = birds[i];
    fitnesses[i] = b.fitness;
    if (pop.genomes[i]) pop.genomes[i].fitness = b.fitness;
    fitnessSum += b.fitness;
    scoreSum += b.score;
    if (b.fitness > birds[bestIdx].fitness) bestIdx = i;
  }

  const bestBird = birds[bestIdx];
  const bestScore = bestBird.score;
  const avgScore = scoreSum / birds.length;
  const bestFitness = bestBird.fitness;
  const avgFitness = fitnessSum / birds.length;

  const prevRecord = state.champion ? state.champion.score : -1;
  if (!state.champion || bestFitness > state.champion.fitness) {
    state.champion = {
      fitness: bestFitness,
      score: bestScore,
      model: genomeToModel(pop.genomes[bestIdx]),
      seed: sim.seed,
      generation: pop.generation,
    };
    $("playChampionTab").disabled = false;
  }

  state.history.push({
    generation: pop.generation,
    bestScore,
    avgScore,
    best: bestFitness,
    avg: avgFitness,
  });

  // Apply latest population & NEAT settings cleanly between generations.
  pop.cfg = makePopulationConfig();
  pop.evolve(fitnesses);
  spawnCurrentGeneration();

  if (bestScore > prevRecord && bestScore > 0) {
    showToast(`Gen ${pop.generation - 1} · New record: ${bestScore} pipes`);
  } else if (pop.generation % 5 === 0) {
    showToast(`Generation ${pop.generation} · Best so far ${Math.max(0, prevRecord)} pipes`);
  }

  updateStatusPill();
  syncTelemetry(true);
}

function skipGeneration() {
  if (state.mode !== "train" || !state.popSim) return;
  let guard = 0;
  while (!state.popSim.done && guard < 25000) {
    state.popSim.step();
    guard += 1;
  }
  completeGeneration();
}

// ---------------------------------------------------------------- Play lifecycle

function startPlaySimulation(source = state.playSource) {
  state.playSource = source;
  setSegmentedActive("#playSourceControl", "source", source);
  const model =
    source === "champion" && state.champion ? state.champion.model : state.savedModel;
  if (!model) return;

  state.playModel = model;
  state.playNet = new Network(model);
  state.playSim = new FlappySim({
    gravity: DEFAULT_PLAY_CONFIG.gravity,
    gapMin: DEFAULT_PLAY_CONFIG.gapMin,
    gapMax: DEFAULT_PLAY_CONFIG.gapMax,
    seed: randomSeed(),
    maxScore: Infinity,
  });
  state.playRestartDelay = 0;

  const hiddenCount = Math.max(0, model.nodes.length - model.meta.output_ids.length);
  $("playModelName").textContent =
    source === "champion" && state.champion
      ? `Champion (Gen ${state.champion.generation})`
      : "flapper.dat";
  $("playModelTopo").textContent = `${hiddenCount} hidden · ${model.connections.length} conns`;
  $("playModelScore").textContent =
    source === "champion" && state.champion
      ? `${state.champion.score} pipes`
      : model.meta?.fitness
        ? `fitness ${Math.round(model.meta.fitness)}`
        : "pre-trained";

  syncTelemetry(true);
}

function stepPlayTick() {
  if (!state.playSim) return;
  if (state.playSim.done) {
    state.playRestartDelay += 1;
    if (state.playRestartDelay > 40) {
      startPlaySimulation(state.playSource);
    }
    return;
  }
  const out = state.playNet.activate(state.playSim.inputs())[0];
  state.playSim.step(out > 0.5 ? 1 : 0);
  state.ticksThisWindow += 1;
}

// ---------------------------------------------------------------- Frame & Telemetry

function stepTrainingFrame(dt) {
  if (!state.popSim) return;
  if (state.speed === "max") {
    const startMs = performance.now();
    let gensCompleted = 0;
    while (performance.now() - startMs < 10 && gensCompleted < 3) {
      state.popSim.step();
      state.ticksThisWindow += 1;
      if (state.popSim.done) {
        completeGeneration();
        gensCompleted += 1;
      }
    }
    return;
  }

  state.accumulator += dt;
  const maxStepFrames = Math.min(4, Math.ceil(state.speed));
  let frameTicks = 0;
  const ticksPerStep = Number(state.speed) || 1;
  while (state.accumulator >= STEP_MS && frameTicks < maxStepFrames) {
    for (let k = 0; k < ticksPerStep; k++) {
      state.popSim.step();
      state.ticksThisWindow += 1;
      if (state.popSim.done) {
        completeGeneration();
        break;
      }
    }
    state.accumulator -= STEP_MS;
    frameTicks += 1;
  }
  if (frameTicks === maxStepFrames) state.accumulator = 0;
}

function stepPlayFrame(dt) {
  if (!state.playSim) return;
  const mult = state.speed === "max" ? 12 : Number(state.speed) || 1;
  state.accumulator += dt;
  let frameTicks = 0;
  while (state.accumulator >= STEP_MS && frameTicks < 4) {
    for (let k = 0; k < mult; k++) stepPlayTick();
    state.accumulator -= STEP_MS;
    frameTicks += 1;
  }
  if (frameTicks === 4) state.accumulator = 0;
}

function updateStatusPill() {
  const pill = $("livePill");
  const text = $("livePillText");
  pill.classList.remove("is-running", "is-paused", "is-play");

  if (state.mode === "play") {
    pill.classList.add(state.running ? "is-play" : "is-paused");
    if (state.running) pill.classList.add("is-running");
    const label = state.playSource === "champion" ? "CHAMPION" : "SAVED MODEL";
    text.textContent = state.running ? `${label} · LIVE` : `${label} · PAUSED`;
    $("toggleRunBtn").textContent = state.running ? "Pause" : "Resume";
    $("playPauseBtn").textContent = state.running ? "Pause" : "Resume";
    return;
  }

  const gen = state.population ? state.population.generation : 0;
  if (state.running) {
    pill.classList.add("is-running");
    text.textContent = `EVOLVING · GEN ${gen}`;
  } else {
    pill.classList.add("is-paused");
    text.textContent = `PAUSED · GEN ${gen}`;
  }
  $("toggleRunBtn").textContent = state.running ? "Pause" : "Resume";
}

function syncTelemetry(forceDom = false) {
  const now = performance.now();
  const shouldDom = forceDom || now - state.uiUpdated > 60;

  if (state.mode === "train" && state.popSim && state.population) {
    const summary = state.popSim.liveSummary();
    const gen = state.population.generation;
    const livePoint = {
      generation: gen,
      bestScore: summary.currentScore,
      avgScore: summary.avgScore,
      best: summary.bestFitness,
      avg: summary.avgFitness,
    };

    chart.draw(state.history, livePoint);

    const leader = state.popSim.leader;
    if (leader && leader.net && leader.model) {
      const trace = leader.net.activateWithTrace(leader.lastInputs);
      netViz.draw(leader.model, trace);
      const out = trace.outputs[0] ?? 0;
      const flapping = out > 0.5;
      if (shouldDom) {
        const hiddenCount = Math.max(
          0,
          leader.model.nodes.length - leader.model.meta.output_ids.length
        );
        $("brainTitle").textContent = "Leader Brain";
        $("s-topo").textContent = `${hiddenCount} hidden · ${leader.model.connections.length} conns`;
        const badge = $("flapBadge");
        badge.textContent = flapping ? "FLAP" : "GLIDE";
        badge.classList.toggle("is-flapping", flapping);
      }
    }

    if (shouldDom) {
      state.uiUpdated = now;
      const ratio = summary.totalCount ? summary.aliveCount / summary.totalCount : 0;
      const pct = Math.round(ratio * 100);
      $("hud-gen").textContent = gen;
      $("hud-score").textContent = summary.currentScore;
      $("hud-alive").textContent = `${summary.aliveCount} / ${summary.totalCount}`;

      const bar = $("hud-alive-bar");
      bar.style.width = `${pct}%`;
      bar.style.backgroundColor =
        ratio > 0.3 ? "var(--accent)" : ratio > 0.1 ? "var(--gold)" : "var(--danger)";

      $("s-gen").textContent = gen;
      $("s-alive").textContent = `${summary.aliveCount}/${summary.totalCount}`;
      $("s-best").textContent = summary.currentScore;
      const record = Math.max(summary.currentScore, state.champion ? state.champion.score : 0);
      $("s-champion").textContent = `Rec ${record}`;
      $("s-avg").textContent = summary.avgScore.toFixed(1);
    }
  } else if (state.mode === "play" && state.playSim && state.playNet && state.playModel) {
    chart.draw(state.history, null);
    const trace = state.playNet.activateWithTrace(state.playSim.inputs());
    netViz.draw(state.playModel, trace);
    const out = trace.outputs[0] ?? 0;
    const flapping = out > 0.5;

    if (shouldDom) {
      state.uiUpdated = now;
      $("hud-gen").textContent =
        state.playSource === "champion" && state.champion ? state.champion.generation : "Pre";
      $("hud-score").textContent = state.playSim.score;
      $("s-gen").textContent =
        state.playSource === "champion" && state.champion ? state.champion.generation : "Pre";
      $("s-alive").textContent = state.playSim.bird.alive ? "1/1" : "0/1";
      $("s-best").textContent = state.playSim.score;
      $("s-champion").textContent = state.champion ? `Rec ${state.champion.score}` : "Model";
      $("s-avg").textContent = Number(state.playSim.score).toFixed(1);

      const hiddenCount = Math.max(
        0,
        state.playModel.nodes.length - state.playModel.meta.output_ids.length
      );
      $("brainTitle").textContent =
        state.playSource === "champion" ? "Champion Brain" : "Saved Model Brain";
      $("s-topo").textContent = `${hiddenCount} hidden · ${state.playModel.connections.length} conns`;
      const badge = $("flapBadge");
      badge.textContent = flapping ? "FLAP" : "GLIDE";
      badge.classList.toggle("is-flapping", flapping);
    }
  }
}

function frame(now) {
  const dt = Math.min(120, now - state.lastFrame);
  state.lastFrame = now;

  if (state.running) {
    if (state.mode === "train") stepTrainingFrame(dt);
    else stepPlayFrame(dt);
  }

  if (state.mode === "train" && state.popSim) {
    renderer.drawPopulation(state.popSim, {
      showSensors: state.sensors,
      flockView: state.flockView,
    });
  } else if (state.mode === "play" && state.playSim) {
    renderer.draw(state.playSim, {
      showSensors: state.sensors,
      showCanvasScore: false,
    });
  }

  syncTelemetry(false);

  if (now - state.perfUpdated > 500) {
    const fps = 1000 / Math.max(1, dt);
    state.fpsSmoothed = state.fpsSmoothed * 0.7 + fps * 0.3;
    const elapsedSec = Math.max(0.1, (now - state.perfUpdated) / 1000);
    const tps = Math.round(state.ticksThisWindow / elapsedSec);
    $("perfLabel").textContent = state.running
      ? `${Math.round(state.fpsSmoothed)} fps · ${tps} ticks/s`
      : `${Math.round(state.fpsSmoothed)} fps · paused`;
    state.ticksThisWindow = 0;
    state.perfUpdated = now;
  }

  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------- Controls wiring

function setMode(mode) {
  state.mode = mode;
  state.accumulator = 0;
  setSegmentedActive("#modeControl", "mode", mode);
  if (state.toastTimer) clearTimeout(state.toastTimer);
  $("stageToast").classList.remove("is-visible");

  const isTrain = mode === "train";
  $("trainPanel").hidden = !isTrain;
  $("playPanel").hidden = isTrain;
  $("trainTransport").hidden = !isTrain;
  $("playTransport").hidden = isTrain;
  $("flockViewControl").hidden = !isTrain;
  $("playSourceControl").hidden = isTrain;
  $("hudAliveWrap").hidden = !isTrain;
  $("hudGenChip").querySelector("span").textContent = isTrain ? "GEN" : "MODEL";

  if (!isTrain && !state.playSim && state.savedModel) {
    startPlaySimulation(state.playSource);
  }
  updateStatusPill();
  syncTelemetry(true);
}

function setSpeed(speed) {
  state.speed = speed === "max" ? "max" : Number(speed);
  state.accumulator = 0;
  setSegmentedActive("#speedControl", "speed", speed);
}

function toggleRunning() {
  state.running = !state.running;
  state.accumulator = 0;
  updateStatusPill();
}

function applyPreset(name) {
  const p = PRESETS[name];
  if (!p) return;
  setSegmentedActive("#presetControl", "preset", name);

  state.trainConfig.seedSource = p.seedSource;
  state.trainConfig.popSize = p.popSize;
  state.trainConfig.maxScore = p.maxScore;
  state.trainConfig.gap = p.gap;
  state.trainConfig.gravity = p.gravity;
  state.trainConfig.weightMutateRate = p.weightMutateRate / 100;
  state.trainConfig.addConnectionRate = p.addConnectionRate / 100;
  state.trainConfig.addNodeRate = p.addNodeRate / 100;
  state.trainConfig.elitism = p.elitism / 100;

  setSegmentedActive("#seedControl", "seed", p.seedSource);
  setSegmentedActive("#popSizeControl", "pop", p.popSize);
  setSegmentedActive("#maxScoreControl", "cap", p.maxScore);
  setSpeed(p.speed);

  setSliderValue("gap", p.gap);
  setSliderValue("gravity", p.gravity);
  setSliderValue("weightMutateRate", p.weightMutateRate);
  setSliderValue("addConnectionRate", p.addConnectionRate);
  setSliderValue("addNodeRate", p.addNodeRate);
  setSliderValue("elitism", p.elitism);
  updateNeatSummary();

  state.running = true;
  initTrainingPopulation({ toast: `${name[0].toUpperCase() + name.slice(1)} preset started` });
}

function bindSlider(id, format, onValue) {
  const input = $(id);
  const output = $(`v-${id}`);
  const render = (notify) => {
    const val = Number(input.value);
    output.textContent = format(val);
    updateSliderFill(input);
    if (notify) onValue(val);
  };
  input.addEventListener("input", () => render(true));
  input.addEventListener("sync", () => render(false));
  render(false);
}

function wireControls() {
  // Mode tabs
  for (const btn of document.querySelectorAll("#modeControl .seg-btn")) {
    btn.addEventListener("click", () => setMode(btn.dataset.mode));
  }

  // Transport
  $("toggleRunBtn").addEventListener("click", toggleRunning);
  $("playPauseBtn").addEventListener("click", toggleRunning);
  $("skipGenBtn").addEventListener("click", skipGeneration);
  $("resetBtn").addEventListener("click", () => {
    state.running = true;
    initTrainingPopulation({ toast: "Population reset" });
  });
  $("replayBtn").addEventListener("click", () => startPlaySimulation(state.playSource));

  // Speed
  for (const btn of document.querySelectorAll("#speedControl .seg-btn")) {
    btn.addEventListener("click", () => setSpeed(btn.dataset.speed));
  }

  // Sensors toggle
  $("sensorsBtn").addEventListener("click", () => {
    state.sensors = !state.sensors;
    const btn = $("sensorsBtn");
    btn.classList.toggle("is-active", state.sensors);
    btn.setAttribute("aria-pressed", String(state.sensors));
  });

  // Flock view
  for (const btn of document.querySelectorAll("#flockViewControl .seg-btn")) {
    btn.addEventListener("click", () => {
      state.flockView = btn.dataset.view;
      setSegmentedActive("#flockViewControl", "view", state.flockView);
    });
  }

  // Play source
  for (const btn of document.querySelectorAll("#playSourceControl .seg-btn")) {
    btn.addEventListener("click", () => {
      if (btn.disabled) return;
      startPlaySimulation(btn.dataset.source);
    });
  }

  // Fine-tune button in play panel
  $("fineTuneBtn").addEventListener("click", () => {
    setMode("train");
    applyPreset("finetune");
  });

  // Chart metric
  for (const btn of document.querySelectorAll("#chartMetricControl .seg-btn")) {
    btn.addEventListener("click", () => {
      state.chartMetric = btn.dataset.metric;
      setSegmentedActive("#chartMetricControl", "metric", state.chartMetric);
      chart.setMetric(state.chartMetric);
    });
  }

  // Presets
  for (const btn of document.querySelectorAll("#presetControl .seg-btn")) {
    btn.addEventListener("click", () => applyPreset(btn.dataset.preset));
  }

  // Seed source
  for (const btn of document.querySelectorAll("#seedControl .seg-btn")) {
    btn.addEventListener("click", () => {
      const seed = btn.dataset.seed;
      if (seed === "saved" && !state.savedModel) {
        showToast("model.json not available");
        return;
      }
      state.trainConfig.seedSource = seed;
      setSegmentedActive("#seedControl", "seed", seed);
      setSegmentedActive("#presetControl", "preset", "");
      state.running = true;
      initTrainingPopulation({
        toast: seed === "saved" ? "Seeding flock from flapper.dat" : "Fresh flock from scratch",
      });
    });
  }

  // Flock size
  for (const btn of document.querySelectorAll("#popSizeControl .seg-btn")) {
    btn.addEventListener("click", () => {
      state.trainConfig.popSize = Number(btn.dataset.pop);
      setSegmentedActive("#popSizeControl", "pop", btn.dataset.pop);
      setSegmentedActive("#presetControl", "preset", "");
      showToast(`Flock size -> ${state.trainConfig.popSize} next generation`);
    });
  }

  // Score cap
  for (const btn of document.querySelectorAll("#maxScoreControl .seg-btn")) {
    btn.addEventListener("click", () => {
      const cap = btn.dataset.cap === "Infinity" ? Infinity : Number(btn.dataset.cap);
      state.trainConfig.maxScore = cap;
      if (state.popSim) state.popSim.maxScore = cap;
      setSegmentedActive("#maxScoreControl", "cap", btn.dataset.cap);
      setSegmentedActive("#presetControl", "preset", "");
    });
  }

  // Physics sliders (apply live!)
  bindSlider(
    "gap",
    (v) => `${v} px`,
    (v) => {
      state.trainConfig.gap = v;
      setSegmentedActive("#presetControl", "preset", "");
      if (state.popSim) {
        state.popSim.setPhysics({
          gapMin: Math.max(60, v - 20),
          gapMax: v + 20,
        });
      }
    }
  );

  bindSlider(
    "gravity",
    (v) => v.toFixed(2),
    (v) => {
      state.trainConfig.gravity = v;
      setSegmentedActive("#presetControl", "preset", "");
      if (state.popSim) state.popSim.setPhysics({ gravity: v });
    }
  );

  // NEAT tuning sliders
  bindSlider(
    "weightMutateRate",
    (v) => `${v}%`,
    (v) => {
      state.trainConfig.weightMutateRate = v / 100;
      setSegmentedActive("#presetControl", "preset", "");
      updateNeatSummary();
    }
  );

  bindSlider(
    "addConnectionRate",
    (v) => `${v}%`,
    (v) => {
      state.trainConfig.addConnectionRate = v / 100;
      setSegmentedActive("#presetControl", "preset", "");
      updateNeatSummary();
    }
  );

  bindSlider(
    "addNodeRate",
    (v) => `${v}%`,
    (v) => {
      state.trainConfig.addNodeRate = v / 100;
      setSegmentedActive("#presetControl", "preset", "");
      updateNeatSummary();
    }
  );

  bindSlider(
    "elitism",
    (v) => `${v}%`,
    (v) => {
      state.trainConfig.elitism = v / 100;
      setSegmentedActive("#presetControl", "preset", "");
    }
  );

  updateNeatSummary();

  // Keyboard shortcuts
  window.addEventListener("keydown", (e) => {
    const tag = e.target?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (e.code === "Space") {
      e.preventDefault();
      toggleRunning();
    } else if (e.key === "1") setSpeed(1);
    else if (e.key === "2") setSpeed(2);
    else if (e.key === "3") setSpeed(5);
    else if (e.key === "4") setSpeed(20);
    else if (e.key === "5") setSpeed("max");
    else if ((e.key === "n" || e.key === "N") && state.mode === "train") skipGeneration();
    else if (e.key === "s" || e.key === "S") $("sensorsBtn").click();
  });
}

async function init() {
  wireControls();
  await renderer.load();

  try {
    const res = await fetch("model.json");
    if (res.ok) state.savedModel = await res.json();
  } catch (err) {
    console.warn("could not load model.json", err);
  }

  initTrainingPopulation({ toast: "Evolving 60 birds live" });
  requestAnimationFrame(frame);
}

init();
