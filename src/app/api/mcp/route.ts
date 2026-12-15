import { createMcpHandler } from "@modelcontextprotocol/server";

import { connectorSince, mcpUrl, SCOPE, verifyAccessToken } from "@/lib/connector/oauth";
import { type ConnectorAccess, FULL_ACCESS } from "@/lib/connector/scopes";
import { verifyStaticToken } from "@/lib/connector/tokens";
import { TOKEN_PREFIX, verifyPersonalToken } from "@/lib/connector/personal-tokens";
import { createDossierServer } from "@/lib/connector/tools";
import { publicOrigin } from "@/lib/google/origin";
import { logServerError } from "@/lib/log";

// The Claude connector (#221): Dossier as a remote MCP server (Streamable
// HTTP) at /api/mcp, for Claude's custom connectors. Each request gets a
// server of its own, without an MCP session, for the 2025 protocol Claude
// speaks today and the 2026-07-28 one. It answers 404 while the connector is
// off in Settings, and needs an access token from Dossier's own sign-in
// (src/lib/connector/oauth.ts) or a personal token made in Settings → MCP
// connector (E38-5, personal-tokens.ts); the proxy lets it through without a
// session.

// The address links in answers point to comes along with the token's details.
// Fork: and what the token may do (scopes.ts), as `access`.
const handler = createMcpHandler(
  ({ authInfo }) => createDossierServer(typeof authInfo?.extra?.origin === "string" ? authInfo.extra.origin : "", (authInfo?.extra?.access as ConnectorAccess | undefined) ?? FULL_ACCESS),
  { onerror: (error) => logServerError("MCP connector", error) },
);

/** Who's asking: an app that signed in, a personal token (read-only or not), or, in this fork, a named access token. */
async function accessFor(token: string | undefined): Promise<{ clientId: string; access: ConnectorAccess } | null> {
  if (token?.startsWith(TOKEN_PREFIX)) {
    const personal = await verifyPersonalToken(token);
    return personal && { clientId: `personal-token:${personal.id}`, access: personal.readOnly ? { scope: "read", name: "Personal token" } : FULL_ACCESS };
  }
  // Fork: a named access token (tokens.ts) is tried before an OAuth one.
  const named = await verifyStaticToken(token);
  if (named) return { clientId: named.id, access: { scope: named.scope, name: named.name } };
  const signedIn = await verifyAccessToken(token);
  return signedIn && { clientId: signedIn.clientId, access: FULL_ACCESS };
}

/** "Sign in first", with where the app finds out how (RFC 9728). Any MCP app gets it, not only Claude (#281). */
function unauthorized(origin: string): Response {
  return Response.json(
    { error: "invalid_token", error_description: "Connect this app to Dossier first." },
    { status: 401, headers: { "www-authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/api/mcp", scope="${SCOPE}"` } },
  );
}

async function handle(request: Request): Promise<Response> {
  if (!(await connectorSince())) return new Response(null, { status: 404 });
  const origin = publicOrigin(request);
  const token = /^Bearer\s+(\S.*)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  const found = await accessFor(token);
  if (!found) return unauthorized(origin);
  try {
    return await handler.fetch(request, { authInfo: { token: token!, clientId: found.clientId, scopes: [SCOPE], extra: { origin, access: found.access } } });
  } catch (error) {
    logServerError(`MCP connector ${mcpUrl(origin)}`, error);
    return Response.json({ jsonrpc: "2.0", error: { code: -32603, message: "Dossier couldn't answer that." }, id: null }, { status: 500 });
  }
}

export const POST = handle;
export const GET = handle;
export const DELETE = handle;
