// A complete "Sign in with your Duc in Altum account" client in one file, using
// nothing but Node 20+. It is the reference for docs/SSO.md: read it top to bottom,
// then do the same in whatever the photo album is written in.
//
//   ISSUER=https://gradebook.diaclassical.org \
//   CLIENT_ID=photo-album CLIENT_SECRET=secret_xxx \
//   REDIRECT_URI=http://localhost:4000/auth/callback \
//   node sso-client.mjs
//
// then open http://localhost:4000/ . REDIRECT_URI must be one of the addresses
// registered for the app under Gradebook → Apps.

import { createHash, createPublicKey, createVerify, randomBytes } from "node:crypto";
import http from "node:http";

const { ISSUER, CLIENT_ID, CLIENT_SECRET, REDIRECT_URI } = process.env;
const PORT = Number(new URL(REDIRECT_URI).port || 4000);

// Where everything is. Fetched once; the answers rarely change.
const discovery = await (await fetch(`${ISSUER}/.well-known/openid-configuration`)).json();

// Short-lived state for people mid-sign-in, and the app's own sessions. Use a
// real store (database, Redis) in the real app.
const pending = new Map(); // state -> { verifier, nonce }
const sessions = new Map(); // session cookie -> { sub, name, role, ... }

const b64 = (buf) => Buffer.from(buf).toString("base64url");
const cookieOf = (req, name) =>
  (req.headers.cookie ?? "").split(/;\s*/).find((c) => c.startsWith(name + "="))?.split("=")[1];

/// Checks an ID token the way every app must: signature against the school's
/// published key, then who issued it, who it is for, when, and that it answers
/// *this* sign-in.
async function verifyIdToken(idToken, expectedNonce) {
  const [h, p, s] = idToken.split(".");
  const header = JSON.parse(Buffer.from(h, "base64url"));
  const claims = JSON.parse(Buffer.from(p, "base64url"));

  const { keys } = await (await fetch(discovery.jwks_uri)).json();
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk || header.alg !== "RS256") throw new Error("unknown signing key");
  const valid = createVerify("RSA-SHA256")
    .update(`${h}.${p}`)
    .verify(createPublicKey({ key: jwk, format: "jwk" }), Buffer.from(s, "base64url"));

  if (!valid) throw new Error("bad signature");
  if (claims.iss !== discovery.issuer) throw new Error("wrong issuer");
  if (claims.aud !== CLIENT_ID) throw new Error("token is for another app");
  if (claims.exp * 1000 < Date.now()) throw new Error("token expired");
  if (claims.nonce !== expectedNonce) throw new Error("nonce mismatch");
  return claims;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const send = (status, body, headers = {}) => {
    res.writeHead(status, { "content-type": "text/html; charset=utf-8", ...headers });
    res.end(body);
  };

  // 1. Home: signed in, or a button.
  if (url.pathname === "/") {
    const me = sessions.get(cookieOf(req, "sid"));
    return send(
      200,
      me
        ? `<h1>Hello ${me.name}</h1><p>${me.role} · login ID ${me.preferred_username} · account ${me.sub}</p><a href="/auth/logout">Sign out</a>`
        : `<h1>Photo Album</h1><a href="/auth/login">Sign in with your Duc in Altum account</a>`,
    );
  }

  // 2. Send the person to the gradebook to sign in.
  if (url.pathname === "/auth/login") {
    const state = b64(randomBytes(16)); // ties the answer to this browser
    const nonce = b64(randomBytes(16)); // ties the ID token to this sign-in
    const verifier = b64(randomBytes(48)); // PKCE: proves the code is ours to spend
    pending.set(state, { verifier, nonce });

    const authorize = new URL(discovery.authorization_endpoint);
    authorize.search = new URLSearchParams({
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT_URI,
      response_type: "code",
      scope: "openid profile email", // add offline_access to also get a refresh token
      state,
      nonce,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
    }).toString();
    return send(302, "", { location: authorize.toString() });
  }

  // 3. They come back with a one-time code. Swap it for tokens, server to server.
  if (url.pathname === new URL(REDIRECT_URI).pathname) {
    const error = url.searchParams.get("error");
    if (error) return send(200, `<p>Sign-in was cancelled (${error}). <a href="/">Back</a></p>`);

    const ctx = pending.get(url.searchParams.get("state") ?? "");
    pending.delete(url.searchParams.get("state") ?? "");
    if (!ctx) return send(400, "Unknown or repeated sign-in. Start again.");

    const response = await fetch(discovery.token_endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        authorization: "Basic " + Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString("base64"),
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: url.searchParams.get("code"),
        redirect_uri: REDIRECT_URI,
        code_verifier: ctx.verifier,
      }),
    });
    const tokens = await response.json();
    if (!response.ok) return send(400, `Sign-in failed: ${tokens.error_description ?? tokens.error}`);

    let claims;
    try {
      claims = await verifyIdToken(tokens.id_token, ctx.nonce);
    } catch (problem) {
      return send(400, `Sign-in failed: ${problem.message}`);
    }

    // The app's own session. Key your records on claims.sub — it never changes,
    // unlike the login ID or the email.
    const sid = b64(randomBytes(32));
    sessions.set(sid, claims);
    return send(302, "", { location: "/", "set-cookie": `sid=${sid}; HttpOnly; SameSite=Lax; Path=/` });
  }

  if (url.pathname === "/auth/logout") {
    sessions.delete(cookieOf(req, "sid"));
    return send(302, "", { location: "/", "set-cookie": "sid=; Max-Age=0; Path=/" });
  }

  send(404, "Not found");
});

server.listen(PORT, () => console.log(`Photo album stand-in on http://localhost:${PORT}`));
