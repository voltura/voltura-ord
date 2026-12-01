import { sqliteTable, text, integer, primaryKey, index } from "drizzle-orm/sqlite-core";

// A complete snapshot (including history) is updated with one compare-and-swap.
export const games = sqliteTable("games", {
  id: text("id").primaryKey(),
  version: integer("version").notNull(),
  state: text("state").notNull(),
  player0: text("player0").notNull(),
  player1: text("player1"),
  invitation: text("invitation").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, t => [index("games_host").on(t.player0), index("games_guest").on(t.player1)]);

export const players=sqliteTable("ord_players",{id:text("id").primaryKey(),code:text("code").unique()});
export const codeRoutes=sqliteTable("ord_code_routes",{code:text("code").primaryKey(),playerId:text("player_id").notNull()},
  t=>[index("ord_codes_owner").on(t.playerId)]);
export const devices=sqliteTable("ord_devices",{id:text("id").primaryKey(),playerId:text("player_id").notNull()},
  t=>[index("ord_devices_player").on(t.playerId)]);
export const accounts=sqliteTable("ord_accounts",{id:text("id").primaryKey(),playerId:text("player_id").notNull()},
  t=>[index("ord_accounts_player").on(t.playerId)]);
export const seats=sqliteTable("ord_seats",{playerId:text("player_id").notNull(),seatHash:text("seat_hash").notNull()},
  t=>[primaryKey({columns:[t.playerId,t.seatHash]}),index("ord_seats_hash").on(t.seatHash)]);
export const links=sqliteTable("ord_links",{id:text("id").primaryKey(),seatHash:text("seat_hash").notNull(),kind:text("kind").notNull(),gameId:text("game_id").notNull()});
export const connections=sqliteTable("ord_connections",{
  id:text("id").primaryKey(),owner:text("owner").notNull(),requester:text("requester").notNull(),deviceId:text("device_id").notNull(),
  name:text("name").notNull(),status:text("status").notNull(),created:integer("created").notNull(),routeCode:text("route_code"),
},t=>[index("ord_connections_inbox").on(t.owner,t.status,t.created),index("ord_connections_outbox").on(t.deviceId,t.created),
  index("ord_connections_shared").on(t.requester,t.status,t.created),index("ord_connections_expiry").on(t.status,t.created)]);
export const limits=sqliteTable("ord_limits",{id:text("id").primaryKey(),count:integer("count").notNull(),expires:integer("expires").notNull()},
  t=>[index("ord_limits_expiry").on(t.expires)]);
export const pushSubscriptions=sqliteTable("ord_push_subscriptions",{
  id:text("id").primaryKey(),deviceId:text("device_id").notNull(),origin:text("origin").notNull(),subscription:text("subscription").notNull(),
},t=>[index("ord_push_device_origin").on(t.deviceId,t.origin)]);
export const pushDeliveries=sqliteTable("ord_push_deliveries",{
  eventId:text("event_id").notNull(),subscriptionId:text("subscription_id").notNull(),created:integer("created").notNull().default(0),
},t=>[primaryKey({columns:[t.eventId,t.subscriptionId]}),index("ord_push_delivery_subscription").on(t.subscriptionId),
  index("ord_push_delivery_age").on(t.created)]);
