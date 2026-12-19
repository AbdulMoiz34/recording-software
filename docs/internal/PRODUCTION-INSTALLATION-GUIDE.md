# Production Installation Guide - Taleem Lens

## 🎯 Overview

This guide covers **production-grade deployment** for Taleem Lens in a real academy environment.

---

## 📦 Pre-Production: Building the Release Package

### Step 1: Build Production Package

```powershell
# From development machine
cd c:\Users\DELL\Desktop\recording-software

# Ensure clean state
npm install

# Run tests first
npm test

# Build the production package
npm run package
```

**Output**: `release\TaleemLens-1.0.0.zip` (approximately 80-100 MB)

**What's included**:
- ✅ Node.js v24.x LTS (bundled, no installation needed)
- ✅ Production dependencies only (no dev packages)
- ✅ Compiled React frontend (dist/)
- ✅ Server code (optimized)
- ✅ Installation scripts (INSTALL.bat, UNINSTALL.bat, RESET-ADMIN.bat)
- ✅ User documentation (HTML guides)
- ✅ Installer and system configuration scripts

**What's NOT included** (by design):
- ❌ Development dependencies
- ❌ Test files
- ❌ Source code (src/)
- ❌ Any existing data/ folder
- ❌ Any recordings or settings
- ❌ node_modules from development

---

## 🏫 Production Installation (Admin Laptop)

### Hardware Requirements

| Component | Minimum | Recommended |
|-----------|---------|-------------|
| **OS** | Windows 10 64-bit | Windows 11 64-bit |
| **CPU** | Intel i3 / AMD Ryzen 3 | Intel i5 / AMD Ryzen 5+ |
| **RAM** | 4 GB | 8 GB+ |
| **Storage** | 500 GB | 1 TB+ |
| **Network** | WiFi 802.11n | WiFi 802.11ac/ax |
| **External Drive** | USB 3.0, 500 GB+ | USB 3.0+, 1 TB+ |

### Network Requirements

- **WiFi Router** with capacity for all devices (admin laptop + all Chromebooks)
- **Stable LAN**: 2.4 GHz or 5 GHz WiFi
- **Internet**: NOT required for operation (only for initial updates/setup if needed)
- **Static IP** (recommended): Configure router to give admin laptop fixed IP via DHCP reservation

### Pre-Installation Checklist

- [ ] Admin laptop running Windows 10/11 64-bit
- [ ] External drive plugged in (for recordings storage)
- [ ] Admin laptop connected to school WiFi
- [ ] Admin account on Windows (installation requires admin rights)
- [ ] Antivirus configured to exclude C:\TaleemLens (see below)
- [ ] Backup any existing Taleem Lens data (if upgrading)

---

## 🚀 Installation Steps

### Step 1: Extract the ZIP

```
1. Copy TaleemLens-1.0.0.zip to admin laptop
2. Right-click → Extract All → Choose location (e.g., Desktop)
3. Open extracted folder: TaleemLens-1.0.0\
```

### Step 2: Run Installer

```
1. Double-click INSTALL.bat
2. Click "Yes" when Windows asks for administrator permission
3. Wait for installation (2-5 minutes)
```

**What the installer does**:

