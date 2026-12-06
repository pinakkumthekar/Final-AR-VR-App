import QRCode from 'qrcode';
import { AUTHORIZED_QR_CODE_VALUE } from '../config/qrConfig';

const HIGH_RES_QR_PX = 1200;

/**
 * Generates a high-resolution (1200x1200) PNG data URL for the authorized QR code
 * with a clean white quiet-zone border suitable for physical printing.
 */
export async function generateQRCodePngDataUrl(
  value: string = AUTHORIZED_QR_CODE_VALUE,
): Promise<string> {
  return QRCode.toDataURL(value, {
    width: HIGH_RES_QR_PX,
    margin: 4,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#000000',
      light: '#FFFFFF',
    },
  });
}

/**
 * Triggers a client-side PNG download of the QR code without using window.open.
 */
export async function downloadQRCodePng(
  value: string = AUTHORIZED_QR_CODE_VALUE,
): Promise<void> {
  const dataUrl = await generateQRCodePngDataUrl(value);
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = `${value}.png`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
