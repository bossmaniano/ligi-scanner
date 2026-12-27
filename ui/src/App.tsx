import { useCallback, useEffect, useRef, useState } from 'react';

/* ------------------------------------------------------------------ */
/* Local API types (mirror src/extract/types.ts; ui/ stays independent) */
/* ------------------------------------------------------------------ */

export type Side = 'home' | 'away';

export type ScanStatus = 'ok' | 'needs_crop' | 'low_confidence' | 'failed' | 'needs_review';

export interface BBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RawTextItem {
  text: string;
  confidence: number | null;
  bbox: BBox | null;
}

export interface OcrBlock {
  id: string;
  text: string;
  confidence: number | null;
  bbox: BBox | null;
  lines: RawTextItem[];
}

export interface Confidence {
  statsTable: number | null;
  overall: number | null;
}

export interface AdvisoryFlag {
  code:
    | 'score_above_20'
    | 'shots_on_target_gt_shots'
    | 'possession_sum_far_from_100'
    | 'missing_stat';
  severity: 'warning' | 'info';
  message: string;
  side?: Side;
  stat?: string;
  value?: number;
  expected?: number;
}

export interface ScanResult {
  schemaVersion: string;
  status: ScanStatus;
  imagePath: string;
  ocrProvider: string;
  homeStats: Record<string, number | undefined>;
  awayStats: Record<string, number | undefined>;
  confidence: Confidence;
  advisories: AdvisoryFlag[];
  rawText: RawTextItem[];
  rawBlocks: OcrBlock[];
  errors: string[];
  scannedAt: string;
  debug?: DebugInfo | null;
  verification?: VerificationResult | null;
}

export interface VerificationResult {
  verified: boolean;
  decision: 'approve' | 'reject' | 'needs_review';
  flags: AdvisoryFlag[];
  zeroStats: Array<{ stat: string; side: string; value: number }>;
  abnormalStats: Array<{ stat: string; side: string; value: number; reason: string }>;
  statDisagreements: Array<{
    stat: string;
    side: string;
    engineValues: Array<{ engine: string; value: number }>;
    chosenValue: number;
    reason: string;
  }>;
  confidence: number | null;
}

export interface DebugCrop {
  bounds: BBox;
  boundsNormalized: BBox | null;
  dataUrl: string; // data:image/png;base64,...
  size: number;
  ocrText: string;
  ocrConfidence: number | null;
}

export interface DebugInfo {
  scoreBanner: DebugCrop | null;
  tableCrop: DebugCrop | null;
  homeValues: DebugCrop | null;
  awayValues: DebugCrop | null;
  fallback: boolean;
  imageWidth: number | null;
  imageHeight: number | null;
}

interface Health {
  ok: boolean;
  ocrInstalled: boolean;
  message?: string;
}

const STAT_KEYS: readonly string[] = [
  'possession',
  'totalShots',
  'shotsOnTarget',
  'fouls',
  'offsides',
  'cornerKicks',
  'freeKicks',
  'passes',
  'successfulPasses',
  'crosses',
  'interceptions',
  'tackles',
  'saves',
];

const STAT_LABELS: Record<string, string> = {
  possession: 'Possession',
  totalShots: 'Total Shots',
  shotsOnTarget: 'Shots on Target',
  fouls: 'Fouls',
  offsides: 'Offsides',
  cornerKicks: 'Corner Kicks',
  freeKicks: 'Free Kicks',
  passes: 'Passes',
  successfulPasses: 'Successful Passes',
  crosses: 'Crosses',
  interceptions: 'Interceptions',
  tackles: 'Tackles',
  saves: 'Saves',
};

const API_BASE = '/api';

/* ------------------------------------------------------------------ */
/* App                                                                */
/* ------------------------------------------------------------------ */

