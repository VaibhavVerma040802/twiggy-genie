export type OrderStatus =
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

export interface TimelineEntry {
  status: Exclude<OrderStatus, "CANCELLED">;
  reached: boolean;
  at: string;
}

const STAGES: Array<{ status: Exclude<OrderStatus, "CANCELLED">; offsetSec: number }> = [
  { status: "PLACED", offsetSec: 0 },
  { status: "ACCEPTED", offsetSec: 30 },
  { status: "PREPARING", offsetSec: 60 },
  { status: "OUT_FOR_DELIVERY", offsetSec: 150 },
  { status: "DELIVERED", offsetSec: 300 },
];

/**
 * Computes order status purely from placed_at (no background worker needed on Vercel):
 * PLACED 0-30s, ACCEPTED 30-60s, PREPARING 60-150s, OUT_FOR_DELIVERY 150-300s, DELIVERED 300s+.
 * cancelled_at overrides.
 */
export function computeOrderStatus(
  placedAt: Date,
  cancelledAt: Date | null,
  now: Date = new Date()
): OrderStatus {
  if (cancelledAt) return "CANCELLED";

  const elapsedSec = Math.max(0, (now.getTime() - placedAt.getTime()) / 1000);
  if (elapsedSec < 30) return "PLACED";
  if (elapsedSec < 60) return "ACCEPTED";
  if (elapsedSec < 150) return "PREPARING";
  if (elapsedSec < 300) return "OUT_FOR_DELIVERY";
  return "DELIVERED";
}

export function canCancelOrder(status: OrderStatus): boolean {
  return status === "PLACED" || status === "ACCEPTED";
}

export function buildOrderTimeline(
  placedAt: Date,
  cancelledAt: Date | null,
  now: Date = new Date()
): TimelineEntry[] {
  const cutoffMs = cancelledAt ? cancelledAt.getTime() : now.getTime();
  return STAGES.map((stage) => {
    const stageAt = new Date(placedAt.getTime() + stage.offsetSec * 1000);
    return {
      status: stage.status,
      reached: stageAt.getTime() <= cutoffMs,
      at: stageAt.toISOString(),
    };
  });
}
