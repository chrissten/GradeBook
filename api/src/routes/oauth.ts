import { z } from "zod";
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type { OAuthClient, User } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { errorSchema } from "../lib/http.js";
import { badRequest, forbidden } from "../lib/errors.js";
import {
  ACCESS_TOKEN_SECONDS,
  CODE_SECONDS,
  REFRESH_TOKEN_DAYS,
  SUPPORTED_SCOPES,
  hashToken,
  issuer,
  makeIdToken,
  newToken,
  parseScope,
  pkceMatches,
  roleAllowed,
  safeEqual,
  claimsFor,
  signingKey,
} from "../lib/oidc.js";

/* "Sign in with your Duc in Altum account" for the school's other apps.

   This is OpenID Connect's authorization-code flow with PKCE, which is what
   every login library speaks. The gradebook is the one place anyone types a
   password; an app sends the person here, gets back a one-time code, and swaps it
   for a signed ID token naming them.

   The browser half (the "Continue as…" screen) lives in the web app at /authorize
   and talks to the two authenticated endpoints below. The app's own server talks to
   /token and /userinfo, which take no gradebook login at all. */

const authorizeParams = z.object({
  client_id: z.string().min(1),
  redirect_uri: z.string().min(1),
  response_type: z.literal("code"),
  scope: z.string().optional(),
  state: z.string().max(2000).optional(),
  nonce: z.string().max(500).optional(),
  code_challenge: z.string().min(43).max(128),
  code_challenge_method: z.literal("S256"),
});
type AuthorizeParams = z.infer<typeof authorizeParams>;

/// Errors on the token endpoints use OAuth's own shape, which libraries parse.
function oauthError(reply: FastifyReply, status: number, error: string, description: string) {
  return reply
    .code(status)
    .header("cache-control", "no-store")
    .header("pragma", "no-cache")
    .send({ error, error_description: description });
}

function redirectWith(base: string, params: Record<string, string | undefined>) {
  const url = new URL(base);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) url.searchParams.set(key, value);
  }
  return url.toString();
}

/// The app and the person, checked against each other. These failures are shown on
/// the sign-in screen rather than redirected: an address we have not verified is
/// not somewhere to send a person.
async function resolveRequest(params: AuthorizeParams, userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || !user.isActive) throw forbidden("This account is switched off");

  const client = await prisma.oAuthClient.findUnique({ where: { clientId: params.client_id } });
  if (!client || !client.isActive) {
    throw badRequest("That app is not registered with the school, so it cannot sign you in.");
  }
  if (!client.redirectUris.includes(params.redirect_uri)) {
    throw badRequest("That app asked to send you somewhere it is not registered to go.");
  }
  if (client.schoolId !== user.schoolId || !roleAllowed(client, user.role)) {
    throw forbidden(
      `Your account is not set up to use ${client.name}. Ask an administrator if you should have access.`,
    );
  }
  return { client, user };
}

function parseBasic(header: string | undefined) {
  if (!header?.startsWith("Basic ")) return null;
  const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
  const split = decoded.indexOf(":");
  if (split < 0) return null;
  try {
    return {
      id: decodeURIComponent(decoded.slice(0, split)),
      secret: decodeURIComponent(decoded.slice(split + 1)),
    };
  } catch {
    return null;
  }
}

type FormBody = Record<string, string | undefined>;

/// Who is calling the token endpoint: an app with a secret proves it, an app
/// without one (a browser or phone app) is identified by its id alone and leans on
/// PKCE.
async function authenticateClient(
  request: FastifyRequest,
  reply: FastifyReply,
  body: FormBody,
): Promise<OAuthClient | null> {
  const basic = parseBasic(request.headers.authorization);
  const clientId = basic?.id ?? body.client_id;
  const secret = basic?.secret ?? body.client_secret;

  const client = clientId
    ? await prisma.oAuthClient.findUnique({ where: { clientId } })
    : null;
  if (!client || !client.isActive) {
    oauthError(reply, 401, "invalid_client", "Unknown app");
    return null;
  }
  if (client.secretHash && !(secret && safeEqual(hashToken(secret), client.secretHash))) {
    oauthError(reply, 401, "invalid_client", "Wrong client secret");
    return null;
  }
  return client;
}

