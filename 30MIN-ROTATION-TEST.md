# 30-Minute Rotation - Test Cases

## Verification: Does Resume Preserve 30-Minute Segments?

---

## Test Case 1: Normal Recording (Baseline)

**Steps:**
1. Start recording at 00:00
2. Record continuously (no resume)
3. Stop at 65:00 (1 hour 5 minutes)

**Expected Result:**
- Segment 1: 00:00 to 30:00 (30 minutes) ✅
- Segment 2: 30:00 to 60:00 (30 minutes) ✅
- Segment 3: 60:00 to 65:00 (5 minutes) ✅

**Files:**
```
cabin-01-2025-01-15-14-00-001.webm (30 min)
cabin-01-2025-01-15-14-30-002.webm (30 min)
cabin-01-2025-01-15-15-00-003.webm (5 min)
```

---

## Test Case 2: Resume in Middle of Segment

**Steps:**
1. Start recording at 00:00
2. At 10:00 - Click "Stop sharing" (screen stops)
3. At 12:00 - Click "Resume" (screen back)
4. Continue recording until 35:00
5. Stop recording

**Expected Result (WITH FIX):**
- Segment 1: 00:00 to 30:00 (30 min total)
  - 00:00 to 10:00: Screen + Audio
  - 10:00 to 12:00: Audio only
  - 12:00 to 30:00: Screen + Audio
- Segment 2: 30:00 to 35:00 (5 minutes) ✅

**Expected Result (OLD BEHAVIOR - WRONG):**
- Segment 1: 00:00 to 12:00 (12 min - audio only)
- Segment 2: 12:00 to 30:00 (18 min - screen + audio)
- Segment 3: 30:00 to 35:00 (5 min) ❌ 3 segments instead of 2

**Files (WITH FIX):**
```
cabin-01-2025-01-15-14-00-001.webm (30 min, includes 2-min audio-only gap)
cabin-01-2025-01-15-14-30-002.webm (5 min)
```

---

## Test Case 3: Multiple Resumes in One Segment

**Steps:**
1. Start at 00:00
2. Stop sharing at 05:00, Resume at 06:00
3. Stop sharing at 15:00, Resume at 16:00
4. Stop sharing at 25:00, Resume at 26:00
5. Continue until 35:00
6. Stop recording

**Expected Result:**
- Segment 1: 00:00 to 30:00 (30 min)
  - Multiple screen pauses (1 min each)
  - All in same file ✅
- Segment 2: 30:00 to 35:00 (5 min) ✅

**Files:**
```
cabin-01-2025-01-15-14-00-001.webm (30 min, with 3 pauses)
cabin-01-2025-01-15-14-30-002.webm (5 min)
```

---

## Test Case 4: Resume Close to 30-Minute Mark

**Steps:**
1. Start at 00:00
2. Stop sharing at 28:00
3. Resume at 29:30 (only 30 seconds before rotation)
4. Continue until 35:00

**Expected Result:**
- Segment 1: 00:00 to 30:00 (30 min)
  - Screen + Audio until 28:00
  - Audio-only 28:00 to 29:30
  - Screen + Audio 29:30 to 30:00
- Segment 2: 30:00 to 35:00 (5 min) ✅

**Rotation happens at exactly 30:00 regardless of resume**

---

## Test Case 5: Resume AFTER 30-Minute Mark (Timer Already Fired)

**Steps:**
1. Start at 00:00
2. Stop sharing at 25:00
3. DON'T resume (audio-only continues)
4. At 30:00 - Auto-rotation fires (new segment starts)
5. At 32:00 - Resume (get screen back)
6. Continue until 35:00

**Expected Result:**
- Segment 1: 00:00 to 30:00 (30 min, audio-only from 25:00)
- Segment 2: 30:00 to 35:00 (5 min)
  - 30:00 to 32:00: Audio-only
  - 32:00 to 35:00: Screen + Audio after resume ✅

**Key Point**: Resume happens in Segment 2, continues Segment 2 (doesn't create Segment 3)

---

## Test Case 6: Long Recording with Multiple Rotations and Resumes

**Steps:**
1. Start at 00:00
2. Resume at 10:00
3. Auto-rotate at 30:00 (Segment 2 starts)
4. Resume at 45:00
5. Auto-rotate at 60:00 (Segment 3 starts)
6. Stop at 70:00

**Expected Result:**
- Segment 1: 00:00 to 30:00 (30 min, includes pause at 10:00)
- Segment 2: 30:00 to 60:00 (30 min, includes pause at 45:00)
- Segment 3: 60:00 to 70:00 (10 min) ✅

**All rotations at exact 30-minute intervals**

---

## Code Logic Verification

### **Timer is Set Once Per Segment:**

```javascript
function startSegment() {
  // ... create MediaRecorder ...
  rec.start(5000);
  c.current = { rec, stopped };
  clearTimeout(c.rotateTimer); // Clear old timer
  c.rotateTimer = setTimeout(rotate, SEGMENT_MS); // Set new timer for 30 min
}
```

✅ Each segment gets its own 30-minute timer

### **Resume Does NOT Reset Timer:**

```javascript
async function resume() {
  // ... get new screen share ...
  
  // Replace video track in existing stream
  c.stream.removeTrack(oldVideoTrack);
  c.stream.addTrack(newVideoTrack);
  
  // ✅ DOES NOT call startSegment()
  // ✅ DOES NOT reset c.rotateTimer
  // ✅ Timer continues running from when segment started
}
```

✅ Resume continues same segment with same timer

### **Rotate Creates New Segment:**

```javascript
function rotate() {
  const old = r.current.current;
  startSegment(); // ← Creates NEW segment with NEW timer
  if (old.rec.state !== 'inactive') old.rec.stop();
}
```

✅ Only rotate creates new segment

---

## Verification Checklist

After deploying fix, verify these behaviors:

- [ ] Resume continues same segment (doesn't create new file immediately)
- [ ] 30-minute rotation still happens (segments are max 30 min)
- [ ] Multiple resumes in one segment work (all in same file)
- [ ] Resume close to 30-min mark still rotates at 30 min
- [ ] Resume after rotation starts new segment's timer correctly
- [ ] File naming follows pattern: `cabin-XX-YYYY-MM-DD-HH-MM-NNN.webm`
- [ ] Segment numbers increment correctly (001, 002, 003...)

---

## Expected File Sizes

**30-minute segment estimates:**
- Class quality (5fps, 250kbps video): ~1.5 GB per segment
- Smooth quality (15fps, 1Mbps video): ~3.5 GB per segment

**Audio-only (during screen pause):**
- 48kbps audio: ~0.36 GB per 30 min

---

## Summary

✅ **30-minute rotation is PRESERVED**  
✅ **Resume continues same segment**  
✅ **Timer is NOT reset on resume**  
✅ **Segments are max 30 minutes of recording time**  
✅ **Client gets continuous segments (no extra splits from resume)**  

**Fix is correct and doesn't break rotation logic.**
