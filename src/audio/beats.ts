/**
 * Ready-made beats: one bar of 16 steps per drum. "x" = hit, "o" = soft hit, "." = rest.
 * Lane ids are the ones in drums.ts (DRUM_LANES). A beat with lastBar: true (a fill) only
 * replaces the last bar; the others are repeated over every bar of the clip.
 */
export interface Beat {
  id: string;
  lanes: Record<string, string>;
  lastBar?: boolean;
}

export const BEATS: Beat[] = [
  { id: 'rock', lanes: { kick: 'x.......x.x.....', snare: '....x.......x...', closedHat: 'x.x.x.x.x.x.x.x.' } },
  { id: 'pop', lanes: { kick: 'x.....x...x.....', snare: '....x.......x...', clap: '....x.......x...', closedHat: 'xoxoxoxoxoxoxoxo' } },
  { id: 'house', lanes: { kick: 'x...x...x...x...', clap: '....x.......x...', openHat: '..x...x...x...x.', closedHat: 'o...o...o...o...' } },
  { id: 'hiphop', lanes: { kick: 'x......x.x......', snare: '....x.......x...', closedHat: 'x.x.x.x.x.x.x.xo' } },
  { id: 'trap', lanes: { kick: 'x.......x.....x.', clap: '........x.......', closedHat: 'x.x.x.x.xxx.x.xx' } },
  { id: 'reggaeton', lanes: { kick: 'x...x...x...x...', snare: '...x..x....x..x.', closedHat: 'x.x.x.x.x.x.x.x.' } },
  { id: 'halfTime', lanes: { kick: 'x.........x.....', snare: '........x.......', closedHat: 'x.x.x.x.x.x.x.x.', rim: '......o.......o.' } },
  { id: 'fill', lastBar: true, lanes: { kick: 'x...............', snare: 'x.x.x.x.........', highTom: '........x.x.....', lowTom: '............x.x.' } },
];
