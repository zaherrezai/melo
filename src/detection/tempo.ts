/**
 * Finds the speed something was performed at, from the times its notes or hits start.
 * Each speed (60..180 beats a minute) is scored by how well the starts sit on its half-beat grid (best phase,
 * some timing slack), times a gentle preference for speeds around 100. Double speed fits as well as the real one,
 * so that preference decides. Shared by mouth drums and humming.
 */
export interface TempoFit {
  tempo: number;
  /** Seconds: where the quarter-beat grid lines are (times = phase + k × quarter beat). */
  phase: number;
}

export function phaseFor(times: number[], weights: number[], period: number): number {
  let cx = 0;
  let cy = 0;
  times.forEach((t, i) => {
    const a = (2 * Math.PI * t) / period;
    cx += weights[i] * Math.cos(a);
    cy += weights[i] * Math.sin(a);
  });
  const ph = (Math.atan2(cy, cx) / (2 * Math.PI)) * period;
  return ((ph % period) + period) % period;
}

const PRIOR = 0.8; // how strongly speeds near 100 are preferred (octaves apart), in doublings

export function fitTempo(times: number[], weights: number[], slack = 0.025, fixed?: number): TempoFit {
  let tempo = fixed ?? 0;
  if (!tempo) {
    let best = 100;
    let bestScore = -Infinity;
    for (let bpm = 60; bpm <= 180; bpm += 0.5) {
      const period = 60 / bpm / 2;
      const ph = phaseFor(times, weights, period);
      let fit = 0;
      times.forEach((t, i) => {
        const r = (((t - ph) % period) + period) % period;
        const err = Math.min(r, period - r);
        fit += weights[i] * Math.exp(-0.5 * (err / slack) ** 2);
      });
      const score = fit * Math.exp(-0.5 * (Math.log2(bpm / 100) / PRIOR) ** 2);
      if (score > bestScore) [best, bestScore] = [bpm, score];
    }
    tempo = Math.round(best);
  }
  const quarter = 60 / tempo / 4;
  return { tempo, phase: phaseFor(times, weights, quarter * 2) };
}
