export interface DashboardApplication {
  application: string;
  requests: number;
  sent: number;
  failed: number;
  pending: number;
}

export interface DashboardDay {
  at: string;
  sent: number;
  failed: number;
}

export interface DashboardHour {
  at: string;
  sent: number;
  failed: number;
}

export interface DashboardSummary {
  generatedAt: string;
  writeFailed: boolean;
  applications: DashboardApplication[];
  applications7d: DashboardApplication[];
  hours: DashboardHour[];
  days: DashboardDay[];
}
