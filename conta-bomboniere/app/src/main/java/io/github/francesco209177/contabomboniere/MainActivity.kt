package io.github.francesco209177.contabomboniere

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import io.github.francesco209177.contabomboniere.ui.BomboniereApp
import io.github.francesco209177.contabomboniere.ui.BomboniereTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        setContent {
            BomboniereTheme {
                BomboniereApp()
            }
        }
    }
}
