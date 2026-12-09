import * as THREE from 'three';

const DEFAULT_FOV = 42;
const PORTRAIT_MAX_FOV = 52;
const MAX_PORTRAIT_DISTANCE = 5.3;
const DEADZONE_DEG = 1.6;
const FULL_TILT_DEG = 17;
const HOLD_HYSTERESIS_DEG = 0.4;
const SENSOR_LOWPASS_RATE = 10.0;
const RAD_TO_DEG = 180 / Math.PI;
const MOTION_PRIORITY_MS = 600;
const SENSOR_FRESH_MS = 2500;
const CALIBRATION_SAMPLES = 6;

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function wrapDeltaDeg(delta) {
  let d = ((delta + 180) % 360 + 360) % 360 - 180;
  if (d < -180) d += 360;
  return d;
}

function getScreenAngle() {
  if (
    typeof screen !== 'undefined' &&
    screen.orientation &&
    typeof screen.orientation.angle === 'number'
  ) {
    return ((screen.orientation.angle % 360) + 360) % 360;
  }
  if (typeof window !== 'undefined' && typeof window.orientation === 'number') {
    return ((window.orientation % 360) + 360) % 360;
  }
  return 0;
}

function rotateGravityToScreen(nx, ny, angle) {
  switch (angle) {
    case 90:
      return { sx: -ny, sy: nx };
    case 180:
      return { sx: -nx, sy: -ny };
    case 270:
      return { sx: ny, sy: -nx };
    case 0:
    default:
      return { sx: nx, sy: ny };
  }
}

function mapOrientationToTilt(beta, gamma, angle) {
  switch (angle) {
    case 90:
      return { tiltX: -beta, tiltY: gamma };
    case 180:
      return { tiltX: -gamma, tiltY: -beta };
    case 270:
      return { tiltX: beta, tiltY: -gamma };
    case 0:
    default:
      return { tiltX: gamma, tiltY: beta };
  }
}

function applyHoldHysteresis(delta, settled) {
  if (Math.abs(delta) <= DEADZONE_DEG) {
    return 0;
  }
  const diff = delta - settled;
  if (Math.abs(diff) > HOLD_HYSTERESIS_DEG) {
    return delta - Math.sign(diff) * (HOLD_HYSTERESIS_DEG * 0.5);
  }
  return settled;
}

function mapTiltWithDeadzone(deg) {
  const absDeg = Math.abs(deg);
  if (absDeg <= DEADZONE_DEG) {
    return 0;
  }
  const t = clamp(
    (absDeg - DEADZONE_DEG) / (FULL_TILT_DEG - DEADZONE_DEG),
    0,
    1
  );
  return Math.sign(deg) * Math.pow(t, 1.1);
}

function createSensorState() {
  return {
    calibrated: false,
    calibCount: 0,
    calibSumX: 0,
    calibSumY: 0,
    baselineX: 0,
    baselineY: 0,
    lastRawX: 0,
    lastRawY: 0,
    filteredX: 0,
    filteredY: 0,
    settledX: 0,
    settledY: 0,
    normX: 0,
    normY: 0,
    lastEventTime: -Infinity,
  };
}

function resetSensorCalibration(state) {
  state.calibrated = false;
  state.calibCount = 0;
  state.calibSumX = 0;
  state.calibSumY = 0;
  state.settledX = 0;
  state.settledY = 0;
  state.normX = 0;
  state.normY = 0;
}

