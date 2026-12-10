// 2048² canvas atlas: shop sign, shutter graffiti, door-glass reflection, transom ("19" + mirrored OSRAM), extinguisher plate.
// Regions must match R_* rects in sdf.js.
export function makeAtlas() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 2048;
  const g = cv.getContext('2d');
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

  // ---- sign 0,0 1024x704 : weathered dark panel, cream letters (centered at u=0.5 -> x=-3.26)
  g.save();
  g.fillStyle = '#3a3733'; g.fillRect(0, 0, 1024, 704);
  for (let i = 0; i < 2500; i++) { g.fillStyle = `rgba(${rnd() < 0.5 ? '255,250,235' : '0,0,0'},${0.04 * rnd()})`; g.fillRect(rnd() * 1024, rnd() * 704, 2 + rnd() * 30, 1 + rnd() * 6); }
  const lines = ['FÁBRICA', 'DE', 'CHOCOLATES'];
  g.fillStyle = '#e4dcc6'; g.textAlign = 'center'; g.textBaseline = 'middle';
  const fontFor = (px) => `700 ${px}px "Helvetica Neue", Helvetica, Arial, sans-serif`;
  let px = 190; g.font = fontFor(px);
  while (g.measureText(lines[2]).width > 900 && px > 40) { px -= 4; g.font = fontFor(px); }
  const ys = [150, 350, 550];
  lines.forEach((t, i) => {
    g.save(); g.translate(512, ys[i]); g.scale(1, 1.45);
    g.fillText(t, 0, 0); g.restore();
  });
  // rust/dirt over letters
  for (let i = 0; i < 400; i++) { g.fillStyle = `rgba(58,55,51,${0.3 * rnd()})`; g.beginPath(); g.arc(rnd() * 1024, rnd() * 704, 1 + rnd() * 5, 0, 7); g.fill(); }
  g.restore();

  // ---- graffiti 1024,0 1024x1683 (transparent overlay)
  g.save(); g.beginPath(); g.rect(1024, 0, 1024, 1683); g.clip(); g.translate(1024, 0);
  g.lineCap = 'round'; g.lineJoin = 'round';
  const tag = (x, y, s, col, w) => {
    g.strokeStyle = col; g.lineWidth = w; g.beginPath(); g.moveTo(x, y);
    let cx = x, cy = y;
    for (let k = 0; k < 7; k++) {
      const nx = cx + (rnd() * 1.4 - 0.2) * s, ny = y + (rnd() - 0.5) * s * 1.2;
      g.bezierCurveTo(cx + (rnd() - 0.5) * s * 1.6, cy - rnd() * s * 1.4, nx + (rnd() - 0.5) * s, ny + rnd() * s, nx, ny);
      cx = nx; cy = ny;
    }
    g.stroke();
  };
  // big loose throw-up letters
  g.font = '900 360px "Arial Black", Arial, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  g.save(); g.translate(60, 760); g.rotate(-0.12);
  g.lineWidth = 26; g.strokeStyle = '#141414'; g.fillStyle = 'rgba(235,235,230,0.0)';
  g.strokeText('NKS', 0, 0); g.restore();
  g.save(); g.translate(120, 1350); g.rotate(0.06); g.font = '900 300px "Arial Black", Arial';
  g.lineWidth = 22; g.strokeStyle = '#151515'; g.strokeText('ZEK', 0, 0);
  g.lineWidth = 9; g.strokeStyle = '#c23a28'; g.strokeText('ZEK', 14, 12); g.restore();
  for (let i = 0; i < 9; i++) tag(60 + rnd() * 700, 150 + rnd() * 1400, 60 + rnd() * 70, rnd() < 0.75 ? '#111' : (rnd() < 0.5 ? '#c84a2a' : '#f2f0e8'), 6 + rnd() * 10);
  // drips
  for (let i = 0; i < 40; i++) { const x = rnd() * 1000, y = 300 + rnd() * 1200; g.fillStyle = '#121212'; g.fillRect(x, y, 4, 20 + rnd() * 70); }
  g.restore();

  // ---- door glass reflection 0,704 512x815 : dark glass with a reflected street, parked silver car
  g.save(); g.beginPath(); g.rect(0, 704, 512, 815); g.clip(); g.translate(0, 704);
  let gr = g.createLinearGradient(0, 0, 0, 815); gr.addColorStop(0, '#2a2f36'); gr.addColorStop(0.55, '#1b1e22'); gr.addColorStop(1, '#121417');
  g.fillStyle = gr; g.fillRect(0, 0, 512, 815);
  g.fillStyle = '#3a3227'; g.fillRect(0, 70, 512, 260); // brick building across the street
  for (let y = 70; y < 330; y += 18) for (let x = (y / 18) % 2 ? 0 : 20; x < 512; x += 40) { g.fillStyle = `rgba(0,0,0,${0.25 + 0.2 * rnd()})`; g.fillRect(x, y, 2, 18); }
  g.fillStyle = '#8d939a'; g.beginPath(); g.ellipse(150, 600, 190, 60, 0, Math.PI, 0); g.fill(); // car roof
  g.fillStyle = '#6e747b'; g.fillRect(-40, 600, 400, 120);
  g.fillStyle = '#2a2d31'; g.fillRect(40, 560, 200, 40);
  g.fillStyle = '#c9c4bb'; g.fillRect(330, 650, 60, 120); // white bag
  for (let i = 0; i < 6; i++) { g.fillStyle = `rgba(255,255,255,${0.03 + 0.03 * rnd()})`; g.fillRect(rnd() * 512, 0, 20 + rnd() * 60, 815); }
  g.restore();

  // ---- transom 512,704 512x224 : dark glass, mirrored OSRAM band, lamp reflection, gold "19"
  g.save(); g.beginPath(); g.rect(512, 704, 512, 224); g.clip(); g.translate(512, 704);
  gr = g.createLinearGradient(0, 0, 0, 224); gr.addColorStop(0, '#1d2126'); gr.addColorStop(1, '#2c3036');
  g.fillStyle = gr; g.fillRect(0, 0, 512, 224);
  g.fillStyle = '#b8402a'; g.fillRect(20, 120, 150, 50);
  g.save(); g.translate(165, 157); g.scale(-1, 1); g.fillStyle = '#f2f2ee'; g.font = '700 40px Arial'; g.textAlign = 'left'; g.fillText('OSRAM', 0, 0); g.restore();
  g.fillStyle = '#d8d8d4'; g.fillRect(170, 115, 120, 60);
  g.fillStyle = '#9da0a3'; g.fillRect(330, 125, 110, 40); g.fillStyle = '#e7e7e2'; g.fillRect(290, 135, 50, 22);
  g.fillStyle = '#d6a64a'; g.font = '700 74px Georgia, "Times New Roman", serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('19', 256, 108);
  g.restore();

  // ---- extinguisher plate 512,940 128x170
  g.fillStyle = '#f3f1ec'; g.fillRect(512, 940, 128, 170);
  g.fillStyle = '#c8261e'; g.fillRect(520, 948, 112, 120);
  g.fillStyle = '#f3f1ec'; g.fillRect(565, 975, 22, 70); g.fillRect(560, 965, 30, 12);
  g.fillStyle = '#222'; g.fillRect(522, 1078, 108, 8); g.fillRect(522, 1092, 80, 8);
  return cv;
}
