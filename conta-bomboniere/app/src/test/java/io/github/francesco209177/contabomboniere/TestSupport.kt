package io.github.francesco209177.contabomboniere

import androidx.test.espresso.IdlingPolicies
import java.util.concurrent.TimeUnit

/** Se la schermata non si ferma mai, la prova fallisce dopo 15 secondi invece che dopo 60. */
internal fun failFastWhenNotIdle() {
    IdlingPolicies.setMasterPolicyTimeout(15, TimeUnit.SECONDS)
}
