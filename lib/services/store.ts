import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  cartItems,
  carts,
  confirmations,
  dishes,
  orderItems,
  orders,
  restaurants,
} from "@/lib/db/schema";

/** Full restaurant row (only used in test fixtures; queries never expose description). */
export interface RestaurantRecord {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  openHours: string;
  isOpen: boolean;
  priceBand: number;
}

/** Safe restaurant projection without `description`. */
export type SafeRestaurantRecord = Omit<RestaurantRecord, "description">;

export interface DishRecord {
  id: string;
  restaurantId: string;
  name: string;
  vegType: string;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  price: number;
  prepMinutes: number;
  rating: number;
}

export interface CartRecord {
  id: string;
  userId: string;
  restaurantId: string | null;
  extraAllergens: string[];
  maxTotal: number | null;
  maxEta: number | null;
  version: number;
}

export interface CartItemRecord {
  dishId: string;
  qty: number;
}

export interface ConfirmationRecord {
  id: string;
  userId: string;
  cartHash: string;
  total: number;
  expiresAt: Date;
  usedAt: Date | null;
  createdAt: Date;
}

export interface OrderRecord {
  id: string;
  userId: string;
  restaurantId: string;
  total: number;
  address: string;
  placedAt: Date;
  cancelledAt: Date | null;
  etaMinutes: number;
  confirmationId: string;
}

export interface OrderItemRecord {
  id: string;
  orderId: string;
  dishId: string;
  name: string;
  price: number;
  qty: number;
}

export interface ConsumeConfirmationParams {
  confirmationId: string;
  userId: string;
  cartHash: string;
  restaurantId: string;
  total: number;
  address: string;
  etaMinutes: number;
  now: Date;
  items: Array<{
    dishId: string;
    name: string;
    price: number;
    qty: number;
  }>;
}

export interface CommerceStore {
  listRestaurantsInCity(city: string): Promise<SafeRestaurantRecord[]>;
  getRestaurantById(restaurantId: string): Promise<SafeRestaurantRecord | null>;
  listDishesByRestaurantIds(restaurantIds: string[]): Promise<DishRecord[]>;
  getDishById(dishId: string): Promise<DishRecord | null>;
  getDishesByIds(dishIds: string[]): Promise<DishRecord[]>;
  getOrCreateCart(userId: string): Promise<CartRecord>;
  getCartItems(cartId: string): Promise<CartItemRecord[]>;
  saveCartState(cart: CartRecord, items: CartItemRecord[]): Promise<CartRecord>;
  clearCartAfterOrder(userId: string, cartId: string): Promise<void>;
  createConfirmation(
    record: Omit<ConfirmationRecord, "usedAt" | "createdAt">
  ): Promise<ConfirmationRecord>;
  getConfirmationById(id: string): Promise<ConfirmationRecord | null>;
  consumeConfirmationAndCreateOrder(
    params: ConsumeConfirmationParams
  ): Promise<OrderRecord | null>;
  getOrderForUser(orderId: string, userId: string): Promise<OrderRecord | null>;
  getOrderItems(orderId: string): Promise<OrderItemRecord[]>;
  markOrderCancelled(
    orderId: string,
    userId: string,
    cancelledAt: Date
  ): Promise<OrderRecord | null>;
}

const safeRestaurantColumns = {
  id: restaurants.id,
  name: restaurants.name,
  city: restaurants.city,
  cuisine: restaurants.cuisine,
  // description is intentionally excluded from every SQL projection.
  lat: restaurants.lat,
  lng: restaurants.lng,
  rating: restaurants.rating,
  openHours: restaurants.openHours,
  isOpen: restaurants.isOpen,
  priceBand: restaurants.priceBand,
};

