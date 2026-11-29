package main

// Sharing the kit with the phones and laptops on a home network. The kit's servers only ever listen on 127.0.0.1.
// With sharing on, this gate listens on the network instead: it asks for the access code, then hands each request
// to a server by its path (/ai, /data, /tiles, /geocoder and /routing; everything else is the library and the kit
// page).

import (
	"bufio"
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	stdlog "log"
	"math/big"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
	"unicode"
	"unicode/utf8"
)

// ----------------------------------------------------------------------------- the access code and the address

// access is data/.kit/share.json: the access code, and each phone and laptop that typed it.
type access struct {
	Code    string   `json:"code"`
	Key     string   `json:"key"`               // signed the one cookie every device had before each got a key of its own
	Wrong   int      `json:"wrong,omitempty"`   // wrong codes in a row, from any device: at lockAfter, no code works
	Old     []string `json:"old,omitempty"`     // the SHA-256 of the last few codes: a device that sends one isn't guessing
	Devices []device `json:"devices,omitempty"` // the phones and laptops that are in
	// the networks sharing was turned on in (netHash): on others the gate turns every connection away
	Networks []string `json:"networks,omitempty"`
	// the kit's private key for encrypted connections (PKCS#8, base64), which the phone app pins (pin)
	TLS string `json:"tls,omitempty"`
}

// device is a phone or laptop that typed the code and got a key of its own: its browser's cookie, or the app's.
type device struct {
	ID    string `json:"id"`
	Name  string `json:"name"`  // Safari on iPhone
	Key   string `json:"key"`   // the SHA-256 of its key, which only the device has
	Added string `json:"added"` // RFC 3339, UTC
	Seen  string `json:"seen"`  // to the hour
}

const (
	keyPrefix  = "tk_"
	lockAfter  = 100 // wrong codes in a row before no code works, as HomeKit allows for a setup code
	maxDevices = 200 // past these, the one seen longest ago goes
	oldCodes   = 5
)

// shareData is the folder with the kit's records (.kit): the top of a kit from before the three folders, which keeps
// .kit there, else its data folder.
func shareData(kit string) string {
	if isDir(filepath.Join(kit, ".kit")) {
		return kit
	}
	return filepath.Join(kit, "data")
}

func accessFile(kit string) string { return filepath.Join(shareData(kit), ".kit", "share.json") }

func saveAccess(kit string, a access) error {
	p := accessFile(kit)
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		return err
	}
	data, err := json.MarshalIndent(a, "", "  ")
	if err != nil {
		return err
	}
	tmp := strings.TrimSuffix(p, ".json") + ".tmp"
	if err := os.WriteFile(tmp, append(data, '\n'), 0o600); err != nil {
		return err
	}
	_ = os.Chmod(tmp, 0o600) // exFAT keeps no permissions
	return os.Rename(tmp, p)
}

// loadAccess gives the access code and the devices that are in. They live in data/.kit/, never kit.json: people
// share kit.json files.
func loadAccess(kit string, create bool) (access, error) {
	var a access
	if data, err := os.ReadFile(accessFile(kit)); err == nil && json.Unmarshal(data, &a) == nil && a.Code != "" && a.Key != "" {
		return a, nil
	}
	if !create {
		return access{}, nil
	}
	a = access{Code: newCode(), Key: randomHex(32)}
	a.ensureTLS()
	return a, saveAccess(kit, a)
}

var accessMu sync.Mutex

// changeAccess changes share.json as it is now, one change at a time: the running kit and ./kit share both change
// it. A lock file beside it holds other programs off; one that a program left behind stops counting after a few
// seconds. change says whether it changed anything.
func changeAccess(kit string, change func(a *access) bool) (access, error) {
	accessMu.Lock()
	defer accessMu.Unlock()
	lock := strings.TrimSuffix(accessFile(kit), ".json") + ".lock"
	_ = os.MkdirAll(filepath.Dir(lock), 0o755)
	for end := time.Now().Add(6 * time.Second); time.Now().Before(end); time.Sleep(20 * time.Millisecond) {
		if f, err := os.OpenFile(lock, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600); err == nil {
			f.Close()
			defer os.Remove(lock)
			break
		}
		if st, err := os.Stat(lock); err == nil && time.Since(st.ModTime()) > 5*time.Second {
			os.Remove(lock)
		}
	}
	a, err := loadAccess(kit, true)
	if err != nil || !change(&a) {
		return a, err
	}
	return a, saveAccess(kit, a)
}

// setCode makes code the access code. The old one joins the codes that are out of date, and wrong codes count from
// nothing again.
func (a *access) setCode(code string) {
	if code == a.Code {
		return
	}
	old := []string{sha256Hex(a.Code)}
	for _, h := range a.Old {
		if h != sha256Hex(code) && h != old[0] && len(old) < oldCodes {
			old = append(old, h)
		}
	}
	a.Code, a.Old, a.Wrong = code, old, 0
}

// remove signs one phone or laptop out and gives the kit a new code, so the device can't come back in with the old
// one. The others keep their keys. It gives the device's name, or "" if no device has that ID.
func (a *access) remove(id string) string {
	for i, d := range a.Devices {
		if d.ID == id {
			a.Devices = append(a.Devices[:i:i], a.Devices[i+1:]...)
			a.setCode(newCode())
			return d.Name
		}
	}
	return ""
}

// add keeps a device that typed the code, under the SHA-256 of its new key. Past maxDevices, the one seen longest
// ago goes.
func (a *access) add(name, key string) {
	now := time.Now().UTC().Format(time.RFC3339)
	id := randomHex(3)
	for a.device(id) >= 0 {
		id = randomHex(3)
	}
	a.Devices = append(a.Devices, device{ID: id, Name: name, Key: sha256Hex(key), Added: now, Seen: now})
	for len(a.Devices) > maxDevices {
		oldest := 0
		for i, d := range a.Devices {
			if d.Seen < a.Devices[oldest].Seen {
				oldest = i
			}
		}
		a.Devices = append(a.Devices[:oldest:oldest], a.Devices[oldest+1:]...)
	}
}

// device is the index of the device with this ID, or -1.
func (a *access) device(id string) int {
	for i, d := range a.Devices {
		if d.ID == id {
			return i
		}
	}
	return -1
}

func sha256Hex(s string) string {
	h := sha256.Sum256([]byte(s))
	return hex.EncodeToString(h[:])
}

// newKey is a device's own key: 256 random bits, in the letters a cookie can hold.
func newKey() string {
	b := make([]byte, 32)
	_, _ = rand.Read(b)
	return keyPrefix + base64.RawURLEncoding.EncodeToString(b)
}

// deviceName is what Share with family calls a browser that came in: Safari on iPhone.
func deviceName(ua string) string {
	has := func(s ...string) bool {
		for _, x := range s {
			if strings.Contains(ua, x) {
				return true
			}
		}
		return false
	}
	browser, system := "A browser", ""
	switch {
	case has("Edg/", "EdgA/", "EdgiOS/"):
		browser = "Edge"
	case has("SamsungBrowser/"):
		browser = "Samsung Internet"
	case has("Firefox/", "FxiOS/"):
		browser = "Firefox"
	case has("OPR/", "OPiOS/"):
		browser = "Opera"
	case has("Chrome/", "CriOS/"):
		browser = "Chrome"
	case has("Safari/"):
		browser = "Safari"
	}
	switch {
	case has("iPhone"):
		system = "iPhone"
	case has("iPad"):
		system = "iPad"
	case has("Android"):
		system = "Android"
	case has("Windows"):
		system = "Windows"
	case has("CrOS"):
		system = "Chromebook"
	case has("Macintosh"): // an iPad's Safari says so too
		system = "Mac"
	case has("Linux"):
		system = "Linux"
	}
	if system == "" {
		return browser
	}
	return browser + " on " + system
}

// appName is the name Tinfoil Kit for iPhone and Android gives itself when it joins: printable, and short.
func appName(s string) string {
	s = strings.Join(strings.FieldsFunc(s, func(r rune) bool { return !unicode.IsPrint(r) || unicode.IsSpace(r) }), " ")
	if r := []rune(s); len(r) > 40 {
		s = string(r[:40])
	}
	if s == "" {
		return "Tinfoil Kit on a phone"
	}
	return s
}

func newCode() string {
	var b strings.Builder
	for i := 0; i < 8; i++ {
		n, _ := rand.Int(rand.Reader, big.NewInt(10))
		b.WriteString(n.String())
	}
	return b.String()
}

