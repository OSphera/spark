import {
  PROFILE_PATH,
  type AccountSettings,
  type Bootstrap,
  type Directory,
  type Me,
  type NewWorkspace,
  type ProfileAnswer,
  type RoomId,
  type Sidebar,
  type UserId,
  type UserStatus,
} from "@ember/protocol";
import type { BotAnswer } from "@ember/protocol/bots";
import type { PersonalAgentAnswer } from "@ember/protocol/personal-agents";
import {
  ISSUER_MISMATCH,
  ISSUER_UNREACHABLE,
  ISSUER_UNSUPPORTED,
  CLIENT_SECRET_REFUSED,
  PASSWORD_WITH_SSO,
  SSO_CALLBACK_PATH,
  SSO_CONNECT_OUTCOMES,
  SSO_CONNECT_PATH,
  SSO_FORBIDDEN,
  SSO_LOGOUT_PATH,
  SSO_SETTINGS_PATH,
  SSO_SETUP_NEEDED,
  ssoSignInPath,
  type SsoConnectStarted,
  type SsoSaved,
  type SsoSettings,
} from "@ember/protocol/sso";
import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { toBase64url } from "../src/encoding";
import { forgetProviders } from "../src/oidc";
import { SSO_GIVE_UP_MS, type Workspace } from "../src/workspace";
import type { WorkspaceStore } from "../src/workspace-store";
import { api, apiWith, cookieOf, freshDeploy, origin, shown, withWorkspaceEnv, workspaceSql, workspaceStub, type Session } from "./support";

// Single sign-on against a fake OpenID Connect provider, which signs its tokens with keys made for the
// suite, as Zitadel, Keycloak or any other provider would.

const ada = { name: "Ada Lovelace", emailAddress: "ada@example.com", password: "analytical engine" };
const grace = { name: "Grace Hopper", emailAddress: "grace@example.com", password: "compiler" };

const ISSUER = "https://id.example.com";
const CLIENT_ID = "ember-app";
const CLIENT_SECRET = "ember-app-secret";
const AUTHORIZE = `${ISSUER}/oauth/v2/authorize`;
const TOKEN = `${ISSUER}/oauth/v2/token`;
const KEYS = `${ISSUER}/oauth/v2/keys`;
const USERINFO = `${ISSUER}/oidc/v1/userinfo`;
const BACKCHANNEL_LOGOUT = "http://schemas.openid.net/event/backchannel-logout";
/** Where sign-ins come from, unless a test says otherwise. */
const IP = "203.0.113.30";

/** Someone as the provider describes them. */
interface Person {
  sub: string;
  name?: string;
  email?: string;
  email_verified?: boolean;
  groups?: string[];
  [claim: string]: unknown;
}

const katherine: Person = { sub: "user-4242", name: "Katherine Johnson", email: "katherine@example.com", email_verified: true, groups: ["staff"] };
const dorothy: Person = { sub: "user-4243", name: "Dorothy Vaughan", email: "dorothy@example.com", email_verified: true, groups: ["visitors"] };
/** Grace's account at the provider, with the email address she has here. */
const gracesAccount: Person = { sub: "user-4250", name: "Grace B. Hopper", email: grace.emailAddress, email_verified: true, groups: ["staff"] };

/** A signing key of the provider's, with the id its tokens name it by. */
interface SigningKey {
  kid: string;
  pair: CryptoKeyPair;
}

let firstKey: SigningKey;
let nextKey: SigningKey;
/** A key nobody published, with the first key's id, as a forger's would be. */
let forgedKey: SigningKey;

const newKey = async (kid: string): Promise<SigningKey> => ({
  kid,
  pair: (await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"])) as CryptoKeyPair,
});

beforeAll(async () => {
  [firstKey, nextKey, forgedKey] = await Promise.all([newKey("key-1"), newKey("key-2"), newKey("key-1")]);
});

const encoder = new TextEncoder();
const encoded = (value: unknown) => toBase64url(encoder.encode(JSON.stringify(value)));

/** A JWT of `claims` that `key` signs, with the header `typ`. */
async function signed(key: SigningKey, claims: Record<string, unknown>, header: Record<string, unknown> = {}): Promise<string> {
  const input = `${encoded({ alg: "RS256", kid: key.kid, typ: "JWT", ...header })}.${encoded(claims)}`;
  const signature = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key.pair.privateKey, encoder.encode(input)));
  return `${input}.${toBase64url(signature)}`;
}

const now = () => Math.floor(Date.now() / 1000);
const random = () => crypto.randomUUID();
const challengeOf = async (verifier: string) => toBase64url(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(verifier))));

/** A request the fake provider was sent. */
interface SentToProvider {
  method: string;
  url: string;
  redirect: string;
  body: string;
}

/**
 * Stands in for the provider: its discovery document, as `provider.discovery` changes it, its keys,
 * `provider.keys`, and its authorization endpoint, which `provider.authorize` plays the browser's visit to,
 * signing in `provider.signingIn` with the provider's session `provider.sid`. Its token endpoint takes
 * each code once, with the app's secret, the redirect URI and the PKCE verifier it was given for, and
 * gives an ID token signed with `provider.signWith`, with `provider.idToken`'s claims over its own, and a
 * refresh token, but to a sign-in while `provider.signInWithoutRefreshToken`, which it takes once, for
 * whoever it was given to, unless they're in `provider.revoked`, or its session in `provider.ended`, each
 * grant once what
 * `provider.exchanging` or `provider.refreshing` waits for is done.
 * Its userinfo endpoint describes whoever an access token is for, as `provider.people` has them now.
 * While `provider.down`, nothing answers.
 */
function fakeProvider() {
  const provider = {
    signingIn: katherine,
    /** The provider's session that signing in comes from, or null from a provider that names none. */
    sid: "provider-session-1" as string | null,
    people: new Map<string, Person>(),
    discovery: {} as Record<string, unknown>,
    keys: [firstKey],
    signWith: firstKey,
    idToken: {} as Record<string, unknown>,
    /** An ID token the token endpoint gives instead of one it makes, as a forger's would be. */
    givenIdToken: null as string | null,
    revoked: new Set<string>(),
    /** The provider's sessions that have ended, whose refresh tokens it no longer takes, while their person's others go on. */
    ended: new Set<string>(),
    /** The provider's sessions it doesn't answer a refresh of, while it answers the rest. */
    silent: new Set<string>(),
    /** Whether signing in again from a session of the provider's has it refuse the refresh token it gave that session before. */
    replacing: false,
    /** Whether a refresh gives no ID token, as some providers' don't, leaving the userinfo endpoint's word. */
    refreshWithoutIdToken: false,
    /** Whether signing in gives no refresh token, as Google gives one only when someone first consents. */
    signInWithoutRefreshToken: false,
    /** What a refresh waits for before it's answered, as a slow provider's is, or null to answer at once. */
    refreshing: null as Promise<void> | null,
    /** What exchanging a sign-in's code waits for, as `refreshing` is for a refresh. */
    exchanging: null as Promise<void> | null,
    /** Whether the userinfo endpoint fails, while the rest of the provider answers. */
    userinfoDown: false,
    down: false,
    requests: [] as SentToProvider[],
    codes: new Map<string, { sub: string; sid: string | null; nonce: string; challenge: string; redirectUri: string }>(),
    accessTokens: new Map<string, string>(),
    refreshTokens: new Map<string, { sub: string; sid: string | null }>(),
    /** Plays the browser's visit to `location`, the authorization endpoint, signing in whoever `signingIn` is: the code it sends the browser back with. */
    authorize(location: string): string {
      const url = new URL(location);
      expect(`${url.origin}${url.pathname}`).toBe(AUTHORIZE);
      const params = url.searchParams;
      expect(params.get("client_id")).toBe(CLIENT_ID);
      expect(params.get("code_challenge_method")).toBe("S256");
      const code = `code-${random()}`;
      provider.people.set(provider.signingIn.sub, provider.signingIn);
      provider.codes.set(code, { sub: provider.signingIn.sub, sid: provider.sid, nonce: params.get("nonce")!, challenge: params.get("code_challenge")!, redirectUri: params.get("redirect_uri")! });
      return code;
    },
  };

  async function tokensFor(sub: string, sid: string | null, nonce: string | null): Promise<Response> {
    const [accessToken, refreshToken] = [`at-${random()}`, `rt-${random()}`];
    provider.accessTokens.set(accessToken, sub);
    const refreshes = nonce === null || !provider.signInWithoutRefreshToken;
    if (nonce !== null && provider.replacing) {
      for (const [token, given] of provider.refreshTokens) if (given.sid === sid) provider.refreshTokens.delete(token);
    }
    if (refreshes) provider.refreshTokens.set(refreshToken, { sub, sid });
    const person = provider.people.get(sub)!;
    const claims = { ...person, iss: ISSUER, aud: CLIENT_ID, iat: now(), exp: now() + 3600, ...(sid === null ? {} : { sid }), ...(nonce === null ? {} : { nonce }), ...provider.idToken };
    const idToken = nonce === null && provider.refreshWithoutIdToken ? undefined : (provider.givenIdToken ?? (await signed(provider.signWith, claims)));
    return Response.json({ access_token: accessToken, token_type: "Bearer", expires_in: 3600, id_token: idToken, refresh_token: refreshes ? refreshToken : undefined });
  }

  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const request = new Request(input, init);
    // Read as bytes, which workerd doesn't warn of for a form, as it does reading one as text.
    const body = new TextDecoder().decode(await request.arrayBuffer());
    provider.requests.push({ method: request.method, url: request.url, redirect: request.redirect, body });
    if (provider.down) return new Response("Bad gateway", { status: 502 });
    const url = request.url;
    if (url === `${ISSUER}/.well-known/openid-configuration`) {
      return Response.json({
        issuer: ISSUER,
        authorization_endpoint: AUTHORIZE,
        token_endpoint: TOKEN,
        jwks_uri: KEYS,
        userinfo_endpoint: USERINFO,
        response_types_supported: ["code"],
        code_challenge_methods_supported: ["S256"],
        scopes_supported: ["openid", "profile", "email", "offline_access"],
        token_endpoint_auth_methods_supported: ["client_secret_basic", "client_secret_post"],
        authorization_response_iss_parameter_supported: true,
        backchannel_logout_supported: true,
        backchannel_logout_session_supported: true,
        ...provider.discovery,
      });
    }
    if (url === KEYS) {
      const keys = await Promise.all(provider.keys.map(async ({ kid, pair }) => ({ ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid, use: "sig", alg: "RS256" })));
      return Response.json({ keys });
    }
    if (url === TOKEN && request.method === "POST") {
      const form = new URLSearchParams(body);
      // The app's secret comes as Basic credentials, or in the body to a provider that takes it only there.
      const inBody = form.get("client_id") === CLIENT_ID && form.get("client_secret") === CLIENT_SECRET && !request.headers.has("Authorization");
      if (!inBody && request.headers.get("Authorization") !== `Basic ${btoa(`${CLIENT_ID}:${CLIENT_SECRET}`)}`) return Response.json({ error: "invalid_client" }, { status: 401 });
      if (form.get("grant_type") === "authorization_code") {
        await provider.exchanging;
        const given = provider.codes.get(form.get("code") ?? "");
        provider.codes.delete(form.get("code") ?? "");
        const verified = given && given.redirectUri === form.get("redirect_uri") && given.challenge === (await challengeOf(form.get("code_verifier") ?? ""));
        return verified ? tokensFor(given.sub, given.sid, given.nonce) : Response.json({ error: "invalid_grant" }, { status: 400 });
      }
      if (form.get("grant_type") === "refresh_token") {
        await provider.refreshing;
        const given = provider.refreshTokens.get(form.get("refresh_token") ?? "");
        if (provider.silent.has(given?.sid ?? "")) return new Response("Bad gateway", { status: 502 });
        provider.refreshTokens.delete(form.get("refresh_token") ?? "");
        return given && !provider.revoked.has(given.sub) && !provider.ended.has(given.sid ?? "") ? tokensFor(given.sub, given.sid, null) : Response.json({ error: "invalid_grant" }, { status: 400 });
      }
      return Response.json({ error: "unsupported_grant_type" }, { status: 400 });
    }
    if (url === USERINFO) {
      if (provider.userinfoDown) return new Response("Bad gateway", { status: 502 });
      const sub = provider.accessTokens.get(request.headers.get("Authorization")?.replace(/^Bearer /, "") ?? "");
      return sub ? Response.json(provider.people.get(sub)) : new Response(null, { status: 401 });
    }
    return new Response("Not found", { status: 404 });
  });
  return provider;
}

let provider: ReturnType<typeof fakeProvider>;

beforeEach(async () => {
  await freshDeploy();
  forgetProviders();
  provider = fakeProvider();
});
afterEach(() => vi.restoreAllMocks());

const as = (session?: Session | null): Record<string, string> => (session ? { Cookie: session.cookie } : {});

/** A request for one of sign-in's pages, straight to the Worker, as the static assets' layer only passes them on deployed. */
const page = (path: string, init: RequestInit<IncomingRequestCfProperties> = {}) => apiWith({}, path, init);

/** Sets Ember up with Ada as its administrator, signed in. */
async function setUp(): Promise<Session> {
  const response = await api("/api/first_run", { method: "POST", body: JSON.stringify(ada) });
  expect(response.status).toBe(201);
  return { user: shown(((await response.json()) as NewWorkspace).user), cookie: cookieOf(response) };
}

/** The provider as the Single sign-on card sets it up. */
const SETUP = { issuer: ISSUER, clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, name: "Acme" };

/** What `PUT /api/account/sso` answers `session` for the card's `changes`. */
const saveSso = (session: Session | null, changes: Record<string, unknown> = {}) =>
  api(SSO_SETTINGS_PATH, { method: "PUT", headers: as(session), body: JSON.stringify({ ...SETUP, ...changes }) });

/** What `PATCH /api/account` answers `session` for `settings`. */
const change = (session: Session, settings: AccountSettings) => api("/api/account", { method: "PATCH", headers: as(session), body: JSON.stringify({ settings }) });

