import { XRSupportInfo } from '../types/ar';

export async function checkWebXRSupport(): Promise<XRSupportInfo> {
  if (typeof window === 'undefined') {
    return {
      status: 'unsupported',
      headline: 'Browser environment unavailable',
      detail: 'WebXR requires an active mobile browser window.',
      recommendations: ['Open this page on a supported mobile browser.'],
    };
  }

  if (!window.isSecureContext) {
    return {
      status: 'insecure',
      headline: 'HTTPS connection required',
      detail:
        'WebXR camera and spatial tracking only run in a secure HTTPS context.',
      recommendations: [
        'Open the hosted HTTPS URL instead of an insecure HTTP address.',
      ],
    };
  }

  const nav = navigator as Navigator & {
    xr?: XRSystem;
  };

  if (!nav.xr) {
    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);
    return {
      status: 'unsupported',
      headline: 'WebXR is not available in this browser',
      detail: isIOS
        ? 'Safari on iOS does not currently support WebXR immersive-ar sessions natively.'
        : 'This browser does not expose the navigator.xr WebXR API.',
      recommendations: isIOS
        ? [
            'Use an ARCore-compatible Android device with Google Chrome.',
            'Or open in a WebXR-capable iOS browser such as WebXR Viewer.',
          ]
        : [
            'Open this app in Google Chrome on an ARCore-supported Android phone.',
            'Ensure WebXR is not disabled in browser flags or permissions.',
          ],
    };
  }

  try {
    const supported = await nav.xr.isSessionSupported('immersive-ar');
    if (!supported) {
      return {
        status: 'unsupported',
        headline: 'Immersive AR is not supported on this device',
        detail:
          'Your browser has WebXR, but this device or browser profile does not support immersive-ar camera passthrough and hit testing.',
        recommendations: [
          'Use Google Chrome on an ARCore-supported Android phone.',
          'Install or update Google Play Services for AR if prompted.',
          'Desktop browsers typically do not support immersive-ar without an XR emulator.',
        ],
      };
    }

    return {
      status: 'supported',
      headline: 'WebXR AR Ready',
      detail:
        'Your device supports immersive camera AR and real-world surface hit testing.',
      recommendations: [],
    };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Unable to query WebXR capabilities.';
    return {
      status: 'unsupported',
      headline: 'WebXR check failed',
      detail: message,
      recommendations: [
        'Reload the page and verify camera/XR permissions are allowed.',
      ],
    };
  }
}

export function formatWebXRError(err: unknown): string {
  if (err instanceof DOMException) {
    switch (err.name) {
      case 'NotAllowedError':
        return 'Camera or AR access was denied. Please grant camera permissions in your browser settings and try again.';
      case 'NotSupportedError':
        return 'Immersive AR or surface hit-testing is not supported on this device/browser.';
      case 'NotFoundError':
        return 'No compatible AR camera or spatial tracking hardware was found.';
      case 'SecurityError':
        return 'AR session blocked by browser security policy. Ensure the app is loaded over HTTPS with XR permissions enabled.';
      case 'InvalidStateError':
        return 'An AR session could not be started right now. Please close other AR tabs and try again.';
      case 'AbortError':
        return 'AR session startup was cancelled before tracking initialized.';
      default:
        return err.message || `AR error (${err.name}).`;
    }
  }

  if (err instanceof Error) {
    return err.message;
  }

  return 'An unexpected error occurred while starting the WebXR AR session.';
}
