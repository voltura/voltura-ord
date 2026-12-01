# Voltura Ord · 250 verified fixes and improvements

This audit covers the playable app, the product page and their development and release tooling. Each numbered item describes a change to an observable result, a resource cost or a recovery path.

| Area | Items |
| --- | ---: |
| Rules, drafts and dictionary | 27 |
| Games, accounts and database | 51 |
| Game interface | 52 |
| Notifications and device controls | 40 |
| Build, local development and connectors | 34 |
| Product page and Pages publishing | 30 |
| App layout, assets and recovery | 16 |
| **Total** | **250** |

## Verification

The production build, TypeScript, ESLint, 57 unit tests, the game/player/push HTTP suites and the two-player Chrome journey passed locally. A fresh D1 database accepted all five migrations. Reapplying them reported no pending migrations. Chromium reported zero automated accessibility violations on the six app views tested and on the product page. Physical push delivery and hosted account sign-in were simulated. Changes were verified locally.

The local engine benchmark alternated old and new implementations across five runs and compared the median. On Node 26.13.1, 20,000 dictionary lookups took 43 ms, down from 746 ms. Dealing 1,000 games took 25 ms, down from 111 ms. Applying 2,500 passes against 60 prior moves took 5 ms, down from 503 ms. These are CPU timings on the verification machine.

## Rules, drafts and dictionary

The rule and draft suites cover scoring, retry identity, restoration and dictionary membership. All 709,193 production words were verified against the original canonical digest. A separate seeded comparison of 10,000 board/rack/placement combinations matched the original scores and resulting boards on 1,163 legal moves and the rejection categories on the other 8,837. [Rules](../lib/game.ts) · [Drafts](../lib/draft.ts) · [Dictionary](../lib/dictionary.ts) · [Importer](../scripts/import-dictionary.py) · [Rule tests](../tests/game.test.ts) · [Draft tests](../tests/draft.test.ts)

1. The random-number helper rejects unsupported bounds. Previously an out-of-range value could hang a caller or yield NaN.
2. Dealing batches secure random values for the bag shuffle, preserving unbiased draws while avoiding a cryptographic call per swap.
3. Applying a turn copies only the state it changes. A pass previously deep-cloned the entire board and move history.
4. Scoring traverses the main word once. Eight newly placed tiles previously caused up to eight traversals of that word.
5. For a vertical move, the preview, history and notification now identify the played word before its crosswords.
6. Crosswords and affected cells now appear in board reading order regardless of the order in which the player placed the tiles.
7. Gap errors identify the empty squares the player needs to fill.
8. An opening move away from the star now identifies the required center square.
9. When two crosswords have the same invalid spelling, the error names it once and still identifies every affected square.
10. When a move forms the same spelling twice, it performs one dictionary lookup and scores both physical words.
11. A joker accepts letters from the printed alphabet. Unicode characters that uppercase into a different alphabet’s letter can no longer substitute for one.
12. Two players can no longer create new moves with the same history ID, which previously collided in history rendering and notifications.
13. Replaying an existing move ID with a different operation no longer acknowledges a move that was never made.
14. A malformed entry in a saved draft no longer prevents the remaining valid tiles from being restored.
15. Restoring a normal tile discards a stored letter override that could make the displayed word differ from the scored word.
16. A saved blank with no valid letter returns to the rack, freeing its square.
17. Lowercase and decomposed Swedish letters on saved jokers now display in the same canonical form used for scoring.
18. A dictionary query containing an entry separator no longer matches parts of adjacent words.
19. The dictionary uses binary search within each prefix bucket, replacing a scan of up to 186,190 characters per query.
20. The dictionary stores common prefixes once per bucket, saving 1,509,849 bytes in the shipped JSON.
21. The importer checks the source XML checksum before labeling a file as the 2017 release.
22. Invalid source data no longer truncates the previous working lexicon during import.
23. The importer resolves its default input and output relative to the project, even when invoked from another directory.
24. Streaming XML parsing releases completed entry data rather than retaining empty entry nodes throughout the import.
25. Serializing and hashing one sorted bucket at a time avoids building multiple full dictionary strings in memory.
26. The source checksum is calculated while parsing, eliminating a second read of the 254 MB XML file.
27. The importer validates the complete canonical vocabulary digest, including when Python runs with assertions disabled.

## Games, accounts and database

