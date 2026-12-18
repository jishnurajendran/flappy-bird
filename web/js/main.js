// UI controller: fixed-timestep game loop, mode switching, and the training
// worker bridge.

import { FlappySim } from "./sim.js";
import { Network } from "./network.js";
import { Renderer } from "./renderer.js";
import { TrainingChart } from "./chart.js";

const $ = (id) => document.getElementById(id);
const STEP_MS = 1000 / 60;

const DEFAULT_PLAY_CONFIG = {
  gravity: 0.5,
  gapMin: 110,
  gapMax: 150,
  maxScore: 50,
};

const renderer = new Renderer($("game"));
const chart = new TrainingChart($("chart"));

const state = {
  mode: "play",
  savedModel: null,
  champion: null,
  currentModel: null,
  currentSeed: 1,
  activeConfig: DEFAULT_PLAY_CONFIG,
  replayConfig: DEFAULT_PLAY_CONFIG,
  sim: null,
  net: null,
  sensors: false,
  worker: null,
  training: false,
  history: [],
  pendingReplay: null,
  restartDelay: 0,
  lastFrame: performance.now(),
  accumulator: 0,
  fpsSmoothed: 60,
  fpsUpdated: 0,
};

const randomSeed = () => (Math.random() * 0xffffffff) >>> 0;

function startSimulation(model, seed, config, { replay = false } = {}) {
  state.currentModel = model;
  state.currentSeed = seed;
  state.activeConfig = config;
  state.net = new Network(model);
  state.sim = new FlappySim({
    gravity: config.gravity,
    gapMin: config.gapMin,
    gapMax: config.gapMax,
    seed,
    maxScore: replay ? config.maxScore : Infinity,
  });
  state.restartDelay = 0;
}

function restartEpisode() {
  if (state.mode === "train" && state.champion) {
    startSimulation(state.champion.model, state.champion.seed, state.replayConfig, { replay: true });
  } else if (state.currentModel) {
    startSimulation(state.currentModel, randomSeed(), state.activeConfig);
  }
}

function tick() {
  if (!state.sim) return;
  if (state.sim.done) {
    state.restartDelay += 1;
    if (state.restartDelay > 45) {
      if (state.pendingReplay) {
        const next = state.pendingReplay;
        state.pendingReplay = null;
        startSimulation(next.model, next.seed, state.replayConfig, { replay: true });
      } else {
        restartEpisode();
      }
    }
    return;
  }
  const out = state.net.activate(state.sim.inputs())[0];
  state.sim.step(out > 0.5 ? 1 : 0);
}

