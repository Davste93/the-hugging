import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

import { CONFIG } from './config.js';
import { createTextures } from './scene/textures.js';
import { createFireplace } from './scene/fireplace.js';
import { createCharacters } from './scene/characters.js';
import { createCameraRig } from './scene/cameraRig.js';
import { createHearthAudio } from './audio/hearthAudio.js';

function populateCardText() {
  const captionEl = document.getElementById('caption-text');
  const noteTitleEl = document.getElementById('note-title');
  const noteBodyEl = document.getElementById('note-body');
  const veilKickerEl = document.querySelector('.veil-kicker');
  const noteSignoffEl = document.querySelector('.note-signoff');

  if (captionEl) captionEl.textContent = CONFIG.caption;
  if (noteTitleEl) noteTitleEl.textContent = CONFIG.noteTitle;
  if (noteBodyEl) noteBodyEl.textContent = CONFIG.noteBody;
  if (veilKickerEl) veilKickerEl.textContent = `For ${CONFIG.recipient}`;
  if (noteSignoffEl) noteSignoffEl.textContent = CONFIG.caption;
}

function init() {
  populateCardText();

  const container = document.getElementById('scene-container');
  const openingVeil = document.getElementById('opening-veil');
  const btnEnter = document.getElementById('btn-enter');
  const btnSound = document.getElementById('btn-sound');
  const btnNote = document.getElementById('btn-note');
  const btnNoteClose = document.getElementById('btn-note-close');
  const noteOverlay = document.getElementById('note-overlay');

  if (!container) return;

  const width = Math.max(window.innerWidth, 1);
  const height = Math.max(window.innerHeight, 1);
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);

  // Scene & atmospheric nook fog
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0c0908');
  scene.fog = new THREE.FogExp2(0x0d0908, 0.055);

  const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 40);

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(width, height);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.appendChild(renderer.domElement);

  // Post-processing: warm subtle bloom + mandatory OutputPass for r170+ tone mapping & sRGB
  const composer = new EffectComposer(renderer);
  composer.setPixelRatio(pixelRatio);
  composer.setSize(width, height);
  composer.addPass(new RenderPass(scene, camera));

  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(width, height),
    0.42,
    0.65,
    0.72
  );
  composer.addPass(bloomPass);
  composer.addPass(new OutputPass());

  // Build procedural textures, hearth nook, and characters
  const textures = createTextures();
  const fireplace = createFireplace(textures);
  const characters = createCharacters(textures);
  scene.add(fireplace.group);
  scene.add(characters.group);

  const cameraRig = createCameraRig(camera, characters.handTarget, CONFIG.camera);
  cameraRig.handleResize(width, height);

  const hearthAudio = createHearthAudio();

  // Interaction state
  let veilDismissed = false;
  let isWarmthHeld = false;
  let warmthBoost = 0;
  let lastAudioWarmth = -1;

  function isNoteOpen() {
    return Boolean(noteOverlay && !noteOverlay.classList.contains('is-hidden'));
  }

  function dismissOpeningVeil() {
    if (veilDismissed) return;
    veilDismissed = true;

    // Must be called synchronously inside the user gesture before any await
    const motionPromise = cameraRig.requestMotionPermission();
    hearthAudio.start();
    Promise.resolve(motionPromise).finally(() => {
      hearthAudio.resumeIfNeeded?.();
    });

    if (openingVeil) {
      if (document.activeElement && openingVeil.contains(document.activeElement)) {
        document.activeElement.blur();
      }
      openingVeil.classList.add('is-dismissed');

      const finalizeVeil = () => {
        openingVeil.setAttribute('aria-hidden', 'true');
      };
      openingVeil.addEventListener('transitionend', finalizeVeil, { once: true });
      window.setTimeout(finalizeVeil, 1000);
    }
  }

  function openNote() {
    if (!noteOverlay) return;
    isWarmthHeld = false;
    cameraRig.clearPointer();
    noteOverlay.classList.remove('is-hidden');
    if (btnNote) btnNote.setAttribute('aria-expanded', 'true');
  }

  function closeNote() {
    if (!noteOverlay) return;
    if (document.activeElement && noteOverlay.contains(document.activeElement)) {
      document.activeElement.blur();
    }
    noteOverlay.classList.add('is-hidden');
    if (btnNote) btnNote.setAttribute('aria-expanded', 'false');
  }

  if (btnEnter) {
    btnEnter.addEventListener('click', (e) => {
      e.stopPropagation();
      dismissOpeningVeil();
    });
  }

  if (openingVeil) {
    openingVeil.addEventListener('click', () => {
      dismissOpeningVeil();
    });
  }

  if (btnSound) {
    btnSound.addEventListener('click', () => {
      const nextMuted = !hearthAudio.isMuted();
      hearthAudio.setMuted(nextMuted);
      if (!nextMuted) {
        hearthAudio.resumeIfNeeded?.();
      }
      btnSound.classList.toggle('is-muted', nextMuted);
      btnSound.setAttribute('aria-pressed', String(nextMuted));
    });
  }

  if (btnNote) {
    btnNote.addEventListener('click', () => {
      if (isNoteOpen()) {
        closeNote();
      } else {
        openNote();
      }
    });
  }

  if (btnNoteClose) {
    btnNoteClose.addEventListener('click', closeNote);
  }

  if (noteOverlay) {
    noteOverlay.addEventListener('click', (e) => {
      if (e.target === noteOverlay) {
        closeNote();
      }
    });
  }

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isNoteOpen()) {
      closeNote();
    }
  });

  // Pointer parallax (mouse/pen only so touch doesn't fight mobile accelerometer)
  window.addEventListener(
    'pointermove',
    (e) => {
      if (e.pointerType === 'touch' || isNoteOpen()) return;
      const w = Math.max(window.innerWidth, 1);
      const h = Math.max(window.innerHeight, 1);
      const nx = (e.clientX / w) * 2 - 1;
      const ny = (e.clientY / h) * 2 - 1;
      cameraRig.setPointerNormalized(nx, ny);
    },
    { passive: true }
  );

  function releaseInteractions() {
    isWarmthHeld = false;
    cameraRig.clearPointer();
  }

  window.addEventListener('pointerleave', releaseInteractions);
  window.addEventListener('blur', releaseInteractions);

  // Press-and-hold warmth & tap-to-bloom Pode flowers on the 3D canvas
  const canvas = renderer.domElement;
  canvas.addEventListener('pointerdown', (e) => {
    if (!veilDismissed || isNoteOpen()) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    isWarmthHeld = true;

    hearthAudio.resumeIfNeeded?.();
    characters.triggerBloom?.();
    hearthAudio.playBloomChime?.();

    if (e.pointerType !== 'touch') {
      const w = Math.max(window.innerWidth, 1);
      const h = Math.max(window.innerHeight, 1);
      cameraRig.setPointerNormalized((e.clientX / w) * 2 - 1, (e.clientY / h) * 2 - 1);
    }
  });

  const endWarmthHold = (e) => {
    isWarmthHeld = false;
    if (e && e.pointerType === 'touch') {
      cameraRig.clearPointer();
    }
  };
  canvas.addEventListener('pointerup', endWarmthHold);
  canvas.addEventListener('pointercancel', endWarmthHold);
  canvas.addEventListener('pointerleave', endWarmthHold);

  // Responsive resize
  function handleResize() {
    const w = Math.max(window.innerWidth, 1);
    const h = Math.max(window.innerHeight, 1);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    cameraRig.handleResize(w, h);
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h);
    composer.setPixelRatio(dpr);
    composer.setSize(w, h);
    bloomPass.setSize(w, h);
  }
  window.addEventListener('resize', handleResize);

  // Animation loop
  const clock = new THREE.Clock();
  let elapsed = 0;

  function animate() {
    requestAnimationFrame(animate);

    const dt = Math.min(clock.getDelta(), 0.05);
    elapsed += dt;

    const targetWarmth = isWarmthHeld ? 1 : 0;
    const rate = isWarmthHeld ? 2.8 : 1.6;
    warmthBoost += (targetWarmth - warmthBoost) * (1 - Math.exp(-rate * dt));
    if (!isWarmthHeld && warmthBoost < 0.001) warmthBoost = 0;
    if (isWarmthHeld && warmthBoost > 0.999) warmthBoost = 1;

    if (Math.abs(warmthBoost - lastAudioWarmth) > 0.004 || warmthBoost === 0 || warmthBoost === 1) {
      if (warmthBoost !== lastAudioWarmth) {
        hearthAudio.setWarmth(warmthBoost);
        lastAudioWarmth = warmthBoost;
      }
    }

    cameraRig.update(elapsed, dt);
    fireplace.update(elapsed, dt, warmthBoost);
    characters.update(elapsed, dt, warmthBoost);

    composer.render();
  }

  animate();
}

init();
