# Taleem Lens - Quick Start Card

## 📋 Admin Laptop Setup (One-Time)

### Installation (10 minutes)
1. **Extract** TaleemLens-X.X.X.zip
2. **Run** INSTALL.bat (as Administrator)
3. **Follow** setup wizard:
   - Academy name
   - Admin username/password
   - Storage drive (external drive)
   - Academy code (for Chromebooks)
4. **Done!** Server starts automatically

### Network Configuration
```powershell
# Find your IP address
ipconfig | findstr IPv4

# Enable network access (run as Admin)
.\enable-network-access.ps1
```

**Your Access URLs**:
- Admin Dashboard: `http://[YOUR-IP]:4000`
- Chromebook: `https://[YOUR-IP]:4443`

**Example**: If IP is 192.168.1.100:
- Admin: http://192.168.1.100:4000
- Chromebook: https://192.168.1.100:4443

---

## 🖥️ Chromebook Setup (Per Cabin, 2 minutes)

### One-Time Setup
1. **Connect** Chromebook to same WiFi as admin laptop
2. **Open Chrome**, go to: `https://[ADMIN-IP]:4443`
3. **Certificate warning** appears:
   - Click "Advanced"
   - Click "Proceed to [IP] (unsafe)" ← This is NORMAL
4. **Enter**:
   - Cabin number: 01, 02, 03... (unique per cabin)
   - Academy code: [from admin setup]
5. **Click** "Join"
6. **Bookmark** page: Ctrl+D → "Cabin 01 Recording"

**Done!** Chromebook is enrolled.

---

## 🎬 Recording (Daily Use)

### Teacher Workflow

**Start Recording:**
1. Open bookmarked page
2. Click **"Start Recording"** (big green button)
3. **Allow** screen share → Select "Entire Screen"
4. **Allow** microphone
5. ✅ Recording indicator appears (red dot)

**During Recording:**
- Teach normally
- Recording happens in background
- Don't close browser tab

**Stop Recording:**
1. Click **"Stop"** button
2. Wait 2 seconds
3. ✅ File saved automatically

**Between Classes:**
- Click "Stop" then "Start" for next period
- New file created automatically

---

## 🔧 Common Issues

### "Can't connect to server"
- ✅ Check WiFi: Same network as admin laptop?
- ✅ Check IP: Run `ipconfig` on admin laptop, verify URL
- ✅ Check firewall: Run `enable-network-access.ps1`

### "Certificate warning every time"
- ✅ This is NORMAL for self-signed certificates
- ✅ Always click "Advanced → Proceed"
- ✅ To avoid: Deploy certificate via Google Admin Console

### "Recording not saving"
- ✅ Check storage drive: Plugged in? Not full?
- ✅ Check admin dashboard: Does it show "Recording in progress"?
- ✅ Reload page: Pending chunks upload automatically

### "Forgot admin password"
- ✅ Run: `C:\TaleemLens\RESET-ADMIN.bat`
- ✅ Enter username and new password
- ✅ Server restarts

---

## 📊 Admin Dashboard

**Access**: http://[YOUR-IP]:4000  
**Login**: admin / [your-password]

### Quick Actions
- **View Recordings**: By cabin, date, search
- **System Status**: Active recordings, storage space
- **Settings**: Automatic cleanup, backup, academy code
- **Connect Chromebook**: QR code for easy setup

### Storage Management
- **Path**: Check Settings → Storage Path
- **Free Space**: Monitor in System page
- **Cleanup**: Settings → Enable automatic cleanup

---

## 📞 Support Contacts

**Primary Admin**: ___________________  
**IT Support**: ___________________  
**Emergency**: ___________________  

---

## ⚙️ System Information

**Admin Laptop IP**: ___________________  
**Admin Dashboard**: http://_____________:4000  
**Chromebook URL**: https://_____________:4443  
**Academy Code**: ___________________  
**Storage Drive**: ___________________  
**Installation Date**: ___________________  

---

## 🔒 Security Reminders

- ✅ Use strong admin password (12+ characters)
- ✅ Change password quarterly
- ✅ Lock admin laptop when not in use
- ✅ Secure external drive (locked drawer)
- ✅ Backup recordings to second drive (weekly/monthly)

---

## 📚 Full Documentation

**Location**: `C:\TaleemLens\docs\`

- **Installation Guide**: installation-guide.html
- **Admin Guide**: admin-guide.html
- **Teacher Guide**: teacher-guide.html (print for each cabin)
- **Chromebook Setup**: chromebook-setup.html
- **Troubleshooting**: troubleshooting.html

**Online**:
- PRODUCTION-INSTALLATION-GUIDE.md (complete deployment guide)
- SAME-WIFI-TECHNICAL-ANALYSIS.md (network architecture)
- TROUBLESHOOTING.md (common issues + solutions)

---

## 🚨 Emergency Procedures

### Server Crashed
```powershell
# Restart scheduled task
Restart-Computer
# Or manually:
Start-ScheduledTask -TaskName "Taleem Lens Server"
```

### Storage Drive Full
1. Admin Dashboard → Settings → Cleanup
2. Delete old recordings or archive to second drive
3. Or increase retention: Settings → Delete older than X days

### Database Corrupted
```powershell
# Auto-rebuilds from files on restart
Remove-Item C:\TaleemLens\data\system_logs\index.db
Restart-Computer
```

### Complete Reinstall (Preserves Data)
1. Download latest TaleemLens-X.X.X.zip
2. Run INSTALL.bat
3. Settings and recordings preserved automatically

---

## ✅ Daily Checklist (Admin)

**Morning** (Before Classes):
- [ ] Check server running: http://localhost:4000
- [ ] Check storage space: Admin Dashboard → System
- [ ] All Chromebooks connected to WiFi

**During Day**:
- [ ] Monitor active recordings: Dashboard
- [ ] Support teachers with issues

**End of Day**:
- [ ] Review completed recordings
- [ ] Check any failed uploads
- [ ] Note any issues for IT

**Weekly**:
- [ ] Review storage usage
- [ ] Archive old recordings (if retention policy not automated)
- [ ] Check server logs for errors

**Monthly**:
- [ ] Test backup system
- [ ] Update Windows (outside school hours)
- [ ] Review access logs (who logged in)

---

**🎓 Printed: ____________ | Version: 1.0.0**

---

# PRINT THIS PAGE (2-sided, laminate)
# Post in: Admin office, server room, staff room
