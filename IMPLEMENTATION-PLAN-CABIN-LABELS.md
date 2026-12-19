# Implementation Plan: Full Cabin Label Support

## Senior Engineer Implementation Plan
**Objective**: Allow cabin labels with text (e.g., "08 (Morning)", "08 (Aliyan)") while maintaining bulletproof folder creation and filtering.

---

## Architecture Analysis

### Current Flow:
```
User Input: "08 (Morning)"
    ↓
cabinName() extracts number → "Cabin_08"
    ↓
cabinLabel() displays → "Cabin 08"
    ↓
Folder: recordings/Cabin_08/
    ↓
Problem: Multiple labels with same number → same folder
```

### New Flow:
```
User Input: "08 (Morning)"
    ↓
cabinIdentifier() → "Cabin_08_Morning" (sanitized, unique)
    ↓
cabinLabel() → "Cabin 08 (Morning)" (display, full text)
    ↓
Folder: recordings/Cabin_08_Morning/
    ↓
Result: Separate folders per unique label
```

---

## Files to Modify

### 1. `server/settings.js` - Core cabin logic
- Add: `cabinIdentifier()` - Creates unique, filesystem-safe ID
- Add: `sanitizeLabel()` - Removes unsafe characters
- Modify: `cabinName()` - Parse cabin number from any input
- Keep: `cabinLabel()` - Returns full display label
- Modify: `cabinToken()` - Include full identifier

### 2. `server/store.js` - Folder creation
- Modify: `paths()` - Use identifier for folder names
- Ensure: Folder names have no spaces, special chars

### 3. `src/format.js` - Frontend utilities
- Add: `sanitizeCabinLabel()` - Client-side validation
- Modify: `cabinLabel()` - Return full label
- Modify: `cabinNumber()` - Extract number only

### 4. `src/Recorder.jsx` - Cabin setup
- Modify: `CabinSetup` - Allow full text input
- Add: Input validation and examples

### 5. `server/index.js` - API endpoints
- Modify: `/api/cabin/join` - Accept full labels
- Ensure: Token includes identifier

---

## Implementation Details

### Phase 1: Utility Functions (Foundation)

**File**: `server/settings.js`

```javascript
/**
 * Sanitize cabin label for filesystem use
 * Input: "08 (Morning Shift)" → Output: "08_Morning_Shift"
 * - Removes spaces, brackets, special characters
 * - Preserves alphanumeric and underscores
 * - Collapses multiple underscores
 * - Max 60 characters
 */
export function sanitizeLabel(label) {
  return String(label || '')
    .trim()
    .replace(/[^\w\s-]/g, '') // Remove special chars except word chars, spaces, hyphens
    .replace(/\s+/g, '_')      // Replace spaces with underscores
    .replace(/_+/g, '_')       // Collapse multiple underscores
    .replace(/^_+|_+$/g, '')   // Remove leading/trailing underscores
    .slice(0, 60)              // Limit length
    || 'Unknown';
}

/**
 * Extract cabin number from input
 * Input: "08 (Morning)", "cabin 08", "8" → Output: 8
 * Returns null if no valid number found
 */
export function extractCabinNumber(input) {
  const match = String(input ?? '').match(/\d+/);
  if (!match) return null;
  const n = Number(match[0]);
  return (Number.isInteger(n) && n >= 1 && n <= 999) ? n : null;
}

/**
 * Generate unique cabin identifier (for folders and tokens)
 * Input: "08 (Morning)" → Output: "Cabin_08_Morning"
 * Input: "8" → Output: "Cabin_08"
 * Returns null if invalid
 */
export function cabinIdentifier(input) {
  const num = extractCabinNumber(input);
  if (num === null) return null;
  
  const paddedNum = String(num).padStart(2, '0');
  const sanitized = sanitizeLabel(input);
  
  // Extract suffix (everything after the number)
  const numMatch = sanitized.match(/\d+/);
  if (!numMatch) return `Cabin_${paddedNum}`;
  
  const numIndex = numMatch.index + numMatch[0].length;
  const suffix = sanitized.slice(numIndex).replace(/^_+/, '');
  
  return suffix ? `Cabin_${paddedNum}_${suffix}` : `Cabin_${paddedNum}`;
}

/**
 * Generate display label
 * Input: "Cabin_08_Morning" → Output: "Cabin 08 (Morning)"
 * Input: "08 (Morning)" → Output: "Cabin 08 (Morning)"
 */
export function cabinLabel(input) {
  if (!input) return '';
  
  // If already has "Cabin_" prefix (from storage)
  if (String(input).startsWith('Cabin_')) {
    const parts = input.replace('Cabin_', '').split('_');
    const num = parts[0];
    const suffix = parts.slice(1).join(' ');
    return suffix ? `Cabin ${num} (${suffix})` : `Cabin ${num}`;
  }
  
  // If raw input (from user)
  const num = extractCabinNumber(input);
  if (num === null) return String(input);
  
  const paddedNum = String(num).padStart(2, '0');
  const str = String(input).trim();
  
  // Check if input already has text in brackets
  const bracketMatch = str.match(/\(([^)]+)\)/);
  if (bracketMatch) {
    return `Cabin ${paddedNum} (${bracketMatch[1].trim()})`;
  }
  
  // Check if input has text after number
  const afterNum = str.replace(/^\D*\d+\D*/, '').trim();
  if (afterNum) {
    return `Cabin ${paddedNum} (${afterNum})`;
  }
  
  return `Cabin ${paddedNum}`;
}

/**
 * DEPRECATED: Use cabinIdentifier() instead
 * Kept for backward compatibility
 */
export function cabinName(input) {
  const num = extractCabinNumber(input);
  return num ? `Cabin_${String(num).padStart(2, '0')}` : null;
}

/**
 * Generate cabin token with full identifier
 */
export const cabinToken = (identifier) => sign({ 
  k: 'cab', 
  c: identifier, // Full identifier (Cabin_08_Morning)
  v: settings.codeVersion || 0 
});
```