async function turn(administrator: Session, settings: AccountSettings): Promise<void> {
  const response = await change(administrator, settings);
  expect(response.status, await response.clone().text()).toBe(200);
}

/** Sets Ember up with the provider, as the card's `changes` say, with single sign-on on. */
async function setUpWithSso(changes: Record<string, unknown> = {}): Promise<Session> {
  const administrator = await setUp();
  const saved = await saveSso(administrator, changes);
  expect(saved.status, await saved.clone().text()).toBe(200);
  await turn(administrator, { ssoJoin: true });
  return administrator;
}

const joinCode = async () => ((await workspaceSql("SELECT join_code FROM accounts")) as Array<{ join_code: string }>)[0]!.join_code;

/** Joins as Grace with the join link, with a password. */
async function joinAsGrace(): Promise<Session> {
  const response = await api(`/api/join/${await joinCode()}`, { method: "POST", body: JSON.stringify(grace) });
  expect(response.status).toBe(201);
  return { user: shown(((await response.json()) as { user: Me }).user), cookie: cookieOf(response) };
}

/** Invites Grace by email as `administrator`, and joins with the invitation's link, which proves her address is hers. */
async function joinWithInvitation(administrator: Session): Promise<Session> {
  const invited = await api("/api/invitations", { method: "POST", headers: as(administrator), body: JSON.stringify({ emailAddresses: [grace.emailAddress] }) });
  expect(invited.status, await invited.clone().text()).toBe(200);
  const [{ link }] = ((await invited.json()) as { outcomes: Array<{ link: string }> }).outcomes as [{ link: string }];
  const token = new URL(link).hash.slice("#token=".length);
  const joined = await api("/api/join/invitation", { method: "POST", body: JSON.stringify({ name: grace.name, password: grace.password, token }) });
  expect(joined.status, await joined.clone().text()).toBe(201);
  return { user: shown(((await joined.json()) as { user: Me }).user), cookie: cookieOf(joined) };
}

/** Where the provider sends the browser back to, with `params`, from a browser with the cookies `cookie`, at `ip`. */
const callback = (params: Record<string, string>, cookie?: string, ip = IP) =>
  page(`${SSO_CALLBACK_PATH}?${new URLSearchParams(params)}`, { headers: { "CF-Connecting-IP": ip, ...(cookie ? { Cookie: cookie } : {}) } });

/** Starts signing in with SSO, and plays the provider's part: the callback's params, and the state's cookie. */
async function startAndAuthorize(returnTo: string | null = null): Promise<{ params: Record<string, string>; cookie: string }> {
  const started = await page(ssoSignInPath(returnTo));
  expect(started.status, await started.clone().text()).toBe(302);
  const location = started.headers.get("Location")!;
  const state = new URL(location).searchParams.get("state")!;
  return { params: { code: provider.authorize(location), state, iss: ISSUER }, cookie: cookieOf(started) };
}

/** Signs in with SSO from a new browser as `person`, from start to the callback's answer. */
async function signInWithSso(person: Person = provider.signingIn, { returnTo = null, ip = IP }: { returnTo?: string | null; ip?: string } = {}): Promise<Response> {
  provider.signingIn = person;
  const { params, cookie } = await startAndAuthorize(returnTo);
  return callback(params, cookie, ip);
}

const locationOf = (response: Response) => response.headers.get("Location");

/** Where the callback sends the browser back to sign in, saying why signing in with SSO didn't work. */
const backToSignIn = (problem: string) => `${origin}/session/new?sso=${problem}`;

/** The session a callback's answer signs the browser in with, as the app sees it. */
async function signedInAs(response: Response): Promise<Me> {
  expect(response.status).toBe(302);
  expect(locationOf(response)).not.toContain("sso=");
  const answer = await api("/api/me", { headers: { Cookie: sessionCookieOf(response) } });
  expect(answer.status).toBe(200);
  return ((await answer.json()) as { user: Me }).user;
}

/** The session cookie among those an answer sets, rather than the state's it forgets. */
const sessionCookieOf = (response: Response) => response.headers.getSetCookie().find((cookie) => !cookie.includes("sso_state"))!.split(";")[0]!;

/** Signs in with SSO as `person`, answering the session. */
async function ssoSession(person: Person = provider.signingIn): Promise<Session> {
  const response = await signInWithSso(person);
  return { user: shown(await signedInAs(response)), cookie: sessionCookieOf(response) };
}

const signsIn = async (session: Session) => (await api("/api/me", { headers: as(session) })).status === 200;
const count = async (table: string) => ((await workspaceSql(`SELECT count(*) AS n FROM ${table}`)) as Array<{ n: number }>)[0]!.n;
const identities = () => workspaceSql("SELECT issuer, subject, user_id FROM identities");
const bootstrap = async () => (await (await api("/api/bootstrap")).json()) as Bootstrap;
const storedSettings = async () => JSON.parse(((await workspaceSql("SELECT settings FROM accounts")) as Array<{ settings: string }>)[0]!.settings) as Record<string, unknown>;
const profileOf = async (session: Session) => ((await (await api("/api/users/me/profile", { headers: as(session) })).json()) as ProfileAnswer).profile;
const tokenRequests = () => provider.requests.filter(({ url }) => url === TOKEN);

async function statusOf(viewer: Session, id: UserId): Promise<UserStatus | undefined> {
  const { users } = (await (await api("/api/users", { headers: as(viewer) })).json()) as Directory;
  return users.find((user) => user.id === id)?.status;
}

/** The provider as Ember shows it once the card has set it up. */
const SHOWN: SsoSettings = { source: "saved", issuer: ISSUER, clientId: CLIENT_ID, name: "Acme", scopes: [], groupsClaim: "groups", allowedGroups: [] };

describe("Single sign-on's settings", () => {
  it("set up a provider once its discovery document checks out, sealing its secret, and show it to administrators without it", async () => {
    const administrator = await setUp();
    const saved = await saveSso(administrator);
    expect(saved.status).toBe(200);
    expect(saved.headers.get("Cache-Control")).toBe("no-store");
    expect(await saved.json()).toEqual({ sso: SHOWN } satisfies SsoSaved);
    expect(provider.requests.map(({ url }) => url)).toEqual([`${ISSUER}/.well-known/openid-configuration`]);
    expect(provider.requests[0]!.redirect).toBe("manual");
    const stored = await storedSettings();
    expect(stored.sso).toMatchObject({ issuer: ISSUER, client_id: CLIENT_ID });
    expect(JSON.stringify(stored)).not.toContain(CLIENT_SECRET);
    const settings = (await (await api("/api/account", { headers: as(administrator) })).json()) as { sso: SsoSettings | null };
    expect(settings.sso).toEqual(SHOWN);
  });

  it("refuse an issuer whose discovery document doesn't answer, names another issuer, or doesn't offer PKCE, on the issuer's field", async () => {
    const administrator = await setUp();
    provider.down = true;
    expect(await (await saveSso(administrator)).json()).toEqual({ error: ISSUER_UNREACHABLE, field: "issuer" });
    provider.down = false;
    provider.discovery = { issuer: `${ISSUER}/` };
    expect(await (await saveSso(administrator)).json()).toEqual({ error: ISSUER_MISMATCH, field: "issuer" });
    provider.discovery = { code_challenge_methods_supported: ["plain"] };
    const unsupported = await saveSso(administrator);
    expect(unsupported.status).toBe(422);
    expect(await unsupported.json()).toEqual({ error: ISSUER_UNSUPPORTED, field: "issuer" });
    expect((await storedSettings()).sso).toBeUndefined();
  });

  it("keep the secret when it's left out for the same app, but need it for another", async () => {
    const administrator = await setUp();
    expect((await saveSso(administrator)).status).toBe(200);
    const renamed = await saveSso(administrator, { clientSecret: undefined, name: "Acme Corp", allowedGroups: "staff\nengineering" });
    expect(await renamed.json()).toEqual({ sso: { ...SHOWN, name: "Acme Corp", allowedGroups: ["staff", "engineering"] } });
    const another = await saveSso(administrator, { clientId: "another-app", clientSecret: undefined });
    expect(another.status).toBe(422);
    expect(await another.json()).toEqual({ error: CLIENT_SECRET_REFUSED, field: "clientSecret" });
  });

  it("are an administrator's to set up", async () => {
    const administrator = await setUp();
    const member = await joinAsGrace();
    expect((await saveSso(null)).status).toBe(401);
    const refused = await saveSso(member);
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ error: SSO_FORBIDDEN });
    expect((await api(SSO_SETTINGS_PATH, { method: "DELETE", headers: as(member) })).status).toBe(403);
    expect(provider.requests).toEqual([]);
    expect((await saveSso(administrator)).status).toBe(200);
  });

  it("turn single sign-on on only once a provider is set up, and forgetting it turns it off", async () => {
    const administrator = await setUp();
    const early = await change(administrator, { ssoJoin: true });
    expect(early.status).toBe(422);
    expect(await early.json()).toEqual({ error: SSO_SETUP_NEEDED });
    expect((await saveSso(administrator)).status).toBe(200);
    await turn(administrator, { ssoJoin: true });
    expect((await bootstrap()).account).toMatchObject({ ssoJoin: true });
    const forgotten = await api(SSO_SETTINGS_PATH, { method: "DELETE", headers: as(administrator) });
    expect(await forgotten.json()).toEqual({ sso: null });
    expect((await bootstrap()).account).toMatchObject({ ssoJoin: false });
    expect((await bootstrap()).signInWithSso).toBeNull();
  });

});