export default function App() {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [result, setResult] = useState<ScanResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [fixtures, setFixtures] = useState<string[]>([]);
  const [fixtureError, setFixtureError] = useState<string | null>(null);
  const [draftJson, setDraftJson] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [replayMode, setReplayMode] = useState(false);
  const [minStatsForOk, setMinStatsForOk] = useState<number | null>(null);
  const [debugMode, setDebugMode] = useState<boolean>(false);

  const previewRevokeRef = useRef<(() => void) | null>(null);

  /* ------------------------------------------------------------------ */
  /* Health check on mount                                              */
  /* ------------------------------------------------------------------ */
  useEffect(() => {
    let cancelled = false;
    fetch(`${API_BASE}/health`, { cache: 'no-store' })
      .then((res) => res.json().then((body: Health) => ({ ok: res.ok, body })))
      .then(({ ok, body }) => {
        if (cancelled) return;
        if (!ok || !body.ocrInstalled) {
          setError(
            body.message ||
              'OCR backend (tesseract) is not installed. Install tesseract-ocr and start the lab server (`npm run ui:dev`) to scan images.',
          );
        }
      })
      .catch(() => {
        if (cancelled) return;
        setError(
          'Cannot reach the lab dev API at http://localhost:4000. Start it with `npm run ui:dev`, then reload this page.',
        );
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch(`${API_BASE}/fixtures`, { cache: 'no-store' })
      .then((res) => {
        if (!res.ok) throw new Error(`fixtures list failed (${res.status})`);
        return res.json() as Promise<string[]>;
      })
      .then((list) => {
        if (cancelled) return;
        setFixtures(list);
        setFixtureError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setFixtureError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  /* ------------------------------------------------------------------ */
  /* File handling                                                      */
  /* ------------------------------------------------------------------ */
  const revokePreview = useCallback(() => {
    if (previewRevokeRef.current) {
      previewRevokeRef.current();
      previewRevokeRef.current = null;
    }
    setPreview(null);
  }, []);

  const acceptFile = useCallback(
    (f: File | null) => {
      revokePreview();
      setResult(null);
      setError(null);
      setDraftJson('');
      setReplayMode(false);
      if (f === null) {
        setFile(null);
        return;
      }
      setFile(f);
      const isImage = f.type.startsWith('image/');
      if (isImage) {
        const url = URL.createObjectURL(f);
        previewRevokeRef.current = () => URL.revokeObjectURL(url);
        setPreview(url);
      } else {
        setPreview(null);
      }
    },
    [revokePreview],
  );

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      const f = e.dataTransfer.files[0] ?? null;
      acceptFile(f);
    },
    [acceptFile],
  );

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
  }, []);

  const handleInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      acceptFile(e.target.files?.[0] ?? null);
    },
    [acceptFile],
  );

  /* ------------------------------------------------------------------ */
  /* Scanning                                                           */
  /* ------------------------------------------------------------------ */
  const scanFile = useCallback(async (f: File) => {
    setLoading(true);
    setError(null);
    setResult(null);
    setDraftJson('');
    try {
      const form = new FormData();
      form.append('file', f);
      if (minStatsForOk !== null) {
        form.append('minStatsForOk', String(minStatsForOk));
      }
      if (debugMode) {
        form.append('debug', '1');
      }
      const res = await fetch(`${API_BASE}/scan${debugMode ? '?debug=1' : ''}`, {
        method: 'POST',
        body: form,
      });
      const body = (await res.json()) as ScanResult | { error: string };
      if (!res.ok || 'error' in body) {
        throw new Error(
          (body as { error?: string }).error ||
            `Scan failed (HTTP ${res.status}).`,
        );
      }
      setResult(body as ScanResult);
      setDraftJson(JSON.stringify(body, null, 2));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [file, minStatsForOk, debugMode]);

  const handleScan = useCallback(() => {
    if (file) scanFile(file);
  }, [file, scanFile]);

  const loadFixture = useCallback(async (name: string) => {
    setLoading(true);
    setError(null);
    setResult(null);
    setDraftJson('');
    try {
      // Preview: fetch the fixture image.
      const imgRes = await fetch(`${API_BASE}/fixtures/${encodeURIComponent(name)}`, {
        cache: 'no-store',
      });
      if (!imgRes.ok) throw new Error(`Could not load fixture image (${imgRes.status})`);
      const blob = await imgRes.blob();
      const fixtureFile = new File([blob], name, { type: blob.type ?? 'image/png' });
      acceptFile(fixtureFile);

      // Result: scan the server-side fixture path directly.
      const scanRes = await fetch(`${API_BASE}/scan-fixture`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: name, minStatsForOk, debug: debugMode }),
      });
      const body = (await scanRes.json()) as ScanResult | { error: string };
      if (!scanRes.ok || 'error' in body) {
        throw new Error((body as { error?: string }).error || `Fixture scan failed (${scanRes.status}).`);
      }
      setResult(body as ScanResult);
      setDraftJson(JSON.stringify(body, null, 2));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [acceptFile]);

  const copyDraft = useCallback(async () => {
    if (!draftJson) return;
    try {
      await navigator.clipboard.writeText(draftJson);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard unavailable; fall through.
    }
  }, [draftJson]);

  const handleReplayJson = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const f = e.target.files?.[0] ?? null;
      if (!f) return;
      if (!f.name.toLowerCase().endsWith('.json')) {
        setError('Please upload a JSON file.');
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(reader.result as string);
          if (!parsed || typeof parsed !== 'object' || typeof (parsed as ScanResult).status !== 'string') {
            throw new Error('Not a valid ScanResult JSON.');
          }
          revokePreview();
          setFile(null);
          setPreview(null);
          setError(null);
          setResult(null);
          setDraftJson('');
          setResult(parsed as ScanResult);
          setDraftJson(JSON.stringify(parsed, null, 2));
          setReplayMode(true);
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Failed to parse replay JSON.');
        }
      };
      reader.onerror = () => setError('Failed to read replay JSON file.');
      reader.readAsText(f);
    },
    [revokePreview],
  );

  /* ------------------------------------------------------------------ */
  /* Debug rendering                                                    */
  /* ------------------------------------------------------------------ */

  const DEBUG_REGIONS: ReadonlyArray<{
    key: 'scoreBanner' | 'tableCrop' | 'homeValues' | 'awayValues';
    label: string;
    color: string;
  }> = [
    { key: 'scoreBanner', label: 'Score banner', color: '#38bdf8' },
    { key: 'tableCrop', label: 'Stats table', color: '#22c55e' },
    { key: 'homeValues', label: 'Home column', color: '#f59e0b' },
    { key: 'awayValues', label: 'Away column', color: '#fb7185' },
  ];

  function renderDebugOverlays(debug: DebugInfo) {
    return DEBUG_REGIONS.map(({ key, label, color }) => {
      const crop = debug[key];
      const normalized = crop?.boundsNormalized ?? null;
      if (normalized === null) return null;
      const pixel = crop!.bounds;
      return (
        <div
          key={label}
          className="debug-overlay"
          role="region"
          aria-label={label}
          title={`${label} — ${pixel.x}, ${pixel.y}, ${pixel.width}×${pixel.height} px`}
          style={{
            position: 'absolute',
            left: `${normalized.x * 100}%`,
            top: `${normalized.y * 100}%`,
            width: `${normalized.width * 100}%`,
            height: `${normalized.height * 100}%`,
            border: `2px dashed ${color}`,
            backgroundColor: `${color}1a`,
            boxSizing: 'border-box',
            pointerEvents: 'none',
          }}
        >
          <span
            style={{
              position: 'absolute',
              left: '4px',
              bottom: '4px',
              fontSize: 11,
              fontWeight: 700,
              color: '#ffffff',
              backgroundColor: `${color}cc`,
              borderRadius: '3px',
              padding: '1px 6px',
            }}
          >
            {label}
          </span>
        </div>
      );
    });
  }

  function renderDebugCrops(debug: DebugInfo) {
    return DEBUG_REGIONS.map(({ key, label, color }) => {
      const crop = debug[key];
      return (
        <figure key={label} className="debug-crop-card" aria-label={`Debug crop: ${label}`}>
          <figcaption className="debug-crop-label" style={{ color }}>
            {label}
          </figcaption>
          {crop === null ? (
            <p className="muted">Not detected</p>
          ) : (
            <>
              <img
                className="debug-crop-img"
                src={crop.dataUrl}
                alt={`${label} crop, ${crop.bounds.width}×${crop.bounds.height} px`}
                loading="lazy"
                style={{
                  width: '100%',
                  height: 'auto',
                  display: 'block',
                  border: '1px solid var(--panel-border)',
                  borderRadius: '4px',
                  background: '#0b1120',
                }}
              />
              <div className="debug-crop-read">
                <h4>OCR read from crop</h4>
                <pre className="debug-crop-text">
                  {crop.ocrText ? escapeHtml(crop.ocrText) : '• (no text read)'}
                </pre>
                <p className="muted">
                  confidence {formatConf(crop.ocrConfidence)} · {crop.size} bytes ·
                  {crop.bounds.width}×{crop.bounds.height} px
                </p>
              </div>
            </>
          )}
        </figure>
      );
    });
  }

  /* ------------------------------------------------------------------ */
  /* Render                                                             */
  /* ------------------------------------------------------------------ */
  return (
    <div className="app">
      <header className="app-header">
        <h1>eFootball Full Time — Scanner Inspector</h1>
        <p>Local-only dev UI. Upload a screenshot to run the scanner and inspect the draft payload.</p>
      </header>

      {error && (
        <div className="banner error" role="alert" aria-live="polite">
          <span role="img" aria-label="error">⚠️</span>
          {error}
        </div>
      )}
      {replayMode && (
        <div className="banner" style={{ background: '#1e3a5c', borderColor: '#38bdf8', color: '#bfdbfe' }} role="status" aria-live="polite">
          <span role="img" aria-label="replay">🔁</span>
          Replay mode — displaying a saved ScanResult JSON (no OCR performed). Upload a new image to scan.
        </div>
      )}

      <div className="toolbar">
        {copied && (
          <span className="toast" role="status" aria-live="polite">
            Draft JSON copied to clipboard
          </span>
        )}
        <button
          className="btn btn-primary"
          onClick={copyDraft}
          disabled={!draftJson}
          aria-label="Copy draft JSON to clipboard"
        >
          {copied ? 'Copied!' : 'Copy Draft JSON'}
        </button>
        <button
          className={debugMode ? 'btn btn-primary btn-small' : 'btn btn-outline btn-small'}
          onClick={() => setDebugMode((d) => !d)}
          aria-pressed={debugMode}
          aria-label={debugMode ? 'Disable debug crop inspection mode' : 'Enable debug crop inspection mode'}
          title="Toggle debug crop inspection mode"
        >
          {debugMode ? 'Debug: on' : 'Debug'}
        </button>
      </div>

      <div className="main">
        {/* Upload / preview */}
        <section className="panel upload">
          <h2>Upload File</h2>
          <div
            className={`dropzone ${file ? 'has-file' : ''}`}
            onDrop={handleDrop}
            onDragOver={handleDragOver}
            onDragLeave={(e) => e.preventDefault()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                document.getElementById('file-input')?.click();
              }
            }}
            aria-label="Drop a file here or click to browse"
          >
            <input
              id="file-input"
              type="file"
              accept="*"
              onChange={handleInputChange}
              hidden
            />
            {file ? (
              <>
                <button className="btn btn-outline btn-small" onClick={() => acceptFile(null)} aria-label="Remove file">
                  Change file
                </button>
                {file?.type.startsWith('image/') && (
                  <img className="preview" src={preview ?? undefined} alt="Uploaded file preview" />
                )}
                <p className="muted">{file.name} · {Math.round(file.size / 1024)} KB</p>
                <label className="control-row">
                  <span>Min stats for "ok":</span>
                  <input
                    type="number"
                    min="1"
                    max="13"
                    value={minStatsForOk ?? ''}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setMinStatsForOk(Number.isFinite(v) ? v : null);
                    }}
                    placeholder="13 (all)"
                    aria-label="Minimum stats for ok status"
                  />
                </label>
                <button className="btn btn-primary" onClick={handleScan} disabled={loading} aria-label="Scan uploaded file">
                  {loading ? 'Scanning…' : 'Scan File'}
                </button>
              </>
            ) : (
              <>
                <span role="img" aria-label="upload">📤</span>
                <p>Drag &amp; drop an eFootball <b>Full Time</b> file here, or click to browse.</p>
                {fixtureError === null && fixtures.length > 0 && (
                  <>
                    <p className="muted">Or load a fixture:</p>
                    <div className="fixture-list">
                      {fixtures.map((name) => (
                        <button
                          key={name}
                          className="btn btn-outline btn-small fixture-chip"
                          onClick={() => loadFixture(name)}
                          disabled={loading}
                          aria-label={`Load fixture ${name}`}
                        >
                          {name}
                        </button>
                      ))}
                    </div>
                  </>
                )}
                {fixtureError && <p className="muted error-text">Fixture list unavailable: {fixtureError}</p>}
              </>
            )}
          </div>
          <div className="muted" style={{ marginTop: 12 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, cursor: 'pointer' }}>
              Replay saved JSON:
              <input type="file" accept=".json" onChange={handleReplayJson} style={{ marginLeft: 6 }} />
            </label>
            <p className="muted" style={{ fontSize: 11, marginTop: 4 }}>
              Load a previously exported ScanResult JSON to inspect it without OCR.
            </p>
          </div>
        </section>

        {/* Results */}
        {result && (
          <>
            <section className="panel results">
            <h2>Scan Result <span className={`badge status-${result.status}`}>{result.status}</span></h2>
            <div className="result-grid">
              <div className="col score">
                <h3>13-Row Stats Table</h3>
                <table>
                  <thead>
                    <tr>
                      <th>Stat</th>
                      <th>Home</th>
                      <th>Away</th>
                    </tr>
                  </thead>
                  <tbody>
                    {STAT_KEYS.map((key) => (
                      <tr key={key}>
                        <td>{STAT_LABELS[key]}</td>
                        <td>{result.homeStats[key] ?? '–'}</td>
                        <td>{result.awayStats[key] ?? '–'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="col confidence">
                <h3>Confidence</h3>
                <p>Stats table: {formatConf(result.confidence.statsTable)}</p>
                <p>Overall: {formatConf(result.confidence.overall)}</p>
              </div>
            </div>

            {/* Advisories (recommendations only — non-blocking) */}
            <div className="advisories">
              <h3>Recommendations ({result.advisories.length})</h3>
              {result.advisories.length === 0 ? (
                <p className="muted">None — no recommendations.</p>
              ) : (
                <ul>
                  {result.advisories.map((flag, i) => (
                    <li key={i} className={`flag flag-${flag.severity}`}>
                      <strong>{flag.code}</strong>{' '}
                      {flag.message}
                      {flag.value !== undefined && flag.expected !== undefined && (
                        <span className="muted"> (got {flag.value}, expected ~{flag.expected})</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Verification */}
            {result.verification && (
              <div className="verification">
                <h3>
                  Verification{' '}
                  <span className={`badge status-${result.verification.decision}`}>
                    {result.verification.decision}
                  </span>
                </h3>
                <p className="muted">
                  Verified: {result.verification.verified ? 'Yes' : 'No'} ·{' '}
                  Confidence: {result.verification.confidence === null ? 'n/a' : (result.verification.confidence * 100).toFixed(0) + '%'}
                </p>
                {result.verification.statDisagreements.length > 0 && (
                  <>
                    <h4>Engine disagreements — why consensus was not reached</h4>
                    <ul>
                      {result.verification.statDisagreements.map((d, i) => (
                        <li key={i} className="disagreement">
                          <strong>{d.stat} ({d.side})</strong>: {d.reason}
                        </li>
                      ))}
                    </ul>
                    <p className="muted">
                      The scanner engines did not agree on these values. The image is held for re-verification —
                      review the disagreement reasons above before approving.
                    </p>
                  </>
                )}
                {result.verification.abnormalStats.length > 0 && (
                  <>
                    <h4>Abnormalities</h4>
                    <ul>
                      {result.verification.abnormalStats.map((a, i) => (
                        <li key={i} className="abnormal">
                          <strong>{a.stat} ({a.side})</strong>: {a.value} — {a.reason}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
                {result.verification.statDisagreements.length === 0 && result.verification.abnormalStats.length === 0 && (
                  <p className="muted">No disagreements or abnormalities detected.</p>
                )}
              </div>
            )}

            {/* Raw OCR */}
            <div className="raw-ocr">
              <h3>Raw OCR / Detected Text</h3>
              <p className="muted">
                {result.rawBlocks.length} block(s) / {result.rawText.length} line(s) ·{' '}
                {result.errors.length ? `Errors: ${result.errors.join('; ')}` : 'No errors'}
              </p>
              <div className="blocks">
                {result.rawBlocks.map((block) => (
                  <div key={block.id} className="block">
                    <div className="block-text">{escapeHtml(block.text)}</div>
                    <div className="block-meta">
                      conf {formatConf(block.confidence)} ·
                      {block.bbox ? `[${block.bbox.x},${block.bbox.y},${block.bbox.width}x${block.bbox.height}]` : 'no bbox'}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="actions">
              <button className="btn btn-primary" onClick={copyDraft} aria-label="Copy draft JSON to clipboard">
                {copied ? 'Copied!' : 'Copy Draft JSON'}
              </button>
            </div>
          </section>

            {result.debug !== null && result.debug !== undefined && (
              <section className="panel debug">
                <h2>Debug Crop Inspection</h2>
                {result.debug.fallback ? (
                  <div
                    className="banner"
                    style={{
                      background: '#5b21b6',
                      borderColor: '#a78bfa',
                      color: '#ede9fe',
                    }}
                    role="status"
                    aria-live="polite"
                  >
                    <span role="img" aria-label="warning">⚠️</span>
                    <strong>Full-frame fallback.</strong> ROI detection did not find a usable score banner or stats table, so the whole image was sent to OCR. The original preview is shown below; there are no crop overlays or crop previews.
                  </div>
                ) : (
                  <p className="muted">
                    ROI regions detected — color-coded overlays on the preview,
                    with each exact preprocessed crop beside the OCR text read
                    from that crop.
                  </p>
                )}
                {preview !== null ? (
                  <div
                    className="debug-preview"
                    role="region"
                    aria-label="Screenshot preview with debug ROI overlays"
                  >
                    <img
                      className="preview"
                      src={preview}
                      alt="Uploaded screenshot with debug bounding-box overlays"
                    />
                    {!result.debug.fallback && renderDebugOverlays(result.debug)}
                  </div>
                ) : (
                  <p className="muted">
                    No image preview available in replay mode.
                  </p>
                )}
                {!result.debug.fallback && (
                  <div className="debug-crops">
                    <h3>Debug Crops</h3>
                    <p className="muted">
                      Exact preprocessed buffers sent to OCR (PNG data URLs),
                      beside the raw text OCR read from each crop.
                    </p>
                    <div className="debug-crop-strip">
                      {renderDebugCrops(result.debug)}
                    </div>
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </div>

      <footer className="app-footer">
        <p>
          Local-only inspector for the Ligi Full Time scanner.{' '}
          <a href="/api/health" target="_blank" rel="noopener noreferrer">Check API health</a>
        </p>
      </footer>

      <style>
        {`
          :root {
            --bg: #0f172a;
            --panel: #1e293b;
            --panel-border: #334155;
            --text: #f1f5f9;
            --muted: #94a3b8;
            --accent: #38bdf8;
            --accent-hover: #7dd3fc;
            --status-ok: #22c55e;
            --status-needs-crop: #f59e0b;
            --status-low-confidence: #f59e0b;
            --status-failed: #ef4444;
            --error-bg: #7f1d1d;
            --error-text: #fecaca;
          }
          * { box-sizing: border-box; margin: 0; padding: 0; }
          body, input, button, table, select, textarea {
            font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif;
            font-size: 14px;
            color: var(--text);
            background: var(--bg);
          }
          .app { max-width: 1100px; margin: 0 auto; padding: 24px; }
          .app-header { margin-bottom: 16px; padding-bottom: 12px; border-bottom: 1px solid var(--panel-border); }
          .app-header h1 { font-size: 20px; letter-spacing: -0.2px; margin-bottom: 4px; }
          .app-header p { color: var(--muted); font-size: 13px; }
          .app-footer { margin-top: 32px; padding-top: 14px; border-top: 1px solid var(--panel-border); color: var(--muted); font-size: 12px; text-align: center; }
          .app-footer a { color: var(--accent); text-decoration: underline; }

          .banner { padding: 10px 14px; border-radius: 8px; margin-bottom: 14px; display: flex; align-items: center; gap: 10px; font-size: 13px; }
          .banner.error { background: var(--error-bg); color: var(--error-text); border: 1px solid #dc2626; }

          .toolbar { display: flex; gap: 8px; margin-bottom: 16px; flex-wrap: wrap; align-items: center; }
          .toast { font-size: 12px; color: var(--status-ok); background: rgba(34,197,94,0.15); padding: 4px 10px; border-radius: 20px; border: 1px solid var(--status-ok); }
          .btn { display: inline-flex; align-items: center; gap: 6px; padding: 8px 14px; border: 1px solid var(--panel-border); border-radius: 8px; background: var(--panel); color: var(--text); cursor: pointer; font-size: 13px; }
          .btn:hover { border-color: var(--accent); }
          .btn:disabled { opacity: 0.5; cursor: not-allowed; }
          .btn-primary { background: var(--accent); color: #022c3a; border-color: var(--accent); font-weight: 600; }
          .btn-primary:hover { background: var(--accent-hover); }
          .btn-outline { background: transparent; }
          .btn-small { padding: 6px 10px; font-size: 12px; }
          .btn-primary.btn-small { color: #022c3a; }

          .main { display: grid; grid-template-columns: 340px 1fr; gap: 16px; align-items: start; }
          @media (max-width: 900px) { .main { grid-template-columns: 1fr; } }

          .panel { background: var(--panel); border: 1px solid var(--panel-border); border-radius: 10px; padding: 16px; }
          .panel h2 { font-size: 16px; margin-bottom: 12px; display: flex; align-items: center; gap: 8px; }
          .panel h3 { font-size: 14px; margin: 14px 0 8px; color: var(--muted); }
          .muted { color: var(--muted); font-size: 12px; }
          .muted.error-text { color: var(--error-text); }

          .dropzone { border: 2px dashed var(--panel-border); border-radius: 10px; padding: 26px 18px; text-align: center; cursor: pointer; transition: border-color 0.2s, background 0.2s; }
          .dropzone:hover, .dropzone.has-file { border-color: var(--accent); background: rgba(56,189,248,0.04); }
          .dropzone.has-file { border-style: solid; }
          .dropzone [role="button"] { cursor: pointer; text-align: left; }
          .preview { margin: 12px 0; max-width: 100%; max-height: 220px; border-radius: 6px; border: 1px solid var(--panel-border); background: #0b1120; }
          .fixture-list { display: flex; flex-direction: column; gap: 6px; margin-top: 10px; }
          .fixture-chip { text-align: left; justify-content: flex-start; }

          .results { display: contents; }
          .result-grid { display: grid; grid-template-columns: 1fr 1fr 170px; gap: 14px; }
          @media (max-width: 640px) { .result-grid { grid-template-columns: 1fr; } }
          .col { display: flex; flex-direction: column; gap: 8px; }
          .score-pair { display: flex; align-items: center; justify-content: center; gap: 10px; margin-top: 10px; font-size: 42px; font-weight: 700; letter-spacing: -1px; }
          .score-cell { min-width: 70px; text-align: center; }
          .score-dash { color: var(--muted); }
          table { width: 100%; border-collapse: collapse; font-size: 13px; }
          th { text-align: left; color: var(--muted); font-weight: 600; padding: 6px 4px; border-bottom: 1px solid var(--panel-border); }
          td { padding: 6px 4px; border-bottom: 1px solid #263449; }
          .badge { font-size: 11px; padding: 2px 8px; border-radius: 10px; color: #fff; font-weight: 700; text-transform: uppercase; letter-spacing: 0.4px; }
          .badge.ok { background: var(--status-ok); }
          .badge.needs_crop, .badge.low_confidence { background: var(--status-needs-crop); }
          .badge.failed { background: var(--status-failed); }

          .advisories { border: 1px solid var(--panel-border); border-radius: 8px; padding: 10px 12px; margin-top: 12px; background: #0f172a; }
          .advisories h3 { margin-top: 0; margin-bottom: 8px; font-size: 14px; color: var(--muted); }
          .advisories ul { list-style: disc inside; padding-left: 0; color: var(--text); }
          .advisories li { margin-bottom: 6px; font-size: 13px; line-height: 1.45; }
          .advisories li .muted { font-size: 11.5px; }
          .flag { display: flex; align-items: baseline; gap: 6px; }
          .flag-warning { color: #fbbf24; }

          .verification { border: 1px solid var(--panel-border); border-radius: 8px; padding: 10px 12px; margin-top: 12px; background: #0f172a; }
          .verification h3 { margin-top: 0; margin-bottom: 8px; font-size: 14px; color: var(--muted); display: flex; align-items: center; gap: 8px; }
          .verification h4 { margin: 12px 0 6px 0; font-size: 13px; color: var(--muted); }
          .verification p.muted { margin: 0 0 10px 0; font-size: 12px; }
          .verification ul { list-style: disc inside; padding-left: 0; color: var(--text); }
          .verification li { margin-bottom: 6px; font-size: 13px; line-height: 1.45; }
          .verification li .muted { font-size: 11.5px; }
          .disagreement { color: #f59e0b; }
          .abnormal { color: #ef4444; }

          .raw-ocr { margin-top: 14px; border: 1px solid var(--panel-border); border-radius: 8px; background: #0b1120; }
          .raw-ocr h3 { margin: 0 0 8px 0; font-size: 14px; color: var(--muted); }
          .raw-ocr p.muted { margin: 0 0 10px 0; font-size: 12px; }
          .blocks { display: flex; flex-direction: column; gap: 6px; padding: 0 12px 12px; font-size: 12px; line-height: 1.4; }
          .block { padding: 6px 8px; border-radius: 6px; background: #111827; border: 1px solid #1e293b; }
          .block-text { font-weight: 600; margin-bottom: 2px; white-space: pre-wrap; word-break: break-all; }
          .block-meta { color: var(--muted); font-size: 11px; }

          .actions { margin-top: 14px; display: flex; gap: 10px; }

          /* Debug crop inspection panel */
          .debug { margin-top: 16px; }
          .debug-preview {
            position: relative;
            display: inline-block;
            line-height: 0;
            margin: 12px 0;
            border: 1px solid var(--panel-border);
            border-radius: 6px;
            background: #0b1120;
            overflow: hidden;
          }
          .debug-preview img {
            display: block;
            max-width: 100%;
            max-height: 420px;
            height: auto;
          }
          .debug-overlay {
            position: absolute;
            box-sizing: border-box;
            pointer-events: none;
          }
          .debug-crops {
            margin-top: 14px;
            border: 1px solid var(--panel-border);
            border-radius: 8px;
            padding: 10px 12px;
            background: #0b1120;
          }
          .debug-crops h3 { margin: 0 0 8px 0; font-size: 14px; color: var(--muted); }
          .debug-crop-strip {
            display: flex;
            gap: 12px;
            overflow-x: auto;
            padding-bottom: 8px;
          }
          .debug-crop-card {
            display: flex;
            flex-direction: column;
            gap: 8px;
            min-width: 180px;
            max-width: 210px;
            flex-shrink: 0;
            border: 1px solid var(--panel-border);
            border-radius: 8px;
            padding: 8px;
            background: #111827;
          }
          .debug-crop-label {
            font-size: 12px;
            font-weight: 700;
            text-align: center;
            margin-bottom: 6px;
          }
          .debug-crop-img {
            width: 100%;
            height: auto;
            border-radius: 4px;
            border: 1px solid #1e293b;
            background: #0b1120;
          }
          .debug-crop-read {
            display: flex;
            flex-direction: column;
            gap: 4px;
            font-size: 11px;
          }
          .debug-crop-text {
            margin: 0;
            font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
            font-size: 11px;
            line-height: 1.4;
            white-space: pre-wrap;
            word-break: break-all;
            background: #0b1120;
            border: 1px solid #1e293b;
            border-radius: 4px;
            padding: 6px 8px;
            max-height: 120px;
            overflow: auto;
          }
        `}
      </style>
    </div>
  );
}

function formatConf(value: number | null): string {
  return value === null ? 'n/a' : (value * 100).toFixed(1) + '%';
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}
