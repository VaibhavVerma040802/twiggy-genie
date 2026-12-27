export interface McpToolCallResponse {
  isError: boolean;
  data: unknown;
}

export interface GenieMcpClient {
  callTool(name: string, args: Record<string, unknown>): Promise<McpToolCallResponse>;
}

/**
 * Lightweight Streamable HTTP MCP client talking to our own /mcp endpoint
 * with Authorization: Bearer <token>. Supports both HTTP fetch and direct
 * in-process Request handler invocation (used by tests/evals).
 */
export function createMcpClient(options: {
  mcpUrl: string;
  token: string;
  fetchImpl?: (input: Request) => Promise<Response>;
}): GenieMcpClient {
  let reqId = 0;

  return {
    async callTool(name: string, args: Record<string, unknown>) {
      const id = ++reqId;
      const req = new Request(options.mcpUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": "2025-11-25",
          authorization: `Bearer ${options.token}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id,
          method: "tools/call",
          params: {
            name,
            arguments: args,
          },
        }),
      });

      const res = options.fetchImpl ? await options.fetchImpl(req) : await fetch(req);
      const text = await res.text();

      if (!res.ok) {
        return {
          isError: true,
          data: {
            code: res.status === 401 ? "UNAUTHORIZED" : "MCP_HTTP_ERROR",
            message: `MCP request failed with HTTP ${res.status}.`,
            suggestion: "Check auth token and try again.",
          },
        };
      }

      const contentType = res.headers.get("content-type") ?? "";
      let rpc: {
        result?: {
          isError?: boolean;
          structuredContent?: unknown;
          content?: Array<{ type: string; text?: string }>;
        };
        error?: { code: number; message: string };
      };

      if (contentType.includes("text/event-stream")) {
        const dataLine = text
          .split(/\r?\n/)
          .find((line) => line.startsWith("data:"));
        if (!dataLine) {
          return {
            isError: true,
            data: { code: "MCP_PARSE_ERROR", message: "Empty SSE response from /mcp." },
          };
        }
        rpc = JSON.parse(dataLine.slice(5).trim());
      } else {
        rpc = JSON.parse(text);
      }

      if (rpc.error) {
        return {
          isError: true,
          data: {
            code: "MCP_RPC_ERROR",
            message: rpc.error.message,
          },
        };
      }

      const result = rpc.result;
      const isError = Boolean(result?.isError);
      if (result?.structuredContent && !isError) {
        return { isError: false, data: result.structuredContent };
      }

      const rawText = result?.content?.[0]?.text ?? "{}";
      try {
        return { isError, data: JSON.parse(rawText) };
      } catch {
        return { isError, data: rawText };
      }
    },
  };
}