1. ✅ **Copies program** to `C:\TaleemLens`
2. ✅ **Sets permissions**: Only administrators can modify C:\TaleemLens
3. ✅ **Creates scheduled task**: Auto-start as SYSTEM on boot
4. ✅ **Configures firewall**: Opens ports 4000 (HTTP) and 4443 (HTTPS)
5. ✅ **Disables sleep**: Keeps laptop awake (it's now a server)
6. ✅ **Disables lid action**: Closing lid doesn't suspend
7. ✅ **Creates shortcuts**: Desktop and Start Menu
8. ✅ **Starts server**: Launches Taleem Lens automatically
9. ✅ **Verifies installation**: Checks Node.js, libraries, certificates

### Step 3: Initial Setup Wizard

After installation, Taleem Lens opens automatically:

**Setup Wizard (5 minutes)**:

1. **Academy Name**: Enter school name (e.g., "LQA Academy")
2. **Administrator Account**:
   - Username: Choose admin username
   - Password: **Strong password** (min 8 chars, letters + digits)
   - Confirm password
3. **Storage Drive**:
   - Select external drive (e.g., `E:\EDUCATION_SERVER`)
   - Installer creates folder structure automatically
4. **Academy Code**:
   - Create a code for Chromebooks (e.g., "LQA2026")
   - Each Chromebook enters this once with its cabin number
5. **Recording Quality**: 
   - "Class" (default, 1280x720)
   - "High" (1920x1080, more space)
6. **Review and Complete**

**After setup**:
- ✅ Server running: `http://localhost:4000`
- ✅ HTTPS: `https://<LAN-IP>:4443`
- ✅ Scheduled task active
- ✅ Certificates generated for current IP

---

## 🔒 Production Security Hardening

### 1. Change Default Credentials

**Immediately after setup**:
```
1. Login to admin dashboard: http://localhost:4000
2. Go to Settings → Administrators
3. Change admin password to strong password
4. Use password manager (LastPass, 1Password, Bitwarden)
```

**Password Requirements**:
- Minimum 12 characters (production)
- Mix: uppercase, lowercase, numbers, symbols
- No dictionary words
- Unique (not reused)

### 2. Antivirus Exclusions

Add to antivirus whitelist (prevents false positives and performance issues):

```
C:\TaleemLens\
D:\EDUCATION_SERVER\  (or your storage path)
```

**Recommended Antivirus**: Windows Defender (built-in)

**Add exclusions**:
```
1. Windows Security → Virus & threat protection
2. Manage settings → Exclusions → Add or remove exclusions
3. Add folder: C:\TaleemLens
4. Add folder: D:\EDUCATION_SERVER
```

### 3. Windows Updates

**Configure for school hours**:
```
Settings → Update & Security → Advanced options
- Active hours: Set to school operating hours (e.g., 7 AM - 5 PM)
- Restart options: Schedule outside school hours
```

### 4. Network Security

**WiFi Security**:
- ✅ Use WPA2 or WPA3 (not WPA or WEP)
- ✅ Strong WiFi password (20+ characters)
- ✅ Hidden SSID (optional, for extra security)
- ✅ MAC address filtering (optional, whitelist only school devices)

**Network Isolation** (if router supports VLANs):
- Separate school network from guest WiFi
- Isolate Taleem Lens network from public internet (if no internet needed)

### 5. Physical Security

- ✅ Lock admin laptop in secure room (server room/admin office)
- ✅ Secure external drive (locked drawer when not needed)
- ✅ Enable BitLocker (Windows encryption) on admin laptop
- ✅ BIOS password to prevent boot from USB
- ✅ Disable USB ports (optional, prevents unauthorized data transfer)

### 6. File Permissions

**Already configured by installer**:
```
C:\TaleemLens\        → SYSTEM + Administrators (Full), Users (Read+Execute)
C:\TaleemLens\data\   → SYSTEM + Administrators only
```

**Verify**:
```powershell
icacls "C:\TaleemLens\data"
# Should show only SYSTEM and Administrators
```

---

## 🌐 Network Configuration (Production)

### Option 1: Dynamic IP (Simple, Less Stable)

**Default setup** - No configuration needed, but:
- ⚠️ IP may change on router reboot
- ⚠️ Certificates regenerate on IP change
- ⚠️ Chromebooks may lose connection briefly

### Option 2: Static IP via DHCP Reservation (Recommended)

**Router configuration**:
```
1. Login to router (usually http://192.168.1.1 or http://192.168.0.1)
2. Find "DHCP Reservation" or "Address Reservation"
3. Add reservation:
   - MAC Address: [Admin laptop WiFi MAC]
   - IP Address: 192.168.1.100 (choose fixed IP)
   - Save
4. Restart admin laptop WiFi
```

**Find MAC address**:
```powershell
ipconfig /all | Select-String "Physical Address"
```

**Benefits**:
- ✅ IP never changes
- ✅ Certificates stable
- ✅ Reliable Chromebook connections
- ✅ Easier troubleshooting

### Option 3: Manual Static IP (Advanced)

**Only if DHCP reservation not available**:
```
1. Control Panel → Network → Change adapter settings
2. Right-click WiFi → Properties → IPv4 → Properties
3. Use the following IP address:
   - IP: 192.168.1.100
   - Subnet: 255.255.255.0
   - Gateway: 192.168.1.1
   - DNS: 8.8.8.8, 8.8.4.4
4. OK → OK
```

---

## 📊 Storage Planning

### Calculating Storage Needs

**Recording specs** (default "Class" quality):
- Resolution: 1280x720
- Codec: VP8/Opus (WebM)
- Bitrate: ~1.5 Mbps average
- File size: **~10-15 MB per minute**

**Example calculation**:
```
10 cabins × 6 hours/day × 60 min × 15 MB = 54 GB/day
54 GB × 20 school days/month = 1,080 GB/month ≈ 1.1 TB/month
```

**Recommended storage**:
- **1 TB drive**: ~1 month retention
- **2 TB drive**: ~2 months retention
- **4 TB drive**: ~4 months retention (recommended for schools)

### Storage Drive Setup

**Format**: NTFS (Windows native)

**Folder structure** (created automatically):
```
E:\EDUCATION_SERVER\
  recordings\
    Cabin_01\
      11-12-2026\
        09-00-04.webm
        09-00-04.json
    Cabin_02\
    ...
  system_logs\
    index.db          (SQLite database index)
    config_backup\    (settings.json backups)
```

### Backup Strategy

**Option A: Automatic backup to second drive** (recommended):
```
1. Plug in second external drive
2. Admin dashboard → Settings → Backup
3. Enable automatic backup
4. Select second drive path
5. Backup runs nightly
```

**Option B: Manual backup** (school IT copies recordings periodically):
```
Copy E:\EDUCATION_SERVER\ to network drive/cloud weekly
```

**Option C: Cloud backup** (requires internet):
```
Use Backblaze, Google Drive, or OneDrive for automatic cloud backup
```

---

## 🔧 Post-Installation Configuration

### 1. Test Recording from Admin Laptop

**Simulate a Chromebook**:
```powershell
# Open Chrome in separate profile
Start-Process chrome -ArgumentList "--user-data-dir=$env:TEMP\test-cabin", "https://localhost:4443"
```

**Steps**:
1. Accept certificate warning (Advanced → Proceed)
2. Enter cabin number: 99
3. Enter academy code (from setup)
4. Click "Start Recording"
5. Allow screen share and microphone
6. Record for 1 minute
7. Stop recording
8. Check: `E:\EDUCATION_SERVER\recordings\Cabin_99\[date]\[time].webm`
9. Play file in VLC to verify

### 2. Configure Automatic Cleanup

**Prevent drive from filling**:
```
1. Admin dashboard → Settings → Storage
2. Enable automatic cleanup
3. Delete recordings older than: 60 days (adjust per school policy)
4. Keep minimum free space: 50 GB
```

### 3. Set Up Network Access URLs

**Find admin laptop IP**:
```powershell
ipconfig | Select-String "IPv4"
# Example: 192.168.1.100
```

**Document these URLs** (print and post in staff room):
```
Admin Dashboard:  http://192.168.1.100:4000
Chromebook Setup: https://192.168.1.100:4443
```

### 4. Create Admin Access for Staff

```
1. Login to admin dashboard
2. Settings → Administrators
3. Add administrator:
   - Username: teacher1
   - Name: Mr. Ahmed
   - Password: [strong password]
   - Role: Admin or Read-only (future feature)
```

---

## 🖥️ Chromebook Setup (Production)

### Hardware Requirements

- **Device**: Chromebook or Windows laptop with Chrome browser
- **Chrome version**: 70+ (for `getDisplayMedia` API)
- **Network**: Connected to same WiFi as admin laptop
- **Microphone**: Built-in or external

### Setup Per Chromebook (One-time, 2 minutes)

**Method 1: Use admin dashboard**
```
1. Admin dashboard → System → "Connect a Chromebook"
2. QR code displayed with URL: https://192.168.1.100:4443
3. On Chromebook:
   - Scan QR code or manually type URL
   - Accept certificate warning (Advanced → Proceed)
   - Enter cabin number (01, 02, 03, ...)
   - Enter academy code
   - Click "Join"
4. Bookmark page as "Cabin Recording"
```

**Method 2: Manual setup**
```
1. On Chromebook, open Chrome
2. Go to: https://192.168.1.100:4443 (use actual admin laptop IP)
3. Accept certificate warning:
   - Click "Advanced"
   - Click "Proceed to 192.168.1.100 (unsafe)"
   - This is NORMAL for self-signed certificates
4. Enter cabin number: 01 (unique per cabin)
5. Enter academy code (provided by admin)
6. Click "Join"
7. Bookmark: Ctrl+D → Name: "Cabin 01 Recording"
```

**Certificate warning explanation**:
- Self-signed certificate (not from public CA)
- Safe for local network use
- Required for Chrome screen capture API
- Alternative: Purchase SSL certificate (overkill for local network)

### Teacher Training (5 minutes per teacher)

**Print and laminate "Teacher Quick Start Guide"** (from docs/teacher-guide.html):

1. **Start of class**:
   - Open bookmarked page
   - Click big green "Start Recording" button
   - Allow screen share → Select "Entire Screen"
   - Allow microphone
   - Recording indicator appears (red dot)

2. **During class**:
   - Teach normally
   - Recording happens in background
   - Uploads every 5 seconds (resilient to WiFi drops)

3. **End of class**:
   - Click "Stop" button
   - Recording saved automatically
   - Close browser or leave page

4. **Break between periods**:
   - Just click "Stop" then "Start" for next class
   - New file created automatically

**Common mistakes**:
- ❌ Closing browser tab immediately (wait 2 seconds after stop)
- ❌ Not allowing microphone permission
- ❌ Selecting wrong screen (window instead of entire screen)
- ❌ Closing laptop lid during recording (Chromebook sleeps)

---

## ⚠️ Known Issues & Limitations

### 1. Same WiFi Network Requirement

**Issue**: All devices MUST be on same WiFi network

**Why**:
- Server uses local IP (192.168.x.x)
- No internet/cloud hosting
- mDNS/Bonjour not used (for simplicity)

**Workarounds**:
- **For remote admin access**: Use VPN (Tailscale recommended)
- **For multiple buildings**: Deploy one server per building OR use VPN mesh
- **For internet access**: Port forwarding (not recommended for security)

**Production considerations**:
- ✅ Single campus: No issue
- ⚠️ Multi-building campus: Need network planning
- ❌ Remote teachers: Requires VPN or cloud hosting

### 2. Certificate Warnings (Expected Behavior)

**Issue**: Chromebooks see "Not secure" warning on first access

**Why**:
- Self-signed certificate (not from trusted CA like Let's Encrypt)
- Chrome requires HTTPS for `getDisplayMedia()` API
- Local network doesn't need public CA

**Mitigation**:
- Document in teacher training: "Click Advanced → Proceed (this is normal)"
- Alternative (complex): Set up local CA, distribute to all Chromebooks
- Alternative (expensive): Buy real SSL certificate with static public IP

### 3. IP Address Changes

**Issue**: If admin laptop IP changes, Chromebooks lose connection

**Why**:
- Bookmarked URL contains IP address
- Certificate tied to specific IP
- DHCP may reassign IP on router reboot

**Mitigation**:
- ✅ **Use DHCP reservation** (see Network Configuration section)
- Alternative: Use mDNS/hostname (talemlens.local) - requires network support
- Recovery: Update bookmarks on all Chromebooks (admin can print new QR code)

### 4. Browser Tab Must Stay Open

**Issue**: Closing browser stops recording

**Why**:
- Recording runs in browser context (MediaRecorder API)
- Background sync sends queued chunks
- Browser tab = recording session

**Mitigation**:
- Teacher training: "Don't close the tab while recording"
- Future enhancement: Progressive Web App (PWA) for background operation
- Alternative: Desktop app (Electron) - much heavier package

### 5. Chromebook Sleep/Lock

**Issue**: Chromebook sleeping stops recording

**Why**:
- Chrome pauses JavaScript when screen locks
- System policy on school-managed Chromebooks

**Mitigation**:
- Disable sleep in Chromebook settings (requires admin policy)
- Teacher training: "Keep screen on during recording"
- Alternative: Use kiosk mode (school IT manages)

### 6. Storage Drive Disconnection

**Issue**: If external drive unplugged, uploads queue on Chromebooks

**Why**:
- Server can't write files
- Chromebooks retry via IndexedDB queue

**Recovery**:
- Plug drive back in
- Server auto-resumes
- Chromebooks send queued chunks
- ✅ No data loss if drive reconnected within 24 hours

**Prevention**:
- Use secure drive mount (screwed in caddy or docked station)
- Backup drive (second external drive)
- Monitor storage in admin dashboard

---

## 🧪 Testing & Validation (Pre-Deployment)

### Test Checklist (Windows Sandbox Recommended)

**Windows Sandbox** (safe testing environment):
```
1. Enable Windows Sandbox: Control Panel → Programs → Turn Windows features on/off → Windows Sandbox
2. Copy TaleemLens-1.0.0.zip to Sandbox
3. Extract and run INSTALL.bat
4. Test all scenarios below
5. Close Sandbox (everything deleted, no traces)
```

### Test Scenarios

#### 1. Fresh Installation
- [ ] Extract ZIP, run INSTALL.bat as admin
- [ ] Installer completes without errors
- [ ] Desktop shortcut created
- [ ] Start menu shortcut created
- [ ] Scheduled task "Taleem Lens Server" exists
- [ ] Server starts automatically
- [ ] Can access http://localhost:4000
- [ ] Setup wizard appears

#### 2. Setup Wizard
- [ ] Enter academy name
- [ ] Create admin account (password validation works)
- [ ] Select storage drive
- [ ] Create academy code
- [ ] Choose recording quality
- [ ] Setup completes successfully
- [ ] Redirects to admin dashboard

#### 3. Admin Login
- [ ] Login with created credentials
- [ ] Dashboard loads (shows 0 recordings)
- [ ] All menu items accessible
- [ ] Settings page works
- [ ] System page shows server info

#### 4. Cabin Join (Chromebook Simulation)
- [ ] Open https://localhost:4443 in separate Chrome profile
- [ ] Accept certificate warning
- [ ] Enter cabin number (01)
- [ ] Enter correct academy code → Success
- [ ] Enter wrong academy code → Error message
- [ ] Cabin token saved (refresh page, still logged in)

#### 5. Recording Flow
- [ ] Click "Start Recording"
- [ ] Screen share prompt appears
- [ ] Microphone permission prompt appears
- [ ] Recording starts (red indicator visible)
- [ ] Record for 2 minutes
- [ ] Check admin dashboard shows "Recording in progress"
- [ ] Stop recording
- [ ] File saved in EDUCATION_SERVER/recordings/Cabin_01/[date]/[time].webm
- [ ] File playable in VLC/Chrome
- [ ] Audio and video present

#### 6. Network Interruption Resilience
- [ ] Start recording
- [ ] Disable WiFi for 10 seconds
- [ ] Re-enable WiFi
- [ ] Recording continues
- [ ] Chunks upload after reconnection
- [ ] No data loss

#### 7. Browser Tab Closed Mid-Recording
- [ ] Start recording
- [ ] Close browser tab immediately
- [ ] Reopen https://localhost:4443
- [ ] Check "Resume" or pending uploads
- [ ] IndexedDB queue contains chunks
- [ ] Chunks upload automatically

#### 8. Update (Upgrade) Installation
- [ ] Install version 1.0.0
- [ ] Complete setup, create test recording
- [ ] Run INSTALL.bat from version 1.1.0 ZIP
- [ ] Installer detects existing installation
- [ ] Shows "updating" message
- [ ] Upgrade completes
- [ ] Settings preserved (login still works)
- [ ] Recordings still accessible
- [ ] New version shown in dashboard

#### 9. Admin Password Reset
- [ ] Run RESET-ADMIN.bat
- [ ] Enter username and new password
- [ ] Server restarts
- [ ] Login with new password works

#### 10. Uninstall
- [ ] Run UNINSTALL.bat
- [ ] Scheduled task removed
- [ ] Shortcuts removed
- [ ] Server stopped
- [ ] C:\TaleemLens\app folder removed
- [ ] C:\TaleemLens\data folder PRESERVED
- [ ] Recordings folder PRESERVED

#### 11. Firewall & Network Access
- [ ] Check Windows Firewall rules exist (port 4000, 4443)
- [ ] From another device on same WiFi, access http://[IP]:4000
- [ ] Dashboard loads from remote device
- [ ] From remote device, access https://[IP]:4443
- [ ] Cabin join works from remote device

#### 12. Auto-Start on Reboot
- [ ] Reboot admin laptop
- [ ] Wait 2 minutes
- [ ] Check server started automatically
- [ ] Can access http://localhost:4000
- [ ] No manual intervention needed

#### 13. Sleep/Lid Close (Server Laptop)
- [ ] Close laptop lid
- [ ] Wait 5 minutes
- [ ] From another device, check server still accessible
- [ ] Lid close does not suspend server

#### 14. Storage Drive Full
- [ ] Fill storage drive to <1 GB free
- [ ] Try recording
- [ ] Admin dashboard shows warning
- [ ] Automatic cleanup triggers (if enabled)
- [ ] Or graceful error message

#### 15. Multiple Concurrent Recordings
- [ ] Open 5 browser windows (5 cabins: 01-05)
- [ ] Start recording in all 5 simultaneously
- [ ] Record for 5 minutes
- [ ] All 5 recordings successful
- [ ] No chunk upload collisions
- [ ] All files correct size/playable

---

## 📋 Production Deployment Checklist

### Pre-Deployment (1 week before)

- [ ] **Build release package**: `npm run package`
- [ ] **Test in Windows Sandbox**: Complete test scenarios
- [ ] **Prepare hardware**:
  - [ ] Admin laptop (Windows 10/11, 8GB+ RAM)
  - [ ] External drive (1TB+, formatted NTFS)
  - [ ] WiFi router configured
  - [ ] All Chromebooks charged and ready
- [ ] **Network planning**:
  - [ ] Choose admin laptop IP (DHCP reservation or static)
  - [ ] Configure router (port forwarding if needed)
  - [ ] Test WiFi coverage in all classrooms
- [ ] **Documentation printed**:
  - [ ] Teacher Quick Start Guide (1 per cabin)
  - [ ] Admin Guide
  - [ ] Troubleshooting Guide
  - [ ] Network access URLs card
- [ ] **Training scheduled**:
  - [ ] Admin training (1 hour)
  - [ ] Teacher training (30 min per group)
- [ ] **Backup plan**:
  - [ ] Second external drive for backups
  - [ ] Recovery procedures documented

### Deployment Day

#### Morning (2-3 hours before classes)

- [ ] **Install on admin laptop**:
  - [ ] Extract TaleemLens ZIP
  - [ ] Run INSTALL.bat
  - [ ] Complete setup wizard
  - [ ] Configure storage drive
  - [ ] Set strong admin password (store in password manager)
- [ ] **Verify installation**:
  - [ ] Server accessible at http://localhost:4000
  - [ ] HTTPS works at https://[IP]:4443
  - [ ] Test recording from admin laptop
  - [ ] Check file saved correctly
- [ ] **Network configuration**:
  - [ ] Verify IP address
  - [ ] Print network access cards with IP
  - [ ] Configure firewall (already done by installer)
  - [ ] Test from another device on WiFi
- [ ] **Security hardening**:
  - [ ] Add antivirus exclusions
  - [ ] Verify folder permissions
  - [ ] Lock admin laptop in secure location
  - [ ] Enable BitLocker (optional, if time permits)

#### Setup Chromebooks (1 per cabin, 5 minutes each)

- [ ] **Cabin 01**: Go to https://[IP]:4443, enter 01 + academy code, bookmark
- [ ] **Cabin 02**: Same process
- [ ] **Cabin 03**: Same process
- [ ] ... (repeat for all cabins)
- [ ] **Test one cabin**: Full recording test, verify file saved

#### Teacher Training (30 minutes per group)

- [ ] **Demo**:
  - [ ] Show full recording workflow
  - [ ] Start → Allow permissions → Record → Stop
  - [ ] Show where to find their recordings in admin dashboard
- [ ] **Hands-on**:
  - [ ] Each teacher tests in their cabin
  - [ ] Troubleshoot any issues immediately
- [ ] **Hand out printed guides**
- [ ] **Answer questions**

#### Final Checks

- [ ] All cabins tested and working
- [ ] All teachers trained
- [ ] Admin dashboard accessible
- [ ] Storage drive has space (check free GB)
- [ ] Backup system configured (if applicable)
- [ ] Emergency contact information shared (IT support)

### First Week (Monitoring & Support)

- [ ] **Daily checks**:
  - [ ] Server running (check admin dashboard)
  - [ ] No errors in system logs
  - [ ] Storage not filling too fast
  - [ ] All recordings completing successfully
- [ ] **Teacher support**:
  - [ ] Be available for questions
  - [ ] Troubleshoot issues immediately
  - [ ] Document common problems and solutions
- [ ] **Monitor storage**:
  - [ ] Check recordings folder size daily
  - [ ] Project when cleanup/archive needed
  - [ ] Test backup system (if configured)
- [ ] **Review recordings**:
  - [ ] Spot-check quality (video/audio clear)
  - [ ] Check no missed recordings
  - [ ] Verify file sizes reasonable (~10-15 MB/min)

### Monthly Maintenance

- [ ] **Review storage**:
  - [ ] Archive old recordings to second drive
  - [ ] Clean up test recordings
  - [ ] Check drive health
- [ ] **Check server logs**:
  - [ ] Review for any errors/warnings
  - [ ] Check certificate expiry (auto-renewed, but verify)
- [ ] **Update admin passwords** (quarterly)
- [ ] **Windows updates**:
  - [ ] Install during non-school hours
  - [ ] Test server starts correctly after update
- [ ] **Backup verification**:
  - [ ] Test restore from backup drive
  - [ ] Verify backups completing successfully

---

## 🆘 Troubleshooting (Production)

### Server Won't Start

**Symptoms**: Desktop shortcut doesn't open, http://localhost:4000 not accessible

**Diagnosis**:
```powershell
# Check if scheduled task is running
Get-ScheduledTask -TaskName "Taleem Lens Server"

# Check if Node.js process is running
Get-Process node -ErrorAction SilentlyContinue

# Check server logs
Get-Content C:\TaleemLens\data\server-console.log -Tail 50
```

**Common causes**:
1. **Port conflict** (another program using port 4000):
   ```powershell
   netstat -ano | findstr ":4000"
   # If another process listed, kill it or change port
   ```
2. **Corrupted settings.json**:
   - Restore from `C:\TaleemLens\data\settings.json.bak`
   - Or restore from `E:\EDUCATION_SERVER\system_logs\config_backup\`
3. **Missing Node.js**:
   - Check `C:\TaleemLens\node\node.exe` exists
   - Reinstall if missing
4. **Antivirus blocking**:
   - Add C:\TaleemLens to exclusions
   - Temporarily disable antivirus, test, then re-enable

**Solution**:
```powershell
# Restart scheduled task
Restart-Computer  # Or manually:
Stop-ScheduledTask -TaskName "Taleem Lens Server"
Start-ScheduledTask -TaskName "Taleem Lens Server"
```

### Chromebooks Can't Connect

**Symptoms**: https://[IP]:4443 not loading, timeout error

**Diagnosis**:
```powershell
# 1. Check server is running
Invoke-WebRequest http://localhost:4000/api/status

# 2. Check HTTPS port open
netstat -ano | findstr ":4443"

# 3. Check firewall
Get-NetFirewallRule -DisplayName "*Taleem*"

# 4. Check IP address hasn't changed
ipconfig | Select-String "IPv4"
```

**Common causes**:
1. **Different WiFi network**:
   - Admin laptop on "School_WiFi_5G"
   - Chromebook on "School_WiFi_2.4G"
   - Solution: Connect both to same network
2. **IP address changed**:
   - Router rebooted, assigned new IP
   - Solution: Configure DHCP reservation, update bookmarks
3. **Firewall blocked**:
   - Windows Firewall profile changed from Private to Public
   - Solution: Set network to Private:
     ```powershell
     Get-NetConnectionProfile
     Set-NetConnectionProfile -InterfaceIndex X -NetworkCategory Private
     ```
4. **Server crashed**:
   - Check logs, restart server

**Solution**:
```powershell
# Re-enable firewall rules
New-NetFirewallRule -DisplayName "Taleem Lens (school network)" -Direction Inbound -Protocol TCP -LocalPort 4000, 4443 -Action Allow -Profile Private, Domain
```

### Recording Not Saving

**Symptoms**: Teacher records, but file not in EDUCATION_SERVER folder

**Diagnosis**:
1. Check admin dashboard: Does it show "Recording in progress"?
2. Check Chromebook console (F12 → Console): Any errors?
3. Check storage drive: Is it full/disconnected?
4. Check server logs: Any errors during upload?

**Common causes**:
1. **Storage drive full**:
   ```powershell
   Get-PSDrive E | Select-Object Free
   # If <1 GB, cleanup needed
   ```
2. **Storage drive disconnected**:
   - Plug back in, chunks auto-upload from IndexedDB queue
3. **Cabin token expired/invalid**:
   - Chromebook needs to re-join (enter cabin + academy code again)
4. **Network interruption during finish**:
   - File saved as `.webm.part` (incomplete)
   - Server auto-closes after 2 hours of no activity

**Solution**:
- Check `E:\EDUCATION_SERVER\recordings\Cabin_XX\[date]\` for `.webm.part` files
- Rename `.part` to `.webm` if complete (check file size reasonable)
- Or wait for auto-close job (runs hourly)

### Certificate Warning Won't Go Away

**Symptoms**: Every time Chromebook opens https://[IP]:4443, certificate warning appears

**Why**: Self-signed certificate, not trusted by Chrome

**Solutions**:

**Option 1: Accept warning each time** (simplest):
- Train teachers: "This is normal, click Advanced → Proceed"

**Option 2: Install certificate on Chromebooks** (school IT manages):
```
1. Export certificate from admin laptop:
   - Chrome → Settings → Security → Manage certificates
   - Export C:\TaleemLens\data\certs\ca.crt
2. Deploy to all Chromebooks via Google Admin Console
3. Chromebooks trust certificate automatically
```

**Option 3: Use real SSL certificate** (requires public IP + domain):
- Buy domain: talemlens-school.com
- Get public IP from ISP (static IP service)
- Configure port forwarding
- Get SSL certificate from Let's Encrypt
- **Not recommended for local-only deployment**

### Admin Password Forgotten

**Solution**: Use RESET-ADMIN.bat (see earlier section)

```
1. Double-click C:\TaleemLens\RESET-ADMIN.bat
2. Enter username: admin
3. Enter new password
4. Server restarts
5. Login with new password
```

### Storage Drive Letter Changed

**Symptoms**: After plugging/unplugging drives, `E:` becomes `F:`, recordings not accessible

**Diagnosis**:
```powershell
# Check current settings
Get-Content C:\TaleemLens\data\settings.json | Select-String "storagePath"
```

**Solution**:
```
1. Assign persistent drive letter:
   - Disk Management → Right-click drive → Change Drive Letter
   - Assign E: (or same as in settings.json)
2. Or update settings.json:
   - Edit "storagePath": "F:\\EDUCATION_SERVER"
   - Restart server
```

### Database Corruption

**Symptoms**: Admin dashboard shows "Database error", recordings not listed

**Solution**: Rebuild index from files
```powershell
# Taleem Lens auto-rebuilds on startup if index.db corrupted
# Manual rebuild:
Remove-Item C:\TaleemLens\data\system_logs\index.db
Restart-ScheduledTask -TaskName "Taleem Lens Server"
# Server scans E:\EDUCATION_SERVER\recordings\ and rebuilds index
```

---

## 🎓 Training Materials

### Admin Training (1 hour)

**Topics**:
1. System overview (10 min)
2. Admin dashboard tour (10 min)
3. Managing recordings (10 min)
4. Settings and configuration (10 min)
5. Troubleshooting basics (10 min)
6. Q&A (10 min)

**Hands-on**:
- Login to dashboard
- View recording
- Search/filter recordings
- Add new administrator
- Configure automatic cleanup
- Reset password (demo)

### Teacher Training (30 minutes)

**Topics**:
1. System purpose (5 min)
2. Recording workflow demo (5 min)
3. Hands-on practice (15 min)
4. Q&A (5 min)

**Materials**:
- Printed Quick Start Guide (laminated, 1 per cabin)
- Demo recording
- FAQ handout

### Chromebook Training (Cabin Setup, 5 minutes per cabin)

**Live demo**:
1. Open bookmarked URL
2. Accept certificate (one-time)
3. Enter cabin number + academy code
4. Start recording → Permissions
5. Recording in progress
6. Stop recording

---

## 🔄 Update & Upgrade Procedures

### Updating to New Version (Preserves Data)

**Scenario**: Taleem Lens releases version 1.1.0, you have 1.0.0

**Steps**:
```
1. Download TaleemLens-1.1.0.zip
2. Extract to Desktop
3. Double-click INSTALL.bat
4. Installer detects existing installation
5. Installer shows: "Updating from 1.0.0 to 1.1.0"
6. Wait for completion
7. Server restarts automatically
8. ✅ Settings preserved
9. ✅ Recordings preserved
10. ✅ No re-setup needed
```

**Downtime**: ~2-5 minutes (recordings in progress will queue and resume)

**Recommended timing**: After school hours or during breaks

### Backup Before Update (Recommended)

```powershell
# 1. Backup settings
Copy-Item C:\TaleemLens\data\settings.json C:\TaleemLens\data\settings.json.backup-$(Get-Date -Format 'yyyyMMdd')

# 2. Backup recordings (if not using automatic backup)
# Manual copy (slow for large drives):
Copy-Item E:\EDUCATION_SERVER\ D:\BACKUP\EDUCATION_SERVER-$(Get-Date -Format 'yyyyMMdd') -Recurse
```

### Rollback to Previous Version

**If update causes issues**:
```
1. Download previous version ZIP (keep old versions archived)
2. Run INSTALL.bat from old version
3. Settings and recordings untouched
4. Server reverts to previous version
```

---

## 📞 Support & Maintenance Contacts

### Internal Support

**Primary Admin**: [Name, Phone, Email]  
**IT Support**: [Name, Phone, Email]  
**Backup Admin**: [Name, Phone, Email]

### External Support

**Taleem Lens Developer**: [Contact info if applicable]  
**Hardware Vendor**: [Laptop/drive vendor support]  
**Network Provider**: [ISP/router support]

### Escalation Path

1. **Teachers → Primary Admin** (day-to-day issues)
2. **Primary Admin → IT Support** (technical issues)
3. **IT Support → Developer** (bugs, feature requests)

---

## ✅ Production Readiness Summary

### Completed
- ✅ Installation automated (INSTALL.bat)
- ✅ Security hardened (permissions, SYSTEM task)
- ✅ Network configured (firewall, static IP guide)
- ✅ Resilient recording (IndexedDB queue, retry logic)
- ✅ Auto-recovery (database rebuild, file close jobs)
- ✅ Comprehensive testing procedures
- ✅ Documentation (admin, teacher, troubleshooting guides)
- ✅ Update procedure (preserves data)
- ✅ Uninstall procedure (preserves recordings)

### Limitations (By Design)
- ⚠️ Same WiFi requirement (local network only)
- ⚠️ Self-signed certificates (expected for local deployment)
- ⚠️ Browser tab must stay open (web app limitation)
- ⚠️ Manual Chromebook setup (one-time per cabin)

### Recommended Enhancements (Future)
- 🔮 Progressive Web App (PWA) for offline capability
- 🔮 mDNS/Bonjour for hostname-based access (talemlens.local)
- 🔮 Certificate auto-distribution via group policy
- 🔮 Cloud sync option (Google Drive, OneDrive)
- 🔮 Multi-site support (central dashboard)
- 🔮 Role-based access control (teacher vs admin)

---

## 📄 Additional Resources

**Files in package**:
- `README.txt` - Quick start
- `docs\installation-guide.html` - Detailed installation
- `docs\chromebook-setup.html` - Chromebook configuration
- `docs\teacher-guide.html` - For teachers
- `docs\admin-guide.html` - For administrators
- `docs\troubleshooting.html` - Common issues

**This guide**:
- `PRODUCTION-INSTALLATION-GUIDE.md` - You are here
- `NETWORK-ACCESS-GUIDE.md` - Network configuration details
- `QA-AUDIT-REPORT.md` - Quality assurance audit (workflow in progress)

---

**🎉 You're ready for production deployment!**

Follow this guide step-by-step, complete the testing checklist, and train your staff. The system is designed to be resilient and self-recovering for a stable production environment.

**Good luck with your deployment! 🚀**