/// The sign-in screen's two endpoints, and the two the app's server uses.
export const oauthRoutes: FastifyPluginAsyncZod = async (app) => {
  // Token requests arrive as an HTML form body, per the standard.
  app.addContentTypeParser(
    "application/x-www-form-urlencoded",
    { parseAs: "string" },
    (_request, body, done) => {
      done(null, Object.fromEntries(new URLSearchParams(body as string)));
    },
  );

  /* ── The browser half ──────────────────────────────────────────────────── */

  app.get(
    "/oauth/authorize",
    {
      onRequest: [app.authenticate],
      schema: {
        tags: ["single sign-on"],
        summary: "Check an app's sign-in request for the person signed in here",
        description:
          "Used by the /authorize screen. Says which app is asking and who would be signed in, or why it cannot be done.",
        security: [{ bearerAuth: [] }],
        querystring: authorizeParams,
        response: {
          200: z.object({
            app: z.object({ name: z.string(), trusted: z.boolean() }),
            user: z.object({ name: z.string(), username: z.string(), role: z.string() }),
          }),
          400: errorSchema,
          403: errorSchema,
        },
      },
    },
    async (request) => {
      const { client, user } = await resolveRequest(request.query, request.caller.id);
      return {
        app: { name: client.name, trusted: client.trusted },
        user: {
          name: `${user.firstName} ${user.lastName}`,
          username: user.username,
          role: user.role,
        },
      };
    },
  );

  app.post(
    "/oauth/authorize",
    {
      onRequest: [app.authenticate],
      schema: {
        tags: ["single sign-on"],
        summary: "Approve (or refuse) an app's sign-in request",
        description:
          "Returns the address to send the browser to: the app's redirect URI with a one-time code, or with error=access_denied.",
        security: [{ bearerAuth: [] }],
        body: authorizeParams.extend({ approve: z.boolean() }),
        response: { 200: z.object({ redirectTo: z.string() }), 400: errorSchema, 403: errorSchema },
      },
    },
    async (request) => {
      const { approve, ...params } = request.body;
      const { client, user } = await resolveRequest(params, request.caller.id);

      if (!approve) {
        return {
          redirectTo: redirectWith(params.redirect_uri, {
            error: "access_denied",
            state: params.state,
            iss: issuer,
          }),
        };
      }

      const code = newToken("code");
      await prisma.oAuthCode.create({
        data: {
          codeHash: hashToken(code),
          clientId: client.id,
          userId: user.id,
          redirectUri: params.redirect_uri,
          codeChallenge: params.code_challenge,
          nonce: params.nonce,
          scope: parseScope(params.scope).join(" "),
          expiresAt: new Date(Date.now() + CODE_SECONDS * 1000),
        },
      });
      // Spent and lapsed codes have no use; sweep them as a side effect.
      void prisma.oAuthCode
        .deleteMany({ where: { expiresAt: { lt: new Date(Date.now() - 3_600_000) } } })
        .catch(() => {});

      return {
        redirectTo: redirectWith(params.redirect_uri, { code, state: params.state, iss: issuer }),
      };
    },
  );

  /* ── The app's own server ──────────────────────────────────────────────── */

  /// Hands an app a fresh set of tokens for a person.
  async function issueTokens(opts: {
    client: OAuthClient;
    user: User;
    scope: string;
    nonce?: string | null;
    /// Present when refreshing: the session is updated in place.
    sessionId?: string;
    previousRefreshHash?: string;
  }) {
    const { client, user, scope } = opts;
    const access = newToken("at");
    const wantsRefresh = scope.split(" ").includes("offline_access");
    const refresh = wantsRefresh ? newToken("rt") : null;

    const data = {
      accessHash: hashToken(access),
      accessExpiresAt: new Date(Date.now() + ACCESS_TOKEN_SECONDS * 1000),
      refreshHash: refresh ? hashToken(refresh) : null,
      refreshExpiresAt: refresh ? new Date(Date.now() + REFRESH_TOKEN_DAYS * 86_400_000) : null,
    };

    if (opts.sessionId) {
      // Guarded on the token that was presented, so two refreshes at once cannot
      // both win.
      const moved = await prisma.oAuthSession.updateMany({
        where: { id: opts.sessionId, refreshHash: opts.previousRefreshHash, revokedAt: null },
        data: { ...data, previousRefreshHash: opts.previousRefreshHash },
      });
      if (moved.count !== 1) return null;
    } else {
      await prisma.oAuthSession.create({
        data: { ...data, clientId: client.id, userId: user.id, scope },
      });
    }

    return {
      access_token: access,
      token_type: "Bearer",
      expires_in: ACCESS_TOKEN_SECONDS,
      scope,
      id_token: makeIdToken({ user, client, scope, nonce: opts.nonce }),
      ...(refresh ? { refresh_token: refresh } : {}),
    };
  }

  /// The person may have been switched off, or the app closed to their kind of
  /// account, since the code or refresh token was issued.
  function stillAllowed(client: OAuthClient, user: User) {
    return user.isActive && user.schoolId === client.schoolId && roleAllowed(client, user.role);
  }

  app.post(
    "/oauth/token",
    {
      schema: {
        tags: ["single sign-on"],
        summary: "Swap a code (or a refresh token) for tokens",
        description:
          "Standard OAuth 2.0 token endpoint. Send application/x-www-form-urlencoded with grant_type=authorization_code (code, redirect_uri, code_verifier) or grant_type=refresh_token (refresh_token). Identify the app with HTTP Basic auth or client_id/client_secret in the body.",
      },
    },
    async (request, reply) => {
      if (!signingKey()) {
        return oauthError(reply, 503, "temporarily_unavailable", "Single sign-on is not configured");
      }
      const body = (request.body ?? {}) as FormBody;
      const client = await authenticateClient(request, reply, body);
      if (!client) return reply;

      reply.header("cache-control", "no-store").header("pragma", "no-cache");

      if (body.grant_type === "authorization_code") {
        const { code, redirect_uri, code_verifier } = body;
        if (!code || !redirect_uri || !code_verifier) {
          return oauthError(reply, 400, "invalid_request", "code, redirect_uri and code_verifier are required");
        }

        const record = await prisma.oAuthCode.findUnique({
          where: { codeHash: hashToken(code) },
          include: { user: true },
        });
        const bad = () => oauthError(reply, 400, "invalid_grant", "That code is not valid");
        if (!record || record.clientId !== client.id || record.expiresAt < new Date()) return bad();
        if (record.redirectUri !== redirect_uri) return bad();

        // Spent the moment it is looked at, whatever happens next; a replay finds
        // it used.
        const claimed = await prisma.oAuthCode.updateMany({
          where: { id: record.id, usedAt: null },
          data: { usedAt: new Date() },
        });
        if (claimed.count !== 1) return bad();

        if (!pkceMatches(code_verifier, record.codeChallenge)) return bad();
        if (!stillAllowed(client, record.user)) {
          return oauthError(reply, 400, "invalid_grant", "This account no longer has access");
        }

        return issueTokens({
          client,
          user: record.user,
          scope: record.scope,
          nonce: record.nonce,
        });
      }

      if (body.grant_type === "refresh_token") {
        const presented = body.refresh_token;
        if (!presented) return oauthError(reply, 400, "invalid_request", "refresh_token is required");
        const hash = hashToken(presented);

        const session = await prisma.oAuthSession.findFirst({
          where: { OR: [{ refreshHash: hash }, { previousRefreshHash: hash }] },
          include: { user: true },
        });
        const bad = () => oauthError(reply, 400, "invalid_grant", "That refresh token is not valid");
        if (!session || session.clientId !== client.id) return bad();

        // An old token turning up again means a copy of it was kept somewhere. End
        // the session so neither holder keeps going.
        if (session.previousRefreshHash === hash) {
          await prisma.oAuthSession.update({
            where: { id: session.id },
            data: { revokedAt: new Date() },
          });
          return bad();
        }
        if (session.revokedAt || !session.refreshExpiresAt || session.refreshExpiresAt < new Date()) {
          return bad();
        }
        if (!stillAllowed(client, session.user)) {
          return oauthError(reply, 400, "invalid_grant", "This account no longer has access");
        }

        const tokens = await issueTokens({
          client,
          user: session.user,
          scope: session.scope,
          sessionId: session.id,
          previousRefreshHash: hash,
        });
        return tokens ?? bad();
      }

      return oauthError(
        reply,
        400,
        "unsupported_grant_type",
        "grant_type must be authorization_code or refresh_token",
      );
    },
  );

  app.get(
    "/oauth/userinfo",
    {
      schema: {
        tags: ["single sign-on"],
        summary: "Who the access token belongs to",
        description:
          "Send the access token as a Bearer token. Reads the account as it is now, so a person switched off here stops being recognised within the hour at most — and at once on the next call.",
      },
    },
    async (request, reply) => {
      const token = request.headers.authorization?.match(/^Bearer (.+)$/i)?.[1];
      const invalid = () =>
        reply
          .code(401)
          .header("www-authenticate", 'Bearer error="invalid_token"')
          .send({ error: "invalid_token", error_description: "Missing, expired or revoked token" });
      if (!token) return invalid();

      const session = await prisma.oAuthSession.findUnique({
        where: { accessHash: hashToken(token) },
        include: { user: true, client: true },
      });
      if (
        !session ||
        session.revokedAt ||
        session.accessExpiresAt < new Date() ||
        !session.client.isActive ||
        !stillAllowed(session.client, session.user)
      ) {
        return invalid();
      }
      return reply.header("cache-control", "no-store").send(claimsFor(session.user, session.scope));
    },
  );

  app.post(
    "/oauth/revoke",
    {
      schema: {
        tags: ["single sign-on"],
        summary: "Sign a person out of the app: revoke an access or refresh token",
        description: "Standard token revocation (RFC 7009). Always answers 200.",
      },
    },
    async (request, reply) => {
      const body = (request.body ?? {}) as FormBody;
      const client = await authenticateClient(request, reply, body);
      if (!client) return reply;
      if (body.token) {
        const hash = hashToken(body.token);
        await prisma.oAuthSession.updateMany({
          where: {
            clientId: client.id,
            revokedAt: null,
            OR: [{ accessHash: hash }, { refreshHash: hash }],
          },
          data: { revokedAt: new Date() },
        });
      }
      return reply.code(200).send({});
    },
  );
};