func randomHex(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func cleanCode(s string) string {
	return strings.Map(func(r rune) rune {
		if unicode.IsSpace(r) || r == '-' {
			return -1
		}
		return r
	}, s)
}

var codePattern = regexp.MustCompile(`^[A-Za-z0-9]{6,64}$`)

func validCode(s string) bool { return codePattern.MatchString(cleanCode(s)) }

// prettyCode reads 8 digits as two groups: 4821 7736.
func prettyCode(code string) string {
	for _, r := range code {
		if r < '0' || r > '9' {
			return code
		}
	}
	var parts []string
	for i := 0; i < len(code); i += 4 {
		parts = append(parts, code[i:min(i+4, len(code))])
	}
	return strings.Join(parts, " ")
}

var homeNetworks = func() []*net.IPNet {
	var nets []*net.IPNet
	for _, s := range []string{
		"10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", // home networks
		"127.0.0.0/8", "169.254.0.0/16", // this computer, and networks with no router
		"100.64.0.0/10", // carrier-grade NAT and Tailscale
	} {
		_, n, _ := net.ParseCIDR(s)
		nets = append(nets, n)
	}
	return nets
}()

func onHomeNetwork(s string) bool {
	ip := net.ParseIP(strings.SplitN(s, "%", 2)[0])
	if ip == nil || ip.To4() == nil {
		return false
	}
	for _, n := range homeNetworks {
		if n.Contains(ip.To4()) {
			return true
		}
	}
	return false
}

// Names only a home network hands out. A website elsewhere can't point one of these at this computer.
var localSuffixes = []string{".local", ".lan", ".home", ".internal", ".localdomain", ".home.arpa", ".fritz.box", ".ts.net"}

// localHost says whether a Host header names this computer the way a home network does: an address, a bare name
// like homeserver, or a name like homeserver.local. A web page elsewhere can point a name it owns at this computer
// and reach the gate as its own site (DNS rebinding), so other names are turned away.
func localHost(host string) bool {
	name := strings.ToLower(strings.TrimSpace(host))
	if strings.HasPrefix(name, "[") {
		name = strings.SplitN(name[1:], "]", 2)[0]
	} else if i := strings.LastIndex(name, ":"); i >= 0 {
		name = name[:i]
	}
	name = strings.TrimRight(name, ".")
	if net.ParseIP(name) != nil || !strings.Contains(name, ".") {
		return true
	}
	for _, s := range localSuffixes {
		if strings.HasSuffix(name, s) {
			return true
		}
	}
	return false
}

// lanIPs lists this computer's IPv4 addresses on its network, the likeliest first. KIT_LAN_IP picks one by hand.
// Nothing here sends anything or looks up a name: on a Mac, either would ask to "find devices on local networks".
func lanIPs() []string {
	if v := os.Getenv("KIT_LAN_IP"); v != "" {
		return []string{v}
	}
	var found []string
	add := func(ip string) {
		ip = strings.TrimSpace(ip)
		for _, f := range found {
			if f == ip {
				return
			}
		}
		if ip != "" && onHomeNetwork(ip) && !strings.HasPrefix(ip, "127.") && !strings.HasPrefix(ip, "169.254.") {
			found = append(found, ip)
		}
	}
	addInterface := func(ifc net.Interface) {
		if ifc.Flags&net.FlagUp == 0 || ifc.Flags&net.FlagLoopback != 0 {
			return
		}
		addrs, _ := ifc.Addrs()
		for _, a := range addrs {
			if n, ok := a.(*net.IPNet); ok && n.IP.To4() != nil {
				add(n.IP.String())
			}
		}
	}
	ifaces, _ := net.Interfaces()
	if mac {
		// The network the default route goes through first: the routing table says, with nothing sent.
		out, _ := exec.Command("route", "-n", "get", "default").Output()
		if m := regexp.MustCompile(`(?m)^\s*interface:\s*(\S+)`).FindSubmatch(out); m != nil {
			for _, ifc := range ifaces {
				if ifc.Name == string(m[1]) {
					addInterface(ifc)
				}
			}
		}
	} else {
		// Which address a route to the router would use: connecting a UDP socket sends nothing, and works offline.
		for _, probe := range []string{"192.168.0.1:9", "10.0.0.1:9", "172.16.0.1:9"} {
			if c, err := net.Dial("udp4", probe); err == nil {
				if a, ok := c.LocalAddr().(*net.UDPAddr); ok {
					add(a.IP.String())
				}
				c.Close()
			}
		}
	}
	for _, ifc := range ifaces {
		addInterface(ifc)
	}
	return found
}

// localName is name.local, when other devices can find this computer by name (Bonjour on a Mac, Avahi on Linux).
// Phones can't find a Windows PC by name.
func localName() string {
	name := ""
	switch {
	case windows:
		return ""
	case mac:
		out, _ := exec.Command("scutil", "--get", "LocalHostName").Output()
		name = strings.TrimSpace(string(out))
	default:
		if _, err := os.Stat("/run/avahi-daemon/pid"); err == nil {
			h, _ := os.Hostname()
			name = strings.SplitN(h, ".", 2)[0]
		}
	}
	if regexp.MustCompile(`^[A-Za-z0-9-]+$`).MatchString(name) {
		return name + ".local"
	}
	return ""
}

// ----------------------------------------------------------------------------- the networks it shares on

// A kit on a laptop goes to cafés and hotels with it. Sharing stays on the networks it was turned on in: on any other,
// the gate turns every connection away and stops telling phones the kit is there, until the person shares on that
// network too. A network is known by its router's hardware address, which the computer has at hand from talking to
// it, and also by the router's address and the network's size, for when it hasn't. A network with no router is this
// computer's own (its hotspot, or a network for its virtual machines or for Tailscale), so the kit shares on it.

// network is one network this computer is on: its address on it, what tells the network apart, how to know it again
// if the router's hardware address is missing next time, and whether it has a router.
type network struct {
	IP, ID, Alt string
	Routed      bool
}

// router is where a network sends what's for elsewhere: its address, and its hardware address when the computer has
// it at hand.
type router struct{ IP, MAC string }

const (
	maxNetworks = 32 // the most share.json keeps: two for each network
	netEvery    = 5 * time.Second
)

// netHash is how share.json keeps a network: hashed, so the file doesn't say which router a home has.
func netHash(id string) string { return sha256Hex("network " + id)[:16] }

// remember adds the networks this computer is on to those the kit shares on. fresh forgets the others first, as
// turning sharing on does. It says whether anything changed.
func (a *access) remember(nets []network, fresh bool) bool {
	var next []string
	if !fresh {
		next = append(next, a.Networks...)
	}
	for _, n := range nets {
		for _, id := range []string{n.ID, n.Alt} {
			if n.Routed && id != "" && !contains(next, netHash(id)) {
				next = append(next, netHash(id))
			}
		}
	}
	if len(next) > maxNetworks {
		next = next[len(next)-maxNetworks:]
	}
	changed := strings.Join(next, " ") != strings.Join(a.Networks, " ")
	a.Networks = next
	return changed
}

// sharing is where the kit shares, of the networks this computer is on.
type sharing struct {
	nets    []network
	ok      map[string]bool // by this computer's address on each: whether the gate takes connections there
	address string          // the address other devices open the kit at, or ""
	paused  bool            // a network here has a router, and sharing wasn't turned on in it
	home    bool            // a home server
}

// whereShared works out where the kit shares: on the networks sharing was turned on in, on all of them until it has
// remembered one, on any network with no router, and on any network at all for a home server, which stays put.
func whereShared(remembered []string, nets []network, home bool) sharing {
	s := sharing{nets: nets, ok: map[string]bool{}, home: home}
	for _, n := range nets {
		s.ok[n.IP] = home || !n.Routed || len(remembered) == 0 || contains(remembered, netHash(n.ID))
		s.paused = s.paused || !s.ok[n.IP]
	}
	// Phones and laptops are on the likeliest network with a router. While sharing is paused on one, the kit gives no
	// address: another could be for a VPN or for virtual machines, and the phones are on the paused one.
	for _, n := range nets {
		if !s.paused && s.address == "" && (n.Routed || !routed(nets)) {
			s.address = n.IP
		}
	}
	return s
}

// routed says whether any of these networks has a router.
func routed(nets []network) bool {
	for _, n := range nets {
		if n.Routed {
			return true
		}
	}
	return false
}

// homeServer says whether this kit starts with the computer (./kit autostart on).
func homeServer(kit string) bool { return autostartState(kit, "") == "on" }

// pausedWords is what the kit's window and ./kit share say on a network the kit doesn't share on.
func pausedWords() string {
	return "  Sharing is paused: this computer is on a network you haven't shared the kit on. To share it\n" +
		"  here too, open Share with family on the kit page, or run " + kitCmd("share on") + "."
}

var netCache struct {
	sync.Mutex
	at   time.Time
	pick string // KIT_LAN_IP as it was
	nets []network
}

// networksHere lists the networks this computer is on, the likeliest first, and looks again at most every 2
// seconds. KIT_NETWORK names a file that says instead, for tests: a line for each, like "192.168.1.20 home".
func networksHere() []network {
	if f := os.Getenv("KIT_NETWORK"); f != "" {
		data, _ := os.ReadFile(f)
		var nets []network
		for _, line := range strings.Split(string(data), "\n") {
			if w := strings.Fields(line); len(w) == 2 {
				nets = append(nets, network{IP: w[0], ID: "test " + w[1], Routed: true})
			}
		}
		return nets
	}
	netCache.Lock()
	defer netCache.Unlock()
	if pick := os.Getenv("KIT_LAN_IP"); time.Since(netCache.at) > 2*time.Second || pick != netCache.pick {
		names, subnets := interfaces()
		netCache.nets, netCache.at, netCache.pick = findNetworks(lanIPs(), routerTable(names), subnets), time.Now(), pick
	}
	return netCache.nets
}

// findNetworks tells apart the networks this computer's addresses are on.
func findNetworks(ips []string, routers map[string]router, subnets map[string]string) []network {
	var nets []network
	for _, ip := range ips {
		r, sub := routers[ip], subnets[ip]
		n := network{IP: ip, Routed: r.IP != ""}
		switch {
		case r.MAC != "":
			n.ID, n.Alt = "router "+r.MAC, "router "+r.IP+" on "+sub
		case r.IP != "":
			n.ID = "router " + r.IP + " on " + sub
		case sub != "": // no router: a cable to another computer, or this computer's own hotspot
			n.ID = "network " + sub
		default:
			n.ID = "address " + ip
		}
		nets = append(nets, n)
	}
	return nets
}

// interfaces gives each of this computer's IPv4 addresses its network interface's name, and its network as
// 192.168.1.0/24.
func interfaces() (names, subnets map[string]string) {
	names, subnets = map[string]string{}, map[string]string{}
	ifaces, _ := net.Interfaces()
	for _, ifc := range ifaces {
		addrs, _ := ifc.Addrs()
		for _, a := range addrs {
			if n, ok := a.(*net.IPNet); ok && n.IP.To4() != nil {
				ip := n.IP.String()
				names[ip], subnets[ip] = ifc.Name, (&net.IPNet{IP: n.IP.Mask(n.Mask), Mask: n.Mask}).String()
			}
		}
	}
	return names, subnets
}

// routerTable gives each of this computer's addresses its network's router, from the computer's own routing and ARP
// tables. Nothing is sent: sending to the router would ask a Mac's permission to find devices on local networks.
func routerTable(names map[string]string) map[string]router {
	switch {
	case windows:
		return windowsRouters(table("route", "print", "-4"), table("arp", "-a"))
	case mac:
		return byAddress(macRouters(table("netstat", "-rn", "-f", "inet"), table("arp", "-an")), names)
	}
	route, _ := os.ReadFile("/proc/net/route")
	arp, _ := os.ReadFile("/proc/net/arp")
	return byAddress(linuxRouters(string(route), string(arp)), names)
}

// table is what one of the computer's own commands prints, or "" if it takes more than a few seconds.
func table(name string, args ...string) string {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	out, _ := exec.CommandContext(ctx, name, args...).Output()
	return string(out)
}

// byAddress gives each address the router of its network interface.
func byAddress(routers map[string]router, names map[string]string) map[string]router {
	out := map[string]router{}
	for ip, name := range names {
		if r, ok := routers[name]; ok {
			out[ip] = r
		}
	}
	return out
}

// linuxRouters reads /proc/net/route and /proc/net/arp: each interface's default route with the lowest metric, and
// the router's hardware address when the kernel has it.
func linuxRouters(route, arp string) map[string]router {
	out, metric := map[string]router{}, map[string]int{}
	for _, line := range strings.Split(route, "\n") {
		f := strings.Fields(line)
		if len(f) < 7 || f[1] != "00000000" {
			continue
		}
		flags, err1 := strconv.ParseUint(f[3], 16, 16)
		gw, err2 := strconv.ParseUint(f[2], 16, 32)
		m, err3 := strconv.Atoi(f[6])
		if err1 != nil || err2 != nil || err3 != nil || flags&2 == 0 || gw == 0 { // 2: RTF_GATEWAY
			continue
		}
		if old, seen := metric[f[0]]; seen && old <= m {
			continue
		}
		metric[f[0]] = m
		out[f[0]] = router{IP: net.IPv4(byte(gw), byte(gw>>8), byte(gw>>16), byte(gw>>24)).String()} // little-endian
	}
	for _, line := range strings.Split(arp, "\n") {
		f := strings.Fields(line)
		if len(f) < 6 {
			continue
		}
		flags, err := strconv.ParseUint(strings.TrimPrefix(f[2], "0x"), 16, 16)
		if r, ok := out[f[5]]; ok && err == nil && flags&2 != 0 && r.IP == f[0] { // 2: ATF_COM, the address is known
			r.MAC = normMAC(f[3])
			out[f[5]] = r
		}
	}
	return out
}

var macARP = regexp.MustCompile(`\((\d{1,3}(?:\.\d{1,3}){3})\) at ([0-9a-fA-F:]+) on (\S+)`)

// macRouters reads netstat -rn -f inet and arp -an on a Mac: each interface's first default route, and the router's
// hardware address when the Mac has it.
func macRouters(netstat, arp string) map[string]router {
	out, netif := map[string]router{}, -1
	for _, line := range strings.Split(netstat, "\n") {
		f := strings.Fields(line)
		if len(f) > 0 && f[0] == "Destination" {
			netif = -1
			for i, w := range f {
				if w == "Netif" {
					netif = i
				}
			}
			continue
		}
		if netif < 0 || len(f) <= netif || f[0] != "default" || net.ParseIP(f[1]).To4() == nil {
			continue
		}
		if _, seen := out[f[netif]]; !seen {
			out[f[netif]] = router{IP: f[1]}
		}
	}
	for _, m := range macARP.FindAllStringSubmatch(arp, -1) {
		if r, ok := out[m[3]]; ok && r.IP == m[1] {
			r.MAC = normMAC(m[2])
			out[m[3]] = r
		}
	}
	return out
}

var (
	winRoute = regexp.MustCompile(`(?m)^\s*0\.0\.0\.0\s+0\.0\.0\.0\s+(\d{1,3}(?:\.\d{1,3}){3})\s+(\d{1,3}(?:\.\d{1,3}){3})\s+(\d+)\s*$`)
	winIface = regexp.MustCompile(`(\d{1,3}(?:\.\d{1,3}){3})\s+---\s+0x[0-9a-fA-F]+`)
	winARP   = regexp.MustCompile(`^\s*(\d{1,3}(?:\.\d{1,3}){3})\s+([0-9a-fA-F]{2}(?:-[0-9a-fA-F]{2}){5})\s`)
)

// windowsRouters reads route print -4 and arp -a on Windows, which name each network by this computer's address on
// it: each one's default route with the lowest metric, and the router's hardware address when Windows has it. Only
// the addresses and numbers are read, as the words are in the computer's own language.
func windowsRouters(route, arp string) map[string]router {
	out, metric := map[string]router{}, map[string]int{}
	for _, m := range winRoute.FindAllStringSubmatch(route, -1) {
		n, _ := strconv.Atoi(m[3])
		if old, seen := metric[m[2]]; seen && old <= n {
			continue
		}
		metric[m[2]], out[m[2]] = n, router{IP: m[1]}
	}
	iface := ""
	for _, line := range strings.Split(arp, "\n") {
		if m := winIface.FindStringSubmatch(line); m != nil {
			iface = m[1]
		} else if m := winARP.FindStringSubmatch(line); m != nil {
			if r, ok := out[iface]; ok && r.IP == m[1] {
				r.MAC = normMAC(m[2])
				out[iface] = r
			}
		}
	}
	return out
}

// normMAC writes a hardware address as aa:bb:cc:dd:ee:ff, from the ways the computers' tables write it (a Mac leaves
// out leading zeros, Windows uses dashes), or "" for none.
func normMAC(s string) string {
	parts := strings.FieldsFunc(strings.ToLower(s), func(r rune) bool { return r == ':' || r == '-' })
	if len(parts) != 6 {
		return ""
	}
	none, all := true, true
	for i, p := range parts {
		v, err := strconv.ParseUint(p, 16, 8)
		if err != nil {
			return ""
		}
		parts[i] = fmt.Sprintf("%02x", v)
		none, all = none && v == 0, all && v == 255
	}
	if none || all {
		return ""
	}
	return strings.Join(parts, ":")
}

// joinURL is the link in the QR code: it opens the kit and lets the device in. The phone app also takes the kit's
// key from it (pin), for encrypted connections.
func joinURL(host, code, pin string) string {
	link := "http://" + host + "/?code=" + url.QueryEscape(code)
	if pin != "" {
		link += "&pin=" + pin
	}
	return link
}

// gatePort is the port the gate answers on: share_port, or the next free one the launcher took because another
// program had it. 0 when the kit isn't shared right now.
func gatePort(port int) int {
	client := &http.Client{Timeout: time.Second, Transport: &http.Transport{Proxy: nil, DisableKeepAlives: true}}
	for p := port; p < port+10; p++ {
		resp, err := client.Head(fmt.Sprintf("http://127.0.0.1:%d/", p))
		if err == nil {
			resp.Body.Close()
			if resp.Header.Get("Server") == "TinfoilKit" {
				return p
			}
		}
	}
	return 0
}

func banner(kit string, port int, qr bool) string {
	a, _ := changeAccess(kit, (*access).ensureTLS) // a kit from before it had a key gets one, for the QR code
	w := whereShared(a.Networks, networksHere(), homeServer(kit))
	if len(w.nets) == 0 {
		return fmt.Sprintf("  Sharing is on (access code %s), but this computer isn't on a home network.\n"+
			"  Connect it to your Wi-Fi or router (no internet needed), then run %s to see its\n  address.",
			prettyCode(a.Code), kitCmd("share"))
	}
	if w.address == "" {
		return pausedWords()
	}
	lines := []string{
		fmt.Sprintf("  On your home network: open http://%s:%d on a phone or laptop", w.address, port),
		"  Access code: " + prettyCode(a.Code),
	}
	if name := localName(); name != "" {
		lines = append(lines, fmt.Sprintf("  Laptops can also use http://%s:%d", name, port))
	}
	if qr && colorsOn() {
		if g, err := qrCode(joinURL(fmt.Sprintf("%s:%d", w.address, port), a.Code, a.pin()), -1); err == nil {
			lines = append(lines, "  Or scan this with a phone's camera:", "", qrText(g), "")
		}
	}
	return strings.Join(lines, "\n")
}

func runBanner(args []string) int {
	fs := newFlags("banner")
	root := fs.String("root", "", "the kit folder")
	port := fs.Int("port", 8000, "share_port")
	qr := fs.Bool("qr", false, "draw the QR code even when not printing to a terminal")
	if fs.Parse(args) != nil {
		return 2
	}
	kit := kitLayout(*root).kit
	p := gatePort(*port)
	if p == 0 {
		p = *port
	}
	say(banner(kit, p, *qr || isTerminal(os.Stdout)))
	return 0
}

// ----------------------------------------------------------------------------- encryption, for the phone app

// Browsers use plain HTTP: a certificate no authority signed would have them warn, and teach people to click through
// warnings. Tinfoil Kit for iPhone and Android speaks TLS to the same port instead, and trusts only the kit's own
// key: the QR code's link carries the key's fingerprint (pin), so to a phone that scanned it, another device on the
// Wi-Fi can't pass for the kit or read what it copies. A phone that typed the address trusts the key it first sees,
// and warns if that ever changes.

// ensureTLS gives the kit a key for encrypted connections if it has none, or one that won't read. It says whether it
// made one.
func (a *access) ensureTLS() bool {
	if _, err := tlsKey(a.TLS); err == nil {
		return false
	}
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return false
	}
	der, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		return false
	}
	a.TLS = base64.StdEncoding.EncodeToString(der)
	return true
}

