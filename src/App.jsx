import { useState, useEffect, useCallback, useRef } from "react";
import { MapContainer, Marker, TileLayer, useMap, useMapEvents } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import QRCode from "qrcode";
// Test ids come from the shared contract the Playwright locator layer
// also imports, so a rename here breaks the tests at compile time
// instead of turning into a silent locator timeout.
import { RECORD_ATTR, TID, record } from "@shared/testids";
import * as api from "./api";
import * as prefsLib from "./prefs";
import { bookingQrPayload } from "./qr";
import { COLORS, MIN_INPUT_FONT, Z, fontB, fontD } from "./theme";
import { COARSE_ACCURACY_M, FALLBACK_CENTER, VEHICLE_TYPES } from "./constants";
import {
  Badge,
  Btn,
  Field,
  Icon,
  Notice,
  Row,
  ScreenHeader,
  Select,
  Sheet,
  Skeleton,
} from "./components";
import { useBackGuard } from "./hooks/useBackGuard";
import { useGeolocation } from "./hooks/useGeolocation";
import { useConfirm } from "./hooks/useConfirm";
import { useIdleLogout } from "./hooks/useIdleLogout";
// MapView owns the main Leaflet surface. The two small inline maps below
// (the read-only one on spot detail, and the add-spot location picker)
// still compose react-leaflet directly, and reuse the price marker.
import { MapView, priceIcon } from "./map";
import { TILE_MAX_ZOOM, TILE_URL } from "./map/tiles";
import { AuthScreen, ResetPasswordScreen } from "./screens/auth";