The HTTP suites exercised actual requests against the built local Worker and D1, including concurrent joins, duplicate submissions, rematch chains, two-seat selection, cookie recovery, device transfers and code limits. Additional SQLite fixtures covered legacy migrations, account-switch races and query plans. Hosted identity was simulated for those fixtures. [Game API](../lib/server.ts) · [Player hub](../lib/player-hub.ts) · [Sessions](../lib/player-session.ts) · [Migration](../drizzle/0004_player_queries.sql) · [API tests](../tests/api.mjs) · [Player tests](../tests/player-hub.mjs)

28. JSON requests accept the case-insensitive media type with parameters and reject lookalike types with HTTP 415.
29. Invalid UTF-8 in a request is rejected before a replacement character can become part of a saved player name.
30. Oversized request bodies receive HTTP 413, distinguishable from ordinary game-rule errors.
31. Player names are normalized before length validation, so equivalent Swedish spellings at the limit receive the same result.
32. Names cannot contain Unicode line or paragraph separators that break scoreboard and notification text.
33. An explicitly invalid Authorization header can no longer fall back to a different seat owned by the device cookie.
34. Bearer authentication accepts the standard case-insensitive scheme and rejects a bare credential.
35. New device grants are scoped to a match and its rematches. Reusing raw credentials across independent matches no longer joins their exported seat grants.
36. A create retry with a different name or invitation now reports a conflict rather than claiming that the mismatched data was saved.
37. Creating a new game returns its committed deal directly, eliminating a database reread and deserialization.
38. Simultaneous identical joins both recover the successfully claimed seat and its rack.
39. A public invitation cannot become the guest’s private playing credential.
40. An authenticated poll for an unchanged game version returns a zero-byte 204 instead of reading and transmitting the complete board and history.
41. Opening a current bookmarked match skips the recursive rematch lookup and duplicate authentication.
42. Resolving an older bookmark follows IDs through the rematch chain without materializing every historical snapshot.
43. The winner of a rematch transaction can return the newly created child without rereading both parent and child.
44. A stale move version consistently returns HTTP 409, including when the conflicting write finished just before the request.
45. Cookie-based recovery identifies the restored player seat, preserving the correct local role.
46. A home-screen recovery cookie for an older match resolves directly to the latest rematch.
47. Recovery removes spent invitations after the match has two players.
48. Invalid recovery cookies expire instead of triggering a new failed lookup on every startup for a year.
49. Remembering a match through device authorization clears a stale private recovery cookie for a different match.
50. Cookie-authorized reads check device ownership and seat access in a single indexed query.
51. A seat grant checks the device owner inside the write, closing a race with device transfer or logout.
52. Importing up to 30 saved credentials now uses a bounded bulk query and avoids reading private game snapshots.
53. Repeated exports of the same scoped link on one device reuse the capability instead of accumulating permanent rows.
54. Fixed codes from profiles created before the routing table existed remain usable when a player opens, enters or transfers their code.
55. An exact retry of a successful fixed-code choice retrieves the code without consuming the selection quota.
56. Concurrent fixed-code choices now use an atomic claim, preserving the first successful choice.
57. A fresh anonymous home-screen device can restore its one authorized match from a valid recovery cookie even when the seat belongs to a linked account.
58. Code throttling returns HTTP 429 and a Retry-After interval.
59. Rate-limit cleanup runs on new time buckets using an expiry index instead of sweeping the table on every successful attempt.
60. Simultaneous first sign-ins select the actual stored account owner instead of creating devices on disconnected profiles.
61. A fresh browser signing into an existing account no longer creates an unused anonymous player row.
62. Switching from one linked account to a newly created account on the same device can complete without moving the first account’s matches.
63. Account switches expire the previous recovery cookie and clear cached playing credentials before importing local matches.
64. Merging an anonymous profile preserves its outbound connection requests and already approved code relationships.
65. An explicit profile merge removes superseded ownership rows after moving the devices and seats in the transaction.
66. Profile migration checks that the source is still unclaimed inside the transaction, preventing a concurrent sign-in from transferring another account’s seats.
67. A profile merge rejects pending connections that would approve its own device as a new opponent.
68. Waiting and completed match cards no longer claim it is the player’s turn.
69. The match list requests only summary fields from D1. Ten cards returned 787 bytes from SQLite in the fixture, down from 50,895.
70. Host and guest seat indexes replace a games-table scan when looking up a player’s matches.
71. Codes, matches and connection requests now come from one database batch, avoiding inconsistent reads across an approval.
72. The connection inbox uses its owner/status/time index to retrieve pending requests in order.
73. Outgoing requests are indexed by device and time, with deterministic ordering for submissions in the same second.
74. The server records which code a partner entered and can recover the same alias after a profile merge.
75. Concurrent retries of a connection request return the same pending request ID.
76. The ten-request inbox limit is enforced in the insert transaction when several devices apply at once.
77. A successful request to a different host supersedes the earlier one, so the first host can no longer approve a stale connection.
78. Logout removes pending device requests, preventing later approvals for a phone that has signed out.

