CREATE TABLE "players" (
	"name" text PRIMARY KEY,
	"state" jsonb NOT NULL,
	"pass_hash" text DEFAULT '' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