// tlsKey reads the kit's key for encrypted connections, as share.json keeps it.
func tlsKey(s string) (*ecdsa.PrivateKey, error) {
	der, err := base64.StdEncoding.DecodeString(s)
	if err != nil {
		return nil, err
	}
	k, err := x509.ParsePKCS8PrivateKey(der)
	if err != nil {
		return nil, err
	}
	key, ok := k.(*ecdsa.PrivateKey)
	if !ok {
		return nil, errors.New("the kit's key isn't an ECDSA key")
	}
	return key, nil
}

// pin is the fingerprint the phone app checks the kit's key against: the SHA-256 of its public key as a certificate
// has it (SubjectPublicKeyInfo), in URL-safe base64 without padding. "" until the kit has a key.
func (a access) pin() string {
	key, err := tlsKey(a.TLS)
	if err != nil {
		return ""
	}
	der, err := x509.MarshalPKIXPublicKey(&key.PublicKey)
	if err != nil {
		return ""
	}
	sum := sha256.Sum256(der)
	return base64.RawURLEncoding.EncodeToString(sum[:])
}

// selfSigned makes the certificate the gate shows for the kit's key. Only the key is pinned, so a new certificate
// at each start does: its name, dates and serial number don't matter.
func selfSigned(key *ecdsa.PrivateKey) (*tls.Certificate, error) {
	serial, err := rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 127))
	if err != nil {
		return nil, err
	}
	now := time.Now()
	tmpl := &x509.Certificate{
		SerialNumber: serial,
		Subject:      pkix.Name{CommonName: "Tinfoil Kit"},
		NotBefore:    now.Add(-time.Hour),
		NotAfter:     now.AddDate(20, 0, 0),
		KeyUsage:     x509.KeyUsageDigitalSignature,
		ExtKeyUsage:  []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
	}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &key.PublicKey, key)
	if err != nil {
		return nil, err
	}
	return &tls.Certificate{Certificate: [][]byte{der}, PrivateKey: key}, nil
}