/// The public description of this provider: where everything is, and the key to
/// check tokens against. Lives at the site root, where libraries look for it.
export const oidcDiscovery: FastifyPluginAsync = async (app) => {
  const unavailable = (reply: FastifyReply) =>
    reply
      .code(503)
      .send({ error: "Service Unavailable", message: "Single sign-on is not configured" });

  app.get("/.well-known/openid-configuration", { schema: { hide: true } }, async (_request, reply) => {
    if (!signingKey()) return unavailable(reply);
    const api = `${issuer}/api/v1/oauth`;
    return reply.header("cache-control", "public, max-age=300").send({
      issuer,
      authorization_endpoint: `${issuer}/authorize`,
      token_endpoint: `${api}/token`,
      userinfo_endpoint: `${api}/userinfo`,
      revocation_endpoint: `${api}/revoke`,
      jwks_uri: `${issuer}/.well-known/jwks.json`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      subject_types_supported: ["public"],
      id_token_signing_alg_values_supported: ["RS256"],
      scopes_supported: [...SUPPORTED_SCOPES],
      token_endpoint_auth_methods_supported: ["client_secret_basic", "client_secret_post", "none"],
      code_challenge_methods_supported: ["S256"],
      claims_supported: [
        "sub",
        "name",
        "given_name",
        "family_name",
        "preferred_username",
        "role",
        "email",
        "email_verified",
      ],
    });
  });

  app.get("/.well-known/jwks.json", { schema: { hide: true } }, async (_request, reply) => {
    const key = signingKey();
    if (!key) return unavailable(reply);
    return reply.header("cache-control", "public, max-age=300").send({ keys: [key.jwk] });
  });
};
