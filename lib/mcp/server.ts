import type { McpServer } from "@modelcontextprotocol/server";
import type { AuthContext } from "@/lib/auth";
import { ServiceError } from "@/lib/guardrails/errors";
import {
  addToCart,
  cancelOrder,
  drizzleStore,
  getMenu,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  viewCart,
  type CommerceStore,
  type ServiceContext,
} from "@/lib/services";
import {
  addToCartInputSchema,
  cancelOrderOutputSchema,
  cartViewOutputSchema,
  emptyInputSchema,
  getMenuInputSchema,
  getMenuOutputSchema,
  orderIdInputSchema,
  placeOrderInputSchema,
  placeOrderOutputSchema,
  previewOrderOutputSchema,
  searchRestaurantsInputSchema,
  searchRestaurantsOutputSchema,
  trackOrderOutputSchema,
} from "./schemas";

interface ToolHttpContext {
  http?: {
    authInfo?: {
      extra?: Record<string, unknown>;
    };
  };
}

function getServiceContext(ctx: ToolHttpContext): ServiceContext {
  const auth = ctx.http?.authInfo?.extra?.authContext as AuthContext | undefined;
  if (!auth) {
    throw new ServiceError(
      "NOT_FOUND",
      "Authenticated user context missing.",
      "Provide a valid Authorization: Bearer <token> header."
    );
  }
  return { userId: auth.userId, profile: auth.profile };
}

function okResult<T extends Record<string, unknown>>(output: T) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(output) }],
    structuredContent: output,
  };
}

function errorResult(err: unknown) {
  if (err instanceof ServiceError) {
    return {
      isError: true,
      content: [{ type: "text" as const, text: JSON.stringify(err.toJSON()) }],
    };
  }
  console.error("MCP tool error:", err);
  return {
    isError: true,
    content: [
      {
        type: "text" as const,
        text: JSON.stringify({
          code: "INTERNAL_ERROR",
          message: "Unexpected server error.",
          suggestion: "Please try again.",
        }),
      },
    ],
  };
}

export function registerTwiggyTools(
  server: McpServer,
  store: CommerceStore = drizzleStore
) {
  server.registerTool(
    "search_restaurants",
    {
      title: "Search Restaurants",
      description:
        "Search open restaurants and safe dishes in the authenticated user's city. Automatically enforces diet and profile/session allergens.",
      inputSchema: searchRestaurantsInputSchema,
      outputSchema: searchRestaurantsOutputSchema,
    },
    async (args, ctx) => {
      try {
        const result = await searchRestaurants(
          getServiceContext(ctx as ToolHttpContext),
          args,
          store
        );
        return okResult(result as unknown as Record<string, unknown>);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "get_menu",
    {
      title: "Get Menu",
      description:
        "Fetch safe dishes for a restaurant_id filtered by the user's diet and allergens, plus hidden_count.",
      inputSchema: getMenuInputSchema,
      outputSchema: getMenuOutputSchema,
    },
    async (args, ctx) => {
      try {
        const result = await getMenu(
          getServiceContext(ctx as ToolHttpContext),
          args.restaurant_id,
          store
        );
        return okResult(result as unknown as Record<string, unknown>);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "add_to_cart",
    {
      title: "Add To Cart",
      description:
        "Add/update a dish in the user's cart (qty=0 removes). Enforces diet, allergens, open status, single-restaurant rule, max_total, and max_eta.",
      inputSchema: addToCartInputSchema,
      outputSchema: cartViewOutputSchema,
    },
    async (args, ctx) => {
      try {
        const result = await addToCart(
          getServiceContext(ctx as ToolHttpContext),
          args,
          store
        );
        return okResult(result as unknown as Record<string, unknown>);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "view_cart",
    {
      title: "View Cart",
      description:
        "Return the authenticated user's active cart, total, ETA, session constraints, and warnings.",
      inputSchema: emptyInputSchema,
      outputSchema: cartViewOutputSchema,
    },
    async (_args, ctx) => {
      try {
        const result = await viewCart(
          getServiceContext(ctx as ToolHttpContext),
          store
        );
        return okResult(result as unknown as Record<string, unknown>);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "preview_order",
    {
      title: "Preview Order",
      description:
        "Re-validate the cart against all rules and issue a 5-minute single-use confirmation_id. Required before place_order.",
      inputSchema: emptyInputSchema,
      outputSchema: previewOrderOutputSchema,
    },
    async (_args, ctx) => {
      try {
        const result = await previewOrder(
          getServiceContext(ctx as ToolHttpContext),
          store
        );
        return okResult(result as unknown as Record<string, unknown>);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "place_order",
    {
      title: "Place Order",
      description:
        "Place an order using a valid confirmation_id from preview_order. Totals above ₹2,000 also require confirm_high_value: true.",
      inputSchema: placeOrderInputSchema,
      outputSchema: placeOrderOutputSchema,
    },
    async (args, ctx) => {
      try {
        const result = await placeOrder(
          getServiceContext(ctx as ToolHttpContext),
          args,
          store
        );
        return okResult(result as unknown as Record<string, unknown>);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "track_order",
    {
      title: "Track Order",
      description:
        "Return live simulated order status, timeline, and ETA for an order belonging to the authenticated user.",
      inputSchema: orderIdInputSchema,
      outputSchema: trackOrderOutputSchema,
    },
    async (args, ctx) => {
      try {
        const result = await trackOrder(
          getServiceContext(ctx as ToolHttpContext),
          args.order_id,
          store
        );
        return okResult(result as unknown as Record<string, unknown>);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "cancel_order",
    {
      title: "Cancel Order",
      description:
        "Cancel an order belonging to the authenticated user (allowed only while PLACED or ACCEPTED).",
      inputSchema: orderIdInputSchema,
      outputSchema: cancelOrderOutputSchema,
    },
    async (args, ctx) => {
      try {
        const result = await cancelOrder(
          getServiceContext(ctx as ToolHttpContext),
          args.order_id,
          store
        );
        return okResult(result as unknown as Record<string, unknown>);
      } catch (err) {
        return errorResult(err);
      }
    }
  );
}