// plainOrTLS is the gate's listener: plain HTTP for browsers and TLS for the phone app, on one port. A TLS connection
// starts with a handshake record (0x16), and an HTTP request with a letter. Each connection's first byte is waited
// for in a goroutine of its own, so one that sends nothing holds up nobody.
type plainOrTLS struct {
	net.Listener
	tls   *tls.Config
	conns chan net.Conn
	done  chan struct{}
	once  sync.Once
	err   error // why it stopped, once done is closed
}

func newPlainOrTLS(ln net.Listener, cfg *tls.Config) *plainOrTLS {
	l := &plainOrTLS{Listener: ln, tls: cfg, conns: make(chan net.Conn), done: make(chan struct{})}
	go l.run()
	return l
}

func (l *plainOrTLS) run() {
	wait := 5 * time.Millisecond
	for {
		conn, err := l.Listener.Accept()
		switch {
		case errors.Is(err, net.ErrClosed):
			l.stop(err)
			return
		case err != nil: // out of file handles, say: wait a little, as net/http does
			time.Sleep(wait)
			wait = min(2*wait, time.Second)
			continue
		}
		wait = 5 * time.Millisecond
		go l.sort(conn)
	}
}

// sort hands a connection on as what it speaks, once its first byte comes.
func (l *plainOrTLS) sort(conn net.Conn) {
	var first [1]byte
	conn.SetReadDeadline(time.Now().Add(gateIdle))
	if _, err := io.ReadFull(conn, first[:]); err != nil {
		conn.Close()
		return
	}
	conn.SetReadDeadline(time.Time{})
	conn = &peeked{Conn: conn, first: first[0]}
	if first[0] == 0x16 {
		conn = tls.Server(conn, l.tls)
	}
	select {
	case l.conns <- conn:
	case <-l.done:
		conn.Close()
	}
}

func (l *plainOrTLS) Accept() (net.Conn, error) {
	select {
	case conn := <-l.conns:
		return conn, nil
	case <-l.done:
		return nil, l.err
	}
}

func (l *plainOrTLS) Close() error {
	err := l.Listener.Close()
	l.stop(net.ErrClosed)
	return err
}

func (l *plainOrTLS) stop(err error) { l.once.Do(func() { l.err = err; close(l.done) }) }

// peeked is a connection whose first byte plainOrTLS has read already.
type peeked struct {
	net.Conn
	first byte
	given bool
}

func (p *peeked) Read(b []byte) (int, error) {
	if p.given || len(b) == 0 {
		return p.Conn.Read(b)
	}
	p.given, b[0] = true, p.first
	return 1, nil
}

// ----------------------------------------------------------------------------- the gate

const (
	cookieName  = "tinfoilkit"
	maxBody     = 64 * 1000 * 1000 // a photo for the AI goes up as base64
	maxForm     = 4096             // the access code page's form: before the code, nobody sends more
	tries       = 10               // wrong codes allowed from one address in triesWindow
	triesWindow = 10 * time.Minute
	textPlain   = "text/plain; charset=utf-8"
)

// What a device on the network may hold open, with or without the code: a browser opens about six connections, a
// phone copying a book a few. Past these, its new connections are closed at once, so nobody can use up the computer's
// connections. A connection with nothing to ask for gateIdle is closed.
var (
	perDevice = 32
	allDevice = 256
	gateIdle  = 2 * time.Minute
)

var routes = []string{"ai", "data", "tiles", "geocoder", "routing"}

// llama-server's own chat page may ask for its API at the root; the library has nothing at these paths.
var aiPaths = []string{"/v1/", "/props", "/models", "/slots", "/health", "/completion", "/tokenize", "/detokenize",
	"/apply-template", "/infill", "/embedding", "/rerank", "/lora-adapters", "/metrics"}

// llama-server features that run things on this computer (tools, a web proxy). The kit leaves them off; if someone
// turns them on for themselves, they still stay off for the network. Same answer llama-server gives when they're off.
var aiOffPaths = map[string]bool{"/tools": true, "/cors-proxy": true}

const aiOffAnswer = `{"error": {"message": "this feature is disabled", "type": "feature_disabled"}}`

const shareHereOnly = `{"error": "Only the computer the kit runs on can change sharing."}`

var copyHereOnlyAnswer = `{"error": "` + copyHereOnly + `"}`

const familyReadOnly = "Only the computer the kit runs on can change notes and pins. It can let family edit them, in Share with family."

var familyReadOnlyAnswer = `{"error": "` + familyReadOnly + `"}`

// familyData is where the notes, the pins and home are saved: what another device may only read, unless the computer
// lets family edit (familyEdits).
func familyData(path string) bool {
	return path == "/notes" || path == "/places/home" || strings.HasPrefix(path, "/places/pins/")
}

// familyEdits says whether phones and laptops that come in through the gate may change the notes, the pins and home:
// share_edits in the data folder's kit.json, read at each save, so a change counts at once.
func familyEdits(data string) bool {
	return strings.EqualFold(setting(filepath.Join(data, "kit.json"), "share_edits", "false"), "true")
}

var dropRequest = words("connection keep-alive proxy-authorization proxy-connection te trailer transfer-encoding " +
	"upgrade host cookie authorization origin referer content-length expect " + viaGate)

// viaGate marks each request the gate passes to the notes server, so it knows the request came from another device:
// only the computer the kit runs on may change sharing or make a copy.
const viaGate = "tinfoilkit-gate"

var dropResponse = words("connection keep-alive transfer-encoding server date trailer upgrade")
var serverNames = map[string]string{"library": "The library", "ai": "The AI", "data": "Saving notes and pins",
	"tiles": "The map", "geocoder": "Address search", "routing": "Directions"}

func words(s string) map[string]bool {
	m := map[string]bool{}
	for _, w := range strings.Fields(s) {
		m[w] = true
	}
	return m
}

type verdict int

const (
	refused verdict = iota
	allowed
	tooMany  // from this address, for a while
	locked   // from anywhere, until the computer lets new devices in
	outdated // a code that worked once: not a guess, so it doesn't count
)

const (
	wrongWords    = "That code didn't work. Check it and try again."
	outdatedWords = "That code is out of date. Ask for the new one."
	linkWords     = "That link's access code is out of date. Ask for the new one."
	tooManyWords  = "Too many tries. Wait a few minutes, then try again."
	lockedWords   = "The kit stopped taking access codes after too many wrong ones. On the computer it runs on, Share " +
		"with family can let new devices in."
)

// turnedAway is the status and the words for a code that didn't let a device in, typed or in a link.
func turnedAway(v verdict, link bool) (int, string) {
	switch {
	case v == locked:
		return 429, lockedWords
	case v == tooMany:
		return 429, tooManyWords
	case link:
		return 401, linkWords
	case v == outdated:
		return 401, outdatedWords
	}
	return 401, wrongWords
}

type gate struct {
	kit     string
	port    int
	ports   map[string]int
	ln      net.Listener
	srv     *http.Server
	release func() // Windows' keep-awake request

	mu       sync.Mutex
	failures map[string][]time.Time // each address's wrong codes, for tries
	accSeen  bool
	accMtime time.Time
	accSize  int64
	code     string
	cookie   string               // the one cookie of devices from before each had a key of its own
	keys     map[string]string    // the SHA-256 of each device's key: its ID
	seen     map[string]time.Time // when each device was last seen, to the hour
	old      map[string]bool      // the SHA-256 of codes that are out of date
	wrong    int                  // wrong codes in a row, with any share.json couldn't keep
	networks []string             // the networks sharing was turned on in (netHash)
	nets     map[string]bool      // this computer's addresses, and whether the gate shares on each one's network
	netsAt   time.Time
	home     bool             // a home server, which shares on any network
	tlsKey   string           // the kit's key for encrypted connections, as share.json has it
	cert     *tls.Certificate // the certificate the gate shows for it
	certFor  string           // the key cert is for

	checking    sync.Mutex                  // one look at the networks at a time
	state       string                      // "shared" or "paused": where the kit was last on a network
	last        string                      // the same, or "" for on no network, as the log last said
	started     bool                        // the kit's window has said where it shares
	advertise   func() (stop func())        // tells phones on the network that the kit is here
	unadvertise func()                      // stops that, while it's on
	moved       func(shared bool, port int) // tells the kit's window when sharing pauses, or starts again
	logTo       io.Writer
	quit        chan struct{}
	quitOnce    sync.Once
}

func newGate(kit string, port int, ports map[string]int) (*gate, error) {
	if _, err := changeAccess(kit, (*access).ensureTLS); err != nil {
		return nil, err
	}
	// Every interface, IPv4 only. Go looks up no names here (a Mac would ask about local network devices).
	ln, err := net.Listen("tcp4", fmt.Sprintf("0.0.0.0:%d", port))
	if err != nil {
		return nil, err
	}
	g := &gate{kit: kit, port: ln.Addr().(*net.TCPAddr).Port, ports: ports, failures: map[string][]time.Time{},
		release: func() {}, logTo: io.Discard, quit: make(chan struct{})}
	g.ln = newPlainOrTLS(&capped{Listener: ln, per: map[string]int{}, welcome: g.welcome}, &tls.Config{
		MinVersion:     tls.VersionTLS12,
		NextProtos:     []string{"http/1.1"},
		GetCertificate: g.certificate,
	})
	g.srv = &http.Server{Handler: g, ReadHeaderTimeout: time.Minute, IdleTimeout: gateIdle}
	return g, nil
}

// capped is the gate's listener, which holds each device to perDevice connections at once, and everyone to allDevice.
// It turns away at once what comes in on a network the kit doesn't share on.
type capped struct {
	net.Listener
	welcome func(local string) bool
	mu      sync.Mutex
	per     map[string]int
	total   int
}

func (c *capped) Accept() (net.Conn, error) {
	for {
		conn, err := c.Listener.Accept()
		if err != nil {
			return nil, err
		}
		if local, _, _ := net.SplitHostPort(conn.LocalAddr().String()); c.welcome != nil && !c.welcome(local) {
			conn.Close()
			continue
		}
		ip, _, _ := net.SplitHostPort(conn.RemoteAddr().String())
		c.mu.Lock()
		full := c.per[ip] >= perDevice || c.total >= allDevice
		if !full {
			c.per[ip]++
			c.total++
		}
		c.mu.Unlock()
		if full {
			conn.Close()
			continue
		}
		return &counted{Conn: conn, done: func() {
			c.mu.Lock()
			if c.per[ip]--; c.per[ip] <= 0 {
				delete(c.per, ip)
			}
			c.total--
			c.mu.Unlock()
		}}, nil
	}
}