---

### Phase 2: Backend Integration

**File**: `server/index.js` - Modify `/api/cabin/join`

```javascript
app.post('/api/cabin/join', (req, res) => {
  const key = 'join:' + ip(req), all = 'join-all';
  const wait = Math.max(S.blocked(key), S.blocked(all));
  if (wait) return err(res, 429, `Too many wrong codes. Try again in ${wait} seconds.`);
  
  const userInput = String(req.body?.cabin || '').trim();
  if (!userInput) return err(res, 400, 'Enter the cabin number or label.');
  
  // Generate unique identifier
  const identifier = S.cabinIdentifier(userInput);
  if (!identifier) return err(res, 400, 'Invalid cabin number (must be 1-999).');
  
  // Verify academy code
  if (!S.verify(String(req.body?.code || ''), cfg().academyCode)) { 
    S.failed(key); 
    S.failed(all, 30); 
    return err(res, 401, 'Wrong academy code. Ask the administrator.'); 
  }
  
  S.succeeded(key);
  
  // Generate display label
  const label = S.cabinLabel(userInput);
  
  st.log(`CABIN set up: ${identifier} (label: "${label}") on ${ip(req)}`);
  
  res.json({ 
    ok: true, 
    cabin: identifier,  // "Cabin_08_Morning"
    label: label,       // "Cabin 08 (Morning)"
    token: S.cabinToken(identifier)
  });
});
```

**File**: `server/store.js` - Folder path generation

```javascript
// Update folder path generation
export function recordingPath(cabin, date) {
  // cabin is already identifier (Cabin_08_Morning)
  // date is in YYYY-MM-DD format
  const folderDate = flipDate(date); // Convert to DD-MM-YYYY
  return path.join(P.rec, cabin, folderDate);
}

// Ensure folder creation is safe
export async function ensureRecordingFolder(cabin, date) {
  const dir = recordingPath(cabin, date);
  
  // Validate folder path
  if (!isInside(dir, P.rec)) {
    throw new Error(`Invalid cabin folder path: ${dir}`);
  }
  
  // Create folder with safe permissions
  await fsp.mkdir(dir, { recursive: true, mode: 0o755 });
  
  return dir;
}
```

---

### Phase 3: Frontend Integration

**File**: `src/format.js`

