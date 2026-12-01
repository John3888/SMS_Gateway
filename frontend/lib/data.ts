// Replace with calls to your gateway API / database.
export type App = {
  id: string; name: string; requests: number; sent: number; failed: number;
  loadRemaining: number; loadTotal: number; daysToExpiry: number;
};

export const apps: App[] = [
  { id: "a1", name: "Barangay Alerts", requests: 48210, sent: 47120, failed: 1090, loadRemaining: 61000, loadTotal: 100000, daysToExpiry: 41 },
  { id: "a2", name: "Store OTP Service", requests: 31877, sent: 31002, failed: 875, loadRemaining: 9200, loadTotal: 50000, daysToExpiry: 6 },
  { id: "a3", name: "Clinic Reminders", requests: 12430, sent: 12011, failed: 419, loadRemaining: 22500, loadTotal: 30000, daysToExpiry: 19 },
  { id: "a4", name: "Payroll Notices", requests: 5604, sent: 5130, failed: 474, loadRemaining: 1800, loadTotal: 20000, daysToExpiry: 2 },
];

export const hourly = Array.from({ length: 24 }, (_, h) => {
  const base = 900 + Math.round(700 * Math.sin((h - 6) / 3.8)) + (h % 5) * 40;
  const sent = Math.max(120, base);
  return { h, sent, failed: Math.round(sent * (0.015 + (h % 7) * 0.004)) };
});

export const recentFailures = [
  { time: "14:32", app: "Store OTP Service", to: "+63 917 ••• 4821", reason: "Number unreachable" },
  { time: "14:29", app: "Payroll Notices", to: "+63 928 ••• 1190", reason: "Carrier timeout" },
  { time: "14:21", app: "Barangay Alerts", to: "+63 905 ••• 7733", reason: "Invalid number" },
  { time: "14:07", app: "Payroll Notices", to: "+63 998 ••• 0412", reason: "Insufficient load" },
  { time: "13:58", app: "Clinic Reminders", to: "+63 936 ••• 6650", reason: "Carrier timeout" },
];

export const n = (v: number) => v.toLocaleString("en-US");
export const pct = (a: number, b: number) => (b ? ((a / b) * 100).toFixed(1) : "0.0") + "%";
