(() => {
  "use strict";

  /* =========================================================
     NAVIGATION (tabbar + More sub-screens + back buttons)
  ========================================================= */
  const tabs = document.querySelectorAll(".tab");
  const views = document.querySelectorAll(".view");

  function switchView(name) {
    views.forEach((v) => v.classList.remove("active"));
    const el = document.getElementById("view-" + name);
    if (el) el.classList.add("active");
    tabs.forEach((t) => {
      const active = t.dataset.view === name;
      t.classList.toggle("active", active);
      t.setAttribute("aria-selected", String(active));
    });
  }

  tabs.forEach((tab) => tab.addEventListener("click", () => { switchView(tab.dataset.view); currentDataKey = null; }));

  document.querySelectorAll(".menu-card").forEach((card) => {
    card.addEventListener("click", () => {
      const target = card.dataset.open;
      if ((target === "settings" || target === "medical" || target === "profile") && isPinLocked()) {
        requestPin(async (entered) => {
          try {
            currentDataKey = await getOrCreateDataKey(entered);
          } catch {
            showToast("Couldn't unlock — PIN didn't match stored data.");
            return;
          }
          switchView(target);
          if (target === "medical") await loadMedical();
          if (target === "profile") await loadProfile();
        });
      } else {
        switchView(target);
      }
    });
  });

  document.querySelectorAll(".back-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      switchView(btn.dataset.back);
      currentDataKey = null; // drop the unwrapped key from memory once leaving a locked screen
    });
  });

  /* =========================================================
     EMERGENCY PIN
  ========================================================= */
  const PIN_KEY = "raksha_pin";
  const DURESS_PIN_KEY = "raksha_duress_pin";
  const DATAKEY_REAL_KEY = "raksha_datakey_real_v1";
  const DATAKEY_DURESS_KEY = "raksha_datakey_duress_v1";
  const isPinLocked = () => !!localStorage.getItem(PIN_KEY);

  // Holds the *unwrapped* AES data key only in memory, only while a locked screen is open.
  // Never persisted — it's re-derived from the PIN each time (see getOrCreateDataKey).
  let currentDataKey = null;

  // Encrypts any existing plaintext Profile/Medical Info the first time a data key exists.
  async function migratePlaintextToEncrypted(key) {
    for (const k of [PROFILE_KEY, MEDICAL_KEY]) {
      const raw = localStorage.getItem(k);
      if (!raw) continue;
      const obj = JSON.parse(raw);
      if (!obj.enc) localStorage.setItem(k, JSON.stringify(await RakshaCrypto.encryptJSON(key, obj)));
    }
  }

  // Returns the live AES data key for `pin` (real or duress) — generating + wrapping it the
  // first time encryption turns on, otherwise unwrapping the existing wrapped copy.
  // Returns null if this browser doesn't support Web Crypto (encryption feature unsupported here).
  async function getOrCreateDataKey(pin) {
    if (!RakshaCrypto.isSupported()) return null;
    const realRecord = JSON.parse(localStorage.getItem(DATAKEY_REAL_KEY) || "null");
    if (!realRecord) {
      const key = await RakshaCrypto.generateDataKey();
      await migratePlaintextToEncrypted(key);
      localStorage.setItem(DATAKEY_REAL_KEY, JSON.stringify(await RakshaCrypto.wrapDataKeyForPin(key, pin)));
      return key;
    }
    try {
      return await RakshaCrypto.unwrapDataKeyForPin(realRecord, pin);
    } catch { /* fall through and try the duress record below */ }
    const duressRecord = JSON.parse(localStorage.getItem(DATAKEY_DURESS_KEY) || "null");
    if (duressRecord) return RakshaCrypto.unwrapDataKeyForPin(duressRecord, pin); // throws if it doesn't match either
    throw new Error("no matching wrapped key");
  }

  const pinSheet = document.getElementById("pinSheet");
  const pinCheckInput = document.getElementById("pinCheckInput");
  let pinSuccessCallback = null;

  function requestPin(onSuccess) {
    pinSuccessCallback = onSuccess;
    pinCheckInput.value = "";
    pinSheet.classList.remove("hidden");
  }
  document.getElementById("pinCheckBtn").addEventListener("click", () => {
    const entered = pinCheckInput.value;
    const duress = localStorage.getItem(DURESS_PIN_KEY);
    if (entered === localStorage.getItem(PIN_KEY)) {
      pinSheet.classList.add("hidden");
      if (pinSuccessCallback) pinSuccessCallback(entered, false);
    } else if (duress && entered === duress) {
      // Looks identical to a normal unlock — but silently fires an alert in the background.
      pinSheet.classList.add("hidden");
      if (pinSuccessCallback) pinSuccessCallback(entered, true);
      triggerSilentSOS();
    } else {
      showToast("Wrong PIN.");
    }
  });
  document.getElementById("pinCancelBtn").addEventListener("click", () => pinSheet.classList.add("hidden"));

  const pinForm = document.getElementById("pinForm");
  pinForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const val = document.getElementById("pinInput").value.trim();
    if (val.length !== 4) { showToast("PIN must be 4 digits."); return; }
    if (val === localStorage.getItem(DURESS_PIN_KEY)) { showToast("Real PIN can't match your duress PIN."); return; }

    if (isPinLocked()) {
      // Changing an existing PIN — need the current one to re-wrap the data key under the new PIN.
      requestPin(async (oldPin) => {
        try {
          const key = await getOrCreateDataKey(oldPin);
          if (key) localStorage.setItem(DATAKEY_REAL_KEY, JSON.stringify(await RakshaCrypto.wrapDataKeyForPin(key, val)));
          localStorage.setItem(PIN_KEY, val);
          pinForm.reset();
          showToast("PIN changed.");
        } catch {
          showToast("Current PIN didn't match — nothing changed.");
        }
      });
    } else {
      // First time setting a PIN — this is also what turns encryption on.
      const key = RakshaCrypto.isSupported() ? await getOrCreateDataKey(val) : null;
      localStorage.setItem(PIN_KEY, val);
      pinForm.reset();
      showToast(key ? "PIN set — Profile & Medical Info are now encrypted." : "PIN set. (This browser doesn't support encryption, so data stays as plain text.)");
    }
  });
  document.getElementById("clearPinBtn").addEventListener("click", () => {
    if (!isPinLocked()) { showToast("No PIN set."); return; }
    requestPin(async (entered) => {
      try {
        const key = await getOrCreateDataKey(entered);
        if (key) {
          // Decrypt Profile/Medical back to plain storage first, so removing the PIN
          // doesn't strand encrypted data with no PIN left to unlock it.
          for (const k of [PROFILE_KEY, MEDICAL_KEY]) {
            const raw = JSON.parse(localStorage.getItem(k) || "{}");
            if (raw.enc) localStorage.setItem(k, JSON.stringify(await RakshaCrypto.decryptJSON(key, raw)));
          }
        }
        localStorage.removeItem(DATAKEY_REAL_KEY);
        localStorage.removeItem(DATAKEY_DURESS_KEY);
        localStorage.removeItem(PIN_KEY);
        localStorage.removeItem(DURESS_PIN_KEY);
        currentDataKey = null;
        showToast("PIN removed — Profile & Medical Info are stored as plain text again.");
      } catch {
        showToast("Wrong PIN — nothing removed.");
      }
    });
  });

  const duressPinForm = document.getElementById("duressPinForm");
  duressPinForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const val = document.getElementById("duressPinInput").value.trim();
    if (val.length !== 4) { showToast("Duress PIN must be 4 digits."); return; }
    if (val === localStorage.getItem(PIN_KEY)) { showToast("Duress PIN can't match your real PIN."); return; }
    localStorage.setItem(DURESS_PIN_KEY, val);
    // If encryption is on, wrap the same data key under the duress PIN too, so a duress
    // unlock decrypts identical Profile/Medical Info instead of failing or looking different.
    if (currentDataKey && localStorage.getItem(DATAKEY_REAL_KEY)) {
      localStorage.setItem(DATAKEY_DURESS_KEY, JSON.stringify(await RakshaCrypto.wrapDataKeyForPin(currentDataKey, val)));
    }
    duressPinForm.reset();
    showToast("Duress PIN saved.");
  });
  document.getElementById("clearDuressPinBtn").addEventListener("click", () => {
    localStorage.removeItem(DURESS_PIN_KEY);
    localStorage.removeItem(DATAKEY_DURESS_KEY);
    showToast("Duress PIN removed.");
  });

  // Guard the Contacts tab too, since it's reached from the tabbar not just More.
  document.querySelector('.tab[data-view="contacts"]').addEventListener("click", (e) => {
    if (isPinLocked()) {
      e.stopImmediatePropagation();
      requestPin(() => switchView("contacts"));
    }
  }, true);

  /* =========================================================
     EMAILJS (optional auto-send, no tap needed if configured)
  ========================================================= */
  const emailjsConfigured = !!(window.RAKSHA_EMAILJS_CONFIG && window.RAKSHA_EMAILJS_CONFIG.publicKey);
  if (emailjsConfigured && window.emailjs) {
    window.emailjs.init({ publicKey: window.RAKSHA_EMAILJS_CONFIG.publicKey });
  }
  const AUTO_EMAIL_KEY = "raksha_auto_email";
  const autoEmailToggle = document.getElementById("autoEmailToggle");
  const autoEmailNote = document.getElementById("autoEmailNote");
  if (emailjsConfigured) {
    autoEmailNote.textContent = "When on, SOS emails send automatically — no tap needed.";
  } else {
    autoEmailToggle.disabled = true;
  }
  autoEmailToggle.checked = emailjsConfigured && localStorage.getItem(AUTO_EMAIL_KEY) === "1";
  autoEmailToggle.addEventListener("change", () => {
    localStorage.setItem(AUTO_EMAIL_KEY, autoEmailToggle.checked ? "1" : "0");
  });
  function autoEmailEnabled() {
    return emailjsConfigured && localStorage.getItem(AUTO_EMAIL_KEY) === "1";
  }
  const EMAIL_RETRY_KEY = "raksha_email_retry_queue";
  function queueFailedEmail(job) {
    const q = JSON.parse(localStorage.getItem(EMAIL_RETRY_KEY) || "[]");
    q.push(job);
    localStorage.setItem(EMAIL_RETRY_KEY, JSON.stringify(q.slice(-20)));
  }
  function sendAutoEmails(emails, subject, body, trackLink) {
    if (!window.emailjs) return;
    emails.forEach((to_email) => {
      window.emailjs.send(window.RAKSHA_EMAILJS_CONFIG.serviceId, window.RAKSHA_EMAILJS_CONFIG.templateId, {
        to_email, subject, message: body, tracking_link: trackLink || "",
      }).catch(() => {
        showToast("An auto-email failed to send — it's queued to retry automatically.");
        queueFailedEmail({ to_email, subject, body, trackLink, ts: Date.now() });
      });
    });
  }
  function retryQueuedEmails() {
    if (!window.emailjs) return;
    const q = JSON.parse(localStorage.getItem(EMAIL_RETRY_KEY) || "[]");
    if (!q.length) return;
    localStorage.setItem(EMAIL_RETRY_KEY, "[]");
    let delivered = 0;
    Promise.allSettled(q.map((job) =>
      window.emailjs.send(window.RAKSHA_EMAILJS_CONFIG.serviceId, window.RAKSHA_EMAILJS_CONFIG.templateId, {
        to_email: job.to_email, subject: job.subject, message: job.body, tracking_link: job.trackLink || "",
      }).then(() => { delivered++; }).catch(() => queueFailedEmail(job))
    )).then(() => { if (delivered) showToast(`${delivered} queued alert email(s) sent.`); });
  }
  window.addEventListener("online", retryQueuedEmails);
  if (emailjsConfigured) { setTimeout(retryQueuedEmails, 3000); setInterval(retryQueuedEmails, 5 * 60 * 1000); }

  /* =========================================================
     TOAST
  ========================================================= */
  const toast = document.getElementById("toast");
  let toastTimer = null;
  function showToast(msg, ms = 3200) {
    toast.textContent = msg;
    toast.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.add("hidden"), ms);
  }

  /* =========================================================
     CONTACT GROUPS + CONTACTS
  ========================================================= */
  const GROUPS = ["Family", "Friends", "Office", "Neighbours", "College Friends", "Other"];
  const STORAGE_KEY = "raksha_contacts_v2";

  const getContacts = () => JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
  const saveContacts = (list) => localStorage.setItem(STORAGE_KEY, JSON.stringify(list));

  const contactGroupSelect = document.getElementById("contactGroup");
  const filterChips = document.getElementById("filterChips");
  const alertGroupSelect = document.getElementById("alertGroup");

  GROUPS.forEach((g) => {
    const o1 = document.createElement("option"); o1.value = g; o1.textContent = g;
    contactGroupSelect.appendChild(o1);
  });
  const allChip = document.createElement("button");
  allChip.className = "chip active"; allChip.dataset.group = "all"; allChip.textContent = "All";
  filterChips.appendChild(allChip);
  GROUPS.forEach((g) => {
    const c = document.createElement("button");
    c.className = "chip"; c.dataset.group = g; c.textContent = g;
    filterChips.appendChild(c);
  });

  const allOpt = document.createElement("option"); allOpt.value = "all"; allOpt.textContent = "All contacts";
  alertGroupSelect.appendChild(allOpt);
  GROUPS.forEach((g) => {
    const o = document.createElement("option"); o.value = g; o.textContent = g + " only";
    alertGroupSelect.appendChild(o);
  });

  let activeFilter = "all";
  const contactList = document.getElementById("contactList");
  const contactForm = document.getElementById("contactForm");

  function escapeHtml(s) {
    return s.replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
  }

  function renderContacts() {
    const contacts = getContacts();
    contactList.innerHTML = "";
    if (contacts.length === 0) {
      contactList.innerHTML = `<li class="empty-state">No contacts yet. Add at least one person who should get your SOS alert.</li>`;
      return;
    }
    const groupsToRender = activeFilter === "all" ? GROUPS : [activeFilter];
    let any = false;
    groupsToRender.forEach((group) => {
      const inGroup = contacts.map((c, i) => ({ ...c, _i: i })).filter((c) => c.group === group);
      if (inGroup.length === 0) return;
      any = true;
      if (activeFilter === "all") {
        const h = document.createElement("li");
        h.className = "group-heading";
        h.textContent = group;
        contactList.appendChild(h);
      }
      inGroup.forEach((c) => {
        const li = document.createElement("li");
        li.className = "contact-item";
        li.innerHTML = `
          <div class="who">
            <b>${escapeHtml(c.name)}${activeFilter === "all" ? `<span class="tag">${escapeHtml(c.group)}</span>` : ""}</b>
            <span>${escapeHtml(c.phone)}${c.email ? " · " + escapeHtml(c.email) : ""}</span>
          </div>
          <button class="test-contact" data-i="${c._i}" title="Send a test alert to confirm this reaches them" aria-label="Send test alert to ${escapeHtml(c.name)}">Test</button>
          <button class="remove" data-i="${c._i}" aria-label="Remove ${escapeHtml(c.name)}">✕</button>`;
        contactList.appendChild(li);
      });
    });
    if (!any) contactList.innerHTML = `<li class="empty-state">No contacts in this group yet.</li>`;

    contactList.querySelectorAll(".remove").forEach((btn) => {
      btn.addEventListener("click", () => {
        const list = getContacts();
        list.splice(Number(btn.dataset.i), 1);
        saveContacts(list);
        renderContacts();
        renderAlertGroupCounts();
      });
    });
    contactList.querySelectorAll(".test-contact").forEach((btn) => {
      btn.addEventListener("click", () => {
        const list = getContacts();
        const c = list[Number(btn.dataset.i)];
        if (!c) return;
        const testMsg = `This is a test alert from Raksha to confirm ${c.name.split(" ")[0] ? "" : ""}your contact details are correct — no need to worry, ${c.name} just added you as a safety contact.`;
        if (c.phone) window.location.href = `sms:${c.phone}?body=${encodeURIComponent(testMsg)}`;
        else if (c.email) window.location.href = `mailto:${c.email}?subject=${encodeURIComponent("Raksha test alert")}&body=${encodeURIComponent(testMsg)}`;
        showToast(`Test message opened for ${c.name} — send it to confirm they receive alerts.`);
      });
    });
  }

  filterChips.addEventListener("click", (e) => {
    const btn = e.target.closest(".chip");
    if (!btn) return;
    activeFilter = btn.dataset.group;
    filterChips.querySelectorAll(".chip").forEach((c) => c.classList.remove("active"));
    btn.classList.add("active");
    renderContacts();
  });

  contactForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const name = document.getElementById("contactName").value.trim();
    const phone = document.getElementById("contactPhone").value.trim();
    const email = document.getElementById("contactEmail").value.trim();
    const group = contactGroupSelect.value;
    if (!name || !phone) return;
    if (!/^\+?[0-9\s-]{7,15}$/.test(phone)) {
      showToast("That phone number doesn't look right — include country code, e.g. +91 98765 43210.");
      return;
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      showToast("That email address doesn't look right.");
      return;
    }
    const list = getContacts();
    list.push({ name, phone, email, group });
    saveContacts(list);
    contactForm.reset();
    renderContacts();
    renderAlertGroupCounts();
  });

  function renderAlertGroupCounts() {
    const contacts = getContacts();
    Array.from(alertGroupSelect.options).forEach((opt) => {
      if (opt.value === "all") return;
      const count = contacts.filter((c) => c.group === opt.value).length;
      opt.textContent = `${opt.value} only (${count})`;
    });
  }

  const ALERT_GROUP_KEY = "raksha_alert_group";
  const savedAlertGroup = localStorage.getItem(ALERT_GROUP_KEY);
  if (savedAlertGroup) alertGroupSelect.value = savedAlertGroup;
  alertGroupSelect.addEventListener("change", () => localStorage.setItem(ALERT_GROUP_KEY, alertGroupSelect.value));

  function contactsForAlert() {
    const contacts = getContacts();
    const g = alertGroupSelect.value;
    return g === "all" ? contacts : contacts.filter((c) => c.group === g);
  }

  renderContacts();
  renderAlertGroupCounts();

  /* =========================================================
     SOS MESSAGE TEMPLATES
  ========================================================= */
  const SOS_MESSAGES = [
    "I need help!",
    "Follow me home safely.",
    "I'm sharing my live location.",
    "I'm in danger. Call me immediately.",
    "I need medical assistance.",
  ];
  const MSG_KEY = "raksha_selected_message";
  let selectedMsgIndex = Number(localStorage.getItem(MSG_KEY) || 0);
  document.querySelectorAll(".msg-chip").forEach((chip) => {
    if (Number(chip.dataset.msg) === selectedMsgIndex) chip.classList.add("active");
    chip.addEventListener("click", () => {
      document.querySelectorAll(".msg-chip").forEach((c) => c.classList.remove("active"));
      chip.classList.add("active");
      selectedMsgIndex = Number(chip.dataset.msg);
      localStorage.setItem(MSG_KEY, String(selectedMsgIndex));
    });
  });

  /* =========================================================
     QUICK DIAL + NEARBY PLACES
  ========================================================= */
  const DIAL_NUMBERS = [
    { label: "Emergency (all-in-one)", number: "112" },
    { label: "Police", number: "100" },
    { label: "Women's Helpline", number: "1091" },
    { label: "Women's Helpline (national)", number: "181" },
    { label: "Ambulance", number: "108" },
    { label: "Fire", number: "101" },
    { label: "Child Helpline", number: "1098" },
    { label: "Cyber Crime Helpline", number: "1930" },
  ];
  const dialGrid = document.getElementById("dialGrid");
  DIAL_NUMBERS.forEach((d) => {
    const a = document.createElement("a");
    a.href = "tel:" + d.number;
    a.className = "dial-btn";
    a.innerHTML = `<span>${d.label}</span><b>${d.number}</b>`;
    dialGrid.appendChild(a);
  });

  const NEARBY = [
    { label: "🚓 Police Station", q: "police station" },
    { label: "🏥 Hospital", q: "hospital" },
    { label: "💊 Pharmacy", q: "pharmacy" },
    { label: "⛽ Petrol Pump", q: "petrol pump" },
    { label: "🚖 Taxi Stand", q: "taxi stand" },
  ];
  const nearbyGrid = document.getElementById("nearbyGrid");
  NEARBY.forEach((n) => {
    const a = document.createElement("a");
    a.className = "dial-btn";
    a.innerHTML = `<span>${n.label}</span>`;
    a.addEventListener("click", (e) => {
      e.preventDefault();
      const coords = lastPosition ? `/@${lastPosition.coords.latitude},${lastPosition.coords.longitude},15z` : "";
      window.open(`https://www.google.com/maps/search/${encodeURIComponent(n.q)}${coords}`, "_blank");
    });
    nearbyGrid.appendChild(a);
  });

  /* =========================================================
     LOCATION + MINI STATUS (battery / network / gps)
  ========================================================= */
  const locChip = document.getElementById("locChip");
  const locText = document.getElementById("locText");
  const gpsChip = document.getElementById("gpsChip");
  const netChip = document.getElementById("netChip");
  const battChip = document.getElementById("battChip");
  let lastPosition = null;

  function updateLocationStatus(state, text) {
    locChip.classList.remove("ready", "denied");
    if (state) locChip.classList.add(state);
    locText.textContent = text;
    gpsChip.textContent = "🛰️ " + text;
  }

  if ("geolocation" in navigator) {
    navigator.geolocation.watchPosition(
      (pos) => { lastPosition = pos; updateLocationStatus("ready", "Location ready"); },
      () => updateLocationStatus("denied", "Location off"),
      { enableHighAccuracy: true, maximumAge: 15000, timeout: 10000 }
    );
  } else {
    updateLocationStatus("denied", "No GPS support");
  }

  function locationLink() {
    if (!lastPosition) return null;
    const { latitude, longitude } = lastPosition.coords;
    return `https://maps.google.com/?q=${latitude},${longitude}`;
  }

  function updateNetStatus() {
    netChip.textContent = "📶 " + (navigator.onLine ? "Online" : "Offline");
  }
  window.addEventListener("online", updateNetStatus);
  window.addEventListener("offline", updateNetStatus);
  updateNetStatus();

  if (navigator.getBattery) {
    navigator.getBattery().then((batt) => {
      const render = () => { battChip.textContent = "🔋 " + Math.round(batt.level * 100) + "%"; };
      render();
      batt.addEventListener("levelchange", render);
    });
  } else {
    battChip.textContent = "🔋 N/A";
  }

  /* =========================================================
     SIREN (Web Audio — several patterns, no audio files needed)
  ========================================================= */
  let audioCtx = null;
  let sirenInterval = null;
  let sirenOsc = null;
  let sirenGain = null;
  const SIREN_KEY = "raksha_siren_type";
  let sirenType = localStorage.getItem(SIREN_KEY) || "police";

  function ensureAudio() {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    return audioCtx;
  }

  function startSiren() {
    if (sirenInterval || sirenOsc) return;
    ensureAudio();
    sirenOsc = audioCtx.createOscillator();
    sirenGain = audioCtx.createGain();
    sirenGain.gain.value = 0.35;
    sirenOsc.connect(sirenGain).connect(audioCtx.destination);

    if (sirenType === "police") {
      sirenOsc.type = "sawtooth";
      let up = true;
      sirenOsc.start();
      sirenInterval = setInterval(() => {
        sirenOsc.frequency.setValueAtTime(up ? 1400 : 700, audioCtx.currentTime);
        up = !up;
      }, 300);
    } else if (sirenType === "ambulance") {
      sirenOsc.type = "sine";
      let up = true;
      sirenOsc.start();
      sirenInterval = setInterval(() => {
        sirenOsc.frequency.setValueAtTime(up ? 1000 : 500, audioCtx.currentTime);
        up = !up;
      }, 600);
    } else if (sirenType === "alarm") {
      sirenOsc.type = "square";
      sirenOsc.frequency.value = 1200;
      sirenOsc.start();
      sirenInterval = setInterval(() => {
        sirenGain.gain.value = sirenGain.gain.value > 0.1 ? 0 : 0.4;
      }, 150);
    } else if (sirenType === "whistle") {
      sirenOsc.type = "sine";
      sirenOsc.frequency.value = 2800;
      sirenOsc.start();
      sirenInterval = setInterval(() => {
        sirenGain.gain.value = sirenGain.gain.value > 0.1 ? 0 : 0.5;
      }, 220);
    } else if (sirenType === "horn") {
      sirenOsc.type = "sawtooth";
      sirenOsc.frequency.value = 300;
      sirenOsc.start();
      sirenInterval = setInterval(() => {
        sirenGain.gain.value = sirenGain.gain.value > 0.1 ? 0 : 0.5;
      }, 500);
    }
  }

  function stopSiren() {
    if (sirenInterval) clearInterval(sirenInterval);
    sirenInterval = null;
    if (sirenOsc) { try { sirenOsc.stop(); } catch (e) {} sirenOsc = null; }
  }

  document.querySelectorAll("#sirenChips .chip").forEach((chip) => {
    if (chip.dataset.siren === sirenType) chip.classList.add("active");
    chip.addEventListener("click", () => {
      document.querySelectorAll("#sirenChips .chip").forEach((c) => c.classList.remove("active"));
      chip.classList.add("active");
      sirenType = chip.dataset.siren;
      localStorage.setItem(SIREN_KEY, sirenType);
      if (sirenInterval || sirenOsc) { stopSiren(); startSiren(); }
    });
  });

  let sirenOn = false;
  document.getElementById("sirenBtn").addEventListener("click", () => {
    sirenOn = !sirenOn;
    if (sirenOn) startSiren(); else stopSiren();
  });

  /* =========================================================
     SOS BEACON (press & hold) + QUICK SOS (double-tap)
  ========================================================= */
  const sosBtn = document.getElementById("sosBtn");
  const beaconLabel = document.getElementById("beaconLabel");
  const progressCircle = document.querySelector("#progressRing circle");
  const CIRCUMFERENCE = 2 * Math.PI * 54;
  const HOLD_MS = 3000;
  let holdStart = null;
  let holdRAF = null;

  function setProgress(fraction) {
    progressCircle.style.strokeDashoffset = CIRCUMFERENCE * (1 - fraction);
  }

  function beginHold() {
    if (holdStart) return;
    holdStart = performance.now();
    sosBtn.classList.add("arming");
    if (navigator.vibrate) navigator.vibrate(30);
    tick();
  }
  function tick() {
    const elapsed = performance.now() - holdStart;
    setProgress(Math.min(elapsed / HOLD_MS, 1));
    if (elapsed >= HOLD_MS) { triggerSOS(); return; }
    holdRAF = requestAnimationFrame(tick);
  }
  function cancelHold() {
    if (holdRAF) cancelAnimationFrame(holdRAF);
    holdRAF = null; holdStart = null;
    sosBtn.classList.remove("arming");
    setProgress(0);
  }
  sosBtn.addEventListener("pointerdown", (e) => { e.preventDefault(); beginHold(); });
  sosBtn.addEventListener("pointerup", cancelHold);
  sosBtn.addEventListener("pointerleave", cancelHold);
  sosBtn.addEventListener("pointercancel", cancelHold);

  const sosSheet = document.getElementById("sosSheet");
  const sheetCount = document.getElementById("sheetCount");
  const sheetLocStatus = document.getElementById("sheetLocStatus");
  const sendSmsBtn = document.getElementById("sendSmsBtn");
  const sendEmailBtn = document.getElementById("sendEmailBtn");
  document.getElementById("closeSheetBtn").addEventListener("click", () => sosSheet.classList.add("hidden"));

  function logHistory(entry) {
    const list = JSON.parse(localStorage.getItem("raksha_history_v1") || "[]");
    list.unshift(entry);
    localStorage.setItem("raksha_history_v1", JSON.stringify(list.slice(0, 100)));
    renderHistory();
  }

  // Fires the same alert channels as a normal SOS, but with no siren, no vibration,
  // no visible sheet or beacon animation — used when the duress PIN is entered so
  // nothing reveals to someone standing over your shoulder that anything was sent.
  function triggerSilentSOS() {
    const contacts = contactsForAlert();
    if (contacts.length === 0) return;
    const now = new Date();
    const link = locationLink();
    const locMsg = link ? `My live location: ${link}` : "Location unavailable.";
    let messageBody = `I need help (silent alert). ${locMsg}`;
    const emails = contacts.map((c) => c.email).filter(Boolean);

    const finish = (trackLink) => {
      if (trackLink) messageBody += ` Live tracking: ${trackLink}`;
      logHistory({
        date: now.toLocaleDateString(), time: now.toLocaleTimeString(),
        location: link || "Unavailable",
        contactsAlerted: contacts.map((c) => c.name).join(", "),
        alertType: "Duress PIN entered (silent)",
        shareId: null,
      });
      if (emails.length && autoEmailEnabled()) sendAutoEmails(emails, "I need help", messageBody, trackLink);
      // Note: SMS is intentionally NOT sent here — a browser can only send SMS by opening
      // the Messages app on screen, which would immediately blow cover in a duress situation.
      maybeBroadcastResponderAlert(trackLink);
    };

    if (window.RakshaTracking && window.RakshaTracking.isConfigured()) {
      window.RakshaTracking.startTracking(30).then((id) => {
        finish(id ? window.RakshaTracking.getTrackLink(id) : null);
      });
    } else {
      finish(null);
    }
  }

  const shareTrackBtn = document.getElementById("shareTrackBtn");

  function triggerSOS() {
    cancelHold();
    sosBtn.classList.add("sent");
    beaconLabel.textContent = "SENT";
    if (navigator.vibrate) navigator.vibrate([200, 100, 200, 100, 200]);
    startSiren(); sirenOn = true;

    const contacts = contactsForAlert();
    const now = new Date();

    if (contacts.length === 0) {
      showToast("No contacts in the selected group — add one, or switch to 'All contacts' on Home.");
    } else {
      const link = locationLink();
      const locMsg = link ? `My live location: ${link}` : "Location unavailable — please call me.";
      let messageBody = `${SOS_MESSAGES[selectedMsgIndex]} ${locMsg}`;
      const phones = contacts.map((c) => c.phone).filter(Boolean);
      const emails = contacts.map((c) => c.email).filter(Boolean);

      sheetCount.textContent = String(contacts.length);
      sheetLocStatus.textContent = link ? "Location attached." : "Location not available yet — message will say so.";
      sendSmsBtn.style.display = phones.length ? "" : "none";
      sendEmailBtn.style.display = (emails.length && !autoEmailEnabled()) ? "" : "none";
      sendSmsBtn.onclick = () => { window.location.href = `sms:${phones.join(",")}?body=${encodeURIComponent(messageBody)}`; };
      sendEmailBtn.onclick = () => { window.location.href = `mailto:${emails.join(",")}?subject=${encodeURIComponent("I need help")}&body=${encodeURIComponent(messageBody)}`; };
      sosSheet.classList.remove("hidden");

      // Offline-first: email/live-tracking need internet, but SMS only needs cell signal.
      // If we're offline, push SMS to the front and open it automatically so the person
      // isn't stuck staring at a sheet whose email option can't possibly work right now.
      if (!navigator.onLine && phones.length) {
        sendSmsBtn.classList.add("primary");
        sheetLocStatus.textContent += " You're offline — opening text messages, since that doesn't need internet.";
        setTimeout(() => { window.location.href = `sms:${phones.join(",")}?body=${encodeURIComponent(messageBody)}`; }, 400);
      }

      let shareId = null;
      let trackLink = null;
      const finishLogging = () => {
        logHistory({
          date: now.toLocaleDateString(), time: now.toLocaleTimeString(),
          location: link || "Unavailable",
          contactsAlerted: contacts.map((c) => c.name).join(", "),
          alertType: SOS_MESSAGES[selectedMsgIndex],
          shareId,
        });
        if (emails.length && autoEmailEnabled()) {
          sendAutoEmails(emails, "I need help", messageBody, trackLink);
          showToast("Alert emailed automatically to " + emails.length + " contact(s).");
        }
        maybeBroadcastResponderAlert(trackLink);
      };

      if (window.RakshaTracking && window.RakshaTracking.isConfigured()) {
        shareTrackBtn.style.display = "";
        window.RakshaTracking.startTracking(30).then((id) => {
          shareId = id;
          trackLink = window.RakshaTracking.getTrackLink(id);
          messageBody += ` Live tracking: ${trackLink}`;
          shareTrackBtn.onclick = async () => {
            if (navigator.share) { try { await navigator.share({ title: "My live location", url: trackLink }); } catch (e) {} }
            else { window.location.href = `sms:?body=${encodeURIComponent("Track my live location: " + trackLink)}`; }
          };
          finishLogging();
        });
      } else {
        shareTrackBtn.style.display = "none";
        finishLogging();
      }
    }
    setTimeout(() => { sosBtn.classList.remove("sent"); beaconLabel.textContent = "SOS"; setProgress(0); }, 4000);
  }

  // Quick SOS: tap once to arm, tap again within 3s to actually send (basic misfire guard).
  const quickSosBtn = document.getElementById("quickSosBtn");
  let quickArmed = false; let quickArmTimer = null;
  quickSosBtn.addEventListener("click", () => {
    if (!quickArmed) {
      quickArmed = true;
      quickSosBtn.querySelector("span:last-child").textContent = "Tap again to send";
      quickSosBtn.classList.add("armed");
      quickArmTimer = setTimeout(() => {
        quickArmed = false;
        quickSosBtn.querySelector("span:last-child").textContent = "Quick SOS";
        quickSosBtn.classList.remove("armed");
      }, 3000);
    } else {
      clearTimeout(quickArmTimer);
      quickArmed = false;
      quickSosBtn.querySelector("span:last-child").textContent = "Quick SOS";
      quickSosBtn.classList.remove("armed");
      triggerSOS();
    }
  });

  /* =========================================================
     SAFETY TIMER
  ========================================================= */
  let timerInterval = null; let timerEnd = null;
  const timerDisplay = document.getElementById("timerDisplay");
  const imSafeBtn = document.getElementById("imSafeBtn");
  const timerLabelInput = document.getElementById("timerLabelInput");
  let activeTimerLabel = "";

  document.getElementById("timerButtons").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-min]");
    if (!btn) return;
    activeTimerLabel = timerLabelInput ? timerLabelInput.value.trim() : "";
    startSafetyTimer(Number(btn.dataset.min) * 60 * 1000);
  });

  function startSafetyTimer(ms) {
    clearInterval(timerInterval);
    timerEnd = Date.now() + ms;
    imSafeBtn.style.display = "";
    tickTimer();
    timerInterval = setInterval(tickTimer, 1000);
  }
  function tickTimer() {
    const remaining = timerEnd - Date.now();
    if (remaining <= 0) {
      clearInterval(timerInterval);
      timerDisplay.textContent = "Expired";
      imSafeBtn.style.display = "none";
      showToast("Safety timer expired — sending SOS.");
      const originalMessages = SOS_MESSAGES.slice();
      if (activeTimerLabel) {
        SOS_MESSAGES.push(`Check-in missed (${activeTimerLabel}). I need help!`);
        selectedMsgIndex = SOS_MESSAGES.length - 1;
      }
      triggerSOS();
      // Restore the normal message list/selection so future manual SOS use the user's chosen template.
      setTimeout(() => { SOS_MESSAGES.length = 0; SOS_MESSAGES.push(...originalMessages); selectedMsgIndex = Number(localStorage.getItem(MSG_KEY) || 0); }, 0);
      return;
    }
    const m = Math.floor(remaining / 60000);
    const s = Math.floor((remaining % 60000) / 1000);
    timerDisplay.textContent = `${m}:${String(s).padStart(2, "0")}`;
  }
  imSafeBtn.addEventListener("click", () => {
    clearInterval(timerInterval);
    timerDisplay.textContent = "Off";
    imSafeBtn.style.display = "none";
    activeTimerLabel = "";
    if (timerLabelInput) timerLabelInput.value = "";
    showToast("Glad you're safe. Timer cancelled.");
  });

  /* =========================================================
     SHARE LOCATION
  ========================================================= */
  document.getElementById("shareLocBtn").addEventListener("click", async () => {
    const link = locationLink();
    if (!link) { showToast("Still finding your location — try again in a moment."); return; }
    if (navigator.share) {
      try { await navigator.share({ title: "My live location", text: "Here's where I am right now:", url: link }); } catch (e) {}
    } else {
      window.location.href = `sms:?body=${encodeURIComponent("Here's my live location: " + link)}`;
    }
  });

  /* =========================================================
     NEARBY RESPONDER ALERTS (experimental, opt-in on both sides)

     No registry of "who is a responder" exists anywhere — see tracking.js for the full
     rationale. This block just wires the two independent toggles: broadcasting your own
     SOS with a coarse location, and polling for others' while this tab is open.
  ========================================================= */
  const BROADCAST_RESPONDER_KEY = "raksha_broadcast_responder";
  const LISTEN_RESPONDER_KEY = "raksha_listen_responder";
  const RESPONDER_RADIUS_KEY = "raksha_responder_radius_km";

  const broadcastResponderToggle = document.getElementById("broadcastResponderToggle");
  const listenResponderToggle = document.getElementById("listenResponderToggle");
  const broadcastResponderNote = document.getElementById("broadcastResponderNote");
  const listenResponderNote = document.getElementById("listenResponderNote");
  const responderRadiusChips = document.getElementById("responderRadiusChips");
  const nearbyAlertBanner = document.getElementById("nearbyAlertBanner");
  const nearbyAlertText = document.getElementById("nearbyAlertText");

  const responderTrackingConfigured = () => !!(window.RakshaTracking && window.RakshaTracking.isConfigured());
  const broadcastResponderOn = () => responderTrackingConfigured() && localStorage.getItem(BROADCAST_RESPONDER_KEY) === "1";
  const listenResponderOn = () => responderTrackingConfigured() && localStorage.getItem(LISTEN_RESPONDER_KEY) === "1";
  const responderRadiusKm = () => Number(localStorage.getItem(RESPONDER_RADIUS_KEY) || 3);

  function refreshResponderNotes() {
    if (!responderTrackingConfigured()) {
      broadcastResponderNote.textContent = "Needs live tracking set up first (see README) — currently unavailable.";
      listenResponderNote.textContent = "Needs live tracking set up first (see README) — currently unavailable.";
      broadcastResponderToggle.disabled = true;
      listenResponderToggle.disabled = true;
      return;
    }
    broadcastResponderToggle.checked = broadcastResponderOn();
    broadcastResponderNote.textContent = broadcastResponderOn()
      ? "On — SOS will also notify opted-in nearby responders with a rough (~1km) area."
      : "Off.";
    listenResponderToggle.checked = listenResponderOn();
    listenResponderNote.textContent = (listenResponderOn() ? "On. " : "Off. ")
      + "Only works while this app's tab is open and in the foreground — there's no push infrastructure here, so it can't reach you with the phone asleep or the tab closed.";
    responderRadiusChips.querySelectorAll(".chip").forEach((c) => {
      c.classList.toggle("active", Number(c.dataset.radius) === responderRadiusKm());
    });
  }
  refreshResponderNotes();

  broadcastResponderToggle.addEventListener("change", () => {
    localStorage.setItem(BROADCAST_RESPONDER_KEY, broadcastResponderToggle.checked ? "1" : "0");
    refreshResponderNotes();
  });
  listenResponderToggle.addEventListener("change", () => {
    localStorage.setItem(LISTEN_RESPONDER_KEY, listenResponderToggle.checked ? "1" : "0");
    if (listenResponderToggle.checked && "Notification" in window && Notification.permission === "default") {
      Notification.requestPermission();
    }
    refreshResponderNotes();
    startResponderPolling();
  });
  responderRadiusChips.addEventListener("click", (e) => {
    const chip = e.target.closest(".chip");
    if (!chip) return;
    localStorage.setItem(RESPONDER_RADIUS_KEY, chip.dataset.radius);
    refreshResponderNotes();
  });

  // Called from triggerSOS/triggerSilentSOS once a trackLink (or null) is known.
  function maybeBroadcastResponderAlert(trackLink) {
    if (!broadcastResponderOn() || !lastPosition) return;
    window.RakshaTracking.broadcastResponderAlert({
      lat: lastPosition.coords.latitude,
      lng: lastPosition.coords.longitude,
      trackLink,
    }).catch(() => {});
  }

  const seenResponderAlertIds = new Set();
  let responderPollInterval = null;

  function startResponderPolling() {
    clearInterval(responderPollInterval);
    responderPollInterval = null;
    if (!listenResponderOn()) return;
    responderPollInterval = setInterval(pollResponderAlertsOnce, 60000);
    pollResponderAlertsOnce(); // also check right away instead of waiting a full minute
  }

  async function pollResponderAlertsOnce() {
    if (!listenResponderOn() || document.visibilityState !== "visible" || !lastPosition) return;
    let alerts = [];
    try {
      alerts = await window.RakshaTracking.pollNearbyResponderAlerts(
        lastPosition.coords.latitude, lastPosition.coords.longitude, responderRadiusKm()
      );
    } catch { return; }
    const fresh = alerts.filter((a) => !seenResponderAlertIds.has(a.id));
    if (!fresh.length) return;
    fresh.forEach((a) => seenResponderAlertIds.add(a.id));
    const closest = fresh.reduce((a, b) => (a.distanceKm < b.distanceKm ? a : b));
    const distText = closest.distanceKm < 1 ? "under 1 km" : `~${Math.round(closest.distanceKm)} km`;
    const msg = `Someone nearby may need help (${distText} away). Not verified — use your judgement.`;
    nearbyAlertText.textContent = msg;
    nearbyAlertBanner.classList.remove("hidden");
    if ("Notification" in window && Notification.permission === "granted") {
      try { new Notification("Raksha — nearby SOS alert", { body: msg }); } catch {}
    }
  }
  document.getElementById("nearbyAlertDismissBtn").addEventListener("click", () => nearbyAlertBanner.classList.add("hidden"));
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") pollResponderAlertsOnce(); });
  startResponderPolling();

  /* =========================================================
     FAKE CALLERS + FAKE CALL OVERLAY
  ========================================================= */
  const CALLERS_KEY = "raksha_fake_callers_v1";
  const DEFAULT_CALLERS = ["Mom", "Dad", "Brother", "Sister", "Friend", "Police", "Office"];
  function getCallers() {
    const raw = localStorage.getItem(CALLERS_KEY);
    if (raw) return JSON.parse(raw);
    saveCallers(DEFAULT_CALLERS);
    return DEFAULT_CALLERS;
  }
  const saveCallers = (list) => localStorage.setItem(CALLERS_KEY, JSON.stringify(list));

  const overlay = document.getElementById("fakeCallOverlay");
  const fakeCallerName = document.getElementById("fakeCallerName");
  const fakeCallAvatar = document.getElementById("fakeCallAvatar");
  let ringInterval = null, ringTimeout = null;

  function playRing() {
    ensureAudio();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    gain.gain.value = 0.25;
    osc.type = "sine"; osc.frequency.value = 900;
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(); osc.stop(audioCtx.currentTime + 0.4);
  }

  function startFakeCall(name) {
    fakeCallerName.textContent = name;
    fakeCallAvatar.textContent = name.charAt(0).toUpperCase();
    overlay.classList.remove("hidden");
    if (navigator.vibrate) navigator.vibrate([500, 300, 500, 300, 500]);
    playRing();
    ringInterval = setInterval(playRing, 1600);
    ringTimeout = setTimeout(endFakeCall, 30000);
  }
  function endFakeCall() {
    overlay.classList.add("hidden");
    clearInterval(ringInterval); clearTimeout(ringTimeout);
  }
  document.getElementById("acceptCall").addEventListener("click", endFakeCall);
  document.getElementById("declineCall").addEventListener("click", endFakeCall);

  const callerPickerSheet = document.getElementById("callerPickerSheet");
  const callerPickerGrid = document.getElementById("callerPickerGrid");
  function renderCallerPicker() {
    callerPickerGrid.innerHTML = "";
    getCallers().forEach((name) => {
      const b = document.createElement("button");
      b.className = "dial-btn"; b.innerHTML = `<span>${escapeHtml(name)}</span>`;
      b.addEventListener("click", () => { callerPickerSheet.classList.add("hidden"); startFakeCall(name); });
      callerPickerGrid.appendChild(b);
    });
  }
  document.getElementById("fakeCallBtn").addEventListener("click", () => {
    renderCallerPicker();
    callerPickerSheet.classList.remove("hidden");
  });
  document.getElementById("closeCallerPicker").addEventListener("click", () => callerPickerSheet.classList.add("hidden"));

  // Settings: manage caller list
  function renderCallerSettingsList() {
    const list = document.getElementById("callerList");
    list.innerHTML = "";
    getCallers().forEach((name, i) => {
      const b = document.createElement("div");
      b.className = "dial-btn";
      b.innerHTML = `<span>${escapeHtml(name)}</span>`;
      if (!DEFAULT_CALLERS.includes(name)) {
        const rm = document.createElement("button");
        rm.textContent = "✕"; rm.className = "remove"; rm.style.marginLeft = "8px";
        rm.addEventListener("click", () => {
          const callers = getCallers(); callers.splice(i, 1); saveCallers(callers); renderCallerSettingsList();
        });
        b.appendChild(rm);
      }
      list.appendChild(b);
    });
  }
  renderCallerSettingsList();
  document.getElementById("callerForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = document.getElementById("newCallerName");
    const name = input.value.trim();
    if (!name) return;
    const list = getCallers(); list.push(name); saveCallers(list);
    input.value = ""; renderCallerSettingsList();
    showToast("Caller added.");
  });

  /* =========================================================
     FAKE WHATSAPP / SMS / MEETING SCREENS (random variant each time)
  ========================================================= */
  const WA_SCRIPTS = [
    { name: "Mom", messages: ["Hey, where are you? We're waiting 😊", "Should be there in 5 mins, on my way!", "Ok hurry, everyone's here"] },
    { name: "Riya", messages: ["Did you leave yet?", "Just left, traffic is bad though", "No problem, drive safe"] },
    { name: "Dad", messages: ["Your mom's asking when you'll be home", "Tell her 15 mins max", "Ok I told her, hurry up"] },
    { name: "Ananya", messages: ["Are you close?", "Almost there, 2 mins", "Great, I'll come down to meet you"] },
    { name: "Arjun", messages: ["Call me when you're free", "In a bit, almost done here", "Ok no rush, just checking in"] },
  ];
  const SMS_SCRIPTS = [
    { from: "Unknown", body: "Hey, are you almost here? Waiting outside." },
    { from: "Cab Driver", body: "I've arrived at the pickup point, sir/ma'am." },
    { from: "Front Desk", body: "Your package is ready for pickup at the desk." },
    { from: "Amit", body: "Where are you? We're all waiting at the entrance." },
    { from: "Bank Alert", body: "OTP request received. If this wasn't you, call us back immediately." },
  ];
  const MEETING_SCRIPTS = [
    { title: "Urgent: Client call starting now", sub: "Conference Room B · now" },
    { title: "Reminder: Team standup in 2 minutes", sub: "Main Office · now" },
    { title: "Manager is calling you in", sub: "Cabin 3 · now" },
    { title: "Interview panel is ready for you", sub: "HR Room · now" },
  ];

  const waOverlay = document.getElementById("fakeWhatsappOverlay");
  const waBody = document.getElementById("waBody");
  const waContactName = document.getElementById("waContactName");
  const waAvatar = document.getElementById("waAvatar");
  document.getElementById("fakeWhatsappBtn").addEventListener("click", () => {
    const script = WA_SCRIPTS[Math.floor(Math.random() * WA_SCRIPTS.length)];
    waContactName.textContent = script.name;
    waAvatar.textContent = script.name.charAt(0).toUpperCase();
    waBody.innerHTML = script.messages.map((line) => `<div class="wa-bubble">${escapeHtml(line)}</div>`).join("");
    waOverlay.classList.remove("hidden");
    if (navigator.vibrate) navigator.vibrate(200);
  });
  document.getElementById("waCloseBtn").addEventListener("click", () => waOverlay.classList.add("hidden"));

  const smsOverlay = document.getElementById("fakeSmsOverlay");
  const smsFromEl = document.querySelector(".sms-from");
  const smsBodyEl = document.querySelector(".sms-body");
  document.getElementById("fakeSmsBtn").addEventListener("click", () => {
    const s = SMS_SCRIPTS[Math.floor(Math.random() * SMS_SCRIPTS.length)];
    smsFromEl.textContent = s.from;
    smsBodyEl.textContent = s.body;
    smsOverlay.classList.remove("hidden");
    if (navigator.vibrate) navigator.vibrate(200);
  });
  document.getElementById("smsCloseBtn").addEventListener("click", () => smsOverlay.classList.add("hidden"));

  const meetingOverlay = document.getElementById("fakeMeetingOverlay");
  const meetingTitleEl = document.querySelector(".meeting-card b");
  const meetingSubEl = document.querySelector(".meeting-card .caller-sub");
  document.getElementById("fakeMeetingBtn").addEventListener("click", () => {
    const m = MEETING_SCRIPTS[Math.floor(Math.random() * MEETING_SCRIPTS.length)];
    meetingTitleEl.textContent = m.title;
    meetingSubEl.textContent = m.sub;
    meetingOverlay.classList.remove("hidden");
    if (navigator.vibrate) navigator.vibrate(200);
  });
  document.getElementById("meetingCloseBtn").addEventListener("click", () => meetingOverlay.classList.add("hidden"));

  /* =========================================================
     FLASHLIGHT (best-effort — depends on browser/device torch support)
  ========================================================= */
  const flashlightSheet = document.getElementById("flashlightSheet");
  const torchStatus = document.getElementById("torchStatus");
  let torchTrack = null, torchBlinkInterval = null;

  async function getTorchTrack() {
    if (torchTrack) return torchTrack;
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
    const track = stream.getVideoTracks()[0];
    const caps = track.getCapabilities ? track.getCapabilities() : {};
    if (!caps.torch) { track.stop(); throw new Error("no-torch"); }
    torchTrack = track;
    return track;
  }
  async function setTorch(on) {
    const track = await getTorchTrack();
    await track.applyConstraints({ advanced: [{ torch: on }] });
  }
  function stopBlink() { if (torchBlinkInterval) clearInterval(torchBlinkInterval); torchBlinkInterval = null; }

  document.getElementById("flashlightBtn").addEventListener("click", async () => {
    flashlightSheet.classList.remove("hidden");
    torchStatus.textContent = "Requesting camera torch access…";
    try {
      await getTorchTrack();
      torchStatus.textContent = "Torch ready.";
    } catch (e) {
      torchStatus.textContent = "Torch isn't supported on this browser/device — flashlight control needs a native app.";
    }
  });
  document.getElementById("closeFlashSheet").addEventListener("click", () => {
    stopBlink();
    if (torchTrack) setTorch(false).catch(() => {});
    flashlightSheet.classList.add("hidden");
  });
  flashlightSheet.querySelectorAll("[data-flash]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      stopBlink();
      const mode = btn.dataset.flash;
      try {
        if (mode === "off") { await setTorch(false); return; }
        if (mode === "slow") {
          let on = false;
          torchBlinkInterval = setInterval(() => { on = !on; setTorch(on).catch(() => {}); }, 700);
        } else if (mode === "fast") {
          let on = false;
          torchBlinkInterval = setInterval(() => { on = !on; setTorch(on).catch(() => {}); }, 200);
        } else if (mode === "morse") {
          // S O S in morse: ...  ---  ...
          const pattern = [150,150,150,150,150,450, 450,150,450,150,450,450, 150,150,150,150,150,1200];
          let i = 0; let on = true;
          async function step() {
            await setTorch(on).catch(() => {});
            torchBlinkInterval = setTimeout(() => { on = !on; i = (i + 1) % pattern.length; step(); }, pattern[i]);
          }
          step();
        }
      } catch (e) {
        torchStatus.textContent = "Torch isn't supported on this browser/device.";
      }
    });
  });

  /* =========================================================
     RECORDER (audio / video, saved as a local downloadable file)
  ========================================================= */
  const recordSheet = document.getElementById("recordSheet");
  const recordTitle = document.getElementById("recordTitle");
  const recordStatus = document.getElementById("recordStatus");
  const recordToggleBtn = document.getElementById("recordToggleBtn");
  const recordDownloadLink = document.getElementById("recordDownloadLink");
  const REC_MODE_KEY = "raksha_record_mode";
  let recMode = localStorage.getItem(REC_MODE_KEY) || "audio";
  let mediaRecorder = null, recordedChunks = [], recStream = null;

  document.querySelectorAll("#recModeChips .chip").forEach((chip) => {
    if (chip.dataset.recmode === recMode) chip.classList.add("active");
    chip.addEventListener("click", () => {
      document.querySelectorAll("#recModeChips .chip").forEach((c) => c.classList.remove("active"));
      chip.classList.add("active");
      recMode = chip.dataset.recmode;
      localStorage.setItem(REC_MODE_KEY, recMode);
    });
  });

  document.getElementById("recordBtn").addEventListener("click", () => {
    recordTitle.textContent = "Recording — " + (recMode === "video" ? "video + audio" : "audio only");
    recordStatus.textContent = "Not started";
    recordDownloadLink.style.display = "none";
    recordToggleBtn.textContent = "Start recording";
    recordSheet.classList.remove("hidden");
  });
  document.getElementById("closeRecordSheet").addEventListener("click", () => {
    if (mediaRecorder && mediaRecorder.state === "recording") mediaRecorder.stop();
    if (recStream) recStream.getTracks().forEach((t) => t.stop());
    recordSheet.classList.add("hidden");
  });

  recordToggleBtn.addEventListener("click", async () => {
    if (mediaRecorder && mediaRecorder.state === "recording") {
      mediaRecorder.stop();
      recordToggleBtn.textContent = "Start recording";
      recordStatus.textContent = "Saving…";
      return;
    }
    try {
      const constraints = recMode === "video" ? { video: true, audio: true } : { audio: true };
      recStream = await navigator.mediaDevices.getUserMedia(constraints);
      recordedChunks = [];
      mediaRecorder = new MediaRecorder(recStream);
      mediaRecorder.ondataavailable = (e) => { if (e.data.size > 0) recordedChunks.push(e.data); };
      mediaRecorder.onstop = () => {
        const blob = new Blob(recordedChunks, { type: recMode === "video" ? "video/webm" : "audio/webm" });
        const url = URL.createObjectURL(blob);
        recordDownloadLink.href = url;
        recordDownloadLink.download = `raksha-recording-${Date.now()}.webm`;
        recordDownloadLink.style.display = "";
        recordStatus.textContent = "Saved — tap to download.";
        recStream.getTracks().forEach((t) => t.stop());
      };
      mediaRecorder.start();
      recordStatus.textContent = "Recording…";
      recordToggleBtn.textContent = "Stop recording";
    } catch (e) {
      recordStatus.textContent = "Couldn't access camera/microphone — check permissions.";
    }
  });

  /* =========================================================
     VOICE TRIGGER
  ========================================================= */
  const voiceToggle = document.getElementById("voiceToggle");
  const customVoiceWordInput = document.getElementById("customVoiceWordInput");
  let recognition = null;
  const CUSTOM_VOICE_KEY = "raksha_custom_voice_word";
  const DEFAULT_TRIGGER_WORDS = ["help me", "sos", "save me", "emergency"];
  function getTriggerWords() {
    const custom = (localStorage.getItem(CUSTOM_VOICE_KEY) || "").trim().toLowerCase();
    return custom ? DEFAULT_TRIGGER_WORDS.concat([custom]) : DEFAULT_TRIGGER_WORDS;
  }
  if (customVoiceWordInput) {
    customVoiceWordInput.value = localStorage.getItem(CUSTOM_VOICE_KEY) || "";
    customVoiceWordInput.addEventListener("change", () => {
      localStorage.setItem(CUSTOM_VOICE_KEY, customVoiceWordInput.value.trim());
      showToast("Custom voice trigger word saved.");
    });
  }

  voiceToggle.addEventListener("change", () => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      showToast("Voice recognition isn't supported in this browser.");
      voiceToggle.checked = false;
      return;
    }
    if (voiceToggle.checked) {
      recognition = new SpeechRecognition();
      recognition.continuous = true;
      recognition.interimResults = false;
      recognition.lang = "en-US";
      recognition.onresult = (e) => {
        const said = e.results[e.results.length - 1][0].transcript.toLowerCase();
        if (getTriggerWords().some((w) => w && said.includes(w))) triggerSOS();
      };
      recognition.onerror = () => {};
      recognition.onend = () => { if (voiceToggle.checked) { try { recognition.start(); } catch (e) {} } };
      try { recognition.start(); showToast("Voice trigger listening."); } catch (e) {}
    } else if (recognition) {
      recognition.onend = null;
      recognition.stop();
    }
  });

  /* =========================================================
     SHAKE TO TRIGGER
  ========================================================= */
  const shakeToggle = document.getElementById("shakeToggle");
  const shakeSensitivityInput = document.getElementById("shakeSensitivityInput");
  const SHAKE_SENSITIVITY_KEY = "raksha_shake_sensitivity";
  let lastShakeTime = 0, shakeHits = 0;
  // Lower threshold = triggers on a gentler shake. Slider range 10 (sensitive) – 30 (firm shake needed).
  function getShakeThreshold() { return Number(localStorage.getItem(SHAKE_SENSITIVITY_KEY) || 18); }
  if (shakeSensitivityInput) {
    shakeSensitivityInput.value = String(getShakeThreshold());
    shakeSensitivityInput.addEventListener("input", () => {
      localStorage.setItem(SHAKE_SENSITIVITY_KEY, shakeSensitivityInput.value);
    });
  }
  function handleMotion(e) {
    const a = e.accelerationIncludingGravity;
    if (!a) return;
    const total = Math.abs(a.x) + Math.abs(a.y) + Math.abs(a.z);
    const now = Date.now();
    if (total > getShakeThreshold()) {
      shakeHits = now - lastShakeTime < 1200 ? shakeHits + 1 : 1;
      lastShakeTime = now;
      if (shakeHits >= 3) { shakeHits = 0; triggerSOS(); }
    }
  }
  shakeToggle.addEventListener("change", async () => {
    if (shakeToggle.checked) {
      if (typeof DeviceMotionEvent !== "undefined" && typeof DeviceMotionEvent.requestPermission === "function") {
        try {
          const res = await DeviceMotionEvent.requestPermission();
          if (res !== "granted") { shakeToggle.checked = false; return; }
        } catch (e) { shakeToggle.checked = false; return; }
      }
      window.addEventListener("devicemotion", handleMotion);
      showToast("Shake detection on. Shake firmly 3 times to trigger SOS.");
    } else {
      window.removeEventListener("devicemotion", handleMotion);
    }
  });

  /* =========================================================
     PROFILE
  ========================================================= */
  const PROFILE_KEY = "raksha_profile_v1";
  const profileForm = document.getElementById("profileForm");
  const profilePhotoInput = document.getElementById("profilePhotoInput");
  const profilePhotoPreview = document.getElementById("profilePhotoPreview");

  // Reads Profile, transparently decrypting if it's stored encrypted (needs currentDataKey set).
  async function readProfile() {
    const raw = JSON.parse(localStorage.getItem(PROFILE_KEY) || "{}");
    if (!raw.enc) return raw;
    if (!currentDataKey) return {}; // locked screens shouldn't reach here, but fail safe
    try { return await RakshaCrypto.decryptJSON(currentDataKey, raw); } catch { return {}; }
  }
  async function writeProfile(p) {
    if (currentDataKey) localStorage.setItem(PROFILE_KEY, JSON.stringify(await RakshaCrypto.encryptJSON(currentDataKey, p)));
    else localStorage.setItem(PROFILE_KEY, JSON.stringify(p));
  }

  async function loadProfile() {
    const p = await readProfile();
    document.getElementById("profileName").value = p.name || "";
    document.getElementById("profileAge").value = p.age || "";
    document.getElementById("profileBlood").value = p.blood || "";
    document.getElementById("profileEmergencyContact").value = p.emergencyContact || "";
    document.getElementById("profileAddress").value = p.address || "";
    if (p.photo) profilePhotoPreview.src = p.photo;
  }
  // Only auto-loads here if a PIN isn't set (unencrypted); the PIN-gated path in the
  // menu-card handler calls loadProfile() itself once the data key is unwrapped.
  if (!isPinLocked()) loadProfile();

  profilePhotoInput.addEventListener("change", () => {
    const file = profilePhotoInput.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      profilePhotoPreview.src = reader.result;
      const p = await readProfile();
      p.photo = reader.result;
      await writeProfile(p);
    };
    reader.readAsDataURL(file);
  });

  profileForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const existing = await readProfile();
    const p = {
      photo: existing.photo || "",
      name: document.getElementById("profileName").value.trim(),
      age: document.getElementById("profileAge").value.trim(),
      blood: document.getElementById("profileBlood").value.trim(),
      emergencyContact: document.getElementById("profileEmergencyContact").value.trim(),
      address: document.getElementById("profileAddress").value.trim(),
    };
    await writeProfile(p);
    showToast("Profile saved.");
  });

  /* =========================================================
     MEDICAL INFO
  ========================================================= */
  const MEDICAL_KEY = "raksha_medical_v1";
  const medicalForm = document.getElementById("medicalForm");

  async function readMedical() {
    const raw = JSON.parse(localStorage.getItem(MEDICAL_KEY) || "{}");
    if (!raw.enc) return raw;
    if (!currentDataKey) return {};
    try { return await RakshaCrypto.decryptJSON(currentDataKey, raw); } catch { return {}; }
  }
  async function writeMedical(m) {
    if (currentDataKey) localStorage.setItem(MEDICAL_KEY, JSON.stringify(await RakshaCrypto.encryptJSON(currentDataKey, m)));
    else localStorage.setItem(MEDICAL_KEY, JSON.stringify(m));
  }

  async function loadMedical() {
    const m = await readMedical();
    document.getElementById("medBlood").value = m.blood || "";
    document.getElementById("medAllergies").value = m.allergies || "";
    document.getElementById("medConditions").value = m.conditions || "";
    document.getElementById("medMedications").value = m.medications || "";
    document.getElementById("medEmergencyContact").value = m.emergencyContact || "";
  }
  // Only auto-loads here if a PIN isn't set; the PIN-gated path loads it after unlocking.
  if (!isPinLocked()) loadMedical();

  medicalForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const m = {
      blood: document.getElementById("medBlood").value.trim(),
      allergies: document.getElementById("medAllergies").value.trim(),
      conditions: document.getElementById("medConditions").value.trim(),
      medications: document.getElementById("medMedications").value.trim(),
      emergencyContact: document.getElementById("medEmergencyContact").value.trim(),
    };
    await writeMedical(m);
    showToast("Medical info saved.");
  });

  /* =========================================================
     SAFE PLACES
  ========================================================= */
  const PLACES_KEY = "raksha_safe_places_v1";
  const placesList = document.getElementById("placesList");
  const getPlaces = () => JSON.parse(localStorage.getItem(PLACES_KEY) || "[]");
  const savePlaces = (list) => localStorage.setItem(PLACES_KEY, JSON.stringify(list));

  function renderPlaces() {
    const places = getPlaces();
    placesList.innerHTML = "";
    if (places.length === 0) {
      placesList.innerHTML = `<li class="empty-state">No saved places yet.</li>`;
      return;
    }
    places.forEach((p, i) => {
      const li = document.createElement("li");
      li.className = "contact-item";
      li.innerHTML = `
        <div class="who"><b>${escapeHtml(p.label)}</b><span>Tap to navigate</span></div>
        <button class="remove" data-i="${i}">✕</button>`;
      li.querySelector(".who").addEventListener("click", () => {
        window.open(`https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}`, "_blank");
      });
      placesList.appendChild(li);
    });
    placesList.querySelectorAll(".remove").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const list = getPlaces(); list.splice(Number(btn.dataset.i), 1); savePlaces(list); renderPlaces();
      });
    });
  }
  renderPlaces();

  document.getElementById("placeForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const label = document.getElementById("placeLabel").value.trim();
    if (!label) return;
    if (!lastPosition) { showToast("Still finding your location — try again shortly."); return; }
    const list = getPlaces();
    list.push({ label, lat: lastPosition.coords.latitude, lng: lastPosition.coords.longitude });
    savePlaces(list);
    document.getElementById("placeForm").reset();
    renderPlaces();
    showToast("Place saved.");
    renderRouteDestOptions();
  });

  /* =========================================================
     ROUTE WATCH (auto-alert if you drift far off the direct path
     to a chosen destination — no timer needed, no button press)
  ========================================================= */
  const routeDestSelect = document.getElementById("routeDestSelect");
  const routeStatus = document.getElementById("routeStatus");
  const startRouteBtn = document.getElementById("startRouteBtn");
  const stopRouteBtn = document.getElementById("stopRouteBtn");
  const routeDriftWarning = document.getElementById("routeDriftWarning");
  const routeCountdownEl = document.getElementById("routeCountdown");
  const onTrackBtn = document.getElementById("onTrackBtn");

  const DEVIATION_METERS = 400; // how far off the straight-line path counts as "drifted"
  const DRIFT_GRACE_MS = 60000; // time to cancel before auto-SOS fires

  let routeActive = false;
  let routeStart = null, routeDest = null;
  let routeCheckInterval = null;
  let driftTimeout = null, driftCountdownInterval = null;

  function renderRouteDestOptions() {
    const places = getPlaces();
    routeDestSelect.innerHTML = "";
    if (places.length === 0) {
      routeDestSelect.innerHTML = `<option value="">Save a place first (Safe Places)</option>`;
      startRouteBtn.disabled = true;
      return;
    }
    startRouteBtn.disabled = false;
    places.forEach((p, i) => {
      const o = document.createElement("option");
      o.value = i; o.textContent = p.label;
      routeDestSelect.appendChild(o);
    });
  }
  renderRouteDestOptions();

  // Flat-earth approximation, accurate enough for city-scale walking distances.
  function toXY(lat, lng, originLat) {
    const R = 6371000;
    return {
      x: (lng * Math.PI / 180) * R * Math.cos(originLat * Math.PI / 180),
      y: (lat * Math.PI / 180) * R,
    };
  }
  function distToSegment(p, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    if (lenSq === 0) return Math.hypot(p.x - a.x, p.y - a.y);
    let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
  }

  function startRouteWatch() {
    const places = getPlaces();
    const idx = Number(routeDestSelect.value);
    if (!places[idx] || !lastPosition) {
      showToast("Need your current location and a saved destination to start.");
      return;
    }
    routeStart = { lat: lastPosition.coords.latitude, lng: lastPosition.coords.longitude };
    routeDest = { lat: places[idx].lat, lng: places[idx].lng };
    routeActive = true;
    routeStatus.textContent = "On route";
    startRouteBtn.style.display = "none";
    stopRouteBtn.style.display = "";
    routeCheckInterval = setInterval(checkRouteDrift, 10000);
    showToast("Route watch on — I'll alert if you stray far off this path.");
  }

  function checkRouteDrift() {
    if (!routeActive || !lastPosition) return;
    const current = { lat: lastPosition.coords.latitude, lng: lastPosition.coords.longitude };
    const a = toXY(routeStart.lat, routeStart.lng, routeStart.lat);
    const b = toXY(routeDest.lat, routeDest.lng, routeStart.lat);
    const p = toXY(current.lat, current.lng, routeStart.lat);
    const distance = distToSegment(p, a, b);

    if (distance > DEVIATION_METERS) {
      if (!driftTimeout) beginDriftCountdown();
    } else {
      cancelDriftCountdown();
      routeStatus.textContent = "On route";
    }
  }

  function beginDriftCountdown() {
    routeStatus.textContent = "Drifted";
    routeDriftWarning.style.display = "";
    let remaining = Math.floor(DRIFT_GRACE_MS / 1000);
    routeCountdownEl.textContent = String(remaining);
    driftCountdownInterval = setInterval(() => {
      remaining -= 1;
      routeCountdownEl.textContent = String(Math.max(remaining, 0));
    }, 1000);
    driftTimeout = setTimeout(() => {
      cancelDriftCountdown();
      stopRouteWatch();
      showToast("Route watch: no confirmation received — sending SOS.");
      triggerSOS();
    }, DRIFT_GRACE_MS);
  }

  function cancelDriftCountdown() {
    if (driftTimeout) clearTimeout(driftTimeout);
    if (driftCountdownInterval) clearInterval(driftCountdownInterval);
    driftTimeout = null; driftCountdownInterval = null;
    routeDriftWarning.style.display = "none";
  }

  function stopRouteWatch() {
    routeActive = false;
    if (routeCheckInterval) clearInterval(routeCheckInterval);
    routeCheckInterval = null;
    cancelDriftCountdown();
    routeStatus.textContent = "Off";
    startRouteBtn.style.display = "";
    stopRouteBtn.style.display = "none";
  }

  startRouteBtn.addEventListener("click", startRouteWatch);
  stopRouteBtn.addEventListener("click", stopRouteWatch);
  onTrackBtn.addEventListener("click", () => {
    cancelDriftCountdown();
    routeStatus.textContent = "On route";
    showToast("Good, glad you're on track.");
  });

  /* =========================================================
     HISTORY
  ========================================================= */
  const historyList = document.getElementById("historyList");
  function renderHistory() {
    const list = JSON.parse(localStorage.getItem("raksha_history_v1") || "[]");
    historyList.innerHTML = "";
    if (list.length === 0) {
      historyList.innerHTML = `<li class="empty-state">No alerts sent yet.</li>`;
      return;
    }
    list.forEach((h) => {
      const li = document.createElement("li");
      li.className = "contact-item";
      const who = document.createElement("div");
      who.className = "who";
      who.innerHTML = `<b>${escapeHtml(h.alertType)}</b><span>${escapeHtml(h.date)} ${escapeHtml(h.time)} · ${escapeHtml(h.contactsAlerted || "—")}</span><span id="hist-status-${escapeHtml(h.shareId || "")}" class="hist-status"></span>`;
      li.appendChild(who);
      if (h.shareId && window.RakshaTracking) {
        const btn = document.createElement("button");
        btn.className = "remove"; btn.style.fontSize = "11px"; btn.textContent = "Check";
        btn.addEventListener("click", async () => {
          const data = await window.RakshaTracking.checkStatus(h.shareId);
          const target = document.getElementById(`hist-status-${h.shareId}`);
          if (target) {
            target.textContent = data && data.viewedCount > 0
              ? `Opened ${data.viewedCount}x by contact(s)`
              : "Not opened yet";
          }
        });
        li.appendChild(btn);
      }
      historyList.appendChild(li);
    });
  }
  renderHistory();

  const exportHistoryPdfBtn = document.getElementById("exportHistoryPdfBtn");
  if (exportHistoryPdfBtn) {
    exportHistoryPdfBtn.addEventListener("click", () => {
      const list = JSON.parse(localStorage.getItem("raksha_history_v1") || "[]");
      const rows = list.map((h) => `
        <tr>
          <td>${escapeHtml(h.date)} ${escapeHtml(h.time)}</td>
          <td>${escapeHtml(h.alertType || "")}</td>
          <td>${escapeHtml(h.location || "Unavailable")}</td>
          <td>${escapeHtml(h.contactsAlerted || "—")}</td>
        </tr>`).join("");
      const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Raksha — Emergency History</title>
        <style>
          body { font-family: -apple-system, Arial, sans-serif; padding: 24px; color: #111; }
          h1 { font-size: 20px; margin-bottom: 4px; }
          p.sub { color: #555; margin-top: 0; font-size: 13px; }
          table { width: 100%; border-collapse: collapse; margin-top: 16px; }
          th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid #ddd; font-size: 13px; vertical-align: top; }
          th { background: #f2f2f2; }
        </style></head><body>
        <h1>Raksha — Emergency History</h1>
        <p class="sub">Exported ${escapeHtml(new Date().toLocaleString())} · ${list.length} record(s)</p>
        <table><thead><tr><th>Date/Time</th><th>Alert type</th><th>Location</th><th>Contacts alerted</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="4">No alerts recorded.</td></tr>'}</tbody></table>
        <script>window.onload = () => setTimeout(() => window.print(), 200);<\/script>
        </body></html>`;
      const win = window.open("", "_blank");
      if (!win) { showToast("Pop-up blocked — allow pop-ups to export the PDF."); return; }
      win.document.write(html);
      win.document.close();
    });
  }

  /* =========================================================
     THEME
  ========================================================= */
  const THEME_KEY = "raksha_theme";
  function applyTheme(theme) {
    document.body.className = document.body.className.replace(/theme-\S+/g, "").trim();
    document.body.classList.add("theme-" + theme);
    document.querySelectorAll("#themeChips .chip").forEach((c) => c.classList.toggle("active", c.dataset.theme === theme));
    localStorage.setItem(THEME_KEY, theme);
  }
  document.getElementById("themeChips").addEventListener("click", (e) => {
    const btn = e.target.closest(".chip"); if (!btn) return;
    applyTheme(btn.dataset.theme);
  });
  applyTheme(localStorage.getItem(THEME_KEY) || "dark");

  /* =========================================================
     LANGUAGE
  ========================================================= */
  const LANG_KEY = "raksha_language";
  function applyLanguage(lang) {
    applyTranslations(lang);
    document.querySelectorAll("#langChips .chip").forEach((c) => c.classList.toggle("active", c.dataset.lang === lang));
    localStorage.setItem(LANG_KEY, lang);
    if (typeof renderTipsChips === "function") { renderTipsChips(); renderTips(); }
  }
  document.getElementById("langChips").addEventListener("click", (e) => {
    const btn = e.target.closest(".chip"); if (!btn) return;
    applyLanguage(btn.dataset.lang);
  });

  /* =========================================================
     SAFETY TIPS (categorized, translated across all 5 languages)
  ========================================================= */
  const TIP_CATS = ["night", "transport", "college", "workplace", "online"];
  const TIPS_I18N = {
    en: {
      labels: { night: "Night Travel", transport: "Public Transport", college: "College Safety", workplace: "Workplace Safety", online: "Online Safety" },
      night: ["Share your live route with a trusted contact before heading out at night.", "Walk on well-lit streets and avoid shortcuts through empty areas."],
      transport: ["Sit near the driver or in a compartment with other passengers.", "Keep your location shared with someone until you reach your stop."],
      college: ["Save campus security's number in Quick Dial and know the nearest help point.", "Walk in groups after dark, especially across large or quiet campuses."],
      workplace: ["Know your office's emergency exits and HR contact for harassment reporting.", "Avoid being alone with someone in isolated areas of the workplace late at night."],
      online: ["Avoid sharing your live location publicly on social media in real time.", "Be cautious about meeting online contacts alone; meet in public places first."],
    },
    kn: {
      labels: { night: "ರಾತ್ರಿ ಪ್ರಯಾಣ", transport: "ಸಾರ್ವಜನಿಕ ಸಾರಿಗೆ", college: "ಕಾಲೇಜು ಸುರಕ್ಷತೆ", workplace: "ಕಾರ್ಯಸ್ಥಳ ಸುರಕ್ಷತೆ", online: "ಆನ್‌ಲೈನ್ ಸುರಕ್ಷತೆ" },
      night: ["ರಾತ್ರಿ ಹೊರಡುವ ಮೊದಲು ನಿಮ್ಮ ಲೈವ್ ಮಾರ್ಗವನ್ನು ವಿಶ್ವಾಸಾರ್ಹ ವ್ಯಕ್ತಿಯೊಂದಿಗೆ ಹಂಚಿಕೊಳ್ಳಿ.", "ಚೆನ್ನಾಗಿ ಬೆಳಕಿರುವ ರಸ್ತೆಗಳಲ್ಲಿ ನಡೆಯಿರಿ ಮತ್ತು ಖಾಲಿ ಪ್ರದೇಶಗಳ ಮೂಲಕ ಶಾರ್ಟ್‌ಕಟ್‌ಗಳನ್ನು ತಪ್ಪಿಸಿ."],
      transport: ["ಚಾಲಕರ ಹತ್ತಿರ ಅಥವಾ ಇತರ ಪ್ರಯಾಣಿಕರಿರುವ ಕಂಪಾರ್ಟ್‌ಮೆಂಟ್‌ನಲ್ಲಿ ಕುಳಿತುಕೊಳ್ಳಿ.", "ನಿಮ್ಮ ನಿಲ್ದಾಣ ತಲುಪುವವರೆಗೆ ನಿಮ್ಮ ಸ್ಥಳವನ್ನು ಯಾರೊಂದಿಗಾದರೂ ಹಂಚಿಕೊಳ್ಳಿ."],
      college: ["ಕ್ಯಾಂಪಸ್ ಭದ್ರತೆಯ ಸಂಖ್ಯೆಯನ್ನು ತ್ವರಿತ ಡಯಲ್‌ನಲ್ಲಿ ಉಳಿಸಿ ಮತ್ತು ಹತ್ತಿರದ ಸಹಾಯ ಕೇಂದ್ರ ತಿಳಿದಿರಲಿ.", "ಕತ್ತಲಾದ ನಂತರ ಗುಂಪಿನಲ್ಲಿ ನಡೆಯಿರಿ, ವಿಶೇಷವಾಗಿ ದೊಡ್ಡ ಅಥವಾ ನಿರ್ಜನ ಕ್ಯಾಂಪಸ್‌ಗಳಲ್ಲಿ."],
      workplace: ["ನಿಮ್ಮ ಕಚೇರಿಯ ತುರ್ತು ನಿರ್ಗಮನಗಳು ಮತ್ತು ಕಿರುಕುಳ ದೂರಿಗಾಗಿ HR ಸಂಪರ್ಕವನ್ನು ತಿಳಿದಿರಿ.", "ರಾತ್ರಿ ವೇಳೆ ಕಾರ್ಯಸ್ಥಳದ ನಿರ್ಜನ ಪ್ರದೇಶಗಳಲ್ಲಿ ಯಾರೊಂದಿಗೂ ಒಬ್ಬಂಟಿಯಾಗಿ ಇರುವುದನ್ನು ತಪ್ಪಿಸಿ."],
      online: ["ಸಾಮಾಜಿಕ ಮಾಧ್ಯಮದಲ್ಲಿ ನಿಮ್ಮ ಲೈವ್ ಸ್ಥಳವನ್ನು ಸಾರ್ವಜನಿಕವಾಗಿ ಹಂಚಿಕೊಳ್ಳುವುದನ್ನು ತಪ್ಪಿಸಿ.", "ಆನ್‌ಲೈನ್ ಸಂಪರ್ಕಗಳನ್ನು ಒಬ್ಬಂಟಿಯಾಗಿ ಭೇಟಿಯಾಗುವಾಗ ಎಚ್ಚರಿಕೆ ವಹಿಸಿ; ಮೊದಲು ಸಾರ್ವಜನಿಕ ಸ್ಥಳಗಳಲ್ಲಿ ಭೇಟಿಯಾಗಿ."],
    },
    hi: {
      labels: { night: "रात्रि यात्रा", transport: "सार्वजनिक परिवहन", college: "कॉलेज सुरक्षा", workplace: "कार्यस्थल सुरक्षा", online: "ऑनलाइन सुरक्षा" },
      night: ["रात में निकलने से पहले अपना लाइव रूट किसी भरोसेमंद व्यक्ति के साथ साझा करें।", "अच्छी रोशनी वाली सड़कों पर चलें और सुनसान इलाकों से होकर जाने वाले शॉर्टकट से बचें।"],
      transport: ["ड्राइवर के पास या अन्य यात्रियों वाले डिब्बे में बैठें।", "अपने स्टॉप तक पहुंचने तक किसी के साथ अपनी लोकेशन साझा रखें।"],
      college: ["कैंपस सुरक्षा का नंबर क्विक डायल में सेव करें और नज़दीकी हेल्प पॉइंट पता रखें।", "अंधेरा होने के बाद समूह में चलें, खासकर बड़े या सुनसान कैंपस में।"],
      workplace: ["अपने ऑफिस के आपातकालीन निकास और उत्पीड़न की शिकायत के लिए एचआर संपर्क जान लें।", "देर रात कार्यस्थल के सुनसान हिस्सों में किसी के साथ अकेले रहने से बचें।"],
      online: ["सोशल मीडिया पर अपनी लाइव लोकेशन सार्वजनिक रूप से साझा करने से बचें।", "ऑनलाइन मिले लोगों से अकेले मिलने में सावधानी बरतें; पहले सार्वजनिक स्थानों पर मिलें।"],
    },
    te: {
      labels: { night: "రాత్రి ప్రయాణం", transport: "ప్రజా రవాణా", college: "కళాశాల భద్రత", workplace: "కార్యాలయ భద్రత", online: "ఆన్‌లైన్ భద్రత" },
      night: ["రాత్రి బయలుదేరే ముందు మీ లైవ్ మార్గాన్ని నమ్మకమైన వ్యక్తితో పంచుకోండి.", "బాగా వెలుతురున్న వీధుల్లో నడవండి మరియు నిర్జన ప్రాంతాల గుండా షార్ట్‌కట్‌లను నివారించండి."],
      transport: ["డ్రైవర్ దగ్గర లేదా ఇతర ప్రయాణికులు ఉన్న కంపార్ట్‌మెంట్‌లో కూర్చోండి.", "మీ స్టాప్ చేరుకునే వరకు మీ లొకేషన్‌ను ఎవరితోనైనా షేర్ చేయండి."],
      college: ["క్యాంపస్ సెక్యూరిటీ నంబర్‌ను క్విక్ డయల్‌లో సేవ్ చేసి, సమీప హెల్ప్ పాయింట్ తెలుసుకోండి.", "చీకటి పడిన తర్వాత గుంపులుగా నడవండి, ముఖ్యంగా పెద్ద లేదా నిర్జన క్యాంపస్‌లలో."],
      workplace: ["మీ ఆఫీసు ఎమర్జెన్సీ నిష్క్రమణలు మరియు వేధింపుల ఫిర్యాదు కోసం HR సంప్రదింపు తెలుసుకోండి.", "రాత్రి పూట కార్యాలయంలోని నిర్జన ప్రాంతాల్లో ఎవరితోనైనా ఒంటరిగా ఉండడాన్ని నివారించండి."],
      online: ["సోషల్ మీడియాలో మీ లైవ్ లొకేషన్‌ను బహిరంగంగా పంచుకోవడం మానుకోండి.", "ఆన్‌లైన్‌లో పరిచయమైన వారిని ఒంటరిగా కలవడంలో జాగ్రత్త వహించండి; ముందుగా బహిరంగ ప్రదేశాల్లో కలవండి."],
    },
    ta: {
      labels: { night: "இரவு பயணம்", transport: "பொது போக்குவரத்து", college: "கல்லூரி பாதுகாப்பு", workplace: "பணியிட பாதுகாப்பு", online: "ஆன்லைன் பாதுகாப்பு" },
      night: ["இரவில் புறப்படும் முன் உங்கள் நேரடி பாதையை நம்பகமான நபருடன் பகிரவும்.", "நன்கு வெளிச்சமான தெருக்களில் நடக்கவும், வெறிச்சோடிய பகுதிகள் வழியாக குறுக்குவழிகளை தவிர்க்கவும்."],
      transport: ["ஓட்டுநருக்கு அருகில் அல்லது மற்ற பயணிகள் இருக்கும் பெட்டியில் அமருங்கள்.", "உங்கள் நிறுத்தத்தை அடையும் வரை உங்கள் இருப்பிடத்தை ஒருவருடன் பகிர்ந்து வையுங்கள்."],
      college: ["கேம்பஸ் பாதுகாப்பு எண்ணை விரைவு டயலில் சேமித்து, அருகிலுள்ள உதவி மையத்தை தெரிந்து வையுங்கள்.", "இருட்டிய பிறகு குழுவாக நடக்கவும், குறிப்பாக பெரிய அல்லது வெறிச்சோடிய வளாகங்களில்."],
      workplace: ["உங்கள் அலுவலகத்தின் அவசர வெளியேறும் வழிகள் மற்றும் துன்புறுத்தல் புகார்களுக்கான HR தொடர்பை தெரிந்து வையுங்கள்.", "இரவு நேரத்தில் பணியிடத்தின் தனிமையான பகுதிகளில் ஒருவருடன் தனியாக இருப்பதை தவிர்க்கவும்."],
      online: ["சமூக ஊடகங்களில் உங்கள் நேரடி இருப்பிடத்தை பொதுவில் பகிர்வதை தவிர்க்கவும்.", "ஆன்லைனில் அறிமுகமானவர்களை தனியாக சந்திக்கும்போது எச்சரிக்கையாக இருங்கள்; முதலில் பொது இடங்களில் சந்திக்கவும்."],
    },
  };
  const tipsChips = document.getElementById("tipsChips");
  const tipsList = document.getElementById("tipsList");
  let activeTipCategory = "night";
  function currentTipsLang() { return localStorage.getItem(LANG_KEY) || "en"; }
  function renderTipsChips() {
    tipsChips.innerHTML = "";
    const dict = TIPS_I18N[currentTipsLang()] || TIPS_I18N.en;
    TIP_CATS.forEach((cat) => {
      const b = document.createElement("button");
      b.className = "chip" + (cat === activeTipCategory ? " active" : "");
      b.textContent = dict.labels[cat];
      b.addEventListener("click", () => { activeTipCategory = cat; renderTipsChips(); renderTips(); });
      tipsChips.appendChild(b);
    });
  }
  function renderTips() {
    tipsList.innerHTML = "";
    const dict = TIPS_I18N[currentTipsLang()] || TIPS_I18N.en;
    dict[activeTipCategory].forEach((t) => {
      const li = document.createElement("li");
      li.textContent = t;
      tipsList.appendChild(li);
    });
  }
  renderTipsChips(); renderTips();
  applyLanguage(localStorage.getItem(LANG_KEY) || "en");

  /* =========================================================
     SERVICE WORKER + UPDATE DETECTION
  ========================================================= */
  const updateBanner = document.getElementById("updateBanner");
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("service-worker.js").then((reg) => {
        // A new service worker version is waiting — probably means the files were
        // updated (e.g. you re-uploaded a new version). Offer a one-tap reload.
        reg.addEventListener("updatefound", () => {
          const newWorker = reg.installing;
          if (!newWorker) return;
          newWorker.addEventListener("statechange", () => {
            if (newWorker.state === "installed" && navigator.serviceWorker.controller) {
              updateBanner.classList.remove("hidden");
            }
          });
        });
        // Check for updates every time the app is opened.
        reg.update().catch(() => {});
      }).catch(() => {});
    });
  }
  document.getElementById("updateReloadBtn").addEventListener("click", () => window.location.reload());

  /* =========================================================
     FIRST-RUN WELCOME
  ========================================================= */
  const ONBOARDED_KEY = "raksha_onboarded";
  const welcomeSheet = document.getElementById("welcomeSheet");
  if (!localStorage.getItem(ONBOARDED_KEY)) {
    welcomeSheet.classList.remove("hidden");
  }
  function dismissWelcome() {
    localStorage.setItem(ONBOARDED_KEY, "1");
    welcomeSheet.classList.add("hidden");
  }
  document.getElementById("welcomeSkipBtn").addEventListener("click", dismissWelcome);
  document.getElementById("welcomeAddContactBtn").addEventListener("click", () => {
    dismissWelcome();
    switchView("contacts");
    document.getElementById("contactName").focus();
  });

  /* =========================================================
     BACKUP & RESTORE (everything is device-local, so this is
     the only way data survives a lost/replaced/reset phone)
  ========================================================= */
  document.getElementById("exportDataBtn").addEventListener("click", () => {
    const backup = {};
    Object.keys(localStorage).forEach((key) => {
      if (key.startsWith("raksha_")) backup[key] = localStorage.getItem(key);
    });
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `raksha-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("Backup file downloaded — keep it somewhere safe.");
  });

  document.getElementById("importDataInput").addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(reader.result);
        const keys = Object.keys(data).filter((k) => k.startsWith("raksha_"));
        if (keys.length === 0) throw new Error("empty");
        keys.forEach((k) => localStorage.setItem(k, data[k]));
        showToast("Backup restored. Reloading…");
        setTimeout(() => window.location.reload(), 1200);
      } catch (err) {
        showToast("That doesn't look like a valid Raksha backup file.");
      }
    };
    reader.readAsText(file);
  });

  /* =========================================================
     HOME-SCREEN SHORTCUTS (from manifest.json "shortcuts")
  ========================================================= */
  (function handleShortcutAction() {
    const action = new URLSearchParams(window.location.search).get("action");
    if (!action) return;
    switchView("home");
    if (action === "sos") {
      // Arm (not fire) Quick SOS — same as one tap — so a mis-tapped shortcut
      // never sends a real alert without a second confirming tap.
      quickSosBtn.click();
    } else if (action === "fakecall") {
      document.getElementById("fakeCallBtn").click();
    }
  })();
})();
