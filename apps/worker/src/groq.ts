import { readFile } from "node:fs/promises";

export type TranscriptWord = {
  start: number;
  end: number;
  word: string;
};

const groqTranscriptionUrl = "https://api.groq.com/openai/v1/audio/transcriptions";
const maximumAttempts = 3;

export async function transcribeAudio(
  filePath: string,
  filename: string
): Promise<TranscriptWord[]> {
  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("GROQ_API_KEY is required to transcribe uploaded media");
  }

  const bytes = await readFile(filePath);
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(bytes)], { type: "audio/mpeg" }), filename);
  form.append("model", "whisper-large-v3");
  form.append("response_format", "verbose_json");
  form.append("timestamp_granularities[]", "word");

  for (let attempt = 1; attempt <= maximumAttempts; attempt += 1) {
    let response: Response;
    try {
      response = await fetch(groqTranscriptionUrl, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}` },
        body: form,
        signal: AbortSignal.timeout(10 * 60 * 1000)
      });
    } catch (error) {
      if (attempt === maximumAttempts) {
        throw new Error("Groq transcription request failed after retries", {
          cause: error
        });
      }
      await delay(1_000 * 2 ** (attempt - 1));
      continue;
    }

    if (!response.ok) {
      const responseText = await response.text();
      if (isRetryableStatus(response.status) && attempt < maximumAttempts) {
        await delay(retryDelay(response.headers.get("retry-after"), attempt));
        continue;
      }
      throw new Error(
        `Groq transcription failed with HTTP ${response.status}: ${responseText.slice(0, 1000)}`
      );
    }

    const body: unknown = await response.json();
    return parseWords(body);
  }
  throw new Error("Groq transcription failed after retries");
}

function parseWords(value: unknown): TranscriptWord[] {
  if (typeof value !== "object" || value === null || !("words" in value)) {
    throw new Error("Groq response did not include word-level timestamps");
  }
  const words = value.words;
  if (!Array.isArray(words)) {
    throw new Error("Groq response did not include word-level timestamps");
  }
  return words.map((word, index) => {
    if (
      typeof word !== "object" ||
      word === null ||
      !("start" in word) ||
      !("end" in word) ||
      !("word" in word) ||
      typeof word.start !== "number" ||
      typeof word.end !== "number" ||
      typeof word.word !== "string" ||
      !Number.isFinite(word.start) ||
      !Number.isFinite(word.end) ||
      word.start < 0 ||
      word.end < word.start
    ) {
      throw new Error(`Groq returned an invalid word timestamp at index ${index}`);
    }
    return { start: word.start, end: word.end, word: word.word };
  });
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

function retryDelay(retryAfter: string | null, attempt: number): number {
  const seconds = Number(retryAfter);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(seconds * 1000, 30_000);
  }
  return 1_000 * 2 ** (attempt - 1);
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
