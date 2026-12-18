# Flappy NEAT Lab (web)

Browser port of the pygame Flappy Bird / NEAT project.

- **Play model**: runs the genome saved in `flapper.dat`, exported to
  `model.json` by `export_model.py`.
- **Train**: evolves a population in a Web Worker. Sliders control population
  size, mutation rates, gravity, pipe gap, evaluation runs, and score cap.
  Progress is charted live and the champion is replayed on the canvas.

The training loop is NEAT-style (innovation-numbered topology, mutation,
crossover, elitism, tournament selection) without speciation, which keeps
generations fast enough for a browser demo.

## Files

| Path | Purpose |
| --- | --- |
| `js/sim.js` | Pure single & multi-bird game physics (`FlappySim`, `FlappyPopulationSim`) |
| `js/network.js` | Feed-forward runtime with activation tracing |
| `js/genome.js` | Genome, mutation, crossover, model import/export |
| `js/population.js` | Selection and generational evolution |
| `js/renderer.js` | Multi-bird canvas drawing & leader sensor rays |
| `js/chart.js` | HiDPI interactive live training progress chart |
| `js/netviz.js` | Live neural network topology & activation visualizer |
| `js/main.js` | UI wiring, presets, and fixed-timestep live evolution loop |
| `model.json` | Exported `flapper.dat` genome |

## Run locally

From this directory:

```sh
python3 -m http.server 8000
```

Then open <http://localhost:8000>. ES modules and the Web Worker need `http://`,
not `file://`.

## Regenerate the model

From the repository root, with the project virtualenv:

```sh
.venv/bin/python export_model.py
```

This reads `flapper.dat` + `config1.txt` and writes `web/model.json`.

## Deploy to GitHub Pages

The workflow in `.github/workflows/pages.yml` uploads the `web/` directory as a
Pages artifact on every push to `gh-pages`.

1. Push this branch to GitHub.
2. Repo **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. Run the workflow (push or **Actions → Deploy web build → Run workflow**).

The site is then served from `https://<user>.github.io/<repo>/`.

## Tests

There is no test runner checked in; the modules are plain ES modules and can be
exercised with Node (Node 18+):

```sh
node --input-type=module -e "import('./js/network.js').then(m => console.log(typeof m.Network))"
```

Headless training can be smoke-tested by importing `Population`, `genome.js`,
and `sim.js` and running a few generations, as described in the project notes.
