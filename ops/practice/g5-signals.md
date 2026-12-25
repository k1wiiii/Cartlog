# G5: reading logs
## My five one-liners

| # | Goal | Command |
|---|---|---|
| 1 | Last 5 lines | `journalctl -u heartbeat \| tail -n 5` |
| 2 | Hide the boring lines | `journalctl -u heartbeat \| grep -v "heartbeat ok"` |
| 3 | Count the "heartbeat ok" lines | `journalctl -u heartbeat \| grep -c "heartbeat ok"` |
| 4 | Find `killed`, with 2 lines of context | `journalctl -u heartbeat \| grep -C2 "killed"` |
| 5 | Scroll and search | `journalctl -u heartbeat \| less`, then `/Scheduled`, `n` for the next match, `q` to quit |

(The `\|` is only for the Markdown table. Type a plain `|` in the terminal.)

Shorter versions:
- 1: `journalctl -u heartbeat -n 5`
- 5: `journalctl -u heartbeat` (opens in `less` by itself in a terminal)

## Look at one moment in time

```bash
journalctl -u heartbeat --since "10:11:00" --until "10:11:20" --no-pager
```

## Output of number 2: the whole story in eight lines

```
10:09:25 systemd[1]: Started heartbeat.service - Practice heartbeat service.
10:09:25 bash[13552]: heartbeat started, PID 13552
10:11:11 systemd[1]: heartbeat.service: Main process exited, code=killed, status=9/KILL
10:11:11 systemd[1]: heartbeat.service: Failed with result 'signal'.
10:11:13 systemd[1]: heartbeat.service: Scheduled restart job, restart counter is at 1.
10:11:13 systemd[1]: Started heartbeat.service - Practice heartbeat service.
10:11:13 bash[13608]: heartbeat started, PID 13608
10:15:51 systemd[1]: heartbeat.service: Deactivated successfully.
```

- 10:11:11: `kill -9` (SIGKILL), so systemd restarted it 2 seconds later with a new PID.
- 10:15:51: `kill` (SIGTERM), counted as a clean stop, so no restart.
