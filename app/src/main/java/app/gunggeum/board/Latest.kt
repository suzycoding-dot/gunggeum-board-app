package app.gunggeum.board

import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

object Latest {
    /** Returns epoch ms of newest post/comment, or null if the check failed. */
    fun fetch(): Long? = try {
        val c = URL(Config.LATEST_URL).openConnection() as HttpURLConnection
        c.connectTimeout = 10000; c.readTimeout = 10000
        c.setRequestProperty("Accept", "application/json")
        try {
            if (c.responseCode != 200) null
            else JSONObject(c.inputStream.bufferedReader().readText()).optLong("latest", 0L)
        } finally { c.disconnect() }
    } catch (e: Exception) { null }
}
