# Investigation Prompt: ChromeOS Screen Sharing Conflict

## Context: What We've Built

### **Software**: Taleem Lens - Classroom Recording System
- **Purpose**: Records teacher's screen + audio in Islamic academy classrooms
- **Architecture**: 
  - Admin laptop (Windows) running Node.js server (PM2)
  - 10 Chromebooks in classrooms recording via Chrome browser
  - Recordings uploaded to admin laptop over WiFi
- **Technology Stack**:
  - Frontend: React (Vite)
  - Backend: Node.js + Express + better-sqlite3
  - Recording: `navigator.mediaDevices.getDisplayMedia()` Web API
  - Network: HTTPS (self-signed certs for private IPs)

### **What Works**:
- ✅ Recording works perfectly on **Windows laptops** (Chrome browser)
- ✅ Admin dashboard works (view/delete recordings)
- ✅ Upload from Chromebooks to admin laptop works
- ✅ Audio + video recording quality is good
- ✅ 87/91 tests passing
- ✅ Push notifications work when screen share stops
- ✅ Auto-stop timer (5 minutes) prevents endless audio recording

### **Code Implementation** (Current):

**File: `src/Recorder.jsx`**
```javascript
// Start recording
async function start() {
  // ... setup code ...
  
  // Request screen sharing
  c.display = await navigator.mediaDevices.getDisplayMedia(screenOptions(c.quality));
  
  // Setup audio mixer (mic + system audio)
  c.audioCtx = new AudioContext();
  const dest = c.dest = c.audioCtx.createMediaStreamDestination();
  if (systemAudio) c.addSound(c.display.getAudioTracks());
  if (c.mic) c.addSound(c.mic.getAudioTracks());
  
  // Create combined stream
  c.stream = new MediaStream([...c.display.getVideoTracks(), ...dest.stream.getAudioTracks()]);
  
  // Start MediaRecorder
  const rec = new MediaRecorder(c.stream, { 
    mimeType: c.mime, 
    videoBitsPerSecond: c.quality.video, 
    audioBitsPerSecond: c.quality.audio 
  });
  rec.start(5000); // Chunk every 5 seconds
  
  // Watch for screen sharing ending
  watchScreen(c.display);
}

// Detect when screen sharing stops
function watchScreen(display) {
  const track = display.getVideoTracks()[0];
  track.addEventListener('ended', onScreenLost);
  if (track.readyState === 'ended') onScreenLost();
}

// Handle screen sharing stopped
function onScreenLost() {
  const c = r.current;
  if (!c.current || c.stopping || c.screenLost) return;
  c.screenLost = true;
  
  // Switch to audio-only recording
  c.stream = new MediaStream(c.dest.stream.getAudioTracks());
  rotate();
  setScreenLost(true);
  
  // Alert teacher with loud alarm + push notification
  startAlarm('Screen sharing stopped', 
    `${device.label}: ChromeOS stopped screen sharing (you may have stopped sharing in another app like Google Meet). Press Resume to continue recording, or Stop to end the class. Recording will stop automatically in 5 minutes if not resumed.`);
  
  // Auto-stop after 5 minutes if not resumed
  clearTimeout(c.autoStopTimer);
  c.autoStopTimer = setTimeout(() => {
    if (c.screenLost && c.current && !c.stopping) {
      clog('info', 'auto-stop: screen not resumed within 5 minutes, stopping recording');
      setWarn('Recording stopped automatically (screen not resumed within 5 minutes)');
      stop();
    }
  }, 5 * 60 * 1000); // 5 minutes
}

// Resume button clicked - get screen back
async function resume() {
  const c = r.current;
  stopAlarm();
  
  // Request screen sharing again
  display = await navigator.mediaDevices.getDisplayMedia(screenOptions(c.quality));
  
  // Add audio if available
  c.display = display;
  if (display.getAudioTracks().length) c.addSound(display.getAudioTracks());
  
  // Switch back to screen + audio recording
  c.stream = new MediaStream([...display.getVideoTracks(), ...c.dest.stream.getAudioTracks()]);
  c.screenLost = false;
  rotate(); // close audio-only file, continue with screen
  watchScreen(display);
  setScreenLost(false);
}
```

**Alarm Implementation** (`src/alarm.js`):
```javascript
export function startAlarm(heading, text) {
  // 1. Beep sound (880Hz + 660Hz, every 4 seconds, at 100% volume)
  ctx = new AudioContext();
  for (let i = 0, t = 0; t < 600; t += i++ < 30 ? 4 : 30) { 
    beep(t0 + t, 880); 
    beep(t0 + t + 0.3, 660); 
  }
  
  // 2. Push notification (stays until clicked)
  if (Notification.permission === 'granted') {
    note = new Notification(heading, { 
      body: text, 
      requireInteraction: true,  // Stays until clicked
      tag: 'lqa-alarm' 
    });
    note.onclick = () => { window.focus(); note?.close(); };
  }
  
  // 3. Tab title alert
  document.title = '⚠ ' + heading;
}

function beep(at, freq) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.frequency.value = freq;
  g.gain.exponentialRampToValueAtTime(1.0, at + 0.02); // 100% volume
  // ... rest of beep implementation
}
```

