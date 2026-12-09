import * as THREE from 'three';

function makeSeededRandom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function createCanvas(size) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  return canvas;
}

function createStoneTextures() {
  const size = 256;
  const colorCanvas = createCanvas(size);
  const bumpCanvas = createCanvas(size);
  const colorCtx = colorCanvas.getContext('2d');
  const bumpCtx = bumpCanvas.getContext('2d');

  const colorImg = colorCtx.createImageData(size, size);
  const bumpImg = bumpCtx.createImageData(size, size);
  const cData = colorImg.data;
  const bData = bumpImg.data;

  const rand = makeSeededRandom(4091);

  // Precompute tileable harmonic blotches so stone wraps seamlessly.
  const lobes = [];
  for (let i = 0; i < 18; i++) {
    lobes.push({
      fx: (1 + Math.floor(rand() * 4)) * Math.PI * 2,
      fy: (1 + Math.floor(rand() * 4)) * Math.PI * 2,
      px: rand() * Math.PI * 2,
      py: rand() * Math.PI * 2,
      amp: 0.35 + rand() * 0.65,
    });
  }

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      let n = 0;
      let weightSum = 0;

      for (let i = 0; i < lobes.length; i++) {
        const l = lobes[i];
        n += Math.sin(u * l.fx + l.px) * Math.cos(v * l.fy + l.py) * l.amp;
        weightSum += l.amp;
      }

      const organic = (n / weightSum) * 0.5 + 0.5;
      const micro = (rand() - 0.5) * 0.14;
      const mortarY = Math.abs(Math.sin(v * Math.PI * 4));
      const mortarX = Math.abs(Math.sin((u + (Math.floor(v * 4) % 2) * 0.25) * Math.PI * 2));
      const seam = Math.min(mortarX, mortarY);
      const seamShade = seam < 0.08 ? seam / 0.08 : 1.0;

      const heightVal = Math.max(0, Math.min(1, organic * 0.78 + 0.14 + micro)) * (0.45 + 0.55 * seamShade);

      // Warm dark slate-umber base
      const r = Math.round((34 + heightVal * 32) * (0.85 + seamShade * 0.15));
      const g = Math.round((27 + heightVal * 24) * (0.85 + seamShade * 0.15));
      const b = Math.round((25 + heightVal * 20) * (0.85 + seamShade * 0.15));

      const idx = (y * size + x) * 4;
      cData[idx] = r;
      cData[idx + 1] = g;
      cData[idx + 2] = b;
      cData[idx + 3] = 255;

      const bVal = Math.round(heightVal * 255);
      bData[idx] = bVal;
      bData[idx + 1] = bVal;
      bData[idx + 2] = bVal;
      bData[idx + 3] = 255;
    }
  }

  colorCtx.putImageData(colorImg, 0, 0);
  bumpCtx.putImageData(bumpImg, 0, 0);

  const stoneColor = new THREE.CanvasTexture(colorCanvas);
  stoneColor.wrapS = THREE.RepeatWrapping;
  stoneColor.wrapT = THREE.RepeatWrapping;
  stoneColor.colorSpace = THREE.SRGBColorSpace;
  stoneColor.needsUpdate = true;

  const stoneBump = new THREE.CanvasTexture(bumpCanvas);
  stoneBump.wrapS = THREE.RepeatWrapping;
  stoneBump.wrapT = THREE.RepeatWrapping;
  stoneBump.needsUpdate = true;

  return { stoneColor, stoneBump };
}

function createGlowSpriteTexture() {
  const size = 256;
  const canvas = createCanvas(size);
  const ctx = canvas.getContext('2d');
  const half = size / 2;

  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  grad.addColorStop(0.18, 'rgba(255, 255, 255, 0.78)');
  grad.addColorStop(0.42, 'rgba(255, 255, 255, 0.32)');
  grad.addColorStop(0.72, 'rgba(255, 255, 255, 0.08)');
  grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const glowSprite = new THREE.CanvasTexture(canvas);
  glowSprite.colorSpace = THREE.SRGBColorSpace;
  glowSprite.needsUpdate = true;
  return glowSprite;
}

