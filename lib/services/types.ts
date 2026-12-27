import type { AuthProfile } from "@/lib/auth";
import type { Allergen } from "@/lib/constants";
import type { OrderStatus, TimelineEntry } from "./orderStatus";

export interface ServiceContext {
  userId: string;
  profile: AuthProfile;
}

export interface ServiceOptions {
  now?: Date;
  enforceHours?: boolean;
}

export interface SearchInput {
  query?: string;
  cuisine?: string;
  veg_only?: boolean;
  max_price?: number;
  min_rating?: number;
  max_eta?: number;
  max_spice?: number;
  min_spice?: number;
  exclude_allergens?: string[];
  limit?: number;
}

export interface SafeRestaurantSummary {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

export interface SafeDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  eta_minutes: number;
  rating: number;
}

export interface SearchRestaurantResult extends SafeRestaurantSummary {
  eta_minutes: number;
  matching_dishes: SafeDish[];
}

export interface SearchResult {
  restaurants: SearchRestaurantResult[];
  applied_filters: {
    city: string;
    diet: string;
    blocked_allergens: Allergen[];
    cuisine: string | null;
    veg_only: boolean;
    max_price: number | null;
    min_rating: number | null;
    max_eta: number | null;
    min_spice: number | null;
    max_spice: number | null;
  };
}

export interface MenuResult {
  restaurant: SafeRestaurantSummary;
  dishes: SafeDish[];
  hidden_count: number;
  total_count: number;
}

export interface AddToCartInput {
  dish_id: string;
  qty: number;
  exclude_allergens?: string[];
  max_total?: number | null;
  max_eta?: number | null;
  replace_cart?: boolean;
}

export interface CartItemView {
  dish_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  qty: number;
  line_total: number;
}

export interface CartView {
  restaurant: SafeRestaurantSummary | null;
  items: CartItemView[];
  item_count: number;
  total: number;
  eta_minutes: number | null;
  constraints: {
    extra_allergens: string[];
    max_total: number | null;
    max_eta: number | null;
  };
  warnings: string[];
  version: number;
}

export interface OrderPreviewResult {
  confirmation_id: string;
  expires_at: string;
  restaurant: SafeRestaurantSummary;
  items: CartItemView[];
  total: number;
  address: string;
  eta_minutes: number;
  requires_high_value_confirmation: boolean;
  warnings: string[];
}

export interface PlaceOrderInput {
  confirmation_id: string;
  confirm_high_value?: boolean;
}

export interface PlacedOrderResult {
  order_id: string;
  status: "PLACED";
  restaurant_id: string;
  total: number;
  eta_minutes: number;
  address: string;
  placed_at: string;
  items: Array<{
    dish_id: string;
    name: string;
    price: number;
    qty: number;
  }>;
}

export interface TrackOrderResult {
  order_id: string;
  status: OrderStatus;
  cancelled: boolean;
  restaurant: SafeRestaurantSummary | null;
  items: Array<{
    dish_id: string;
    name: string;
    price: number;
    qty: number;
  }>;
  total: number;
  address: string;
  eta_minutes: number;
  placed_at: string;
  cancelled_at: string | null;
  timeline: TimelineEntry[];
  can_cancel: boolean;
}

export interface CancelOrderResult {
  order_id: string;
  status: "CANCELLED";
  cancelled_at: string;
}
