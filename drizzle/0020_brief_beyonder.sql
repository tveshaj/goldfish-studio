CREATE TABLE "mcp_kept_media" (
	"media_id" text PRIMARY KEY NOT NULL,
	"connection_id" uuid,
	"until" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mcp_notices" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "mcp_notices_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"connection_id" uuid NOT NULL,
	"text" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"delivered_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "mcp_publish_tokens" (
	"hash" text PRIMARY KEY NOT NULL,
	"connection_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"item_id" text,
	"payload" jsonb NOT NULL,
	"versions" jsonb NOT NULL,
	"review" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	CONSTRAINT "mcp_publish_tokens_kind" CHECK ("mcp_publish_tokens"."kind" in ('item', 'home'))
);
--> statement-breakpoint
CREATE TABLE "mcp_uploads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"connection_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"item_id" text,
	"link_hash" text,
	"media_id" text,
	"bytes" "bytea",
	"type" text,
	"size" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"uploaded_at" timestamp with time zone,
	"used_at" timestamp with time zone,
	CONSTRAINT "mcp_uploads_link_hash_unique" UNIQUE("link_hash"),
	CONSTRAINT "mcp_uploads_purpose" CHECK ("mcp_uploads"."purpose" in ('home_section', 'cover'))
);
--> statement-breakpoint
ALTER TABLE "mcp_connections" DROP CONSTRAINT "mcp_connections_scope";--> statement-breakpoint
ALTER TABLE "mcp_audit" ADD COLUMN "change" jsonb;--> statement-breakpoint
ALTER TABLE "mcp_kept_media" ADD CONSTRAINT "mcp_kept_media_connection_id_mcp_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."mcp_connections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_notices" ADD CONSTRAINT "mcp_notices_connection_id_mcp_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."mcp_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_publish_tokens" ADD CONSTRAINT "mcp_publish_tokens_connection_id_mcp_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."mcp_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_uploads" ADD CONSTRAINT "mcp_uploads_connection_id_mcp_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."mcp_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mcp_notices_pending" ON "mcp_notices" USING btree ("connection_id","delivered_at");--> statement-breakpoint
ALTER TABLE "mcp_connections" ADD CONSTRAINT "mcp_connections_scope" CHECK ("mcp_connections"."scope" in ('goldfish:read', 'goldfish:draft', 'goldfish:publish'));