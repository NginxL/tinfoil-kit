---
name: tinfoil-home-server
description: Share a Tinfoil Kit with the phones and laptops at home, behind an access code, or make a computer that stays on into a home server that starts the kit with the computer. Use when someone wants family devices to use the kit, a home server, a new access code, or to stop sharing.
---

# Share the kit at home

Sharing is off until the person turns it on. Then phones and laptops on the same Wi-Fi or hotspot open an address like http://192.168.1.20:8000 and type an 8-digit access code once, or scan a QR code that includes it. Share with family, under More on the kit page, copies a message to text them, with a link that includes it too. No internet is needed, just the home network. To find the kit, see the tinfoil-update skill.

## A new kit, as a home server

A home server is experimental for now: tell them, so rough edges don't surprise them.

On the computer that stays on (a Linux box, a Mac mini, or a laptop on its charger), the setup command from the tinfoil-install skill with `--this-computer --home-server`. It sets the kit up on that computer's own disk, gets all of it, shares it, and starts it with the computer.

## A kit that's already set up

In the kit's app folder (`.\kit.cmd` for `./kit` in PowerShell on Windows):

    ./kit share on          # share it, on this network too: prints the address, the access code and a QR code
    ./kit share             # show them again, and list the phones and laptops that are in, each with an ID
    ./kit share remove ID   # sign one of them out; the kit gets a new code, and the others stay in
    ./kit share let-in      # after 100 wrong codes in a row the kit stops taking codes: this lets new devices in again
    ./kit share new-code    # a new code, which signs every device out (--code CODE picks it: 6 to 64 letters or digits)
    ./kit share off         # only this computer can open it again
    ./kit share edits on    # let phones and laptops change the notes and pins too (off: they only read them)
    ./kit autostart on      # start it now, and whenever the computer starts
    ./kit autostart off     # stop it starting by itself

On the computer the kit runs on, Share with family (under More on the kit page) does the same with buttons: Turn on sharing, New code, Turn off sharing, a Let family edit notes and pins box, the phones and laptops that are in with Remove beside each, and Let new devices in when the kit has stopped taking codes. Either way the running kit starts or stops sharing at once, and it stays that way at the next start. Phones and laptops that come in with the code can't change it.

`bash "Open Tinfoil Kit.command" --share` (`& ".\Open Tinfoil Kit for Windows.bat" --share` on Windows) shares it just this once.

## Each system

- Linux: autostart is a systemd user service (`systemctl --user status tinfoil-kit`). It starts at boot once lingering is on: `sudo loginctl enable-linger $USER`. The kit tries that itself and says if it needs the person.
- Mac: a LaunchAgent that starts when the person logs in, so turn on automatic login on a Mac that's a server.
- Windows: "Tinfoil Kit.cmd" in the Startup folder starts the kit when the person signs in, so keep that PC signed in (locking is fine) and plugged in. The first time it shares, Windows asks whether tinfoilkit-windows-x64.exe may use the network: click Allow access. If phones still can't connect, the Wi-Fi must be a private network (Settings > Network & internet), and that program allowed for private networks in Windows Security > Firewall & network protection > Allow an app through firewall.
- If macOS asks whether to accept incoming connections, click Allow.
- In an outage the router still needs power, even with no internet: a small battery backup keeps it on.

## Good to know

- Every device sees the same notes (Notes) and map pins, and anyone with the code can read them. Only the computer the kit runs on can change them, until the person lets family edit (`./kit share edits on`).
- Sharing stays on the networks it was turned on in. On another, like a café's, it pauses: nobody there can reach the kit, and the kit doesn't announce itself. `./kit share` says so, and `./kit share on` (or Share on this network too) shares on the network the computer is on now as well. A home server (`./kit autostart on`) shares on any network it's on, since it stays put: `./kit share off` before taking one out of the house.
- Browsers reach it over plain HTTP inside the home network: share it on the person's own Wi-Fi or hotspot, never a public one. The phone app's connection is encrypted and checked against the kit's own key, which the QR code carries.
- Only devices with home network addresses get in, and each gets 10 wrong codes per 10 minutes. After 100 wrong codes in a row from anywhere, no code works until `./kit share let-in`, while devices that are in stay in. Anyone with the code, or a link from Share with family, gets in from the home network and gets a key of its own: `./kit share remove ID` signs one out, and `./kit share new-code` turns old links off and signs every device out.
- The gate listens on port 8000 (`share_port` in data/kit.json). Every server behind it listens only on 127.0.0.1.
- Programs can use the AI's OpenAI-compatible API with the code as the key: `Authorization: Bearer CODE` at http://ADDRESS:8000/ai/v1. They aren't listed, and a new code stops them.
