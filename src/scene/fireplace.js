import * as THREE from 'three';

function makeSeededRandom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function scaleGeometryUVs(geometry, scaleU, scaleV) {
  const uv = geometry.attributes.uv;
  if (!uv) return geometry;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * scaleU, uv.getY(i) * scaleV);
  }
  uv.needsUpdate = true;
  return geometry;
}

/**
 * Generates an organic faceted/beveled stone block from a subdivided BoxGeometry
 * using deterministic spatial displacement so adjacent stones look hand-assembled.
 */
function createFacetedStoneGeometry(width, height, depth, seed, bevelAmount = 0.08) {
  const geo = new THREE.BoxGeometry(width, height, depth, 3, 3, 2);
  const pos = geo.attributes.position;
  const hw = width * 0.5;
  const hh = height * 0.5;
  const hd = depth * 0.5;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const nx = hw > 0 ? x / hw : 0;
    const ny = hh > 0 ? y / hh : 0;
    const nz = hd > 0 ? z / hd : 0;

    // Gentle corner rounding / chamfering
    const edgeFactor = (nx * nx + ny * ny + nz * nz) / 3.0;
    const chamfer = 1.0 - bevelAmount * Math.max(0, edgeFactor - 0.35);
    x *= chamfer;
    y *= chamfer;
    z *= chamfer;

    // Deterministic organic surface irregularity
    const hash =
      Math.sin(x * 13.7 + y * 9.3 + seed * 1.7) * 0.5 +
      Math.cos(y * 11.1 + z * 15.9 + seed * 2.3) * 0.5;

    x += hash * width * 0.045;
    y += Math.sin(z * 12.4 + x * 7.9 + seed * 3.1) * height * 0.04;
    z += Math.cos(x * 10.7 + y * 14.2 + seed * 4.3) * depth * 0.055;

    pos.setXYZ(i, x, y, z);
  }

  pos.needsUpdate = true;
  geo.computeVertexNormals();
  scaleGeometryUVs(geo, Math.max(0.35, width * 0.8), Math.max(0.35, height * 0.8));
  return geo;
}

function createParticleShaderMaterial(glowSprite, blending = THREE.AdditiveBlending) {
  const pixelRatio = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;

  return new THREE.ShaderMaterial({
    uniforms: {
      uSprite: { value: glowSprite },
      uPixelRatio: { value: pixelRatio },
    },
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute float aAlpha;
      attribute vec3 aColor;
      uniform float uPixelRatio;
      varying float vAlpha;
      varying vec3 vColor;

      void main() {
        vAlpha = aAlpha;
        vColor = aColor;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = aSize * uPixelRatio * (220.0 / max(-mvPosition.z, 0.35));
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uSprite;
      varying float vAlpha;
      varying vec3 vColor;

      void main() {
        vec4 tex = texture2D(uSprite, gl_PointCoord);
        float alpha = tex.a * vAlpha;
        if (alpha < 0.004) discard;
        gl_FragColor = vec4(vColor * tex.rgb, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending,
    fog: false,
  });
}

function createFlameMaterial(seed) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uWarmth: { value: 0 },
      uSeed: { value: seed },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uWarmth;
      uniform float uSeed;
      varying vec2 vUv;

      void main() {
        vUv = uv;
        vec3 pos = position;
        float heightWeight = uv.y * uv.y;
        float sway = sin(uTime * 3.4 + uv.y * 4.5 + uSeed * 6.2831) * 0.032;
        float breath = cos(uTime * 2.3 + uv.y * 3.1 + uSeed * 4.1) * 0.02;
        pos.x += sway * heightWeight * (1.0 + uWarmth * 0.25);
        pos.z += breath * heightWeight;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uWarmth;
      uniform float uSeed;
      varying vec2 vUv;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
      }

      float fbm(vec2 p) {
        float value = 0.0;
        float amp = 0.5;
        mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
        for (int i = 0; i < 4; i++) {
          value += amp * vnoise(p);
          p = rot * p * 2.04 + vec2(17.1, 31.7);
          amp *= 0.5;
        }
        return value;
      }

      void main() {
        float speed = 1.45 + 0.4 * uWarmth;
        vec2 q = vec2(vUv.x * 2.7 + uSeed * 4.7, vUv.y * 2.3 - uTime * speed);
        float n1 = fbm(q);
        float n2 = fbm(q * 1.85 + vec2(n1 * 1.35, -uTime * 0.9));

        float halfWidth = mix(0.41, 0.07, pow(max(vUv.y, 0.0001), 0.85));
        float warpX = (n1 - 0.5) * (0.14 + 0.25 * vUv.y);
        float xDist = abs(vUv.x - 0.5 + warpX);
        float body = 1.0 - smoothstep(halfWidth * 0.32, halfWidth, xDist);

        float tipLimit = (0.74 + 0.16 * uWarmth) + (n2 - 0.5) * 0.34;
        float vert = smoothstep(0.0, 0.12, vUv.y) * (1.0 - smoothstep(tipLimit - 0.34, tipLimit, vUv.y));

        // Ensure zero rectangular boundary artifacts on all 4 edges (strictly ascending smoothstep edges for mobile WebGL2)
        float edgeFade =
          smoothstep(0.0, 0.11, vUv.x) *
          (1.0 - smoothstep(0.89, 1.0, vUv.x)) *
          smoothstep(0.0, 0.07, vUv.y) *
          (1.0 - smoothstep(0.85, 1.0, vUv.y));

        float licks = 0.78 + 0.62 * n2;
        float flame = clamp(body * vert * edgeFade * licks, 0.0, 1.0);

        vec3 deepOrange = vec3(0.96, 0.20, 0.02);
        vec3 warmAmber = vec3(1.0, 0.56, 0.10);
        vec3 hotCore = vec3(1.0, 0.95, 0.74);

        vec3 col = mix(deepOrange, warmAmber, smoothstep(0.12, 0.58, flame));
        float coreMask = smoothstep(0.35, 0.82, flame) * (1.0 - smoothstep(0.15, 0.62, vUv.y));
        col = mix(col, hotCore, coreMask);

        float intensity = 0.84 + 0.36 * uWarmth;
        gl_FragColor = vec4(col * flame * intensity, flame);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
}

function createEmberBedMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uWarmth: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uWarmth;
      varying vec2 vUv;

      float hash21(vec2 p) {
        p = fract(p * vec2(234.34, 435.345));
        p += dot(p, p + 34.23);
        return fract(p.x * p.y);
      }

      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      void main() {
        vec2 centered = (vUv - 0.5) * 2.0;
        float dist = length(centered);

        float coal = vnoise(vUv * 14.0);
        float crack = vnoise(vUv * 26.0 + vec2(coal * 1.4, -coal * 1.2));
        float pulse = 0.72 + 0.28 * sin(uTime * 2.0 + coal * 9.0 + crack * 5.0);
        pulse += uWarmth * 0.28;

        float edgeMask = 1.0 - smoothstep(0.45, 0.98, dist + (coal - 0.5) * 0.25);
        float glow = smoothstep(0.32, 0.78, crack) * (1.0 - smoothstep(0.2, 0.95, dist));
        glow *= pulse;

        vec3 ash = vec3(0.07, 0.04, 0.03);
        vec3 crimson = vec3(0.88, 0.14, 0.02);
        vec3 orange = vec3(1.0, 0.55, 0.09);
        vec3 coalGlow = mix(crimson, orange, smoothstep(0.35, 0.85, glow));

        vec3 col = mix(ash, coalGlow, clamp(glow * 1.45, 0.0, 1.0));
        gl_FragColor = vec4(col, edgeMask);
      }
    `,
    transparent: true,
    depthWrite: false,
  });
}

function createTwilightBackdropMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;

      float hash21(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 19.19);
        return fract(p.x * p.y);
      }

      void main() {
        vec3 horizonGlow = vec3(0.486, 0.639, 0.831); // #7ca3d4 pale frosty horizon
        vec3 lowSky = vec3(0.306, 0.455, 0.659);      // #4e74a8
        vec3 midSky = vec3(0.118, 0.216, 0.392);      // #1e3764
        vec3 highSky = vec3(0.067, 0.133, 0.251);     // #112240 deep indigo-blue

        vec3 col = mix(horizonGlow, lowSky, smoothstep(0.06, 0.24, vUv.y));
        col = mix(col, midSky, smoothstep(0.22, 0.56, vUv.y));
        col = mix(col, highSky, smoothstep(0.54, 0.94, vUv.y));

        // Soft glowing pale winter moon in the upper sky (aspect-corrected for 8.4 x 5.8 plane)
        vec2 moonDelta = vec2((vUv.x - 0.56) * (8.4 / 5.8), vUv.y - 0.52);
        float moonDist = length(moonDelta);
        float moonHalo = exp(-moonDist * 4.5) * 0.48;
        float moonDisc = 1.0 - smoothstep(0.036, 0.052, moonDist);
        col += vec3(0.42, 0.58, 0.82) * moonHalo;
        col = mix(col, vec3(0.88, 0.94, 1.0), moonDisc * 0.92);

        // Subtle twinkling winter stars in the upper sky
        vec2 starGrid = floor(vUv * vec2(52.0, 36.0));
        vec2 starLocal = fract(vUv * vec2(52.0, 36.0)) - 0.5;
        float rnd = hash21(starGrid);
        if (rnd > 0.962 && vUv.y > 0.38 && moonDist > 0.10) {
          float twinkle = 0.52 + 0.48 * sin(uTime * (1.2 + rnd * 2.2) + rnd * 40.0);
          float star = (1.0 - smoothstep(0.02, 0.22, length(starLocal))) * twinkle;
          col += vec3(0.75, 0.88, 1.0) * star * 0.72;
        }

        gl_FragColor = vec4(col, 1.0);
      }
    `,
    fog: false,
  });
}

