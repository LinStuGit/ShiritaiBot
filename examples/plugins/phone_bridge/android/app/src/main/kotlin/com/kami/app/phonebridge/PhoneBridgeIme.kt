package com.kami.app.phonebridge

import android.content.Intent
import android.inputmethodservice.InputMethodService
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.LinearLayout

/**
 * Minimal IME whose main purpose is to expose the Phone Bridge settings page
 * from the system keyboard list. It does not replace the user's normal keyboard.
 */
class PhoneBridgeIme : InputMethodService() {
    override fun onCreateInputView(): View {
        val settings = Button(this).apply {
            text = "Phone Bridge 设置"
            setOnClickListener {
                val intent = Intent(this@PhoneBridgeIme, SettingsActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                startActivity(intent)
            }
        }
        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            addView(
                settings,
                LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                ),
            )
        }
    }
}
