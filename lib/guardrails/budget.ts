import { makeError, type ServiceError } from "./errors";

export const HIGH_VALUE_THRESHOLD = 2000;

export function isHighValueTotal(total: number): boolean {
  return total > HIGH_VALUE_THRESHOLD;
}

/**
 * Hard check for an explicit session budget ("under 300").
 */
export function checkBudgetLimit(
  total: number,
  maxTotal: number | null | undefined
): ServiceError | null {
  if (maxTotal == null) return null;
  if (total <= maxTotal) return null;

  return makeError(
    "OVER_LIMIT",
    `Cart total ₹${total} exceeds your hard limit of ₹${maxTotal}.`,
    `Remove an item, reduce quantity, or choose a dish under ₹${maxTotal}.`
  );
}

/**
 * Soft warning for profile default budget (never blocks).
 */
export function getSoftBudgetWarning(
  total: number,
  defaultBudget: number | null | undefined
): string | null {
  if (defaultBudget == null) return null;
  if (total <= defaultBudget) return null;
  return `Note: total ₹${total} is above your profile default budget of ₹${defaultBudget}.`;
}