function buildHearthFloorAndRug(textures) {
  const floorGroup = new THREE.Group();

  const floorMat = new THREE.MeshStandardMaterial({
    map: textures.stoneColor,
    bumpMap: textures.stoneBump,
    bumpScale: 0.032,
    color: 0xc9b9ad,
    roughness: 0.85,
    metalness: 0.04,
  });

  // Broad dark-warm stone hearth floor (x: -4.5..4.5, z: -2.8..3.5), top surface at y = 0
  const floorGeo = scaleGeometryUVs(new THREE.BoxGeometry(9.0, 0.12, 6.3), 4.5, 3.15);
  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  floorMesh.position.set(0, -0.06, 0.35);
  floorMesh.receiveShadow = true;
  floorGroup.add(floorMesh);

  // Circular Woven Hearth Rug: top surface at y = 0.012, center (0, 0.012, 0.08), radius 1.35
  const rugCenterZ = 0.08;
  const rugRadius = 1.35;

  const rugTopGeo = new THREE.CircleGeometry(rugRadius - 0.01, 64);
  rugTopGeo.rotateX(-Math.PI / 2);
  // Gently pull UVs inward so the circular rug texture fills the top disc cleanly
  const rugUv = rugTopGeo.attributes.uv;
  for (let i = 0; i < rugUv.count; i++) {
    const u = (rugUv.getX(i) - 0.5) * 0.94 + 0.5;
    const v = (rugUv.getY(i) - 0.5) * 0.94 + 0.5;
    rugUv.setXY(i, u, v);
  }
  rugUv.needsUpdate = true;

  const rugTopMat = new THREE.MeshStandardMaterial({
    map: textures.rugColor,
    roughness: 0.92,
    metalness: 0.01,
  });
  const rugTop = new THREE.Mesh(rugTopGeo, rugTopMat);
  rugTop.position.set(0, 0.012, rugCenterZ);
  rugTop.receiveShadow = true;
  floorGroup.add(rugTop);

  // Subtle solid woven bevel base and stitched rim around the rug perimeter
  const rugBaseMat = new THREE.MeshStandardMaterial({
    color: 0x3b2421,
    roughness: 0.94,
    metalness: 0.01,
  });
  const rugBaseGeo = new THREE.CylinderGeometry(rugRadius - 0.01, rugRadius, 0.011, 64);
  const rugBase = new THREE.Mesh(rugBaseGeo, rugBaseMat);
  rugBase.position.set(0, 0.0055, rugCenterZ);
  rugBase.receiveShadow = true;
  floorGroup.add(rugBase);

  const rugRimGeo = new THREE.TorusGeometry(rugRadius - 0.012, 0.012, 10, 72);
  rugRimGeo.rotateX(Math.PI / 2);
  rugRimGeo.scale(1, 0.52, 1);
  const rugRimMat = new THREE.MeshStandardMaterial({
    color: 0x573028,
    roughness: 0.93,
    metalness: 0.01,
  });
  const rugRim = new THREE.Mesh(rugRimGeo, rugRimMat);
  rugRim.position.set(0, 0.0065, rugCenterZ);
  rugRim.receiveShadow = true;
  floorGroup.add(rugRim);

  return floorGroup;
}

