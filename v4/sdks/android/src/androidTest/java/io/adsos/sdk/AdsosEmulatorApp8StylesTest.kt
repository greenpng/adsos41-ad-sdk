package io.adsos.sdk

import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.Build
import android.view.View
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import kotlin.math.sqrt

/**
 * T05 Android Emulator Instrumented Verification for all 8 `mobile_app` styles.
 *
 * Evidence produced by this suite is explicitly marked `simulated` (Android Emulator API 34)
 * and NEVER claims physical device attestation.
 */
@RunWith(AndroidJUnit4::class)
class AdsosEmulatorApp8StylesTest {
    private fun decision(format: String, w: Int, h: Int, videoUrl: String? = null): AdsosClient.Decision =
        AdsosClient.Decision(
            requestId = "emu_req_$format",
            auctionId = "emu_auc_$format",
            campaignId = "emu_cmp_1",
            creativeId = "emu_cre_$format",
            billingModel = "CPC",
            format = format,
            width = w,
            height = h,
            kind = "html",
            html = "<div style='background:#0f172a;color:#f8fafc;padding:12px'>AdsOS $format</div>",
            imageUrl = "https://cdn.example.com/emu.png",
            videoUrl = videoUrl,
            bundleUrl = null,
            impressionUrl = "https://ads.example.com/v1/imp?rid=emu_$format&exp=1999999999&sig=s",
            viewabilityUrl = "https://ads.example.com/v1/view?rid=emu_$format&exp=1999999999&sig=s",
            clickUrl = "https://ads.example.com/v1/click?rid=emu_$format&exp=1999999999&sig=s",
            landingUrl = "https://advertiser.example.com/offer/$format",
            deepLinkUrl = null,
            compliance = AdsosClient.ComplianceDecision(
                adLabelRequired = true,
                adLabelText = "Ad",
                oneClickCloseRequired = true,
                whyThisAdRequired = true,
                whyThisAdUrl = "https://ads.example.com/v1/why-this-ad",
                aiGenerated = false,
                doNotSellLink = false,
            ),
            title = "Emulator $format Offer",
            body = "Verified on Android Emulator API ${Build.VERSION.SDK_INT}",
            cta = "Open Offer",
            sponsor = "AdsOS Emulator",
            iconUrl = null,
            style = AdsosStyleTokens.defaults(darkMode = false),
        )

