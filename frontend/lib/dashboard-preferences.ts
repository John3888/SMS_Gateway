export type DashboardPreferences = { refreshSeconds: 15 | 30 | 60; defaultRange: "24h" | "7d" };

const key = "sms-gateway-dashboard-preferences";
export const defaultDashboardPreferences: DashboardPreferences = { refreshSeconds: 15, defaultRange: "7d" };

export function readDashboardPreferences(): DashboardPreferences {
  try {
    const saved = localStorage.getItem(key);
    const parsed = saved ? JSON.parse(saved) as Partial<DashboardPreferences> : {};
    return {
      refreshSeconds: parsed.refreshSeconds === 30 || parsed.refreshSeconds === 60 ? parsed.refreshSeconds : 15,
      defaultRange: parsed.defaultRange === "24h" ? "24h" : "7d",
    };
  } catch { return defaultDashboardPreferences; }
}

export function saveDashboardPreferences(value: DashboardPreferences) {
  localStorage.setItem(key, JSON.stringify(value));
  window.dispatchEvent(new Event("dashboard-preferences-updated"));
}