function buildStoneFireplace(textures) {
  const fpGroup = new THREE.Group();
  const rand = makeSeededRandom(1974);

  // Shared slightly varied stone materials so masonry reads as warm medium-dark stone
  const stoneTints = [0xd4c4b8, 0xc4b4a8, 0xe0d1c5, 0xb6a599, 0xccb9ab];
  const stoneMats = stoneTints.map(
    (tint) =>
      new THREE.MeshStandardMaterial({
        map: textures.stoneColor,
        bumpMap: textures.stoneBump,
        bumpScale: 0.04,
        color: tint,
        roughness: 0.85,
        metalness: 0.03,
      }),
  );

  const sootStoneMat = new THREE.MeshStandardMaterial({
    map: textures.stoneColor,
    bumpMap: textures.stoneBump,
    bumpScale: 0.038,
    color: 0x5c463c,
    roughness: 0.9,
    metalness: 0.02,
  });

  const mortarMat = new THREE.MeshStandardMaterial({
    color: 0x3b2d26,
    roughness: 0.93,
    metalness: 0.01,
  });

  const pickStoneMat = () => stoneMats[Math.floor(rand() * stoneMats.length)];

  // 1. Raised hearthstone lip / base (y = 0..0.10, extending forward to z = -1.20)
  const hearthBaseCore = new THREE.Mesh(new THREE.BoxGeometry(2.82, 0.088, 1.44), mortarMat);
  hearthBaseCore.position.set(0, 0.044, -1.925);
  hearthBaseCore.receiveShadow = true;
  hearthBaseCore.castShadow = true;
  fpGroup.add(hearthBaseCore);

  // Front flagstones along the hearth lip (top at y = 0.10)
  const slabWidths = [0.54, 0.58, 0.56, 0.58, 0.54];
  let cursorX = -1.40;
  for (let i = 0; i < slabWidths.length; i++) {
    const w = slabWidths[i];
    const geo = createFacetedStoneGeometry(w - 0.012, 0.098, 0.44, 100 + i, 0.05);
    const slab = new THREE.Mesh(geo, pickStoneMat());
    slab.position.set(cursorX + w * 0.5, 0.051, -1.41);
    slab.castShadow = true;
    slab.receiveShadow = true;
    fpGroup.add(slab);
    cursorX += w;
  }

  // Inner firebox hearth floor stones (y = 0.096)
  const innerFloorGeo = scaleGeometryUVs(new THREE.BoxGeometry(2.3, 0.096, 1.02), 1.4, 0.8);
  const innerFloor = new THREE.Mesh(innerFloorGeo, sootStoneMat);
  innerFloor.position.set(0, 0.048, -2.08);
  innerFloor.receiveShadow = true;
  fpGroup.add(innerFloor);

  // 2. Darkened soot-warm firebox chamber (z = -1.60..-2.55)
  const backWallGeo = scaleGeometryUVs(new THREE.BoxGeometry(2.25, 1.65, 0.16), 1.6, 1.2);
  const backWall = new THREE.Mesh(backWallGeo, sootStoneMat);
  backWall.position.set(0, 0.9, -2.56);
  backWall.receiveShadow = true;
  fpGroup.add(backWall);

  // Subtle back-wall soot stone blocks for relief behind the fire
  for (let row = 0; row < 4; row++) {
    const y = 0.28 + row * 0.31;
    const cols = 4;
    for (let col = 0; col < cols; col++) {
      const stagger = (row % 2) * 0.12 - 0.06;
      const x = -0.68 + col * 0.45 + stagger;
      const bGeo = createFacetedStoneGeometry(0.41, 0.27, 0.11, 200 + row * 10 + col, 0.07);
      const block = new THREE.Mesh(bGeo, sootStoneMat);
      block.position.set(x, y, -2.47);
      block.receiveShadow = true;
      fpGroup.add(block);
    }
  }

  // Angled firebox side cheeks
  const cheekGeo = scaleGeometryUVs(new THREE.BoxGeometry(0.16, 1.6, 1.02), 0.8, 1.1);
  const leftCheek = new THREE.Mesh(cheekGeo, sootStoneMat);
  leftCheek.position.set(-0.97, 0.86, -2.08);
  leftCheek.rotation.y = -0.11;
  leftCheek.receiveShadow = true;
  leftCheek.castShadow = true;
  fpGroup.add(leftCheek);

  const rightCheek = new THREE.Mesh(cheekGeo, sootStoneMat);
  rightCheek.position.set(0.97, 0.86, -2.08);
  rightCheek.rotation.y = 0.11;
  rightCheek.receiveShadow = true;
  rightCheek.castShadow = true;
  fpGroup.add(rightCheek);

  // Dark firebox ceiling/throat baffle above y = 1.52 so no bright holes appear up the flue
  const throatBaffle = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.18, 0.96), mortarMat);
  throatBaffle.position.set(0, 1.66, -2.06);
  fpGroup.add(throatBaffle);

  // 3. Hand-assembled Stone Piers (left & right of opening x = -0.875..+0.875, y = 0.10..1.05)
  const pierCourses = 4;
  const courseH = (1.05 - 0.1) / pierCourses;
  for (let side of [-1, 1]) {
    for (let row = 0; row < pierCourses; row++) {
      const y = 0.1 + courseH * (row + 0.5);
      const split = row % 2 === 0 ? 0.56 : 0.44;
      const outerW = 0.54 * split;
      const innerW = 0.54 * (1 - split);

      const innerX = side * (0.875 + innerW * 0.5);
      const outerX = side * (0.875 + innerW + outerW * 0.5);

      const innerGeo = createFacetedStoneGeometry(
        innerW - 0.015,
        courseH - 0.016,
        0.52,
        300 + row * 7 + (side > 0 ? 50 : 0),
        0.09,
      );
      const innerStone = new THREE.Mesh(innerGeo, pickStoneMat());
      innerStone.position.set(innerX, y, -1.78 + (rand() - 0.5) * 0.02);
      innerStone.castShadow = true;
      innerStone.receiveShadow = true;
      fpGroup.add(innerStone);

      const outerGeo = createFacetedStoneGeometry(
        outerW - 0.015,
        courseH - 0.016,
        0.54,
        400 + row * 7 + (side > 0 ? 50 : 0),
        0.09,
      );
      const outerStone = new THREE.Mesh(outerGeo, pickStoneMat());
      outerStone.position.set(outerX, y, -1.79 + (rand() - 0.5) * 0.02);
      outerStone.castShadow = true;
      outerStone.receiveShadow = true;
      fpGroup.add(outerStone);
    }

    // Solid side return masonry behind piers
    const pierBacking = new THREE.Mesh(
      scaleGeometryUVs(new THREE.BoxGeometry(0.48, 1.52, 0.92), 0.7, 1.2),
      stoneMats[1],
    );
    pierBacking.position.set(side * 1.18, 0.86, -2.06);
    pierBacking.castShadow = true;
    pierBacking.receiveShadow = true;
    fpGroup.add(pierBacking);
  }

  // 4. Arched Stone Lintel (opening spans x = -0.875..+0.875, arching from y = 1.05 up to y = 1.55)
  const archHalfSpan = 0.875;
  const archRise = 0.5;
  const springY = 1.05;
  const voussoirCount = 11;

  for (let i = 0; i < voussoirCount; i++) {
    const t = (i + 0.5) / voussoirCount;
    const theta = Math.PI * (1 - t); // left PI -> right 0
    const isKeystone = i === Math.floor(voussoirCount / 2);

    const cx = -archHalfSpan * Math.cos(theta);
    const cy = springY + archRise * Math.sin(theta);

    // Tangent of ellipse (-a cos t, b sin t) -> dx/dt = a sin t, dy/dt = b cos t
    const tangentAngle = Math.atan2(archRise * Math.cos(theta), archHalfSpan * Math.sin(theta));
    const stoneW = isKeystone ? 0.25 : 0.22;
    const stoneH = isKeystone ? 0.30 : 0.25;
    const stoneD = isKeystone ? 0.48 : 0.44;

    const vGeo = createFacetedStoneGeometry(stoneW, stoneH, stoneD, 500 + i * 13, 0.085);
    const voussoir = new THREE.Mesh(vGeo, pickStoneMat());

    // Push radial center outward from opening edge by half stone height
    const nx = -Math.cos(theta);
    const ny = Math.sin(theta);
    voussoir.position.set(
      cx + nx * (stoneH * 0.42),
      cy + ny * (stoneH * 0.42),
      isKeystone ? -1.68 : -1.70 + (rand() - 0.5) * 0.025,
    );
    voussoir.rotation.z = tangentAngle;
    voussoir.castShadow = true;
    voussoir.receiveShadow = true;
    fpGroup.add(voussoir);
  }

  // Spandrel backing filling the corners between the arch curve and the mantel at y = 1.78
  const breastLowerCore = new THREE.Mesh(new THREE.BoxGeometry(2.68, 0.72, 0.88), mortarMat);
  breastLowerCore.position.set(0, 1.98, -2.08);
  breastLowerCore.castShadow = true;
  breastLowerCore.receiveShadow = true;
  fpGroup.add(breastLowerCore);

  // Corner spandrel stones flanking the arch (y = 1.15..1.72)
  for (let side of [-1, 1]) {
    const spandrel1 = new THREE.Mesh(
      createFacetedStoneGeometry(0.46, 0.31, 0.46, 610 + side * 7, 0.08),
      pickStoneMat(),
    );
    spandrel1.position.set(side * 1.16, 1.24, -1.74);
    spandrel1.castShadow = true;
    spandrel1.receiveShadow = true;
    fpGroup.add(spandrel1);

    const spandrel2 = new THREE.Mesh(
      createFacetedStoneGeometry(0.62, 0.29, 0.46, 630 + side * 7, 0.08),
      pickStoneMat(),
    );
    spandrel2.position.set(side * 1.05, 1.56, -1.74);
    spandrel2.castShadow = true;
    spandrel2.receiveShadow = true;
    fpGroup.add(spandrel2);
  }

  // 5. Chimney Breast above mantel (y = 1.85..3.85)
  const upperCore = new THREE.Mesh(new THREE.BoxGeometry(2.34, 2.02, 0.84), mortarMat);
  upperCore.position.set(0, 2.86, -2.06);
  upperCore.castShadow = true;
  upperCore.receiveShadow = true;
  fpGroup.add(upperCore);

  const upperRows = 6;
  const upperRowH = 0.31;
  for (let row = 0; row < upperRows; row++) {
    const y = 2.02 + row * upperRowH;
    const cols = row % 2 === 0 ? 4 : 5;
    const totalW = 2.34;
    const blockW = totalW / cols;
    for (let col = 0; col < cols; col++) {
      const x = -totalW * 0.5 + blockW * (col + 0.5);
      const geo = createFacetedStoneGeometry(
        blockW - 0.018,
        upperRowH - 0.018,
        0.38,
        700 + row * 19 + col,
        0.08,
      );
      const stone = new THREE.Mesh(geo, pickStoneMat());
      stone.position.set(x, y, -1.68 + (rand() - 0.5) * 0.025);
      stone.castShadow = true;
      stone.receiveShadow = true;
      fpGroup.add(stone);
    }
  }

  // 6. Chunky Rustic Timber Mantel Shelf around y = 1.78, z = -1.42
  const timberMat = new THREE.MeshStandardMaterial({
    color: 0x593a29,
    bumpMap: textures.stoneBump,
    bumpScale: 0.018,
    roughness: 0.82,
    metalness: 0.02,
  });

  const mantelBeamGeo = createFacetedStoneGeometry(2.84, 0.14, 0.42, 888, 0.045);
  const mantelBeam = new THREE.Mesh(mantelBeamGeo, timberMat);
  mantelBeam.position.set(0, 1.78, -1.44);
  mantelBeam.castShadow = true;
  mantelBeam.receiveShadow = true;
  fpGroup.add(mantelBeam);

  // Two stone corbels supporting the mantel
  for (let side of [-1, 1]) {
    const corbel = new THREE.Mesh(
      createFacetedStoneGeometry(0.24, 0.18, 0.32, 910 + side, 0.07),
      stoneMats[2],
    );
    corbel.position.set(side * 1.04, 1.65, -1.49);
    corbel.castShadow = true;
    corbel.receiveShadow = true;
    fpGroup.add(corbel);
  }

  // Quiet Mantel Details (top of mantel is around y = 1.85)
  // a) Glowing beeswax stub candle on the right side
  const candleGroup = new THREE.Group();
  candleGroup.position.set(0.76, 1.85, -1.38);

  const waxMat = new THREE.MeshStandardMaterial({
    color: 0xe6bf82,
    emissive: 0x6b320a,
    emissiveIntensity: 0.35,
    roughness: 0.65,
  });
  const waxMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.04, 0.11, 16), waxMat);
  waxMesh.position.y = 0.055;
  waxMesh.castShadow = true;
  candleGroup.add(waxMesh);

  const wickMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.003, 0.003, 0.018, 6),
    new THREE.MeshBasicMaterial({ color: 0x1a120e }),
  );
  wickMesh.position.y = 0.115;
  candleGroup.add(wickMesh);

  const candleFlameMesh = new THREE.Mesh(
    new THREE.ConeGeometry(0.011, 0.034, 10),
    new THREE.MeshBasicMaterial({ color: 0xffd788 }),
  );
  candleFlameMesh.position.y = 0.136;
  candleGroup.add(candleFlameMesh);

  const candleGlow = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: textures.glowSprite,
      color: 0xffa644,
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  candleGlow.position.set(0, 0.136, 0);
  candleGlow.scale.set(0.24, 0.24, 1);
  candleGroup.add(candleGlow);

  fpGroup.add(candleGroup);

  // b) Two small mossy hearth stones on the left side of the mantel
  const mossStoneMat = new THREE.MeshStandardMaterial({
    color: 0x4f5c43,
    roughness: 0.92,
    bumpMap: textures.stoneBump,
    bumpScale: 0.02,
  });
  const riverStoneMat = new THREE.MeshStandardMaterial({
    color: 0x6b635e,
    roughness: 0.84,
  });

  const pebble1 = new THREE.Mesh(new THREE.IcosahedronGeometry(0.055, 1), mossStoneMat);
  pebble1.scale.set(1.25, 0.72, 1.0);
  pebble1.position.set(-0.82, 1.885, -1.39);
  pebble1.rotation.y = 0.4;
  pebble1.castShadow = true;
  fpGroup.add(pebble1);

  const pebble2 = new THREE.Mesh(new THREE.IcosahedronGeometry(0.038, 1), riverStoneMat);
  pebble2.scale.set(1.15, 0.65, 0.95);
  pebble2.position.set(-0.71, 1.872, -1.36);
  pebble2.rotation.y = -0.7;
  pebble2.castShadow = true;
  fpGroup.add(pebble2);

  return { fpGroup, candleGlow, candleFlameMesh };
}