describe("Sign in with SSO", () => {
  it("is offered on the sign-in page by the provider's name while it's on", async () => {
    const administrator = await setUp();
    expect((await bootstrap()).signInWithSso).toBeNull();
    expect((await saveSso(administrator)).status).toBe(200);
    expect((await bootstrap()).signInWithSso).toBeNull();
    await turn(administrator, { ssoJoin: true });
    expect((await bootstrap()).signInWithSso).toBe("Acme");
  });

  it("sends the browser to the provider with a new state, nonce and S256 code challenge, which a cookie keeps for 10 minutes", async () => {
    await setUpWithSso({ scopes: "urn:zitadel:iam:org:project:id:zitadel:aud" });
    const started = await page(ssoSignInPath("/rooms/1"));
    expect(started.status).toBe(302);
    const location = new URL(started.headers.get("Location")!);
    expect(`${location.origin}${location.pathname}`).toBe(AUTHORIZE);
    expect(Object.fromEntries(location.searchParams)).toEqual({
      response_type: "code",
      client_id: CLIENT_ID,
      redirect_uri: `${origin}${SSO_CALLBACK_PATH}`,
      scope: "openid profile email offline_access urn:zitadel:iam:org:project:id:zitadel:aud",
      state: expect.stringMatching(/^[\w-]{20,}$/),
      nonce: expect.stringMatching(/^[\w-]{40,}$/),
      code_challenge: expect.stringMatching(/^[\w-]{43}$/),
      code_challenge_method: "S256",
    });
    const cookie = started.headers.get("Set-Cookie")!;
    expect(cookie).toMatch(/sso_state=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Max-Age=600/);
    // The verifier stays in the cookie: only its challenge goes to the provider.
    const [state, , , nonce, verifier] = cookie.split(";")[0]!.split("=")[1]!.split(".");
    expect([state, nonce]).toEqual([location.searchParams.get("state"), location.searchParams.get("nonce")]);
    expect(location.searchParams.get("code_challenge")).toBe(await challengeOf(verifier!));
  });

  it("goes back to sign in while single sign-on isn't set up, or is off", async () => {
    const administrator = await setUp();
    expect(locationOf(await page(ssoSignInPath(null)))).toBe(backToSignIn("unavailable"));
    expect((await saveSso(administrator)).status).toBe(200);
    expect(locationOf(await page(ssoSignInPath(null)))).toBe(backToSignIn("off"));
  });

  it("signs in someone new as a member by way of the welcome page, linked to their account at the provider, keeping its refresh token sealed", async () => {
    await setUpWithSso();
    const response = await signInWithSso(katherine, { returnTo: "/rooms" });
    const me = await signedInAs(response);
    expect(me).toMatchObject({ name: "Katherine Johnson", administrator: false });
    expect(locationOf(response)).toBe(`${origin}/welcome?return_to=%2Frooms`);
    // With a username made from their name, and no password.
    expect(await workspaceSql("SELECT username, email_address, password_digest FROM users WHERE id = ?", me.id)).toEqual([
      { username: "katherinejohnson", email_address: katherine.email, password_digest: null },
    ]);
    expect(response.headers.getSetCookie()).toContainEqual(expect.stringMatching(/sso_state=;/));
    expect(await identities()).toEqual([{ issuer: ISSUER, subject: katherine.sub, user_id: me.id }]);
    const [identity] = (await workspaceSql("SELECT grants.refresh_token, grants.refresh_due_at, identities.email_address FROM identities JOIN identity_grants AS grants USING (issuer, subject)")) as Array<{ refresh_token: string; refresh_due_at: number; email_address: string }>;
    expect(identity!.email_address).toBe(katherine.email);
    expect(identity!.refresh_token).toEqual(expect.any(String));
    expect(identity!.refresh_token).not.toMatch(/^rt-/);
    expect(identity!.refresh_due_at).toBeGreaterThan(Date.now() + 59 * 60 * 1000);
    expect(await workspaceSql("SELECT identity_issuer, identity_sid FROM sessions WHERE identity_issuer IS NOT NULL")).toEqual([{ identity_issuer: ISSUER, identity_sid: "provider-session-1" }]);
    // The code went with the app's secret, the redirect URI and the verifier, never following a redirect.
    const [exchange] = tokenRequests();
    expect(exchange!.redirect).toBe("manual");
    expect(Object.fromEntries(new URLSearchParams(exchange!.body))).toEqual({
      grant_type: "authorization_code",
      code: expect.any(String),
      code_verifier: expect.stringMatching(/^[\w-]{43}$/),
      redirect_uri: `${origin}${SSO_CALLBACK_PATH}`,
    });
  });

  it("signs the same person in again by their account there, whatever its name and email address are now", async () => {
    await setUpWithSso();
    const first = await signedInAs(await signInWithSso(katherine));
    const response = await signInWithSso({ ...katherine, name: "Katherine G. Johnson", email: "kj@example.com" }, { returnTo: "/rooms" });
    expect((await signedInAs(response)).id).toBe(first.id);
    // Straight to the page they signed in from: the welcome page is for someone new.
    expect(locationOf(response)).toBe(`${origin}/rooms`);
    expect(await count("identities")).toBe(1);
  });

  it("starts the DM welcoming someone new, as joining with the join link does", async () => {
    const administrator = await setUpWithSso();
    const me = await signedInAs(await signInWithSso(katherine));
    const { rooms } = (await (await api("/api/sidebar", { headers: as(administrator) })).json()) as Sidebar;
    expect(rooms.find((room) => room.kind === "direct")).toMatchObject({ joined: { userId: me.id }, members: expect.arrayContaining([{ id: me.id, name: "Katherine Johnson" }]) });
  });

  it("passes over a name with a word Blocked words keeps out, going by the next one the provider gives", async () => {
    const administrator = await setUpWithSso();
    const blocked = await api("/api/account", { method: "PATCH", headers: as(administrator), body: JSON.stringify({ blockedWords: ["johnson"] }) });
    expect(blocked.status, await blocked.clone().text()).toBe(200);
    const me = await signedInAs(await signInWithSso(katherine));
    expect(me.name).toBe("katherine");
    expect(await workspaceSql("SELECT username FROM users WHERE id = ?", me.id)).toEqual([{ username: "katherine" }]);
  });

  it.each([
    ["for another app", { aud: "another-app" }],
    ["from another issuer", { iss: "https://evil.example.com" }],
    ["with another nonce", { nonce: "another-nonce" }],
    ["that has expired", { exp: Math.floor(Date.now() / 1000) - 3600 }],
    ["issued in the future", { iat: Math.floor(Date.now() / 1000) + 3600 }],
    ["for several apps without naming this one", { aud: [CLIENT_ID, "another-app"] }],
  ])("signs nobody in with an ID token %s", async (_, claims) => {
    await setUpWithSso();
    provider.idToken = claims;
    expect(locationOf(await signInWithSso(katherine))).toBe(backToSignIn("failed"));
    expect(await count("identities")).toBe(0);
  });

  it("signs nobody in with an ID token signed with a key the provider never published, or with none", async () => {
    await setUpWithSso();
    provider.signWith = forgedKey;
    expect(locationOf(await signInWithSso(katherine))).toBe(backToSignIn("failed"));
    // An unsigned token, as `alg: none` makes, is never taken, whatever it says.
    const unsigned = (nonce: string) => `${encoded({ alg: "none", typ: "JWT" })}.${encoded({ ...katherine, iss: ISSUER, aud: CLIENT_ID, iat: now(), exp: now() + 3600, nonce })}.`;
    provider.signWith = firstKey;
    const { params, cookie } = await startAndAuthorize();
    provider.givenIdToken = unsigned(provider.codes.get(params.code!)!.nonce);
    expect(locationOf(await callback(params, cookie))).toBe(backToSignIn("failed"));
    expect(await count("identities")).toBe(0);
  });

  it("reads the provider's keys again for a key it hasn't seen, as once it rotates them", async () => {
    await setUpWithSso();
    await signedInAs(await signInWithSso(katherine));
    provider.keys = [nextKey];
    provider.signWith = nextKey;
    // Keys are read again for an unknown one at most once a minute.
    const later = Date.now() + 61_000;
    vi.spyOn(Date, "now").mockImplementation(() => later);
    await signedInAs(await signInWithSso(dorothy));
    expect(provider.requests.filter(({ url }) => url === KEYS)).toHaveLength(2);
  });

  it("signs nobody in with a state this browser didn't start with, a code given before, or another issuer's", async () => {
    await setUpWithSso();
    const { params, cookie } = await startAndAuthorize();
    expect(locationOf(await callback({ ...params, state: "another-state" }, cookie))).toBe(backToSignIn("failed"));
    expect(locationOf(await callback(params))).toBe(backToSignIn("failed"));
    expect(locationOf(await callback({ ...params, iss: "https://evil.example.com" }, cookie))).toBe(backToSignIn("failed"));
    expect(locationOf(await callback({ state: params.state!, iss: ISSUER, error: "access_denied" }, cookie))).toBe(backToSignIn("failed"));
    // The provider's word is needed while it says it gives it (RFC 9207).
    expect(locationOf(await callback({ code: params.code!, state: params.state! }, cookie))).toBe(backToSignIn("failed"));
    expect(tokenRequests()).toHaveLength(0);
    await signedInAs(await callback(params, cookie));
    expect(locationOf(await callback(params, cookie))).toBe(backToSignIn("failed"));
    expect(await count("identities")).toBe(1);
  });

  it("lets in only the people in a group the card lets in", async () => {
    await setUpWithSso({ allowedGroups: "staff" });
    expect(locationOf(await signInWithSso(dorothy))).toBe(backToSignIn("membership"));
    expect(await count("identities")).toBe(0);
    await signedInAs(await signInWithSso(katherine));
  });

  it("signs nobody in by groups the card no longer goes by, once they change while the provider answers", async () => {
    const administrator = await setUpWithSso();
    let answer!: () => void;
    provider.exchanging = new Promise((resolve) => (answer = resolve));
    provider.signingIn = dorothy;
    const { params, cookie } = await startAndAuthorize();
    const signingIn = callback(params, cookie);
    await vi.waitFor(() => expect(tokenRequests()).toHaveLength(1));
    expect((await saveSso(administrator, { allowedGroups: "staff" })).status).toBe(200);
    answer();
    expect(locationOf(await signingIn)).toBe(backToSignIn("failed"));
    expect(await count("identities")).toBe(0);
    // Signing in again goes by the card as it is.
    expect(locationOf(await signInWithSso(dorothy))).toBe(backToSignIn("membership"));
  });

  it("signs nobody in by an app the card no longer goes by, once its Client ID changes while the provider answers", async () => {
    const administrator = await setUpWithSso();
    let answer!: () => void;
    provider.exchanging = new Promise((resolve) => (answer = resolve));
    const { params, cookie } = await startAndAuthorize();
    const signingIn = callback(params, cookie);
    await vi.waitFor(() => expect(tokenRequests()).toHaveLength(1));
    // Another app at the same provider, which the ID token on its way isn't for.
    expect((await saveSso(administrator, { clientId: "another-app", clientSecret: "another-app-secret" })).status).toBe(200);
    answer();
    expect(locationOf(await signingIn)).toBe(backToSignIn("failed"));
    expect(await count("identities")).toBe(0);
  });

  it("reads groups from a claim the card names, as an object of Zitadel's roles", async () => {
    const roles = "urn:zitadel:iam:org:project:roles";
    await setUpWithSso({ allowedGroups: "staff", groupsClaim: roles });
    await signedInAs(await signInWithSso({ ...dorothy, groups: undefined, [roles]: { staff: { "1234": "acme.example.com" } } }));
    expect(locationOf(await signInWithSso({ ...katherine, groups: undefined, [roles]: { visitors: {} } }))).toBe(backToSignIn("membership"));
  });

  it("goes by the ID token alone while the userinfo endpoint is down, unless the groups the card needs could come from it alone", async () => {
    const administrator = await setUpWithSso();
    provider.userinfoDown = true;
    provider.idToken = { groups: undefined };
    await signedInAs(await signInWithSso(katherine));
    expect((await saveSso(administrator, { allowedGroups: "staff" })).status).toBe(200);
    expect(locationOf(await signInWithSso(katherine))).toBe(backToSignIn("failed"));
    provider.idToken = {};
    await signedInAs(await signInWithSso(katherine));
  });

  it("sends someone whose email address someone here has to sign in with their password, verified or not, linking nobody by it", async () => {
    const administrator = await setUpWithSso();
    await joinWithInvitation(administrator);
    expect(locationOf(await signInWithSso(gracesAccount))).toBe(backToSignIn("taken"));
    expect(locationOf(await signInWithSso({ ...gracesAccount, email_verified: false }))).toBe(backToSignIn("taken"));
    // A card that still says to link verified addresses, as Ember's could, links nobody either.
    expect((await saveSso(administrator, { linksVerifiedEmails: true })).status).toBe(200);
    expect(locationOf(await signInWithSso(gracesAccount))).toBe(backToSignIn("taken"));
    expect(await count("identities")).toBe(0);
  });

  it("goes by whether the address the userinfo endpoint gives was verified, not another the ID token verified", async () => {
    const administrator = await setUpWithSso();
    await joinWithInvitation(administrator);
    provider.idToken = { email: "someone@example.com", email_verified: true };
    const { email_verified: _, ...unverified } = gracesAccount;
    expect(locationOf(await signInWithSso(unverified))).toBe(backToSignIn("taken"));
    expect(await count("identities")).toBe(0);
  });

  it("gives someone new no email address the provider didn't verify, keeping it with their account there", async () => {
    await setUpWithSso();
    const me = await signedInAs(await signInWithSso({ ...dorothy, email_verified: false }));
    expect(await workspaceSql("SELECT email_address FROM users WHERE id = ?", me.id)).toEqual([{ email_address: null }]);
    expect(await workspaceSql("SELECT email_address FROM identities")).toEqual([{ email_address: dorothy.email }]);
  });

  it("signs nobody new in once it's off, but still those who joined with it", async () => {
    const administrator = await setUpWithSso();
    const katherines = await signedInAs(await signInWithSso(katherine));
    await turn(administrator, { ssoJoin: false });
    expect((await bootstrap()).signInWithSso).toBe("Acme");
    expect((await signedInAs(await signInWithSso(katherine))).id).toBe(katherines.id);
    expect(locationOf(await signInWithSso(dorothy))).toBe(backToSignIn("off"));
  });
});

describe("A first password", () => {
  const saveProfile = (session: Session, changes: unknown) => api("/api/users/me/profile", { method: "PATCH", headers: as(session), body: JSON.stringify(changes) });

  it("is refused to someone without one whom single sign-on signs in, as it does while the provider is set up, whether or not it's on", async () => {
    const administrator = await setUpWithSso();
    const session = await ssoSession(katherine);
    const elsewhere = await ssoSession(katherine);
    for (const on of [true, false]) {
      await turn(administrator, { ssoJoin: on });
      for (const changes of [{ password: "a long enough password" }, { password: "a long enough password", emailAddress: "katherine@nasa.example" }]) {
        const refused = await saveProfile(session, changes);
        expect(refused.status).toBe(422);
        expect(await refused.json()).toEqual({ error: PASSWORD_WITH_SSO });
      }
    }
    // Nothing was saved, and their other sessions go on, as a new password would end them.
    expect(await profileOf(session)).toMatchObject({ password: false, emailAddress: katherine.email });
    expect(await signsIn(elsewhere)).toBe(true);
    expect(await identities()).toEqual([{ issuer: ISSUER, subject: katherine.sub, user_id: session.user.id }]);
    // The rest of their profile is theirs to change as before, their email address included.
    expect((await saveProfile(session, { emailAddress: "katherine@nasa.example" })).status).toBe(200);
  });

  it("is theirs to set once no provider signs them in, which keeps their account there linked", async () => {
    const administrator = await setUpWithSso();
    const session = await ssoSession(katherine);
    expect((await api(SSO_SETTINGS_PATH, { method: "DELETE", headers: as(administrator) })).status).toBe(200);
    const saved = await saveProfile(session, { password: "a long enough password" });
    expect(saved.status, await saved.clone().text()).toBe(200);
    expect(((await saved.json()) as ProfileAnswer).profile).toMatchObject({ password: true });
    expect(await identities()).toEqual([{ issuer: ISSUER, subject: katherine.sub, user_id: session.user.id }]);
  });
});

