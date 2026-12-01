ALTER TABLE `ord_connections` ADD `route_code` text;--> statement-breakpoint
CREATE INDEX `ord_connections_inbox` ON `ord_connections` (`owner`,`status`,`created`);--> statement-breakpoint
CREATE INDEX `ord_connections_outbox` ON `ord_connections` (`device_id`,`created`);--> statement-breakpoint
CREATE INDEX `ord_connections_shared` ON `ord_connections` (`requester`,`status`,`created`);--> statement-breakpoint
CREATE INDEX `ord_connections_expiry` ON `ord_connections` (`status`,`created`);--> statement-breakpoint
ALTER TABLE `ord_push_deliveries` ADD `created` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX `ord_push_delivery_subscription` ON `ord_push_deliveries` (`subscription_id`);--> statement-breakpoint
CREATE INDEX `ord_push_delivery_age` ON `ord_push_deliveries` (`created`);--> statement-breakpoint
CREATE INDEX `ord_accounts_player` ON `ord_accounts` (`player_id`);--> statement-breakpoint
CREATE INDEX `ord_codes_owner` ON `ord_code_routes` (`player_id`);--> statement-breakpoint
CREATE INDEX `ord_devices_player` ON `ord_devices` (`player_id`);--> statement-breakpoint
CREATE INDEX `games_host` ON `games` (`player0`);--> statement-breakpoint
CREATE INDEX `games_guest` ON `games` (`player1`);--> statement-breakpoint
CREATE INDEX `ord_limits_expiry` ON `ord_limits` (`expires`);--> statement-breakpoint
CREATE INDEX `ord_push_device_origin` ON `ord_push_subscriptions` (`device_id`,`origin`);--> statement-breakpoint
CREATE INDEX `ord_seats_hash` ON `ord_seats` (`seat_hash`);--> statement-breakpoint
INSERT OR IGNORE INTO ord_code_routes(code, player_id)
SELECT code, id FROM ord_players WHERE code IS NOT NULL;
--> statement-breakpoint
UPDATE ord_push_deliveries SET created=unixepoch() WHERE created=0;