```javascript
/**
 * Sanitize cabin label on client side (validation)
 * Shows user what will be accepted
 */
export const sanitizeCabinLabel = (label) => {
  return String(label || '')
    .trim()
    .replace(/[^\w\s()-]/g, '') // Allow alphanumeric, spaces, brackets, hyphens
    .slice(0, 80); // Client allows more, server will trim to 60
};

/**
 * Extract cabin number for display
 * "Cabin_08_Morning" → "08"
 * "08 (Morning)" → "08"
 */
export const cabinNumber = (cabin = '') => {
  const match = String(cabin).match(/\d+/);
  return match ? match[0].padStart(2, '0') : '';
};

/**
 * Display label
 * "Cabin_08_Morning" → "Cabin 08 (Morning)"
 */
export const cabinLabel = (cabin = '') => {
  if (!cabin) return '';
  
  if (String(cabin).startsWith('Cabin_')) {
    const parts = cabin.replace('Cabin_', '').split('_');
    const num = parts[0];
    const suffix = parts.slice(1).join(' ');
    return suffix ? `Cabin ${num} (${suffix})` : `Cabin ${num}`;
  }
  
  return String(cabin);
};
```

**File**: `src/Recorder.jsx` - Modify CabinSetup component

```javascript
function CabinSetup({ current, onDone, onCancel }) {
  const [cabin, setCabin] = useState(
    current ? cabinLabel(current.cabin) : ''
  );
  const [code, setCode] = useState('');
  const { busy, error, run } = useAction();
  
  const handleCabinChange = (e) => {
    const sanitized = sanitizeCabinLabel(e.target.value);
    setCabin(sanitized);
  };
  
  async function submit(e) {
    e.preventDefault();
    
    // Validate input
    const trimmed = cabin.trim();
    if (!trimmed) {
      return; // Button is disabled anyway
    }
    
    const d = await run(() => post('/api/cabin/join', { 
      cabin: trimmed, 
      code: code.trim() 
    }));
    
    if (d) {
      onDone({ 
        cabin: d.cabin,  // Identifier (Cabin_08_Morning)
        label: d.label,  // Display (Cabin 08 (Morning))
        token: d.token 
      });
    }
  }
  
  return (
    <div className="auth">
      <form className="auth-card" onSubmit={submit}>
        <div className="stage-ic"><Icon name="laptop" size={26} /></div>
        <h1>Set up this Chromebook</h1>
        <p className="muted">Once only. Its recordings will be saved under this cabin.</p>
        
        <label className="lbl">
          Cabin number or label
          <input 
            autoFocus 
            value={cabin} 
            onChange={handleCabinChange} 
            placeholder="e.g., 08 (Morning) or 08 (Aliyan)"
            maxLength={80}
          />
        </label>
        
        <p className="muted small">
          Examples: <code>08</code>, <code>08 (Morning)</code>, <code>08 (Aliyan)</code>, <code>09 (Night Shift)</code>
        </p>
        
        <label className="lbl">
          Academy code
          <input 
            type="password" 
            value={code} 
            onChange={(e) => setCode(e.target.value)} 
            autoComplete="off" 
            placeholder="from the administrator" 
          />
        </label>
        
        {error && <Alert>{error}</Alert>}
        
        <button 
          className="btn primary lg block" 
          disabled={busy || !cabin.trim() || !code.trim()}
        >
          {busy && <Spinner />}Save
        </button>
        
        {onCancel && (
          <button 
            type="button" 
            className="btn ghost block" 
            onClick={onCancel}
          >
            Cancel
          </button>
        )}
      </form>
    </div>
  );
}
```

---

### Phase 4: Dashboard Filtering

**File**: `src/Admin.jsx` - Update cabin filtering

```javascript
// In Admin component, cabin filtering
const cabins = useMemo(() => {
  // Get unique cabin identifiers from data
  const unique = new Set(data.facets.cabins.map(c => c.cabin));
  
  // Sort by number, then by suffix
  return Array.from(unique).sort((a, b) => {
    const numA = parseInt(a.match(/\d+/)?.[0] || '0');
    const numB = parseInt(b.match(/\d+/)?.[0] || '0');
    if (numA !== numB) return numA - numB;
    return a.localeCompare(b);
  });
}, [data.facets.cabins]);

// Render cabin cards with full labels
{cabins.map((cabin) => {
  const stats = data.facets.cabins.find(c => c.cabin === cabin);
  const label = cabinLabel(cabin); // "Cabin 08 (Morning)"
  
  return (
    <button 
      key={cabin} 
      className={'cabin' + (filter.cabin === cabin ? ' sel' : '')} 
      onClick={() => setF({ ...filter, cabin })}
    >
      <b>{label}</b>
      <span className="big">{hm(stats?.seconds || 0)}</span>
      <small>{stats?.files || 0} file{stats?.files === 1 ? '' : 's'}</small>
    </button>
  );
})}
```