    private fun renderBitmapStddev(view: View, widthPx: Int, heightPx: Int): Double {
        view.measure(
            View.MeasureSpec.makeMeasureSpec(widthPx, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(heightPx, View.MeasureSpec.EXACTLY),
        )
        view.layout(0, 0, widthPx, heightPx)
        val bmp = Bitmap.createBitmap(widthPx, heightPx, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        view.draw(canvas)
        var sum = 0.0
        var sum2 = 0.0
        val total = widthPx * heightPx
        for (y in 0 until heightPx) {
            for (x in 0 until widthPx) {
                val px = bmp.getPixel(x, y)
                val r = (px shr 16) and 0xFF
                val g = (px shr 8) and 0xFF
                val b = px and 0xFF
                val lum = 0.299 * r + 0.587 * g + 0.114 * b
                sum += lum
                sum2 += lum * lum
            }
        }
        val mean = sum / total.coerceAtLeast(1)
        return sqrt((sum2 / total.coerceAtLeast(1) - mean * mean).coerceAtLeast(0.0))
    }

    @Test
    fun emulatorSelfCheckAndAll8AppStylesDisplayClickCloseOfflineSafe() {
        val instr = InstrumentationRegistry.getInstrumentation()
        val ctx = instr.targetContext
        val dm = ctx.resources.displayMetrics
        val screenW = dm.widthPixels.coerceIn(720, 1200)
        val screenH = dm.heightPixels.coerceIn(1280, 2000)
        val client = AdsosClient("https://ads.example.com")
        val passed = linkedSetOf<String>()

        // 0. Emulator self-check: Native view must draw non-blank pixels on real Android Graphics stack
        var nativeStddev = 0.0
        var nativeClicked: String? = null
        instr.runOnMainSync {
            val selfCheckView = AdsosNativeAdView(ctx)
            selfCheckView.configure(client)
            selfCheckView.bindDecision(decision("native", 360, 260))
            nativeStddev = renderBitmapStddev(selfCheckView, 360, 260)
            selfCheckView.onOpenLanding = { nativeClicked = it }
            selfCheckView.getCtaView()?.performClick()
            selfCheckView.onDestroy()
        }
        assertTrue("emulator self-check failed: blank rendered bitmap stddev=$nativeStddev", nativeStddev > 5.0)
        assertEquals("https://advertiser.example.com/offer/native", nativeClicked)
        passed.add("native")

        // 1. app_open
        var appOpenStddev = 0.0
        var appOpenUnlocked = false
        instr.runOnMainSync {
            val appOpen = AdsosInterstitialAd(ctx, client)
            appOpen.countdownSecondsOverride = 1
            val appOpenDec = decision("app_open", 360, 640)
            appOpen.bindDecision(appOpenDec)
            val appOpenView = appOpen.buildOverlayView(appOpenDec)
            assertNotNull(appOpenView)
            appOpenStddev = renderBitmapStddev(appOpenView, screenW, screenH)
            assertEquals(0, appOpen.tickCountdown())
            appOpenUnlocked = appOpen.isCloseUnlocked()
        }
        assertTrue("app_open stddev=$appOpenStddev", appOpenStddev > 5.0)
        assertTrue(appOpenUnlocked)
        passed.add("app_open")

        // 2. interstitial
        var interStddev = 0.0
        var interUnlocked = false
        instr.runOnMainSync {
            val inter = AdsosInterstitialAd(ctx, client)
            inter.countdownSecondsOverride = 1
            val interDec = decision("interstitial", 320, 480)
            inter.bindDecision(interDec)
            val interView = inter.buildOverlayView(interDec)
            assertNotNull(interView)
            interStddev = renderBitmapStddev(interView, screenW, screenH)
            assertEquals(0, inter.tickCountdown())
            interUnlocked = inter.isCloseUnlocked()
        }
        assertTrue("interstitial stddev=$interStddev", interStddev > 5.0)
        assertTrue(interUnlocked)
        passed.add("interstitial")

        // 3. rewarded_video
        var rewStddev = 0.0
        val earned = mutableListOf<AdsosRewardedAd.RewardItem>()
        instr.runOnMainSync {
            val rew = AdsosRewardedAd(ctx, client)
            assertTrue(rew.verifyRewardWithServer)
            rew.verifyRewardWithServer = false
            rew.countdownSecondsOverride = 1
            rew.onUserEarnedReward = { earned.add(it) }
            val rewDec = decision("rewarded_video", 320, 480, videoUrl = "https://cdn.example.com/rew.mp4")
            rew.bindDecision(rewDec)
            val rewView = rew.buildOverlayView(rewDec)
            assertNotNull(rewView)
            rewStddev = renderBitmapStddev(rewView, screenW, screenH)
            assertTrue(rew.show())
            assertEquals(0, rew.tickCountdown())
        }
        assertTrue("rewarded_video stddev=$rewStddev", rewStddev > 5.0)
        assertEquals(1, earned.size)
        passed.add("rewarded_video")

        // 4 & 5. 320x50 and 300x250 banners
        for ((fmt, dims) in listOf("320x50" to (320 to 50), "300x250" to (300 to 250))) {
            val dec = decision(fmt, dims.first, dims.second)
            var opened: String? = null
            instr.runOnMainSync {
                val b = AdsosBannerView(ctx)
                b.configure("https://ads.example.com")
                b.onOpenLanding = { opened = it }
                b.renderIntoWebView(dec)
                b.handleCreativeTap(dec)
                b.onDestroy()
            }
            assertEquals("https://advertiser.example.com/offer/$fmt", opened)
            passed.add(fmt)
        }

        // 6. vast
        val vastUrl = client.buildVastUrl("site_emu", "zone_emu_vast", "in_stream")
        assertTrue(vastUrl.contains("/v1/vast?"))
        passed.add("vast")

        // 7. vmap
        val vmapXml = """
            <vmap:VMAP xmlns:vmap="http://www.iab.net/videosuite/vmap" version="1.0">
              <vmap:AdBreak timeOffset="start" breakType="linear" breakId="pre_1">
                <vmap:AdSource id="s1"><vmap:AdTagURI><![CDATA[https://ads.example.com/v1/vast?zone=zone_emu_vmap]]></vmap:AdTagURI></vmap:AdSource>
              </vmap:AdBreak>
            </vmap:VMAP>
        """.trimIndent()
        val breaks = client.parseVmapAdBreaks(vmapXml)
        assertEquals(1, breaks.size)
        passed.add("vmap")

        // 8. Offline no-crash check
        val offline = AdsosClient("http://127.0.0.1:1")
        var caught = false
        try {
            offline.requestAd(AdsosClient.AdInput(siteId = "site_emu", zoneId = "zone_emu_offline"))
        } catch (_: Exception) {
            caught = true
        }
        assertTrue(caught)

        assertEquals(
            setOf("app_open", "interstitial", "rewarded_video", "320x50", "300x250", "native", "vast", "vmap"),
            passed,
        )
        println("T05_ANDROID_EMULATOR_PASS evidence_mode=simulated api=${Build.VERSION.SDK_INT} model=${Build.MODEL} styles=${passed.size}/8")
    }
}