function buildFireAndLogs(textures) {
  const fireGroup = new THREE.Group();

  // 1. Animated glowing ember bed beneath the logs
  const emberBedMat = createEmberBedMaterial();
  const emberBedGeo = new THREE.CircleGeometry(0.56, 36);
  emberBedGeo.rotateX(-Math.PI / 2);
  const emberBed = new THREE.Mesh(emberBedGeo, emberBedMat);
  emberBed.position.set(0, 0.115, -1.98);
  fireGroup.add(emberBed);

  // 2. Charred split logs (3-4 stacked around x = 0, y = 0.16..0.34, z = -1.98)
  const logMat = new THREE.MeshStandardMaterial({
    color: 0x201511,
    bumpMap: textures.stoneBump,
    bumpScale: 0.03,
    roughness: 0.94,
    metalness: 0.02,
  });
  const glowingCrackMat = new THREE.MeshBasicMaterial({
    color: 0xff5a14,
  });

  const logSpecs = [
    { pos: [-0.14, 0.17, -2.02], rot: [0.06, 0.35, 1.52], len: 0.76, r: 0.072 },
    { pos: [0.16, 0.17, -1.96], rot: [-0.05, -0.42, 1.59], len: 0.72, r: 0.068 },
    { pos: [0.0, 0.26, -1.98], rot: [0.18, 0.14, 1.44], len: 0.68, r: 0.064 },
    { pos: [-0.04, 0.24, -2.08], rot: [-0.22, -0.78, 1.38], len: 0.56, r: 0.055 },
  ];

  logSpecs.forEach((spec) => {
    const logHolder = new THREE.Group();
    logHolder.position.set(...spec.pos);
    logHolder.rotation.set(...spec.rot);

    const cylGeo = new THREE.CylinderGeometry(spec.r * 0.92, spec.r, spec.len, 12, 4);
    const logMesh = new THREE.Mesh(cylGeo, logMat);
    logMesh.castShadow = true;
    logMesh.receiveShadow = true;
    logHolder.add(logMesh);

    // Subtle glowing ember crack tucked along the underside of each log
    const crackGeo = new THREE.CylinderGeometry(spec.r * 0.55, spec.r * 0.55, spec.len * 0.62, 6);
    const crackMesh = new THREE.Mesh(crackGeo, glowingCrackMat);
    crackMesh.position.set(0, -spec.r * 0.45, spec.r * 0.18);
    logHolder.add(crackMesh);

    fireGroup.add(logHolder);
  });

  // 3. Multi-layered custom GLSL ShaderMaterial flames (3 intersecting curved flame sheets)
  const flameMaterials = [];
  const sheetConfigs = [
    { angleY: 0.0, offsetX: 0.0, offsetZ: -1.97, width: 0.92, height: 0.86, curve: 0.09, seed: 0.17 },
    { angleY: 0.54, offsetX: -0.05, offsetZ: -1.99, width: 0.84, height: 0.82, curve: -0.08, seed: 1.43 },
    { angleY: -0.52, offsetX: 0.05, offsetZ: -1.96, width: 0.84, height: 0.80, curve: 0.08, seed: 2.81 },
  ];

  sheetConfigs.forEach((cfg) => {
    const geo = new THREE.PlaneGeometry(cfg.width, cfg.height, 14, 18);
    // Shift pivot to base of flame so flames rise from y = 0.14
    geo.translate(0, cfg.height * 0.5, 0);

    // Gently curve the plane into a soft 3D ribbon
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      const uNorm = px / (cfg.width * 0.5);
      const bend = (1 - uNorm * uNorm) * cfg.curve * (0.4 + 0.6 * (py / cfg.height));
      pos.setZ(i, pos.getZ(i) + bend);
    }
    pos.needsUpdate = true;

    const mat = createFlameMaterial(cfg.seed);
    flameMaterials.push(mat);

    const sheet = new THREE.Mesh(geo, mat);
    sheet.position.set(cfg.offsetX, 0.14, cfg.offsetZ);
    sheet.rotation.y = cfg.angleY;
    fireGroup.add(sheet);
  });

  // 4. Soft warm inner core glow sprite + atmospheric firebox halo
  const coreGlowMat = new THREE.SpriteMaterial({
    map: textures.glowSprite,
    color: 0xffaa42,
    transparent: true,
    opacity: 0.46,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const coreGlowSprite = new THREE.Sprite(coreGlowMat);
  coreGlowSprite.position.set(0, 0.42, -1.93);
  coreGlowSprite.scale.set(1.32, 1.02, 1);
  fireGroup.add(coreGlowSprite);

  const haloGlowMat = new THREE.SpriteMaterial({
    map: textures.glowSprite,
    color: 0xff681d,
    transparent: true,
    opacity: 0.22,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const haloGlowSprite = new THREE.Sprite(haloGlowMat);
  haloGlowSprite.position.set(0, 0.58, -2.06);
  haloGlowSprite.scale.set(2.1, 1.65, 1);
  fireGroup.add(haloGlowSprite);

  return {
    fireGroup,
    emberBedMat,
    flameMaterials,
    coreGlowSprite,
    haloGlowSprite,
  };
}

function buildSnowyPineTree(height, seed, mats) {
  const rand = makeSeededRandom(seed);
  const tree = new THREE.Group();

  const trunkH = height * 0.22;
  const trunkR = height * 0.045;
  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(trunkR * 0.55, trunkR, trunkH, 6),
    mats.barkMat,
  );
  trunk.position.y = trunkH * 0.5;
  tree.add(trunk);

  const tierCount = height > 2.4 ? 5 : 4;
  const foliageStart = trunkH * 0.72;
  const foliageSpan = height - foliageStart;

  for (let i = 0; i < tierCount; i++) {
    const t = i / (tierCount - 1);
    const tierH = (foliageSpan / tierCount) * (1.58 - t * 0.28);
    const tierR = height * (0.29 - t * 0.16) * (0.94 + rand() * 0.12);
    const tierY = foliageStart + (i / tierCount) * (foliageSpan * 0.86) + tierH * 0.45;
    const rotY = rand() * Math.PI * 2;

    const bough = new THREE.Mesh(
      new THREE.ConeGeometry(tierR, tierH, 7),
      i % 2 === 0 ? mats.spruceMatA : mats.spruceMatB,
    );
    bough.position.y = tierY;
    bough.rotation.y = rotY;
    tree.add(bough);

    // Thick bright snow cap nested on top of each evergreen bough tier
    const capR = tierR * 0.88;
    const capH = tierH * 0.62;
    const snowCap = new THREE.Mesh(
      new THREE.ConeGeometry(capR, capH, 7),
      mats.snowCapMat,
    );
    snowCap.position.y = tierY + tierH * 0.24;
    snowCap.rotation.y = rotY + 0.18;
    tree.add(snowCap);
  }

  return tree;
}

function buildNookAndWindow(textures) {
  const nookGroup = new THREE.Group();

  const wallMat = new THREE.MeshStandardMaterial({
    map: textures.stoneColor,
    bumpMap: textures.stoneBump,
    bumpScale: 0.036,
    color: 0xc8b8ac,
    roughness: 0.85,
    metalness: 0.03,
  });

  // Back flank walls closing the alcove behind the fireplace piers (z = -2.48)
  const flankGeo = scaleGeometryUVs(new THREE.BoxGeometry(1.15, 3.85, 0.2), 0.9, 2.2);
  const leftFlank = new THREE.Mesh(flankGeo, wallMat);
  leftFlank.position.set(-1.62, 1.925, -2.48);
  leftFlank.receiveShadow = true;
  nookGroup.add(leftFlank);

  const rightFlank = new THREE.Mesh(flankGeo, wallMat);
  rightFlank.position.set(1.62, 1.925, -2.48);
  rightFlank.receiveShadow = true;
  nookGroup.add(rightFlank);

  // Right angled dark-stone alcove wall: (+2.88, 1.55) -> (+1.98, -2.50)
  const dx = 0.9;
  const dz = -4.05;
  const wallLen = Math.hypot(dx, dz); // ~4.149
  const wallHeight = 3.85;
  const wallAngle = Math.atan2(4.05, 0.9); // ~1.352 rad

  const rightWallGeo = scaleGeometryUVs(
    new THREE.BoxGeometry(wallLen, wallHeight, 0.22),
    2.4,
    2.2,
  );
  const rightWall = new THREE.Mesh(rightWallGeo, wallMat);
  rightWall.position.set(2.43, wallHeight * 0.5, -0.475);
  rightWall.rotation.y = Math.PI - wallAngle;
  rightWall.receiveShadow = true;
  nookGroup.add(rightWall);

  // Left angled wall with big tall floor-to-lintel Frosted French Window (z ≈ -0.55)
  const leftWallGroup = new THREE.Group();
  leftWallGroup.position.set(-2.88, 0, 1.55);
  leftWallGroup.rotation.y = wallAngle;

  const winU = 2.15;
  const winHalfW = 0.84; // width = 1.68
  const winBottomY = 0.14;
  const winTopY = 2.38; // height = 2.24
  const winHeight = winTopY - winBottomY;
  const winCenterY = (winBottomY + winTopY) * 0.5; // 1.26

  const wallShape = new THREE.Shape();
  wallShape.moveTo(0, 0);
  wallShape.lineTo(wallLen, 0);
  wallShape.lineTo(wallLen, wallHeight);
  wallShape.lineTo(0, wallHeight);
  wallShape.closePath();

  const windowHole = new THREE.Path();
  windowHole.moveTo(winU - winHalfW, winBottomY);
  windowHole.lineTo(winU - winHalfW, winTopY);
  windowHole.lineTo(winU + winHalfW, winTopY);
  windowHole.lineTo(winU + winHalfW, winBottomY);
  windowHole.closePath();
  wallShape.holes.push(windowHole);

  const leftWallGeo = scaleGeometryUVs(
    new THREE.ExtrudeGeometry(wallShape, {
      depth: 0.22,
      bevelEnabled: false,
      curveSegments: 12,
    }),
    0.58,
    0.58,
  );
  const leftWallMesh = new THREE.Mesh(leftWallGeo, wallMat);
  leftWallMesh.position.z = -0.22; // inner room face at local z = 0
  leftWallMesh.receiveShadow = true;
  leftWallGroup.add(leftWallMesh);

  // French window & outdoor winter forest assembly centered at (winU, 0, 0)
  const windowGroup = new THREE.Group();
  windowGroup.position.set(winU, 0, 0);

  // Beveled stone surround (wide threshold sill, jamb posts, chunky lintel header)
  const trimStoneMat = new THREE.MeshStandardMaterial({
    map: textures.stoneColor,
    bumpMap: textures.stoneBump,
    bumpScale: 0.035,
    color: 0xd6c7bc,
    roughness: 0.85,
  });

  const sillMesh = new THREE.Mesh(
    createFacetedStoneGeometry(winHalfW * 2 + 0.30, 0.11, 0.32, 940, 0.055),
    trimStoneMat,
  );
  sillMesh.position.set(0, 0.095, -0.09);
  sillMesh.receiveShadow = true;
  sillMesh.castShadow = true;
  windowGroup.add(sillMesh);

  // Left & right stone jamb posts
  const jambCourseCount = 4;
  const jambCourseH = winHeight / jambCourseCount;
  for (const side of [-1, 1]) {
    for (let row = 0; row < jambCourseCount; row++) {
      const jy = winBottomY + jambCourseH * (row + 0.5);
      const jStone = new THREE.Mesh(
        createFacetedStoneGeometry(0.16, jambCourseH - 0.015, 0.28, 950 + row * 7 + (side > 0 ? 20 : 0), 0.065),
        trimStoneMat,
      );
      jStone.position.set(side * (winHalfW + 0.075), jy, -0.09);
      jStone.castShadow = true;
      jStone.receiveShadow = true;
      windowGroup.add(jStone);
    }
  }

  // Chunky stone lintel header across top (y ≈ 2.45)
  const lintelCount = 3;
  const lintelTotalW = winHalfW * 2 + 0.34;
  const lintelW = lintelTotalW / lintelCount;
  for (let i = 0; i < lintelCount; i++) {
    const lx = -lintelTotalW * 0.5 + lintelW * (i + 0.5);
    const lStone = new THREE.Mesh(
      createFacetedStoneGeometry(lintelW - 0.016, 0.16, 0.30, 980 + i, 0.06),
      trimStoneMat,
    );
    lStone.position.set(lx, winTopY + 0.07, -0.085);
    lStone.castShadow = true;
    lStone.receiveShadow = true;
    windowGroup.add(lStone);
  }

  // Double French casement doors & 16-pane muntins (2 columns x 4 rows per door)
  const woodMat = new THREE.MeshStandardMaterial({
    color: 0x2c1f18,
    roughness: 0.84,
  });

  // Outer door frame rails & stiles
  for (const side of [-1, 1]) {
    const outerStile = new THREE.Mesh(
      new THREE.BoxGeometry(0.044, winHeight, 0.046),
      woodMat,
    );
    outerStile.position.set(side * (winHalfW - 0.022), winCenterY, -0.105);
    windowGroup.add(outerStile);

    // Mid vertical mullion per door at x = ±0.42
    const midMullion = new THREE.Mesh(
      new THREE.BoxGeometry(0.028, winHeight - 0.04, 0.038),
      woodMat,
    );
    midMullion.position.set(side * 0.42, winCenterY, -0.105);
    windowGroup.add(midMullion);
  }

  // Top & bottom horizontal rails
  const topRail = new THREE.Mesh(new THREE.BoxGeometry(winHalfW * 2, 0.046, 0.046), woodMat);
  topRail.position.set(0, winTopY - 0.023, -0.105);
  windowGroup.add(topRail);

  const botRail = new THREE.Mesh(new THREE.BoxGeometry(winHalfW * 2, 0.046, 0.046), woodMat);
  botRail.position.set(0, winBottomY + 0.023, -0.105);
  windowGroup.add(botRail);

  // Thicker center vertical astragal meeting stile (x = 0)
  const centerAstragal = new THREE.Mesh(
    new THREE.BoxGeometry(0.064, winHeight, 0.054),
    woodMat,
  );
  centerAstragal.position.set(0, winCenterY, -0.102);
  windowGroup.add(centerAstragal);

  // Three horizontal transoms dividing 0.14..2.38 into 4 equal rows (y = 0.70, 1.26, 1.82)
  const rowH = winHeight / 4;
  for (let r = 1; r <= 3; r++) {
    const ty = winBottomY + r * rowH;
    const transom = new THREE.Mesh(
      new THREE.BoxGeometry(winHalfW * 2 - 0.04, 0.028, 0.038),
      woodMat,
    );
    transom.position.set(0, ty, -0.105);
    windowGroup.add(transom);
  }

  // Two subtle warm brass latch handles at mid-height (y ≈ 1.15)
  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xc49c54,
    metalness: 0.65,
    roughness: 0.34,
  });
  for (const side of [-1, 1]) {
    const latchBase = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.052, 0.012), brassMat);
    latchBase.position.set(side * 0.022, 1.15, -0.072);
    windowGroup.add(latchBase);

    const latchLever = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.011, 0.014), brassMat);
    latchLever.position.set(side * 0.036, 1.138, -0.064);
    windowGroup.add(latchLever);
  }

  // Subtle piled snow ledges on exterior stone sill and lower transoms (fog: false)
  const ledgeSnowMat = new THREE.MeshStandardMaterial({
    color: 0xd5e6fa,
    emissive: 0x4b6a96,
    emissiveIntensity: 0.45,
    roughness: 0.9,
    fog: false,
  });
  const sillSnow = new THREE.Mesh(
    createFacetedStoneGeometry(winHalfW * 2 + 0.12, 0.045, 0.12, 991, 0.14),
    ledgeSnowMat,
  );
  sillSnow.position.set(0, 0.165, -0.195);
  windowGroup.add(sillSnow);

  for (const side of [-1, 1]) {
    const barSnow = new THREE.Mesh(
      createFacetedStoneGeometry(0.72, 0.022, 0.034, 995 + side, 0.14),
      ledgeSnowMat,
    );
    barSnow.position.set(side * 0.42, winBottomY + rowH + 0.018, -0.135);
    windowGroup.add(barSnow);
  }

  // Per-pane frosted glass: 1.68 x 2.24 with UVs scaled 4x4 so frostMask frames every one of the 16 panes
  const glassGeo = scaleGeometryUVs(new THREE.PlaneGeometry(winHalfW * 2, winHeight), 4, 4);
  const frostGlassMat = new THREE.MeshStandardMaterial({
    map: textures.frostMask,
    color: 0xb8d6f5,
    emissive: 0x223e66,
    emissiveIntensity: 0.30,
    transparent: true,
    opacity: 0.86,
    roughness: 0.36,
    metalness: 0.04,
    depthWrite: false,
    fog: false,
  });
  const frostGlass = new THREE.Mesh(glassGeo, frostGlassMat);
  frostGlass.position.set(0, winCenterY, -0.125);
  windowGroup.add(frostGlass);

  // --- Outdoor Moonlit Winter Scene (-localZ exterior space, ALL fog: false) ---
  // Wide twilight sky backdrop (local z = -4.2, width 8.4, height 5.8)
  const twilightMat = createTwilightBackdropMaterial();
  const twilightPlane = new THREE.Mesh(new THREE.PlaneGeometry(8.4, 5.8), twilightMat);
  twilightPlane.position.set(0.1, 2.35, -4.2);
  windowGroup.add(twilightPlane);

  // Dedicated outdoor cool moonlight illuminating the snowdrifts & pine trees
  const outdoorMoonLight = new THREE.PointLight(0x8bb6f0, 3.0, 6.2, 1.15);
  outdoorMoonLight.position.set(0.5, 2.8, -1.75);
  outdoorMoonLight.castShadow = false;
  windowGroup.add(outdoorMoonLight);

  // Moonlit snowy ground & rolling snowdrifts (local z = -0.35..-4.15, y = 0.0..0.55)
  const snowbankMat = new THREE.MeshStandardMaterial({
    color: 0x9cbde3,
    emissive: 0x263c5c,
    emissiveIntensity: 0.78,
    roughness: 0.88,
    metalness: 0.02,
    flatShading: true,
    fog: false,
  });
  const snowbankBackMat = new THREE.MeshStandardMaterial({
    color: 0x7ea2cf,
    emissive: 0x1e324f,
    emissiveIntensity: 0.72,
    roughness: 0.9,
    metalness: 0.02,
    flatShading: true,
    fog: false,
  });

  const groundPlane = new THREE.Mesh(new THREE.PlaneGeometry(7.8, 4.1), snowbankMat);
  groundPlane.rotation.x = -Math.PI / 2 - 0.06;
  groundPlane.position.set(0.1, 0.14, -2.25);
  windowGroup.add(groundPlane);

  const driftSpecs = [
    { pos: [-1.15, 0.04, -1.05], scale: [1.55, 0.24, 0.95], mat: snowbankMat },
    { pos: [1.25, 0.06, -1.35], scale: [1.7, 0.28, 1.05], mat: snowbankMat },
    { pos: [0.05, 0.12, -2.75], scale: [2.9, 0.42, 1.35], mat: snowbankBackMat },
  ];
  for (const d of driftSpecs) {
    const mound = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 10), d.mat);
    mound.position.set(...d.pos);
    mound.scale.set(...d.scale);
    windowGroup.add(mound);
  }

  // 9 Stylized 3D Snow-Laden Pine / Fir Trees across 3 parallax depths
  const treeMats = {
    barkMat: new THREE.MeshStandardMaterial({
      color: 0x2a1d19,
      roughness: 0.94,
      fog: false,
    }),
    spruceMatA: new THREE.MeshStandardMaterial({
      color: 0x19323d,
      emissive: 0x0a1824,
      emissiveIntensity: 0.36,
      roughness: 0.88,
      flatShading: true,
      fog: false,
    }),
    spruceMatB: new THREE.MeshStandardMaterial({
      color: 0x142733,
      emissive: 0x08131d,
      emissiveIntensity: 0.36,
      roughness: 0.88,
      flatShading: true,
      fog: false,
    }),
    snowCapMat: new THREE.MeshStandardMaterial({
      color: 0xcfe3fa,
      emissive: 0x3f5f8a,
      emissiveIntensity: 0.48,
      roughness: 0.86,
      flatShading: true,
      fog: false,
    }),
  };

  const treeSpecs = [
    // Near depth (z ≈ -0.95)
    { x: -1.25, y: 0.08, z: -0.95, h: 2.05, seed: 101 },
    { x: 1.32, y: 0.08, z: -1.00, h: 2.25, seed: 102 },
    // Mid depth (z ≈ -1.85) — visible right through the center & side panes
    { x: -0.50, y: 0.12, z: -1.80, h: 2.55, seed: 201 },
    { x: 0.56, y: 0.12, z: -1.92, h: 2.30, seed: 202 },
    { x: -1.95, y: 0.12, z: -1.88, h: 2.85, seed: 203 },
    { x: 2.02, y: 0.12, z: -1.85, h: 2.70, seed: 204 },
    // Far depth (z ≈ -3.05) — tall hero silhouettes & horizon depth
    { x: -0.05, y: 0.22, z: -3.05, h: 3.15, seed: 301 },
    { x: -1.38, y: 0.22, z: -3.12, h: 3.35, seed: 302 },
    { x: 1.42, y: 0.22, z: -2.98, h: 2.95, seed: 303 },
  ];

  const treeSways = [];
  for (let i = 0; i < treeSpecs.length; i++) {
    const spec = treeSpecs[i];
    const tree = buildSnowyPineTree(spec.h, spec.seed, treeMats);
    tree.position.set(spec.x, spec.y, spec.z);
    windowGroup.add(tree);
    treeSways.push({
      pivot: tree,
      phase: i * 1.15,
      freq: 0.45 + (i % 3) * 0.12,
      amp: 0.010 + (i % 2) * 0.005,
    });
  }

  // Rich Multi-Depth Falling Snow (160 particles spanning z = -0.28..-2.9, x = -1.75..+1.75, y = 0.05..2.9)
  const snowRand = makeSeededRandom(5502);
  const snowCount = 160;
  const snowPositions = new Float32Array(snowCount * 3);
  const snowSizes = new Float32Array(snowCount);
  const snowAlphas = new Float32Array(snowCount);
  const snowColors = new Float32Array(snowCount * 3);
  const snowVel = [];

  for (let i = 0; i < snowCount; i++) {
    const zPos = -0.28 - snowRand() * 2.62; // -0.28..-2.90
    const nearFactor = 1.0 - (-zPos - 0.28) / 2.62; // 1 = near glass, 0 = far pines

    snowPositions[i * 3] = (snowRand() - 0.5) * 3.5;
    snowPositions[i * 3 + 1] = 0.05 + snowRand() * 2.85;
    snowPositions[i * 3 + 2] = zPos;

    snowSizes[i] = 0.024 + nearFactor * 0.036 + snowRand() * 0.022;
    snowAlphas[i] = 0.36 + nearFactor * 0.34 + snowRand() * 0.24;
    snowColors[i * 3] = 0.84 + nearFactor * 0.12;
    snowColors[i * 3 + 1] = 0.92 + nearFactor * 0.06;
    snowColors[i * 3 + 2] = 1.0;

    snowVel.push({
      speedY: 0.16 + nearFactor * 0.12 + snowRand() * 0.14,
      driftFreq: 0.7 + snowRand() * 1.2,
      phase: snowRand() * Math.PI * 2,
    });
  }

  const snowGeo = new THREE.BufferGeometry();
  snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPositions, 3));
  snowGeo.setAttribute('aSize', new THREE.BufferAttribute(snowSizes, 1));
  snowGeo.setAttribute('aAlpha', new THREE.BufferAttribute(snowAlphas, 1));
  snowGeo.setAttribute('aColor', new THREE.BufferAttribute(snowColors, 3));

  const snowMat = createParticleShaderMaterial(textures.glowSprite, THREE.NormalBlending);
  const snowPoints = new THREE.Points(snowGeo, snowMat);
  windowGroup.add(snowPoints);

  leftWallGroup.add(windowGroup);
  nookGroup.add(leftWallGroup);

  return {
    nookGroup,
    twilightMat,
    snowGeo,
    snowVel,
    snowBounds: { halfW: 1.75, minY: 0.05, maxY: 2.9 },
    treeSways,
  };
}

