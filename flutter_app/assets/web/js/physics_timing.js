/**
 * Sky Jet Explorer 3D - Fixed-Step Physics Clock & RenderPose Interpolation
 *
 * Borrowed from flight3d's physicsTiming.js + RenderPose.js:
 * decouples 120 Hz deterministic simulation steps from variable display refresh rates
 * (60/90/120/144/165 Hz) and interpolates displayed aircraft transforms smoothly.
 */
(function (root) {
  'use strict';

  const DEFAULT_FIXED_DT = 1 / 120;
  const DEFAULT_MAX_FRAME_DELTA = 0.05;
  const DEFAULT_MAX_SUBSTEPS = 8;

  class RenderPose {
    constructor(position = null, quaternion = null) {
      const THREE = root.THREE;
      this.previousPosition = THREE?.Vector3 ? new THREE.Vector3() : { x: 0, y: 0, z: 0 };
      this.previousQuaternion = THREE?.Quaternion ? new THREE.Quaternion() : { x: 0, y: 0, z: 0, w: 1 };
      this.authoritativePosition = THREE?.Vector3 ? new THREE.Vector3() : { x: 0, y: 0, z: 0 };
      this.authoritativeQuaternion = THREE?.Quaternion ? new THREE.Quaternion() : { x: 0, y: 0, z: 0, w: 1 };
      this.initialized = false;
      if (position && quaternion) this.reset(position, quaternion);
    }

    reset(position, quaternion) {
      if (!position || !quaternion) return;
      this._copyVec3(this.previousPosition, position);
      this._copyQuat(this.previousQuaternion, quaternion);
      this._copyVec3(this.authoritativePosition, position);
      this._copyQuat(this.authoritativeQuaternion, quaternion);
      this.initialized = true;
    }

    capturePrevious(position, quaternion) {
      if (!position || !quaternion) return;
      this._copyVec3(this.previousPosition, position);
      this._copyQuat(this.previousQuaternion, quaternion);
      this.initialized = true;
    }

    captureAuthoritative(position, quaternion) {
      if (!position || !quaternion) return;
      this._copyVec3(this.authoritativePosition, position);
      this._copyQuat(this.authoritativeQuaternion, quaternion);
      this.initialized = true;
    }

    restoreAuthoritative(target) {
      if (!this.initialized || !target?.position || !target?.quaternion) return;
      this._copyVec3(target.position, this.authoritativePosition);
      this._copyQuat(target.quaternion, this.authoritativeQuaternion);
    }

    applyInterpolated(target, alpha) {
      if (!this.initialized || !target?.position || !target?.quaternion) return;
      const frac = Math.max(0, Math.min(1, Number.isFinite(alpha) ? alpha : 1));
      if (typeof target.position.lerpVectors === 'function') {
        target.position.lerpVectors(this.previousPosition, this.authoritativePosition, frac);
      } else {
        target.position.x = this.previousPosition.x + (this.authoritativePosition.x - this.previousPosition.x) * frac;
        target.position.y = this.previousPosition.y + (this.authoritativePosition.y - this.previousPosition.y) * frac;
        target.position.z = this.previousPosition.z + (this.authoritativePosition.z - this.previousPosition.z) * frac;
      }
      if (typeof target.quaternion.slerpQuaternions === 'function') {
        target.quaternion.slerpQuaternions(this.previousQuaternion, this.authoritativeQuaternion, frac);
      } else {
        this._copyQuat(target.quaternion, this.authoritativeQuaternion);
      }
    }

    _copyVec3(dst, src) {
      if (typeof dst.copy === 'function') dst.copy(src);
      else { dst.x = src.x; dst.y = src.y; dst.z = src.z; }
    }

    _copyQuat(dst, src) {
      if (typeof dst.copy === 'function') dst.copy(src);
      else { dst.x = src.x; dst.y = src.y; dst.z = src.z; dst.w = src.w; }
    }
  }

  class FixedStepClock {
    constructor({ fixedDt = DEFAULT_FIXED_DT, maxFrameDelta = DEFAULT_MAX_FRAME_DELTA, maxSubsteps = DEFAULT_MAX_SUBSTEPS } = {}) {
      this.fixedDt = fixedDt;
      this.maxFrameDelta = maxFrameDelta;
      this.maxSubsteps = maxSubsteps;
      this.accumulator = 0;
    }

    reset() {
      this.accumulator = 0;
    }

    clampDelta(delta) {
      return Number.isFinite(delta) ? Math.max(0, Math.min(this.maxFrameDelta, delta)) : 0;
    }

    advance(delta, onStep) {
      const clamped = this.clampDelta(delta);
      this.accumulator += clamped;
      let steps = 0;
      while (this.accumulator >= this.fixedDt && steps < this.maxSubsteps) {
        onStep(this.fixedDt, steps);
        this.accumulator -= this.fixedDt;
        steps += 1;
      }
      if (steps === this.maxSubsteps && this.accumulator > this.fixedDt) {
        this.accumulator = 0;
      }
      return { steps, alpha: this.fixedDt > 0 ? this.accumulator / this.fixedDt : 1 };
    }
  }

  const exported = {
    DEFAULT_FIXED_DT,
    RenderPose,
    FixedStepClock,
  };

  root.PhysicsTiming = exported;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
