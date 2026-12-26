export interface SummaryResult {
  documentId: string;
  title: string;
  sentenceCount: number;
  summary: string;
  keyFacts: {
    parties: string[];
    dates: string[];
    amounts: string[];
  };
  method: "extractive-tf";
}

const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "that",
  "with",
  "this",
  "from",
  "are",
  "was",
  "were",
  "have",
  "has",
  "had",
  "not",
  "but",
  "you",
  "your",
  "their",
  "shall",
  "will",
  "may",
  "any",
  "all",
  "into",
  "than",
  "then",
  "them",
  "they",
  "its",
  "our",
]);

export function summarizeDocumentText(documentId: string, title: string, content: string, maxSentences = 3): SummaryResult {
  const sentences = splitSentences(content);
  const frequencies = termFrequencies(content);
  const ranked = sentences
    .map((sentence, index) => ({
      sentence,
      index,
      score: scoreSentence(sentence, frequencies, title),
    }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, Math.max(1, maxSentences))
    .sort((a, b) => a.index - b.index);

  return {
    documentId,
    title,
    sentenceCount: sentences.length,
    summary: ranked.map((item) => item.sentence).join(" "),
    keyFacts: extractKeyFacts(content),
    method: "extractive-tf",
  };
}

function splitSentences(content: string): string[] {
  return content
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0);
}

function termFrequencies(content: string): Map<string, number> {
  const frequencies = new Map<string, number>();
  for (const token of tokenize(content)) {
    frequencies.set(token, (frequencies.get(token) ?? 0) + 1);
  }
  return frequencies;
}

function scoreSentence(sentence: string, frequencies: Map<string, number>, title: string): number {
  const titleTokens = new Set(tokenize(title));
  let score = 0;
  for (const token of tokenize(sentence)) {
    score += frequencies.get(token) ?? 0;
    if (titleTokens.has(token)) {
      score += 2;
    }
  }
  return score;
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9$%.\s-]/g, " ")
    .split(/\s+/)
    .filter((token) => token.length > 2 && !STOP_WORDS.has(token));
}

function extractKeyFacts(content: string): SummaryResult["keyFacts"] {
  const dates = unique(content.match(/\b\d{4}-\d{2}-\d{2}\b/g) ?? []);
  const amounts = unique(content.match(/\$\d{1,3}(?:,\d{3})*(?:\.\d{2})?/g) ?? []);
  const parties = unique(
    [...content.matchAll(/\b([A-Z][A-Za-z0-9&.\- ]{2,40}(?:LLC|Inc|Ltd|Corp|Company|Partners))\b/g)].map(
      (match) => match[1]?.trim() ?? "",
    ),
  ).filter(Boolean);

  return { parties, dates, amounts };
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}
