-- Keep a matching running request, or the oldest queued request for a prompt.
WITH duplicate_runs AS (
  SELECT queued.id, (
    SELECT earlier.id
    FROM improvements AS earlier
    JOIN agent_runs AS active ON active.id = earlier.id
    WHERE earlier.prompt = queued.prompt
      AND (active.status = 'running' OR (active.status = 'queued' AND earlier.id < queued.id))
    ORDER BY (active.status = 'running') DESC, earlier.id
    LIMIT 1
  ) AS primary_id
  FROM improvements AS queued
  JOIN agent_runs AS pending ON pending.id = queued.id
  WHERE pending.status = 'queued'
)
UPDATE improvements
SET outcome = 'skipped',
    detail = 'Duplicate of Improve run #' || duplicate_runs.primary_id || '. The duplicate was skipped.',
    finished_at = CAST(unixepoch('subsec') * 1000 AS integer)
FROM duplicate_runs
WHERE improvements.id = duplicate_runs.id AND duplicate_runs.primary_id IS NOT NULL;
--> statement-breakpoint
UPDATE agent_runs
SET status = 'done'
WHERE status = 'queued' AND id IN (SELECT id FROM improvements WHERE outcome = 'skipped');