// ─── SEARCH WITH SUGGESTIONS ────────────────────────────
// Two kinds of suggestion, because they answer different questions:
// matching listings ("take me to this spot") and matching places ("show me
// what's parking near here"). Place lookup is debounced so a free
// geocoder isn't hit on every keystroke.
const SearchBox = ({ value, onChange, spots, units, onPickSpot, onPickPlace }) => {
  const [open, setOpen] = useState(false);
  const [places, setPlaces] = useState([]);
  const [loadingPlaces, setLoadingPlaces] = useState(false);
  const [recent, setRecent] = useState(prefsLib.loadRecentPlaces);
  const boxRef = useRef(null);

  // Remembered as soon as a place is chosen, then handed on as before.
  const pickPlace = (p) => {
    setRecent(prefsLib.addRecentPlace(p));
    onPickPlace(p);
    setOpen(false);
  };

  const q = value.trim().toLowerCase();

  const spotMatches = q.length < 1 ? [] : spots
    .filter(s => s.name.toLowerCase().includes(q) || s.address.toLowerCase().includes(q))
    .slice(0, 4);

  useEffect(() => {
    if (q.length < 3) { setPlaces([]); setLoadingPlaces(false); return; }

    let cancelled = false;
    setLoadingPlaces(true);
    const t = setTimeout(() => {
      api.searchPlaces(q)
        .then(list => { if (!cancelled) setPlaces(list); })
        .finally(() => { if (!cancelled) setLoadingPlaces(false); });
    }, 350);

    return () => { cancelled = true; clearTimeout(t); };
  }, [q]);

  // Close when tapping outside, the usual expectation for a dropdown.
  useEffect(() => {
    const onDown = (e) => { if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false); };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, []);

  const hasContent = spotMatches.length > 0 || places.length > 0 || loadingPlaceholder(q, loadingPlaces);
  const showRecent = open && q.length === 0 && recent.length > 0;
  const showDrop = open && q.length > 0 && hasContent;

  return (
    <div ref={boxRef} style={{ flex: 1, position: "relative", minWidth: 0 }}>
      <div style={{ background: COLORS.white, borderRadius: 14, padding: "12px 16px", display: "flex", alignItems: "center", gap: 10, boxShadow: "0 4px 20px rgba(0,0,0,0.08)" }}>
        <Icon name="search" size={18} color={COLORS.textTertiary} />
        <input
          value={value}
          onChange={e => { onChange(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          placeholder="Search a place or spot"
          aria-label="Search for a place to park"
          data-testid={TID.searchInput}
          autoComplete="off"
          style={{ border: "none", outline: "none", fontSize: MIN_INPUT_FONT, fontFamily: fontB, flex: 1, background: "transparent", minWidth: 0 }}
        />
        {value && (
          <button
            onClick={() => { onChange(""); setPlaces([]); }}
            aria-label="Clear search"
            data-testid={TID.searchClear}
            style={{ background: "none", border: "none", cursor: "pointer", padding: 0, width: 28, height: 28, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}
          >
            <Icon name="x" size={15} color={COLORS.textTertiary} />
          </button>
        )}
      </div>

      {showRecent && (
        <div style={{
          position: "absolute", top: "calc(100% + 6px)", left: 0, right: 0,
          background: COLORS.white, borderRadius: 12, boxShadow: "0 8px 28px rgba(13,27,42,0.18)",
          overflow: "hidden", maxHeight: 320, overflowY: "auto",
        }}>
          <div style={{ padding: "8px 12px 4px", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ fontSize: 10, fontWeight: 700, color: COLORS.textTertiary, letterSpacing: 0.4 }}>RECENT SEARCHES</span>
            <button
              onClick={() => { prefsLib.clearRecentPlaces(); setRecent([]); }}
              data-testid={TID.searchRecentClear}
              style={{ background: "none", border: "none", cursor: "pointer", fontSize: 11, fontWeight: 600, color: COLORS.blue, fontFamily: fontB, padding: "6px 4px" }}
            >
              Clear
            </button>
          </div>
          {recent.map(p => (
            <button
              key={`r${p.id}`}
              onClick={() => pickPlace(p)}
              data-testid={TID.searchRecentOption}
              style={{
                width: "100%", display: "flex", alignItems: "center", gap: 10, padding: "10px 12px",
                background: "none", border: "none", borderBottom: `1px solid ${COLORS.g100}`,
                cursor: "pointer", textAlign: "left", fontFamily: fontB, minHeight: 44,
              }}
            >
              <Icon name="clock" size={16} color={COLORS.textTertiary} />
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: "block", fontSize: 13, fontWeight: 600, color: COLORS.navy, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.name}</span>
                <span style={{ display: "block", fontSize: 11, color: COLORS.textSecondary, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.label}</span>
              </span>
            </button>
          ))}
        </div>
      )}

      {showDrop && (
        <div data-testid={TID.searchDropdown} style={{
          position: "absolute", top: "calc(100% + 6px)", left: 0, right: 0,
          background: COLORS.white, borderRadius: 12, boxShadow: "0 8px 28px rgba(13,27,42,0.18)",
          overflow: "hidden", maxHeight: 320, overflowY: "auto",
        }}>
          {spotMatches.length > 0 && (
            <div style={{ padding: "8px 12px 4px", fontSize: 10, fontWeight: 700, color: COLORS.textTertiary, letterSpacing: 0.4 }}>
              PARKING SPOTS
            </div>
          )}
          {spotMatches.map(s => (
            <button
              key={`s${s.id}`}
              onClick={() => { onPickSpot(s); setOpen(false); }}
              data-testid={TID.searchSpotOption}
              {...record(RECORD_ATTR.spot, s.id)}
              style={{
                width: "100%", display: "flex", alignItems: "center", gap: 10, padding: "10px 12px",
                background: "none", border: "none", borderBottom: `1px solid ${COLORS.g100}`,
                cursor: "pointer", textAlign: "left", fontFamily: fontB, minHeight: 44,
              }}
            >
              <img src={s.photo} onError={onPhotoError} alt="" style={{ width: 38, height: 30, borderRadius: 6, objectFit: "cover", flexShrink: 0 }} />
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: "block", fontSize: 13, fontWeight: 600, color: COLORS.navy, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{s.name}</span>
                <span style={{ display: "block", fontSize: 11, color: COLORS.textSecondary, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  ₹{s.price}/hr · {prefsLib.formatDistance(s.distance, units)}
                </span>
              </span>
            </button>
          ))}

          <div style={{ padding: "8px 12px 4px", fontSize: 10, fontWeight: 700, color: COLORS.textTertiary, letterSpacing: 0.4 }}>
            PLACES
          </div>
          {loadingPlaces && places.length === 0 && (
            <div style={{ padding: "10px 12px", fontSize: 12, color: COLORS.textTertiary }}>Searching…</div>
          )}
          {!loadingPlaces && places.length === 0 && q.length >= 3 && (
            <div data-testid={TID.searchPlacesEmpty} style={{ padding: "10px 12px", fontSize: 12, color: COLORS.textTertiary }}>No matching places.</div>
          )}
          {q.length < 3 && places.length === 0 && !loadingPlaces && (
            <div style={{ padding: "10px 12px", fontSize: 12, color: COLORS.textTertiary }}>Type at least 3 letters to search places</div>
          )}
          {places.map(p => (
            <button
              key={`p${p.id}`}
              onClick={() => pickPlace(p)}
              data-testid={TID.searchPlaceOption}
              style={{
                width: "100%", display: "flex", alignItems: "center", gap: 10, padding: "10px 12px",
                background: "none", border: "none", borderBottom: `1px solid ${COLORS.g100}`,
                cursor: "pointer", textAlign: "left", fontFamily: fontB, minHeight: 44,
              }}
            >
              <Icon name="nav" size={16} color={COLORS.teal} />
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: "block", fontSize: 13, fontWeight: 600, color: COLORS.navy, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.name}</span>
                <span style={{ display: "block", fontSize: 11, color: COLORS.textSecondary, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.label}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

// Keeps the dropdown open while a place lookup is in flight, so it doesn't
// flicker shut between keystrokes.
const loadingPlaceholder = (q, loading) => loading || q.length >= 3;

// ─── LOCATION PANEL ─────────────────────────────────────
// Makes the position explicit: where it thinks you are, where that came
// from, and how confident it is. Without this, a wrong dot looks like a
// bug in the map rather than a poor geolocation fix.
const LocationPanel = ({
  location, source, geoStatus, scope, radiusM, picking,
  onToggleScope, onRetryGps, onStartPicking, onCancelPicking, onClearManual,
}) => {
  // minHeight keeps these comfortably tappable on a phone; 24px-tall
  // pills were well under the ~44px guidance.
  const pill = {
    padding: "9px 12px", minHeight: 44, borderRadius: 99, border: `1px solid ${COLORS.g300}`,
    background: COLORS.white, fontFamily: fontB, fontSize: 12, fontWeight: 600,
    color: COLORS.blue, cursor: "pointer", whiteSpace: "nowrap",
  };

  // Anything coarser than ~5 km is an IP-level guess, not a real fix.
  const coarse = source === "gps" && location?.accuracy != null && location.accuracy > COARSE_ACCURACY_M;

  // When a good device fix is in hand there is nothing to correct, so the
  // pin controls stay out of the way. A pinned location keeps them so it
  // can be moved or handed back to the device.
  const needsFixing = source !== "gps" || coarse;

  if (picking) {
    return (
      <div data-testid={TID.locationPickingBanner} style={{ background: "#E3F2FD", borderRadius: 10, padding: "10px 12px", marginBottom: 12, display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "#1565C0" }}>
        <Icon name="nav" size={14} color="#1565C0" />
        <span style={{ flex: 1 }}>Tap the map to set where you are.</span>
        <button onClick={onCancelPicking} data-testid={TID.locationCancelPicking} style={pill}>Cancel</button>
      </div>
    );
  }

  return (
    <div data-testid={TID.locationPanel} style={{ marginBottom: 12 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: COLORS.textSecondary }}>
        <Icon name="nav" size={14} color={location ? COLORS.textBrand : COLORS.textTertiary} />
        <span data-testid={TID.locationSummary} style={{ flex: 1, minWidth: 0 }}>
          {source === "manual" && (location.label
            ? `Showing parking near ${location.label}`
            : "Using a location you pinned")}
          {source === "gps" && "Sorted by distance from you"}
          {source === "none" && geoStatus === "denied" && "Location off — showing central Chennai."}
          {source === "none" && geoStatus === "unsupported" && "Location unavailable — showing central Chennai."}
          {source === "none" && geoStatus === "pending" && "Finding your location…"}
        </span>
        {location && (
          <button onClick={onToggleScope} data-testid={TID.locationToggleScope} style={pill}>
            {scope === "nearby" ? `Within ${radiusM / 1000} km · show all` : "Show nearby only"}
          </button>
        )}
      </div>

      {/* Exact coordinates, so a wrong-city dot is diagnosable. */}
      {location && (
        <div data-testid={TID.locationCoords} style={{ fontSize: 11, color: COLORS.textTertiary, marginTop: 3, marginLeft: 22 }}>
          {location.lat.toFixed(4)}, {location.lng.toFixed(4)}
          {source === "gps" && location.accuracy != null &&
            ` · ±${location.accuracy >= 1000 ? `${(location.accuracy / 1000).toFixed(1)} km` : `${Math.round(location.accuracy)} m`}`}
        </div>
      )}

      {coarse && (
        <div data-testid={TID.locationCoarseWarning} style={{ background: "#FFF3E0", color: "#E65100", borderRadius: 8, padding: "8px 10px", marginTop: 8, fontSize: 11, lineHeight: 1.5 }}>
          That fix is only accurate to ±{(location.accuracy / 1000).toFixed(0)} km, so it came from your
          network rather than GPS and may show the wrong area. Pin your
          location to correct it.
        </div>
      )}

      {/* Correction controls appear only when there's something to correct.
          Shown unconditionally they cost ~50px of vertical space and push
          the first spot card below the fold on a small phone. */}
      {needsFixing && (
        <div style={{ display: "flex", gap: 6, marginTop: 8, marginLeft: 22, flexWrap: "wrap" }}>
          <button onClick={onStartPicking} data-testid={TID.locationSetPin} style={pill}>
            {source === "manual" ? "Move my pin" : "Set my location"}
          </button>
          {source === "manual" && <button onClick={onClearManual} data-testid={TID.locationClearPin} style={pill}>Use device location</button>}
          {source === "none" && geoStatus !== "pending" && (
            <button onClick={onRetryGps} data-testid={TID.locationRetryGps} style={pill}>Try device location</button>
          )}
        </div>
      )}
    </div>
  );
};

// Last line of defence: if a listing photo fails to load for any reason
// (deleted file, network blip) swap in a bundled illustration instead of
// the browser's broken-image icon. Clearing onerror prevents a loop.
const FALLBACK_PHOTO = "/spots/open-driveway.svg";
const onPhotoError = (e) => {
  e.currentTarget.onerror = null;
  e.currentTarget.src = FALLBACK_PHOTO;
};

// ─── SPOT CARD ──────────────────────────────────────────
const SpotCard = ({ spot, onClick, units = "km", isFavourite, onToggleFavourite }) => (
  <div onClick={onClick} data-testid={TID.spotCard} {...record(RECORD_ATTR.spot, spot.id)} style={{ display: "flex", gap: 12, padding: 14, borderRadius: 12, border: `1px solid ${COLORS.g200}`, cursor: "pointer", transition: "all 0.15s", background: COLORS.white, marginBottom: 10 }}>
    <img
      src={spot.photo}
      onError={onPhotoError}
      alt={`${spot.type} parking at ${spot.name}`}
      loading="lazy"
      style={{ width: 84, height: 68, borderRadius: 10, objectFit: "cover", flexShrink: 0, background: COLORS.g100 }}
    />
    <div style={{ flex: 1, minWidth: 0 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 2 }}>
        <span style={{ fontSize: 14, fontWeight: 600, color: COLORS.navy, fontFamily: fontB }}>{spot.name}</span>
        {spot.verified && <Badge color="green">✓</Badge>}
        {onToggleFavourite && (
          <button
            aria-label={isFavourite ? "Remove from saved" : "Save this spot"}
            data-testid={TID.spotCardFavourite}
            onClick={e => { e.stopPropagation(); onToggleFavourite(spot); }}
            style={{
              marginLeft: "auto", background: "none", border: "none", cursor: "pointer",
              lineHeight: 1, flexShrink: 0,
              // Padded out to a 40px tap area without growing the glyph.
              width: 44, height: 44, display: "flex", alignItems: "center", justifyContent: "center",
              margin: "-10px -10px -10px auto",
            }}
          >
            <span style={{ fontSize: 16, filter: isFavourite ? "none" : "grayscale(1)", opacity: isFavourite ? 1 : 0.35 }}>
              {isFavourite ? "❤️" : "🤍"}
            </span>
          </button>
        )}
      </div>
      <div style={{ fontSize: 12, color: COLORS.textSecondary, marginBottom: 6 }}>{spot.address}</div>
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <span style={{ fontFamily: fontD, fontSize: 15, fontWeight: 700, color: COLORS.navy, background: "#E8FAF0", padding: "2px 8px", borderRadius: 6 }}>₹{spot.price}/hr</span>
        <span style={{ fontSize: 12, color: COLORS.textSecondary }}>{prefsLib.formatDistance(spot.distance, units)}</span>
        <span style={{ fontSize: 12, color: COLORS.textWarning }}>★ {spot.rating || "new"}</span>
        <Badge color="gray">{spot.type}</Badge>
      </div>
    </div>
  </div>
);

// ─── DETAIL SCREEN ──────────────────────────────────────
const DetailScreen = ({ spot, onBack, onBook, units = "km", defaultHours = 2, isFavourite, onToggleFavourite, booking: bookingState }) => {
  const [hours, setHours] = useState(defaultHours);
  const [shared, setShared] = useState("");
  const [photoOpen, setPhotoOpen] = useState(false);
  const [photoIdx, setPhotoIdx] = useState(0);
  // A spot has one `photo` today; `photos` is used when the server sends several.
  const photos = spot.photos?.length ? spot.photos : [spot.photo];
  const goPhoto = (d) => setPhotoIdx((i) => (i + d + photos.length) % photos.length);
  const total = Math.round(spot.price * hours * 1.1);

  useBackGuard(true, onBack);

  // Web Share API where available (mobile, some desktop), clipboard
  // fallback everywhere else so the button always does something.
  const share = async () => {
    const url = `${window.location.origin}/?spot=${spot.id}`;
    const payload = { title: spot.name, text: `${spot.name} — ₹${spot.price}/hr on ParkSpace`, url };
    try {
      if (navigator.share) { await navigator.share(payload); setShared("Shared"); }
      else { await navigator.clipboard.writeText(url); setShared("Link copied"); }
    } catch {
      setShared("Couldn't share");
    }
    setTimeout(() => setShared(""), 2200);
  };

  return (
    <div className="ps-screen-h" data-testid={TID.spotDetail} {...record(RECORD_ATTR.spot, spot.id)} style={{ display: "flex", flexDirection: "column", background: COLORS.white }}>
      {/* Hovering grows the photo area; the
          details below are a flex sibling, so they shift with it. */}
      <div
        onMouseEnter={() => setPhotoOpen(true)}
        onMouseLeave={() => setPhotoOpen(false)}
        data-testid="spot-photo-area"
        style={{ position: "relative", height: photoOpen ? Math.min(520, Math.round(window.innerHeight * 0.62)) : 220, flexShrink: 0, background: COLORS.g200, overflow: "hidden", transition: "height 0.25s ease" }}
      >
        {/* Blurred copy of the current photo fills any bars left around the
            full image, so a wide screen is not a thin strip of grey. */}
        {photoOpen && (
          <div aria-hidden="true" style={{ position: "absolute", inset: -20, backgroundImage: `url("${photos[photoIdx]}")`, backgroundSize: "cover", backgroundPosition: "center", filter: "blur(22px)", opacity: 0.7 }} />
        )}
        <div style={{ position: "relative", display: "flex", height: "100%", width: "100%", transform: `translateX(-${photoIdx * 100}%)`, transition: "transform 0.3s ease" }}>
          {photos.map((src, i) => (
            <img
              key={src + i}
              src={src}
              onError={onPhotoError}
              alt={`${spot.type} parking at ${spot.name}${photos.length > 1 ? ` (photo ${i + 1} of ${photos.length})` : ""}`}
              style={{ flex: "0 0 100%", width: "100%", height: "100%", objectFit: photoOpen ? "contain" : "cover", display: "block" }}
            />
          ))}
        </div>
        {photos.length > 1 && (
          <>
            {[["prev", -1, "left", "‹"], ["next", 1, "right", "›"]].map(([k, d, side, glyph]) => (
              <button
                key={k}
                onClick={(e) => { e.stopPropagation(); goPhoto(d); }}
                aria-label={d < 0 ? "Previous photo" : "Next photo"}
                style={{ position: "absolute", top: "50%", [side]: 10, transform: "translateY(-50%)", width: 36, height: 36, borderRadius: "50%", background: "rgba(13,27,42,0.55)", color: "white", border: "none", cursor: "pointer", fontSize: 22, lineHeight: 1, display: "flex", alignItems: "center", justifyContent: "center" }}
              >
                {glyph}
              </button>
            ))}
            <div style={{ position: "absolute", bottom: 12, right: 16, display: "flex", gap: 6 }}>
              {photos.map((_, i) => (
                <button
                  key={i}
                  onClick={(e) => { e.stopPropagation(); setPhotoIdx(i); }}
                  aria-label={`Show photo ${i + 1}`}
                  style={{ width: 8, height: 8, padding: 0, borderRadius: "50%", border: "none", cursor: "pointer", background: i === photoIdx ? "white" : "rgba(255,255,255,0.5)" }}
                />
              ))}
            </div>
          </>
        )}
        {/* Solid white pill rather than a translucent circle: a low-contrast
            glyph over an arbitrary photo was easy to miss entirely. */}
        <button
          onClick={onBack}
          aria-label="Back to spot list"
          style={{
            position: "absolute", top: 14, left: 14, display: "flex", alignItems: "center", gap: 6,
            padding: "9px 14px 9px 10px", borderRadius: 99, background: COLORS.white, border: "none",
            cursor: "pointer", boxShadow: "0 2px 10px rgba(13,27,42,0.28)",
            fontFamily: fontB, fontSize: 14, fontWeight: 600, color: COLORS.navy,
          }}
        >
          <Icon name="back" size={18} color={COLORS.navy} />
          Back
        </button>
        <div style={{ position: "absolute", top: 16, right: 16, display: "flex", gap: 8 }}>
          <button onClick={share} aria-label="Share this spot" style={{ width: 44, height: 44, borderRadius: "50%", background: "rgba(13,27,42,0.55)", border: "none", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
            <Icon name="share" size={18} color="white" />
          </button>
          {onToggleFavourite && (
            <button onClick={() => onToggleFavourite(spot)} aria-label={isFavourite ? "Remove from saved" : "Save this spot"} data-testid={TID.detailFavourite} style={{ width: 44, height: 44, borderRadius: "50%", background: "rgba(13,27,42,0.55)", border: "none", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 17 }}>
              {isFavourite ? "❤️" : "🤍"}
            </button>
          )}
        </div>
        {shared && (
          <div style={{ position: "absolute", top: 62, right: 16, background: COLORS.navy, color: "white", fontSize: 11, padding: "5px 10px", borderRadius: 7 }}>{shared}</div>
        )}
        <div style={{ position: "absolute", bottom: 12, left: 16, display: "flex", gap: 6 }}>
          {spot.verified && <Badge color="green">✓ Verified</Badge>}
          <Badge color="blue">{spot.type}</Badge>
        </div>
      </div>
      <div style={{ flex: 1, overflow: "auto", padding: "20px 20px 120px" }}>
        <div data-testid={TID.detailName} style={{ fontFamily: fontD, fontSize: 22, fontWeight: 700, color: COLORS.navy }}>{spot.name}</div>
        <div style={{ fontSize: 13, color: COLORS.textSecondary, marginBottom: 16 }}>
          {spot.address}{spot.distance != null && ` — ${prefsLib.formatDistance(spot.distance, units)} away`}
        </div>

        {/* Static mini-map so the driver can see exactly where the spot is. */}
        <div style={{ height: 160, borderRadius: 12, overflow: "hidden", border: `1px solid ${COLORS.g200}`, marginBottom: 4 }}>
          <MapContainer
            center={[spot.lat, spot.lng]}
            zoom={16}
            zoomControl={false}
            dragging={false}
            scrollWheelZoom={false}
            doubleClickZoom={false}
            attributionControl={false}
            style={{ width: "100%", height: "100%" }}
          >
            <TileLayer url={TILE_URL} maxZoom={TILE_MAX_ZOOM} />
            <Marker position={[spot.lat, spot.lng]} icon={priceIcon(spot, true)} />
          </MapContainer>
        </div>
        <div style={{ fontSize: 10, color: COLORS.textTertiary, marginBottom: 16, textAlign: "right" }}>
          © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" style={{ color: COLORS.textSecondary }}>OpenStreetMap</a> contributors
        </div>

        {/* Payment methods accepted at this spot */}
        <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "14px 0", borderBottom: `1px solid ${COLORS.g100}` }}>
          <div style={{ width: 40, height: 40, borderRadius: 10, background: COLORS.g100, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
            <Icon name="cash" size={18} color={COLORS.blue} />
          </div>
          <div>
            <div style={{ fontSize: 12, color: COLORS.textSecondary }}>Payment methods</div>
            <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
              {(() => {
                try {
                  const methods = spot.accepted_payment_methods ? JSON.parse(spot.accepted_payment_methods) : ["online", "cash"];
                  const badges = {
                    online: { emoji: "�", label: "Online (UPI/Card)" },
                    cash: { emoji: "💵", label: "Cash" },
                  };
                  return methods.map(m => badges[m]).filter(Boolean).map((b, i) => (
                    <span key={i} style={{ fontSize: 12, padding: "4px 10px", borderRadius: 12, background: COLORS.g100, color: COLORS.navy, fontWeight: 500 }}>
                      {b.emoji} {b.label}
                    </span>
                  ));
                } catch {
                  return <span style={{ fontSize: 12, color: COLORS.textSecondary }}>Online, Cash</span>;
                }
              })()}
            </div>
          </div>
        </div>

        {[
          { icon: "clock", label: "Availability", value: spot.available },
          { icon: "car", label: "Vehicle type", value: spot.vehicle },
          { icon: "shield", label: "Trust score", value: `★ ${spot.rating} — ${spot.reviews} bookings` },
          { icon: "user", label: "Owner", value: `${spot.owner} — since ${spot.since}` },
        ].map((r, i) => (
          <div key={i} style={{ display: "flex", alignItems: "center", gap: 12, padding: "14px 0", borderBottom: i < 3 ? `1px solid ${COLORS.g100}` : "none" }}>
            <div style={{ width: 40, height: 40, borderRadius: 10, background: COLORS.g100, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
              <Icon name={r.icon} size={18} color={COLORS.blue} />
            </div>
            <div>
              <div style={{ fontSize: 12, color: COLORS.textSecondary }}>{r.label}</div>
              <div style={{ fontSize: 14, fontWeight: 600, color: COLORS.navy }}>{r.value}</div>
            </div>
          </div>
        ))}
        <div style={{ marginTop: 20 }}>
          <label style={{ fontSize: 13, fontWeight: 600, color: COLORS.g700, display: "block", marginBottom: 8 }}>Duration (hours)</label>
          <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
            <button onClick={() => setHours(Math.max(1, hours - 1))} aria-label="Decrease duration" data-testid={TID.detailHoursDecrease} style={{ width: 44, height: 44, borderRadius: 10, border: `1.5px solid ${COLORS.g300}`, background: "white", fontSize: 20, cursor: "pointer" }}>−</button>
            <span data-testid={TID.detailHours} style={{ fontFamily: fontD, fontSize: 28, fontWeight: 700, color: COLORS.navy, minWidth: 40, textAlign: "center" }}>{hours}</span>
            <button onClick={() => setHours(Math.min(12, hours + 1))} aria-label="Increase duration" data-testid={TID.detailHoursIncrease} style={{ width: 44, height: 44, borderRadius: 10, border: `1.5px solid ${COLORS.g300}`, background: "white", fontSize: 20, cursor: "pointer" }}>+</button>
            <span style={{ fontSize: 13, color: COLORS.textSecondary }}>₹{spot.price} × {hours}h + 10% fee</span>
          </div>
        </div>
      </div>
      <div className="ps-actionbar" style={{ position: "fixed", bottom: 0, left: 0, right: 0, padding: "16px 16px 0", background: COLORS.white, borderTop: `1px solid ${COLORS.g200}`, zIndex: Z.screenBar }}>
        {bookingState?.error && <Notice>{bookingState.error}</Notice>}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div>
            <div data-testid={TID.detailTotal} style={{ fontFamily: fontD, fontSize: 26, fontWeight: 700, color: COLORS.navy }}>₹{total}</div>
            <div style={{ fontSize: 12, color: COLORS.textSecondary }}>{hours} hour{hours > 1 ? "s" : ""} total</div>
          </div>
          <Btn
            size="lg"
            testId={TID.detailBook}
            onClick={bookingState?.busy ? undefined : () => onBook(spot, hours)}
            style={bookingState?.busy ? { opacity: 0.6, cursor: "wait" } : undefined}
          >
            {bookingState?.busy ? "Booking…" : "Book now"}
          </Btn>
        </div>
      </div>
    </div>
  );
};

// ─── CONFIRM BOOKING ────────────────────────────────────
// Booking takes money and commits a slot, so it gets an explicit review
// step rather than firing straight off a single tap.
//
// Payment is collected HERE and nowhere else. There is no saved-card list
// in Profile: the details are validated server-side, reduced to a display
// label ("Visa ···· 4242", "Cash") and discarded, so the only thing that
// outlives the request is that label on the booking.
const ConfirmBookingSheet = ({ spot, hours, units, busy, error, onCancel, onConfirm }) => {
  const subtotal = spot.price * hours;
  const fee = Math.round(subtotal * 0.1);
  const total = Math.round(subtotal * 1.1);

  // Parse available payment methods for this spot ("online" / "cash").
  const availableMethods = (() => {
    try {
      const methods = spot.accepted_payment_methods ? JSON.parse(spot.accepted_payment_methods) : ["online", "cash"];
      return Array.isArray(methods) ? methods : ["online", "cash"];
    } catch {
      return ["online", "cash"];
    }
  })();

  const [mode, setMode] = useState(availableMethods[0] || "online");

  const row = (label, value, strong) => (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "7px 0", fontSize: strong ? 15 : 13 }}>
      <span style={{ color: strong ? COLORS.g700 : COLORS.textSecondary, fontWeight: strong ? 600 : 400 }}>{label}</span>
      <span style={{ color: COLORS.navy, fontWeight: strong ? 700 : 600, fontFamily: strong ? fontD : fontB, textAlign: "right" }}>{value}</span>
    </div>
  );

  // Button label changes with the method: online pays now, cash reserves.
  const paymentButtonLabel = mode === "cash" ? "Confirm booking" : `Pay ₹${total}`;

  return (
    <Sheet
      title="Confirm and pay"
      subtitle="Check the details, then pay to reserve the spot."
      onClose={busy ? () => {} : onCancel}
      testId={TID.confirmSheet}
      footer={
        <div style={{ display: "flex", gap: 10 }}>
          <Btn variant="ghost" full testId={TID.confirmCancel} onClick={busy ? undefined : onCancel}>Back</Btn>
          <Btn full testId={TID.confirmSubmit} onClick={busy ? undefined : () => onConfirm({ mode })} style={busy ? { opacity: 0.6, cursor: "wait" } : undefined}>
            {busy ? "Processing…" : paymentButtonLabel}
          </Btn>
        </div>
      }
    >
      {error && <div data-testid={TID.confirmError}><Notice>{error}</Notice></div>}

      <div style={{ display: "flex", gap: 12, marginBottom: 14 }}>
        <img src={spot.photo} onError={onPhotoError} alt={`${spot.type} parking at ${spot.name}`} style={{ width: 84, height: 66, borderRadius: 10, objectFit: "cover", flexShrink: 0, background: COLORS.g100 }} />
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 15, fontWeight: 600, color: COLORS.navy }}>{spot.name}</div>
          <div style={{ fontSize: 12, color: COLORS.textSecondary }}>{spot.address}</div>
          {spot.distance != null && (
            <div style={{ fontSize: 12, color: COLORS.textSecondary, marginTop: 2 }}>
              {prefsLib.formatDistance(spot.distance, units)} away
            </div>
          )}
        </div>
      </div>

      <div style={{ background: COLORS.g50, borderRadius: 12, padding: "6px 14px", marginBottom: 14 }}>
        {row("Duration", `${hours} hour${hours > 1 ? "s" : ""}`)}
        {row("Starts", "Now")}
        {row("Spot type", `${spot.type} · ${spot.vehicle}`)}
        {row("Availability", spot.available)}
        <div style={{ height: 1, background: COLORS.g200, margin: "6px 0" }} />
        {row(`₹${spot.price}/hr × ${hours}h`, `₹${subtotal}`)}
        {row("Service fee (10%)", `₹${fee}`)}
        <div data-testid={TID.confirmTotal}>{row("Total", `₹${total}`, true)}</div>
      </div>

      <span style={{ fontSize: 13, fontWeight: 600, color: COLORS.g700, display: "block", marginBottom: 8 }}>
        Pay with
      </span>
      <div role="radiogroup" aria-label="Payment method" style={{ display: "flex", gap: 8, marginBottom: 14, flexWrap: "wrap" }}>
        {[
          { id: "online", label: "Online", icon: "cash", testId: TID.payModeOnline },
          { id: "cash", label: "Cash", icon: "check", testId: TID.payModeCash },
        ]
          .filter(m => availableMethods.includes(m.id))
          .map(m => (
            <button
              key={m.id}
              role="radio"
              aria-checked={mode === m.id}
              onClick={() => setMode(m.id)}
              data-testid={m.testId}
              style={{
                flex: 1,
                display: "flex", alignItems: "center", justifyContent: "center", gap: 6,
                minHeight: 44, padding: "10px 12px", borderRadius: 12, cursor: "pointer",
                fontFamily: fontB, fontSize: 13, fontWeight: 600,
                border: `1.5px solid ${mode === m.id ? COLORS.navy : COLORS.g300}`,
                background: mode === m.id ? COLORS.navy : COLORS.white,
                color: mode === m.id ? COLORS.white : COLORS.g700,
              }}
            >
              <Icon name={m.icon} size={15} color={mode === m.id ? COLORS.white : COLORS.g600} />
              {m.label}
            </button>
          ))}
      </div>

      {mode === "online" ? (
        <Notice tone="info">
          📲 You'll be taken to the secure payment screen to pay by UPI app, card
          or netbanking. Your booking is confirmed the moment payment succeeds.
        </Notice>
      ) : (
        <Notice tone="info">
          💵 Please pay the owner in cash. Your booking is reserved now and shows
          as "Payment Pending" until the owner confirms they received it.
        </Notice>
      )}
    </Sheet>
  );
};

// ─── BOOKING QR ─────────────────────────────────────────
// A genuinely scannable code carrying the booking details as plain lines,
// so any scanner app shows them, plus a link to the in-app pass. The
// encoded text is not mirrored on screen: everything in it is already
// rendered around the code.
//
// Used in two places, which is why it takes its own test id: the
// confirmation screen right after paying, and the pass sheet reachable
// from the Bookings tab for as long as the booking exists.
const BookingQr = ({ booking, testId, size = 160 }) => {
  const [src, setSrc] = useState("");
  const [err, setErr] = useState(false);

  const payload = bookingQrPayload(booking, window.location.origin);

  useEffect(() => {
    let cancelled = false;
    // Level M keeps the code readable after a bit of print wear while
    // still fitting this much text.
    QRCode.toDataURL(payload, {
      width: 480, margin: 1, errorCorrectionLevel: "M",
      color: { dark: "#0D1B2A", light: "#FFFFFF" },
    })
      .then((url) => { if (!cancelled) setSrc(url); })
      .catch(() => { if (!cancelled) setErr(true); });
    return () => { cancelled = true; };
  }, [payload]);

  return (
    <div data-testid={testId} style={{ textAlign: "center", marginBottom: 24 }}>
      <div style={{ width: size + 12, height: size + 12, border: `2px solid ${COLORS.g200}`, borderRadius: 12, margin: "0 auto", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden", background: COLORS.white }}>
        {src
          ? <img src={src} alt={`QR code for booking ${booking.ref}`} style={{ width: size, height: size, display: "block" }} />
          : <span style={{ fontSize: 11, color: COLORS.textTertiary }}>{err ? "QR unavailable" : "…"}</span>}
      </div>
      <div style={{ fontSize: 11, color: COLORS.textTertiary, marginTop: 6, fontFamily: "monospace" }}>{booking.ref}</div>
    </div>
  );
};

// ─── BOOKING PASS SHEET ─────────────────────────────────
// The driver's own copy of the code, re-openable from the Bookings tab.
// Pressing Done on the confirmation screen used to be a one-way door: the
// QR was gone and there was no way back to it.
const BookingPassSheet = ({ booking, onClose }) => (
  <Sheet
    title="Parking pass"
    subtitle={`${booking.spot.name} · ${booking.date}`}
    onClose={onClose}
    testId={TID.passSheet}
    footer={<Btn full size="lg" onClick={onClose}>Close</Btn>}
  >
    <div style={{ textAlign: "center", fontSize: 13, color: COLORS.textSecondary, marginBottom: 10 }}>
      Show this at the spot. The owner scans it to confirm you've parked.
    </div>
    <BookingQr booking={booking} testId={TID.passQr} />

    <div style={{ background: COLORS.g50, borderRadius: 12, padding: "6px 14px" }}>
      {[
        ["Spot", booking.spot.name],
        ["Address", booking.spot.address],
        ["Date", booking.date],
        ["Time", `${booking.time} (${booking.hours}h)`],
        ["Paid", `₹${booking.total}${booking.paid_via ? ` · ${booking.paid_via}` : ""}`],
        ["Reference", `#${booking.ref}`],
      ].map(([label, value]) => (
        <div key={label} style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "7px 0", fontSize: 13 }}>
          <span style={{ color: COLORS.textSecondary, flexShrink: 0 }}>{label}</span>
          <span style={{ color: COLORS.navy, fontWeight: 600, textAlign: "right" }}>{value}</span>
        </div>
      ))}
    </div>

    <div data-testid={TID.passArrival} style={{ marginTop: 14 }}>
      <Notice tone={booking.arrived_at ? "success" : "info"}>
        {booking.arrived_at
          ? "The owner has confirmed your car arrived and parked."
          : "Not yet checked in — the owner confirms this when you arrive."}
      </Notice>
    </div>
  </Sheet>
);

// ─── SCANNED PASS SCREEN (?pass=<token>) ────────────────
// Where the QR code lands, and the only screen in the app that renders
// without a session — whoever scanned the code is standing at the space
// and may not have an account at all.
//
// One URL, two audiences, and the server decides which you are from the
// token you send with the request:
//   - the owner of this spot, signed in: gets the driver's name and a
//     button to confirm the car arrived and parked;
//   - anyone else, the driver's second phone included: gets the parking
//     details and nothing personal. No name, no payment, no confirm
//     button — the server won't return them or honour it.
const PassScreen = ({ passToken, authToken, onExit }) => {
  const [pass, setPass] = useState(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  // Re-runs when a session appears, so signing in as the owner in another
  // tab and coming back upgrades this view rather than stranding it.
  useEffect(() => {
    let cancelled = false;
    api.getPass(passToken, authToken)
      .then(d => { if (!cancelled) { setPass(d.pass); setErr(""); } })
      .catch(e => { if (!cancelled) setErr(e.message); });
    return () => { cancelled = true; };
  }, [passToken, authToken]);

  const confirmArrival = async () => {
    setBusy(true);
    setErr("");
    try {
      const d = await api.confirmArrival(passToken, authToken);
      setPass(d.pass);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const shell = (children) => (
    <div className="ps-screen-min-h" data-testid={TID.passScreen} style={{ background: COLORS.white, fontFamily: fontB, minHeight: "100vh" }}>
      {children}
    </div>
  );

  if (err && !pass) {
    return shell(
      <div className="ps-content-column" style={{ padding: "48px 20px" }}>
        <div data-testid={TID.passError}><Notice>{err}</Notice></div>
        <Btn full onClick={onExit}>Open ParkSpace</Btn>
      </div>
    );
  }

  if (!pass) {
    return shell(
      <div style={{ padding: 48, textAlign: "center", color: COLORS.textTertiary, fontSize: 14 }}>
        Loading parking pass…
      </div>
    );
  }

  const arrived = Boolean(pass.arrivedAt);
  const tone = pass.status === "active" ? (arrived ? COLORS.mint : COLORS.g50) : COLORS.g100;
  // SQLite's datetime('now') is UTC with no zone marker, which JS would
  // otherwise read as local time and show an hours-off arrival.
  const arrivedLabel = pass.arrivedAt
    ? new Date(`${pass.arrivedAt.replace(" ", "T")}Z`).toLocaleString()
    : "";

  return shell(
    <>
      <div style={{ background: tone, padding: "40px 20px 28px", textAlign: "center" }}>
        <div style={{ fontFamily: fontD, fontSize: 22, fontWeight: 700, color: COLORS.navy }}>
          {pass.spot.name}
        </div>
        <div style={{ fontSize: 13, color: COLORS.textSecondary, marginTop: 4 }}>{pass.spot.address}</div>
        <div data-testid={TID.passStatus} style={{ marginTop: 12 }}>
          <Badge color={pass.status === "active" ? (arrived ? "green" : "blue") : "gray"}>
            {arrived ? "Parked · arrival confirmed" : pass.status[0].toUpperCase() + pass.status.slice(1)}
          </Badge>
        </div>
      </div>

      <div className="ps-content-column" style={{ padding: 20 }}>
        {err && <div data-testid={TID.passError}><Notice>{err}</Notice></div>}

        <div style={{ background: COLORS.g50, borderRadius: 14, padding: "6px 16px", marginBottom: 16 }}>
          {[
            ["Reference", <span data-testid={TID.passRef} key="ref">#{pass.ref}</span>],
            ["Date", pass.date],
            ["Time", `${pass.time} (${pass.hours}h)`],
            ["Spot type", `${pass.spot.type} · fits ${pass.spot.vehicle}`],
            ["Spot owner", pass.spot.owner],
            // Driver and payment come back only for the owner, the driver
            // or an admin; for anyone else the keys are simply absent.
            ...(pass.driver ? [["Driver", <span data-testid={TID.passDriver} key="driver">{pass.driver.name}</span>]] : []),
            ...(pass.paidVia ? [["Paid", `₹${pass.total} · ${pass.paidVia}`]] : []),
          ].map(([label, value], i) => (
            <div key={i} style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "9px 0", fontSize: 13, borderBottom: `1px solid ${COLORS.g100}` }}>
              <span style={{ color: COLORS.textSecondary, flexShrink: 0 }}>{label}</span>
              <span style={{ color: COLORS.navy, fontWeight: 600, textAlign: "right" }}>{value}</span>
            </div>
          ))}
        </div>

        <div data-testid={TID.passArrival} style={{ marginBottom: 16 }}>
          {arrived ? (
            <Notice tone="success">
              Arrival confirmed{arrivedLabel ? ` at ${arrivedLabel}` : ""}. The car is parked
              in this spot for this booking.
            </Notice>
          ) : pass.canConfirmArrival ? (
            <Notice tone="info">
              This is your spot. Confirm once you've seen the car parked in it.
            </Notice>
          ) : (
            <Notice tone="info">
              {pass.status === "active"
                ? "This booking is active. Only the owner of this spot can confirm an arrival."
                : `This booking is ${pass.status}.`}
            </Notice>
          )}
        </div>

        {pass.canConfirmArrival && !arrived && (
          <div style={{ marginBottom: 12 }}>
            <Btn full size="lg" testId={TID.passConfirmArrival} onClick={busy ? undefined : confirmArrival} style={busy ? { opacity: 0.6, cursor: "wait" } : undefined}>
              {busy ? "Confirming…" : "Confirm arrived and parked"}
            </Btn>
          </div>
        )}

        {/* Says plainly why there is no confirm button, rather than
            leaving a signed-out scanner to wonder what's missing. */}
        {pass.viewer === "public" && (
          <div data-testid={TID.passViewerNote} style={{ fontSize: 12, color: COLORS.textTertiary, lineHeight: 1.6, marginBottom: 16 }}>
            You're seeing the parking details only. Sign in as the owner of
            this spot to confirm an arrival.
          </div>
        )}

        <div style={{ display: "flex", gap: 10 }}>
          <Btn
            variant="secondary"
            full
            onClick={() => window.open(
              `https://www.google.com/maps/dir/?api=1&destination=${pass.spot.lat},${pass.spot.lng}&travelmode=driving`,
              "_blank", "noopener"
            )}
          >
            Directions
          </Btn>
          <Btn variant="outline" full onClick={onExit}>Open ParkSpace</Btn>
        </div>
      </div>
    </>
  );
};

// ─── BOOKING CONFIRMATION ───────────────────────────────
const ConfirmScreen = ({ booking, onDone }) => {
  useBackGuard(true, onDone);

  // Determine the header text based on payment status
  const isCashPending = booking.payment_status === "pending";
  const headerText = isCashPending ? "Booking confirmed" : "Booking confirmed";
  const subText = isCashPending ? "Payment pending - awaiting cash receipt" : "Your spot is reserved";
  const headerBgColor = isCashPending ? "#FFF3E0" : COLORS.mint;
  const headerTextColor = isCashPending ? "#FF9800" : COLORS.textBrand;

  return (
  <div className="ps-screen-min-h" data-testid={TID.confirmScreen} {...record(RECORD_ATTR.booking, booking.id)} style={{ background: COLORS.white }}>
    <div style={{ position: "relative", background: headerBgColor, padding: "48px 20px 32px", textAlign: "center" }}>
      {/* Previously the only way out was the "Done" button far below the
          fold; Back and this close button now both work. */}
      <button
        onClick={onDone}
        aria-label="Close and return to spots"
        style={{
          position: "absolute", top: 14, right: 14, width: 44, height: 44, borderRadius: "50%",
          background: "rgba(255,255,255,0.9)", border: "none", cursor: "pointer",
          display: "flex", alignItems: "center", justifyContent: "center",
        }}
      >
        <Icon name="x" size={18} color={COLORS.navy} />
      </button>
      <div style={{ width: 64, height: 64, borderRadius: "50%", background: "white", margin: "0 auto 16px", display: "flex", alignItems: "center", justifyContent: "center" }}>
        <Icon name={isCashPending ? "clock" : "check"} size={32} color={headerTextColor} />
      </div>
      <div style={{ fontFamily: fontD, fontSize: 24, fontWeight: 700, color: COLORS.navy }}>{headerText}</div>
      <div style={{ fontSize: 14, color: headerTextColor, marginTop: 4 }}>{subText}</div>
    </div>
    <div style={{ padding: 20 }}>
      <div style={{ background: COLORS.g50, borderRadius: 14, padding: 16, marginBottom: 20 }}>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
          {[
            ["Location", booking.spot.name], ["Spot type", booking.spot.type],
            ["Date", booking.date], ["Time", booking.time],
            ["Duration", `${booking.hours} hours`],
            // The reference is the one field a test needs to correlate this
            // screen with a row on the Bookings tab. The id wraps the bare
            // reference, not the "#" prefix, so the string can be matched
            // against the API's booking.ref without trimming.
            ["Booking ID", <>#<span data-testid={TID.confirmRef}>{booking.ref}</span></>],
          ].map(([l, v], i) => (
            <div key={i}><div style={{ fontSize: 11, color: COLORS.textSecondary, marginBottom: 2 }}>{l}</div><div style={{ fontSize: 14, fontWeight: 600, color: COLORS.navy }}>{v}</div></div>
          ))}
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", padding: "16px 0 0", borderTop: `2px dashed ${COLORS.g200}`, marginTop: 14 }}>
          <span style={{ fontSize: 15, fontWeight: 600, color: COLORS.g700 }}>{isCashPending ? "Amount to pay" : "Total paid"}</span>
          <span style={{ fontFamily: fontD, fontSize: 22, fontWeight: 700, color: COLORS.navy }}>₹{booking.total}</span>
        </div>
        {isCashPending && (
          <div style={{ marginTop: 14, padding: 12, background: "#fff3cd", borderRadius: 8, fontSize: 12, color: "#856404" }}>
            💵 Please arrange cash payment with the owner. Your booking status will update to "Confirmed" once they verify receipt.
          </div>
        )}
      </div>
      {booking.payment_status === "confirmed" && (
        <>
          <div style={{ textAlign: "center", fontSize: 13, color: COLORS.textSecondary, marginBottom: 8 }}>Show this code at the spot — scanning it shows the booking details</div>
          <BookingQr booking={booking} testId={TID.confirmQr} />
        </>
      )}
      {/* Done used to lose the code for good. Say where it lives now, and
          the Bookings tab has a "Show pass" button on every booking. */}
      <div style={{ marginBottom: 16 }}>
        <Notice tone="info">
          {isCashPending
            ? "Pay the owner in cash. When they confirm it, you'll see a notice on your Bookings tab."
            : "This pass stays in your Bookings tab — open it any time with \"Show pass\"."}
        </Notice>
      </div>
      <div style={{ display: "flex", gap: 10 }}>
        <Btn
          variant="secondary"
          full
          onClick={() => window.open(
            `https://www.openstreetmap.org/directions?to=${booking.spot.lat},${booking.spot.lng}`,
            "_blank", "noopener"
          )}
        >
          Get directions
        </Btn>
        <Btn variant="outline" full testId={TID.confirmDone} onClick={onDone}>Done</Btn>
      </div>
    </div>
  </div>
  );
};

// ─── FILTER SHEET ───────────────────────────────────────
const FilterSheet = ({ value, onChange, onClose, maxPriceSeen }) => {
  const [draft, setDraft] = useState(value);
  const cap = Math.max(60, Math.ceil(maxPriceSeen / 10) * 10);

  return (
    <Sheet
      title="Filters & sorting"
      onClose={onClose}
      testId={TID.filterSheet}
      footer={
        <div style={{ display: "flex", gap: 10 }}>
          <Btn variant="ghost" full testId={TID.filterReset} onClick={() => setDraft({ maxPrice: 0, verifiedOnly: false, sort: "distance" })}>Reset</Btn>
          <Btn full testId={TID.filterApply} onClick={() => { onChange(draft); onClose(); }}>Apply</Btn>
        </div>
      }
    >
      <span style={{ fontSize: 13, fontWeight: 600, color: COLORS.g700, display: "block", marginBottom: 6 }}>
        Max price {draft.maxPrice > 0 ? `— ₹${draft.maxPrice}/hr` : "— any"}
      </span>
      <input
        type="range" min="0" max={cap} step="5"
        value={draft.maxPrice}
        onChange={e => setDraft(d => ({ ...d, maxPrice: Number(e.target.value) }))}
        aria-label="Maximum price per hour"
        aria-valuetext={draft.maxPrice > 0 ? `₹${draft.maxPrice} per hour` : "any price"}
        data-testid={TID.filterMaxPrice}
        style={{ width: "100%", marginBottom: 18 }}
      />

      <Select
        label="Sort by"
        value={draft.sort}
        onChange={e => setDraft(d => ({ ...d, sort: e.target.value }))}
        data-testid={TID.filterSort}
        options={[
          { value: "distance", label: "Nearest first" },
          { value: "price", label: "Cheapest first" },
          { value: "rating", label: "Highest rated" },
        ]}
      />

      <label style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer", padding: "6px 0" }}>
        <input
          type="checkbox"
          checked={draft.verifiedOnly}
          onChange={e => setDraft(d => ({ ...d, verifiedOnly: e.target.checked }))}
          data-testid={TID.filterVerifiedOnly}
          style={{ width: 18, height: 18, cursor: "pointer" }}
        />
        <span style={{ fontSize: 14, color: COLORS.navy }}>Verified spots only</span>
      </label>
    </Sheet>
  );
};

// ─── EDIT PROFILE ───────────────────────────────────────
const EditProfileSheet = ({ user, token, onClose, onSaved }) => {
  const [form, setForm] = useState({ name: user.name, email: user.email, phone: user.phone || "" });
  const [pw, setPw] = useState({ currentPassword: "", newPassword: "" });
  const [msg, setMsg] = useState(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.value }));

  const saveProfile = async () => {
    setErr(""); setMsg(null); setBusy(true);
    try {
      const d = await api.updateProfile(token, form);
      // The token embeds the email, so the server issues a fresh one.
      onSaved(d);
      setMsg("Profile saved.");
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const savePassword = async () => {
    setErr(""); setMsg(null); setBusy(true);
    try {
      await api.changePassword(token, pw.currentPassword, pw.newPassword);
      setPw({ currentPassword: "", newPassword: "" });
      setMsg("Password updated.");
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      title="Edit profile"
      onClose={onClose}
      testId={TID.editProfileSheet}
      footer={<Btn full size="lg" testId={TID.editProfileSave} onClick={busy ? undefined : saveProfile} style={busy ? { opacity: 0.6 } : undefined}>{busy ? "Saving…" : "Save changes"}</Btn>}
    >
      {err && <div data-testid={TID.editProfileError}><Notice>{err}</Notice></div>}
      {msg && <Notice tone="success">{msg}</Notice>}

      <Field label="Full name" value={form.name} onChange={set("name")} data-testid={TID.editProfileName} />
      <Field label="Email" type="email" value={form.email} onChange={set("email")} data-testid={TID.editProfileEmail} />
      <Field label="Phone" value={form.phone} onChange={set("phone")} placeholder="+91 98400 00000" data-testid={TID.editProfilePhone} />

      <div style={{ height: 1, background: COLORS.g200, margin: "6px 0 18px" }} />
      <div style={{ fontFamily: fontD, fontSize: 15, fontWeight: 600, color: COLORS.navy, marginBottom: 12 }}>Change password</div>
      <Field label="Current password" type="password" value={pw.currentPassword} onChange={e => setPw(p => ({ ...p, currentPassword: e.target.value }))} />
      <Field label="New password" type="password" value={pw.newPassword} onChange={e => setPw(p => ({ ...p, newPassword: e.target.value }))} hint="At least 6 characters." />
      <Btn variant="outline" full onClick={busy ? undefined : savePassword}>Update password</Btn>
    </Sheet>
  );
};

// ─── VEHICLES ───────────────────────────────────────────

const VehiclesSheet = ({ token, onClose }) => {
  const [list, setList] = useState([]);
  const [form, setForm] = useState({ label: "", plate: "", type: "Sedan" });
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(true);

  // Same reasoning as CardsSheet: a late-arriving initial load must not
  // erase an error raised by something the user did in the meantime.
  const load = useCallback(() => {
    api.getVehicles(token)
      .then(d => setList(d.vehicles))
      .catch(e => setErr(e.message))
      .finally(() => setLoading(false));
  }, [token]);

  useEffect(load, [load]);

  const add = async () => {
    setErr("");
    try {
      const d = await api.addVehicle(token, form);
      setList(prev => [...prev, d.vehicle]);
      setForm({ label: "", plate: "", type: "Sedan" });
    } catch (e) {
      setErr(e.message);
    }
  };

  const remove = async (v) => {
    try {
      await api.deleteVehicle(token, v.id);
      setList(prev => prev.filter(x => x.id !== v.id));
    } catch (e) {
      setErr(e.message);
    }
  };

  return (
    <Sheet title="My vehicles" subtitle="Used to match spots that fit your vehicle." onClose={onClose}
      testId={TID.vehiclesSheet}
      footer={<Btn full size="lg" testId={TID.vehicleAdd} onClick={add}>Add vehicle</Btn>}>
      {err && <Notice>{err}</Notice>}
      {loading && <Skeleton rows={2} label="Loading…" />}
      {!loading && list.length === 0 && (
        <div data-testid={TID.vehiclesEmpty} style={{ color: COLORS.textSecondary, fontSize: 13, marginBottom: 14 }}>No vehicles saved yet.</div>
      )}
      {list.map(v => (
        <Row
          key={v.id}
          testId={TID.vehicleRow}
          dataAttrs={record(RECORD_ATTR.vehicle, v.id)}
          icon="car"
          label={v.label}
          value={`${v.plate} · ${v.type}`}
          right={
            <button onClick={() => remove(v)} aria-label={`Remove ${v.label}`} data-testid={TID.vehicleDelete} style={{ background: "none", border: "none", cursor: "pointer", width: 44, height: 44, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
              <Icon name="x" size={15} color={COLORS.textTertiary} />
            </button>
          }
        />
      ))}
      <div style={{ height: 1, background: COLORS.g200, margin: "18px 0" }} />
      <Field label="Model" value={form.label} onChange={e => setForm(f => ({ ...f, label: e.target.value }))} placeholder="Hyundai i20" data-testid={TID.vehicleLabel} />
      <Field label="Plate number" value={form.plate} onChange={e => setForm(f => ({ ...f, plate: e.target.value }))} placeholder="TN 09 BX 4412" data-testid={TID.vehiclePlate} />
      <Select label="Type" value={form.type} onChange={e => setForm(f => ({ ...f, type: e.target.value }))} options={VEHICLE_TYPES} data-testid={TID.vehicleType} />
    </Sheet>
  );
};

// ─── SETTINGS ───────────────────────────────────────────
const SettingsSheet = ({ prefs, onSave, onClose, onPickLocation }) => {
  const [draft, setDraft] = useState(prefs);

  return (
    <Sheet
      title="Settings"
      subtitle="These genuinely change how search and booking behave."
      onClose={onClose}
      testId={TID.settingsSheet}
      footer={<Btn full size="lg" testId={TID.settingsSave} onClick={() => { onSave(draft); onClose(); }}>Save settings</Btn>}
    >
      <Select
        label="Nearby search radius"
        value={String(draft.radiusM)}
        onChange={e => setDraft(d => ({ ...d, radiusM: Number(e.target.value) }))}
        data-testid={TID.settingsRadius}
        options={[
          { value: "1000", label: "1 km" }, { value: "3000", label: "3 km" },
          { value: "5000", label: "5 km" }, { value: "10000", label: "10 km" },
        ]}
      />
      <Select
        label="Default booking duration"
        value={String(draft.defaultHours)}
        onChange={e => setDraft(d => ({ ...d, defaultHours: Number(e.target.value) }))}
        data-testid={TID.settingsDefaultHours}
        options={[1, 2, 3, 4, 6, 8].map(h => ({ value: String(h), label: `${h} hour${h > 1 ? "s" : ""}` }))}
      />
      <Select
        label="Distance units"
        value={draft.units}
        onChange={e => setDraft(d => ({ ...d, units: e.target.value }))}
        data-testid={TID.settingsUnits}
        options={[{ value: "km", label: "Kilometres" }, { value: "mi", label: "Miles" }]}
      />
      <label style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer", padding: "8px 0" }}>
        <input
          type="checkbox"
          checked={draft.showUnverified}
          onChange={e => setDraft(d => ({ ...d, showUnverified: e.target.checked }))}
          style={{ width: 18, height: 18, cursor: "pointer" }}
        />
        <span style={{ fontSize: 14, color: COLORS.navy }}>Show spots awaiting verification</span>
      </label>
      {/* Always-available entry point for pinning a position. The inline
          control on the map screen only appears when the device fix is
          missing or coarse, so this keeps it discoverable. */}
      <Row
        testId={TID.settingsPickLocation}
        icon="nav"
        label={prefs.manualLocation ? "Move my pinned location" : "Set my location manually"}
        value={prefs.manualLocation
          ? `${prefs.manualLocation.lat.toFixed(4)}, ${prefs.manualLocation.lng.toFixed(4)}`
          : "Tap the map to place yourself"}
        onClick={() => { onClose(); onPickLocation(); }}
      />
      {prefs.manualLocation && (
        <Row
          testId={TID.settingsClearLocation}
          icon="x"
          label="Clear pinned location"
          value="Go back to the device's own position"
          onClick={() => { onSave({ ...draft, manualLocation: null }); onClose(); }}
        />
      )}

      <div style={{ fontSize: 11, color: COLORS.textSecondary, marginTop: 10 }}>
        Saved to this browser only.
      </div>
    </Sheet>
  );
};

// ─── SAFETY & PRIVACY ───────────────────────────────────
const SafetySheet = ({ user, onClose, onSignOut }) => (
  <Sheet title="Safety and privacy" onClose={onClose} testId={TID.safetySheet}>
    <div style={{ fontFamily: fontD, fontSize: 15, fontWeight: 600, color: COLORS.navy, marginBottom: 8 }}>What this app stores</div>
    <div style={{ fontSize: 13, color: COLORS.g600, lineHeight: 1.6, marginBottom: 18 }}>
      Your name, email, phone, vehicles, bookings and saved spots are held in a
      local SQLite database on this machine. Passwords are stored only as
      scrypt hashes, never in plain text. Card numbers are never stored — only
      the brand, last four digits and expiry.
    </div>

    <div style={{ fontFamily: fontD, fontSize: 15, fontWeight: 600, color: COLORS.navy, marginBottom: 8 }}>Location</div>
    <div style={{ fontSize: 13, color: COLORS.g600, lineHeight: 1.6, marginBottom: 18 }}>
      Your position is requested once per session to sort spots by distance. It
      is sent to the local API to compute distances and is never stored. Deny
      the browser prompt and the app falls back to central Chennai.
    </div>

    <Notice tone="info">
      This is a demo build. The session token is unsigned and social sign-in is
      simulated, so don't use real credentials or card numbers.
    </Notice>

    <Row icon="user" label="Signed in as" value={`${user.email} · ${user.role}`} />
    <Row
      icon="settings"
      label="Clear local preferences"
      value="Resets radius, units and duration"
      onClick={() => { prefsLib.save({ ...prefsLib.DEFAULTS }); window.location.reload(); }}
    />
    <div style={{ marginTop: 20 }}>
      <Btn variant="danger" full onClick={onSignOut}>
        <Icon name="logout" size={17} color="white" /> Sign out of this device
      </Btn>
    </div>
  </Sheet>
);

// ─── ADD SPOT ───────────────────────────────────────────
const SPOT_PHOTOS = [
  { src: "/spots/covered-garage.svg", label: "Covered garage" },
  { src: "/spots/open-driveway.svg", label: "Open driveway" },
  { src: "/spots/basement-lot.svg", label: "Basement lot" },
  { src: "/spots/gated-compound.svg", label: "Gated compound" },
];

// Click-to-place location picker: typing raw coordinates is not something
// an owner should have to do.
const LocationPicker = ({ value, onChange }) => {
  useMapEvents({ click: (e) => onChange({ lat: e.latlng.lat, lng: e.latlng.lng }) });
  // Leaflet drops an empty alt, leaving the attribute off entirely, so
  // give the marker a real description.
  return <Marker position={[value.lat, value.lng]} alt="Selected spot location" />;
};

// Moves the picker map whenever the chosen point changes from outside the
// map (device fix or a searched place), keeping the current zoom for taps.
const FlyToValue = ({ value, zoom }) => {
  const map = useMap();
  useEffect(() => {
    map.setView([value.lat, value.lng], zoom ?? map.getZoom());
  }, [map, value.lat, value.lng, zoom]);
  return null;
};

// Where the spot is: defaults to the device's own location, with a button
// to re-pin it, a place/area search, and tap-to-adjust on the map.
const SpotLocationPicker = ({ coords, onChange, onPlace }) => {
  const { location, status, request } = useGeolocation();
  const [query, setQuery] = useState("");
  const [places, setPlaces] = useState([]);
  const [searching, setSearching] = useState(false);
  const [source, setSource] = useState("default");
  const [zoom, setZoom] = useState(14);
  // Only the first device fix may move the pin on its own; after the owner
  // has chosen something, a late GPS reply must not override it.
  const touched = useRef(false);
  const wantDevice = useRef(false);
  // The text of the place just chosen, so filling the box doesn't re-search.
  const picked = useRef("");

  useEffect(() => {
    if (!location) return;
    if (touched.current && !wantDevice.current) return;
    wantDevice.current = false;
    touched.current = true;
    onChange({ lat: location.lat, lng: location.lng });
    setSource("device");
    setZoom(16);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location]);

  const q = query.trim();
  useEffect(() => {
    if (q.length < 3 || q === picked.current) { setPlaces([]); setSearching(false); return; }
    let cancelled = false;
    setSearching(true);
    const t = setTimeout(() => {
      api.searchPlaces(q)
        .then(list => { if (!cancelled) setPlaces(list); })
        .finally(() => { if (!cancelled) setSearching(false); });
    }, 350);
    return () => { cancelled = true; clearTimeout(t); };
  }, [q]);

  const useDevice = () => {
    touched.current = true;
    wantDevice.current = true;
    if (location) {
      onChange({ lat: location.lat, lng: location.lng });
      setSource("device");
      setZoom(16);
      wantDevice.current = false;
    } else {
      request();
    }
  };

  const pickPlace = (p) => {
    touched.current = true;
    onChange({ lat: p.lat, lng: p.lng });
    onPlace?.(p);
    setSource("search");
    setZoom(16);
    picked.current = p.name.trim();
    setQuery(p.name);
    setPlaces([]);
  };

  const mapTap = (pos) => {
    touched.current = true;
    onChange(pos);
    setSource("manual");
    setZoom(undefined);
  };

  const sourceText = {
    default: status === "pending" ? "Finding your current location…" : "Tap the map or search to place your spot",
    device: "Using your current location",
    search: "Using the searched place",
    manual: "Using the point you tapped",
  }[source];

  return (
    <div>
      <span style={{ fontSize: 13, fontWeight: 600, color: COLORS.g700, display: "block", marginBottom: 6 }}>
        Location
      </span>

      <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
        <div style={{ position: "relative", flex: 1, minWidth: 0 }}>
          <input
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Search a place or area name"
            aria-label="Search a place or area"
            style={{
              width: "100%", boxSizing: "border-box", padding: "10px 12px", borderRadius: 10,
              border: `1.5px solid ${COLORS.g300}`, fontSize: Math.max(14, MIN_INPUT_FONT), fontFamily: fontB,
            }}
          />
          {q.length >= 3 && places.length > 0 && (
            <div style={{
              position: "absolute", top: "100%", left: 0, right: 0, zIndex: 1000, marginTop: 4,
              background: COLORS.white, border: `1px solid ${COLORS.g200}`, borderRadius: 10,
              boxShadow: "0 6px 20px rgba(0,0,0,0.12)", maxHeight: 220, overflowY: "auto",
            }}>
              {places.map(p => (
                <button
                  key={p.id}
                  onClick={() => pickPlace(p)}
                  style={{
                    width: "100%", display: "block", padding: "10px 12px", background: "none", border: "none",
                    borderBottom: `1px solid ${COLORS.g100}`, cursor: "pointer", textAlign: "left", fontFamily: fontB,
                  }}
                >
                  <span style={{ display: "block", fontSize: 13, fontWeight: 600, color: COLORS.navy }}>{p.name}</span>
                  <span style={{ display: "block", fontSize: 11, color: COLORS.textSecondary }}>{p.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <Btn size="sm" variant="outline" onClick={useDevice}>
          <Icon name="nav" size={15} color={COLORS.blue} /> My location
        </Btn>
      </div>
      {searching && <div style={{ fontSize: 11, color: COLORS.textTertiary, marginBottom: 6 }}>Searching…</div>}
      {status === "denied" && source !== "search" && source !== "manual" && (
        <div style={{ fontSize: 11, color: COLORS.textError, marginBottom: 6 }}>
          Location access is off, so search for a place or tap the map instead.
        </div>
      )}

      <div style={{ height: 190, borderRadius: 12, overflow: "hidden", border: `1px solid ${COLORS.g300}`, marginBottom: 6 }}>
        <MapContainer center={[coords.lat, coords.lng]} zoom={14} style={{ width: "100%", height: "100%" }}>
          <TileLayer url={TILE_URL} maxZoom={TILE_MAX_ZOOM} />
          <FlyToValue value={coords} zoom={zoom} />
          <LocationPicker value={coords} onChange={mapTap} />
        </MapContainer>
      </div>
      <div style={{ fontSize: 11, color: COLORS.textSecondary, marginBottom: 4 }}>
        {sourceText} · {coords.lat.toFixed(5)}, {coords.lng.toFixed(5)}
      </div>
    </div>
  );
};

// Downscale before upload: a phone photo is several MB and 1280px wide is
// plenty for a listing thumbnail, so this keeps uploads fast and well
// inside the server's size limit.
const shrinkImage = (file, maxEdge = 1280, quality = 0.82) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Couldn't read that file."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("That file isn't a readable image."));
      img.onload = () => {
        const scale = Math.min(1, maxEdge / Math.max(img.width, img.height));
        const w = Math.round(img.width * scale);
        const h = Math.round(img.height * scale);
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        canvas.getContext("2d").drawImage(img, 0, 0, w, h);
        // JPEG: photos compress far better than PNG and the server
        // accepts jpg/png/webp.
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });

// Photo chooser: capture with the camera, pick one or more files, reuse an
// earlier upload, or fall back to one of the bundled illustrations.
const MAX_SPOT_PHOTOS = 6;

// `value` is the list of chosen paths; the first is the cover photo shown in
// lists. `onChange` takes a new list OR an updater (prev => next): uploads
// finish at different times, so each one must build on the latest selection
// rather than the one captured when its file was picked.
const SpotPhotoPicker = ({ token, value, onChange }) => {
  const [mine, setMine] = useState([]);
  const [stock, setStock] = useState([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const cameraRef = useRef(null);
  const fileRef = useRef(null);
  // Until the owner picks something themselves, the preselected illustration
  // is only a placeholder and the first real upload replaces it.
  const touched = useRef(false);

  const selected = (p) => value.includes(p);
  const toggle = (p) => {
    touched.current = true;
    setErr("");
    if (selected(p)) {
      onChange(prev => (prev.length > 1 ? prev.filter(x => x !== p) : prev));
    } else if (value.length >= MAX_SPOT_PHOTOS) {
      setErr(`You can add up to ${MAX_SPOT_PHOTOS} photos.`);
    } else {
      onChange(prev => (prev.includes(p) || prev.length >= MAX_SPOT_PHOTOS ? prev : [...prev, p]));
    }
  };

  // A numbered badge on chosen thumbnails: the number is the display order,
  // and 1 is the cover. A border alone was too easy to miss.
  const orderBadge = (p) => {
    const i = value.indexOf(p);
    return i < 0 ? null : (
      <span style={{ position: "absolute", top: 3, left: 3, minWidth: 18, height: 18, borderRadius: 9, background: COLORS.mint, color: COLORS.navy, fontSize: 11, fontWeight: 700, lineHeight: "18px", textAlign: "center", padding: "0 4px" }}>
        {i + 1}
      </span>
    );
  };

  const load = useCallback(() => {
    api.getSpotPhotos(token)
      .then(d => { setMine(d.photos); setStock(d.stock ?? []); })
      .catch(e => setErr(e.message));
  }, [token]);

  useEffect(load, [load]);

  const addUploaded = (path) =>
    onChange(prev => {
      if (prev.includes(path)) return prev;
      const onlyPlaceholder = !touched.current && prev.length > 0 && prev.every(x => stock.includes(x));
      if (onlyPlaceholder) return [path];
      return prev.length >= MAX_SPOT_PHOTOS ? prev : [...prev, path];
    });

  // Several files can be chosen at once; they upload one after another.
  const handleFiles = async (fileList) => {
    const files = Array.from(fileList ?? []);
    if (files.length === 0) return;
    setErr("");
    setBusy(true);
    const problems = [];
    try {
      for (const file of files) {
        try {
          const dataUrl = await shrinkImage(file);
          const d = await api.uploadSpotPhoto(token, dataUrl, file.name?.slice(0, 60) ?? "");
          setMine(prev => [d.photo, ...prev]);
          addUploaded(d.photo.path);
        } catch (e) {
          problems.push(`${file.name}: ${e.message}`);
        }
      }
    } finally {
      setBusy(false);
      if (cameraRef.current) cameraRef.current.value = "";
      if (fileRef.current) fileRef.current.value = "";
    }
    if (problems.length) setErr(problems.join(" "));
  };

  const removeMine = async (photo) => {
    setErr("");
    try {
      await api.deleteSpotPhoto(token, photo.id);
      setMine(prev => prev.filter(p => p.id !== photo.id));
      onChange(prev => {
        if (!prev.includes(photo.path)) return prev;
        const rest = prev.filter(x => x !== photo.path);
        return rest.length ? rest : stock.slice(0, 1);
      });
    } catch (e) {
      setErr(e.message);
    }
  };

  const tile = (selected) => ({
    padding: 0, border: selected ? `2.5px solid ${COLORS.mint}` : `1.5px solid ${COLORS.g300}`,
    borderRadius: 9, overflow: "hidden", cursor: "pointer", background: "none", lineHeight: 0,
    position: "relative",
  });

  return (
    <div style={{ marginBottom: 16 }}>
      <span style={{ fontSize: 13, fontWeight: 600, color: COLORS.g700, display: "block", marginBottom: 6 }}>
        Photos of the space
        <span style={{ fontWeight: 400, color: COLORS.textTertiary }}> ({value.length}/{MAX_SPOT_PHOTOS}, first is the cover)</span>
      </span>
      {err && <Notice>{err}</Notice>}

      {/* `capture` asks a phone to open the camera directly; on desktop
          both inputs fall back to a file chooser. */}
      <input
        ref={cameraRef} type="file" accept="image/*" capture="environment"
        onChange={e => handleFiles(e.target.files)} style={{ display: "none" }}
      />
      <input
        ref={fileRef} type="file" multiple accept="image/jpeg,image/png,image/webp"
        onChange={e => handleFiles(e.target.files)} style={{ display: "none" }}
      />

      <div style={{ display: "flex", gap: 8, marginBottom: 12, flexWrap: "wrap" }}>
        <Btn size="sm" variant="secondary" onClick={() => !busy && cameraRef.current?.click()}>
          <Icon name="photo" size={15} color="white" /> {busy ? "Uploading…" : "Take photo"}
        </Btn>
        <Btn size="sm" variant="outline" onClick={() => !busy && fileRef.current?.click()}>
          Choose files
        </Btn>
      </div>

      {mine.length > 0 && (
        <>
          <span style={{ fontSize: 11, fontWeight: 700, color: COLORS.textTertiary, display: "block", marginBottom: 6, letterSpacing: 0.3 }}>
            YOUR PHOTOS
          </span>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 8, marginBottom: 14 }}>
            {mine.map(p => (
              <div key={p.id} style={{ position: "relative" }}>
                <button onClick={() => toggle(p.path)} aria-pressed={selected(p.path)} title={p.label || "Your photo"} style={{ ...tile(selected(p.path)), width: "100%" }}>
                  <img src={p.path} onError={onPhotoError} alt={p.label || "Uploaded parking photo"} style={{ width: "100%", height: 52, objectFit: "cover", display: "block" }} />
                  {orderBadge(p.path)}
                </button>
                <button
                  onClick={() => removeMine(p)}
                  aria-label={`Delete photo ${p.label || p.id}`}
                  style={{
                    position: "absolute", top: -6, right: -6, width: 24, height: 24, borderRadius: "50%",
                    background: COLORS.white, border: `1px solid ${COLORS.g300}`, cursor: "pointer",
                    display: "flex", alignItems: "center", justifyContent: "center", padding: 0,
                    boxShadow: "0 1px 4px rgba(0,0,0,0.2)",
                  }}
                >
                  <Icon name="x" size={11} color={COLORS.textError} />
                </button>
              </div>
            ))}
          </div>
        </>
      )}

      <span style={{ fontSize: 11, fontWeight: 700, color: COLORS.textTertiary, display: "block", marginBottom: 6, letterSpacing: 0.3 }}>
        OR USE AN ILLUSTRATION
      </span>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 8 }}>
        {stock.map(src => {
          // "/spots/covered-garage.svg" -> "Covered garage"
          const label = src.split("/").pop().replace(/\.svg$/, "").replace(/-/g, " ");
          return (
            <button
              key={src}
              onClick={() => toggle(src)}
              aria-label={`Use the ${label} illustration`}
              aria-pressed={selected(src)}
              title={label}
              data-testid={TID.addSpotPhoto}
              style={tile(selected(src))}
            >
              <img src={src} alt="" style={{ width: "100%", height: 46, objectFit: "cover", display: "block" }} />
              {orderBadge(src)}
            </button>
          );
        })}
      </div>
    </div>
  );
};

const AddSpotSheet = ({ token, onClose, onCreated }) => {
  const [form, setForm] = useState({
    name: "", address: "", type: "Covered", vehicle: "Sedan/SUV",
    price: "40", available: "Daily, 8 AM – 8 PM", photos: [SPOT_PHOTOS[0].src],
  });
  const [coords, setCoords] = useState(FALLBACK_CENTER);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.value }));

  const submit = async () => {
    setErr("");
    setBusy(true);
    try {
      const { spot } = await api.createSpot(token, {
        ...form,
        photo: form.photos[0],
        price: Number(form.price),
        lat: coords.lat,
        lng: coords.lng,
      });
      onCreated(spot);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      title="Add a parking spot"
      subtitle="It goes live immediately, pending admin verification."
      onClose={onClose}
      testId={TID.addSpotSheet}
      footer={
        <Btn full size="lg" testId={TID.addSpotSubmit} onClick={busy ? undefined : submit} style={busy ? { opacity: 0.6, cursor: "wait" } : undefined}>
          {busy ? "Publishing…" : "Publish listing"}
        </Btn>
      }
    >
      {err && <div data-testid={TID.addSpotError}><Notice>{err}</Notice></div>}

      <Field label="Listing name" value={form.name} onChange={set("name")} placeholder="e.g. Lakshmi Residency" data-testid={TID.addSpotName} />
      <Field label="Address" value={form.address} onChange={set("address")} placeholder="14 Gandhi St, T. Nagar" data-testid={TID.addSpotAddress} />

      <div style={{ display: "flex", gap: 12 }}>
        <div style={{ flex: 1 }}>
          <Select label="Type" value={form.type} onChange={set("type")} options={["Covered", "Open"]} data-testid={TID.addSpotType} />
        </div>
        <div style={{ flex: 1 }}>
          <Field label="Price ₹/hour" type="number" min="1" value={form.price} onChange={set("price")} data-testid={TID.addSpotPrice} />
        </div>
      </div>

      <Field label="Vehicle types" value={form.vehicle} onChange={set("vehicle")} placeholder="Sedan/SUV" data-testid={TID.addSpotVehicle} />
      <Field label="Availability" value={form.available} onChange={set("available")} placeholder="Daily, 8 AM – 8 PM" data-testid={TID.addSpotAvailable} />

      <SpotPhotoPicker
        token={token}
        value={form.photos}
        onChange={(next) => setForm(f => ({ ...f, photos: typeof next === "function" ? next(f.photos) : next }))}
      />

      <SpotLocationPicker
        coords={coords}
        onChange={setCoords}
        onPlace={(p) => setForm(f => (f.address.trim() ? f : { ...f, address: p.label }))}
      />
    </Sheet>
  );
};

// ─── OWNER DASHBOARD ────────────────────────────────────
const OWNER_TAB_TEST_IDS = {
  dashboard: TID.ownerTabDashboard,
  listings: TID.ownerTabListings,
  earnings: TID.ownerTabEarnings,
};

const OwnerDashboard = ({ user, token, onLogout }) => {
  const [activeTab, setActiveTab] = useState("dashboard");
  const [spots, setSpots] = useState([]);
  const [spotsErr, setSpotsErr] = useState("");
  const [addOpen, setAddOpen] = useState(false);

  // Switching to Listings or Earnings is a navigation, so Back must
  // return to the dashboard rather than leaving the app. Without this the
  // owner console had no working Back at all.
  useBackGuard(activeTab !== "dashboard", () => setActiveTab("dashboard"));

  const [earnings, setEarnings] = useState(null);
  const [bookings, setBookings] = useState([]);
  const [statsErr, setStatsErr] = useState("");
  const { confirm, dialog: confirmDialog } = useConfirm();

  // The driver is told once this is recorded, so ask first: it says money
  // changed hands.
  const confirmCash = (b) => {
    confirm({
      title: "Cash received?",
      message: `Confirm you were paid ₹${b.total} in cash by ${b.user.name} for ${b.ref}.`,
      confirmLabel: "Yes, cash received",
      action: async () => {
        const d = await api.confirmCashReceived(token, b.id);
        setBookings(prev => prev.map(x => x.id === d.booking.id ? d.booking : x));
      },
    });
  };

  // Same pop-up flow as cash: the owner confirms in place instead of being
  // sent to the pass page. Uses the same endpoint that page does, so the
  // server still decides who may confirm.
  const confirmCheckIn = (b) => {
    confirm({
      title: "Check in?",
      message: `Confirm ${b.user.name}'s car has arrived and is parked in ${b.spot.name} for ${b.ref}.`,
      confirmLabel: "Yes, check in",
      action: async () => {
        const d = await api.confirmArrival(b.pass_token, token);
        setBookings(prev => prev.map(x => x.id === b.id ? { ...x, arrived_at: d.pass.arrivedAt ?? new Date().toISOString() } : x));
      },
    });
  };

  const loadSpots = useCallback(() => {
    let cancelled = false;
    api.getSpots({}, token)
      .then(d => { if (!cancelled) { setSpots(d.spots); setSpotsErr(""); } })
      .catch(e => { if (!cancelled) setSpotsErr(e.message); });
    // Real revenue and real bookings against this owner's spots, replacing
    // the hard-coded figures that used to sit in the header.
    api.getOwnerEarnings(token)
      .then(d => { if (!cancelled) { setEarnings(d); setStatsErr(""); } })
      .catch(e => { if (!cancelled) setStatsErr(e.message); });
    api.getBookings(token)
      .then(d => { if (!cancelled) setBookings(d.bookings); })
      .catch(e => { if (!cancelled) setStatsErr(e.message); });
    return () => { cancelled = true; };
  }, [token]);

  useEffect(loadSpots, [loadSpots]);

  // Ownership is matched on created_by rather than the display name, so a
  // rename can't detach an owner from their listings.
  const myListings = spots.filter(s => s.created_by === user.id);

  const removeListing = (spot) => {
    confirm({
      title: `Delete "${spot.name}"?`,
      message: "This cannot be undone. Any active bookings on it will be cancelled and the drivers told.",
      confirmLabel: "Delete listing",
      action: async () => {
        await api.deleteSpot(token, spot.id);
        setSpots(prev => prev.filter(s => s.id !== spot.id));
      },
    });
  };

  return (
    <div className="ps-screen-min-h" data-testid={TID.ownerDashboard} style={{ background: COLORS.g50, fontFamily: fontB }}>
      <div style={{ background: COLORS.navy, padding: "24px 20px 20px", color: "white" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
          <div>
            <div style={{ fontSize: 13, color: "rgba(255,255,255,0.6)" }}>Good morning,</div>
            <div style={{ fontFamily: fontD, fontSize: 22, fontWeight: 700 }}>{user.name}</div>
          </div>
          <button onClick={onLogout} aria-label="Sign out" title="Sign out" data-testid={TID.signOut} style={{ background: "rgba(255,255,255,0.1)", border: "none", borderRadius: 10, padding: 10, cursor: "pointer" }}>
            <Icon name="logout" size={20} color="white" />
          </button>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10 }}>
          {[
            [earnings ? `₹${earnings.revenue.toLocaleString("en-IN")}` : "—", "Revenue"],
            [earnings ? String(earnings.bookings) : "—", "Bookings"],
            [String(myListings.length), "Listings"],
          ].map(([v, l], i) => (
            <div key={i} data-testid={TID.ownerStat} style={{ background: "rgba(255,255,255,0.08)", borderRadius: 10, padding: "14px 10px", textAlign: "center" }}>
              <div style={{ fontFamily: fontD, fontSize: 22, fontWeight: 700, color: COLORS.mint }}>{v}</div>
              <div style={{ fontSize: 11, color: "rgba(255,255,255,0.5)", marginTop: 2 }}>{l}</div>
            </div>
          ))}
        </div>
        <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
          {["dashboard", "listings", "earnings"].map(t => (
            <button key={t} onClick={() => setActiveTab(t)} data-testid={OWNER_TAB_TEST_IDS[t]} style={{
              padding: "8px 16px", borderRadius: 99, border: "none", fontFamily: fontB, fontSize: 13, fontWeight: 600,
              background: activeTab === t ? COLORS.mint : "rgba(255,255,255,0.08)",
              color: activeTab === t ? COLORS.navy : "rgba(255,255,255,0.6)", cursor: "pointer", textTransform: "capitalize",
            }}>{t}</button>
          ))}
        </div>
      </div>

      <div style={{ padding: 20 }}>
        {statsErr && (
          <div role="alert" data-testid={TID.ownerStatsError} style={{ background: "#FFEBEE", color: COLORS.textError, padding: "12px 14px", borderRadius: 10, fontSize: 13, marginBottom: 12 }}>
            Couldn't load your earnings and bookings. {statsErr}
          </div>
        )}
        {activeTab === "dashboard" && (
          <>
            <div style={{ fontFamily: fontD, fontSize: 16, fontWeight: 600, color: COLORS.navy, marginBottom: 12 }}>Earnings overview</div>
            <div style={{ background: COLORS.white, borderRadius: 14, border: `1px solid ${COLORS.g200}`, padding: 20, marginBottom: 24 }}>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 16 }}>
                <div>
                  <div style={{ fontSize: 12, color: COLORS.textSecondary }}>Total, all time</div>
                  <div style={{ fontFamily: fontD, fontSize: 28, fontWeight: 700, color: COLORS.navy }}>
                    ₹{earnings ? earnings.revenue.toLocaleString("en-IN") : "—"}
                  </div>
                </div>
                <Badge color="green">{earnings ? `${earnings.bookings} bookings` : "—"}</Badge>
              </div>
              <div style={{ fontSize: 11, color: COLORS.textTertiary, marginBottom: 10 }}>
                Daily shape below is illustrative; the total above is real.
              </div>
              <div style={{ display: "flex", alignItems: "flex-end", gap: 4, height: 80 }}>
                {[35, 45, 30, 60, 55, 70, 40, 65, 50, 75, 80, 45, 55, 60, 70, 50, 65, 80, 55, 40, 70, 85, 60, 45, 50, 75, 55, 65, 80, 70].map((h, i) => (
                  <div key={i} style={{ flex: 1, height: `${h}%`, background: i < 7 ? COLORS.mint : COLORS.g200, borderRadius: 2, minWidth: 0 }} />
                ))}
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", marginTop: 6, fontSize: 10, color: COLORS.textTertiary }}>
                <span>1 Sep</span><span>15 Sep</span><span>30 Sep</span>
              </div>
            </div>

            <div style={{ fontFamily: fontD, fontSize: 16, fontWeight: 600, color: COLORS.navy, marginBottom: 12 }}>
              Bookings on your spots {bookings.length > 0 && `(${bookings.length})`}
            </div>
            {/* Real bookings made against this owner's listings. */}
            {bookings.map(b => (
              <div key={b.id} style={{ display: "flex", alignItems: "center", gap: 12, padding: 14, borderRadius: 12, border: `1px solid ${COLORS.g200}`, marginBottom: 10, background: COLORS.white }}>
                {/* blue, not teal: white initials on teal is only 2.6:1. */}
                <div style={{ width: 42, height: 42, borderRadius: "50%", background: b.status === "cancelled" ? COLORS.g600 : COLORS.blue, color: "white", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 600, fontSize: 14, flexShrink: 0 }}>
                  {b.user.name.split(" ").map(w => w[0]).join("").slice(0, 2).toUpperCase()}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <span style={{ fontSize: 14, fontWeight: 600, color: COLORS.navy }}>{b.user.name}</span>
                    <Badge color={b.status === "active" ? "blue" : b.status === "cancelled" ? "red" : "gray"}>{b.status}</Badge>
                  </div>
                  <div style={{ fontSize: 12, color: COLORS.textSecondary }}>{b.spot.name} · {b.date} · {b.hours}h</div>
                  {/* Arrival is the owner's own record of whether the car
                      turned up. Confirmed in a pop-up here, or by scanning
                      the driver's QR; both hit the same endpoint. */}
                  {b.status === "active" && (
                    b.arrived_at ? (
                      <div style={{ fontSize: 12, color: COLORS.textBrand, fontWeight: 600, marginTop: 3, display: "flex", alignItems: "center", gap: 4 }}>
                        <Icon name="check" size={13} color={COLORS.textBrand} /> Arrived and parked
                      </div>
                    ) : b.pass_token && (
                      <div style={{ marginTop: 6 }}>
                        <Btn size="sm" variant="outline" onClick={() => confirmCheckIn(b)}>
                          Check in
                        </Btn>
                      </div>
                    )
                  )}
                  {/* Cash is only ever handed over in person, so the owner
                      is the one who records it. */}
                  {b.payment_status === "pending" && b.status !== "cancelled" && (
                    <div style={{ marginTop: 6, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <Badge color="orange">Cash pending</Badge>
                      <Btn size="sm" variant="outline" testId={TID.bookingCashReceived} onClick={() => confirmCash(b)}>
                        Cash received
                      </Btn>
                    </div>
                  )}
                </div>
                <div style={{ fontFamily: fontD, fontWeight: 700, color: b.status === "cancelled" ? COLORS.textTertiary : COLORS.textSuccess, fontSize: 15 }}>
                  {b.status === "cancelled" ? `₹${b.total}` : `+₹${b.total}`}
                </div>
              </div>
            ))}
            {bookings.length === 0 && (
              <div style={{ textAlign: "center", padding: 30, color: COLORS.textTertiary, fontSize: 14 }}>
                No bookings on your listings yet.
              </div>
            )}

          </>
        )}

        {activeTab === "listings" && (
          <>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
              <div style={{ fontFamily: fontD, fontSize: 16, fontWeight: 600, color: COLORS.navy }}>
                Your listings ({myListings.length})
              </div>
              <Btn size="sm" testId={TID.addSpotOpen} onClick={() => setAddOpen(true)}><Icon name="plus" size={16} /> Add spot</Btn>
            </div>
            {spotsErr && (
              <div style={{ background: "#FFEBEE", color: COLORS.textError, padding: "12px 14px", borderRadius: 10, fontSize: 13, marginBottom: 12 }}>
                {spotsErr}
              </div>
            )}
            {myListings.map(s => (
              <div key={s.id} data-testid={TID.ownerListingRow} {...record(RECORD_ATTR.spot, s.id)} style={{ display: "flex", gap: 12, padding: 16, borderRadius: 14, border: `1px solid ${COLORS.g200}`, background: COLORS.white, marginBottom: 12 }}>
                <div style={{ position: "relative", width: 80, height: 64, flexShrink: 0 }}>
                  <img src={s.photo} onError={onPhotoError} alt={`${s.type} parking at ${s.name}`} loading="lazy" style={{ width: 80, height: 64, borderRadius: 10, objectFit: "cover", display: "block", background: COLORS.g100 }} />
                  {s.photos?.length > 1 && (
                    <span data-testid="listing-photo-count" title={`${s.photos.length} photos`} style={{ position: "absolute", right: 4, bottom: 4, background: "rgba(13,27,42,0.75)", color: "white", fontSize: 11, fontWeight: 700, padding: "1px 6px", borderRadius: 99 }}>
                      +{s.photos.length - 1}
                    </span>
                  )}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 4 }}>
                    <span style={{ fontSize: 15, fontWeight: 600, color: COLORS.navy }}>{s.name}</span>
                    {s.verified ? <Badge color="green">Verified</Badge> : <Badge color="orange">Pending review</Badge>}
                  </div>
                  <div style={{ fontSize: 12, color: COLORS.textSecondary }}>{s.type} · {s.vehicle} · ₹{s.price}/hr</div>
                  <div style={{ fontSize: 12, color: COLORS.textWarning, marginTop: 4 }}>
                    {s.reviews > 0 ? `★ ${s.rating} (${s.reviews} reviews)` : "No reviews yet"}
                  </div>
                </div>
                <button
                  onClick={() => removeListing(s)}
                  aria-label={`Delete ${s.name}`}
                  style={{ background: "none", border: "none", cursor: "pointer", alignSelf: "flex-start", padding: 4 }}
                >
                  <Icon name="x" size={16} color={COLORS.textTertiary} />
                </button>
              </div>
            ))}
            {!spotsErr && myListings.length === 0 && (
              <div style={{ textAlign: "center", padding: 40, color: COLORS.textTertiary, fontSize: 14 }}>
                No listings yet. Tap “Add spot” to create one.
              </div>
            )}
          </>
        )}

        {activeTab === "earnings" && (
          <>
            <div style={{ fontFamily: fontD, fontSize: 16, fontWeight: 600, color: COLORS.navy, marginBottom: 16 }}>Payout history</div>
            <Notice tone="info">
              Illustrative — payouts aren't wired up in this build. Your real
              revenue and booking count are on the Dashboard tab.
            </Notice>
            {[
              { date: "1 Sep 2026", amount: "₹8,200", status: "Paid" },
              { date: "15 Aug 2026", amount: "₹11,450", status: "Paid" },
              { date: "1 Aug 2026", amount: "₹9,800", status: "Paid" },
              { date: "15 Jul 2026", amount: "₹7,600", status: "Paid" },
            ].map((p, i) => (
              <div key={i} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: 16, borderRadius: 12, border: `1px solid ${COLORS.g200}`, background: COLORS.white, marginBottom: 10 }}>
                <div>
                  <div style={{ fontSize: 14, fontWeight: 600, color: COLORS.navy }}>{p.amount}</div>
                  <div style={{ fontSize: 12, color: COLORS.textSecondary }}>{p.date}</div>
                </div>
                <Badge color="green">✓ {p.status}</Badge>
              </div>
            ))}
          </>
        )}
      </div>

      {addOpen && (
        <AddSpotSheet
          token={token}
          onClose={() => setAddOpen(false)}
          onCreated={(spot) => {
            setAddOpen(false);
            setActiveTab("listings");
            // Trust the returned row rather than refetching, so the new
            // listing is visible even if the reload is slow.
            setSpots(prev => [...prev, spot]);
          }}
        />
      )}
      {confirmDialog}
    </div>
  );
};

// ─── DRIVER HOME ────────────────────────────────────────
// Tab id → test id. Kept beside the tab list rather than inline in the
// map callback so the two can't fall out of step.
const TAB_TEST_IDS = {
  home: TID.tabHome,
  bookings: TID.tabBookings,
  saved: TID.tabSaved,
  profile: TID.tabProfile,
};

const DriverHome = ({ user, token, onLogout, onSession }) => {
  const [screen, setScreen] = useState("home");
  const [selectedSpot, setSelectedSpot] = useState(null);
  const [tab, setTab] = useState("home");
  const [searchText, setSearchText] = useState("");
  const [filterType, setFilterType] = useState("all");
  const [booking, setBooking] = useState(null);
  const [bookingState, setBookingState] = useState({ busy: false, error: "" });

  const { location: gpsLocation, status: geoStatus, request: requestLocation } = useGeolocation();
  const [picking, setPicking] = useState(false);
  const [spots, setSpots] = useState([]);
  const [spotsErr, setSpotsErr] = useState("");
  const [loadingSpots, setLoadingSpots] = useState(true);
  // "nearby" limits to the pref radius around you; "all" drops the radius
  // so distant spots stay reachable.
  const [scope, setScope] = useState("nearby");

  const [prefs, setPrefs] = useState(prefsLib.load);
  const [favourites, setFavourites] = useState([]);
  const [bookings, setBookings] = useState([]);
  const [bookingsErr, setBookingsErr] = useState("");
  // True when the list came from the copy saved on this device because the
  // network was unreachable.
  const [bookingsOffline, setBookingsOffline] = useState(false);
  const [favNotice, setFavNotice] = useState("");
  useEffect(() => {
    if (!favNotice) return;
    const t = setTimeout(() => setFavNotice(""), 3500);
    return () => clearTimeout(t);
  }, [favNotice]);
  const [sheet, setSheet] = useState(null); // filter | profile | vehicles | settings | safety
  // The booking whose QR pass is open, so it survives leaving the
  // confirmation screen.
  const [passBooking, setPassBooking] = useState(null);
  const [advanced, setAdvanced] = useState({ maxPrice: 0, verifiedOnly: false, sort: "distance" });
  const { confirm, dialog: confirmDialog } = useConfirm();

  const savePrefs = (next) => setPrefs(prefsLib.save(next));

  // A pinned location wins over the browser's, which on desktop is an
  // IP/Wi-Fi estimate and can be in the wrong city entirely.
  const location = prefs.manualLocation ?? gpsLocation;
  const locationSource = prefs.manualLocation ? "manual" : gpsLocation ? "gps" : "none";

  const setManualLocation = (coords) => {
    savePrefs({ ...prefs, manualLocation: coords });
    setPicking(false);
  };

  // Favourites and bookings both live server-side; load once per session.
  const loadFavourites = useCallback(() => {
    api.getFavourites(token)
      .then(d => setFavourites(d.favourites))
      .catch(() => setFavourites([]));
  }, [token]);

  // References of cash bookings the owner has confirmed since the driver
  // last looked at the Bookings tab.
  const [paidNotices, setPaidNotices] = useState([]);
  const userId = user.id;

  // Bookings the system cancelled because the owner or an admin removed the
  // spot, not yet acknowledged by the driver.
  const [removedNotices, setRemovedNotices] = useState([]);
  // Set once the spot list's reload exists (it is declared further down), so
  // a removal can also drop the spot from the list and map being browsed.
  const reloadSpotsRef = useRef(null);

  const trackRemovedSpots = useCallback((list) => {
    const seen = new Set(prefsLib.loadSeenRemoved(userId));
    // Cancelled: removed before the owner confirmed arrival or cash.
    // Active: the owner had already confirmed, so the stay continues but the
    // spot takes no further bookings.
    const fresh = list.filter(b => (b.status === "cancelled" || b.status === "active") && b.spot?.archived && !seen.has(b.id));
    if (fresh.length) {
      setRemovedNotices(prev => [
        ...prev,
        ...fresh.filter(b => !prev.some(n => n.id === b.id)).map(b => ({
          id: b.id, ref: b.ref, name: b.spot.name, owner: b.spot.owner || "the owner", cancelled: b.status === "cancelled",
        })),
      ]);
      reloadSpotsRef.current?.();
    }
  }, [userId]);

  const dismissRemoved = (id) => {
    prefsLib.saveSeenRemoved(userId, [...new Set([...prefsLib.loadSeenRemoved(userId), id])]);
    setRemovedNotices(prev => prev.filter(n => n.id !== id));
  };

  // Compares a fresh list against the cash bookings that were unpaid last
  // time, and raises a notice for any that have since been confirmed.
  const trackCashPayments = useCallback((list) => {
    const before = new Set(prefsLib.loadPendingCash(userId));
    const paid = list.filter(b => before.has(b.id) && b.payment_status === "confirmed" && b.status !== "cancelled");
    if (paid.length) {
      setPaidNotices(prev => [...prev, ...paid.map(b => b.ref).filter(r => !prev.includes(r))]);
    }
    const stillPending = list.filter(b => b.payment_status === "pending" && b.status === "active").map(b => b.id);
    const inList = new Set(list.map(b => b.id));
    // Anything the list settled one way or the other is no longer waiting.
    prefsLib.savePendingCash(userId, [...before].filter(id => !inList.has(id)).concat(stillPending));
  }, [userId]);

  const loadBookings = useCallback(() => {
    api.getBookings(token)
      .then(d => {
        setBookings(d.bookings);
        setBookingsErr("");
        setBookingsOffline(Boolean(d.fromCache));
        // A saved copy says nothing new about payments.
        if (!d.fromCache) { trackCashPayments(d.bookings); trackRemovedSpots(d.bookings); }
      })
      .catch(e => setBookingsErr(e.message));
  }, [token, trackCashPayments, trackRemovedSpots]);

  useEffect(() => { loadFavourites(); loadBookings(); }, [loadFavourites, loadBookings]);

  // A booking made in this session is waiting on cash too, even though no
  // fetch has seen it yet.
  useEffect(() => {
    const waiting = bookings.filter(b => b.payment_status === "pending" && b.status === "active").map(b => b.id);
    if (!waiting.length) return;
    const known = prefsLib.loadPendingCash(userId);
    const merged = [...new Set([...known, ...waiting])];
    if (merged.length !== known.length) prefsLib.savePendingCash(userId, merged);
  }, [bookings, userId]);

  // While a cash payment is outstanding, look again now and then so the
  // driver hears about it without having to pull to refresh.
  // The same poll catches a live booking being cancelled because its spot
  // was removed.
  const hasCashWaiting = bookings.some(b => b.status === "active");
  useEffect(() => {
    if (!hasCashWaiting) return;
    const t = setInterval(() => {
      if (document.visibilityState === "visible") loadBookings();
    }, 30_000);
    return () => clearInterval(t);
  }, [hasCashWaiting, loadBookings]);

  // The notice has been seen once the driver has been on the Bookings tab
  // and left it.
  useEffect(() => {
    if (tab !== "bookings") return;
    return () => setPaidNotices([]);
  }, [tab]);

  const isFavourite = (spot) => favourites.includes(spot.id);

  const toggleFavourite = async (spot) => {
    const adding = !isFavourite(spot);
    // Optimistic: the heart should respond instantly, and it's reverted
    // below if the request fails.
    setFavourites(prev => adding ? [...prev, spot.id] : prev.filter(id => id !== spot.id));
    try {
      const d = adding
        ? await api.addFavourite(token, spot.id)
        : await api.removeFavourite(token, spot.id);
      setFavourites(d.favourites);
    } catch {
      setFavourites(prev => adding ? prev.filter(id => id !== spot.id) : [...prev, spot.id]);
      setFavNotice(adding ? "Couldn't save this spot. Please try again." : "Couldn't remove this spot. Please try again.");
    }
  };

  // "Book now" opens a review step; only the confirm there writes anything.
  const [pendingBooking, setPendingBooking] = useState(null);

  const reviewBooking = (spot, hours) => {
    setBookingState({ busy: false, error: "" });
    setPendingBooking({ spot, hours });
  };

  const confirmBooking = async (payment) => {
    if (!pendingBooking) return;
    const { spot, hours } = pendingBooking;
    setBookingState({ busy: true, error: "" });
    try {
      let receipt = payment;
      if (payment.mode === "online") {
        // Open an order, then pay it. Only the demo gateway completes here;
        // live keys need the real Checkout widget, which is not bundled.
        const order = await api.createPaymentOrder(token, { spotId: spot.id, hours });
        if (order.live) {
          throw new Error("Online checkout is not available in this build. Pay by cash instead.");
        }
        const paid = await api.demoCompletePayment(token, order.orderId);
        receipt = {
          mode: "online",
          orderId: order.orderId,
          paymentId: paid.paymentId,
          signature: paid.signature,
          amount: order.amount,
          method: "upi",
        };
      }
      const { booking: made } = await api.createBooking(token, { spotId: spot.id, hours, payment: receipt });
      setPendingBooking(null);
      setBooking(made);
      setScreen("confirm");
      setBookingState({ busy: false, error: "" });
      loadBookings();
    } catch (e) {
      setBookingState({ busy: false, error: e.message });
    }
  };

  const cancelBooking = (b) => {
    confirm({
      title: "Cancel this booking?",
      message: `${b.ref} at ${b.spot.name}.`,
      confirmLabel: "Cancel booking",
      action: async () => {
        const d = await api.cancelBooking(token, b.id);
        setBookings(prev => prev.map(x => x.id === d.booking.id ? d.booking : x));
      },
    });
  };

  const extendBooking = async (b) => {
    try {
      const d = await api.extendBooking(token, b.id, 1);
      setBookings(prev => prev.map(x => x.id === d.booking.id ? d.booking : x));
      setBookingsErr("");
    } catch (e) {
      setBookingsErr(e.message);
    }
  };

  // Bumped by the "Try again" button to re-run the fetch below.
  const [spotsReloadKey, setSpotsReloadKey] = useState(0);
  const reloadSpots = () => setSpotsReloadKey(k => k + 1);
  useEffect(() => { reloadSpotsRef.current = reloadSpots; });

  // Refetch whenever the origin or the radius changes, so distances are
  // always computed server-side against the current position.
  useEffect(() => {
    // Wait for the geolocation attempt to settle, otherwise we'd fetch
    // once against the fallback centre and again against the real one.
    if (geoStatus === "pending") return;

    let cancelled = false;
    setLoadingSpots(true);
    api.getSpots({
      lat: location?.lat,
      lng: location?.lng,
      radius: location && scope === "nearby" ? prefs.radiusM : undefined,
    }, token)
      .then(d => { if (!cancelled) { setSpots(d.spots); setSpotsErr(""); } })
      .catch(e => { if (!cancelled) setSpotsErr(e.message); })
      .finally(() => { if (!cancelled) setLoadingSpots(false); });

    return () => { cancelled = true; };
  }, [location, geoStatus, scope, prefs.radiusM, spotsReloadKey, token]);

  const center = location ?? FALLBACK_CENTER;

  // The search box doubles as a place lookup, so the typed text narrows the
  // list only while it still matches something. Typing a neighbourhood name
  // that no listing mentions would otherwise blank the list out from under
  // the dropdown.
  const q = searchText.trim().toLowerCase();
  const textMatchesAnySpot = q.length > 0 && spots.some(
    s => s.name.toLowerCase().includes(q) || s.address.toLowerCase().includes(q)
  );

  const filtered = spots
    .filter(s => {
      const matchSearch = !textMatchesAnySpot ||
        s.name.toLowerCase().includes(q) || s.address.toLowerCase().includes(q);
      const matchType = filterType === "all" || s.type.toLowerCase() === filterType.toLowerCase();
      const matchPrice = !advanced.maxPrice || s.price <= advanced.maxPrice;
      const matchVerified = !advanced.verifiedOnly && prefs.showUnverified ? true : s.verified;
      return matchSearch && matchType && matchPrice && matchVerified;
    })
    .sort((a, b) => {
      if (advanced.sort === "price") return a.price - b.price;
      if (advanced.sort === "rating") return b.rating - a.rating;
      // Distance is null when location is unavailable; keep server order.
      if (a.distance == null || b.distance == null) return 0;
      return a.distance - b.distance;
    });

  const openSpot = (s) => { setSelectedSpot(s); setScreen("detail"); };

  // Back from a secondary tab returns to Home instead of leaving the app.
  // Declared before the early returns below so the hook order stays stable;
  // when a detail screen is also open its own guard sits on top of this one,
  // so Back walks detail → tab → home.
  useBackGuard(tab !== "home", () => { setTab("home"); setScreen("home"); });

  // Pin-picking is a mode, and Back should leave it. This guard matters
  // more than it looks: picking is usually entered from Settings, which
  // sets tab back to "home" — so the tab guard above is inactive and,
  // without this, Back left the app entirely mid-pick.
  useBackGuard(picking, () => setPicking(false));

  if (screen === "detail" && selectedSpot) {
    return (
      <>
        <DetailScreen
          spot={selectedSpot}
          units={prefs.units}
          defaultHours={prefs.defaultHours}
          isFavourite={isFavourite(selectedSpot)}
          onToggleFavourite={toggleFavourite}
          booking={bookingState}
          onBack={() => { setBookingState({ busy: false, error: "" }); setScreen("home"); }}
          onBook={reviewBooking}
        />
        {pendingBooking && (
          <ConfirmBookingSheet
            spot={pendingBooking.spot}
            hours={pendingBooking.hours}
            units={prefs.units}
            busy={bookingState.busy}
            error={bookingState.error}
            onCancel={() => { setPendingBooking(null); setBookingState({ busy: false, error: "" }); }}
            onConfirm={confirmBooking}
          />
        )}
      </>
    );
  }
  if (screen === "confirm" && booking) {
    return <ConfirmScreen booking={booking} onDone={() => { setScreen("home"); setBooking(null); setTab("bookings"); }} />;
  }

  const tabs = [
    { id: "home", label: "Home", icon: "home" },
    { id: "bookings", label: "Bookings", icon: "calendar" },
    { id: "saved", label: "Saved", icon: "heart" },
    { id: "profile", label: "Profile", icon: "user" },
  ];

  return (
    <div className="ps-screen-h" data-testid={TID.driverHome} style={{ display: "flex", flexDirection: "column", background: COLORS.white, fontFamily: fontB }}>
      {removedNotices.length > 0 && (
        <div role="alert" data-testid={TID.spotRemovedBanner} style={{
          position: "fixed", top: 0, left: 0, right: 0, zIndex: Z.modal,
          padding: 8, display: "flex", flexDirection: "column", gap: 8,
          maxHeight: "70vh", overflowY: "auto",
        }}>
            {removedNotices.map(n => (
              <div key={n.id} style={{
                background: COLORS.navy, color: COLORS.white, padding: "12px 14px", fontSize: 13, borderRadius: 10,
                display: "flex", alignItems: "flex-start", gap: 10, boxShadow: "0 2px 10px rgba(0,0,0,0.25)",
              }}>
              <div style={{ flex: 1 }}>
                <strong>
                  {n.cancelled
                    ? `"${n.name}" is no longer available. It was removed by ${n.owner}.`
                    : `"${n.name}" has been removed by ${n.owner}.`}
                </strong>
                <div style={{ opacity: 0.85, marginTop: 2 }}>
                  {n.cancelled
                    ? `Sorry for the inconvenience — booking #${n.ref} has been cancelled. Please look for another spot.`
                    : `Booking #${n.ref} is unaffected, but this spot can no longer be booked in future.`}
                </div>
              </div>
              <button onClick={() => dismissRemoved(n.id)} aria-label="Dismiss" data-testid={TID.spotRemovedDismiss}
                style={{ background: "rgba(255,255,255,0.15)", border: "none", color: "white", borderRadius: 8, padding: "6px 10px", cursor: "pointer" }}>
                OK
              </button>
              </div>
            ))}
        </div>
      )}
      {favNotice && (
        <div role="status" data-testid={TID.favouriteError} style={{
          position: "fixed", left: 16, right: 16, bottom: 88, zIndex: Z.modal,
          background: COLORS.navy, color: COLORS.white, padding: "12px 14px", borderRadius: 10, fontSize: 13,
        }}>
          {favNotice}
        </div>
      )}
      {tab === "home" && (
        <>
          <div style={{ flex: 1, position: "relative", display: "flex", flexDirection: "column" }}>
            {/* `isolation: isolate` traps Leaflet's internal z-indexes (up to
                800 for its controls) inside this subtree, so the sheet and
                tab bar below only need small values to sit on top. */}
            <div className="ps-map-pane" style={{ position: "relative", isolation: "isolate", zIndex: 0 }}>
              <MapView
                spots={filtered}
                center={center}
                deviceLocation={gpsLocation}
                searchCentre={location}
                isPinned={locationSource === "manual"}
                radiusM={scope === "nearby" ? prefs.radiusM : 0}
                units={prefs.units}
                selectedSpot={selectedSpot}
                onSelectSpot={setSelectedSpot}
                onOpenSpot={openSpot}
                onRequestLocation={requestLocation}
                picking={picking}
                onPickLocation={setManualLocation}
              />
            </div>
              {/* Outside the isolated map pane on purpose: inside it, the
                  suggestion dropdown stacked beneath the spot sheet and its
                  Places section was hidden.
                  ps-map-chrome caps the width on desktop — a single search
                  input stretched across 1920px looks broken. */}
              <div className="ps-map-chrome" style={{ position: "absolute", top: 16, left: 16, right: 16, display: "flex", gap: 10, zIndex: Z.mapChrome }}>
                <SearchBox
                  value={searchText}
                  onChange={setSearchText}
                  spots={spots}
                  units={prefs.units}
                  onPickSpot={(s) => { setSearchText(""); openSpot(s); }}
                  onPickPlace={(p) => {
                    // Searching a place moves the search centre there and
                    // re-queries, so the list becomes "parking near <place>".
                    setSearchText("");
                    setManualLocation({ lat: p.lat, lng: p.lng, label: p.name });
                    setScope("nearby");
                  }}
                />
                <button
                  onClick={() => setSheet("filter")}
                  aria-label="Filters and sorting"
                  data-testid={TID.filterButton}
                  style={{ position: "relative", width: 48, height: 48, borderRadius: 14, background: COLORS.white, border: "none", boxShadow: "0 4px 20px rgba(0,0,0,0.08)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}
                >
                  <Icon name="filter" size={18} color={COLORS.g600} />
                  {(advanced.maxPrice > 0 || advanced.verifiedOnly || advanced.sort !== "distance") && (
                    <span style={{ position: "absolute", top: 9, right: 9, width: 8, height: 8, borderRadius: "50%", background: COLORS.mint, border: `1.5px solid ${COLORS.white}` }} />
                  )}
                </button>
              </div>
            <div className="ps-spot-sheet" data-testid={TID.spotList} style={{ flex: 1, overflow: "auto", background: COLORS.white, borderRadius: "24px 24px 0 0", marginTop: -24, position: "relative", zIndex: Z.sheet, padding: "20px 16px 88px" }}>
              <div className="ps-sheet-handle" style={{ width: 40, height: 4, background: COLORS.g300, borderRadius: 4, margin: "0 auto 16px" }} />

              {/* Wraps on narrow screens: the title plus three chips don't
                  fit on one line at 320px. */}
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10, gap: 8, flexWrap: "wrap" }}>
                <span style={{ fontFamily: fontD, fontSize: 18, fontWeight: 600, color: COLORS.navy, whiteSpace: "nowrap" }}>
                  {location && scope === "nearby" ? "Nearby spots" : "All spots"}
                </span>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {["all", "Covered", "Open"].map(f => (
                    <button key={f} onClick={() => setFilterType(f)} style={{
                      padding: "10px 14px", minHeight: 44, borderRadius: 99, border: "none", fontSize: 12, fontWeight: 600, fontFamily: fontB,
                      background: filterType === f ? COLORS.navy : COLORS.g100, color: filterType === f ? COLORS.white : COLORS.g600, cursor: "pointer",
                    }}>{f === "all" ? "All" : f}</button>
                  ))}
                </div>
              </div>

              {/* Location panel. States exactly where "you" is and where it
                  came from, because a browser fix on desktop is an IP/Wi-Fi
                  estimate that can be in the wrong city. */}
              <LocationPanel
                location={location}
                source={locationSource}
                geoStatus={geoStatus}
                scope={scope}
                radiusM={prefs.radiusM}
                picking={picking}
                onToggleScope={() => setScope(scope === "nearby" ? "all" : "nearby")}
                onRetryGps={requestLocation}
                onStartPicking={() => setPicking(true)}
                onCancelPicking={() => setPicking(false)}
                onClearManual={() => { savePrefs({ ...prefs, manualLocation: null }); requestLocation(); }}
              />

              {/* An error with no way out is a dead end — the user would
                  have to reload the page by hand. */}
              {spotsErr && (
                <div data-testid={TID.spotsError} style={{ background: "#FFEBEE", borderRadius: 10, padding: "14px", marginBottom: 12 }}>
                  <div style={{ color: COLORS.textError, fontSize: 13, lineHeight: 1.5, marginBottom: 10 }}>
                    {spotsErr}
                  </div>
                  <Btn size="sm" variant="outline" testId={TID.spotsRetry} onClick={reloadSpots}>Try again</Btn>
                </div>
              )}
              {loadingSpots && spots.length === 0 && !spotsErr && (
                <Skeleton rows={4} label="Loading parking spots…" />
              )}
              {filtered.map(s => (
                <SpotCard
                  key={s.id}
                  spot={s}
                  units={prefs.units}
                  isFavourite={isFavourite(s)}
                  onToggleFavourite={toggleFavourite}
                  onClick={() => openSpot(s)}
                />
              ))}
              {!loadingSpots && !spotsErr && filtered.length === 0 && (
                spots.length === 0 && scope === "nearby" ? (
                  // Nothing in range. The demo listings are Chennai-only, so
                  // say that outright instead of leaving a dead end.
                  <div data-testid={TID.spotsEmpty} style={{ textAlign: "center", padding: "28px 8px", color: COLORS.textSecondary, fontSize: 13, lineHeight: 1.6 }}>
                    <div style={{ fontSize: 30, marginBottom: 8 }}>🅿️</div>
                    <div style={{ fontWeight: 600, color: COLORS.navy, fontSize: 15, marginBottom: 4 }}>
                      No spots within {prefs.radiusM / 1000} km of you
                    </div>
                    <div style={{ marginBottom: 14 }}>
                      All demo listings are in central Chennai, so there'll be
                      nothing nearby if you're elsewhere.
                    </div>
                    <div style={{ display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap" }}>
                      <Btn size="sm" onClick={() => setManualLocation(FALLBACK_CENTER)}>
                        Jump to Chennai
                      </Btn>
                      <Btn size="sm" variant="outline" onClick={() => setScope("all")}>
                        Show all spots
                      </Btn>
                    </div>
                  </div>
                ) : (
                  <div data-testid={TID.spotsEmpty} style={{ textAlign: "center", padding: 40, color: COLORS.textTertiary, fontSize: 14 }}>
                    No spots match your filters.
                  </div>
                )
              )}
            </div>
          </div>
        </>
      )}

      {tab === "bookings" && (
        <div className="ps-content-column" data-testid={TID.bookingsScreen} style={{ flex: 1, overflow: "auto", padding: "20px 16px 80px" }}>
          <ScreenHeader
            title="Your bookings"
            onBack={() => setTab("home")}
            action={<Btn size="sm" variant="ghost" onClick={loadBookings}>Refresh</Btn>}
          />
          {bookingsErr && <Notice>{bookingsErr}</Notice>}
          {paidNotices.length > 0 && (
            <div data-testid={TID.bookingsPaidNotice} role="status">
              <Notice tone="success">
                The owner confirmed your cash payment for {paidNotices.map(r => `#${r}`).join(", ")}.
              </Notice>
            </div>
          )}
          {bookingsOffline && (
            <div data-testid={TID.bookingsOffline}>
              <Notice tone="info">
                You're offline. Showing the bookings last saved on this device, which may be out of date.
              </Notice>
            </div>
          )}
          {bookings.map(b => (
            <div key={b.id} data-testid={TID.bookingCard} {...record(RECORD_ATTR.booking, b.id)} style={{ display: "flex", gap: 12, padding: 16, borderRadius: 14, border: `1px solid ${COLORS.g200}`, marginBottom: 12, background: COLORS.white }}>
              <img src={b.spot.photo} onError={onPhotoError} alt={b.spot.name} loading="lazy" style={{ width: 68, height: 56, borderRadius: 10, objectFit: "cover", flexShrink: 0, background: COLORS.g100 }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "start", gap: 8 }}>
                  <div style={{ fontSize: 15, fontWeight: 600, color: COLORS.navy }}>{b.spot.name}</div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
                    <span data-testid={TID.bookingStatus}>
                      <Badge color={b.status === "active" ? "blue" : b.status === "cancelled" ? "red" : "gray"}>
                        {b.status[0].toUpperCase() + b.status.slice(1)}
                      </Badge>
                    </span>
                    {b.payment_status && (
                      <span data-testid="bookingPaymentStatus">
                        <Badge color={b.payment_status === "confirmed" ? "green" : b.payment_status === "pending" ? "orange" : "red"}>
                          {b.payment_status === "confirmed" ? "✓ Confirmed" : b.payment_status === "pending" ? "⏳ Pending" : "✗ Failed"}
                        </Badge>
                      </span>
                    )}
                  </div>
                </div>
                <div style={{ fontSize: 12, color: COLORS.textSecondary, margin: "4px 0" }}>{b.date} · {b.time}</div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ fontSize: 12, color: COLORS.textSecondary }}>#{b.ref} · {b.hours}h</span>
                  <span style={{ fontFamily: fontD, fontWeight: 700, color: COLORS.navy }}>₹{b.total}</span>
                </div>
                {b.paid_via && (
                  <div data-testid={TID.bookingPaidVia} style={{ fontSize: 12, color: COLORS.textSecondary, marginTop: 2 }}>
                    Paid with {b.paid_via}
                  </div>
                )}
                {/* The owner's check-in. Worth surfacing on the card: it is
                    the one thing about an active booking that changes
                    without the driver doing anything. */}
                {b.arrived_at && (
                  <div style={{ fontSize: 12, color: COLORS.textBrand, fontWeight: 600, marginTop: 4, display: "flex", alignItems: "center", gap: 4 }}>
                    <Icon name="check" size={13} color={COLORS.textBrand} /> Arrival confirmed by the owner
                  </div>
                )}
                {/* The pass is available for as long as the booking is, not
                    just on the confirmation screen — cancelled included, so
                    a disputed booking can still be shown. */}
                <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                  <Btn size="sm" variant="secondary" testId={TID.bookingShowPass} onClick={() => setPassBooking(b)}>
                    Show pass
                  </Btn>
                  {/* Only an active booking can be changed; the server
                      enforces this too, so a stale screen can't cancel a
                      past booking. Wraps rather than overflowing: four
                      buttons don't fit on one line at 320px. */}
                  {b.status === "active" && (
                    <>
                      <Btn size="sm" variant="ghost" testId={TID.bookingExtend} onClick={() => extendBooking(b)}>+1 hour</Btn>
                      <Btn size="sm" variant="outline" testId={TID.bookingCancel} onClick={() => cancelBooking(b)}>Cancel</Btn>
                      <Btn
                        size="sm"
                        variant="ghost"
                        onClick={() => window.open(`https://www.google.com/maps/dir/?api=1&destination=${b.spot.lat},${b.spot.lng}&travelmode=driving`, "_blank", "noopener")}
                      >
                        Directions
                      </Btn>
                    </>
                  )}
                </div>
              </div>
            </div>
          ))}
          {/* The old copy told you to "find a spot on the map" without
              giving you a way to get there. */}
          {!bookingsErr && bookings.length === 0 && (
            <div data-testid={TID.bookingsEmpty} style={{ textAlign: "center", padding: "36px 16px" }}>
              <div style={{ fontSize: 34, marginBottom: 10 }}>🅿️</div>
              <div style={{ fontFamily: fontD, fontSize: 16, fontWeight: 600, color: COLORS.navy, marginBottom: 6 }}>
                No bookings yet
              </div>
              <div style={{ fontSize: 13, color: COLORS.textSecondary, lineHeight: 1.55, marginBottom: 18 }}>
                Once you book a parking spot it'll appear here, with directions
                and the option to extend or cancel.
              </div>
              <Btn onClick={() => { setTab("home"); setScreen("home"); }}>
                <Icon name="search" size={16} color={COLORS.navy} /> Find parking
              </Btn>
            </div>
          )}
        </div>
      )}

      {tab === "saved" && (
        <div className="ps-content-column" data-testid={TID.savedScreen} style={{ flex: 1, overflow: "auto", padding: "20px 16px 80px" }}>
          <ScreenHeader title="Saved spots" onBack={() => setTab("home")} />
          {/* Real favourites from the DB, not "every verified spot". */}
          {spots.filter(s => favourites.includes(s.id)).map(s => (
            <SpotCard
              key={s.id}
              spot={s}
              units={prefs.units}
              isFavourite
              onToggleFavourite={toggleFavourite}
              onClick={() => openSpot(s)}
            />
          ))}
          {spots.filter(s => favourites.includes(s.id)).length === 0 && (
            <div data-testid={TID.savedEmpty} style={{ textAlign: "center", padding: "36px 16px" }}>
              <div style={{ fontSize: 34, marginBottom: 10 }}>🤍</div>
              <div style={{ fontFamily: fontD, fontSize: 16, fontWeight: 600, color: COLORS.navy, marginBottom: 6 }}>
                Nothing saved yet
              </div>
              <div style={{ fontSize: 13, color: COLORS.textSecondary, lineHeight: 1.55, marginBottom: 18 }}>
                Tap the heart on any spot to keep it here for quick access.
              </div>
              <Btn onClick={() => { setTab("home"); setScreen("home"); }}>
                <Icon name="search" size={16} color={COLORS.navy} /> Browse spots
              </Btn>
            </div>
          )}
        </div>
      )}

      {tab === "profile" && (
        <div className="ps-content-column" data-testid={TID.profileScreen} style={{ flex: 1, overflow: "auto", padding: "20px 16px 80px" }}>
          <ScreenHeader title="Profile" onBack={() => setTab("home")} />
          <div style={{ textAlign: "center", marginBottom: 32 }}>
            <div style={{ width: 80, height: 80, borderRadius: "50%", background: `linear-gradient(135deg, ${COLORS.teal}, ${COLORS.mint})`, margin: "0 auto 12px", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 28, fontWeight: 700, color: COLORS.white, fontFamily: fontD }}>{user.name.charAt(0)}</div>
            <div data-testid={TID.profileName} style={{ fontFamily: fontD, fontSize: 20, fontWeight: 700, color: COLORS.navy }}>{user.name}</div>
            <div data-testid={TID.profileEmail} style={{ fontSize: 13, color: COLORS.textSecondary }}>{user.email}</div>
            <Badge color="blue" style={{ marginTop: 8 }}>Driver</Badge>
          </div>
          <Row testId={TID.profileRow} icon="user" label="Edit profile" value={user.phone || "No phone number"} onClick={() => setSheet("profile")} />
          <Row testId={TID.profileRow} icon="car" label="My vehicles" onClick={() => setSheet("vehicles")} />
          {/* No "Payment methods" row: nothing is saved to manage. Payment
              is entered during booking and only a label survives on the
              booking itself. */}
          <Row testId={TID.profileRow} icon="settings" label="Settings" value={`${prefs.radiusM / 1000} km radius · ${prefs.units}`} onClick={() => setSheet("settings")} />
          <Row testId={TID.profileRow} icon="shield" label="Safety and privacy" onClick={() => setSheet("safety")} />
          <div style={{ marginTop: 24 }}><Btn variant="danger" full testId={TID.signOut} onClick={onLogout}><Icon name="logout" size={18} color="white" /> Sign out</Btn></div>
        </div>
      )}

      {/* ps-tabbar adds the home-indicator inset to the bottom padding. */}
      {/* justify-content lives in CSS, not here: an inline value would
          beat the desktop media query that groups the items centrally. */}
      <div className="ps-tabbar" data-testid={TID.tabBar} style={{ position: "fixed", bottom: 0, left: 0, right: 0, display: "flex", paddingTop: 8, borderTop: `1px solid ${COLORS.g200}`, background: COLORS.white, zIndex: Z.tabBar, boxShadow: "0 -2px 12px rgba(13,27,42,0.06)" }}>
        {tabs.map(t => (
          <button key={t.id} onClick={() => { setTab(t.id); setScreen("home"); }} data-testid={TAB_TEST_IDS[t.id]} style={{
            position: "relative", display: "flex", flexDirection: "column", alignItems: "center", gap: 2, border: "none", background: "transparent", cursor: "pointer", padding: "4px 12px",
            // The tab bar sits on white, where mint is 1.9:1 — the active
            // label was the least readable text in the app.
            color: tab === t.id ? COLORS.textBrand : COLORS.textTertiary, fontFamily: fontB, fontSize: 10, fontWeight: tab === t.id ? 600 : 400,
          }}>
            <Icon name={t.icon} size={22} color={tab === t.id ? COLORS.textBrand : COLORS.textTertiary} />
            {t.id === "bookings" && paidNotices.length > 0 && tab !== "bookings" && (
              <span
                data-testid={TID.tabBookingsBadge}
                role="status"
                aria-label="Cash payment confirmed"
                style={{ position: "absolute", top: 2, right: 14, width: 10, height: 10, borderRadius: "50%", background: COLORS.textError, border: "2px solid white" }}
              />
            )}
            {t.label}
          </button>
        ))}
      </div>

      {sheet === "filter" && (
        <FilterSheet
          value={advanced}
          onChange={setAdvanced}
          onClose={() => setSheet(null)}
          maxPriceSeen={spots.reduce((m, s) => Math.max(m, s.price), 60)}
        />
      )}
      {sheet === "profile" && (
        <EditProfileSheet
          user={user}
          token={token}
          onClose={() => setSheet(null)}
          onSaved={onSession}
        />
      )}
      {sheet === "vehicles" && <VehiclesSheet token={token} onClose={() => setSheet(null)} />}
      {sheet === "settings" && (
        <SettingsSheet
          prefs={prefs}
          onSave={savePrefs}
          onClose={() => setSheet(null)}
          onPickLocation={() => { setTab("home"); setPicking(true); }}
        />
      )}
      {sheet === "safety" && (
        <SafetySheet user={user} onClose={() => setSheet(null)} onSignOut={onLogout} />
      )}
      {/* Not part of `sheet`: the pass is opened from a specific booking
          row, so it carries that booking rather than a bare name. */}
      {passBooking && (
        <BookingPassSheet booking={passBooking} onClose={() => setPassBooking(null)} />
      )}
      {confirmDialog}
    </div>
  );
};

// ─── ADMIN DASHBOARD ────────────────────────────────────
const ROLE_BADGE = { admin: "purple", owner: "blue", driver: "green" };

const AdminDashboard = ({ user, token, onLogout }) => {
  const [tab, setTab] = useState("users");
  const [users, setUsers] = useState([]);
  const [spots, setSpots] = useState([]);
  const [stats, setStats] = useState(null);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(true);

  // Same as the owner console: Spots is a navigation away from Users, so
  // Back belongs to the app, not the browser's session history.
  useBackGuard(tab !== "users", () => setTab("users"));

  const { confirm, dialog: confirmDialog } = useConfirm();
  // Ids currently mid-request for a non-confirmed action, so the control
  // that triggered it can disable itself and a double-click can't fire a
  // second request while the first is still in flight.
  const [roleBusy, setRoleBusy] = useState(null);
  const [verifyBusy, setVerifyBusy] = useState(null);
  const [userQuery, setUserQuery] = useState("");
  const [spotQuery, setSpotQuery] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [u, s, sp] = await Promise.all([
        api.listUsers(token),
        api.getStats(token),
        api.getSpots({}, token),
      ]);
      setUsers(u.users);
      setStats(s);
      setSpots(sp.spots);
      setErr("");
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => { load(); }, [load]);

  const changeRole = async (target, role) => {
    setErr("");
    setRoleBusy(target.id);
    try {
      const d = await api.setUserRole(token, target.id, role);
      setUsers(prev => prev.map(u => u.id === d.user.id ? d.user : u));
      load();
    } catch (e) {
      setErr(e.message);
    } finally {
      setRoleBusy(null);
    }
  };

  const removeUser = (target) => {
    confirm({
      title: `Delete ${target.name}?`,
      message: `${target.email} — their bookings go too. This cannot be undone.`,
      confirmLabel: "Delete user",
      action: async () => {
        await api.deleteUser(token, target.id);
        setUsers(prev => prev.filter(u => u.id !== target.id));
        load();
      },
    });
  };

  const toggleVerified = async (spot) => {
    setErr("");
    setVerifyBusy(spot.id);
    try {
      const d = await api.setSpotVerified(token, spot.id, !spot.verified);
      setSpots(prev => prev.map(s => s.id === d.spot.id ? d.spot : s));
    } catch (e) {
      setErr(e.message);
    } finally {
      setVerifyBusy(null);
    }
  };

  const removeSpot = (spot) => {
    confirm({
      title: `Delete "${spot.name}"?`,
      message: "This cannot be undone. Any active bookings on it will be cancelled and the drivers told.",
      confirmLabel: "Delete listing",
      action: async () => {
        await api.deleteSpot(token, spot.id);
        setSpots(prev => prev.filter(s => s.id !== spot.id));
        load();
      },
    });
  };

  const cards = [
    ["Users", stats?.total], ["Spots", stats?.spots],
    ["Bookings", stats?.bookings], ["Owners", stats?.owners],
  ];

  const uq = userQuery.trim().toLowerCase();
  const filteredUsers = uq
    ? users.filter(u => u.name.toLowerCase().includes(uq) || u.email.toLowerCase().includes(uq) || u.role.toLowerCase().includes(uq))
    : users;

  const sq = spotQuery.trim().toLowerCase();
  const filteredSpots = sq
    ? spots.filter(s => s.name.toLowerCase().includes(sq) || s.owner.toLowerCase().includes(sq) || s.type.toLowerCase().includes(sq))
    : spots;

  return (
    <div className="ps-screen-min-h" data-testid={TID.adminDashboard} style={{ background: COLORS.g50, fontFamily: fontB }}>
      <div style={{ background: COLORS.navy, padding: "24px 20px 20px", color: "white" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
          <div>
            <div style={{ fontSize: 13, color: "rgba(255,255,255,0.6)" }}>🛡️ Admin console</div>
            <div style={{ fontFamily: fontD, fontSize: 22, fontWeight: 700 }}>{user.name}</div>
          </div>
          <button onClick={onLogout} title="Sign out" aria-label="Sign out" data-testid={TID.signOut} style={{ background: "rgba(255,255,255,0.1)", border: "none", borderRadius: 10, padding: 10, cursor: "pointer" }}>
            <Icon name="logout" size={20} color="white" />
          </button>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 10 }}>
          {cards.map(([label, value]) => (
            <div key={label} data-testid={TID.adminStat} style={{ background: "rgba(255,255,255,0.08)", borderRadius: 10, padding: "14px 10px", textAlign: "center" }}>
              <div style={{ fontFamily: fontD, fontSize: 22, fontWeight: 700, color: COLORS.mint }}>{value ?? "—"}</div>
              <div style={{ fontSize: 11, color: "rgba(255,255,255,0.5)", marginTop: 2 }}>{label}</div>
            </div>
          ))}
        </div>
        <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
          {["users", "spots"].map(t => (
            <button key={t} onClick={() => setTab(t)} data-testid={t === "users" ? TID.adminTabUsers : TID.adminTabSpots} style={{
              padding: "8px 16px", borderRadius: 99, border: "none", fontFamily: fontB, fontSize: 13, fontWeight: 600,
              background: tab === t ? COLORS.mint : "rgba(255,255,255,0.08)",
              color: tab === t ? COLORS.navy : "rgba(255,255,255,0.6)", cursor: "pointer", textTransform: "capitalize",
            }}>{t}</button>
          ))}
        </div>
      </div>

      <div style={{ padding: 20 }}>
        {err && (
          <div style={{ background: "#FFEBEE", color: COLORS.textError, padding: "12px 14px", borderRadius: 10, fontSize: 13, marginBottom: 16 }}>
            {err} <button onClick={load} style={{ marginLeft: 8, background: "none", border: "none", color: COLORS.textError, fontWeight: 700, textDecoration: "underline", cursor: "pointer" }}>Retry</button>
          </div>
        )}

        {tab === "users" && (
          <>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <div style={{ fontFamily: fontD, fontSize: 16, fontWeight: 600, color: COLORS.navy }}>
                Registered users {!loading && `(${filteredUsers.length}${uq ? ` of ${users.length}` : ""})`}
              </div>
              <Btn size="sm" variant="ghost" onClick={load}>{loading ? "Loading…" : "Refresh"}</Btn>
            </div>
            <Field
              label="Search by name, email or role"
              value={userQuery}
              onChange={e => setUserQuery(e.target.value)}
              placeholder="e.g. owner, priya@..."
              data-testid={TID.adminUserSearch}
            />
            {loading && users.length === 0 && (
              <Skeleton rows={4} label="Loading users…" />
            )}
            {!loading && users.length > 0 && filteredUsers.length === 0 && (
              <div data-testid={TID.adminUsersEmpty} style={{ textAlign: "center", padding: 40, color: COLORS.textTertiary, fontSize: 14 }}>
                No users match "{userQuery}".
              </div>
            )}
            {filteredUsers.map(u => (
              <div key={u.id} data-testid={TID.adminUserRow} {...record(RECORD_ATTR.user, u.id)} style={{ display: "flex", alignItems: "center", gap: 12, padding: 14, borderRadius: 12, border: `1px solid ${COLORS.g200}`, marginBottom: 10, background: COLORS.white }}>
                <div style={{ width: 42, height: 42, borderRadius: "50%", background: `linear-gradient(135deg, ${COLORS.blue}, ${COLORS.teal})`, color: "white", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700, fontSize: 15, fontFamily: fontD, flexShrink: 0 }}>
                  {u.name.charAt(0).toUpperCase()}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={{ fontSize: 14, fontWeight: 600, color: COLORS.navy }}>{u.name}</span>
                    <Badge color={ROLE_BADGE[u.role] || "gray"}>{u.role}</Badge>
                  </div>
                  <div style={{ fontSize: 12, color: COLORS.textSecondary, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{u.email}</div>
                  <div style={{ fontSize: 11, color: COLORS.textTertiary, marginTop: 2 }}>#{u.id} · joined {u.created_at?.split(" ")[0]}</div>
                  <div style={{ display: "flex", gap: 6, marginTop: 8, alignItems: "center" }}>
                    <select
                      value={u.role}
                      onChange={e => changeRole(u, e.target.value)}
                      disabled={roleBusy === u.id}
                      aria-label={`Role for ${u.name}`}
                      data-testid={TID.adminUserRole}
                      style={{ padding: "5px 8px", borderRadius: 7, border: `1px solid ${COLORS.g300}`, fontFamily: fontB, fontSize: 12, cursor: roleBusy === u.id ? "wait" : "pointer", background: COLORS.white, opacity: roleBusy === u.id ? 0.6 : 1 }}
                    >
                      {["driver", "owner", "admin"].map(r => <option key={r} value={r}>{r}</option>)}
                    </select>
                    <button
                      onClick={() => removeUser(u)}
                      disabled={roleBusy === u.id}
                      aria-label={`Delete user ${u.name}`}
                      data-testid={TID.adminUserDelete}
                      style={{ padding: "5px 10px", borderRadius: 7, border: `1px solid ${COLORS.red}`, background: COLORS.white, color: COLORS.textError, fontFamily: fontB, fontSize: 12, fontWeight: 600, cursor: "pointer" }}
                    >
                      Delete
                    </button>
                    {u.id === user.id && (
                      <span style={{ fontSize: 11, color: COLORS.textTertiary }}>you</span>
                    )}
                  </div>
                </div>
              </div>
            ))}
            <div style={{ fontSize: 11, color: COLORS.textSecondary, marginTop: 4, lineHeight: 1.5 }}>
              The server blocks changing your own role, deleting your own
              account, and removing the last admin — so you can't lock
              yourself out.
            </div>
          </>
        )}

        {tab === "spots" && (
          <>
            <div style={{ fontFamily: fontD, fontSize: 16, fontWeight: 600, color: COLORS.navy, marginBottom: 12 }}>
              All listings {!loading && `(${filteredSpots.length}${sq ? ` of ${spots.length}` : ""})`}
            </div>
            <Field
              label="Search by name, owner or type"
              value={spotQuery}
              onChange={e => setSpotQuery(e.target.value)}
              placeholder="e.g. Covered, Lakshmi..."
              data-testid={TID.adminSpotSearch}
            />
            {loading && spots.length === 0 && (
              <Skeleton rows={4} label="Loading listings…" />
            )}
            {!loading && spots.length > 0 && filteredSpots.length === 0 && (
              <div data-testid={TID.adminSpotsEmpty} style={{ textAlign: "center", padding: 40, color: COLORS.textTertiary, fontSize: 14 }}>
                No listings match "{spotQuery}".
              </div>
            )}
            {filteredSpots.map(s => (
              <div key={s.id} data-testid={TID.adminSpotRow} {...record(RECORD_ATTR.spot, s.id)} style={{ display: "flex", gap: 12, padding: 14, borderRadius: 12, border: `1px solid ${COLORS.g200}`, marginBottom: 10, background: COLORS.white }}>
                <img src={s.photo} onError={onPhotoError} alt={`${s.type} parking at ${s.name}`} loading="lazy" style={{ width: 62, height: 50, borderRadius: 9, objectFit: "cover", flexShrink: 0, background: COLORS.g100 }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <span style={{ fontSize: 14, fontWeight: 600, color: COLORS.navy }}>{s.name}</span>
                    {s.verified ? <Badge color="green">Verified</Badge> : <Badge color="orange">Pending</Badge>}
                  </div>
                  <div style={{ fontSize: 12, color: COLORS.textSecondary }}>{s.owner} · {s.type} · ₹{s.price}/hr</div>
                  <div style={{ fontSize: 11, color: COLORS.textTertiary }}>
                    {s.lat.toFixed(4)}, {s.lng.toFixed(4)} · {s.reviews > 0 ? `★ ${s.rating}` : "no reviews"}
                  </div>
                  <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
                    {/* Labels name the spot so screen readers (and tests)
                        can tell one row's buttons from another's. */}
                    <button
                      onClick={() => toggleVerified(s)}
                      disabled={verifyBusy === s.id}
                      aria-label={`${s.verified ? "Unverify" : "Verify"} ${s.name}`}
                      data-testid={TID.adminSpotVerify}
                      style={{
                        padding: "5px 10px", borderRadius: 7, border: `1px solid ${s.verified ? COLORS.g300 : COLORS.textSuccess}`,
                        background: COLORS.white, color: s.verified ? COLORS.g700 : COLORS.textSuccess,
                        fontFamily: fontB, fontSize: 12, fontWeight: 600, cursor: verifyBusy === s.id ? "wait" : "pointer",
                        opacity: verifyBusy === s.id ? 0.6 : 1,
                      }}
                    >
                      {verifyBusy === s.id ? "…" : s.verified ? "Unverify" : "Verify"}
                    </button>
                    <button
                      onClick={() => removeSpot(s)}
                      aria-label={`Delete ${s.name}`}
                      data-testid={TID.adminSpotDelete}
                      style={{ padding: "5px 10px", borderRadius: 7, border: `1px solid ${COLORS.red}`, background: COLORS.white, color: COLORS.textError, fontFamily: fontB, fontSize: 12, fontWeight: 600, cursor: "pointer" }}
                    >
                      Delete
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </>
        )}
      </div>
      {confirmDialog}
    </div>
  );
};

// ─── MAIN APP ───────────────────────────────────────────
export default function App() {
  // Restored from localStorage on first render, so a page reload doesn't
  // kick you out and there's no signed-out flash before it loads.
  const [session, setSession] = useState(api.loadSession);
  const [authNotice, setAuthNotice] = useState("");
  // Set when the page was opened by scanning a booking's QR code. Read
  // from the URL on first render rather than in an effect, so a scan never
  // flashes the sign-in screen on its way to the pass.
  const [passToken, setPassToken] = useState(
    () => new URLSearchParams(window.location.search).get("pass") ?? ""
  );

  // Set when the page was opened from a password-reset email. Read from
  // the URL on first render for the same reason as the pass token above.
  const [resetToken, setResetToken] = useState(
    () => new URLSearchParams(window.location.search).get("reset") ?? ""
  );
  // Shown on the sign-in screen after a reset, so the user lands there
  // knowing it worked.
  const [resetDone, setResetDone] = useState(false);

  const handleLogin = (s) => { api.saveSession(s); setSession(s); };
  const handleLogout = () => { api.clearSession(); setSession(null); };

  // Signed out after ten idle minutes, with the reason on the sign-in screen.
  const handleIdle = useCallback(() => {
    api.clearSession();
    setSession(null);
    setAuthNotice("You were signed out after 10 minutes of inactivity. Please sign in again.");
  }, []);
  useIdleLogout(Boolean(session), handleIdle);

  // Any 401 from anywhere in the app means the session is gone. Sign out
  // and say why, instead of leaving the user on a screen whose data will
  // never load.
  useEffect(() => {
    api.onUnauthorized((message) => {
      api.clearSession();
      setSession(null);
      setAuthNotice(message);
    });
    return () => api.onUnauthorized(null);
  }, []);

  // The OAuth callback sends the browser back here with either a one-time
  // handoff code or an error message. Both are stripped from the URL so a
  // reload can't replay them.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get("oauth");
    const error = params.get("oauth_error");
    if (!code && !error) return;

    const clean = () => window.history.replaceState({}, "", window.location.pathname);

    if (error) {
      setAuthNotice(error);
      clean();
      return;
    }

    let cancelled = false;
    api.exchangeOAuthCode(code)
      .then(s => { if (!cancelled) handleLogin(s); })
      .catch(e => { if (!cancelled) setAuthNotice(e.message); })
      .finally(clean);

    return () => { cancelled = true; };
  }, []);

  // Ahead of the sign-in gate on purpose. A scanned pass has to render for
  // whoever is holding the phone, account or not — the server decides how
  // much of the booking they see. Signing in is only needed to confirm an
  // arrival, and the owner will already have a session for that.
  if (passToken) {
    return (
      <PassScreen
        passToken={passToken}
        authToken={session?.token}
        onExit={() => {
          // Drop the parameter as we leave, so Back and reload land on the
          // app rather than replaying the scan.
          window.history.replaceState({}, "", window.location.pathname);
          setPassToken("");
        }}
      />
    );
  }

  // Also ahead of the sign-in gate: the emailed link must open the reset
  // form whether or not a stale session is sitting in localStorage. When
  // the reset finishes, any such session is dropped so the user lands on
  // the sign-in screen and uses the new password.
  if (resetToken) {
    return (
      <ResetPasswordScreen
        token={resetToken}
        onDone={(outcome) => {
          window.history.replaceState({}, "", window.location.pathname);
          if (outcome === "reset") {
            api.clearSession();
            setSession(null);
            setResetDone(true);
          }
          setResetToken("");
        }}
      />
    );
  }

  if (!session) {
    return (
      <AuthScreen
        onLogin={handleLogin}
        notice={authNotice}
        onDismissNotice={() => setAuthNotice("")}
        initialSuccess={resetDone ? "Password updated. Sign in with your new password." : undefined}
      />
    );
  }

  const { user, token } = session;
  if (user.role === "admin") return <AdminDashboard user={user} token={token} onLogout={handleLogout} />;
  if (user.role === "owner") return <OwnerDashboard user={user} token={token} onLogout={handleLogout} />;
  return (
    <DriverHome
      user={user}
      token={token}
      onLogout={handleLogout}
      // Editing the email reissues the token, so the session must be replaced.
      onSession={handleLogin}
    />
  );
}
