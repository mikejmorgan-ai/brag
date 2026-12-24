import type { FocusRegion, TimelineEvent } from "@brag/contracts";
import type { VideoText } from "@brag/contracts/rules";

export const WIDTH = 1920, HEIGHT = 1080;
/** Text stays inside this margin on every side: about 5% of the height. */
export const SAFE = 56;
export interface Rect { x: number; y: number; width: number; height: number }
export interface Brand { primaryColor: string; backgroundColor: string; textColor: string; logoPath: string | null }
export interface Word { text: string; startMs: number; endMs: number }

export interface CompositionScene {
  title: string; file: string;
  trimStartMs: number; footageMs: number; speed: number;
  footageFrames: number; holdFrames: number; frames: number;
  /** Times are in the recording, as the user set them. */
  focus: FocusRegion[]; maxZoom: number;
  labels: string[];
  /** Real pointer events. Always empty for guided footage. */
  events: TimelineEvent[];
  narration: { file: string; atMs: number; durationMs: number } | null;
  /** Word times inside this scene's own narration; null when the provider sent none. */
  words: Word[] | null;
}
export interface Composition { text: VideoText; brand: Brand | null; openingFrames: number; endingFrames: number; scenes: CompositionScene[]; workDir: string }

export interface Cue { startMs: number; endMs: number; lines: string[] }
export interface PlacedBox { what: "caption" | "label"; scene: number; text: string; fromFrame: number; toFrame: number; rect: Rect; coversFocus: boolean; hadChoice: boolean }
export interface PosterCandidate { jpeg: Uint8Array; scene: number; detail: number }
export interface RenderReport { videoPath: string; frames: number; sceneStarts: number[]; decoded: { expected: number; got: number }[]; boxes: PlacedBox[]; cues: Cue[]; poster: PosterCandidate; seconds: number }
/** Swappable: nothing outside compose/ knows how frames are drawn. */
export interface Renderer {
  readonly id: string;
  render(c: Composition, o: { signal: AbortSignal; onScene?: (index: number) => Promise<void> }): Promise<RenderReport>;
}
