# Sign in with your Duc in Altum account

One login for every Duc in Altum app. The gradebook is the only place anyone types a
password; other apps — the photo album first — send people here to sign in and get
back a signed statement of who they are.

It is **OpenID Connect** (the authorization-code flow with PKCE), so anything that
speaks "OpenID Connect / OIDC" — a library in any language, Auth.js, an identity
module in your framework — can connect to it by being given one address. Nothing
here is custom.

- **Address (the "issuer"):** `https://gradebook.diaclassical.org`
- **Everything an OIDC library needs, in one document:**
  `https://gradebook.diaclassical.org/.well-known/openid-configuration`

If you are building the photo album, the short path is: [register the
app](#1-register-the-app-once-by-an-administrator) → [put four settings in the
app](#2-the-four-settings-the-app-needs) → [wire up the three
steps](#3-what-the-app-has-to-do). A complete, working example is in
[`docs/examples/sso-client.mjs`](examples/sso-client.mjs) (about 130 lines, Node only,
no libraries).

---

## How it looks to a person

1. They open the photo album and click **Sign in with your Duc in Altum account**.
2. Their browser goes to the gradebook. If they are already signed in there, they see
   one screen — "Sign in to Photo Album · Continue as Lindsay" — or nothing at all if
   the app is marked *trusted* (see below). If not, they get the ordinary gradebook
   sign-in page first.
3. They land back in the photo album, signed in. They never typed a password into it,
   and it never saw one.

So: sign in to the gradebook once, and every other school app is one click (or zero).

## How it works

```
 Photo album (browser)        Photo album (server)             Gradebook
        │                            │                             │
        │ 1. click "Sign in"         │                             │
        │───────────────────────────>│                             │
        │ 2. redirect to /authorize  │                             │
        │<───────────────────────────│                             │
        │ 3. ───────────────────────────────────────────────────> │ person signs in
        │ 4. redirect back with ?code=…&state=…  <──────────────── │ (or is already)
        │───────────────────────────>│                             │
        │                            │ 5. POST /token (code + secret + PKCE verifier)
        │                            │────────────────────────────>│
        │                            │ 6. ID token (signed), access token
        │                            │<────────────────────────────│
        │                            │ 7. check the signature, start the app's own session
        │ 8. signed in               │                             │
        │<───────────────────────────│                             │
```

The ID token is a signed statement: *"this is person X, issued by the Duc in Altum
gradebook, for the Photo Album, at this time."* The photo album checks the signature
and then runs its own session from there. After sign-in it does not need to talk to
the gradebook again unless it wants to re-check that the person is still allowed.

---

## 1. Register the app (once, by an administrator)

An app the gradebook does not know cannot ask anyone who they are.

Signed in to the gradebook as an administrator: **Apps → Add an app**.

| Field | What to enter for the photo album |
|---|---|
| Name | `Photo Album` — what people see on the sign-in screen |
| App ID | `photo-album` — what the app calls itself (the `client_id`). Cannot be changed later |
| Return addresses | Exactly where the app receives the sign-in, one per line, e.g. `https://photos.diaclassical.org/auth/callback`. For development add `http://localhost:3000/auth/callback` as well. **No wildcards; must match character for character.** People are only ever sent back to these |
| Who can use it | Tick the kinds of account that may use the app (administrators, teachers, parents, students). Tick none to allow everyone with an account |
| Sign in without the "Continue as…" screen | Tick for apps the school runs itself, so a person already signed in to the gradebook is taken straight through. Leave unticked if you want the confirmation screen |
| The app has a server that can keep a secret | Leave ticked if the photo album has a back end (it should). Untick only for a purely in-browser or phone app, which then relies on PKCE alone |

After saving, if the app has a secret, **it is shown once**. Copy it immediately into
the photo album server's configuration. It cannot be looked up again — only replaced
(**New secret** on the Apps screen; the old one stops working at once).

From the same screen an administrator can **switch an app off** (ends everyone's
sessions in it) or **sign everyone out** of it.

## 2. The four settings the app needs

Put these in the photo album's server-side configuration (environment variables or
equivalent). Never in browser code, and never in git.

| Setting | Value |
|---|---|
| Issuer / discovery | `https://gradebook.diaclassical.org` |
| Client ID | `photo-album` |
| Client secret | the secret shown at registration |
| Redirect URI | one of the return addresses registered above, e.g. `https://photos.diaclassical.org/auth/callback` |

**If you use an OIDC library**, give it the issuer (or the discovery URL) and these
settings, request the scopes `openid profile email`, and it will do everything in the
next section for you. Make sure it uses **PKCE with S256**; the gradebook requires it.

## 3. What the app has to do

Without a library there are three steps. `docs/examples/sso-client.mjs` does all of
them; here is what each means.

### Step 1 — send the person to the gradebook

Redirect their browser to `https://gradebook.diaclassical.org/authorize` with these
query parameters:

