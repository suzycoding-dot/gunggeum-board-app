package app.gunggeum.board

import android.app.Activity
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import android.view.ViewGroup
import android.view.WindowInsets
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.core.content.FileProvider
import java.io.File

class MainActivity : Activity() {
    private lateinit var web: WebView
    private val updater by lazy { Updater(this) }

    // 게시판에서 '사진 넣기'를 누르면 갤러리/카메라를 열고, 고른 사진을 게시판에 돌려줘요
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var cameraFile: File? = null
    private var cameraUri: Uri? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        web = WebView(this)
        web.setBackgroundColor(Color.WHITE)
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true      // 닉네임 로그인 정보(localStorage) 유지
            cacheMode = WebSettings.LOAD_DEFAULT
        }
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, req: WebResourceRequest): Boolean {
                val host = req.url.host ?: return false
                if (host.endsWith("gunggeumhaeyo-board.netlify.app")) return false
                startActivity(Intent(Intent.ACTION_VIEW, req.url)) // 바깥 링크는 브라우저로
                return true
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: WebChromeClient.FileChooserParams): Boolean {
                fileCallback?.onReceiveValue(null)
                fileCallback = callback
                return openPhotoPicker(params.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE)
            }
        }
        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#6B6CFF")) // 상태표시줄 뒤 색 (게시판 상단 띠와 같은 계열)
            addView(web, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        }
        // 상태표시줄·내비게이션바·키보드에 가리지 않도록 그만큼 비켜서 그리기
        if (Build.VERSION.SDK_INT >= 30) {
            root.setOnApplyWindowInsetsListener { v, insets ->
                val b = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.ime() or WindowInsets.Type.displayCutout())
                v.setPadding(b.left, b.top, b.right, b.bottom)
                WindowInsets.CONSUMED
            }
        }
        @Suppress("DEPRECATION")
        window.statusBarColor = Color.parseColor("#6B6CFF")
        setContentView(root)
        if (savedInstanceState == null) web.loadUrl(urlFor(intent)) else web.restoreState(savedInstanceState)

        BadgeWorker.ensureChannel(this)
        BadgeWorker.schedule(this)
        if (Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), 1)
        }
        updater.checkOnce()   // 새 버전이 있으면 업데이트할지 물어봐요
    }

    /** 갤러리에서 고르기 + 카메라로 찍기를 함께 보여 줘요 */
    private fun openPhotoPicker(multiple: Boolean): Boolean {
        val pick = Intent(Intent.ACTION_GET_CONTENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "image/*"
            if (multiple) putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
        }
        val chooser = Intent.createChooser(pick, "사진 고르기")
        cameraFile = null; cameraUri = null
        try {
            val dir = File(cacheDir, "camera").apply { mkdirs() }
            dir.listFiles()?.forEach { it.delete() }   // 지난번에 찍은 사진은 이미 올라갔으니 지워요
            val f = File(dir, "photo_" + System.currentTimeMillis() + ".jpg")
            val u = FileProvider.getUriForFile(this, "$packageName.files", f)
            val cam = Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
                putExtra(MediaStore.EXTRA_OUTPUT, u)
                clipData = ClipData.newRawUri("photo", u)
                addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            cameraFile = f; cameraUri = u
            chooser.putExtra(Intent.EXTRA_INITIAL_INTENTS, arrayOf(cam))
        } catch (_: Exception) { /* 카메라 없이 갤러리만 보여 줘요 */ }
        return try {
            startActivityForResult(chooser, REQ_PHOTO)
            true
        } catch (_: Exception) {
            fileCallback = null
            false
        }
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode != REQ_PHOTO) { super.onActivityResult(requestCode, resultCode, data); return }
        val cb = fileCallback ?: return
        fileCallback = null
        val picked = mutableListOf<Uri>()
        if (resultCode == RESULT_OK) {
            val clip = data?.clipData
            if (clip != null) for (i in 0 until clip.itemCount) clip.getItemAt(i).uri?.let { picked.add(it) }
            if (picked.isEmpty()) data?.data?.let { picked.add(it) }
            if (picked.isEmpty()) {
                val f = cameraFile; val u = cameraUri
                if (f != null && u != null && f.exists() && f.length() > 0) picked.add(u)
            }
        }
        cb.onReceiveValue(if (picked.isEmpty()) null else picked.toTypedArray())
    }

    /** 알림에서 열렸으면 그 질문 주소, 아니면 첫 화면 */
    private fun urlFor(i: Intent?): String {
        val id = i?.getStringExtra(BadgeWorker.EXTRA_POST).orEmpty()
        return if (id.matches(Regex("^[A-Za-z0-9]{1,60}$"))) Config.SITE_URL + "#/q/" + id else Config.SITE_URL
    }

    // 앱이 이미 열려 있을 때 알림을 누른 경우
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (!intent.getStringExtra(BadgeWorker.EXTRA_POST).isNullOrEmpty()) web.loadUrl(urlFor(intent))
    }

    override fun onResume() {
        super.onResume()
        updater.onResume()
        // 앱을 열면 NEW 표시를 지우고, 지금까지 본 것으로 기록
        BadgeWorker.clear(this)
        Thread {
            val latest = Latest.fetch()?.at ?: return@Thread
            val prefs = getSharedPreferences(Config.PREFS, Context.MODE_PRIVATE)
            prefs.edit().putLong(Config.KEY_SEEN, latest).putLong(Config.KEY_NOTIFIED, latest).apply()
        }.start()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web.saveState(outState)
    }

    companion object { private const val REQ_PHOTO = 4201 }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (web.canGoBack()) web.goBack() else @Suppress("DEPRECATION") super.onBackPressed()
    }
}
