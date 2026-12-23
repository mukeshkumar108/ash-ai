CREATE TABLE IF NOT EXISTS "FoodEntry" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "userId" uuid NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "eatenAt" timestamp NOT NULL,
  "mealType" varchar(16) NOT NULL,
  "title" varchar(200) NOT NULL,
  "note" text,
  "items" json NOT NULL,
  "photoPathname" varchar(300),
  "createdAt" timestamp NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "FoodEntry_user_eaten_idx" ON "FoodEntry" ("userId", "eatenAt");
--> statement-breakpoint
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "preferences" json;
