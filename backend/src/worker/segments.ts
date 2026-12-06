import type { ScenePoint, SilenceInterval } from "./media.js";
import type { TranscriptWord } from "./groq.js";

export type TimelineSegment = {
  start: number;
  end: number;
  text: string;
  silenceRatio: number;
  sceneId: string;
  visualCaption?: string;
  visualTags?: Array<"face" | "blurry" | "outdoor" | "screen-recording">;
};

export type SceneVision = ScenePoint & {
  visualCaption: string;
  visualTags: Array<"face" | "blurry" | "outdoor" | "screen-recording">;
};

export function attachSceneVision(
  transcriptSegments: TimelineSegment[],
  scenes: SceneVision[],
  duration: number
): TimelineSegment[] {
  const transcriptSceneIds = new Set(
    transcriptSegments.map((segment) => segment.sceneId)
  );
  const visualOnlySegments = scenes.flatMap((scene, index) => {
    if (transcriptSceneIds.has(scene.id)) return [];
    const end = scenes[index + 1]?.time ?? duration;
    if (end <= scene.time) return [];
    return [{
      start: scene.time,
      end,
      text: "",
      silenceRatio: 0,
      sceneId: scene.id
    }];
  });
  const visualBySceneId = new Map(
    scenes.map((scene) => [scene.id, {
      visualCaption: scene.visualCaption,
      visualTags: scene.visualTags
    }])
  );

  return [...transcriptSegments, ...visualOnlySegments]
    .sort((left, right) => left.start - right.start)
    .map((segment) => {
      const visual = visualBySceneId.get(segment.sceneId);
      return visual ? { ...segment, ...visual } : segment;
    });
}

export function mergeTranscriptChunks(
  chunks: Array<{ words: TranscriptWord[]; duration: number }>
): TranscriptWord[] {
  const merged: TranscriptWord[] = [];
  let offset = 0;
  for (const chunk of chunks) {
    for (const word of chunk.words) {
      merged.push({
        ...word,
        start: word.start + offset,
        end: word.end + offset
      });
    }
    offset += chunk.duration;
  }
  return merged;
}

export function formatTranscript(words: TranscriptWord[]): string {
  return words.reduce((text, word) => appendWord(text, word.word), "").trim();
}

export function buildSegments(
  words: TranscriptWord[],
  silences: SilenceInterval[],
  scenes: ScenePoint[]
): TimelineSegment[] {
  const orderedWords = [...words].sort((left, right) => left.start - right.start);
  const segments: TimelineSegment[] = [];
  let sentenceWords: TranscriptWord[] = [];

  const flushSentence = () => {
    if (sentenceWords.length === 0) {
      return;
    }
    const start = sentenceWords[0]!.start;
    const end = sentenceWords[sentenceWords.length - 1]!.end;
    const duration = Math.max(end - start, Number.EPSILON);
    const silenceDuration = silences.reduce(
      (total, silence) =>
        total + Math.max(0, Math.min(end, silence.end) - Math.max(start, silence.start)),
      0
    );
    const scene = [...scenes]
      .reverse()
      .find((candidate) => candidate.time <= start);
    segments.push({
      start,
      end,
      text: sentenceWords.reduce((text, word) => appendWord(text, word.word), "").trim(),
      silenceRatio: Math.min(1, silenceDuration / duration),
      sceneId: scene?.id ?? scenes[0]?.id ?? "scene-0001"
    });
    sentenceWords = [];
  };

  for (const word of orderedWords) {
    sentenceWords.push(word);
    if (/[.!?]["'’”)\]]*$/.test(word.word.trim())) {
      flushSentence();
    }
  }
  flushSentence();
  return segments;
}

function appendWord(text: string, word: string): string {
  if (!text) {
    return word.trimStart();
  }
  return word.startsWith(" ") || word.startsWith("\n")
    ? `${text}${word}`
    : `${text} ${word}`;
}
