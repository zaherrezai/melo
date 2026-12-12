import * as Tone from 'tone';

/**
 * "Behind the music" sounds made with synthesis: transitions (riser, downlifter, impact, whoosh,
 * reverse cymbal, laser up) and backgrounds (drone, wind, vinyl, ocean). Category "fx".
 * One note = one effect: the note's length is the effect's length (a riser rises for as long as the
 * note lasts), and its height moves the effect higher or lower (C4 = as designed).
 */

export type FxType = 'riser' | 'downlifter' | 'impact' | 'whoosh' | 'reverseCymbal' | 'laserUp' | 'drone' | 'wind' | 'vinyl' | 'ocean';

export interface FxVoice {
  play(midi: number, durationSec: number, time: number, velocity: number): void;
  stopAll(): void;
  dispose(): void;
}

const ratio = (midi: number) => Math.pow(2, (midi - 60) / 12);

export function createFx(type: FxType, out: Tone.InputNode): FxVoice {
  const nodes: { dispose(): unknown }[] = [];
  const keep = <T extends { dispose(): unknown }>(n: T) => (nodes.push(n), n);
  const amp = keep(new Tone.Gain(0)).connect(out as Tone.ToneAudioNode);
  const filter = keep(new Tone.Filter({ type: 'bandpass', frequency: 1000, Q: 1.5 })).connect(amp);
  const noise = keep(new Tone.Noise(type === 'wind' || type === 'ocean' ? 'pink' : 'white'));
  noise.connect(filter);
  let started = false;
  const ensure = () => {
    if (!started) {
      noise.start();
      started = true;
    }
  };

  /** Smooth gain shape: 0 -> peak over `rise`, then back to 0 by `end`. */
  const shape = (t: number, peak: number, rise: number, end: number, curve: 'lin' | 'exp' = 'lin') => {
    const g = amp.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(0.0001, t);
    if (curve === 'exp') g.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + rise);
    else g.linearRampToValueAtTime(peak, t + rise);
    g.linearRampToValueAtTime(0, t + end);
  };
  const sweep = (t: number, from: number, to: number, dur: number) => {
    const f = filter.frequency;
    f.cancelScheduledValues(t);
    f.setValueAtTime(from, t);
    f.exponentialRampToValueAtTime(to, t + dur);
  };

  // Pitched parts used by some types.
  const boom = type === 'impact' ? keep(new Tone.MembraneSynth({ pitchDecay: 0.25, octaves: 4, envelope: { attack: 0.001, decay: 2.2, sustain: 0, release: 0.5 } })).connect(out) : null;
  if (boom) boom.volume.value = -2;
  const laser = type === 'laserUp' ? keep(new Tone.Synth({ oscillator: { type: 'sawtooth' }, envelope: { attack: 0.05, decay: 0.1, sustain: 0.8, release: 0.3 } })) : null;
  const laserFilter = laser ? keep(new Tone.Filter({ type: 'lowpass', frequency: 400, Q: 6 })).connect(out) : null;
  if (laser && laserFilter) {
    laser.connect(laserFilter);
    laser.volume.value = -16;
  }
  const drone = type === 'drone' ? keep(new Tone.PolySynth(Tone.Synth, { oscillator: { type: 'fatsawtooth', count: 3, spread: 40 }, envelope: { attack: 1.5, decay: 0.5, sustain: 0.9, release: 2.5 } })) : null;
  const droneFilter = drone ? keep(new Tone.Filter({ type: 'lowpass', frequency: 700, Q: 1 })).connect(out) : null;
  const droneLfo = drone && droneFilter ? keep(new Tone.LFO({ frequency: 0.15, min: 350, max: 1200 })).connect(droneFilter.frequency) : null;
  if (drone && droneFilter) {
    drone.connect(droneFilter);
    drone.volume.value = -18;
  }
  const windLfo = type === 'wind' || type === 'ocean' ? keep(new Tone.LFO({ frequency: type === 'ocean' ? 0.12 : 0.3, min: type === 'ocean' ? 300 : 500, max: type === 'ocean' ? 1800 : 2600 })) : null;
  const crackle = type === 'vinyl' ? keep(new Tone.NoiseSynth({ noise: { type: 'white' }, envelope: { attack: 0.0005, decay: 0.004, sustain: 0, release: 0.002 } })) : null;
  const crackleHp = crackle ? keep(new Tone.Filter(2500, 'highpass')).connect(out) : null;
  if (crackle && crackleHp) {
    crackle.connect(crackleHp);
    crackle.volume.value = -14;
  }

  return {
    play(midi, dur, t, vel) {
      const r = ratio(midi);
      const d = Math.max(0.2, dur);
      const v = Math.min(1.5, vel);
      switch (type) {
        case 'riser':
          ensure();
          filter.type = 'bandpass';
          filter.Q.value = 2;
          sweep(t, 250 * r, 9000 * r, d);
          shape(t, 0.5 * v, d, d + 0.05, 'exp');
          break;
        case 'downlifter':
          ensure();
          filter.type = 'bandpass';
          filter.Q.value = 2;
          sweep(t, 9000 * r, 150 * r, d);
          shape(t, 0.5 * v, 0.02, d);
          break;
        case 'whoosh':
          ensure();
          filter.type = 'bandpass';
          filter.Q.value = 3;
          filter.frequency.cancelScheduledValues(t);
          filter.frequency.setValueAtTime(300 * r, t);
          filter.frequency.exponentialRampToValueAtTime(5000 * r, t + d * 0.5);
          filter.frequency.exponentialRampToValueAtTime(400 * r, t + d);
          shape(t, 0.6 * v, d * 0.5, d);
          break;
        case 'reverseCymbal':
          ensure();
          filter.type = 'highpass';
          filter.Q.value = 0.7;
          filter.frequency.setValueAtTime(3500 * r, t);
          shape(t, 0.45 * v, d, d + 0.03, 'exp');
          break;
        case 'impact':
          ensure();
          filter.type = 'lowpass';
          filter.Q.value = 0.7;
          sweep(t, 4000 * r, 200 * r, Math.min(d, 1.5));
          shape(t, 0.5 * v, 0.005, Math.min(d, 1.5));
          boom?.triggerAttackRelease(45 * r, Math.min(d, 2), t, v);
          break;
        case 'laserUp':
          if (laser && laserFilter) {
            laser.triggerAttack(110 * r, t, v);
            laser.frequency.setValueAtTime(110 * r, t);
            laser.frequency.exponentialRampToValueAtTime(880 * r, t + d);
            laserFilter.frequency.setValueAtTime(300, t);
            laserFilter.frequency.exponentialRampToValueAtTime(6000, t + d);
            laser.triggerRelease(t + d);
          }
          break;
        case 'drone':
          droneLfo?.state !== 'started' && droneLfo?.start(t);
          drone?.triggerAttackRelease([Tone.Frequency(midi - 12, 'midi').toFrequency(), Tone.Frequency(midi - 5, 'midi').toFrequency()], d, t, v * 0.8);
          break;
        case 'wind':
        case 'ocean':
          ensure();
          filter.type = 'bandpass';
          filter.Q.value = type === 'ocean' ? 0.6 : 1.2;
          if (windLfo && windLfo.state !== 'started') {
            windLfo.connect(filter.frequency);
            windLfo.start(t);
          }
          shape(t, (type === 'ocean' ? 0.5 : 0.35) * v, Math.min(1.5, d / 3), d);
          break;
        case 'vinyl': {
          ensure();
          filter.type = 'lowpass';
          filter.Q.value = 0.5;
          filter.frequency.setValueAtTime(5000, t);
          shape(t, 0.025 * v, 0.1, d);
          // Random little clicks while the note lasts.
          if (crackle) {
            let at = t;
            let n = 0;
            while (at < t + d && n < 400) {
              at += 0.03 + Math.random() * 0.25;
              n++;
              const when = at;
              const level = 0.2 + Math.random() * 0.8;
              try {
                crackle.triggerAttackRelease(0.003, when, level * v);
              } catch {
                /* too close to the previous click */
              }
            }
          }
          break;
        }
      }
    },
    stopAll() {
      amp.gain.cancelScheduledValues(Tone.now());
      amp.gain.rampTo(0, 0.1);
      laser?.triggerRelease();
      drone?.releaseAll();
    },
    dispose() {
      if (started) noise.stop();
      nodes.forEach((n) => n.dispose());
    },
  };
}
