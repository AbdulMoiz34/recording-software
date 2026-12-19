# QA Audit - Executive Summary & Action Plan

**Date**: 2026-12-11  
**Status**: ⚠️ **MEDIUM-HIGH RISK - Action Required Before Production**  
**Tests**: 86/91 passing (94.5%)  
**Critical Issues Found**: 5

---

## 🚨 CRITICAL FINDINGS - MUST FIX BEFORE PRODUCTION

### 1. ❌ **Installer NEVER Tested in Windows Sandbox**
**Risk**: CRITICAL  
**Issue**: Installer changes system settings but has NEVER been tested in clean Windows environment  
**Impact**: Unknown if it works in production; may fail with cryptic errors or have unexpected side effects  
**Action**: **BLOCKING** - Test in Windows Sandbox before ANY production deployment

**Steps to Fix**:
```powershell
# 1. Enable Windows Sandbox (if not already)
Enable-WindowsOptionalFeature -Online -FeatureName "Containers-DisposableClientVM" -All

# 2. Test installer
# - Start Windows Sandbox
# - Copy TaleemLens ZIP to Sandbox
# - Run INSTALL.bat
# - Verify server starts, test recording
# - Run UNINSTALL.bat
# - Document results

# 3. If installer fails, fix and repeat until it works
```

**Estimated Time**: 2-3 hours  
**Priority**: 🔴 **IMMEDIATE**

---

### 2. ❌ **Delete/Trash Function Crashes Server**
**Risk**: CRITICAL  
**Location**: `server/store.js:132` - `TypeError: Cannot read properties of null`  
**Issue**: Deleting a recording crashes with `q.remove()` on null database  
**Impact**: Admin cannot delete recordings, server crashes  

**Fix Required**:
```javascript
// In server/store.js, moveToTrash() function:
export async function moveToTrash(id) {
  const rec = idx.bySegment(id);
  if (!rec) return { missing: true };
  
  // ADD THIS CHECK:
  if (!idx || !idx.remove) {
    st.log('Database not initialized, cannot move to trash');
    return { error: 'Database error' };
  }
  
  // ... existing code
}
```

**Estimated Time**: 15 minutes  
**Priority**: 🔴 **IMMEDIATE**

---

### 3. ⚠️ **Index Rebuild Fails on Windows (File Locking)**
**Risk**: HIGH  
**Location**: `server/db.js` - `moveAside()` function  
**Issue**: EBUSY error when trying to rename damaged index (Windows file locking)  
**Impact**: Recovery mechanism works but cleanup fails, leaves `.aside` files  

**Fix Required**:
```javascript
// In server/db.js:
function moveAside(p) {
  const dest = p + '.aside.' + Date.now();
  try {
    fs.renameSync(p, dest);
  } catch (e) {
    if (e.code === 'EBUSY') {
      // Windows file locking - retry after delay
      setTimeout(() => {
        try {
          fs.renameSync(p, dest);
        } catch (retryError) {
          st.log(`Could not rename damaged index: ${retryError.message}`);
        }
      }, 1000);
    }
  }
}
```

**Estimated Time**: 30 minutes  
**Priority**: 🔴 **HIGH**

---

### 4. ⚠️ **Running as SYSTEM (Security Risk)**
**Risk**: HIGH  
**Location**: `installer/scripts/install.ps1:58-62`  
**Issue**: Scheduled task runs Node.js server as SYSTEM (highest privileges)  
**Impact**: If Node.js or any dependency is compromised, attacker has full system access  

**Current Code**:
```powershell
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
```

**Recommended Fix** (requires major change):
1. Create dedicated service account: `TaleemLensService`
2. Grant minimal permissions (only recordings folder, ports 4000/4443)
3. Update installer to use service account

**Alternative** (document risk):
- Keep SYSTEM but document security implications clearly
- Advise limiting physical access to admin laptop
- Keep Node.js and dependencies updated

**Estimated Time**: 2-3 hours (for proper fix) OR 30 minutes (document risk)  
**Priority**: 🟡 **HIGH** (can defer if physical security is strong)

---

### 5. ⚠️ **No Load Testing - Capacity Unknown**
**Risk**: HIGH  
**Issue**: No testing with multiple concurrent recordings  
**Impact**: Unknown if system can handle 10+ cabins recording simultaneously  