---

## The Reported Problem

### **User's Report**:
> "In chromebook we're facing the issues like teacher shared the screen with the student and after the class he unshared recording stopped but shows button resume."

### **Scenario**:
1. Teacher starts Taleem Lens recording on Chromebook (shares entire screen) → ✅ Recording
2. Teacher opens Google Meet or Microsoft Teams (web or app)
3. Teacher clicks "Share screen" in Meet/Teams to show screen to students
4. Teacher ends Meet/Teams call OR clicks "Stop sharing" in Meet/Teams
5. **Taleem Lens screen sharing STOPS** → Alarm rings → Shows "Resume" button
6. Recording continues with **audio-only** until teacher clicks Resume or 5 minutes pass

### **User's Requirement**:
> "What I want is to start recording and then keep recordings until we stop don't automatically. The software is perfect in laptops windows but not in chromebook."

> "We don't want to pause or stop the recording. Screen sharing is necessary."

---

## Questions for AI Investigation

### **Question 1: Does This Issue Actually Exist?**
**Ask**: Does ChromeOS really stop ALL screen sharing when one app stops sharing? Or is this behavior:
- A Chrome browser bug?
- A ChromeOS version-specific issue?
- A misconfiguration?
- A misunderstanding of what's happening?

**Test to verify**: 
1. Start Taleem Lens recording on Chromebook
2. Open Google Meet in another tab
3. Share screen in Google Meet
4. Stop sharing in Google Meet
5. Does Taleem Lens recording actually stop?

### **Question 2: Why Does Windows Work But ChromeOS Doesn't?**
**Ask**: What is the technical difference in how Chrome handles `getDisplayMedia()` on:
- Windows OS + Chrome browser
- ChromeOS + Chrome browser

**Is it**:
- Different screen capture APIs at OS level (Windows DXGI vs ChromeOS Wayland)?
- Different Chrome implementation per platform?
- Different security policies?

### **Question 3: Is This By Design or a Bug?**
**Ask**: According to Chromium source code and ChromeOS documentation:
- Is "one screen share at a time" the intended behavior?
- Is there a flag or setting to allow multiple simultaneous captures?
- Has this been reported as a bug in Chromium issue tracker?

**Search**:
- Chromium bug tracker for "ChromeOS multiple screen share"
- ChromeOS developer documentation on screen capture
- WebRTC working group discussions on `getDisplayMedia()`

### **Question 4: What Do Professional Apps Do?**
**Ask**: How do these apps handle screen recording on ChromeOS without conflicts:
- Loom (records screen)
- Zoom (shares screen while recording)
- Google Meet (can record meeting while screen sharing)
- OBS Studio (if available on ChromeOS)

**Do they**:
- Use Chrome Extension with `chrome.desktopCapture` API?
- Use Android app (different capture mechanism)?
- Use Linux app (Crostini)?
- Have the same issue but handle it differently?

### **Question 5: Can We Reproduce This?**
**Critical test**:
1. Install fresh ChromeOS (or use Chrome OS Flex)
2. Open two Chrome tabs
3. Tab 1: Start screen capture with `getDisplayMedia()`
4. Tab 2: Start screen capture with `getDisplayMedia()`
5. What happens to Tab 1's capture?

**Expected if issue is real**: Tab 1's capture stops  
**Expected if issue is NOT real**: Both captures continue

### **Question 6: Is There a Non-Extension Solution?**
**Ask**: Can we solve this without building a Chrome Extension?

**Options to investigate**:
- Use `navigator.mediaDevices.getUserMedia()` with `chromeMediaSource: 'desktop'` (requires extension anyway)
- Use different MediaRecorder configuration
- Use Canvas capture instead of screen capture
- Use PiP (Picture-in-Picture) API
- Use different browser (not an option, but worth asking)

### **Question 7: What Are We Missing?**
**Ask**: Review the code above - are we:
- Using `getDisplayMedia()` incorrectly?
- Missing a constraint or option that would make it persistent?
- Handling the `ended` event wrong?
- Not preventing the default behavior somehow?

**Check**:
- MDN documentation for `getDisplayMedia()` advanced usage
- Chrome DevTools console for any warnings/errors
- Chromium source code for `getDisplayMedia()` implementation differences

