import { storedServices, type CommunityServices } from "@ember/protocol/services";
import type { Db } from "./db";

// The community's services as the Workspace keeps them (migrations/pk-0005_services.sql): one JSON
// column on the account, which the rail's Services button lists. Spark's own, apart from Ember's files.

export class ServicesStore {
  constructor(private readonly db: Db) {}

  /** The community's services, or none while there are none, or what's stored can't be read as a list. */
  async services(): Promise<CommunityServices> {
    const [row] = await this.db.all<{ services: string | null }>(`SELECT services FROM accounts LIMIT 1`);
    return storedServices(row?.services ?? null);
  }

  /**
   * Keeps `services` in place of those there were, as null while there are none and no invitation. It
   * leaves the account's `updated_at` alone, which versions its logo's address and the account the
   * Workspace remembers, as nothing either shows has changed.
   */
  async setServices(services: CommunityServices): Promise<void> {
    const none = services.services.length === 0 && services.invitation === null;
    await this.db.run(`UPDATE accounts SET services = ?`, none ? null : JSON.stringify(services));
  }
}