| Parameter | Value |
|---|---|
| `client_id` | `photo-album` |
| `redirect_uri` | your registered return address, exactly |
| `response_type` | `code` |
| `scope` | `openid profile email` (add `offline_access` for a refresh token — see below) |
| `state` | a fresh random string, remembered for this browser. Stops someone else's sign-in being injected into this one |
| `nonce` | a fresh random string, remembered. Comes back inside the ID token, so you can tell it answers *this* sign-in |
| `code_challenge` | base64url( SHA-256( `code_verifier` ) ), no padding |
| `code_challenge_method` | `S256` (the only method accepted) |

`code_verifier` is a random string of 43–128 characters that you generate and keep
(server-side, with the `state`). You will send it in step 2.

### Step 2 — receive the code and swap it for tokens

The person arrives back at your `redirect_uri` with `?code=…&state=…&iss=…`, or
`?error=access_denied&state=…` if they pressed Cancel.

1. Check `state` is one you issued and haven't used. Then forget it.
2. From your **server** (never the browser), `POST` to
   `https://gradebook.diaclassical.org/api/v1/oauth/token` as
   `application/x-www-form-urlencoded`:

   ```
   grant_type=authorization_code
   code=<the code>
   redirect_uri=<the same redirect_uri as step 1>
   code_verifier=<the verifier from step 1>
   ```

   and identify the app with HTTP Basic auth — username `photo-album`, password the
   client secret. (Sending `client_id` and `client_secret` in the form body also
   works. An app registered without a secret sends just `client_id`.)

3. The response (`Cache-Control: no-store`):

   ```json
   {
     "access_token": "at_…",
     "token_type": "Bearer",
     "expires_in": 3600,
     "scope": "openid profile email",
     "id_token": "eyJ…",
     "refresh_token": "rt_…"
   }
   ```

   (`refresh_token` appears only if you asked for `offline_access`.)

The code lives **60 seconds and works once**. A second attempt fails with
`invalid_grant`, as does a wrong `code_verifier` (and a wrong one still uses the code
up — start again from step 1).

### Step 3 — check the ID token, then start your own session

The `id_token` is a standard JWT, signed RS256. Before trusting it, check **all** of:

1. **Signature** — against the public key at
   `https://gradebook.diaclassical.org/.well-known/jwks.json` (pick the key whose
   `kid` matches the token header; cache the key set for a few minutes).
2. `iss` equals `https://gradebook.diaclassical.org`.
3. `aud` equals your client ID (`photo-album`).
4. `exp` is in the future.
5. `nonce` equals the one you sent in step 1.

If it passes, **the person is who the token says**. Start the photo album's own
session (a cookie) and key your records on `sub`.

That's all. Everything below is reference.

---

## What the app is told about a person

Claims in the ID token, depending on the scopes requested (the same data is returned
by the `userinfo` endpoint):

| Claim | Scope | Meaning |
|---|---|---|
| `sub` | always | The account's permanent ID (a UUID). **Key your own records on this.** It never changes, even if the person's login ID or email does |
| `name`, `given_name`, `family_name` | `profile` | Display name |
| `preferred_username` | `profile` | Their login ID in the gradebook (lower-case). Can be changed by an administrator — do not use as a key |
| `role` | `profile` | `ADMIN`, `TEACHER`, `PARENT` or `STUDENT` — use this to decide what they may do in your app |
| `email` | `email` | Contact address. Not unique (two parents may share one) and can change. `email_verified` is always `false`: an administrator typed it, the person never confirmed it |
| `iss`, `aud`, `iat`, `exp`, `nonce` | always | Standard token fields |

Apps that ask for `profile` also get one AWS-specific claim, `https://aws.amazon.com/tags`
(`{"principal_tags": {"role": ["TEACHER"]}}`). Ordinary apps ignore it. An app that trades its ID
token for AWS credentials (the photo album does) gets the role as a session tag, so an AWS policy
can allow an action only to `ADMIN`/`TEACHER` (`aws:PrincipalTag/role`).

Not shared: passwords, grades, children's names, anything else in the gradebook. An
app's tokens cannot call the gradebook's own API — they are a different kind of token
entirely.

Example ID-token payload:

```json
{
  "iss": "https://gradebook.diaclassical.org",
  "aud": "photo-album",
  "sub": "7c320ab8-1bb8-4a02-b3fe-2ae6a7ead502",
  "iat": 1794061710, "exp": 1794065310, "nonce": "…",
  "name": "Lindsay Stehno", "given_name": "Lindsay", "family_name": "Stehno",
  "preferred_username": "teacher", "role": "TEACHER",
  "email": "teacher@ducinaltum.academy", "email_verified": false
}
```

## Endpoints

| What | Address |
|---|---|
| Discovery | `GET https://gradebook.diaclassical.org/.well-known/openid-configuration` |
| Public keys | `GET https://gradebook.diaclassical.org/.well-known/jwks.json` |
| Sign-in screen | `GET https://gradebook.diaclassical.org/authorize` (browser) |
| Tokens | `POST https://gradebook.diaclassical.org/api/v1/oauth/token` |
| Who is this? | `GET https://gradebook.diaclassical.org/api/v1/oauth/userinfo` with `Authorization: Bearer <access_token>` |
| Sign out of the app | `POST https://gradebook.diaclassical.org/api/v1/oauth/revoke` with `token=<access or refresh token>` and the client credentials |

