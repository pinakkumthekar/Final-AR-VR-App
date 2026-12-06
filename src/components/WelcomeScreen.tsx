import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Compass,
  Download,
  Gamepad2,
  Loader2,
  MoreHorizontal,
  Printer,
  QrCode,
  Users,
  X,
} from 'lucide-react';
import {
  downloadQRCodePng,
  generateQRCodePngDataUrl,
} from '../ar/qrCodeGenerator';
import {
  AUTHORIZED_QR_CODE_VALUE,
  QR_MARKER_SIZE_METERS,
} from '../config/qrConfig';
import { XRSupportInfo } from '../types/ar';
import { LegoBrandMark } from './LegoBrandMark';
import { SpaceshipPreviewCanvas } from './SpaceshipPreviewCanvas';

interface WelcomeScreenProps {
  supportInfo: XRSupportInfo;
  isStarting: boolean;
  errorMessage: string | null;
  onStartAR: () => void;
  onRecheckSupport: () => void;
}

export function WelcomeScreen({
  supportInfo,
  isStarting,
  errorMessage,
  onStartAR,
  onRecheckSupport,
}: WelcomeScreenProps) {
  const isSupported = supportInfo.status === 'supported';
  const isChecking = supportInfo.status === 'checking';
  const [qrPreviewUrl, setQrPreviewUrl] = useState<string | null>(null);
  const [downloadingQr, setDownloadingQr] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    let active = true;
    void generateQRCodePngDataUrl(AUTHORIZED_QR_CODE_VALUE).then((url) => {
      if (active) setQrPreviewUrl(url);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleDownloadQr = async () => {
    setDownloadingQr(true);
    try {
      await downloadQRCodePng(AUTHORIZED_QR_CODE_VALUE);
    } finally {
      setDownloadingQr(false);
    }
  };

  const markerCm = Math.round(QR_MARKER_SIZE_METERS * 100);

  return (
    <div className="relative flex h-[100dvh] w-full flex-col overflow-hidden bg-[#FAF9F6] text-[#111111]">
      {/* 1. Compact BrickShip Header + Discreet Secondary Menu Trigger */}
      <header className="flex shrink-0 items-center justify-between px-5 py-3 pt-[max(12px,env(safe-area-inset-top))] sm:px-8">
        <div className="flex items-center gap-2.5">
          <LegoBrandMark size="md" />
          <span className="font-display text-lg font-bold tracking-tight whitespace-nowrap text-[#111111]">
            BrickShip
          </span>
        </div>

        <button
          type="button"
          onClick={() => setMenuOpen(true)}
          aria-label="QR Code & Device Info"
          title="QR Code & Device Info"
          className="flex h-10 w-10 items-center justify-center rounded-full border border-black/10 bg-[#F0EFEC] text-[#111111]/75 transition-colors hover:bg-white hover:text-[#111111] active:scale-95"
        >
          <MoreHorizontal className="h-5 w-5" />
        </button>
      </header>

      {/* Main Simplified Vertical Layout */}
      <main className="mx-auto flex w-full max-w-3xl flex-1 min-h-0 flex-col items-center gap-3.5 px-5 pt-1 pb-[max(16px,env(safe-area-inset-bottom))] sm:gap-4 sm:px-8 sm:pb-6">
        {/* 2. Short Heading */}
        <h1 className="font-display max-w-xl shrink-0 text-center text-2xl leading-tight font-bold tracking-tight text-balance text-[#111111] sm:text-3xl lg:text-4xl">
          Bring Your Brick Spaceship to Life{' '}
          <span className="inline-block rounded-lg bg-[#FFED00] px-2 py-0.5 text-[#111111] shadow-[0_2px_0_rgba(17,17,17,0.14)]">
            in AR.
          </span>
        </h1>

        {/* 3. Interactive 3D Spaceship Model (Main Visual Focus) */}
        <section className="lego-stud-grid relative w-full flex-1 min-h-[220px] overflow-hidden rounded-3xl border border-black/8 bg-[#F0EFEC]">
          <SpaceshipPreviewCanvas />
        </section>

        {/* Essential permission / error messages shown ONLY when required */}
        {errorMessage && (
          <div
            role="alert"
            className="w-full max-w-lg shrink-0 rounded-2xl border border-[#E3000B]/30 bg-[#E3000B]/10 px-3.5 py-2.5 text-xs leading-snug text-[#8A0007]"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#E3000B]" />
              <span className="font-medium">{errorMessage}</span>
            </div>
          </div>
        )}

        {!isChecking && !isSupported && !errorMessage && (
          <div
            role="status"
            className="flex w-full max-w-lg shrink-0 items-center justify-between gap-2 rounded-2xl border border-amber-500/30 bg-amber-50 px-3.5 py-2 text-xs text-[#111111]"
          >
            <div className="flex min-w-0 items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
              <span className="truncate font-medium">{supportInfo.headline}</span>
            </div>
            <button
              type="button"
              onClick={onRecheckSupport}
              className="shrink-0 font-bold text-[#E3000B] hover:underline whitespace-nowrap"
            >
              Re-check
            </button>
          </div>
        )}

        {/* 4. Two Compact Side-by-Side Game Mode Cards */}
        <div
          className="grid w-full max-w-lg shrink-0 grid-cols-2 gap-3"
          role="group"
          aria-label="Play mode selection"
        >
          <button
            type="button"
            aria-pressed="true"
            className="flex flex-col justify-between gap-2 rounded-2xl border border-[#111111]/20 bg-[#FFED00] p-3.5 text-left text-[#111111] shadow-[0_3px_0_rgba(17,17,17,0.16)]"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-white/80 text-[#111111]">
                <Gamepad2 className="h-4 w-4" />
              </span>
              <CheckCircle2 className="h-4 w-4 text-[#111111]" aria-hidden="true" />
            </div>
            <div>
              <p className="font-display text-sm font-bold leading-tight text-[#111111]">
                Solo Play
              </p>
              <p className="text-xs font-medium text-[#111111]/75">
                Explore &amp; Fly
              </p>
            </div>
          </button>

          <div
            aria-disabled="true"
            className="flex cursor-not-allowed flex-col justify-between gap-2 rounded-2xl border border-black/10 bg-[#F0EFEC] p-3.5 text-left text-[#111111]/75 select-none"
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-white/80 text-[#111111]/65">
                <Users className="h-4 w-4" />
              </span>
              <span className="rounded-md border border-black/10 bg-[#FAF9F6] px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-[#111111]/70 whitespace-nowrap">
                Coming Soon
              </span>
            </div>
            <div>
              <p className="font-display text-sm font-bold leading-tight text-[#111111]/85">
                Battle Mode
              </p>
              <p className="text-xs font-medium text-[#111111]/55">
                Multiplayer
              </p>
            </div>
          </div>
        </div>

        {/* 5. Primary LEGO Red Start AR Experience CTA */}
        <div className="w-full max-w-lg shrink-0">
          <button
            type="button"
            onClick={onStartAR}
            disabled={isStarting || isChecking || !isSupported}
            className={`flex h-13 w-full items-center justify-center gap-2 rounded-2xl px-6 font-display text-base font-bold tracking-wide transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E3000B] ${
              isSupported && !isChecking
                ? 'bg-[#E3000B] text-white shadow-[0_4px_0_#A60008] hover:bg-[#CC000A] active:translate-y-0.5 active:shadow-[0_2px_0_#A60008]'
                : 'cursor-not-allowed border border-black/10 bg-[#F0EFEC] text-[#111111]/45'
            }`}
          >
            {isStarting ? (
              <>
                <Loader2 className="h-5 w-5 animate-spin" />
                <span>Starting AR Camera...</span>
              </>
            ) : isChecking ? (
              <>
                <Loader2 className="h-5 w-5 animate-spin" />
                <span>Checking WebXR Support...</span>
              </>
            ) : isSupported ? (
              <>
                <span>Start AR Experience</span>
                <ArrowUpRight className="h-5 w-5" />
              </>
            ) : (
              <span>WebXR AR Unavailable on This Device</span>
            )}
          </button>
        </div>
      </main>

      {/* Discreet Secondary Menu Modal (QR Download, Instructions & Device Status) */}
      {menuOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="QR Code and Setup Menu"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/35 p-4 backdrop-blur-xs sm:items-center"
          onClick={() => setMenuOpen(false)}
        >
          <div
            className="w-full max-w-md space-y-4 rounded-3xl border border-black/12 bg-[#FAF9F6] p-5 text-[#111111] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <LegoBrandMark size="sm" />
                <h2 className="font-display text-base font-bold text-[#111111]">
                  Launch Marker &amp; Setup
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                aria-label="Close menu"
                className="flex h-9 w-9 items-center justify-center rounded-full border border-black/10 bg-[#F0EFEC] text-[#111111] hover:bg-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Printable QR Code Card */}
            <div className="flex items-center gap-3.5 rounded-2xl border border-black/10 bg-[#F0EFEC] p-3.5">
              <div className="h-20 w-20 shrink-0 overflow-hidden rounded-xl border border-black/10 bg-white p-1.5 shadow-xs">
                {qrPreviewUrl ? (
                  <img
                    src={qrPreviewUrl}
                    alt={`QR code for ${AUTHORIZED_QR_CODE_VALUE}`}
                    className="h-full w-full object-contain"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-[#111111]/40">
                    <Loader2 className="h-5 w-5 animate-spin" />
                  </div>
                )}
              </div>

              <div className="min-w-0 flex-1 space-y-2">
                <div>
                  <p className="text-xs font-bold text-[#111111]">
                    Launch Marker QR Code
                  </p>
                  <p className="font-mono-tabular truncate text-[11px] text-[#111111]/60">
                    {AUTHORIZED_QR_CODE_VALUE} &middot; {markerCm}&times;
                    {markerCm} cm
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleDownloadQr}
                  disabled={downloadingQr}
                  className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-black/12 bg-white px-3.5 text-xs font-semibold text-[#111111] shadow-xs transition-all hover:bg-[#FFED00] active:scale-[0.98]"
                >
                  <Download className="h-3.5 w-3.5 text-[#111111]" />
                  <span>
                    {downloadingQr ? 'Generating PNG...' : 'Download QR PNG'}
                  </span>
                </button>
              </div>
            </div>

            {/* 3-step concise instructions */}
            <div className="grid grid-cols-3 gap-2.5 border-y border-black/10 py-3 text-xs">
              <div className="space-y-1">
                <div className="flex items-center gap-1.5 font-bold text-[#111111]">
                  <Printer className="h-3.5 w-3.5 text-[#111111]" />
                  <span>1. Print QR</span>
                </div>
                <p className="leading-snug text-[#111111]/65">
                  {markerCm} &times; {markerCm} cm flat on table
                </p>
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-1.5 font-bold text-[#111111]">
                  <QrCode className="h-3.5 w-3.5 text-[#E3000B]" />
                  <span>2. Scan</span>
                </div>
                <p className="leading-snug text-[#111111]/65">
                  Lock launch marker
                </p>
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-1.5 font-bold text-[#111111]">
                  <Gamepad2 className="h-3.5 w-3.5 text-[#0891B2]" />
                  <span>3. Fly</span>
                </div>
                <p className="leading-snug text-[#111111]/65">
                  Spawn &amp; fly anywhere
                </p>
              </div>
            </div>

            {/* WebXR Capability Status */}
            <div className="rounded-2xl border border-black/10 bg-[#F0EFEC] p-3.5">
              <div className="flex items-start gap-3">
                {isChecking ? (
                  <Loader2 className="mt-0.5 h-5 w-5 shrink-0 animate-spin text-[#0891B2]" />
                ) : isSupported ? (
                  <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
                ) : (
                  <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                )}

                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-bold text-[#111111]">
                      {supportInfo.headline}
                    </p>
                    {!isChecking && !isSupported && (
                      <button
                        type="button"
                        onClick={onRecheckSupport}
                        className="shrink-0 text-xs font-bold text-[#E3000B] hover:underline whitespace-nowrap"
                      >
                        Re-check
                      </button>
                    )}
                  </div>
                  <p className="text-xs leading-relaxed text-[#111111]/70">
                    {supportInfo.detail}
                  </p>
                  {supportInfo.recommendations.length > 0 && (
                    <ul className="mt-2 space-y-1 border-t border-black/10 pt-2 text-xs text-[#111111]/65">
                      {supportInfo.recommendations.map((tip) => (
                        <li key={tip} className="flex items-start gap-1.5">
                          <Compass className="mt-0.5 h-3 w-3 shrink-0 text-[#111111]/55" />
                          <span>{tip}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
