# sysmon

A hacker-style live pane for Claude Code. It shows memory and CPU load, neon braille
graphs of network traffic (RX and TX), model output speed (TPS) and context tokens per
turn, along with rate limits, cost, battery, prompt-cache countdowns and an attention
line for agents that are waiting on you.

![The sysmon pane: uptime and cost, agents, two rate limits, power, memory and CPU readouts, then graphs of RX, TX, tokens per second and context tokens, then the prompt cache, with Clawd in sunglasses at the bottom](docs/img/pane.svg)

## Install

sysmon is a [mod](https://code.claude.com/docs/en/plugins/mods/overview), a plugin that
runs inside Claude Code. It needs macOS and Claude Code 2.1.333 or later.

At the prompt of a Claude Code terminal session:

```text
/plugin install sysmon --marketplace adamsrnmsu/claude-sysmon
```

Answer `y` to add the marketplace, then pick a scope. Or do both from a shell:

```sh
claude plugin install sysmon --marketplace adamsrnmsu/claude-sysmon
```

To update later, run `claude plugin update sysmon@claude-sysmon` in a shell, then
`/reload-plugins` in any open session.

## Use

`/sysmon` opens the pane at any terminal width, even while Claude is working. In a terminal
at least 144 columns wide, the pane also opens by itself. After you open it once with
`/sysmon`, 110 columns are enough. In the fullscreen layout, the pane docks beside the
transcript from 110 columns. In all other cases, it sits above the prompt.

### Readouts

- **UP**: session uptime, estimated cost so far and burn rate.
- **AGT**: running subagents summed across every session, and how many sessions are live
  and busy.
- **5H / 7D**: rate-limit windows and their reset times (subscriptions only). A Claude
  gateway's spend limit shows as **$$**.
- **PWR**: battery charge and state. If macOS limits the CPU, the row adds `THROTTLED`. If
  that happens at a full charge, the row is blue. On a Mac with no battery, the row is
  hidden.
- **MEM**: app, wired and compressed memory, the three parts of "Memory Used" in Activity
  Monitor. Cached files do not count.
- **CPU**: the busy share of all cores together over the last second, then the 1, 5 and 15
  minute load averages.

### Graphs

Each graph's label sits under it as a caption, and the newest sample is at the right edge.

- **RX / TX**: network download and upload, scaled to the peak in view.
- **TPS**: streamed model output, estimated at 4 characters a token.
- **TOK**: context tokens after each turn, against the point where Claude Code compacts the
  conversation. With auto-compact off, that is the whole context window. A red `▼` marks a
  turn where the context fell by 30% or more, such as a compaction. `/clear` starts the
  graph over.

### Prompt cache

![The cache rows with four subagents: the main cache is warm, and the agents' tiles read BURN, LOW, RUN and COLD, and Clawd says that an agent is waiting](docs/img/agents.svg)

- **CACHE**: the main conversation's prompt cache counting down to cold: `● WARM`,
  `◐ COOL` in the last fifth, then `○ COLD` in blue with the number of tokens the next turn
  writes again. The lifetime (1h or 5m) comes from each request's own cache-write split, and
  the clock runs from the request's start. Until a request names a lifetime the row reads
  `· SEEN`.
- **HIT**: how much of each main request's prompt the cache served, as a bar with a column for
  each request, the newest at the right edge. Green is what the cache served, and red is what
  Claude Code sent again or for the first time. The label counts a request as missed when the
  cache served less than half of it. The bar leaves out the session's first request, which has
  no cache to hit. A narrow pane leaves out the read and write sizes.
- **SUB**: a tile per subagent (workflow agents included) with its cache fuse, usually 5
  minutes. A running agent's fuse burns while it waits on a tool: `◐ LOW` under a minute,
  `✗ BURN` once it ran out, which means its next request rebuilds the cache. Finished agents
  cool to a blue `○ COLD`, which costs nothing, and leave 10 minutes later. Any other tile
  leaves after 30 minutes without a request.
- **BILL**: requests that came more than 5 minutes after the last one and found the cache
  gone, for main and for agents, with the tokens they wrote again.

### Alarms

![The pane with memory, a rate limit and the bill in red, and the cache gone cold in blue](docs/img/alarm.svg)

A reading past its red line turns red and raises one notification as it crosses: memory
90%, context 85% of the way to a compaction, a rate limit 90%, battery 15% while discharging, or throttling below a
full charge. A busy CPU raises none. The next notification comes only after the reading
recovers and crosses again.

### Clawd

Clawd lives at the bottom of the pane. While something waits on you, Clawd stands still and
says so, in at most two lines:

- background jobs that are blocked or failed
- subagents that failed or wait for your approval, in any session on the machine
- sessions sitting on a permission or input prompt

While Claude writes, Clawd types along on a keyboard. The rest of the time, Clawd puts on an
act every 11 seconds, in turn: sunglasses, a dance, a nap, juggling, jumping, a flower,
weightlifting, coffee, a top hat and a look around. Every two minutes there is a trip across
the pane by canoe, then by hopping, and every third time a dino walks in for a high five
instead.

On holidays, Clawd dresses up, and the top hat's turn goes to an act for the day:

![Clawd in all seventeen costumes, from a party hat for New Year's to a Santa hat for Christmas](docs/img/costumes.svg)

| Name | When | Costume |
| :- | :- | :- |
| `newyear` | December 31 and January 1 | Party hat |
| `valentines` | February 14 | A heart on the head, and a blush |
| `birthday` | February 24, when Claude Code first came out | A cake with a candle |
| `piday` | March 14 | The letter π |
| `stpatricks` | March 15 to 17 | Leprechaun hat |
| `aprilfools` | April 1 | None: Clawd is upside down |
| `easter` | The week before Easter, to Easter Monday | Bunny ears |
| `maythe4th` | May 4 | Hooded robe and a sword of light |
| `pride` | June | Rainbow hair, and a rainbow behind Clawd on trips |
| `july4` | July 1 to 5 | Uncle Sam hat |
| `laborday` | The weekend of Labor Day (US), from Friday | Hard hat |
| `pirate` | September 19, Talk Like a Pirate Day | Captain's hat and an eye patch |
| `halloween` | October 20 to 31 | Witch's hat |
| `dayofthedead` | November 1 and 2 | Sugar skull and marigolds |
| `thanksgiving` | The week of Thanksgiving (US) | Turkey tail |
| `hanukkah` | The eight nights | A menorah, with one more candle each evening from 6 PM |
| `christmas` | December 10 to January 6 | Santa hat |

The dates go by your computer's clock. Hanukkah goes before the Santa hat, except on
December 24 and 25. To see a costume on any day, run `/sysmon` with its name, such as
`/sysmon halloween`. Plain `/sysmon` goes back to the calendar.

In a terminal, Clawd moves 4 times a second. In the apps, Clawd moves once a second. With
**Reduce motion** on in `/config`, Clawd only blinks.

### Small terminals

![The pane at 34 columns by 15 rows: every readout, with one-row graphs and no Clawd](docs/img/narrow.svg)

The pane fits itself to the room it gets. The graphs shrink first, from 4 rows down to 1 (RX,
TX and TPS are drawn a little shorter than the rest). Then Clawd leaves, and the attention
lines head the pane as `ATTN` rows instead, in Clawd's color. Last, the graphs go and every
label stays. A narrow pane shortens the rate-limit bars and cuts the ends of long rows.

Unless the theme is one of Claude Code's dark themes, the pane paints its own dark
background, so the neon stays readable.

## How often it reads

| What | How | How often |
| :- | :- | :- |
| Memory, network | `vm_stat`, `netstat` | every second |
| CPU | one `iostat` that runs as long as the session | every second |
| Battery | `pmset` | every 5 seconds |
| Agents, jobs, other sessions | Claude Code, and `kill -0` to see which sessions still run | every 5 seconds |
| Context tokens | Claude Code | after each turn |
| Cache and bill | Claude Code | at each model request |

RX, TX and TPS keep the last 600 readings, about 10 minutes.

## Limitations

- macOS only. On Linux and Windows the PWR, MEM and CPU rows are hidden and RX and TX stay
  at zero. The rest does not depend on macOS, but is untested there.
- The cost is Claude Code's own estimate, not your bill.
- Network speed is summed across every non-loopback interface, VPN tunnels included.
- A reading that fails is skipped silently. The battery row and the other sessions keep their
  last reading for 20 seconds.
- The job lines read Claude Code's own `~/.claude/jobs/*/state.json` files, which are not a
  documented interface. A Claude Code update can silently empty them.
- Cross-session counts come from Claude Code's `~/.claude/sessions/*.json` registry (also
  undocumented) and a heartbeat each sysmon writes to `~/.claude/sysmon/<session>.json`
  every 5 seconds. A session without sysmon 0.3.0 or later counts toward sessions but not
  toward agents. A crashed session leaves its heartbeat file behind.
- These files are looked up under `~/.claude`, so a session started with `CLAUDE_CONFIG_DIR`
  set is not counted.
- Where an organization manages Claude Code, its guard skips the `classic.Notification` hook
  of plugins you install, so no line appears for a session held on a prompt.

## Develop

```sh
# Start a session with your working copy
claude --plugin-dir .

# Run the tests, then check the manifest, hooks and types (no sign-in needed)
claude plugin test .
claude plugin validate --strict .

# Lint the code, the Markdown, and the plugin and marketplace metadata
npm ci --prefix tools && npm run lint --prefix tools

# Build the docs page into _site/
npm ci --prefix docs && npm run build --prefix docs
```

Keep `package.json` and its lockfile out of the top folder. With both there, Claude Code
installs those packages for everyone who installs the plugin.

The docs page is this README. The pane's own code draws the screenshots from the sample data
in `docs/scenes.mjs`. When the pane changes, rebuild them and commit `docs/img`. Stale
screenshots fail CI.

### Release

1. Raise `version` in `.claude-plugin/plugin.json`. Installed copies update only after it
   changes.
2. Add a section for that version at the top of `CHANGELOG.md`. Its heading must look like
   `## 1.2.3 - 2026-01-31`.
3. Merge both into `main`.
4. On `main`, run `claude plugin tag --push`.

The tag starts the release workflow. It runs every check, then publishes a GitHub release
with the changelog section and a list of the merged pull requests. The tag also helps people
whose Claude Code is too old for the newest version. They get the newest tagged version that
supports theirs.

If the workflow fails for a temporary reason, run it again from the Actions tab. If the code
needs a fix, delete the tag on GitHub and in your clone, merge the fix, and tag again.

## License

sysmon is free software under the
[GNU General Public License, version 3](https://github.com/adamsrnmsu/claude-sysmon/blob/main/LICENSE).
