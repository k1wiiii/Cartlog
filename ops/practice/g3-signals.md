# G3: signals and docker stop
## 1. SIGTERM vs SIGKILL

`worker.sh` has a SIGTERM handler:

```bash
#!/bin/bash
trap 'echo "Got SIGTERM, saving work"; exit 0' TERM
echo "My PID is $$"
while true; do
    echo "working"
    sleep 1
done
```

`kill <PID>` (SIGTERM), exit code 0:

```
My PID is 1445
working
...
Got SIGTERM, saving work
```

`kill -9 <PID>` (SIGKILL), exit code 137 (128 + 9):

```
My PID is 1473
working
...
Killed                     bash ~/worker.sh
```

## 2. docker stop, with and without a handler

- `stubborn`: `sleep 300` as PID 1, no SIGTERM handler
- `polite`: shell loop as PID 1, with `trap "exit 0" TERM`

| Container | Command | Time | Exit code |
|---|---|---|---|
| polite | `docker stop` | 0.652s | 0 |
| stubborn | `docker stop` | 3.164s | 137 |
| stubborn | `docker stop` (repeat) | 3.185s | not recorded |
| stubborn | `docker stop -t 6` | 6.175s | not recorded |

Surprise: Docker's documented default wait is 10s, but this machine waits about 3s. Cause unknown. Set the wait explicitly on the VPS.

## 3. Exec form vs shell form CMD

Exec form, `CMD ["sh", "/app.sh"]`. The app is PID 1:

```
PID   USER     TIME  COMMAND
    1 root      0:00 sh /app.sh
   18 root      0:00 sleep 1
```

Shell form, `CMD sh /app.sh; echo "app ended"`. A shell is PID 1 and the app is its child:

```
PID   USER     TIME  COMMAND
    1 root      0:00 /bin/sh -c sh /app.sh; echo "app ended"
    7 root      0:00 sh /app.sh
   30 root      0:00 sleep 1
```

| Form | `docker logs` | Exit code |
|---|---|---|
| Exec | `saving work` | 0 |
| Shell | (empty) | 137 |

Stop times are not listed: the times I recorded (0.168s and 0.148s) came from running `docker stop` on containers that had already exited.

## 4. Cartlog

Dockerfile line 40: `CMD ["node", "server.js"]` (exec form).

Image `cartlog:staging-3b5799c`: `docker stop` took 0.286s, exit code 143 (128 + 15), so it reacted to SIGTERM.

Not tested: whether a receipt read already in progress gets to finish.

## In my own words

Common question:
why does the shell form app never print "saving work"?

docker stop sends SIGTERM to PID 1.The shell does not have any handlers when it receives a SIGTERM signal and does not pass it onto the app so the app never recieves it. After the wait, SIGKILL ends everything and the app's handler never ran. 
