/**
 * Expense Capture ERP
 * Copyright (c) 2026 Morné Rossouw / Omni-Tech. All rights reserved.
 */

import { useEffect, useRef, useState } from "react";
import { Camera, LoaderCircle, X } from "lucide-react";

interface Props {
  onCapture: (file: File) => void;
  onClose: () => void;
}

function cameraErrorText(err: unknown): string {
  const name = err instanceof DOMException ? err.name : err instanceof Error ? err.name : "";
  if (name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError") {
    return "Camera access is blocked here. Allow camera access, or use Add files instead.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError" || name === "OverconstrainedError") {
    return "No camera was found on this device. Use Add files instead.";
  }
  if (name === "NotReadableError") {
    return "The camera is busy in another app. Close it and try again.";
  }
  return err instanceof Error && err.message ? err.message : "Camera capture failed. Use Add files instead.";
}

/** Live camera preview for web browsers and the preview panel. */
export default function CameraDialog({ onCapture, onClose }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const md = navigator.mediaDevices;
    if (!md || typeof md.getUserMedia !== "function") {
      setError("Camera capture is not supported in this browser. Use Add files instead.");
      setStarting(false);
      return;
    }
    (async () => {
      try {
        const stream = await md.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" } } });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play().catch(() => undefined);
        }
        if (!cancelled) setStarting(false);
      } catch (err) {
        if (!cancelled) {
          setError(cameraErrorText(err));
          setStarting(false);
        }
      }
    })();
    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  function takePhoto() {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      setError("Could not capture this photo. Use Add files instead.");
      return;
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          setError("Could not capture this photo. Use Add files instead.");
          return;
        }
        onCapture(new File([blob], `scan-${Date.now()}.jpg`, { type: "image/jpeg" }));
        onClose();
      },
      "image/jpeg",
      0.92,
    );
  }

  return (
    <div className="modal-overlay" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal camera-modal" role="dialog" aria-modal="true" aria-label="Scan with camera">
        <button className="modal-close icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button>
        <div className="camera-stage">
          {error ? (
            <div className="preview-empty"><Camera size={30} /><span>{error}</span></div>
          ) : (
            <video ref={videoRef} playsInline muted autoPlay aria-label="Camera preview" />
          )}
        </div>
        <div className="camera-actions">
          {error ? (
            <button className="btn btn-ghost" onClick={onClose}>Close</button>
          ) : (
            <>
              <button className="btn btn-primary" onClick={takePhoto} disabled={starting}>
                {starting ? <LoaderCircle size={17} className="spin" /> : <Camera size={17} />}
                Take photo
              </button>
              <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
