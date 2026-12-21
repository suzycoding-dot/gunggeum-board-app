package app.gunggeum.board

import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

object Latest {
    /** 마지막 활동: 시각(ms), 어느 질문(postId), 종류("post"/"comment") */
    data class Info(val at: Long, val postId: String, val kind: String)

    /** 확인에 실패하면 null */
    fun fetch(): Info? = try {
        val c = URL(Config.LATEST_URL).openConnection() as HttpURLConnection
        c.connectTimeout = 10000; c.readTimeout = 10000
        c.setRequestProperty("Accept", "application/json")
        try {
            if (c.responseCode != 200) null
            else {
                val j = JSONObject(c.inputStream.bufferedReader().readText())
                Info(j.optLong("latest", 0L), j.optString("postId", ""), j.optString("kind", ""))
            }
        } finally { c.disconnect() }
    } catch (e: Exception) { null }
}