// counted is a connection capped counts until it closes.
type counted struct {
	net.Conn
	once sync.Once
	done func()
}

func (c *counted) Close() error {
	c.once.Do(c.done)
	return c.Conn.Close()
}

func (g *gate) serve(errs io.Writer) error {
	g.srv.ErrorLog = stdlog.New(errs, "", stdlog.LstdFlags)
	return g.srv.Serve(g.ln)
}

// close stops sharing: the gate stops listening and drops every device's connection.
func (g *gate) close() {
	g.quitOnce.Do(func() { close(g.quit) })
	g.checking.Lock()
	if g.unadvertise != nil {
		g.unadvertise()
		g.unadvertise = nil
	}
	g.checking.Unlock()
	g.srv.Close()
	g.ln.Close()
	g.release()
}

// welcome says whether the gate takes a connection that came in at local, this computer's address on one of its
// networks: only on a network the kit shares on, and always from this computer itself.
func (g *gate) welcome(local string) bool {
	g.mu.Lock()
	ok, home, stale := g.nets, g.home, time.Since(g.netsAt) > 2*time.Second
	g.mu.Unlock()
	if stale {
		w := g.refresh()
		ok, home = w.ok, w.home
	}
	shared, known := ok[local]
	ip := net.ParseIP(local)
	return home || shared || !known && ip != nil && ip.IsLoopback()
}

// refresh works out again where the gate shares, for the connections it takes.
func (g *gate) refresh() sharing {
	nets, home := networksHere(), homeServer(g.kit)
	g.mu.Lock()
	defer g.mu.Unlock()
	g.load()
	w := whereShared(g.networks, nets, home)
	g.nets, g.netsAt, g.home = w.ok, time.Now(), home
	return w
}

// watch looks at this computer's networks now, and again every few seconds while the gate runs.
func (g *gate) watch() {
	g.recheck()
	go func() {
		t := time.NewTicker(netEvery)
		defer t.Stop()
		for {
			select {
			case <-g.quit:
				return
			case <-t.C:
				g.recheck()
			}
		}
	}()
}

// recheck looks at this computer's networks again. Phones hear that the kit is here only while the gate shares on one
// of them, and the kit's window hears when sharing pauses on a network it wasn't turned on in, or starts again. A kit
// from before sharing remembered its networks remembers the first one it shares on.
func (g *gate) recheck() {
	g.checking.Lock()
	defer g.checking.Unlock()
	select {
	case <-g.quit:
		return
	default:
	}
	g.mu.Lock()
	g.load()
	learn := len(g.networks) == 0
	g.mu.Unlock()
	if nets := networksHere(); learn && routed(nets) {
		if _, err := changeAccess(g.kit, func(a *access) bool { return len(a.Networks) == 0 && a.remember(nets, true) }); err == nil {
			g.forget()
		}
	}
	w := g.refresh()
	state, shared, known := "", 0, 0
	for _, n := range w.nets {
		if w.ok[n.IP] {
			shared++
		}
		if n.Alt != "" {
			known++
		}
	}
	switch {
	case w.paused:
		state = "paused"
	case w.address != "":
		state = "shared"
	}
	if state == "shared" && g.unadvertise == nil && g.advertise != nil {
		g.unadvertise = g.advertise()
	} else if state != "shared" && g.unadvertise != nil {
		g.unadvertise()
		g.unadvertise = nil
	}
	prev, last := g.state, g.last
	if g.last = state; state != "" {
		g.state = state
	}
	if state != last || !g.started {
		fmt.Fprintf(g.logTo, "%s On %d network(s), sharing on %d; %d known by the router's hardware address\n",
			time.Now().Format("2006/01/02 15:04:05"), len(w.nets), shared, known)
	}
	if !g.started {
		g.started = true // the kit's window said where it shares as it started
		return
	}
	if state != "" && state != prev && (state == "paused" || prev == "paused") && g.moved != nil {
		g.moved(state == "shared", g.port)
	}
}

// forget makes the gate read share.json again, as it does when the file's time or size changes: a change from this
// program can come within the file system's clock tick.
func (g *gate) forget() {
	g.mu.Lock()
	g.accSeen = false
	g.mu.Unlock()
}

// load reads share.json again when it changed: ./kit share, or the kit page, changed the code or the devices. Call
// it with g.mu held.
func (g *gate) load() {
	var mtime time.Time
	var size int64
	if st, err := os.Stat(accessFile(g.kit)); err == nil {
		mtime, size = st.ModTime(), st.Size()
	}
	if g.accSeen && mtime.Equal(g.accMtime) && size == g.accSize {
		return
	}
	a, _ := loadAccess(g.kit, true)
	key, err := hex.DecodeString(a.Key)
	if err != nil {
		key = []byte(a.Key)
	}
	m := hmac.New(sha256.New, key)
	m.Write([]byte(a.Code))
	g.code, g.cookie, g.wrong = a.Code, hex.EncodeToString(m.Sum(nil)), a.Wrong
	g.keys, g.seen, g.old = map[string]string{}, map[string]time.Time{}, map[string]bool{}
	for _, d := range a.Devices {
		g.keys[d.Key] = d.ID
		g.seen[d.ID], _ = time.Parse(time.RFC3339, d.Seen)
	}
	for _, h := range a.Old {
		g.old[h] = true
	}
	g.networks, g.tlsKey = a.Networks, a.TLS
	g.accMtime, g.accSize, g.accSeen = mtime, size, true
}

// certificate is the certificate the gate shows, for the kit's key as share.json has it now.
func (g *gate) certificate(*tls.ClientHelloInfo) (*tls.Certificate, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.load()
	if g.cert == nil || g.certFor != g.tlsKey {
		key, err := tlsKey(g.tlsKey)
		if err != nil {
			return nil, err
		}
		cert, err := selfSigned(key)
		if err != nil {
			return nil, err
		}
		g.cert, g.certFor = cert, g.tlsKey
	}
	return g.cert, nil
}

// pin is the fingerprint of the kit's key, for the QR code's link.
func (g *gate) pin() string {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.load()
	return access{TLS: g.tlsKey}.pin()
}

// access gives the access code, and the cookie of devices from before each had a key of its own.
func (g *gate) access() (string, string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.load()
	return g.code, g.cookie
}

// device is the ID of the device whose key this is, or "". It keeps when the device was last seen, to the hour, so
// share.json isn't written at every request.
func (g *gate) device(key string) string {
	g.mu.Lock()
	g.load()
	id := g.keys[sha256Hex(key)]
	stale := id != "" && time.Since(g.seen[id]) > time.Hour
	if stale {
		g.seen[id] = time.Now()
	}
	g.mu.Unlock()
	if stale {
		now := time.Now().UTC().Format(time.RFC3339)
		_, _ = changeAccess(g.kit, func(a *access) bool {
			i := a.device(id)
			if i >= 0 {
				a.Devices[i].Seen = now
			}
			return i >= 0
		})
	}
	return id
}

// isLocked says whether lockAfter wrong codes in a row came in: then no code works until the computer lets new
// devices in, and devices with a key still do.
func (g *gate) isLocked() bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.load()
	return g.wrong >= lockAfter
}

// countWrong counts a wrong code in share.json, so that stopping the kit doesn't forget it, or a right one, which
// starts the count again.
func (g *gate) countWrong(wrong bool) {
	_, err := changeAccess(g.kit, func(a *access) bool {
		was := a.Wrong
		if a.Wrong = 0; wrong {
			a.Wrong = was + 1
		}
		return a.Wrong != was
	})
	g.mu.Lock()
	defer g.mu.Unlock()
	if err == nil {
		g.accSeen = false
	} else if wrong {
		g.wrong++
	}
}

// join gives a device that typed the right code a key of its own, and keeps it in share.json as name. errOutdated
// means the code changed since the device typed it.
func (g *gate) join(code, name string) (string, error) {
	key, same := newKey(), false
	_, err := changeAccess(g.kit, func(a *access) bool {
		if same = a.Code == code; same {
			a.add(name, key)
			a.Wrong = 0
		}
		return same
	})
	if err == nil && !same {
		err = errOutdated
	}
	if err != nil {
		return "", err
	}
	g.forget()
	return key, nil
}

var errOutdated = errors.New("the access code changed")

func (g *gate) tooMany(ip string) bool {
	now := time.Now()
	g.mu.Lock()
	defer g.mu.Unlock()
	var recent []time.Time
	for _, t := range g.failures[ip] {
		if now.Sub(t) < triesWindow {
			recent = append(recent, t)
		}
	}
	g.failures[ip] = recent
	return len(recent) >= tries
}

func (g *gate) failed(ip string) {
	now := time.Now()
	g.mu.Lock()
	defer g.mu.Unlock()
	for k, v := range g.failures {
		if len(v) == 0 || now.Sub(v[len(v)-1]) >= triesWindow {
			delete(g.failures, k)
		}
	}
	g.failures[ip] = append(g.failures[ip], now)
}

// codeOK checks a code a device typed, or sends with each request: tries from one address in triesWindow, and
// none from anywhere once lockAfter wrong ones came in a row.
func (g *gate) codeOK(ip, given string) verdict {
	given = cleanCode(given)
	g.mu.Lock()
	g.load()
	code, wrong, old := g.code, g.wrong, g.old[sha256Hex(given)]
	g.mu.Unlock()
	switch {
	case wrong >= lockAfter:
		return locked
	case g.tooMany(ip):
		return tooMany
	case subtle.ConstantTimeCompare([]byte(given), []byte(code)) == 1:
		if wrong > 0 {
			g.countWrong(false)
		}
		return allowed
	case old:
		return outdated
	}
	g.failed(ip)
	g.countWrong(true)
	return refused
}