export const drizzleStore: CommerceStore = {
  async listRestaurantsInCity(city: string) {
    const db = getDb();
    return db
      .select(safeRestaurantColumns)
      .from(restaurants)
      .where(eq(restaurants.city, city));
  },

  async getRestaurantById(restaurantId: string) {
    const db = getDb();
    const rows = await db
      .select(safeRestaurantColumns)
      .from(restaurants)
      .where(eq(restaurants.id, restaurantId))
      .limit(1);
    return rows[0] ?? null;
  },

  async listDishesByRestaurantIds(restaurantIds: string[]) {
    if (restaurantIds.length === 0) return [];
    const db = getDb();
    return db
      .select()
      .from(dishes)
      .where(inArray(dishes.restaurantId, restaurantIds));
  },

  async getDishById(dishId: string) {
    const db = getDb();
    const rows = await db
      .select()
      .from(dishes)
      .where(eq(dishes.id, dishId))
      .limit(1);
    return rows[0] ?? null;
  },

  async getDishesByIds(dishIds: string[]) {
    if (dishIds.length === 0) return [];
    const db = getDb();
    return db.select().from(dishes).where(inArray(dishes.id, dishIds));
  },

  async getOrCreateCart(userId: string) {
    const db = getDb();
    const existing = await db
      .select()
      .from(carts)
      .where(eq(carts.userId, userId))
      .limit(1);
    if (existing[0]) return existing[0];

    await db.insert(carts).values({ userId }).onConflictDoNothing();
    const [created] = await db
      .select()
      .from(carts)
      .where(eq(carts.userId, userId))
      .limit(1);
    return created;
  },

  async getCartItems(cartId: string) {
    const db = getDb();
    return db
      .select({ dishId: cartItems.dishId, qty: cartItems.qty })
      .from(cartItems)
      .where(eq(cartItems.cartId, cartId));
  },

  async saveCartState(cart: CartRecord, items: CartItemRecord[]) {
    const db = getDb();
    const [updated] = await db
      .update(carts)
      .set({
        restaurantId: cart.restaurantId,
        extraAllergens: cart.extraAllergens,
        maxTotal: cart.maxTotal,
        maxEta: cart.maxEta,
        version: sql`${carts.version} + 1`,
      })
      .where(eq(carts.id, cart.id))
      .returning();

    await db.delete(cartItems).where(eq(cartItems.cartId, cart.id));
    const positive = items.filter((item) => item.qty > 0);
    if (positive.length > 0) {
      await db.insert(cartItems).values(
        positive.map((item) => ({
          cartId: cart.id,
          dishId: item.dishId,
          qty: item.qty,
        }))
      );
    }
    return updated;
  },

  async clearCartAfterOrder(userId: string, cartId: string) {
    const db = getDb();
    await db.delete(cartItems).where(eq(cartItems.cartId, cartId));
    await db
      .update(carts)
      .set({
        restaurantId: null,
        extraAllergens: [],
        maxTotal: null,
        maxEta: null,
        version: sql`${carts.version} + 1`,
      })
      .where(eq(carts.userId, userId));
  },

  async createConfirmation(record) {
    const db = getDb();
    const [created] = await db
      .insert(confirmations)
      .values({
        id: record.id,
        userId: record.userId,
        cartHash: record.cartHash,
        total: record.total,
        expiresAt: record.expiresAt,
      })
      .returning();
    return created;
  },

  async getConfirmationById(id: string) {
    const db = getDb();
    const rows = await db
      .select()
      .from(confirmations)
      .where(eq(confirmations.id, id))
      .limit(1);
    return rows[0] ?? null;
  },

  /**
   * Atomically marks the confirmation used and inserts the order in ONE Postgres
   * CTE statement (works cleanly over neon-http without requiring WebSockets).
   * Guarantees single-use even under concurrent replay attempts.
   */
  async consumeConfirmationAndCreateOrder(params) {
    const db = getDb();
    const result = await db.execute(sql`
      WITH used AS (
        UPDATE confirmations
        SET used_at = ${params.now.toISOString()}::timestamptz
        WHERE id = ${params.confirmationId}
          AND user_id = ${params.userId}::uuid
          AND used_at IS NULL
          AND expires_at > ${params.now.toISOString()}::timestamptz
          AND cart_hash = ${params.cartHash}
        RETURNING id
      ),
      new_order AS (
        INSERT INTO orders (
          user_id,
          restaurant_id,
          total,
          address,
          placed_at,
          eta_minutes,
          confirmation_id
        )
        SELECT
          ${params.userId}::uuid,
          ${params.restaurantId},
          ${params.total},
          ${params.address},
          ${params.now.toISOString()}::timestamptz,
          ${params.etaMinutes},
          used.id
        FROM used
        RETURNING
          id,
          user_id,
          restaurant_id,
          total,
          address,
          placed_at,
          cancelled_at,
          eta_minutes,
          confirmation_id
      )
      SELECT * FROM new_order
    `);

    const row = result.rows[0] as
      | {
          id: string;
          user_id: string;
          restaurant_id: string;
          total: number;
          address: string;
          placed_at: string | Date;
          cancelled_at: string | Date | null;
          eta_minutes: number;
          confirmation_id: string;
        }
      | undefined;

    if (!row) return null;

    if (params.items.length > 0) {
      await db.insert(orderItems).values(
        params.items.map((item) => ({
          orderId: row.id,
          dishId: item.dishId,
          name: item.name,
          price: item.price,
          qty: item.qty,
        }))
      );
    }

    return {
      id: row.id,
      userId: row.user_id,
      restaurantId: row.restaurant_id,
      total: Number(row.total),
      address: row.address,
      placedAt: new Date(row.placed_at),
      cancelledAt: row.cancelled_at ? new Date(row.cancelled_at) : null,
      etaMinutes: Number(row.eta_minutes),
      confirmationId: row.confirmation_id,
    };
  },

  async getOrderForUser(orderId: string, userId: string) {
    const db = getDb();
    const rows = await db
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.userId, userId)))
      .limit(1);
    return rows[0] ?? null;
  },

  async getOrderItems(orderId: string) {
    const db = getDb();
    return db
      .select()
      .from(orderItems)
      .where(eq(orderItems.orderId, orderId));
  },

  async markOrderCancelled(orderId: string, userId: string, cancelledAt: Date) {
    const db = getDb();
    const rows = await db
      .update(orders)
      .set({ cancelledAt })
      .where(
        and(
          eq(orders.id, orderId),
          eq(orders.userId, userId),
          isNull(orders.cancelledAt)
        )
      )
      .returning();
    return rows[0] ?? null;
  },
};