function buildAtmosphereParticles(textures) {
  const rand = makeSeededRandom(7331);

  // 1. Rising glowing ember sparks inside the firebox (~55 particles)
  const emberCount = 55;
  const emberPositions = new Float32Array(emberCount * 3);
  const emberSizes = new Float32Array(emberCount);
  const emberAlphas = new Float32Array(emberCount);
  const emberColors = new Float32Array(emberCount * 3);
  const emberState = [];

  for (let i = 0; i < emberCount; i++) {
    const life = rand();
    emberPositions[i * 3] = (rand() - 0.5) * 0.72;
    emberPositions[i * 3 + 1] = 0.16 + life * 1.55;
    emberPositions[i * 3 + 2] = -1.98 + (rand() - 0.5) * 0.34;

    emberSizes[i] = 0.024 + rand() * 0.036;
    emberAlphas[i] = 0;
    emberColors[i * 3] = 1.0;
    emberColors[i * 3 + 1] = 0.42 + rand() * 0.38;
    emberColors[i * 3 + 2] = 0.06 + rand() * 0.10;

    emberState.push({
      life,
      speed: 0.32 + rand() * 0.38,
      swirlFreq: 1.8 + rand() * 2.5,
      swirlAmp: 0.06 + rand() * 0.12,
      phase: rand() * Math.PI * 2,
      baseX: (rand() - 0.5) * 0.65,
      baseZ: -1.98 + (rand() - 0.5) * 0.30,
    });
  }

  const emberGeo = new THREE.BufferGeometry();
  emberGeo.setAttribute('position', new THREE.BufferAttribute(emberPositions, 3));
  emberGeo.setAttribute('aSize', new THREE.BufferAttribute(emberSizes, 1));
  emberGeo.setAttribute('aAlpha', new THREE.BufferAttribute(emberAlphas, 1));
  emberGeo.setAttribute('aColor', new THREE.BufferAttribute(emberColors, 3));

  const emberMat = createParticleShaderMaterial(textures.glowSprite, THREE.AdditiveBlending);
  const emberPoints = new THREE.Points(emberGeo, emberMat);

  // 2. Slow-floating warm dust motes in the foreground room air (~45 particles, z = 0.6..2.2)
  const dustCount = 45;
  const dustPositions = new Float32Array(dustCount * 3);
  const dustSizes = new Float32Array(dustCount);
  const dustAlphas = new Float32Array(dustCount);
  const dustColors = new Float32Array(dustCount * 3);
  const dustState = [];

  for (let i = 0; i < dustCount; i++) {
    const bx = (rand() - 0.5) * 3.4;
    const by = 0.25 + rand() * 1.4;
    const bz = 0.6 + rand() * 1.6;

    dustPositions[i * 3] = bx;
    dustPositions[i * 3 + 1] = by;
    dustPositions[i * 3 + 2] = bz;

    dustSizes[i] = 0.026 + rand() * 0.032;
    dustAlphas[i] = 0.22;
    dustColors[i * 3] = 1.0;
    dustColors[i * 3 + 1] = 0.87;
    dustColors[i * 3 + 2] = 0.68;

    dustState.push({
      bx,
      by,
      bz,
      freqX: 0.25 + rand() * 0.35,
      freqY: 0.22 + rand() * 0.30,
      freqZ: 0.20 + rand() * 0.28,
      phase: rand() * Math.PI * 2,
      baseAlpha: 0.14 + rand() * 0.24,
    });
  }

  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPositions, 3));
  dustGeo.setAttribute('aSize', new THREE.BufferAttribute(dustSizes, 1));
  dustGeo.setAttribute('aAlpha', new THREE.BufferAttribute(dustAlphas, 1));
  dustGeo.setAttribute('aColor', new THREE.BufferAttribute(dustColors, 3));

  const dustMat = createParticleShaderMaterial(textures.glowSprite, THREE.AdditiveBlending);
  const dustPoints = new THREE.Points(dustGeo, dustMat);

  return {
    emberPoints,
    emberGeo,
    emberState,
    dustPoints,
    dustGeo,
    dustState,
  };
}

