import type { Timeline } from "@clipforge/shared";

type SpeechAsset = {
  assetId: string;
  words: Array<{ start: number; end: number }>;
};

export function getTimelineSpeechIntervals(
  timeline: Timeline,
  assets: SpeechAsset[]
): Array<{ start: number; end: number }> {
  const wordsByAsset = new Map(assets.map((asset) => [asset.assetId, asset.words]));
  const intervals = timeline.tracks
    .filter((track) => track.type === "video" || track.type === "audio")
    .flatMap((track) => track.clips.flatMap((clip) =>
      (wordsByAsset.get(clip.assetId) ?? []).flatMap((word) => {
        const sourceStart = Math.max(clip.srcIn, word.start);
        const sourceEnd = Math.min(clip.srcOut, word.end);
        if (sourceEnd <= sourceStart) return [];
        return [{
          start: clip.start + (sourceStart - clip.srcIn) / clip.speed,
          end: clip.start + (sourceEnd - clip.srcIn) / clip.speed
        }];
      })
    ))
    .sort((left, right) => left.start - right.start);

  const merged: Array<{ start: number; end: number }> = [];
  for (const interval of intervals) {
    const previous = merged.at(-1);
    if (previous && interval.start <= previous.end + 0.2) {
      previous.end = Math.max(previous.end, interval.end);
    } else {
      merged.push({ ...interval });
    }
  }
  return merged;
}