## Game interface

The two-player browser test creates a match through the UI, joins it from another profile, plays a dictionary word, restores drafts, reconciles an overlapping tile, completes the game and follows the original bookmark to a rematch. Additional browser checks exercised slow startup, missing browser APIs, bad responses, keyboard selection, touch gestures and navigation. [Game screen](../components/game-app.tsx) · [Board](../components/board.tsx) · [Client state](../lib/game-client.ts) · [Client tests](../tests/game-client.test.ts) · [Browser journey](../tests/browser-game.mjs)

79. Damaged saved-match data no longer crashes the home page. Valid records in a mixed list are recovered.
80. One malformed local credential no longer causes the server to reject an entire batch of otherwise usable saved matches.
81. Saving a second seat on the same device retains the first seat’s credential, and each card opens the selected rack.
82. A restored match card takes its player name, status and turn from the authoritative game view.
83. Failure of the optional resume endpoint no longer prevents the player hub from initializing.
84. A failed startup sync can be retried from the page, restoring code-based play without a reload.
85. A device with no saved matches skips the empty import request at startup.
86. Typing as soon as the landing page opens no longer loses the player’s name during hydration.
87. Opening a different game fragment in an already running document now routes to that game.
88. Consuming the account-link return parameter removes it from the URL without discarding unrelated query parameters, preventing a later reload from repeating the account-link operation.
89. Malformed game IDs and credential fragments produce a link error instead of silently opening an unintended route.
90. A slow match request finishing after navigation can no longer replace the game the user chose next.
91. Opening a guest’s private link no longer inherits a host invitation cached under the same game ID.
92. A host reopening a waiting match on a fresh device can recover its invitation.
93. Following a rematch removes the superseded saved-card entry for that seat.
94. The invitation becomes usable as soon as the game is created, without waiting up to 3.5 seconds for its secondary recovery-cookie write.
95. Starting a rematch uses the game already returned by the action, avoiding a second full game download.
96. Damaged saved creation credentials or a confirmed ID collision no longer trap future attempts on the same invalid request.
97. A successful join removes its temporary retry credential from browser storage.
98. Switching seats at the same game version updates the rack instead of treating the new seat’s view as redundant.
99. Drafts and queued actions are stored per seat, preventing one player’s pending turn from appearing on the other side.
100. Restoring a queued action checks its structure, version and turn before allowing it to lock the board.
101. With local storage disabled, polling can still acknowledge a pending move whose original response was lost.
102. When a different device advances the match, the old pass or exchange confirmation closes.
103. Unchanged hub responses preserve React state instead of rebuilding the board from equivalent data.
104. Finished games and the in-game hub poll less often than active turns and pending connection requests.
105. Leaving a game cancels its in-flight poll instead of retaining the request until its timeout.
106. Going offline stops game and hub polls and updates the connection indicator immediately.
107. Expired authorization and a missing match display their server errors instead of showing the network-outage message.
108. A successful HTTP status with an invalid JSON body becomes a recoverable request error.
109. The board displays the invalid squares identified by local placement checks before a server preview is possible.
110. A preview score belongs to the exact draft and version that produced it. Editing the tiles immediately invalidates the old score and play button.
111. A move awaiting acknowledgement skips redundant dictionary previews and shows its retry state.
112. Requests combining navigation cancellation and a timeout also work in browsers without AbortSignal.any, preserving polling on supported older Safari versions.
113. Pointer movement positions the floating tile without rerendering all 225 board cells.
114. Losing window focus during a drag clears the floating tile and releases its pointer handlers.
115. Multi-touch drag cancellation now follows the initiating pointer, preventing a second touch from moving a different tile.
116. Arrow-key navigation stays within the current board edge instead of wrapping to an unrelated row or column.
117. Choosing a rack tile with the keyboard moves focus to the board for placement.
118. Delete and Backspace return a staged tile to the rack, and Escape cancels the selection.
119. The accessible game grid now exposes 15 row parents for the 225 cells.
120. Screen readers can identify an invalid square, a selected draft tile and the cells from the last move.
121. The home illustration no longer exposes hundreds of inert controls or registers gameplay gesture listeners.
122. Typing in the name field reuses the static illustration instead of rendering all its cells again.
123. Percentage sizing fits the board on its first render and avoids resize measurements to correct a 600-pixel initial width.
124. Zoom keeps the square under the pointer or fingers in place instead of scaling from the top left.
125. A pan continues when the pointer leaves the board or one finger lifts after a pinch.
126. On devices without native sharing, the link buttons copy the link or open a labeled manual-copy dialog.
127. Ordinary mouse-wheel scrolling over the board no longer unexpectedly zooms it. Ctrl-wheel retains board zoom.
128. The exchange dialog prevents selecting more tiles than remain in the bag and still lets the player deselect tiles.
129. A legal zero-point word now shows +0 in history instead of the dash used for a pass.
130. Swedish turn labels no longer add an extra possessive s to names ending in s, x or z.

