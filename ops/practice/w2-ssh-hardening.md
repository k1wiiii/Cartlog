# Week 2, part 1: SSH keys and server hardening

Date: 28 Dec 2026
Server: Azure VM, B2ats v2 (2 vCPU, 1 GiB), Malaysia West, Ubuntu 26.04 LTS, 64 GiB disk

This repo is public: never add the server IP, subscription ID, private keys or passphrases.

## 1. SSH keys

```bash
ls -la ~/.ssh                                   # look before creating
ssh-keygen -t ed25519 -f ~/.ssh/<key> -C "<label>"
ssh-keygen -y -P "" -f ~/.ssh/<key>             # does this key have a passphrase?
ssh-keygen -p -f ~/.ssh/<key>                   # add or change a passphrase
```

- Private key signs, public key checks, `authorized_keys` decides who gets in.
- The passphrase only unlocks the key file on the laptop. The server never sees it.
- Found: my old key had no passphrase. An empty passphrase opened it. Fixed with `-p`.

If a private key is stolen: create a new pair, add the new public key to
`~/.ssh/authorized_keys`, test it in a second terminal, then delete the old line.

## 2. ssh-agent

```bash
eval "$(ssh-agent -s)"
ssh-add -t 1h ~/.ssh/<key>
ssh-add -l
```

- `ssh-agent` starts the agent; `eval` saves its address (`SSH_AUTH_SOCK`) in this shell.
- `ssh-add` decrypts the key into the agent's memory. The file on disk stays encrypted.
- A second terminal could not connect, because it did not have `SSH_AUTH_SOCK`.

## 3. First login

Got the host key fingerprint through Azure Run command and compared it before typing `yes`:

```bash
ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
ssh -i ~/.ssh/<key> <user>@<IP>
```

## 4. SSH hardening

`/etc/ssh/sshd_config.d/01-cartlog.conf`:

```text
PermitRootLogin no
PasswordAuthentication no
```

```bash
sudo sshd -t
sudo systemctl reload ssh
sudo sshd -T | grep -E '^(passwordauthentication|permitrootlogin)'
```

| Setting | Before | After |
|---|---|---|
| permitrootlogin | prohibit-password | no |
| passwordauthentication | no | no |

Safety: keep a second session open, then test with a NEW login.

## 5. Firewall

```bash
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow OpenSSH          # before enable
sudo ufw enable
sudo ufw status verbose
```

Result: active, deny incoming, only 22/tcp allowed (IPv4 and IPv6).
The Azure NSG is a second firewall outside the VM.

| Error | Likely meaning |
|---|---|
| Connection timed out | Firewall dropping traffic, wrong IP, or server off |
| Connection refused | Server reached, nothing listening on that port |
| Permission denied (publickey) | SSH answered, but rejected the key or username |

## 6. Updates and reboot

- Automatic updates were already on in `/etc/apt/apt.conf.d/20auto-upgrades`.
- A reboot was required after `apt upgrade`.
- After the reboot: SSH login worked, ufw was still active, `reboot-required` was gone.

## In my own words

- Why does the server only need my public key?
    the server uses the public key to check whether the signature came from my private key so it doesnt actually need my private key. This way, even if the public key is stolen, the attacked can not use that to access my server. 
- Why must I test SSH and firewall changes with a new login?
    SSH is only checked once during login and firewalls will let any existing connections persist. So any changes will not be noticable in existing sessions so we need a new login to verify any issues with the changes made. 

