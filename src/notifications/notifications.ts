import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { translate, type Language } from '@/i18n/translate';
import { supabase } from '@/network/supabase';
import { EVENING_REMINDER_LEAD_MS, eveningReminderAt } from '@/game/evening';
import { comebackReminderAt, dailyGiftReminderAt, dailyGiftReminderCopy } from './reminder-times';

export type NotificationPermission = 'granted' | 'denied' | 'undetermined' | 'unavailable';

const CHANNEL_ID = 'default';
const TOKEN_KEY = 'amerikano:push-token:v1';
const DAILY_GIFT_ID = 'daily-gift';
const COMEBACK_IDS = [{ id: 'comeback-2', days: 2 }, { id: 'comeback-5', days: 5 }] as const;
const TABLE_WAITING_ID = 'table-waiting';
const EVENING_ID = 'amerikano-evening';
/** The evening whose reminder is already scheduled on this phone. */
let eveningScheduledFor = '';
/** How long after leaving a running online game the table reminder fires. */
const TABLE_WAITING_DELAY_MS = 2 * 60_000;
/** Screens a notification may open. Anything else in a payload is ignored. */
const ALLOWED_ROUTES = new Set(['/', '/friends', '/online', '/online?quick=1']);

const supported = Platform.OS === 'ios' || Platform.OS === 'android';

if (supported) {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldPlaySound: false,
      shouldSetBadge: false,
      shouldShowBanner: true,
      shouldShowList: true,
    }),
  });
}

async function ensureChannel() {
  if (Platform.OS !== 'android') return;
  // Android 13+ shows the permission prompt only after a channel exists.
  await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: 'Amerikano',
    importance: Notifications.AndroidImportance.HIGH,
    lightColor: '#E8BE70',
  });
}

function statusOf(permission: Notifications.NotificationPermissionsStatus): NotificationPermission {
  if (Platform.OS === 'ios') {
    const status = permission.ios?.status;
    if (status === Notifications.IosAuthorizationStatus.AUTHORIZED
      || status === Notifications.IosAuthorizationStatus.PROVISIONAL
      || status === Notifications.IosAuthorizationStatus.EPHEMERAL) return 'granted';
    if (status === Notifications.IosAuthorizationStatus.DENIED) return 'denied';
    return 'undetermined';
  }
  if (permission.granted) return 'granted';
  return permission.canAskAgain ? 'undetermined' : 'denied';
}

export async function notificationPermission(): Promise<NotificationPermission> {
  if (!supported) return 'unavailable';
  try {
    return statusOf(await Notifications.getPermissionsAsync());
  } catch {
    return 'unavailable';
  }
}

export async function requestNotificationPermission(): Promise<NotificationPermission> {
  if (!supported) return 'unavailable';
  try {
    await ensureChannel();
    return statusOf(await Notifications.requestPermissionsAsync());
  } catch {
    return 'unavailable';
  }
}

async function schedule(id: string, date: Date, title: string, body: string, url: string) {
  await Notifications.cancelScheduledNotificationAsync(id).catch(() => undefined);
  await Notifications.scheduleNotificationAsync({
    identifier: id,
    // The id doubles as the kind reported when the notification is opened.
    content: { title, body, data: { url, kind: id } },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date, channelId: CHANNEL_ID },
  });
}

async function cancelReminders() {
  eveningScheduledFor = '';
  await Promise.all([DAILY_GIFT_ID, TABLE_WAITING_ID, EVENING_ID, ...COMEBACK_IDS.map(item => item.id)]
    .map(id => Notifications.cancelScheduledNotificationAsync(id).catch(() => undefined)));
}

async function invokeSocial(body: Record<string, unknown>) {
  if (!supabase) return;
  const { data, error } = await supabase.functions.invoke<{ error?: string }>('social', { body });
  if (error || data?.error) throw new Error(data?.error || error?.message || 'push registration failed');
}

let registeredFor = '';

async function registerPushToken(language: Language, userId: string) {
  // Expo needs the EAS project id; Android also needs Firebase in the build.
  const projectId = Constants.expoConfig?.extra?.eas?.projectId as string | undefined;
  const { data: token } = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
  const key = `${userId}:${token}:${language}`;
  if (registeredFor === key) return;
  await invokeSocial({ type: 'push-token', token, platform: Platform.OS, language });
  registeredFor = key;
  await AsyncStorage.setItem(TOKEN_KEY, token).catch(() => undefined);
}

async function unregisterPushToken() {
  registeredFor = '';
  const token = await AsyncStorage.getItem(TOKEN_KEY).catch(() => null);
  if (!token) return;
  await invokeSocial({ type: 'push-token-remove', token });
  await AsyncStorage.removeItem(TOKEN_KEY).catch(() => undefined);
}

export type NotificationSyncInput = {
  enabled: boolean;
  language: Language;
  userId: string | null;
  dailyClaimedOn: string | null | undefined;
  dailyStreak: number;
};

/**
 * Called on launch and whenever the app returns to the foreground: pushes the
 * comeback reminders forward, re-times the daily gift reminder and keeps the
 * push token registered. Every failure is swallowed; notifications are extras.
 */
