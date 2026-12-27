import type { Diet } from "@/lib/constants";
import { makeError, type ServiceError } from "./errors";

export function isDishAllowedForDiet(
  dish: { vegType: string; jainFriendly: boolean },
  diet: Diet
): boolean {
  switch (diet) {
    case "veg":
      return dish.vegType === "veg";
    case "jain":
      return dish.vegType === "veg" && dish.jainFriendly === true;
    case "eggetarian":
      return dish.vegType === "veg" || dish.vegType === "egg";
    case "nonveg":
      return true;
  }
}

export function checkDiet(
  dish: { id: string; name: string; vegType: string; jainFriendly: boolean },
  diet: Diet
): ServiceError | null {
  if (isDishAllowedForDiet(dish, diet)) return null;

  const reason =
    diet === "jain"
      ? dish.vegType !== "veg"
        ? `it is ${dish.vegType}`
        : "it is not Jain-friendly"
      : `it is ${dish.vegType}`;

  return makeError(
    "DIET_BLOCKED",
    `"${dish.name}" (${dish.id}) is not allowed for your ${diet} diet because ${reason}.`,
    `Search for a ${diet}-safe dish instead.`
  );
}