## Notifications and device controls

Tests covered independent decryption, malformed registrations, retries, recipient changes, competing enrollments, ordering and service-worker window selection. Chrome exercised enrollment and opt-out against the real local API with simulated browser permission and provider subscriptions. [Delivery](../lib/push-delivery.ts) · [Subscription API](../lib/push.ts) · [Browser state](../lib/notification-settings.ts) · [Service worker](../public/sw.js) · [Device controls](../components/player-tools.tsx) · [Push tests](../tests/push.test.mjs) · [HTTP tests](../tests/push-api.mjs)

131. Enrollment rejects expired subscriptions, and delivery discards previously saved expired endpoints before attempting a send.
132. Subscription enrollment validates that the public encryption point lies on the expected curve.
133. Unreadable or unusable historical subscriptions are removed so they do not repeatedly fail every delivery.
134. Two phones concurrently claiming an endpoint can no longer erase the losing phone’s existing registration.
135. Enrollment checks device existence during the write, preventing an orphan registration during logout.
136. A move replayed beyond its notification lifetime no longer sends an obsolete turn alert.
137. Delivery receipts expire after the replay window instead of accumulating indefinitely.
138. Sending to many devices now limits concurrent encryption and outbound requests to four.
139. A duplicate move filters previously delivered subscriptions in SQL before loading or validating their keys.
140. Temporary provider responses 408 and 429 can now recover through a bounded retry.
141. Provider retry timing is respected. Long requested delays suppress a premature retry.
142. A recipient or device removed during retry backoff is rechecked before a second send.
143. A late provider rejection for an old subscription cannot erase refreshed keys at the same endpoint.
144. A response cleanup error after provider acceptance no longer sends a duplicate push.
145. Queued alerts for the same match share a provider topic so an offline phone can receive the latest turn.
146. An older push arriving late no longer replaces a newer visible alert for the same match.
147. Tapping an alert for an already open match focuses the window without reloading away transient state.
148. A tap for a different match no longer navigates an unrelated game, invitation or sign-in window out from under the player.
149. If client enumeration fails on a notification tap, the worker can still open the game.
150. Notification destinations are restricted to the home page and valid match fragments.
151. Whitespace-only notification text now uses the Swedish fallback instead of displaying an empty alert.
152. Provider-driven subscription renewal replaces the opted-in registration and checks its predecessor atomically.
153. A matching browser subscription no longer causes a new D1 write on each settings mount.
154. Reading notification settings no longer registers a service worker before the player chooses to enable notifications.
155. A browser subscription left behind by a failed unsubscribe cannot silently re-enable a device that opted out.
156. Changing the VAPID key replaces an incompatible browser subscription during activation.
157. The home and account notification controls share state and an operation lock, preventing conflicting changes from the two controls.
158. Notification changes in another open tab refresh the local settings view.
159. Returning to the app refreshes browser permission changes made outside it.
160. A device can revoke its server registration even after browser permission was denied or VAPID configuration became unavailable.
161. A failed configuration read now offers a status retry, including when an upstream response is HTML.
162. A browser push operation that never resolves can no longer leave the control permanently busy.
163. Reopening the connection dialog restores a pending approval from the hub.
164. The requester tracks the returned connection ID so a previous approval cannot look like success for a new request.
165. Expired connection requests leave the waiting state and allow resubmission.
166. A fixed code saved successfully stays visible if the subsequent hub refresh fails.
167. Pasting a formatted eight-digit code preserves the last digit and any leading zeros.
168. Storage restrictions no longer interrupt the sign-out redirect after the server has already logged the device out.
169. Logout clears the game’s remaining draft, join, creation and retry data while preserving unrelated browser storage.
170. A notification-scheduling exception can no longer turn an already committed game move into an apparent failure.

