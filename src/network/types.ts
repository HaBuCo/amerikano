import { GameAction, type GameVariant, type TableLength } from '../game/types';
import { PrivateGameView } from '../game/view';
import type { Language } from '../i18n/translate';

export type RoomView = {
  code: string;
  hostId: string;
  status: 'waiting' | 'playing' | 'finished';
  visibility: 'private' | 'public';
  /** Missing from servers that predate classic rummy. */
  variant?: GameVariant;
  /** Missing from servers that predate short tables: those are all full length. */
  length?: TableLength;
  you: string;
  revision: number;
  entryFee: number;
  coinPot: number;
  myPrize: number;
  coinSettled: boolean;
  startsAt?: number;
  botFillAvailableAt?: number;
  serverNow?: number;
  members: {
    id: string; name: string; connected: boolean; ready: boolean;
    avatarKey: string; level: number; gamesPlayed: number; wins: number;
    missedTurns: number; botControlled: boolean; isBot: boolean;
  }[];
  game: PrivateGameView | null;
};
export type ClientMessage =
  | { type: 'create'; name: string; entryFee?: number; economyVersion?: number; variant?: GameVariant; length?: TableLength }
  | { type: 'join'; code: string; name: string; economyVersion?: number; variants?: GameVariant[]; lengths?: TableLength[] }
  | { type: 'matchmake'; name: string; entryFee?: number; economyVersion?: number; variant?: GameVariant; length?: TableLength }
  // Kept while the legacy self-hosted server remains available as a fallback.
  | { type: 'resume'; code: string; token: string }
  | { type: 'ready'; ready: boolean }
  | { type: 'add-bot'; language?: Language }
  | { type: 'remove-bot' }
  | { type: 'fill-bots'; language?: Language }
  | { type: 'start' }
  | { type: 'rematch' }
  | { type: 'reclaim' }
  | { type: 'leave' }
  | { type: 'forfeit' }
  | { type: 'action'; requestId: string; revision: number; action: GameAction };
export type ServerMessage =
  | { type: 'session'; token: string; code: string }
  | { type: 'state'; room: RoomView }
  | { type: 'error'; message: string }
  | { type: 'left' };
