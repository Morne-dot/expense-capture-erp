package com.expensecapture.erp;

import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.widget.Toast;

import androidx.core.content.FileProvider;

import com.getcapacitor.BridgeActivity;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.HashMap;

public class MainActivity extends BridgeActivity {
    private static final String XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    private final HashMap<String, File> exportedFiles = new HashMap<>();

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getBridge().getWebView().addJavascriptInterface(new ExportBridge(), "ErpAndroid");
    }

    private static String escapeJson(String value) {
        if (value == null) return "";
        return value.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", " ").replace("\r", " ");
    }

    private class ExportBridge {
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
