import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

function makeSeededRandom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function getModelUrl(filename) {
  const base =
    typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.BASE_URL
      ? import.meta.env.BASE_URL
      : '/';
  return `${base.replace(/\/?$/, '/')}models/${filename}`;
}

function getFloorY(x, z) {
  const distFromRugCenter = Math.hypot(x, z - 0.08);
  return distFromRugCenter < 1.32 ? 0.012 : 0.0;
}

// Preallocated math scratch objects for zero-GC posing & animation
const _parentQuat = new THREE.Quaternion();
const _parentQuatInv = new THREE.Quaternion();
const _worldDelta = new THREE.Quaternion();
const _localDelta = new THREE.Quaternion();
const _localAxis = new THREE.Vector3();
const _bonePos = new THREE.Vector3();
const _tipPos = new THREE.Vector3();
const _curDir = new THREE.Vector3();
const _desDir = new THREE.Vector3();
const _worldUp = new THREE.Vector3(0, 1, 0);

/**
 * Rotates a bone around a world-space axis on top of its rest quaternion
 * (or current quaternion if baseQuat === null), accounting for arbitrary parent rig transforms.
 */
function rotateBoneAroundWorldAxis(bone, baseQuat, worldAxis, angleRad) {
  if (!bone || !bone.parent) return;
  bone.parent.updateWorldMatrix(true, false);
  bone.parent.getWorldQuaternion(_parentQuat);
  _parentQuatInv.copy(_parentQuat).invert();
  _localAxis.copy(worldAxis).normalize().applyQuaternion(_parentQuatInv);
  _localDelta.setFromAxisAngle(_localAxis, angleRad);
  if (baseQuat) {
    bone.quaternion.copy(baseQuat).premultiply(_localDelta);
  } else {
    bone.quaternion.premultiply(_localDelta);
  }
}

/**
 * Rotates `bone` in world space using shortest-arc alignment so the ray `bone -> tipObj`
 * points toward `targetWorldPos`.
 */
function aimBoneToward(bone, tipObj, targetWorldPos) {
  if (!bone || !bone.parent || !tipObj) return;
  bone.parent.updateWorldMatrix(true, true);
  bone.getWorldPosition(_bonePos);
  tipObj.getWorldPosition(_tipPos);

  _curDir.subVectors(_tipPos, _bonePos);
  _desDir.subVectors(targetWorldPos, _bonePos);
  if (_curDir.lengthSq() < 1e-8 || _desDir.lengthSq() < 1e-8) return;

  _curDir.normalize();
  _desDir.normalize();

  _worldDelta.setFromUnitVectors(_curDir, _desDir);
  bone.parent.getWorldQuaternion(_parentQuat);
  _parentQuatInv.copy(_parentQuat).invert();
  _localDelta.copy(_parentQuatInv).multiply(_worldDelta).multiply(_parentQuat);
  bone.quaternion.premultiply(_localDelta);
}

function collectBonesAndRest(root) {
  const bones = {};
  const restQuats = {};
  root.traverse((obj) => {
    if (obj.name) {
      bones[obj.name] = obj;
      restQuats[obj.name] = obj.quaternion.clone();
    }
  });
  return { bones, restQuats };
}

function configureCharacterMeshes(root, { faceMeshName, bodyMatName, roughnessOverride }) {
  let bodyMat = null;
  let faceMat = null;

  root.traverse((child) => {
    if (!child.isMesh) return;
    child.frustumCulled = false;

    const isFace = child.name === faceMeshName || /Face/.test(child.name);
    if (isFace) {
      child.castShadow = false;
      child.receiveShadow = false;
      if (child.material) {
        child.material.depthWrite = false;
        child.material.transparent = true;
        child.material.alphaTest = 0.08;
        faceMat = child.material;
      }
      return;
    }

    child.castShadow = true;
    child.receiveShadow = true;

    if (child.material) {
      if (roughnessOverride !== undefined && child.material.name === bodyMatName) {
        child.material.roughness = roughnessOverride;
      }
      if (child.material.name === bodyMatName) {
        bodyMat = child.material;
      }
    }
  });

  return { bodyMat, faceMat };
}

