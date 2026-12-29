package io.adsos.sdk

import android.graphics.drawable.GradientDrawable
import android.view.View
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AdsosCommercialUiTest {
    private fun sampleDecision(
        format: String = "native_widget",
        kind: String = "image",
        style: AdsosStyleTokens? = null,
    ): AdsosClient.Decision = AdsosClient.Decision(
        requestId = "req_ui_1",
        auctionId = "auc_ui_1",
        campaignId = "cmp_ui_1",
        creativeId = "cre_ui_1",
        billingModel = "CPC",
        format = format,
        width = 320,
        height = 50,
        kind = kind,
        html = if (kind == "html") "<div style='background:#0f172a;color:#fff'>Creative</div>" else null,
        imageUrl = "https://cdn.example.com/hero.jpg",
        videoUrl = null,
        bundleUrl = null,
        impressionUrl = "https://ads.example.com/v1/imp?rid=req_ui_1&exp=1999999999&sig=sigimp",
        viewabilityUrl = "https://ads.example.com/v1/view?rid=req_ui_1&exp=1999999999&sig=sigview",
        clickUrl = "https://ads.example.com/v1/click?rid=req_ui_1&exp=1999999999&sig=sigclk",
        landingUrl = "https://advertiser.example.com/offer",
        deepLinkUrl = null,
        compliance = AdsosClient.ComplianceDecision(
            adLabelRequired = true,
            adLabelText = "Ad",
            oneClickCloseRequired = true,
            whyThisAdRequired = true,
            whyThisAdUrl = "https://ads.example.com/v1/why-this-ad?campaign_id=cmp_ui_1",
            aiGenerated = false,
            doNotSellLink = true,
        ),
        title = "Aurora Cloud Storage",
        body = "Fast encrypted cloud backup for mobile teams.",
        cta = "Start Free Trial",
        sponsor = "Aurora Labs",
        iconUrl = "https://cdn.example.com/icon.png",
        style = style,
    )

    @Test
    fun styleTokensParseSanitizeAndBlockOrder() {
        val raw = JSONObject().apply {
            put("style_id", "official-native-editorial-dark")
            put("version", "1.2.0")
            put("schema_version", "adsos.ad-style/v1")
            put("level", "L2")
            put(
                "tokens",
                JSONObject().apply {
                    put("dark_mode", "true")
                    put("bg_color", "#111827")
                    put("text_color", "#f8fafc")
                    put("cta_bg", "#0ea5e9")
                    put("cta_text", "#0f172a")
                    put("cta_label", "Get App")
                    put("border_radius", "16px")
                    put("countdown_seconds", "3")
                    put("evil_inject", "url(javascript:alert(1));color:red")
                },
            )
            put(
                "layout",
                JSONObject().apply {
                    put("direction", "row")
                    put("gap", "12px")
                    put("blocks", JSONArray(listOf("sponsor", "title", "media", "body", "cta", "script_block")))
                },
            )
        }
        val parsed = AdsosStyleTokens.parse(raw)
        assertEquals("official-native-editorial-dark", parsed.styleId)
        assertEquals("L2", parsed.level)
        assertTrue(parsed.darkMode)
        assertEquals("#111827", parsed.bgColor)
        assertEquals("#0EA5E9", parsed.ctaBgColor)
        assertEquals("Get App", parsed.ctaLabel)
        assertEquals(16f, parsed.cornerRadiusDp, 0.01f)
        assertEquals(3, parsed.countdownSeconds)
        assertFalse(parsed.rawTokens.containsKey("evil_inject"))
        assertEquals("row", parsed.layout.direction)
        assertEquals(listOf("sponsor", "title", "media", "body", "cta"), parsed.layout.sanitizedBlockOrder())
        assertTrue(parsed.toCssVariables().contains("--adsos-cta-bg:#0EA5E9;"))

        assertNull(AdsosStyleTokens.sanitizeTokenValue("expression(alert(1))"))
        assertNull(AdsosStyleTokens.sanitizeTokenValue("<script>alert(1)</script>"))
        assertEquals("#AABBCC", AdsosStyleTokens.normalizeHexColor("#abc", "#000000"))
    }

    @Test
    fun bannerViewRendersTranslucentCornerPillAndInFrameFeedbackWithoutRawButton() {
        val app = RuntimeEnvironment.getApplication()
        val banner = AdsosBannerView(app)
        banner.configure("https://ads.example.com")
        val dec = sampleDecision(format = "banner", kind = "html")
        banner.renderIntoWebView(dec)

        val pill = banner.getCompliancePillView()
        assertNotNull(pill)
        assertTrue(pill!!.background is GradientDrawable)

        val closeBtn = banner.getComplianceCloseView()
        assertNotNull(closeBtn)
        assertTrue(closeBtn!!.minimumWidth >= 44)
        assertTrue(closeBtn.minimumHeight >= 44)

        assertNull(banner.getFeedbackOverlayView())
        banner.openFeedbackOverlay(dec)
        assertNotNull(banner.getFeedbackOverlayView())
        banner.closeFeedbackOverlay()
        assertNull(banner.getFeedbackOverlayView())

        banner.onDestroy()
    }

    @Test
    fun nativeAdViewAppliesStyleTokensAndBuildsSafeHtml() {
        val app = RuntimeEnvironment.getApplication()
        val style = AdsosStyleTokens.defaults(darkMode = true).copy(
            ctaBgColor = "#10B981",
            cornerRadiusDp = 16f,
        )
        val dec = sampleDecision(format = "native_widget", kind = "image", style = style)
        val view = AdsosNativeAdView(app)
        view.configure(AdsosClient("https://ads.example.com"))
        var clickedUrl: String? = null
        var feedbackReason: String? = null
        view.onOpenLanding = { clickedUrl = it }
        view.onReportFeedback = { _, reason, _ -> feedbackReason = reason }

        view.bindDecision(dec)
        assertEquals("Aurora Cloud Storage", view.getTitleView()?.text?.toString())
        assertEquals("Start Free Trial", view.getCtaView()?.text?.toString())
        assertTrue(view.getSponsorView()?.text?.toString()?.contains("Aurora Labs") == true)
        assertNotNull(view.getCompliancePillView())
        assertTrue(view.getActiveStyle().darkMode)

        view.getCtaView()?.performClick()
        assertEquals("https://advertiser.example.com/offer", clickedUrl)

        view.openFeedbackOverlay()
        assertNotNull(view.getFeedbackOverlayView())
        view.submitFeedback(dec, "irrelevant", "report")
        assertEquals("irrelevant", feedbackReason)
        assertEquals(View.GONE, view.visibility)

        val html = AdsosNativeAdView.buildNativeCardHtml(dec, style)
        assertTrue(html.contains("Aurora Cloud Storage"))
        assertTrue(html.contains("Start Free Trial"))
        assertTrue(html.contains("data-adsos-compliance=\"1\""))
        assertTrue(html.contains("#10B981"))
        assertFalse(html.contains("<script"))
        view.onDestroy()
    }

    @Test
    fun interstitialCountdownUnlocks44dpCloseAndShowsEndCard() {
        val app = RuntimeEnvironment.getApplication()
        val client = AdsosClient("https://ads.example.com")
        val ad = AdsosInterstitialAd(app, client)
        ad.countdownSecondsOverride = 2

        val dec = sampleDecision(format = "interstitial", kind = "html")
        ad.bindDecision(dec)
        assertTrue(ad.isReady())

        val overlay = ad.buildOverlayView(dec)
        assertNotNull(overlay)
        assertFalse(ad.isCloseUnlocked())
        assertEquals(2, ad.getRemainingCountdownSeconds())
        val closeView = ad.getCloseButtonView()
        assertNotNull(closeView)
        assertTrue(closeView!!.minimumWidth >= 44)
        assertTrue(closeView.minimumHeight >= 44)

        assertEquals(1, ad.tickCountdown())
        assertFalse(ad.isCloseUnlocked())
        assertEquals(0, ad.tickCountdown())
        assertTrue(ad.isCloseUnlocked())

        assertFalse(ad.isEndCardVisible())
        ad.showEndCard()
        assertTrue(ad.isEndCardVisible())

        val html = AdsosInterstitialAd.buildInterstitialHtml(dec)
        assertTrue(html.contains("data-adsos-interstitial=\"1\""))
        assertTrue(html.contains("width:44px;height:44px"))
        assertTrue(html.contains("Aurora Cloud Storage"))
    }

    @Test
    fun rewardedAdCountdownGrantsRewardOnceMuteToggleAndEndCard() {
        val app = RuntimeEnvironment.getApplication()
        val client = AdsosClient("https://ads.example.com")
        val ad = AdsosRewardedAd(app, client)
        assertTrue(ad.verifyRewardWithServer) // Wave 45 production default must remain fail-closed
        ad.verifyRewardWithServer = false
        ad.countdownSecondsOverride = 2
        ad.rewardItem = AdsosRewardedAd.RewardItem(type = "gems", amount = 50)

        val earned = mutableListOf<AdsosRewardedAd.RewardItem>()
        ad.onUserEarnedReward = { earned.add(it) }

        val dec = sampleDecision(format = "rewarded_card", kind = "html")
        ad.bindDecision(dec)
        assertTrue(ad.show())
        assertTrue(ad.isMuted())
        assertFalse(ad.toggleMute())
        assertTrue(ad.toggleMute())

        assertEquals("Watch 2s for Reward", ad.getRewardPillView()?.text?.toString())
        assertEquals(1, ad.tickCountdown())
        assertTrue(earned.isEmpty())
        assertEquals(0, ad.tickCountdown())
        assertTrue(ad.isRewardUnlocked())
        assertTrue(ad.isEndCardVisible())
        assertEquals("Reward Unlocked ✓", ad.getRewardPillView()?.text?.toString())
        assertEquals(1, earned.size)
        assertEquals("gems", earned[0].type)
        assertEquals(50, earned[0].amount)

        // Calling completeReward again must not double-grant.
        ad.completeReward()
        assertEquals(1, earned.size)

        val closeView = ad.getCloseButtonView()
        assertNotNull(closeView)
        assertTrue(closeView!!.minimumWidth >= 44)
        assertTrue(closeView.minimumHeight >= 44)

        val html = AdsosRewardedAd.buildRewardedHtml(dec, rewardUnlocked = true)
        assertTrue(html.contains("Reward Unlocked ✓"))
        assertTrue(html.contains("data-adsos-rewarded=\"1\""))
    }

    @Test
    fun zoneControlsRewardPolicyPromoProductsAndHideAfterClickPropagateAcrossViews() {
        val app = RuntimeEnvironment.getApplication()
        val client = AdsosClient("https://ads.example.com")
        val zc = AdsosClient.ZoneControls(
            themeMode = "custom",
            bgColor = "#0B1120",
            textColor = "#F8FAFC",
            accentColor = "#059669",
            borderRadiusPx = 18,
            fontFamily = "Inter, sans-serif",
            closeable = true,
            closeDelaySec = 3,
            videoStartMuted = false,
            appNativeRequireViewport1px = true,
        )
        val rp = AdsosClient.RewardPolicy(rewardItem = "Gems", rewardAmount = 500, verifyMode = "s2s")
        val prods = listOf(
            AdsosClient.ProductItem(skuId = "sku_1", title = "Pro Headset", price = "$129", discountText = "-20%", landingUrl = "https://shop.example.com/1"),
            AdsosClient.ProductItem(skuId = "sku_2", title = "DAC Amp", price = "$89", landingUrl = "https://shop.example.com/2"),
        )
        val dec = sampleDecision(format = "native_widget", kind = "image").copy(
            zoneControls = zc,
            rewardPolicy = rp,
            promoCode = "SAVE20",
            products = prods,
            hideAfterClickSec = 30,
        )

        // Banner honors appNativeRequireViewport1px and hideAfterClickSec.
        val banner = AdsosBannerView(app)
        banner.configure("https://ads.example.com")
        var openedBannerUrl: String? = null
        banner.onOpenLanding = { openedBannerUrl = it }
        assertTrue(banner.requiresPixelGate(dec))
        banner.renderIntoWebView(dec)
        banner.handleCreativeTap(dec)
        assertEquals("https://advertiser.example.com/offer", openedBannerUrl)
        assertTrue(banner.isHiddenAfterClick())
        banner.onDestroy()

        // Native applies custom green zoneControls, promoCode, products, 1px gate & hideAfterClickSec.
        val nativeView = AdsosNativeAdView(app)
        nativeView.configure(client)
        nativeView.onOpenLanding = { }
        nativeView.bindDecision(dec)
        assertEquals("#059669", nativeView.getActiveStyle().accentColor)
        assertEquals("#059669", nativeView.getActiveStyle().ctaBgColor)
        assertEquals(18f, nativeView.getActiveStyle().cornerRadiusDp, 0.01f)
        assertFalse(nativeView.isImpressionTracked()) // detached + appNativeRequireViewport1px = true
        assertEquals("Code: SAVE20", nativeView.getPromoView()?.text?.toString())
        assertEquals(2, nativeView.getProductsContainer()?.childCount)
        nativeView.handleClick()
        assertTrue(nativeView.isHiddenAfterClick())

        val nativeHtml = AdsosNativeAdView.buildNativeCardHtml(dec)
        assertTrue(nativeHtml.contains("Code: SAVE20"))
        assertTrue(nativeHtml.contains("sku_1"))
        assertTrue(nativeHtml.contains("#059669"))

        // Interstitial honors zoneControls.closeDelaySec=3.
        val inter = AdsosInterstitialAd(app, client)
        inter.bindDecision(dec)
        assertEquals(3, inter.getRemainingCountdownSeconds())

        // Rewarded honors videoStartMuted=false and exact rewardPolicy (+500 Gems).
        val rew = AdsosRewardedAd(app, client)
        assertTrue(rew.verifyRewardWithServer)
        rew.verifyRewardWithServer = false
        val earned = mutableListOf<AdsosRewardedAd.RewardItem>()
        rew.onUserEarnedReward = { earned.add(it) }
        rew.countdownSecondsOverride = 1
        rew.bindDecision(dec)
        assertTrue(rew.show())
        assertFalse(rew.isMuted())
        assertEquals("Watch 1s for +500 Gems", rew.getRewardPillView()?.text?.toString())
        rew.tickCountdown()
        assertEquals("+500 Gems Unlocked ✓", rew.getRewardPillView()?.text?.toString())
        assertEquals(1, earned.size)
        assertEquals("Gems", earned[0].type)
        assertEquals(500, earned[0].amount)

        val rewHtml = AdsosRewardedAd.buildRewardedHtml(dec, rewardUnlocked = false, remainingSeconds = 5)
        assertTrue(rewHtml.contains("Watch 5s for +500 Gems"))
        assertTrue(rewHtml.contains("Code: SAVE20"))
    }

    @Test
    fun t05AppAll8StylesDisplayClickCloseAndOfflineNoCrash() {
        val app = RuntimeEnvironment.getApplication()
        val client = AdsosClient("https://ads.example.com")
        val verifiedStyles = mutableMapOf<String, Boolean>()

        // 1. app_open (full-screen splash overlay with countdown + click + close)
        val appOpenDec = sampleDecision(format = "app_open", kind = "html").copy(width = 360, height = 640)
        val appOpenAd = AdsosInterstitialAd(app, client)
        appOpenAd.countdownSecondsOverride = 1
        appOpenAd.bindDecision(appOpenDec)
        assertNotNull(appOpenAd.buildOverlayView(appOpenDec))
        assertEquals(0, appOpenAd.tickCountdown())
        assertTrue(appOpenAd.isCloseUnlocked())
        assertTrue(AdsosInterstitialAd.buildInterstitialHtml(appOpenDec).contains("data-adsos-interstitial=\"1\""))
        verifiedStyles["app_open"] = true

        // 2. interstitial
        val interDec = sampleDecision(format = "interstitial", kind = "html").copy(width = 320, height = 480)
        val interAd = AdsosInterstitialAd(app, client)
        interAd.countdownSecondsOverride = 1
        interAd.bindDecision(interDec)
        assertNotNull(interAd.buildOverlayView(interDec))
        assertEquals(0, interAd.tickCountdown())
        assertTrue(interAd.isCloseUnlocked())
        verifiedStyles["interstitial"] = true

        // 3. rewarded_video
        val rewDec = sampleDecision(format = "rewarded_video", kind = "html").copy(
            videoUrl = "https://cdn.example.com/reward.mp4",
        )
        val rewAd = AdsosRewardedAd(app, client)
        assertTrue(rewAd.verifyRewardWithServer)
        rewAd.verifyRewardWithServer = false
        rewAd.countdownSecondsOverride = 1
        val earned = mutableListOf<AdsosRewardedAd.RewardItem>()
        rewAd.onUserEarnedReward = { earned.add(it) }
        rewAd.bindDecision(rewDec)
        assertTrue(rewAd.show())
        assertEquals(0, rewAd.tickCountdown())
        assertEquals(1, earned.size)
        verifiedStyles["rewarded_video"] = true

        // 4. 320x50 banner
        val b320 = AdsosBannerView(app)
        b320.configure("https://ads.example.com")
        var b320Clicked: String? = null
        b320.onOpenLanding = { b320Clicked = it }
        val dec320 = sampleDecision(format = "320x50", kind = "html").copy(width = 320, height = 50)
        b320.renderIntoWebView(dec320)
        b320.handleCreativeTap(dec320)
        assertEquals("https://advertiser.example.com/offer", b320Clicked)
        b320.onDestroy()
        verifiedStyles["320x50"] = true

        // 5. 300x250 banner
        val b300 = AdsosBannerView(app)
        b300.configure("https://ads.example.com")
        var b300Clicked: String? = null
        b300.onOpenLanding = { b300Clicked = it }
        val dec300 = sampleDecision(format = "300x250", kind = "html").copy(width = 300, height = 250)
        b300.renderIntoWebView(dec300)
        b300.handleCreativeTap(dec300)
        assertEquals("https://advertiser.example.com/offer", b300Clicked)
        b300.onDestroy()
        verifiedStyles["300x250"] = true

        // 6. native
        val nativeView = AdsosNativeAdView(app)
        nativeView.configure(client)
        var nativeClicked: String? = null
        nativeView.onOpenLanding = { nativeClicked = it }
        nativeView.bindDecision(sampleDecision(format = "native", kind = "image"))
        nativeView.getCtaView()?.performClick()
        assertEquals("https://advertiser.example.com/offer", nativeClicked)
        nativeView.onDestroy()
        verifiedStyles["native"] = true

        // 7. vast
        val vastUrl = client.buildVastUrl("site_app", "zone_app_vast", "in_stream")
        assertTrue(vastUrl.contains("/v1/vast?"))
        assertTrue(vastUrl.contains("zone=zone_app_vast"))
        verifiedStyles["vast"] = true

        // 8. vmap
        val vmapUrl = client.buildVmapUrl("site_app", "zone_app_vmap")
        assertTrue(vmapUrl.contains("/v1/vmap?"))
        val sampleVmap = """
            <vmap:VMAP xmlns:vmap="http://www.iab.net/videosuite/vmap" version="1.0">
              <vmap:AdBreak timeOffset="start" breakType="linear" breakId="pre_1">
                <vmap:AdSource id="s1"><vmap:AdTagURI><![CDATA[https://ads.example.com/v1/vast?zone=zone_app_vmap]]></vmap:AdTagURI></vmap:AdSource>
              </vmap:AdBreak>
            </vmap:VMAP>
        """.trimIndent()
        val breaks = client.parseVmapAdBreaks(sampleVmap)
        assertEquals(1, breaks.size)
        assertEquals("start", breaks[0].timeOffset)
        assertEquals("https://ads.example.com/v1/vast?zone=zone_app_vmap", breaks[0].adTagUri)
        verifiedStyles["vmap"] = true

        // Offline / unreachable endpoint must fail cleanly without unhandled crash
        val offlineClient = AdsosClient("http://127.0.0.1:1")
        var offlineCaught = false
        try {
            offlineClient.requestAd(AdsosClient.AdInput(siteId = "site_app", zoneId = "zone_app_offline"))
        } catch (_: Exception) {
            offlineCaught = true
        }
        assertTrue("offline request must throw recoverable network exception without crashing process", offlineCaught)
        assertEquals(
            setOf("app_open", "interstitial", "rewarded_video", "320x50", "300x250", "native", "vast", "vmap"),
            verifiedStyles.keys,
        )
    }
}
