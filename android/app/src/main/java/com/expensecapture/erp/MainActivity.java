package com.expensecapture.erp;

import android.content.ContentValues;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.SslErrorHandler;
import android.webkit.WebView;
import android.widget.Toast;

import androidx.core.content.FileProvider;

import com.getcapacitor.BridgeWebViewClient;
import com.getcapacitor.BridgeActivity;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.lang.ref.WeakReference;
import java.util.HashMap;

public class MainActivity extends BridgeActivity {
    private static final String XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    private static final String PREFS = "erp_prefs";
    private static final String KEY_BG_SYNC = "background_sync_enabled";
    private static WeakReference<MainActivity> current = new WeakReference<>(null);
    private final HashMap<String, File> exportedFiles = new HashMap<>();

    public static MainActivity getInstance() {
        return current.get();
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        current = new WeakReference<>(this);
        // Accept the PC app's self-signed HTTPS certificate only for local network hosts.
        getBridge().setWebViewClient(new BridgeWebViewClient(getBridge()) {
            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                if (handler == null) return;
                String host = null;
                try {
                    host = error != null && error.getUrl() != null ? Uri.parse(error.getUrl()).getHost() : null;
                } catch (Exception ignored) {
                    host = null;
                }
                try {
                    if (isPrivateLanHost(host)) {
                        handler.proceed();
                    } else {
                        handler.cancel();
                    }
                } catch (Exception ignored) {
                    try { handler.cancel(); } catch (Exception ignored2) { /* no-op */ }
                }
            }
        });
        getBridge().getWebView().addJavascriptInterface(new ExportBridge(), "ErpAndroid");
    }

    @Override
    protected void onStart() {
        super.onStart();
        stopService(new Intent(this, LanSyncService.class));
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().resumeTimers();
        }
    }

    @Override
    protected void onStop() {
        super.onStop();
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        if (prefs.getBoolean(KEY_BG_SYNC, false)) {
            try {
                Intent intent = new Intent(this, LanSyncService.class);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    startForegroundService(intent);
                } else {
                    startService(intent);
                }
                if (getBridge() != null && getBridge().getWebView() != null) {
                    getBridge().getWebView().resumeTimers();
                }
            } catch (Exception ignored) {
                // Android may block a background service start. Normal sync still runs while the app is open.
            }
        }
    }

    @Override
    public void onDestroy() {
        if (current.get() == this) current = new WeakReference<>(null);
        super.onDestroy();
    }

    /** Called by LanSyncService to run a LAN sync inside the existing WebView. */
    public void runBackgroundSync() {
        runOnUiThread(() -> {
            try {
                if (getBridge() != null && getBridge().getWebView() != null) {
                    getBridge().getWebView().evaluateJavascript(
                        "window.__erpBackgroundSync && window.__erpBackgroundSync();", null);
                }
            } catch (Exception ignored) {
                // The WebView may be gone if the app was closed.
            }
        });
    }

    private static boolean isPrivateLanHost(String host) {
        if (host == null || host.isEmpty()) return false;
        if (host.equals("localhost") || host.equals("127.0.0.1")) return true;
        String[] parts = host.split("\\.");
        if (parts.length != 4) return false;
        try {
            int a = Integer.parseInt(parts[0]);
            int b = Integer.parseInt(parts[1]);
            if (a == 10) return true;
            if (a == 192 && b == 168) return true;
            if (a == 172 && b >= 16 && b <= 31) return true;
            if (a == 169 && b == 254) return true;
            return false;
        } catch (NumberFormatException e) {
            return false;
        }
    }

    private static String escapeJson(String value) {
        if (value == null) return "";
        return value.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", " ").replace("\r", " ");
    }

    private class ExportBridge {
        @JavascriptInterface
        public void setBackgroundSyncEnabled(boolean enabled) {
            SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
            prefs.edit().putBoolean(KEY_BG_SYNC, enabled).apply();
            if (!enabled) {
                stopService(new Intent(MainActivity.this, LanSyncService.class));
            }
        }

        @JavascriptInterface
        public String saveExcel(String fileName, String base64) {
            try {
                String safe = fileName == null ? "expense-register.xlsx" : fileName.replaceAll("[^A-Za-z0-9._-]", "_");
                if (!safe.toLowerCase().endsWith(".xlsx")) safe += ".xlsx";
                byte[] bytes = Base64.decode(base64, Base64.DEFAULT);

                File dir = new File(getExternalFilesDir(null), "exports");
                if (!dir.exists()) dir.mkdirs();
                File file = new File(dir, safe);
                try (FileOutputStream out = new FileOutputStream(file)) {
                    out.write(bytes);
                }
                exportedFiles.put(safe, file);

                // Also place a copy in the public Downloads folder on Android 10 and newer.
                String location = null;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Downloads.DISPLAY_NAME, safe);
                    values.put(MediaStore.Downloads.MIME_TYPE, XLSX_MIME);
                    values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Expense Capture ERP");
                    Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (uri != null) {
                        try (OutputStream out = getContentResolver().openOutputStream(uri)) {
                            if (out != null) out.write(bytes);
                        }
                        location = "Downloads/Expense Capture ERP/" + safe;
                    }
                }
                if (location == null) {
                    location = "Android/data/" + getPackageName() + "/files/exports/" + safe;
                }
                return "{\"ok\":true,\"path\":\"" + escapeJson(location) + "\"}";
            } catch (Exception e) {
                return "{\"ok\":false,\"error\":\"" + escapeJson(e.getMessage() == null ? "Could not save the Excel file." : e.getMessage()) + "\"}";
            }
        }

        @JavascriptInterface
        public String openExcel(String fileName) {
            try {
                String safe = fileName == null ? "" : fileName.replaceAll("[^A-Za-z0-9._-]", "_");
                File file = exportedFiles.get(safe);
                if (file == null || !file.exists()) {
                    File dir = new File(getExternalFilesDir(null), "exports");
                    file = new File(dir, safe);
                }
                if (!file.exists()) {
                    return "{\"ok\":false,\"error\":\"The Excel file was not found on this phone.\"}";
                }
                final Uri uri = FileProvider.getUriForFile(MainActivity.this, getPackageName() + ".fileprovider", file);
                final Intent intent = new Intent(Intent.ACTION_VIEW);
                intent.setDataAndType(uri, XLSX_MIME);
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                runOnUiThread(() -> {
                    try {
                        startActivity(Intent.createChooser(intent, "Open Excel file"));
                    } catch (Exception ex) {
                        Toast.makeText(MainActivity.this, "No app can open Excel files.", Toast.LENGTH_LONG).show();
                    }
                });
                return "{\"ok\":true}";
            } catch (Exception e) {
                return "{\"ok\":false,\"error\":\"" + escapeJson(e.getMessage() == null ? "Could not open the Excel file." : e.getMessage()) + "\"}";
            }
        }
    }
}
