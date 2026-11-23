# Live updates and recovery

## Minimal checkpoint

Apply a checked release from an independent build while OpenCode is streaming. A stable browser entry point loads the new UI, and a supervisor checks the replacement Fastify backend before switching traffic. Keep the agent host alive. The same tab keeps the Work Item and draft, both the UI and API change, and replay recovers all missed output once. Verify that a replacement that fails to start leaves the working release available.

Use Svipper to make, check and apply a change to its own Work Item page and a core API handler as the full checkpoint demonstration.

The browser can now build and accept compatible changes from a managed Svipper Work Item. The accepted Git revision is a local ref. Integration into the project branch remains part of the wider self-development milestone.

## Scheduled restart

Changes that require restarting services should wait for active turns to finish by default. Show the reason, hold new turns and preserve queued work. Resume after readiness checks. Offer **Restart now** and an optional interruption deadline. Cover SDK and dependency upgrades, incompatible internal contracts and storage migrations.