describe("Back-channel logout", () => {
  /** A logout token for `claims`, as the provider signs it. */
  const logoutToken = (claims: Record<string, unknown>, key = firstKey, header: Record<string, unknown> = { typ: "logout+jwt" }) =>
    signed(key, { iss: ISSUER, aud: CLIENT_ID, iat: now(), jti: random(), events: { [BACKCHANNEL_LOGOUT]: {} }, ...claims }, header);

  const logOut = async (token: string) =>
    api(SSO_LOGOUT_PATH, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "Sec-Fetch-Site": "cross-site" }, body: new URLSearchParams({ logout_token: token }).toString() });

  it("ends the sessions the provider's session signed in, once its token checks out", async () => {
    await setUpWithSso();
    const first = await ssoSession(katherine);
    provider.sid = "provider-session-2";
    const second = await ssoSession(katherine);
    const answer = await logOut(await logoutToken({ sid: "provider-session-1" }));
    expect(answer.status).toBe(200);
    expect(answer.headers.get("Cache-Control")).toBe("no-store");
    expect(await signsIn(first)).toBe(false);
    expect(await signsIn(second)).toBe(true);
  });

  it("ends every session an account signed in, by its subject, but nobody else's", async () => {
    const administrator = await setUpWithSso();
    const first = await ssoSession(katherine);
    provider.sid = "provider-session-2";
    const second = await ssoSession(katherine);
    const others = await ssoSession(dorothy);
    expect((await logOut(await logoutToken({ sub: katherine.sub }))).status).toBe(200);
    expect([await signsIn(first), await signsIn(second), await signsIn(others), await signsIn(administrator)]).toEqual([false, false, true, true]);
    // Signing out there isn't a suspension: she signs in again.
    await signedInAs(await signInWithSso(katherine));
  });

  it.each([
    ["without the logout event", { events: {} }],
    ["with a nonce", { nonce: "a-nonce" }],
    ["for another app", { aud: "another-app" }],
    ["from another issuer", { iss: "https://evil.example.com" }],
    ["issued long ago", { iat: Math.floor(Date.now() / 1000) - 3600 }],
    ["naming nobody", { sub: undefined, sid: undefined }],
  ])("refuses a token %s", async (_, claims) => {
    await setUpWithSso();
    const session = await ssoSession(katherine);
    const answer = await logOut(await logoutToken({ sub: katherine.sub, ...claims }));
    expect(answer.status).toBe(400);
    expect(await signsIn(session)).toBe(true);
  });

  it("refuses a token signed with a key the provider never published, or of another type", async () => {
    await setUpWithSso();
    const session = await ssoSession(katherine);
    expect((await logOut(await logoutToken({ sub: katherine.sub }, forgedKey))).status).toBe(400);
    expect((await logOut(await logoutToken({ sub: katherine.sub }, firstKey, { typ: "id+jwt" }))).status).toBe(400);
    expect(await signsIn(session)).toBe(true);
  });

  it("takes a token typed JWT, as the spec allows, or written with application/", async () => {
    await setUpWithSso();
    const first = await ssoSession(katherine);
    expect((await logOut(await logoutToken({ sub: katherine.sub }, firstKey, { typ: "JWT" }))).status).toBe(200);
    expect(await signsIn(first)).toBe(false);
    const second = await ssoSession(katherine);
    expect((await logOut(await logoutToken({ sub: katherine.sub }, firstKey, { typ: "application/logout+jwt" }))).status).toBe(200);
    expect(await signsIn(second)).toBe(false);
  });

  it("never ends a session signed in after the token was issued, as one delivered late, or again, would", async () => {
    await setUpWithSso();
    const session = await ssoSession(katherine);
    const replayed = await logoutToken({ sub: katherine.sub, iat: now() - 5 * 60 });
    expect((await logOut(replayed)).status).toBe(200);
    expect(await signsIn(session)).toBe(true);
  });

  it("never ends a session signed in a minute after the token was issued, though that's within the skew it's taken with, but ends one from before", async () => {
    await setUpWithSso();
    const before = await ssoSession(katherine);
    // Signed in two minutes ago, signed out there a minute ago, and signed in again since.
    await workspaceSql("UPDATE sessions SET created_at = ? WHERE identity_sid = ?", new Date(Date.now() - 2 * 60 * 1000).toISOString(), "provider-session-1");
    provider.sid = "provider-session-2";
    const again = await ssoSession(katherine);
    expect((await logOut(await logoutToken({ sub: katherine.sub, iat: now() - 60 }))).status).toBe(200);
    expect([await signsIn(before), await signsIn(again)]).toEqual([false, true]);
  });

  it("answers 404 while there's no provider", async () => {
    await setUp();
    expect((await logOut(await logoutToken({ sub: katherine.sub }))).status).toBe(404);
  });
});

describe("A sign-in link", () => {
  /** The session of whoever the sign-in link `transferId` signs in, from another browser. */
  async function opened(transferId: string): Promise<string> {
    const answer = await api("/api/session/transfers", { method: "POST", body: JSON.stringify({ transferId }) });
    expect(answer.status, await answer.clone().text()).toBe(201);
    return cookieOf(answer);
  }

  /** A session of `session`'s person's own, from the sign-in link it shows on their profile. */
  async function throughLink(session: Session): Promise<Session> {
    const { transferId } = (await (await api("/api/users/me/profile", { headers: as(session) })).json()) as ProfileAnswer;
    return { user: session.user, cookie: await opened(transferId) };
  }

  /** Has the provider refuse Katherine's refresh token, as once she's removed there, and the Workspace ask it. */
  async function removeThere(): Promise<void> {
    provider.revoked.add(katherine.sub);
    await workspaceSql("UPDATE identity_grants SET refresh_due_at = ?", Date.now() - 1);
    expect(await runDurableObjectAlarm(workspaceStub())).toBe(true);
  }

  const logOutThere = async (claims: Record<string, unknown>) => {
    const token = await signed(firstKey, { iss: ISSUER, aud: CLIENT_ID, iat: now() + 1, jti: random(), events: { [BACKCHANNEL_LOGOUT]: {} }, ...claims }, { typ: "logout+jwt" });
    const body = new URLSearchParams({ logout_token: token }).toString();
    expect((await api(SSO_LOGOUT_PATH, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body })).status).toBe(200);
  };

  it.each([
    ["the provider no longer takes the account's refresh token", () => removeThere()],
    ["the provider logs the account out", () => logOutThere({ sub: katherine.sub })],
    ["the provider logs its session out", () => logOutThere({ sid: "provider-session-1" })],
  ])("from a session single sign-on signed in, and one from that, end with it once %s", async (_, end) => {
    const administrator = await setUpWithSso();
    const first = await ssoSession(katherine);
    const second = await throughLink(first);
    const third = await throughLink(second);
    expect([await signsIn(first), await signsIn(second), await signsIn(third)]).toEqual([true, true, true]);
    await end();
    expect([await signsIn(first), await signsIn(second), await signsIn(third), await signsIn(administrator)]).toEqual([false, false, false, true]);
  });

  it("an administrator shows of someone signs them in by the administrator's word, whatever the provider says after", async () => {
    const administrator = await setUpWithSso();
    const first = await ssoSession(katherine);
    const shown = (await (await api(`/api/users/${first.user.id}`, { headers: as(administrator) })).json()) as { transferId: string };
    const given = { user: first.user, cookie: await opened(shown.transferId) };
    await removeThere();
    expect([await signsIn(first), await signsIn(given)]).toEqual([false, true]);
  });

  it("from a session a password signed in has nothing to do with the provider", async () => {
    await setUpWithSso();
    await throughLink(await joinAsGrace());
    expect(await workspaceSql("SELECT DISTINCT identity_issuer, identity_sid FROM sessions")).toEqual([{ identity_issuer: null, identity_sid: null }]);
  });
});

describe("The key of someone's own agent", () => {
  const [TAKEN, REFUSED] = [{ rooms: 200, read: 200, post: 201, huddle: 200 }, { rooms: 401, read: 401, post: 401, huddle: 401 }];

  /** What the bot whose key is `key` is answered in `room` as it lists its rooms, reads, posts and follows the huddle. */
  async function answersTo(key: string, room: RoomId) {
    const ask = async (path: string, init: RequestInit = {}) => (await api(path, { ...init, headers: { Authorization: `Bearer ${key}` } })).status;
    return {
      rooms: await ask("/bot/rooms"),
      read: await ask(`/bot/rooms/${room}/messages`),
      post: await ask(`/bot/rooms/${room}/messages`, { method: "POST", body: "Tea is ready" }),
      huddle: await ask(`/bot/rooms/${room}/huddle`),
    };
  }

  /** Makes `owner` an agent, in an open room they're in, answering what its key is answered there. */
  async function agentOf(administrator: Session, owner: Session, currentPassword?: string) {
    expect((await api("/api/account/personal_agents", { method: "PATCH", headers: as(administrator), body: JSON.stringify({ limit: 1 }) })).status).toBe(200);
    const made = await api("/api/users/me/agents", { method: "POST", headers: as(owner), body: JSON.stringify({ name: "Teapot", currentPassword }) });
    expect(made.status, await made.clone().text()).toBe(201);
    const { agent, key } = (await made.json()) as Required<PersonalAgentAnswer>;
    const { rooms } = (await (await api("/api/sidebar", { headers: as(owner) })).json()) as Sidebar;
    const room = rooms.find(({ kind }) => kind === "open")!.id;
    expect((await api(`/api/personal_agents/${agent.id}/rooms/${room}`, { method: "PUT", headers: as(owner) })).ok).toBe(true);
    return { room, answers: () => answersTo(key, room) };
  }

  const check = async () => {
    await workspaceSql("UPDATE identity_grants SET refresh_due_at = ?", Date.now() - 1);
    expect(await runDurableObjectAlarm(workspaceStub())).toBe(true);
  };

  it("waits while the provider refuses its person, until they sign in with it again, though an administrator's bot's doesn't", async () => {
    const administrator = await setUpWithSso();
    const { room, answers } = await agentOf(administrator, await ssoSession(katherine));
    const made = await api("/api/account/bots", { method: "POST", headers: as(administrator), body: JSON.stringify({ name: "Kettle", roomIds: [room] }) });
    expect(made.status, await made.clone().text()).toBe(201);
    const { bot } = (await made.json()) as BotAnswer;
    expect(await answers()).toEqual(TAKEN);

    provider.revoked.add(katherine.sub);
    await check();
    expect(await answers()).toEqual(REFUSED);
    expect(await answersTo(bot.key, room)).toEqual(TAKEN);

    provider.revoked.delete(katherine.sub);
    await signedInAs(await signInWithSso(katherine));
    expect(await answers()).toEqual(TAKEN);
  });

  it("goes on working once its person signs in again without a refresh token", async () => {
    const { answers } = await agentOf(await setUpWithSso(), await ssoSession(katherine));
    provider.revoked.add(katherine.sub);
    await check();
    expect(await answers()).toEqual(REFUSED);
    provider.signInWithoutRefreshToken = true;
    await signedInAs(await signInWithSso(katherine));
    expect(await answers()).toEqual(TAKEN);
  });

  it("waits once the provider hasn't answered for its person in a day, but not before", async () => {
    const { answers } = await agentOf(await setUpWithSso(), await ssoSession(katherine));
    provider.down = true;
    await check();
    expect(await answers()).toEqual(TAKEN);
    await workspaceSql("UPDATE identity_grants SET refresh_failing_since = ?", Date.now() - SSO_GIVE_UP_MS - 1);
    await check();
    expect(await answers()).toEqual(REFUSED);
  });

  it("goes on working while its person signs out here, or at the provider, which still takes their refresh token", async () => {
    const administrator = await setUpWithSso();
    const session = await ssoSession(katherine);
    const { answers } = await agentOf(administrator, session);
    expect((await api("/api/session", { method: "DELETE", headers: as(session) })).ok).toBe(true);
    expect(await signsIn(session)).toBe(false);
    expect(await answers()).toEqual(TAKEN);

    const again = await ssoSession(katherine);
    const token = await signed(firstKey, { iss: ISSUER, aud: CLIENT_ID, iat: now() + 1, jti: random(), events: { [BACKCHANNEL_LOGOUT]: {} }, sub: katherine.sub }, { typ: "logout+jwt" });
    await api(SSO_LOGOUT_PATH, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ logout_token: token }).toString() });
    expect(await signsIn(again)).toBe(false);
    await check();
    expect(await answers()).toEqual(TAKEN);

    // Removed there by the next check, as a logout is also sent of.
    provider.revoked.add(katherine.sub);
    await check();
    expect(await answers()).toEqual(REFUSED);
  });

  it("goes on working while its person has a password, which the provider's refusal doesn't close", async () => {
    const administrator = await setUpWithSso();
    const { answers } = await agentOf(administrator, await ssoSession(katherine));
    const given = await joinAsGrace();
    // As someone an older Ember connected to the provider has both.
    await workspaceSql("UPDATE users SET password_digest = (SELECT password_digest FROM users WHERE id = ?) WHERE id = (SELECT user_id FROM identities)", given.user.id);
    provider.revoked.add(katherine.sub);
    await check();
    expect(await answers()).toEqual(TAKEN);
  });

  /** Puts another provider in place of the one that signs people in, or forgets it, as an administrator does on the card. */
  const REPLACEMENTS: Array<[string, (administrator: Session) => Promise<Response>]> = [
    [
      "replaced",
      async (administrator) => {
        const [fake, other] = [vi.mocked(globalThis.fetch).getMockImplementation()!, "https://other.example.com"];
        vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => {
          if (new Request(input, init).url !== `${other}/.well-known/openid-configuration`) return fake(input, init);
          return Response.json({ issuer: other, authorization_endpoint: `${other}/authorize`, token_endpoint: `${other}/token`, jwks_uri: `${other}/keys`, response_types_supported: ["code"], code_challenge_methods_supported: ["S256"] });
        });
        return saveSso(administrator, { issuer: other });
      },
    ],
    ["forgotten", (administrator) => api(SSO_SETTINGS_PATH, { method: "DELETE", headers: as(administrator) })],
  ];

  it.each(REPLACEMENTS)("waits on once the provider that refused its person is %s, until they sign in as an administrator lets them", async (_, replace) => {
    const administrator = await setUpWithSso();
    const session = await ssoSession(katherine);
    const { answers } = await agentOf(administrator, session);
    const signInByLink = async () => {
      const { transferId } = (await (await api(`/api/users/${session.user.id}`, { headers: as(administrator) })).json()) as { transferId: string };
      expect((await api("/api/session/transfers", { method: "POST", body: JSON.stringify({ transferId }) })).status).toBe(201);
    };
    provider.revoked.add(katherine.sub);
    await check();
    // While the provider that refused them is the one that signs people in, only it takes that back.
    await signInByLink();
    expect(await answers()).toEqual(REFUSED);

    const replaced = await replace(administrator);
    expect(replaced.status, await replaced.clone().text()).toBe(200);
    await runInDurableObject(workspaceStub(), (workspace: Workspace) => workspace.alarm());
    // Another provider, or none, says nothing of them: someone removed at the last one mustn't have their agent back for it.
    expect(await answers()).toEqual(REFUSED);

    await signInByLink();
    expect(await answers()).toEqual(TAKEN);
  });

  it("goes on working once its person signs in with the provider, whatever another they were linked at last said", async () => {
    const administrator = await setUpWithSso();
    const session = await ssoSession(katherine);
    const { answers } = await agentOf(administrator, session);
    // As someone an older Ember connected to two providers has.
    await workspaceSql("INSERT INTO identities (issuer, subject, user_id, checked_at, created_at, updated_at, via, refresh_failing_since) VALUES ('https://old.example.com', 'k-1', ?, 1, '', '', 'sso', 1)", session.user.id);
    expect(await answers()).toEqual(REFUSED);
    await signedInAs(await signInWithSso(katherine));
    expect(await answers()).toEqual(TAKEN);
  });

  it("isn't held by what another provider last said, once it's replaced while it doesn't answer", async () => {
    const { answers } = await agentOf(await setUpWithSso(), await ssoSession(katherine));
    await ssoSession(dorothy);
    await workspaceSql("UPDATE identities SET issuer = 'https://old.example.com' WHERE subject = ?", katherine.sub);
    await workspaceSql("UPDATE identity_grants SET issuer = 'https://old.example.com', refresh_failing_since = 1 WHERE subject = ?", katherine.sub);
    await check();
    expect(await workspaceSql("SELECT subject FROM identity_grants")).toEqual([{ subject: dorothy.sub }]);
    expect(await workspaceSql("SELECT refresh_failing_since FROM identities WHERE subject = ?", katherine.sub)).toEqual([{ refresh_failing_since: null }]);
    expect(await answers()).toEqual(TAKEN);
  });
});

