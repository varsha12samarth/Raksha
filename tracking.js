// Live tracking, backed by Firebase Firestore (free tier is plenty for personal use).
// If window.RAKSHA_FIREBASE_CONFIG.apiKey is empty, every function below safely no-ops
// and app.js falls back to the plain one-time location link.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getFirestore, doc, setDoc, updateDoc, getDoc, serverTimestamp,
  collection, query, where, getDocs,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

let db = null;
let watchId = null;

function isConfigured() {
  return !!(window.RAKSHA_FIREBASE_CONFIG && window.RAKSHA_FIREBASE_CONFIG.apiKey);
}

function ensureDb() {
  if (db) return db;
  if (!isConfigured()) return null;
  const app = initializeApp(window.RAKSHA_FIREBASE_CONFIG);
  db = getFirestore(app);
  return db;
}

function genShareId() {
  return Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
}

// Starts a tracking session: writes an initial doc, then keeps pushing the phone's
// live position into it every ~10s using watchPosition, for durationMinutes.
async function startTracking(durationMinutes = 30) {
  const database = ensureDb();
  if (!database) return null;
  const shareId = genShareId();
  const expiresAt = Date.now() + durationMinutes * 60000;

  await setDoc(doc(database, "tracks", shareId), {
    active: true,
    createdAt: serverTimestamp(),
    expiresAt,
    lat: null, lng: null,
    viewedCount: 0,
  });

  if ("geolocation" in navigator) {
    watchId = navigator.geolocation.watchPosition(
      (pos) => {
        updateDoc(doc(database, "tracks", shareId), {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 8000, timeout: 15000 }
    );
  }

  // Auto-stop the browser's location watch once the session expires.
  setTimeout(() => stopTracking(shareId), durationMinutes * 60000);

  return shareId;
}

function stopTracking(shareId) {
  if (watchId !== null) { navigator.geolocation.clearWatch(watchId); watchId = null; }
  const database = ensureDb();
  if (database && shareId) {
    updateDoc(doc(database, "tracks", shareId), { active: false }).catch(() => {});
  }
}

function getTrackLink(shareId) {
  const base = window.location.href.replace(/index\.html$/, "").replace(/\/$/, "");
  return `${base}/track.html?id=${shareId}`;
}

// One-off read, used by the History screen's "Check status" button.
async function checkStatus(shareId) {
  const database = ensureDb();
  if (!database) return null;
  const snap = await getDoc(doc(database, "tracks", shareId));
  return snap.exists() ? snap.data() : null;
}

/* =========================================================
   NEARBY RESPONDER ALERTS (experimental, opt-in both sides)

   There's no push-notification backend here, and deliberately no registry of "who is a
   responder" — anyone with this app who has turned the listening setting on will poll for
   active alerts while their tab is open. That means: no vetting, no identity check, no
   guarantee of response time or that anyone sees it at all. Treat this as a "someone nearby
   might be able to help" broadcast to other opted-in users of this same deployment, not a
   verified responder network.

   Location is coarsened to ~1.1km (2 decimal places) before it ever leaves the phone, so a
   responder only learns a rough area, never an exact pin — the precise position stays behind
   the same live-tracking link already used for saved contacts.
========================================================= */

// Writes a coarse-location alert doc that opted-in "responders" can poll for.
async function broadcastResponderAlert({ lat, lng, trackLink, durationMinutes = 45 } = {}) {
  const database = ensureDb();
  if (!database || lat == null || lng == null) return null;
  const id = genShareId();
  const coarseLat = Math.round(lat * 100) / 100; // ~1.1km grid — see note above
  const coarseLng = Math.round(lng * 100) / 100;

  await setDoc(doc(database, "responder_alerts", id), {
    active: true,
    createdAt: serverTimestamp(),
    expiresAt: Date.now() + durationMinutes * 60000,
    lat: coarseLat,
    lng: coarseLng,
    trackLink: trackLink || null,
  });

  setTimeout(() => {
    updateDoc(doc(database, "responder_alerts", id), { active: false }).catch(() => {});
  }, durationMinutes * 60000);

  return id;
}

function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// One-shot poll: fetches active alerts and filters to `radiusKm` of (lat,lng) on the client.
// Fine at the scale this is meant for (a personal Firebase project shared by a small group,
// not a public global service) — no geo-index or server-side radius query needed.
async function pollNearbyResponderAlerts(lat, lng, radiusKm) {
  const database = ensureDb();
  if (!database || lat == null || lng == null) return [];
  const snap = await getDocs(query(collection(database, "responder_alerts"), where("active", "==", true)));
  const now = Date.now();
  const results = [];
  snap.forEach((docSnap) => {
    const d = docSnap.data();
    if (d.expiresAt && now > d.expiresAt) return;
    if (d.lat == null || d.lng == null) return;
    const distanceKm = haversineKm(lat, lng, d.lat, d.lng);
    if (distanceKm <= radiusKm) results.push({ id: docSnap.id, distanceKm, trackLink: d.trackLink || null });
  });
  return results;
}

window.RakshaTracking = {
  isConfigured, startTracking, stopTracking, getTrackLink, checkStatus,
  broadcastResponderAlert, pollNearbyResponderAlerts,
};