function createRugTexture() {
  const size = 512;
  const canvas = createCanvas(size);
  const ctx = canvas.getContext('2d');
  const cx = size / 2;
  const cy = size / 2;
  const maxR = size * 0.485;
  const rand = makeSeededRandom(8217);

  ctx.clearRect(0, 0, size, size);

  // Concentric woven bands: plum-brown, terracotta, warm ochre, cream stitch
  const rings = [
    { r: 1.0, color: '#3b2421' },
    { r: 0.92, color: '#6b3628' },
    { r: 0.84, color: '#4c2c2a' },
    { r: 0.72, color: '#8f472e' },
    { r: 0.62, color: '#a86a3a' },
    { r: 0.53, color: '#51312f' },
    { r: 0.41, color: '#7c3d2d' },
    { r: 0.29, color: '#b57b47' },
    { r: 0.18, color: '#452827' },
  ];

  for (const ring of rings) {
    ctx.beginPath();
    ctx.arc(cx, cy, maxR * ring.r, 0, Math.PI * 2);
    ctx.fillStyle = ring.color;
    ctx.fill();
  }

  // Subtle cream stitch rings
  const stitchRadii = [0.95, 0.75, 0.56, 0.33];
  ctx.strokeStyle = 'rgba(232, 210, 182, 0.46)';
  ctx.lineWidth = 3;
  ctx.setLineDash([7, 7]);
  for (const sr of stitchRadii) {
    ctx.beginPath();
    ctx.arc(cx, cy, maxR * sr, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // Fine woven fiber grain across the rug
  for (let i = 0; i < 4200; i++) {
    const angle = rand() * Math.PI * 2;
    const rad = Math.sqrt(rand()) * maxR * 0.98;
    const x = cx + Math.cos(angle) * rad;
    const y = cy + Math.sin(angle) * rad;
    const bright = rand() > 0.5;
    ctx.fillStyle = bright ? 'rgba(255, 224, 188, 0.06)' : 'rgba(18, 10, 8, 0.1)';
    ctx.fillRect(x, y, 2, 2);
  }

  // Soft outer darkening for cozy grounding
  const edgeGrad = ctx.createRadialGradient(cx, cy, maxR * 0.55, cx, cy, maxR);
  edgeGrad.addColorStop(0, 'rgba(0, 0, 0, 0)');
  edgeGrad.addColorStop(1, 'rgba(12, 8, 7, 0.38)');
  ctx.beginPath();
  ctx.arc(cx, cy, maxR, 0, Math.PI * 2);
  ctx.fillStyle = edgeGrad;
  ctx.fill();

  const rugColor = new THREE.CanvasTexture(canvas);
  rugColor.colorSpace = THREE.SRGBColorSpace;
  rugColor.needsUpdate = true;
  return rugColor;
}

function createFrostMaskTexture() {
  const size = 512;
  const canvas = createCanvas(size);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const rand = makeSeededRandom(3197);

  // Feathered icy frost along edges fading smoothly to clear center glass
  for (let y = 0; y < size; y++) {
    const ny = (y / size) * 2 - 1;
    for (let x = 0; x < size; x++) {
      const nx = (x / size) * 2 - 1;
      const edgeDist = Math.max(Math.abs(nx), Math.abs(ny));
      const radial = Math.sqrt(nx * nx + ny * ny) * 0.78;
      const combined = edgeDist * 0.65 + radial * 0.35;

      const crystal =
        Math.sin(nx * 14.0 + ny * 9.0) * 0.06 +
        Math.cos(nx * 23.0 - ny * 19.0) * 0.04 +
        (rand() - 0.5) * 0.08;

      const t = Math.max(0, Math.min(1, (combined + crystal - 0.48) / 0.52));
      const alpha = Math.pow(t, 1.75);

      const idx = (y * size + x) * 4;
      data[idx] = 220;
      data[idx + 1] = 236;
      data[idx + 2] = 252;
      data[idx + 3] = Math.round(alpha * 215);
    }
  }

  ctx.putImageData(img, 0, 0);

  const frostMask = new THREE.CanvasTexture(canvas);
  frostMask.needsUpdate = true;
  return frostMask;
}

export function createTextures() {
  const { stoneColor, stoneBump } = createStoneTextures();
  const glowSprite = createGlowSpriteTexture();
  const rugColor = createRugTexture();
  const frostMask = createFrostMaskTexture();

  function dispose() {
    stoneColor.dispose();
    stoneBump.dispose();
    glowSprite.dispose();
    rugColor.dispose();
    frostMask.dispose();
  }

  return {
    stoneColor,
    stoneBump,
    glowSprite,
    rugColor,
    frostMask,
    dispose,
  };
}
