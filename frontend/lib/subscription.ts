export type Subscription = {
  startDate: string;
  durationDays: number;
  reloadDays: number;
  smsTotal: number;
  smsRemaining: number;
  warnDays: number;
  warnBelowPercent: number;
  unlimited: boolean;
  alertPhone: string;
};

export type SubscriptionAlert = {
  id: number;
  kind: string;
  scheduledAt: string;
  status: string;
  attempts: number;
  jobId: string | null;
  error: string | null;
  sentAt: string | null;
};

export type SubscriptionRecord = Subscription & {
  id: string;
  status: string;
  createdAt: string;
  alerts: SubscriptionAlert[];
};

export type SubscriptionReloadRecord = {
  id: number;
  beforeSubscriptionId: string;
  afterSubscriptionId: string;
  daysAdded: number;
  previousExpiry: string;
  newExpiry: string;
  createdAt: string;
  undoneAt: string | null;
  canUndo: boolean;
};

export type SubscriptionBundle = {
  current: SubscriptionRecord | null;
  history: SubscriptionRecord[];
  reloads: SubscriptionReloadRecord[];
};

export const defaultSubscription: Subscription = {
  startDate: "", durationDays: 30, reloadDays: 30, smsTotal: 1000, smsRemaining: 1000,
  warnDays: 7, warnBelowPercent: 20, unlimited: false, alertPhone: "",
};

export function subscriptionStatus(value: Subscription) {
  if (!value.startDate) return { expiryDate: null, daysLeft: null, remainingPercent: 0, expired: false, expiring: false, low: false };
  const expiry = new Date(`${value.startDate.slice(0, 10)}T00:00:00`);
  expiry.setDate(expiry.getDate() + value.durationDays);
  const daysLeft = Math.ceil((expiry.getTime() - new Date(new Date().toDateString()).getTime()) / 86400000);
  const remainingPercent = value.unlimited || value.smsTotal <= 0 ? 100 : (value.smsRemaining / value.smsTotal) * 100;
  return { expiryDate: expiry, daysLeft, remainingPercent, expired: daysLeft < 0, expiring: daysLeft >= 0 && daysLeft <= value.warnDays, low: !value.unlimited && value.smsTotal > 0 && remainingPercent <= value.warnBelowPercent };
}