**Action Required**:
```
1. Create load test script:
   - Simulate 10 cabins recording for 1 hour
   - Use MediaRecorder with generated/pre-recorded video
   - Monitor: CPU, memory, disk I/O, database query times

2. Measure:
   - Chunk upload latency
   - Dashboard render time
   - Maximum concurrent recordings before degradation

3. Document minimum laptop specifications based on results
```

**Estimated Time**: 4-6 hours  
**Priority**: 🟡 **HIGH** (defer to post-pilot if controlled rollout)

---

## 📊 Test Failures (5 of 91)

| # | Test | Status | Severity | Fix Time |
|---|------|--------|----------|----------|
| 1 | Index rebuild | ⚠️ FAIL | Medium | 30 min |
| 2 | Token reuse | ⚠️ FAIL | Low | 1 hour |
| 3 | Backup copy | ⚠️ FAIL | Medium | 1 hour |
| 4 | System status | ⚠️ FAIL | Low | 30 min |
| 5 | Delete/trash | ❌ CRASH | **Critical** | 15 min |

**Action**: Fix all test failures before production deployment

---

## 🔐 Security Findings

### Strengths ✅
- ✅ Password hashing (scrypt with salt)
- ✅ Session management (signed cookies, HMAC-SHA256)
- ✅ Brute-force protection (progressive lockout)
- ✅ Path traversal protection
- ✅ Input validation
- ✅ Admin endpoints localhost-only