function frame(now) {
  const dt = Math.min(120, now - state.lastFrame);
  state.lastFrame = now;
  state.accumulator += dt;
  let steps = 0;
  while (state.accumulator >= STEP_MS && steps < 4) {
    tick();
    state.accumulator -= STEP_MS;
    steps += 1;
  }
  if (steps === 4) state.accumulator = 0;

  if (state.sim) renderer.draw(state.sim, { showSensors: state.sensors });

  if (now - state.fpsUpdated > 500) {
    const fps = 1000 / Math.max(1, dt);
    state.fpsSmoothed = state.fpsSmoothed * 0.7 + fps * 0.3;
    $("fpsLabel").textContent = `${Math.round(state.fpsSmoothed)} fps`;
    state.fpsUpdated = now;
  }
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------- controls

function bindRange(id, format = (v) => v) {
  const input = $(id);
  const label = $(`v-${id}`);
  const update = () => {
    label.textContent = format(input.value);
  };
  input.addEventListener("input", update);
  update();
}

function readTrainingConfig() {
  const gap = Number($("gap").value);
  return {
    popSize: Number($("popSize").value),
    weightMutateRate: Number($("weightMutateRate").value),
    biasMutateRate: 0.5,
    weightPower: 0.5,
    toggleRate: 0.02,
    addConnectionRate: Number($("addConnectionRate").value),
    addNodeRate: Number($("addNodeRate").value),
    crossoverRate: 0.75,
    elitism: 0.1,
    gravity: Number($("gravity").value),
    gapMin: Math.max(60, gap - 20),
    gapMax: gap + 20,
    maxScore: Number($("maxScore").value),
    maxFrames: 20000,
    episodes: Number($("episodes").value),
    rngSeed: randomSeed(),
    seedModel: $("seedModel").checked ? state.savedModel : null,
  };
}

function setMode(mode) {
  state.mode = mode;
  for (const tab of document.querySelectorAll(".tab")) {
    const active = tab.dataset.mode === mode;
    tab.classList.toggle("is-active", active);
    tab.setAttribute("aria-selected", String(active));
  }
  $("playPanel").hidden = mode !== "play";
  $("trainPanel").hidden = mode !== "train";

  if (mode === "play" && state.savedModel) {
    startSimulation(state.savedModel, randomSeed(), DEFAULT_PLAY_CONFIG);
    setBadge("Saved model", false);
    $("status").textContent = "Playing flapper.dat";
  } else if (mode === "train") {
    if (state.champion) {
      startSimulation(state.champion.model, state.champion.seed, state.replayConfig, { replay: true });
      setBadge("Champion", true);
      $("status").textContent = "Replaying champion";
    } else {
      setBadge(state.training ? "Training" : "Trainer", true);
      $("status").textContent = state.training ? "Training…" : "Configure and start";
    }
  }
}

function setBadge(text, training) {
  $("badge").textContent = text;
  $("badge").classList.toggle("train", Boolean(training));
}

function setTrainingUI(running) {
  state.training = running;
  $("startBtn").disabled = running;
  $("stopBtn").disabled = !running;
}

function updateStats(data) {
  $("s-gen").textContent = data.generation;
  $("s-champion").textContent = data.champion.score;
  $("s-best").textContent = data.bestScore;
  $("s-avg").textContent = data.avgScore.toFixed(1);
  $("s-nodes").textContent = data.nodes;
  $("s-conns").textContent = data.connections;
}

function onWorkerMessage(event) {
  const data = event.data;
  if (data.type === "generation") {
    const hadChampion = Boolean(state.champion);
    state.champion = data.champion;
    state.history.push({ bestScore: data.bestScore, avgScore: data.avgScore, best: data.best, avg: data.avg });
    chart.draw(state.history);
    updateStats(data);
    $("playChampionBtn").disabled = false;
    $("status").textContent = `Training · generation ${data.generation}`;
    setBadge("Training", true);
    if (state.mode === "train" && (!hadChampion || state.sim?.maxScore === Infinity)) {
      // First champion, or the canvas is showing an endless play episode:
      // switch to a capped replay right away so queued generations can land.
      startSimulation(data.live.model, data.live.seed, state.replayConfig, { replay: true });
    } else {
      // Queue the latest live bird; it starts when the current replay ends.
      state.pendingReplay = { model: data.live.model, seed: data.live.seed };
    }
  } else if (data.type === "stopped") {
    setTrainingUI(false);
    $("status").textContent = "Training stopped";
    setBadge(state.champion ? "Champion" : "Trainer", true);
  }
}

function ensureWorker() {
  if (state.worker) return;
  state.worker = new Worker(new URL("./trainer-worker.js", import.meta.url), { type: "module" });
  state.worker.onmessage = onWorkerMessage;
  state.worker.onerror = (err) => {
    console.error("training worker error", err);
    $("status").textContent = `Worker error: ${err.message}`;
    setTrainingUI(false);
  };
}

function startTraining() {
  ensureWorker();
  const config = readTrainingConfig();
  state.replayConfig = { ...config };
  state.pendingReplay = null;
  state.history = [];
  chart.draw(state.history);
  $("s-gen").textContent = "0";
  $("s-champion").textContent = "–";
  $("s-best").textContent = "–";
  $("s-avg").textContent = "–";
  $("s-nodes").textContent = "–";
  $("s-conns").textContent = "–";
  setTrainingUI(true);
  setBadge("Training", true);
  $("status").textContent = "Training…";
  state.worker.postMessage({ type: "start", config });
  if (state.mode !== "train") setMode("train");
}

function stopTraining() {
  if (state.worker) state.worker.postMessage({ type: "stop" });
}

function resetTraining() {
  stopTraining();
  state.champion = null;
  state.pendingReplay = null;
  state.history = [];
  chart.draw(state.history);
  $("playChampionBtn").disabled = true;
  for (const id of ["s-gen", "s-champion", "s-best", "s-avg", "s-nodes", "s-conns"]) $(id).textContent = "–";
  setBadge("Trainer", true);
  $("status").textContent = "Trainer reset";
}

function wireControls() {
  for (const tab of document.querySelectorAll(".tab")) {
    tab.addEventListener("click", () => setMode(tab.dataset.mode));
  }
  $("sensors").addEventListener("change", (e) => {
    state.sensors = e.target.checked;
  });
  $("replayBtn").addEventListener("click", () => {
    if (state.currentModel) startSimulation(state.currentModel, randomSeed(), state.activeConfig);
  });
  $("playChampionBtn").addEventListener("click", () => {
    if (!state.champion) return;
    setMode("play");
    startSimulation(state.champion.model, state.champion.seed, state.replayConfig, { replay: true });
    setBadge("Champion", false);
    $("status").textContent = `Champion from generation ${state.champion.generation}`;
  });
  $("startBtn").addEventListener("click", startTraining);
  $("stopBtn").addEventListener("click", stopTraining);
  $("resetBtn").addEventListener("click", resetTraining);

  bindRange("popSize");
  bindRange("weightMutateRate", (v) => Number(v).toFixed(2));
  bindRange("addConnectionRate", (v) => Number(v).toFixed(2));
  bindRange("addNodeRate", (v) => Number(v).toFixed(2));
  bindRange("gravity", (v) => Number(v).toFixed(2));
  bindRange("gap", (v) => v);
  bindRange("episodes");
  bindRange("maxScore");
}

async function init() {
  wireControls();
  await renderer.load();
  chart.draw([]);
  try {
    const res = await fetch("model.json");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    state.savedModel = await res.json();
    startSimulation(state.savedModel, randomSeed(), DEFAULT_PLAY_CONFIG);
    $("status").textContent = "Playing flapper.dat";
    setBadge("Saved model", false);
  } catch (err) {
    console.warn("could not load model.json", err);
    $("status").textContent = "model.json not found · run export_model.py, then serve this folder";
    setMode("train");
  }
  requestAnimationFrame(frame);
}

init();
