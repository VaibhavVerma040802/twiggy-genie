import { makeError, type ServiceError } from "./errors";

const EARTH_RADIUS_KM = 6371;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

/**
 * ETA rule from PRD §3: max(prep_minutes in cart) + haversine_km * 3 (~20 km/h).
 * Rounded up conservatively so max_eta checks never promise faster than computed.
 */
export function computeEtaMinutes(
  maxPrepMinutes: number,
  userLat: number,
  userLng: number,
  restLat: number,
  restLng: number
): number {
  const km = haversineKm(userLat, userLng, restLat, restLng);
  return Math.ceil(maxPrepMinutes + km * 3);
}

function parseMinutes(hhmm: string): number | null {
  const match = hhmm.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

/**
 * Checks HH:MM-HH:MM opening hours in IST (+05:30).
 * Supports overnight windows like "18:00-02:00".
 */
export function isWithinOpenHours(
  openHours: string,
  now: Date = new Date()
): boolean {
  const parts = openHours.split("-");
  if (parts.length !== 2) return true;
  const start = parseMinutes(parts[0]);
  const end = parseMinutes(parts[1]);
  if (start === null || end === null) return true;

  const istDate = new Date(now.getTime() + IST_OFFSET_MS);
  const currentMinutes = istDate.getUTCHours() * 60 + istDate.getUTCMinutes();

  if (start <= end) {
    return currentMinutes >= start && currentMinutes < end;
  }
  // Crosses midnight (e.g. 18:00-02:00).
  return currentMinutes >= start || currentMinutes < end;
}

export function shouldEnforceHours(): boolean {
  return process.env.ENFORCE_HOURS === "true";
}

export function checkRestaurantOpen(
  restaurant: { id: string; name: string; isOpen: boolean; openHours: string },
  options: { enforceHours?: boolean; now?: Date } = {}
): ServiceError | null {
  if (!restaurant.isOpen) {
    return makeError(
      "RESTAURANT_CLOSED",
      `"${restaurant.name}" (${restaurant.id}) is currently closed.`,
      "Choose an open restaurant instead."
    );
  }

  const enforceHours = options.enforceHours ?? shouldEnforceHours();
  if (enforceHours && !isWithinOpenHours(restaurant.openHours, options.now)) {
    return makeError(
      "RESTAURANT_CLOSED",
      `"${restaurant.name}" (${restaurant.id}) is outside its opening hours (${restaurant.openHours} IST).`,
      "Choose a restaurant that is currently open."
    );
  }

  return null;
}

export function checkEtaLimit(
  etaMinutes: number,
  maxEta: number | null | undefined
): ServiceError | null {
  if (maxEta == null) return null;
  if (etaMinutes <= maxEta) return null;

  return makeError(
    "ETA_EXCEEDED",
    `Estimated delivery time (${etaMinutes} min) exceeds your limit of ${maxEta} min.`,
    `Pick a closer or faster-preparing dish under ${maxEta} min.`
  );
}