---

## Testing Strategy

### Unit Tests (Validation)

```javascript
// Test sanitizeLabel()
sanitizeLabel("08 (Morning)") === "08_Morning"
sanitizeLabel("08 (Ali's Cabin!)") === "08_Alis_Cabin"
sanitizeLabel("  08  ( Night  )  ") === "08_Night"
sanitizeLabel("../../../etc/passwd") === "etcpasswd"
sanitizeLabel("08 <script>alert()</script>") === "08_scriptalertscript"

// Test cabinIdentifier()
cabinIdentifier("08 (Morning)") === "Cabin_08_Morning"
cabinIdentifier("8") === "Cabin_08"
cabinIdentifier("123 (Test)") === "Cabin_123_Test"
cabinIdentifier("invalid") === null
cabinIdentifier("1000") === null // Out of range

// Test cabinLabel()
cabinLabel("Cabin_08_Morning") === "Cabin 08 (Morning)"
cabinLabel("08 (Morning)") === "Cabin 08 (Morning)"
cabinLabel("8") === "Cabin 08"
```

### Integration Tests

**Test Case 1: Same cabin, different labels**
```
Setup:
- Chromebook 1: "08 (Morning)"
- Chromebook 2: "08 (Night)"

Expected:
- Folder 1: recordings/Cabin_08_Morning/
- Folder 2: recordings/Cabin_08_Night/
- Dashboard shows both separately
```

**Test Case 2: Teacher names**
```
Setup:
- Chromebook 1: "08 (Aliyan)"
- Chromebook 2: "09 (Shazil)"

Expected:
- Folder 1: recordings/Cabin_08_Aliyan/
- Folder 2: recordings/Cabin_09_Shazil/
- Filtering works correctly
```

**Test Case 3: Security - malicious input**
```
Input: "08/../../../etc/passwd"
Expected: Identifier = "Cabin_08_etcpasswd"
Result: Safe folder name, no path traversal

Input: "08 <script>alert('xss')</script>"
Expected: Identifier = "Cabin_08_scriptalertxss"
Result: Script tags stripped
```

**Test Case 4: Edge cases**
```
Input: "008 (Morning)"
Expected: Identifier = "Cabin_08_Morning"

Input: "8    (   Morning   )"
Expected: Identifier = "Cabin_08_Morning"

Input: "(Morning) 08"
Expected: Identifier = "Cabin_08_Morning"
```

### Manual Testing Checklist

- [ ] Enter "08 (Morning)" → Check folder created: `Cabin_08_Morning`
- [ ] Enter "08 (Night)" → Check folder created: `Cabin_08_Night`
- [ ] Record in both → Check recordings separated
- [ ] Dashboard → Check both cabins show with full labels
- [ ] Filter by cabin → Check recordings filtered correctly
- [ ] Try malicious input → Check sanitized safely
- [ ] Check spaces in folder names → Should be NONE
- [ ] Check special characters → Should be sanitized
- [ ] Try very long label (100 chars) → Check truncated to 60
- [ ] Backward compatibility → Old "Cabin_08" folders still work

---

## Deployment Strategy

### Phase 1: Code Changes (No Deployment)
- Implement all changes locally
- Run unit tests
- Test manually on dev machine

### Phase 2: Backup Current State
```powershell
# Backup database
Copy-Item "c:\Users\DELL\Desktop\recording-software\data\system_logs\index.db" `
          "c:\Users\DELL\Desktop\recording-software\data\system_logs\index.db.backup"

# Backup recordings folder (if small enough, or just note location)
# recordings folder stays intact (backward compatible)
```

### Phase 3: Deploy to Admin Laptop
```powershell
cd c:\Users\DELL\Desktop\recording-software

# Pull changes
git pull

