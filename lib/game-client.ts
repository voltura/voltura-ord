import type { Action, GameView, Placement } from "./game.ts";
import type { SavedMatch } from "../components/player-tools";

export const GAME_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const CREDENTIAL = /^[0-9a-f]{64}$/;
export const MATCH_STORAGE = "voltura-ord-matches-v1";

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function savedMatches(value: unknown): SavedMatch[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((m): SavedMatch[] => {
    if (!object(m) || typeof m.id !== "string" || !GAME_ID.test(m.id) ||
        typeof m.token !== "string" || !CREDENTIAL.test(m.token) || typeof m.name !== "string") return [];
    return [{
      id: m.id, token: m.token, name: m.name,
      me: m.me === 0 || m.me === 1 ? m.me : undefined,
      invite: m.me !== 1 && typeof m.invite === "string" && CREDENTIAL.test(m.invite) ? m.invite : undefined,
      opponent: typeof m.opponent === "string" ? m.opponent : undefined,
      status: m.status === "waiting" || m.status === "playing" || m.status === "finished" ? m.status : undefined,
      myTurn: m.myTurn === true,
    }];
  }).slice(0, 30);
}

export function mergeHubMatches(remote: SavedMatch[], local: SavedMatch[]) {
  return remote.map(m => {
    const known = local.find(s => s.id === m.id && s.me === m.me);
    return { ...m, token: known?.token || m.token, invite: m.me === 0 && m.status === "waiting" ? known?.invite : undefined };
  });
}

export function savedView(match: SavedMatch, view: GameView): SavedMatch {
  return { id: view.id, token: match.token,
    invite: view.id === match.id && view.me === 0 && view.status === "waiting" ? match.invite : undefined,
    me: view.me, name: view.players[view.me], opponent: view.players[1-view.me],
    status: view.status, myTurn: view.status === "playing" && view.turn === view.me };
}

export function pendingAction(value: unknown, game: GameView): Action | null {
  if (!object(value) || typeof value.id !== "string" || !GAME_ID.test(value.id) ||
      value.version !== game.version || game.status !== "playing" || game.turn !== game.me) return null;
  if (value.kind === "pass") return { id: value.id, kind: "pass", version: game.version };
  if (value.kind === "play" && Array.isArray(value.placements) && value.placements.length > 0 && value.placements.length <= 8 &&
      value.placements.every(p => object(p) && typeof p.tileId === "string" && Number.isInteger(p.index) && (p.letter == null || typeof p.letter === "string"))) {
    return { id: value.id, kind: "play", version: game.version, placements: value.placements as Placement[] };
  }
  if (value.kind === "exchange" && Array.isArray(value.tileIds) && value.tileIds.length > 0 && value.tileIds.length <= 8 &&
      value.tileIds.every(id => typeof id === "string")) {
    return { id: value.id, kind: "exchange", version: game.version, tileIds: value.tileIds };
  }
  return null;
}

export function boardDestination(index: number, key: string, ctrl: boolean): number | undefined {
  const col = index % 15;
  switch (key) {
    case "ArrowLeft": return col === 0 ? index : index - 1;
    case "ArrowRight": return col === 14 ? index : index + 1;
    case "ArrowUp": return index < 15 ? index : index - 15;
    case "ArrowDown": return index >= 210 ? index : index + 15;
    case "Home": return ctrl ? 0 : index - col;
    case "End": return ctrl ? 224 : index + 14 - col;
  }
}
