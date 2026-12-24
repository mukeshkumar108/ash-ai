CREATE TABLE IF NOT EXISTS "AccountDeletion" (
  "userId" uuid PRIMARY KEY,
  "requestedAt" timestamp NOT NULL DEFAULT now(),
  "memoryErasedAt" timestamp
);
