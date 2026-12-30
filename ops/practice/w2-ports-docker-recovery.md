# Week 2, part 2: open ports, Docker and recovery

Date: 30 Dec 2026
Server: Azure VM, Ubuntu 26.04 LTS

This repo is public: never add the server IP, subscription ID, private keys or passphrases.

## 1. What is listening? (from inside)

```bash
sudo ss -tlnp        # TCP, listening, numbers, process
```

| Port | Address | Program | Reachable from outside? |
|---|---|---|---|
| 22 | 0.0.0.0 and [::] | sshd | Yes, if both firewalls allow it |
| 53 | 127.0.0.53 and 127.0.0.54 | systemd-resolve | No, localhost only |

- `127.x.x.x` = only this server. `0.0.0.0` = any IPv4 network, if the firewalls allow it.

## 2. What can an attacker see? (from outside)

```bash
nmap -Pn -p 22,53,80,443,3000 <IP>     # run on the laptop, only on my own server
```

Result: 22 open; the other scanned ports filtered.

| State | Meaning |
|---|---|
| open | Something is listening |
| closed | Server answered, nothing is listening |
| filtered | No answer, usually a firewall dropped it |

Mistake: I first ran it on the server itself. The clue was the latency:
0.57 ms from the server, 85 ms from my laptop. Check the hostname in the prompt.

## 3. Docker

- Installed Docker Engine from Docker's official apt repository.
- apt checks the repository's signature with Docker's public key (`Signed-By`).
- `docker run` without sudo: permission denied on `/var/run/docker.sock`.
- `sudo docker run hello-world`: worked.

### Why the docker group is root-equivalent

The daemon runs as root and will mount any host folder into a container:

```bash
sudo docker run --rm -v /:/host:ro alpine cat /host/etc/ssh/sshd_config.d/50-cloud-init.conf
```

This printed a file only root can read. A docker group member could do it without sudo.

Decision: keep using `sudo docker`. A future deploy user must not join the docker group.

### sudo leaves a record

```bash
sudo journalctl --since today | grep 'COMMAND=' | grep docker
```

The log shows time, user, folder and the full command.
So never put a secret in a command. Use `--env-file` instead of `-e KEY=value`.

## 4. ssh-agent errors

| Message from `ssh-add -l` | Meaning | Fix |
|---|---|---|
| Could not open a connection to your authentication agent | This shell can't reach an agent | `eval "$(ssh-agent -s)"`, then `ssh-add` |
| The agent has no identities | Agent reached, but no key loaded | `ssh-add` |

## 5. Runbook: locked out of SSH by ufw

Symptom: `Connection timed out` on new logins. Open sessions keep working.

1. Check the IP and that the VM is running.
2. Check that the Azure NSG allows port 22.
3. Azure portal > VM > Run command > RunShellScript:

   ```bash
   ufw allow OpenSSH
   ufw status
   ```

4. Verify with a NEW login.

Practised on 30 Dec 2026: removed the rule, new login timed out, recovered with Run command.

## In my own words

- Why is `127.0.0.1:3000` safer than `0.0.0.0:3000` for Cartlog?
    127.0.0.1:3000 means only programs on the server itself can connect so visitiors must go throguh nginx which handles https and access rules while 0.0.0.0 listens on every network interface so people can reach the app directly and skip nginx
    
- Azure Run command gives root without SSH. What does that mean for my Azure account?
    My azure account is essentially another root login to my server so anyone who can login to my account gains root access to my server so i need to protect my account as well. At the same time i can use it to give myself access if i lock myself out. 
