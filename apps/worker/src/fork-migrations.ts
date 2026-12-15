import sentVia from "../migrations/pk-0001_sent_via.sql";
import personalAgents from "../migrations/pk-0002_personal_agents.sql";
import playGifs from "../migrations/pk-0003_play_gifs.sql";
import roomOwners from "../migrations/pk-0004_room_owners.sql";
import services from "../migrations/pk-0005_services.sql";
import firstReading from "../migrations/pk-0006_first_reading.sql";
import identityGrants from "../migrations/pk-0007_identity_grants.sql";
import type { Migration } from "./migrations";

// This fork's own migrations, oldest first, which migrations.ts adds to the end of MIGRATIONS.
// docs/fork-migrations.md says why they're named pk-NNNN and not numbered with Ember's, and what one
// may and may not do. In short: add columns and tables of our own, depend on nothing but what Ember's
// migrations make, and never change one that has been deployed.
export const FORK_MIGRATIONS: Migration[] = [
  { name: "pk-0001_sent_via.sql", scope: "room", sql: sentVia },
  { name: "pk-0002_personal_agents.sql", scope: "workspace", sql: personalAgents },
  { name: "pk-0003_play_gifs.sql", scope: "workspace", sql: playGifs },
  { name: "pk-0004_room_owners.sql", scope: "workspace", sql: roomOwners },
  { name: "pk-0005_services.sql", scope: "workspace", sql: services },
  { name: "pk-0006_first_reading.sql", scope: "room", sql: firstReading },
  { name: "pk-0007_identity_grants.sql", scope: "workspace", sql: identityGrants },
];