// inByCookie is the device's cookie if it lets it in: its own key, or the one cookie from before each device had
// one, while the code it was made for lasts. Else "".
func (g *gate) inByCookie(r *http.Request) string {
	_, legacy := g.access()
	for _, line := range r.Header.Values("Cookie") {
		for _, part := range strings.Split(line, ";") {
			k, v, _ := strings.Cut(strings.TrimSpace(part), "=")
			if k != cookieName {
				continue
			}
			if strings.HasPrefix(v, keyPrefix) && g.device(v) != "" ||
				!strings.HasPrefix(v, keyPrefix) && subtle.ConstantTimeCompare([]byte(v), []byte(legacy)) == 1 {
				return v
			}
		}
	}
	return ""
}

// signedIn says whether a device is in: by its cookie, which it gives back, or by what it sends as
// Authorization: Bearer, the app's key or, for programs, the access code itself.
func (g *gate) signedIn(r *http.Request, ip string) (verdict, string) {
	if c := g.inByCookie(r); c != "" {
		return allowed, c
	}
	auth := r.Header.Get("Authorization")
	if len(auth) < 7 || !strings.EqualFold(auth[:7], "bearer ") {
		return refused, ""
	}
	token := strings.TrimSpace(auth[7:])
	if !strings.HasPrefix(token, keyPrefix) {
		return g.codeOK(ip, token), ""
	}
	if g.device(token) != "" {
		return allowed, ""
	}
	return refused, "" // a key that was removed, or from before a new code: not a guess
}

// fromElsewhere says whether another website had this browser send a code, from a hidden form or an image, which
// could lock the kit with wrong ones. A link opened from anywhere, a message or another site, still works. Browsers
// from before 2023 don't say.
func fromElsewhere(r *http.Request, link bool) bool {
	switch r.Header.Get("Sec-Fetch-Site") {
	case "cross-site", "same-site":
		return !link || r.Header.Get("Sec-Fetch-Mode") != "navigate" || r.Header.Get("Sec-Fetch-Dest") != "document"
	}
	return false
}

// browserIn is the cookie for a browser that typed the right code: a key of its own, or, if share.json can't keep
// one, the cookie from before.
func (g *gate) browserIn(r *http.Request, code string) (string, error) {
	key, err := g.join(code, deviceName(r.UserAgent()))
	if errors.Is(err, errOutdated) {
		return "", err
	}
	if err != nil {
		_, key = g.access()
	}
	return key, nil
}

func cookieLine(v string) string {
	return cookieName + "=" + v + "; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax"
}

func (g *gate) send(w http.ResponseWriter, r *http.Request, status int, ctype, body string, close bool, extra ...string) {
	h := w.Header()
	h.Set("Content-Type", ctype)
	h.Set("Content-Length", strconv.Itoa(len(body)))
	h.Set("Cache-Control", "no-store")
	for i := 0; i+1 < len(extra); i += 2 {
		h.Add(extra[i], extra[i+1])
	}
	if close {
		h.Set("Connection", "close")
	}
	w.WriteHeader(status)
	if r.Method != "HEAD" {
		io.WriteString(w, body)
	}
}

func (g *gate) redirect(w http.ResponseWriter, r *http.Request, where, cookie string) {
	extra := []string{"Location", where}
	if cookie != "" {
		extra = append(extra, "Set-Cookie", cookieLine(cookie))
	}
	g.send(w, r, http.StatusSeeOther, textPlain, "", false, extra...)
}

func (g *gate) loginPage(w http.ResponseWriter, r *http.Request, status int, next, problem string) {
	e := ""
	if problem != "" {
		e = `<p class="err" role="alert">` + htmlEscape(problem) + `</p>`
	}
	body := strings.Replace(loginHTML, "@@ERROR@@", e, 1)
	body = strings.Replace(body, "@@NEXT@@", htmlEscape(next), 1)
	g.send(w, r, status, "text/html; charset=utf-8", body, false)
}

// publicHost is the address other devices can reach the kit at, for the page to show and the QR code and the link
// it copies to carry: the address this device used, unless that was this computer or a name (not every phone can
// look up one like homeserver.local), which become this computer's address on the home network.
func (g *gate) publicHost(r *http.Request) string {
	host := r.Host
	name := host
	if i := strings.LastIndex(name, ":"); i >= 0 {
		name = name[:i]
	}
	if ip := net.ParseIP(strings.Trim(name, "[]")); ip != nil && ip.To4() != nil && !ip.IsLoopback() {
		return host
	}
	if ip := hereFor(r); ip != "" {
		return fmt.Sprintf("%s:%d", ip, g.port)
	}
	return host
}

// hereFor is this computer's address on the network a request came in on, or else its likeliest one.
func hereFor(r *http.Request) string {
	if a, ok := r.Context().Value(http.LocalAddrContextKey).(net.Addr); ok {
		if s, _, err := net.SplitHostPort(a.String()); err == nil {
			if ip := net.ParseIP(s); ip != nil && ip.To4() != nil && !ip.IsLoopback() {
				return s
			}
		}
	}
	if ips := lanIPs(); len(ips) > 0 {
		return ips[0]
	}
	return ""
}

func (g *gate) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Server", "TinfoilKit")
	ip, _, _ := net.SplitHostPort(r.RemoteAddr)
	if !onHomeNetwork(ip) {
		g.send(w, r, 403, textPlain, "Tinfoil Kit only answers devices on its home network.\n", true)
		return
	}
	if !localHost(r.Host) {
		where := ""
		if ip := hereFor(r); ip != "" {
			where = fmt.Sprintf(" Open http://%s:%d instead.", ip, g.port)
		}
		g.send(w, r, 403, textPlain, "Tinfoil Kit doesn't answer to that name."+where+"\n", true)
		return
	}
	target := r.RequestURI // as sent: the servers behind decode it themselves
	if !strings.HasPrefix(target, "/") {
		target = r.URL.RequestURI()
	}
	upath, query, _ := strings.Cut(strings.SplitN(target, "#", 2)[0], "?")

	if (upath == "/_kit/login" || upath == "/_kit/join") && r.Method == "POST" {
		_ = http.NewResponseController(w).SetReadDeadline(time.Now().Add(30 * time.Second))
		body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxForm))
		if err != nil {
			g.send(w, r, 413, textPlain, "Too big.\n", true)
			return
		}
		if fromElsewhere(r, false) {
			g.send(w, r, 403, textPlain, "Type the access code on the kit's own page.\n", false)
			return
		}
		if upath == "/_kit/join" {
			g.joinApp(w, r, ip, body)
			return
		}
		form, _ := url.ParseQuery(string(body))
		next, given := ownPath(form.Get("next")), cleanCode(form.Get("code"))
		v := g.codeOK(ip, given)
		if v == allowed {
			if cookie, err := g.browserIn(r, given); err == nil {
				g.redirect(w, r, next, cookie)
				return
			}
			v = outdated
		}
		status, words := turnedAway(v, false)
		g.loginPage(w, r, status, next, words)
		return
	}

	// The QR code's link: let the device in, then tidy the address.
	var given []string
	var rest []string
	for _, kv := range parseQuery(query) {
		if kv[0] == "code" {
			given = append(given, kv[1])
		} else if kv[0] != "pin" { // the kit's key, for the phone app
			rest = append(rest, url.QueryEscape(kv[0])+"="+url.QueryEscape(kv[1]))
		}
	}
	if len(given) > 0 && (r.Method == "GET" || r.Method == "HEAD") {
		where := upath
		if len(rest) > 0 {
			where += "?" + strings.Join(rest, "&")
		}
		where = ownPath(where)
		if g.inByCookie(r) != "" { // in already: an old link, or the QR code scanned again
			g.redirect(w, r, where, "")
			return
		}
		if fromElsewhere(r, true) {
			g.send(w, r, 403, textPlain, "Type the access code on the kit's own page.\n", false)
			return
		}
		v := g.codeOK(ip, given[0])
		if v == allowed {
			if cookie, err := g.browserIn(r, cleanCode(given[0])); err == nil {
				g.redirect(w, r, where, cookie)
				return
			}
			v = outdated
		}
		status, words := turnedAway(v, true)
		g.loginPage(w, r, status, where, words)
		return
	}

	v, cookie := g.signedIn(r, ip)
	switch v {
	case tooMany:
		g.send(w, r, 429, "application/json", `{"error": "too many wrong access codes, wait a few minutes"}`, false)
		return
	case locked:
		g.send(w, r, 429, "application/json", `{"error": `+jsonString(lockedWords)+`, "locked": true}`, false)
		return
	case refused, outdated:
		if r.Method == "GET" && (upath == "/" || strings.Contains(r.Header.Get("Accept"), "text/html")) {
			problem := ""
			if g.isLocked() {
				problem = lockedWords
			}
			g.loginPage(w, r, 401, target, problem)
		} else {
			g.send(w, r, 401, "application/json", `{"error": "this needs the kit's access code"}`, false)
		}
		return
	}
	code, _ := g.access()
	if upath == "/_kit/qr.svg" {
		if q, err := qrCode(joinURL(g.publicHost(r), code, g.pin()), -1); err == nil {
			g.send(w, r, 200, "image/svg+xml", qrSVG(q), false)
			return
		}
	}
	if upath == "/ai" {
		g.redirect(w, r, "/ai/", "")
		return
	}
	name, to := "library", target
	routed := false
	for _, rt := range routes {
		if strings.HasPrefix(upath, "/"+rt+"/") {
			name, to, routed = rt, target[len(rt)+1:], true
			break
		}
	}
	if !routed {
		for _, p := range aiPaths {
			if strings.HasPrefix(upath, p) {
				name = "ai"
				break
			}
		}
	}
	if name == "ai" && aiOff(to) {
		g.send(w, r, 403, "application/json", aiOffAnswer, false)
		return
	}
	if name == "data" && r.Method != "GET" && r.Method != "HEAD" && cleanPath(to) == "/share" {
		g.send(w, r, 403, "application/json", shareHereOnly, false)
		return
	}
	if p := cleanPath(to); name == "data" && (p == "/copy" || strings.HasPrefix(p, "/copy/")) {
		g.send(w, r, 403, "application/json", copyHereOnlyAnswer, false)
		return
	}
	if name == "data" && r.Method != "GET" && r.Method != "HEAD" && familyData(cleanPath(to)) && !familyEdits(dataDir(g.kit)) {
		g.send(w, r, 403, "application/json", familyReadOnlyAnswer, false)
		return
	}
	inject := name == "library" && upath == "/" && r.Method == "GET"
	if inject && cookie != "" {
		// the kit page: the cookie again, for another year, and a key of its own for a device with the cookie from
		// before
		if !strings.HasPrefix(cookie, keyPrefix) {
			if key, err := g.join(code, deviceName(r.UserAgent())); err == nil {
				cookie = key
			}
		}
		w.Header().Add("Set-Cookie", cookieLine(cookie))
	}
	g.proxy(w, r, name, to, inject, code)
}

