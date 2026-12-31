package hk.personal.buseta;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "ApkUpdater")
public class ApkUpdaterPlugin extends Plugin {

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private volatile File pendingApkFile = null;

    private File getUpdateApkFile() {
        File dir = new File(getContext().getCacheDir(), "updates");
        if (!dir.exists()) {
            dir.mkdirs();
        }
        return new File(dir, "hk-bus-eta-update.apk");
    }

    @PluginMethod
    public void canInstallPackages(PluginCall call) {
        boolean granted = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            granted = getContext().getPackageManager().canRequestPackageInstalls();
        }
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        call.resolve(ret);
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        String urlStr = call.getString("url");
        if (urlStr == null || urlStr.trim().isEmpty()) {
            call.reject("缺少下載連結");
            return;
        }
        if (!urlStr.startsWith("https://github.com/milo0924-apps/hk-bus-eta/")) {
            call.reject("只允許從官方 GitHub Releases 下載更新");
            return;
        }

        executor.execute(() -> {
            HttpURLConnection conn = null;
            File outFile = getUpdateApkFile();
            File partFile = new File(outFile.getParentFile(), "hk-bus-eta-update.apk.part");

            try {
                String currentUrl = urlStr;
                int redirects = 0;
                while (redirects < 8) {
                    URL url = new URL(currentUrl);
                    conn = (HttpURLConnection) url.openConnection();
                    conn.setInstanceFollowRedirects(false);
                    conn.setConnectTimeout(15000);
                    conn.setReadTimeout(30000);
                    conn.setRequestProperty("User-Agent", "HKBusETA-Android-Updater");
                    int code = conn.getResponseCode();
                    if (
                        code == HttpURLConnection.HTTP_MOVED_TEMP ||
                        code == HttpURLConnection.HTTP_MOVED_PERM ||
                        code == HttpURLConnection.HTTP_SEE_OTHER ||
                        code == 307 ||
                        code == 308
                    ) {
                        String loc = conn.getHeaderField("Location");
                        conn.disconnect();
                        if (loc == null || loc.isEmpty()) {
                            throw new Exception("重新導向網址無效");
                        }
                        currentUrl = loc;
                        redirects++;
                        continue;
                    }
                    if (code != HttpURLConnection.HTTP_OK) {
                        throw new Exception("伺服器回應錯誤 HTTP " + code);
                    }
                    break;
                }

                if (conn == null) {
                    throw new Exception("無法連線到下載伺服器");
                }

                long totalBytes = conn.getContentLengthLong();
                if (partFile.exists()) {
                    partFile.delete();
                }

                try (
                    InputStream in = new BufferedInputStream(conn.getInputStream());
                    FileOutputStream out = new FileOutputStream(partFile)
                ) {
                    byte[] buf = new byte[16384];
                    long downloaded = 0;
                    long lastEmitTime = 0;
                    int read;
                    while ((read = in.read(buf)) != -1) {
                        out.write(buf, 0, read);
                        downloaded += read;

                        long now = System.currentTimeMillis();
                        if (now - lastEmitTime >= 150) {
                            lastEmitTime = now;
                            JSObject progress = new JSObject();
                            progress.put("downloadedBytes", downloaded);
                            progress.put("totalBytes", totalBytes);
                            int pct = totalBytes > 0
                                ? (int) Math.min(100, (downloaded * 100L) / totalBytes)
                                : -1;
                            progress.put("percent", pct);
                            notifyListeners("downloadProgress", progress);
                        }
                    }
                    out.flush();

                    JSObject doneProgress = new JSObject();
                    doneProgress.put("downloadedBytes", downloaded);
                    doneProgress.put("totalBytes", totalBytes > 0 ? totalBytes : downloaded);
                    doneProgress.put("percent", 100);
                    notifyListeners("downloadProgress", doneProgress);
                }

                if (outFile.exists()) {
                    outFile.delete();
                }
                if (!partFile.renameTo(outFile)) {
                    throw new Exception("儲存安裝檔失敗");
                }

                pendingApkFile = outFile;
                triggerInstallOrRequestPermission(outFile, call);
            } catch (Exception e) {
                if (partFile.exists()) {
                    partFile.delete();
                }
                call.reject("下載更新失敗：" + e.getMessage());
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
        });
    }

    @PluginMethod
    public void installPendingApk(PluginCall call) {
        File apk = pendingApkFile != null ? pendingApkFile : getUpdateApkFile();
        if (apk == null || !apk.exists() || apk.length() == 0) {
            call.reject("找不到已下載的更新安裝檔，請重新下載");
            return;
        }
        triggerInstallOrRequestPermission(apk, call);
    }

    private void triggerInstallOrRequestPermission(File apkFile, PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            if (!getContext().getPackageManager().canRequestPackageInstalls()) {
                Intent permIntent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES);
                permIntent.setData(Uri.parse("package:" + getContext().getPackageName()));
                permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getActivity().runOnUiThread(() -> getContext().startActivity(permIntent));

                JSObject ret = new JSObject();
                ret.put("status", "permission_required");
                call.resolve(ret);
                return;
            }
        }

        Uri apkUri = FileProvider.getUriForFile(
            getContext(),
            getContext().getPackageName() + ".fileprovider",
            apkFile
        );

        Intent installIntent = new Intent(Intent.ACTION_VIEW);
        installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
        installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        installIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);

        getActivity().runOnUiThread(() -> getContext().startActivity(installIntent));

        JSObject ret = new JSObject();
        ret.put("status", "installing");
        call.resolve(ret);
    }
}
