// A winter light on the headland. All coordinates are on the 264 × 144 pixel grid.
const canvas = document.querySelector("#winter-scene");
const { width, height } = canvas;
const view = canvas.getContext("2d");
const coast = document.createElement("canvas");
coast.width = width;
coast.height = height;
const ink = coast.getContext("2d");
const dark = matchMedia("(prefers-color-scheme: dark)");
const still = matchMedia("(prefers-reduced-motion: reduce)");

function seededRandom(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function rect(c, x, y, w = 1, h = 1) {
  ink.fillStyle = c;
  ink.fillRect(Math.round(x), Math.round(y), w, h);
}

// Fill horizontal spans so the silhouettes keep their stair-stepped edges.
function shape(c, points) {
  const ys = points.map(p => p[1]);
  const bottom = Math.max(...ys);
  for (let y = Math.min(...ys); y < bottom; y++) {
    const hits = [];
    for (let i = 0; i < points.length; i++) {
      const [a, b] = points[i], [x, t] = points[(i + 1) % points.length];
      if ((b > y) !== (t > y)) hits.push(Math.round(a + (x-a) * (y-b) / (t-b)));
    }
    hits.sort((a,b) => a-b);
    for (let i = 0; i < hits.length; i += 2) rect(c, hits[i], y, hits[i+1]-hits[i]);
  }
}

function drawCoast() {
  const rand = seededRandom(171);
  const [night, sky, plum, rock, rose, blush, snow, light] = dark.matches
    ? ["#240e19","#3b1523","#602436","#894052","#b46168","#e89684","#ffcfaf","#fff0cd"]
    : ["#36111c","#4d1b2b","#742a3c","#994454","#c4696c","#ea9883","#ffd1b0","#fff1d3"];

  const needles = seededRandom(103);
  function pine(x, y, h, color, ice) {
    rect(color,x,y-h,1,h);
    for (let i = 2; i < h - 2;) {
      const depth = Math.min(h - i - 2, 3 + Math.floor(i / 14 + needles() * 2));
      for (let j = 0; j < depth; j++) {
        const reach = (i + j) * .23 * (.47 + .53 * j / depth);
        const left = Math.floor(reach + needles() * 1.6);
        const right = Math.floor(reach + needles() * 1.6);
        const row = y - h + i + j;
        rect(color, x - left, row, left + right + 1);
        if (j === 1 && left > 1) {
          rect(ice, x - left, row, Math.ceil(left * .65));
          if (left > 3) rect(ice, x - left - 1, row + 1, 2);
        }
      }
      i += depth;
    }
  }

  // Dither from the dark upper sky to the last light behind the pass.
  const bands = [sky,sky,plum,rock,rose,blush,snow];
  for (let y=0; y<98; y++) {
    const v = y / 17;
    for (let x=0; x<width; x++) {
      const threshold = .12 + ((x+y)%2)*.43 + rand()*.33;
      rect(bands[Math.floor(v) + (v%1 > threshold ? 1 : 0)],x,y);
    }
  }
  for (const [x,y,s] of [[11,52,26],[42,49,21],[78,59,51],[100,57,17],[141,64,55],[217,43,34],[235,40,34]]) {
    rect(rose,x,y,s);
    rect(rose,x+5,y-1,Math.floor(s*.46));
  }

  // Crescent and the long, gently flared beam.
  for(let y=-9; y<=9; y++) for(let x=-9; x<=9; x++) {
    if(x*x+y*y<=83 && (x-4)**2+(y+3)**2>73) rect(light,52+x,20+y);
  }
  for (const [x,y] of [[21,16],[85,9],[123,25],[225,13],[247,29]]) {
    rect(blush,x-1,y,3); rect(blush,x,y-1,1,3); rect(light,x,y);
  }
  for (let x=0; x<189; x++) {
    const d=189-x, center=34+d*.038, radius=2+d*.044;
    for (let y=Math.floor(center-radius); y<center+radius; y++) {
      const edge = Math.abs(y-center)/radius;
      ink.globalAlpha = (.09+.61*(x/189)**1.8) * (edge>.86 ? .55 : 1) * (.75 + rand()*.25);
      rect(light,x,y);
    }
  }
  ink.globalAlpha=1;

  shape(rose,[[0,66],[26,60],[49,74],[73,62],[82,66],[108,50],[124,65],[130,64],[150,79],[185,67],[216,85],[264,61],[264,99],[0,99]]);
  shape(snow,[[55,78],[73,62],[82,66],[108,50],[96,63],[91,64],[84,73],[78,70],[72,67]]);
  shape(blush,[[108,50],[124,65],[130,64],[150,79],[131,71],[122,72],[115,62],[110,63]]);
  shape(rock,[[0,57],[13,61],[24,55],[45,71],[58,74],[78,85],[115,78],[137,88],[175,79],[220,87],[264,58],[264,99],[0,99]]);
  shape(blush,[[24,55],[45,71],[58,74],[78,85],[49,75],[43,76],[32,66],[29,67]]);
  shape(plum,[[0,78],[31,82],[55,91],[74,93],[90,97],[116,95],[147,87],[180,90],[264,65],[264,101],[0,101]]);
  for(let x=0;x<71;x+=2) pine(x,88+x*.12,4+Math.floor(rand()*10),plum,rock);

  // Narrow ripples get wider towards the near shore.
  rect(rock,0,98,width,46);
  for (let y=98; y<144; y++) {
    const depth=(y-98)/46;
    for (let i=0; i<55; i++) {
      const x=rand()*width;
      const highlight=Math.abs(x-107)<rand()*(28-depth*16);
      const c = highlight ? (rand()>.5 ? snow : blush) : rand()<depth ? plum : rose;
      rect(c,x,y,1+Math.floor(rand()*(4+depth*14)));
    }
  }
  shape(sky,[[0,84],[28,87],[46,95],[72,99],[81,104],[0,104]]);
  for(let x=0;x<50;x+=3) pine(x,98,Math.round(5+(50-x)*rand()*.42),sky,rock);

  // Basalt shelves and snow on the headland.
  shape(night,[[106,127],[122,117],[131,116],[136,105],[154,96],[159,85],[181,79],[213,82],[264,74],[264,144],[212,144],[189,130],[163,124]]);
  shape(plum,[[112,125],[133,112],[132,118],[148,102],[143,117],[165,97],[162,114],[180,92],[182,111],[197,99],[205,125],[183,119],[176,122],[144,121]]);
  shape(rock,[[136,105],[149,97],[157,91],[151,102],[148,102],[141,112]]);
  shape(rock,[[158,88],[189,82],[184,88],[174,91],[172,98],[166,103],[168,94],[157,99]]);
  shape(rose,[[142,101],[158,89],[167,89],[160,94],[153,96],[150,100]]);
  shape(snow,[[131,109],[138,101],[151,94],[157,84],[181,78],[213,81],[264,71],[264,86],[227,93],[206,87],[189,90],[198,85],[159,89],[155,95]]);
  shape(blush,[[112,123],[129,114],[138,114],[132,117],[127,117],[124,121]]);
  for (let x=219;x<266;x+=4) pine(x,84,Math.floor(14+rand()*24),sky,rose);

  // Striped lighthouse, gallery railing and lantern room.
  shape(night,[[181,39],[197,39],[203,83],[175,83]]);
  for (let y=43;y<82;y++) {
    const half=6+Math.floor((y-43)/7);
    const stripe=(y>=51&&y<60)||(y>=69&&y<78);
    rect(stripe?rock:snow,189-half,y,2*half);
    rect(stripe?rose:light,189-half,y,3);
    rect(stripe?plum:rose,190,y,half-1);
    rect(stripe?sky:rock,186+half,y,3);
  }
  for(const y of [45,62,75]) {
    rect(night,185,y,3,5); rect(y===75 ? plum:light,186,y+1,1,3);
  }
  rect(night,181,28,16,12); rect(snow,183,30,12,9);
  rect(light,183,30,8,9); rect(rose,193,30,2,9); rect(plum,191,30,1,9);
  rect(night,177,40,24,3); rect(blush,177,40,14);
  rect(night,177,36,24); for(let x=177;x<=201;x+=4) rect(night,x,36,1,5);
  rect(night,189,15,1,10); rect(blush,188,15,2,2);
  shape(night,[[179,28],[189,20],[199,28],[199,30],[179,30]]);
  shape(rose,[[179,28],[189,20],[187,27]]);
  rect(snow,179,28,10);
  // Keeper's cottage.
  rect(sky,208,70,24,14); rect(rose,207,71,12,12);
  rect(plum,224,59,3,10); rect(snow,223,59,5);
  shape(night,[[203,73],[212,62],[226,62],[236,73]]);
  shape(snow,[[202,73],[211,61],[227,61],[231,66],[215,65],[212,64],[205,73]]);
  shape(rock,[[206,73],[212,66],[219,73]]);
  rect(light,210,74,4,5); rect(blush,212,74,1,5);
  rect(snow,221,75,3,4);rect(snow,227,75,3,4);
  shape(blush,[[196,93],[216,82],[235,81],[264,76],[264,100],[218,95]]);
  shape(rock,[[183,118],[212,96],[234,94],[264,83],[264,144],[222,144]]);
  shape(sky,[[157,144],[167,131],[194,118],[202,105],[225,103],[264,89],[264,144]]);
  shape(snow,[[142,144],[154,138],[184,122],[195,119],[201,105],[225,101],[264,88],[264,98],[231,107],[210,108],[197,123],[179,127],[170,135]]);
  for (const [x,y,h] of [[202,119,24],[218,112,26],[228,115,23],[244,109,51],[259,107,66],[234,136,35],[252,142,57]]) {
    pine(x,y,h,night,rose);
  }
  shape(night,[[0,113],[22,117],[36,128],[58,133],[75,144],[0,144]]);
  shape(snow,[[0,110],[20,115],[42,127],[58,132],[74,143],[55,137],[34,131],[21,120],[0,114]]);
  for (const [x,y,h] of [[5,139,67],[17,133,48],[32,138,36],[46,141,29],[55,144,19]]) pine(x,y,h,night,blush);
}
const random = seededRandom(44);
const ripples = Array.from({length: 38}, () => ({
  x: 104 + (random() - .5) * 42,
  y: 98 + Math.floor(random() * 44),
  phase: random() * Math.PI * 2,
  speed: .8 + random() * 1.6
}));
const flakes = Array.from({ length: 95 }, () => ({
  x: random() * width,
  y: random() * height,
  speed: 2 + random() * 8,
  phase: random() * 6,
  opacity: .25 + random() * .68,
  size: random() < .13 ? 2 : 1
}));

function drawSnow(time) {
  view.drawImage(coast, 0, 0);
  view.fillStyle = "#fff2df";

  for (const ripple of ripples) {
    const cycle = time * ripple.speed + ripple.phase;
    const glint = Math.max(0, Math.cos(cycle));
    view.globalAlpha = glint * .74;
    view.fillRect(Math.round(ripple.x + Math.sin(cycle) * 3), ripple.y, Math.round(glint * 5), 1);
  }

  for (const flake of flakes) {
    const drift = Math.sin(time * .46 + flake.phase) * 3 - time * flake.speed * .27;
    const x = ((flake.x + drift) % width + width) % width;
    const y = (flake.y + time * flake.speed) % height;
    view.globalAlpha = flake.opacity;
    view.fillRect(Math.floor(x), Math.floor(y), flake.size, flake.size);
  }

  view.globalAlpha = 1;
}

let frame;
let started, last;
function animate(timestamp) {
  started ??= timestamp;
  if (timestamp - last >= 1000 / 24) {
    drawSnow((timestamp - started) / 1000);
    last = timestamp;
  }
  frame = requestAnimationFrame(animate);
}

function updateMotion() {
  cancelAnimationFrame(frame);
  started = undefined;
  last = -Infinity;
  drawSnow(0);
  if (!still.matches && !document.hidden) frame = requestAnimationFrame(animate);
}

dark.addEventListener("change", () => {
  drawCoast();
  updateMotion();
});
still.addEventListener("change", updateMotion);
document.addEventListener("visibilitychange", updateMotion);

drawCoast();
updateMotion();
