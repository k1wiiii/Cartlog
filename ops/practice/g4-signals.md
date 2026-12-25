# G4: systemd heartbeat service
Files: `heartbeat.sh` and `heartbeat.service` (`Restart=on-failure`, `RestartSec=2`, runs as a non-root user).

## Result

| Test | Signal | Result | Main PID |
|---|---|---|---|
| Start | - | active (running) | 13552 |
| `kill -9` | SIGKILL | restarted after 2s | 13608 (new process) |
| `kill` | SIGTERM | inactive (dead), no restart | - |

## Before

```
Loaded: loaded (/etc/systemd/system/heartbeat.service; disabled; preset: enabled)
Active: active (running) since Fri 2026-12-25 10:09:25 KST; 4s ago
Main PID: 13552 (bash)
```

## Test 1: SIGKILL causes a restart

```
Active: active (running) since Fri 2026-12-25 10:11:13 KST; 21s ago
Main PID: 13608 (bash)

10:11:11 systemd[1]: heartbeat.service: Failed with result 'signal'.
10:11:13 systemd[1]: heartbeat.service: Scheduled restart job, restart counter is at 1.
10:11:13 systemd[1]: Started heartbeat.service - Practice heartbeat service.
10:11:13 bash[13608]: heartbeat started, PID 13608
10:11:13 bash[13608]: heartbeat ok
...
```

## Test 2: SIGTERM does not cause a restart

```
Active: inactive (dead)

...
10:15:48 bash[13608]: heartbeat ok
10:15:51 systemd[1]: heartbeat.service: Deactivated successfully.
```

## In my own words

Common question: Which kill caused a restart, and why?
SIGKILL starts a restart while SIGTERM doesnt because systemd takes SIGTERM as the user wanted to terminate the process while it treats SIGKILL as a violent death. 
