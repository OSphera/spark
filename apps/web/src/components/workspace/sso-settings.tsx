import { useState } from "react";
import type { SsoSettings } from "@ember/protocol/sso";
import { Switch } from "@/components/ui/switch";
import { useMounted } from "@/hooks/use-mounted";
import { forgetSso, isSignedOut } from "@/lib/api";
import { cn } from "@/lib/utils";
import { BUTTON } from "./email-settings";

// The Single sign-on card in Membership's ways to join: an administrator lets the people an OpenID
// Connect provider signs in join and sign in with their accounts there, once Set up single sign-on
// (`SsoSetup`) has the provider's issuer and the keys of the app registered there, or the deployment's
// secrets give them. Turning it on before then opens the setup, as switches open setup that's missing,
// as the project's owner asked (2026-10-26), and goes on once it's saved. Laid out as the other ways'
// cards are, with Change settings and Remove under its switch, then Single sign-on only, which makes the
// provider the only way in. Only the deployment turns that off again, so its switch asks first and then
// stays on.

/** What removing the provider asks first, since it turns single sign-on off. */
export const CONFIRM_FORGET_SSO =
  "Remove single sign-on? No one will be able to sign in with your provider until you set it up again.";

/** What turning on Single sign-on only asks first, since no one can turn it off here. */
export const CONFIRM_SSO_ONLY =
  "Make single sign-on the only way in? Everyone who signed in another way is signed out now, and can't sign in again with a password, a link or an invitation. You can't turn this off here: it takes setting the SSO_ONLY secret to off where Spark is deployed.";

const NOTE = "text-[0.8em] text-muted-foreground max-md:text-[12px]";

interface Props {
  /** The provider, once it's set up, or null while it isn't. */
  sso: SsoSettings | null;
  /** Where Single sign-on's switch is: where it was moved to while that's saved, or else where the workspace has it. */
  checked: boolean;
  onCheckedChange: (on: boolean) => void;
  /** Why the switch can't be moved while another way to join is on, said in place of what it does, or null. */
  setAside?: string | null;
  /** Opens Set up single sign-on, calling `then`, if given, once it closes with the provider saved. */
  onSetUp: (then?: () => void) => void;
  /** Shows the provider as removing it left it: the deployment's secrets', if they give one. */
  onForgotten: (sso: SsoSettings | null) => void;
  /** Whether the provider is the only way in. */
  only: boolean;
  /** Makes it the only way in, then calls `settled`, whether it did or not. */
  onOnly: (settled: () => void) => void;
  /** Says why removing it failed, as the workspace's alerts do. */
  onFailed: (error: unknown) => void;
}

/**
 * Single sign-on, for administrators: its switch, then, once the provider is set up, which one it is,
 * Change settings, and Remove, unless the deployment's secrets give it or it's the only way in, and
 * Single sign-on only.
 */
export function SingleSignOnSettings({ sso, checked, onCheckedChange, setAside = null, onSetUp, onForgotten, only, onOnly, onFailed }: Props) {
  const [turningOnly, setTurningOnly] = useState(false);
  const [forgetting, setForgetting] = useState(false);
  const mounted = useMounted();
  // On without a provider, as once the deployment's secrets that gave it are gone, which only turning it off mends.
  const broken = sso === null && checked;

  const switchTo = (on: boolean) => {
    if (on && sso === null) return onSetUp(() => onCheckedChange(true));
    onCheckedChange(on);
  };

  const forget = () => {
    if (!confirm(CONFIRM_FORGET_SSO)) return;
    setForgetting(true);
    forgetSso().then(
      (sso) => {
        onForgotten(sso);
        if (mounted.current) setForgetting(false);
      },
      (error: unknown) => {
        if (!mounted.current && !isSignedOut(error)) return;
        setForgetting(false);
        onFailed(error);
      },
    );
  };

  const turnOnOnly = () => {
    if (only || turningOnly || !confirm(CONFIRM_SSO_ONLY)) return;
    setTurningOnly(true);
    onOnly(() => mounted.current && setTurningOnly(false));
  };

  return (
    <section aria-labelledby="sso-heading" className="flex flex-col gap-3 rounded-[10px] border bg-surface px-[2ch] py-4 text-start max-md:px-3">
      <div className="flex items-center gap-x-[1ch] gap-y-4">
        <div className="min-w-0 flex-1">
          <h3 id="sso-heading" className={cn("text-base font-semibold", setAside !== null && "text-muted-foreground")}>
            Single sign-on
          </h3>
          <p id="sso-description" className={cn(NOTE, broken && "text-negative")}>
            {broken ? (
              "No provider is set up, so no one can sign in with single sign-on. Turn it off, then on again to set it up."
            ) : setAside !== null ? (
              setAside
            ) : sso === null ? (
              "Let people join and sign in with Okta, Entra ID, Google Workspace, or another identity provider."
            ) : (
              <>
                People sign in at <strong className="wrap-anywhere">{sso.issuer}</strong> using the <em>Sign in with {sso.name}</em> button.
                {sso.allowedGroups.length > 0 && " Only allowed groups have access."}
                {" When this is off, new people can't join, but members can still sign in."}
              </>
            )}
          </p>
        </div>
        <Switch
          checked={checked}
          onCheckedChange={switchTo}
          disabled={setAside !== null || forgetting}
          aria-labelledby="sso-heading"
          aria-describedby="sso-description"
        />
      </div>
      {/* Setting it up by the switch turns it on as that's saved. This way it stays off, so that the people here can connect before anyone new joins with it. */}
      {sso === null && !checked && setAside === null && (
        <div className="flex">
          <button type="button" onClick={() => onSetUp()} className={BUTTON}>
            Set up, and leave off
          </button>
        </div>
      )}
      {sso !== null && setAside === null && (
        <div className="flex flex-wrap gap-2.5">
          <button type="button" onClick={() => onSetUp()} disabled={forgetting} className={BUTTON}>
            Change settings
          </button>
          {sso.source === "saved" && !only && (
            <button type="button" onClick={forget} disabled={forgetting} className={BUTTON}>
              Remove
            </button>
          )}
        </div>
      )}
      {sso !== null && setAside === null && (
        <div className="flex items-center gap-x-[1ch] gap-y-4 border-t pt-3">
          <div className="min-w-0 flex-1">
            <h4 id="sso-only-heading" className="font-semibold">
              Single sign-on only
            </h4>
            <p id="sso-only-description" className={NOTE}>
              {only
                ? "Everyone signs in at your provider, and no other way in works. To turn this off, set the SSO_ONLY secret to off where Spark is deployed."
                : "Make your provider the only way in. Passwords, links, invitations and guests stop working, and only your deployment can turn this off again."}
            </p>
          </div>
          <Switch checked={only || turningOnly} onCheckedChange={turnOnOnly} disabled={only || turningOnly} aria-labelledby="sso-only-heading" aria-describedby="sso-only-description" />
        </div>
      )}
    </section>
  );
}
