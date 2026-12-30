/**
 * HelicopterSynthesizer — procedural MD 500 turboshaft & 5-blade rotor sound.
 * Adapted from flight3d src/audio/nodes/HelicopterSynthesizer.js (zero-dependency pure Web Audio API).
 *
 * Driven continuously by HelicopterPhysics telemetry:
 *   - Main rotor blade-passage thump ("thwop-thwop") at BPF = (RPM / 60) * blades (~41 Hz @ 100% Nr)
 *   - Amplitude-modulated rotor wash / blade-vortex chop noise (scales with collective/torque load)
 *   - Subtle 2-blade tail-rotor buzz (~98 Hz @ 100% Nr)
 *   - Allison 250-C20B turboshaft whine (fades out cleanly on engine-off autorotation)
 */
(function (root) {
  'use strict';

  class HelicopterSynthesizer {
    constructor(ctx, outputNode, noiseBuffer) {
      this.ctx = ctx;
      this.outputNode = outputNode;
      const now = ctx.currentTime;

      // 1. Main rotor blade-passage pressure pulse (rich low-end thump)
      const real = new Float32Array(17);
      const imag = new Float32Array(17);
      for (let h = 1; h < real.length; h++) {
        real[h] = 1 / (1 + (h / 3) ** 2);
        imag[h] = -0.4 * real[h];
      }
      this.rotorPulse = ctx.createOscillator();
      this.rotorPulse.setPeriodicWave(ctx.createPeriodicWave(real, imag));
      this.rotorPulse.frequency.setValueAtTime(41, now);
      this.rotorFilter = ctx.createBiquadFilter();
      this.rotorFilter.type = 'lowpass';
      this.rotorFilter.frequency.setValueAtTime(220, now);
      this.rotorFilter.Q.setValueAtTime(1.4, now);
      this.rotorGain = ctx.createGain();
      this.rotorGain.gain.setValueAtTime(0, now);
      this.rotorPulse.connect(this.rotorFilter);
      this.rotorFilter.connect(this.rotorGain);
      this.rotorGain.connect(outputNode);
      this.rotorPulse.start();

      // 2. Amplitude-modulated rotor wash ("chop") noise
      this.chopNoise = ctx.createBufferSource();
      this.chopNoise.buffer = noiseBuffer;
      this.chopNoise.loop = true;
      this.chopFilter = ctx.createBiquadFilter();
      this.chopFilter.type = 'bandpass';
      this.chopFilter.frequency.setValueAtTime(280, now);
      this.chopFilter.Q.setValueAtTime(0.8, now);
      this.chopGain = ctx.createGain();
      this.chopGain.gain.setValueAtTime(0, now);
      this.chopLfo = ctx.createOscillator();
      this.chopLfo.type = 'sine';
      this.chopLfo.frequency.setValueAtTime(41, now);
      this.chopModGain = ctx.createGain();
      this.chopModGain.gain.setValueAtTime(0, now);
      this.chopNoise.connect(this.chopFilter);
      this.chopFilter.connect(this.chopGain);
      this.chopGain.connect(outputNode);
      this.chopLfo.connect(this.chopModGain);
      this.chopModGain.connect(this.chopGain.gain);
      this.chopLfo.start();
      this.chopNoise.start();

      // 3. Tail rotor buzz (2-blade @ ~2948 RPM -> ~98 Hz)
      this.tailOsc = ctx.createOscillator();
      this.tailOsc.type = 'sawtooth';
      this.tailOsc.frequency.setValueAtTime(98, now);
      this.tailFilter = ctx.createBiquadFilter();
      this.tailFilter.type = 'bandpass';
      this.tailFilter.frequency.setValueAtTime(290, now);
      this.tailFilter.Q.setValueAtTime(1.6, now);
      this.tailGain = ctx.createGain();
      this.tailGain.gain.setValueAtTime(0, now);
      this.tailOsc.connect(this.tailFilter);
      this.tailFilter.connect(this.tailGain);
      this.tailGain.connect(outputNode);
      this.tailOsc.start();

      // 4. Turboshaft compressor whine (Allison 250-C20B character)
      this.turbineOsc = ctx.createOscillator();
      this.turbineOsc.type = 'sine';
      this.turbineOsc.frequency.setValueAtTime(2050, now);
      this.turbineGain = ctx.createGain();
      this.turbineGain.gain.setValueAtTime(0, now);
      this.turbineOsc.connect(this.turbineGain);
      this.turbineGain.connect(outputNode);
      this.turbineOsc.start();

      // 5. MD 500 Low Rotor RPM cockpit warning horn (920 Hz pulsed)
      this.rpmHornOsc = ctx.createOscillator();
      this.rpmHornOsc.type = 'square';
      this.rpmHornOsc.frequency.setValueAtTime(920, now);
      this.rpmHornGain = ctx.createGain();
      this.rpmHornGain.gain.setValueAtTime(0, now);
      this.rpmHornOsc.connect(this.rpmHornGain);
      this.rpmHornGain.connect(outputNode);
      this.rpmHornOsc.start();
    }

    /**
     * Update procedural helicopter audio from continuous telemetry.
     *
     * @param {object} state - { rotorRpmPct = 100, torquePct = 40, engineOn = true }
     * @param {number} now - Web Audio AudioContext.currentTime in seconds
     * @param {object} [profile] - { rotorBlades = 5, nominalRpm = 492 }
     * @param {number} [doppler=1] - Pitch multiplier (clamped [0.5, 1.5])
     */
    update(state = {}, now, profile = {}, doppler = 1) {
      const pitch = Number.isFinite(doppler) ? Math.max(0.5, Math.min(1.5, doppler)) : 1;
      const rpmFrac = Math.max(0, Math.min(1.25, (state.rotorRpmPct ?? 100) / 100));
      const torqueFrac = Math.max(0, Math.min(1.25, (state.torquePct ?? 40) / 100));
      const engineOn = state.engineOn !== false;
      const blades = profile.rotorBlades ?? 5;
      const nominalRpm = profile.nominalRpm ?? 492;

      const mainBpf = Math.max(2, (nominalRpm / 60) * blades * rpmFrac * pitch);
      const tailBpf = Math.max(4, (nominalRpm * 6 / 60) * 2 * rpmFrac * pitch);
      const slapBoost = Math.min(1, (state.vrsIntensity || 0) * 0.85 + (state.rbsIntensity || 0) * 0.65);
      const load = 0.35 + torqueFrac * 0.65 + slapBoost * 0.35;

      this.rotorPulse.frequency.setTargetAtTime(mainBpf, now, 0.05);
      this.rotorFilter.frequency.setTargetAtTime(160 + load * 240, now, 0.08);
      this.rotorGain.gain.setTargetAtTime(rpmFrac * (0.20 + load * 0.24), now, 0.08);

      this.chopLfo.frequency.setTargetAtTime(mainBpf, now, 0.05);
      this.chopFilter.frequency.setTargetAtTime(Math.max(130, 220 + rpmFrac * 180 + torqueFrac * 140 - slapBoost * 80), now, 0.08);
      this.chopNoise.playbackRate?.setTargetAtTime(pitch, now, 0.08);
      this.chopGain.gain.setTargetAtTime(rpmFrac * (0.10 + load * 0.16 + slapBoost * 0.14), now, 0.08);
      this.chopModGain.gain.setTargetAtTime(rpmFrac * (0.06 + load * 0.10 + slapBoost * 0.10), now, 0.08);

      this.tailOsc.frequency.setTargetAtTime(tailBpf, now, 0.05);
      this.tailFilter.frequency.setTargetAtTime(240 + rpmFrac * 160, now, 0.08);
      this.tailGain.gain.setTargetAtTime(rpmFrac * 0.045, now, 0.08);

      const turbineLevel = engineOn ? rpmFrac * (0.035 + torqueFrac * 0.055) : 0;
      this.turbineOsc.frequency.setTargetAtTime((1750 + torqueFrac * 650) * pitch, now, 0.10);
      this.turbineGain.gain.setTargetAtTime(turbineLevel, now, 0.12);

      const hornActive = Boolean(state.lowRpmAlarm) && Math.sin(now * 31.4) > 0;
      this.rpmHornGain.gain.setTargetAtTime(hornActive ? 0.075 : 0, now, 0.015);
    }

    silence(now, timeConstant = 0.05) {
      for (const g of [this.rotorGain, this.chopGain, this.chopModGain, this.tailGain, this.turbineGain, this.rpmHornGain]) {
        g?.gain.setTargetAtTime(0, now, timeConstant);
      }
    }

    dispose(when = this.ctx?.currentTime ?? 0) {
      for (const src of [this.rotorPulse, this.chopNoise, this.chopLfo, this.tailOsc, this.turbineOsc, this.rpmHornOsc]) {
        try {
          src?.stop(when);
        } catch (error) {
          void error;
        }
      }
      for (const node of [
        this.rotorPulse, this.rotorFilter, this.rotorGain,
        this.chopNoise, this.chopFilter, this.chopLfo, this.chopModGain, this.chopGain,
        this.tailOsc, this.tailFilter, this.tailGain,
        this.turbineOsc, this.turbineGain,
        this.rpmHornOsc, this.rpmHornGain,
      ]) {
        try {
          node?.disconnect();
        } catch (error) {
          void error;
        }
      }
    }
  }

  root.HelicopterSynthesizer = HelicopterSynthesizer;
  if (typeof window !== 'undefined') {
    window.HelicopterSynthesizer = HelicopterSynthesizer;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