---

## Expected Outcomes

### **Outcome A: Issue is Real**
- ChromeOS does stop all screen shares when one stops (by design)
- Solution: Chrome Extension with `chrome.desktopCapture` API (3 weeks)
- OR: Teacher training workaround (don't share in Meet/Teams)
- OR: Separate device for video calls

### **Outcome B: Issue is NOT Real**
- Our implementation has a bug
- Or we're not handling something correctly
- Or there's a configuration issue
- Fix: Modify existing code (1 day)

### **Outcome C: Issue is Real BUT There's a Simpler Fix**
- Maybe a constraint/option we're missing
- Maybe a different API we should use
- Maybe a Chrome flag to enable
- Fix: Code modification (1-3 days)

---

## Information to Provide AI

### **System Details**:
- **Chromebook Model**: (need to check - what model are you using?)
- **ChromeOS Version**: (need to check - Settings → About Chrome OS)
- **Chrome Browser Version**: (need to check - chrome://version)
- **Managed/Unmanaged**: (are Chromebooks enrolled in Google Admin Console?)

### **Testing Results** (need to gather):
1. Can you reproduce the issue on demand?
2. Does it happen with both Google Meet AND Microsoft Teams?
3. Does it happen with Meet/Teams web version AND Android app?
4. Does clicking "Stop sharing" in Chrome's own UI also stop Taleem Lens?
5. If you start Taleem Lens AFTER Meet is sharing, what happens?

### **Console Logs** (need to capture):
When the issue happens, what appears in:
- Chrome DevTools Console (F12) - any errors?
- Server logs (PM2 logs) - any messages?
- What does `track.readyState` show before/after?

---

## AI Prompt to Send

```
I'm building a classroom recording system (Taleem Lens) that uses 
navigator.mediaDevices.getDisplayMedia() to capture screen + audio on Chromebooks.

PROBLEM:
- Works perfectly on Windows laptops (Chrome browser)
- On ChromeOS: When teacher uses Google Meet/Teams to share screen with students, 
  then ends the Meet/Teams call, our recording's screen capture STOPS
- The video track's 'ended' event fires even though teacher didn't click 
  "Stop sharing" in our app

CODE:
[paste the Recorder.jsx code above]

QUESTIONS:
1. Is this expected ChromeOS behavior or a bug?
2. Why does Windows allow multiple getDisplayMedia() calls but ChromeOS doesn't?
3. What's the technical difference in screen capture APIs?
4. How do Loom, Zoom, and Google Meet handle this on ChromeOS?
5. Can we fix this without building a Chrome Extension?
6. Are we using getDisplayMedia() incorrectly?

REQUIREMENT:
Recording must continue even when teacher uses Meet/Teams for video calls.
Screen sharing is mandatory (not optional).

What's the proper engineering solution?
```

---

## My Hypothesis (Before Testing)

I **believe** the issue is real because:
1. ChromeOS Wayland uses different security model than Windows
2. `getDisplayMedia()` spec allows only one "user gesture" initiated capture
3. Each new screen share request can terminate previous ones

**BUT** I could be wrong if:
1. We're handling the MediaStream incorrectly
2. There's a Chrome flag or constraint we're missing
3. The issue is specific to certain ChromeOS versions
4. The issue only happens with managed Chromebooks

---

## Action Items

**BEFORE building Chrome Extension, we must**:

1. ✅ **Verify the issue exists**:
   - Test on actual Chromebook with Meet/Teams
   - Capture console logs
   - Document exact steps to reproduce

2. ✅ **Check ChromeOS version**:
   - Maybe it's fixed in newer versions
   - Maybe it's a known bug with workaround

3. ✅ **Search Chromium bug tracker**:
   - Has this been reported?
   - Is there an official response?
   - Is there a workaround in the docs?

4. ✅ **Test professional apps**:
   - Install Loom on Chromebook
   - Try recording with Loom while using Meet
   - Does Loom have the same issue?

5. ✅ **Ask Chrome/ChromeOS community**:
   - Post on Chromium dev forums
   - Ask on Stack Overflow
   - Check WebRTC working group discussions

**ONLY AFTER confirming issue is real and no simpler fix exists**:
- Then build Chrome Extension solution

---

## Summary

**What we have**: Working recording system with this ChromeOS issue  
**What we need**: Confirm if issue is real and find proper solution  
**What we DON'T know yet**: 
- Is this actually happening or user error?
- If real, is it ChromeOS design or bug?
- If by design, what's the simplest proper fix?

**Next step**: TEST on actual Chromebook and gather data before building solution.

---

**DO WE HAVE CHROMEBOOK AVAILABLE FOR TESTING RIGHT NOW?**
