import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AppIcon } from '@/components/app-icon';
import { palette as p } from '@/constants/palette';
import { EVENING_END_MINUTES, EVENING_START_MINUTES, EVENING_VISIBLE_GOING, istanbulDate } from '@/game/evening';
import { useLanguage } from '@/i18n/language';
import { setEveningGoing, useEvening } from '@/network/evening';
import { cancelEveningReminder, notificationPermission, remindEvening, requestNotificationPermission, syncEveningReminder, type NotificationPermission } from '@/notifications/notifications';
import { useGameSettings } from '@/settings/game-settings';
import { track } from '@/analytics/analytics';

/** Cards already reported as seen, per screen and evening: one event a day, not one per render. */
const seen = new Set<string>();

const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
const START = clock(EVENING_START_MINUTES);
const HOURS = `${START}–${clock(EVENING_END_MINUTES)}`;

/**
 * The Amerikano Evening: Turkish players pledge to come at a fixed hour, so
 * the few who play online meet at the same tables. Amerikano players are
 * almost all Turkish, so the card is shown only in Turkish and its copy is
 * not translated. `action` is the card's main button, if the screen has one.
 */
export function EveningCard({ screen, action }: { screen: 'home' | 'online'; action?: { label: string; onPress: () => void } }) {
  const language = useLanguage();
  const { status, receivedAt, busy, error } = useEvening();
  const { settings } = useGameSettings();
  const [permission, setPermission] = useState<NotificationPermission>('unavailable');
  const youGoing = status?.youGoing ?? false;

  useEffect(() => {
    if (!status) return;
    void syncEveningReminder(status, settings.notifications);
  }, [status, settings.notifications]);
  useEffect(() => {
    if (youGoing) void notificationPermission().then(setPermission);
  }, [youGoing]);
  const visibleFor = language === 'tr' && status ? `${screen}:${status.date}` : null;
  useEffect(() => {
    if (!visibleFor || seen.has(visibleFor)) return;
    seen.add(visibleFor);
    track('evening_card', { action: 'seen', screen });
  }, [visibleFor, screen]);

  if (language !== 'tr' || !status) return null;

  const pledge = async () => {
    track('evening_card', { action: 'pledge', screen });
    // The reminder is the point of pledging, so this is the moment to ask for notifications.
    let allowed = await notificationPermission();
    if (settings.notifications && allowed === 'undetermined') allowed = await requestNotificationPermission();
    setPermission(allowed);
    if (await setEveningGoing(true)) await remindEvening(status, settings.notifications);
  };
  const withdraw = async () => {
    track('evening_card', { action: 'withdraw', screen });
    if (await setEveningGoing(false)) await cancelEveningReminder();
  };

  const tonight = status.date === istanbulDate(receivedAt);
  const when = tonight ? 'Bu akşam' : 'Yarın akşam';
  const crowd = status.going >= EVENING_VISIBLE_GOING;
  const reminded = settings.notifications && permission === 'granted';

  const [title, text] = status.live
    ? ['Amerikano Akşamı şu an sürüyor', `${crowd ? `${status.going} kişi söz verdi. ` : ''}Oyuncular masalarda; bir Amerikano masasına otur.`]
    : youGoing
      ? [`Geliyorsun ✓ · ${when} ${START}`, reminded ? `${START}’dan 5 dakika önce hatırlatacağız.` : `Bildirimler kapalı; ${START}’u unutma.`]
      : [`Amerikano Akşamı · Her gün ${HOURS}`, crowd ? `${when} ${status.going} kişi geliyor. Sen de gel, masalar dolsun.` : 'Herkes aynı saatte gelsin, masalar dolsun. İlk katılanlardan ol.'];

  return <View style={s.card}>
    <View style={s.head}>
      <View style={[s.icon, status.live && s.iconLive]}><AppIcon name={status.live ? 'play' : 'bell'} size={18} color={p.ink} /></View>
      <View style={s.copy}>
        <Text style={s.title}>{title}</Text>
        <Text style={s.text}>{text}</Text>
      </View>
    </View>
    {!status.live && !youGoing && <Pressable accessibilityRole="button" disabled={busy} onPress={() => void pledge()}
      style={({ pressed }) => [s.button, busy && s.disabled, pressed && s.pressed]}>
      <Text style={s.buttonText}>{busy ? 'Kaydediliyor…' : `${when} varım`}</Text>
    </Pressable>}
    {status.live && action && <Pressable accessibilityRole="button" onPress={() => { track('evening_card', { action: screen === 'online' ? 'switch-game' : 'open-tables', screen }); action.onPress(); }}
      style={({ pressed }) => [s.button, pressed && s.pressed]}>
      <Text style={s.buttonText}>{action.label}</Text>
    </Pressable>}
    {!status.live && youGoing && <Pressable accessibilityRole="button" disabled={busy} onPress={() => void withdraw()} style={s.linkWrap}>
      <Text style={s.link}>{busy ? 'Kaydediliyor…' : 'Gelemeyeceğim'}</Text>
    </Pressable>}
    {!!error && <Text style={s.error}>{error}</Text>}
  </View>;
}

const s = StyleSheet.create({
  card: { borderRadius: 18, padding: 14, gap: 12, backgroundColor: '#e8be701a', borderWidth: 1, borderColor: '#e8be7055' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  icon: { width: 36, height: 36, borderRadius: 12, backgroundColor: p.gold, alignItems: 'center', justifyContent: 'center' },
  iconLive: { backgroundColor: '#7be4a5' },
  copy: { flex: 1, minWidth: 0 },
  title: { color: p.cream, fontSize: 14, fontWeight: '900' },
  text: { color: '#e5c57f', fontSize: 12, lineHeight: 17, marginTop: 3 },
  button: { minHeight: 44, borderRadius: 12, backgroundColor: p.gold, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
  buttonText: { color: p.ink, fontSize: 14, fontWeight: '900' },
  linkWrap: { alignSelf: 'center', paddingVertical: 4, paddingHorizontal: 10 },
  link: { color: p.muted, fontSize: 12, fontWeight: '800', textDecorationLine: 'underline' },
  error: { color: '#f0aaa4', fontSize: 11, textAlign: 'center' },
  disabled: { opacity: 0.5 },
  pressed: { opacity: 0.82, transform: [{ scale: 0.985 }] },
});