// joinApp lets Tinfoil Kit for iPhone and Android in: POST /_kit/join with {"code", "name"} gives it a key of its
// own, which it then sends as Authorization: Bearer. JSON only, which another website can't send without asking.
func (g *gate) joinApp(w http.ResponseWriter, r *http.Request, ip string, body []byte) {
	answer := func(status int, v map[string]any) {
		b, _ := json.Marshal(v)
		g.send(w, r, status, "application/json", string(b), false)
	}
	var j struct {
		Code string `json:"code"`
		Name string `json:"name"`
	}
	if !strings.HasPrefix(strings.ToLower(r.Header.Get("Content-Type")), "application/json") || json.Unmarshal(body, &j) != nil {
		answer(400, map[string]any{"error": `Send JSON: {"code": "48217736", "name": "Pat's iPhone"}.`})
		return
	}
	given := cleanCode(j.Code)
	v := g.codeOK(ip, given)
	if v == allowed {
		key, err := g.join(given, appName(j.Name))
		if err == nil {
			answer(200, map[string]any{"key": key})
			return
		}
		if !errors.Is(err, errOutdated) {
			answer(503, map[string]any{"error": "The kit couldn't keep this phone's key: " + errText(err) + "."})
			return
		}
		v = outdated
	}
	status, words := turnedAway(v, false)
	no := map[string]any{"error": words}
	if v == locked {
		no["locked"] = true
	}
	answer(status, no)
}

func readBody(w http.ResponseWriter, r *http.Request) ([]byte, error) {
	return io.ReadAll(http.MaxBytesReader(w, r.Body, maxBody))
}

// ownPath is where to send a device once it's in: a path on the kit, or the kit page. Never //elsewhere, nor
// /<tab>/elsewhere, which a browser reads as //elsewhere once it drops the tab.
func ownPath(p string) string {
	bad := strings.IndexFunc(p, func(r rune) bool { return r <= ' ' || r == 0x7f || r == '\\' }) >= 0
	if bad || !strings.HasPrefix(p, "/") || strings.HasPrefix(p, "//") {
		return "/"
	}
	return p
}

// idleConn gives up on a server that says nothing for 15 minutes; a model can think for minutes.
type idleConn struct{ net.Conn }

func (c idleConn) Read(b []byte) (int, error) {
	_ = c.SetReadDeadline(time.Now().Add(15 * time.Minute))
	return c.Conn.Read(b)
}

func (g *gate) proxy(w http.ResponseWriter, r *http.Request, name, to string, inject bool, code string) {
	port, what := g.ports[name], serverNames[name]
	body, err := readBody(w, r)
	if err != nil {
		g.send(w, r, 413, textPlain, "Too big.\n", true)
		return
	}
	if port == 0 {
		g.send(w, r, 502, textPlain, what+" isn't part of this kit.\n", false)
		return
	}
	notRunning := func() {
		g.send(w, r, 502, textPlain, what+" isn't running yet. It can take a minute to start: try again soon.\n", false)
	}
	conn, err := net.DialTimeout("tcp", fmt.Sprintf("127.0.0.1:%d", port), 10*time.Second)
	if err != nil {
		notRunning()
		return
	}
	defer conn.Close()
	var req bytes.Buffer
	fmt.Fprintf(&req, "%s %s HTTP/1.1\r\nHost: 127.0.0.1:%d\r\n", r.Method, to, port)
	if name == "data" {
		fmt.Fprintf(&req, "%s: 1\r\n", viaGate)
	}
	keys := make([]string, 0, len(r.Header))
	for k := range r.Header {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		low := strings.ToLower(k)
		if dropRequest[low] || (inject && (low == "accept-encoding" || low == "if-none-match" || low == "if-modified-since")) {
			continue
		}
		for _, v := range r.Header[k] {
			fmt.Fprintf(&req, "%s: %s\r\n", k, v)
		}
	}
	if r.ContentLength != 0 || len(r.TransferEncoding) > 0 {
		fmt.Fprintf(&req, "Content-Length: %d\r\n", len(body))
	}
	req.WriteString("\r\n")
	req.Write(body)
	_ = conn.SetWriteDeadline(time.Now().Add(15 * time.Minute))
	if _, err := conn.Write(req.Bytes()); err != nil {
		notRunning()
		return
	}
	br := bufio.NewReader(idleConn{conn})
	resp, err := http.ReadResponse(br, &http.Request{Method: r.Method})
	for err == nil && resp.StatusCode >= 100 && resp.StatusCode < 200 && resp.StatusCode != 101 {
		resp, err = http.ReadResponse(br, &http.Request{Method: r.Method})
	}
	if err != nil {
		notRunning()
		return
	}
	defer resp.Body.Close()
	g.relay(w, r, resp, inject, code)
}

func (g *gate) relay(w http.ResponseWriter, r *http.Request, resp *http.Response, inject bool, code string) {
	h := w.Header()
	h["Content-Type"] = nil // only the server's own: no guessing
	for k, vs := range resp.Header {
		low := strings.ToLower(k)
		if dropResponse[low] || strings.HasPrefix(low, "access-control-") {
			continue
		}
		for _, v := range vs {
			h.Add(k, v)
		}
	}
	if inject && resp.StatusCode == 200 && strings.Contains(resp.Header.Get("Content-Type"), "text/html") {
		// The kit page: tell it that it came through the gate, so it asks the gate for the AI and the map, and
		// whether it may change the notes and pins.
		info := fmt.Sprintf(`{"address": %s, "code": %s, "edits": %t}`, jsonString("http://"+g.publicHost(r)),
			jsonString(prettyCode(code)), familyEdits(dataDir(g.kit)))
		tag := []byte("<script>window.KIT_GATE = " + strings.ReplaceAll(info, "</", `<\/`) + ";</script>")
		data, err := io.ReadAll(resp.Body)
		if err != nil {
			return
		}
		if i := bytes.Index(data, []byte("<head>")); i >= 0 {
			data = append(data[:i+6:i+6], append(tag, data[i+6:]...)...)
		} else {
			data = append(tag, data...)
		}
		for _, k := range []string{"Content-Length", "Etag", "Last-Modified", "Cache-Control"} {
			h.Del(k)
		}
		h.Set("Content-Length", strconv.Itoa(len(data)))
		h.Set("Cache-Control", "no-store")
		w.WriteHeader(resp.StatusCode)
		w.Write(data)
		return
	}
	empty := r.Method == "HEAD" || resp.StatusCode == 204 || resp.StatusCode == 304 || resp.StatusCode < 200
	stream := !empty && resp.Header.Get("Content-Length") == "" // an answer the AI writes as it goes
	w.WriteHeader(resp.StatusCode)
	if empty {
		return
	}
	flusher, _ := w.(http.Flusher)
	buf := make([]byte, 65536)
	for {
		n, err := resp.Body.Read(buf)
		if n > 0 {
			if _, werr := w.Write(buf[:n]); werr != nil {
				return
			}
			if stream && flusher != nil {
				flusher.Flush()
			}
		}
		if err != nil {
			return
		}
	}
}

// aiOff says whether a path is one of aiOffPaths, however it's spelled: llama-server decodes %74ools as /tools.
func aiOff(p string) bool { return aiOffPaths[cleanPath(p)] }

// cleanPath is a request's path as a server might read it: decoded, without its query, dots and doubled slashes.
func cleanPath(p string) string {
	p = strings.SplitN(strings.SplitN(p, "?", 2)[0], "#", 2)[0]
	p = regexp.MustCompile(`/+`).ReplaceAllString("/"+percentDecode(p), "/")
	return path.Clean(p)
}

// percentDecode decodes each %XX it can and leaves the rest, as Python's unquote does.
func percentDecode(s string) string {
	unhex := func(c byte) int {
		switch {
		case c >= '0' && c <= '9':
			return int(c - '0')
		case c >= 'a' && c <= 'f':
			return int(c-'a') + 10
		case c >= 'A' && c <= 'F':
			return int(c-'A') + 10
		}
		return -1
	}
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		if s[i] == '%' && i+2 < len(s) && unhex(s[i+1]) >= 0 && unhex(s[i+2]) >= 0 {
			b.WriteByte(byte(unhex(s[i+1])<<4 | unhex(s[i+2])))
			i += 2
			continue
		}
		b.WriteByte(s[i])
	}
	return b.String()
}

// parseQuery splits a query into its pairs, in order, blank values kept.
func parseQuery(q string) [][2]string {
	var out [][2]string
	for _, part := range strings.Split(q, "&") {
		if part == "" {
			continue
		}
		k, v, _ := strings.Cut(part, "=")
		k = percentDecode(strings.ReplaceAll(k, "+", " "))
		v = percentDecode(strings.ReplaceAll(v, "+", " "))
		out = append(out, [2]string{k, v})
	}
	return out
}

func jsonString(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}

