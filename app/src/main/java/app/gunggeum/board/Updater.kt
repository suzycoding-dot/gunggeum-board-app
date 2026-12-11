package app.gunggeum.board

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * 앱을 열 때 GitHub 최신 릴리스를 확인해서, 새 버전이 있으면
 * "업데이트할까요?" → APK 다운로드 → 설치 화면까지 띄워요.
 */
class Updater(private val act: Activity) {
    private val api = "https://api.github.com/repos/suzycoding-dot/gunggeum-board-app/releases/latest"
    private var pendingApk: File? = null
    private var checkedThisLaunch = false

    private fun currentVersion(): Long {
        val pi = act.packageManager.getPackageInfo(act.packageName, 0)
        return if (Build.VERSION.SDK_INT >= 28) pi.longVersionCode else @Suppress("DEPRECATION") pi.versionCode.toLong()
    }

    fun checkOnce() {
        if (checkedThisLaunch) return
        checkedThisLaunch = true
        Thread {
            try {
                val c = URL(api).openConnection() as HttpURLConnection
                c.connectTimeout = 10000; c.readTimeout = 10000
                c.setRequestProperty("Accept", "application/vnd.github+json")
                c.setRequestProperty("User-Agent", "gunggeum-board-app")
                if (c.responseCode != 200) return@Thread
                val j = JSONObject(c.inputStream.bufferedReader().readText())
                c.disconnect()
                val tag = j.optString("tag_name")                 // 예: v1.0.12
                val latest = tag.substringAfterLast('.').toLongOrNull() ?: return@Thread
                if (latest <= currentVersion()) return@Thread
                val assets = j.optJSONArray("assets") ?: return@Thread
                var url: String? = null
                for (i in 0 until assets.length()) {
                    val a = assets.getJSONObject(i)
                    if (a.optString("name").endsWith(".apk")) { url = a.optString("browser_download_url"); break }
                }
                val apkUrl = url ?: return@Thread
                act.runOnUiThread { ask(tag.removePrefix("v"), apkUrl) }
            } catch (_: Exception) { /* 확인 실패는 조용히 넘어가요 */ }
        }.start()
    }

    private fun ask(version: String, url: String) {
        if (act.isFinishing) return
        AlertDialog.Builder(act)
            .setTitle("새 버전이 있어요")
            .setMessage("궁금해요 앱 $version 버전이 나왔어요.\n지금 업데이트할까요?")
            .setPositiveButton("업데이트") { _, _ -> download(url) }
            .setNegativeButton("나중에", null)
            .show()
    }

    private fun download(url: String) {
        val dlg = AlertDialog.Builder(act).setTitle("업데이트 받는 중").setMessage("0%").setCancelable(false).show()
        Thread {
            try {
                val dir = File(act.getExternalFilesDir(null), "updates").apply { mkdirs() }
                dir.listFiles()?.forEach { it.delete() }
                val out = File(dir, "gunggeum-board.apk")
                var link = url
                var conn: HttpURLConnection
                var hops = 0
                while (true) {   // GitHub 다운로드는 다른 주소로 넘겨줘요
                    conn = URL(link).openConnection() as HttpURLConnection
                    conn.instanceFollowRedirects = false
                    conn.connectTimeout = 15000; conn.readTimeout = 30000
                    conn.setRequestProperty("User-Agent", "gunggeum-board-app")
                    val code = conn.responseCode
                    if (code in 300..399 && hops++ < 5) { link = conn.getHeaderField("Location"); conn.disconnect(); continue }
                    if (code != 200) throw Exception("HTTP $code")
                    break
                }
                val total = conn.contentLengthLong
                conn.inputStream.use { inp ->
                    out.outputStream().use { o ->
                        val buf = ByteArray(32 * 1024); var done = 0L; var last = -1
                        while (true) {
                            val n = inp.read(buf); if (n < 0) break
                            o.write(buf, 0, n); done += n
                            if (total > 0) { val pct = (done * 100 / total).toInt(); if (pct != last) { last = pct; act.runOnUiThread { dlg.setMessage("$pct%") } } }
                        }
                    }
                }
                conn.disconnect()
                act.runOnUiThread { dlg.dismiss(); pendingApk = out; install() }
            } catch (e: Exception) {
                act.runOnUiThread {
                    dlg.dismiss()
                    AlertDialog.Builder(act).setTitle("업데이트 실패").setMessage("받는 중 문제가 생겼어요. 인터넷 연결을 확인하고 다음에 다시 해 주세요.").setPositiveButton("확인", null).show()
                }
            }
        }.start()
    }

    /** 설치 권한이 없으면 설정 화면으로 보내고, 돌아오면 onResume에서 다시 시도해요. */
    fun install() {
        val apk = pendingApk ?: return
        if (!act.packageManager.canRequestPackageInstalls()) {
            AlertDialog.Builder(act)
                .setTitle("설치 허용이 필요해요")
                .setMessage("다음 화면에서 '이 출처 허용'을 켠 뒤 뒤로 돌아오면 설치가 이어져요.")
                .setPositiveButton("설정 열기") { _, _ ->
                    act.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + act.packageName)))
                }
                .setNegativeButton("취소") { _, _ -> pendingApk = null }
                .show()
            return
        }
        pendingApk = null
        val uri = FileProvider.getUriForFile(act, act.packageName + ".files", apk)
        act.startActivity(Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        })
    }

    fun onResume() {
        if (pendingApk != null && act.packageManager.canRequestPackageInstalls()) install()
    }
}