Interactive reference for the API side: `https://gradebook.diaclassical.org/docs`
(tag *single sign-on*).

Supported: `response_type=code` · `code_challenge_method=S256` · scopes `openid`,
`profile`, `email`, `offline_access` · client authentication by HTTP Basic, form
fields, or none (PKCE only) · grants `authorization_code` and `refresh_token`.

## Token lifetimes

| | Lasts |
|---|---|
| One-time code | 60 seconds, single use |
| ID token and access token | 1 hour |
| Refresh token (if `offline_access`) | 30 days, replaced on every use |

### Staying signed in, and noticing when someone is switched off

The ID token is a snapshot. Once the photo album has started its own session, it will
not hear if an administrator later deactivates the person. Choose one:

- **Short sessions.** Make the app's session an hour or so; when it ends, send the
  person through step 1 again. If they are still signed in to the gradebook and the
  app is *trusted*, it is invisible to them. If they were switched off they are
  refused. (Simplest. Recommended to start.)
- **Refresh tokens.** Request `offline_access`, and every so often `POST` to the
  token endpoint with `grant_type=refresh_token&refresh_token=…` (same client
  authentication). It returns a fresh set — **and a new refresh token; store it, the
  old one is now dead**. If the person has been switched off or the app closed to
  their role, it fails with `invalid_grant`: end their session. Presenting an *old*
  refresh token again is treated as theft and ends the whole session.
- **Check on demand.** Call `userinfo` with the access token when a sensitive action
  happens. A 401 means: sign them out.

Sessions in apps also end — for everyone concerned — when an administrator switches
the person off, when the person changes their password, when they use *sign out of all
devices* in the gradebook, or when an administrator switches the app off or presses
**Sign everyone out** on the Apps screen.

## Rules for building the app

- **Key users on `sub`**, never on the login ID or email — both can change.
- **Always verify the ID token** (all five checks above). Do not trust claims you
  have not verified.
- **Always send and check `state`**, and use `nonce`.
- **The client secret stays on the server.** A browser or phone app has no way to hide
  one — register such an app without a secret and rely on PKCE.
- **Use `role` for permissions**, e.g. only `TEACHER`/`ADMIN` may upload to a class
  album; parents may view. Restricting by role *at registration* ("Who can use it")
  is the coarse gate; the app decides the rest.
- Create the app's own user record the first time it sees a new `sub` (just-in-time),
  filled from the claims. There is no separate sign-up.

## What this does not do (yet)

- **Single sign-out.** Signing out of the photo album does not sign the person out of
  the gradebook, and signing out of the gradebook does not end their photo-album
  session (see the ways sessions end, above). Both are acceptable for now.
- **Finer-grained roles.** The app only knows the four account types — not, say,
  "teacher of Class 3" or "parent of a child in Class 3". If the photo album needs
  that, say so; it would be added as extra claims.
- **Key rotation.** One signing key is published at a time. Changing it means apps
  briefly refetch the key set.

## Troubleshooting

| What you see | Cause |
|---|---|
| Sign-in screen says "That app is not registered with the school" | `client_id` wrong, or the app is switched off on the Apps screen |
| "That app asked to send you somewhere it is not registered to go" | `redirect_uri` is not in the app's registered list. Must match exactly — scheme, host, port, path, trailing slash |
| "Your account is not set up to use Photo Album" | The person's account type is not ticked under "Who can use it" |
| 400 on `/authorize` complaining about `code_challenge` | PKCE is required: send `code_challenge` and `code_challenge_method=S256` |
| `invalid_grant` at the token endpoint | Code already used or older than 60 seconds; `redirect_uri` differs from step 1; wrong `code_verifier`; or the account was switched off. Start from step 1 |
| `invalid_client` (401) | Wrong or replaced client secret, or the app is switched off |
| ID token signature fails | You are using a cached key set after a key change — refetch `/.well-known/jwks.json` |
| Works locally, not deployed | The deployed address is not in the registered return addresses; add it on the Apps screen |
| Browser JavaScript cannot call `/token` | It should not: that call belongs on the server. (The gradebook does allow cross-origin calls to the token, userinfo and key endpoints, for apps that use PKCE alone) |

## For whoever runs the gradebook

- The ID tokens are signed with an RSA key held in the `OIDC_SIGNING_KEY` setting on
  Railway (a PEM, base64-encoded onto one line). If it is missing, sign-in to other
  apps answers 503 rather than inventing a key. In development a throwaway key is
  made at start-up.
- The issuer is the `APP_URL` setting. **Do not change it casually:** apps compare it
  to the `iss` in every token. It is currently `https://gradebook.diaclassical.org`.
- Registered apps, one-time codes and app sessions live in the `OAuthClient`,
  `OAuthCode` and `OAuthSession` tables.
- Generate a new key with:
  ```
  node -e "const {generateKeyPairSync}=require('crypto');console.log(Buffer.from(generateKeyPairSync('rsa',{modulusLength:2048}).privateKey.export({type:'pkcs8',format:'pem'})).toString('base64'))"
  ```