describe("Checking accounts with their refresh tokens", () => {
  const refreshed = () => workspaceSql("SELECT refresh_token, refresh_due_at FROM identity_grants") as Promise<Array<{ refresh_token: string | null; refresh_due_at: number | null }>>;
  const due = () => workspaceSql("UPDATE identity_grants SET refresh_due_at = ?", Date.now() - 1);

  it("asks the provider again every hour, keeping the refresh token it gives in its place", async () => {
    await setUpWithSso();
    const session = await ssoSession(katherine);
    const [before] = await refreshed();
    await due();
    expect(await runDurableObjectAlarm(workspaceStub())).toBe(true);
    const [after] = await refreshed();
    expect(after!.refresh_token).not.toBe(before!.refresh_token);
    expect(after!.refresh_due_at).toBeGreaterThan(Date.now() + 59 * 60 * 1000);
    expect(new URLSearchParams(tokenRequests().at(-1)!.body).get("grant_type")).toBe("refresh_token");
    expect(await signsIn(session)).toBe(true);
  });

  it("signs out an account whose refresh token the provider no longer takes, without suspending it", async () => {
    const administrator = await setUpWithSso();
    const session = await ssoSession(katherine);
    provider.revoked.add(katherine.sub);
    await due();
    expect(await runDurableObjectAlarm(workspaceStub())).toBe(true);
    expect(await signsIn(session)).toBe(false);
    expect(await refreshed()).toEqual([]);
    expect(await statusOf(administrator, session.user.id)).toBe("active");
  });

  /**
   * Holds up the Workspace's changes (`oneAtATime`) until `release` is called, counting those that line up
   * behind it in `lined`. It's let go from inside the Workspace, which alone can settle what it made.
   */
  async function holdChanges(): Promise<{ release: () => Promise<void>; lined: MockInstance }> {
    let letGo!: () => void;
    let lined!: MockInstance;
    await runInDurableObject(workspaceStub(), (workspace: Workspace) => {
      const line = workspace as unknown as { oneAtATime(change: () => Promise<void>): Promise<void> };
      void line.oneAtATime(() => new Promise((resolve) => (letGo = resolve)));
      lined = vi.spyOn(line, "oneAtATime");
    });
    return { release: () => runInDurableObject(workspaceStub(), () => letGo()), lined };
  }

  it("leaves an account's sessions be once a sign-in keeps a token of its own while the provider is asked with the one before", async () => {
    await setUpWithSso();
    const session = await ssoSession(katherine);
    provider.revoked.add(katherine.sub);
    await due();
    const { release, lined } = await holdChanges();
    const signingIn = signInWithSso(katherine);
    let checking: Promise<boolean>;
    try {
      await vi.waitFor(() => expect(lined).toHaveBeenCalledTimes(1));
      // The refresh is answered while the sign-in waits to keep its token, and goes by it after.
      checking = runDurableObjectAlarm(workspaceStub());
      await vi.waitFor(() => expect(lined).toHaveBeenCalledTimes(2));
    } finally {
      await release();
    }
    const signedIn = await signingIn;
    expect(await checking).toBe(true);
    expect(await signsIn({ user: session.user, cookie: sessionCookieOf(signedIn) })).toBe(true);
    expect(await signsIn(session)).toBe(true);
    expect((await refreshed())[0]!.refresh_token).not.toBeNull();
  });

  it("ends a session signed in while the provider is asked with a token it no longer takes, once its sign-in kept none of its own", async () => {
    await setUpWithSso();
    const session = await ssoSession(katherine);
    provider.revoked.add(katherine.sub);
    provider.signInWithoutRefreshToken = true;
    await due();
    const { release, lined } = await holdChanges();
    const signingIn = signInWithSso(katherine);
    let checking: Promise<boolean>;
    try {
      await vi.waitFor(() => expect(lined).toHaveBeenCalledTimes(1));
      // The refresh is answered while the sign-in waits, which leaves the token asked with in place, and
      // nothing else to ask the provider about its session with.
      checking = runDurableObjectAlarm(workspaceStub());
      await vi.waitFor(() => expect(lined).toHaveBeenCalledTimes(2));
    } finally {
      await release();
    }
    const signedIn = await signingIn;
    expect(await checking).toBe(true);
    expect(await signsIn({ user: session.user, cookie: sessionCookieOf(signedIn) })).toBe(false);
    expect(await signsIn(session)).toBe(false);
    expect(await refreshed()).toEqual([]);
  });


  it("counts a refresh whose userinfo endpoint doesn't answer as no answer, suspending nobody for groups it may give alone", async () => {
    const administrator = await setUpWithSso({ allowedGroups: "staff" });
    const session = await ssoSession(katherine);
    provider.userinfoDown = true;
    // The ID token alone says no groups, as a provider that gives them only at its userinfo endpoint's does.
    provider.idToken = { groups: undefined };
    await due();
    expect(await runDurableObjectAlarm(workspaceStub())).toBe(true);
    expect(await signsIn(session)).toBe(true);
    expect(await statusOf(administrator, session.user.id)).toBe("active");
    const [{ refresh_failing_since: since }] = (await workspaceSql("SELECT refresh_failing_since FROM identity_grants")) as [{ refresh_failing_since: number | null }];
    expect(since).not.toBeNull();
  });

  it("keeps an account whose provider has neither a refreshed ID token nor a userinfo endpoint, once it takes the refresh token", async () => {
    forgetProviders();
    provider.discovery = { userinfo_endpoint: undefined };
    await setUpWithSso();
    const session = await ssoSession(katherine);
    provider.refreshWithoutIdToken = true;
    await due();
    expect(await runDurableObjectAlarm(workspaceStub())).toBe(true);
    expect(await signsIn(session)).toBe(true);
    const [row] = (await workspaceSql("SELECT refresh_due_at, refresh_failing_since FROM identity_grants")) as Array<{ refresh_due_at: number; refresh_failing_since: number | null }>;
    expect(row).toEqual({ refresh_due_at: expect.any(Number), refresh_failing_since: null });
    expect(row!.refresh_due_at).toBeGreaterThan(Date.now() + 59 * 60 * 1000);
  });

  it("suspends someone who is no longer in a group the card lets in, ending their sessions", async () => {
    const administrator = await setUpWithSso({ allowedGroups: "staff" });
    const session = await ssoSession(katherine);
    provider.people.set(katherine.sub, { ...katherine, groups: ["alumni"] });
    await due();
    expect(await runDurableObjectAlarm(workspaceStub())).toBe(true);
    expect(await signsIn(session)).toBe(false);
    expect(await statusOf(administrator, session.user.id)).toBe("suspended");
    expect(locationOf(await signInWithSso({ ...katherine, groups: ["alumni"] }))).toBe(backToSignIn("membership"));
    // Back in the group, she's let back as she signs in.
    await signedInAs(await signInWithSso(katherine));
    expect(await statusOf(administrator, session.user.id)).toBe("active");
  });

  it("puts someone in no group once a refreshed ID token leaves the groups claim out", async () => {
    const administrator = await setUpWithSso({ allowedGroups: "staff" });
    const session = await ssoSession(katherine);
    provider.people.set(katherine.sub, { ...katherine, groups: undefined });
    await due();
    expect(await runDurableObjectAlarm(workspaceStub())).toBe(true);
    expect(await signsIn(session)).toBe(false);
    expect(await statusOf(administrator, session.user.id)).toBe("suspended");
  });

  it("suspends nobody by a refresh that answers once the provider it asked has been forgotten", async () => {
    const administrator = await setUpWithSso({ allowedGroups: "staff" });
    const session = await ssoSession(katherine);
    provider.people.set(katherine.sub, { ...katherine, groups: ["visitors"] });
    let answer!: () => void;
    provider.refreshing = new Promise((resolve) => (answer = resolve));
    await due();
    const checking = runDurableObjectAlarm(workspaceStub());
    await vi.waitFor(() => expect(tokenRequests().some(({ body }) => new URLSearchParams(body).get("grant_type") === "refresh_token")).toBe(true));
    expect((await api(SSO_SETTINGS_PATH, { method: "DELETE", headers: as(administrator) })).status).toBe(200);
    answer();
    expect(await checking).toBe(true);
    expect(await statusOf(administrator, session.user.id)).toBe("active");
  });

  it("asks again soon, suspending nobody, when the card starts asking about groups while a refresh it didn't need the userinfo endpoint for answers", async () => {
    const administrator = await setUpWithSso();
    const session = await ssoSession(katherine);
    // An ID token without the groups, which the userinfo endpoint alone would give, were it up.
    provider.idToken = { groups: undefined };
    provider.userinfoDown = true;
    let answer!: () => void;
    provider.refreshing = new Promise((resolve) => (answer = resolve));
    await due();
    const checking = runDurableObjectAlarm(workspaceStub());
    await vi.waitFor(() => expect(tokenRequests().some(({ body }) => new URLSearchParams(body).get("grant_type") === "refresh_token")).toBe(true));
    expect((await saveSso(administrator, { allowedGroups: "staff" })).status).toBe(200);
    answer();
    expect(await checking).toBe(true);
    expect(await statusOf(administrator, session.user.id)).toBe("active");
    const [{ refresh_due_at: dueAt }] = (await workspaceSql("SELECT refresh_due_at FROM identity_grants")) as [{ refresh_due_at: number }];
    expect(dueAt).toBeLessThanOrEqual(Date.now() + 5 * 60 * 1000);
    // Asked again by the card as it is, with the userinfo endpoint up, she's in a group it lets in.
    provider.userinfoDown = false;
    await due();
    expect(await runDurableObjectAlarm(workspaceStub())).toBe(true);
    expect(await statusOf(administrator, session.user.id)).toBe("active");
    expect(await signsIn(session)).toBe(true);
  });

  it("goes by no group a refresh says once the card's Client ID changes while the provider answers, as another app's word", async () => {
    const administrator = await setUpWithSso({ allowedGroups: "staff" });
    const session = await ssoSession(katherine);
    // Out of every group the card lets in, by the word of the app it's about to stop going by.
    provider.people.set(katherine.sub, { ...katherine, groups: ["visitors"] });
    let answer!: () => void;
    provider.refreshing = new Promise((resolve) => (answer = resolve));
    await due();
    const checking = runDurableObjectAlarm(workspaceStub());
    await vi.waitFor(() => expect(tokenRequests().some(({ body }) => new URLSearchParams(body).get("grant_type") === "refresh_token")).toBe(true));
    expect((await saveSso(administrator, { clientId: "another-app", clientSecret: "another-app-secret", allowedGroups: "staff" })).status).toBe(200);
    answer();
    expect(await checking).toBe(true);
    expect(await statusOf(administrator, session.user.id)).toBe("active");
  });

  it("goes by groups only when a refresh without an ID token says them, since the userinfo endpoint may leave them out", async () => {
    const administrator = await setUpWithSso({ allowedGroups: "staff" });
    const session = await ssoSession(katherine);
    provider.refreshWithoutIdToken = true;
    provider.people.set(katherine.sub, { ...katherine, groups: undefined });
    await due();
    expect(await runDurableObjectAlarm(workspaceStub())).toBe(true);
    expect(await signsIn(session)).toBe(true);
    provider.people.set(katherine.sub, { ...katherine, groups: ["visitors"] });
    await due();
    expect(await runDurableObjectAlarm(workspaceStub())).toBe(true);
    expect(await statusOf(administrator, session.user.id)).toBe("suspended");
  });

  it("never wakes for the checks a deployment's Memberful left waiting, which nothing does anymore", async () => {
    await setUp();
    await workspaceSql("INSERT INTO membership_checks (issuer, subject, queued_at, due_at) VALUES ('https://club.example.com', '7', 1, 1)");
    await workspaceSql("INSERT INTO membership_catch_ups (issuer, due_at) VALUES ('https://club.example.com', 1)");
    const next = await runInDurableObject(workspaceStub(), (workspace: Workspace) => (workspace as unknown as { store: WorkspaceStore }).store.nextDeliveryDue());
    // Either would be due since long ago, so the alarm would set itself again as soon as it ran, for good.
    expect(next).not.toBe(1);
  });

  it("stops asking a provider that hasn't answered for a day, ending the account's sessions without suspending anyone", async () => {
    const administrator = await setUpWithSso();
    const session = await ssoSession(katherine);
    provider.down = true;
    await due();
    expect(await runDurableObjectAlarm(workspaceStub())).toBe(true);
    expect(await signsIn(session)).toBe(true);
    const [{ refresh_failing_since: since }] = (await workspaceSql("SELECT refresh_failing_since FROM identity_grants")) as [{ refresh_failing_since: number }];
    expect(since).toBeGreaterThan(Date.now() - 60_000);
    await workspaceSql("UPDATE identity_grants SET refresh_failing_since = ?, refresh_due_at = ?", Date.now() - SSO_GIVE_UP_MS - 1, Date.now() - 1);
    expect(await runDurableObjectAlarm(workspaceStub())).toBe(true);
    expect(await signsIn(session)).toBe(false);
    expect(await refreshed()).toEqual([]);
    expect(await statusOf(administrator, session.user.id)).toBe("active");
  });

  it("counts an answer whose ID token doesn't check out as no answer, and forgets the failures once one does", async () => {
    await setUpWithSso();
    const session = await ssoSession(katherine);
    provider.signWith = forgedKey;
    await due();
    expect(await runDurableObjectAlarm(workspaceStub())).toBe(true);
    const failing = async () => ((await workspaceSql("SELECT refresh_failing_since FROM identity_grants")) as [{ refresh_failing_since: number | null }])[0].refresh_failing_since;
    expect(await failing()).not.toBeNull();
    expect(await signsIn(session)).toBe(true);
    provider.signWith = firstKey;
    await due();
    expect(await runDurableObjectAlarm(workspaceStub())).toBe(true);
    expect(await failing()).toBeNull();
  });

  it("keeps the refresh tokens, asking later, while the provider's secret no longer opens", async () => {
    await setUpWithSso();
    await ssoSession(katherine);
    const [before] = await refreshed();
    await due();
    const settings = await storedSettings();
    const sso = settings.sso as Record<string, unknown>;
    await workspaceSql("UPDATE accounts SET settings = ?", JSON.stringify({ ...settings, sso: { ...sso, client_secret: "not-a-sealed-secret" } }));
    await evictDurableObject(workspaceStub());
    // As if it weren't set up.
    expect((await bootstrap()).account).toMatchObject({ ssoJoin: false });
    // The Workspace, started afresh, may run its alarm for the overdue token itself.
    await runDurableObjectAlarm(workspaceStub());
    await vi.waitFor(async () => expect((await refreshed())[0]!.refresh_due_at).toBeGreaterThan(Date.now() + 59 * 60 * 1000));
    expect((await refreshed())[0]!.refresh_token).toBe(before!.refresh_token);
  });

  it("asks again in a few minutes while the provider doesn't answer", async () => {
    await setUpWithSso();
    const session = await ssoSession(katherine);
    const [before] = await refreshed();
    await due();
    provider.down = true;
    // A discovery document read within the hour is kept, so the token endpoint is what doesn't answer.
    expect(await runDurableObjectAlarm(workspaceStub())).toBe(true);
    const [after] = await refreshed();
    expect(after!.refresh_token).toBe(before!.refresh_token);
    expect(after!.refresh_due_at).toBeGreaterThan(Date.now() + 4 * 60 * 1000);
    expect(after!.refresh_due_at).toBeLessThan(Date.now() + 6 * 60 * 1000);
    expect(await signsIn(session)).toBe(true);
  });

  it("works end to end with a provider that sends no email address, lists groups by id and takes the app's secret only in the body", async () => {
    // As Commonsfield's core plans to be: a subject made for this app, a public name, groups by id, no address.
    const [chapter, other] = ["0mxg8a2k4b6c8d0e", "0mxg8a2k4b6c8d0f"];
    provider.discovery = { token_endpoint_auth_methods_supported: ["client_secret_post"] };
    const administrator = await setUpWithSso({ allowedGroups: chapter });
    const member: Person = { sub: "p7Qw2mZr9xLk4Tn8Vb3Hc6Jd1Fs5Ga0Ye2Ui4Oo7Pa", name: "Mary Jackson", groups: [chapter] };
    const response = await signInWithSso(member, { returnTo: "/rooms" });
    const me = await signedInAs(response);
    expect(locationOf(response)).toBe(`${origin}/welcome?return_to=%2Frooms`);
    expect(await workspaceSql("SELECT username, email_address, password_digest FROM users WHERE id = ?", me.id)).toEqual([
      { username: "maryjackson", email_address: null, password_digest: null },
    ]);
    expect(await workspaceSql("SELECT email_address FROM identities")).toEqual([{ email_address: null }]);
    const [exchange] = tokenRequests();
    expect(new URLSearchParams(exchange!.body).get("client_secret")).toBe(CLIENT_SECRET);
    // Someone in another group only is turned away.
    expect(locationOf(await signInWithSso({ sub: "q8Rx3nAs0yMl5Uo9Wc4Id7Ke2Gt6Hb1Zf3Vj5Pp8Qb", name: "Someone Else", groups: [other] }))).toBe(backToSignIn("membership"));
    // The hourly check goes by the ids too, without an address.
    const session = await ssoSession(member);
    provider.people.set(member.sub, { ...member, groups: [other] });
    await due();
    expect(await runDurableObjectAlarm(workspaceStub())).toBe(true);
    expect(await signsIn(session)).toBe(false);
    expect(await statusOf(administrator, me.id)).toBe("suspended");
  });
});

