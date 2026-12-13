import { useEffect, useRef, useState, type FormEvent } from "react";
import type { RoomIconName } from "@ember/protocol";
import {
  MAX_SERVICE_ADDRESS_LENGTH,
  MAX_SERVICE_LABEL_LENGTH,
  MAX_SERVICES,
  parseCommunityServices,
  SERVICES_SEEN_BY_EVERYONE,
  type CommunityServices,
  type ServiceStatus,
} from "@ember/protocol/services";
import { FIELD_INPUT, Field, SubmitButton } from "@/components/field";
import { useFlash } from "@/components/flash";
import { Link, NavArrowDown, NavArrowUp, Plus, Trash } from "@/components/icons/iconoir";
import { RoomIcon } from "@/components/icons/room-icon";
import { iconLabel } from "@/components/icons/room-icon-label";
import { useMounted } from "@/hooks/use-mounted";
import { ApiError, changeCommunityServices, fetchCommunityServices, isSignedOut } from "@/lib/api";
import { cn } from "@/lib/utils";
import { IconDialog, type IconDialogHandle } from "./icon-picker";
import { CHANGES_SAVED, PageHeading, Panel, SECTION_HEADING } from "./settings-page";

// Spark: Services, a section of its own in Custom styles, beside the rail's icons, where administrators
// list the community's other services, which the rail's Services button lists for every signed-in
// member (services-menu.tsx). With none, the rail has no such button.

/** A service as it's typed: `key` tells rows apart while they move. */
interface Row {
  key: number;
  label: string;
  href: string;
  status: ServiceStatus;
  icon: RoomIconName | null;
}

/** The list as it's typed. */
interface Draft {
  rows: Row[];
  invitation: string;
}

const SELECT = cn("w-full min-w-0 border outline-none dark:bg-input/30", FIELD_INPUT);
const INPUT = cn("w-full min-w-0 border placeholder:text-muted-foreground", FIELD_INPUT);
/** A small square button in a row: 36px, or 44px for fingers. */
const ROW_BUTTON =
  "inline-flex size-9 shrink-0 items-center justify-center rounded-[9px] border bg-background text-muted-foreground enabled:hover:bg-hover enabled:hover:text-foreground disabled:opacity-40 touch:size-11";
const BUTTON = "inline-flex min-h-11 items-center justify-center gap-[0.5em] rounded-[9px] border bg-background px-3.5 py-2.5 font-medium disabled:opacity-50";
const NOTE = "text-[0.8em] text-muted-foreground max-md:text-[12px]";

let nextKey = 0;

/** `services` as the form shows them. */
const draftOf = (services: CommunityServices): Draft => ({
  rows: services.services.map(({ label, href, status, icon }) => ({ key: nextKey++, label, href: href ?? "", status, icon })),
  invitation: services.invitation ?? "",
});

/** What the form sends: each row as typed, which the Worker checks again. */
const sentOf = ({ rows, invitation }: Draft) => ({
  services: rows.map(({ label, href, status, icon }) => ({ label, href: href.trim() || null, status, icon })),
  invitation: invitation.trim() || null,
});

interface Props {
  /** Says why loading or saving failed, as the workspace's alerts do. */
  onFailed: (error: unknown) => void;
}

/**
 * Services: up to `MAX_SERVICES` rows, each a name, an address, whether it's ready or coming soon, and an
 * icon from the icon pickers' catalog, which Up and Down put in order, then the address "Help build
 * these" goes to, if any, all saved together by its own Save changes, which the Worker checks too.
 * Shown only to administrators, as the page is; for anyone else it draws nothing.
 */
