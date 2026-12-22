import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { request } from "../../engine/http";

interface Pairing {
  enabled: boolean;
  host?: string | null;
  port?: number;
  token?: string;
  uri?: string | null;
  warning?: string;
  message?: string;
}

/**
 * Phone pairing (ADR-042): the engine's LAN-mode link as a QR code for the Android app, served
 * only to this machine. The token never appears anywhere else.
 */
export function PhonePairing() {
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  const [endpoint, setEndpoint] = useState("");
  const secureUri = (() => {
    if (!pairing?.token || !endpoint.trim()) return null;
    try {
      const url = new URL("https://" + endpoint.trim());
      if (url.username || url.password || url.pathname !== "/" || url.search || url.hash || !url.hostname) return null;
      const params = new URLSearchParams({
        host: url.hostname.replace(/^\[|\]$/g, ""),
        port: url.port || "443",
        tls: "1",
      });
      return "bansayo://pair?" + params.toString() + "#" + encodeURIComponent(pairing.token);
    } catch { return null; }
  })();

  useEffect(() => {
    void request<Pairing>("GET", "/lan/pairing").then((r) => {
      if (r.ok) setPairing(r.data);
      else setError(r.error.message);
    });
  }, []);

  useEffect(() => {
    setQr(null);
    if (!shown || !secureUri) return;
    let active = true;
    void QRCode.toString(secureUri, { type: "svg", margin: 1, width: 220 })
      .then((svg) => { if (active) setQr(svg); })
      .catch(() => { if (active) setError("Could not generate pairing QR."); });
    return () => { active = false; };
  }, [shown, secureUri]);

  return (
    <div className="page-panel-content" aria-label="Phone pairing">
      <h3 className="eyebrow">Phone pairing</h3>
      {error && <p className="subtle">{error}</p>}
      {pairing && !pairing.enabled && <p className="subtle">{pairing.message}</p>}
      {pairing?.enabled && (
        <>
          <p className="subtle">
            Configure a trusted HTTPS gateway first (docs/guides/android-secure-desktop-pairing.md).
            Android rejects unencrypted engine pairing.
          </p>
          <label>
            HTTPS gateway hostname (optional :port)
            <input value={endpoint} placeholder="training.example.com" onChange={(event) => {
              setShown(false); setQr(null); setEndpoint(event.target.value);
            }} />
          </label>
          {!shown ? (
            <button disabled={!secureUri} onClick={() => setShown(true)}>Show secure pairing code</button>
          ) : (
            <>
              {qr && (
                <div
                  role="img"
                  aria-label="Pairing QR code for the Bansayo Android app"
                  style={{ width: 220, height: 220, background: "#fff" }} /* design-tokens: allow (QR codes need a white quiet zone) */
                  // The SVG is generated locally from the engine's pairing link: path data only.
                  dangerouslySetInnerHTML={{ __html: qr }}
                />
              )}
              <dl className="mono">
                <dt>Address</dt>
                <dd>{endpoint}</dd>
                <dt>Transport</dt>
                <dd>HTTPS/WSS</dd>
              </dl>
              <button onClick={() => setShown(false)}>Hide</button>
            </>
          )}
        </>
      )}
    </div>
  );
}