// htmlEscape escapes as Python's html.escape does.
func htmlEscape(s string) string {
	return strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", `"`, "&quot;", "'", "&#x27;").Replace(s)
}

// startGate starts the gate on port, in this program, logging to logPath.
func startGate(kit, logPath string, port int, ports map[string]int, moved func(shared bool, port int)) (*gate, error) {
	logf, _ := os.Create(logPath)
	var out io.Writer = io.Discard
	if logf != nil {
		out = logf
	}
	g, err := newGate(kit, port, ports)
	if err != nil {
		fmt.Fprintf(out, "Can't share on port %d: %s\n", port, errText(err))
		if logf != nil {
			logf.Close()
		}
		return nil, err
	}
	fmt.Fprintf(out, "Sharing on port %d: %s\n", g.port, describePorts(ports))
	g.release, g.logTo, g.moved = stayAwake(), out, moved
	g.advertise = func() func() { return advertise(g.port) }
	g.watch()
	go func() {
		g.serve(out)
		if logf != nil {
			logf.Close()
		}
	}()
	return g, nil
}

// kitService is the kit's Bonjour type, which Tinfoil Kit for iPhone and Android looks for (its app.json lists it).
const kitService = "_tinfoilkit._tcp"

// advertise tells the phones on the home network that the kit is shared here, by this computer's name, as a printer
// says it's there: Tinfoil Kit for iPhone and Android lists the kits it finds, then asks for the access code. The
// computer's own Bonjour does it, with dns-sd on a Mac and avahi-publish on Linux where Avahi runs. On Windows, or
// without them, phones type the kit's address instead. It returns what stops it.
func advertise(port int) (stop func()) {
	var cmd *exec.Cmd
	name, p := computerName(), strconv.Itoa(port)
	switch {
	case mac:
		cmd = exec.Command("dns-sd", "-R", name, kitService, "local", p, "v=1")
	case !windows:
		if avahi, err := exec.LookPath("avahi-publish"); err == nil {
			cmd = exec.Command(avahi, "-s", name, kitService, p, "v=1")
		}
	}
	if cmd == nil || cmd.Start() != nil {
		return func() {}
	}
	done := make(chan struct{})
	go func() { cmd.Wait(); close(done) }()
	return func() {
		cmd.Process.Kill()
		<-done
	}
}

// computerName is what phones list the kit by: this computer's name, as its owner set it (Travis's MacBook Pro).
func computerName() string {
	name := ""
	if mac {
		out, _ := exec.Command("scutil", "--get", "ComputerName").Output()
		name = strings.TrimSpace(string(out))
	}
	if name == "" {
		h, _ := os.Hostname()
		name = strings.SplitN(h, ".", 2)[0]
	}
	if name == "" {
		name = "Tinfoil Kit"
	}
	for len(name) > 63 { // Bonjour's longest name, in bytes
		_, size := utf8.DecodeLastRuneInString(name)
		name = name[:len(name)-size]
	}
	return name
}

// sharer turns sharing on and off while the kit runs, for the kit page on this computer (the notes server's PUT
// /share): it starts or stops the gate on the spot, and saves share_on_network so the kit starts the same way next
// time.
type sharer struct {
	kit  string
	port int                     // share_port
	open func() (*gate, error)   // starts the gate on share_port, or the next free port
	told func(on bool, port int) // tells the kit's window
	mu   sync.Mutex
	g    *gate // the gate this program runs, or nil
}

// start starts the gate, unless this program runs it already: then started is false.
func (s *sharer) start() (g *gate, started bool, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.g != nil {
		return s.g, false, nil
	}
	if g, err = s.open(); err == nil {
		s.g = g
	}
	return g, err == nil, err
}

// running is the port this program's gate answers on, or 0.
func (s *sharer) running() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.g == nil {
		return 0
	}
	return s.g.port
}

// current is the gate this program runs, or nil.
func (s *sharer) current() *gate {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.g
}

// set turns sharing on or off, now and from the next start. Turned on, the kit shares on the network this computer
// is on: only on it if sharing was off, and on it too if sharing was on elsewhere. It returns a note for the page, or
// "".
func (s *sharer) set(on bool) (string, error) {
	note := ""
	if on {
		was, nets := isTrue(loadConfig(s.kit).child("settings").get("share_on_network")), networksHere()
		if err := s.change(func(a *access) bool { return a.remember(nets, !was) }); err != nil {
			return "", err
		}
		if s.running() == 0 && gatePort(s.port) == 0 {
			g, started, err := s.start()
			if err != nil {
				return "", err
			}
			if started && s.told != nil {
				s.told(true, g.port)
			}
		}
		if g := s.current(); g != nil {
			g.recheck()
		}
		if windows {
			exe, _ := os.Executable()
			note = "If Windows asks whether " + filepath.Base(exe) + " may use the network, allow it, or phones and " +
				"laptops can't reach the kit."
		}
	} else {
		s.mu.Lock()
		g := s.g
		s.g = nil
		s.mu.Unlock()
		if g != nil {
			g.close()
			if s.told != nil {
				s.told(false, 0)
			}
		} else if gatePort(s.port) != 0 {
			return "", &turnedDown{409, "Another window of the kit is sharing it. Close that window to stop sharing.", nil}
		}
	}
	if err := saveSetting(s.kit, "share_on_network", on); err != nil {
		note = strings.TrimSpace(note + " The kit couldn't save this for the next time it starts: " + errText(err) + ".")
	}
	return note, nil
}

// newCode gives the kit a new access code, which signs every device out and turns old links off.
func (s *sharer) newCode() error {
	return s.change(func(a *access) bool {
		a.setCode(newCode())
		a.Devices = nil
		return true
	})
}

// remove signs one device out, with a new code so it can't come back in with the old one. It gives the device's
// name, or "" if there's no device with that ID.
func (s *sharer) remove(id string) (string, error) {
	name := ""
	err := s.change(func(a *access) bool {
		name = a.remove(id)
		return name != ""
	})
	return name, err
}

// letIn lets new devices type the code again, after lockAfter wrong ones.
func (s *sharer) letIn() error {
	return s.change(func(a *access) bool {
		was := a.Wrong
		a.Wrong = 0
		return was != 0
	})
}

// change changes share.json, and tells the gate this program runs, if it does.
func (s *sharer) change(c func(a *access) bool) error {
	if _, err := changeAccess(s.kit, c); err != nil {
		return err
	}
	s.mu.Lock()
	if s.g != nil {
		s.g.forget()
	}
	s.mu.Unlock()
	return nil
}

// tellKit turns sharing on or off in the kit that's running, if there is one: its notes server starts or stops the
// gate on the spot, as the kit page's buttons do. True if it did.
func tellKit(root string, on bool) bool {
	return tellKitAt(int(intOr(loadConfig(root).child("settings").getOr("data_port", 8095), 8095)), on)
}

// tellKitAt is tellKit for the notes server on port.
func tellKitAt(port int, on bool) bool {
	if !ourNotes(port) {
		return false
	}
	req, err := http.NewRequest("PUT", fmt.Sprintf("http://127.0.0.1:%d/share", port), strings.NewReader(fmt.Sprintf(`{"on": %t}`, on)))
	if err != nil {
		return false
	}
	req.Header.Set("Content-Type", "application/json")
	client := &http.Client{Timeout: 30 * time.Second, Transport: &http.Transport{Proxy: nil, DisableKeepAlives: true}}
	resp, err := client.Do(req)
	if err != nil {
		return false
	}
	resp.Body.Close()
	return resp.StatusCode == 200
}

func describePorts(ports map[string]int) string {
	var parts []string
	for _, k := range append([]string{"library"}, routes...) {
		if ports[k] != 0 {
			parts = append(parts, fmt.Sprintf("%s %d", k, ports[k]))
		}
	}
	return strings.Join(parts, ", ")
}

// errText is what went wrong, without Go's wrapping: "Address already in use".
func errText(err error) string {
	var errno syscall.Errno
	s := err.Error()
	if errors.As(err, &errno) {
		s = errno.Error()
	}
	if s != "" {
		s = strings.ToUpper(s[:1]) + s[1:]
	}
	return s
}

func runGate(args []string) int {
	fs := newFlags("gate")
	root := fs.String("root", "", "the kit folder")
	port := fs.Int("port", 8000, "the port to share on")
	ports := map[string]*int{"library": fs.Int("library", 8888, "the library's port")}
	for _, r := range routes {
		ports[r] = fs.Int(r, 0, "the "+r+" server's port")
	}
	if fs.Parse(args) != nil {
		return 2
	}
	kit := kitLayout(*root).kit
	want := map[string]int{}
	for k, v := range ports {
		if *v != 0 {
			want[k] = *v
		}
	}
	g, err := newGate(kit, *port, want)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Can't share on port %d: %s\n", *port, errText(err))
		return 1
	}
	fmt.Printf("Sharing on port %d: %s\n", g.port, describePorts(want))
	stayAwake()
	g.logTo = os.Stdout
	g.advertise = func() func() { return advertise(g.port) }
	g.watch()
	defer g.close()
	if err := g.serve(os.Stderr); err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	return 0
}

const loginHTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer"><title>Tinfoil Kit</title><link rel="icon" href="data:,">
<style>
/* the website's look, like the kit's own page: paper, ink and signal orange */
:root { --bg:#f3f0e6; --panel:#eae6d8; --ink:#1c1f1a; --ink2:#3a3e36; --olive:#4a5a2a; --signal:#d9531e; --bad:#9a3a10;
  --line:#1c1f1a; --btn-line:#1c1f1a; color-scheme:light dark;
  --sans:"IBM Plex Sans", system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  --mono:"IBM Plex Mono", ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace; }
@media (prefers-color-scheme: dark) { :root { --bg:#1c1f1a; --panel:#262a23; --ink:#f3f0e6; --ink2:#cfcbbe; --olive:#a9b87a;
  --signal:#e4672f; --bad:#e0884f; --line:#cfcbbe; --btn-line:#e4672f; } }
* { box-sizing:border-box; }
body { margin:0; min-height:100vh; display:grid; place-items:center; padding:16px; background:var(--bg); color:var(--ink);
  font:16px/1.5 var(--sans); -webkit-font-smoothing:antialiased; }
main { width:100%; max-width:26rem; border:2px solid var(--line); }
h1 { margin:0; padding:12px 20px; border-bottom:2px solid var(--line); background:var(--panel);
  font:600 16px var(--mono); letter-spacing:.04em; text-transform:uppercase; }
form { padding:20px; }
p { margin:0 0 18px; color:var(--ink2); }
label { display:block; margin-bottom:6px; font:600 13px var(--mono); letter-spacing:.06em; text-transform:uppercase;
  color:var(--olive); }
input { width:100%; min-height:52px; padding:0 14px; font:500 22px var(--mono); letter-spacing:.12em; color:var(--ink);
  background:var(--bg); border:2px solid var(--line); border-radius:4px; }
button { width:100%; min-height:52px; margin-top:14px; font:600 17px var(--sans); color:#1c1f1a; background:#e4672f;
  border:2px solid var(--btn-line); border-radius:4px; cursor:pointer; }
button:hover { background:#ea7038; }
:focus-visible { outline:3px solid var(--signal); outline-offset:2px; }
.err { color:var(--bad); font-weight:600; }
</style></head>
<body><main>
<h1>Tinfoil Kit</h1>
<form method="post" action="/_kit/login">
<p>This kit is shared on your home network. Enter the access code shown on the computer it runs on.</p>
@@ERROR@@
<label for="code">Access code</label>
<input id="code" name="code" inputmode="numeric" autocomplete="off" autocapitalize="off" spellcheck="false" required autofocus>
<input type="hidden" name="next" value="@@NEXT@@">
<button type="submit">Open the kit</button>
</form>
</main></body></html>
`
