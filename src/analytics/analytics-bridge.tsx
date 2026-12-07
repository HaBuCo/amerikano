import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import { selectedVariant, useGameSettings } from '@/settings/game-settings';
import { setAnalyticsEnabled, track } from './analytics';

/** Back after this long in the background counts as a new session. */
const SESSION_GAP_MS = 30 * 60_000;

/**
 * Applies the "share usage data" setting once the saved settings are known,
 * and marks sessions: each cold start, and each return after a long break.
 */
export function AnalyticsBridge() {
  const { settings, loaded } = useGameSettings();
  // The session listener reads the current language and game without re-subscribing.
  const latest = useRef(settings);
  useEffect(() => { latest.current = settings; }, [settings]);

  useEffect(() => {
    if (loaded) setAnalyticsEnabled(settings.analytics);
  }, [loaded, settings.analytics]);

  useEffect(() => {
    if (!loaded) return;
    const start = () => track('session_start', { language: latest.current.language, variant: selectedVariant(latest.current) });
    start();
    let backgroundSince: number | null = null;
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'background') backgroundSince = Date.now();
      else if (state === 'active' && backgroundSince !== null) {
        if (Date.now() - backgroundSince >= SESSION_GAP_MS) start();
        backgroundSince = null;
      }
    });
    return () => subscription.remove();
  }, [loaded]);

  return null;
}
