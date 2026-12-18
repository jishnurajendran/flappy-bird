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

  drawWorld(sim) {
    const { ctx } = this;
    ctx.clearRect(0, 0, GAME.width, GAME.height);
    ctx.drawImage(this.images.background, 0, 0);
    this.drawStars();

    for (const p of sim.pipes) {
      ctx.drawImage(p.type === "top" ? this.images.pipeTop : this.images.pipeBottom, p.x, p.y);
    }

    const scroll = sim.frames * (sim.scrollSpeed ?? GAME.scrollSpeed);
    this.drawScrolled(this.images.ground, GAME.groundY, scroll);
    this.drawScrolled(this.images.skyline, 0, scroll);
  }

  drawSensors(bird, pipes, targetIndex) {
    if (!bird || pipes.length < 2) return;
    const { ctx } = this;
    const top = pipes[targetIndex];
    const bottom = pipes[targetIndex + 1];
    if (!top || !bottom) return;

    const topX = top.x + GAME.pipeWidth;
    const topY = top.y + GAME.pipeImageHeight;
    const botX = bottom.x + GAME.pipeWidth;
    const botY = bottom.y;

    ctx.save();
    // Subtle gap highlight line
    ctx.strokeStyle = "rgba(74, 222, 128, 0.35)";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(topX, topY);
    ctx.lineTo(botX, botY);
    ctx.stroke();
    ctx.setLineDash([]);

    // Top sensor ray
    ctx.strokeStyle = "rgba(251, 113, 133, 0.9)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(bird.x, bird.y);
    ctx.lineTo(topX, topY);
    ctx.stroke();

    // Bottom sensor ray
    ctx.strokeStyle = "rgba(56, 189, 248, 0.9)";
    ctx.beginPath();
    ctx.moveTo(bird.x, bird.y);
    ctx.lineTo(botX, botY);
    ctx.stroke();

    // Target corner dots
    ctx.fillStyle = "#fb7185";
    ctx.beginPath();
    ctx.arc(topX, topY, 4, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#38bdf8";
    ctx.beginPath();
    ctx.arc(botX, botY, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  drawBirdSprite(bird, alpha = 1) {
    const { ctx } = this;
    const birdImg = this.images.bird[Math.floor(bird.imageIndex / 10) % 3];
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(bird.x, bird.y);
    ctx.rotate((bird.vel * 7 * Math.PI) / 180);
    ctx.drawImage(birdImg, -birdImg.width / 2, -birdImg.height / 2);
    ctx.restore();
  }

  draw(sim, options = {}) {
    const { ctx } = this;
    const { showSensors = false, showCanvasScore = true } = options;
    this.drawWorld(sim);

    if (showSensors && sim.pipes.length >= 2) {
      this.drawSensors(sim.bird, sim.pipes, sim.targetPipeIndex());
    }

    this.drawBirdSprite(sim.bird, 1);

    if (showCanvasScore) {
      ctx.font = "bold 24px ui-monospace, monospace";
      ctx.fillStyle = "rgba(0,0,0,0.45)";
      ctx.fillText(`Score ${sim.score}`, 22, 34);
      ctx.fillStyle = "#ffffff";
      ctx.fillText(`Score ${sim.score}`, 20, 32);
    }
  }

  drawPopulation(popSim, options = {}) {
    const { ctx } = this;
    const { showSensors = false, flockView = "all" } = options;
    this.drawWorld(popSim);

    // Subtle crash rings for recently eliminated birds
    for (const d of popSim.recentDeaths) {
      const alpha = (1 - d.age / 18) * 0.55;
      const radius = 8 + d.age * 1.3;
      ctx.save();
      ctx.strokeStyle = d.isElite
        ? `rgba(251, 191, 36, ${alpha.toFixed(3)})`
        : `rgba(251, 113, 133, ${alpha.toFixed(3)})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(d.x, d.y, radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    const aliveBirds = popSim.birds.filter((b) => b.alive);
    const leader = popSim.leader && popSim.leader.alive ? popSim.leader : null;

    let others = aliveBirds.filter((b) => b !== leader);
    if (flockView === "leader") {
      others = [];
    } else if (flockView === "top15") {
      others = others.slice(0, 14);
    }

    const totalVisible = others.length + (leader ? 1 : 0);
    const baseAlpha = totalVisible > 45 ? 0.34 : totalVisible > 15 ? 0.52 : 0.78;

    for (const bird of others) {
      const alpha = bird.isElite ? Math.min(0.85, baseAlpha + 0.22) : baseAlpha;
      this.drawBirdSprite(bird, alpha);
      if (bird.isElite) {
        ctx.save();
        ctx.strokeStyle = "rgba(56, 189, 248, 0.65)";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(bird.x, bird.y, 20, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }

    if (showSensors && leader && popSim.pipes.length >= 2) {
      this.drawSensors(leader, popSim.pipes, popSim.targetPipeIndex());
    }

    if (leader) {
      ctx.save();
      ctx.shadowColor = "rgba(74, 222, 128, 0.65)";
      ctx.shadowBlur = 10;
      ctx.strokeStyle = "rgba(74, 222, 128, 0.92)";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(leader.x, leader.y, 22, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      this.drawBirdSprite(leader, 1);
    }
  }
}