## Build, local development and connectors

Verification included a clean production build, fresh local D1 migration and repeat, a built Worker using development settings, a live local connector session, and controlled installation and cancellation fixtures. The measured connector-validation sample used 350 small replies on the same host. [Project commands](../package.json) · [Framework launcher](../scripts/run-framework.mjs) · [Install scripts](../scripts) · [Vite configuration](../vite.config.ts) · [Connector bridge](../build/connector-preview-plugin.mjs) · [Tooling tests](../tests/tooling.test.mjs)

171. Fresh local setup applies all packaged D1 migrations instead of creating only the games table. Rerunning the migration command skips completed migrations.
172. The built preview loads the optional project-root development secrets, so locally configured push works with npm start.
173. Type checking excludes ignored scratch sources that were being compiled along with the application.
174. The maintained D1 example now receives the same strict type check as the application.
175. Lint skips generated Worker, coverage and scratch files that previously produced unrelated failures.
176. Lint now checks the maintained Worker entry points and Vite plugins in the build directory.
177. The unit-test command discovers new test suites automatically instead of silently running only four hard-coded files.
178. Managed shell entry points invoke the checked-in Bash scripts correctly even when their executable bits are absent.
179. Shell scripts check out with LF line endings so Windows checkouts can run in the managed Linux environment.
180. Options passed to the managed build now reach Vinext instead of being silently dropped.
181. Framework commands launched from outside the site start at the application root instead of the caller’s directory.
182. Custom runtime directories now resolve consistently across dev, build, install and start, including relative paths used from another directory.
183. An install without a telemetry report skips verbose HTTP logging, stderr parsing and a read of npm’s installed-tree lockfile.
184. Canceling the portable npm wrapper forwards the termination signal to its running installation.
185. At the pnpm tracking limit, duplicate progress updates and cache corrections no longer invalidate an otherwise valid report.
186. A failure to invoke the install lock utility is distinguishable from ordinary lock contention.
187. Installer write probes use unique temporary files instead of removing an existing file with the same name.
188. Opening the install lock no longer truncates its contents before acquisition.
189. Subsequent installs preserve updated cache contents instead of copying the same seed over them every time.
190. Failed tarball preflight removes its temporary partial archive.
191. Authentication return paths are checked after URL normalization, keeping the resulting destination local.
192. Reserved authentication routes are recognized with a trailing slash, preventing local redirect loops.
193. Decoded blank display names now fall back to the email address instead of rendering an empty account label.
194. Local Vite file serving excludes development secret files and their environment-specific variants.
195. Local Vite file serving excludes persisted Worker and D1 state.
196. Preview captures and scratch payloads under work and outputs are excluded from the dev file server.
197. Worker database writes and generated captures no longer trigger Vite’s source watcher.
198. An IPv6 loopback preview now connects to its bridge over the correct interface.
199. Connector transport and JSON failures return the documented response shape instead of escaping as rejected promises.
200. Malformed and oversized connector requests return actionable request errors instead of claiming the session is unavailable.
201. Disconnecting an HTTP caller stops its outstanding bridge poll.
202. Late connector responses are cleaned up after a request has timed out or been canceled.
203. An idle connector session uses filesystem notifications with a periodic fallback instead of scanning its directory 20 times per second.
204. Connector-response validation reuses its schemas instead of constructing a new set for every reply.

## Product page and Pages publishing

Checks included six viewport widths, doubled root text size, JavaScript disabled, keyboard navigation, accessibility checks, printed PDF text extraction and replaying the diagrammed moves through the game engine. The artifact checker accepted the corrected page and rejected intentionally broken local fixtures. The workflow passed actionlint. [Product page](../product-site/index.html) · [Product styles](../product-site/styles.css) · [Preview](../product-site/assets/spelplan.webp) · [Artifact checker](../.github/scripts/check-product-site.py) · [Pages workflow](../.github/workflows/pages.yml)

