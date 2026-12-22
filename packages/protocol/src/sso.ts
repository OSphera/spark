// Single sign-on, with an OpenID Connect provider such as Zitadel, Okta, Entra ID, Google Workspace,
// Keycloak or Authentik: an administrator gives Ember the provider's issuer and the keys of the app they
// registered there on the Single sign-on card of workspace settings' Membership, through
// `/api/account/sso`, or the deployment gives them as secrets, and turns it on there. People then sign in
// at the provider, which sends their browser back to `SSO_CALLBACK_PATH`, and tells Ember when someone
// signs out or is removed there, at `SSO_LOGOUT_PATH`.

/**
 * The provider as the Single sign-on card shows it to administrators: where its issuer, app and secret
 * come from, the deployment's secrets `SSO_ISSUER`, `SSO_CLIENT_ID` and `SSO_CLIENT_SECRET`, which take
 * the place of any others, or the ones an administrator gave, and what the card sets besides.
 */
export interface SsoSettings {
  source: "secret" | "saved";
  /** The provider's issuer, as its discovery document names it, such as https://example.zitadel.cloud. */
  issuer: string;
  /** The ID of the app registered at the provider for Ember (its client ID). */
  clientId: string;
  /** What the sign-in page calls the provider: Sign in with `name`. */
  name: string;
  /** The scopes Ember asks for besides openid, profile, email and, when the provider has it, offline_access. */
  scopes: string[];
  /**
   * The claim of the ID token, or of the provider's userinfo, that lists someone's groups or roles, such
   * as `groups`, or Zitadel's `urn:zitadel:iam:org:project:roles`: a list of names, an object keyed by
   * them, or a single name.
   */
  groupsClaim: string;
  /** The groups that let someone in, or none to let in everyone the provider signs in. */
  allowedGroups: string[];
}

/**
 * What Set up single sign-on gives `PUT /api/account/sso`. The issuer, app and secret are left out while
 * the deployment's secrets give them, and the secret when the one kept stays.
 */
export interface SsoSetup {
  issuer?: string;
  clientId?: string;
  clientSecret?: string;
  name: string;
  scopes: string[];
  groupsClaim: string;
  allowedGroups: string[];
}

/** What `PUT /api/account/sso` answers once the provider's discovery document checks out: the provider as it is then. */
export interface SsoSaved {
  sso: SsoSettings;
}

/** What `DELETE /api/account/sso` answers: the provider as the deployment's secrets give it, if they do, or none, which turns single sign-on off. */
export interface SsoForgotten {
  sso: SsoSettings | null;
}

/** A field of Set up single sign-on, which a refusal can be about. */
export type SsoField = "issuer" | "clientId" | "clientSecret" | "name" | "scopes" | "groupsClaim" | "allowedGroups";

/** The longest issuer, client ID and secret Ember keeps, far longer than any provider's. */
export const MAX_ISSUER_LENGTH = 2048;
export const MAX_CLIENT_ID_LENGTH = 255;
export const MAX_CLIENT_SECRET_LENGTH = 1024;
/** The longest name the sign-in page's button shows. */
export const MAX_SSO_NAME_LENGTH = 40;
/** The most scopes, and groups, a provider is set up with, and the longest of each. */
export const MAX_SSO_SCOPES = 20;
export const MAX_SSO_GROUPS = 50;
export const MAX_SSO_TOKEN_LENGTH = 255;

/** What the sign-in page calls a provider that hasn't been given a name. */
export const DEFAULT_SSO_NAME = "SSO";
/** The claim that lists someone's groups, unless the card names another. */
export const DEFAULT_GROUPS_CLAIM = "groups";

/** Where the sign-in page's Sign in with goes, which sends the browser on to sign in at the provider, naming the page to come back to in `return_to`. */
export const SSO_SIGN_IN_PATH = "/auth/sso";
/** Where the provider sends the browser back to: the redirect URI the app registered there names. */
export const SSO_CALLBACK_PATH = "/auth/sso/callback";
/** Where the provider says that someone signed out or was removed there: the back-channel logout URI the app registered there names. */
export const SSO_LOGOUT_PATH = "/auth/sso/backchannel_logout";
/** Where Set up single sign-on saves the provider, and turning it off forgets it. */
export const SSO_SETTINGS_PATH = "/api/account/sso";

