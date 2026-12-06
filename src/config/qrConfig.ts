/**
 * Configurable QR-code spawning & marker pose estimation settings.
 * Change AUTHORIZED_QR_CODE_VALUE to require a different launch marker.
 */
export const AUTHORIZED_QR_CODE_VALUE = 'LEGO_AIRCRAFT_SPAWN_001';

/**
 * Physical side length of the printed QR code in meters, excluding its white quiet-zone border.
 * 10 x 10 cm = 0.10 m.
 */
export const QR_MARKER_SIZE_METERS = 0.1;

/**
 * Initial vertical spawn offset directly above the horizontal QR marker center (meters).
 */
export const AIRCRAFT_SPAWN_VERTICAL_OFFSET_METERS = 0.08;