export function createFireplace(textures) {
  const group = new THREE.Group();

  // Floor & circular woven rug
  const floorGroup = buildHearthFloorAndRug(textures);
  group.add(floorGroup);

  // Hand-assembled stone fireplace, mantel, and quiet details
  const { fpGroup, candleGlow, candleFlameMesh } = buildStoneFireplace(textures);
  group.add(fpGroup);

  // Logs, animated ember bed, multi-layer shader flames & core sprites
  const { fireGroup, emberBedMat, flameMaterials, coreGlowSprite, haloGlowSprite } =
    buildFireAndLogs(textures);
  group.add(fireGroup);

  // Enclosing nook walls & tall frosted French window with 3D winter pines & falling snow
  const { nookGroup, twilightMat, snowGeo, snowVel, snowBounds, treeSways } =
    buildNookAndWindow(textures);
  group.add(nookGroup);

  // Rising embers & foreground dust motes
  const { emberPoints, emberGeo, emberState, dustPoints, dustGeo, dustState } =
    buildAtmosphereParticles(textures);
  group.add(emberPoints);
  group.add(dustPoints);

  // Synchronized Lighting
  const fireLight = new THREE.PointLight(0xff7a28, 4.2, 11, 1.6);
  fireLight.position.set(0, 0.65, -1.78);
  fireLight.castShadow = true;
  fireLight.shadow.mapSize.set(1024, 1024);
  fireLight.shadow.bias = -0.0015;
  fireLight.shadow.normalBias = 0.02;
  fireLight.shadow.camera.near = 0.2;
  fireLight.shadow.camera.far = 11;
  group.add(fireLight);

  const fillLight = new THREE.PointLight(0xff9c4e, 2.1, 10, 1.5);
  fillLight.position.set(0, 1.05, 1.25);
  fillLight.castShadow = false;
  group.add(fillLight);

  const hemiLight = new THREE.HemisphereLight(0x635068, 0x2c2019, 0.92);
  group.add(hemiLight);

  // Subtle cool-blue fill bounce beside the French window for left wall & Bulder rim glow
  const windowFillLight = new THREE.PointLight(0x6a96d8, 1.05, 6.0, 1.6);
  windowFillLight.position.set(-1.80, 1.25, -0.55);
  windowFillLight.castShadow = false;
  group.add(windowFillLight);

  // Cool twilight blue window rim light spilling onto Bulder's left side & the hearth floor
  const windowRimLight = new THREE.SpotLight(0x5a86c8, 2.3, 8.0, 0.80, 0.85, 1.2);
  windowRimLight.position.set(-2.30, 1.35, -0.55);
  windowRimLight.target.position.set(-0.45, 0.30, 0.08);
  windowRimLight.castShadow = false;
  group.add(windowRimLight);
  group.add(windowRimLight.target);

  function update(elapsed, dt, warmthBoost = 0) {
    const safeDt = Math.min(Math.max(dt || 0.016, 0), 0.1);
    const warmth = Math.min(Math.max(warmthBoost || 0, 0), 1);

    // Smooth organic fire flicker (soothing, non-strobing)
    const wave =
      Math.sin(elapsed * 3.7) * 0.45 +
      Math.sin(elapsed * 7.3 + 1.2) * 0.30 +
      Math.sin(elapsed * 12.9 + 2.5) * 0.15 +
      Math.sin(elapsed * 1.9 + 0.6) * 0.10;
    const flicker = 1.0 + wave * 0.095;
    const boostScale = 1.0 + warmth * 0.34;

    fireLight.intensity = 4.2 * flicker * boostScale;
    fireLight.position.x = Math.sin(elapsed * 4.2) * 0.024;
    fireLight.position.y = 0.65 + Math.cos(elapsed * 5.6) * 0.018;

    fillLight.intensity = 2.1 * (0.96 + wave * 0.06) * (1.0 + warmth * 0.25);

    // Flame & ember bed shaders
    emberBedMat.uniforms.uTime.value = elapsed;
    emberBedMat.uniforms.uWarmth.value = warmth;

    for (let i = 0; i < flameMaterials.length; i++) {
      flameMaterials[i].uniforms.uTime.value = elapsed;
      flameMaterials[i].uniforms.uWarmth.value = warmth;
    }

    // Core glow & mantel candle flicker
    coreGlowSprite.material.opacity = (0.43 + wave * 0.05) * (1.0 + warmth * 0.28);
    const coreScale = 1.0 + wave * 0.045 + warmth * 0.12;
    coreGlowSprite.scale.set(1.32 * coreScale, 1.02 * coreScale, 1);
    haloGlowSprite.material.opacity = (0.20 + wave * 0.03) * (1.0 + warmth * 0.30);

    const candleWave = Math.sin(elapsed * 6.1 + 1.4) * 0.06 + Math.sin(elapsed * 11.3) * 0.03;
    candleGlow.material.opacity = 0.62 + candleWave;
    candleFlameMesh.scale.set(1.0 + candleWave * 0.4, 1.0 - candleWave * 0.3, 1.0 + candleWave * 0.4);

    // Twilight stars
    twilightMat.uniforms.uTime.value = elapsed;

    // Gentle winter breeze sway on outdoor snow-laden pines
    for (let i = 0; i < treeSways.length; i++) {
      const tr = treeSways[i];
      tr.pivot.rotation.z = Math.sin(elapsed * tr.freq + tr.phase) * tr.amp;
      tr.pivot.rotation.x = Math.cos(elapsed * tr.freq * 0.7 + tr.phase) * (tr.amp * 0.5);
    }

    // Multi-depth falling snow outside the French window
    const snowPosAttr = snowGeo.attributes.position;
    const snowArr = snowPosAttr.array;
    const { halfW, minY, maxY } = snowBounds;
    for (let i = 0; i < snowVel.length; i++) {
      const sv = snowVel[i];
      let y = snowArr[i * 3 + 1] - sv.speedY * safeDt;
      if (y < minY) {
        y = maxY;
      }
      const x = snowArr[i * 3] + Math.sin(elapsed * sv.driftFreq + sv.phase) * 0.04 * safeDt;
      snowArr[i * 3] = Math.abs(x) > halfW ? -Math.sign(x) * halfW * 0.9 : x;
      snowArr[i * 3 + 1] = y;
    }
    snowPosAttr.needsUpdate = true;

    // Rising firebox ember sparks
    const embPosAttr = emberGeo.attributes.position;
    const embAlphaAttr = emberGeo.attributes.aAlpha;
    const embPos = embPosAttr.array;
    const embAlpha = embAlphaAttr.array;

    for (let i = 0; i < emberState.length; i++) {
      const st = emberState[i];
      st.life += st.speed * (0.85 + warmth * 0.35) * safeDt;
      if (st.life >= 1.0) {
        st.life -= 1.0;
      }

      const y = 0.16 + st.life * 1.55;
      const swirlX = Math.sin(elapsed * st.swirlFreq + st.phase + st.life * 4.5) * st.swirlAmp;
      const swirlZ = Math.cos(elapsed * (st.swirlFreq * 0.8) + st.phase) * (st.swirlAmp * 0.6);

      // Gently converge inward as sparks curl up into the chimney flue
      const converge = 1.0 - st.life * 0.45;
      embPos[i * 3] = st.baseX * converge + swirlX;
      embPos[i * 3 + 1] = y;
      embPos[i * 3 + 2] = st.baseZ + swirlZ;

      const fadeIn = Math.min(1.0, st.life * 5.0);
      const fadeOut = Math.max(0.0, 1.0 - Math.pow(st.life, 1.8));
      embAlpha[i] = fadeIn * fadeOut * (0.72 + warmth * 0.25);
    }
    embPosAttr.needsUpdate = true;
    embAlphaAttr.needsUpdate = true;

    // Slow foreground dust motes
    const dustPosAttr = dustGeo.attributes.position;
    const dustAlphaAttr = dustGeo.attributes.aAlpha;
    const dPos = dustPosAttr.array;
    const dAlpha = dustAlphaAttr.array;

    for (let i = 0; i < dustState.length; i++) {
      const d = dustState[i];
      dPos[i * 3] = d.bx + Math.sin(elapsed * d.freqX + d.phase) * 0.12;
      dPos[i * 3 + 1] = d.by + Math.cos(elapsed * d.freqY + d.phase * 1.3) * 0.08;
      dPos[i * 3 + 2] = d.bz + Math.sin(elapsed * d.freqZ + d.phase * 0.7) * 0.10;
      dAlpha[i] = d.baseAlpha * (0.75 + 0.25 * Math.sin(elapsed * 0.9 + d.phase)) * (1.0 + warmth * 0.25);
    }
    dustPosAttr.needsUpdate = true;
    dustAlphaAttr.needsUpdate = true;
  }

  return { group, update };
}
