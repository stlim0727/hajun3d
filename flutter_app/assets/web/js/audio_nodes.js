/**
 * Sky Jet Explorer 3D - Modular Web Audio Node Composition (SRP / DIP)
 *
 * Borrowed from flight3d's src/audio/nodes/* pattern:
 * isolates mastering chain, aerodynamic wind slipstream, and ground/proximity rumble
 * modulation into cohesive, unit-testable classes.
 */
(function (root) {
  'use strict';

  class MasterMixerChain {
    constructor(audioCtx, { soundEnabled = true } = {}) {
      const now = audioCtx.currentTime;
      this.compressor = audioCtx.createDynamicsCompressor();
      this.compressor.threshold.setValueAtTime(-12, now);
      this.compressor.knee.setValueAtTime(8, now);
      this.compressor.ratio.setValueAtTime(6, now);
      this.compressor.attack.setValueAtTime(0.002, now);
      this.compressor.release.setValueAtTime(0.18, now);

      this.makeupGain = audioCtx.createGain();
      this.makeupGain.gain.setValueAtTime(1.0, now);

      this.masterGain = audioCtx.createGain();
      this.masterGain.gain.setValueAtTime(soundEnabled ? 1.0 : 0.0, now);

      this.masterGain.connect(this.compressor);
      this.compressor.connect(this.makeupGain);
      this.makeupGain.connect(audioCtx.destination);

      this.engineBus = audioCtx.createGain();
      this.engineBus.gain.setValueAtTime(1.0, now);
      this.engineBus.connect(this.masterGain);
    }

    setEngineBusGain(value, now, timeConstant = 0.12) {
      this.engineBus.gain.setTargetAtTime(value, now, timeConstant);
    }
  }

  class WindSlipstreamNode {
    constructor(filterNode, gainNode) {
      this.filter = filterNode;
      this.gain = gainNode;
    }

    update({ speedNorm, spoilerExtended, active }, now) {
      if (!this.filter || !this.gain) return;
      const currentKmh = (speedNorm || 0) * 280;
      const iasKnots = currentKmh / 1.852;
      const spoilerTurbulence = spoilerExtended ? 0.14 * Math.min(1.0, iasKnots / 40.0) : 0.0;
      const takeoffWindBoost = iasKnots > 35 ? Math.min(0.30, ((iasKnots - 35) / 135.0) * 0.28) : 0.0;
      const baseWind = Math.min(0.76, Math.pow(iasKnots / 300.0, 1.5) * 0.58 + takeoffWindBoost);
      const targetVol = active ? Math.min(0.85, baseWind + spoilerTurbulence) : 0.0;
      const targetCutoff = 450 + Math.min(3200, iasKnots * 9.5) + (spoilerExtended ? 300 : 0);
      this.filter.frequency.setTargetAtTime(targetCutoff, now, 0.10);
      this.gain.gain.setTargetAtTime(targetVol, now, 0.10);
    }
  }

  class GroundRumbleNode {
    constructor(filterNode, gainNode) {
      this.filter = filterNode;
      this.gain = gainNode;
    }

    update(state, now) {
      if (!this.filter || !this.gain) return;
      if (!state.active) {
        this.gain.gain.setTargetAtTime(0.0, now, 0.08);
        return;
      }
      if (state.isOnGround) {
        this._updateGroundRoll(state, now);
        return;
      }
      this._updateAirCushion(state, now);
    }

    _updateGroundRoll({ groundSpeedKmh, isWater }, now) {
      if (groundSpeedKmh <= 3) {
        this.gain.gain.setTargetAtTime(0.0, now, 0.08);
        return;
      }
      const ratio = Math.min(1.0, groundSpeedKmh / 220.0);
      const vol = isWater
        ? Math.min(0.55, ratio * 0.45)
        : Math.min(0.85, 0.12 + Math.pow(ratio, 0.85) * 0.68);
      const cutoff = (isWater ? 320 : 190) + ratio * 280;
      this.filter.frequency.setTargetAtTime(cutoff, now, 0.08);
      this.gain.gain.setTargetAtTime(vol, now, 0.08);
    }

    _updateAirCushion({ clearance, airSpeedKmh, isWater }, now) {
      if (clearance >= 35 || airSpeedKmh <= 80) {
        this.gain.gain.setTargetAtTime(0.0, now, 0.08);
        return;
      }
      const prox = 1.0 - clearance / 35;
      const speedRatio = Math.min(1.0, airSpeedKmh / 360);
      const vol = prox * speedRatio * (isWater ? 0.19 : 0.13);
      const cutoff = (isWater ? 340 : 240) + prox * 220;
      this.filter.frequency.setTargetAtTime(cutoff, now, 0.08);
      this.gain.gain.setTargetAtTime(vol, now, 0.08);
    }
  }

  const exported = {
    MasterMixerChain,
    WindSlipstreamNode,
    GroundRumbleNode,
  };

  root.AudioNodes = exported;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
