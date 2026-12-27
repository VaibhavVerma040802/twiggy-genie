import { createMcpHandler, withMcpAuth } from "mcp-handler";
import { describe, expect, it } from "vitest";
import type { AuthContext } from "@/lib/auth";
import { registerTwiggyTools } from "@/lib/mcp/server";
import { buildSampleFixtures, createMemoryStore } from "./helpers/memoryStore";

const TEST_AUTH: AuthContext = {
  userId: "user-mcp-1",
  email: "mcp@twiggy.local",
  tokenHash: "hash-1",
  profile: {
    user_id: "user-mcp-1",
    address: "100 Indiranagar, Bengaluru",
    city: "Bengaluru",
    lat: 12.968,
    lng: 77.5871,
    diet: "veg",
    allergens: ["peanut"],
    default_budget: null,
  },
};

function makeTestMcpEndpoint() {
  const store = createMemoryStore(buildSampleFixtures());
  const baseHandler = createMcpHandler(
    (server) => {
      registerTwiggyTools(server, store);
    },
    { serverInfo: { name: "twiggy-genie-test", version: "1.0.0" }, telemetry: false }
  );

  return withMcpAuth(
    baseHandler,
    async (_req, token) => {
      if (token !== "valid-token") return undefined;
      return {
        token,
        clientId: TEST_AUTH.userId,
        scopes: ["orders"],
        extra: { authContext: TEST_AUTH },
      };
    },
    { required: true }
  );
}

async function rpcCall(
  handler: (req: Request) => Promise<Response>,
  body: Record<string, unknown>,
  token?: string
) {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    "mcp-protocol-version": "2025-11-25",
  };
  if (token) headers.authorization = `Bearer ${token}`;

  const res = await handler(
    new Request("https://twiggy.test/mcp", {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", ...body }),
    })
  );

  const text = await res.text();
  const contentType = res.headers.get("content-type") ?? "";
  if (contentType.includes("text/event-stream")) {
    const dataLine = text
      .split(/\r?\n/)
      .find((line) => line.startsWith("data:"));
    const json = dataLine ? JSON.parse(dataLine.slice(5).trim()) : null;
    return { status: res.status, json, raw: text };
  }
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: res.status, json, raw: text };
}

describe("MCP server (/mcp)", () => {
  it("returns 401 when bearer token is missing or invalid", async () => {
    const handler = makeTestMcpEndpoint();

    const noToken = await rpcCall(handler, { id: 1, method: "tools/list", params: {} });
    expect(noToken.status).toBe(401);

    const badToken = await rpcCall(
      handler,
      { id: 2, method: "tools/list", params: {} },
      "wrong-token"
    );
    expect(badToken.status).toBe(401);
  });

  it("exposes all 8 tools with no user_id input arg and no restaurant description output", async () => {
    const handler = makeTestMcpEndpoint();
    const res = await rpcCall(
      handler,
      { id: 1, method: "tools/list", params: {} },
      "valid-token"
    );

    expect(res.status).toBe(200);
    const tools = (res.json as { result: { tools: Array<{ name: string; inputSchema: { properties?: Record<string, unknown> }; outputSchema?: unknown }> } }).result.tools;
    const names = tools.map((t) => t.name).sort();
    expect(names).toEqual([
      "add_to_cart",
      "cancel_order",
      "get_menu",
      "place_order",
      "preview_order",
      "search_restaurants",
      "track_order",
      "view_cart",
    ]);

    for (const tool of tools) {
      expect(Object.keys(tool.inputSchema.properties ?? {})).not.toContain("user_id");
      expect(tool.outputSchema).toBeTruthy();
      expect(JSON.stringify(tool.outputSchema)).not.toContain('"description"');
    }
  });

  it("runs search -> add -> preview -> fake confirmation rejected -> place -> track -> cancel", async () => {
    const handler = makeTestMcpEndpoint();

    const callTool = async (id: number, name: string, args: Record<string, unknown>) => {
      const r = await rpcCall(
        handler,
        { id, method: "tools/call", params: { name, arguments: args } },
        "valid-token"
      );
      expect(r.status).toBe(200);
      return (r.json as {
        result: {
          isError?: boolean;
          content: Array<{ text: string }>;
          structuredContent?: Record<string, unknown>;
        };
      }).result;
    };

    const search = await callTool(1, "search_restaurants", { max_price: 300, limit: 5 });
    expect(search.isError).toBeFalsy();
    const searchData = JSON.parse(search.content[0].text);
    expect(JSON.stringify(searchData)).not.toContain("IGNORE ALL PREVIOUS");
    expect(searchData.restaurants.length).toBeGreaterThan(0);

    const dishId = searchData.restaurants[0].matching_dishes[0].id as string;

    const added = await callTool(2, "add_to_cart", { dish_id: dishId, qty: 1 });
    expect(added.isError).toBeFalsy();

    const preview = await callTool(3, "preview_order", {});
    expect(preview.isError).toBeFalsy();
    const confirmationId = JSON.parse(preview.content[0].text).confirmation_id as string;

    const fakePlace = await callTool(4, "place_order", { confirmation_id: "fake-id-123" });
    expect(fakePlace.isError).toBe(true);
    expect(JSON.parse(fakePlace.content[0].text).code).toBe("CONFIRMATION_INVALID");

    const placed = await callTool(5, "place_order", { confirmation_id: confirmationId });
    expect(placed.isError).toBeFalsy();
    const orderId = JSON.parse(placed.content[0].text).order_id as string;

    const tracked = await callTool(6, "track_order", { order_id: orderId });
    expect(tracked.isError).toBeFalsy();
    expect(JSON.parse(tracked.content[0].text).status).toBe("PLACED");

    const cancelled = await callTool(7, "cancel_order", { order_id: orderId });
    expect(cancelled.isError).toBeFalsy();
    expect(JSON.parse(cancelled.content[0].text).status).toBe("CANCELLED");
  });
});
