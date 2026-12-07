CREATE TABLE "analytics_events" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "analytics_events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"kind" text NOT NULL,
	"visitor" text NOT NULL,
	"visit" uuid NOT NULL,
	"path" text NOT NULL,
	"referrer" text,
	"country" text,
	"target" text,
	CONSTRAINT "analytics_events_kind" CHECK ("analytics_events"."kind" in ('pageview', 'link')),
	CONSTRAINT "analytics_events_target" CHECK (("analytics_events"."kind" = 'link') = ("analytics_events"."target" is not null))
);
--> statement-breakpoint
CREATE INDEX "analytics_events_created_at" ON "analytics_events" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "analytics_events_visitor" ON "analytics_events" USING btree ("visitor","created_at");