export function ServicesSettings({ onFailed }: Props) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const flash = useFlash();
  const mounted = useMounted();
  const dialog = useRef<IconDialogHandle>(null);

  useEffect(() => {
    let stopped = false;
    fetchCommunityServices().then(
      (services) => !stopped && setDraft(draftOf(services)),
      (error: unknown) => {
        if (stopped && !isSignedOut(error)) return;
        if (error instanceof ApiError && error.status === 403) return setForbidden(true);
        onFailed(error);
      },
    );
    return () => void (stopped = true);
  }, [onFailed]);

  if (forbidden) return null;
  const rows = draft?.rows ?? [];
  const busy = draft === null || saving;

  const changeRows = (change: (rows: Row[]) => Row[]) => {
    setDraft((draft) => draft && { ...draft, rows: change(draft.rows) });
    setRefusal(null);
  };
  const changeRow = (key: number, change: Partial<Row>) => changeRows((rows) => rows.map((row) => (row.key === key ? { ...row, ...change } : row)));
  const move = (index: number, by: -1 | 1) =>
    changeRows((rows) => {
      const moved = [...rows];
      [moved[index], moved[index + by]] = [moved[index + by]!, moved[index]!];
      return moved;
    });

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!draft) return;
    const sent = sentOf(draft);
    const refused = parseCommunityServices(sent);
    if (typeof refused === "string") return setRefusal(refused);
    setSaving(true);
    changeCommunityServices(refused).then(
      (services) => {
        if (!mounted.current) return;
        setSaving(false);
        setDraft(draftOf(services));
        flash("notice", CHANGES_SAVED);
      },
      (error: unknown) => {
        if (!mounted.current && !isSignedOut(error)) return;
        setSaving(false);
        if (error instanceof ApiError && error.status === 422) return setRefusal(error.message);
        onFailed(error);
      },
    );
  };

  return (
    // Headed as workspace settings' sections are.
    <Panel aria-labelledby="services-heading" aria-busy={draft === null} className="flex flex-col gap-6">
      <PageHeading id="services-heading" title="Services" className={SECTION_HEADING}>
        Link to your community’s other services, such as a calendar or a wiki. Members open them from Services in the left navigation, which shows once there’s
        one. {SERVICES_SEEN_BY_EVERYONE}
      </PageHeading>
      <form onSubmit={save} noValidate className="flex flex-col gap-6">
        {rows.length > 0 && (
          <ol className="flex flex-col gap-4">
            {rows.map((row, index) => {
              const name = row.label.trim() || `Service ${index + 1}`;
              return (
                <li key={row.key}>
                  <fieldset className="flex flex-col gap-3 rounded-[10px] border bg-surface px-[2ch] py-4 max-md:px-3">
                    <legend className="sr-only">{`Service ${index + 1}`}</legend>
                    <div className="grid grid-cols-2 gap-3 upto-600px:grid-cols-1">
                      <Field id={`service_${row.key}_label`} label="Name">
                        <input
                          id={`service_${row.key}_label`}
                          value={row.label}
                          maxLength={MAX_SERVICE_LABEL_LENGTH}
                          required
                          autoComplete="off"
                          disabled={busy}
                          onChange={(event) => changeRow(row.key, { label: event.target.value })}
                          className={INPUT}
                        />
                      </Field>
                      <Field id={`service_${row.key}_status`} label="Status">
                        <select
                          id={`service_${row.key}_status`}
                          value={row.status}
                          disabled={busy}
                          onChange={(event) => changeRow(row.key, { status: event.target.value as ServiceStatus })}
                          className={SELECT}
                        >
                          <option value="ready">Ready</option>
                          <option value="soon">Coming soon</option>
                        </select>
                      </Field>
                    </div>
                    <Field id={`service_${row.key}_href`} label={row.status === "ready" ? "Address" : "Address (optional while coming soon)"}>
                      <input
                        id={`service_${row.key}_href`}
                        type="url"
                        inputMode="url"
                        value={row.href}
                        maxLength={MAX_SERVICE_ADDRESS_LENGTH}
                        required={row.status === "ready"}
                        placeholder="https://"
                        autoComplete="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        disabled={busy}
                        onChange={(event) => changeRow(row.key, { href: event.target.value })}
                        className={INPUT}
                      />
                    </Field>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        aria-label={`Choose icon for ${name}`}
                        aria-haspopup="dialog"
                        disabled={busy}
                        onClick={(event) =>
                          dialog.current?.open({
                            icon: row.icon,
                            defaultIcon: null,
                            defaultLabel: "Default link",
                            apply: (icon) => changeRow(row.key, { icon }),
                            trigger: event.currentTarget,
                          })
                        }
                        className={cn(BUTTON, "min-h-9 px-2.5 py-1.5 text-sm touch:min-h-11")}
                      >
                        {row.icon ? <RoomIcon icon={row.icon} size={18} className="size-[18px]" /> : <Link className="size-[18px]" />}
                        <span>{row.icon ? iconLabel(row.icon, "navigation") : "Default icon"}</span>
                      </button>
                      <span className="ml-auto flex items-center gap-2">
                        <button type="button" aria-label={`Move ${name} up`} disabled={busy || index === 0} onClick={() => move(index, -1)} className={ROW_BUTTON}>
                          <NavArrowUp className="size-[18px]" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Move ${name} down`}
                          disabled={busy || index === rows.length - 1}
                          onClick={() => move(index, 1)}
                          className={ROW_BUTTON}
                        >
                          <NavArrowDown className="size-[18px]" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Remove ${name}`}
                          disabled={busy}
                          onClick={() => changeRows((rows) => rows.filter((each) => each.key !== row.key))}
                          className={ROW_BUTTON}
                        >
                          <Trash className="size-[17px]" />
                        </button>
                      </span>
                    </div>
                  </fieldset>
                </li>
              );
            })}
          </ol>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={busy || rows.length >= MAX_SERVICES}
            onClick={() => changeRows((rows) => [...rows, { key: nextKey++, label: "", href: "", status: "ready", icon: null }])}
            className={BUTTON}
          >
            <Plus className="size-[18px]" />
            Add a service
          </button>
          <span className={NOTE}>{`${rows.length} of ${MAX_SERVICES}`}</span>
        </div>
        <Field id="services_invitation" label="Invitation address (optional)">
          <input
            id="services_invitation"
            type="url"
            inputMode="url"
            value={draft?.invitation ?? ""}
            maxLength={MAX_SERVICE_ADDRESS_LENGTH}
            placeholder="https://"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            disabled={busy}
            aria-describedby="services-invitation-note"
            onChange={(event) => {
              const invitation = event.target.value;
              setDraft((draft) => draft && { ...draft, invitation });
              setRefusal(null);
            }}
            className={INPUT}
          />
        </Field>
        <p id="services-invitation-note" className={cn(NOTE, "-mt-4")}>
          Shown at the foot of the Services menu as “Help build these”. Addresses start with https://.
        </p>
        {refusal !== null && (
          <p role="alert" className={cn(NOTE, "text-negative wrap-anywhere")}>
            {refusal}
          </p>
        )}
        <IconDialog
          ref={dialog}
          context="navigation"
          title="Choose a service icon"
          description="Shown beside the service in the Services menu."
          group="Navigation icons"
        />
        {/* As General's: as wide as it needs, but at least 126px, at the form's end. */}
        <SubmitButton disabled={busy} className="w-auto min-w-[126px] self-end">
          Save changes
        </SubmitButton>
      </form>
    </Panel>
  );
}
