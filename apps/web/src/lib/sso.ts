import {
  SSO_CONNECT_OUTCOMES,
  SSO_CONNECT_PARAM,
  SSO_PROBLEM_PARAM,
  SSO_SIGN_IN_PROBLEMS,
  ssoConnectOutcomeOf,
  ssoProblemOf,
  type SsoConnectOutcome,
} from "@ember/protocol/sso";

// Why signing in with single sign-on didn't sign anyone in, as the Worker's callback names it in the
// address it sends the browser back to sign in with (`?sso=`), as `lib/joining.ts` has a way to join's.
// The sign-in page says so. The profile page does the same for connecting an existing account (`?sso_connect=`).

/** What the sign-in page says about why signing in with single sign-on came back to it, if its address says. */
export function ssoProblemOnArrival(): string | null {
  const problem = ssoProblemOf(new URLSearchParams(location.search).get(SSO_PROBLEM_PARAM));
  return problem && SSO_SIGN_IN_PROBLEMS[problem];
}

/** Takes it out of this page's address, so that it's said once, not again on reload. */
export function forgetSsoProblem(): void {
  const params = new URLSearchParams(location.search);
  if (!params.has(SSO_PROBLEM_PARAM)) return;
  params.delete(SSO_PROBLEM_PARAM);
  const search = params.toString();
  history.replaceState(history.state, "", `${location.pathname}${search ? `?${search}` : ""}${location.hash}`);
}

/** What the profile page says after returning from connecting single sign-on, if its address says. */
export function ssoConnectOutcomeOnArrival(): { outcome: SsoConnectOutcome; message: string } | null {
  const outcome = ssoConnectOutcomeOf(new URLSearchParams(location.search).get(SSO_CONNECT_PARAM));
  return outcome && { outcome, message: SSO_CONNECT_OUTCOMES[outcome] };
}

/** Takes the single sign-on connect outcome out of this page's address, so that it's said once. */
export function forgetSsoConnectOutcome(): void {
  const params = new URLSearchParams(location.search);
  if (!params.has(SSO_CONNECT_PARAM)) return;
  params.delete(SSO_CONNECT_PARAM);
  const search = params.toString();
  history.replaceState(history.state, "", `${location.pathname}${search ? `?${search}` : ""}${location.hash}`);
}