/**
 * Where an administrator makes the provider the only way in, Single sign-on only, with a `POST`, which
 * answers the account as it is then. Nothing here turns it off again: only the deployment's `SSO_ONLY` does.
 */
export const SSO_ONLY_PATH = "/api/account/sso/only";

/** Signing in with the provider, coming back to `returnTo`, a page of the workspace, once signed in, or home without one. */
export const ssoSignInPath = (returnTo: string | null) => (returnTo === null ? SSO_SIGN_IN_PATH : `${SSO_SIGN_IN_PATH}?return_to=${encodeURIComponent(returnTo)}`);

/**
 * Why signing in with the provider didn't sign anyone in, which the callback sends the browser back to
 * sign in with, as `?sso=`, and the sign-in page says.
 */
export const SSO_SIGN_IN_PROBLEMS = {
  /** The provider sent the browser back without a sign-in, or with one this browser didn't start, or didn't answer as it should. */
  failed: "Couldn't sign in with single sign-on. Try again.",
  /** The account at the provider isn't in any of the groups that let people in. */
  membership: "Your account doesn't have access to this workspace. Contact an administrator.",
  /**
   * Someone here has the email address the provider gives for someone new already: they're never
   * linked by it, so whoever has it signs in as they always have.
   */
  taken: "An account with your email address already exists. Sign in with your password instead.",
  /** The same, while single sign-on is the only way in, when nobody signs in with a password. */
  taken_only: "An account with your email address already exists. Contact an administrator.",
  /** Someone new signed in while an administrator has joining with single sign-on off. */

  off: "New members can't join with single sign-on.",
  /** The person the account is linked to was removed or banned, or tried too often. */
  refused: "Too many requests or unauthorized.",
  /** No provider is set up. */
  unavailable: "Single sign-on isn't set up. Contact an administrator.",
} as const;

export type SsoSignInProblem = keyof typeof SSO_SIGN_IN_PROBLEMS;

/** The query parameter that names a sign-in's problem. */
export const SSO_PROBLEM_PARAM = "sso";

/** The sign-in problem `value` names, if it names one. */
export const ssoProblemOf = (value: string | null): SsoSignInProblem | null =>
  value !== null && Object.hasOwn(SSO_SIGN_IN_PROBLEMS, value) ? (value as SsoSignInProblem) : null;

/**
 * Why a first password is refused to someone single sign-on signs in: it's their way in, and a password
 * that whoever holds their session could set would be another, which the provider removing them
 * wouldn't close.
 */
export const PASSWORD_WITH_SSO = "You sign in with single sign-on, so there's no password to set.";

/** Why single sign-on can't be turned on yet. */
export const SSO_SETUP_NEEDED = "Set up single sign-on first.";

/** Why anyone who tries another way in is turned away while single sign-on is the only one. */
export const SSO_SIGN_IN_NEEDED = "Sign in with single sign-on. It's the only way to sign in here.";
/** Why inviting someone by email is refused then. */
export const SSO_ONLY_INVITATIONS = "Single sign-on is the only way in, so invitations are off. Give people access at your provider.";
/** Why a session the provider didn't start can't make it the only way in: whoever did would be signed out, and might not get back in. */
export const SSO_ONLY_SIGN_IN_FIRST = "Sign in with single sign-on first, as an administrator, so you know you can get back in.";
/** Why it can't be turned on while the deployment's `SSO_ONLY` is off. */
export const SSO_ONLY_HELD_OFF = "This deployment has Single sign-on only turned off. Remove its SSO_ONLY secret first.";
/** Why the provider can't be removed, nor its issuer changed, while it's the only way in. */
export const SSO_ONLY_KEEPS_PROVIDER = "Single sign-on is the only way in, so its provider can't be removed or given another issuer.";

/** What the Single sign-on card tells anyone but an administrator. */
export const SSO_FORBIDDEN = "Only administrators can set up single sign-on";

/** Why Set up single sign-on's fields are refused before the provider is asked about them. */
export const ISSUER_REFUSED = "Enter your provider's issuer URL, like https://auth.example.com.";
export const CLIENT_ID_REFUSED = "Enter the Client ID from your provider.";
export const CLIENT_SECRET_REFUSED = "Enter the Client Secret from your provider.";
export const SSO_NAME_REFUSED = `Use ${MAX_SSO_NAME_LENGTH} characters or fewer.`;
export const SCOPES_REFUSED = `Enter up to ${MAX_SSO_SCOPES} scopes, separated by spaces.`;
export const GROUPS_CLAIM_REFUSED = "Enter a claim name without spaces, like groups.";
export const GROUPS_REFUSED = `Enter up to ${MAX_SSO_GROUPS} groups, one per line.`;

