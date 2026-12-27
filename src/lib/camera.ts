/**
 * Expense Capture ERP
 * Copyright (c) 2026 Morné Rossouw / Omni-Tech. All rights reserved.
 */

export function isNativeMobile(): boolean {
  return typeof window !== "undefined" && Boolean((window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.());
}

/** True when the browser can open a live camera preview. */
export function isWebCameraSupported(): boolean {
  return typeof navigator !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia);
}

function dataUrlToBlob(dataUrl: string): Blob {
  const [head, body] = dataUrl.split(",");
  const mime = /data:([^;]+)/.exec(head)?.[1] ?? "image/jpeg";
  const bin = atob(body);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

/** Open the phone camera (Android app) and return the photo as a File. */
export async function captureWithPhoneCamera(): Promise<File | null> {
  if (!isNativeMobile()) throw new Error("Phone camera capture is available in the Android app.");
  const { Camera, CameraResultType, CameraSource } = await import("@capacitor/camera");
  // Explicitly request camera permission on Android (Capacitor 7)
  if (isNativeMobile()) {
    try {
      await Camera.requestPermissions();
    } catch {
      // permission already granted or handled by OS
    }
  }
  const photo = await Camera.getPhoto({
    quality: 90,
    allowEditing: false,
    resultType: CameraResultType.DataUrl,
    source: CameraSource.Camera,
    saveToGallery: false,
  });
  if (!photo.dataUrl) return null;
  const blob = dataUrlToBlob(photo.dataUrl);
  const ext = photo.format || "jpeg";
  return new File([blob], `scan-${Date.now()}.${ext}`, { type: blob.type });
}