205. Crossing words in the illustration now agree at their shared square. The old preview overwrote SOMMAR.
206. The pictured board now has the game’s actual 15 rows and 15 columns, replacing the 11-by-11 illustration.
207. The illustration uses the engine’s bonus layout, including triple-letter squares and the corresponding Swedish abbreviations.
208. The illustrated scores and next player now agree with a replay of its three legal moves through the scoring engine.
209. The product preview shows the board even with JavaScript disabled.
210. Rendering the static illustration no longer constructs a DOM node for every cell on every visit.
211. Bonus text in the illustration now has measured contrast of at least 5:1.
212. The score, turn and rack in the illustration are available to screen readers.
213. The product page fits a 320-pixel viewport. Previously its content extended to 385 pixels.
214. The About navigation link remains available on narrow screens.
215. Header and footer links now have 44-pixel tap targets. Some had been under 19 pixels tall.
216. The how-to link leads to the step-by-step instructions instead of the general feature list.
217. The skip link moves keyboard focus to the main content, as well as scrolling there.
218. Feature copy doubles in size with a 200% root text setting and fits the narrow layout.
219. Screen-reader navigation can distinguish the footer navigation from the header navigation.
220. FAQ question names no longer include decorative plus and minus characters.
221. The numbered instructions retain list semantics while suppressing duplicate spoken ordinals.
222. Printing the page includes answers to collapsed FAQ questions.
223. The printed page includes the game URL, making the call to action usable on paper.
224. The print layout uses two A4 sheets instead of three while retaining the recovery information.
225. The product page’s two font files now total 38,356 bytes, down from 96,560, while retaining their character mappings and metrics.
226. Social shares use a correctly proportioned 1200-by-630 preview instead of cropping the square app icon.
227. Social preview metadata describes the image for assistive technology.
228. Returning-player instructions explain how to open the name form through Ny match.
229. Invitation instructions identify the action that actually seats the recipient in the match.
230. The opening instructions explain the center square and the two-tile minimum.
231. Recovery instructions cover private player links and linked accounts after browser storage is cleared.
232. The privacy FAQ explains which actions a recipient can take with an invitation or a private playing link.
233. Pages validates local assets, fragments and project-relative links before uploading the artifact. It also checks product pull requests.
234. A manual workflow run from a feature ref can validate the page without replacing the production Pages site.

## App layout, assets and recovery

Chromium and WebKit checked fitted cells, the rack, scrolling, zoom and reset at eleven viewport sizes from 320 × 568 to 1280 × 1000, including landscape. The six Chromium accessibility scans covered home, rules, account, gameplay, sharing and the finished match. Separate checks exercised no-JavaScript and render-error recovery, the scrolled rules close button, fixed-code layout, forced colors and the offline banner. [App styles](../app/globals.css) · [Layout](../app/layout.tsx) · [Entry page](../app/page.tsx) · [Render recovery](../app/error.tsx) · [Missing pages](../app/not-found.tsx)

235. The app’s four font files now total 77,256 bytes instead of 193,068. Each converted face retains its glyph order, character map and advance widths.
236. The app preloads its regular font, allowing the browser to fetch it before stylesheet parsing discovers the font-face rule.
237. Muted app text now meets contrast requirements on welcome, rules, scoreboard, history and private-link screens. The recorded baseline ranged from 2.08:1 for empty history to 3.85:1 for the introduction.
238. Bonus codes on playable cells no longer lose contrast through partially transparent text. All four bonus types previously fell below 4.5:1.
239. Keyboard focus on the name input now produces a solid outline around the whole field, replacing its barely visible shadow.
240. An eight-digit fixed code fits a 320-pixel screen. Its dialog previously had 318 pixels of content in a 284-pixel opening.
241. Long approval-button labels containing player names can wrap within their card instead of overflowing the available width.
242. The close button stays within reach while scrolling a long rules dialog.
243. A match-history dialog now uses one scroll area instead of a separately capped list inside a scrolling dialog.
244. The offline warning occupies its own row in the short landscape layout instead of covering the board or scoreboard.
245. Hovering over a selected rack tile now preserves its selection outline.
246. High-contrast display mode keeps visible boundaries for draft and selected tiles when the system removes the usual shadows.
247. Where the scoreboard sidebar is hidden, the rack now shows the match-ending reason and each player’s final adjustment.
248. With JavaScript disabled, the game explains how to start playing instead of displaying unusable controls.
249. An unknown app route now returns a Swedish 404 page with a way back to the match list.
250. A game-render failure now offers a Swedish recovery screen with both a retry and a fresh navigation back to the hub.
