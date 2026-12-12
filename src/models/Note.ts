/** One note in a pattern. Times are in beats (quarter notes). */
export interface Note {
  id: string;
  pitch: number; // MIDI note number
  start: number; // beats from pattern start
  duration: number; // beats
  velocity: number; // 0..1
}
