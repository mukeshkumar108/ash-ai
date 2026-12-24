CREATE TABLE IF NOT EXISTS "CheckIn" (
  "userId" uuid PRIMARY KEY REFERENCES "User"("id") ON DELETE cascade,
  "enabled" boolean NOT NULL DEFAULT false,
  "at" varchar(5) NOT NULL DEFAULT '08:00',
  "timeZone" varchar(64) NOT NULL DEFAULT 'Europe/London',
  "pushToken" varchar(200),
  "lastSentOn" varchar(10),
  "recent" json NOT NULL DEFAULT '[]'
);
