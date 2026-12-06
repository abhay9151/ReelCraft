export type TimedWord = {
  start: number;
  end: number;
  word: string;
};

export type CaptionGroup = {
  start: number;
  end: number;
  text: string;
  words: Array<{ start: number; end: number; text: string }>;
};

const maximumLineCharacters = 38;
const maximumCaptionSeconds = 4.5;
const maximumCaptionWords = 12;

export function groupCaptionWords(words: TimedWord[]): CaptionGroup[] {
  const orderedWords = words
    .filter((word) => word.word.trim() && word.end > word.start)
    .map((word) => ({ ...word, word: word.word.trim() }))
    .sort((left, right) => left.start - right.start);
  const captions: CaptionGroup[] = [];
  let current: TimedWord[] = [];

  const flush = () => {
    if (current.length === 0) return;
    const first = current[0]!;
    const last = current[current.length - 1]!;
    const captionWords = current.map((word) => ({
      start: word.start - first.start,
      end: word.end - first.start,
      text: word.word
    }));
    captions.push({
      start: first.start,
      end: last.end,
      text: formatCaptionLines(current.map((word) => word.word)),
      words: captionWords
    });
    current = [];
  };

  for (const word of orderedWords) {
    if (current.length > 0) {
      const currentText = formatCaptionLines(current.map((entry) => entry.word));
      const candidateText = formatCaptionLines([
        ...current.map((entry) => entry.word),
        word.word
      ]);
      if (
        candidateText.split("\n").some((line) => line.length > maximumLineCharacters) ||
        word.end - current[0]!.start > maximumCaptionSeconds ||
        current.length >= maximumCaptionWords
      ) {
        flush();
      } else if (/[.!?]["'’”)\]]*$/.test(currentText.trim())) {
        flush();
      }
    }

    current.push(word);
    if (/[.!?]["'’”)\]]*$/.test(word.word)) {
      flush();
    }
  }
  flush();
  return captions;
}

function formatCaptionLines(words: string[]): string {
  const lines = [""];
  for (const word of words) {
    const lastIndex = lines.length - 1;
    const candidate = lines[lastIndex]
      ? `${lines[lastIndex]} ${word}`
      : word;
    if (candidate.length <= maximumLineCharacters) {
      lines[lastIndex] = candidate;
    } else if (lines.length < 2) {
      lines.push(word);
    } else {
      lines[1] = `${lines[1]} ${word}`;
    }
  }
  return lines.join("\n");
}