export function createCameraRig(camera, targetVec3, config = {}) {
  const maxYaw = config.maxYaw ?? 0.3;
  const maxPitch = config.maxPitch ?? 0.14;
  const baseElevation = config.baseElevation ?? 0.22;
  const baseDistance = config.baseDistance ?? 3.55;
  const damping = config.damping ?? 5.5;
  const autoRecenterRate = config.autoRecenterRate ?? 0.08;
  const baseLookOffsetY = config.lookOffsetY ?? 0.34;

  const pivot = targetVec3 ?? new THREE.Vector3(0, 0.5, 0.14);
  const lookCenter = pivot.clone();

  let currentLookOffsetY = baseLookOffsetY;
  let targetDistance = baseDistance;
  let currentDistance = baseDistance;
  let hasSized = false;

  let pointerX = 0;
  let pointerY = 0;

  let motionAttached = false;
  let orientationAttached = false;
  let gravitySign = null;
  let lastScreenAngle = getScreenAngle();
  let motionActive = false;

  const motionState = createSensorState();
  const orientState = createSensorState();

  let currentYaw = 0;
  let currentPitch = 0;

  function updateCameraTransform() {
    lookCenter.set(pivot.x, pivot.y + currentLookOffsetY, pivot.z);
    const elevation = baseElevation + currentPitch;
    const cosElev = Math.cos(elevation);
    camera.position.set(
      lookCenter.x + currentDistance * cosElev * Math.sin(currentYaw),
      lookCenter.y + currentDistance * Math.sin(elevation),
      lookCenter.z + currentDistance * cosElev * Math.cos(currentYaw)
    );
    camera.lookAt(lookCenter);
  }

  function syncScreenAngle() {
    const angle = getScreenAngle();
    if (angle !== lastScreenAngle) {
      lastScreenAngle = angle;
      resetSensorCalibration(motionState);
      resetSensorCalibration(orientState);
    }
    return angle;
  }

  function recomputeSensorNorm(state) {
    const deltaX = wrapDeltaDeg(state.filteredX - state.baselineX);
    const deltaY = wrapDeltaDeg(state.filteredY - state.baselineY);

    state.settledX = applyHoldHysteresis(deltaX, state.settledX);
    state.settledY = applyHoldHysteresis(deltaY, state.settledY);

    state.normX = mapTiltWithDeadzone(state.settledX);
    state.normY = mapTiltWithDeadzone(state.settledY);
  }

  function updateSensorSample(state, tiltX, tiltY, now) {
    if (!state.calibrated) {
      state.lastRawX = tiltX;
      state.lastRawY = tiltY;
      state.filteredX = tiltX;
      state.filteredY = tiltY;
      state.settledX = 0;
      state.settledY = 0;
      state.normX = 0;
      state.normY = 0;
      state.lastEventTime = now;

      state.calibCount += 1;
      state.calibSumX += tiltX;
      state.calibSumY += tiltY;

      if (state.calibCount >= CALIBRATION_SAMPLES) {
        state.baselineX = state.calibSumX / CALIBRATION_SAMPLES;
        state.baselineY = state.calibSumY / CALIBRATION_SAMPLES;
        state.filteredX = state.baselineX;
        state.filteredY = state.baselineY;
        state.calibrated = true;
      }
      return;
    }

    const sampleDt = clamp((now - state.lastEventTime) / 1000, 0.005, 0.1);
    const lp = 1 - Math.exp(-SENSOR_LOWPASS_RATE * sampleDt);

    state.lastRawX = tiltX;
    state.lastRawY = tiltY;
    state.filteredX += wrapDeltaDeg(tiltX - state.filteredX) * lp;
    state.filteredY += wrapDeltaDeg(tiltY - state.filteredY) * lp;
    state.lastEventTime = now;

    recomputeSensorNorm(state);
  }

  function onDeviceMotion(event) {
    const ag = event.accelerationIncludingGravity;
    if (!ag) return;

    const { x, y, z } = ag;
    if (
      x === null ||
      y === null ||
      z === null ||
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      !Number.isFinite(z)
    ) {
      return;
    }

    const g = Math.hypot(x, y, z);
    if (g < 1.0) return;

    const angle = syncScreenAngle();
    const nx = x / g;
    const ny = y / g;
    const nz = z / g;

    const { sx, sy } = rotateGravityToScreen(nx, ny, angle);

    // Normalize iOS (-9.8 upright) vs Android/W3C (+9.8 upright) gravity sign.
    if (gravitySign === null) {
      gravitySign = Math.abs(sy) > 0.15 ? (sy < 0 ? -1 : 1) : 1;
    }

    const sxSigned = sx * gravitySign;
    const nzSigned = nz * gravitySign;

    const tiltX = -Math.asin(clamp(sxSigned, -1, 1)) * RAD_TO_DEG;
    const tiltY = Math.asin(clamp(nzSigned, -1, 1)) * RAD_TO_DEG;

    updateSensorSample(motionState, tiltX, tiltY, performance.now());
  }

  function onDeviceOrientation(event) {
    const { alpha, beta, gamma } = event;
    if (
      beta === null ||
      gamma === null ||
      !Number.isFinite(beta) ||
      !Number.isFinite(gamma)
    ) {
      return;
    }

    // Ignore synthetic all-zero events emitted by browsers without gyro hardware.
    if (
      Math.abs(beta) < 1e-4 &&
      Math.abs(gamma) < 1e-4 &&
      (alpha === null || !Number.isFinite(alpha) || Math.abs(alpha) < 1e-4)
    ) {
      return;
    }

    const angle = syncScreenAngle();
    const { tiltX, tiltY } = mapOrientationToTilt(beta, gamma, angle);
    updateSensorSample(orientState, tiltX, tiltY, performance.now());
  }

  function attachMotionListener() {
    if (
      motionAttached ||
      typeof window === 'undefined' ||
      typeof DeviceMotionEvent === 'undefined'
    ) {
      return;
    }
    window.addEventListener('devicemotion', onDeviceMotion, { passive: true });
    motionAttached = true;
  }

  function attachOrientationListener() {
    if (
      orientationAttached ||
      typeof window === 'undefined' ||
      typeof DeviceOrientationEvent === 'undefined'
    ) {
      return;
    }
    window.addEventListener('deviceorientation', onDeviceOrientation, {
      passive: true,
    });
    orientationAttached = true;
  }

  function attachAllAvailableListeners() {
    attachMotionListener();
    attachOrientationListener();
  }

  function requestMotionPermission() {
    if (typeof window === 'undefined') {
      return Promise.resolve(false);
    }

    const hasMotionPerm =
      typeof DeviceMotionEvent !== 'undefined' &&
      typeof DeviceMotionEvent.requestPermission === 'function';
    const hasOrientPerm =
      typeof DeviceOrientationEvent !== 'undefined' &&
      typeof DeviceOrientationEvent.requestPermission === 'function';

    if (!hasMotionPerm && !hasOrientPerm) {
      attachAllAvailableListeners();
      return Promise.resolve(motionAttached || orientationAttached);
    }

    if (motionAttached && orientationAttached) {
      return Promise.resolve(true);
    }

    let motionPromise = Promise.resolve('denied');
    let orientPromise = Promise.resolve('denied');

    // Must invoke requestPermission() synchronously inside the user gesture call stack.
    if (hasMotionPerm) {
      try {
        motionPromise = DeviceMotionEvent.requestPermission().catch(
          () => 'denied'
        );
      } catch {
        motionPromise = Promise.resolve('denied');
      }
    }

    if (hasOrientPerm) {
      try {
        orientPromise = DeviceOrientationEvent.requestPermission().catch(
          () => 'denied'
        );
      } catch {
        orientPromise = Promise.resolve('denied');
      }
    }

    return Promise.all([motionPromise, orientPromise]).then(
      ([motionResult, orientResult]) => {
        if (motionResult === 'granted' || !hasMotionPerm) {
          attachMotionListener();
        }
        if (orientResult === 'granted' || !hasOrientPerm) {
          attachOrientationListener();
        }
        return motionAttached || orientationAttached;
      }
    );
  }

  function getActiveSensor(now) {
    const motionAge = now - motionState.lastEventTime;
    const orientAge = now - orientState.lastEventTime;
    const motionAlive = motionState.calibrated || motionState.calibCount > 0;
    const orientAlive = orientState.calibrated || orientState.calibCount > 0;

    if (motionAlive && motionAge < MOTION_PRIORITY_MS) {
      return motionState;
    }
    if (orientAlive && orientAge < SENSOR_FRESH_MS) {
      return orientState;
    }
    if (motionAlive && motionAge < SENSOR_FRESH_MS) {
      return motionState;
    }
    return null;
  }

  function hasActiveMotion() {
    motionActive = getActiveSensor(performance.now()) !== null;
    return motionActive;
  }

  function setPointerNormalized(nx, ny) {
    pointerX = Number.isFinite(nx) ? clamp(nx, -1, 1) : 0;
    pointerY = Number.isFinite(ny) ? clamp(ny, -1, 1) : 0;
  }

  function clearPointer() {
    pointerX = 0;
    pointerY = 0;
  }

  function handleResize(width, height) {
    const safeWidth = Math.max(width || 1, 1);
    const safeHeight = Math.max(height || 1, 1);
    const aspect = safeWidth / safeHeight;

    camera.aspect = aspect;

    if (aspect < 1) {
      const portraitT = clamp((1 - aspect) / 0.55, 0, 1);
      camera.fov = DEFAULT_FOV + (PORTRAIT_MAX_FOV - DEFAULT_FOV) * portraitT;
      targetDistance = Math.min(
        MAX_PORTRAIT_DISTANCE,
        baseDistance / Math.pow(Math.max(aspect, 0.35), 0.38)
      );
      currentLookOffsetY = baseLookOffsetY + 0.06;
    } else {
      camera.fov = DEFAULT_FOV;
      targetDistance = baseDistance;
      currentLookOffsetY = baseLookOffsetY;
    }

    camera.updateProjectionMatrix();

    if (!hasSized) {
      currentDistance = targetDistance;
      hasSized = true;
      updateCameraTransform();
    }
  }

  function update(elapsed, dt) {
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;
    const now = performance.now();
    const activeSensor = getActiveSensor(now);
    motionActive = activeSensor !== null;

    if (activeSensor && activeSensor.calibrated && safeDt > 0) {
      const recenterAlpha = 1 - Math.exp(-autoRecenterRate * safeDt);
      activeSensor.baselineX +=
        wrapDeltaDeg(activeSensor.filteredX - activeSensor.baselineX) *
        recenterAlpha;
      activeSensor.baselineY +=
        wrapDeltaDeg(activeSensor.filteredY - activeSensor.baselineY) *
        recenterAlpha;

      recomputeSensorNorm(activeSensor);
    }

    const inputX = activeSensor ? activeSensor.normX : pointerX;
    const inputY = activeSensor ? activeSensor.normY : pointerY;

    // Serene figure-8 breathing sway so 3D parallax stays alive at rest.
    const safeElapsed = Number.isFinite(elapsed) ? elapsed : 0;
    const idleYaw = Math.sin(safeElapsed * 0.42) * 0.024;
    const idlePitch = Math.sin(safeElapsed * 0.84 + 0.6) * 0.011;

    const targetYaw = clamp(inputX * maxYaw + idleYaw, -maxYaw, maxYaw);
    const targetPitch = clamp(-inputY * maxPitch + idlePitch, -maxPitch, maxPitch);

    const effectiveDamping = activeSensor ? Math.min(damping, 5.2) : damping;
    const smooth = safeDt > 0 ? 1 - Math.exp(-effectiveDamping * safeDt) : 1;
    currentYaw += (targetYaw - currentYaw) * smooth;
    currentPitch += (targetPitch - currentPitch) * smooth;
    currentDistance += (targetDistance - currentDistance) * smooth;

    updateCameraTransform();
  }

  function dispose() {
    if (typeof window !== 'undefined') {
      if (motionAttached) {
        window.removeEventListener('devicemotion', onDeviceMotion);
      }
      if (orientationAttached) {
        window.removeEventListener('deviceorientation', onDeviceOrientation);
      }
    }
    motionAttached = false;
    orientationAttached = false;
    motionActive = false;
    gravitySign = null;
    resetSensorCalibration(motionState);
    resetSensorCalibration(orientState);
  }

  // On Android/desktop browsers without requestPermission, attach immediately.
  const requiresMotionPerm =
    typeof DeviceMotionEvent !== 'undefined' &&
    typeof DeviceMotionEvent.requestPermission === 'function';
  const requiresOrientPerm =
    typeof DeviceOrientationEvent !== 'undefined' &&
    typeof DeviceOrientationEvent.requestPermission === 'function';
  if (!requiresMotionPerm && !requiresOrientPerm) {
    attachAllAvailableListeners();
  }

  updateCameraTransform();

  return {
    requestMotionPermission,
    hasActiveMotion,
    setPointerNormalized,
    clearPointer,
    handleResize,
    update,
    dispose,
  };
}
