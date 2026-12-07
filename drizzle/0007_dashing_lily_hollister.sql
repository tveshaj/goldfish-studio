CREATE TABLE "studio_account" (
	"id" integer PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"username" text NOT NULL,
	"email" text NOT NULL,
	"password_hash" text NOT NULL,
	CONSTRAINT "studio_account_username_unique" UNIQUE("username"),
	CONSTRAINT "studio_account_singleton" CHECK ("studio_account"."id" = 1)
);
