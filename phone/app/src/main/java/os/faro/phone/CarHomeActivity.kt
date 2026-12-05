package os.faro.phone

import android.app.Activity
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle

/**
 * Faro as the car tablet's home screen (only when the owner turns it on in the app's settings):
 * the home button always comes back to Faro's car view, as in a car's own screen.
 *
 * It only passes on to Faro and closes: a home screen cannot share the screen with another app,
 * Faro in its own window can (maps on one side, the call on the other).
 */
class CarHomeActivity : Activity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val base = Prefs.url(this)?.let { Uri.parse(it).host }
        val open = Intent(this, FaroWebActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        if (base != null) open.data = Uri.parse("https://$base/faro/?car=1")
        open.putExtra(FaroWebActivity.EXTRA_CAR, true)
        startActivity(open)
        finish()
        overridePendingTransition(0, 0)
    }

    companion object {
        private fun component(c: Context) = ComponentName(c, CarHomeActivity::class.java)

        /** Whether Faro is offered as a home screen (the owner still picks it in Android's settings). */
        fun offered(c: Context): Boolean =
            c.packageManager.getComponentEnabledSetting(component(c)) == PackageManager.COMPONENT_ENABLED_STATE_ENABLED

        fun offer(c: Context, on: Boolean) {
            c.packageManager.setComponentEnabledSetting(
                component(c),
                if (on) PackageManager.COMPONENT_ENABLED_STATE_ENABLED else PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                PackageManager.DONT_KILL_APP,
            )
        }

        /** Whether Faro is the home screen right now. */
        fun isHome(c: Context): Boolean {
            val home = c.packageManager.resolveActivity(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME), PackageManager.MATCH_DEFAULT_ONLY)
            return home?.activityInfo?.packageName == c.packageName
        }
    }
}
