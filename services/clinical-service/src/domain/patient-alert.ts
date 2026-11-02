export const ALERT_TYPES = ['ALLERGY', 'DRUG_REACTION', 'CLINICAL_RISK', 'OTHER'] as const;
export const ALERT_SEVERITIES = ['LOW', 'MODERATE', 'HIGH', 'CRITICAL', 'UNSPECIFIED'] as const;
export const ALERT_STATUSES = ['ACTIVE', 'VERIFIED', 'RESOLVED', 'ENTERED_IN_ERROR'] as const;
export type AlertType = (typeof ALERT_TYPES)[number];
export type AlertSeverity = (typeof ALERT_SEVERITIES)[number];
export type AlertStatus = (typeof ALERT_STATUSES)[number];
export interface AlertContent {
  alertType: AlertType;
  code: string | null;
  description: string;
  severity: AlertSeverity;
}
export const MAX_ACTIVE_ALERTS = 100;
export class AlertRuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AlertRuleError';
  }
}
export function isOpenAlert(status: AlertStatus): boolean {
  return status === 'ACTIVE' || status === 'VERIFIED';
}
export function alertText(value: unknown, name: string, min: number, max: number): string {
  if (
    typeof value !== 'string' ||
    value.length > max ||
    value.trim().length < min ||
    /[\u0000-\u001f\u007f]/.test(value)
  )
    throw new AlertRuleError(`${name} cần ${min}–${max} ký tự, không chứa ký tự điều khiển`);
  return value.trim();
}
export function alertContent(value: {
  alertType: unknown;
  code?: unknown;
  description: unknown;
  severity?: unknown;
}): AlertContent {
  if (!(ALERT_TYPES as readonly unknown[]).includes(value.alertType))
    throw new AlertRuleError('Loại cảnh báo không hợp lệ');
  const severity = value.severity ?? 'UNSPECIFIED';
  if (!(ALERT_SEVERITIES as readonly unknown[]).includes(severity))
    throw new AlertRuleError('Mức độ cảnh báo không hợp lệ');
  return {
    alertType: value.alertType as AlertType,
    code: value.code == null ? null : alertText(value.code, 'code', 1, 100),
    description: alertText(value.description, 'description', 1, 2000),
    severity: severity as AlertSeverity,
  };
}