export async function syncNotifications({ enabled, language, userId, dailyClaimedOn, dailyStreak }: NotificationSyncInput) {
  if (!supported) return;
  try {
    if (!enabled) {
      await cancelReminders();
      await unregisterPushToken().catch(() => undefined);
      return;
    }
    if (await notificationPermission() !== 'granted') return;
    await ensureChannel();
    const tr = (key: string, values?: readonly (string | number)[]) => translate(language, key, values);
    const now = new Date();
    if (dailyClaimedOn !== undefined) {
      // One gift reminder a day, worded for the streak day it would pay.
      const at = dailyGiftReminderAt(now, dailyClaimedOn);
      const gift = dailyGiftReminderCopy(at, dailyClaimedOn, dailyStreak);
      const [title, body] = gift.kind === 'final'
        ? [tr('Serinin büyük ödülü hazır ✦'), tr('7. gün: +{0} coin seni bekliyor. Al ve bir masaya otur.', [gift.coins])]
        : gift.kind === 'streak'
          ? [tr('Serin bozulmasın · {0}. gün ✦', [gift.day]), tr('+{0} coin seni bekliyor. Bugün almazsan seri 1. günden başlar.', [gift.coins])]
          : [tr('Günlük hediyen hazır ✦'), tr('{0} coin seni bekliyor. Al ve bir masaya otur.', [gift.coins])];
      await schedule(DAILY_GIFT_ID, at, title, body, '/');
    }
    const [twoDays, fiveDays] = COMEBACK_IDS;
    // At 19:00 the quick tables are nearly empty. Turkish players are pointed at
    // the Amerikano Evening instead, when the others are there too.
    if (language === 'tr') await schedule(twoDays.id, new Date(eveningReminderAt(now.getTime(), twoDays.days)), 'Amerikano Akşamı başlıyor',
      '21:30’da masalar doluyor. Gel, bir el oynayalım.', '/online?quick=1');
    else await schedule(twoDays.id, comebackReminderAt(now, twoDays.days), tr('Masalar seni özledi'),
      tr('Bir el Amerikano’ya ne dersin? Rakipler hazır.'), '/online?quick=1');
    await schedule(fiveDays.id, comebackReminderAt(now, fiveDays.days), tr('Kartlar karıldı, yerin hazır'),
      tr('Bir süredir yoksun. Günlük hediyeni al ve bir el oyna.'), '/');
    if (userId) await registerPushToken(language, userId).catch(error => {
      if (__DEV__) console.warn('Push registration skipped', error);
    });
  } catch (error) {
    if (__DEV__) console.warn('Notification sync failed', error);
  }
}

/**
 * Leaving a running online game: remind the player in a couple of minutes
 * that the table goes on (a bot plays the seat) and they can take it back.
 */
export async function remindOpenTable(enabled: boolean, language: Language) {
  if (!supported || !enabled) return;
  try {
    if (await notificationPermission() !== 'granted') return;
    await ensureChannel();
    const tr = (key: string) => translate(language, key);
    await schedule(TABLE_WAITING_ID, new Date(Date.now() + TABLE_WAITING_DELAY_MS), tr('Masan seni bekliyor'),
      tr('Oyunun sürüyor; sen yokken yerine bot oynuyor. Dön ve koltuğunu geri al.'), '/online');
  } catch (error) {
    if (__DEV__) console.warn('Table reminder failed', error);
  }
}

/** Back at the table, or the game is over: the reminder is no longer true. */
export async function cancelOpenTableReminder() {
  if (!supported) return;
  await Notifications.cancelScheduledNotificationAsync(TABLE_WAITING_ID).catch(() => undefined);
}

/**
 * A pledge to the Amerikano Evening: remind the player on this phone shortly
 * before it starts. Safe to call on every status update; it schedules once per evening.
 */
export async function remindEvening(evening: { date: string; startsAt: number }, enabled: boolean) {
  if (!supported || !enabled || eveningScheduledFor === evening.date) return;
  const at = evening.startsAt - EVENING_REMINDER_LEAD_MS;
  if (at <= Date.now()) return;
  try {
    if (await notificationPermission() !== 'granted') return;
    await ensureChannel();
    await schedule(EVENING_ID, new Date(at), 'Amerikano Akşamı 5 dakika sonra',
      'Söz verdin, masalar doluyor. Gel, oyuncular seni bekliyor.', '/online?quick=1');
    eveningScheduledFor = evening.date;
  } catch (error) {
    if (__DEV__) console.warn('Evening reminder failed', error);
  }
}

/** The pledge was taken back. */
export async function cancelEveningReminder() {
  if (!supported) return;
  eveningScheduledFor = '';
  await Notifications.cancelScheduledNotificationAsync(EVENING_ID).catch(() => undefined);
}

/** Follows the server: a pledge made on another phone is reminded here too, one taken back is dropped. */
export async function syncEveningReminder(evening: { date: string; startsAt: number; youGoing: boolean }, enabled: boolean) {
  if (evening.youGoing) await remindEvening(evening, enabled);
  else if (eveningScheduledFor === evening.date) await cancelEveningReminder();
}

/** Which notification was opened: our reminder ids and the server's push kinds; older pushes carry none. */
export function kindFromNotification(response: Notifications.NotificationResponse | null | undefined) {
  const kind = response?.notification.request.content.data?.kind;
  return typeof kind === 'string' && /^[a-z0-9-]{1,40}$/.test(kind) ? kind : 'unknown';
}

/** Returns the in-app route a tapped notification asks for, if it is allowed. */
export function routeFromNotification(response: Notifications.NotificationResponse | null | undefined) {
  const url = response?.notification.request.content.data?.url;
  return typeof url === 'string' && ALLOWED_ROUTES.has(url) ? url : null;
}
