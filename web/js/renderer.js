// Canvas renderer for a FlappySim state. Pure drawing; no game logic.

import { GAME } from "./sim.js";

const ASSET_PATHS = {
  background: "assets/background.png",
  skyline: "assets/skyline.png",
  ground: "assets/ground.png",
  pipeTop: "assets/pipe_top.png",
  pipeBottom: "assets/pipe_bottom.png",
  bird: ["assets/bird_down.png", "assets/bird_mid.png", "assets/bird_up.png"],
};

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`failed to load ${src}`));
    img.src = src;
  });
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.images = {};
  }

  async load() {
    const [background, skyline, ground, pipeTop, pipeBottom, ...bird] = await Promise.all([
      loadImage(ASSET_PATHS.background),
      loadImage(ASSET_PATHS.skyline),
      loadImage(ASSET_PATHS.ground),
      loadImage(ASSET_PATHS.pipeTop),
      loadImage(ASSET_PATHS.pipeBottom),
      ...ASSET_PATHS.bird.map(loadImage),
    ]);
    this.images = { background, skyline, ground, pipeTop, pipeBottom, bird };
  }

  drawStars() {
    // Small decorative parallax dots behind the skyline.
    const { ctx } = this;
    ctx.fillStyle = "rgba(255,255,255,0.35)";
    const pts = [
      [40, 60, 2], [120, 120, 1.5], [210, 40, 2], [300, 90, 1], [380, 30, 2],
      [450, 140, 1.5], [510, 70, 1], [80, 200, 1], [260, 180, 1.5], [420, 220, 1],
    ];
    for (const [x, y, r] of pts) {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  drawScrolled(img, y, offset) {
    const { ctx } = this;
    const w = img.width;
    const start = -(((offset % w) + w) % w);
    for (let x = start; x < GAME.width; x += w) ctx.drawImage(img, x, y);
  }

  draw(sim, options = {}) {
    const { ctx } = this;
    const { showSensors = false } = options;
    ctx.clearRect(0, 0, GAME.width, GAME.height);
    ctx.drawImage(this.images.background, 0, 0);
    this.drawStars();

    for (const p of sim.pipes) {
      ctx.drawImage(p.type === "top" ? this.images.pipeTop : this.images.pipeBottom, p.x, p.y);
    }

    const scroll = sim.frames * (sim.scrollSpeed ?? GAME.scrollSpeed);
    this.drawScrolled(this.images.ground, GAME.groundY, scroll);
    this.drawScrolled(this.images.skyline, 0, scroll);

    if (showSensors && sim.pipes.length >= 2) {
      const i = sim.targetPipeIndex();
      const top = sim.pipes[i];
      const bottom = sim.pipes[i + 1];
      ctx.strokeStyle = "rgba(255,80,120,0.85)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(sim.bird.x, sim.bird.y);
      ctx.lineTo(top.x + GAME.pipeWidth, top.y + GAME.pipeImageHeight);
      ctx.stroke();
      ctx.strokeStyle = "rgba(80,200,255,0.85)";
      ctx.beginPath();
      ctx.moveTo(sim.bird.x, sim.bird.y);
      ctx.lineTo(bottom.x + GAME.pipeWidth, bottom.y);
      ctx.stroke();
    }

    const birdImg = this.images.bird[Math.floor(sim.bird.imageIndex / 10) % 3];
    ctx.save();
    ctx.translate(sim.bird.x, sim.bird.y);
    ctx.rotate((sim.bird.vel * 7 * Math.PI) / 180);
    ctx.drawImage(birdImg, -birdImg.width / 2, -birdImg.height / 2);
    ctx.restore();

    ctx.font = "bold 24px ui-monospace, monospace";
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.fillText(`Score ${sim.score}`, 22, 34);
    ctx.fillStyle = "#ffffff";
    ctx.fillText(`Score ${sim.score}`, 20, 32);
  }
}
