import { useState } from "react";
import type { AccountSettings } from "@ember/protocol";
import { Switch } from "@/components/ui/switch";
import { useAccount } from "@/hooks/use-account";

// Spark: whether someone who joins gets a DM with everyone here, a row under Room order and permissions'
// switches, saved as it's flipped, as they are.

const LABEL = "Start a conversation with everyone when someone joins";

interface Props {
  /** Saves a switch, as the page saves its others, then calls `settled`. */
  saveSwitch: (settings: AccountSettings, settled: () => void) => void;
}

export function WelcomeConversationsRow({ saveSwitch }: Props) {
  const { welcomeConversations = true } = useAccount();
  // Where the switch was moved to, while that's saved.
  const [moved, setMoved] = useState<boolean | null>(null);
  const switchTo = (on: boolean) => {
    if (moved !== null) return;
    setMoved(on);
    saveSwitch({ welcomeConversations: on }, () => setMoved(null));
  };
  return (
    <div className="flex items-center gap-x-[1ch] gap-y-4">
      <div className="min-w-0 flex-1 text-start">
        <div>{LABEL}</div>
        <p id="welcome-conversations-description" className="text-[0.8em] text-muted-foreground max-md:text-[12px]">
          Best for small groups. Turn it off when many people will join. A change only affects people who join after it.
        </p>
      </div>
      <Switch checked={moved ?? welcomeConversations} onCheckedChange={switchTo} aria-label={LABEL} aria-describedby="welcome-conversations-description" />
    </div>
  );
}
