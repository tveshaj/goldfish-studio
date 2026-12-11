CREATE TABLE "private_passwords" (
	"book_id" text NOT NULL,
	"chapter_id" text NOT NULL,
	"password" text NOT NULL,
	"key" uuid DEFAULT gen_random_uuid() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "private_passwords_book_id_chapter_id_pk" PRIMARY KEY("book_id","chapter_id"),
	CONSTRAINT "private_passwords_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "unlock_attempts" (
	"id" serial PRIMARY KEY NOT NULL,
	"ip" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "unlock_attempts_at" ON "unlock_attempts" USING btree ("at");