# Reload PM2 (not restart - reload pulls new code)
pm2 reload all

# Verify running
pm2 status
pm2 logs --lines 30
```

### Phase 4: Test on ONE Chromebook
- Open Taleem Lens on Chromebook
- Click "Change cabin"
- Enter: "08 (Morning)"
- Enter academy code
- Save
- Check: Display shows "Cabin 08 (Morning)"
- Record 1 minute
- Stop
- Check admin dashboard: Recording appears under "Cabin 08 (Morning)"
- Check folder: `recordings/Cabin_08_Morning/YYYY-MM-DD/file.webm` exists

### Phase 5: Rollout to All Chromebooks
- If Phase 4 succeeds → Deploy to remaining Chromebooks
- Teachers enter their labels (Morning/Night/Name)

---

## Backward Compatibility

### Existing Chromebooks (Already Setup)
- Already have token with "Cabin_08"
- Continue working with old identifier
- Recordings go to `recordings/Cabin_08/` as before
- **No action needed**

### New Chromebooks (Fresh Setup)
- Enter full label "08 (Morning)"
- Get new token with "Cabin_08_Morning"
- Recordings go to `recordings/Cabin_08_Morning/`

### Migration (Optional)
If admin wants to convert old setups to new labels:
- Chromebook clicks "Change cabin"
- Enters new label "08 (Morning)"
- Gets new token
- Future recordings go to new folder
- Old recordings stay in old folder (admin can move manually if needed)

---

## Security Considerations

### Path Traversal Prevention
```javascript
// BEFORE sanitization:
Input: "08/../../../etc/passwd"

// AFTER sanitization:
Identifier: "Cabin_08_etcpasswd"
Folder: recordings/Cabin_08_etcpasswd/

// Validation:
isInside(folder, P.rec) → true (safe)
```

### XSS Prevention
```javascript
// BEFORE sanitization:
Input: "08 <script>alert('xss')</script>"

// AFTER sanitization:
Identifier: "Cabin_08_scriptalertxss"
Display: "Cabin 08 (scriptalertxss)"

// No script execution (sanitized)
```

### SQL Injection Prevention
- All folder names are sanitized (no special chars)
- Database uses parameterized queries
- No user input directly in SQL

### Filename Security
- Max length: 60 characters
- Allowed: `A-Za-z0-9_` only
- No spaces, no special characters
- No path separators (`/`, `\`)

---

## Rollback Plan

If issues occur:

```powershell
# 1. Stop PM2
pm2 stop all

# 2. Git revert
git revert HEAD

# 3. Restart PM2
pm2 start all

# 4. Restore database (if needed)
Copy-Item "data\system_logs\index.db.backup" "data\system_logs\index.db" -Force

# 5. Chromebooks continue working (tokens still valid)
```

---

## Code Quality Checklist

- [ ] All functions have JSDoc comments
- [ ] Input validation on client and server
- [ ] Sanitization prevents path traversal
- [ ] No SQL injection vulnerabilities
- [ ] XSS prevented (all display values escaped)
- [ ] Backward compatible (old tokens work)
- [ ] Error handling (try/catch blocks)
- [ ] Logging (all setup events logged)
- [ ] Unit tests pass
- [ ] Manual tests pass
- [ ] Code review completed
- [ ] No hardcoded values
- [ ] Constants defined at top
- [ ] Functions are single-responsibility
- [ ] File structure is clean (utils in format.js, server in settings.js)

---

## Estimated Timeline

| Phase | Time | Who |
|-------|------|-----|
| Code implementation | 3-4 hours | Developer |
| Unit testing | 1 hour | Developer |
| Manual testing | 1 hour | Developer |
| Deployment | 30 min | Admin |
| Verification | 30 min | Admin |
| **TOTAL** | **6-7 hours** | |

---

## Success Criteria

✅ Cabin labels with text display correctly  
✅ Folder names have no spaces  
✅ Folder names have no special characters  
✅ Same cabin number with different labels → separate folders  
✅ Dashboard filtering works with full labels  
✅ Security: Path traversal prevented  
✅ Security: XSS prevented  
✅ Backward compatibility: Old cabins still work  
✅ No breaking changes  
✅ Code is clean, readable, documented  

---

**Ready for implementation. Awaiting approval to proceed.**
