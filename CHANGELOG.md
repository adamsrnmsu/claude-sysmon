# Changelog

Each version of sysmon, newest first. Installed copies update with
`claude plugin update sysmon@claude-sysmon`.

## 0.8.0 - 2027-01-01

### Changed

- HIT is a bar with a column for each request, green where the cache served the prompt and red where it did not. It
  was a graph, which sat at the top and hid the misses. The label counts them.
- HIT takes 2 rows, where the graph took up to 5. The other graphs get the room.

### Fixed

- In a small pane, the lines about what waits on you no longer turn red. Red means that a reading crossed its limit.

## 0.7.0 - 2027-01-01

### Added

- Clawd types on a keyboard while Claude writes.
- Clawd has seven new acts: sunglasses, a dance, juggling, jumping, weightlifting, coffee and a look around.
- With Reduce motion on in `/config`, Clawd only blinks.
- Clawd dresses up for seventeen holidays, from New Year's to Christmas. `/sysmon halloween` shows that costume on
  any day.

### Changed

- Clawd performs every 11 seconds, not every 20, and moves 4 times a second in a terminal.

### Fixed

- On a trip, Clawd leaves the pane without a `…` at the edge.

## 0.6.0 - 2027-01-01

This version needs Claude Code 2.1.333 or later.

### Added

- A CPU row: the busy share of all cores, every second, and the load averages.
- A dark background unless the theme is a dark one, so the neon stays readable.
- `/sysmon` works while Claude is busy.
- A documentation page with screenshots.
- A license: GPL-3.0.

### Changed

- MEM is a plain row under PWR. Its graph is gone.
- RX, TX and TPS are drawn a little shorter than the other graphs.
- In a short pane, Clawd leaves before the graphs do.
- Graphs keep 10 minutes of readings, enough to fill a pane 300 columns wide.
- Costs start with `~`, because they are estimates.
- TOK measures the context against the point where Claude Code compacts it. Against the whole window, its alarm
  usually came too late to go off.

### Fixed

- Graph rows no longer wrap while the pane gets narrower.
- A narrow pane shortens the rate-limit bar and keeps its percentage.
- Agent names and messages in any script, with emoji or with line breaks, no longer break the layout.
- After `/clear`, the uptime, cost and limits come back, and other sessions still see this one.
- A control character in an agent name or message no longer blanks the pane.
- MEM counts app, wired and compressed memory. It missed the memory of idle apps and counted some file caches.
- The pane no longer looks up host names every second, which could stall it while the network was down.
- With several sessions open, checking which ones still run takes far less CPU.
- A permission prompt leaves the pane when you answer it, not when the turn ends.
- An agent that waits for its own subagent or background command no longer shows as waiting for you.
- `/clear` no longer repeats the alarm for a reading that was already red.
- BILL counts a subagent's cache rebuild after any pause, not only within 30 minutes.
- A command that stalls no longer causes a false network peak or holds up the rest of the pane.
- A failed battery or session check no longer hides its rows or repeats an alarm.
- The pane works when a macOS tool is missing, and a missed network reading no longer causes a spike.

## 0.5.3 - 2026-12-07

### Added

- Every third trip, a dino visits Clawd for a high five.

## 0.5.2 - 2026-12-07

### Added

- Every 2 minutes, Clawd crosses the pane by canoe or by hopping.

## 0.5.1 - 2026-12-02

### Changed

- Cold caches are drawn in blue, not in red or gray.

## 0.5.0 - 2026-12-02

### Added

- CACHE: a countdown for the main conversation's prompt cache.
- SUB: a tile for each subagent, with the time its cache has left.
- HIT: a graph of how much of each request the cache served.
- BILL: the requests that had to rebuild the cache after a pause.

## 0.4.0 - 2026-10-18

### Added

- Clawd stands at the bottom of the pane, passes on the attention lines and does tricks.

### Changed

- Each graph's label sits under the graph.
- PWR is blue, and raises no alarm, when macOS limits the CPU at a full charge.

## 0.3.1 - 2026-10-16

### Fixed

- The pane fits its height: the graphs share the rows that the text leaves.

## 0.3.0 - 2026-10-16

### Added

- Agents and attention lines are counted across every session on the machine.

## 0.2.0 - 2026-10-16

### Added

- Rate limits, tokens per second, running agents, uptime, cost and battery.
- Attention lines for jobs, subagents and prompts that wait on you.
- Alarms: a reading past its red line turns red and notifies once.
- Marks under the context graph where the context was compacted.

## 0.1.0 - 2026-10-14

### Added

- The pane, with graphs of memory, network traffic and context tokens.
