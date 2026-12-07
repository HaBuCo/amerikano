export const SUITS = ['hearts', 'diamonds', 'clubs', 'spades'] as const;
export const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'] as const;

export type Suit = (typeof SUITS)[number];
export type Rank = (typeof RANKS)[number];
export type MeldType = 'set' | 'run';
/** Contract rummy sets ignore suits and runs need at least four cards. */
export type MeldStyle = 'standard' | 'contract';

export type Card = {
  id: string;
  suit: Suit | null;
  rank: Rank | null;
  isJoker: boolean;
};

export type Meld = {
  id: string;
  type: MeldType;
  cards: Card[];
  ownerId: string;
  jokerAssignments?: Record<string, Suit>;
  style?: MeldStyle;
  /** Turn when this meld became unable to accept cards or release a joker. */
  closedTurn?: number;
};

export type ContractPart = {
  type: MeldType;
  length: number;
  count: number;
};

export type RoundContract = {
  title: string;
  shortTitle: string;
  parts: ContractPart[];
  final?: boolean;
  /** Classic rummy: any valid groups open the hand once they reach minPoints. */
  free?: boolean;
  minPoints?: number;
  /** Contract rummy's last deal: every card must be melded, with no discard. */
  noDiscard?: boolean;
};

export type Player = {
  id: string;
  name: string;
  hand: Card[];
  hasOpened: boolean;
  openedTurn?: number;
  score: number;
};

export type RoundResult = {
  winnerId: string | null;
  reason?: 'stalemate';
  /** Classic rummy: the winner went out in one turn, doubling everyone else's penalty. */
  rummyOut?: boolean;
  entries: {
    playerId: string;
    penalty: number;
    playableDiscardPenalty: number;
    /** Points taken off this deal for an exact cut (contract rummy option). */
    cutBonus?: number;
    totalBefore: number;
    totalAfter: number;
    cards: Card[];
  }[];
};

export type GamePenalty = {
  playerId: string;
  points: number;
  reason: 'playable-discard';
  turnCount: number;
};

export type BotDifficulty = 'easy' | 'normal' | 'hard';
export type BotSpeed = 'fast' | 'normal' | 'relaxed';
export type RoundIntroMode = 'short' | 'detailed' | 'off';
export type GameVariant = 'amerikano' | 'rummy' | 'contract';
/** Online Amerikano tables come in the full 12 deals or a short 6. */
export type TableLength = 'full' | 'short';
export type RummyOpeningPoints = 0 | 30 | 40 | 51;

export type GameRules = {
  variant: GameVariant;
  contractSequence: number[];
  /** Classic rummy only: number of deals and the points the first opening needs. */
  rummyRounds: number;
  openingMinPoints: RummyOpeningPoints;
  /** Contract rummy only: Liverpool's 50-point bonus for an exact cut. */
  cutBonus: boolean;
  claimsEnabled: boolean;
  claimTimeoutMs: number;
  playableDiscardPenalty: boolean;
  /** Number of opening deals in which the first meld cannot contain a Joker (2 on short online tables). */
  jokerOpeningRestrictionRounds: 0 | 2 | 4 | 5;
  /** Legacy compatibility flag; normalized from jokerOpeningRestrictionRounds. */
  jokerOpeningRestriction: boolean;
  botDifficulty: BotDifficulty;
  botSpeed: BotSpeed;
  undoEnabled: boolean;
  roundIntro: RoundIntroMode;
};

export type GameState = {
  roundIndex: number;
  players: Player[];
  currentPlayerIndex: number;
  startingPlayerIndex: number;
  stock: Card[];
  /** Number of times the discard pile has been recycled in this round. */
  stockRecycleCount?: number;
  discard: Card[];
  lastDiscarderId?: string;
  melds: Meld[];
  phase: 'draw' | 'claim' | 'play' | 'round-over' | 'game-over';
  roundWinnerId: string | null;
  roundResult?: RoundResult;
  roundPenalties?: Record<string, number>;
  /** Points each player took in every finished round, indexed by roundIndex. */
  scoreHistory?: Record<string, number>[];
  lastPenalty?: GamePenalty;
  turnCount: number;
  turnDeadline?: number;
  missedTurns?: Record<string, number>;
  botControlledPlayerIds?: string[];
  discardFaceDown?: boolean;
  claim?: { playerIds: string[]; deadline: number };
  /** Set when the cutter cut exactly the cards needed for this deal. */
  cutBonus?: { playerId: string; points: number };
  rules?: GameRules;
};

export type GameAction =
  | { type: 'draw'; source: 'stock' | 'discard' }
  | { type: 'discard'; cardId: string }
  | { type: 'open'; groups: { type: MeldType; cardIds: string[]; jokerAssignments?: Record<string, Suit> }[] }
  | { type: 'finish'; groups: { type: MeldType; cardIds: string[]; jokerAssignments?: Record<string, Suit> }[]; discardId?: string }
  | { type: 'claim'; take: boolean }
  | { type: 'layoff'; meldId: string; cardId: string }
  | { type: 'replaceJoker'; meldId: string; jokerId: string; cardId: string }
  | { type: 'next' };
