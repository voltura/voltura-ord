import { jokerLetter, type GameView, type Placement } from "./game.ts";

// A saved draft comes from local storage and can predate the current rack or board.
export function reconcileDraft(placements: unknown, game: Pick<GameView, "board" | "rack" | "status">): Placement[] {
  if (game.status !== "playing" || !Array.isArray(placements)) return [];
  if (placements.length === 0) return placements;
  const rack = new Map(game.rack.map(tile => [tile.id, tile]));
  const usedCells = new Set<number>();
  const result: Placement[] = [];
  let unchanged = true;
  for (const placement of placements) {
    if (!placement || typeof placement !== "object") continue;
    const {index, tileId, letter} = placement;
    const tile = rack.get(tileId);
    if (!tile || !Number.isInteger(index) || index < 0 || index >= game.board.length ||
        game.board[index] || usedCells.has(index)) continue;
    const choice = tile.letter ? undefined : jokerLetter(letter);
    if (!tile.letter && !choice) continue;
    if (letter === choice) {
      result.push(placement);
    } else {
      result.push(choice ? {tileId, index, letter: choice} : {tileId, index});
      unchanged = false;
    }
    rack.delete(tileId);
    usedCells.add(index);
    if (rack.size === 0) break;
  }
  return unchanged && result.length === placements.length ? placements : result;
}
