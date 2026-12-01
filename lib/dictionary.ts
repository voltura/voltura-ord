// Server only: the full lexicon must never enter the browser bundle.
import words from "../data/words.json" with { type: "json" };
import metadata from "../data/dictionary.json" with { type: "json" };
export const DICTIONARY = metadata;
export function isWord(word: string, version=metadata.version): boolean {
  if(version!==metadata.version) throw new Error("Unsupported dictionary version");
  if (word.length < 2 || word.length > 15 || /[^A-ZÅÄÖ]/.test(word)) return false;
  const bucket = (words as Record<string, string>)[word.slice(0, 2)];
  if (!bucket) return false;
  const suffix = word.slice(2);
  // Suffixes are sorted between newline delimiters. Search the packed string
  // directly so a worker never needs to allocate an array of 709,193 words.
  let low = 1, high = bucket.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const start = bucket.lastIndexOf("\n", middle - 1) + 1;
    const end = bucket.indexOf("\n", middle);
    const candidate = bucket.slice(start, end);
    if (candidate === suffix) return true;
    if (candidate < suffix) low = end + 1;
    else high = start;
  }
  return false;
}