describe("Someone signed in on more than one device", () => {
  /** Signs Katherine in on a device of hers, from the provider's session `sid` there. */
  const onDevice = (sid: string | null): Promise<Session> => {
    provider.sid = sid;
    return ssoSession(katherine);
  };

  const signedIn = (...devices: Session[]) => Promise.all(devices.map(signsIn));
  const grants = () => workspaceSql("SELECT sid, refresh_failing_since FROM identity_grants ORDER BY rowid") as Promise<Array<{ sid: string | null; refresh_failing_since: number | null }>>;
  /** Since when the provider refuses her account, which her agents' keys go by, or null while it doesn't. */
  const refusedSince = async () => ((await workspaceSql("SELECT refresh_failing_since FROM identities WHERE subject = ?", katherine.sub)) as [{ refresh_failing_since: number | null }])[0].refresh_failing_since;

  /**
   * Has the Workspace ask about the sign-ins `where` names, by its own alarm: ending one's sessions wakes it
   * again at once, which only its own waits for the run before to finish, so that none asks twice at once.
   */
  const check = async (where = "TRUE") => {
    await workspaceSql(`UPDATE identity_grants SET refresh_due_at = ? WHERE refresh_due_at IS NOT NULL AND ${where}`, Date.now() - 1);
    await runInDurableObject(workspaceStub(), (_: Workspace, state) => state.storage.setAlarm(Date.now()));
    await vi.waitFor(async () => {
      const due = await workspaceSql("SELECT id FROM identity_grants WHERE refresh_due_at <= ?", Date.now());
      expect(due).toEqual([]);
    });
    // What the run goes on to do once it has settled them, which its next waits for.
    await runInDurableObject(workspaceStub(), (workspace: Workspace) => (workspace as unknown as { oneAtATime(change: () => Promise<void>): Promise<void> }).oneAtATime(async () => undefined));
  };

  const signOut = (session: Session) => api("/api/session", { method: "DELETE", headers: as(session) });
  /** The provider's sessions the Workspace asks about, leaving out those whose tokens wait for the others'. */
  const askedAbout = async () => ((await workspaceSql("SELECT sid FROM identity_grants WHERE refresh_due_at IS NOT NULL ORDER BY rowid")) as Array<{ sid: string | null }>).map(({ sid }) => sid);

  const sendLogout = async (claims: Record<string, unknown>) => {
    const token = await signed(firstKey, { iss: ISSUER, aud: CLIENT_ID, iat: now() + 1, jti: random(), events: { [BACKCHANNEL_LOGOUT]: {} }, ...claims }, { typ: "logout+jwt" });
    const body = new URLSearchParams({ logout_token: token }).toString();
    expect((await api(SSO_LOGOUT_PATH, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body })).status).toBe(200);
  };

  describe.each([
    ["with its logout delivered", true],
    ["with its logout lost, by the next check", false],
  ])("%s", (_, delivered) => {
    /** Ends the provider's sessions `sids`, as signing out of them there does, and has the Workspace ask. */
    async function endThere(...sids: string[]): Promise<void> {
      for (const sid of sids) {
        provider.ended.add(sid);
        if (delivered) await sendLogout({ sid });
      }
    }

    it.each([
      ["first", "second", 0],
      ["second", "first", 1],
    ])("is signed out on the %s by signing out there, and stays signed in on the %s", async (_, __, out) => {
      const administrator = await setUpWithSso();
      const devices = [await onDevice("laptop"), await onDevice("phone")];
      const sids = ["laptop", "phone"];
      const staying = 1 - out;
      await endThere(sids[out]!);
      if (delivered) expect(await signedIn(devices[out]!, devices[staying]!)).toEqual([false, true]);
      // Twice, since what one check keeps is what the next asks with.
      await check();
      await check();
      expect(await signedIn(devices[out]!, devices[staying]!, administrator)).toEqual([false, true, true]);
      expect(await askedAbout()).toEqual([sids[staying]]);
      expect(await refusedSince()).toBeNull();

      await endThere(sids[staying]!);
      await check();
      expect(await signedIn(...devices, administrator)).toEqual([false, false, true]);
      expect(await grants()).toEqual([]);
      expect(await refusedSince()).toEqual(expect.any(Number));
    });

    it("stays signed in on the one they sign out everywhere else from, and nowhere else", async () => {
      await setUpWithSso();
      const devices = [await onDevice("laptop"), await onDevice("phone"), await onDevice("tablet")];
      await endThere("laptop", "tablet");
      await check();
      await check();
      expect(await signedIn(...devices)).toEqual([false, true, false]);
      expect(await askedAbout()).toEqual(["phone"]);
    });

    it("is signed out on just the one whose session the provider ends, and nobody else is", async () => {
      await setUpWithSso();
      const devices = [await onDevice("laptop"), await onDevice("phone"), await onDevice("tablet")];
      provider.sid = "dorothys";
      const others = await ssoSession(dorothy);
      await endThere("phone");
      await check();
      expect(await signedIn(...devices, others)).toEqual([true, false, true, true]);
    });
  });

  it("is signed out everywhere once the provider removes them, and their account is refused only then", async () => {
    await setUpWithSso();
    const devices = [await onDevice("laptop"), await onDevice("phone")];
    provider.revoked.add(katherine.sub);
    await check("sid = 'laptop'");
    expect(await signedIn(...devices)).toEqual([false, true]);
    expect(await refusedSince()).toBeNull();
    await check();
    expect(await signedIn(...devices)).toEqual([false, false]);
    expect(await refusedSince()).toEqual(expect.any(Number));
  });

  it("has their account refused once they're removed, though the logout that says so ended every session first", async () => {
    await setUpWithSso();
    const devices = [await onDevice("laptop"), await onDevice("phone")];
    provider.revoked.add(katherine.sub);
    await sendLogout({ sub: katherine.sub });
    expect(await signedIn(...devices)).toEqual([false, false]);
    await check();
    expect(await grants()).toEqual([]);
    expect(await refusedSince()).toEqual(expect.any(Number));
  });

  it("loses nothing when a refresh in flight is refused because signing in again from the same session there replaced its token", async () => {
    await setUpWithSso();
    const [laptop, phone] = [await onDevice("laptop"), await onDevice("phone")];
    provider.replacing = true;
    let answer!: () => void;
    provider.refreshing = new Promise((resolve) => (answer = resolve));
    await workspaceSql("UPDATE identity_grants SET refresh_due_at = ? WHERE sid = 'laptop'", Date.now() - 1);
    const checking = runDurableObjectAlarm(workspaceStub());
    await vi.waitFor(() => expect(tokenRequests().some(({ body }) => new URLSearchParams(body).get("grant_type") === "refresh_token")).toBe(true));
    // The Workspace has asked with the old token, which the provider no longer takes once this signs in.
    const again = await onDevice("laptop");
    answer();
    expect(await checking).toBe(true);
    expect(await signedIn(laptop, phone, again)).toEqual([true, true, true]);
    // The new token took the old one's place, and answers for both of that session's sign-ins here.
    expect(await grants()).toEqual([{ sid: "laptop", refresh_failing_since: null }, { sid: "phone", refresh_failing_since: null }]);
    await check();
    expect(await signedIn(laptop, phone, again)).toEqual([true, true, true]);
    provider.ended.add("laptop");
    await check();
    expect(await signedIn(laptop, phone, again)).toEqual([false, true, false]);
  });

  it("keeps a token for each sign-in at a provider that names no session", async () => {
    await setUpWithSso();
    const devices = [await onDevice(null), await onDevice(null)];
    expect(await grants()).toEqual([{ sid: null, refresh_failing_since: null }, { sid: null, refresh_failing_since: null }]);
    // The provider forgets the first's, as once that device signs out there.
    provider.refreshTokens.delete([...provider.refreshTokens.keys()][0]!);
    await check();
    expect(await signedIn(...devices)).toEqual([false, true]);
  });

  it("is signed out where a sign-in came with no token only once the provider refuses the last there is", async () => {
    await setUpWithSso();
    const [laptop, phone] = [await onDevice("laptop"), await onDevice("phone")];
    provider.signInWithoutRefreshToken = true;
    const tablet = await onDevice("tablet");
    provider.ended.add("laptop");
    await check();
    expect(await signedIn(laptop, phone, tablet)).toEqual([false, true, true]);
    provider.ended.add("phone");
    await check();
    expect(await signedIn(laptop, phone, tablet)).toEqual([false, false, false]);
  });

  it("is signed out where their own sign-in link signed them in along with the device that showed it, and no other", async () => {
    await setUpWithSso();
    const [laptop, phone] = [await onDevice("laptop"), await onDevice("phone")];
    const { transferId } = (await (await api("/api/users/me/profile", { headers: as(laptop) })).json()) as ProfileAnswer;
    const opened = await api("/api/session/transfers", { method: "POST", body: JSON.stringify({ transferId }) });
    const tablet = { user: laptop.user, cookie: cookieOf(opened) };
    // Signing out here of the device that showed it leaves its token to answer for the other.
    expect((await api("/api/session", { method: "DELETE", headers: as(laptop) })).ok).toBe(true);
    await check();
    expect(await signedIn(phone, tablet)).toEqual([true, true]);
    provider.ended.add("laptop");
    await check();
    expect(await signedIn(phone, tablet)).toEqual([true, false]);
  });

  it("is signed out on just the one the provider hasn't answered for in a day", async () => {
    await setUpWithSso();
    const devices = [await onDevice("laptop"), await onDevice("phone")];
    provider.down = true;
    await workspaceSql("UPDATE identity_grants SET refresh_failing_since = ? WHERE sid = 'laptop'", Date.now() - SSO_GIVE_UP_MS - 1);
    await check();
    expect(await signedIn(...devices)).toEqual([false, true]);
    expect(await grants()).toEqual([{ sid: "phone", refresh_failing_since: expect.any(Number) }]);
    expect(await refusedSince()).toBeNull();
  });

  it("is asked about only by the sign-ins they still use, and once they've signed out of them all, by one", async () => {
    await setUpWithSso();
    const [laptop, phone] = [await onDevice("laptop"), await onDevice("phone")];
    await signOut(phone);
    await check();
    expect(await askedAbout()).toEqual(["laptop"]);
    const tablet = await onDevice("tablet");
    await signOut(laptop);
    await signOut(tablet);
    await check();
    await check();
    expect(await askedAbout()).toEqual(["tablet"]);
    expect(await refusedSince()).toBeNull();
  });

  it.each([
    ["phone", "laptop", "while still signed in here on the phone", false],
    ["laptop", "phone", "having signed out here on both", true],
  ])("is still vouched for once they sign out there on the %s, by the sign-in on the %s that they left only here, %s", async (out, left, _, everywhere) => {
    await setUpWithSso();
    const [phone, laptop] = [await onDevice("phone"), await onDevice("laptop")];
    await signOut(laptop);
    if (everywhere) await signOut(phone);
    await check();
    // What's asked about is the one that's about to go.
    expect(await askedAbout()).toEqual([out]);
    provider.ended.add(out);
    await check();
    await check();
    expect(await signedIn(phone, laptop)).toEqual([false, false]);
    expect(await askedAbout()).toEqual([left]);
    expect(await refusedSince()).toBeNull();
    // It's the last then, and its refusal is their account's.
    provider.ended.add(left);
    await check();
    expect(await grants()).toEqual([]);
    expect(await refusedSince()).toEqual(expect.any(Number));
  });

  it("leaves the tokens of only the latest five sign-ins they signed out of here, however many there were", async () => {
    await setUpWithSso();
    const staying = await onDevice("desk");
    for (const day of [1, 2, 3, 4, 5]) await signOut(await onDevice(`day ${day}`));
    provider.sid = "dorothys";
    await signOut(await ssoSession(dorothy));
    await check();
    expect((await grants()).map(({ sid }) => sid)).toEqual(["desk", "day 1", "day 2", "day 3", "day 4", "day 5", "dorothys"]);
    await signOut(await onDevice("day 6"));
    await check();
    expect((await grants()).map(({ sid }) => sid)).toEqual(["desk", "day 2", "day 3", "day 4", "day 5", "dorothys", "day 6"]);
    expect(await askedAbout()).toEqual(["desk", "dorothys"]);
    // Each is asked about in turn once the one they still used is refused, and the last of them vouches.
    for (const sid of ["desk", "day 6", "day 5", "day 4", "day 3"]) provider.ended.add(sid);
    for (let run = 0; run < 6; run++) await check();
    expect(await signsIn(staying)).toBe(false);
    expect(await askedAbout()).toEqual(["day 2", "dorothys"]);
    expect(await refusedSince()).toBeNull();
  });

  it("keeps the token of a sign-in they left here that they last signed in to again, rather than of an earlier one", async () => {
    await setUpWithSso();
    await onDevice("desk");
    await signOut(await onDevice("laptop"));
    for (const day of [1, 2, 3, 4, 5]) await signOut(await onDevice(`day ${day}`));
    await signOut(await onDevice("laptop"));
    await check();
    expect((await grants()).map(({ sid }) => sid).sort()).toEqual(["day 2", "day 3", "day 4", "day 5", "desk", "laptop"]);
  });

  it("is asked about by the sign-in they last signed in to again, once they've signed out of them all here", async () => {
    await setUpWithSso();
    await signOut(await onDevice("laptop"));
    await signOut(await onDevice("phone"));
    await signOut(await onDevice("laptop"));
    await check();
    expect(await askedAbout()).toEqual(["laptop"]);
  });

  it("gives up the token of a session the provider says ended before any that's still good, signed out of here or not", async () => {
    await setUpWithSso();
    await onDevice("desk");
    for (const day of [1, 2, 3, 4, 5]) await signOut(await onDevice(`day ${day}`));
    await check();
    // One they've signed out of here already, and one they haven't.
    await sendLogout({ sid: "day 4" });
    await signOut(await onDevice("day 6"));
    await check();
    expect((await grants()).map(({ sid }) => sid)).toEqual(["desk", "day 1", "day 2", "day 3", "day 5", "day 6"]);
    await onDevice("day 7");
    await sendLogout({ sid: "day 7" });
    await check();
    expect((await grants()).map(({ sid }) => sid)).toEqual(["desk", "day 1", "day 2", "day 3", "day 5", "day 6"]);
  });

  it("keeps a token from since the provider says its session ended, as a logout delivered late would name", async () => {
    await setUpWithSso();
    await onDevice("desk");
    await signOut(await onDevice("laptop"));
    for (const day of [1, 2, 3, 4]) await signOut(await onDevice(`day ${day}`));
    await sendLogout({ sid: "laptop", iat: now() - 5 * 60 });
    await signOut(await onDevice("day 5"));
    await signOut(await onDevice("laptop"));
    await sendLogout({ sid: "laptop", iat: now() - 5 * 60 });
    await check();
    expect((await grants()).map(({ sid }) => sid)).toContain("laptop");
  });

  it("gives the sign-ins they left a day of their own to be answered for, once the provider refuses one it hadn't answered for", async () => {
    await setUpWithSso();
    const [laptop, phone] = [await onDevice("laptop"), await onDevice("phone")];
    await signOut(laptop);
    await check();
    // It hadn't answered for the phone's for a day, and refuses it now, though the laptop's next try fails.
    await workspaceSql("UPDATE identity_grants SET refresh_failing_since = ? WHERE sid = 'phone'", Date.now() - SSO_GIVE_UP_MS - 1);
    provider.ended.add("phone");
    provider.silent.add("laptop");
    await check();
    expect(await signsIn(phone)).toBe(false);
    expect(await refusedSince()).toBeNull();
    const [left, ...rest] = await grants();
    expect(rest).toEqual([]);
    expect(left!.sid).toBe("laptop");
    expect(left!.refresh_failing_since).toBeGreaterThan(Date.now() - 60 * 1000);
  });

  it("isn't given another day by the sign-ins they left once the provider has gone one without answering", async () => {
    await setUpWithSso();
    const [laptop, phone] = [await onDevice("laptop"), await onDevice("phone")];
    await signOut(laptop);
    await check();
    expect(await askedAbout()).toEqual(["phone"]);
    provider.down = true;
    await workspaceSql("UPDATE identity_grants SET refresh_failing_since = ? WHERE sid = 'phone'", Date.now() - SSO_GIVE_UP_MS - 1);
    await check();
    await check();
    expect(await signsIn(phone)).toBe(false);
    expect(await grants()).toEqual([]);
    expect(await refusedSince()).toBeLessThan(Date.now() - SSO_GIVE_UP_MS);
  });

  it("is asked about again where they signed out here, once they sign in from there again without a new token", async () => {
    await setUpWithSso();
    const [laptop, phone] = [await onDevice("laptop"), await onDevice("phone")];
    await signOut(laptop);
    await check();
    expect(await askedAbout()).toEqual(["phone"]);
    provider.signInWithoutRefreshToken = true;
    const again = await onDevice("laptop");
    expect(await askedAbout()).toEqual(["laptop", "phone"]);
    provider.ended.add("laptop");
    await check();
    expect(await signedIn(again, phone)).toEqual([false, true]);
  });

  it("has a day for the provider to answer once they sign in again without a new token, whenever it last hadn't", async () => {
    await setUpWithSso();
    const [laptop, phone] = [await onDevice("laptop"), await onDevice("phone")];
    await workspaceSql("UPDATE identity_grants SET refresh_failing_since = ? WHERE sid = 'laptop'", Date.now() - SSO_GIVE_UP_MS - 1);
    await signOut(laptop);
    await check("sid = 'laptop'");
    provider.signInWithoutRefreshToken = true;
    const again = await onDevice("laptop");
    provider.silent.add("laptop");
    await check();
    expect(await signedIn(again, phone)).toEqual([true, true]);
  });

  it("who is removed with the logout lost is out on every device at each one's next check, and their agent with the last", async () => {
    const administrator = await setUpWithSso();
    const devices = [await onDevice("laptop"), await onDevice("phone")];
    expect((await api("/api/account/personal_agents", { method: "PATCH", headers: as(administrator), body: JSON.stringify({ limit: 1 }) })).status).toBe(200);
    const made = await api("/api/users/me/agents", { method: "POST", headers: as(devices[0]), body: JSON.stringify({ name: "Teapot" }) });
    const { key } = (await made.json()) as Required<PersonalAgentAnswer>;
    const agent = async () => (await api("/bot/rooms", { headers: { Authorization: `Bearer ${key}` } })).status;
    expect(await agent()).toBe(200);

    // Each is due within the hour, by the Workspace's own clock, and its alarm is set for the first.
    const dues = (await workspaceSql("SELECT refresh_due_at FROM identity_grants ORDER BY refresh_due_at")) as Array<{ refresh_due_at: number }>;
    expect(dues).toHaveLength(2);
    expect(dues[1]!.refresh_due_at).toBeLessThanOrEqual(Date.now() + 60 * 60 * 1000);
    expect(await runInDurableObject(workspaceStub(), (_: Workspace, state) => state.storage.getAlarm())).toBeLessThanOrEqual(dues[0]!.refresh_due_at);

    provider.revoked.add(katherine.sub);
    await check("sid = 'laptop'");
    expect([...(await signedIn(...devices)), await agent()]).toEqual([false, true, 200]);
    await check("sid = 'phone'");
    expect([...(await signedIn(...devices)), await agent()]).toEqual([false, false, 401]);
    expect(await signsIn(administrator)).toBe(true);
  });

  it("stays signed in everywhere when ending a sign-in's sessions fails, and it's asked about again in a few minutes", async () => {
    await setUpWithSso();
    const devices = [await onDevice("laptop"), await onDevice("phone")];
    provider.ended.add("laptop");
    await workspaceSql("UPDATE identity_grants SET refresh_due_at = ? WHERE sid = 'laptop'", Date.now() - 1);
    await runInDurableObject(workspaceStub(), async (workspace: Workspace) => {
      const { store } = workspace as unknown as { store: WorkspaceStore };
      const failing = vi.spyOn(store, "endRefusedGrant").mockRejectedValueOnce(new Error("The database is busy"));
      await expect(workspace.alarm()).rejects.toThrow("The database is busy");
      expect(failing).toHaveBeenCalledTimes(1);
    });
    expect(await signedIn(...devices)).toEqual([true, true]);
    const [{ refresh_due_at: dueAt }] = (await workspaceSql("SELECT refresh_due_at FROM identity_grants WHERE sid = 'laptop'")) as [{ refresh_due_at: number }];
    expect(dueAt).toBeGreaterThan(Date.now() + 4 * 60 * 1000);
  });

  /** Keeps Katherine's tokens as the Worker from before did: the last sign-in's, from the provider's session `sid`, with the account, and none with a session. */
  async function asBefore(sid: string): Promise<void> {
    await workspaceSql("UPDATE identities SET (refresh_token, refresh_due_at) = (SELECT refresh_token, refresh_due_at FROM identity_grants WHERE sid = ?)", sid);
    await workspaceSql("DELETE FROM identity_grants");
    await workspaceSql("UPDATE sessions SET identity_grant = NULL");
  }

  it.each([
    ["before it's moved", false],
    ["once it's moved", true],
  ])("stays signed in on the rest when signing in again replaces the one token kept from before, %s", async (_, moved) => {
    await setUpWithSso();
    const before = [await onDevice("laptop"), await onDevice("phone")];
    await asBefore("phone");
    provider.replacing = true;
    if (moved) await runInDurableObject(workspaceStub(), (workspace: Workspace) => workspace.alarm());
    const again = await onDevice("phone");
    await check();
    await check();
    expect(await signedIn(...before, again)).toEqual([true, true, true]);
    expect(await refusedSince()).toBeNull();
  });

  it("takes the one token kept from before for no other session's than the last sign-in's, though that has another since", async () => {
    await setUpWithSso();
    const [laptop, phone] = [await onDevice("laptop"), await onDevice("phone")];
    // A Worker from before signs them in on the phone again as the deploy ends: its token is with the account,
    // and neither session has a grant, but the phone's sign-in since the new one began has.
    await workspaceSql("UPDATE identities SET (refresh_token, refresh_due_at) = (SELECT refresh_token, refresh_due_at FROM identity_grants WHERE sid = 'phone')");
    await workspaceSql("DELETE FROM identity_grants WHERE sid = 'laptop'");
    await workspaceSql("UPDATE sessions SET identity_grant = NULL");
    await runInDurableObject(workspaceStub(), (workspace: Workspace) => workspace.alarm());
    expect((await grants()).map(({ sid }) => sid).sort()).toEqual(["phone", null].sort());
    expect(await signedIn(laptop, phone)).toEqual([true, true]);
  });

  /** Signs Katherine in from the provider's session `sid` as the Worker from before does: its token with the account, and no grant. */
  async function onDeviceBefore(sid: string): Promise<Session> {
    const signedInThen = await workspaceSql("SELECT id, refresh_token, refresh_due_at, kept_at FROM identity_grants WHERE sid = ?", sid);
    const session = await onDevice(sid);
    const [{ id }] = (await workspaceSql("SELECT id FROM sessions ORDER BY created_at DESC, id DESC LIMIT 1")) as [{ id: string }];
    await workspaceSql("UPDATE identities SET (refresh_token, refresh_due_at) = (SELECT refresh_token, refresh_due_at FROM identity_grants WHERE sid = ?)", sid);
    await workspaceSql("UPDATE sessions SET identity_grant = NULL WHERE id = ?", id);
    await workspaceSql("DELETE FROM identity_grants WHERE sid = ?1 AND NOT EXISTS (SELECT 1 FROM sessions WHERE identity_grant = identity_grants.id)", sid);
    for (const before of signedInThen as Array<{ id: string; refresh_token: string; refresh_due_at: number; kept_at: number }>) {
      await workspaceSql("UPDATE identity_grants SET refresh_token = ?, refresh_due_at = ?, kept_at = ? WHERE id = ?", before.refresh_token, before.refresh_due_at, before.kept_at, before.id);
    }
    return session;
  }

  const runAlarm = () => runInDurableObject(workspaceStub(), (workspace: Workspace) => workspace.alarm());

  it.each([
    ["phone", "laptop"],
    ["laptop", "phone"],
  ])("keeps both tokens when a Worker from before signs them in again after the first has moved, so signing out there on the %s leaves the %s", async (out, staying) => {
    await setUpWithSso();
    const devices: Record<string, Session> = { laptop: await onDeviceBefore("laptop") };
    await runAlarm();
    devices.phone = await onDeviceBefore("phone");
    await runAlarm();
    expect((await grants()).map(({ sid }) => sid).sort()).toEqual(["laptop", "phone"]);
    provider.ended.add(out);
    await check();
    expect(await signedIn(devices[out]!, devices[staying]!)).toEqual([false, true]);
    provider.ended.add(staying);
    await check();
    expect(await signsIn(devices[staying]!)).toBe(false);
  });

  it("keeps the later token when a Worker from before signs them in again from the same session there after the first has moved", async () => {
    await setUpWithSso();
    provider.replacing = true;
    const first = await onDeviceBefore("laptop");
    await runAlarm();
    const again = await onDeviceBefore("laptop");
    await runAlarm();
    expect((await grants()).map(({ sid }) => sid)).toEqual(["laptop"]);
    await check();
    expect(await signedIn(first, again)).toEqual([true, true]);
    provider.ended.add("laptop");
    await check();
    expect(await signedIn(first, again)).toEqual([false, false]);
  });

  it("leaves no token of an account that a Worker from before deleted while no provider is set up, either", async () => {
    const administrator = await setUpWithSso();
    const laptop = await onDevice("laptop");
    await workspaceSql("DELETE FROM sessions WHERE user_id = ?", laptop.user.id);
    await workspaceSql("DELETE FROM identities WHERE user_id = ?", laptop.user.id);
    expect((await api(SSO_SETTINGS_PATH, { method: "DELETE", headers: as(administrator) })).status).toBe(200);
    await check();
    expect(await grants()).toEqual([]);
  });

  it("leaves no token of an account that a Worker from before deleted, which knows nothing of them", async () => {
    await setUpWithSso();
    const [laptop, phone] = [await onDevice("laptop"), await onDevice("phone")];
    await signOut(laptop);
    await check();
    await workspaceSql("DELETE FROM sessions WHERE user_id = ?", phone.user.id);
    await workspaceSql("DELETE FROM identities WHERE user_id = ?", phone.user.id);
    const asked = tokenRequests().length;
    await check();
    expect(await grants()).toEqual([]);
    expect(tokenRequests()).toHaveLength(asked);
  });

  it("has the one token kept from before each sign-in kept its own answer for every session from then, and for none since", async () => {
    await setUpWithSso();
    const before = [await onDevice("laptop"), await onDevice("phone")];
    await asBefore("phone");
    const since = await onDevice("tablet");
    await workspaceSql("UPDATE identities SET refresh_due_at = ?", Date.now() - 1);
    expect(await runDurableObjectAlarm(workspaceStub())).toBe(true);
    expect(await signedIn(...before, since)).toEqual([true, true, true]);
    expect((await grants()).map(({ sid }) => sid)).toEqual(["phone", "tablet"]);
    expect(await workspaceSql("SELECT refresh_token, refresh_due_at, refresh_failing_since FROM identities")).toEqual([{ refresh_token: null, refresh_due_at: null, refresh_failing_since: null }]);

    provider.ended.add("phone");
    await check();
    expect(await signedIn(...before, since)).toEqual([false, false, true]);
    expect(await refusedSince()).toBeNull();
  });
});

