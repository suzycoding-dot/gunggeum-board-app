package app.gunggeum.board

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.work.*
import java.util.concurrent.TimeUnit

class BadgeWorker(ctx: Context, params: WorkerParameters) : Worker(ctx, params) {
    override fun doWork(): Result {
        val info = Latest.fetch() ?: return Result.success()
        val latest = info.at
        val prefs = applicationContext.getSharedPreferences(Config.PREFS, Context.MODE_PRIVATE)
        val seen = prefs.getLong(Config.KEY_SEEN, -1L)
        if (seen < 0L) { prefs.edit().putLong(Config.KEY_SEEN, latest).apply(); return Result.success() }
        val notified = prefs.getLong(Config.KEY_NOTIFIED, 0L)
        if (latest > seen && latest > notified) {
            showNew(applicationContext, info.postId, info.kind)
            prefs.edit().putLong(Config.KEY_NOTIFIED, latest).apply()
        }
        return Result.success()
    }

    companion object {
        private const val WORK = "board_new_check"

        fun schedule(ctx: Context) {
            val req = PeriodicWorkRequestBuilder<BadgeWorker>(15, TimeUnit.MINUTES)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build()
            WorkManager.getInstance(ctx).enqueueUniquePeriodicWork(WORK, ExistingPeriodicWorkPolicy.KEEP, req)
        }

        fun ensureChannel(ctx: Context) {
            val nm = ctx.getSystemService(NotificationManager::class.java)
            val ch = NotificationChannel(Config.CHANNEL_ID, "새 글 알림", NotificationManager.IMPORTANCE_DEFAULT)
            ch.description = "새 질문이나 댓글이 올라오면 아이콘에 NEW 표시"
            ch.setShowBadge(true)
            nm.createNotificationChannel(ch)
        }

        const val EXTRA_POST = "postId"

        fun showNew(ctx: Context, postId: String = "", kind: String = "") {
            if (Build.VERSION.SDK_INT >= 33 &&
                ctx.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
            ensureChannel(ctx)
            // 알림을 누르면 그 질문 화면으로 열려요
            val intent = Intent(ctx, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                .putExtra(EXTRA_POST, postId)
            val open = PendingIntent.getActivity(
                ctx, 0, intent,
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            )
            val text = when (kind) {
                "comment" -> "새 댓글이 달렸어요. 눌러서 바로 보기"
                "post" -> "새 질문이 올라왔어요. 눌러서 바로 보기"
                else -> "새 질문이나 댓글이 올라왔어요"
            }
            val n = Notification.Builder(ctx, Config.CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_notify)
                .setContentTitle("NEW · 궁금해요 게시판")
                .setContentText(text)
                .setNumber(1)
                .setBadgeIconType(Notification.BADGE_ICON_SMALL)
                .setContentIntent(open)
                .setAutoCancel(true)
                .build()
            ctx.getSystemService(NotificationManager::class.java).notify(Config.NOTIFY_ID, n)
        }

        fun clear(ctx: Context) {
            ctx.getSystemService(NotificationManager::class.java).cancel(Config.NOTIFY_ID)
        }
    }
}
