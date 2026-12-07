import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Vibration } from 'react-native';
import { getLanguage, setLanguage } from '@/i18n/language';
import { validLanguage, type Language } from '@/i18n/translate';
import { CARD_BACKS, DEFAULT_CARD_BACK, DEFAULT_FELT, FELTS, type CardBackId, type FeltId } from '@/store/catalog';
import type { GameVariant, TableLength } from '@/game/types';
import { validCardSize, type CardSize } from '@/game/hand-layout';

type Settings = {
  language: Language;
  haptics: boolean;
  criticalTimer: boolean;
  cardSize: CardSize;
  dragHints: boolean;
  showReactions: boolean;
  notifications: boolean;
  /** Share usage events (see src/analytics); on by default, off drops anything queued. */
  analytics: boolean;
  cardBack: CardBackId;
  felt: FeltId;
  /** null until the player picks a game; see selectedVariant. */
  variant: GameVariant | null;
  /** Online Amerikano: the full 12 deals or a short table of 6. */
  tableLength: TableLength;
};

/** Players abroad rarely know Amerikano, so English starts on classic rummy until a game is picked. */
export const selectedVariant = (settings: Pick<Settings, 'variant' | 'language'>): GameVariant =>
  settings.variant ?? (settings.language === 'en' ? 'rummy' : 'amerikano');

type Feedback = 'selection' | 'impact' | 'success' | 'warning' | 'error' | 'turn';
type SettingsContextValue = {
  settings: Settings;
  /** The saved settings have been read (or there were none). */
  loaded: boolean;
  updateSettings: (patch: Partial<Settings>) => void;
  feedback: (kind?: Feedback) => void;
};

const defaults: Settings = { language: getLanguage(), haptics: true, criticalTimer: true, cardSize: 'normal', dragHints: false, showReactions: true, notifications: true, analytics: true, cardBack: DEFAULT_CARD_BACK, felt: DEFAULT_FELT, variant: null, tableLength: 'full' };
const storageKey = 'amerikano:game-settings:v1';
const SettingsContext = createContext<SettingsContextValue | null>(null);

export function GameSettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState(defaults);
  const [loaded, setLoaded] = useState(false);
  const changedBeforeLoad = useRef(false);

  useEffect(() => {
    let active = true;
    void AsyncStorage.getItem(storageKey).then((raw) => {
      if (!active || !raw || changedBeforeLoad.current) return;
      try {
        const { compactCards, ...saved } = JSON.parse(raw) as Partial<Settings> & { compactCards?: unknown };
        // Settings saved before English existed have no language and stay Turkish.
        const next = { ...defaults, ...saved, language: validLanguage(saved.language),
          cardSize: validCardSize(saved.cardSize, compactCards),
          cardBack: CARD_BACKS.some(item => item.id === saved.cardBack) ? saved.cardBack! : DEFAULT_CARD_BACK,
          felt: FELTS.some(item => item.id === saved.felt) ? saved.felt! : DEFAULT_FELT,
          variant: saved.variant === 'rummy' || saved.variant === 'amerikano' || saved.variant === 'contract' ? saved.variant : null,
          tableLength: saved.tableLength === 'short' ? 'short' as const : 'full' as const };
        setLanguage(next.language);
        setSettings(next);
      } catch { /* Keep safe defaults. */ }
    }).catch(() => undefined).finally(() => { if (active) setLoaded(true); });
    return () => { active = false; };
  }, []);

  const updateSettings = useCallback((patch: Partial<Settings>) => {
    changedBeforeLoad.current = true;
    if (patch.language !== undefined) setLanguage(patch.language);
    setSettings((current) => {
      const next = { ...current, ...patch };
      void AsyncStorage.setItem(storageKey, JSON.stringify(next)).catch(() => undefined);
      return next;
    });
  }, []);

  const feedback = useCallback((kind: Feedback = 'selection') => {
    if (!settings.haptics) return;
    if (kind === 'turn') {
      // Two clear pulses so a player looking away from the screen still notices it.
      Vibration.vibrate(Platform.OS === 'android' ? [0, 220, 110, 220] : 400);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      return;
    }
    const task = kind === 'selection' ? Haptics.selectionAsync()
      : kind === 'impact' ? Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
      : Haptics.notificationAsync(kind === 'success' ? Haptics.NotificationFeedbackType.Success
        : kind === 'warning' ? Haptics.NotificationFeedbackType.Warning
          : Haptics.NotificationFeedbackType.Error);
    void task.catch(() => undefined);
  }, [settings.haptics]);

  const value = useMemo(() => ({ settings, loaded, updateSettings, feedback }), [feedback, loaded, settings, updateSettings]);
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useGameSettings() {
  const value = useContext(SettingsContext);
  if (!value) throw new Error('useGameSettings must be used inside GameSettingsProvider.');
  return value;
}
