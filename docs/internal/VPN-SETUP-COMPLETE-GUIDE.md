# VPN Setup - Complete Guide for Remote Admin Access

## Overview

This guide shows how to configure VPN so admin assistants can access the Taleem Lens dashboard from home (or anywhere outside the school WiFi).

**Goal**: Admin at home → VPN → School network → Access http://192.168.0.105:4000

---

## Table of Contents

1. [Understanding VPN](#understanding-vpn)
2. [Requirements](#requirements)
3. [Solution Options](#solution-options)
4. [Method 1: Windows Built-in VPN (Recommended)](#method-1-windows-built-in-vpn)
5. [Method 2: OpenVPN (Advanced)](#method-2-openvpn-advanced)
6. [Method 3: WireGuard (Modern & Fast)](#method-3-wireguard-modern--fast)
7. [Method 4: TeamViewer VPN (Easiest)](#method-4-teamviewer-vpn-easiest)
8. [Router VPN Setup](#router-vpn-setup)
9. [Testing & Troubleshooting](#testing--troubleshooting)
10. [Security Best Practices](#security-best-practices)

---

## Understanding VPN

### **What is VPN?**

**VPN (Virtual Private Network)** = Secure tunnel over internet that makes remote device appear to be on local network.

```
Without VPN:
Admin Home (192.168.1.50) ❌ Cannot reach school (192.168.0.105)
└── Different network, no connection

With VPN:
Admin Home (192.168.1.50) → VPN Tunnel → School Network
└── Appears as: 192.168.0.200 (virtual IP on school network)
└── ✅ Can access http://192.168.0.105:4000
```

### **How It Works:**

1. Admin laptop connects to school VPN server
2. VPN creates encrypted tunnel over internet
3. Admin laptop gets virtual IP on school network (e.g., 192.168.0.200)
4. Admin can now access school devices as if physically present
5. Opens Taleem Lens dashboard: http://192.168.0.105:4000

---

## Requirements

### **School Side (VPN Server):**
- ✅ Main admin laptop always on and connected to internet
- ✅ Public IP address (or dynamic DNS)
- ✅ Router with VPN support OR dedicated VPN server
- ✅ Port forwarding configured on router

### **Remote Admin Side (VPN Client):**
- ✅ Windows laptop with internet connection
- ✅ VPN client software installed
- ✅ VPN credentials (username, password, server IP)

### **Internet Requirements:**
- Upload speed at school: 5+ Mbps (for VPN traffic)
- Download speed at home: 5+ Mbps
- Stable connection (not 4G with poor signal)

---

## Solution Options

| Method | Difficulty | Cost | Speed | Security | Best For |
|--------|------------|------|-------|----------|----------|
| **Windows Built-in VPN** | Easy | Free | Good | Medium | Small teams, simple setup |
| **OpenVPN** | Medium | Free | Good | High | Professional, secure |
| **WireGuard** | Medium | Free | Excellent | High | Modern, fast |
| **TeamViewer VPN** | Very Easy | Free* | Medium | Medium | Quick setup, non-technical |
| **Router VPN** | Medium | Free | Good | High | Multiple users, permanent |

**Free* = Free for personal/non-commercial use*

---

## Method 1: Windows Built-in VPN (Recommended)

### **Pros:**
- ✅ No additional software needed
- ✅ Works on all Windows versions
- ✅ Simple configuration
- ✅ Free

### **Cons:**
- ⚠️ Less secure than OpenVPN/WireGuard
- ⚠️ Requires port forwarding
- ⚠️ Main laptop must stay on

---

### **Step 1: Set Up VPN Server on Main Admin Laptop**

#### **1.1: Enable Incoming Connections**

```powershell
# Open PowerShell as Administrator
# Press Win+X → Windows PowerShell (Admin)

# Enable routing and remote access
Install-WindowsFeature -Name Routing -IncludeManagementTools
Install-WindowsFeature -Name DirectAccess-VPN -IncludeManagementTools
```

**OR Manual Method:**

1. Press `Win + R` → Type `ncpa.cpl` → Enter
2. Press `Alt` → Click `Advanced` → `New Incoming Connection`
3. Select users who can connect:
   - Check `Allow access` for specific Windows user
   - Or create new user: `Add someone` → Username: `vpnuser`, Password: `SecurePass123!`
4. Check `Through the Internet`
5. Select protocols:
   - ✅ `Internet Protocol Version 4 (TCP/IPv4)` → Properties
   - ✅ Allow callers to access local area network
   - ✅ Assign IP addresses: 192.168.0.200 to 192.168.0.210 (10 clients max)
6. Click `Allow access`

#### **1.2: Configure Windows Firewall**

```powershell
# Allow VPN ports through firewall
New-NetFirewallRule -DisplayName "VPN PPTP" -Direction Inbound -Protocol TCP -LocalPort 1723 -Action Allow
New-NetFirewallRule -DisplayName "VPN L2TP" -Direction Inbound -Protocol UDP -LocalPort 1701,500,4500 -Action Allow
```

**OR Manual Method:**

1. Windows Security → Firewall & network protection
2. Advanced settings
3. Inbound Rules → New Rule
4. Port → TCP → 1723 → Allow
5. Repeat for UDP ports: 1701, 500, 4500

#### **1.3: Get Public IP Address**

```powershell
# Find your public IP
Invoke-RestMethod -Uri 'https://api.ipify.org?format=json'
```

**OR visit:** https://whatismyipaddress.com/

**Example result:** `203.45.67.89` (this is your school's public IP)

---

### **Step 2: Configure Router Port Forwarding**

Access your school router's admin panel (usually `192.168.0.1` or `192.168.1.1`).

**Common Router IPs:**
- TP-Link: `192.168.0.1` or `tplinkwifi.net`
- D-Link: `192.168.0.1`
- Netgear: `192.168.1.1` or `routerlogin.net`
- Linksys: `192.168.1.1`

**Login credentials:** Check router label or manual (default: admin/admin)

#### **Port Forwarding Configuration:**

| Service Name | External Port | Internal IP | Internal Port | Protocol |
|--------------|---------------|-------------|---------------|----------|
| VPN-PPTP | 1723 | 192.168.0.105 | 1723 | TCP |
| VPN-L2TP-1 | 1701 | 192.168.0.105 | 1701 | UDP |
| VPN-L2TP-2 | 500 | 192.168.0.105 | 500 | UDP |
| VPN-L2TP-3 | 4500 | 192.168.0.105 | 4500 | UDP |

**Where:**
- `External Port`: Port visible from internet
- `Internal IP`: Main admin laptop IP (192.168.0.105)
- `Internal Port`: Port on admin laptop
- `Protocol`: TCP or UDP

**Save and restart router.**

---

### **Step 3: Configure VPN Client on Remote Admin Laptop**

#### **3.1: Create VPN Connection**

On admin assistant's laptop (at home):

1. Press `Win + I` → Network & Internet → VPN
2. Click `Add VPN`
3. Fill in:
   - **VPN Provider**: Windows (built-in)
   - **Connection name**: School VPN
   - **Server name or address**: `203.45.67.89` (school's public IP)
   - **VPN type**: Point to Point Tunneling Protocol (PPTP)
   - **Type of sign-in info**: User name and password
   - **User name**: `vpnuser`
   - **Password**: `SecurePass123!`
4. Click `Save`

#### **3.2: Connect to VPN**

1. Click network icon in taskbar
2. Click `School VPN` → Connect
3. Wait 10-30 seconds
4. Status should show: "Connected"

#### **3.3: Verify Connection**

```powershell
# Check VPN connection
ipconfig

# Should see new adapter:
# PPP adapter School VPN:
#   IPv4 Address: 192.168.0.200
```

#### **3.4: Access Taleem Lens Dashboard**

1. Open Chrome
2. Go to: `http://192.168.0.105:4000`
3. Login with admin credentials
4. ✅ Dashboard should load!

---

## Method 2: OpenVPN (Advanced)

### **Pros:**
- ✅ Industry standard
- ✅ Highly secure (encryption)
- ✅ Works on all platforms
- ✅ Open source & free

### **Cons:**
- ⚠️ More complex setup
- ⚠️ Requires certificate generation
- ⚠️ Needs dedicated server or strong laptop

---

### **Step 1: Install OpenVPN on Main Admin Laptop**

#### **1.1: Download OpenVPN**

Download from: https://openvpn.net/community-downloads/

Install:
- OpenVPN GUI (for server)
- Easy-RSA (for certificates)

#### **1.2: Generate Certificates**

```powershell
# Navigate to Easy-RSA directory
cd "C:\Program Files\OpenVPN\easy-rsa"

# Initialize PKI
./easyrsa init-pki

# Build CA (Certificate Authority)
./easyrsa build-ca nopass
# Common Name: School VPN CA

# Generate server certificate
./easyrsa build-server-full server nopass

# Generate client certificate
./easyrsa build-client-full client1 nopass

# Generate Diffie-Hellman parameters
./easyrsa gen-dh

# Generate TLS auth key
openvpn --genkey --secret ta.key
```

#### **1.3: Create Server Configuration**

Create file: `C:\Program Files\OpenVPN\config\server.ovpn`

```conf
# Server configuration
port 1194
proto udp
dev tun

# Certificates
ca "C:\\Program Files\\OpenVPN\\easy-rsa\\pki\\ca.crt"
cert "C:\\Program Files\\OpenVPN\\easy-rsa\\pki\\issued\\server.crt"
key "C:\\Program Files\\OpenVPN\\easy-rsa\\pki\\private\\server.key"
dh "C:\\Program Files\\OpenVPN\\easy-rsa\\pki\\dh.pem"

# Network configuration
server 10.8.0.0 255.255.255.0
push "route 192.168.0.0 255.255.255.0"
push "dhcp-option DNS 8.8.8.8"

# Security
cipher AES-256-CBC
auth SHA256
tls-auth ta.key 0

# Other
keepalive 10 120
persist-key
persist-tun
status openvpn-status.log
verb 3
```

#### **1.4: Start OpenVPN Server**

```powershell
# Run as Administrator
cd "C:\Program Files\OpenVPN\bin"
openvpn --config "C:\Program Files\OpenVPN\config\server.ovpn"
```

**OR** right-click `server.ovpn` in OpenVPN GUI → Connect

#### **1.5: Configure Router Port Forwarding**

Forward port `1194` UDP to `192.168.0.105:1194`

---

### **Step 2: Configure Client**

#### **2.1: Create Client Configuration**

Create file: `client1.ovpn`

```conf
client
dev tun
proto udp
remote 203.45.67.89 1194  # School public IP

# Certificates (embedded below)
<ca>
# Paste contents of ca.crt here
</ca>

<cert>
# Paste contents of client1.crt here
</cert>

<key>
# Paste contents of client1.key here
</key>

<tls-auth>
# Paste contents of ta.key here
</tls-auth>

# Security
cipher AES-256-CBC
auth SHA256
key-direction 1

# Other
resolv-retry infinite
nobind
persist-key
persist-tun
verb 3
```

#### **2.2: Copy to Client**

1. Install OpenVPN on remote admin laptop
2. Copy `client1.ovpn` to: `C:\Program Files\OpenVPN\config\`
3. Right-click OpenVPN GUI → Run as Administrator
4. Right-click tray icon → Connect

---

## Method 3: WireGuard (Modern & Fast)

### **Pros:**
- ✅ Fastest VPN protocol
- ✅ Modern cryptography
- ✅ Simple configuration
- ✅ Low overhead

### **Cons:**
- ⚠️ Newer (less documentation)
- ⚠️ Requires Windows 10/11

---

### **Step 1: Install WireGuard on Main Admin Laptop**

Download from: https://www.wireguard.com/install/

```powershell
# Or install via winget
winget install WireGuard.WireGuard
```

### **Step 2: Generate Keys**

```powershell
# Generate server private key
wg genkey | tee server_private.key | wg pubkey > server_public.key

# Generate client private key
wg genkey | tee client_private.key | wg pubkey > client_public.key
```

### **Step 3: Create Server Configuration**

Create file: `C:\Program Files\WireGuard\Data\Configurations\school-vpn.conf`

```conf
[Interface]
PrivateKey = <SERVER_PRIVATE_KEY>
Address = 10.0.0.1/24
ListenPort = 51820

# Client 1
[Peer]
PublicKey = <CLIENT_PUBLIC_KEY>
AllowedIPs = 10.0.0.2/32
```

Replace `<SERVER_PRIVATE_KEY>` with contents of `server_private.key`  
Replace `<CLIENT_PUBLIC_KEY>` with contents of `client_public.key`

### **Step 4: Start WireGuard Server**

1. Open WireGuard GUI
2. Import Tunnel from file → Select `school-vpn.conf`
3. Click Activate

### **Step 5: Configure Router**

Forward port `51820` UDP to `192.168.0.105:51820`

### **Step 6: Configure Client**

Create file: `school-vpn-client.conf`

```conf
[Interface]
PrivateKey = <CLIENT_PRIVATE_KEY>
Address = 10.0.0.2/24
DNS = 8.8.8.8

[Peer]
PublicKey = <SERVER_PUBLIC_KEY>
Endpoint = 203.45.67.89:51820
AllowedIPs = 192.168.0.0/24, 10.0.0.0/24
PersistentKeepalive = 25
```

Install WireGuard on client, import config, activate.

---

## Method 4: TeamViewer VPN (Easiest)

### **Pros:**
- ✅ Easiest to set up (5 minutes)
- ✅ No router configuration needed
- ✅ Works behind any firewall
- ✅ Free for personal use

### **Cons:**
- ⚠️ Requires TeamViewer running on both sides
- ⚠️ Not true VPN (uses TeamViewer relay)

---

### **Setup Steps:**

#### **On Main Admin Laptop:**

1. Download TeamViewer: https://www.teamviewer.com/
2. Install → Accept license (Personal use)
3. Create TeamViewer account (free)
4. Enable VPN:
   - Extras → Options → Advanced → Enable VPN
5. Note your TeamViewer ID (e.g., `123 456 789`)

#### **On Remote Admin Laptop:**

1. Install TeamViewer
2. Login with same account
3. VPN → Add connection
   - Partner ID: `123 456 789` (admin laptop ID)
   - Connect
4. Status: "VPN connected"
5. Admin laptop appears as network device
6. Access: `http://192.168.0.105:4000`

**That's it!** No router config, no port forwarding needed.

---

## Router VPN Setup

If your router supports VPN (most modern routers do):

### **Common Routers with VPN:**

- ✅ ASUS RT-series (OpenVPN, PPTP, L2TP)
- ✅ TP-Link Archer series (OpenVPN, PPTP)
- ✅ Netgear Nighthawk (OpenVPN)
- ✅ Synology RT series (all VPN types)

### **Example: ASUS Router OpenVPN**

1. Login to router: `http://router.asus.com`
2. VPN → VPN Server
3. Enable OpenVPN Server
4. Export client config file
5. Import on client laptop
6. Connect

**Benefits:**
- Permanent VPN server (even if admin laptop is off)
- Multiple users can connect
- Professional setup

---

## Testing & Troubleshooting

### **Test VPN Connection:**

```powershell
# 1. Check if VPN is connected
ipconfig
# Look for VPN adapter with 192.168.0.x or 10.x.x.x IP

# 2. Test connectivity to school network
ping 192.168.0.105
# Should reply: Reply from 192.168.0.105: bytes=32 time=50ms

# 3. Test Taleem Lens access
curl http://192.168.0.105:4000/api/status
# Should return JSON: {"configured":true, ...}

# 4. Open in browser
# http://192.168.0.105:4000
# Should show login screen
```

---

### **Common Issues:**

#### **Issue 1: "VPN connection failed"**

**Causes:**
- Port forwarding not configured
- Firewall blocking VPN ports
- Wrong credentials

**Solution:**
```powershell
# Check if VPN ports are open
Test-NetConnection -ComputerName 203.45.67.89 -Port 1723
# Should show: TcpTestSucceeded : True

# If False, check router port forwarding
```

---

#### **Issue 2: "Connected but can't access 192.168.0.105"**

**Cause:** Routing not configured

**Solution:**
```powershell
# Add route to school network
route add 192.168.0.0 mask 255.255.255.0 10.0.0.1

# Or reconnect VPN (auto-add routes)
```

---

#### **Issue 3: "Slow connection"**

**Causes:**
- Poor internet speed
- VPN encryption overhead
- Many users on VPN

**Solution:**
- Use WireGuard (fastest protocol)
- Check internet speed: http://speedtest.net
- Limit concurrent users

---

## Security Best Practices

### **1. Strong Authentication**

```powershell
# Use strong VPN password (minimum 16 characters)
# Example: Taleem@VPN#2025!Secure
```

### **2. Limit VPN Users**

- Only create VPN accounts for authorized admins
- Disable VPN when not needed
- Regularly review connected clients

### **3. Enable Logging**

```powershell
# Enable VPN logging on server
# Check logs regularly for suspicious activity
# Location: C:\Windows\System32\LogFiles\
```

### **4. Use Certificate Authentication** (OpenVPN)

- Certificates > passwords
- Revoke certificates when admin leaves
- Regenerate certificates annually

### **5. Keep Software Updated**

```powershell
# Check for Windows updates
Get-WindowsUpdate

# Update VPN software
# OpenVPN/WireGuard auto-update
```

### **6. Firewall Rules**

```powershell
# Only allow VPN from known IPs (optional)
New-NetFirewallRule -DisplayName "VPN from Home" `
  -Direction Inbound -Protocol TCP -LocalPort 1723 `
  -RemoteAddress 203.45.67.100 -Action Allow

# Block all other IPs
New-NetFirewallRule -DisplayName "VPN Block Others" `
  -Direction Inbound -Protocol TCP -LocalPort 1723 `
  -Action Block
```

---

## Quick Comparison

| Criteria | Windows VPN | OpenVPN | WireGuard | TeamViewer |
|----------|-------------|---------|-----------|------------|
| **Setup Time** | 30 min | 1-2 hours | 45 min | 5 min |
| **Security** | Medium | High | High | Medium |
| **Speed** | Good | Good | Excellent | Medium |
| **Cost** | Free | Free | Free | Free* |
| **Port Forward** | Yes | Yes | Yes | No |
| **Multi-platform** | Windows only | All | All | All |
| **Best For** | Small team | Professional | Modern setup | Quick access |

---

## My Recommendation

### **For Your Situation:**

**Start with: TeamViewer VPN** ✅

**Why:**
- ✅ 5-minute setup
- ✅ No router configuration
- ✅ Works immediately
- ✅ Free for personal use
- ✅ Perfect for 1-2 remote admins

**Later upgrade to: WireGuard**

**When:**
- More than 3 remote admins
- Need faster connection
- Want professional setup

---

## Step-by-Step: TeamViewer Setup (5 Minutes)

### **Main Admin Laptop:**

1. Download: https://www.teamviewer.com/
2. Install → Personal use → Finish
3. TeamViewer opens → Note ID: `123 456 789`
4. Extras → Options → Advanced
5. ✅ Enable TeamViewer VPN
6. ✅ Start with Windows
7. OK

### **Remote Admin Laptop:**

1. Install TeamViewer (same link)
2. Click "VPN" button
3. Enter Partner ID: `123 456 789`
4. Click Connect
5. Status: "VPN established"
6. Open Chrome: `http://192.168.0.105:4000`
7. Login → ✅ Dashboard works!

**Done!** No port forwarding, no certificates, no complexity.

---

## Summary

**Question:** How to configure VPN for remote admin access?

**Answer:** 4 methods available:

1. **Windows Built-in VPN** - Medium complexity, requires port forwarding
2. **OpenVPN** - Most secure, complex setup
3. **WireGuard** - Fastest, modern
4. **TeamViewer VPN** - Easiest, 5-minute setup ⭐

**My Recommendation:** 
- **Start with TeamViewer** (quick and easy)
- **Upgrade to WireGuard later** (if needed)

**Result:** Admin assistant can work from home, access full dashboard, see all recordings, as if at school.

---

**Need help with specific setup? Let me know which method you choose!** 🚀