describe("Connecting an existing account to single sign-on", () => {
  const backToProfile = (outcome: string) => `${origin}${PROFILE_PATH}?sso_connect=${outcome}`;

  async function startConnect(session: Session): Promise<{ params: Record<string, string>; cookie: string }> {
    const started = await api(SSO_CONNECT_PATH, { method: "POST", headers: as(session) });
    expect(started.status, await started.clone().text()).toBe(200);
    expect(started.headers.get("Cache-Control")).toBe("no-store");
    const { location } = (await started.json()) as SsoConnectStarted;
    const state = new URL(location).searchParams.get("state")!;
    return { params: { code: provider.authorize(location), state, iss: ISSUER }, cookie: cookieOf(started) };
  }

  async function connectAccount(session: Session, person: Person = provider.signingIn): Promise<Response> {
    provider.signingIn = person;
    const { params, cookie } = await startConnect(session);
    return callback(params, `${session.cookie}; ${cookie}`);
  }

  it("asks the provider for fresh consent with prompt=consent on Connect only, leaving regular SSO sign-in without prompt", async () => {
    await setUpWithSso();
    const graceSession = await joinAsGrace();

    const connectStarted = await api(SSO_CONNECT_PATH, { method: "POST", headers: as(graceSession) });
    expect(connectStarted.status, await connectStarted.clone().text()).toBe(200);
    const { location: connectLocation } = (await connectStarted.json()) as SsoConnectStarted;
    const connectUrl = new URL(connectLocation);
    expect(`${connectUrl.origin}${connectUrl.pathname}`).toBe(AUTHORIZE);
    expect(connectUrl.searchParams.get("prompt")).toBe("consent");

    const signInStarted = await page(ssoSignInPath("/rooms/1"));
    expect(signInStarted.status).toBe(302);
    const signInUrl = new URL(signInStarted.headers.get("Location")!);
    expect(signInUrl.searchParams.has("prompt")).toBe(false);
  });

  it("connects an existing member's account without altering it, lets them sign in with SSO even while ssoJoin is off, and shows connected on their profile", async () => {
    const administrator = await setUp();
    const graceSession = await joinAsGrace();
    expect((await profileOf(graceSession)).sso).toBeUndefined();

    // Set up the provider with joining off (`ssoJoin: false`): existing members can still connect.
    expect((await saveSso(administrator)).status).toBe(200);
    expect((await bootstrap()).signInWithSso).toBeNull();
    expect((await profileOf(graceSession)).sso).toEqual({ name: "Acme", connected: false });

    const done = await connectAccount(graceSession, gracesAccount);
    expect(done.status).toBe(302);
    expect(locationOf(done)).toBe(backToProfile("connected"));
    expect(done.headers.getSetCookie().some((c) => c.includes("sso_state=") && c.includes("Max-Age=0"))).toBe(true);

    // Existing profile fields and password stay intact; profile now shows connected; sign-in page now offers SSO.
    const after = await profileOf(graceSession);
    expect(after.name).toBe(grace.name);
    expect(after.emailAddress).toBe(grace.emailAddress);
    expect(after.password).toBe(true);
    expect(after.sso).toEqual({ name: "Acme", connected: true });
    expect((await bootstrap()).signInWithSso).toBe("Acme");
    expect(await identities()).toEqual([{ issuer: ISSUER, subject: gracesAccount.sub, user_id: graceSession.user.id }]);

    // Grace can now sign in via SSO into the same existing account, without creating a duplicate user.
    const usersBefore = await count("users");
    const signedIn = await signInWithSso(gracesAccount);
    expect((await signedInAs(signedIn)).id).toBe(graceSession.user.id);
    expect(await count("users")).toBe(usersBefore);
  });

  it("refuses connecting an account at the provider that is already linked to someone else here", async () => {
    const administrator = await setUpWithSso();
    const graceSession = await joinAsGrace();
    expect(locationOf(await connectAccount(administrator, katherine))).toBe(backToProfile("connected"));

    const stolen = await connectAccount(graceSession, katherine);
    expect(stolen.status).toBe(302);
    expect(locationOf(stolen)).toBe(backToProfile("taken"));
    expect(await identities()).toEqual([{ issuer: ISSUER, subject: katherine.sub, user_id: administrator.user.id }]);
  });

  it("refuses connecting a second account at the same provider, both before leaving and on a racing callback, while re-connecting the same subject is idempotent", async () => {
    const administrator = await setUpWithSso();
    const graceSession = await joinAsGrace();

    // Two tabs start Connect before either finishes.
    provider.signingIn = gracesAccount;
    const first = await startConnect(graceSession);
    provider.signingIn = katherine;
    const secondDifferent = await startConnect(graceSession);
    provider.signingIn = gracesAccount;
    const secondSame = await startConnect(graceSession);

    expect(locationOf(await callback(first.params, `${graceSession.cookie}; ${first.cookie}`))).toBe(backToProfile("connected"));
    // Once connected, starting again is refused cleanly at the API boundary.
    const again = await api(SSO_CONNECT_PATH, { method: "POST", headers: as(graceSession) });
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ error: SSO_CONNECT_OUTCOMES.already_connected });
    // A racing callback with a different subject is refused without replacing the link.
    expect(locationOf(await callback(secondDifferent.params, `${graceSession.cookie}; ${secondDifferent.cookie}`))).toBe(backToProfile("already_connected"));
    // A racing callback with the exact same subject succeeds idempotently.
    expect(locationOf(await callback(secondSame.params, `${graceSession.cookie}; ${secondSame.cookie}`))).toBe(backToProfile("connected"));
    expect(await identities()).toEqual([{ issuer: ISSUER, subject: gracesAccount.sub, user_id: graceSession.user.id }]);
  });

  it("refuses a callback when the browser signed out or switched to another user mid-flight", async () => {
    const administrator = await setUpWithSso();
    const graceSession = await joinAsGrace();

    provider.signingIn = gracesAccount;
    const forGrace = await startConnect(graceSession);
    // Callback arrives with Ada's session instead of Grace's: never links to Ada or Grace.
    const swapped = await callback(forGrace.params, `${administrator.cookie}; ${forGrace.cookie}`);
    expect(swapped.status).toBe(302);
    expect(locationOf(swapped)).toBe(backToProfile("failed"));
    expect(await identities()).toEqual([]);

    // Callback arrives signed out: sends back to sign in, links nothing.
    const signedOut = await startConnect(graceSession);
    const noSession = await callback(signedOut.params, signedOut.cookie);
    expect(noSession.status).toBe(302);
    expect(locationOf(noSession)).toBe(backToSignIn("failed"));
    expect(await identities()).toEqual([]);
  });

  it("refuses cross-site POSTs, unauthenticated POSTs, cancelled callbacks, and members outside allowedGroups", async () => {
    const administrator = await setUpWithSso({ allowedGroups: ["staff"] });
    const graceSession = await joinAsGrace();

    // Unauthenticated POST is refused.
    expect((await api(SSO_CONNECT_PATH, { method: "POST" })).status).toBe(401);
    // Cross-site POST is refused by /api/*'s CSRF guard.
    const crossSite = await api(SSO_CONNECT_PATH, { method: "POST", headers: { ...as(graceSession), Origin: "https://evil.example", "Sec-Fetch-Site": "cross-site" } });
    expect(crossSite.status).toBe(422);

    // Cancelled callback returns to profile with failed, not sign-in.
    provider.signingIn = gracesAccount;
    const cancelled = await startConnect(graceSession);
    const cancelAnswer = await callback({ state: cancelled.params.state!, error: "access_denied" }, `${graceSession.cookie}; ${cancelled.cookie}`);
    expect(cancelAnswer.status).toBe(302);
    expect(locationOf(cancelAnswer)).toBe(backToProfile("failed"));
    expect(await identities()).toEqual([]);

    // Non-admin non-invited member whose provider account is outside allowedGroups is refused.
    const outside = await connectAccount(graceSession, dorothy);
    expect(outside.status).toBe(302);
    expect(locationOf(outside)).toBe(backToProfile("membership"));
    expect(await identities()).toEqual([]);

    // An administrator can connect regardless of allowedGroups, matching sign-in rules.
    const adminDone = await connectAccount(administrator, dorothy);
    expect(adminDone.status).toBe(302);
    expect(locationOf(adminDone)).toBe(backToProfile("connected"));
  });

  it("refuses a connect callback if the provider's rules change before or while the provider answers", async () => {
    const administrator = await setUpWithSso();
    const graceSession = await joinAsGrace();
    provider.signingIn = gracesAccount;

    // Admin tightens allowedGroups while Grace is at the provider (before the callback runs):
    // callback reads the tighter rules and refuses on membership.
    const beforeCallback = await startConnect(graceSession);
    expect((await saveSso(administrator, { allowedGroups: "board" })).status).toBe(200);
    const tightened = await callback(beforeCallback.params, `${graceSession.cookie}; ${beforeCallback.cookie}`);
    expect(tightened.status).toBe(302);
    expect(locationOf(tightened)).toBe(backToProfile("membership"));
    expect(await identities()).toEqual([]);

    // Reset to open rules, then tighten allowedGroups mid-token-exchange so signInOutdated catches it.
    expect((await saveSso(administrator, { allowedGroups: "" })).status).toBe(200);
    let answer!: () => void;
    provider.exchanging = new Promise((resolve) => (answer = resolve));
    const inFlight = await startConnect(graceSession);
    const connecting = callback(inFlight.params, `${graceSession.cookie}; ${inFlight.cookie}`);
    await vi.waitFor(() => expect(tokenRequests().length).toBeGreaterThanOrEqual(2));
    expect((await saveSso(administrator, { allowedGroups: "board" })).status).toBe(200);
    answer();
    const stale = await connecting;
    expect(stale.status).toBe(302);
    expect(locationOf(stale)).toBe(backToProfile("failed"));
    expect(await identities()).toEqual([]);
  });
});
