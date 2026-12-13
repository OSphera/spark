-- The community's services (src/services-store.ts), kept by the Workspace (scope "workspace" in
-- src/migrations.ts): links an administrator lists in Community settings to the community's other
-- services, which members open from the rail's Services button, as JSON text that
-- parseCommunityServices in @ember/protocol/services takes. Null, as every workspace starts, lists none,
-- and so does anything stored that it refuses.
ALTER TABLE accounts ADD COLUMN services TEXT;
