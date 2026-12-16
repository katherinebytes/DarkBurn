const canvas = document.querySelector("#winter-scene");
const context = canvas.getContext("2d");
const { width, height } = canvas;
const landscape = document.createElement("canvas");
landscape.width = width;
landscape.height = height;
const ink = landscape.getContext("2d");

const dark = matchMedia("(prefers-color-scheme: dark)");
const still = matchMedia("(prefers-reduced-motion: reduce)");

function seededRandom(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function silhouette(color, points) {
  ink.fillStyle = color;
  ink.beginPath();
  ink.moveTo(...points[0]);
  for (const point of points.slice(1)) ink.lineTo(...point);
  ink.closePath();
  ink.fill();
}

function pine(x, ground, size, color, snowColor) {
  const tip = ground - size;
  ink.fillStyle = color;
  ink.fillRect(x, tip, 1, size + 1);
  for (let row = 2; row < size - 1; row++) {
    const branch = Math.floor(row / 4);
    const depth = row % 4;
    const reach = Math.max(0, Math.floor(branch * .75 + depth * .72));
    ink.fillStyle = color;
    ink.fillRect(x - reach, tip + row, reach * 2 + 1, 1);
    if (depth === 1 && reach > 1) {
      ink.fillStyle = snowColor;
      ink.fillRect(x - reach, tip + row, reach, 1);
    }
  }
}

function drawLandscape() {
  const random = seededRandom(103);
  const colors = dark.matches
    ? ["#35121b", "#572733", "#7f4850", "#b27375", "#edb2a2", "#ffddc1"]
    : ["#461922", "#6e333e", "#99535d", "#c68484", "#f0b8a9", "#ffdfbf"];
  const [sky, shadow, rock, ridge, snow, frost] = colors;

  ink.fillStyle = sky;
  ink.fillRect(0, 0, width, height);
  for (let y = 0; y < 104; y += 2) {
    for (let x = (y / 2) % 2; x < width; x += 2) {
      if (random() < .035 + (y / 117) ** 3 * .85) {
        ink.fillStyle = shadow;
        ink.fillRect(x, y, 1, 1);
      }
    }
  }

  // The ridge and its exposed faces share vertices, like layers of a small print.
  silhouette(rock, [[0, 101], [25, 92], [40, 78], [48, 78], [64, 65], [82, 76],
    [96, 76], [118, 62], [131, 55], [151, 35], [161, 30], [172, 43], [178, 43],
    [191, 61], [205, 65], [219, 75], [233, 76], [264, 93], [264, 144], [0, 144]]);
  silhouette(snow, [[69, 98], [99, 80], [118, 62], [131, 55], [151, 35], [161, 30],
    [158, 43], [149, 51], [153, 54], [147, 61], [134, 64], [121, 76], [125, 78],
    [108, 84], [97, 95]]);
  silhouette(ridge, [[162, 33], [172, 43], [178, 43], [191, 61], [205, 65],
    [219, 75], [204, 72], [187, 68], [176, 55], [168, 56], [162, 49]]);
  silhouette(ridge, [[24, 93], [47, 79], [64, 65], [82, 76], [90, 78], [72, 78],
    [64, 72], [60, 80], [48, 82]]);
  silhouette(frost, [[119, 67], [151, 35], [161, 30], [155, 39], [140, 50], [132, 60]]);
  silhouette(shadow, [[0, 111], [36, 101], [62, 103], [93, 99], [130, 89], [158, 90],
    [184, 96], [218, 93], [246, 80], [264, 77], [264, 144], [0, 144]]);
  silhouette(ridge, [[0, 124], [29, 119], [59, 123], [94, 116], [117, 106], [154, 102],
    [181, 106], [220, 110], [264, 100], [264, 144], [0, 144]]);
  silhouette(snow, [[0, 132], [46, 128], [72, 132], [97, 129], [134, 118], [160, 119],
    [183, 128], [223, 125], [264, 112], [264, 144], [0, 144]]);
  silhouette(frost, [[0, 139], [44, 137], [83, 140], [135, 126], [158, 126], [192, 138],
    [232, 136], [264, 129], [264, 144], [0, 144]]);

  for (let index = 0; index < 1600; index++) {
    const x = Math.floor(random() * width);
    const y = Math.floor(78 + random() * (height - 78));
    ink.fillStyle = random() > .48 ? frost : shadow;
    ink.globalAlpha = .12 + random() * .24;
    ink.fillRect(x, y, random() > .9 ? 3 : 1, 1);
  }
  ink.globalAlpha = 1;

  for (let x = 4; x < 98; x += 3 + Math.floor(random() * 5)) {
    const ground = Math.round(119 - x * .13 + random() * 4);
    pine(x, ground, 4 + Math.round(random() * 7), shadow, ridge);
  }

  const foreground = [[11, 140, 28], [23, 132, 22], [31, 136, 13], [43, 128, 16],
    [208, 136, 13], [219, 135, 18], [232, 132, 26], [242, 128, 31], [254, 135, 42]];
  for (const [x, ground, size] of foreground) pine(x, ground, size, sky, snow);
}

const random = seededRandom(44);
const flakes = Array.from({ length: 95 }, () => ({
  x: random() * width,
  y: random() * height,
  speed: 2 + random() * 8,
  phase: random() * 6,
  opacity: .25 + random() * .68,
  size: random() < .13 ? 2 : 1
}));

function drawSnow(time) {
  context.drawImage(landscape, 0, 0);
  context.fillStyle = "#fff2df";

  for (const flake of flakes) {
    const drift = Math.sin(time * .46 + flake.phase) * 3 - time * flake.speed * .27;
    const x = ((flake.x + drift) % width + width) % width;
    const y = (flake.y + time * flake.speed) % height;
    context.globalAlpha = flake.opacity;
    context.fillRect(Math.floor(x), Math.floor(y), flake.size, flake.size);
  }

  context.globalAlpha = 1;
}

let frame;
let started;
function animate(timestamp) {
  started ??= timestamp;
  drawSnow((timestamp - started) / 1000);
  frame = requestAnimationFrame(animate);
}

function updateMotion() {
  cancelAnimationFrame(frame);
  started = undefined;
  drawSnow(0);
  if (!still.matches && !document.hidden) frame = requestAnimationFrame(animate);
}

dark.addEventListener("change", () => {
  drawLandscape();
  updateMotion();
});
still.addEventListener("change", updateMotion);
document.addEventListener("visibilitychange", updateMotion);

drawLandscape();
updateMotion();