function buildHandWarmthEffects(handTarget, glowSpriteTexture) {
  const fxGroup = new THREE.Group();

  // Soft additive warm glow sprite at the joined hands
  const spriteMat = new THREE.SpriteMaterial({
    map: glowSpriteTexture,
    color: new THREE.Color('#ffca7a'),
    transparent: true,
    opacity: 0.55,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const glowSprite = new THREE.Sprite(spriteMat);
  glowSprite.position.set(handTarget.x, handTarget.y, handTarget.z + 0.02);
  glowSprite.scale.setScalar(0.32);
  fxGroup.add(glowSprite);

  // Gentle warm PointLight right in front of the joined hands (no shadow casting)
  const handLight = new THREE.PointLight('#ffb35c', 0.65, 2.4, 2.0);
  handLight.position.set(handTarget.x, handTarget.y, handTarget.z + 0.04);
  handLight.castShadow = false;
  fxGroup.add(handLight);

  // Rising warmth sparks (~28 particles)
  const sparkCount = 28;
  const rand = makeSeededRandom(5519);
  const positions = new Float32Array(sparkCount * 3);
  const seeds = new Float32Array(sparkCount * 4);

  for (let i = 0; i < sparkCount; i++) {
    positions[i * 3] = handTarget.x;
    positions[i * 3 + 1] = handTarget.y;
    positions[i * 3 + 2] = handTarget.z;

    seeds[i * 4] = rand();
    seeds[i * 4 + 1] = 0.22 + rand() * 0.24;
    seeds[i * 4 + 2] = 0.03 + rand() * 0.075;
    seeds[i * 4 + 3] = 18.0 + rand() * 18.0;
  }

  const sparkGeo = new THREE.BufferGeometry();
  sparkGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  sparkGeo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));

  const sparkMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uWarmth: { value: 0 },
      uOrigin: { value: handTarget.clone() },
      uSprite: { value: glowSpriteTexture },
    },
    vertexShader: `
      attribute vec4 aSeed;
      uniform float uTime;
      uniform float uWarmth;
      uniform vec3 uOrigin;
      varying float vAlpha;

      void main() {
        float life = fract(aSeed.x + uTime * (aSeed.y * (0.7 + uWarmth * 0.65)));
        float rise = life * (0.48 + uWarmth * 0.34);
        float angle = aSeed.x * 6.28318 + uTime * 1.15 + life * 3.1;
        float sway = sin(life * 4.5 + aSeed.x * 12.0) * aSeed.z * (0.5 + life);

        vec3 worldPos = uOrigin + vec3(
          cos(angle) * aSeed.z * 0.6 + sway,
          rise - 0.02,
          sin(angle) * aSeed.z * 0.45
        );

        float fadeIn = smoothstep(0.0, 0.18, life);
        float fadeOut = 1.0 - smoothstep(0.55, 1.0, life);
        float visibility = mix(0.06, 0.92, uWarmth);
        vAlpha = fadeIn * fadeOut * visibility;

        vec4 mvPosition = modelViewMatrix * vec4(worldPos, 1.0);
        gl_PointSize = aSeed.w * (0.75 + uWarmth * 0.55) * (1.0 / max(1.0, -mvPosition.z));
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      uniform sampler2D uSprite;
      varying float vAlpha;

      void main() {
        vec4 tex = texture2D(uSprite, gl_PointCoord);
        vec3 col = mix(vec3(1.0, 0.62, 0.32), vec3(1.0, 0.89, 0.62), tex.a);
        float a = tex.a * vAlpha;
        if (a < 0.005) discard;
        gl_FragColor = vec4(col * a, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const sparks = new THREE.Points(sparkGeo, sparkMat);
  sparks.frustumCulled = false;
  fxGroup.add(sparks);

  return { fxGroup, glowSprite, spriteMat, handLight, sparkMat };
}

function setupBulderRig(bulderGltf, handTarget) {
  const root = bulderGltf.scene;
  root.position.set(-0.34, -0.133, 0.09);
  root.rotation.y = Math.PI - 0.56;
  root.scale.setScalar(0.60);

  const { bodyMat } = configureCharacterMeshes(root, {
    faceMeshName: 'BulderFace',
    bodyMatName: 'Bulder',
    roughnessOverride: 0.68,
  });
  if (bodyMat) {
    bodyMat.color.set('#cfd8e3');
    bodyMat.emissiveIntensity = 0.85;
  }

  const { bones, restQuats } = collectBonesAndRest(root);

  const charLeftAxis = new THREE.Vector3(1, 0, 0).applyAxisAngle(_worldUp, root.rotation.y);
  const charFwdAxis = new THREE.Vector3(0, 0, 1).applyAxisAngle(_worldUp, root.rotation.y);

  // Cozy seated leg tuck forward & slightly outward onto the rug
  if (bones.Upper_Leg_L && bones.Upper_Leg_R) {
    rotateBoneAroundWorldAxis(bones.Upper_Leg_L, restQuats.Upper_Leg_L, charLeftAxis, -1.12);
    rotateBoneAroundWorldAxis(bones.Upper_Leg_L, null, charFwdAxis, 0.16);

    rotateBoneAroundWorldAxis(bones.Upper_Leg_R, restQuats.Upper_Leg_R, charLeftAxis, -1.12);
    rotateBoneAroundWorldAxis(bones.Upper_Leg_R, null, charFwdAxis, -0.16);
  }
  if (bones.Lower_Leg_L && bones.Lower_Leg_R) {
    rotateBoneAroundWorldAxis(bones.Lower_Leg_L, restQuats.Lower_Leg_L, charLeftAxis, 0.36);
    rotateBoneAroundWorldAxis(bones.Lower_Leg_R, restQuats.Lower_Leg_R, charLeftAxis, 0.36);
  }

  // Relax outer left arm gently downward/forward at Bulder's side
  if (bones.Upper_Arm_L && bones.Lower_Arm_L) {
    rotateBoneAroundWorldAxis(bones.Upper_Arm_L, restQuats.Upper_Arm_L, charFwdAxis, -0.52);
    rotateBoneAroundWorldAxis(bones.Upper_Arm_L, null, _worldUp, -0.22);
    rotateBoneAroundWorldAxis(bones.Lower_Arm_L, restQuats.Lower_Arm_L, _worldUp, 0.36);
  }

  // Inner right arm reaches toward Glo's left hand at handTarget
  const handTip = new THREE.Object3D();
  handTip.position.set(0.22, 0.0, -0.015);
  if (bones.Lower_Arm_R) {
    bones.Lower_Arm_R.add(handTip);
    rotateBoneAroundWorldAxis(bones.Lower_Arm_R, restQuats.Lower_Arm_R, _worldUp, 0.14);
    rotateBoneAroundWorldAxis(bones.Lower_Arm_R, null, charFwdAxis, -0.05);
  }

  const targetWorld = new THREE.Vector3(handTarget.x - 0.009, handTarget.y, handTarget.z);
  root.updateMatrixWorld(true);
  if (bones.Upper_Arm_R) {
    aimBoneToward(bones.Upper_Arm_R, handTip, targetWorld);
  }

  return {
    root,
    bones,
    restQuats,
    handTip,
    targetWorld,
    charFwdAxis,
    bodyMat,
  };
}

function setupGloRig(gloGltf, handTarget, glowSpriteTexture) {
  const root = gloGltf.scene;
  root.position.set(0.31, -0.056, 0.11);
  root.rotation.y = Math.PI + 0.56;
  root.scale.setScalar(0.51);

  const { bodyMat } = configureCharacterMeshes(root, {
    faceMeshName: 'GloFace',
    bodyMatName: 'StellaNEW',
    roughnessOverride: 0.52,
  });
  if (bodyMat) {
    bodyMat.color.set('#ffe4a8');
    bodyMat.emissiveIntensity = 0.28;
  }

  const { bones, restQuats } = collectBonesAndRest(root);

  const charLeftAxis = new THREE.Vector3(1, 0, 0).applyAxisAngle(_worldUp, root.rotation.y);
  const charFwdAxis = new THREE.Vector3(0, 0, 1).applyAxisAngle(_worldUp, root.rotation.y);

  // Cozy seated leg tuck forward & slightly outward onto the rug
  if (bones.Upper_Leg_L && bones.Upper_Leg_R) {
    rotateBoneAroundWorldAxis(bones.Upper_Leg_L, restQuats.Upper_Leg_L, charLeftAxis, -1.12);
    rotateBoneAroundWorldAxis(bones.Upper_Leg_L, null, charFwdAxis, 0.16);

    rotateBoneAroundWorldAxis(bones.Upper_Leg_R, restQuats.Upper_Leg_R, charLeftAxis, -1.12);
    rotateBoneAroundWorldAxis(bones.Upper_Leg_R, null, charFwdAxis, -0.16);
  }
  if (bones.Lower_Leg_L && bones.Lower_Leg_R) {
    rotateBoneAroundWorldAxis(bones.Lower_Leg_L, restQuats.Lower_Leg_L, charLeftAxis, 0.36);
    rotateBoneAroundWorldAxis(bones.Lower_Leg_R, restQuats.Lower_Leg_R, charLeftAxis, 0.36);
  }

  // Relax outer right arm gently downward/forward at Glo's side
  if (bones.Upper_Arm_R && bones.Lower_Arm_R) {
    rotateBoneAroundWorldAxis(bones.Upper_Arm_R, restQuats.Upper_Arm_R, charFwdAxis, 0.52);
    rotateBoneAroundWorldAxis(bones.Upper_Arm_R, null, _worldUp, 0.22);
    rotateBoneAroundWorldAxis(bones.Lower_Arm_R, restQuats.Lower_Arm_R, _worldUp, -0.36);
  }

  // Inner left arm reaches toward Bulder's right hand at handTarget
  const handTip = new THREE.Object3D();
  handTip.position.set(0.24, 0.003, 0.004);
  if (bones.Lower_Arm_L) {
    bones.Lower_Arm_L.add(handTip);
    rotateBoneAroundWorldAxis(bones.Lower_Arm_L, restQuats.Lower_Arm_L, _worldUp, -0.14);
    rotateBoneAroundWorldAxis(bones.Lower_Arm_L, null, charFwdAxis, 0.05);
  }

  const targetWorld = new THREE.Vector3(handTarget.x + 0.009, handTarget.y, handTarget.z);
  root.updateMatrixWorld(true);
  if (bones.Upper_Arm_L) {
    aimBoneToward(bones.Upper_Arm_L, handTip, targetWorld);
  }

  // Soft warm golden aura behind Glo's luminous body (kept subtle so 3D shading shines)
  const auraMat = new THREE.SpriteMaterial({
    map: glowSpriteTexture,
    color: new THREE.Color('#ffd080'),
    transparent: true,
    opacity: 0.22,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const auraSprite = new THREE.Sprite(auraMat);
  auraSprite.position.set(0.31, 0.20, 0.14);
  auraSprite.scale.setScalar(0.62);

  return {
    root,
    bones,
    restQuats,
    handTip,
    targetWorld,
    charFwdAxis,
    bodyMat,
    auraSprite,
    auraMat,
  };
}

function setupCrystalClusters(crystalGltfs) {
  const root = new THREE.Group();
  const rand = makeSeededRandom(7331);
  const materials = [];

  const templates = crystalGltfs.map((gltf) => {
    if (!gltf) return null;
    gltf.scene.traverse((child) => {
      if (child.isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
        if (child.material) {
          child.material.roughness = 0.26;
          child.material.metalness = 0.12;
          child.material.emissiveIntensity = 0.72;
          materials.push(child.material);
        }
      }
    });
    return gltf.scene;
  });

  // 7 icy slate-blue/cyan Pode crystal spires along Bulder's left hearth edge
  // (crystal_01 is 1.98H so scaled 0.11..0.18; crystal_02/03 are ~1.00H so scaled 0.18..0.28)
  const spires = [
    { idx: 1, x: -0.90, z: 0.22, s: 0.24, rx: 0.08, rz: -0.10 },
    { idx: 0, x: -0.97, z: 0.04, s: 0.17, rx: -0.06, rz: 0.14 },
    { idx: 2, x: -1.03, z: 0.28, s: 0.20, rx: 0.14, rz: 0.12 },
    { idx: 0, x: -1.12, z: -0.12, s: 0.15, rx: -0.10, rz: -0.14 },
    { idx: 2, x: -1.16, z: 0.08, s: 0.27, rx: 0.05, rz: 0.10 },
    { idx: 1, x: -1.24, z: 0.24, s: 0.22, rx: 0.12, rz: -0.16 },
    { idx: 0, x: -1.26, z: -0.18, s: 0.12, rx: -0.14, rz: 0.18 },
  ];

  for (const cfg of spires) {
    const template = templates[cfg.idx] || templates.find(Boolean);
    if (!template) continue;
    const clone = template.clone(true);
    clone.position.set(cfg.x, getFloorY(cfg.x, cfg.z), cfg.z);
    clone.scale.setScalar(cfg.s);
    clone.rotation.set(cfg.rx, rand() * Math.PI * 2, cfg.rz);
    root.add(clone);
  }

  return { root, materials };
}

function easeOutBack(t) {
  const c1 = 1.95;
  const c3 = c1 + 1;
  const x = t - 1;
  return 1 + c3 * x * x * x + c1 * x * x;
}

function buildFlowerPollenPool(glowSpriteTexture) {
  const maxParticles = 84;
  const positions = new Float32Array(maxParticles * 3);
  const velocities = new Float32Array(maxParticles * 3);
  const meta = new Float32Array(maxParticles * 4); // birthTime, duration, size, seed

  // Initialize all slots as inactive (negative duration / expired)
  for (let i = 0; i < maxParticles; i++) {
    meta[i * 4] = -100;
    meta[i * 4 + 1] = 0.01;
  }

  const geo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(positions, 3);
  const velAttr = new THREE.BufferAttribute(velocities, 3);
  const metaAttr = new THREE.BufferAttribute(meta, 4);
  geo.setAttribute('position', posAttr);
  geo.setAttribute('aVelocity', velAttr);
  geo.setAttribute('aMeta', metaAttr);

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSprite: { value: glowSpriteTexture },
    },
    vertexShader: `
      attribute vec3 aVelocity;
      attribute vec4 aMeta;
      uniform float uTime;
      varying float vAlpha;
      varying float vSeed;

      void main() {
        float age = uTime - aMeta.x;
        float life = age / max(0.001, aMeta.y);
        if (age < 0.0 || life >= 1.0) {
          vAlpha = 0.0;
          vSeed = 0.0;
          gl_PointSize = 0.0;
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }

        vec3 sway = vec3(
          sin(age * 4.5 + aMeta.w * 6.2831) * 0.022 * life,
          -0.035 * age * age,
          cos(age * 3.8 + aMeta.w * 6.2831) * 0.022 * life
        );
        vec3 worldPos = position + aVelocity * age + sway;

        float fadeIn = smoothstep(0.0, 0.14, life);
        float fadeOut = 1.0 - smoothstep(0.45, 1.0, life);
        vAlpha = fadeIn * fadeOut * 0.95;
        vSeed = aMeta.w;

        vec4 mvPosition = modelViewMatrix * vec4(worldPos, 1.0);
        gl_PointSize = aMeta.z * (1.0 - life * 0.35) * (1.0 / max(1.0, -mvPosition.z));
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      uniform sampler2D uSprite;
      varying float vAlpha;
      varying float vSeed;

      void main() {
        if (vAlpha < 0.005) discard;
        vec4 tex = texture2D(uSprite, gl_PointCoord);
        vec3 warmGold = vec3(1.0, 0.86, 0.48);
        vec3 softPeach = vec3(1.0, 0.64, 0.44);
        vec3 col = mix(softPeach, warmGold, vSeed);
        float a = tex.a * vAlpha;
        if (a < 0.005) discard;
        gl_FragColor = vec4(col * a, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;

  const rand = makeSeededRandom(6193);
  let cursor = 0;

  function spawnBurst(origin, count, birthTime) {
    for (let i = 0; i < count; i++) {
      const idx = cursor;
      cursor = (cursor + 1) % maxParticles;

      const angle = rand() * Math.PI * 2;
      const spread = 0.02 + rand() * 0.05;
      positions[idx * 3] = origin.x + Math.cos(angle) * spread;
      positions[idx * 3 + 1] = origin.y + rand() * 0.03;
      positions[idx * 3 + 2] = origin.z + Math.sin(angle) * spread;

      const radialSpeed = 0.05 + rand() * 0.11;
      velocities[idx * 3] = Math.cos(angle) * radialSpeed;
      velocities[idx * 3 + 1] = 0.18 + rand() * 0.22;
      velocities[idx * 3 + 2] = Math.sin(angle) * radialSpeed;

      meta[idx * 4] = birthTime;
      meta[idx * 4 + 1] = 0.85 + rand() * 0.55;
      meta[idx * 4 + 2] = 15.0 + rand() * 14.0;
      meta[idx * 4 + 3] = rand();
    }

    posAttr.needsUpdate = true;
    velAttr.needsUpdate = true;
    metaAttr.needsUpdate = true;
  }

  return { points, mat, spawnBurst };
}

function setupFlowerClusters(flowerGltfs) {
  const root = new THREE.Group();
  const rand = makeSeededRandom(4421);
  const animatedFlowers = [];

  const templates = flowerGltfs.map((gltf) => (gltf ? gltf.scene : null));

  // 14 curated Pode blossoms curving organically along Glo's right & front-right/back-right rug edge.
  // First 3 start softly open; remaining 11 bloom in staggered waves on screen tap.
  // idx: 0 = flower_rose, 1 = flower_moss, 2 = flower_daisy
  const blossoms = [
    // Initial 3 open blossoms near Glo
    { idx: 0, x: 0.78, z: 0.20, s: 0.26, rx: -0.96, ry: -0.18, rz: -0.06, open: true },
    { idx: 1, x: 0.88, z: 0.02, s: 0.29, rx: -1.06, ry: 0.12, rz: 0.08, open: true },
    { idx: 2, x: 0.94, z: 0.28, s: 0.23, rx: -0.92, ry: -0.22, rz: 0.05, open: true },

    // Wave 1..4 blossoms curving outward around Glo's right side
    { idx: 0, x: 0.66, z: 0.38, s: 0.24, rx: -0.88, ry: -0.24, rz: -0.08, open: false },
    { idx: 1, x: 1.02, z: -0.14, s: 0.30, rx: -1.10, ry: 0.10, rz: -0.06, open: false },
    { idx: 2, x: 1.08, z: 0.16, s: 0.27, rx: -1.00, ry: -0.12, rz: 0.10, open: false },

    { idx: 1, x: 0.84, z: 0.48, s: 0.22, rx: -0.86, ry: 0.16, rz: 0.12, open: false },
    { idx: 0, x: 1.16, z: -0.26, s: 0.28, rx: -1.14, ry: 0.18, rz: -0.10, open: false },
    { idx: 2, x: 1.22, z: 0.04, s: 0.25, rx: -1.04, ry: -0.16, rz: 0.06, open: false },

    { idx: 0, x: 1.14, z: 0.36, s: 0.26, rx: -0.94, ry: -0.20, rz: 0.08, open: false },
    { idx: 1, x: 1.28, z: -0.14, s: 0.31, rx: -1.16, ry: 0.08, rz: -0.12, open: false },
    { idx: 2, x: 1.32, z: 0.22, s: 0.22, rx: -0.98, ry: 0.22, rz: -0.05, open: false },

    { idx: 0, x: 0.98, z: -0.32, s: 0.24, rx: -1.18, ry: -0.14, rz: 0.10, open: false },
    { idx: 1, x: 1.35, z: 0.06, s: 0.29, rx: -1.08, ry: -0.25, rz: 0.04, open: false },
  ];

  for (const cfg of blossoms) {
    const template = templates[cfg.idx] || templates.find(Boolean);
    if (!template) continue;

    const isDaisy = cfg.idx === 2;
    const baseY = getFloorY(cfg.x, cfg.z) + 0.015;
    const pivot = new THREE.Group();
    pivot.position.set(cfg.x, baseY, cfg.z);
    pivot.rotation.set(cfg.rx, cfg.ry, cfg.rz);
    pivot.scale.setScalar(cfg.open ? cfg.s : 0.0001);

    const clone = template.clone(true);
    const flowerMats = [];
    clone.traverse((child) => {
      if (child.isMesh) {
        child.castShadow = false;
        child.receiveShadow = true;
        if (child.material) {
          const mat = child.material.clone();
          mat.side = THREE.DoubleSide;
          mat.alphaTest = 0.35;
          mat.transparent = false;
          mat.emissiveIntensity = isDaisy ? 0.30 : 0.72;
          child.material = mat;
          flowerMats.push(mat);
        }
      }
    });

    pivot.add(clone);
    root.add(pivot);

    animatedFlowers.push({
      pivot,
      materials: flowerMats,
      isDaisy,
      worldPos: new THREE.Vector3(cfg.x, baseY + 0.04, cfg.z),
      distFromGlo: Math.hypot(cfg.x - 0.31, cfg.z - 0.11),
      baseScale: cfg.s,
      baseRotX: cfg.rx,
      baseRotY: cfg.ry,
      baseRotZ: cfg.rz,
      phase: rand() * Math.PI * 2,
      speed: 0.85 + rand() * 0.45,
      bloomProgress: cfg.open ? 1 : 0,
      targetBloom: cfg.open ? 1 : 0,
      bloomTimer: cfg.open ? 0.75 : 0,
      bloomDelay: 0,
      bloomFlash: 0,
      shimmerFlash: 0,
      shimmerDelay: 0,
      sparkPending: false,
    });
  }

  return { root, animatedFlowers };
}

export function createCharacters(textures) {
  const group = new THREE.Group();
  const handTarget = new THREE.Vector3(0, 0.26, 0.15);

  const handFx = buildHandWarmthEffects(handTarget, textures.glowSprite);
  const pollenPool = buildFlowerPollenPool(textures.glowSprite);
  group.add(handFx.fxGroup);
  group.add(pollenPool.points);

  let bulderRig = null;
  let gloRig = null;
  let crystalData = null;
  let flowerData = null;
  let latestElapsed = 0;
  let pendingBlooms = 0;

  function triggerBloom() {
    if (!flowerData) {
      pendingBlooms += 1;
      return;
    }

    const flowers = flowerData.animatedFlowers;
    let activated = 0;

    // Bloom next 3 unbloomed flowers with staggered 0 / 0.10s / 0.20s delays
    for (let i = 0; i < flowers.length && activated < 3; i++) {
      const f = flowers[i];
      if (f.targetBloom === 0) {
        f.targetBloom = 1;
        f.bloomDelay = activated * 0.10;
        f.bloomTimer = 0;
        f.bloomFlash = 1.0;
        f.sparkPending = true;
        activated += 1;
      }
    }

    // Ripple golden shimmer across already-bloomed flowers on every tap
    let shimmerBursts = 0;
    for (let i = 0; i < flowers.length; i++) {
      const f = flowers[i];
      if (f.bloomProgress > 0.05 && !f.sparkPending) {
        f.shimmerFlash = 1.0;
        f.shimmerDelay = Math.max(0, (f.distFromGlo - 0.45) * 0.12);
        if (activated === 0 && shimmerBursts < 3 && (i % 4 === Math.floor(latestElapsed) % 4 || shimmerBursts === 0)) {
          pollenPool.spawnBurst(f.worldPos, 5, latestElapsed + f.shimmerDelay);
          shimmerBursts += 1;
        }
      }
    }
  }

  const loader = new GLTFLoader();
  const loadGlb = (file) =>
    new Promise((resolve) => {
      try {
        loader.load(
          getModelUrl(file),
          (gltf) => resolve(gltf),
          undefined,
          (err) => {
            console.warn(`[characters] Could not load ${file}:`, err);
            resolve(null);
          }
        );
      } catch (err) {
        console.warn(`[characters] Could not load ${file}:`, err);
        resolve(null);
      }
    });

  const ready = Promise.all([
    loadGlb('bulder.glb'),
    loadGlb('glo.glb'),
    loadGlb('crystal_01.glb'),
    loadGlb('crystal_02.glb'),
    loadGlb('crystal_03.glb'),
    loadGlb('flower_rose.glb'),
    loadGlb('flower_moss.glb'),
    loadGlb('flower_daisy.glb'),
  ]).then(([bulderGltf, gloGltf, c1Gltf, c2Gltf, c3Gltf, roseGltf, mossGltf, daisyGltf]) => {
    if (bulderGltf) {
      bulderRig = setupBulderRig(bulderGltf, handTarget);
      group.add(bulderRig.root);
    }
    if (gloGltf) {
      gloRig = setupGloRig(gloGltf, handTarget, textures.glowSprite);
      group.add(gloRig.root);
      group.add(gloRig.auraSprite);
    }
    if (c1Gltf || c2Gltf || c3Gltf) {
      crystalData = setupCrystalClusters([c1Gltf, c2Gltf, c3Gltf]);
      group.add(crystalData.root);
    }
    if (roseGltf || mossGltf || daisyGltf) {
      flowerData = setupFlowerClusters([roseGltf, mossGltf, daisyGltf]);
      group.add(flowerData.root);

      while (pendingBlooms > 0) {
        pendingBlooms -= 1;
        triggerBloom();
      }
    }
  });

  function update(elapsed, dt, warmthBoost = 0) {
    latestElapsed = elapsed;
    const stepDt = Math.min(0.1, Math.max(0, dt || 0.016));
    const boost = Math.max(0, Math.min(1, warmthBoost));

    // Gentle ~5s hand pulse + ~10s synchronized lean-in warmth pulse
    const handBreath = 0.5 + 0.5 * Math.sin(elapsed * ((Math.PI * 2) / 5.0));
    const leanCycle = Math.pow(
      0.5 + 0.5 * Math.sin(elapsed * ((Math.PI * 2) / 10.0) - Math.PI * 0.5),
      3.0
    );
    const totalPulse = handBreath * 0.45 + leanCycle * 0.55;

    // Hand glow sprite, point light, and rising warmth sparks
    const spriteScale = 0.32 + totalPulse * 0.14 + boost * 0.28;
    handFx.glowSprite.scale.setScalar(spriteScale);
    handFx.spriteMat.opacity = 0.42 + totalPulse * 0.24 + boost * 0.34;
    handFx.handLight.intensity = 0.58 + totalPulse * 0.42 + boost * 1.45;

    handFx.sparkMat.uniforms.uTime.value = elapsed;
    handFx.sparkMat.uniforms.uWarmth.value = boost;
    pollenPool.mat.uniforms.uTime.value = elapsed;

    const leanAngle = leanCycle * 0.042 + boost * 0.018;

    // Bulder living breathing, lean-in, and locked hand aiming
    if (bulderRig) {
      const bBreath = Math.sin(elapsed * 1.35);
      const { bones, restQuats, handTip, targetWorld, charFwdAxis, bodyMat } = bulderRig;

      if (bones.Head) {
        // Head local X corresponds to character vertical +Y; around charFwd (~ -Z), +angle tilts toward +X (Glo)
        bones.Head.scale.set(1 + bBreath * 0.014, 1 - bBreath * 0.006, 1 - bBreath * 0.006);
        rotateBoneAroundWorldAxis(bones.Head, restQuats.Head, charFwdAxis, leanAngle);
      }

      if (bones.Upper_Arm_R && restQuats.Upper_Arm_R) {
        bones.Upper_Arm_R.quaternion.copy(restQuats.Upper_Arm_R);
        bulderRig.root.updateMatrixWorld(true);
        aimBoneToward(bones.Upper_Arm_R, handTip, targetWorld);
      }

      if (bodyMat) {
        bodyMat.emissiveIntensity = 0.82 + Math.sin(elapsed * 1.9) * 0.08 + boost * 0.26;
      }
    }

    // Glo living breathing, lean-in, aura pulse, and locked hand aiming
    if (gloRig) {
      const gBreath = Math.sin(elapsed * 1.55 + 1.45);
      const { bones, restQuats, handTip, targetWorld, charFwdAxis, bodyMat, auraSprite, auraMat } =
        gloRig;

      if (bones.Head) {
        // Around charFwd (~ -Z), -angle tilts toward -X (Bulder)
        bones.Head.scale.set(1 + gBreath * 0.016, 1 - gBreath * 0.007, 1 - gBreath * 0.007);
        rotateBoneAroundWorldAxis(bones.Head, restQuats.Head, charFwdAxis, -leanAngle);
      }

      if (bones.Upper_Arm_L && restQuats.Upper_Arm_L) {
        bones.Upper_Arm_L.quaternion.copy(restQuats.Upper_Arm_L);
        gloRig.root.updateMatrixWorld(true);
        aimBoneToward(bones.Upper_Arm_L, handTip, targetWorld);
      }

      if (bodyMat) {
        bodyMat.emissiveIntensity = 0.28 + leanCycle * 0.10 + boost * 0.27;
      }
      auraSprite.scale.setScalar(0.62 + totalPulse * 0.08 + boost * 0.16);
      auraMat.opacity = 0.20 + totalPulse * 0.06 + boost * 0.14;
    }

    // Pode crystal icy-cyan shimmer (0.65..1.15)
    if (crystalData) {
      const shimmer = 0.65 + Math.sin(elapsed * 2.1) * 0.07 + leanCycle * 0.16 + boost * 0.28;
      for (let i = 0; i < crystalData.materials.length; i++) {
        crystalData.materials[i].emissiveIntensity = shimmer;
      }
    }

    // Pode bloomed flowers: staggered elastic bloom, shimmer ripple, breathing & sway
    const floraWarmth = Math.min(1, leanCycle * 0.55 + boost * 0.85);
    if (flowerData) {
      const flowers = flowerData.animatedFlowers;
      for (let i = 0; i < flowers.length; i++) {
        const f = flowers[i];

        if (f.targetBloom > f.bloomProgress) {
          if (f.bloomDelay > 0) {
            f.bloomDelay = Math.max(0, f.bloomDelay - stepDt);
          } else {
            if (f.sparkPending) {
              f.sparkPending = false;
              pollenPool.spawnBurst(f.worldPos, 10, elapsed);
            }
            f.bloomTimer = Math.min(0.75, f.bloomTimer + stepDt);
            const t = f.bloomTimer / 0.75;
            f.bloomProgress = t;
          }
        }

        if (f.bloomFlash > 0 && f.bloomDelay <= 0) {
          f.bloomFlash = Math.max(0, f.bloomFlash - stepDt / 1.1);
        }

        if (f.shimmerFlash > 0) {
          if (f.shimmerDelay > 0) {
            f.shimmerDelay = Math.max(0, f.shimmerDelay - stepDt);
          } else {
            f.shimmerFlash = Math.max(0, f.shimmerFlash - stepDt / 0.9);
          }
        }

        if (f.bloomProgress <= 0.001) {
          f.pivot.scale.setScalar(0.0001);
          continue;
        }

        const bloomScale = f.bloomProgress >= 1 ? 1 : easeOutBack(f.bloomProgress);
        const twist = f.bloomProgress >= 1 ? 0 : (1 - f.bloomProgress) * (1 - f.bloomProgress) * 0.45;
        const sway = Math.sin(elapsed * f.speed + f.phase);
        const breath = 1 + Math.sin(elapsed * 1.4 + f.phase) * 0.025 + floraWarmth * 0.04;

        f.pivot.scale.setScalar(Math.max(0.0001, f.baseScale * bloomScale * breath));
        f.pivot.rotation.y = f.baseRotY + twist;
        f.pivot.rotation.z = f.baseRotZ + sway * 0.035;
        f.pivot.rotation.x = f.baseRotX + Math.cos(elapsed * f.speed * 0.8 + f.phase) * 0.025;

        const baseEmissive = f.isDaisy ? 0.25 + floraWarmth * 0.23 : 0.65 + floraWarmth * 0.50;
        const flashBoost =
          f.bloomDelay <= 0
            ? f.bloomFlash * (f.isDaisy ? 0.45 : 0.85) + (f.shimmerDelay <= 0 ? f.shimmerFlash * 0.35 : 0)
            : 0;
        const finalEmissive = baseEmissive + flashBoost;

        for (let m = 0; m < f.materials.length; m++) {
          f.materials[m].emissiveIntensity = finalEmissive;
        }
      }
    }
  }

  return {
    group,
    handTarget,
    ready,
    triggerBloom,
    update,
  };
}