### Concerns ⚠️
1. **SYSTEM privileges** (see #4 above)
2. **Unconstrained CA certificates** (v1.0.0 installations)
3. **Academy code not salted separately** (same code = same hash across schools)
4. **Secrets in settings.json** (mitigated by file permissions)

**Overall Security Rating**: B (Good) for local deployment  
**Risk Level**: MEDIUM (HIGH if internet-exposed)

---

## 🌐 Network Architecture - "Same WiFi" Analysis

### Finding: **Same WiFi NOT Enforced by Code**

**What documentation says**: "Everything runs on the academy network, without internet. Same WiFi required."

**What code actually does**:
- ✅ HTTPS certificate limited to private IPs (192.168.x.x, 10.x.x.x, 172.16.x.x)
- ✅ Firewall rules only for Private/Domain networks
- ✅ Admin endpoints localhost-only
- ❌ **NO check that requests come from same subnet**
- ❌ **NO validation that client IP is on private network**

**Reality**: 
- Chromebooks on **different WiFi networks** (but bridged/routed) CAN connect
- Same WiFi is **recommended but not enforced**
- It's a documentation/expectation mismatch, not a technical limitation

**Implications**:
- **Good**: More flexible than documented (multi-building works with routing)
- **Bad**: May violate school's assumptions about network isolation
- **Neutral**: "Same WiFi" should be reworded as "Same private network"

**Recommendation**: 
- Update documentation: "Same private network (WiFi or wired)"
- Add optional setting: "Strict same-subnet enforcement" (for paranoid admins)
- Keep current behavior as default (more forgiving)

---

## 🎯 Production Readiness Assessment

| Category | Rating | Notes |
|----------|--------|-------|
| **Core Functionality** | ✅ GOOD | Recording, upload, dashboard work well |
| **Reliability** | ✅ EXCELLENT | Power cut recovery, offline resilience |
| **Security** | ⚠️ MEDIUM | Good patterns, but SYSTEM privileges concerning |
| **Installation** | ❌ **UNTESTED** | **BLOCKING** - Never tested in Windows Sandbox |
| **Performance** | ⚠️ UNKNOWN | No load testing, capacity unknown |
| **Network** | ✅ GOOD | Same network works, IP changes handled |
| **Code Quality** | ✅ GOOD | Clean code, good error handling |
| **Documentation** | ✅ EXCELLENT | 50+ pages production guides |
| **Testing** | ⚠️ PARTIAL | 94.5% pass rate, 5 failures, no load tests |

**Overall Verdict**: ⚠️ **NOT READY** for production until critical issues fixed

---

## 📋 Pre-Production Action Plan

### Phase 1: Critical Fixes (BLOCKING)
**Timeline**: 1-2 days  
**Must complete before ANY deployment**

- [ ] **Fix delete/trash crash** (15 min)
  - Add null check in `store.js:moveToTrash()`
  - Test delete functionality
  - Verify no crash

- [ ] **Test installer in Windows Sandbox** (2-3 hours)
  - Enable Windows Sandbox
  - Test full install → setup → recording → uninstall cycle
  - Document any issues found
  - Fix installer if needed
  - Repeat until it works

- [ ] **Fix index rebuild on Windows** (30 min)
  - Add retry logic for file locking
  - Test on Windows (rename during file open)
  - Verify recovery works

- [ ] **Fix remaining test failures** (2-3 hours)
  - Backup test (async timing issue)
  - System status test (response schema)
  - Token reuse test (clarify expectations)

### Phase 2: High-Priority Fixes (Pre-Pilot)
**Timeline**: 2-3 days  
**Complete before pilot deployment (optional but recommended)**

- [ ] **Load test with 10 concurrent cabins** (4-6 hours)
  - Create load test script
  - Run on target hardware
  - Document results (capacity, minimum specs)

- [ ] **Add admin dashboard error indicators** (2-3 hours)
  - Show last 10 errors
  - Show drive/network status
  - Alert on certificate expiry

- [ ] **Document or fix SYSTEM privileges** (30 min - 3 hours)
  - Option A: Document security implications (30 min)
  - Option B: Create service account (3 hours)

- [ ] **Add database indexes** (15 min)
  - Index on `hidden` column
  - Index on `backup_bytes` column

### Phase 3: Pilot Deployment
**Timeline**: 1 week  
**Controlled rollout**

- [ ] **Deploy to 1 building, 5 cabins**
- [ ] **Monitor for 1 week**:
  - Check logs daily
  - Verify all recordings successful
  - Gather teacher feedback
  - Monitor performance (CPU, memory, disk)
- [ ] **Fix any issues found**
- [ ] **Document lessons learned**

### Phase 4: Full Production (after successful pilot)
**Timeline**: 1-2 days  
**Scale to all cabins**

- [ ] **Deploy to all cabins**
- [ ] **Train all teachers**
- [ ] **Monitor for 2 weeks (close supervision)**
- [ ] **Transition to normal operations**

---

## ⏱️ Time Estimates

| Phase | Effort | Duration |
|-------|--------|----------|
| **Phase 1** (Critical) | 4-6 hours dev | 1-2 days |
| **Phase 2** (High Priority) | 8-12 hours dev | 2-3 days |
| **Phase 3** (Pilot) | 2 hours setup + 1 week monitor | 1 week |
| **Phase 4** (Full Production) | 4 hours + 2 weeks monitor | 2 weeks |
| **TOTAL** | ~20 hours dev | ~4 weeks |

**Fast Track** (if timeline is tight):
- Phase 1 only → 1-2 days → Pilot with known risks
- Fix issues found during pilot
- Then full deployment

---

## 🎯 Minimum Requirements for Production

### MUST HAVE (Blocking)
✅ Installer tested in Windows Sandbox  
✅ Delete/trash crash fixed  
✅ All 91 tests passing  
✅ Index rebuild working on Windows  
✅ Physical security plan (admin laptop locked)  

### SHOULD HAVE (Recommended)
⚠️ Load testing completed (10 cabins)  
⚠️ SYSTEM privileges documented or fixed  
⚠️ Error indicators in admin dashboard  
⚠️ Database indexes added  
⚠️ Minimum laptop specs documented  

### NICE TO HAVE (Post-Launch)
🔮 Email alerts for errors  
🔮 Structured logging (JSON)  
🔮 Bulk actions in dashboard  
🔮 QR code for certificate verification  
🔮 "Are you sure?" for Stop button  

---

## 💡 Recommendations

### Immediate (This Week)
1. **Stop all production plans** until installer tested
2. **Fix delete/trash crash** (15 min fix)
3. **Test installer in Windows Sandbox** (2-3 hours)
4. **Fix test failures** (2-3 hours)

### Short-Term (Next Week)
5. **Load test** (4-6 hours) OR document capacity limits
6. **Pilot deployment** (1 building, 5 cabins, 1 week)
7. **Monitor pilot closely**, fix issues

### Medium-Term (Month 1)
8. **Add error monitoring** to admin dashboard
9. **Document security implications** of SYSTEM privileges
10. **Full production rollout** after successful pilot

### Long-Term (Future Versions)
11. **Reduce SYSTEM privileges** (create service account)
12. **Add email alerts** for critical errors
13. **Progressive Web App** (background recording)
14. **Multi-site support** (central dashboard)

---

## 📞 Support During Deployment

### Who Needs to Be Available?

**During Installation (2-3 hours)**:
- Developer (for installer issues)
- School IT (for network config, DHCP reservation)

**During Pilot (1 week)**:
- Developer (daily log review, bug fixes)
- School admin (teacher support)
- School IT (network troubleshooting)

**During Full Rollout (2 weeks)**:
- Developer (bug fixes, monitoring)
- School admin (daily teacher support)
- School IT (as needed)

**After Stabilization (Month 2+)**:
- School admin (primary support)
- School IT (network/hardware issues)
- Developer (optional, for critical bugs only)

---

## ✅ Final Checklist Before Production

### Code Fixes
- [ ] Delete/trash crash fixed
- [ ] Index rebuild Windows file locking fixed
- [ ] Backup test passing
- [ ] System status test passing
- [ ] Token reuse test passing
- [ ] All 91 tests passing

### Testing
- [ ] Installer tested in Windows Sandbox
- [ ] Install → setup → record → uninstall cycle verified
- [ ] Upgrade path tested (if applicable)
- [ ] Load test completed OR capacity limits documented

### Documentation
- [ ] Minimum laptop specs documented
- [ ] Network requirements clarified ("same private network")
- [ ] Security implications of SYSTEM privileges documented
- [ ] Support plan created (who to call for what)

### Deployment Prep
- [ ] Admin laptop DHCP reservation configured
- [ ] External drive (1TB+) purchased and formatted
- [ ] WiFi network tested (all classrooms reachable)
- [ ] Teacher training materials printed
- [ ] Admin training scheduled

### Launch Day
- [ ] Install on admin laptop
- [ ] Complete setup wizard
- [ ] Test recording from admin laptop
- [ ] Set up 1 Chromebook (pilot cabin)
- [ ] Test full recording workflow
- [ ] Monitor for first day

---

## 🚀 Risk Assessment

| Risk | Likelihood | Impact | Mitigation |
|------|------------|--------|------------|
| Installer fails in production | HIGH (untested) | CRITICAL | ✅ Test in Sandbox first |
| Delete crashes server | CERTAIN | HIGH | ✅ Fix before deploy |
| Capacity insufficient for 10 cabins | MEDIUM (untested) | HIGH | ⚠️ Pilot with 5 cabins first |
| SYSTEM privilege exploited | LOW (local network) | CRITICAL | ⚠️ Physical security + keep updated |
| IP address changes | MEDIUM (without DHCP reservation) | MEDIUM | ✅ Configure DHCP reservation |
| Storage drive fills up | MEDIUM (over time) | HIGH | ✅ Enable auto-cleanup |
| Teacher closes tab accidentally | MEDIUM (user error) | LOW | ✅ Training + beforeunload warning |

**Overall Risk**: MEDIUM-HIGH → Can be reduced to LOW by completing Phase 1 fixes

---

## 📈 Success Metrics

### Week 1 (Pilot)
- ✅ 0 crashes or critical errors
- ✅ 100% recordings successful (no data loss)
- ✅ <5 support tickets (teacher questions)
- ✅ Positive teacher feedback

### Month 1 (Full Production)
- ✅ 99%+ recording success rate
- ✅ 0 data loss incidents
- ✅ <10 support tickets/week
- ✅ Storage growth as expected (~500 GB/month for 10 cabins)

### Month 3 (Stable Operations)
- ✅ <2 support tickets/week
- ✅ No manual intervention required (auto-cleanup working)
- ✅ Teachers trained and self-sufficient
- ✅ Admin comfortable with dashboard

---

**Prepared by**: QA Workflow (wf_09048557a6ee6c44)  
**Report**: `.agents/QA-AUDIT-REPORT.md` (71 KB, comprehensive)  
**Status**: ⚠️ Action required before production deployment  
**Next Step**: Complete Phase 1 critical fixes (1-2 days)