/** Why they're refused once the provider has been asked, or couldn't be. */
export const ISSUER_UNREACHABLE = "Couldn't reach your provider. Check the issuer URL and try again.";
export const ISSUER_MISMATCH = "This issuer URL doesn't match your provider's. Enter it exactly as your provider shows it.";
export const CLIENT_UNCHECKED = "Enter a Client ID and Client Secret first.";
export const ISSUER_UNSUPPORTED = "This provider doesn't support the authorization code flow with PKCE (S256).";

/** A scope, a group or a claim: some text without spaces or control characters, as long as Ember keeps. */
const isToken = (text: string) => text.length > 0 && text.length <= MAX_SSO_TOKEN_LENGTH && !/[\s\u0000-\u001f\u007f]/.test(text);

/** The words of `text`, apart by spaces, or the list as given, without blanks or repeats. */
function wordsOf(value: unknown, split: RegExp): string[] | null {
  const items = typeof value === "string" ? value.split(split) : Array.isArray(value) ? value : null;
  if (items === null || !items.every((item): item is string => typeof item === "string")) return null;
  return [...new Set(items.map((item) => item.trim()).filter((item) => item !== ""))];
}

/** The text `value` gives, trimmed, or undefined for none, or null when it isn't text. */
function textOf(value: unknown): string | undefined | null {
  if (value === undefined) return undefined;
  return typeof value === "string" ? value.trim() : null;
}

/**
 * What `PUT /api/account/sso` gives Ember, as Set up single sign-on sends it, or why it can't be a
 * provider's, on the field it's about. Whether the issuer, app and secret may be left out, and whether the
 * issuer is one Ember can reach, the Worker says.
 */
export function parseSsoSetup(data: unknown): SsoSetup | { error: string; field: SsoField } {
  const fields = (typeof data === "object" && data !== null && !Array.isArray(data) ? data : {}) as Record<string, unknown>;
  const [issuer, clientId, clientSecret, name, groupsClaim] = [fields.issuer, fields.clientId, fields.clientSecret, fields.name, fields.groupsClaim].map(textOf);
  if (issuer === null || (issuer !== undefined && (issuer.length > MAX_ISSUER_LENGTH || !/^https?:\/\/[^\s/?#]+[^\s?#]*$/i.test(issuer)))) {
    return { error: ISSUER_REFUSED, field: "issuer" };
  }
  if (clientId === null || clientId === "" || (clientId !== undefined && clientId.length > MAX_CLIENT_ID_LENGTH)) return { error: CLIENT_ID_REFUSED, field: "clientId" };
  if (clientSecret === null || (clientSecret !== undefined && clientSecret.length > MAX_CLIENT_SECRET_LENGTH)) return { error: CLIENT_SECRET_REFUSED, field: "clientSecret" };
  if (name === null || (name !== undefined && name.length > MAX_SSO_NAME_LENGTH)) return { error: SSO_NAME_REFUSED, field: "name" };
  if (groupsClaim === null || (groupsClaim !== undefined && groupsClaim !== "" && !isToken(groupsClaim))) return { error: GROUPS_CLAIM_REFUSED, field: "groupsClaim" };
  const scopes = fields.scopes === undefined ? [] : wordsOf(fields.scopes, /\s+/);
  if (scopes === null || scopes.length > MAX_SSO_SCOPES || !scopes.every(isToken)) return { error: SCOPES_REFUSED, field: "scopes" };
  const allowedGroups = fields.allowedGroups === undefined ? [] : wordsOf(fields.allowedGroups, /\n/);
  if (allowedGroups === null || allowedGroups.length > MAX_SSO_GROUPS || !allowedGroups.every((group) => group.length <= MAX_SSO_TOKEN_LENGTH)) {
    return { error: GROUPS_REFUSED, field: "allowedGroups" };
  }
  return {
    ...(issuer ? { issuer } : {}),
    ...(clientId ? { clientId } : {}),
    ...(clientSecret ? { clientSecret } : {}),
    name: name || DEFAULT_SSO_NAME,
    scopes,
    groupsClaim: groupsClaim || DEFAULT_GROUPS_CLAIM,
    allowedGroups,
  };
}
